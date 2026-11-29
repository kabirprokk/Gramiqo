/* Gramiqo v3.4.0 — yt-content.js
   Clean, minimal YouTube Full-Quality MP4 + 320kbps MP3 Downloader with
   a tactile 2-handle draggable trim bar (choose any exact segment to download).
   Works on both YouTube Watch pages (/watch?v=...) and YouTube Shorts (/shorts/...).

   Tier order: local Gramiqo Helper (yt-dlp + EJS/Node n-sig solving, lossless DASH
   mux, 8 parallel fragments) -> player MSE RAM -> direct DASH pairs -> HLS -> auto-buffer.
*/
(() => {
  "use strict";

  const ic = (name, size) =>
    window.GramiqoIcons ? window.GramiqoIcons.svg(name, size || 14) : "";

  const DEFAULTS = { ytEnabled: true, showMp3: true, useHelper: true };

  let settings = { ...DEFAULTS };
  let currentVid = "";
  let duration = 0;
  let trimStart = 0;
  let trimEnd = 0;
  let loopPreview = false;
  let busy = false;
  let tickId = 0;
  let shortsTrimOpen = false;

  const pendingResolves = new Map();

  init().catch(() => {});

  async function init() {
    try {
      const s = await chrome.storage.sync.get(DEFAULTS);
      settings = { ...DEFAULTS, ...s };
    } catch {}

    try {
      chrome.storage.onChanged.addListener((c, area) => {
        if (area !== "sync") return;
        if (c.ytEnabled) settings.ytEnabled = c.ytEnabled.newValue !== false;
        if (c.showMp3) settings.showMp3 = c.showMp3.newValue !== false;
        if (!settings.ytEnabled) unmountAll();
        else syncUi();
      });
    } catch {}

    window.addEventListener("message", (ev) => {
      if (ev.source !== window) return;
      const msg = ev.data;
      if (!msg || msg.source !== "gramiqo-yt-main" || !msg.reqId) return;
      if (msg.type === "YT_BUFFER_HD_PROGRESS") {
        const entry = pendingResolves.get(msg.reqId);
        entry?.onProgress?.(msg.pct, msg.res);
        return;
      }
      if (
        msg.type === "YT_RESOLVE_RES" ||
        msg.type === "YT_GET_MSE_CLIP_RES" ||
        msg.type === "YT_BUFFER_HD_RANGE_RES"
      ) {
        const entry = pendingResolves.get(msg.reqId);
        if (entry) {
          pendingResolves.delete(msg.reqId);
          entry.resolve(msg.data || null);
        }
      }
    });

    if (!settings.ytEnabled) return;

    window.addEventListener("yt-navigate-finish", () => {
      resetForNewVideo();
      setTimeout(syncUi, 200);
    });
    window.addEventListener("resize", () => syncShortsPos(), { passive: true });
    window.addEventListener("scroll", () => syncShortsPos(), { passive: true, capture: true });

    setInterval(() => {
      if (!document.hidden && settings.ytEnabled) syncUi();
    }, 650);

    setTimeout(syncUi, 350);
  }

  function unmountAll() {
    document.getElementById("gq-yt-bar")?.remove();
    document.getElementById("gq-yt-shorts-root")?.remove();
    stopTick();
  }

  function getVideoId() {
    const p = location.pathname || "";
    if (p.startsWith("/shorts/")) {
      const m = p.match(/^\/shorts\/([A-Za-z0-9_-]{8,15})/);
      return m ? m[1] : "";
    }
    if (p === "/watch") {
      return new URLSearchParams(location.search).get("v") || "";
    }
    return "";
  }

  function isShorts() {
    return (location.pathname || "").startsWith("/shorts/");
  }

  function getActiveVideo() {
    if (isShorts()) {
      const vids = [...document.querySelectorAll("ytd-reel-video-renderer video, #shorts-player video, video")];
      let best = null;
      let bestScore = -1;
      for (const v of vids) {
        const r = v.getBoundingClientRect();
        if (r.width < 180 || r.height < 220) continue;
        if (r.bottom < 0 || r.top > window.innerHeight) continue;
        const visH = Math.min(window.innerHeight, r.bottom) - Math.max(0, r.top);
        const score = visH * r.width + (!v.paused ? 200000 : 0);
        if (score > bestScore) {
          bestScore = score;
          best = v;
        }
      }
      return best;
    }
    return (
      document.querySelector("#movie_player video.html5-main-video") ||
      document.querySelector("ytd-player video") ||
      document.querySelector("video")
    );
  }

  function isYtDark() {
    if (document.documentElement.hasAttribute("dark")) return true;
    try {
      const bg = getComputedStyle(document.body).backgroundColor || "";
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) return 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]) < 130;
    } catch {}
    return true;
  }

  function resetForNewVideo() {
    const vid = getVideoId();
    if (vid !== currentVid) {
      currentVid = vid;
      duration = 0;
      trimStart = 0;
      trimEnd = 0;
      loopPreview = false;
      shortsTrimOpen = false;
    }
  }

  function isTrimmed() {
    if (!duration || duration <= 0.5) return false;
    return trimStart > 0.2 || trimEnd < duration - 0.2;
  }

  /* ---------------- Mount & Sync UI (Watch Dock + Shorts Floating Pill) ---------------- */

  function syncUi() {
    if (!settings.ytEnabled) {
      unmountAll();
      return;
    }
    const vid = getVideoId();
    if (!vid) {
      unmountAll();
      return;
    }
    if (vid !== currentVid) resetForNewVideo();

    const videoEl = getActiveVideo();
    if (videoEl && Number.isFinite(videoEl.duration) && videoEl.duration > 0.5) {
      if (Math.abs(videoEl.duration - duration) > 0.5) {
        const wasUntrimmed = !duration || !isTrimmed();
        duration = videoEl.duration;
        if (wasUntrimmed || trimEnd <= 0 || trimEnd > duration) {
          trimStart = 0;
          trimEnd = duration;
        }
      }
    }

    if (isShorts()) {
      document.getElementById("gq-yt-bar")?.remove();
      ensureShortsUi(videoEl);
    } else {
      document.getElementById("gq-yt-shorts-root")?.remove();
      ensureWatchDock();
    }
    ensureTick();
  }

  function ensureWatchDock() {
    const host =
      document.querySelector("#below") ||
      document.querySelector("#primary-inner") ||
      document.querySelector("ytd-watch-metadata")?.parentElement;
    if (!host) return;

    let bar = document.getElementById("gq-yt-bar");
    if (!bar || !bar.isConnected) {
      bar = buildBarElement("watch");
      const meta = host.querySelector("ytd-watch-metadata, #info, #title");
      if (meta && meta.parentElement === host) meta.before(bar);
      else host.prepend(bar);
    }

    bar.classList.toggle("is-light", !isYtDark());
    const mp3Btn = bar.querySelector("[data-gq-yt='mp3']");
    if (mp3Btn) mp3Btn.style.display = settings.showMp3 ? "" : "none";
    updateBarReadout(bar);
  }

  function ensureShortsUi(videoEl) {
    if (!videoEl) {
      document.getElementById("gq-yt-shorts-root")?.remove();
      return;
    }
    let root = document.getElementById("gq-yt-shorts-root");
    if (!root || !root.isConnected) {
      root = document.createElement("div");
      root.id = "gq-yt-shorts-root";

      const pill = document.createElement("div");
      pill.className = "gq-yt-pill";
      pill.innerHTML = `
        <button type="button" class="gq-yt-pbtn gq-yt-mp4" data-gq-yt="mp4" title="Download full-quality MP4">${ic("download", 13)}<span>MP4</span></button>
        <span class="gq-yt-sep"></span>
        <button type="button" class="gq-yt-pbtn gq-yt-mp3" data-gq-yt="mp3" title="Download 320kbps MP3">${ic("music", 13)}<span>MP3</span></button>
        <span class="gq-yt-sep"></span>
        <button type="button" class="gq-yt-pbtn gq-yt-trim-tgl" data-gq-yt="toggle-trim" title="Trim video range">Trim</button>`;
      bindDownloadButtons(pill);

      const dock = buildBarElement("shorts");
      dock.classList.add("is-shorts-dock");

      root.append(pill, dock);
      document.documentElement.appendChild(root);
    }

    const mp3Btn = root.querySelector("[data-gq-yt='mp3']");
    if (mp3Btn) mp3Btn.style.display = settings.showMp3 ? "" : "none";
    const dock = root.querySelector(".is-shorts-dock");
    if (dock) {
      dock.classList.toggle("is-open", shortsTrimOpen);
      updateBarReadout(dock);
    }
    syncShortsPos();
  }

  function syncShortsPos() {
    const root = document.getElementById("gq-yt-shorts-root");
    if (!root || !root.isConnected) return;
    const videoEl = getActiveVideo();
    if (!videoEl) return;
    const r = videoEl.getBoundingClientRect();
    const pill = root.querySelector(".gq-yt-pill");
    const dock = root.querySelector(".is-shorts-dock");

    if (pill) {
      const pw = pill.offsetWidth || 184;
      const left = Math.max(r.left + 10, r.right - 12 - pw);
      const top = Math.max(12, r.top + 14);
      pill.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
    }
    if (dock) {
      const w = Math.max(240, Math.min(r.width - 20, 440));
      const left = r.left + (r.width - w) / 2;
      const top = Math.min(window.innerHeight - 108, r.bottom - 98);
      dock.style.width = `${Math.round(w)}px`;
      dock.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
    }
  }

  /* ---------------- Build Minimal 2-Handle Draggable Trimmer Bar ---------------- */

  function buildBarElement(mode) {
    const bar = document.createElement("div");
    if (mode === "watch") bar.id = "gq-yt-bar";
    bar.className = "gq-yt-bar";

    bar.innerHTML = `
      <div class="gq-yt-head">
        <div class="gq-yt-info">
          <span class="gq-yt-mark" aria-hidden="true">G</span>
          <span class="gq-yt-range" data-gq-range>0:00 → 0:00 · Full</span>
          <div class="gq-yt-micro">
            <button type="button" class="gq-yt-mbtn" data-gq-act="in" title="Set start at current time">In</button>
            <button type="button" class="gq-yt-mbtn" data-gq-act="out" title="Set end at current time">Out</button>
            <button type="button" class="gq-yt-mbtn" data-gq-act="preview" title="Loop selected clip">Preview</button>
            <button type="button" class="gq-yt-mbtn gq-yt-reset" data-gq-act="reset" title="Reset to full video">Reset</button>
          </div>
        </div>
        ${
          mode === "watch"
            ? `<div class="gq-yt-actions">
                 <button type="button" class="gq-yt-dl gq-yt-dl-mp4" data-gq-yt="mp4" title="Download full-quality MP4">${ic("download", 13)}<span>MP4</span></button>
                 <button type="button" class="gq-yt-dl gq-yt-dl-mp3" data-gq-yt="mp3" title="Download 320kbps MP3">${ic("music", 13)}<span>MP3</span></button>
               </div>`
            : `<button type="button" class="gq-yt-mbtn" data-gq-yt="toggle-trim">Done</button>`
        }
      </div>
      <div class="gq-yt-track-wrap" data-gq-track-wrap>
        <div class="gq-yt-rail" data-gq-rail>
          <div class="gq-yt-sel" data-gq-sel></div>
          <div class="gq-yt-playhead" data-gq-playhead></div>
          <div class="gq-yt-handle gq-yt-h-start" data-gq-handle="start" role="slider" tabindex="0" aria-label="Clip start">
            <span class="gq-yt-htip" data-gq-tip="start">0:00</span>
          </div>
          <div class="gq-yt-handle gq-yt-h-end" data-gq-handle="end" role="slider" tabindex="0" aria-label="Clip end">
            <span class="gq-yt-htip" data-gq-tip="end">0:00</span>
          </div>
        </div>
      </div>`;

    bindDownloadButtons(bar);
    bindTrimmerInteractions(bar);
    return bar;
  }

  function bindDownloadButtons(container) {
    container.addEventListener("click", (e) => {
      const btn = e.target.closest?.("[data-gq-yt]");
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      const act = btn.dataset.gqYt;
      if (act === "toggle-trim") {
        shortsTrimOpen = !shortsTrimOpen;
        const dock = document.querySelector("#gq-yt-shorts-root .is-shorts-dock");
        if (dock) {
          dock.classList.toggle("is-open", shortsTrimOpen);
          updateBarReadout(dock);
        }
        syncShortsPos();
        return;
      }
      if (act === "mp4" || act === "mp3") {
        runYouTubeDownload(act, btn);
      }
    });
  }

  function bindTrimmerInteractions(bar) {
    // Micro buttons: In / Out / Preview / Reset
    bar.addEventListener("click", (e) => {
      const actBtn = e.target.closest?.("[data-gq-act]");
      if (!actBtn) return;
      e.preventDefault();
      e.stopPropagation();
      const act = actBtn.dataset.gqAct;
      const v = getActiveVideo();
      const dur = duration || v?.duration || 0;
      if (!dur || !Number.isFinite(dur)) return;

      if (act === "in" && v) {
        trimStart = Math.max(0, Math.min(v.currentTime || 0, trimEnd - 0.5));
        updateBarReadout(bar);
      } else if (act === "out" && v) {
        trimEnd = Math.min(dur, Math.max(v.currentTime || dur, trimStart + 0.5));
        updateBarReadout(bar);
      } else if (act === "reset") {
        trimStart = 0;
        trimEnd = dur;
        loopPreview = false;
        updateBarReadout(bar);
      } else if (act === "preview" && v) {
        loopPreview = !loopPreview;
        if (loopPreview) {
          v.currentTime = trimStart;
          v.play().catch(() => {});
        }
        updateBarReadout(bar);
      }
    });

    const rail = bar.querySelector("[data-gq-rail]");
    const trackWrap = bar.querySelector("[data-gq-track-wrap]");
    if (!rail || !trackWrap) return;

    let activeDrag = null; // "start" | "end" | null

    const timeFromX = (clientX) => {
      const r = rail.getBoundingClientRect();
      const dur = duration || getActiveVideo()?.duration || 0;
      if (!r.width || !dur) return 0;
      const pct = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
      return pct * dur;
    };

    const applyDrag = (clientX) => {
      const dur = duration || getActiveVideo()?.duration || 0;
      if (!dur || !activeDrag) return;
      const t = timeFromX(clientX);
      const minSpan = Math.min(0.5, dur * 0.05);
      if (activeDrag === "start") {
        trimStart = Math.max(0, Math.min(t, trimEnd - minSpan));
        const v = getActiveVideo();
        if (v) try { v.currentTime = trimStart; } catch {}
      } else {
        trimEnd = Math.min(dur, Math.max(t, trimStart + minSpan));
        const v = getActiveVideo();
        if (v) try { v.currentTime = trimEnd; } catch {}
      }
      updateBarReadout(bar);
    };

    trackWrap.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      e.preventDefault();
      e.stopPropagation();

      const handle = e.target.closest?.("[data-gq-handle]");
      if (handle) {
        activeDrag = handle.dataset.gqHandle;
      } else {
        // Click near closer handle if outside selection, or seek video if inside selection
        const t = timeFromX(e.clientX);
        const distStart = Math.abs(t - trimStart);
        const distEnd = Math.abs(t - trimEnd);
        if (t < trimStart || t > trimEnd) {
          activeDrag = distStart <= distEnd ? "start" : "end";
        } else {
          const v = getActiveVideo();
          if (v) try { v.currentTime = t; } catch {}
          return;
        }
      }

      bar.classList.add("is-dragging", activeDrag === "start" ? "drag-start" : "drag-end");
      try { trackWrap.setPointerCapture(e.pointerId); } catch {}
      applyDrag(e.clientX);
    });

    trackWrap.addEventListener("pointermove", (e) => {
      if (!activeDrag) return;
      e.preventDefault();
      e.stopPropagation();
      applyDrag(e.clientX);
    });

    const stopDrag = (e) => {
      if (!activeDrag) return;
      e.preventDefault();
      e.stopPropagation();
      activeDrag = null;
      bar.classList.remove("is-dragging", "drag-start", "drag-end");
      try { trackWrap.releasePointerCapture(e.pointerId); } catch {}
    };

    trackWrap.addEventListener("pointerup", stopDrag);
    trackWrap.addEventListener("pointercancel", stopDrag);
    trackWrap.addEventListener("lostpointercapture", stopDrag);
  }

  function updateBarReadout(bar) {
    if (!bar) return;
    const dur = duration || getActiveVideo()?.duration || 0;
    const s = dur > 0 ? Math.max(0, Math.min(trimStart, dur)) : 0;
    const e = dur > 0 ? Math.max(s, Math.min(trimEnd || dur, dur)) : 0;
    const trimmed = dur > 0.5 && (s > 0.2 || e < dur - 0.2);

    const sPct = dur > 0 ? (s / dur) * 100 : 0;
    const ePct = dur > 0 ? (e / dur) * 100 : 100;

    const sel = bar.querySelector("[data-gq-sel]");
    const hStart = bar.querySelector("[data-gq-handle='start']");
    const hEnd = bar.querySelector("[data-gq-handle='end']");
    const tStart = bar.querySelector("[data-gq-tip='start']");
    const tEnd = bar.querySelector("[data-gq-tip='end']");
    const rangeEl = bar.querySelector("[data-gq-range]");
    const resetBtn = bar.querySelector("[data-gq-act='reset']");
    const prevBtn = bar.querySelector("[data-gq-act='preview']");
    const mp4Span = bar.querySelector("[data-gq-yt='mp4'] span");
    const mp3Span = bar.querySelector("[data-gq-yt='mp3'] span");

    if (sel) {
      sel.style.left = `${sPct.toFixed(3)}%`;
      sel.style.width = `${Math.max(0, ePct - sPct).toFixed(3)}%`;
    }
    if (hStart) hStart.style.left = `${sPct.toFixed(3)}%`;
    if (hEnd) hEnd.style.left = `${ePct.toFixed(3)}%`;
    if (tStart) tStart.textContent = fmtTime(s);
    if (tEnd) tEnd.textContent = fmtTime(e);

    if (rangeEl) {
      const span = Math.max(0, e - s);
      rangeEl.textContent = dur > 0
        ? trimmed
          ? `${fmtTime(s)} → ${fmtTime(e)} · ${fmtTime(span)} clip`
          : `${fmtTime(0)} → ${fmtTime(dur)} · Full`
        : "Loading timeline…";
    }
    if (resetBtn) resetBtn.style.display = trimmed ? "" : "none";
    if (prevBtn) prevBtn.classList.toggle("is-active", loopPreview);

    if (!busy) {
      if (mp4Span) mp4Span.textContent = trimmed ? "Clip MP4" : "MP4";
      if (mp3Span) mp3Span.textContent = trimmed ? "Clip MP3" : "MP3";
    }
  }

  function ensureTick() {
    if (tickId) return;
    const step = () => {
      tickId = 0;
      if (document.hidden || !settings.ytEnabled) return;
      const v = getActiveVideo();
      const bar = document.getElementById("gq-yt-bar") || document.querySelector("#gq-yt-shorts-root .is-shorts-dock");
      if (v && bar && Number.isFinite(v.duration) && v.duration > 0.5) {
        if (Math.abs(v.duration - duration) > 0.5) {
          const wasFull = !duration || !isTrimmed();
          duration = v.duration;
          if (wasFull) {
            trimStart = 0;
            trimEnd = duration;
          }
          updateBarReadout(bar);
        }
        const pct = Math.max(0, Math.min(100, ((v.currentTime || 0) / duration) * 100));
        const ph = bar.querySelector("[data-gq-playhead]");
        if (ph) ph.style.left = `${pct.toFixed(3)}%`;

        // Loop preview strictly inside [trimStart, trimEnd]
        if (loopPreview && !v.paused && v.currentTime >= trimEnd - 0.08) {
          v.currentTime = trimStart;
        }
      }
      tickId = requestAnimationFrame(step);
    };
    tickId = requestAnimationFrame(step);
  }

  function stopTick() {
    if (tickId) {
      cancelAnimationFrame(tickId);
      tickId = 0;
    }
  }

  /* ---------------- Background Range Fetch Adapter for Mediabunny UrlSource ---------------- */

  function sendBg(msg, timeoutMs = 45000) {
    return new Promise((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (!done) { done = true; resolve(null); }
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
        clearTimeout(timer);
        resolve(null);
      }
    });
  }

  function base64ToUint8(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function extractHeader(hdrs, name) {
    if (!hdrs) return "";
    if (typeof hdrs.get === "function") return hdrs.get(name) || hdrs.get(name.toLowerCase()) || "";
    const low = name.toLowerCase();
    for (const k of Object.keys(hdrs)) {
      if (k.toLowerCase() === low) return String(hdrs[k] || "");
    }
    return "";
  }

  const knownTotalBytes = new Map(); // googlevideo url -> total byte length (enables zero-preflight 88Mbps ?range= fetches!)

  // WHATWG-compatible fetchFn for Mediabunny UrlSource:
  // Converts googlevideo Range headers into zero-preflight ?range=A-B query params (88Mbps, no CORS OPTIONS!)
  async function bgRangeFetch(input, init = {}) {
    const isReq = typeof Request !== "undefined" && input instanceof Request;
    const url = typeof input === "string" ? input : input?.url || "";
    const method = String(init?.method || (isReq ? input.method : "GET") || "GET").toUpperCase();
    const rangeHeader =
      extractHeader(init?.headers, "Range") ||
      (isReq ? extractHeader(input.headers, "Range") : "");

    // Ultra-fast zero-preflight path for googlevideo.com when total size is already known!
    const rm = rangeHeader.match(/^bytes=(\d+)-(\d+)$/i);
    const totalLen = knownTotalBytes.get(url) || 0;
    if (method === "GET" && rm && totalLen > 0 && url.includes("googlevideo.com/videoplayback")) {
      const s = Number(rm[1]);
      const e = Math.min(Number(rm[2]), totalLen - 1);
      if (e >= s) {
        try {
          const sep = url.includes("?") ? "&" : "?";
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 20000);
          const qRes = await fetch(`${url}${sep}range=${s}-${e}`, {
            method: "GET",
            credentials: "omit",
            referrerPolicy: "no-referrer",
            signal: ctrl.signal,
          });
          clearTimeout(timer);
          if (qRes.ok) {
            const buf = await qRes.arrayBuffer();
            const hdrs = new Headers();
            hdrs.set("Content-Range", `bytes ${s}-${s + buf.byteLength - 1}/${totalLen}`);
            hdrs.set("Content-Length", String(buf.byteLength));
            hdrs.set("Accept-Ranges", "bytes");
            const ct = qRes.headers.get("content-type");
            if (ct) hdrs.set("Content-Type", ct);
            return new Response(buf, { status: 206, headers: hdrs });
          }
          if (qRes.status === 403 || qRes.status === 404 || qRes.status === 416) return qRes;
        } catch {}
      }
    }

    // Fast path: direct browser fetch
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 22000);
      const headers = {};
      if (rangeHeader) headers["Range"] = rangeHeader;
      const directRes = await fetch(url, {
        method,
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers,
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (directRes.ok) {
        const cr = directRes.headers.get("content-range") || "";
        const m = cr.match(/\/(\d+)\s*$/);
        if (m && url.includes("googlevideo.com/videoplayback")) {
          knownTotalBytes.set(url, Number(m[1]));
          if (knownTotalBytes.size > 40) knownTotalBytes.delete(knownTotalBytes.keys().next().value);
        }
        return directRes;
      }
      if (directRes.status === 403 || directRes.status === 404 || directRes.status === 416) {
        return directRes;
      }
    } catch {}

    // CORS-free fallback via MV3 background service worker (for manifest.googlevideo.com HLS etc.)
    const r = await sendBg({ type: "GRAMI_FETCH_RANGE", url, rangeHeader, method }, 35000);
    if (!r || !r.ok) {
      return new Response(null, { status: r?.status || 403 });
    }
    const bytes = r.base64 ? base64ToUint8(r.base64) : new Uint8Array(0);
    const headers = new Headers();
    if (r.contentRange) headers.set("Content-Range", r.contentRange);
    if (r.contentLength) headers.set("Content-Length", r.contentLength);
    if (r.contentType) headers.set("Content-Type", r.contentType);
    if (r.acceptRanges) headers.set("Accept-Ranges", r.acceptRanges);
    return new Response(method === "HEAD" ? null : bytes, { status: r.status || 200, headers });
  }

  function resolveFromYtTap(videoId) {
    return new Promise((resolve) => {
      const reqId = "ytr_" + Math.random().toString(36).slice(2) + "_" + Date.now();
      let done = false;
      const finish = (data) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        pendingResolves.delete(reqId);
        resolve(data);
      };
      const timer = setTimeout(() => finish(null), 7000);
      pendingResolves.set(reqId, { resolve: finish });
      window.postMessage({ source: "gramiqo-yt-cs", type: "YT_RESOLVE", reqId, videoId }, "*");
    });
  }

  function requestMseClip(videoId, startSec, endSec, needVideo, needAudio) {
    return new Promise((resolve) => {
      const reqId = "ytm_" + Math.random().toString(36).slice(2) + "_" + Date.now();
      let done = false;
      const finish = (data) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        pendingResolves.delete(reqId);
        resolve(data);
      };
      const timer = setTimeout(() => finish(null), 1200);
      pendingResolves.set(reqId, { resolve: finish });
      window.postMessage(
        { source: "gramiqo-yt-cs", type: "YT_GET_MSE_CLIP", reqId, videoId, startSec, endSec, needVideo, needAudio },
        "*"
      );
    });
  }

  function bufferHdMseClip(videoId, startSec, endSec, needVideo, needAudio, onProgress) {
    return new Promise((resolve) => {
      const reqId = "ytb_" + Math.random().toString(36).slice(2) + "_" + Date.now();
      let done = false;
      const finish = (data) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        pendingResolves.delete(reqId);
        resolve(data);
      };
      const timer = setTimeout(() => finish(null), 82000);
      pendingResolves.set(reqId, { resolve: finish, onProgress });
      window.postMessage(
        { source: "gramiqo-yt-cs", type: "YT_BUFFER_HD_RANGE", reqId, videoId, startSec, endSec, needVideo, needAudio },
        "*"
      );
    });
  }

  /* ---------------- On-device 320kbps MP3 Encoder (zero-clamp MessageChannel) ---------------- */

  function floatTo16BitPCM(f32) {
    const out = new Int16Array(f32.length);
    for (let i = 0; i < f32.length; i++) {
      const s = Math.max(-1, Math.min(1, f32[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  async function encodeMp3(audioBuffer, kbps = 320, sliceStart = 0, sliceEnd = null, onPct = null) {
    const lame = window.lamejs || (typeof lamejs !== "undefined" ? lamejs : null);
    if (!lame || typeof lame.Mp3Encoder !== "function") throw new Error("mp3-encoder-missing");

    const sr = audioBuffer.sampleRate || 44100;
    const ch = Math.min(2, audioBuffer.numberOfChannels || 1);
    const sIdx = Math.max(0, Math.floor(sliceStart * sr));
    const eIdx = sliceEnd != null ? Math.min(audioBuffer.length, Math.ceil(sliceEnd * sr)) : audioBuffer.length;
    const left = floatTo16BitPCM(audioBuffer.getChannelData(0).subarray(sIdx, eIdx));
    const right = ch > 1 ? floatTo16BitPCM(audioBuffer.getChannelData(1).subarray(sIdx, eIdx)) : null;

    const yieldFast = (() => {
      if (typeof MessageChannel !== "undefined") {
        const mc = new MessageChannel();
        return () => new Promise((r) => { mc.port1.onmessage = r; mc.port2.postMessage(null); });
      }
      return () => new Promise((r) => setTimeout(r, 0));
    })();

    const enc = new lame.Mp3Encoder(ch, sr, kbps);
    const block = 1152;
    const chunks = [];
    for (let i = 0; i < left.length; i += block) {
      const l = left.subarray(i, i + block);
      const buf = ch > 1 ? enc.encodeBuffer(l, right.subarray(i, i + block)) : enc.encodeBuffer(l);
      if (buf && buf.length) chunks.push(new Uint8Array(buf));
      if (i > 0 && i % (block * 400) === 0) {
        onPct?.(Math.min(98, Math.round((i / Math.max(1, left.length)) * 100)));
        await yieldFast();
      }
    }
    const tail = enc.flush();
    if (tail && tail.length) chunks.push(new Uint8Array(tail));
    return new Blob(chunks, { type: "audio/mpeg" });
  }

  function triggerBlobDownload(blob, filename) {
    const u = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = u;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(u); } catch {} }, 30000);
  }

  function cleanFilename(title, suffix, ext) {
    const base = String(title || "youtube-video")
      .replace(/[\\/:*?"<>|#]+/g, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^[.-]+|[.-]+$/g, "")
      .slice(0, 72) || "youtube-video";
    return `gramiqo-${base}${suffix}.${ext}`;
  }

  /* ---------------- Mid-file Range Reachability Probe (blocks 1MB-capped 403 traps!) ---------------- */

  async function probeRangePlayable(url, expectedLen = 0) {
    if (!url) return false;
    try {
      const r0 = await bgRangeFetch(url, { method: "GET", headers: { Range: "bytes=0-0" } });
      if (!r0 || (!r0.ok && r0.status !== 206)) return false;
      let total = Number(expectedLen) || 0;
      const cr = r0.headers?.get?.("content-range") || "";
      const m = cr.match(/\/(\d+)\s*$/);
      if (m) total = Number(m[1]) || total;
      if (!total) {
        const cl = Number(r0.headers?.get?.("content-length") || 0);
        if (cl > 1) total = cl;
      }

      // Probe BOTH mid-file AND last byte (total - 1) so PO-Token byte cliffs on large files are caught in 150ms!
      const probes = [];
      if (total > 4096) {
        probes.push(Math.floor(total / 2), total - 1);
      } else if (total > 1) {
        probes.push(total - 1);
      } else {
        probes.push(1572864);
      }

      const checks = await Promise.all(
        probes.map(async (b) => {
          try {
            const r = await bgRangeFetch(url, {
              method: "GET",
              headers: { Range: `bytes=${b}-${b}` },
            });
            return Boolean(r && (r.ok || r.status === 206));
          } catch {
            return false;
          }
        })
      );
      return checks.every(Boolean);
    } catch {
      return false;
    }
  }

  /* ---------------- Local Gramiqo Helper (fastest, true 1080p) ---------------- */

  const HELPER_FILE_BASE = "http://127.0.0.1:8765/file/";
  let helperCache = { at: 0, value: null };

  async function helperStatus() {
    const now = Date.now();
    if (helperCache.value !== null && now - helperCache.at < 20000) return helperCache.value;
    const res = await sendBg({ type: "GRAMI_HELPER_STATUS" }, 2500);
    helperCache = { at: now, value: res?.ok ? res.status : null };
    return helperCache.value;
  }

  /**
   * Hand the whole job to the local helper: yt-dlp solves n-sig on Node, picks
   * bestvideo[<=1080]+bestaudio, muxes losslessly, and streams the result back
   * over 206 range so Chrome saves it normally.
   */
  async function tryHelperDownload(vid, fmt, startSec, endSec, setLabel, clipTag, title) {
    if (settings.useHelper === false) return null;

    const status = await helperStatus();
    if (!status) return null;

    const pageUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`;
    const started = await sendBg(
      {
        type: "GRAMI_HELPER_START",
        url: pageUrl,
        format: fmt,
        start: Number.isFinite(startSec) ? startSec : undefined,
        end: Number.isFinite(endSec) ? endSec : undefined,
      },
      30000
    );
    if (!started?.ok || !started.id) return null;

    const deadline = Date.now() + 10 * 60 * 1000;
    let lastLabel = "";
    let state = "";
    while (Date.now() < deadline) {
      const job = await sendBg({ type: "GRAMI_HELPER_JOB", id: started.id }, 15000);
      if (!job) break;
      if (job.state === "done") {
        state = "done";
        break;
      }
      if (job.state === "error" || job.state === "cancelled") {
        state = "error";
        break;
      }
      const pct = Math.round(Number(job.pct) || 0);
      const label =
        job.stage === "muxing" ? `Mux ${pct}%` : job.stage === "audio" ? `320k ${pct}%` : `HD ${pct}%`;
      if (label !== lastLabel) {
        lastLabel = label;
        setLabel(label);
      }
      await new Promise((r) => setTimeout(r, 600));
    }

    if (state !== "done") {
      sendBg({ type: "GRAMI_HELPER_CANCEL", id: started.id }, 4000);
      return null;
    }

    const ext = fmt === "mp3" && status.ffmpeg === false ? "m4a" : fmt;
    const fname = cleanFilename(title || vid, `${fmt === "mp3" ? "-320k" : ""}${clipTag}`, ext);
    const fileUrl = HELPER_FILE_BASE + encodeURIComponent(started.id);
    const saved = await sendBg({ type: "GRAMI_DOWNLOAD", url: fileUrl, filename: fname }, 20000);
    if (!saved?.ok) return null;
    // Chrome confirmed the bytes are on disk — now it is safe to drop the temp copy.
    if (saved.complete) sendBg({ type: "GRAMI_HELPER_CANCEL", id: started.id }, 4000);
    return { saved: true, ext };
  }

  /* ---------------- Master YouTube Full-Quality & Trimmed Download ---------------- */

  async function runYouTubeDownload(fmt, btn) {
    if (busy) return;
    const vid = getVideoId();
    if (!vid) return;

    busy = true;
    const origHtml = btn.innerHTML;
    const setLabel = (txt, cls = "is-loading") => {
      btn.classList.remove("is-loading", "is-done", "is-err");
      if (cls) btn.classList.add(cls);
      const sp = cls === "is-loading" ? `<span class="gq-yt-spin"></span>` : "";
      btn.innerHTML = `${sp}<span>${txt}</span>`;
    };

    const trimmed = isTrimmed();
    const sSec = trimmed ? trimStart : null;
    const eSec = trimmed ? trimEnd : null;
    const clipTag = trimmed ? `-${fmtTimeFile(trimStart)}_to_${fmtTimeFile(trimEnd)}` : "";
    const pageUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`;
    const title = (document.title || "").replace(/\s*-\s*YouTube\s*$/i, "").trim() || vid;

    try {
      setLabel("Finding…");

      // TIER 0: Local Gramiqo Helper — yt-dlp solves n-sig on Node, then muxes the
      // true 1080p DASH pair losslessly with 8 parallel fragments. When it is
      // running this beats every in-browser tier below, so try it first.
      const helper = await tryHelperDownload(
        vid,
        fmt,
        trimmed ? trimStart : null,
        trimmed ? trimEnd : null,
        setLabel,
        clipTag,
        title
      );
      if (helper?.saved) {
        setLabel(helper.ext === "m4a" ? "Audio ✓" : trimmed ? "Clip ✓" : "✓", "is-done");
        toast(
          fmt === "mp3"
            ? helper.ext === "m4a"
              ? "Saved audio (.m4a)"
              : trimmed
              ? "Saved trimmed 320kbps MP3"
              : "Saved 320kbps MP3"
            : trimmed
            ? "Saved trimmed MP4 clip"
            : "Saved MP4 (best available)"
        );
        return;
      }

      const mux = window.GramiqoMux?.muxMp4Tracks;
      const muxHls = window.GramiqoMux?.muxHlsClip;
      const extractAud = window.GramiqoMux?.extractTrimmedAudio;
      const extractHlsAud = window.GramiqoMux?.extractHlsAudio;
      const reqStart = trimmed ? trimStart : 0;
      const reqEnd = trimmed ? trimEnd : (duration || getActiveVideo()?.duration || 0);

      // 0. Check instant in-RAM 1080p/4K MSE capture (< 10ms, zero mixed-content errors!)
      const mseClip =
        reqEnd > 0.5
          ? await requestMseClip(vid, reqStart, reqEnd, fmt === "mp4", true)
          : null;

      // TIER 0: Instant TRUE 1080p/1440p/4K from player's buffered MSE RAM (0 network, 0 403, works on SABR!)
      if (fmt === "mp4" && mseClip?.vBuf && mseClip?.aBuf && (mseClip.vRes >= 720 || mseClip.vRes === 0) && typeof mux === "function") {
        try {
          const qTxt = mseClip.vRes >= 1080 ? `${mseClip.vRes}p` : mseClip.vRes >= 720 ? "720p" : "HD";
          const fname = cleanFilename(title, `${mseClip.vRes >= 720 ? `-${mseClip.vRes}p` : ""}${clipTag}`, "mp4");
          setLabel(trimmed ? `Clip ${qTxt}…` : `${qTxt}…`);
          const buf = await mux(mseClip.vBuf, mseClip.aBuf, {
            startSec: sSec,
            endSec: eSec,
            onProgress: (pct) => setLabel(`${trimmed ? "Clip" : qTxt} ${pct}%`),
          });
          triggerBlobDownload(new Blob([buf], { type: "video/mp4" }), fname);
          setLabel(trimmed ? `${qTxt} ✓` : `${qTxt} ✓`, "is-done");
          toast(trimmed ? `Saved ${qTxt} trimmed MP4 clip` : `Saved ${qTxt} MP4`);
          return;
        } catch (err) {
          console.warn("[Gramiqo YT] MSE MP4 tier failed, falling back:", err);
        }
      }

      if (fmt === "mp3" && mseClip?.aBuf && typeof extractAud === "function") {
        try {
          const fname = cleanFilename(title, `-320k${clipTag}`, "mp3");
          setLabel("Audio…");
          const audioArrBuf = await extractAud(mseClip.aBuf, {
            startSec: sSec || 0,
            endSec: eSec,
            onProgress: (pct) => setLabel(`Audio ${pct}%`),
          });
          setLabel("320k…");
          const AC = window.AudioContext || window.webkitAudioContext;
          const ctx = new AC();
          let decoded;
          try {
            decoded = await ctx.decodeAudioData(audioArrBuf.slice(0));
          } finally {
            try { await ctx.close(); } catch {}
          }
          const mp3Blob = await encodeMp3(decoded, 320, 0, null, (pct) => setLabel(`320k ${pct}%`));
          triggerBlobDownload(mp3Blob, fname);
          setLabel("320k ✓", "is-done");
          toast(trimmed ? "Saved trimmed 320kbps MP3" : "Saved 320kbps MP3");
          return;
        } catch (err) {
          console.warn("[Gramiqo YT] MSE audio tier failed, falling back:", err);
        }
      }

      // 2. Resolve all network stream tiers from yt-tap.js + background webRequest + bg backup
      const [tapped, bgMem] = await Promise.all([
        resolveFromYtTap(vid),
        sendBg({ type: "GRAMI_GET_YT_MEDIA" }, 3000),
      ]);

      let resolved = tapped;
      if (!resolved || (!resolved.hlsUrl && !resolved.directPairs?.length && !resolved.progressives?.length)) {
        const bgRes = await sendBg({ type: "GRAMI_YT_RESOLVE", videoId: vid }, 8000);
        if (bgRes?.ok && bgRes.data) resolved = bgRes.data;
      }

      const finalTitle = resolved?.title || title;
      const hlsUrl = resolved?.hlsUrl || "";

      const directPairs = [];
      if (bgMem?.videoUrl && bgMem?.audioUrl) {
        directPairs.push({
          label: "webrequest",
          videoUrl: bgMem.videoUrl,
          videoRes: bgMem.videoRes || 0,
          videoLen: 0,
          audioUrl: bgMem.audioUrl,
          audioLen: 0,
        });
      }
      if (Array.isArray(resolved?.directPairs)) {
        for (const p of resolved.directPairs) directPairs.push(p);
      }

      const progressives = [];
      if (bgMem?.progressiveUrl) {
        progressives.push({ label: "webrequest_prog", url: bgMem.progressiveUrl, res: bgMem.progressiveRes || 360, len: 0 });
      }
      if (Array.isArray(resolved?.progressives)) {
        for (const p of resolved.progressives) progressives.push(p);
      }

      if (fmt === "mp4") {
        // FAST PATH (no helper): for full (non-trimmed) downloads, grab the best
        // progressive single file directly via the browser — instant, no muxing,
        // no auto-buffer. Trimmed clips still need the mux tiers below.
        if (!trimmed && progressives.length) {
          const bestProg = progressives
            .filter((p) => p?.url)
            .sort((a, b) => (b.res || 0) - (a.res || 0))[0];
          if (bestProg?.url) {
            try {
              setLabel("Saving…");
              const fname = cleanFilename(finalTitle, "", "mp4");
              const saved = await sendBg({ type: "GRAMI_DOWNLOAD", url: bestProg.url, filename: fname }, 30000);
              if (saved?.ok) {
                setLabel((bestProg.res >= 1080 ? "1080p" : bestProg.res >= 720 ? "720p" : "HD") + " ✓", "is-done");
                toast("Saved MP4 (fast mode — install Local HD Helper for guaranteed 1080p)");
                return;
              }
            } catch (err) {
              console.warn("[Gramiqo YT] fast progressive failed:", err);
            }
          }
        }
        // TIER A: Probe ALL direct 1080p/4K pairs in PARALLEL (~200ms total!)
        if (typeof mux === "function" && directPairs.length) {
          const probeResults = await Promise.all(
            directPairs.map(async (pair) => {
              const [vOk, aOk] = await Promise.all([
                probeRangePlayable(pair.videoUrl, pair.videoLen),
                probeRangePlayable(pair.audioUrl, pair.audioLen),
              ]);
              return vOk && aOk ? pair : null;
            })
          );
          for (const pair of probeResults.filter(Boolean)) {
            try {
              const qTxt = pair.videoRes >= 1080 ? `${pair.videoRes}p` : pair.videoRes >= 720 ? "720p" : "HD";
              const fname = cleanFilename(finalTitle, `${pair.videoRes >= 720 ? `-${pair.videoRes}p` : ""}${clipTag}`, "mp4");
              setLabel(trimmed ? "Trimming…" : `${qTxt}…`);
              const buf = await mux(pair.videoUrl, pair.audioUrl, {
                startSec: sSec,
                endSec: eSec,
                fetchFn: bgRangeFetch,
                onProgress: (pct) => setLabel(`${trimmed ? "Clip" : qTxt} ${pct}%`),
              });
              triggerBlobDownload(new Blob([buf], { type: "video/mp4" }), fname);
              setLabel(trimmed ? `${qTxt} ✓` : `${qTxt} ✓`, "is-done");
              toast(trimmed ? `Saved ${qTxt} trimmed MP4 clip` : `Saved ${qTxt} MP4`);
              return;
            } catch (err) {
              console.warn("[Gramiqo YT] direct tier failed:", pair.label, err);
            }
          }
        }

        // TIER B: Full-quality 1080p HLS .m3u8 segment trimmer (zero 403, downloads only clip segments!)
        if (hlsUrl && typeof muxHls === "function") {
          try {
            setLabel(trimmed ? "Clip HD…" : "1080p…");
            const res = await muxHls(hlsUrl, {
              startSec: sSec,
              endSec: eSec,
              fetchFn: bgRangeFetch,
              onProgress: (pct) => setLabel(`${trimmed ? "Clip" : "1080p"} ${pct}%`),
            });
            const qTxt = res.res >= 1080 ? `${res.res}p` : res.res >= 720 ? "720p" : "HD";
            const fname = cleanFilename(finalTitle, `-${qTxt}${clipTag}`, "mp4");
            triggerBlobDownload(new Blob([res.buffer], { type: "video/mp4" }), fname);
            setLabel(trimmed ? `${qTxt} ✓` : `${qTxt} ✓`, "is-done");
            toast(trimmed ? `Saved ${qTxt} trimmed MP4 clip` : `Saved ${qTxt} MP4`);
            return;
          } catch (err) {
            console.warn("[Gramiqo YT] HLS tier failed:", err);
          }
        }

        // TIER B.5: Live 1080p/HD Auto-Buffer Engine (locks player to 1080p & captures exact native HD stream!)
        if (typeof mux === "function" && reqEnd > reqStart + 0.5 && reqEnd - reqStart <= 900) {
          try {
            setLabel("1080p…");
            const hdMse = await bufferHdMseClip(vid, reqStart, reqEnd, true, true, (pct, res) => {
              const tag = res >= 1080 ? `${res}p` : res >= 720 ? "720p" : "HD";
              setLabel(`${tag} ${pct}%`);
            });
            if (hdMse?.vBuf) {
              // Use MSE audio if captured; otherwise pair 1080p MSE video with verified progressive audio (NEVER drop 1080p!)
              let audioInput = hdMse.aBuf || null;
              if (!audioInput && progressives[0]?.url) {
                audioInput = progressives[0].url;
              }
              if (audioInput) {
                const qTxt = hdMse.vRes >= 1080 ? `${hdMse.vRes}p` : hdMse.vRes >= 720 ? "720p" : "HD";
                const fname = cleanFilename(finalTitle, `${hdMse.vRes >= 720 ? `-${hdMse.vRes}p` : ""}${clipTag}`, "mp4");
                setLabel("Muxing…");
                const buf = await mux(hdMse.vBuf, audioInput, {
                  startSec: sSec,
                  endSec: eSec,
                  fetchFn: typeof audioInput === "string" ? bgRangeFetch : undefined,
                  onProgress: (pct) => setLabel(`Mux ${pct}%`),
                });
                triggerBlobDownload(new Blob([buf], { type: "video/mp4" }), fname);
                setLabel(`${qTxt} ✓`, "is-done");
                toast(trimmed ? `Saved ${qTxt} trimmed MP4 clip` : `Saved ${qTxt} MP4`);
                return;
              }
            }
          } catch (err) {
            console.warn("[Gramiqo YT] HD auto-buffer failed:", err);
          }
        }

        // TIER C: Lower-res MSE fallback if available, then Guaranteed universal progressive MP4 (ANDROID itag=18)
        if (mseClip?.vBuf && mseClip?.aBuf && typeof mux === "function") {
          try {
            const qTxt = mseClip.vRes ? `${mseClip.vRes}p` : "HD";
            const fname = cleanFilename(finalTitle, `${mseClip.vRes ? `-${mseClip.vRes}p` : ""}${clipTag}`, "mp4");
            setLabel("Muxing…");
            const buf = await mux(mseClip.vBuf, mseClip.aBuf, { startSec: sSec, endSec: eSec });
            triggerBlobDownload(new Blob([buf], { type: "video/mp4" }), fname);
            setLabel(`${qTxt} ✓`, "is-done");
            toast(`Saved ${qTxt} MP4`);
            return;
          } catch {}
        }

        for (const prog of progressives) {
          const ok = await probeRangePlayable(prog.url, prog.len);
          if (!ok) continue;
          const qTxt = prog.res ? `${prog.res}p` : "MP4";
          const fname = cleanFilename(finalTitle, `${prog.res ? `-${prog.res}p` : ""}${clipTag}`, "mp4");

          if (typeof mux === "function") {
            try {
              setLabel(trimmed ? "Trimming…" : "Saving…");
              const buf = await mux(prog.url, null, {
                startSec: sSec,
                endSec: eSec,
                fetchFn: bgRangeFetch,
                onProgress: (pct) => setLabel(`${trimmed ? "Clip" : "MP4"} ${pct}%`),
              });
              triggerBlobDownload(new Blob([buf], { type: "video/mp4" }), fname);
              setLabel(trimmed ? "Clip ✓" : `${qTxt} ✓`, "is-done");
              toast(
                prog.res <= 480
                  ? `Saved ${qTxt} MP4 (play section in 1080p first for instant full-HD!)`
                  : trimmed ? `Saved trimmed MP4 clip (${qTxt})` : `Saved YouTube MP4 (${qTxt})`
              );
              return;
            } catch (err) {
              console.warn("[Gramiqo YT] progressive mux failed:", prog.label, err);
            }
          }

          if (!trimmed) {
            setLabel("Saving…");
            const dl = await sendBg({ type: "GRAMI_DOWNLOAD", url: prog.url, filename: fname }, 20000);
            if (dl?.ok) {
              setLabel("Saved ✓", "is-done");
              toast("Saved YouTube MP4");
              return;
            }
          }
        }

        throw new Error("all-mp4-tiers-failed");
      } else {
        // 320kbps MP3 (full or exact trimmed range!)
        const fname = cleanFilename(finalTitle, `-320k${clipTag}`, "mp3");
        setLabel("Audio…");

        let audioArrBuf = null;
        let alreadyTrimmed = false;

        // TIER A: Probe ALL direct audio-only tracks in PARALLEL (~200ms!)
        const audioCandidates = [];
        if (bgMem?.audioUrl) audioCandidates.push({ label: "webrequest", url: bgMem.audioUrl, len: 0 });
        for (const p of directPairs) {
          if (p.audioUrl && !audioCandidates.some((x) => x.url === p.audioUrl)) {
            audioCandidates.push({ label: p.label, url: p.audioUrl, len: p.audioLen || 0 });
          }
        }

        if (typeof extractAud === "function" && audioCandidates.length) {
          const validAuds = (
            await Promise.all(audioCandidates.map(async (c) => ((await probeRangePlayable(c.url, c.len)) ? c : null)))
          ).filter(Boolean);
          for (const cand of validAuds) {
            try {
              audioArrBuf = await extractAud(cand.url, {
                startSec: sSec || 0,
                endSec: eSec,
                fetchFn: bgRangeFetch,
                onProgress: (pct) => setLabel(`Audio ${pct}%`),
              });
              alreadyTrimmed = true;
              break;
            } catch (err) {
              console.warn("[Gramiqo YT] direct audio failed:", cand.label, err);
            }
          }
        }

        // TIER B: HLS AAC audio track (zero 403, downloads only clip segments!)
        if (!audioArrBuf && hlsUrl && typeof extractHlsAud === "function") {
          try {
            audioArrBuf = await extractHlsAud(hlsUrl, {
              startSec: sSec || 0,
              endSec: eSec,
              fetchFn: bgRangeFetch,
              onProgress: (pct) => setLabel(`Audio ${pct}%`),
            });
            alreadyTrimmed = true;
          } catch (err) {
            console.warn("[Gramiqo YT] HLS audio failed:", err);
          }
        }

        // TIER B.5: Live Audio-Only Auto-Buffer (fast high-bitrate Opus/AAC straight from player, zero video pixels!)
        if (!audioArrBuf && typeof extractAud === "function" && reqEnd > reqStart + 0.5 && reqEnd - reqStart <= 900) {
          try {
            const hdAud = await bufferHdMseClip(vid, reqStart, reqEnd, false, true, (pct) => {
              setLabel(`Audio ${pct}%`);
            });
            if (hdAud?.aBuf) {
              audioArrBuf = await extractAud(hdAud.aBuf, {
                startSec: sSec || 0,
                endSec: eSec,
              });
              alreadyTrimmed = true;
            }
          } catch (err) {
            console.warn("[Gramiqo YT] audio auto-buffer failed:", err);
          }
        }

        // TIER C: Guaranteed progressive audio extraction (ANDROID itag=18 — 100% zero-403!)
        if (!audioArrBuf && typeof extractAud === "function") {
          for (const prog of progressives) {
            if (!(await probeRangePlayable(prog.url, prog.len))) continue;
            try {
              audioArrBuf = await extractAud(prog.url, {
                startSec: sSec || 0,
                endSec: eSec,
                fetchFn: bgRangeFetch,
                onProgress: (pct) => setLabel(`Audio ${pct}%`),
              });
              alreadyTrimmed = true;
              break;
            } catch (err) {
              console.warn("[Gramiqo YT] progressive audio failed:", prog.label, err);
            }
          }
        }

        // Final raw buffer fallback for short videos
        if (!audioArrBuf && progressives[0]?.url) {
          const raw = await sendBg({ type: "GRAMI_FETCH_BUFFER", url: progressives[0].url }, 60000);
          if (raw?.ok && raw.base64) {
            audioArrBuf = base64ToUint8(raw.base64).buffer;
            alreadyTrimmed = false;
          }
        }

        if (!audioArrBuf) throw new Error("all-audio-tiers-failed");

        setLabel("320k…");
        const AC = window.AudioContext || window.webkitAudioContext;
        const ctx = new AC();
        let decoded;
        try {
          decoded = await ctx.decodeAudioData(audioArrBuf.slice(0));
        } finally {
          try { await ctx.close(); } catch {}
        }

        const mp3Blob = await encodeMp3(
          decoded,
          320,
          alreadyTrimmed ? 0 : (sSec || 0),
          alreadyTrimmed ? null : eSec,
          (pct) => setLabel(`320k ${pct}%`)
        );
        triggerBlobDownload(mp3Blob, fname);
        setLabel("320k ✓", "is-done");
        toast(trimmed ? "Saved trimmed 320kbps MP3" : "Saved 320kbps MP3");
      }
    } catch (err) {
      console.warn("[Gramiqo YT] download failed:", err);
      setLabel("Retry", "is-err");
      toast("Could not fetch this YouTube stream — click Retry or reload the tab");
    } finally {
      setTimeout(() => {
        try {
          btn.classList.remove("is-loading", "is-done", "is-err");
          btn.innerHTML = origHtml;
        } catch {}
        busy = false;
        const bar = document.getElementById("gq-yt-bar") || document.querySelector("#gq-yt-shorts-root .is-shorts-dock");
        if (bar) updateBarReadout(bar);
      }, 2400);
    }
  }

  /* ---------------- Helpers ---------------- */

  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const s = Math.floor(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (h > 0) return `${h}:${m < 10 ? "0" : ""}${m}:${rem < 10 ? "0" : ""}${rem}`;
    return `${m}:${rem < 10 ? "0" : ""}${rem}`;
  }

  function fmtTimeFile(sec) {
    return fmtTime(sec).replace(/:/g, "m") + "s";
  }

  let toastTimer = null;
  function toast(msg) {
    try {
      let el = document.getElementById("gq-yt-toast");
      if (!el) {
        el = document.createElement("div");
        el.id = "gq-yt-toast";
        document.documentElement.appendChild(el);
      }
      el.textContent = String(msg);
      el.classList.add("show");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove("show"), 2800);
    } catch {}
  }
})();
