# XSave

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](https://github.com/the-shop/mitnc/blob/v1.1/LICENSE)

English | [简体中文](README.zh-CN.md)

A lightweight, self-hosted **X (Twitter)** media downloader with a responsive desktop/mobile PWA interface and clean JSON APIs. Automatically detects videos, GIFs, and images from any X post URL and delivers the highest quality download.

---

## Features

- **Automatic Media Detection**: Paste any `x.com` link (or full share text / `t.co` short link). XSave automatically identifies videos, GIFs, single images, or multi-image galleries.
- **Fast Multi-Engine Fallback**: Uses `FxTwitter` first for instant full-resolution parsing (including most sensitive public posts), races `X Syndication` and `VxTwitter / FixVX` concurrently on fallback, and falls back to `yt-dlp` last.
- **Highest Quality Video & Exact File Size**: Ranks H.264 MP4 variants by resolution and bitrate, probes exact file sizes (`KB` / `MB`) via parallel `HEAD` requests, and lists every available quality.
- **True `.gif` Conversion**: X stores GIFs as silent looping MP4s. XSave converts them on the fly with `ffmpeg` two-pass palette generation into genuine `.gif` animations (and also lets you convert short videos ≤ 20s to GIF).
- **Original Images & Batch ZIP**: Extracts lossless `orig` images and packages multi-photo posts into a single `.zip` download.
- **iOS Safari & PWA Ready**: Streaming download proxy injects `Content-Disposition: attachment` (strictly allowlisted to `twimg.com` to prevent SSRF) so iPhone Safari downloads directly instead of only playing inline. Supports Add to Home Screen with Light/Dark themes.

---

## Quick Start (Docker Compose)

Multi-platform images (`linux/amd64` & `linux/arm64`) are published at `mikukko/xsave:latest`.

```bash
docker compose pull && docker compose up -d
```

For **1Panel** users, a ready-to-use Compose template is provided in [`docker-compose.1panel.yml`](docker-compose.1panel.yml).

### Build Multi-Platform Image Locally

```bash
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  -t mikukko/xsave:latest \
  --push .
```

### Run Locally (Python)

Requires Python 3.11+ and `ffmpeg`.

```bash
./start.sh
```

The server listens on `http://127.0.0.1:8765` by default.

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8765` | HTTP listening port |
| `COOKIES_FILE` | `./cookies.txt` (`/data/cookies.txt` in Docker) | Optional Netscape-format X `cookies.txt` for unlocking restricted/protected posts |

---

## Optional: Unlock Restricted / Protected Videos

Public engines already cover normal posts and most public sensitive posts. If you also need to download strictly age-gated or protected (followers-only) posts:

1. Sign in to a secondary X account in an incognito browser window (with sensitive media display enabled).
2. Export `x.com` cookies in Netscape format (`cookies.txt`) using **Get cookies.txt LOCALLY**, then close the incognito window without clicking Log out.
3. Place the file at `./cookies.txt` (local) or `./data/cookies.txt` (Docker volume). No restart required—the next parse picks it up automatically.

---

## API Reference

| Endpoint | Description |
|---|---|
| `GET /api/status` | Server status, `yt-dlp` version, `ffmpeg` and cookie availability |
| `GET /api/parse?url=<post_url>&engine=auto\|fxtwitter\|syndication\|vxtwitter\|ytdlp` | Full media metadata, exact file sizes, and download links |
| `GET /api/shortcut?url=<post_url>&media_type=all\|video\|gif\|photo&as_gif=auto\|1\|0&format=json\|text` | Lightweight API for automation (auto-converts X GIF posts to real `.gif` when `as_gif=auto`) |
| `GET /api/download?url=<twimg_url>&filename=<name>` | Allowlisted streaming download proxy (`twimg.com` only) |
| `GET /api/gif?url=<twimg_mp4_url>&filename=<name.gif>` | On-the-fly `ffmpeg` two-pass palette conversion to `.gif` |
| `GET /api/download-zip?url=<img1>&url=<img2>&filename=<name.zip>` | Bundles multiple original images into a single `.zip` |
