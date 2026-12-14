(() => {
  const HISTORY_KEY = "xsave_history_v1";
  const TOKEN_KEY = "xsave_api_token";

  const els = {
    form: document.getElementById("parseForm"),
    urlInput: document.getElementById("urlInput"),
    btnPasteClear: document.getElementById("btnPasteClear"),
    btnSubmit: document.getElementById("btnSubmit"),
    chkForceYtdlp: document.getElementById("chkForceYtdlp"),
    btnAuthTrigger: document.getElementById("btnAuthTrigger"),
    authBar: document.getElementById("authBar"),
    tokenInput: document.getElementById("tokenInput"),
    btnSaveToken: document.getElementById("btnSaveToken"),
    errorBox: document.getElementById("errorBox"),
    errorTitle: document.getElementById("errorTitle"),
    errorMessage: document.getElementById("errorMessage"),
    btnErrorCookieHelp: document.getElementById("btnErrorCookieHelp"),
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
    historyList: document.getElementById("historyList"),
    btnClearHistory: document.getElementById("btnClearHistory"),
    btnShortcutModal: document.getElementById("btnShortcutModal"),
    shortcutDialog: document.getElementById("shortcutDialog"),
    cookieDialog: document.getElementById("cookieDialog"),
    btnInstallShortcut: document.getElementById("btnInstallShortcut"),
    installShortcutLabel: document.getElementById("installShortcutLabel"),
    serverOriginLabel: document.getElementById("serverOriginLabel"),
    serverOriginPreview: document.getElementById("serverOriginPreview"),
    btnCopyServerOrigin: document.getElementById("btnCopyServerOrigin"),
    shortcutEndpointPreview: document.getElementById("shortcutEndpointPreview"),
    btnCopyShortcutEndpoint: document.getElementById("btnCopyShortcutEndpoint"),
    statusCookieText: document.getElementById("statusCookieText"),
    statusYtdlpText: document.getElementById("statusYtdlpText"),
    toast: document.getElementById("toast"),
  };

  let currentResult = null;
  let serverStatus = { auth_required: false, cookies_configured: false, ytdlp_version: "—", ffmpeg_available: false };
  let toastTimer = null;

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove("show"), 2200);
  }

  function getSavedToken() {
    return localStorage.getItem(TOKEN_KEY) || "";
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

  function updatePasteButton() {
    els.btnPasteClear.textContent = els.urlInput.value.trim() ? "清空" : "粘贴";
  }

  function updateShortcutPreview() {
    const isLoopback = ["127.0.0.1", "localhost", "::1"].includes(window.location.hostname);
    const displayOrigin = isLoopback ? "http://你的服务器IP:8765" : window.location.origin;
    const token = getSavedToken();
    const tokenPart = token ? `&token=${encodeURIComponent(token)}` : "";
    if (els.serverOriginLabel) {
      els.serverOriginLabel.textContent = isLoopback
        ? "服务器地址（示例，请替换为你的实际 IP 或域名）"
        : "导入时填写的服务器地址（当前服务）";
    }
    if (els.serverOriginPreview) {
      els.serverOriginPreview.textContent = displayOrigin;
    }
    els.shortcutEndpointPreview.textContent = `${displayOrigin}/api/shortcut?format=text&url={URL}${tokenPart}`;
    if (els.btnInstallShortcut && els.installShortcutLabel) {
      if (serverStatus.shortcut_url) {
        els.btnInstallShortcut.href = serverStatus.shortcut_url;
        els.btnInstallShortcut.target = "_blank";
        els.btnInstallShortcut.rel = "noopener noreferrer";
        els.btnInstallShortcut.removeAttribute("download");
        els.installShortcutLabel.textContent = "在快捷指令中一键添加";
      } else {
        els.btnInstallShortcut.href = "/static/XSave.shortcut";
        els.btnInstallShortcut.removeAttribute("target");
        els.btnInstallShortcut.setAttribute("download", "XSave.shortcut");
        els.installShortcutLabel.textContent = "下载 XSave 快捷指令";
      }
    }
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

      if (serverStatus.auth_required) {
        els.btnAuthTrigger.classList.remove("hidden");
        if (!getSavedToken()) {
          els.authBar.classList.remove("hidden");
        }
      }
      updateShortcutPreview();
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

  function renderPhotoGallery(photos, zipUrl) {
    els.galleryStage.classList.remove("hidden");
    els.singleStage.classList.add("hidden");
    els.previewVideo.pause();

    if (zipUrl) {
      els.btnZipDownload.href = zipUrl;
      els.zipDownloadLabel.textContent = `一键打包全部原图 (${photos.length} 张 ZIP)`;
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

    // 按媒体真实类型自动呈现最佳主动作
    els.btnSecondaryAction.classList.add("hidden");
    if (isPhoto) {
      els.btnBestDownload.href = item.best_download_url || item.best_url;
      const bestSize = bestFmt ? formatFileSize(bestFmt.file_size) : "";
      els.bestDownloadLabel.textContent = bestSize ? `保存无压缩原图 (${bestSize})` : "保存无压缩原图";
      els.formatsHeading.textContent = "图片尺寸";
    } else if (isGif && hasGifConvert) {
      els.btnBestDownload.href = item.gif_download_url;
      els.bestDownloadLabel.textContent = "保存真实 GIF 动图";
      els.btnSecondaryAction.href = item.best_download_url || item.best_url;
      els.btnSecondaryAction.textContent = "保存原 MP4";
      els.btnSecondaryAction.classList.remove("hidden");
      els.formatsHeading.textContent = "更多格式";
    } else {
      els.btnBestDownload.href = item.best_download_url || item.best_url;
      const qLabel = bestFmt ? bestFmt.quality_label : "MP4";
      const bestSize = bestFmt ? formatFileSize(bestFmt.file_size) : "";
      els.bestDownloadLabel.textContent = bestSize
        ? `保存最高清 (${qLabel} · ${bestSize})`
        : `保存最高清 (${qLabel})`;
      if (hasGifConvert) {
        els.btnSecondaryAction.href = item.gif_download_url;
        els.btnSecondaryAction.textContent = "转存 GIF";
        els.btnSecondaryAction.classList.remove("hidden");
      }
      els.formatsHeading.textContent = "可选清晰度";
    }
    els.btnCopyBestUrl.dataset.url = item.best_url || "";

    // 清晰度 / 格式列表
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

      li.appendChild(info);
      li.appendChild(dl);
      els.formatsList.appendChild(li);
    });
  }

  function renderResult(data) {
    currentResult = data;
    els.resultStage.classList.remove("hidden");

    const allMedia = data.media || [];
    const photos = allMedia.filter((m) => m.type === "photo");
    const nonPhotos = allMedia.filter((m) => m.type !== "photo");

    // 纯多图推文自动使用画廊视图 + 一键 ZIP 打包
    if (photos.length > 1 && nonPhotos.length === 0) {
      renderPhotoGallery(photos, data.photos_zip_url);
    } else {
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

    // 推文元数据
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
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 8)));
    renderHistory();
  }

  function renderHistory() {
    const list = loadHistory();
    els.historySection.classList.toggle("hidden", !list.length);
    els.historyList.innerHTML = "";
    list.forEach((item) => {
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
  }

  async function runParse(rawUrl) {
    const input = (rawUrl || els.urlInput.value || "").trim();
    if (!input) {
      showError("请先粘贴一条 x.com 推文链接");
      return;
    }

    clearError();
    els.btnSubmit.disabled = true;
    els.btnSubmit.classList.add("loading");

    const engine = els.chkForceYtdlp.checked ? "ytdlp" : "auto";
    const params = new URLSearchParams({ url: input, engine });
    const headers = {};
    const token = getSavedToken();
    if (token) headers["X-API-Key"] = token;

    try {
      const resp = await fetch(`/api/parse?${params.toString()}`, { headers });
      const payload = await resp.json().catch(() => ({}));

      if (resp.status === 401) {
        els.authBar.classList.remove("hidden");
        showError("服务端已启用 API_TOKEN 保护，请在上方输入正确密钥后重试。");
        return;
      }

      if (!resp.ok || !payload.ok) {
        showError(payload.error || "解析失败，请稍后重试。", Boolean(payload.need_cookies));
        return;
      }

      renderResult(payload.data);
      saveHistory(payload.data);
    } catch (err) {
      showError(`网络请求异常：${err.message || err}`);
    } finally {
      els.btnSubmit.disabled = false;
      els.btnSubmit.classList.remove("loading");
    }
  }

  els.form.addEventListener("submit", (e) => {
    e.preventDefault();
    runParse();
  });

  els.urlInput.addEventListener("input", updatePasteButton);

  els.btnPasteClear.addEventListener("click", async () => {
    if (els.urlInput.value.trim()) {
      els.urlInput.value = "";
      updatePasteButton();
      els.urlInput.focus();
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        els.urlInput.value = text.trim();
        updatePasteButton();
        runParse(text.trim());
      } else {
        showToast("剪贴板为空");
      }
    } catch {
      showToast("请长按输入框手动粘贴");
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

  els.btnAuthTrigger.addEventListener("click", () => {
    els.authBar.classList.toggle("hidden");
    els.tokenInput.value = getSavedToken();
  });

  els.btnSaveToken.addEventListener("click", () => {
    localStorage.setItem(TOKEN_KEY, els.tokenInput.value.trim());
    els.authBar.classList.add("hidden");
    updateShortcutPreview();
    showToast("密钥已保存在当前浏览器");
  });

  els.btnClearHistory.addEventListener("click", () => {
    localStorage.removeItem(HISTORY_KEY);
    renderHistory();
    showToast("已清空解析历史");
  });

  els.btnShortcutModal.addEventListener("click", () => {
    updateShortcutPreview();
    els.shortcutDialog.showModal();
  });

  els.btnErrorCookieHelp.addEventListener("click", () => {
    refreshStatus();
    els.cookieDialog.showModal();
  });

  if (els.btnCopyServerOrigin) {
    els.btnCopyServerOrigin.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(els.serverOriginPreview.textContent);
        showToast("已复制服务器地址");
      } catch {
        showToast("复制失败");
      }
    });
  }

  els.btnCopyShortcutEndpoint.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(els.shortcutEndpointPreview.textContent);
      showToast("已复制快捷指令接口地址");
    } catch {
      showToast("复制失败");
    }
  });

  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById(btn.dataset.close)?.close();
    });
  });

  [els.shortcutDialog, els.cookieDialog].forEach((dlg) => {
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

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  updatePasteButton();
  updateShortcutPreview();
  renderHistory();
  refreshStatus();
})();
