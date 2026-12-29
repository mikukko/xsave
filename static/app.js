(() => {
  const HISTORY_KEY = "xsave_history_v1";
  const THEME_KEY = "xsave_theme";
  const MAX_HISTORY = 100;
  const HISTORY_COLLAPSED_COUNT = 6;
  const HISTORY_PAGE_SIZE = 12;

  const els = {
    btnThemeToggle: document.getElementById("btnThemeToggle"),
    form: document.getElementById("parseForm"),
    urlInput: document.getElementById("urlInput"),
    btnPasteClear: document.getElementById("btnPasteClear"),
    btnSubmit: document.getElementById("btnSubmit"),
    chkForceYtdlp: document.getElementById("chkForceYtdlp"),
    errorBox: document.getElementById("errorBox"),
    errorTitle: document.getElementById("errorTitle"),
    errorMessage: document.getElementById("errorMessage"),
    btnErrorCookieHelp: document.getElementById("btnErrorCookieHelp"),
    featureGrid: document.getElementById("featureGrid"),
    resultStage: document.getElementById("resultStage"),
    galleryStage: document.getElementById("galleryStage"),
    btnZipDownload: document.getElementById("btnZipDownload"),
    zipDownloadLabel: document.getElementById("zipDownloadLabel"),
    photoGrid: document.getElementById("photoGrid"),
    singleStage: document.getElementById("singleStage"),
    mediaTabs: document.getElementById("mediaTabs"),
    previewVideo: document.getElementById("previewVideo"),
    previewImage: document.getElementById("previewImage"),
    viewerBadge: document.getElementById("viewerBadge"),
    btnBestDownload: document.getElementById("btnBestDownload"),
    bestDownloadLabel: document.getElementById("bestDownloadLabel"),
    btnSecondaryAction: document.getElementById("btnSecondaryAction"),
    btnCopyBestUrl: document.getElementById("btnCopyBestUrl"),
    formatsHeading: document.getElementById("formatsHeading"),
    formatsList: document.getElementById("formatsList"),
    authorAvatar: document.getElementById("authorAvatar"),
    authorName: document.getElementById("authorName"),
    authorHandle: document.getElementById("authorHandle"),
    engineTag: document.getElementById("engineTag"),
    tweetText: document.getElementById("tweetText"),
    historySection: document.getElementById("historySection"),
    historyCount: document.getElementById("historyCount"),
    historyList: document.getElementById("historyList"),
    historyFooter: document.getElementById("historyFooter"),
    btnClearHistory: document.getElementById("btnClearHistory"),
    cookieDialog: document.getElementById("cookieDialog"),
    statusCookieText: document.getElementById("statusCookieText"),
    statusYtdlpText: document.getElementById("statusYtdlpText"),
    imageFallbackDialog: document.getElementById("imageFallbackDialog"),
    fallbackImageEl: document.getElementById("fallbackImageEl"),
    toast: document.getElementById("toast"),
  };

  let currentResult = null;
  let activeParse = null;
  let clipboardPermission = null;
  let currentPhotosForBatch = [];
  let historyExpanded = false;
  let historyPage = 1;
  let serverStatus = { cookies_configured: false, ytdlp_version: "—", ffmpeg_available: false };
  let toastTimer = null;

  // 缓存已下载好的 File（用于 iOS 大文件下载超过手势时效后的 0ms 二次轻点保存）
  const readyFileCache = new Map();

  // 检测是否运行在 iOS 设备或 iOS PWA (standalone) 模式
  const isIOS =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalonePWA =
    window.navigator.standalone === true ||
    (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);

  function shouldUseNativeShare() {
    return isIOS && typeof navigator.share === "function";
  }

  // 主题初始化与手动切换（同步更新 iOS PWA 状态栏 theme-color）
  function syncThemeColor(theme) {
    const color = theme === "dark" ? "#080c14" : "#edf2fb";
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
      meta.removeAttribute("media");
      meta.setAttribute("content", color);
    });
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") {
      document.documentElement.setAttribute("data-theme", saved);
      syncThemeColor(saved);
    }
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute("data-theme");
    const sysDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const isDarkNow = cur ? cur === "dark" : sysDark;
    const next = isDarkNow ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(THEME_KEY, next);
    syncThemeColor(next);
  }

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove("show"), 2600);
  }

  function formatDuration(sec) {
    if (!sec || sec <= 0) return "";
    const total = Math.round(sec);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function formatFileSize(bytes) {
    if (!bytes || bytes <= 0) return "";
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${bytes} B`;
  }

  function formatBitrate(bps) {
    if (!bps || bps <= 0) return "";
    if (bps >= 1_000_000) return `码率 ${(bps / 1_000_000).toFixed(2)} Mbps`;
    return `码率 ${Math.round(bps / 1000)} kbps`;
  }

  function engineDisplayName(engine, usedCookies) {
    if (engine === "fxtwitter") return "FxTwitter";
    if (engine === "syndication") return "X 官方直连";
    if (engine === "vxtwitter") return "VxTwitter";
    if (engine === "ytdlp") return usedCookies ? "yt-dlp · Cookie" : "yt-dlp";
    return engine || "";
  }

  function inferMimeAndName(href, fallbackKind = "mp4") {
    let filename = "";
    try {
      const u = new URL(href, window.location.origin);
      filename = u.searchParams.get("filename") || "";
    } catch {}
    if (!filename) {
      const ext = fallbackKind === "gif" ? "gif" : fallbackKind === "photo" ? "jpg" : "mp4";
      filename = `xsave_media.${ext}`;
    }
    const lower = filename.toLowerCase();
    let mime = "application/octet-stream";
    if (lower.endsWith(".gif") || fallbackKind === "gif") mime = "image/gif";
    else if (lower.endsWith(".png")) mime = "image/png";
    else if (lower.endsWith(".webp")) mime = "image/webp";
    else if (lower.endsWith(".jpg") || lower.endsWith(".jpeg") || fallbackKind === "photo") mime = "image/jpeg";
    else if (lower.endsWith(".mp4") || fallbackKind === "video") mime = "video/mp4";
    return { filename, mime };
  }

  async function fetchAsFile(href, fallbackKind, onProgress) {
    const resp = await fetch(href);
    if (!resp.ok) {
      throw new Error(`下载失败（HTTP ${resp.status}）`);
    }
    const total = Number(resp.headers.get("content-length") || 0);
    const headerCt = (resp.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const { filename, mime: guessedMime } = inferMimeAndName(href, fallbackKind);
    const finalMime = headerCt && headerCt !== "application/octet-stream" ? headerCt : guessedMime;

    let blob;
    if (resp.body && typeof resp.body.getReader === "function" && total > 0 && onProgress) {
      const reader = resp.body.getReader();
      const chunks = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength;
        onProgress(Math.min(99, Math.round((received / total) * 100)));
      }
      blob = new Blob(chunks, { type: finalMime });
    } else {
      const raw = await resp.blob();
      blob = raw.type === finalMime ? raw : new Blob([raw], { type: finalMime });
    }
    return new File([blob], filename, { type: finalMime });
  }

  function setButtonLabel(anchorEl, text) {
    const span = anchorEl.querySelector("span");
    if (span) span.textContent = text;
    else anchorEl.textContent = text;
  }

  function getButtonLabel(anchorEl) {
    const span = anchorEl.querySelector("span");
    return span ? span.textContent : anchorEl.textContent;
  }

  async function shareFilesOrFallback(files, anchorEl, originalLabel, fallbackImageUrl) {
    const canShareFiles =
      typeof navigator.share === "function" &&
      (!navigator.canShare || navigator.canShare({ files }));

    if (canShareFiles) {
      try {
        // 仅传 files 字段，确保 iOS 系统共享菜单第一排直接显示「存储图像 / 存储视频」
        await navigator.share({ files });
        anchorEl.classList.remove("is-ready");
        setButtonLabel(anchorEl, originalLabel);
        return "shared";
      } catch (err) {
        if (err && err.name === "AbortError") {
          // 用户主动取消共享面板，正常恢复原状
          return "cancelled";
        }
        if (err && err.name === "NotAllowedError") {
          // iOS 常见：大文件下载耗时较长导致首次点击手势过期；缓存文件后引导 0ms 轻点一次
          return "retry_tap";
        }
        throw err;
      }
    }

    // 极少数不支持 files 共享的环境（如非 HTTPS 下的 iOS 主屏幕 PWA）：绝不跳转到无法返回的附件死页
    if (isStandalonePWA) {
      if (files.length === 1 && files[0].type.startsWith("image/")) {
        const objUrl = URL.createObjectURL(files[0]);
        els.fallbackImageEl.src = objUrl;
        els.imageFallbackDialog.showModal();
        return "fallback_modal";
      }
      showToast("iOS 主屏幕模式需通过 HTTPS 访问以调起系统保存，请使用 HTTPS 域名或在 Safari 中打开");
      return "need_https";
    }

    // 兜底 Blob 触发下载
    const objUrl = URL.createObjectURL(files[0]);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = files[0].name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 60000);
    return "blob_download";
  }

  /**
   * 拦截 iOS / PWA 下的保存点击：
   * 用 fetch 拉取文件并调起系统原生 Share Sheet（「存储图像 / 存储视频」直入相册），
   * 彻底避免 iOS Standalone PWA 跳转到无法返回的白屏附件页。
   */
  async function handleSmartSaveClick(event, anchorEl, fallbackKind = "mp4") {
    // 桌面浏览器保持原生 <a download> 直下体验
    if (!shouldUseNativeShare() && !isStandalonePWA) {
      return;
    }

    const href = anchorEl.getAttribute("href");
    if (!href || href === "#") return;
    event.preventDefault();

    const cacheKey = href;
    const originalLabel = anchorEl.dataset.origLabel || getButtonLabel(anchorEl);
    anchorEl.dataset.origLabel = originalLabel;

    // 如果已经缓存了该文件（大文件超时后的第二次轻点，或重复保存），0ms 同步拉起系统共享菜单
    if (readyFileCache.has(cacheKey)) {
      const cachedFiles = readyFileCache.get(cacheKey);
      try {
        const res = await shareFilesOrFallback(cachedFiles, anchorEl, originalLabel, href);
        if (res === "shared") showToast("已打开系统保存菜单");
      } catch (err) {
        showToast(err.message || "保存失败，请重试");
      }
      return;
    }

    anchorEl.classList.add("is-busy");
    setButtonLabel(anchorEl, fallbackKind === "gif" ? "正在生成 GIF…" : "正在下载…");

    try {
      const file = await fetchAsFile(href, fallbackKind, (pct) => {
        setButtonLabel(anchorEl, fallbackKind === "gif" ? `生成 GIF ${pct}%` : `下载中 ${pct}%`);
      });
      readyFileCache.set(cacheKey, [file]);
      anchorEl.classList.remove("is-busy");

      const status = await shareFilesOrFallback([file], anchorEl, originalLabel, href);
      if (status === "retry_tap") {
        anchorEl.classList.add("is-ready");
        setButtonLabel(anchorEl, "已就绪，点此保存到相册");
        showToast("文件已准备好，轻点绿色按钮保存到相册");
      } else {
        setButtonLabel(anchorEl, originalLabel);
      }
    } catch (err) {
      anchorEl.classList.remove("is-busy", "is-ready");
      setButtonLabel(anchorEl, originalLabel);
      showToast(err.message || "获取文件失败，请重试");
    }
  }

  /**
   * iOS 多图一键批量保存到相册（直接多文件 Share Sheet ->「存储 N 张图像」，无需解压 ZIP）
   */
  async function handleBatchPhotoSaveClick(event) {
    if (!shouldUseNativeShare() && !isStandalonePWA) {
      return;
    }
    if (!currentPhotosForBatch.length) return;
    event.preventDefault();

    const anchorEl = els.btnZipDownload;
    const cacheKey = `batch:${currentResult ? currentResult.tweet_id : ""}`;
    const originalLabel = anchorEl.dataset.origLabel || getButtonLabel(anchorEl);
    anchorEl.dataset.origLabel = originalLabel;

    if (readyFileCache.has(cacheKey)) {
      const cachedFiles = readyFileCache.get(cacheKey);
      try {
        await shareFilesOrFallback(cachedFiles, anchorEl, originalLabel, "");
      } catch (err) {
        showToast(err.message || "批量保存失败");
      }
      return;
    }

    anchorEl.classList.add("is-busy");
    const total = currentPhotosForBatch.length;
    let doneCount = 0;
    setButtonLabel(anchorEl, `正在获取原图 (0/${total})…`);

    try {
      const files = await Promise.all(
        currentPhotosForBatch.map(async (photo) => {
          const file = await fetchAsFile(photo.best_download_url || photo.best_url, "photo");
          doneCount += 1;
          setButtonLabel(anchorEl, `正在获取原图 (${doneCount}/${total})…`);
          return file;
        })
      );
      readyFileCache.set(cacheKey, files);
      anchorEl.classList.remove("is-busy");

      const status = await shareFilesOrFallback(files, anchorEl, originalLabel, "");
      if (status === "retry_tap") {
        anchorEl.classList.add("is-ready");
        setButtonLabel(anchorEl, `已就绪，点此保存全部 ${total} 张到相册`);
        showToast(`全部 ${total} 张原图已备好，轻点绿色按钮存入相册`);
      } else {
        setButtonLabel(anchorEl, originalLabel);
      }
    } catch (err) {
      anchorEl.classList.remove("is-busy", "is-ready");
      setButtonLabel(anchorEl, originalLabel);
      showToast(err.message || "批量拉取原图失败");
    }
  }

  function bindSmartSave(anchorEl, kind) {
    anchorEl.dataset.saveKind = kind;
    delete anchorEl.dataset.origLabel;
    anchorEl.classList.remove("is-busy", "is-ready");
  }

  function updatePasteButton() {
    const hasText = Boolean(els.urlInput.value.trim());
    els.btnPasteClear.textContent = hasText ? "清空" : "粘贴";
    els.btnPasteClear.hidden = !hasText && clipboardPermission?.state !== "granted";
  }

  async function initPasteButton() {
    updatePasteButton();
    if (!navigator.clipboard?.readText || !navigator.permissions?.query) return;
    try {
      clipboardPermission = await navigator.permissions.query({ name: "clipboard-read" });
      clipboardPermission.onchange = updatePasteButton;
      updatePasteButton();
    } catch {
      // Safari 等浏览器只使用输入框的原生粘贴，避免触发额外的读取确认。
    }
  }

  function parsePastedLink(text) {
    // 只自动提交链接，避免将分享文案或无关的剪贴板内容发给服务端。
    const tweet = text.match(
      /(?:https?:\/\/|\b)(?:www\.|mobile\.)?(?:x\.com|twitter\.com|fxtwitter\.com|vxtwitter\.com|fixupx\.com|fixvx\.com)\/(?:i\/web\/|[\w-]+\/)?status(?:es)?\/\d+/i
    );
    const link = tweet || text.match(/https?:\/\/(?:www\.)?t\.co\/[a-z0-9]+/i);
    if (link) runParse(link[0]);
  }

  async function refreshStatus() {
    try {
      const resp = await fetch("/api/status");
      if (!resp.ok) return;
      serverStatus = await resp.json();

      if (els.statusCookieText) {
        els.statusCookieText.textContent = serverStatus.cookies_configured
          ? `已加载 (${serverStatus.cookies_path})`
          : "未配置（默认走公开接口）";
      }
      if (els.statusYtdlpText) {
        els.statusYtdlpText.textContent = serverStatus.ytdlp_version || "—";
      }
    } catch {
      // 忽略网络瞬断
    }
  }

  function showError(message, needCookies = false) {
    els.errorMessage.textContent = message;
    els.btnErrorCookieHelp.classList.toggle("hidden", !needCookies);
    els.errorBox.classList.remove("hidden");
  }

  function clearError() {
    els.errorBox.classList.add("hidden");
  }

  function setActiveParse(controller) {
    activeParse = controller;
    els.btnSubmit.disabled = Boolean(controller);
    els.btnSubmit.classList.toggle("loading", Boolean(controller));
  }

  function resetResult() {
    activeParse?.abort();
    setActiveParse(null);
    currentResult = null;
    currentPhotosForBatch = [];
    readyFileCache.clear();
    clearError();
    els.previewVideo.pause();
    els.previewVideo.removeAttribute("src");
    els.previewVideo.removeAttribute("poster");
    els.previewVideo.load();
    els.previewImage.removeAttribute("src");
    els.formatsList.innerHTML = "";
    els.photoGrid.innerHTML = "";
    els.mediaTabs.innerHTML = "";
    els.btnBestDownload.classList.remove("is-busy", "is-ready");
    els.btnSecondaryAction.classList.remove("is-busy", "is-ready");
    els.btnZipDownload.classList.remove("is-busy", "is-ready");
    els.resultStage.classList.add("hidden");
    if (els.featureGrid) els.featureGrid.classList.remove("hidden");
  }

  function extractTweetIdFromText(text) {
    const m = String(text || "").match(/status(?:es)?\/(\d+)/i);
    return m ? m[1] : "";
  }

  function renderPhotoGallery(photos, zipUrl) {
    currentPhotosForBatch = photos;
    els.galleryStage.classList.remove("hidden");
    els.singleStage.classList.add("hidden");
    els.previewVideo.pause();

    if (zipUrl || photos.length > 1) {
      els.btnZipDownload.href = zipUrl || "#";
      delete els.btnZipDownload.dataset.origLabel;
      els.btnZipDownload.classList.remove("is-busy", "is-ready");
      els.zipDownloadLabel.textContent = shouldUseNativeShare()
        ? `一键保存全部原图到相册 (${photos.length} 张)`
        : `一键打包全部原图 (${photos.length} 张 ZIP)`;
      els.btnZipDownload.classList.remove("hidden");
    } else {
      els.btnZipDownload.classList.add("hidden");
    }

    els.photoGrid.innerHTML = "";
    photos.forEach((photo, idx) => {
      const card = document.createElement("div");
      card.className = "photo-card";

      const res = photo.width && photo.height ? `${photo.width}×${photo.height}` : `图片 ${idx + 1}`;
      card.innerHTML = `
        <div class="photo-thumb-wrap">
          <img src="${photo.best_preview_url || photo.thumbnail_url || photo.best_url}" alt="推文图片 ${idx + 1}" loading="lazy" />
          <span class="photo-res-tag">${res}</span>
        </div>
        <div class="photo-card-actions">
          <a class="photo-dl-link" href="${photo.best_download_url || photo.best_url}" download>保存原图</a>
          <button type="button" class="photo-copy-btn">复制</button>
        </div>
      `;
      const dlLink = card.querySelector(".photo-dl-link");
      bindSmartSave(dlLink, "photo");
      dlLink.addEventListener("click", (e) => handleSmartSaveClick(e, dlLink, "photo"));

      card.querySelector(".photo-copy-btn").addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(photo.best_url || "");
          showToast(`已复制第 ${idx + 1} 张原图链接`);
        } catch {
          showToast("复制失败");
        }
      });
      els.photoGrid.appendChild(card);
    });
  }

  function renderMediaAt(items, index) {
    if (!items.length) return;
    const item = items[index];

    Array.from(els.mediaTabs.children).forEach((btn, idx) => {
      btn.classList.toggle("active", idx === index);
    });

    const isPhoto = item.type === "photo";
    const isGif = item.type === "gif";
    const hasGifConvert = Boolean(item.gif_download_url);

    if (isPhoto) {
      els.previewVideo.pause();
      els.previewVideo.removeAttribute("src");
      els.previewVideo.classList.add("hidden");
      els.previewImage.src = item.best_preview_url || item.best_url;
      els.previewImage.classList.remove("hidden");
    } else {
      els.previewImage.classList.add("hidden");
      els.previewVideo.poster = item.thumbnail_url || "";
      els.previewVideo.src = item.best_preview_url || item.best_url;
      els.previewVideo.loop = isGif;
      els.previewVideo.muted = isGif;
      els.previewVideo.autoplay = isGif;
      els.previewVideo.classList.remove("hidden");
    }

    const bestFmt = (item.formats && item.formats[0]) || null;
    const badgeParts = [];
    if (isGif) badgeParts.push("GIF 动图");
    else if (isPhoto) badgeParts.push("原图");
    if (bestFmt && bestFmt.resolution) badgeParts.push(bestFmt.resolution);
    const dur = formatDuration(item.duration);
    if (dur && !isGif) badgeParts.push(dur);
    els.viewerBadge.textContent = badgeParts.join("  ") || (isPhoto ? "原图" : "MP4");
    els.viewerBadge.classList.toggle("hidden", !els.viewerBadge.textContent);

    els.btnSecondaryAction.classList.add("hidden");
    if (isPhoto) {
      els.btnBestDownload.href = item.best_download_url || item.best_url;
      bindSmartSave(els.btnBestDownload, "photo");
      const bestSize = bestFmt ? formatFileSize(bestFmt.file_size) : "";
      els.bestDownloadLabel.textContent = bestSize ? `保存无压缩原图 (${bestSize})` : "保存无压缩原图";
      els.formatsHeading.textContent = "图片尺寸";
    } else if (isGif && hasGifConvert) {
      els.btnBestDownload.href = item.gif_download_url;
      bindSmartSave(els.btnBestDownload, "gif");
      els.bestDownloadLabel.textContent = "保存真实 GIF 动图";
      els.btnSecondaryAction.href = item.best_download_url || item.best_url;
      bindSmartSave(els.btnSecondaryAction, "video");
      setButtonLabel(els.btnSecondaryAction, "保存原 MP4");
      els.btnSecondaryAction.classList.remove("hidden");
      els.formatsHeading.textContent = "更多格式";
    } else {
      els.btnBestDownload.href = item.best_download_url || item.best_url;
      bindSmartSave(els.btnBestDownload, "video");
      const qLabel = bestFmt ? bestFmt.quality_label : "MP4";
      const bestSize = bestFmt ? formatFileSize(bestFmt.file_size) : "";
      els.bestDownloadLabel.textContent = bestSize
        ? `保存最高清 (${qLabel} · ${bestSize})`
        : `保存最高清 (${qLabel})`;
      if (hasGifConvert) {
        els.btnSecondaryAction.href = item.gif_download_url;
        bindSmartSave(els.btnSecondaryAction, "gif");
        setButtonLabel(els.btnSecondaryAction, "转存 GIF");
        els.btnSecondaryAction.classList.remove("hidden");
      }
      els.formatsHeading.textContent = "可选清晰度";
    }
    els.btnCopyBestUrl.dataset.url = item.best_url || "";

    els.formatsList.innerHTML = "";
    if (isGif && hasGifConvert) {
      const gifLi = document.createElement("li");
      gifLi.className = "format-row";
      const resStr = item.width && item.height ? `${item.width}×${item.height}` : "原始尺寸";
      gifLi.innerHTML = `
        <div class="format-info">
          <div class="format-title">标准 GIF 动图 <span class="best-pill">推荐</span></div>
          <div class="format-sub">${resStr} / 18fps / 真实 .gif 文件</div>
        </div>
        <a class="row-download-btn" href="${item.gif_download_url}" download>下载</a>
      `;
      const gifDl = gifLi.querySelector(".row-download-btn");
      bindSmartSave(gifDl, "gif");
      gifDl.addEventListener("click", (e) => handleSmartSaveClick(e, gifDl, "gif"));
      els.formatsList.appendChild(gifLi);
    }

    (item.formats || []).forEach((fmt) => {
      const li = document.createElement("li");
      li.className = "format-row";

      const info = document.createElement("div");
      info.className = "format-info";

      const title = document.createElement("div");
      title.className = "format-title";
      title.textContent = isGif ? "X 原始循环视频" : fmt.quality_label || "MP4";
      if (fmt.is_best && !isGif) {
        const pill = document.createElement("span");
        pill.className = "best-pill";
        pill.textContent = "最高清";
        title.appendChild(pill);
      }

      const subParts = [];
      if (fmt.resolution && fmt.resolution !== fmt.quality_label) subParts.push(fmt.resolution);
      const sizeStr = formatFileSize(fmt.file_size);
      if (sizeStr) {
        subParts.push(sizeStr);
      } else {
        const br = formatBitrate(fmt.bitrate);
        if (br) subParts.push(br);
      }
      if (fmt.container) subParts.push(fmt.container.toUpperCase());

      const sub = document.createElement("div");
      sub.className = "format-sub";
      sub.textContent = subParts.join(" / ");

      info.appendChild(title);
      info.appendChild(sub);

      const dl = document.createElement("a");
      dl.className = "row-download-btn";
      dl.href = fmt.download_url || fmt.url;
      dl.setAttribute("download", "");
      dl.textContent = "下载";
      const fmtKind = isPhoto ? "photo" : "video";
      bindSmartSave(dl, fmtKind);
      dl.addEventListener("click", (e) => handleSmartSaveClick(e, dl, fmtKind));

      li.appendChild(info);
      li.appendChild(dl);
      els.formatsList.appendChild(li);
    });
  }

  function renderResult(data) {
    currentResult = data;
    if (els.featureGrid) els.featureGrid.classList.add("hidden");
    els.resultStage.classList.remove("hidden");

    const allMedia = data.media || [];
    const photos = allMedia.filter((m) => m.type === "photo");
    const nonPhotos = allMedia.filter((m) => m.type !== "photo");

    if (photos.length > 1 && nonPhotos.length === 0) {
      renderPhotoGallery(photos, data.photos_zip_url);
    } else {
      currentPhotosForBatch = [];
      els.galleryStage.classList.add("hidden");
      els.singleStage.classList.remove("hidden");

      els.mediaTabs.innerHTML = "";
      if (allMedia.length > 1) {
        els.mediaTabs.classList.remove("hidden");
        allMedia.forEach((m, idx) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "media-tab";
          const typeLabel = m.type === "photo" ? "图片" : m.type === "gif" ? "GIF" : "视频";
          btn.textContent = `${typeLabel} ${idx + 1}`;
          btn.addEventListener("click", () => renderMediaAt(allMedia, idx));
          els.mediaTabs.appendChild(btn);
        });
      } else {
        els.mediaTabs.classList.add("hidden");
      }

      renderMediaAt(allMedia, 0);
    }

    if (data.author_avatar) {
      els.authorAvatar.src = data.author_avatar;
      els.authorAvatar.classList.remove("hidden");
    } else {
      els.authorAvatar.classList.add("hidden");
    }
    els.authorName.textContent = data.author_name || "X 用户";
    els.authorHandle.textContent = data.author_handle ? `@${data.author_handle}` : "";
    els.engineTag.textContent = engineDisplayName(data.engine, data.used_cookies);
    els.tweetText.textContent = data.text || data.tweet_url;

    els.resultStage.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function loadHistory() {
    try {
      return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    } catch {
      return [];
    }
  }

  function saveHistory(data) {
    const first = (data.media && data.media[0]) || {};
    const bestFmt = (first.formats && first.formats[0]) || {};
    const count = (data.media || []).length;
    const typeTag =
      first.type === "photo"
        ? count > 1
          ? `${count} 张原图`
          : "原图"
        : first.type === "gif"
          ? "GIF 动图"
          : bestFmt.resolution || bestFmt.quality_label || "MP4";
    const item = {
      tweet_id: data.tweet_id,
      tweet_url: data.tweet_url,
      author: data.author_name || data.author_handle || "X 媒体",
      text: (data.text || "").replace(/\s+/g, " ").slice(0, 72),
      thumb: first.thumbnail_url || "",
      quality: typeTag,
      ts: Date.now(),
    };
    const list = loadHistory().filter((x) => x.tweet_id !== item.tweet_id);
    list.unshift(item);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, MAX_HISTORY)));
    historyPage = 1;
    renderHistory();
  }

  function renderHistory() {
    const list = loadHistory().slice(0, MAX_HISTORY);
    const total = list.length;
    els.historySection.classList.toggle("hidden", !total);
    if (els.historyCount) {
      els.historyCount.textContent = total ? `${total} / ${MAX_HISTORY}` : "";
    }
    els.historyList.innerHTML = "";
    if (!total) {
      if (els.historyFooter) {
        els.historyFooter.innerHTML = "";
        els.historyFooter.classList.add("hidden");
      }
      return;
    }

    const totalPages = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));
    if (historyPage > totalPages) historyPage = totalPages;

    let visibleItems;
    if (!historyExpanded) {
      visibleItems = list.slice(0, HISTORY_COLLAPSED_COUNT);
    } else {
      const start = (historyPage - 1) * HISTORY_PAGE_SIZE;
      visibleItems = list.slice(start, start + HISTORY_PAGE_SIZE);
    }

    visibleItems.forEach((item) => {
      const li = document.createElement("li");
      li.className = "history-item";
      li.innerHTML = `
        ${item.thumb ? `<img class="history-thumb" src="${item.thumb}" alt="" loading="lazy" />` : `<div class="history-thumb"></div>`}
        <div class="history-meta">
          <div class="history-title"></div>
          <div class="history-sub"></div>
        </div>
      `;
      li.querySelector(".history-title").textContent = item.text || item.tweet_url;
      li.querySelector(".history-sub").textContent = `${item.author}  ${item.quality}`;
      li.addEventListener("click", () => {
        els.urlInput.value = item.tweet_url;
        updatePasteButton();
        runParse(item.tweet_url);
      });
      els.historyList.appendChild(li);
    });

    if (!els.historyFooter) return;
    els.historyFooter.innerHTML = "";
    if (total <= HISTORY_COLLAPSED_COUNT) {
      historyExpanded = false;
      els.historyFooter.classList.add("hidden");
      return;
    }

    els.historyFooter.classList.remove("hidden");
    if (!historyExpanded) {
      const expandBtn = document.createElement("button");
      expandBtn.type = "button";
      expandBtn.className = "pager-btn";
      expandBtn.textContent = `展开更多历史（共 ${total} 条）`;
      expandBtn.addEventListener("click", () => {
        historyExpanded = true;
        historyPage = 1;
        renderHistory();
      });
      els.historyFooter.appendChild(expandBtn);
      return;
    }

    if (totalPages > 1) {
      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "pager-btn";
      prevBtn.textContent = "上一页";
      prevBtn.disabled = historyPage <= 1;
      prevBtn.addEventListener("click", () => {
        if (historyPage > 1) {
          historyPage -= 1;
          renderHistory();
        }
      });

      const info = document.createElement("span");
      info.className = "pager-info";
      info.textContent = `第 ${historyPage} / ${totalPages} 页`;

      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "pager-btn";
      nextBtn.textContent = "下一页";
      nextBtn.disabled = historyPage >= totalPages;
      nextBtn.addEventListener("click", () => {
        if (historyPage < totalPages) {
          historyPage += 1;
          renderHistory();
        }
      });

      els.historyFooter.appendChild(prevBtn);
      els.historyFooter.appendChild(info);
      els.historyFooter.appendChild(nextBtn);
    }

    const collapseBtn = document.createElement("button");
    collapseBtn.type = "button";
    collapseBtn.className = "pager-btn";
    collapseBtn.textContent = "收起";
    collapseBtn.addEventListener("click", () => {
      historyExpanded = false;
      historyPage = 1;
      renderHistory();
    });
    els.historyFooter.appendChild(collapseBtn);
  }

  async function runParse(rawUrl) {
    const input = (rawUrl || els.urlInput.value || "").trim();
    if (!input) {
      resetResult();
      showError("请先粘贴一条 x.com 推文链接");
      return;
    }

    resetResult();
    const controller = new AbortController();
    setActiveParse(controller);
    const { signal } = controller;

    const engine = els.chkForceYtdlp.checked ? "ytdlp" : "auto";
    const params = new URLSearchParams({ url: input, engine });

    try {
      const resp = await fetch(`/api/parse?${params.toString()}`, { signal });
      const payload = await resp.json().catch(() => ({}));
      if (signal.aborted) return;

      if (!resp.ok || !payload.ok) {
        showError(payload.error || "解析失败，请稍后重试。", Boolean(payload.need_cookies));
        return;
      }

      renderResult(payload.data);
      saveHistory(payload.data);
    } catch (err) {
      if (!signal.aborted) showError(`网络请求异常：${err.message || err}`);
    } finally {
      if (!signal.aborted) setActiveParse(null);
    }
  }

  if (els.btnThemeToggle) {
    els.btnThemeToggle.addEventListener("click", toggleTheme);
  }

  els.btnBestDownload.addEventListener("click", (e) =>
    handleSmartSaveClick(e, els.btnBestDownload, els.btnBestDownload.dataset.saveKind || "video")
  );
  els.btnSecondaryAction.addEventListener("click", (e) =>
    handleSmartSaveClick(e, els.btnSecondaryAction, els.btnSecondaryAction.dataset.saveKind || "video")
  );
  els.btnZipDownload.addEventListener("click", (e) => handleBatchPhotoSaveClick(e));

  els.form.addEventListener("submit", (e) => {
    e.preventDefault();
    runParse();
  });

  els.urlInput.addEventListener("input", (event) => {
    updatePasteButton();
    const val = els.urlInput.value.trim();
    if (!val || activeParse) resetResult();
    if (currentResult) {
      const typedId = extractTweetIdFromText(val);
      if (!typedId || typedId !== currentResult.tweet_id) {
        resetResult();
      }
    }
    if (event.inputType === "insertFromPaste") parsePastedLink(val);
  });

  els.btnPasteClear.addEventListener("click", async () => {
    if (els.urlInput.value.trim()) {
      els.urlInput.value = "";
      updatePasteButton();
      resetResult();
      els.urlInput.focus();
      return;
    }
    if (clipboardPermission?.state !== "granted") return;
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (els.urlInput.value.trim()) return;
      if (text) {
        els.urlInput.value = text;
        updatePasteButton();
        if (/^\d{10,22}$/.test(text)) {
          runParse(text);
        } else {
          parsePastedLink(text);
        }
      } else {
        showToast("剪贴板为空");
      }
    } catch {
      showToast("请在输入框中直接粘贴");
      els.urlInput.focus();
    }
  });

  els.btnCopyBestUrl.addEventListener("click", async () => {
    const url = els.btnCopyBestUrl.dataset.url;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      showToast("已复制直链");
    } catch {
      showToast("复制失败，请长按下载按钮复制");
    }
  });

  els.btnClearHistory.addEventListener("click", () => {
    localStorage.removeItem(HISTORY_KEY);
    historyExpanded = false;
    historyPage = 1;
    renderHistory();
    showToast("已清空解析历史");
  });

  els.btnErrorCookieHelp.addEventListener("click", () => {
    refreshStatus();
    els.cookieDialog.showModal();
  });

  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById(btn.dataset.close)?.close();
    });
  });

  [els.cookieDialog, els.imageFallbackDialog].forEach((dlg) => {
    if (!dlg) return;
    dlg.addEventListener("click", (e) => {
      if (e.target === dlg) dlg.close();
    });
  });

  const queryUrl = new URLSearchParams(window.location.search).get("url");
  if (queryUrl) {
    els.urlInput.value = queryUrl;
    updatePasteButton();
    runParse(queryUrl);
  }

  initTheme();
  initPasteButton();
  renderHistory();

  // 将非关键后台任务延后到首帧渲染完成之后，避免冷启动时抢占主线程与网络
  const schedulePostBoot = () => {
    setTimeout(() => {
      if ("serviceWorker" in navigator) {
        // 使用带版本号的 SW URL 穿透 Cloudflare 对 .js 的默认边缘缓存
        navigator.serviceWorker.register("/sw.js?v=20", { scope: "/", updateViaCache: "none" }).catch(() => {});
      }
      refreshStatus();
    }, 150);
  };
  if (document.readyState === "complete") {
    schedulePostBoot();
  } else {
    window.addEventListener("load", schedulePostBoot, { once: true });
  }
})();
