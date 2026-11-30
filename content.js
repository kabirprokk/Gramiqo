/* Gramiqo v3.4.3 — content.js
   Clean, strictly-deduplicated 1-click full-quality MP4 & MP3 buttons on
   every Instagram video (Reels, Feed videos, Explore modals, Stories) +
   1-click full-res Save on photo posts.
   Zero DOM mutation inside Instagram's React tree.
   - Clips every target against overflow:hidden ancestors & viewport
   - Rejects blurred ambient-background / hidden / off-screen preloaded videos
   - Strictly ONE pill on /reels/, /reel/, /stories/, and dialogs
   - Strictly ONE pill per <article> on feeds — never clamps off-screen videos
*/
(() => {
  "use strict";

  const ic = (name, size) =>
    window.GramiqoIcons ? window.GramiqoIcons.svg(name, size || 14) : "";

  const DEFAULTS = {
    downloadBtn: true,
    showMp3: true,
    videoSearch: true,
    videoScrubber: true,
  };

  let settings = { ...DEFAULTS };
  let root = null;
  const activePills = new Map(); // mediaEl -> { el, type, busy }
  const activeScrubbers = new Map(); // videoEl -> { el, fill, buf, hoverBar, thumb, tip, dragging, ratio, width }
  let lastTargetVideo = null; // sticky target so pills/scrubbers don't vanish mid-scroll
  let lastUrl = location.href;
  let rafId = 0;
  let tickId = 0;
  let dirty = true;
  let positionUntil = 0;
  let repositionOverlays = () => {};

  init().catch(() => {});

  async function init() {
    try {
      const stored = await chrome.storage.sync.get(DEFAULTS);
      settings = { ...DEFAULTS, ...stored };
    } catch {}

    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "sync") return;
        for (const k in changes) {
          if (k in settings) settings[k] = changes[k].newValue;
        }
        rebuildAllPills();
      });
    } catch {}

    ensureRoot();
    bindListeners();
    scheduleSync();
    // Direct-link safety net: IG hydrates late; re-sync several times.
    for (const d of [300, 900, 1800, 3200]) setTimeout(() => { dirty = true; scheduleSync(); }, d);
  }

  function ensureRoot() {
    if (root && root.isConnected) return root;
    root = document.getElementById("gq-overlay-root");
    if (!root) {
      root = document.createElement("div");
      root.id = "gq-overlay-root";
      root.setAttribute("data-gramiqo", "1");
      document.documentElement.appendChild(root);
    }
    return root;
  }

  function bindListeners() {
    const markDirty = () => {
      dirty = true;
      scheduleSync();
    };

    let posRaf = 0;
    let scrollSyncTimer = 0;

    // Follow selected media through scroll-snap animations without re-picking it.
    const positionOverlays = () => {
      try {
        for (const [mediaEl, entry] of activePills) {
          if (!mediaEl.isConnected || !entry.el.isConnected) {
            entry.el.classList.remove("is-visible");
            continue;
          }
          const visible = getClippedRect(mediaEl);
          const rect = mediaEl.getBoundingClientRect();
          const pillW = entry.el.offsetWidth || 120;
          const top = rect.top + (entry.topOffset ?? 12);
          const left = Math.max(rect.left + 10, rect.right - (entry.rightOffset ?? 12) - pillW);
          const fits = visible && left >= visible.left && left + pillW <= visible.right &&
            top >= visible.top && top + entry.el.offsetHeight <= visible.bottom;
          entry.el.classList.toggle("is-visible", Boolean(fits));
          if (!fits) continue;
          entry.el.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
        }
        for (const [mediaEl, sc] of activeScrubbers) {
          if (!mediaEl.isConnected || !sc.el.isConnected) {
            sc.el.classList.remove("is-visible");
            continue;
          }
          const visible = getClippedRect(mediaEl);
          const barW = visible ? Math.max(110, visible.width - 64) : 0;
          const left = visible ? visible.left + 14 : 0;
          const top = visible ? visible.bottom - 22 : 0;
          const fits = visible && left + barW <= visible.right &&
            top >= visible.top && top + sc.el.offsetHeight <= visible.bottom;
          sc.el.classList.toggle("is-visible", Boolean(fits));
          if (!fits) continue;
          sc.el.style.width = `${Math.round(barW)}px`;
          sc.el.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
        }
      } catch {}
    };

    const schedulePosition = (followMs = 0) => {
      positionUntil = Math.max(positionUntil, performance.now() + followMs);
      if (posRaf) return;
      const step = () => {
        posRaf = 0;
        positionOverlays();
        if (!document.hidden && performance.now() < positionUntil &&
            (activePills.size || activeScrubbers.size)) {
          posRaf = requestAnimationFrame(step);
        }
      };
      posRaf = requestAnimationFrame(step);
    };
    repositionOverlays = schedulePosition;

    window.addEventListener(
      "scroll",
      () => {
        schedulePosition(500);
        // Re-pick the active reel only after scrolling settles.
        clearTimeout(scrollSyncTimer);
        scrollSyncTimer = setTimeout(() => {
          dirty = true;
          scheduleSync();
        }, 100);
      },
      { passive: true, capture: true }
    );
    window.addEventListener("resize", () => { markDirty(); schedulePosition(500); }, { passive: true });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) markDirty();
    });
    window.addEventListener("pageshow", () => { dirty = true; scheduleSync(); });
    window.addEventListener("load", () => { dirty = true; scheduleSync(); for (const d of [300, 900, 1800]) setTimeout(() => { dirty = true; scheduleSync(); }, d); });

    const mo = new MutationObserver((mutations) => {
      if (document.hidden) return;
      for (const m of mutations) {
        if (m.target?.closest?.("#gq-overlay-root, #gq-toast, #gq-search-wrap, #gq-search-overlay")) {
          continue;
        }
        dirty = true;
        scheduleSync();
        break;
      }
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });

    setInterval(() => {
      if (document.hidden) return;
      if (!activePills.size && !activeScrubbers.size) {
        dirty = true;
        scheduleSync();
      } else {
        schedulePosition();
      }
    }, 800);

    // SPA route change detection (Instagram is a SPA): reset sticky target and force re-sync.
    setInterval(() => {
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        lastTargetVideo = null;
        // drop pills/scrubbers bound to the previous route's media elements
        for (const [, entry] of activePills) try { entry.el.remove(); } catch {}
        activePills.clear();
        for (const [, sc] of activeScrubbers) try { sc.el.remove(); } catch {}
        activeScrubbers.clear();
        stopScrubberTick();
        dirty = true;
        scheduleSync();
        for (const d of [250, 800, 1600]) setTimeout(() => { dirty = true; scheduleSync(); }, d);
      }
    }, 400);
  }

  function scheduleSync() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      if (!dirty) return;
      dirty = false;
      try {
        syncMediaPills();
        repositionOverlays(250);
      } catch {}
    });
  }

  function rebuildAllPills() {
    for (const [, entry] of activePills) {
      try { entry.el.remove(); } catch {}
    }
    activePills.clear();
    for (const [, sc] of activeScrubbers) {
      try { sc.el.remove(); } catch {}
    }
    activeScrubbers.clear();
    stopScrubberTick();
    dirty = true;
    scheduleSync();
  }

  /* ---------------- Visibility, clipping & strict deduplication ---------------- */

  function isElementHiddenOrBlurred(el) {
    try {
      let cur = el;
      let steps = 0;
      while (cur && cur.nodeType === 1 && steps < 6) {
        const cs = getComputedStyle(cur);
        if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") {
          return true;
        }
        if (parseFloat(cs.opacity || "1") < 0.08) return true;
        if (steps === 0 && cs.filter && cs.filter.includes("blur")) return true;
        cur = cur.parentElement;
        steps++;
      }
      return false;
    } catch {
      return true;
    }
  }

  // Intersect element rect with viewport AND every clipping ancestor (overflow hidden/clip/scroll/auto).
  // Eliminates preloaded next/previous reels and off-screen carousel slides!
  function getClippedRect(el) {
    try {
      const raw = el.getBoundingClientRect();
      if (!raw || raw.width < 140 || raw.height < 120) return null;

      let left = Math.max(0, raw.left);
      let top = Math.max(0, raw.top);
      let right = Math.min(window.innerWidth, raw.right);
      let bottom = Math.min(window.innerHeight, raw.bottom);

      let parent = el.parentElement;
      let depth = 0;
      while (parent && parent !== document.body && parent !== document.documentElement && depth < 40) {
        const cs = getComputedStyle(parent);
        const ovX = cs.overflowX || cs.overflow || "";
        const ovY = cs.overflowY || cs.overflow || "";
        if (/hidden|clip|scroll|auto/.test(ovX) || /hidden|clip|scroll|auto/.test(ovY)) {
          const pr = parent.getBoundingClientRect();
          if (/hidden|clip|scroll|auto/.test(ovX)) {
            left = Math.max(left, pr.left);
            right = Math.min(right, pr.right);
          }
          if (/hidden|clip|scroll|auto/.test(ovY)) {
            top = Math.max(top, pr.top);
            bottom = Math.min(bottom, pr.bottom);
          }
        }
        // A media element inside a feed <article> can never legally render outside its own post card
        if (parent.tagName === "ARTICLE") {
          const ar = parent.getBoundingClientRect();
          left = Math.max(left, ar.left);
          right = Math.min(right, ar.right);
          top = Math.max(top, ar.top);
          bottom = Math.min(bottom, ar.bottom);
        }
        parent = parent.parentElement;
        depth++;
      }

      const width = right - left;
      const height = bottom - top;
      if (width < 120 || height < 100) return null;

      const visArea = width * height;
      const rawArea = raw.width * raw.height;
      // Require at least 15% of the video/photo to actually be visible on screen
      // (lowered so pills/scrubbers survive mid-scroll transitions instead of vanishing).
      if (visArea / rawArea < 0.10) return null;

      return { left, top, right, bottom, width, height, rawTop: raw.top, rawRight: raw.right, visArea };
    } catch {
      return null;
    }
  }

  function getActiveDialog() {
    const dialogs = [...document.querySelectorAll('div[role="dialog"]')].filter((d) => {
      if (d.closest("#gq-search-overlay")) return false;
      try {
        const r = d.getBoundingClientRect();
        return r.width > 240 && r.height > 200 && getComputedStyle(d).visibility !== "hidden";
      } catch {
        return false;
      }
    });
    return dialogs.length ? dialogs[dialogs.length - 1] : null;
  }

  function centerScore(rect) {
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    const midX = (rect.left + rect.right) / 2;
    const midY = (rect.top + rect.bottom) / 2;
    const dist = Math.hypot(midX - cx, midY - cy);
    return rect.visArea - dist * 400;
  }

  function isPointOwnedBy(el, x, y) {
    try {
      const stack = typeof document.elementsFromPoint === "function"
        ? document.elementsFromPoint(x, y)
        : [document.elementFromPoint(x, y)].filter(Boolean);
      const hit = stack.find((node) => !node.closest?.("#gq-layer, #gq-scrubber-layer, #gq-toast"));
      if (!hit) return false;
      if (hit === el || el.contains(hit)) return true;
      // Instagram puts a transparent click/controls overlay directly over the <video>
      // inside the same <article>, dialog, or reel container.
      const common =
        el.closest("article") ||
        el.closest('div[role="dialog"]') ||
        el.parentElement?.parentElement?.parentElement?.parentElement ||
        el.parentElement?.parentElement;
      return Boolean(common && common.contains(hit));
    } catch {
      return false;
    }
  }

  function rectsOverlapSignificantly(a, b) {
    const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const overlap = ox * oy;
    if (overlap <= 0) return false;
    const minArea = Math.min(a.visArea, b.visArea);
    return overlap / minArea > 0.2;
  }

  function collectTargets() {
    // Hide all pills while search slide-over is open
    const searchOv = document.getElementById("gq-search-overlay");
    if (searchOv && searchOv.style.display !== "none") return [];

    const path = location.pathname || "/";
    const isReelView = path.startsWith("/reel") || path.startsWith("/reels");
    const isStoryView = path.includes("/stories/");
    const topDialog = getActiveDialog();
    const singleFocusMode = isReelView || isStoryView || Boolean(topDialog);
    const scopeRoot = topDialog || document;

    const rawCandidates = [];
    const clippedCandidates = [];

    // 1. Collect genuinely visible, unblurred, unclipped <video> elements
    for (const v of scopeRoot.querySelectorAll("video")) {
      if (v.closest("#gq-search-wrap, #gq-search-overlay")) continue;
      if (isElementHiddenOrBlurred(v)) continue;
      const rect = getClippedRect(v);
      if (!rect) continue;
      // Prefer actively playing video on Reels/Stories
      const playBonus = !v.paused && v.readyState >= 2 ? 250000 : 0;
      const entry = {
        el: v,
        type: "video",
        rect,
        score: centerScore(rect) + playBonus,
        container: v.closest("article") || topDialog || null,
      };
      clippedCandidates.push(entry);
      // Hit-test the center of the visible rect so off-slide carousel videos behind sidebars/other slides are rejected
      const midX = (rect.left + rect.right) / 2;
      const midY = (rect.top + rect.bottom) / 2;
      if (isPointOwnedBy(v, midX, midY)) rawCandidates.push(entry);
    }
    // Fallback: if the hit-test rejected everything (common mid-scroll), keep the clipped set
    if (!rawCandidates.length && clippedCandidates.length) {
      rawCandidates.push(...clippedCandidates);
    }

    // Relaxed fallback for direct link loads / late layout: accept any non-hidden video
    // with a usable box even if strict clipping rejected it. Keeps the button from
    // disappearing on fresh navigation to an Instagram URL.
    if (!clippedCandidates.length) {
      for (const v of scopeRoot.querySelectorAll("video")) {
        if (v.closest("#gq-search-wrap, #gq-search-overlay")) continue;
        if (isElementHiddenOrBlurred(v)) continue;
        let raw = null;
        try { raw = v.getBoundingClientRect(); } catch { raw = null; }
        if (!raw || raw.width < 100 || raw.height < 100) continue;
        const left = Math.max(0, raw.left);
        const top = Math.max(0, raw.top);
        const right = Math.min(window.innerWidth, raw.right);
        const bottom = Math.min(window.innerHeight, raw.bottom);
        const width = Math.max(100, (right - left) || raw.width);
        const height = Math.max(100, (bottom - top) || raw.height);
        const rect = { left, top, right: left + width, bottom: top + height, width, height, rawTop: raw.top, rawRight: raw.right, visArea: width * height };
        const playBonus = !v.paused && v.readyState >= 2 ? 250000 : 0;
        const entry = {
          el: v,
          type: "video",
          rect,
          score: centerScore(rect) + playBonus,
          container: v.closest("article") || topDialog || null,
        };
        clippedCandidates.push(entry);
        rawCandidates.push(entry);
      }
    }

    // In single-focus views (/reels/, /reel/, /stories/, or modal dialog):
    // STRICTLY ONE pill for the active centered video (or image if photo modal/story)
    if (singleFocusMode) {
      if (rawCandidates.length) {
        rawCandidates.sort((a, b) => b.score - a.score);
        return [rawCandidates[0]];
      }
      // Fallback: photo-only dialog or image story
      const imgs = [...scopeRoot.querySelectorAll("img")].filter((img) => {
        if (img.closest("#gq-search-wrap, #gq-search-overlay")) return false;
        const s = (img.src || "").toLowerCase();
        if (!s || s.includes("s150x150") || s.includes("emoji") || s.includes("sprite")) return false;
        if (img.naturalWidth < 200 || isElementHiddenOrBlurred(img)) return false;
        return Boolean(getClippedRect(img));
      });
      if (imgs.length) {
        const mapped = imgs
          .map((img) => {
            const rect = getClippedRect(img);
            return rect ? { el: img, type: "image", rect, score: centerScore(rect) } : null;
          })
          .filter(Boolean)
          .sort((a, b) => b.score - a.score);
        if (mapped.length) return [mapped[0]];
      }
      return [];
    }

    // Feed / Profile / Explore mode: strictly AT MOST ONE pill per <article> + no overlapping pills
    const chosen = [];
    const seenContainers = new Set();

    // Pick best video first per container
    rawCandidates.sort((a, b) => b.score - a.score);
    for (const c of rawCandidates) {
      if (c.container && seenContainers.has(c.container)) continue;
      if (chosen.some((x) => rectsOverlapSignificantly(x.rect, c.rect))) continue;
      if (c.container) seenContainers.add(c.container);
      chosen.push(c);
    }

    // Photo-only <article> posts (or mixed carousels currently on a photo slide)
    for (const art of document.querySelectorAll("article")) {
      if (seenContainers.has(art)) continue;
      const imgs = [...art.querySelectorAll("img")].filter((img) => {
        const s = (img.src || "").toLowerCase();
        if (!s || s.includes("s150x150") || s.includes("emoji") || s.includes("sprite")) return false;
        if (img.naturalWidth < 200 || isElementHiddenOrBlurred(img)) return false;
        return Boolean(getClippedRect(img));
      });
      if (!imgs.length) continue;
      const best = imgs
        .map((img) => ({ el: img, type: "image", rect: getClippedRect(img) }))
        .filter((x) => x.rect)
        .sort((a, b) => b.rect.visArea - a.rect.visArea)[0];
      if (!best) continue;
      if (chosen.some((x) => rectsOverlapSignificantly(x.rect, best.rect))) continue;
      seenContainers.add(art);
      chosen.push(best);
    }

    return chosen;
  }

  function findLinkHint(mediaEl) {
    try {
      const scope = mediaEl.closest("article") || mediaEl.closest('div[role="dialog"]');
      if (scope) {
        const a = scope.querySelector('a[href*="/reel/"], a[href*="/p/"]');
        const href = a?.getAttribute("href") || "";
        if (href) return href.startsWith("http") ? href : "https://www.instagram.com" + href;
      }
      let node = mediaEl.parentElement;
      let guard = 0;
      while (node && guard < 10) {
        const codes = new Set();
        for (const a of node.querySelectorAll?.('a[href^="/reel/"]') || []) {
          const m = (a.getAttribute("href") || "").match(/^\/reel\/([A-Za-z0-9_-]+)/);
          if (m) codes.add(m[1]);
        }
        if (codes.size === 1) {
          return "https://www.instagram.com/reel/" + [...codes][0] + "/";
        }
        if (node.tagName === "MAIN") break;
        node = node.parentElement;
        guard++;
      }
    } catch {}
    return location.href;
  }

  function pickBestImgSrc(img) {
    try {
      if (img.srcset) {
        let best = "";
        let bestW = -1;
        for (const part of img.srcset.split(",")) {
          const [u, desc] = part.trim().split(/\s+/);
          if (!u || !u.startsWith("http")) continue;
          const wm = /^(\d+)w$/.exec(desc || "");
          const w = wm ? Number(wm[1]) : 0;
          if (w >= bestW) {
            bestW = w;
            best = u;
          }
        }
        if (best) return best;
      }
    } catch {}
    return img.currentSrc || img.src || "";
  }

  function swallowGestures(el) {
    for (const ev of ["pointerdown", "mousedown", "touchstart"]) {
      el.addEventListener(ev, (e) => e.stopPropagation(), true);
    }
  }

  function createPill(targetEl, type) {
    const pill = document.createElement("div");
    pill.className = "gq-dl-pill";
    swallowGestures(pill);

    if (type === "video") {
      const mp4Btn = document.createElement("button");
      mp4Btn.type = "button";
      mp4Btn.className = "gq-dl-btn gq-dl-mp4";
      mp4Btn.title = "Download full-quality MP4 video";
      mp4Btn.innerHTML = `${ic("download", 13)}<span class="gq-dl-lbl">MP4</span>`;
      mp4Btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        runDownload(targetEl, "mp4", mp4Btn);
      });
      pill.appendChild(mp4Btn);

      if (settings.showMp3) {
        const sep = document.createElement("span");
        sep.className = "gq-dl-sep";
        pill.appendChild(sep);

        const mp3Btn = document.createElement("button");
        mp3Btn.type = "button";
        mp3Btn.className = "gq-dl-btn gq-dl-mp3";
        mp3Btn.title = "Download full-quality 320kbps MP3 audio";
        mp3Btn.innerHTML = `${ic("music", 13)}<span class="gq-dl-lbl">MP3</span>`;
        mp3Btn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          runDownload(targetEl, "mp3", mp3Btn);
        });
        pill.appendChild(mp3Btn);
      }
    } else {
      const imgBtn = document.createElement("button");
      imgBtn.type = "button";
      imgBtn.className = "gq-dl-btn gq-dl-img";
      imgBtn.title = "Download full-resolution photo";
      imgBtn.innerHTML = `${ic("download", 13)}<span class="gq-dl-lbl">Save</span>`;
      imgBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        runDownload(targetEl, "image", imgBtn);
      });
      pill.appendChild(imgBtn);
    }

    ensureRoot().appendChild(pill);
    return pill;
  }

  async function runDownload(mediaEl, mode, btn) {
    const entry = activePills.get(mediaEl);
    if (entry?.busy) return;
    if (entry) entry.busy = true;

    const dl = window.GramiqoDl;
    if (!dl) {
      toast("Reload Instagram tab to finish updating Gramiqo");
      if (entry) entry.busy = false;
      return;
    }

    const origHtml = btn.innerHTML;
    const setBtn = (state, label) => {
      btn.classList.remove("is-loading", "is-done", "is-err");
      if (state === "finding" || state === "saving") {
        btn.classList.add("is-loading");
        btn.innerHTML = `<span class="gq-spin"></span><span class="gq-dl-lbl">${label}</span>`;
      } else if (state === "done") {
        btn.classList.add("is-done");
        btn.innerHTML = `${ic("check", 13)}<span class="gq-dl-lbl">${label}</span>`;
      } else if (state === "error" || state === "fallback") {
        btn.classList.add("is-err");
        btn.innerHTML = `${ic("alert", 13)}<span class="gq-dl-lbl">${label}</span>`;
      }
    };

    const hintLink = findLinkHint(mediaEl);
    let res;
    try {
      if (mode === "mp4") {
        res = await dl.downloadMp4(mediaEl, hintLink, setBtn);
      } else if (mode === "mp3") {
        res = await dl.downloadMp3(mediaEl, hintLink, setBtn);
      } else {
        const code = dl.shortcodeFromUrl(hintLink) || "";
        res = await dl.downloadImage(pickBestImgSrc(mediaEl), code, setBtn);
      }
    } catch {
      res = { ok: false };
      setBtn("error", "Failed");
    }

    if (res?.ok) {
      toast(
        mode === "mp3"
          ? res.ext === "m4a"
            ? "Saved audio (.m4a)"
            : "Saved 320kbps MP3"
          : mode === "mp4"
          ? (res.resolution >= 1080 ? "Saved 1080p MP4" : "Saved full-quality MP4")
          : "Saved full-res photo"
      );
    } else if (res?.protected) {
      toast("Protected stream — opened Gramiqo Web Saver");
    }

    setTimeout(() => {
      try {
        btn.classList.remove("is-loading", "is-done", "is-err");
        btn.innerHTML = origHtml;
      } catch {}
      if (entry) entry.busy = false;
    }, 2200);
  }

  /* ---------------- Ultra-Minimal Clickable & Draggable Video Time Bar ---------------- */

  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const s = Math.floor(sec);
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${rem < 10 ? "0" : ""}${rem}`;
  }

  function ensureScrubberTick() {
    if (tickId || !activeScrubbers.size) return;
    const step = () => {
      tickId = 0;
      if (!activeScrubbers.size || document.hidden) return;
      for (const [videoEl, sc] of activeScrubbers) {
        if (!videoEl.isConnected || !sc.el.isConnected) continue;
        const dur = videoEl.duration;
        if (!Number.isFinite(dur) || dur <= 0) continue;
        if (!sc.dragging) {
          const r = Math.max(0, Math.min(1, (videoEl.currentTime || 0) / dur));
          sc.fill.style.transform = `scaleX(${r})`;
          sc.thumb.style.left = `${(r * 100).toFixed(3)}%`;
        }
        try {
          if (videoEl.buffered && videoEl.buffered.length) {
            const end = videoEl.buffered.end(videoEl.buffered.length - 1);
            const br = Math.max(0, Math.min(1, end / dur));
            sc.buf.style.transform = `scaleX(${br})`;
          }
        } catch {}
      }
      tickId = requestAnimationFrame(step);
    };
    tickId = requestAnimationFrame(step);
  }

  function stopScrubberTick() {
    if (tickId) {
      cancelAnimationFrame(tickId);
      tickId = 0;
    }
  }

  function createScrubber(videoEl) {
    const bar = document.createElement("div");
    bar.className = "gq-scrub";
    bar.setAttribute("role", "slider");
    bar.setAttribute("aria-label", "Video timeline");

    const tip = document.createElement("div");
    tip.className = "gq-scrub-tip";
    tip.textContent = "0:00 / 0:00";

    const rail = document.createElement("div");
    rail.className = "gq-scrub-rail";

    const buf = document.createElement("div");
    buf.className = "gq-scrub-buf";

    const hoverBar = document.createElement("div");
    hoverBar.className = "gq-scrub-hover";

    const fill = document.createElement("div");
    fill.className = "gq-scrub-fill";

    const thumb = document.createElement("div");
    thumb.className = "gq-scrub-thumb";

    rail.append(buf, hoverBar, fill, thumb);
    bar.append(tip, rail);

    const sc = {
      el: bar,
      rail,
      fill,
      buf,
      hoverBar,
      thumb,
      tip,
      dragging: false,
      wasPlaying: false,
    };

    const ratioFromClientX = (clientX) => {
      const r = rail.getBoundingClientRect();
      if (!r.width) return 0;
      return Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    };

    const updateTooltip = (ratio) => {
      const dur = Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : 0;
      const curSec = ratio * dur;
      tip.textContent = dur > 0 ? `${fmtTime(curSec)} / ${fmtTime(dur)}` : fmtTime(curSec);
      const r = rail.getBoundingClientRect();
      const tipW = tip.offsetWidth || 72;
      const px = Math.max(tipW / 2, Math.min(r.width - tipW / 2, ratio * r.width));
      tip.style.left = `${Math.round(px)}px`;
    };

    const seekTo = (ratio) => {
      const dur = videoEl.duration;
      sc.fill.style.transform = `scaleX(${ratio})`;
      sc.thumb.style.left = `${(ratio * 100).toFixed(3)}%`;
      updateTooltip(ratio);
      if (Number.isFinite(dur) && dur > 0) {
        try {
          videoEl.currentTime = ratio * dur;
        } catch {}
      }
    };

    // Swallow clicks so scrubbing NEVER toggles Instagram's play/pause overlay
    for (const ev of ["click", "dblclick", "mousedown", "touchstart"]) {
      bar.addEventListener(
        ev,
        (e) => {
          e.preventDefault();
          e.stopPropagation();
        },
        true
      );
    }

    bar.addEventListener("pointermove", (e) => {
      const ratio = ratioFromClientX(e.clientX);
      sc.hoverBar.style.transform = `scaleX(${ratio})`;
      if (sc.dragging) {
        e.preventDefault();
        e.stopPropagation();
        seekTo(ratio);
      } else {
        updateTooltip(ratio);
      }
    });

    bar.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      e.preventDefault();
      e.stopPropagation();
      sc.dragging = true;
      sc.wasPlaying = !videoEl.paused;
      bar.classList.add("is-dragging");
      try { bar.setPointerCapture(e.pointerId); } catch {}
      seekTo(ratioFromClientX(e.clientX));
    });

    const endDrag = (e) => {
      if (!sc.dragging) return;
      e.preventDefault();
      e.stopPropagation();
      sc.dragging = false;
      bar.classList.remove("is-dragging");
      try { bar.releasePointerCapture(e.pointerId); } catch {}
      if (sc.wasPlaying && videoEl.paused) {
        try { videoEl.play().catch(() => {}); } catch {}
      }
    };

    bar.addEventListener("pointerup", endDrag);
    bar.addEventListener("pointercancel", endDrag);
    bar.addEventListener("lostpointercapture", endDrag);
    window.addEventListener("pointerup", endDrag);

    ensureRoot().appendChild(bar);
    return sc;
  }

  function syncMediaPills() {
    if (!settings.downloadBtn && !settings.videoScrubber) {
      if (activePills.size || activeScrubbers.size) rebuildAllPills();
      return;
    }

    ensureRoot();
    let targets = collectTargets();
    // Sticky fallback: if nothing qualified (common mid-scroll), keep the last
    // active video's UI alive instead of making everything disappear.
    if (!targets.length && lastTargetVideo && lastTargetVideo.isConnected) {
      const r = getClippedRect(lastTargetVideo);
      if (r) {
        targets = [{ el: lastTargetVideo, type: "video", rect: r, score: 0, container: lastTargetVideo.closest("article") || null }];
      }
    }
    if (targets.length && targets[0].type === "video") lastTargetVideo = targets[0].el;
    const alivePills = new Set();
    const aliveScrubbers = new Set();
    const isStory = /\/stories\//.test(location.pathname);

    for (const { el, type, rect } of targets) {
      // 1. Top-right 1-click MP4 / MP3 download pill
      if (settings.downloadBtn) {
        const padTop = isStory ? 62 : 12;
        const padRight = 12;

        alivePills.add(el);
        let entry = activePills.get(el);
        if (!entry || !entry.el.isConnected || entry.type !== type) {
          if (entry) try { entry.el.remove(); } catch {}
          const pill = createPill(el, type);
          entry = { el: pill, type, busy: false, topOffset: padTop, rightOffset: padRight };
          activePills.set(el, entry);
        } else {
          entry.topOffset = padTop;
          entry.rightOffset = padRight;
        }

        // Follow the reel's real box, not the clipped detection rect, so the
        // pill stays glued to the same reel during scroll.
        const raw = el.getBoundingClientRect();
        const pillW = entry.el.offsetWidth || (type === "video" && settings.showMp3 ? 132 : 76);
        const top = raw.top + padTop;
        const left = Math.max((raw.left ?? rect.left) + 10, (raw.right ?? rect.right) - padRight - pillW);

        entry.el.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
      }

      // 2. Bottom hairline clickable & draggable video scrubber (Reels, Feed videos, Explore modals)
      if (settings.videoScrubber && type === "video" && !isStory && rect.width >= 200) {
        if (el.duration !== Infinity) {
          aliveScrubbers.add(el);
          let sc = activeScrubbers.get(el);
          if (!sc || !sc.el.isConnected) {
            if (sc) try { sc.el.remove(); } catch {}
            sc = createScrubber(el);
            activeScrubbers.set(el, sc);
          }

          // Start at the media edge; the follower keeps the bar inside the
          // visible video and clears Instagram's bottom-right mute control.
          const raw = el.getBoundingClientRect();
          const barW = Math.max(110, (raw.width || rect.width) - 64);
          const barLeft = (raw.left ?? rect.left) + 14;
          const barTop = (raw.bottom ?? rect.bottom) - 22;

          sc.el.style.width = `${Math.round(barW)}px`;
          sc.el.style.transform = `translate3d(${Math.round(barLeft)}px, ${Math.round(barTop)}px, 0)`;
        }
      }
    }

    for (const [el, entry] of activePills) {
      if (!alivePills.has(el) && !entry.busy) {
        try { entry.el.remove(); } catch {}
        activePills.delete(el);
      }
    }

    for (const [el, sc] of activeScrubbers) {
      if (!aliveScrubbers.has(el) && !sc.dragging) {
        try { sc.el.remove(); } catch {}
        activeScrubbers.delete(el);
      }
    }

    if (activeScrubbers.size) ensureScrubberTick();
    else stopScrubberTick();
  }

  /* ---------------- Minimal toast ---------------- */

  let toastTimer = null;
  function toast(msg) {
    try {
      let el = document.getElementById("gq-toast");
      if (!el) {
        el = document.createElement("div");
        el.id = "gq-toast";
        document.documentElement.appendChild(el);
      }
      el.textContent = String(msg);
      el.classList.add("show");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
    } catch {}
  }

  window.GramiqoToast = toast;
})();
