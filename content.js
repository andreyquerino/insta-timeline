(() => {
  "use strict";

  // Garante execução apenas no Instagram
  if (!window.location.hostname.endsWith("instagram.com")) {
    return;
  }

  const ROOT_ID = "instatimeline-root";
  const CONTAINER_CLASS = "instatimeline-container";
  const attachedVideos = new Map();
  const attachedImages = new Map();
  const attachedAudios = new WeakSet();

  let settings = {
    enabled: true,
    showTime: true,
    autoUnmute: true,
    showDownload: true
  };

  let hasUserInteracted = false;

  const ICON_DOWNLOAD = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
      <polyline points="7 10 12 15 17 10"></polyline>
      <line x1="12" y1="15" x2="12" y2="3"></line>
    </svg>`;

  const ICON_CHECK = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="20 6 9 17 4 12"></polyline>
    </svg>`;

  const ICON_ERROR = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <line x1="18" y1="6" x2="6" y2="18"></line>
      <line x1="6" y1="6" x2="18" y2="18"></line>
    </svg>`;

  function ensureRoot() {
    let root = document.getElementById(ROOT_ID);
    if (!root && document.body) {
      root = document.createElement("div");
      root.id = ROOT_ID;
      document.body.appendChild(root);
    }
    return root;
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
    const total = Math.floor(seconds);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const secsStr = secs < 10 ? `0${secs}` : `${secs}`;
    if (hrs > 0) {
      const minsStr = mins < 10 ? `0${mins}` : `${mins}`;
      return `${hrs}:${minsStr}:${secsStr}`;
    }
    return `${mins}:${secsStr}`;
  }

  function unmuteMedia(media) {
    if (!settings.autoUnmute) return;
    try {
      if (media.hasAttribute("muted")) {
        media.removeAttribute("muted");
      }
      if (media.muted) {
        media.muted = false;
      }
      if (media.volume === 0) {
        media.volume = 1;
      }
    } catch (_) {
      // Ignora caso o navegador bloqueie antes de interação do usuário
    }
  }

  function isElementVisible(el, rect, minSize = 40) {
    if (!el.isConnected) return false;
    if (rect.width < minSize || rect.height < minSize) return false;
    if (
      rect.bottom <= 0 ||
      rect.top >= window.innerHeight ||
      rect.right <= 0 ||
      rect.left >= window.innerWidth
    ) {
      return false;
    }

    // Se houver um modal aberto (ex: post/comentários), oculta controles de mídias atrás do modal
    const openDialog = document.querySelector('[role="dialog"]');
    if (openDialog && !el.closest('[role="dialog"]')) {
      return false;
    }

    return true;
  }

  function isDownloadableImage(img) {
    if (!img.isConnected || !img.complete || img.naturalWidth < 150) return false;
    const src = img.currentSrc || img.src || "";
    if (!src || src.startsWith("data:")) return false;

    const rect = img.getBoundingClientRect();
    if (rect.width < 180 || rect.height < 180) return false;

    // Ignora avatares circulares
    const radius = window.getComputedStyle(img).borderRadius;
    if (radius === "50%" || radius === "9999px") return false;

    return true;
  }

  function stopEvent(e) {
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === "function") {
      e.stopImmediatePropagation();
    }
    e.preventDefault();
  }

  function buildFilename(kind, url) {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;

    let ext = kind === "video" ? "mp4" : "jpg";
    try {
      const pathname = new URL(url).pathname;
      const match = pathname.match(/\.([a-zA-Z0-9]{2,5})$/);
      if (match) {
        ext = match[1].toLowerCase();
      }
    } catch (_) {
      // Usa extensão padrão
    }

    return `instagram_${kind}_${stamp}.${ext}`;
  }

  function sendDownloadMessage(url, filename) {
    return new Promise((resolve) => {
      if (typeof chrome === "undefined" || !chrome.runtime || !chrome.runtime.sendMessage) {
        resolve(false);
        return;
      }
      chrome.runtime.sendMessage(
        { type: "INSTATIMELINE_DOWNLOAD", url, filename },
        (response) => {
          if (chrome.runtime.lastError || !response || !response.ok) {
            resolve(false);
          } else {
            resolve(true);
          }
        }
      );
    });
  }

  function extractShortcodeNearVideo(video) {
    const pathMatch = window.location.pathname.match(/\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/);
    if (pathMatch) return pathMatch[1];

    let node = video.parentElement;
    for (let i = 0; i < 12 && node; i++) {
      const link = node.querySelector('a[href*="/reel/"], a[href*="/p/"], a[href*="/tv/"]');
      if (link) {
        const m = link.getAttribute("href").match(/\/(?:reel|p|tv)\/([A-Za-z0-9_-]+)/);
        if (m) return m[1];
      }
      node = node.parentElement;
    }
    return null;
  }

  function extractRecentAssetIds() {
    const ids = [];
    const seen = new Set();
    const entries = performance.getEntriesByType("resource");
    for (let i = entries.length - 1; i >= 0 && ids.length < 15; i--) {
      const name = entries[i].name;
      if (!name || !name.includes(".mp4")) continue;
      try {
        const parsed = new URL(name);
        const efg = parsed.searchParams.get("efg");
        if (!efg) continue;
        const decoded = atob(efg);
        const match = decoded.match(/"xpv_asset_id"\s*:\s*(\d+)/);
        if (match && match[1] && !seen.has(match[1])) {
          seen.add(match[1]);
          ids.push(match[1]);
        }
      } catch (_) {
        // Ignora
      }
    }
    return ids;
  }

  function resolveMuxedVideoViaHook(video) {
    return new Promise((resolve) => {
      const reqId = `it_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      video.setAttribute("data-instatimeline-req", reqId);

      const timeout = setTimeout(() => {
        window.removeEventListener("INSTATIMELINE_VIDEO_RESOLVED", onResolved);
        video.removeAttribute("data-instatimeline-req");
        resolve(null);
      }, 1500);

      function onResolved(e) {
        const detail = e.detail || {};
        if (detail.reqId !== reqId) return;
        clearTimeout(timeout);
        window.removeEventListener("INSTATIMELINE_VIDEO_RESOLVED", onResolved);
        video.removeAttribute("data-instatimeline-req");
        resolve(detail.url || null);
      }

      window.addEventListener("INSTATIMELINE_VIDEO_RESOLVED", onResolved);
      window.dispatchEvent(
        new CustomEvent("INSTATIMELINE_RESOLVE_VIDEO", {
          detail: {
            reqId,
            shortcode: extractShortcodeNearVideo(video),
            posterUrl: video.poster || null,
            assetIds: extractRecentAssetIds()
          }
        })
      );
    });
  }

  function findMseVideoUrlFromPerformance() {
    const entries = performance.getEntriesByType("resource");
    for (let i = entries.length - 1; i >= 0; i--) {
      const name = entries[i].name;
      if (!name || !name.includes(".mp4")) continue;

      try {
        const parsed = new URL(name);
        const efg = parsed.searchParams.get("efg");
        if (efg) {
          const decoded = atob(efg);
          if (decoded.includes("audio") || decoded.includes("heaac")) {
            continue;
          }
        }
        parsed.searchParams.delete("bytestart");
        parsed.searchParams.delete("byteend");
        return parsed.toString();
      } catch (_) {
        // Ignora URL inválida
      }
    }
    return null;
  }

  async function downloadMedia(el, kind) {
    if (kind === "image") {
      const url = el.currentSrc || el.src;
      if (!url) return false;
      return sendDownloadMessage(url, buildFilename("image", url));
    }

    // 1. Tenta obter a URL completa (vídeo + áudio) via hook da página (video_versions)
    const muxedUrl = await resolveMuxedVideoViaHook(el);
    if (muxedUrl) {
      return sendDownloadMessage(muxedUrl, buildFilename("video", muxedUrl));
    }

    // 2. Fallback para URL direta http(s) no próprio elemento <video>
    const sourceEl = el.querySelector("source");
    const rawUrl = el.currentSrc || el.src || (sourceEl ? sourceEl.src : "");

    if (rawUrl && rawUrl.startsWith("http")) {
      return sendDownloadMessage(rawUrl, buildFilename("video", rawUrl));
    }

    // 3. Fallback para blob não-MSE
    if (rawUrl && rawUrl.startsWith("blob:")) {
      try {
        const resp = await fetch(rawUrl);
        const blob = await resp.blob();
        if (blob && blob.size > 0) {
          const objUrl = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = objUrl;
          a.download = buildFilename("video", "video.mp4");
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
          return true;
        }
      } catch (_) {
        // MSE blob não permite fetch direto
      }
    }

    // 4. Último fallback: faixa .mp4 da rede
    const fallbackUrl = findMseVideoUrlFromPerformance();
    if (fallbackUrl) {
      return sendDownloadMessage(fallbackUrl, buildFilename("video", fallbackUrl));
    }

    return false;
  }

  function createDownloadButton(el, kind) {
    const root = ensureRoot();
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "instatimeline-download-btn";
    btn.title = kind === "video" ? "Baixar vídeo" : "Baixar imagem";
    btn.setAttribute("aria-label", btn.title);
    btn.innerHTML = ICON_DOWNLOAD;

    if (!settings.showDownload) {
      btn.classList.add("instatimeline-hidden");
    }

    if (root) {
      root.appendChild(btn);
    }

    for (const evt of ["mousedown", "mouseup", "pointerdown", "pointerup", "dblclick", "touchstart", "touchend"]) {
      btn.addEventListener(evt, (e) => {
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === "function") {
          e.stopImmediatePropagation();
        }
      }, { passive: true });
    }

    let busy = false;
    btn.addEventListener("click", async (e) => {
      stopEvent(e);
      if (busy) return;
      busy = true;
      btn.classList.add("is-busy");

      const ok = await downloadMedia(el, kind);

      btn.classList.remove("is-busy");
      btn.classList.add(ok ? "is-done" : "is-error");
      btn.innerHTML = ok ? ICON_CHECK : ICON_ERROR;

      setTimeout(() => {
        btn.classList.remove("is-done", "is-error");
        btn.innerHTML = ICON_DOWNLOAD;
        busy = false;
      }, 1500);
    });

    function syncButtonPosition(rect) {
      if (!settings.showDownload) {
        btn.classList.add("instatimeline-hidden");
        return;
      }

      const clampedRight = Math.min(window.innerWidth, rect.right);
      const clampedTop = Math.max(0, rect.top);
      const btnLeft = clampedRight - 42;
      const btnTop = clampedTop + 10;

      if (btnLeft < rect.left + 8 || btnTop + 32 > rect.bottom - 8) {
        btn.classList.add("instatimeline-hidden");
        return;
      }

      btn.classList.remove("instatimeline-hidden");
      btn.style.left = `${btnLeft}px`;
      btn.style.top = `${btnTop}px`;
    }

    function hide() {
      btn.classList.add("instatimeline-hidden");
    }

    return { btn, syncButtonPosition, hide, destroy: () => btn.remove() };
  }

  function createTimelineUI(video) {
    const root = ensureRoot();
    const container = document.createElement("div");
    container.className = CONTAINER_CLASS;

    const timeBadge = document.createElement("div");
    timeBadge.className = "instatimeline-time";
    timeBadge.textContent = "0:00 / 0:00";

    const track = document.createElement("div");
    track.className = "instatimeline-track";

    const fill = document.createElement("div");
    fill.className = "instatimeline-fill";

    const thumb = document.createElement("div");
    thumb.className = "instatimeline-thumb";

    track.appendChild(fill);
    track.appendChild(thumb);
    container.appendChild(timeBadge);
    container.appendChild(track);

    if (root) {
      root.appendChild(container);
    }

    const downloadCtrl = createDownloadButton(video, "video");

    let isDragging = false;
    let unmutedForSrc = null;

    function tryAutoUnmute() {
      if (!settings.autoUnmute) return;
      const srcKey = video.currentSrc || "__default__";
      if (unmutedForSrc !== srcKey) {
        unmuteMedia(video);
        if (!video.muted) {
          unmutedForSrc = srcKey;
        }
      }
    }

    function syncPosition() {
      const rect = video.getBoundingClientRect();
      const visible = isElementVisible(video, rect, 40);

      if (!visible) {
        container.classList.add("instatimeline-hidden");
        downloadCtrl.hide();
        return;
      }

      downloadCtrl.syncButtonPosition(rect);

      if (!settings.enabled) {
        container.classList.add("instatimeline-hidden");
        return;
      }

      const duration = video.duration;
      if (!Number.isFinite(duration) || duration <= 0) {
        container.classList.add("instatimeline-unavailable");
        return;
      }

      container.classList.remove("instatimeline-unavailable");
      container.classList.remove("instatimeline-hidden");

      const clampedLeft = Math.max(0, rect.left);
      const clampedRight = Math.min(window.innerWidth, rect.right);
      const width = Math.max(0, clampedRight - clampedLeft);
      const bottomEdge = Math.min(window.innerHeight, rect.bottom);

      container.style.left = `${clampedLeft}px`;
      container.style.top = `${bottomEdge - 24}px`;
      container.style.width = `${width}px`;
    }

    function updateProgress() {
      const duration = video.duration;
      if (!Number.isFinite(duration) || duration <= 0) {
        container.classList.add("instatimeline-unavailable");
        return;
      }
      container.classList.remove("instatimeline-unavailable");

      const current = Math.min(Math.max(video.currentTime, 0), duration);
      const percent = (current / duration) * 100;

      fill.style.width = `${percent}%`;
      thumb.style.left = `${percent}%`;

      if (settings.showTime) {
        timeBadge.style.display = "";
        timeBadge.textContent = `${formatTime(current)} / ${formatTime(duration)}`;
      } else {
        timeBadge.style.display = "none";
      }
    }

    function seekToClientX(clientX) {
      const duration = video.duration;
      if (!Number.isFinite(duration) || duration <= 0) return;

      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return;

      const ratio = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
      video.currentTime = ratio * duration;
      updateProgress();
    }

    // Impede que cliques na timeline acionem pause/like/abrir post do Instagram
    for (const evt of ["click", "dblclick", "mousedown", "mouseup", "touchstart", "touchend"]) {
      container.addEventListener(evt, stopEvent, { passive: false });
    }

    container.addEventListener("pointerdown", (e) => {
      stopEvent(e);
      isDragging = true;
      container.classList.add("instatimeline-dragging");
      try {
        container.setPointerCapture(e.pointerId);
      } catch (_) {
        // Ignora se pointerCapture não estiver disponível
      }
      seekToClientX(e.clientX);
    });

    container.addEventListener("pointermove", (e) => {
      if (!isDragging) return;
      stopEvent(e);
      seekToClientX(e.clientX);
    });

    const endDrag = (e) => {
      if (!isDragging) return;
      stopEvent(e);
      isDragging = false;
      container.classList.remove("instatimeline-dragging");
      try {
        container.releasePointerCapture(e.pointerId);
      } catch (_) {
        // Ignora
      }
    };

    container.addEventListener("pointerup", endDrag);
    container.addEventListener("pointercancel", endDrag);

    const onMediaReadyOrPlay = () => {
      tryAutoUnmute();
      updateProgress();
      syncPosition();
    };

    video.addEventListener("loadedmetadata", onMediaReadyOrPlay);
    video.addEventListener("loadeddata", onMediaReadyOrPlay);
    video.addEventListener("canplay", onMediaReadyOrPlay);
    video.addEventListener("durationchange", onMediaReadyOrPlay);
    video.addEventListener("timeupdate", updateProgress);
    video.addEventListener("seeking", updateProgress);
    video.addEventListener("seeked", updateProgress);
    video.addEventListener("play", onMediaReadyOrPlay);
    video.addEventListener("playing", onMediaReadyOrPlay);

    const resizeObserver = new ResizeObserver(() => {
      syncPosition();
    });
    resizeObserver.observe(video);

    tryAutoUnmute();
    updateProgress();
    syncPosition();

    return {
      video,
      container,
      syncPosition,
      updateProgress,
      tryAutoUnmute,
      destroy() {
        resizeObserver.disconnect();
        video.removeEventListener("loadedmetadata", onMediaReadyOrPlay);
        video.removeEventListener("loadeddata", onMediaReadyOrPlay);
        video.removeEventListener("canplay", onMediaReadyOrPlay);
        video.removeEventListener("durationchange", onMediaReadyOrPlay);
        video.removeEventListener("timeupdate", updateProgress);
        video.removeEventListener("seeking", updateProgress);
        video.removeEventListener("seeked", updateProgress);
        video.removeEventListener("play", onMediaReadyOrPlay);
        video.removeEventListener("playing", onMediaReadyOrPlay);
        container.remove();
        downloadCtrl.destroy();
      }
    };
  }

  function createImageUI(img) {
    const downloadCtrl = createDownloadButton(img, "image");

    function syncPosition() {
      if (!isDownloadableImage(img)) {
        downloadCtrl.hide();
        return;
      }
      const rect = img.getBoundingClientRect();
      if (!isElementVisible(img, rect, 180)) {
        downloadCtrl.hide();
        return;
      }
      downloadCtrl.syncButtonPosition(rect);
    }

    const resizeObserver = new ResizeObserver(() => {
      syncPosition();
    });
    resizeObserver.observe(img);
    syncPosition();

    return {
      syncPosition,
      destroy() {
        resizeObserver.disconnect();
        downloadCtrl.destroy();
      }
    };
  }

  function attachToVideo(video) {
    if (attachedVideos.has(video)) return;
    const ui = createTimelineUI(video);
    attachedVideos.set(video, ui);
  }

  function attachToImage(img) {
    if (attachedImages.has(img)) return;
    if (!isDownloadableImage(img)) return;
    const ui = createImageUI(img);
    attachedImages.set(img, ui);
  }

  function attachToAudio(audio) {
    if (attachedAudios.has(audio)) return;
    attachedAudios.add(audio);

    const onAudioReady = () => unmuteMedia(audio);
    audio.addEventListener("loadedmetadata", onAudioReady);
    audio.addEventListener("play", onAudioReady);
    unmuteMedia(audio);
  }

  function scanMedia() {
    for (const [video, ui] of attachedVideos.entries()) {
      if (!video.isConnected) {
        ui.destroy();
        attachedVideos.delete(video);
      }
    }
    for (const [img, ui] of attachedImages.entries()) {
      if (!img.isConnected) {
        ui.destroy();
        attachedImages.delete(img);
      }
    }

    for (const video of document.querySelectorAll("video")) {
      if (!attachedVideos.has(video)) {
        attachToVideo(video);
      }
    }

    for (const img of document.querySelectorAll("img")) {
      if (!attachedImages.has(img)) {
        attachToImage(img);
      }
    }

    for (const audio of document.querySelectorAll("audio")) {
      if (!attachedAudios.has(audio)) {
        attachToAudio(audio);
      }
    }
  }

  function syncAll() {
    for (const [video, ui] of attachedVideos.entries()) {
      if (!video.isConnected) {
        ui.destroy();
        attachedVideos.delete(video);
        continue;
      }
      ui.syncPosition();
      if (!video.paused && !video.ended) {
        ui.updateProgress();
      }
    }

    for (const [img, ui] of attachedImages.entries()) {
      if (!img.isConnected) {
        ui.destroy();
        attachedImages.delete(img);
        continue;
      }
      ui.syncPosition();
    }
  }

  function applySettingsToAll() {
    for (const ui of attachedVideos.values()) {
      ui.tryAutoUnmute();
      ui.updateProgress();
      ui.syncPosition();
    }
    for (const ui of attachedImages.values()) {
      ui.syncPosition();
    }
    if (settings.autoUnmute) {
      for (const audio of document.querySelectorAll("audio")) {
        unmuteMedia(audio);
      }
    }
  }

  let frameTickScheduled = false;
  function startSyncLoop() {
    if (frameTickScheduled) return;
    frameTickScheduled = true;
    const step = () => {
      syncAll();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // Carrega configurações salvas
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.sync) {
    chrome.storage.sync.get(
      { enabled: true, showTime: true, autoUnmute: true, showDownload: true },
      (stored) => {
        settings.enabled = Boolean(stored.enabled);
        settings.showTime = Boolean(stored.showTime);
        settings.autoUnmute = Boolean(stored.autoUnmute);
        settings.showDownload = Boolean(stored.showDownload);
        applySettingsToAll();
      }
    );

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "sync") return;
      if (changes.enabled) settings.enabled = Boolean(changes.enabled.newValue);
      if (changes.showTime) settings.showTime = Boolean(changes.showTime.newValue);
      if (changes.autoUnmute) settings.autoUnmute = Boolean(changes.autoUnmute.newValue);
      if (changes.showDownload) settings.showDownload = Boolean(changes.showDownload.newValue);
      applySettingsToAll();
    });
  }

  // Caso o navegador bloqueie áudio antes da primeira interação, ativa assim que o usuário clicar/teclar
  const onFirstInteraction = () => {
    if (hasUserInteracted) return;
    hasUserInteracted = true;
    if (settings.autoUnmute) {
      for (const ui of attachedVideos.values()) {
        ui.tryAutoUnmute();
      }
      for (const audio of document.querySelectorAll("audio")) {
        unmuteMedia(audio);
      }
    }
  };
  window.addEventListener("pointerdown", onFirstInteraction, { capture: true, passive: true });
  window.addEventListener("keydown", onFirstInteraction, { capture: true, passive: true });

  window.addEventListener("scroll", syncAll, { capture: true, passive: true });
  window.addEventListener("resize", syncAll, { passive: true });

  // Observa mudanças no DOM (SPA do Instagram carrega Reels/vídeos/imagens dinamicamente)
  let scanScheduled = false;
  const observer = new MutationObserver(() => {
    if (!scanScheduled) {
      scanScheduled = true;
      requestAnimationFrame(() => {
        scanScheduled = false;
        scanMedia();
      });
    }
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true
  });

  scanMedia();
  startSyncLoop();
})();
