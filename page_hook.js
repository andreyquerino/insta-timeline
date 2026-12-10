(() => {
  "use strict";

  if (!window.location.hostname.endsWith("instagram.com")) {
    return;
  }

  const byCode = new Map();
  const byId = new Map();
  const byAssetId = new Map();
  const byPosterFile = new Map();

  function getFilenameKey(url) {
    if (!url || typeof url !== "string") return null;
    try {
      const pathname = new URL(url, window.location.origin).pathname;
      const parts = pathname.split("/");
      return parts[parts.length - 1] || null;
    } catch (_) {
      return null;
    }
  }

  function pickBestVideoUrl(versions) {
    if (!Array.isArray(versions) || versions.length === 0) return null;
    let best = null;
    let bestScore = -1;
    for (const v of versions) {
      if (!v || typeof v.url !== "string" || !v.url.startsWith("http")) continue;
      const w = Number(v.width) || 0;
      const h = Number(v.height) || 0;
      const score = w * h;
      if (score > bestScore) {
        bestScore = score;
        best = v.url;
      }
    }
    return best;
  }

  function indexMediaObject(obj) {
    const bestUrl =
      pickBestVideoUrl(obj.video_versions) ||
      pickBestVideoUrl(obj.videoVersions) ||
      (typeof obj.video_url === "string" && obj.video_url.startsWith("http") ? obj.video_url : null);

    if (!bestUrl) return;

    if (typeof obj.code === "string" && obj.code) {
      byCode.set(obj.code, bestUrl);
    }
    if (typeof obj.shortcode === "string" && obj.shortcode) {
      byCode.set(obj.shortcode, bestUrl);
    }
    if (obj.pk) {
      byId.set(String(obj.pk), bestUrl);
    }
    if (obj.id) {
      byId.set(String(obj.id), bestUrl);
      const pkPart = String(obj.id).split("_")[0];
      if (pkPart) byId.set(pkPart, bestUrl);
    }

    // Associa pelo nome do arquivo da capa (poster)
    const candidates = obj.image_versions2 && obj.image_versions2.candidates;
    if (Array.isArray(candidates)) {
      for (const c of candidates) {
        const key = getFilenameKey(c && c.url);
        if (key) byPosterFile.set(key, bestUrl);
      }
    }
    const thumbKey = getFilenameKey(obj.display_url || obj.thumbnail_src);
    if (thumbKey) {
      byPosterFile.set(thumbKey, bestUrl);
    }

    // Associa pelo xpv_asset_id dentro do manifesto DASH
    const manifest = obj.video_dash_manifest || obj.dash_manifest;
    if (typeof manifest === "string" && manifest.includes("xpv_asset_id")) {
      const regex = /xpv_asset_id(?:%22|":)\s*(\d+)/g;
      let match;
      while ((match = regex.exec(manifest)) !== null) {
        if (match[1]) {
          byAssetId.set(match[1], bestUrl);
        }
      }
    }
  }

  function scanJsonTree(root) {
    if (!root || typeof root !== "object") return;
    const stack = [root];
    const seen = new WeakSet();

    while (stack.length > 0) {
      const node = stack.pop();
      if (!node || typeof node !== "object" || seen.has(node)) continue;
      seen.add(node);

      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          if (node[i] && typeof node[i] === "object") {
            stack.push(node[i]);
          }
        }
        continue;
      }

      if (node.video_versions || node.videoVersions || node.video_url) {
        indexMediaObject(node);
      }

      for (const key of Object.keys(node)) {
        const val = node[key];
        if (val && typeof val === "object") {
          stack.push(val);
        }
      }
    }
  }

  function tryParseAndIndex(text) {
    if (!text || typeof text !== "string") return;
    if (!text.includes("video_versions") && !text.includes("videoVersions") && !text.includes("video_url")) {
      return;
    }
    try {
      const cleaned = text.startsWith("for (;;);") ? text.slice(9) : text;
      const data = JSON.parse(cleaned);
      scanJsonTree(data);
    } catch (_) {
      // Ignora respostas que não são JSON válido
    }
  }

  // Intercepta fetch para capturar dados de mídia carregados dinamicamente
  const originalFetch = window.fetch;
  if (typeof originalFetch === "function") {
    window.fetch = function (...args) {
      const promise = originalFetch.apply(this, args);
      promise
        .then((response) => {
          if (!response || !response.ok) return;
          const ct = response.headers ? response.headers.get("content-type") || "" : "";
          if (!ct.includes("json") && !ct.includes("javascript") && !ct.includes("text")) return;
          response
            .clone()
            .text()
            .then(tryParseAndIndex)
            .catch(() => {});
        })
        .catch(() => {});
      return promise;
    };
  }

  // Intercepta XMLHttpRequest
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__instatimelineUrl = typeof url === "string" ? url : "";
    return originalOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener("load", function () {
      try {
        if (this.responseType === "" || this.responseType === "text") {
          tryParseAndIndex(this.responseText);
        } else if (this.responseType === "json" && this.response) {
          scanJsonTree(this.response);
        }
      } catch (_) {
        // Ignora
      }
    });
    return originalSend.apply(this, args);
  };

  function scanScriptTags() {
    const scripts = document.querySelectorAll('script[type="application/json"]');
    for (const s of scripts) {
      if (s.dataset.instatimelineScanned) continue;
      s.dataset.instatimelineScanned = "1";
      tryParseAndIndex(s.textContent);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scanScriptTags);
  } else {
    scanScriptTags();
  }

  function extractFromPropsObject(obj, depth = 0, seen = new WeakSet()) {
    if (!obj || typeof obj !== "object" || depth > 4 || seen.has(obj)) return null;
    seen.add(obj);

    if (obj.video_versions || obj.videoVersions || obj.video_url) {
      const direct =
        pickBestVideoUrl(obj.video_versions) ||
        pickBestVideoUrl(obj.videoVersions) ||
        (typeof obj.video_url === "string" && obj.video_url.startsWith("http") ? obj.video_url : null);
      if (direct) return direct;
    }

    if (typeof obj.code === "string" && byCode.has(obj.code)) {
      return byCode.get(obj.code);
    }
    if (typeof obj.shortcode === "string" && byCode.has(obj.shortcode)) {
      return byCode.get(obj.shortcode);
    }
    if (obj.pk && byId.has(String(obj.pk))) {
      return byId.get(String(obj.pk));
    }
    if (obj.id && byId.has(String(obj.id))) {
      return byId.get(String(obj.id));
    }

    for (const key of Object.keys(obj)) {
      if (key === "children" || key === "_owner" || key === "ref") continue;
      const val = obj[key];
      if (val && typeof val === "object" && !(val instanceof Node)) {
        const found = extractFromPropsObject(val, depth + 1, seen);
        if (found) return found;
      }
    }
    return null;
  }

  function findUrlFromReactFiber(videoEl) {
    let curr = videoEl;
    for (let step = 0; step < 8 && curr; step++) {
      const fiberKey = Object.keys(curr).find(
        (k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")
      );
      if (fiberKey) {
        let fiber = curr[fiberKey];
        for (let hop = 0; hop < 25 && fiber; hop++) {
          const url =
            extractFromPropsObject(fiber.memoizedProps) ||
            extractFromPropsObject(fiber.pendingProps);
          if (url) return url;
          fiber = fiber.return;
        }
      }
      curr = curr.parentElement;
    }
    return null;
  }

  window.addEventListener("INSTATIMELINE_RESOLVE_VIDEO", (e) => {
    const detail = e.detail || {};
    const { reqId, shortcode, posterUrl, assetIds } = detail;
    if (!reqId) return;

    scanScriptTags();

    let resolvedUrl = null;

    // 1. Tenta via React Fiber direto no elemento <video>
    const videoEl = document.querySelector(`video[data-instatimeline-req="${CSS.escape(reqId)}"]`);
    if (videoEl) {
      resolvedUrl = findUrlFromReactFiber(videoEl);
    }

    // 2. Tenta por shortcode (URL /reel/... ou /p/...)
    if (!resolvedUrl && shortcode && byCode.has(shortcode)) {
      resolvedUrl = byCode.get(shortcode);
    }

    // 3. Tenta por asset IDs do vídeo
    if (!resolvedUrl && Array.isArray(assetIds)) {
      for (const id of assetIds) {
        if (byAssetId.has(id)) {
          resolvedUrl = byAssetId.get(id);
          break;
        }
      }
    }

    // 4. Tenta pelo nome do arquivo do poster
    if (!resolvedUrl && posterUrl) {
      const key = getFilenameKey(posterUrl);
      if (key && byPosterFile.has(key)) {
        resolvedUrl = byPosterFile.get(key);
      }
    }

    window.dispatchEvent(
      new CustomEvent("INSTATIMELINE_VIDEO_RESOLVED", {
        detail: { reqId, url: resolvedUrl }
      })
    );
  });
})();
