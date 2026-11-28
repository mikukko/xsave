(() => {
  const HISTORY_KEY = "xsave_history_v1";
  const TOKEN_KEY = "xsave_api_token";

  const MODE_META = {
    video: {
      headline: "保存 X 原画质视频",
      subcopy: "粘贴推文链接或分享文案，自动提取最高清 MP4，优先通过多路公开接口解析。",
      placeholder: "粘贴含视频的 x.com / twitter.com 推文链接",
    },
    gif: {
      headline: "下载 X GIF 动图",
      subcopy: "将 X 的循环视频实时转为真实 .gif 动图（同时支持保存原 MP4，20 秒内短视频亦可转 GIF）。",
      placeholder: "粘贴含 GIF 或短视频的推文链接",
    },
    image: {
      headline: "保存 X 无压缩原图",
      subcopy: "自动提取推文中的全部无损原图（Orig），支持多图画廊预览与一键打包 ZIP 下载。",
      placeholder: "粘贴含图片的 x.com / twitter.com 推文链接",
    },
  };

  const els = {
    modeTabs: document.querySelectorAll(".mode-tab"),
    modeHeadline: document.getElementById("modeHeadline"),
    modeSubcopy: document.getElementById("modeSubcopy"),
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
    shortcutEndpointPreview: document.getElementById("shortcutEndpointPreview"),
    btnCopyShortcutEndpoint: document.getElementById("btnCopyShortcutEndpoint"),
    statusCookieText: document.getElementById("statusCookieText"),
    statusYtdlpText: document.getElementById("statusYtdlpText"),
    toast: document.getElementById("toast"),
  };

  let activeMode = "video"; // video | gif | image
  let currentResult = null;
  let currentMediaIndex = 0;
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

  function setMode(mode, rerender = true) {
    if (!MODE_META[mode]) return;
    activeMode = mode;
    els.modeTabs.forEach((btn) => {
      const isAct = btn.dataset.mode === mode;
      btn.classList.toggle("active", isAct);
      btn.setAttribute("aria-selected", String(isAct));
    });
    const meta = MODE_META[mode];
    els.modeHeadline.textContent = meta.headline;
    els.modeSubcopy.textContent = meta.subcopy;
    els.urlInput.placeholder = meta.placeholder;
    updateShortcutPreview();
    if (rerender && currentResult) {
      renderResult(currentResult, false);
    }
  }

  function updatePasteButton() {
    els.btnPasteClear.textContent = els.urlInput.value.trim() ? "清空" : "粘贴";
  }

  function updateShortcutPreview() {
    const origin = window.location.origin;
    const token = getSavedToken();
    const tokenPart = token ? `&token=${encodeURIComponent(token)}` : "";
    let extra = "";
    if (activeMode === "gif") extra = "&media_type=gif&as_gif=1";
    else if (activeMode === "image") extra = "&media_type=photo";
    els.shortcutEndpointPreview.textContent = `${origin}/api/shortcut?format=text${extra}&url={URL}${tokenPart}`;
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
    currentMediaIndex = index;
    const item = items[index];

    Array.from(els.mediaTabs.children).forEach((btn, idx) => {
      btn.classList.toggle("active", idx === index);
    });

    const isPhoto = item.type === "photo";
    const isGif = item.type === "gif";
    const preferGif = (activeMode === "gif" || isGif) && Boolean(item.gif_download_url);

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
      els.previewVideo.loop = isGif || activeMode === "gif";
      els.previewVideo.muted = isGif;
      els.previewVideo.autoplay = isGif;
      els.previewVideo.classList.remove("hidden");
    }

    const bestFmt = (item.formats && item.formats[0]) || null;
    const badgeParts = [];
    if (isGif) badgeParts.push("GIF");
    if (bestFmt && bestFmt.resolution) badgeParts.push(bestFmt.resolution);
    const dur = formatDuration(item.duration);
    if (dur && !isGif) badgeParts.push(dur);
    els.viewerBadge.textContent = badgeParts.join("  ") || (isPhoto ? "原图" : "MP4");
    els.viewerBadge.classList.toggle("hidden", !els.viewerBadge.textContent);

    // 主按钮 + 次级按钮逻辑
    els.btnSecondaryAction.classList.add("hidden");
    if (isPhoto) {
      els.btnBestDownload.href = item.best_download_url || item.best_url;
      els.bestDownloadLabel.textContent = "保存无压缩原图";
      els.formatsHeading.textContent = "图片尺寸";
    } else if (preferGif) {
      els.btnBestDownload.href = item.gif_download_url;
      els.bestDownloadLabel.textContent = "保存真实 GIF 动图";
      els.btnSecondaryAction.href = item.best_download_url || item.best_url;
      els.btnSecondaryAction.textContent = "保存原 MP4";
      els.btnSecondaryAction.classList.remove("hidden");
      els.formatsHeading.textContent = "原始 MP4 清晰度";
    } else {
      els.btnBestDownload.href = item.best_download_url || item.best_url;
      const qLabel = bestFmt ? bestFmt.quality_label : "MP4";
      const bestSize = bestFmt ? formatFileSize(bestFmt.file_size) : "";
      els.bestDownloadLabel.textContent = bestSize
        ? `保存最高清 (${qLabel} · ${bestSize})`
        : `保存最高清 (${qLabel})`;
      if (item.gif_download_url) {
        els.btnSecondaryAction.href = item.gif_download_url;
        els.btnSecondaryAction.textContent = "转存 GIF";
        els.btnSecondaryAction.classList.remove("hidden");
      }
      els.formatsHeading.textContent = "可选清晰度";
    }
    els.btnCopyBestUrl.dataset.url = item.best_url || "";

    // 清晰度 / 尺寸列表
    els.formatsList.innerHTML = "";
    (item.formats || []).forEach((fmt) => {
      const li = document.createElement("li");
      li.className = "format-row";

      const info = document.createElement("div");
      info.className = "format-info";

      const title = document.createElement("div");
      title.className = "format-title";
      title.textContent = fmt.quality_label || "MP4";
      if (fmt.is_best) {
        const pill = document.createElement("span");
        pill.className = "best-pill";
        pill.textContent = isPhoto ? "最高清" : "最高清";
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

  function renderResult(data, scroll = true) {
    currentResult = data;
    els.resultStage.classList.remove("hidden");

    const allMedia = data.media || [];
    const photos = allMedia.filter((m) => m.type === "photo");
    const nonPhotos = allMedia.filter((m) => m.type !== "photo");

    // 多图推文（全是图片，或在「高清图片」模式下有 >=2 张图片）→ 展示画廊 + 一键 ZIP
    if (photos.length > 1 && (nonPhotos.length === 0 || activeMode === "image")) {
      renderPhotoGallery(photos, data.photos_zip_url);
    } else {
      els.galleryStage.classList.add("hidden");
      els.singleStage.classList.remove("hidden");

      const displayItems =
        activeMode === "image" && photos.length
          ? photos
          : activeMode === "gif" && nonPhotos.length
            ? nonPhotos
            : allMedia;

      els.mediaTabs.innerHTML = "";
      if (displayItems.length > 1) {
        els.mediaTabs.classList.remove("hidden");
        displayItems.forEach((m, idx) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "media-tab";
          const typeLabel = m.type === "photo" ? "图片" : m.type === "gif" ? "GIF" : "视频";
          btn.textContent = `${typeLabel} ${idx + 1}`;
          btn.addEventListener("click", () => renderMediaAt(displayItems, idx));
          els.mediaTabs.appendChild(btn);
        });
      } else {
        els.mediaTabs.classList.add("hidden");
      }

      renderMediaAt(displayItems, 0);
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

    if (scroll) {
      els.resultStage.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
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
          ? `${count} 张图片`
          : "图片"
        : first.type === "gif"
          ? "GIF"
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
      showError("请先粘贴一条 X / Twitter 推文链接");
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

  // 模式切换
  els.modeTabs.forEach((btn) => {
    btn.addEventListener("click", () => setMode(btn.dataset.mode));
  });

  // 表单提交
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

  // 支持 URL 参数自动解析：/?url=https://x.com/...&mode=gif|image
  const sp = new URLSearchParams(window.location.search);
  const queryMode = sp.get("mode");
  if (queryMode && MODE_META[queryMode]) setMode(queryMode, false);
  const queryUrl = sp.get("url");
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
