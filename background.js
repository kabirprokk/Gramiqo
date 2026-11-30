// Gramiqo v3.4.3 — background.js
// MV3 service worker:
//  - Local Gramiqo Helper bridge (127.0.0.1:8765): yt-dlp + EJS/Node signature
//    solving, curl_cffi TLS impersonation, lossless ffmpeg DASH mux, 320k MP3,
//    8 parallel fragments, 4 concurrent jobs, HTTP 206 range streaming.
//  - Smart per-tab webRequest capture: decodes Instagram `efg` tag, reads exact
//    total file size from `Content-Range` / `Content-Length`, and strips
//    `bytestart`/`byteend` so the HIGHEST-QUALITY 1080p stream ALWAYS wins
//    (never downgraded to a small 360p/480p ABR startup chunk!)
//  - Verified chrome.downloads.download (monitors real download completion)
//  - CORS-free byte buffer relay for 1080p muxing, 320kbps MP3, & Blob fallback

const MEDIA_TTL_MS = 180 * 1000;
const mediaByTab = new Map(); // tabId -> [{ url, at, rank, res, bytes, kind, tag }]
const ytMediaByTab = new Map(); // tabId -> [{ url, at, itag, res, kind, mime, bytes }]

/* ---------------- Local Gramiqo Helper (optional, huge speed/quality win) ---------------- */

const HELPER_BASE = "http://127.0.0.1:8765";
const HELPER_HEALTH_TTL_MS = 20 * 1000;
const helperHealth = { at: 0, value: null };
const UPDATE_URL = "https://gramiqo.vercel.app/version.json";
const UPDATE_ALARM = "gramiqo-check-update";

function newerVersion(latest, current) {
  if (!/^\d+(?:\.\d+){1,3}$/.test(latest)) return false;
  const a = latest.split(".").map(Number);
  const b = current.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

async function checkForUpdate() {
  try {
    const res = await fetch(`${UPDATE_URL}?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const current = chrome.runtime.getManifest().version;
    const version = String(data?.version || "");
    if (!/^\d+(?:\.\d+){1,3}$/.test(version)) throw new Error("bad-version");
    const availableVersion = newerVersion(version, current) ? version : "";
    await chrome.storage.local.set({ availableVersion });
    await chrome.action.setBadgeText({ text: availableVersion ? "UP" : "" });
    if (availableVersion) await chrome.action.setBadgeBackgroundColor({ color: "#C83E18" });
    return { ok: true, version: availableVersion };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

try {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === UPDATE_ALARM) checkForUpdate();
  });
  chrome.alarms.get(UPDATE_ALARM).then((alarm) => {
    if (!alarm) chrome.alarms.create(UPDATE_ALARM, { periodInMinutes: 360 });
  });
  chrome.runtime.onInstalled.addListener(() => checkForUpdate());
  chrome.runtime.onStartup.addListener(() => checkForUpdate());
} catch {}


// YouTube itag quality & codec map
const YT_ITAGS = {
  313: { kind: "video", res: 2160, rank: 400, mime: "video/webm" },
  401: { kind: "video", res: 2160, rank: 390, mime: "video/mp4" },
  271: { kind: "video", res: 1440, rank: 360, mime: "video/webm" },
  400: { kind: "video", res: 1440, rank: 350, mime: "video/mp4" },
  299: { kind: "video", res: 1080, rank: 340, mime: "video/mp4" },
  137: { kind: "video", res: 1080, rank: 335, mime: "video/mp4" },
  303: { kind: "video", res: 1080, rank: 320, mime: "video/webm" },
  248: { kind: "video", res: 1080, rank: 315, mime: "video/webm" },
  399: { kind: "video", res: 1080, rank: 310, mime: "video/mp4" },
  298: { kind: "video", res: 720, rank: 260, mime: "video/mp4" },
  136: { kind: "video", res: 720, rank: 255, mime: "video/mp4" },
  302: { kind: "video", res: 720, rank: 240, mime: "video/webm" },
  247: { kind: "video", res: 720, rank: 235, mime: "video/webm" },
  398: { kind: "video", res: 720, rank: 230, mime: "video/mp4" },
  135: { kind: "video", res: 480, rank: 180, mime: "video/mp4" },
  244: { kind: "video", res: 480, rank: 170, mime: "video/webm" },
  397: { kind: "video", res: 480, rank: 165, mime: "video/mp4" },
  134: { kind: "video", res: 360, rank: 130, mime: "video/mp4" },
  22: { kind: "progressive", res: 720, rank: 500, mime: "video/mp4" },
  18: { kind: "progressive", res: 360, rank: 450, mime: "video/mp4" },
  141: { kind: "audio", res: 0, rank: 220, mime: "audio/mp4" },
  140: { kind: "audio", res: 0, rank: 210, mime: "audio/mp4" },
  251: { kind: "audio", res: 0, rank: 195, mime: "audio/webm" },
  250: { kind: "audio", res: 0, rank: 175, mime: "audio/webm" },
  249: { kind: "audio", res: 0, rank: 160, mime: "audio/webm" },
  139: { kind: "audio", res: 0, rank: 150, mime: "audio/mp4" },
};

/* ---------------- Helper client ---------------- */

async function helperFetch(pathname, init = {}, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(HELPER_BASE + pathname, {
      ...init,
      signal: ctrl.signal,
      cache: "no-store",
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, json, error: res.ok ? "" : `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, status: 0, json: null, error: String(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

async function helperStatus(force = false) {
  const now = Date.now();
  if (!force && helperHealth.value && now - helperHealth.at < HELPER_HEALTH_TTL_MS) {
    return helperHealth.value;
  }
  const res = await helperFetch("/health", {}, 1200);
  const value = res.ok && res.json?.ok ? res.json : null;
  helperHealth.value = value;
  helperHealth.at = now;
  return value;
}

/** Netscape-style cookie export so yt-dlp can open login-gated posts. */
async function helperCookies(url) {
  try {
    if (!chrome.cookies?.getAll) return [];
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    const targets = new Set([host]);
    const parts = host.split(".");
    if (parts.length > 2) targets.add(parts.slice(-2).join("."));
    const out = [];
    const seen = new Set();
    for (const domain of targets) {
      const list = await chrome.cookies.getAll({ domain });
      for (const c of list || []) {
        const key = `${c.domain}\t${c.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          domain: c.domain,
          path: c.path,
          secure: c.secure,
          expirationDate: c.expirationDate,
          name: c.name,
          value: c.value,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function helperStart(opts) {
  const url = String(opts?.url || "");
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: "bad-url" };

  const body = { url, format: opts?.format === "mp3" ? "mp3" : "mp4" };
  if (Number.isFinite(opts?.start)) body.start = Number(opts.start);
  if (Number.isFinite(opts?.end)) body.end = Number(opts.end);

  const cookies = await helperCookies(url);
  if (cookies.length) body.cookies = cookies;

  const res = await helperFetch(
    "/job",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Gramiqo": "1" },
      body: JSON.stringify(body),
    },
    25000
  );
  if (!res.ok || !res.json?.id) return { ok: false, error: res.json?.error || res.error };
  return { ok: true, id: res.json.id };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === "GRAMI_PING") {
    sendResponse({ ok: true, ver: chrome.runtime.getManifest?.()?.version || "3.4.3" });
    return false;
  }

  if (msg.type === "GRAMI_CHECK_UPDATE") {
    checkForUpdate().then(sendResponse);
    return true;
  }

  if (msg.type === "GRAMI_YT_RESOLVE") {
    resolveYouTubeInBg(msg.videoId).then(
      (data) => sendResponse({ ok: Boolean(data), data }),
      (err) => sendResponse({ ok: false, error: String(err?.message || err) })
    );
    return true;
  }

  if (msg.type === "GRAMI_GET_YT_MEDIA") {
    try {
      const tabId = sender?.tab?.id;
      const now = Date.now();
      const arr = (ytMediaByTab.get(tabId) || []).filter((it) => now - it.at < MEDIA_TTL_MS);
      ytMediaByTab.set(tabId, arr);

      let bestVideo = null;
      let bestAudio = null;
      let bestProg = null;
      const betterYt = (cur, next) => {
        if (!cur) return true;
        if (next.res !== cur.res) return next.res > cur.res;
        if (next.rank !== cur.rank) return next.rank > cur.rank;
        return next.at >= cur.at;
      };
      for (const it of arr) {
        if (it.kind === "video" && betterYt(bestVideo, it)) bestVideo = it;
        else if (it.kind === "audio" && betterYt(bestAudio, it)) bestAudio = it;
        else if (it.kind === "progressive" && betterYt(bestProg, it)) bestProg = it;
      }
      sendResponse({
        ok: true,
        videoUrl: bestVideo?.url || "",
        videoRes: bestVideo?.res || 0,
        audioUrl: bestAudio?.url || "",
        progressiveUrl: bestProg?.url || "",
        progressiveRes: bestProg?.res || 0,
      });
    } catch {
      sendResponse({ ok: false });
    }
    return false;
  }

  if (msg.type === "GRAMI_FETCH_RANGE") {
    fetchRangeAsBase64(msg.url, msg.rangeHeader, msg.method).then(
      (res) => sendResponse(res),
      (err) => sendResponse({ ok: false, error: String(err?.message || err) })
    );
    return true;
  }

  if (msg.type === "GRAMI_GET_MEDIA") {
    try {
      const tabId = sender?.tab?.id;
      pruneTab(tabId);
      const arr = mediaByTab.get(tabId) || [];

      let bestProgressive = null;
      let bestVideo = null;
      let bestAudio = null;

      const better = (cur, next) => {
        if (!cur) return true;
        if (next.res !== cur.res) return next.res > cur.res;
        if (next.bytes !== cur.bytes) return next.bytes > cur.bytes;
        if (next.rank !== cur.rank) return next.rank > cur.rank;
        return next.at >= cur.at;
      };

      for (const it of arr) {
        if (it.kind === "progressive") {
          if (better(bestProgressive, it)) bestProgressive = it;
        } else if (it.kind === "audio") {
          if (better(bestAudio, it)) bestAudio = it;
        } else if (it.kind === "video") {
          if (better(bestVideo, it)) bestVideo = it;
        }
      }

      const wantAudio = msg.kind === "audio";
      const chosen = wantAudio
        ? (bestAudio || bestProgressive || bestVideo)
        : (bestProgressive || bestVideo);

      sendResponse({
        ok: true,
        url: chosen?.url || "",
        kind: chosen?.kind || "",
        progressiveUrl: bestProgressive?.url || "",
        progressiveWidth: bestProgressive?.res || 0,
        videoUrl: bestProgressive?.url || bestVideo?.url || "",
        dashVideoUrl: bestVideo?.url || "",
        dashVideoWidth: bestVideo?.res || 0,
        dashVideoBytes: bestVideo?.bytes || 0,
        audioUrl: bestAudio?.url || "",
      });
    } catch {
      sendResponse({ ok: false, url: "" });
    }
    return false;
  }

  if (msg.type === "GRAMI_DOWNLOAD") {
    verifiedDownload(msg.url, msg.filename).then(
      (res) => sendResponse(res),
      (err) => sendResponse({ ok: false, error: String(err?.message || err) })
    );
    return true;
  }

  if (msg.type === "GRAMI_FETCH_BUFFER") {
    fetchBufferAsBase64(msg.url).then(
      (res) => sendResponse(res),
      (err) => sendResponse({ ok: false, error: String(err?.message || err) })
    );
    return true;
  }

  /* ---- Local Gramiqo Helper bridge ---- */

  if (msg.type === "GRAMI_HELPER_STATUS") {
    helperStatus(Boolean(msg.force)).then(
      (status) => sendResponse({ ok: Boolean(status), status }),
      () => sendResponse({ ok: false, status: null })
    );
    return true;
  }

  if (msg.type === "GRAMI_HELPER_START") {
    helperStart(msg).then(
      (res) => sendResponse(res),
      (err) => sendResponse({ ok: false, error: String(err?.message || err) })
    );
    return true;
  }

  if (msg.type === "GRAMI_HELPER_JOB") {
    helperFetch(`/job/${encodeURIComponent(String(msg.id || ""))}`, {
      headers: { "X-Gramiqo": "1" },
    }).then(
      (res) => sendResponse({ ok: res.ok, ...(res.json || {}), error: res.json?.error || res.error }),
      (err) => sendResponse({ ok: false, error: String(err?.message || err) })
    );
    return true;
  }

  if (msg.type === "GRAMI_HELPER_CANCEL") {
    helperFetch(`/job/${encodeURIComponent(String(msg.id || ""))}`, {
      method: "DELETE",
      headers: { "X-Gramiqo": "1" },
    }).then(
      (res) => sendResponse({ ok: res.ok }),
      () => sendResponse({ ok: false })
    );
    return true;
  }

  return false;
});

/* ---------------- Verified download ---------------- */

function verifiedDownload(rawUrl, rawFilename) {
  return new Promise((resolve) => {
    const url = String(rawUrl || "");
    if (/^blob:/i.test(url)) return resolve({ ok: false, error: "blob-not-downloadable" });
    if (!/^https?:\/\//i.test(url) && !/^data:(image|video|audio)\//i.test(url)) {
      return resolve({ ok: false, error: "bad-url" });
    }
    const filename = sanitizeFilename(
      rawFilename || `gramiqo-${Date.now()}.${guessExt(url, rawFilename)}`
    );

    chrome.downloads
      .download({ url, filename, saveAs: false, conflictAction: "uniquify" })
      .then((downloadId) => {
        if (downloadId == null) return resolve({ ok: false, error: "no-download-id" });

        let settled = false;
        let timer = null;

        const finish = (result) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          try {
            chrome.downloads.onChanged.removeListener(onChanged);
          } catch {}
          resolve(result);
        };

        const onChanged = (delta) => {
          if (delta.id !== downloadId) return;
          if (delta.state?.current === "complete") {
            finish({ ok: true, complete: true, id: downloadId });
          } else if (delta.state?.current === "interrupted") {
            finish({ ok: false, error: delta.error?.current || "interrupted" });
          }
        };

        chrome.downloads.onChanged.addListener(onChanged);

        // Honest settle: never claim completion that Chrome has not confirmed.
        timer = setTimeout(() => {
          chrome.downloads.search({ id: downloadId }, (items) => {
            const item = items && items[0];
            if (!item) return finish({ ok: false, error: "download-vanished" });
            if (item.state === "interrupted") {
              return finish({ ok: false, error: item.error || "interrupted" });
            }
            if (item.state === "complete") {
              return finish({ ok: true, complete: true, id: downloadId });
            }
            finish({
              ok: true,
              complete: false,
              pending: true,
              id: downloadId,
              bytes: item.bytesReceived || 0,
            });
          });
        }, 4000);
      })
      .catch((err) => {
        resolve({ ok: false, error: String(err?.message || err) });
      });
  });
}

function sanitizeFilename(name) {
  let s = String(name || "")
    .replace(/[\\/:*?"<>|#]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 120);
  if (!s) s = `gramiqo-${Date.now()}.mp4`;
  if (!/\.[a-z0-9]{2,5}$/i.test(s)) s += ".mp4";
  return s;
}

function guessExt(url, filenameHint) {
  try {
    const hint = String(filenameHint || "").toLowerCase();
    if (/\.(mp4|mov|m4v|webm|mp3|m4a|aac|wav|jpg|jpeg|png|webp)$/.test(hint)) {
      return hint.split(".").pop();
    }
    const clean = String(url).split("?")[0].split("#")[0].toLowerCase();
    if (/\.(mp4|mov|m4v|webm|mp3|m4a|aac|png|webp|jpg|jpeg)$/.test(clean)) {
      return clean.split(".").pop();
    }
    return "mp4";
  } catch {
    return "mp4";
  }
}

/* ---------------- CORS-free media byte fetch ---------------- */

async function fetchBufferAsBase64(rawUrl) {
  const url = String(rawUrl || "");
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: "bad-url" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 50000);
  try {
    const res = await fetch(url, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: ctrl.signal,
    });
    if (!res.ok) return { ok: false, error: "HTTP " + res.status };
    const ct = res.headers.get("content-type") || "";
    const buf = await res.arrayBuffer();
    if (!buf || buf.byteLength < 1024) return { ok: false, error: "empty" };
    // Base64 relay costs +33% memory in the worker — keep the ceiling honest.
    if (buf.byteLength > 48 * 1024 * 1024) return { ok: false, error: "too-large" };
    return {
      ok: true,
      base64: arrayBufferToBase64(buf),
      contentType: ct,
      size: buf.byteLength,
    };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRangeAsBase64(rawUrl, rangeHeader = "", method = "GET") {
  const url = String(rawUrl || "");
  if (!/^https?:\/\//i.test(url)) return { ok: false, status: 0, error: "bad-url" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    const headers = {};
    if (rangeHeader) headers["Range"] = String(rangeHeader);
    const res = await fetch(url, {
      method: method === "HEAD" ? "HEAD" : "GET",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers,
      signal: ctrl.signal,
    });
    const contentRange = res.headers.get("content-range") || "";
    const contentLength = res.headers.get("content-length") || "";
    const contentType = res.headers.get("content-type") || "";
    const acceptRanges = res.headers.get("accept-ranges") || "";
    if (!res.ok) {
      return { ok: false, status: res.status, error: "HTTP " + res.status };
    }
    if (method === "HEAD") {
      return { ok: true, status: res.status, base64: "", contentRange, contentLength, contentType, acceptRanges };
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength > 80 * 1024 * 1024) return { ok: false, status: 413, error: "chunk-too-large" };
    return {
      ok: true,
      status: res.status,
      base64: arrayBufferToBase64(buf),
      contentRange,
      contentLength,
      contentType,
      acceptRanges,
      size: buf.byteLength,
    };
  } catch (e) {
    return { ok: false, status: 0, error: String(e?.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  const parts = [];
  for (let i = 0; i < bytes.length; i += chunk) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)));
  }
  return btoa(parts.join(""));
}

/* ---------------- Background YouTube InnerTube Backup Resolver ---------------- */

function parseYtPlayerResponse(json, label) {
  if (!json || json.playabilityStatus?.status !== "OK") return null;
  const sd = json.streamingData;
  const vd = json.videoDetails || {};
  if (!sd) return null;
  const hlsUrl = typeof sd.hlsManifestUrl === "string" ? sd.hlsManifestUrl : "";
  const formats = Array.isArray(sd.formats) ? sd.formats : [];
  const adaptive = Array.isArray(sd.adaptiveFormats) ? sd.adaptiveFormats : [];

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
      bestProg = { label, url: f.url, res, mime: String(f.mimeType || "video/mp4"), len: Number(f.contentLength) || 0 };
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
      const effRes = Math.min(res, 1080);
      const avcBonus = isAvc && res >= 1080 ? 500_000_000_000 : isAvc ? 200_000_000_000 : 0;
      const score = avcBonus + effRes * 1_000_000_000 + (isAvc ? 80_000_000 : isMp4 ? 40_000_000 : 0) + bw;
      if (score > bestVScore) {
        bestVScore = score;
        bestVideo = { url: f.url, res, mime, len: Number(f.contentLength) || 0 };
      }
    } else if (mime.startsWith("audio/")) {
      const isAacMp4 = mime.startsWith("audio/mp4") || mime.includes("mp4a");
      const score = (isAacMp4 ? 10_000_000 : 0) + bw;
      if (score > bestAScore) {
        bestAScore = score;
        bestAudio = { url: f.url, mime, len: Number(f.contentLength) || 0 };
      }
    }
  }
  if (!bestVideo && !bestAudio && !bestProg && !hlsUrl) return null;
  return {
    label,
    title: String(vd.title || ""),
    duration: Number(vd.lengthSeconds) || 0,
    hlsUrl,
    video: bestVideo,
    audio: bestAudio,
    prog: bestProg,
  };
}

async function resolveYouTubeInBg(videoId) {
  const vid = String(videoId || "").trim();
  if (!vid) return null;
  const clients = [
    {
      label: "bg_android_vr",
      client: { clientName: "ANDROID_VR", clientVersion: "1.61.48", deviceMake: "Oculus", deviceModel: "Quest 3", osName: "Android", osVersion: "12L", androidSdkVersion: 32, hl: "en", gl: "US" },
    },
    {
      label: "bg_ios",
      client: { clientName: "IOS", clientVersion: "20.10.4", deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iOS", osVersion: "18.3.2.22D82", hl: "en", gl: "US" },
    },
    {
      label: "bg_android",
      client: { clientName: "ANDROID", clientVersion: "20.10.38", osName: "Android", osVersion: "14", androidSdkVersion: 34, hl: "en", gl: "US" },
    },
  ];
  const results = await Promise.all(
    clients.map(async (c) => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 6000);
      try {
        const r = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
          method: "POST",
          credentials: "omit",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ videoId: vid, context: { client: c.client }, contentCheckOk: true, racyCheckOk: true }),
          signal: ctrl.signal,
        });
        if (!r.ok) return null;
        return parseYtPlayerResponse(await r.json(), c.label);
      } catch {
        return null;
      } finally {
        clearTimeout(t);
      }
    })
  );
  let title = "";
  let duration = 0;
  let hlsUrl = "";
  const directPairs = [];
  const progressives = [];
  for (const ex of results) {
    if (!ex) continue;
    if (ex.title && !title) title = ex.title;
    if (ex.duration > duration) duration = ex.duration;
    if (ex.hlsUrl && !hlsUrl) hlsUrl = ex.hlsUrl;
    if (ex.video?.url && ex.audio?.url) {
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
    if (ex.prog?.url) progressives.push(ex.prog);
  }
  progressives.sort((a, b) => (b.res || 0) - (a.res || 0));
  if (!hlsUrl && !directPairs.length && !progressives.length) return null;
  return { videoId: vid, title, duration, hlsUrl, directPairs, progressives };
}

/* ---------------- Smart webRequest capture (real resolution + exact byte size) ---------------- */

function parseEfg(urlObj) {
  try {
    const raw = urlObj.searchParams.get("efg");
    if (!raw) return null;
    const norm = raw.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(norm));
  } catch {
    return null;
  }
}

function normalizeFullMediaUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ""));
    const hadRange = u.searchParams.has("bytestart") || u.searchParams.has("byteend");
    u.searchParams.delete("bytestart");
    u.searchParams.delete("byteend");
    u.hash = "";
    const efg = parseEfg(u);
    return { fullUrl: u.toString(), hadRange, efg };
  } catch {
    return { fullUrl: "", hadRange: false, efg: null };
  }
}

function looksLikeMedia(u) {
  const s = String(u || "").toLowerCase();
  if (!/^https?:\/\//.test(s)) return false;
  if (/\.(jpg|jpeg|png|webp|gif|avif|svg|ico|css|js|json|woff2?)(\?|#|$)/.test(s)) return false;
  if (s.includes("sprite") || s.includes("emoji")) return false;
  if (/\.(mp4|mov|m4v|webm|mp3|m4a|aac)(\?|#|$)/.test(s)) return true;
  if (s.includes("bytestart") || s.includes("mime=video") || s.includes("mime=audio")) return true;
  if (s.includes("/dash/") || s.includes("video_dash") || s.includes("audio_dash")) return true;
  return false;
}

function classifyCaptured(fullUrl, hadRange, efg, contentType) {
  const ct = String(contentType || "").toLowerCase();
  const s = fullUrl.toLowerCase();
  const tag = String(efg?.vencode_tag || "").toLowerCase();

  if (
    ct.startsWith("audio/") ||
    tag.includes("audio") ||
    tag.includes("heaac") ||
    tag.includes("aac") ||
    /\.(mp3|m4a|aac)(\?|#|$)/.test(s) ||
    s.includes("mime=audio")
  ) {
    const bwBonus = tag.includes("vbr3") ? 30 : tag.includes("vbr2") ? 20 : 10;
    return { kind: "audio", res: 0, rank: 100 + bwBonus, tag };
  }

  const isDash = tag.includes("dash") || hadRange || s.includes("/dash/") || s.includes("video_dash");
  const isProgressive = tag.includes("progressive") || (!isDash && /\.(mp4|mov|m4v)(\?|#|$)/.test(s));

  // Extract REAL resolution from vencode_tag only (0 when unknown — never fabricate 1080!)
  let res = 0;
  const pMatch = tag.match(/(\d{3,4})p/);
  if (pMatch) res = Number(pMatch[1]);
  else if (tag.includes("2160") || tag.includes("4k")) res = 2160;
  else if (tag.includes("1440")) res = 1440;
  else if (tag.includes("1080")) res = 1080;
  else if (tag.includes("720")) res = 720;
  else if (tag.includes("540")) res = 540;
  else if (tag.includes("480")) res = 480;
  else if (tag.includes("360")) res = 360;

  // Prefer H.264 / high-quality codec rank as tie-breaker
  const codecRank = tag.includes("h264") || tag.includes("avc") ? 50 : tag.includes("vp9") ? 30 : 10;

  if (isProgressive) {
    return { kind: "progressive", res, rank: 1000 + codecRank, tag };
  }
  return { kind: "video", res, rank: 200 + codecRank, tag };
}

function pruneTab(tabId) {
  const arr = mediaByTab.get(tabId);
  if (!arr) return;
  const now = Date.now();
  const fresh = arr.filter((it) => now - it.at < MEDIA_TTL_MS);
  if (fresh.length !== arr.length) mediaByTab.set(tabId, fresh);
}

function storeCaptured(tabId, rawUrl, contentType, totalBytes = 0) {
  if (tabId == null || tabId < 0) return;
  const { fullUrl, hadRange, efg } = normalizeFullMediaUrl(rawUrl);
  if (!fullUrl) return;
  const { kind, res, rank, tag } = classifyCaptured(fullUrl, hadRange, efg, contentType);

  let arr = mediaByTab.get(tabId);
  if (!arr) {
    arr = [];
    mediaByTab.set(tabId, arr);
  }
  const idx = arr.findIndex((x) => x.url === fullUrl);
  if (idx >= 0) {
    arr[idx].at = Date.now();
    if (res > arr[idx].res) arr[idx].res = res;
    if (totalBytes > arr[idx].bytes) arr[idx].bytes = totalBytes;
    if (rank > arr[idx].rank) {
      arr[idx].rank = rank;
      arr[idx].kind = kind;
    }
    return;
  }
  arr.push({ url: fullUrl, at: Date.now(), rank, res, bytes: totalBytes || 0, kind, tag });
  while (arr.length > 36) arr.shift();
}

function storeYtCaptured(tabId, rawUrl, contentType, totalBytes = 0) {
  if (tabId == null || tabId < 0) return;
  try {
    const u = new URL(String(rawUrl || ""));
    if (!u.hostname.endsWith("googlevideo.com") || !u.pathname.includes("videoplayback")) return;
    const itag = Number(u.searchParams.get("itag") || 0);
    const meta = YT_ITAGS[itag];
    if (!meta) return;
    // Skip SABR/UMP-only streaming URLs when non-UMP exists, still clean range params
    const isUmp = u.searchParams.get("ump") === "1";
    u.searchParams.delete("range");
    u.searchParams.delete("rn");
    u.searchParams.delete("rbuf");
    u.searchParams.delete("ump");
    u.searchParams.delete("srfvp");
    const fullUrl = u.toString();
    const rank = meta.rank - (isUmp ? 80 : 0);

    let arr = ytMediaByTab.get(tabId);
    if (!arr) {
      arr = [];
      ytMediaByTab.set(tabId, arr);
    }
    const idx = arr.findIndex((x) => x.itag === itag && x.url === fullUrl);
    if (idx >= 0) {
      arr[idx].at = Date.now();
      if (totalBytes > arr[idx].bytes) arr[idx].bytes = totalBytes;
      return;
    }
    arr.push({
      url: fullUrl,
      at: Date.now(),
      itag,
      res: meta.res,
      kind: meta.kind,
      rank,
      mime: contentType || meta.mime,
      bytes: totalBytes || 0,
    });
    while (arr.length > 32) arr.shift();
  } catch {}
}

function onResponseStarted(details) {
  try {
    const u = String(details?.url || "");
    if (u.includes("googlevideo.com/videoplayback")) {
      storeYtCaptured(details?.tabId, u, "", 0);
      return;
    }
    if (details?.type !== "media" && !looksLikeMedia(u)) return;
    if (/\.(jpg|jpeg|png|webp|gif|avif|svg)(\?|#|$)/i.test(u)) return;
    storeCaptured(details?.tabId, u, "", 0);
  } catch {}
}

function onHeadersReceived(details) {
  try {
    const u = String(details?.url || "");
    if (!/^https?:\/\//.test(u)) return;
    const hs = details?.responseHeaders || [];
    let ct = "";
    let totalBytes = 0;
    for (const h of hs) {
      const name = String(h?.name || "").toLowerCase();
      const val = String(h?.value || "");
      if (name === "content-type") ct = val.toLowerCase();
      else if (name === "content-range") {
        // e.g. "bytes 0-262143/12485910" -> exact total stream size!
        const m = val.match(/\/(\d+)\s*$/);
        if (m) totalBytes = Number(m[1]) || 0;
      } else if (name === "content-length" && !totalBytes) {
        totalBytes = Number(val) || 0;
      }
    }
    if (u.includes("googlevideo.com/videoplayback")) {
      storeYtCaptured(details?.tabId, u, ct, totalBytes);
      return;
    }
    if (!ct || ct.includes("mpegurl") || ct.includes("m3u8") || ct.includes("mpd")) return;
    if (!(ct.startsWith("video/") || ct.startsWith("audio/"))) return;
    storeCaptured(details?.tabId, u, ct, totalBytes);
  } catch {}
}

try {
  const filter = {
    urls: [
      "*://*.fbcdn.net/*",
      "*://*.cdninstagram.com/*",
      "*://*.instagram.com/*",
      "*://*.googlevideo.com/*",
    ],
  };
  chrome.webRequest?.onResponseStarted?.addListener(onResponseStarted, filter);
  chrome.webRequest?.onHeadersReceived?.addListener(onHeadersReceived, filter, ["responseHeaders"]);
} catch {}

try {
  chrome.tabs?.onRemoved?.addListener((tabId) => {
    mediaByTab.delete(tabId);
    ytMediaByTab.delete(tabId);
  });
  chrome.tabs?.onUpdated?.addListener((tabId, info) => {
    if (info.status === "loading" || info.url) {
      mediaByTab.delete(tabId);
      ytMediaByTab.delete(tabId);
    }
  });
} catch {}

/* ---------------- MV3 DeclarativeNetRequest Ad Blocker Sync ---------------- */

async function syncAdblockRuleset(enabled) {
  try {
    if (!chrome.declarativeNetRequest?.updateEnabledRulesets) return;
    await chrome.declarativeNetRequest.updateEnabledRulesets(
      enabled !== false
        ? { enableRulesetIds: ["ruleset_adblock"], disableRulesetIds: [] }
        : { enableRulesetIds: [], disableRulesetIds: ["ruleset_adblock"] }
    );
  } catch {}
}

try {
  chrome.storage?.sync?.get?.({ adblockEnabled: true }, (s) => {
    syncAdblockRuleset(s?.adblockEnabled !== false);
  });
  chrome.storage?.onChanged?.addListener?.((changes, area) => {
    if (area === "sync" && changes.adblockEnabled) {
      syncAdblockRuleset(changes.adblockEnabled.newValue !== false);
    }
  });
  chrome.runtime?.onInstalled?.addListener?.(() => {
    chrome.storage?.sync?.get?.({ adblockEnabled: true }, (s) => {
      syncAdblockRuleset(s?.adblockEnabled !== false);
    });
  });
} catch {}
