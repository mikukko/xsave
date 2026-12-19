from __future__ import annotations

import asyncio
import io
import re
import shutil
import tempfile
import zipfile
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlencode, urlparse

import httpx
import yt_dlp
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from .config import ALLOWED_MEDIA_HOSTS, COOKIES_FILE, REQUEST_TIMEOUT, STATIC_DIR
from .parser import DEFAULT_HEADERS, ParseError, has_cookies_file, parse_tweet

app = FastAPI(title="XSave — 自建 X 视频 / GIF / 图片解析与下载服务", version="1.2.0")

FFMPEG_BIN = shutil.which("ffmpeg")
MAX_GIF_INPUT_BYTES = 25 * 1024 * 1024  # 25MB 上限，避免超长视频转 GIF 耗尽内存
MAX_ZIP_ITEMS = 12


def _is_allowed_media_url(url: str) -> bool:
    try:
        parsed = urlparse(url)
    except Exception:
        return False
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    return host in ALLOWED_MEDIA_HOSTS or any(host.endswith(f".{h}") for h in ALLOWED_MEDIA_HOSTS)


def _public_base_url(request: Request) -> str:
    """兼容 Nginx / 1Panel OpenResty 反向代理，自动识别 X-Forwarded-Proto 与 X-Forwarded-Host。"""
    proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "http").split(",")[0].strip()
    host = (request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc).split(",")[0].strip()
    return f"{proto}://{host}".rstrip("/")


def _build_download_url(request: Request, media_url: str, filename: str, inline: bool = False) -> str:
    params: dict[str, str] = {"url": media_url, "filename": filename}
    if inline:
        params["inline"] = "1"
    return f"{_public_base_url(request)}/api/download?{urlencode(params)}"


def _build_gif_url(request: Request, media_url: str, filename: str) -> str:
    params: dict[str, str] = {"url": media_url, "filename": filename}
    return f"{_public_base_url(request)}/api/gif?{urlencode(params)}"


def _build_zip_url(request: Request, urls: list[str], filename: str) -> str:
    params: list[tuple[str, str]] = [("filename", filename)]
    for u in urls[:MAX_ZIP_ITEMS]:
        params.append(("url", u))
    return f"{_public_base_url(request)}/api/download-zip?{urlencode(params)}"


def _safe_filename(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]", "_", name or "x_video.mp4")
    return cleaned[:120] or "x_video.mp4"


def _attach_proxy_urls(request: Request, data: dict[str, Any]) -> dict[str, Any]:
    tweet_id = data.get("tweet_id", "tweet")
    photo_urls: list[str] = []
    for idx, item in enumerate(data.get("media") or []):
        mtype = item.get("type")
        ext = "jpg" if mtype == "photo" else "mp4"
        if mtype == "photo" and item.get("formats"):
            ext = item["formats"][0].get("container") or "jpg"
        best_name = _safe_filename(f"x_{tweet_id}_{idx + 1}_best.{ext}")
        if item.get("best_url"):
            item["best_download_url"] = _build_download_url(request, item["best_url"], best_name)
            item["best_preview_url"] = _build_download_url(request, item["best_url"], best_name, inline=True)
            if mtype == "photo":
                photo_urls.append(item["best_url"])
            # GIF 推文或 ≤ 20 秒的短视频支持一键转真 .gif 动图
            if FFMPEG_BIN and (mtype == "gif" or (mtype == "video" and float(item.get("duration") or 0) <= 20)):
                gif_name = _safe_filename(f"x_{tweet_id}_{idx + 1}.gif")
                item["gif_download_url"] = _build_gif_url(request, item["best_url"], gif_name)
        for fidx, fmt in enumerate(item.get("formats") or []):
            res_tag = re.sub(r"[^0-9xA-Za-z]+", "", fmt.get("resolution") or f"q{fidx + 1}")
            fname = _safe_filename(f"x_{tweet_id}_{idx + 1}_{res_tag}.{fmt.get('container') or ext}")
            fmt["download_url"] = _build_download_url(request, fmt["url"], fname)

    if len(photo_urls) > 1:
        data["photos_zip_url"] = _build_zip_url(request, photo_urls, _safe_filename(f"x_{tweet_id}_images.zip"))
    else:
        data["photos_zip_url"] = ""
    return data


@app.get("/api/status")
async def api_status() -> dict[str, Any]:
    return {
        "ok": True,
        "cookies_configured": has_cookies_file(),
        "cookies_path": COOKIES_FILE.name,
        "ytdlp_version": yt_dlp.version.__version__,
        "ffmpeg_available": bool(FFMPEG_BIN),
    }


@app.get("/api/parse")
async def api_parse(
    request: Request,
    url: str = Query(..., description="X / Twitter 推文链接或包含链接的文本"),
    engine: str = Query(default="auto", description="auto | fxtwitter | syndication | vxtwitter | ytdlp"),
) -> JSONResponse:
    try:
        result = await parse_tweet(url, engine=engine, probe_size=True)
    except ParseError as exc:
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "ok": False,
                "error": exc.message,
                "need_cookies": exc.need_cookies,
                "cookies_configured": has_cookies_file(),
            },
        )
    payload = _attach_proxy_urls(request, result.to_dict())
    return JSONResponse({"ok": True, "data": payload})


@app.get("/api/shortcut")
async def api_shortcut(
    request: Request,
    url: str = Query(..., description="X / Twitter 推文链接"),
    engine: str = Query(default="auto"),
    media_type: str = Query(default="all", description="all | video | gif | photo"),
    format: str = Query(default="json", description="json 或 text（纯文本返回直链）"),
    proxy: int = Query(default=1, description="1 表示经本服务器稳定代理下载（默认，防 403 且免手机翻墙），0 表示返回原始 CDN 直链"),
    as_gif: str = Query(default="auto", description="auto（GIF推文自动转真.gif）| 1（短视频也强制转.gif）| 0（保持原MP4）"),
) -> Any:
    """专为 iOS 快捷指令设计的极简接口（支持视频 / 真实 GIF 动图 / 图片，跳过体积探测以实现最快响应）。"""
    try:
        result = await parse_tweet(url, engine=engine, probe_size=False)
    except ParseError as exc:
        if format == "text":
            return PlainTextResponse(exc.message, status_code=exc.status_code)
        return JSONResponse(
            status_code=exc.status_code,
            content={"ok": False, "error": exc.message, "need_cookies": exc.need_cookies},
        )

    payload = _attach_proxy_urls(request, result.to_dict())
    media = payload.get("media") or []
    mtype_filter = (media_type or "all").lower().strip()
    if mtype_filter == "video":
        targets = [m for m in media if m.get("type") in {"video", "gif"}]
    elif mtype_filter == "gif":
        targets = [m for m in media if m.get("type") == "gif"] or [m for m in media if m.get("type") == "video"]
    elif mtype_filter == "photo":
        targets = [m for m in media if m.get("type") == "photo"]
    else:
        targets = media

    if not targets:
        msg = "推文中没有匹配类型的可保存媒体"
        if format == "text":
            return PlainTextResponse(msg, status_code=404)
        return JSONResponse(status_code=404, content={"ok": False, "error": msg})

    gif_mode = (as_gif or "auto").lower().strip()
    urls: list[str] = []
    for m in targets:
        want_gif = (
            (gif_mode in {"1", "true", "yes"})
            or (gif_mode == "auto" and m.get("type") == "gif")
        )
        if want_gif and m.get("gif_download_url"):
            urls.append(m["gif_download_url"])
        elif proxy and m.get("best_download_url"):
            urls.append(m["best_download_url"])
        elif m.get("best_url"):
            urls.append(m["best_url"])

    if format == "text":
        return PlainTextResponse("\n".join(urls))

    return JSONResponse(
        {
            "ok": True,
            "tweet_id": payload["tweet_id"],
            "author": payload["author_name"] or payload["author_handle"],
            "text": payload["text"],
            "engine": payload["engine"],
            "used_cookies": payload["used_cookies"],
            "best_url": urls[0],
            "urls": urls,
            "count": len(urls),
            "photos_zip_url": payload.get("photos_zip_url", ""),
        }
    )


@app.get("/api/gif")
async def api_gif(
    url: str = Query(..., description="来自 video.twimg.com 的 GIF/短视频 MP4 直链"),
    filename: str = Query(default="x_animation.gif"),
    fps: int = Query(default=18, ge=8, le=30),
    width: int = Query(default=640, ge=240, le=960),
) -> Response:
    """将 X 的无声循环 MP4 实时转换为高质量调色板真实 .gif 动图。"""
    if not FFMPEG_BIN:
        raise HTTPException(status_code=503, detail="当前服务器未安装 ffmpeg，暂不支持实时转 .gif")
    if not _is_allowed_media_url(url):
        raise HTTPException(status_code=400, detail="仅允许转换来自 X 官方媒体 CDN (twimg.com) 的视频")

    safe_name = _safe_filename(filename if filename.lower().endswith(".gif") else f"{filename}.gif")

    async with httpx.AsyncClient(timeout=httpx.Timeout(connect=10.0, read=45.0, write=30.0, pool=10.0), follow_redirects=True) as client:
        try:
            async with client.stream("GET", url, headers={"User-Agent": DEFAULT_HEADERS["User-Agent"]}) as resp:
                if resp.status_code != 200:
                    raise HTTPException(status_code=502, detail=f"拉取源视频失败（HTTP {resp.status_code}）")
                cl = int(resp.headers.get("content-length") or 0)
                if cl > MAX_GIF_INPUT_BYTES:
                    raise HTTPException(status_code=413, detail="原视频体积超过 25MB，请直接保存 MP4")
                chunks: list[bytes] = []
                total = 0
                async for chunk in resp.aiter_bytes(65536):
                    total += len(chunk)
                    if total > MAX_GIF_INPUT_BYTES:
                        raise HTTPException(status_code=413, detail="原视频体积超过 25MB，请直接保存 MP4")
                    chunks.append(chunk)
                mp4_bytes = b"".join(chunks)
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail=f"拉取源视频失败：{exc}")

    def _convert_sync(raw_mp4: bytes) -> bytes:
        with tempfile.TemporaryDirectory(prefix="xsave_gif_") as tmpdir:
            in_path = Path(tmpdir) / "in.mp4"
            out_path = Path(tmpdir) / "out.gif"
            in_path.write_bytes(raw_mp4)
            vf = (
                f"fps={fps},scale='min({width},iw)':-1:flags=lanczos,"
                "split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer"
            )
            import subprocess

            proc = subprocess.run(
                [FFMPEG_BIN, "-y", "-i", str(in_path), "-t", "30", "-vf", vf, "-loop", "0", str(out_path)],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=60,
            )
            if proc.returncode != 0 or not out_path.exists():
                raise RuntimeError(proc.stderr.decode("utf-8", errors="ignore")[-300:])
            return out_path.read_bytes()

    try:
        gif_bytes = await asyncio.to_thread(_convert_sync, mp4_bytes)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"GIF 转码失败：{exc}")

    return Response(
        content=gif_bytes,
        media_type="image/gif",
        headers={
            "Content-Disposition": f"attachment; filename=\"{safe_name}\"; filename*=UTF-8''{quote(safe_name)}",
            "Content-Length": str(len(gif_bytes)),
            "Cache-Control": "public, max-age=3600",
        },
    )


@app.get("/api/download-zip")
async def api_download_zip(
    url: list[str] = Query(..., description="多条来自 twimg.com 的图片或媒体链接"),
    filename: str = Query(default="x_images.zip"),
) -> Response:
    """将推文中的多张原图一键打包为 ZIP 下载，方便 iOS 批量保存。"""
    urls = [u for u in url if u][:MAX_ZIP_ITEMS]
    if not urls:
        raise HTTPException(status_code=400, detail="缺少要打包的媒体链接")
    for u in urls:
        if not _is_allowed_media_url(u):
            raise HTTPException(status_code=400, detail="仅允许打包来自 X 官方媒体 CDN (twimg.com) 的文件")

    safe_zip_name = _safe_filename(filename if filename.lower().endswith(".zip") else f"{filename}.zip")

    async def fetch_one(client: httpx.AsyncClient, idx: int, target_url: str) -> tuple[str, bytes]:
        r = await client.get(target_url, headers={"User-Agent": DEFAULT_HEADERS["User-Agent"]})
        r.raise_for_status()
        ct = r.headers.get("content-type", "").lower()
        ext = "png" if "png" in ct else "webp" if "webp" in ct else "mp4" if "mp4" in ct else "jpg"
        return f"image_{idx + 1}.{ext}", r.content

    async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT, follow_redirects=True) as client:
        try:
            files = await asyncio.gather(*(fetch_one(client, i, u) for i, u in enumerate(urls)))
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail=f"拉取图片失败：{exc}")

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_STORED) as zf:
        for fname, content in files:
            zf.writestr(fname, content)
    zip_bytes = buf.getvalue()

    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={
            "Content-Disposition": f"attachment; filename=\"{safe_zip_name}\"; filename*=UTF-8''{quote(safe_zip_name)}",
            "Content-Length": str(len(zip_bytes)),
        },
    )


@app.get("/api/download")
async def api_download(
    request: Request,
    url: str = Query(..., description="允许白名单内的 Twimg 媒体直链"),
    filename: str = Query(default="x_video.mp4"),
    inline: int = Query(default=0),
) -> StreamingResponse:
    """流式代理 Twimg 媒体并注入 Content-Disposition，确保 iOS Safari 触发下载而非直接播放。"""
    if not _is_allowed_media_url(url):
        raise HTTPException(status_code=400, detail="仅允许代理来自 X 官方媒体 CDN (twimg.com) 的链接")

    safe_name = _safe_filename(filename)
    req_headers = {"User-Agent": DEFAULT_HEADERS["User-Agent"]}
    if "range" in request.headers:
        req_headers["Range"] = request.headers["range"]

    client = httpx.AsyncClient(timeout=httpx.Timeout(connect=10.0, read=60.0, write=60.0, pool=10.0), follow_redirects=True)
    upstream_req = client.build_request("GET", url, headers=req_headers)
    try:
        upstream_resp = await client.send(upstream_req, stream=True)
    except httpx.HTTPError as exc:
        await client.aclose()
        raise HTTPException(status_code=502, detail=f"拉取上游视频失败：{exc}")

    if upstream_resp.status_code not in (200, 206):
        status = upstream_resp.status_code
        await upstream_resp.aclose()
        await client.aclose()
        raise HTTPException(status_code=502, detail=f"上游媒体返回异常状态码：{status}")

    disposition = "inline" if inline else "attachment"
    resp_headers: dict[str, str] = {
        "Content-Disposition": f"{disposition}; filename=\"{safe_name}\"; filename*=UTF-8''{quote(safe_name)}",
        "Cache-Control": "public, max-age=3600",
    }
    for header_name in ("content-length", "content-range", "accept-ranges"):
        val = upstream_resp.headers.get(header_name)
        if val:
            resp_headers[header_name.title()] = val

    media_type = upstream_resp.headers.get("content-type", "application/octet-stream")

    async def stream_body():
        try:
            async for chunk in upstream_resp.aiter_bytes(chunk_size=65536):
                yield chunk
        finally:
            await upstream_resp.aclose()
            await client.aclose()

    return StreamingResponse(
        stream_body(),
        status_code=upstream_resp.status_code,
        media_type=media_type,
        headers=resp_headers,
    )


# PWA 根路径文件（确保 Service Worker 作用域覆盖全站且能及时发现新版）
@app.get("/manifest.webmanifest")
async def serve_manifest() -> FileResponse:
    return FileResponse(
        STATIC_DIR / "manifest.webmanifest",
        media_type="application/manifest+json",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/sw.js")
async def serve_sw() -> FileResponse:
    return FileResponse(
        STATIC_DIR / "sw.js",
        media_type="application/javascript",
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "CDN-Cache-Control": "no-store",
            "Cloudflare-CDN-Cache-Control": "no-store",
            "Service-Worker-Allowed": "/",
        },
    )


@app.get("/favicon.ico")
async def serve_favicon() -> FileResponse:
    return FileResponse(
        STATIC_DIR / "icons" / "favicon.ico",
        media_type="image/x-icon",
        headers={"Cache-Control": "public, max-age=86400"},
    )


@app.get("/apple-touch-icon.png")
@app.get("/apple-touch-icon-precomposed.png")
async def serve_apple_touch_icon() -> FileResponse:
    return FileResponse(
        STATIC_DIR / "icons" / "apple-touch-icon.png",
        media_type="image/png",
        headers={"Cache-Control": "public, max-age=86400"},
    )


@app.api_route("/", methods=["GET", "HEAD"])
async def serve_index() -> FileResponse:
    return FileResponse(
        STATIC_DIR / "index.html",
        headers={"Cache-Control": "no-cache"},
    )


@app.middleware("http")
async def add_static_cache_headers(request: Request, call_next):
    resp = await call_next(request)
    if request.url.path.startswith("/static/") and resp.status_code == 200:
        if "v" in request.query_params:
            resp.headers.setdefault("Cache-Control", "public, max-age=31536000, immutable")
        else:
            resp.headers.setdefault("Cache-Control", "public, max-age=86400")
    return resp


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
