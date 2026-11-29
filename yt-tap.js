/* Gramiqo v3.1.0 — yt-tap.js (MAIN world on *://*.youtube.com/*, document_start)
   Resolves all verified full-quality YouTube video/audio/HLS/progressive stream tiers:
     1. Live movie_player.getPlayerResponse() & ytInitialPlayerResponse
     2. Parallel InnerTube queries:
        - ANDROID_VR (1.61.48, omit + include): 1080p60/1080p direct HTTP-Range MP4 + AAC
        - IOS (20.10.4): Full 1080p/1440p/4K HLS .m3u8 manifest (zero-403 segment trimming!) + adaptive
        - ANDROID (20.10.38): Guaranteed zero-403 progressive MP4/AAC + adaptive (Shorts)
     3. Returns ALL candidate tiers so yt-content.js probes mid-file 206 reachability
        and NEVER gets trapped by 1MB-capped PO-token URLs!
*/
(() => {
  "use strict";
  if (window.__GRAMIQO_YT_TAP__) return;
  window.__GRAMIQO_YT_TAP__ = true;

  const nativeFetch = typeof window.fetch === "function" ? window.fetch.bind(window) : null;
  const playerCache = new Map(); // videoId -> { videoId, title, duration, hlsUrl, directPairs, progressives, at }
  const passiveResponses = new Map(); // videoId -> parsed extract

  function currentVideoId() {
    try {
      const path = location.pathname || "";
      if (path.startsWith("/shorts/")) {
        const m = path.match(/^\/shorts\/([A-Za-z0-9_-]{8,15})/);
        if (m) return m[1];
      }
      const sp = new URLSearchParams(location.search);
      const v = sp.get("v");
      if (v && /^[A-Za-z0-9_-]{8,15}$/.test(v)) return v;
      const mp = document.getElementById("movie_player");
      const vd = mp?.getVideoData?.();
      if (vd?.video_id) return String(vd.video_id);
    } catch {}
    return "";
  }

  function extractFromPlayerResp(playerResp, sourceLabel) {
    if (!playerResp || typeof playerResp !== "object") return null;
    if (playerResp.playabilityStatus?.status && playerResp.playabilityStatus.status !== "OK") {
      return null;
    }
    const sd = playerResp.streamingData;
    const vd = playerResp.videoDetails || {};
    if (!sd) return null;

    const adaptive = Array.isArray(sd.adaptiveFormats) ? sd.adaptiveFormats : [];
    const formats = Array.isArray(sd.formats) ? sd.formats : [];
    const hlsUrl = typeof sd.hlsManifestUrl === "string" ? sd.hlsManifestUrl : "";

    let bestVideo = null;
    let bestVScore = -1;
    let bestAudio = null;
    let bestAScore = -1;
    let bestProg = null;
    let bestPScore = -1;

    for (const f of formats) {
      if (!f?.url) continue;
      const h = Number(f.height) || 0;
      const w = Number(f.width) || 0;
      const res = w && h ? Math.min(w, h) : h || w;
      const score = res * 100000 + (Number(f.bitrate) || 0);
      if (score > bestPScore) {
        bestPScore = score;
        bestProg = {
          label: sourceLabel,
          url: f.url,
          res,
          mime: String(f.mimeType || "video/mp4"),
          len: Number(f.contentLength) || 0,
        };
      }
    }

    for (const f of adaptive) {
      if (!f?.url) continue;
      const mime = String(f.mimeType || "").toLowerCase();
      const bw = Number(f.bitrate) || 0;

      if (mime.startsWith("video/")) {
        const w = Number(f.width) || 0;
        const h = Number(f.height) || 0;
        const res = w && h ? Math.min(w, h) : h || w;
        const isAvc = mime.includes("avc1");
        const isMp4 = mime.startsWith("video/mp4");
        const isVp9 = mime.includes("vp9") || mime.includes("vp09");
        const effRes = Math.min(res, 1080);
        const avcBonus = isAvc && res >= 1080 ? 500_000_000_000 : isAvc ? 200_000_000_000 : 0;
        const codecBonus = isAvc ? 80_000_000 : isMp4 ? 40_000_000 : isVp9 ? 20_000_000 : 0;
        const score = avcBonus + effRes * 1_000_000_000 + codecBonus + bw;
        if (score > bestVScore) {
          bestVScore = score;
          bestVideo = {
            url: f.url,
            res,
            mime,
            itag: f.itag || 0,
            len: Number(f.contentLength) || 0,
          };
        }
      } else if (mime.startsWith("audio/")) {
        const isAacMp4 = mime.startsWith("audio/mp4") || mime.includes("mp4a");
        const score = (isAacMp4 ? 10_000_000 : 0) + bw;
        if (score > bestAScore) {
          bestAScore = score;
          bestAudio = {
            url: f.url,
            mime,
            itag: f.itag || 0,
            len: Number(f.contentLength) || 0,
          };
        }
      }
    }

    if (!bestVideo && !bestAudio && !bestProg && !hlsUrl) return null;

    return {
      label: sourceLabel,
      videoId: String(vd.videoId || ""),
      title: String(vd.title || ""),
      duration: Number(vd.lengthSeconds) || 0,
      hlsUrl,
      video: bestVideo,
      audio: bestAudio,
      prog: bestProg,
    };
  }

  async function fetchInnerTubeClient(videoId, clientCfg) {
    if (!nativeFetch || !videoId) return null;
    const url = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false";
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 6000) : null;
    try {
      const res = await nativeFetch(url, {
        method: "POST",
        credentials: clientCfg.creds || "omit",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoId,
          context: {
            client: {
              clientName: clientCfg.clientName,
              clientVersion: clientCfg.clientVersion,
              ...(clientCfg.extra || {}),
              hl: "en",
              gl: "US",
            },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        }),
        signal: ctrl?.signal,
      });
      if (!res.ok) return null;
      const json = await res.json();
      return extractFromPlayerResp(json, clientCfg.label);
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function resolveYouTubeVideo(videoId) {
    const vid = String(videoId || currentVideoId() || "").trim();
    if (!vid) return null;

    const cached = playerCache.get(vid);
    if (
      cached &&
      Date.now() - cached.at < 6 * 60 * 1000 &&
      (cached.hlsUrl || cached.directPairs.length || cached.progressives.length)
    ) {
      return cached;
    }

    const extracts = [];

    // 1. Live player & passive responses
    try {
      const mp = document.getElementById("movie_player");
      const liveResp = mp?.getPlayerResponse?.();
      if (liveResp?.videoDetails?.videoId === vid) {
        const ex = extractFromPlayerResp(liveResp, "movie_player");
        if (ex) extracts.push(ex);
      }
    } catch {}
    if (window.ytInitialPlayerResponse?.videoDetails?.videoId === vid) {
      const ex = extractFromPlayerResp(window.ytInitialPlayerResponse, "initial");
      if (ex) extracts.push(ex);
    }
    const passive = passiveResponses.get(vid);
    if (passive) extracts.push(passive);

    // 2. Parallel InnerTube queries across VR (1080p Range), IOS (1080p HLS), and ANDROID (universal prog + Shorts)
    const clients = [
      {
        label: "android_vr_inc",
        clientName: "ANDROID_VR",
        clientVersion: "1.61.48",
        creds: "include",
        extra: { deviceMake: "Oculus", deviceModel: "Quest 3", osName: "Android", osVersion: "12L", androidSdkVersion: 32 },
      },
      {
        label: "android_vr",
        clientName: "ANDROID_VR",
        clientVersion: "1.61.48",
        creds: "omit",
        extra: { deviceMake: "Oculus", deviceModel: "Quest 3", osName: "Android", osVersion: "12L", androidSdkVersion: 32 },
      },
      {
        label: "ios",
        clientName: "IOS",
        clientVersion: "20.10.4",
        creds: "omit",
        extra: { deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iOS", osVersion: "18.3.2.22D82" },
      },
      {
        label: "android",
        clientName: "ANDROID",
        clientVersion: "20.10.38",
        creds: "omit",
        extra: { osName: "Android", osVersion: "14", androidSdkVersion: 34 },
      },
    ];

    const results = await Promise.all(clients.map((cfg) => fetchInnerTubeClient(vid, cfg)));
    for (const r of results) {
      if (r) extracts.push(r);
    }

    let title = (document.title || "").replace(/\s*-\s*YouTube\s*$/i, "").trim() || vid;
    let duration = 0;
    let hlsUrl = "";
    const directPairs = [];
    const progressives = [];
    const seenV = new Set();
    const seenP = new Set();

    // Priority order for direct adaptive pairs: android_vr first (no 1MB cap), then movie_player, then ios/android (great for Shorts!)
    const priority = { android_vr_inc: 1, android_vr: 2, movie_player: 3, initial: 4, passive: 5, ios: 6, android: 7 };
    extracts.sort((a, b) => (priority[a.label] || 99) - (priority[b.label] || 99));

    for (const ex of extracts) {
      if (ex.title && (!title || title === vid)) title = ex.title;
      if (ex.duration > duration) duration = ex.duration;
      if (ex.hlsUrl && !hlsUrl) hlsUrl = ex.hlsUrl;

      if (ex.video?.url && ex.audio?.url && !seenV.has(ex.video.url)) {
        seenV.add(ex.video.url);
        directPairs.push({
          label: ex.label,
          videoUrl: ex.video.url,
          videoRes: ex.video.res || 0,
          videoMime: ex.video.mime || "",
          videoLen: ex.video.len || 0,
          audioUrl: ex.audio.url,
          audioMime: ex.audio.mime || "",
          audioLen: ex.audio.len || 0,
        });
      }
      if (ex.prog?.url && !seenP.has(ex.prog.url)) {
        seenP.add(ex.prog.url);
        progressives.push(ex.prog);
      }
    }

    progressives.sort((a, b) => (b.res || 0) - (a.res || 0));

    const bundle = {
      videoId: vid,
      title,
      duration,
      hlsUrl,
      directPairs,
      progressives,
      at: Date.now(),
    };

    if (hlsUrl || directPairs.length || progressives.length) {
      playerCache.set(vid, bundle);
      if (playerCache.size > 20) playerCache.delete(playerCache.keys().next().value);
    }
    return bundle;
  }

  // Passive tap of YouTube's own /youtubei/v1/player responses
  try {
    if (nativeFetch) {
      window.fetch = function (...args) {
        const p = nativeFetch(...args);
        try {
          const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
          if (url.includes("/youtubei/v1/player")) {
            p.then((res) => {
              if (!res || !res.ok) return;
              res.clone().json().then((j) => {
                const ex = extractFromPlayerResp(j, "passive");
                if (ex?.videoId && (ex.hlsUrl || ex.video?.url || ex.prog?.url)) {
                  passiveResponses.set(ex.videoId, ex);
                  if (passiveResponses.size > 12) passiveResponses.delete(passiveResponses.keys().next().value);
                }
              }).catch(() => {});
            }).catch(() => {});
          }
        } catch {}
        return p;
      };
    }
  } catch {}

  window.addEventListener("message", (ev) => {
    if (ev.source !== window) return;
    const msg = ev.data;
    if (!msg || msg.source !== "gramiqo-yt-cs") return;

    if (msg.type === "YT_RESOLVE" && msg.reqId) {
      resolveYouTubeVideo(msg.videoId)
        .then((data) => {
          window.postMessage({ source: "gramiqo-yt-main", type: "YT_RESOLVE_RES", reqId: msg.reqId, data: data || null }, "*");
        })
        .catch(() => {
          window.postMessage({ source: "gramiqo-yt-main", type: "YT_RESOLVE_RES", reqId: msg.reqId, data: null }, "*");
        });
    }
  });
})();
