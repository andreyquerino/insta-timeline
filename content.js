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
  const userPausedVideos = new WeakSet();
  const userMutedVideos = new WeakSet();

  let settings = {
    enabled: true,
    showTime: true,
    autoUnmute: true,
    autoPlay: true,
    showDownload: true
  };

  let hasUserInteracted = false;
  let lastUserGestureTime = 0;
  let lastAutoUnmuteAttemptTime = 0;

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

  function getTopVisibleDialog() {
    const dialogs = document.querySelectorAll('[role="dialog"]');
    let topDialog = null;
    for (const dialog of dialogs) {
      const r = dialog.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        topDialog = dialog;
      }
    }
    return topDialog;
  }

  function getVisibleMediaRect(el, minSize = 40, minWidthRatio = 0.5) {
    if (!el.isConnected) return null;

    const rect = el.getBoundingClientRect();
    if (rect.width < minSize || rect.height < minSize) return null;
    if (
      rect.bottom <= 0 ||
      rect.top >= window.innerHeight ||
      rect.right <= 0 ||
      rect.left >= window.innerWidth
    ) {
      return null;
    }

    // Se houver um modal aberto (ex: post/comentários), oculta controles de mídias atrás do modal
    const topDialog = getTopVisibleDialog();
    if (topDialog && !topDialog.contains(el)) {
      return null;
    }

    let left = Math.max(0, rect.left);
    let top = Math.max(0, rect.top);
    let right = Math.min(window.innerWidth, rect.right);
    let bottom = Math.min(window.innerHeight, rect.bottom);

    // Recorta pelos ancestrais com overflow (resolve carrosséis e containers com scroll)
    let curr = el.parentElement;
    while (curr && curr !== document.documentElement) {
      const style = window.getComputedStyle(curr);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        parseFloat(style.opacity) === 0
      ) {
        return null;
      }

      const ox = style.overflowX;
      const oy = style.overflowY;
      const clipsX = ox === "hidden" || ox === "clip" || ox === "scroll" || ox === "auto";
      const clipsY = oy === "hidden" || oy === "clip" || oy === "scroll" || oy === "auto";

      if (clipsX || clipsY) {
        const aRect = curr.getBoundingClientRect();
        if (clipsX) {
          left = Math.max(left, aRect.left);
          right = Math.min(right, aRect.right);
        }
        if (clipsY) {
          top = Math.max(top, aRect.top);
          bottom = Math.min(bottom, aRect.bottom);
        }
        if (right - left < minSize || bottom - top < minSize) {
          return null;
        }
      }

      curr = curr.parentElement;
    }

    const visibleWidth = right - left;
    const visibleHeight = bottom - top;
    if (visibleWidth < minSize || visibleHeight < minSize) {
      return null;
    }

    // Oculta slides adjacentes parcialmente visíveis em carrosséis horizontais
    if (minWidthRatio > 0 && visibleWidth < rect.width * minWidthRatio) {
      return null;
    }

    return {
      left,
      top,
      right,
      bottom,
      width: visibleWidth,
      height: visibleHeight,
      fullRect: rect
    };
  }

  function rectsOverlapSignificantly(a, b, threshold = 0.5) {
    const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const interArea = ix * iy;
    if (interArea <= 0) return false;
    const aArea = a.width * a.height;
    const bArea = b.width * b.height;
    const minArea = Math.min(aArea, bArea);
    return minArea > 0 && interArea / minArea >= threshold;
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

    function syncButtonPosition(rect, placedButtons) {
      if (!settings.showDownload || !rect) {
        btn.classList.add("instatimeline-hidden");
        return false;
      }

      const btnLeft = rect.right - 42;
      const btnTop = rect.top + 10;

      if (btnLeft < rect.left + 8 || btnTop + 32 > rect.bottom - 8) {
        btn.classList.add("instatimeline-hidden");
        return false;
      }

      if (Array.isArray(placedButtons)) {
        const collides = placedButtons.some(
          (p) => Math.abs(p.left - btnLeft) < 36 && Math.abs(p.top - btnTop) < 36
        );
        if (collides) {
          btn.classList.add("instatimeline-hidden");
          return false;
        }
        placedButtons.push({ left: btnLeft, top: btnTop });
      }

      btn.classList.remove("instatimeline-hidden");
      btn.style.left = `${btnLeft}px`;
      btn.style.top = `${btnTop}px`;
      return true;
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
    let lastAttemptedSrc = null;
    let autoPlayedForSrc = null;
    let hiddenSince = 0;
    let autoPlayInFlight = false;

    function tryAutoUnmute() {
      if (!settings.autoUnmute || userMutedVideos.has(video)) return;
      if (!hasUserInteracted) return;
      unmuteMedia(video);
    }

    function attemptAutoPlayAndUnmute(visibleRect) {
      if (!visibleRect) {
        if (!hiddenSince) {
          hiddenSince = Date.now();
        } else if (Date.now() - hiddenSince > 300) {
          userPausedVideos.delete(video);
          lastAttemptedSrc = null;
          autoPlayedForSrc = null;
        }
        return;
      }

      hiddenSince = 0;

      const fullH = visibleRect.fullRect ? visibleRect.fullRect.height : visibleRect.height;
      const enoughInView = visibleRect.height >= Math.min(180, fullH * 0.4);
      if (!enoughInView) return;

      const srcKey = video.currentSrc || video.src || "__default__";

      if (settings.autoUnmute && !userMutedVideos.has(video) && video.muted) {
        if (hasUserInteracted) {
          unmuteMedia(video);
        } else if (!video.paused && lastAttemptedSrc !== srcKey) {
          lastAttemptedSrc = srcKey;
          lastAutoUnmuteAttemptTime = Date.now();
          unmuteMedia(video);
          setTimeout(() => {
            if (video.paused && !userPausedVideos.has(video)) {
              video.muted = true;
              video.play().catch(() => {});
            }
          }, 80);
        }
      }

      if (
        settings.autoPlay &&
        autoPlayedForSrc !== srcKey &&
        video.paused &&
        !video.ended &&
        !userPausedVideos.has(video) &&
        !autoPlayInFlight
      ) {
        autoPlayedForSrc = srcKey;
        autoPlayInFlight = true;
        if (settings.autoUnmute && !userMutedVideos.has(video)) {
          lastAutoUnmuteAttemptTime = Date.now();
          unmuteMedia(video);
        }
        const playPromise = video.play();
        if (playPromise && typeof playPromise.then === "function") {
          playPromise
            .then(() => {
              autoPlayInFlight = false;
            })
            .catch(() => {
              autoPlayInFlight = false;
              if (settings.autoUnmute && !video.muted) {
                video.muted = true;
                video.play().catch(() => {});
              }
            });
        } else {
          autoPlayInFlight = false;
        }
      }
    }

    function hideAll() {
      container.classList.add("instatimeline-hidden");
      downloadCtrl.hide();
    }

    function syncWithRect(visibleRect, placedButtons) {
      if (!visibleRect) {
        hideAll();
        return;
      }

      downloadCtrl.syncButtonPosition(visibleRect, placedButtons);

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

      container.style.left = `${visibleRect.left}px`;
      container.style.top = `${visibleRect.bottom - 24}px`;
      container.style.width = `${visibleRect.width}px`;
    }

    function syncPosition() {
      const visibleRect = getVisibleMediaRect(video, 40, 0.5);
      syncWithRect(visibleRect, null);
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
      const visibleRect = getVisibleMediaRect(video, 40, 0.5);
      attemptAutoPlayAndUnmute(visibleRect);
      updateProgress();
      syncWithRect(visibleRect, null);
    };

    const onVideoPause = () => {
      if (
        Date.now() - lastAutoUnmuteAttemptTime < 200 &&
        !hasUserInteracted &&
        !userPausedVideos.has(video)
      ) {
        video.muted = true;
        video.play().catch(() => {});
        return;
      }
      if (Date.now() - lastUserGestureTime < 450 && !video.ended) {
        userPausedVideos.add(video);
      }
    };

    const onVideoPlay = () => {
      if (Date.now() - lastUserGestureTime < 450) {
        userPausedVideos.delete(video);
      }
      onMediaReadyOrPlay();
    };

    const onVolumeChange = () => {
      if (Date.now() - lastUserGestureTime < 450) {
        if (video.muted) {
          userMutedVideos.add(video);
        } else {
          userMutedVideos.delete(video);
        }
      } else if (
        settings.autoUnmute &&
        hasUserInteracted &&
        !userMutedVideos.has(video) &&
        video.muted
      ) {
        unmuteMedia(video);
      }
    };

    video.addEventListener("loadedmetadata", onMediaReadyOrPlay);
    video.addEventListener("loadeddata", onMediaReadyOrPlay);
    video.addEventListener("canplay", onMediaReadyOrPlay);
    video.addEventListener("durationchange", onMediaReadyOrPlay);
    video.addEventListener("timeupdate", updateProgress);
    video.addEventListener("seeking", updateProgress);
    video.addEventListener("seeked", updateProgress);
    video.addEventListener("play", onVideoPlay);
    video.addEventListener("playing", onMediaReadyOrPlay);
    video.addEventListener("pause", onVideoPause);
    video.addEventListener("volumechange", onVolumeChange);

    const resizeObserver = new ResizeObserver(() => {
      syncAll();
    });
    resizeObserver.observe(video);

    updateProgress();
    onMediaReadyOrPlay();

    return {
      video,
      container,
      syncPosition,
      syncWithRect,
      hideAll,
      updateProgress,
      tryAutoUnmute,
      attemptAutoPlayAndUnmute,
      destroy() {
        resizeObserver.disconnect();
        video.removeEventListener("loadedmetadata", onMediaReadyOrPlay);
        video.removeEventListener("loadeddata", onMediaReadyOrPlay);
        video.removeEventListener("canplay", onMediaReadyOrPlay);
        video.removeEventListener("durationchange", onMediaReadyOrPlay);
        video.removeEventListener("timeupdate", updateProgress);
        video.removeEventListener("seeking", updateProgress);
        video.removeEventListener("seeked", updateProgress);
        video.removeEventListener("play", onVideoPlay);
        video.removeEventListener("playing", onMediaReadyOrPlay);
        video.removeEventListener("pause", onVideoPause);
        video.removeEventListener("volumechange", onVolumeChange);
        container.remove();
        downloadCtrl.destroy();
      }
    };
  }

  function createImageUI(img) {
    const downloadCtrl = createDownloadButton(img, "image");

    function syncWithRect(visibleRect, placedButtons) {
      if (!visibleRect || !isDownloadableImage(img)) {
        downloadCtrl.hide();
        return;
      }
      downloadCtrl.syncButtonPosition(visibleRect, placedButtons);
    }

    function syncPosition() {
      const visibleRect = isDownloadableImage(img) ? getVisibleMediaRect(img, 180, 0.5) : null;
      syncWithRect(visibleRect, null);
    }

    function hide() {
      downloadCtrl.hide();
    }

    const resizeObserver = new ResizeObserver(() => {
      syncAll();
    });
    resizeObserver.observe(img);
    syncPosition();

    return {
      syncPosition,
      syncWithRect,
      hide,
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
    const visibleVideos = [];

    for (const [video, ui] of attachedVideos.entries()) {
      if (!video.isConnected) {
        ui.destroy();
        attachedVideos.delete(video);
        continue;
      }
      const visibleRect = getVisibleMediaRect(video, 40, 0.5);
      if (!visibleRect) {
        ui.hideAll();
        ui.attemptAutoPlayAndUnmute(null);
        continue;
      }
      visibleVideos.push({ video, ui, visibleRect });
    }

    // Prioriza vídeos em reprodução, dentro de modal, e mais recentes no DOM (topo da pilha visual)
    visibleVideos.sort((a, b) => {
      const aPlaying = !a.video.paused && !a.video.ended ? 1 : 0;
      const bPlaying = !b.video.paused && !b.video.ended ? 1 : 0;
      if (aPlaying !== bPlaying) return bPlaying - aPlaying;

      const aInDialog = a.video.closest('[role="dialog"]') ? 1 : 0;
      const bInDialog = b.video.closest('[role="dialog"]') ? 1 : 0;
      if (aInDialog !== bInDialog) return bInDialog - aInDialog;

      const pos = a.video.compareDocumentPosition(b.video);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return 1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return -1;
      return 0;
    });

    const activeVideoRects = [];
    const placedButtons = [];

    for (const { video, ui, visibleRect } of visibleVideos) {
      const occludedByOtherVideo = activeVideoRects.some((r) =>
        rectsOverlapSignificantly(visibleRect, r, 0.65)
      );
      if (occludedByOtherVideo) {
        ui.hideAll();
        continue;
      }

      activeVideoRects.push(visibleRect);
      ui.attemptAutoPlayAndUnmute(visibleRect);
      ui.syncWithRect(visibleRect, placedButtons);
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
      if (!isDownloadableImage(img)) {
        ui.hide();
        continue;
      }
      const visibleRect = getVisibleMediaRect(img, 180, 0.5);
      if (!visibleRect) {
        ui.hide();
        continue;
      }
      // Nunca exibe botão de imagem sobre um vídeo (ex: capa/poster do vídeo)
      const overlapsVideo = activeVideoRects.some((vRect) =>
        rectsOverlapSignificantly(visibleRect, vRect, 0.35)
      );
      if (overlapsVideo) {
        ui.hide();
        continue;
      }
      ui.syncWithRect(visibleRect, placedButtons);
    }
  }

  function applySettingsToAll() {
    for (const ui of attachedVideos.values()) {
      ui.tryAutoUnmute();
      ui.updateProgress();
    }
    syncAll();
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
      { enabled: true, showTime: true, autoUnmute: true, autoPlay: true, showDownload: true },
      (stored) => {
        settings.enabled = Boolean(stored.enabled);
        settings.showTime = Boolean(stored.showTime);
        settings.autoUnmute = Boolean(stored.autoUnmute);
        settings.autoPlay = Boolean(stored.autoPlay);
        settings.showDownload = Boolean(stored.showDownload);
        applySettingsToAll();
      }
    );

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "sync") return;
      if (changes.enabled) settings.enabled = Boolean(changes.enabled.newValue);
      if (changes.showTime) settings.showTime = Boolean(changes.showTime.newValue);
      if (changes.autoUnmute) settings.autoUnmute = Boolean(changes.autoUnmute.newValue);
      if (changes.autoPlay) settings.autoPlay = Boolean(changes.autoPlay.newValue);
      if (changes.showDownload) settings.showDownload = Boolean(changes.showDownload.newValue);
      applySettingsToAll();
    });
  }

  // Registra gestos do usuário e ativa áudio/autoplay na primeira interação
  const onUserGesture = () => {
    lastUserGestureTime = Date.now();
    if (!hasUserInteracted) {
      hasUserInteracted = true;
      if (settings.autoUnmute) {
        for (const ui of attachedVideos.values()) {
          ui.tryAutoUnmute();
        }
        for (const audio of document.querySelectorAll("audio")) {
          unmuteMedia(audio);
        }
      }
      syncAll();
    }
  };
  window.addEventListener("pointerdown", onUserGesture, { capture: true, passive: true });
  window.addEventListener("pointerup", onUserGesture, { capture: true, passive: true });
  window.addEventListener("click", onUserGesture, { capture: true, passive: true });
  window.addEventListener("keydown", onUserGesture, { capture: true, passive: true });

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
