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
    toast: document.getElementById("toast"),
  };

  let currentResult = null;
  let historyExpanded = false;
  let historyPage = 1;
  let serverStatus = { cookies_configured: false, ytdlp_version: "—", ffmpeg_available: false };
  let toastTimer = null;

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
    toastTimer = setTimeout(() => els.toast.classList.remove("show"), 2200);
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

  function resetResult() {
    currentResult = null;
    clearError();
    els.previewVideo.pause();
    els.previewVideo.removeAttribute("src");
    els.previewVideo.removeAttribute("poster");
    els.previewVideo.load();
    els.previewImage.removeAttribute("src");
    els.formatsList.innerHTML = "";
    els.photoGrid.innerHTML = "";
    els.mediaTabs.innerHTML = "";
    els.resultStage.classList.add("hidden");
    if (els.featureGrid) els.featureGrid.classList.remove("hidden");
  }

  function extractTweetIdFromText(text) {
    const m = String(text || "").match(/status(?:es)?\/(\d+)/i);
    return m ? m[1] : "";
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
    if (els.featureGrid) els.featureGrid.classList.add("hidden");
    els.resultStage.classList.remove("hidden");

    const allMedia = data.media || [];
    const photos = allMedia.filter((m) => m.type === "photo");
    const nonPhotos = allMedia.filter((m) => m.type !== "photo");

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

    // 折叠与分页控制栏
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
    els.btnSubmit.disabled = true;
    els.btnSubmit.classList.add("loading");

    const engine = els.chkForceYtdlp.checked ? "ytdlp" : "auto";
    const params = new URLSearchParams({ url: input, engine });

    try {
      const resp = await fetch(`/api/parse?${params.toString()}`);
      const payload = await resp.json().catch(() => ({}));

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

  if (els.btnThemeToggle) {
    els.btnThemeToggle.addEventListener("click", toggleTheme);
  }

  els.form.addEventListener("submit", (e) => {
    e.preventDefault();
    runParse();
  });

  els.urlInput.addEventListener("input", () => {
    updatePasteButton();
    const val = els.urlInput.value.trim();
    if (!val) {
      // 输入框删空时自动清掉当前解析结果（保留最近解析历史）
      resetResult();
      return;
    }
    if (currentResult) {
      const typedId = extractTweetIdFromText(val);
      // 输入或粘贴了另一条链接时，先收起旧结果避免和未解析的新链接混淆
      if (!typedId || typedId !== currentResult.tweet_id) {
        resetResult();
      }
    }
  });

  els.btnPasteClear.addEventListener("click", async () => {
    if (els.urlInput.value.trim()) {
      els.urlInput.value = "";
      updatePasteButton();
      resetResult();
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

  if (els.cookieDialog) {
    els.cookieDialog.addEventListener("click", (e) => {
      if (e.target === els.cookieDialog) els.cookieDialog.close();
    });
  }

  const queryUrl = new URLSearchParams(window.location.search).get("url");
  if (queryUrl) {
    els.urlInput.value = queryUrl;
    updatePasteButton();
    runParse(queryUrl);
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  initTheme();
  updatePasteButton();
  renderHistory();
  refreshStatus();
})();
