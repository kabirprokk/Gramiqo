/* Gramiqo v3.0.0 — yt-tap.js (MAIN world on *://*.youtube.com/*, document_start)
   Resolves full-quality (1080p / 1440p / 4K) direct YouTube video + audio stream URLs:
     1. Reads live movie_player.getPlayerResponse() & ytInitialPlayerResponse
     2. Calls YouTube's own /youtubei/v1/player inside MAIN world with un-ciphered
        ANDROID_VR / IOS / TVHTML5_SIMPLY_EMBEDDED_PLAYER client contexts so we get
        clean direct HTTP-Range-capable MP4/WebM video + AAC/Opus audio URLs (no cipher!)
     3. Supports full-quality MP4, 320kbps MP3, AND fast HTTP-Range trimmed clip exports!
*/
(() => {
  "use strict";
  if (window.__GRAMIQO_YT_TAP__) return;
  window.__GRAMIQO_YT_TAP__ = true;

  const nativeFetch = typeof window.fetch === "function" ? window.fetch.bind(window) : null;
  const playerCache = new Map(); // videoId -> { title, duration, videoUrl, videoRes, videoMime, audioUrl, audioMime, progUrl, progRes, at }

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

  function pickBestStreams(playerResp) {
    if (!playerResp || typeof playerResp !== "object") return null;
    const sd = playerResp.streamingData;
    const vd = playerResp.videoDetails || {};
    if (!sd) return null;

    const adaptive = Array.isArray(sd.adaptiveFormats) ? sd.adaptiveFormats : [];
    const formats = Array.isArray(sd.formats) ? sd.formats : [];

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
      const res = Math.min(w, h) || h || w;
      const score = res * 100000 + (Number(f.bitrate) || 0);
      if (score > bestPScore) {
        bestPScore = score;
        bestProg = { url: f.url, res, mime: String(f.mimeType || "video/mp4") };
      }
    }

    for (const f of adaptive) {
      if (!f?.url) continue;
      const mime = String(f.mimeType || "").toLowerCase();
      const bw = Number(f.bitrate) || 0;

      if (mime.startsWith("video/")) {
        const w = Number(f.width) || 0;
        const h = Number(f.height) || 0;
        const res = w && h ? Math.min(w, h) : (h || w);
        // Strongly prefer 1080p60/1080p H.264 MP4 (avc1) for instant muxing & 100% universal
        // playback in Windows Media Player / QuickTime / phones / editors (avoid giant 240MB AV1!)
        const isAvc = mime.includes("avc1");
        const isMp4 = mime.startsWith("video/mp4");
        const isVp9 = mime.includes("vp9") || mime.includes("vp09");
        const effRes = Math.min(res, 1080);
        const avc1080Bonus = isAvc && res >= 1080 ? 500_000_000_000 : isAvc ? 200_000_000_000 : 0;
        const codecBonus = isAvc ? 80_000_000 : isMp4 ? 40_000_000 : isVp9 ? 20_000_000 : 0;
        const score = avc1080Bonus + effRes * 1_000_000_000 + codecBonus + bw;
        if (score > bestVScore) {
          bestVScore = score;
          bestVideo = { url: f.url, res, mime, itag: f.itag || 0, bitrate: bw };
        }
      } else if (mime.startsWith("audio/")) {
        // Strongly prefer AAC MP4 (itag 140/141) for 100% standard MP4 muxing & AudioContext decode
        const isAacMp4 = mime.startsWith("audio/mp4") || mime.includes("mp4a");
        const score = (isAacMp4 ? 10_000_000 : 0) + bw;
        if (score > bestAScore) {
          bestAScore = score;
          bestAudio = { url: f.url, mime, itag: f.itag || 0, bitrate: bw };
        }
      }
    }

    if (!bestVideo && !bestAudio && !bestProg) return null;

    return {
      videoId: String(vd.videoId || ""),
      title: String(vd.title || document.title.replace(/\s*-\s*YouTube\s*$/i, "") || "youtube-video"),
      duration: Number(vd.lengthSeconds) || 0,
      videoUrl: bestVideo?.url || "",
      videoRes: bestVideo?.res || 0,
      videoMime: bestVideo?.mime || "",
      audioUrl: bestAudio?.url || "",
      audioMime: bestAudio?.mime || "",
      progUrl: bestProg?.url || "",
      progRes: bestProg?.res || 0,
      at: Date.now(),
    };
  }

  function getApiKey() {
    try {
      const k = window.ytcfg?.get?.("INNERTUBE_API_KEY");
      if (k) return String(k);
    } catch {}
    try {
      for (const s of document.querySelectorAll("script:not([src])")) {
        const m = (s.textContent || "").match(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/);
        if (m) return m[1];
      }
    } catch {}
    return "";
  }

  async function fetchInnerTubeClient(videoId, clientCfg) {
    if (!nativeFetch || !videoId) return null;
    const key = getApiKey();
    const url = key
      ? `https://www.youtube.com/youtubei/v1/player?key=${encodeURIComponent(key)}&prettyPrint=false`
      : `https://www.youtube.com/youtubei/v1/player?prettyPrint=false`;

    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 5500) : null;
    try {
      const res = await nativeFetch(url, {
        method: "POST",
        credentials: clientCfg.creds || "omit",
        headers: {
          "Content-Type": "application/json",
          "X-YouTube-Client-Name": String(clientCfg.headerId),
          "X-YouTube-Client-Version": String(clientCfg.clientVersion),
        },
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
      if (json?.playabilityStatus?.status !== "OK") return null;
      return pickBestStreams(json);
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
    if (cached && Date.now() - cached.at < 8 * 60 * 1000 && cached.videoUrl && cached.audioUrl) {
      return cached;
    }

    // 1. Check live movie_player.getPlayerResponse() + ytInitialPlayerResponse for direct URLs
    let best = null;
    try {
      const mp = document.getElementById("movie_player");
      const liveResp = mp?.getPlayerResponse?.();
      if (liveResp?.videoDetails?.videoId === vid) {
        best = pickBestStreams(liveResp);
      }
    } catch {}
    if (!best?.videoUrl && window.ytInitialPlayerResponse?.videoDetails?.videoId === vid) {
      const initBest = pickBestStreams(window.ytInitialPlayerResponse);
      if (initBest) best = initBest;
    }

    if (best?.videoUrl && best?.audioUrl && best.videoRes >= 1080) {
      playerCache.set(vid, best);
      return best;
    }

    // 2. Query InnerTube un-ciphered mobile/VR clients for direct 1080p H.264 MP4 + AAC URLs!
    const clients = [
      {
        clientName: "ANDROID_VR",
        clientVersion: "1.60.19",
        headerId: 28,
        creds: "omit",
        extra: { deviceMake: "Oculus", deviceModel: "Quest 3", osName: "Android", osVersion: "12L", androidSdkVersion: 32 },
      },
      {
        clientName: "IOS",
        clientVersion: "20.10.4",
        headerId: 5,
        creds: "omit",
        extra: { deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.3.2.22D82" },
      },
      {
        clientName: "ANDROID_VR",
        clientVersion: "1.60.19",
        headerId: 28,
        creds: "include",
        extra: { deviceMake: "Oculus", deviceModel: "Quest 3", osName: "Android", osVersion: "12L", androidSdkVersion: 32 },
      },
      {
        clientName: "TVHTML5_SIMPLY_EMBEDDED_PLAYER",
        clientVersion: "2.0",
        headerId: 85,
        creds: "include",
        extra: {},
      },
    ];

    for (const cfg of clients) {
      const got = await fetchInnerTubeClient(vid, cfg);
      if (got && (got.videoUrl || got.progUrl)) {
        if (
          !best ||
          (got.videoUrl && got.audioUrl && (!best.videoUrl || got.videoRes >= best.videoRes))
        ) {
          best = got;
        }
        if (best.videoUrl && best.audioUrl && best.videoRes >= 1080) break;
      }
    }

    if (best) {
      playerCache.set(vid, best);
      if (playerCache.size > 20) playerCache.delete(playerCache.keys().next().value);
    }
    return best;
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
                const parsed = pickBestStreams(j);
                if (parsed?.videoId && parsed.videoUrl && parsed.audioUrl) {
                  playerCache.set(parsed.videoId, parsed);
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
