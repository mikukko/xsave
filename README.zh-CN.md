# XSave

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](https://github.com/the-shop/mitnc/blob/v1.1/LICENSE)

[English](README.md) | 简体中文

轻量级自托管 **X (Twitter)** 媒体解析与下载服务，提供桌面宽屏 / 移动端自适应 PWA 页面与简洁 JSON API。粘贴任意推文链接即可自动识别视频、GIF 动图或图片并提取最高清版本。

---

## 核心特性

- **全自动媒体识别**：支持粘贴任意 `x.com` 链接、整段分享文案或 `t.co` 短链，自动识别视频、GIF 动图、单图或多图画廊，无需手动切换模式。
- **极速多路公开解析 + 并发兜底**：首选 `FxTwitter`（单次请求覆盖普通与绝大多数公开敏感推文）；失败时并发竞速 `X 官方 Syndication` 与 `VxTwitter / FixVX`；最终由 `yt-dlp` 兜底。
- **最高清 MP4 与精确体积**：自动按分辨率与码率排序 H.264 MP4，并通过并发 `HEAD` 请求探测每个清晰度的精确文件大小（`KB` / `MB`）。
- **真实 `.gif` 动图转换**：X 后台将 GIF 存为无声循环 MP4；XSave 内置 `ffmpeg` 两步调色板实时转码，输出标准真实 `.gif` 动图（同时支持 20 秒内短视频一键转存 GIF）。
- **无压缩原图与多图 ZIP 打包**：自动拉取 `orig` 原图，多图推文平铺展示画廊并支持一键打包下载全部原图。
- **iOS Safari 友好 & PWA**：`/api/download` 仅放行 `twimg.com` 白名单（防 SSRF），流式转发并注入 `Content-Disposition: attachment`，解决 Safari 点击直链只播放不下载的问题；支持浅色/深色主题切换与主屏幕安装。

---

## 快速部署（Docker Compose）

已发布 Multi-platform 镜像（支持 `linux/amd64` 与 `linux/arm64`）：`mikukko/xsave:latest`。

```bash
docker compose pull && docker compose up -d
```

如使用 **1Panel**，可直接使用项目内已适配好的编排文件 [`docker-compose.1panel.yml`](docker-compose.1panel.yml)。

### 本地构建并推送多平台镜像

```bash
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  -t mikukko/xsave:latest \
  --push .
```

### 本地直接运行（Python）

需要 Python 3.11+ 与 `ffmpeg`：

```bash
./start.sh
```

默认监听 `http://127.0.0.1:8765`。

---

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `8765` | 监听端口 |
| `COOKIES_FILE` | `./cookies.txt`（Docker 内 `/data/cookies.txt`） | 可选：Netscape 格式 X `cookies.txt` 路径，用于解锁极少数锁推/强年龄锁视频 |

---

## 可选：解锁强年龄受限 / 锁推视频

公开引擎默认已覆盖普通推文及绝大多数公开敏感推文。如需额外解锁私密锁推或极少数强年龄受限视频：

1. 在电脑浏览器无痕窗口登录一个 X 小号（开启显示敏感内容）。
2. 使用开源扩展 **Get cookies.txt LOCALLY** 导出 `x.com` 的 Netscape 格式 `cookies.txt`，导出后直接关闭无痕窗口（不要点退出登录）。
3. 将文件放到 `./cookies.txt`（本地）或 `./data/cookies.txt`（Docker 挂载目录），**无需重启服务**，下次解析自动生效。

---

## API 一览

| 接口 | 说明 |
|---|---|
| `GET /api/status` | 查看服务状态、`yt-dlp` 版本、`ffmpeg` 与 Cookie 就绪状态 |
| `GET /api/parse?url=<推文URL>&engine=auto\|fxtwitter\|syndication\|vxtwitter\|ytdlp` | 完整解析推文视频 / GIF / 原图元数据、精确文件大小与下载地址 |
| `GET /api/shortcut?url=<推文URL>&media_type=all\|video\|gif\|photo&as_gif=auto\|1\|0&format=json\|text` | 轻量自动化接口（`as_gif=auto` 默认将 X GIF 推文自动转为真实 `.gif` 动图） |
| `GET /api/download?url=<twimg链接>&filename=<文件名>` | 带 `twimg.com` 白名单校验的流式下载代理 |
| `GET /api/gif?url=<twimg_mp4链接>&filename=<文件名.gif>` | 通过 `ffmpeg` 两步调色板将 X 循环 MP4 实时转为真实 `.gif` 动图 |
| `GET /api/download-zip?url=<图1>&url=<图2>&filename=<文件名.zip>` | 将多张推文原图一键打包为 `.zip` 下载 |
