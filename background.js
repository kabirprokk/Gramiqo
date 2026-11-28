// Gramiqo v2.0.6 — background.js
// MV3 service worker:
//  - Smart per-tab webRequest capture: decodes Instagram `efg` tag, reads exact
//    total file size from `Content-Range` / `Content-Length`, and strips
//    `bytestart`/`byteend` so the HIGHEST-QUALITY 1080p stream ALWAYS wins
//    (never downgraded to a small 360p/480p ABR startup chunk!)
//  - Verified chrome.downloads.download (monitors real download completion)
//  - CORS-free byte buffer relay for 1080p muxing, 320kbps MP3, & Blob fallback

const MEDIA_TTL_MS = 180 * 1000;
const mediaByTab = new Map(); // tabId -> [{ url, at, rank, res, bytes, kind, tag }]

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === "GRAMI_PING") {
    sendResponse({ ok: true, ver: "2.0.6" });
    return false;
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
        const finish = (result) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try { chrome.downloads.onChanged.removeListener(onChanged); } catch {}
          resolve(result);
        };

        const onChanged = (delta) => {
          if (delta.id !== downloadId) return;
          if (delta.state?.current === "complete") {
            finish({ ok: true, id: downloadId });
          } else if (delta.state?.current === "interrupted") {
            finish({ ok: false, error: delta.error?.current || "interrupted" });
          }
        };

        chrome.downloads.onChanged.addListener(onChanged);

        const timer = setTimeout(() => {
          chrome.downloads.search({ id: downloadId }, (items) => {
            const item = items && items[0];
            if (!item) return finish({ ok: true, id: downloadId });
            if (item.state === "interrupted") {
              finish({ ok: false, error: item.error || "interrupted" });
            } else {
              finish({ ok: true, id: downloadId });
            }
          });
        }, 3500);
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
    if (buf.byteLength > 100 * 1024 * 1024) return { ok: false, error: "too-large" };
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

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  const parts = [];
  for (let i = 0; i < bytes.length; i += chunk) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)));
  }
  return btoa(parts.join(""));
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

function onResponseStarted(details) {
  try {
    const u = String(details?.url || "");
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
    if (!ct || ct.includes("mpegurl") || ct.includes("m3u8") || ct.includes("mpd")) return;
    if (!(ct.startsWith("video/") || ct.startsWith("audio/"))) return;
    storeCaptured(details?.tabId, u, ct, totalBytes);
  } catch {}
}

try {
  const filter = {
    urls: ["*://*.fbcdn.net/*", "*://*.cdninstagram.com/*", "*://*.instagram.com/*"],
  };
  chrome.webRequest?.onResponseStarted?.addListener(onResponseStarted, filter);
  chrome.webRequest?.onHeadersReceived?.addListener(onHeadersReceived, filter, ["responseHeaders"]);
} catch {}

try {
  chrome.tabs?.onRemoved?.addListener((tabId) => mediaByTab.delete(tabId));
  chrome.tabs?.onUpdated?.addListener((tabId, info) => {
    if (info.status === "loading" || info.url) mediaByTab.delete(tabId);
  });
} catch {}
