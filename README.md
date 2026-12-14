# XSave — 自建 X (Twitter) 视频解析与 PWA 下载服务

轻量级自托管 X 视频下载工具：同时提供 **移动端 PWA 网页**（可添加到 iPhone 主屏幕）与 **iOS 快捷指令专用 API**，内置三层解析自动降级并支持配置 `cookies.txt` 下载敏感/年龄限制视频。

## 核心特性

- **3 路极速公开 JSON 接口 + 并发兜底**：首选 `FxTwitter`（单次请求即覆盖普通与绝大多数敏感视频）；若失败立即并发竞速 `X 官方 Syndication` 与 `VxTwitter / FixVX`（谁先返回用谁，避免串行等待）；最终由本地 `yt-dlp` 兜底。
- **最高清晰度一键保存**：自动按分辨率与码率排序，提供「保存最高清 MP4」主按钮与全部清晰度列表，支持单推多视频、GIF 与原图。
- **iOS Safari 友好下载代理**：`/api/download` 仅放行 `twimg.com` 白名单域名（防 SSRF），流式转发并注入 `Content-Disposition: attachment`，解决 Safari 点击直链只播放不下载的问题。
- **iOS 快捷指令原生适配**：`/api/shortcut` 支持纯文本（`format=text`）和 JSON（`format=json`）两种返回模式，4 步即可在 X App 分享菜单一键存相册。
- **PWA 支持**：内置 `manifest.webmanifest`、Service Worker 与 192/512 PNG 图标，在 Safari 点击「分享 → 添加到主屏幕」即可像原生 App 一样使用，永不过期无需重签。

---

## 本地启动

```bash
./start.sh
```

默认监听 `http://127.0.0.1:8765`（局域网内同一 Wi-Fi 的 iPhone 也可通过 `http://<你的电脑局域网IP>:8765` 访问测试）。

---

## 服务器部署（Docker Compose，支持 amd64 / arm64 多架构）

```bash
# 直接拉取多平台镜像启动（支持 x86_64 与 ARM64 服务器）
docker compose pull && docker compose up -d
```

如需自行构建多平台镜像并推送到 Docker Hub：

```bash
docker buildx build --builder multiarch \
  --platform linux/amd64,linux/arm64 \
  -t mikukko/xsave:latest \
  --push .
```

建议使用 Nginx / Caddy / Cloudflare Tunnel 为服务配置 HTTPS（iOS PWA 与快捷指令在公网下推荐走 HTTPS）。

### 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `8765` | 监听端口 |
| `API_TOKEN` | 空（不鉴权） | 部署到公网时强烈建议设置，防止接口被滥用 |
| `COOKIES_FILE` | `./cookies.txt`（Docker 内 `/data/cookies.txt`） | X 账号 Netscape 格式 Cookie 文件路径 |

---

## 解锁敏感 / 年龄受限视频（Cookie 配置）

X 对标记为 NSFW（年龄限制）或私密保护的推文屏蔽了所有匿名公开接口。只需在服务端挂载个人 Cookie 即可由 `yt-dlp` 引擎自动解锁：

1. 在电脑浏览器登录一个 X 账号（建议使用小号，并在 X 隐私与安全设置中开启「显示可能包含敏感内容的媒体」）。
2. 使用开源浏览器扩展 **Get cookies.txt LOCALLY** 导出 `x.com` 的 Netscape 格式 `cookies.txt`。
3. 放到服务端对应路径：
   - 本地运行：放到本目录根路径 `./cookies.txt`
   - Docker 运行：放到宿主机 `./data/cookies.txt`（已映射到容器 `/data/cookies.txt`）
4. **无需重启服务**，刷新网页顶部指示点变为绿色「敏感已就绪」即生效。

> Cookie 仅留存在你自己的服务器本地，接口绝不向前端或任何第三方暴露 Cookie 内容。

---

## API 一览

| 接口 | 说明 |
|---|---|
| `GET /api/status` | 查看服务状态、Cookie、`yt-dlp` 与 `ffmpeg` 状态 |
| `GET /api/parse?url=<推文URL>&engine=auto\|fxtwitter\|syndication\|vxtwitter\|twitsave\|ytdlp` | 完整解析推文视频 / GIF / 原图元数据与下载地址 |
| `GET /api/shortcut?url=<推文URL>&media_type=all\|video\|gif\|photo&as_gif=auto\|1\|0&format=text\|json` | 专为 iOS 快捷指令优化的极简接口（`as_gif=auto` 默认自动将 X GIF 推文转为真实 `.gif` 动图） |
| `GET /api/download?url=<twimg链接>&filename=<文件名>` | 带白名单校验的流式下载代理 |
| `GET /api/gif?url=<twimg_mp4链接>&filename=<文件名.gif>` | 通过 `ffmpeg` 调色板将 X 循环 MP4 实时转为真实 `.gif` 动图 |
| `GET /api/download-zip?url=<图1>&url=<图2>&filename=<文件名.zip>` | 将多张推文原图打包为 `.zip` 一键下载 |

> 当服务端设置了 `API_TOKEN` 时，所有 `/api/parse`、`/api/shortcut`、`/api/download` 均支持通过请求头 `X-API-Key: <密钥>` 或查询参数 `?token=<密钥>` 鉴权。

---

## iOS 快捷指令 4 步配置（最高清一键存相册）

1. 在 iPhone「快捷指令」新建指令，开启 **在共享表单中显示**（仅勾选 `URL` 和 `文本`）。
2. 添加 **对 URL 进行编码**：输入选择 `快捷指令输入`。
3. 添加 **获取 URL 内容**：填入：
   `https://你的域名/api/shortcut?format=text&url=[已编码的 URL]&token=你的密钥`
   （未设 `API_TOKEN` 时去掉 `&token=...`；本地测试可填局域网 IP，如 `http://192.168.x.x:8765/api/shortcut?format=text&url=[已编码的 URL]`）。
4. 添加 **获取 URL 内容**（下载上一步返回的 MP4 直链）→ 添加 **存储到相簿**（存到「最近项目」）。
