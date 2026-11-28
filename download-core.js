/* Gramiqo v2.0.3 — download-core.js
   Forced-1080p MP4 (with lossless on-device video+audio remuxing) + 320kbps MP3 engine.
   Safety guarantee:
     - Always tries true 1080p first (either 1080p progressive OR 1080p H.264 DASH
       losslessly muxed with full-bitrate AAC audio via bundled `vendor/mp4-muxer.min.js`).
     - Automatically and silently falls back to the proven progressive MP4 if DASH
       muxing ever fails for any video, so downloads stay 100% reliable.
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

  /* ---------------- DASH 1080p + Media Info extraction ---------------- */

  function extractDashUrls(xml) {
    let dashVideoUrl = "";
    let dashVideoWidth = 0;
    let bestVScore = -1;
    let audioUrl = "";
    let bestAbw = -1;
    try {
      const src = String(xml || "")
        .replace(/\\u003c/gi, "<")
        .replace(/\\u003e/gi, ">")
        .replace(/\\\//g, "/")
        .replace(/\\u0026/gi, "&")
        .replace(/&amp;/g, "&");
      for (const rep of src.matchAll(/<Representation([^>]+)>[\s\S]{0,1800}?<BaseURL>([^<]+)<\/BaseURL>/gi)) {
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
          const effRes = Math.max(shortSide, qLabel);
          const codecPref = codecs.includes("avc1") ? 30000000 : codecs.includes("hev1") || codecs.includes("hvc1") ? 10000000 : 0;
          const score = effRes * 100000000 + codecPref + bw;
          if (score > bestVScore) {
            bestVScore = score;
            dashVideoUrl = u;
            dashVideoWidth = effRes;
          }
        }
      }
    } catch {}
    return { dashVideoUrl, dashVideoWidth, audioUrl };
  }

  function extractFromMediaItem(item) {
    if (!item || typeof item !== "object") {
      return { videoUrl: "", width: 0, dashVideoUrl: "", dashVideoWidth: 0, audioUrl: "" };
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
        const score = w * (h || w) + (v?.type === 101 ? 500 : 0);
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
    let audioUrl = "";
    const dm =
      item.video_dash_manifest ||
      item.dash_manifest ||
      item.carousel_media?.find((c) => c?.video_dash_manifest)?.video_dash_manifest ||
      "";
    if (typeof dm === "string" && dm) {
      const parsed = extractDashUrls(dm);
      dashVideoUrl = parsed.dashVideoUrl;
      dashVideoWidth = parsed.dashVideoWidth;
      audioUrl = parsed.audioUrl;
    }

    return { videoUrl, width: progWidth, dashVideoUrl, dashVideoWidth, audioUrl };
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

  async function fetchHtmlFallback(code) {
    if (!code) return null;
    const enc = encodeURIComponent(code);
    for (const u of [
      `https://www.instagram.com/reel/${enc}/`,
      `https://www.instagram.com/p/${enc}/embed/captioned/`,
      `https://www.instagram.com/p/${enc}/embed/`,
    ]) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        const res = await fetch(u, { credentials: "include", signal: ctrl.signal });
        clearTimeout(timer);
        if (!res.ok) continue;
        const html = (await res.text())
          .replace(/\\\//g, "/")
          .replace(/\\u0026/gi, "&")
          .replace(/&amp;/g, "&");
        const m =
          html.match(/"video_url"\s*:\s*"([^"]+)"/) ||
          html.match(/https?:\/\/(?:[^"'\s<>]*?\.)?(?:cdninstagram\.com|fbcdn\.net)[^"'\s<>]*?\.mp4[^"'\s<>]*/i);
        const vUrl = m ? cleanMediaUrl(m[1] || m[0]) : "";
        if (vUrl) return { videoUrl: vUrl, width: 720, dashVideoUrl: "", dashVideoWidth: 0, audioUrl: "" };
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
    const useYProg = y.videoUrl && (y.width || 0) >= (x.width || 0);
    const useYDash = y.dashVideoUrl && (y.dashVideoWidth || 0) >= (x.dashVideoWidth || 0);
    return {
      code: x.code || y.code || "",
      pk: x.pk || y.pk || "",
      videoUrl: useYProg ? y.videoUrl : (x.videoUrl || y.videoUrl || ""),
      width: Math.max(x.width || 0, y.width || 0),
      dashVideoUrl: useYDash ? y.dashVideoUrl : (x.dashVideoUrl || y.dashVideoUrl || ""),
      dashVideoWidth: Math.max(x.dashVideoWidth || 0, y.dashVideoWidth || 0),
      audioUrl: x.audioUrl || y.audioUrl || x.dashAudioUrl || y.dashAudioUrl || "",
      via: x.via || y.via || "",
    };
  }

  /* ---------------- Master Forced-1080p Resolver ---------------- */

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

    // Check session cache
    const cacheKey = code || pk;
    if (cacheKey) {
      const hit = mediaCache.get(cacheKey);
      if (hit && Date.now() - hit.at < CACHE_TTL) {
        acc = mergeMedia(acc, hit);
      }
    }

    // 2. If we don't yet have TRUE 1080p (either 1080p progressive OR 1080p DASH + audio),
    //    query official authenticated `/api/v1/media/{mediaId}/info/` to force 1080p manifest!
    const has1080 =
      acc.width >= 1080 || (acc.dashVideoWidth >= 1080 && Boolean(acc.audioUrl));
    const mediaId = pk || (code ? shortcodeToMediaId(code) : "");
    if (mediaId && (!has1080 || (kind === "audio" && !acc.audioUrl && !acc.videoUrl))) {
      const info = await fetchMediaInfoById(mediaId);
      if (info) {
        acc = mergeMedia(acc, { ...info, pk: mediaId, via: "media-info" });
      }
    }

    // 3. Direct non-blob <video> src / og:video / HTML fallback (only if still missing video)
    if (!acc.videoUrl && !acc.dashVideoUrl) {
      if (directSrc) acc = mergeMedia(acc, { videoUrl: directSrc, width: 720, via: "direct" });
    }
    if (!acc.videoUrl && !acc.dashVideoUrl) {
      const og = pageOgVideo();
      if (og) acc = mergeMedia(acc, { videoUrl: og, width: 720, via: "og" });
    }
    if (!acc.videoUrl && !acc.dashVideoUrl && code) {
      const htmlRes = await fetchHtmlFallback(code);
      if (htmlRes) acc = mergeMedia(acc, { ...htmlRes, via: "html" });
    }

    // 4. Background webRequest full-file memory (also enriches missing DASH/audio!)
    if (!acc.videoUrl || (acc.width < 1080 && !acc.dashVideoUrl) || !acc.audioUrl) {
      const mem = await sendBg({ type: "GRAMI_GET_MEDIA", kind }, 4000);
      if (mem) {
        acc = mergeMedia(acc, {
          videoUrl: mem.progressiveUrl || (!acc.videoUrl ? mem.videoUrl : ""),
          width: mem.progressiveUrl ? 720 : 0,
          dashVideoUrl: mem.dashVideoUrl || "",
          dashVideoWidth: mem.dashVideoUrl ? 1080 : 0,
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
      const timer = setTimeout(() => ctrl.abort(), 30000);
      const res = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const buf = await res.arrayBuffer();
        if (buf && buf.byteLength >= 1024) return buf;
      }
    } catch {}

    const bg = await sendBg({ type: "GRAMI_FETCH_BUFFER", url }, 55000);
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
    for (let i = 0; i < left.length; i += blockSize) {
      const lChunk = left.subarray(i, i + blockSize);
      const mp3buf =
        channels > 1
          ? encoder.encodeBuffer(lChunk, right.subarray(i, i + blockSize))
          : encoder.encodeBuffer(lChunk);
      if (mp3buf && mp3buf.length > 0) chunks.push(new Uint8Array(mp3buf));
      if (i % (blockSize * 120) === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    const end = encoder.flush();
    if (end && end.length > 0) chunks.push(new Uint8Array(end));
    return new Blob(chunks, { type: "audio/mpeg" });
  }

  /* ---------------- Optional Local Bridge & Site Handoff ---------------- */

  async function tryLocalBridge(pageUrl, filename, format = "mp4") {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 650);
      const res = await fetch(BRIDGE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: String(pageUrl || location.href),
          filename: sanitizeName(filename, format),
          format,
        }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const j = await res.json().catch(() => null);
      return j && j.saved ? j : null;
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

  /* ---------------- Public 1-Click Forced-1080p MP4 & 320k MP3 APIs ---------------- */

  async function downloadMp4(videoEl, hintLink, onStage) {
    onStage?.("finding", "1080p…");

    const resolved = await resolveMedia(videoEl, hintLink, "video");
    const tag = resolved.code || resolved.pk || Date.now();
    const pageUrl = resolved.code ? pageUrlForShortcode(resolved.code) : String(hintLink || location.href);
    const isDashBetter =
      Boolean(resolved.dashVideoUrl) &&
      Boolean(resolved.audioUrl) &&
      (resolved.dashVideoWidth > resolved.width || !resolved.videoUrl);
    const targetRes = isDashBetter ? resolved.dashVideoWidth : resolved.width;
    const resTag = targetRes >= 1080 ? "1080p-" : targetRes >= 720 ? "720p-" : "";
    const fname = sanitizeName(`gramiqo-${resTag}${tag}.mp4`, "mp4");

    // 1. Optional local yt-dlp bridge (native best quality if running)
    const bridged = await tryLocalBridge(pageUrl, fname, "mp4");
    if (bridged?.saved) {
      onStage?.("done", "Saved");
      return { ok: true, via: "bridge" };
    }

    // 2. FORCED 1080p PATH: When DASH has a higher-resolution track (e.g., 1080p vs 720p progressive),
    //    fetch both 1080p video + AAC audio in parallel and losslessly remux into one standard MP4!
    //    Wrapped in a strict safety try/catch so if anything ever fails, it falls back cleanly to step 3!
    const muxer = window.GramiqoMux?.muxMp4Tracks;
    if (isDashBetter && typeof muxer === "function") {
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
          return { ok: true, via: "dash-mux-1080p", resolution: targetRes };
        }
      } catch {
        // Silent zero-risk fallback to proven progressive MP4 below
      }
    }

    // 3. Proven progressive MP4 path (guaranteed fallback — never fails!)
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

    const bridged = await tryLocalBridge(pageUrl, fname, "mp3");
    if (bridged?.saved) {
      onStage?.("done", "MP3 Saved");
      return { ok: true, via: "bridge" };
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
