from __future__ import annotations

import asyncio
import math
import re
from dataclasses import dataclass, field, asdict
from typing import Any
from urllib.parse import urlparse

import httpx
import yt_dlp

from .config import COOKIES_FILE, REQUEST_TIMEOUT

URL_RE = re.compile(r"https?://[^\s<>\"'\]\)]+", re.I)
STATUS_ID_RE = re.compile(
    r"(?:x\.com|twitter\.com|fxtwitter\.com|vxtwitter\.com|fixupx\.com|fixvx\.com)/(?:i/web/|[^/\s]+/)?status(?:es)?/(\d+)",
    re.I,
)
MP4_DIM_RE = re.compile(r"/(\d{2,5})x(\d{2,5})/")

API_CLIENT_HEADERS = {
    "User-Agent": "XSaveSelfHosted/1.0 (+personal-ios-downloader)",
    "Accept": "application/json, text/plain, */*",
}

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) "
        "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
    ),
    "Accept": "application/json, text/plain, */*",
}


PUBLIC_API_TIMEOUT = 5.5
HEAD_SIZE_TIMEOUT = 2.5


@dataclass
class VideoFormat:
    url: str
    quality_label: str
    resolution: str
    width: int = 0
    height: int = 0
    bitrate: int = 0
    file_size: int = 0  # 精确文件大小（字节），由并发 HEAD 获取
    container: str = "mp4"
    codec: str = "h264"
    is_best: bool = False


@dataclass
class MediaItem:
    id: str
    type: str  # video | gif | photo
    thumbnail_url: str = ""
    duration: float = 0.0
    width: int = 0
    height: int = 0
    best_url: str = ""
    formats: list[VideoFormat] = field(default_factory=list)


@dataclass
class ParseResult:
    tweet_id: str
    tweet_url: str
    author_name: str = ""
    author_handle: str = ""
    author_avatar: str = ""
    text: str = ""
    created_at: str = ""
    possibly_sensitive: bool = False
    engine: str = ""
    used_cookies: bool = False
    media: list[MediaItem] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


class ParseError(Exception):
    def __init__(self, message: str, *, need_cookies: bool = False, status_code: int = 422):
        super().__init__(message)
        self.message = message
        self.need_cookies = need_cookies
        self.status_code = status_code


def has_cookies_file() -> bool:
    try:
        return COOKIES_FILE.is_file() and COOKIES_FILE.stat().st_size > 20
    except OSError:
        return False


def calc_syndication_token(tweet_id: str) -> str:
    """X 官方嵌入式 Syndication API 的轻量公开 token 算法。"""
    num = (int(tweet_id) / 1e15) * math.pi
    # JS Number.prototype.toString(36) 等价实现（带小数位）
    int_part = int(num)
    frac_part = num - int_part
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"

    def to_base36_int(n: int) -> str:
        if n == 0:
            return "0"
        out = []
        while n > 0:
            n, r = divmod(n, 36)
            out.append(digits[r])
        return "".join(reversed(out))

    frac_chars = []
    for _ in range(12):
        frac_part *= 36
        d = int(frac_part)
        frac_chars.append(digits[d])
        frac_part -= d
        if frac_part < 1e-12:
            break

    raw = f"{to_base36_int(int_part)}.{''.join(frac_chars)}"
    return re.sub(r"(0+|\.)", "", raw)


def _infer_dims_from_url(url: str) -> tuple[int, int]:
    m = MP4_DIM_RE.search(url)
    if m:
        return int(m.group(1)), int(m.group(2))
    return 0, 0


def _quality_label(width: int, height: int, bitrate: int = 0) -> str:
    short_edge = min(width, height) if width and height else max(width, height)
    if short_edge >= 1080:
        return "1080p Full HD"
    if short_edge >= 700:
        return "720p HD"
    if short_edge >= 480:
        return "480p SD"
    if short_edge >= 320:
        return "360p"
    if short_edge > 0:
        return f"{short_edge}p"
    if bitrate:
        return f"{round(bitrate / 1000)} kbps"
    return "MP4"


def _build_photo_formats(photo_url: str, width: int = 0, height: int = 0) -> tuple[str, list[VideoFormat]]:
    """为 X 图片生成原图(orig)与大图(large)链接，兼容已有 query 参数的 URL。"""
    parsed = urlparse(photo_url)
    base = f"{parsed.scheme}://{parsed.netloc}{parsed.path}"
    ext = "png" if parsed.path.lower().endswith(".png") or "format=png" in parsed.query.lower() else "jpg"
    if "." in parsed.path.rsplit("/", 1)[-1]:
        orig_url = f"{base}?name=orig"
        large_url = f"{base}?name=large"
    else:
        orig_url = f"{base}?format={ext}&name=orig"
        large_url = f"{base}?format={ext}&name=large"

    res_text = f"{width}×{height}" if width and height else "原始尺寸"
    formats = [
        VideoFormat(
            url=orig_url,
            quality_label="原图 (Orig)",
            resolution=res_text,
            width=width,
            height=height,
            container=ext,
            codec="image",
            is_best=True,
        ),
        VideoFormat(
            url=large_url,
            quality_label="高清大图 (Large)",
            resolution="最大 2048px",
            width=min(width, 2048) if width else 0,
            height=min(height, 2048) if height else 0,
            container=ext,
            codec="image",
            is_best=False,
        ),
    ]
    return orig_url, formats


def _normalize_formats(raw_formats: list[VideoFormat]) -> list[VideoFormat]:
    # 去重（按不含 query 的基础路径或完整 URL）
    dedup: dict[str, VideoFormat] = {}
    for fmt in raw_formats:
        if not fmt.url:
            continue
        key = fmt.url.split("?")[0]
        existing = dedup.get(key)
        if not existing or fmt.bitrate > existing.bitrate:
            dedup[key] = fmt

    items = list(dedup.values())
    # 优先 mp4 且非 m3u8，再按像素面积与码率降序
    items.sort(
        key=lambda f: (
            1 if f.container == "mp4" else 0,
            f.width * f.height,
            f.bitrate,
        ),
        reverse=True,
    )
    if items:
        for idx, item in enumerate(items):
            item.is_best = idx == 0
    return items


async def extract_tweet_id(raw_input: str) -> tuple[str, str]:
    text = (raw_input or "").strip()
    if not text:
        raise ParseError("请先粘贴 X / Twitter 推文链接", status_code=400)

    # 纯数字直接视为 Tweet ID
    if text.isdigit() and 10 <= len(text) <= 22:
        return text, f"https://x.com/i/status/{text}"

    # 提取文本中第一个 URL
    url_match = URL_RE.search(text)
    candidate = url_match.group(0) if url_match else text

    m = STATUS_ID_RE.search(candidate)
    if m:
        tid = m.group(1)
        return tid, f"https://x.com/i/status/{tid}"

    # 处理 t.co 短链跳转
    parsed = urlparse(candidate)
    if parsed.hostname and parsed.hostname.lower() in {"t.co", "www.t.co"}:
        try:
            async with httpx.AsyncClient(
                follow_redirects=True, timeout=REQUEST_TIMEOUT, headers=DEFAULT_HEADERS
            ) as client:
                resp = await client.get(candidate)
                final_url = str(resp.url)
                m2 = STATUS_ID_RE.search(final_url)
                if m2:
                    tid = m2.group(1)
                    return tid, f"https://x.com/i/status/{tid}"
        except httpx.HTTPError as exc:
            raise ParseError(f"短链跳转解析失败：{exc}", status_code=502)

    raise ParseError("未识别到有效的 X / Twitter 推文链接（应包含 /status/数字ID）", status_code=400)


async def _parse_via_syndication(tweet_id: str, tweet_url: str) -> ParseResult | None:
    token = calc_syndication_token(tweet_id)
    api_url = f"https://cdn.syndication.twimg.com/tweet-result?id={tweet_id}&lang=en&token={token}"
    async with httpx.AsyncClient(timeout=PUBLIC_API_TIMEOUT, headers=DEFAULT_HEADERS) as client:
        resp = await client.get(api_url)
        if resp.status_code != 200:
            return None
        data = resp.json()

    if not isinstance(data, dict) or data.get("__typename") == "TweetTombstone":
        return None

    user = data.get("user") or {}
    media_items: list[MediaItem] = []

    media_details = data.get("mediaDetails") or []
    for idx, md in enumerate(media_details):
        mtype = md.get("type", "")
        if mtype in {"video", "animated_gif"}:
            vinfo = md.get("video_info") or {}
            variants = vinfo.get("variants") or []
            raw_formats: list[VideoFormat] = []
            for v in variants:
                ctype = v.get("content_type", "")
                vurl = v.get("url", "")
                if ctype == "video/mp4" and vurl:
                    w, h = _infer_dims_from_url(vurl)
                    br = int(v.get("bitrate") or 0)
                    raw_formats.append(
                        VideoFormat(
                            url=vurl,
                            quality_label=_quality_label(w, h, br),
                            resolution=f"{w}×{h}" if w and h else "MP4",
                            width=w,
                            height=h,
                            bitrate=br,
                            container="mp4",
                            codec="h264",
                        )
                    )
            formats = _normalize_formats(raw_formats)
            if formats:
                orig = md.get("original_info") or {}
                media_items.append(
                    MediaItem(
                        id=str(md.get("id_str") or f"{tweet_id}_{idx}"),
                        type="gif" if mtype == "animated_gif" else "video",
                        thumbnail_url=md.get("media_url_https", ""),
                        duration=round((vinfo.get("duration_millis") or 0) / 1000, 2),
                        width=formats[0].width or int(orig.get("width") or 0),
                        height=formats[0].height or int(orig.get("height") or 0),
                        best_url=formats[0].url,
                        formats=formats,
                    )
                )
        elif mtype == "photo" and md.get("media_url_https"):
            orig = md.get("original_info") or {}
            w, h = int(orig.get("width") or 0), int(orig.get("height") or 0)
            orig_url, photo_formats = _build_photo_formats(md["media_url_https"], w, h)
            media_items.append(
                MediaItem(
                    id=str(md.get("id_str") or f"{tweet_id}_img_{idx}"),
                    type="photo",
                    thumbnail_url=md["media_url_https"],
                    width=w,
                    height=h,
                    best_url=orig_url,
                    formats=photo_formats,
                )
            )

    # 某些视频只出现在顶层 data["video"]
    if not media_items and isinstance(data.get("video"), dict):
        vid = data["video"]
        raw_formats = []
        for v in vid.get("variants") or []:
            if v.get("type") == "video/mp4" and v.get("src"):
                vurl = v["src"]
                w, h = _infer_dims_from_url(vurl)
                raw_formats.append(
                    VideoFormat(
                        url=vurl,
                        quality_label=_quality_label(w, h),
                        resolution=f"{w}×{h}" if w and h else "MP4",
                        width=w,
                        height=h,
                        container="mp4",
                        codec="h264",
                    )
                )
        formats = _normalize_formats(raw_formats)
        if formats:
            media_items.append(
                MediaItem(
                    id=str(tweet_id),
                    type="video",
                    thumbnail_url=vid.get("poster", ""),
                    duration=round((vid.get("durationMs") or 0) / 1000, 2),
                    width=formats[0].width,
                    height=formats[0].height,
                    best_url=formats[0].url,
                    formats=formats,
                )
            )

    if not media_items:
        return None

    return ParseResult(
        tweet_id=tweet_id,
        tweet_url=tweet_url,
        author_name=user.get("name", ""),
        author_handle=user.get("screen_name", ""),
        author_avatar=user.get("profile_image_url_https", ""),
        text=data.get("text", ""),
        created_at=data.get("created_at", ""),
        possibly_sensitive=bool(data.get("possibly_sensitive")),
        engine="syndication",
        used_cookies=False,
        media=media_items,
    )


async def _parse_via_fxtwitter(tweet_id: str, tweet_url: str) -> ParseResult | None:
    api_url = f"https://api.fxtwitter.com/status/{tweet_id}"
    headers = {
        **DEFAULT_HEADERS,
        "User-Agent": "XSaveSelfHosted/1.0 (+personal-ios-downloader)",
    }
    async with httpx.AsyncClient(timeout=PUBLIC_API_TIMEOUT, headers=headers) as client:
        resp = await client.get(api_url)
        if resp.status_code != 200:
            return None
        payload = resp.json()

    tweet = payload.get("tweet")
    if not isinstance(tweet, dict):
        return None

    author = tweet.get("author") or {}
    media_obj = tweet.get("media") or {}
    all_media = media_obj.get("all") or []
    media_items: list[MediaItem] = []

    for idx, m in enumerate(all_media):
        mtype = m.get("type", "")
        if mtype in {"video", "gif"}:
            raw_formats: list[VideoFormat] = []
            for f in m.get("formats") or []:
                furl = f.get("url", "")
                container = f.get("container", "")
                if container == "mp4" and furl:
                    w, h = _infer_dims_from_url(furl)
                    if not w:
                        w, h = int(m.get("width") or 0), int(m.get("height") or 0)
                    br = int(f.get("bitrate") or 0)
                    raw_formats.append(
                        VideoFormat(
                            url=furl,
                            quality_label=_quality_label(w, h, br),
                            resolution=f"{w}×{h}" if w and h else "MP4",
                            width=w,
                            height=h,
                            bitrate=br,
                            container="mp4",
                            codec=f.get("codec") or "h264",
                        )
                    )
            if not raw_formats and m.get("url"):
                w, h = int(m.get("width") or 0), int(m.get("height") or 0)
                raw_formats.append(
                    VideoFormat(
                        url=m["url"],
                        quality_label=_quality_label(w, h),
                        resolution=f"{w}×{h}" if w and h else "MP4",
                        width=w,
                        height=h,
                        container="mp4",
                        codec="h264",
                    )
                )
            formats = _normalize_formats(raw_formats)
            if formats:
                media_items.append(
                    MediaItem(
                        id=str(m.get("id") or f"{tweet_id}_{idx}"),
                        type=mtype,
                        thumbnail_url=m.get("thumbnail_url", ""),
                        duration=round(float(m.get("duration") or 0), 2),
                        width=formats[0].width or int(m.get("width") or 0),
                        height=formats[0].height or int(m.get("height") or 0),
                        best_url=formats[0].url,
                        formats=formats,
                    )
                )
        elif mtype == "photo" and m.get("url"):
            w, h = int(m.get("width") or 0), int(m.get("height") or 0)
            orig_url, photo_formats = _build_photo_formats(m["url"], w, h)
            media_items.append(
                MediaItem(
                    id=str(m.get("id") or f"{tweet_id}_img_{idx}"),
                    type="photo",
                    thumbnail_url=m["url"],
                    width=w,
                    height=h,
                    best_url=orig_url,
                    formats=photo_formats,
                )
            )

    if not media_items:
        return None

    return ParseResult(
        tweet_id=tweet_id,
        tweet_url=tweet.get("url") or tweet_url,
        author_name=author.get("name", ""),
        author_handle=author.get("screen_name", ""),
        author_avatar=author.get("avatar_url", ""),
        text=tweet.get("text", ""),
        created_at=tweet.get("created_at", ""),
        possibly_sensitive=bool(tweet.get("possibly_sensitive")),
        engine="fxtwitter",
        used_cookies=False,
        media=media_items,
    )


async def _parse_via_vxtwitter(tweet_id: str, tweet_url: str) -> ParseResult | None:
    """独立开源社区接口 VxTwitter（BetterTwitFix），主域名失败自动切备用域名 fixvx。"""
    endpoints = (
        f"https://api.vxtwitter.com/Twitter/status/{tweet_id}",
        f"https://api.fixvx.com/Twitter/status/{tweet_id}",
    )
    data = None
    async with httpx.AsyncClient(timeout=PUBLIC_API_TIMEOUT, headers=API_CLIENT_HEADERS) as client:
        for api_url in endpoints:
            try:
                resp = await client.get(api_url)
                if resp.status_code == 200 and "application/json" in resp.headers.get("content-type", ""):
                    data = resp.json()
                    break
            except Exception:
                continue

    if not isinstance(data, dict) or not data.get("hasMedia"):
        return None

    media_items: list[MediaItem] = []
    extended = data.get("media_extended") or []
    for idx, m in enumerate(extended):
        mtype = (m.get("type") or "").lower()
        murl = m.get("url") or ""
        if not murl:
            continue
        size = m.get("size") or {}
        w = int(size.get("width") or 0)
        h = int(size.get("height") or 0)
        if not w:
            w, h = _infer_dims_from_url(murl)

        if mtype in {"video", "gif"}:
            fmt = VideoFormat(
                url=murl,
                quality_label=_quality_label(w, h),
                resolution=f"{w}×{h}" if w and h else "MP4",
                width=w,
                height=h,
                container="mp4",
                codec="h264",
                is_best=True,
            )
            media_items.append(
                MediaItem(
                    id=str(m.get("id_str") or f"{tweet_id}_{idx}"),
                    type=mtype,
                    thumbnail_url=m.get("thumbnail_url") or "",
                    duration=round(float(m.get("duration_millis") or 0) / 1000, 2),
                    width=w,
                    height=h,
                    best_url=murl,
                    formats=[fmt],
                )
            )
        elif mtype == "image":
            orig_url, photo_formats = _build_photo_formats(murl, w, h)
            media_items.append(
                MediaItem(
                    id=str(m.get("id_str") or f"{tweet_id}_img_{idx}"),
                    type="photo",
                    thumbnail_url=m.get("thumbnail_url") or murl,
                    width=w,
                    height=h,
                    best_url=orig_url,
                    formats=photo_formats,
                )
            )

    if not media_items:
        return None

    return ParseResult(
        tweet_id=tweet_id,
        tweet_url=data.get("tweetURL") or tweet_url,
        author_name=data.get("user_name") or "",
        author_handle=data.get("user_screen_name") or "",
        author_avatar=data.get("user_profile_image_url") or "",
        text=data.get("text") or "",
        created_at=data.get("date") or "",
        possibly_sensitive=bool(data.get("possibly_sensitive")),
        engine="vxtwitter",
        used_cookies=False,
        media=media_items,
    )


def _extract_ytdlp_sync(tweet_url: str, use_cookies: bool) -> dict[str, Any]:
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "extract_flat": False,
        "socket_timeout": REQUEST_TIMEOUT,
    }
    if use_cookies and has_cookies_file():
        opts["cookiefile"] = str(COOKIES_FILE)

    with yt_dlp.YoutubeDL(opts) as ydl:
        return ydl.extract_info(tweet_url, download=False)


async def _parse_via_ytdlp(tweet_id: str, tweet_url: str) -> tuple[ParseResult | None, str]:
    use_cookies = has_cookies_file()
    try:
        info = await asyncio.to_thread(_extract_ytdlp_sync, tweet_url, use_cookies)
    except Exception as exc:
        return None, str(exc)

    if not isinstance(info, dict):
        return None, "yt-dlp 未返回有效信息"

    entries = info.get("entries") if info.get("_type") == "playlist" else [info]
    entries = [e for e in (entries or []) if isinstance(e, dict)]

    media_items: list[MediaItem] = []
    for idx, entry in enumerate(entries):
        raw_formats: list[VideoFormat] = []
        for f in entry.get("formats") or []:
            furl = f.get("url") or ""
            ext = (f.get("ext") or "").lower()
            proto = (f.get("protocol") or "").lower()
            # 优先直链 HTTP MP4，避开 m3u8 分片地址（iOS 相册无法直接存 m3u8）
            if ext == "mp4" and proto.startswith("http") and "m3u8" not in furl:
                w = int(f.get("width") or 0)
                h = int(f.get("height") or 0)
                if not w:
                    w, h = _infer_dims_from_url(furl)
                tbr = float(f.get("tbr") or 0)
                br = int(tbr * 1000) if tbr else 0
                raw_formats.append(
                    VideoFormat(
                        url=furl,
                        quality_label=_quality_label(w, h, br),
                        resolution=f"{w}×{h}" if w and h else "MP4",
                        width=w,
                        height=h,
                        bitrate=br,
                        container="mp4",
                        codec=f.get("vcodec") or "h264",
                    )
                )
        formats = _normalize_formats(raw_formats)
        if formats:
            is_gif = any("/tweet_video/" in f.url for f in formats)
            media_items.append(
                MediaItem(
                    id=str(entry.get("id") or f"{tweet_id}_{idx}"),
                    type="gif" if is_gif else "video",
                    thumbnail_url=entry.get("thumbnail") or "",
                    duration=round(float(entry.get("duration") or 0), 2),
                    width=formats[0].width or int(entry.get("width") or 0),
                    height=formats[0].height or int(entry.get("height") or 0),
                    best_url=formats[0].url,
                    formats=formats,
                )
            )

    if not media_items:
        return None, "推文中未检测到可下载的视频流"

    first = entries[0]
    return (
        ParseResult(
            tweet_id=tweet_id,
            tweet_url=tweet_url,
            author_name=first.get("uploader") or "",
            author_handle=(first.get("uploader_id") or "").lstrip("@"),
            text=first.get("description") or first.get("title") or "",
            created_at=first.get("upload_date") or "",
            possibly_sensitive=bool((first.get("age_limit") or 0) >= 18),
            engine="ytdlp",
            used_cookies=use_cookies,
            media=media_items,
        ),
        "",
    )


async def _enrich_file_sizes(result: ParseResult) -> ParseResult:
    """并发向 twimg CDN 发轻量 HEAD 请求，补全每个清晰度的精确文件大小（字节）。"""
    targets: list[VideoFormat] = []
    for item in result.media:
        for fmt in item.formats:
            if fmt.url and fmt.file_size <= 0:
                targets.append(fmt)
    if not targets:
        return result

    async with httpx.AsyncClient(
        timeout=HEAD_SIZE_TIMEOUT, headers={"User-Agent": DEFAULT_HEADERS["User-Agent"]}, follow_redirects=True
    ) as client:
        async def probe(fmt: VideoFormat) -> None:
            try:
                r = await client.head(fmt.url)
                cl = r.headers.get("content-length")
                if cl and cl.isdigit():
                    fmt.file_size = int(cl)
            except Exception:
                pass

        await asyncio.gather(*(probe(fmt) for fmt in targets))
    return result


async def _race_engines(fns: list[Any], tweet_id: str, tweet_url: str) -> ParseResult | None:
    """并发竞速多个解析源，谁最先返回有效媒体就立即采用并取消其余任务。"""
    tasks = [asyncio.create_task(fn(tweet_id, tweet_url)) for fn in fns]
    winner: ParseResult | None = None
    try:
        for fut in asyncio.as_completed(tasks):
            try:
                res = await fut
                if res and res.media:
                    winner = res
                    break
            except Exception:
                continue
    finally:
        for t in tasks:
            if not t.done():
                t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
    return winner


async def parse_tweet(raw_input: str, engine: str = "auto", probe_size: bool = True) -> ParseResult:
    """
    极速 3 路公开 JSON 服务 + 本地 yt-dlp 兜底：
    - auto（默认）：
      1) 先走 FxTwitter（单次请求即覆盖普通 + 绝大多数敏感推文 + 全分辨率）；
      2) 若失败，并发竞速「X 官方 Syndication」与「VxTwitter」（谁快用谁，绝不串行傻等）；
      3) 若仍无结果，本地 yt-dlp 兜底。
    - ytdlp / fxtwitter / syndication / vxtwitter：按指定单引擎解析。
    """
    tweet_id, tweet_url = await extract_tweet_id(raw_input)
    mode = (engine or "auto").lower().strip()

    async def finalize(res: ParseResult) -> ParseResult:
        return await _enrich_file_sizes(res) if probe_size else res

    single_engines = {
        "fxtwitter": ("FxTwitter", _parse_via_fxtwitter),
        "syndication": ("X 官方 Syndication", _parse_via_syndication),
        "vxtwitter": ("VxTwitter", _parse_via_vxtwitter),
    }
    if mode in single_engines:
        label, fn = single_engines[mode]
        res = await fn(tweet_id, tweet_url)
        if res:
            return await finalize(res)
        raise ParseError(f"{label} 未能获取该推文媒体（可能为受限或纯文字推文）", need_cookies=True)

    if mode == "ytdlp":
        res, err = await _parse_via_ytdlp(tweet_id, tweet_url)
        if res:
            return await finalize(res)
        err_low = err.lower()
        if "no video could be found" in err_low:
            raise ParseError(
                "yt-dlp 未检测到视频流（如果这是纯图片推文，请关闭「强制使用 yt-dlp」开关，默认模式可直接解析图片）。",
                need_cookies=False,
            )
        need_ck = not has_cookies_file() or any(
            k in err_low for k in ("nsfw", "age", "login", "cookie", "sensitive", "protected", "authenticate")
        )
        hint = (
            "该推文可能受年龄限制（敏感内容）或账号保护。请先在服务器配置有效的 X cookies.txt 后重试。"
            if need_ck and not has_cookies_file()
            else f"yt-dlp 解析失败：{err}"
        )
        raise ParseError(hint, need_cookies=need_ck)

    # 第 1 阶段：首选 FxTwitter（单次请求，快且全分辨率、支持绝大多数敏感视频）
    try:
        res = await _parse_via_fxtwitter(tweet_id, tweet_url)
        if res and res.media:
            return await finalize(res)
    except Exception:
        pass

    # 第 2 阶段：Syndication 与 VxTwitter 并发竞速，取最快成功者
    res = await _race_engines([_parse_via_syndication, _parse_via_vxtwitter], tweet_id, tweet_url)
    if res and res.media:
        return await finalize(res)

    # 第 3 阶段：本地 yt-dlp 最终兜底
    res, ytdlp_err = await _parse_via_ytdlp(tweet_id, tweet_url)
    if res and res.media:
        return await finalize(res)

    cookies_ready = has_cookies_file()
    if not cookies_ready:
        raise ParseError(
            "公开解析服务均未获取到媒体（可能是纯文字推文、私密锁推，或强年龄受限内容）。"
            "如确认为受限视频，可在服务器放置 X cookies.txt 后重试。",
            need_cookies=True,
        )
    raise ParseError(
        f"所有解析引擎均未提取到媒体（请确认推文包含视频，或检查 cookies.txt 是否已过期）。详情：{ytdlp_err}",
        need_cookies=True,
    )
