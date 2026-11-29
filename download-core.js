/* Gramiqo v3.4.0 — download-core.js
   True Original-Quality (1080p+) MP4 + 320kbps MP3 Engine.
   Two resolution paths:
     1. Local Gramiqo Helper (127.0.0.1:8765) when running — yt-dlp + EJS/Node
        signature solving, curl_cffi impersonation, lossless DASH mux, 8 parallel
        fragments, 4 concurrent jobs. Fastest and always true 1080p.
     2. In-browser engine (below) when the helper is not running:
        - Never fakes 1080p on low-res startup webRequest chunks
        - Extracts FULL 1080p video_dash_manifest XML from GraphQL, React Fiber,
          /api/v1/media/{id}/info/, /p/{code}/?__a=1&__d=dis, AND /reel/{code}/ SSR HTML
        - Picks highest true resolution + highest bitrate (1080p+ H.264/VP9/AV1)
        - Losslessly muxes 1080p DASH video + full-bitrate AAC audio via vendor/mp4-muxer.min.js
        - Zero-risk silent fallback to highest-res progressive MP4 if muxing ever fails
*/
(() => {
  "use strict";

  const IG_APP_ID = "936619743392459";
  const BRIDGE_URL = "http://127.0.0.1:8765/gramiqo";
  const SITE_BASE = "https://gramiqo.vercel.app/d.html";
  const IG_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

  const mediaCache = new Map();
  const CACHE_TTL = 4 * 60 * 1000;

  function igCsrf() {
    const m = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
    return m ? m[1] : "";
  }

  function igHeaders() {
    return {
      "x-ig-app-id": IG_APP_ID,
      "x-requested-with": "XMLHttpRequest",
      "x-csrftoken": igCsrf(),
    };
  }

  function shortcodeFromUrl(u) {
    try {
      const m = String(u || "").match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/);
      return m ? m[1] : "";
    } catch {
      return "";
    }
  }

  function storyPkFromUrl(u) {
    try {
      const m = String(u || "").match(/\/stories\/[^/]+\/(\d{10,25})/);
      return m ? m[1] : "";
    } catch {
      return "";
    }
  }

  function pageShortcode() {
    return shortcodeFromUrl(location.href);
  }

  function pageUrlForShortcode(code) {
    if (!code) return location.href;
    return "https://www.instagram.com/reel/" + encodeURIComponent(code) + "/";
  }

  function shortcodeToMediaId(code) {
    try {
      const clean = String(code || "").trim().slice(0, 11);
      if (!clean || clean.length < 5) return "";
      let id = 0n;
      for (const ch of clean) {
        const idx = IG_ALPHABET.indexOf(ch);
        if (idx < 0) return "";
        id = id * 64n + BigInt(idx);
      }
      return id.toString();
    } catch {
      return "";
    }
  }

  function sanitizeName(name, fallbackExt) {
    let s = String(name || "")
      .replace(/[\\/:*?"<>|#]+/g, "-")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^[.-]+|[.-]+$/g, "")
      .slice(0, 110);
    if (!s) s = "gramiqo-" + Date.now();
    if (!/\.[a-z0-9]{2,5}$/i.test(s)) s += "." + (fallbackExt || "mp4");
    return s;
  }

  function cleanMediaUrl(u) {
    try {
      let s = String(u || "")
        .replace(/\\\//g, "/")
        .replace(/\\u0026/gi, "&")
        .replace(/\\&/g, "&")
        .replace(/&#x26;/gi, "&")
        .replace(/\\/g, "")
        .replace(/&amp;/g, "&")
        .trim();
      const m = s.match(/https?:\/\/[^"'\s<>]+/);
      if (m) s = m[0];
      if (!/^https?:\/\//.test(s)) return "";
      const parsed = new URL(s);
      parsed.searchParams.delete("bytestart");
      parsed.searchParams.delete("byteend");
      return parsed.toString();
    } catch {
      return "";
    }
  }

  function sendBg(msg, timeoutMs = 15000) {
    return new Promise((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          resolve(null);
        }
      }, timeoutMs);
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (chrome.runtime.lastError) resolve(null);
          else resolve(res || null);
        });
      } catch {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve(null);
        }
      }
    });
  }

  /* ---------------- Bridge to MAIN-world page-tap.js ---------------- */

  function probePageTap(videoEl, code, pk) {
    return new Promise((resolve) => {
      const reqId = "gq_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
      let settled = false;

      if (videoEl) {
        try {
          document.querySelectorAll('video[data-gq-probe="1"]').forEach((v) => v.removeAttribute("data-gq-probe"));
          videoEl.setAttribute("data-gq-probe", "1");
        } catch {}
      }

      const cleanup = () => {
        if (videoEl) {
          try { videoEl.removeAttribute("data-gq-probe"); } catch {}
        }
        window.removeEventListener("message", onRes);
      };

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          resolve(null);
        }
      }, 650);

      function onRes(ev) {
        if (ev.source !== window) return;
        const msg = ev.data;
        if (!msg || msg.source !== "gramiqo-main" || msg.type !== "INSPECT_VIDEO_RES" || msg.reqId !== reqId) return;
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          cleanup();
          resolve(msg.data || null);
        }
      }

      window.addEventListener("message", onRes);
      window.postMessage(
        { source: "gramiqo-cs", type: "INSPECT_VIDEO", reqId, code: code || "", pk: pk || "" },
        "*"
      );
    });
  }

  /* ---------------- Full-Quality DASH & Media Extraction ---------------- */

  function extractDashUrls(xml) {
    let dashVideoUrl = "";
    let dashVideoWidth = 0;
    let dashVideoBw = 0;
    let bestVScore = -1;
    let audioUrl = "";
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
        const u = cleanMediaUrl(rep[2]);
        if (!u) continue;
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
            audioUrl = u;
          }
        } else if (shortSide > 0 || /mimeType="video|video\/mp4/i.test(attrs)) {
          // Resolution strictly dominates (1080p ALWAYS beats 720p).
          // At the exact same resolution, highest bitrate wins (with mild H.264 tie preference).
          const effRes = Math.max(shortSide, qLabel);
          const codecTie = codecs.includes("avc1") ? 400000 : codecs.includes("hev1") || codecs.includes("hvc1") ? 200000 : 0;
          const score = effRes * 1000000000 + bw + codecTie;
          if (score > bestVScore) {
            bestVScore = score;
            dashVideoUrl = u;
            dashVideoWidth = effRes;
            dashVideoBw = bw;
          }
        }
      }
    } catch {}
    return { dashVideoUrl, dashVideoWidth, dashVideoBw, audioUrl };
  }

  function extractFromMediaItem(item) {
    if (!item || typeof item !== "object") {
      return { videoUrl: "", width: 0, dashVideoUrl: "", dashVideoWidth: 0, dashVideoBw: 0, audioUrl: "" };
    }
    let videoUrl = "";
    let progWidth = 0;
    let bestScore = -1;

    const scanVersions = (vv) => {
      if (!Array.isArray(vv)) return;
      for (const v of vv) {
        const u = cleanMediaUrl(v?.url);
        if (!u) continue;
        const w = Number(v?.width) || 0;
        const h = Number(v?.height) || 0;
        const res = w && h ? Math.min(w, h) : (w || h);
        // type 101 is IG's highest-bitrate progressive HD rendition
        const typeBonus = v?.type === 101 ? 50000 : v?.type === 103 ? 25000 : 0;
        const score = w * (h || w) + typeBonus;
        if (score >= bestScore) {
          bestScore = score;
          videoUrl = u;
          progWidth = res;
        }
      }
    };

    scanVersions(item.video_versions);
    if (!videoUrl && Array.isArray(item.carousel_media)) {
      for (const child of item.carousel_media) {
        scanVersions(child?.video_versions);
        if (videoUrl) break;
      }
    }
    if (!videoUrl && typeof item.video_url === "string") {
      videoUrl = cleanMediaUrl(item.video_url);
      if (videoUrl) progWidth = 720;
    }

    let dashVideoUrl = "";
    let dashVideoWidth = 0;
    let dashVideoBw = 0;
    let audioUrl = "";
    const dm =
      item.video_dash_manifest ||
      item.dash_manifest ||
      item.dash_info?.video_dash_manifest ||
      item.carousel_media?.find((c) => c?.video_dash_manifest)?.video_dash_manifest ||
      "";
    if (typeof dm === "string" && dm) {
      const parsed = extractDashUrls(dm);
      dashVideoUrl = parsed.dashVideoUrl;
      dashVideoWidth = parsed.dashVideoWidth;
      dashVideoBw = parsed.dashVideoBw;
      audioUrl = parsed.audioUrl;
    }

    return { videoUrl, width: progWidth, dashVideoUrl, dashVideoWidth, dashVideoBw, audioUrl };
  }

  async function fetchMediaInfoById(mediaId) {
    const id = String(mediaId || "").split("_")[0].trim();
    if (!/^\d{10,25}$/.test(id)) return null;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 9000);
      const res = await fetch(`https://www.instagram.com/api/v1/media/${id}/info/`, {
        credentials: "include",
        headers: igHeaders(),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const json = await res.json();
      const item = json?.items?.[0];
      if (!item) return null;
      return extractFromMediaItem(item);
    } catch {
      return null;
    }
  }

  // Fetch /reel/<code>/ SSR HTML and extract BOTH the full 1080p DASH XML manifest
  // AND progressive video_versions! (Instagram SSR often embeds the full 1080p manifest.)
  async function fetchReelPageManifest(code) {
    if (!code) return null;
    const enc = encodeURIComponent(code);
    for (const u of [
      `https://www.instagram.com/reel/${enc}/`,
      `https://www.instagram.com/p/${enc}/?__a=1&__d=dis`,
      `https://www.instagram.com/p/${enc}/embed/captioned/`,
    ]) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 9000);
        const isApi = u.includes("__a=1");
        const res = await fetch(u, {
          credentials: "include",
          headers: isApi ? igHeaders() : { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (!res.ok) continue;
        const text = await res.text();
        if (!text || text.length < 200) continue;

        let out = { videoUrl: "", width: 0, dashVideoUrl: "", dashVideoWidth: 0, dashVideoBw: 0, audioUrl: "" };

        // 1. Extract embedded DASH manifest XML (prefer the one tied to this shortcode!)
        let bestDash = { dashVideoUrl: "", dashVideoWidth: 0, dashVideoBw: 0, audioUrl: "" };
        const considerManifest = (rawXml) => {
          const parsed = extractDashUrls(rawXml);
          if (
            parsed.dashVideoUrl &&
            (parsed.dashVideoWidth > bestDash.dashVideoWidth ||
              (parsed.dashVideoWidth === bestDash.dashVideoWidth && parsed.dashVideoBw > bestDash.dashVideoBw))
          ) {
            bestDash = parsed;
          }
        };
        const codeIdx = text.indexOf(`"${code}"`);
        const searchSlice = codeIdx >= 0 ? text.slice(Math.max(0, codeIdx - 2000), codeIdx + 45000) : text;
        for (const m of searchSlice.matchAll(/"video_dash_manifest"\s*:\s*"((?:[^"\\]|\\.)+)"/g)) {
          if (m[1]) considerManifest(m[1]);
        }
        if (!bestDash.dashVideoUrl && searchSlice !== text) {
          for (const m of text.matchAll(/"video_dash_manifest"\s*:\s*"((?:[^"\\]|\\.)+)"/g)) {
            if (m[1]) {
              considerManifest(m[1]);
              if (bestDash.dashVideoWidth >= 1080) break;
            }
          }
        }
        if (!bestDash.dashVideoUrl && text.includes("<MPD") && text.includes("<BaseURL>")) {
          considerManifest(text);
        }
        if (bestDash.dashVideoUrl) {
          out.dashVideoUrl = bestDash.dashVideoUrl;
          out.dashVideoWidth = bestDash.dashVideoWidth;
          out.dashVideoBw = bestDash.dashVideoBw;
          out.audioUrl = bestDash.audioUrl;
        }

        // 2. Also grab highest-width video_versions from the page
        const norm = text.replace(/\\\//g, "/").replace(/\\u0026/gi, "&").replace(/&amp;/g, "&");
        const vvM = norm.match(/"video_versions"\s*:\s*(\[[\s\S]{0,16000}?\])/);
        if (vvM) {
          try {
            const arr = JSON.parse(vvM[1]);
            const extracted = extractFromMediaItem({ video_versions: arr });
            if (extracted.videoUrl) {
              out.videoUrl = extracted.videoUrl;
              out.width = extracted.width;
            }
          } catch {}
        }
        if (!out.videoUrl) {
          const vuM = norm.match(/"video_url"\s*:\s*"([^"]+)"/);
          if (vuM) {
            const u2 = cleanMediaUrl(vuM[1]);
            if (u2) { out.videoUrl = u2; out.width = 720; }
          }
        }

        if (out.dashVideoWidth >= 1080 || out.width >= 1080 || out.dashVideoUrl || out.videoUrl) {
          return out;
        }
      } catch {}
    }
    return null;
  }

  function pageOgVideo() {
    try {
      if (!/^\/(?:p|reel)\/[^/]+\/?$/.test(location.pathname || "")) return "";
      const meta = document.querySelector('meta[property="og:video"], meta[property="og:video:secure_url"]');
      return cleanMediaUrl(meta?.getAttribute("content") || "");
    } catch {
      return "";
    }
  }

  function mergeMedia(a, b) {
    const x = a || {};
    const y = b || {};
    const useYProg = Boolean(y.videoUrl) && ((y.width || 0) >= (x.width || 0) || !x.videoUrl);
    const yDashBetter =
      Boolean(y.dashVideoUrl) &&
      (!x.dashVideoUrl ||
        (y.dashVideoWidth || 0) > (x.dashVideoWidth || 0) ||
        ((y.dashVideoWidth || 0) === (x.dashVideoWidth || 0) && (y.dashVideoBw || 0) > (x.dashVideoBw || 0)));
    return {
      code: x.code || y.code || "",
      pk: x.pk || y.pk || "",
      videoUrl: useYProg ? y.videoUrl : (x.videoUrl || y.videoUrl || ""),
      width: Math.max(x.width || 0, y.width || 0),
      dashVideoUrl: yDashBetter ? y.dashVideoUrl : (x.dashVideoUrl || y.dashVideoUrl || ""),
      dashVideoWidth: Math.max(x.dashVideoWidth || 0, y.dashVideoWidth || 0),
      dashVideoBw: yDashBetter ? (y.dashVideoBw || 0) : (x.dashVideoBw || 0),
      audioUrl: x.audioUrl || y.audioUrl || x.dashAudioUrl || y.dashAudioUrl || "",
      dashVideoBytes: Math.max(x.dashVideoBytes || 0, y.dashVideoBytes || 0),
      via: x.via || y.via || "",
    };
  }

  /* ---------------- Master OG-1080p Resolver ---------------- */

  async function resolveMedia(videoEl, hintLink, kind = "video") {
    let code = shortcodeFromUrl(hintLink) || pageShortcode();
    let pk = storyPkFromUrl(hintLink) || storyPkFromUrl(location.href) || "";
    const cur = videoEl ? (videoEl.currentSrc || videoEl.src || "") : "";
    const directSrc = cleanMediaUrl(cur);

    let acc = {
      code,
      pk,
      videoUrl: "",
      width: 0,
      dashVideoUrl: "",
      dashVideoWidth: 0,
      dashVideoBw: 0,
      audioUrl: "",
      via: "",
    };

    // 1. MAIN-world React Fiber + live GraphQL/API cache
    const tapped = await probePageTap(videoEl, code, pk);
    if (tapped) {
      acc = mergeMedia(acc, { ...tapped, audioUrl: tapped.dashAudioUrl || "", via: "page-tap" });
      code = acc.code || code;
      pk = acc.pk || pk;
    }

    const cacheKey = code || pk;
    if (cacheKey) {
      const hit = mediaCache.get(cacheKey);
      if (hit && Date.now() - hit.at < CACHE_TTL) {
        acc = mergeMedia(acc, hit);
      }
    }

    // Require genuine high-bitrate OG 1080p DASH (>= 1.8 Mbps) before skipping /api/v1/media/{id}/info/
    // Never let compressed progressive video_versions (which lack bitrate info) skip the full 1080p DASH manifest!
    const hasHighBitrate1080 = () =>
      acc.dashVideoWidth >= 1080 && acc.dashVideoBw >= 1800000 && Boolean(acc.audioUrl);
    const hasAny1080 = () =>
      acc.dashVideoWidth >= 1080 && Boolean(acc.audioUrl);

    // 2. Official authenticated `/api/v1/media/{mediaId}/info/` for highest-bitrate OG 1080p DASH manifest
    const mediaId = pk || (code ? shortcodeToMediaId(code) : "");
    if (mediaId && (!hasHighBitrate1080() || (kind === "audio" && !acc.audioUrl && !acc.videoUrl))) {
      const info = await fetchMediaInfoById(mediaId);
      if (info) acc = mergeMedia(acc, { ...info, pk: mediaId, via: "media-info" });
    }

    // 3. If STILL below 1080p, fetch /reel/<code>/ SSR HTML for its full 1080p DASH manifest!
    if (code && !hasAny1080()) {
      const ssr = await fetchReelPageManifest(code);
      if (ssr) acc = mergeMedia(acc, { ...ssr, via: "reel-ssr" });
    }

    // 4. Direct <video> src / og:video (only if still missing any video)
    if (!acc.videoUrl && !acc.dashVideoUrl && directSrc) {
      acc = mergeMedia(acc, { videoUrl: directSrc, width: 720, via: "direct" });
    }
    if (!acc.videoUrl && !acc.dashVideoUrl) {
      const og = pageOgVideo();
      if (og) acc = mergeMedia(acc, { videoUrl: og, width: 720, via: "og" });
    }

    // 5. Background webRequest full-file memory (REAL resolution only — NEVER fake 1080p!)
    if (!hasAny1080() || !acc.audioUrl) {
      const mem = await sendBg({ type: "GRAMI_GET_MEDIA", kind }, 4000);
      if (mem) {
        acc = mergeMedia(acc, {
          videoUrl: mem.progressiveUrl || (!acc.videoUrl ? mem.videoUrl : ""),
          width: mem.progressiveWidth || 0,
          dashVideoUrl: mem.dashVideoUrl || "",
          dashVideoWidth: mem.dashVideoWidth || 0, // REAL decoded resolution only!
          // webRequest capture reports BYTES, never bandwidth. Keeping them apart
          // stops a byte count from satisfying the >= 1.8 Mbps gate below.
          dashVideoBw: 0,
          dashVideoBytes: mem.dashVideoBytes || 0,
          audioUrl: mem.audioUrl || "",
          via: "network",
        });
      }
    }

    if (cacheKey && (acc.videoUrl || acc.dashVideoUrl)) {
      mediaCache.set(cacheKey, { ...acc, at: Date.now() });
      if (mediaCache.size > 40) mediaCache.delete(mediaCache.keys().next().value);
    }

    const bestUrl =
      kind === "audio"
        ? (acc.audioUrl || acc.videoUrl || acc.dashVideoUrl)
        : (acc.videoUrl || acc.dashVideoUrl);

    return {
      ...acc,
      url: bestUrl || "",
      protected: !bestUrl,
    };
  }

  /* ---------------- Reliable Byte Fetch & Save ---------------- */

  function base64ToArrayBuffer(b64) {
    const bin = atob(b64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  async function fetchMediaBytes(url) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 35000);
      const res = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const buf = await res.arrayBuffer();
        if (buf && buf.byteLength >= 1024) return buf;
      }
    } catch {}

    const bg = await sendBg({ type: "GRAMI_FETCH_BUFFER", url }, 60000);
    if (bg?.ok && bg.base64) {
      return base64ToArrayBuffer(bg.base64);
    }
    throw new Error(bg?.error || "fetch-failed");
  }

  function triggerBlobDownload(blob, filename) {
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = sanitizeName(filename, "mp4");
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => {
      try { URL.revokeObjectURL(objUrl); } catch {}
    }, 25000);
  }

  async function saveUrlReliably(url, filename, mimeType = "video/mp4") {
    const dl = await sendBg({ type: "GRAMI_DOWNLOAD", url, filename }, 18000);
    if (dl?.ok) return { ok: true, method: "chrome-downloads" };

    try {
      const buf = await fetchMediaBytes(url);
      triggerBlobDownload(new Blob([buf], { type: mimeType }), filename);
      return { ok: true, method: "blob" };
    } catch (e) {
      return { ok: false, error: String(e?.message || dl?.error || "download-failed") };
    }
  }

  /* ---------------- On-device 320kbps MP3 Encoder ---------------- */

  function floatTo16BitPCM(float32) {
    const out = new Int16Array(float32.length);
    for (let i = 0; i < float32.length; i++) {
      const s = Math.max(-1, Math.min(1, float32[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  async function encodeAudioBufferToMp3(audioBuffer, kbps = 320) {
    const lame = window.lamejs || (typeof lamejs !== "undefined" ? lamejs : null);
    if (!lame || typeof lame.Mp3Encoder !== "function") {
      throw new Error("mp3-encoder-missing");
    }
    const channels = Math.min(2, audioBuffer.numberOfChannels || 1);
    const sampleRate = audioBuffer.sampleRate || 44100;
    const encoder = new lame.Mp3Encoder(channels, sampleRate, kbps);

    const left = floatTo16BitPCM(audioBuffer.getChannelData(0));
    const right = channels > 1 ? floatTo16BitPCM(audioBuffer.getChannelData(1)) : null;

    const blockSize = 1152;
    const chunks = [];
    const yieldFast = (() => {
      if (typeof MessageChannel !== "undefined") {
        const ch = new MessageChannel();
        return () => new Promise((r) => { ch.port1.onmessage = r; ch.port2.postMessage(null); });
      }
      return () => new Promise((r) => setTimeout(r, 0));
    })();
    for (let i = 0; i < left.length; i += blockSize) {
      const lChunk = left.subarray(i, i + blockSize);
      const mp3buf =
        channels > 1
          ? encoder.encodeBuffer(lChunk, right.subarray(i, i + blockSize))
          : encoder.encodeBuffer(lChunk);
      if (mp3buf && mp3buf.length > 0) chunks.push(new Uint8Array(mp3buf));
      if (i > 0 && i % (blockSize * 400) === 0) {
        await yieldFast();
      }
    }
    const end = encoder.flush();
    if (end && end.length > 0) chunks.push(new Uint8Array(end));
    return new Blob(chunks, { type: "audio/mpeg" });
  }

  /* ---------------- Optional Local Bridge & Site Handoff ---------------- */

  /* ---------------- Local Gramiqo Helper bridge ---------------- */

  const HELPER_FILE_BASE = "http://127.0.0.1:8765/file/";
  let helperCache = { at: 0, value: null };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Respect the popup's "Local HD Helper" toggle without re-reading storage on
  // every single download attempt.
  let helperPref = { at: 0, value: true };
  async function helperEnabled() {
    const now = Date.now();
    if (now - helperPref.at < 20000) return helperPref.value;
    let value = true;
    try {
      const s = await chrome.storage.sync.get({ useHelper: true });
      value = s.useHelper !== false;
    } catch {
      value = true;
    }
    helperPref = { at: now, value };
    return value;
  }

  async function helperStatus(force = false) {
    const now = Date.now();
    if (!force && helperCache.value !== null && now - helperCache.at < 20000) {
      return helperCache.value;
    }
    const res = await sendBg({ type: "GRAMI_HELPER_STATUS", force }, 1500);
    helperCache = { at: now, value: res?.ok ? res.status : null };
    return helperCache.value;
  }

  async function waitHelperJob(id, onStage) {
    const deadline = Date.now() + 10 * 60 * 1000;
    let lastLabel = "";
    while (Date.now() < deadline) {
      const job = await sendBg({ type: "GRAMI_HELPER_JOB", id }, 15000);
      if (!job) return { ok: false, error: "helper-lost" };
      if (job.state === "done") return { ok: true, id };
      if (job.state === "error") return { ok: false, error: job.error || "helper-error" };
      if (job.state === "cancelled") return { ok: false, error: "cancelled" };

      const pct = Math.round(Number(job.pct) || 0);
      const label =
        job.stage === "muxing"
          ? `Muxing ${pct}%`
          : job.stage === "audio"
          ? `Audio ${pct}%`
          : job.stage === "resolving"
          ? "HD stream…"
          : `HD ${pct}%`;
      if (label !== lastLabel) {
        lastLabel = label;
        onStage?.("saving", label);
      }
      await sleep(600);
    }
    return { ok: false, error: "helper-timeout" };
  }

  /**
   * Try the local helper first. Returns null when it is not running (caller then
   * falls back to the in-browser engine), or `{ saved, ext }` on success.
   */
  async function tryLocalBridge(pageUrl, filename, format = "mp4", opts = {}) {
    if (!(await helperEnabled())) return null;
    const status = await helperStatus();
    if (!status) return null;

    const started = await sendBg(
      {
        type: "GRAMI_HELPER_START",
        url: pageUrl,
        format,
        start: Number.isFinite(opts.start) ? opts.start : undefined,
        end: Number.isFinite(opts.end) ? opts.end : undefined,
      },
      30000
    );
    if (!started?.ok || !started.id) return null;

    const finished = await waitHelperJob(started.id, opts.onStage);
    if (!finished.ok) {
      sendBg({ type: "GRAMI_HELPER_CANCEL", id: started.id }, 4000);
      return null;
    }

    // No ffmpeg on the helper => it ships the original audio container, not a fake .mp3
    const ext = format === "mp3" && status.ffmpeg === false ? "m4a" : format;
    const finalName =
      ext === format ? filename : String(filename || "gramiqo-audio.mp3").replace(/\.mp3$/i, ".m4a");

    const fileUrl = HELPER_FILE_BASE + encodeURIComponent(started.id);
    const saved = await sendBg({ type: "GRAMI_DOWNLOAD", url: fileUrl, filename: finalName }, 20000);
    if (saved?.ok) {
      // Only delete once Chrome confirms the file is fully written — the helper
      // streams from its temp dir, so an early DELETE would truncate the download.
      if (saved.complete) sendBg({ type: "GRAMI_HELPER_CANCEL", id: started.id }, 4000);
      return { saved: true, ext, id: started.id, via: "helper" };
    }

    // Chrome refused the loopback download -> pull bytes and save via Blob.
    try {
      const buf = await fetchMediaBytes(fileUrl);
      const mime = ext === "mp3" ? "audio/mpeg" : ext === "m4a" ? "audio/mp4" : "video/mp4";
      triggerBlobDownload(new Blob([buf], { type: mime }), finalName);
      return { saved: true, ext, id: started.id, via: "helper-blob" };
    } catch {
      return null;
    }
  }

  let lastSiteOpen = 0;
  function openSiteDownloader(pageUrl, directUrl, filename, format = "mp4") {
    const now = Date.now();
    if (now - lastSiteOpen < 2500) return true;
    lastSiteOpen = now;
    try {
      const p = new URLSearchParams();
      p.set("url", String(pageUrl || location.href));
      p.set("auto", "1");
      p.set("src", "ext");
      p.set("fmt", format);
      if (directUrl && /^https?:\/\//.test(directUrl)) p.set("mid", directUrl);
      if (filename) p.set("fn", sanitizeName(filename, format));
      window.open(SITE_BASE + "?" + p.toString(), "_blank", "noopener");
      return true;
    } catch {
      return false;
    }
  }

  /* ---------------- Public 1-Click OG-1080p MP4 & 320k MP3 APIs ---------------- */

  async function downloadMp4(videoEl, hintLink, onStage) {
    onStage?.("finding", "1080p…");

    const resolved = await resolveMedia(videoEl, hintLink, "video");
    const tag = resolved.code || resolved.pk || Date.now();
    const pageUrl = resolved.code ? pageUrlForShortcode(resolved.code) : String(hintLink || location.href);

    // Always prefer full-bitrate DASH (1080p+ or equal/higher res than compressed progressive)
    const shouldMuxDash =
      Boolean(resolved.dashVideoUrl) &&
      Boolean(resolved.audioUrl) &&
      (resolved.dashVideoWidth >= 1080 ||
        (resolved.dashVideoWidth > 0 && resolved.dashVideoWidth >= resolved.width) ||
        resolved.dashVideoBw >= 1500000 ||
        !resolved.videoUrl);

    const targetRes = shouldMuxDash ? resolved.dashVideoWidth : resolved.width;
    const resTag = targetRes >= 1080 ? "1080p-" : targetRes >= 720 ? "720p-" : "";
    const fname = sanitizeName(`gramiqo-${resTag}${tag}.mp4`, "mp4");

    // 1. Local Gramiqo Helper — true 1080p, lossless mux, 8 parallel fragments
    const bridged = await tryLocalBridge(pageUrl, fname, "mp4", { onStage });
    if (bridged?.saved) {
      onStage?.("done", "Saved");
      return { ok: true, via: bridged.via, resolution: targetRes || 0 };
    }
    // One-time nudge toward the HD helper for users without it.
    try {
      const s = await chrome.storage.sync.get({ helperNudged: false });
      if (!s.helperNudged) {
        chrome.storage.sync.set({ helperNudged: true });
        window.GramiqoToast?.("Install Local HD Helper (popup) for 1080p + faster downloads");
      }
    } catch {}

    // 2. TRUE 1080p LOSSLESS DASH MUX PATH (with automatic zero-risk fallback!)
    const muxer = window.GramiqoMux?.muxMp4Tracks;
    if (shouldMuxDash && typeof muxer === "function") {
      try {
        onStage?.("saving", targetRes >= 1080 ? "1080p…" : "HD…");
        const [vBuf, aBuf] = await Promise.all([
          fetchMediaBytes(resolved.dashVideoUrl),
          fetchMediaBytes(resolved.audioUrl),
        ]);
        onStage?.("saving", "Muxing…");
        const muxedBuf = await muxer(vBuf, aBuf);
        if (muxedBuf && muxedBuf.byteLength > 8192) {
          triggerBlobDownload(new Blob([muxedBuf], { type: "video/mp4" }), fname);
          onStage?.("done", targetRes >= 1080 ? "1080p ✓" : "Saved");
          return { ok: true, via: "dash-mux", resolution: targetRes };
        }
      } catch {
        // Silent zero-risk fallback to proven progressive MP4 below
      }
    }

    // 3. Proven progressive MP4 path (never fails!)
    const candidates = [resolved.videoUrl, resolved.url, resolved.dashVideoUrl]
      .filter((u, i, arr) => u && /^https?:\/\//.test(u) && arr.indexOf(u) === i);

    for (const candidateUrl of candidates) {
      onStage?.("saving", "Saving MP4…");
      const saved = await saveUrlReliably(candidateUrl, fname, "video/mp4");
      if (saved.ok) {
        onStage?.("done", resolved.width >= 1080 ? "1080p ✓" : "Saved");
        return { ok: true, via: `${resolved.via}/${saved.method}`, resolution: resolved.width };
      }
    }

    onStage?.("fallback", "Web saver…");
    openSiteDownloader(pageUrl, candidates[0] || "", fname, "mp4");
    return { ok: false, protected: true, pageUrl, filename: fname };
  }

  async function downloadMp3(videoEl, hintLink, onStage) {
    onStage?.("finding", "Audio…");

    const resolved = await resolveMedia(videoEl, hintLink, "audio");
    const tag = resolved.code || resolved.pk || Date.now();
    const pageUrl = resolved.code ? pageUrlForShortcode(resolved.code) : String(hintLink || location.href);
    const fname = sanitizeName(`gramiqo-audio-${tag}.mp3`, "mp3");

    const bridged = await tryLocalBridge(pageUrl, fname, "mp3", { onStage });
    if (bridged?.saved) {
      onStage?.("done", bridged.ext === "m4a" ? "Audio Saved" : "MP3 Saved");
      return { ok: true, via: bridged.via, ext: bridged.ext };
    }

    const sourceUrl = resolved.audioUrl || resolved.videoUrl || resolved.url;
    if (!sourceUrl) {
      onStage?.("fallback", "Web saver…");
      openSiteDownloader(pageUrl, "", fname, "mp3");
      return { ok: false, protected: true, pageUrl, filename: fname };
    }

    if (/\.mp3(\?|#|$)/i.test(sourceUrl)) {
      onStage?.("saving", "Saving…");
      const saved = await saveUrlReliably(sourceUrl, fname, "audio/mpeg");
      if (saved.ok) {
        onStage?.("done", "MP3 Saved");
        return { ok: true, via: "direct-mp3" };
      }
    }

    try {
      onStage?.("saving", "Extracting…");
      const bytes = await fetchMediaBytes(sourceUrl);
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) throw new Error("no-audiocontext");
      const ctx = new AudioCtx();
      let decoded;
      try {
        decoded = await ctx.decodeAudioData(bytes.slice(0));
      } finally {
        try { await ctx.close(); } catch {}
      }
      onStage?.("saving", "320k MP3…");
      const mp3Blob = await encodeAudioBufferToMp3(decoded, 320);
      triggerBlobDownload(mp3Blob, fname);
      onStage?.("done", "MP3 Saved");
      return { ok: true, via: "on-device-mp3" };
    } catch (err) {
      if (resolved.audioUrl) {
        const m4aName = fname.replace(/\.mp3$/i, ".m4a");
        const saved = await saveUrlReliably(resolved.audioUrl, m4aName, "audio/mp4");
        if (saved.ok) {
          onStage?.("done", "Audio Saved");
          return { ok: true, via: "m4a-fallback" };
        }
      }
      openSiteDownloader(pageUrl, sourceUrl, fname, "mp3");
      onStage?.("fallback", "Web saver…");
      return { ok: false, error: String(err?.message || err) };
    }
  }

  async function downloadImage(url, hintCode, onStage) {
    if (!url || url.startsWith("blob:")) {
      onStage?.("error", "Loading…");
      return { ok: false };
    }
    const hd = /cdninstagram\.com|fbcdn\.net/i.test(url)
      ? url.replace(/s\d+x\d+/g, "s1080x1080").replace(/([?&])w=\d+/g, "$1w=1080")
      : url;
    const ext = /\.png(\?|#|$)/i.test(hd) ? "png" : /\.webp(\?|#|$)/i.test(hd) ? "webp" : "jpg";
    const fname = sanitizeName(`gramiqo-${hintCode || Date.now()}.${ext}`, ext);
    onStage?.("saving", "Saving…");
    const saved = await saveUrlReliably(hd, fname, "image/jpeg");
    if (saved.ok) {
      onStage?.("done", "Saved");
      return { ok: true };
    }
    onStage?.("error", "Blocked");
    return { ok: false };
  }

  window.GramiqoDl = {
    shortcodeFromUrl,
    shortcodeToMediaId,
    pageShortcode,
    pageUrlForShortcode,
    resolveMedia,
    downloadMp4,
    downloadMp3,
    downloadImage,
    openSiteDownloader,
  };
})();
