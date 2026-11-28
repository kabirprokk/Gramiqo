/* Gramiqo v2.0.3 — page-tap.js (MAIN world, document_start)
   Passively captures Instagram's full-quality `video_versions` AND 1080p
   `video_dash_manifest` streams + media IDs from:
     1. Initial SSR <script type="application/json"> payloads
     2. Live window.fetch & XMLHttpRequest JSON responses (GraphQL, feed, reels, stories)
     3. Live React Fiber props on the exact <video> element clicked
   Zero mutation of Instagram behavior. */
(() => {
  "use strict";
  if (window.__GRAMIQO_TAP__) return;
  window.__GRAMIQO_TAP__ = true;

  const byCode = new Map();
  const byPk = new Map();

  function cleanUrl(u) {
    try {
      let s = String(u || "")
        .replace(/\\\//g, "/")
        .replace(/\\u0026/gi, "&")
        .replace(/&amp;/g, "&")
        .trim();
      if (!/^https?:\/\//.test(s)) return "";
      const parsed = new URL(s);
      parsed.searchParams.delete("bytestart");
      parsed.searchParams.delete("byteend");
      return parsed.toString();
    } catch {
      return "";
    }
  }

  // Parse Instagram DASH manifest, picking true OG 1080p+ highest-bitrate video
  // (preferring H.264 avc1 on ties for universal playback) + highest-bitrate AAC audio.
  function parseDashManifest(xml) {
    let dashVideoUrl = "";
    let dashVideoWidth = 0;
    let dashVideoBw = 0;
    let bestVScore = -1;
    let dashAudioUrl = "";
    let bestAbw = -1;
    try {
      const src = String(xml || "")
        .replace(/\\"/g, '"')
        .replace(/&quot;|&#34;/gi, '"')
        .replace(/\\u003c/gi, "<")
        .replace(/\\u003e/gi, ">")
        .replace(/\\\//g, "/")
        .replace(/\\u0026/gi, "&")
        .replace(/&#x26;/gi, "&")
        .replace(/&amp;/g, "&");
      for (const rep of src.matchAll(/<Representation([^>]+)>[\s\S]{0,2200}?<BaseURL>([^<]+)<\/BaseURL>/gi)) {
        const attrs = rep[1] || "";
        const url = cleanUrl(rep[2]);
        if (!url) continue;
        const bwM = attrs.match(/bandwidth="(\d+)"/i);
        const wM = attrs.match(/width="(\d+)"/i);
        const hM = attrs.match(/height="(\d+)"/i);
        const qM = attrs.match(/FBQualityLabel="(\d+)p"/i);
        const codecsM = attrs.match(/codecs="([^"]+)"/i);
        const codecs = (codecsM ? codecsM[1] : "").toLowerCase();
        const bw = bwM ? Number(bwM[1]) : 0;
        const w = wM ? Number(wM[1]) : 0;
        const h = hM ? Number(hM[1]) : 0;
        const qLabel = qM ? Number(qM[1]) : 0;
        const shortSide = w && h ? Math.min(w, h) : (w || h || qLabel);

        if (/mimeType="audio|audio\/mp4/i.test(attrs) || codecs.startsWith("mp4a")) {
          if (bw >= bestAbw) {
            bestAbw = bw;
            dashAudioUrl = url;
          }
        } else if (shortSide > 0 || /mimeType="video|video\/mp4/i.test(attrs)) {
          const effRes = Math.max(shortSide, qLabel);
          const codecTie = codecs.includes("avc1") ? 400000 : codecs.includes("hev1") || codecs.includes("hvc1") ? 200000 : 0;
          const score = effRes * 1000000000 + bw + codecTie;
          if (score > bestVScore) {
            bestVScore = score;
            dashVideoUrl = url;
            dashVideoWidth = effRes;
            dashVideoBw = bw;
          }
        }
      }
    } catch {}
    return { dashVideoUrl, dashVideoWidth, dashVideoBw, dashAudioUrl };
  }

  function bestFromVideoVersions(vv) {
    let bestUrl = "";
    let bestScore = -1;
    let bestRes = 0;
    if (!Array.isArray(vv)) return { url: "", width: 0 };
    for (const v of vv) {
      const u = cleanUrl(v?.url);
      if (!u) continue;
      const w = Number(v?.width) || 0;
      const h = Number(v?.height) || 0;
      const res = w && h ? Math.min(w, h) : (w || h);
      const typeBonus = v?.type === 101 ? 500 : v?.type === 103 ? 300 : 0;
      const score = w * (h || w) + typeBonus;
      if (score >= bestScore) {
        bestScore = score;
        bestUrl = u;
        bestRes = res;
      }
    }
    return { url: bestUrl, width: bestRes };
  }

  function recordMedia(entry) {
    if (!entry) return;
    const code = String(entry.code || "").trim();
    const pk = String(entry.pk || "").split("_")[0].trim();
    const videoUrl = cleanUrl(entry.videoUrl);
    const dashVideoUrl = cleanUrl(entry.dashVideoUrl);
    const dashAudioUrl = cleanUrl(entry.dashAudioUrl);
    if (!videoUrl && !dashVideoUrl && !dashAudioUrl) return;

    const existing = (code && byCode.get(code)) || (pk && byPk.get(pk)) || {};
    const useNewProg = videoUrl && (entry.width || 0) >= (existing.width || 0);
    const useNewDash =
      dashVideoUrl &&
      (!existing.dashVideoUrl ||
        (entry.dashVideoWidth || 0) > (existing.dashVideoWidth || 0) ||
        ((entry.dashVideoWidth || 0) === (existing.dashVideoWidth || 0) &&
          (entry.dashVideoBw || 0) >= (existing.dashVideoBw || 0)));

    const merged = {
      code: code || existing.code || "",
      pk: pk || existing.pk || "",
      videoUrl: useNewProg ? videoUrl : (existing.videoUrl || videoUrl),
      width: Math.max(entry.width || 0, existing.width || 0),
      dashVideoUrl: useNewDash ? dashVideoUrl : (existing.dashVideoUrl || dashVideoUrl),
      dashVideoWidth: Math.max(entry.dashVideoWidth || 0, existing.dashVideoWidth || 0),
      dashVideoBw: useNewDash ? (entry.dashVideoBw || 0) : (existing.dashVideoBw || 0),
      dashAudioUrl: dashAudioUrl || existing.dashAudioUrl || "",
      at: Date.now(),
    };

    if (merged.code) byCode.set(merged.code, merged);
    if (merged.pk) byPk.set(merged.pk, merged);
    if (byCode.size > 200) byCode.delete(byCode.keys().next().value);
    if (byPk.size > 200) byPk.delete(byPk.keys().next().value);
  }

  function harvestObject(root, maxSteps = 5000) {
    if (!root || typeof root !== "object") return null;
    let firstMatch = null;
    const seen = new WeakSet();
    const stack = [root];
    let steps = 0;

    while (stack.length && steps < maxSteps) {
      steps++;
      const cur = stack.pop();
      if (!cur || typeof cur !== "object") continue;
      if (seen.has(cur)) continue;
      seen.add(cur);

      if (Array.isArray(cur)) {
        for (let i = cur.length - 1; i >= 0; i--) {
          if (cur[i] && typeof cur[i] === "object") stack.push(cur[i]);
        }
        continue;
      }

      try {
        const vv = cur.video_versions;
        const vu = typeof cur.video_url === "string" ? cur.video_url : "";
        const dm =
          typeof cur.video_dash_manifest === "string"
            ? cur.video_dash_manifest
            : typeof cur.dash_manifest === "string"
            ? cur.dash_manifest
            : typeof cur.dashInfo?.video_dash_manifest === "string"
            ? cur.dashInfo.video_dash_manifest
            : "";

        if (Array.isArray(vv) || vu || dm) {
          const code = cur.code || cur.shortcode || "";
          const pk = cur.pk || cur.id || cur.media_id || "";
          const best = bestFromVideoVersions(vv);
          const videoUrl = best.url || cleanUrl(vu);
          const dash = dm ? parseDashManifest(dm) : { dashVideoUrl: "", dashVideoWidth: 0, dashVideoBw: 0, dashAudioUrl: "" };
          if (videoUrl || dash.dashVideoUrl || dash.dashAudioUrl) {
            const item = {
              code: String(code || ""),
              pk: String(pk || "").split("_")[0],
              videoUrl,
              width: best.width || (videoUrl ? 720 : 0),
              dashVideoUrl: dash.dashVideoUrl,
              dashVideoWidth: dash.dashVideoWidth,
              dashVideoBw: dash.dashVideoBw || 0,
              dashAudioUrl: dash.dashAudioUrl,
            };
            recordMedia(item);
            if (!firstMatch) firstMatch = item;
          }
        }
      } catch {}

      let keys;
      try { keys = Object.keys(cur); } catch { continue; }
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (k === "window" || k === "document" || k === "ownerDocument" || k === "parentNode") continue;
        try {
          const v = cur[k];
          if (v && typeof v === "object") stack.push(v);
        } catch {}
      }
    }
    return firstMatch;
  }

  function harvestText(text) {
    if (!text || text.length < 40 || text.length > 6000000) return;
    if (
      text.indexOf("video_versions") < 0 &&
      text.indexOf("video_url") < 0 &&
      text.indexOf("video_dash_manifest") < 0
    ) {
      return;
    }
    try {
      const trimmed = text.replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, "");
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try {
          harvestObject(JSON.parse(trimmed));
          return;
        } catch {}
        const lines = trimmed.split("\n");
        for (const line of lines) {
          const l = line.trim();
          if (l.startsWith("{") && l.includes("video_")) {
            try { harvestObject(JSON.parse(l), 3500); } catch {}
          }
        }
      }
    } catch {}
  }

  /* ---------------- Passive fetch & XHR tap ---------------- */

  try {
    const origFetch = window.fetch;
    if (typeof origFetch === "function") {
      window.fetch = function (...args) {
        const p = origFetch.apply(this, args);
        try {
          const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
          if (/\/graphql\/query|\/api\/v1\/|\/reel\/|\/p\//i.test(url)) {
            p.then((res) => {
              try {
                if (!res || !res.ok) return;
                const ct = res.headers?.get?.("content-type") || "";
                if (!/json|javascript|text/i.test(ct)) return;
                res.clone().text().then(harvestText).catch(() => {});
              } catch {}
            }).catch(() => {});
          }
        } catch {}
        return p;
      };
    }
  } catch {}

  try {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      try { this.__gqUrl = String(url || ""); } catch {}
      return origOpen.call(this, method, url, ...rest);
    };
    XMLHttpRequest.prototype.send = function (...args) {
      try {
        if (/\/graphql\/query|\/api\/v1\//i.test(this.__gqUrl || "")) {
          this.addEventListener("load", () => {
            try {
              if (this.status >= 200 && this.status < 300 && typeof this.responseText === "string") {
                harvestText(this.responseText);
              }
            } catch {}
          });
        }
      } catch {}
      return origSend.apply(this, args);
    };
  } catch {}

  function scanInitialScripts() {
    try {
      const scripts = document.querySelectorAll('script[type="application/json"], script:not([src])');
      for (const s of scripts) {
        const t = s.textContent || "";
        if (t.length > 80 && t.length < 4000000 && (t.includes("video_versions") || t.includes("video_dash_manifest"))) {
          harvestText(t);
        }
      }
    } catch {}
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scanInitialScripts, { once: true });
  } else {
    scanInitialScripts();
  }
  setTimeout(scanInitialScripts, 2000);

  /* ---------------- React Fiber inspection ---------------- */

  function inspectVideoFiber(videoEl) {
    if (!videoEl) return null;
    try {
      const fiberKey = Object.keys(videoEl).find(
        (k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")
      );
      if (!fiberKey) return null;

      let fiber = videoEl[fiberKey];
      let depth = 0;
      let foundCode = "";
      let foundPk = "";
      let bestDirect = null;

      while (fiber && depth < 42) {
        depth++;
        const props = fiber.memoizedProps;
        if (props && typeof props === "object") {
          const candidates = [
            props.post,
            props.media,
            props.item,
            props.clip,
            props.reel,
            props.video,
            props.story,
            props.xdt_api__v1__media__shortcode__web_info,
            props.data,
            props,
          ];
          for (const obj of candidates) {
            if (!obj || typeof obj !== "object") continue;
            const c = obj.code || obj.shortcode || obj.media?.code || "";
            const p = obj.pk || obj.mediaId || obj.media_id || obj.media?.pk || "";
            if (typeof c === "string" && /^[A-Za-z0-9_-]{5,20}$/.test(c) && !foundCode) foundCode = c;
            if ((typeof p === "string" || typeof p === "number") && /^\d{10,25}/.test(String(p)) && !foundPk) {
              foundPk = String(p).split("_")[0];
            }
            const vv = obj.video_versions || obj.media?.video_versions;
            const vu = obj.video_url || obj.media?.video_url || obj.src;
            const dm =
              obj.video_dash_manifest ||
              obj.dashManifest ||
              obj.dash_manifest ||
              obj.media?.video_dash_manifest ||
              obj.dashInfo?.video_dash_manifest ||
              "";
            if (Array.isArray(vv) || (typeof vu === "string" && /^https?:\/\//.test(vu)) || dm) {
              const best = bestFromVideoVersions(vv);
              const videoUrl = best.url || (typeof vu === "string" ? cleanUrl(vu) : "");
              const dash = dm ? parseDashManifest(dm) : { dashVideoUrl: "", dashVideoWidth: 0, dashAudioUrl: "" };
              if (videoUrl || dash.dashVideoUrl || dash.dashAudioUrl) {
                const candidate = {
                  code: String(c || foundCode || ""),
                  pk: String(p || foundPk || "").split("_")[0],
                  videoUrl,
                  width: best.width || (videoUrl ? 720 : 0),
                  dashVideoUrl: dash.dashVideoUrl,
                  dashVideoWidth: dash.dashVideoWidth,
                  dashAudioUrl: dash.dashAudioUrl,
                };
                recordMedia(candidate);
                // Prefer merging both progressive AND 1080p DASH info
                if (!bestDirect) {
                  bestDirect = candidate;
                } else {
                  bestDirect = {
                    code: bestDirect.code || candidate.code,
                    pk: bestDirect.pk || candidate.pk,
                    videoUrl: candidate.width > bestDirect.width && candidate.videoUrl ? candidate.videoUrl : (bestDirect.videoUrl || candidate.videoUrl),
                    width: Math.max(bestDirect.width, candidate.width),
                    dashVideoUrl: candidate.dashVideoWidth > bestDirect.dashVideoWidth && candidate.dashVideoUrl ? candidate.dashVideoUrl : (bestDirect.dashVideoUrl || candidate.dashVideoUrl),
                    dashVideoWidth: Math.max(bestDirect.dashVideoWidth, candidate.dashVideoWidth),
                    dashAudioUrl: bestDirect.dashAudioUrl || candidate.dashAudioUrl,
                  };
                }
              }
            }
          }
          if (bestDirect?.dashVideoWidth >= 1080 && bestDirect?.dashAudioUrl) break;
        }
        fiber = fiber.return;
      }

      const cached = (foundCode && byCode.get(foundCode)) || (foundPk && byPk.get(foundPk)) || null;
      if (bestDirect && cached) {
        return {
          code: bestDirect.code || cached.code || foundCode,
          pk: bestDirect.pk || cached.pk || foundPk,
          videoUrl: (cached.width || 0) > (bestDirect.width || 0) ? cached.videoUrl : (bestDirect.videoUrl || cached.videoUrl),
          width: Math.max(bestDirect.width || 0, cached.width || 0),
          dashVideoUrl: (cached.dashVideoWidth || 0) > (bestDirect.dashVideoWidth || 0) ? cached.dashVideoUrl : (bestDirect.dashVideoUrl || cached.dashVideoUrl),
          dashVideoWidth: Math.max(bestDirect.dashVideoWidth || 0, cached.dashVideoWidth || 0),
          dashAudioUrl: bestDirect.dashAudioUrl || cached.dashAudioUrl || "",
        };
      }
      if (bestDirect) return { ...bestDirect, code: bestDirect.code || foundCode, pk: bestDirect.pk || foundPk };
      if (cached) return cached;
      if (foundCode || foundPk) {
        return { code: foundCode, pk: foundPk, videoUrl: "", width: 0, dashVideoUrl: "", dashVideoWidth: 0, dashAudioUrl: "" };
      }
    } catch {}
    return null;
  }

  /* ---------------- Bridge to isolated content script ---------------- */

  window.addEventListener("message", (ev) => {
    if (ev.source !== window) return;
    const msg = ev.data;
    if (!msg || msg.source !== "gramiqo-cs" || msg.type !== "INSPECT_VIDEO") return;

    const reqId = msg.reqId || "";
    const hintCode = String(msg.code || "");
    const hintPk = String(msg.pk || "");

    let result = null;
    try {
      const videoEl = document.querySelector('video[data-gq-probe="1"]');
      if (videoEl) result = inspectVideoFiber(videoEl);

      const mergeWith = (cached) => {
        if (!cached) return;
        if (!result) { result = { ...cached }; return; }
        result = {
          code: result.code || cached.code || "",
          pk: result.pk || cached.pk || "",
          videoUrl: (cached.width || 0) > (result.width || 0) ? cached.videoUrl : (result.videoUrl || cached.videoUrl),
          width: Math.max(result.width || 0, cached.width || 0),
          dashVideoUrl: (cached.dashVideoWidth || 0) > (result.dashVideoWidth || 0) ? cached.dashVideoUrl : (result.dashVideoUrl || cached.dashVideoUrl),
          dashVideoWidth: Math.max(result.dashVideoWidth || 0, cached.dashVideoWidth || 0),
          dashAudioUrl: result.dashAudioUrl || cached.dashAudioUrl || "",
        };
      };

      if (hintCode && byCode.has(hintCode)) mergeWith(byCode.get(hintCode));
      if (hintPk && byPk.has(hintPk)) mergeWith(byPk.get(hintPk));

      if (!result || ((result.width || 0) < 1080 && (result.dashVideoWidth || 0) < 1080)) {
        scanInitialScripts();
        const c = result?.code || hintCode;
        const p = result?.pk || hintPk;
        if (c && byCode.has(c)) mergeWith(byCode.get(c));
        if (p && byPk.has(p)) mergeWith(byPk.get(p));
      }
    } catch {}

    window.postMessage(
      { source: "gramiqo-main", type: "INSPECT_VIDEO_RES", reqId, data: result || null },
      "*"
    );
  });
})();
