/* Gramiqo v2.1.0 — search.js
   Full-Width Mobile-Style Live Video Search for Instagram Desktop.
   - Open, unboxed 5-column × multi-row video grid (zero card trap, zero inner scrollbar)
   - Automatically adapts to 3 columns inside Instagram's narrow left Search drawer
   - 7-source parallel live streaming engine with Instagram's real session headers
     (x-ig-www-claim, x-asbd-id, x-fb-lsd captured via page-tap.js):
       1. Live IG Search response tap (via page-tap.js MAIN world)
       2. Instant DOM account scraper (reads accounts IG renders right above the grid)
       3. Authenticated account Reels & feeds (/api/v1/clips/user + /api/v1/feed/user/{u}/username + web_profile_info)
       4. Keyword & Reels SERP (/api/v1/fbsearch/web/top_serp + reels_serp + /explore/search/keyword/)
       5. Hashtag video feeds (tags/web_info + tags/{tag}/sections + /explore/tags/{tag}/)
       6. Blended search (web/search/topsearch + fbsearch/topsearch_flat)
       7. Topic Reels (/popular/{slug}/)
   - Live muted hover video preview + instant 1-click OG-1080p MP4 & 320kbps MP3 downloads
   - Hard 5.5s settle guarantee — NEVER stuck on loading skeletons!
*/
(() => {
  "use strict";

  const ic = (name, size) =>
    window.GramiqoIcons ? window.GramiqoIcons.svg(name, size || 14) : "";

  const APP_ID = "936619743392459";
  const FETCH_TIMEOUT = 3500;
  const MAX_SEARCH_MS = 4500;
  const CACHE_TTL = 5 * 60 * 1000;
  const INITIAL_VISIBLE = 25; // 5 rows × 5 columns on desktop

  const RESERVED_PATHS = new Set([
    "explore", "reels", "reel", "p", "tv", "stories", "direct", "accounts",
    "popular", "about", "legal", "developer", "developers", "emails", "privacy",
    "terms", "session", "challenge", "live", "audio", "locations", "tags",
    "directory", "lite", "api", "graphql", "web", "static", "help", "press",
    "jobs", "blog", "safety", "meta", "verified", "create", "notifications",
  ]);

  let enabled = true;
  let showMp3 = true;
  let activeTab = "videos"; // videos | accounts | tags
  let lastQuery = "";
  let lastData = emptyData();
  let visibleCap = INITIAL_VISIBLE;
  let isSearching = false;
  let isLoadingMore = false;
  let debounce = null;
  let enhanceTimer = null;
  let settleTimer = null;
  let aborter = null;
  let searchSeq = 0;
  let boundInputs = new WeakSet();
  let igHeadersCache = {
    "x-ig-app-id": APP_ID,
    "x-asbd-id": "129477",
    "x-ig-www-claim": "0",
  };
  let lastTapSearch = { users: [], hashtags: [], videos: [], at: 0 };
  let activeSearchCtx = null;
  let hoverPreviewTimer = null;

  const cache = new Map();

  function emptyData() {
    return {
      videos: [],
      users: [],
      hashtags: [],
      popSlug: null,
      serpNextMaxId: "",
      serpRankToken: "",
      extraAccounts: [],
      extraTags: [],
    };
  }

  init().catch(() => {});

  async function init() {
    try {
      const s = await chrome.storage.sync.get({ videoSearch: true, showMp3: true });
      enabled = s.videoSearch !== false;
      showMp3 = s.showMp3 !== false;
    } catch {}

    try {
      chrome.storage.onChanged.addListener((c, area) => {
        if (area !== "sync") return;
        if (c.videoSearch) {
          enabled = c.videoSearch.newValue !== false;
          if (!enabled) cleanup();
          else queueEnhance(0);
        }
        if (c.showMp3) {
          showMp3 = c.showMp3.newValue !== false;
          render(true);
        }
      });
    } catch {}

    if (!enabled) return;

    bindMainWorldBridge();
    bindDelegatedActions();
    bindGlobalKeys();
    refreshIgHeaders().catch(() => {});

    new MutationObserver((mutations) => {
      if (document.hidden || !enabled) return;
      for (const m of mutations) {
        if (m.target?.closest?.("#gq-search-wrap, #gq-overlay-root, #gq-toast")) {
          continue;
        }
        const nodes = [...(m.addedNodes || []), ...(m.removedNodes || [])];
        if (!nodes.length) continue;
        const relevant = nodes.some(
          (n) =>
            n.nodeType === 1 &&
            (n.matches?.('div[role="dialog"], aside, input, main') ||
              n.querySelector?.('input[placeholder], input[aria-label], input[type="search"]'))
        );
        if (relevant) {
          queueEnhance(140);
          return;
        }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });

    // Watch for React controlled input changes (e.g. clicking × clear button or navigation)
    setInterval(() => {
      if (document.hidden || !enabled) return;
      const inp = findSearchInput();
      if (!inp) {
        document.getElementById("gq-search-wrap")?.remove();
        return;
      }
      if (!document.getElementById("gq-search-wrap")?.isConnected) {
        enhanceNativeSearch();
      }
      const val = (inp.value || "").trim();
      if (val !== lastQuery) {
        triggerLiveInput(val);
      }
    }, 400);

    window.addEventListener("resize", () => queueEnhance(180), { passive: true });
    queueEnhance(220);
  }

  function cleanup() {
    try { aborter?.abort(); } catch {}
    clearTimeout(settleTimer);
    document.getElementById("gq-search-wrap")?.remove();
    boundInputs = new WeakSet();
  }

  function queueEnhance(delay = 140) {
    clearTimeout(enhanceTimer);
    enhanceTimer = setTimeout(() => {
      try { enhanceNativeSearch(); } catch {}
    }, delay);
  }

  /* ---------------- Bridge to MAIN-world page-tap.js ---------------- */

  const pendingMainFetches = new Map();

  function bindMainWorldBridge() {
    window.addEventListener("message", (ev) => {
      if (ev.source !== window) return;
      const msg = ev.data;
      if (!msg || msg.source !== "gramiqo-main") return;

      if (msg.type === "MAIN_FETCH_RES" && msg.reqId) {
        const entry = pendingMainFetches.get(msg.reqId);
        if (entry) {
          pendingMainFetches.delete(msg.reqId);
          entry.resolve(msg);
        }
        return;
      }

      if (msg.type === "SEARCH_TAP" && msg.data) {
        lastTapSearch = msg.data;
        if (activeSearchCtx && Date.now() - activeSearchCtx.startedAt < 12000) {
          activeSearchCtx.ingestTapData(msg.data);
        }
      }
    });
  }

  function mainWorldFetch(url, signal, opts = {}) {
    const timeoutMs = opts.timeout || FETCH_TIMEOUT;
    return new Promise((resolve) => {
      if (signal?.aborted) {
        resolve({ ok: false, status: 0, text: "" });
        return;
      }
      const reqId = "mf_" + Math.random().toString(36).slice(2) + "_" + Date.now();
      let done = false;
      const finish = (res) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        pendingMainFetches.delete(reqId);
        signal?.removeEventListener?.("abort", onAbort);
        resolve(res);
      };
      const onAbort = () => finish({ ok: false, status: 0, text: "" });
      signal?.addEventListener?.("abort", onAbort, { once: true });
      const timer = setTimeout(() => finish({ ok: false, status: 0, text: "" }), timeoutMs + 300);

      pendingMainFetches.set(reqId, { resolve: finish });
      window.postMessage(
        {
          source: "gramiqo-cs",
          type: "MAIN_FETCH",
          reqId,
          url,
          method: opts.method || "GET",
          body: opts.body ? String(opts.body) : "",
          asHtml: Boolean(opts.asHtml),
          timeout: timeoutMs,
        },
        "*"
      );
    });
  }

  function refreshIgHeaders() {
    return new Promise((resolve) => {
      const reqId = "h_" + Math.random().toString(36).slice(2);
      let done = false;
      const onMsg = (ev) => {
        if (ev.source !== window) return;
        const msg = ev.data;
        if (msg?.source === "gramiqo-main" && msg.type === "IG_HEADERS_RES" && msg.reqId === reqId) {
          done = true;
          window.removeEventListener("message", onMsg);
          if (msg.headers && typeof msg.headers === "object") {
            igHeadersCache = { ...igHeadersCache, ...msg.headers };
          }
          resolve(igHeadersCache);
        }
      };
      window.addEventListener("message", onMsg);
      window.postMessage({ source: "gramiqo-cs", type: "GET_IG_HEADERS", reqId }, "*");
      setTimeout(() => {
        if (!done) {
          window.removeEventListener("message", onMsg);
          resolve(igHeadersCache);
        }
      }, 250);
    });
  }

  function seedPageTapMedia(videos) {
    try {
      const items = (videos || [])
        .filter((v) => v?.code && (v.videoUrl || v.dashManifest))
        .map((v) => ({
          code: v.code,
          pk: v.pk || "",
          videoUrl: v.videoUrl || "",
          width: v.width || 720,
          dashManifest: v.dashManifest || "",
        }));
      if (items.length) {
        window.postMessage({ source: "gramiqo-cs", type: "SEED_MEDIA", items }, "*");
      }
    } catch {}
  }

  /* ---------------- Detect IG Theme (Light vs Dark) ---------------- */

  function isInstagramLightTheme() {
    try {
      const bg = getComputedStyle(document.body).backgroundColor || "";
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) {
        const lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
        return lum > 150;
      }
    } catch {}
    return false;
  }

  /* ---------------- Locate Search Input & Open Full-Canvas Anchor ---------------- */

  function findSearchInput() {
    try {
      const all = [...document.querySelectorAll('input[type="text"], input[type="search"], input:not([type])')];
      const candidates = all
        .filter((i) => {
          if (i.closest("#gq-search-wrap")) return false;
          if (i.offsetParent === null) return false;
          const r = i.getBoundingClientRect();
          return r.width > 120 && r.height > 14 && r.top >= 0 && r.top < 260;
        })
        .map((i) => {
          const label = (
            (i.getAttribute("aria-label") || "") +
            " " +
            (i.placeholder || "") +
            " " +
            (i.getAttribute("name") || "")
          ).toLowerCase();
          const inDrawer = i.closest('div[role="dialog"], aside, form[role="search"]') ? 3 : 0;
          const isSearch = label.includes("search") ? 5 : 0;
          const isType = (i.getAttribute("type") || "").toLowerCase() === "search" ? 2 : 0;
          return { i, score: inDrawer + isSearch + isType };
        })
        .filter((x) => x.score >= 5)
        .sort((a, b) => b.score - a.score);
      return candidates[0]?.i || null;
    } catch {
      return null;
    }
  }

  function findCompactInputRow(input) {
    let anchor = input;
    let cur = input.parentElement;
    let depth = 0;
    while (cur && cur !== document.body && cur !== document.documentElement && depth < 9) {
      const r = cur.getBoundingClientRect();
      const hasResultLinks = Boolean(cur.querySelector('a[href^="/"]'));
      if (r.height > 92 || hasResultLinks || r.width > window.innerWidth * 0.85) break;
      anchor = cur;
      cur = cur.parentElement;
      depth++;
    }
    const parent = anchor.parentElement;
    if (parent && parent !== document.body && parent !== document.documentElement) {
      try {
        const pr = parent.getBoundingClientRect();
        const cs = getComputedStyle(parent);
        const hasLinks = Boolean(parent.querySelector('a[href^="/"]'));
        if (
          cs.display.includes("flex") &&
          !cs.flexDirection.startsWith("column") &&
          pr.height <= 92 &&
          pr.width <= window.innerWidth * 0.85 &&
          !hasLinks
        ) {
          anchor = parent;
        }
      } catch {}
    }
    return anchor;
  }

  // Find the open wide canvas mount point on full Search pages (NO narrow 520px card trap!)
  // or the clean drawer mount point inside Instagram's narrow left Search drawer.
  function findMountTarget(input) {
    const drawerEl = input.closest('div[role="dialog"], aside');
    const isDrawer = Boolean(drawerEl && drawerEl.getBoundingClientRect().width < 600);

    if (isDrawer) {
      return { anchor: findCompactInputRow(input), mode: "drawer" };
    }

    // Full desktop Search page: climb out of Instagram's narrow ~520px centered search column
    // (including any single-child centering flex-row wrapper!) so the 5-column video grid
    // spans freely across the full desktop canvas without clipping!
    let cur = input.parentElement;
    let narrowCol = null;
    let depth = 0;

    while (cur && cur !== document.body && cur !== document.documentElement && depth < 16) {
      const r = cur.getBoundingClientRect();
      const parent = cur.parentElement;
      if (parent && parent !== document.body && parent !== document.documentElement) {
        const pr = parent.getBoundingClientRect();
        let pFlexRow = false;
        try {
          const pcs = getComputedStyle(parent);
          pFlexRow = pcs.display.includes("flex") && !pcs.flexDirection.startsWith("column");
        } catch {}

        const isSingleChildCenteringRow = pFlexRow && parent.children.length === 1;

        if (r.width <= 760 && pr.width >= 840 && !pFlexRow) {
          narrowCol = cur;
        }
        if (parent.tagName === "MAIN" || (pFlexRow && !isSingleChildCenteringRow)) {
          // If parent is a wide vertical <main>, `cur` is the exact block to mount after!
          if (parent.tagName === "MAIN" && pr.width >= 840 && !pFlexRow) {
            narrowCol = cur;
          }
          break;
        }
      }
      cur = cur.parentElement;
      depth++;
    }

    if (narrowCol && narrowCol.parentElement) {
      return { anchor: narrowCol, mode: "full" };
    }

    // Fallback: if <main> is wide and stacks vertically, mount after the child of <main> holding `input`
    const main = input.closest("main");
    if (main && main.getBoundingClientRect().width >= 840) {
      let child = input;
      while (child && child.parentElement !== main) child = child.parentElement;
      if (child && child.parentElement === main) {
        try {
          const mcs = getComputedStyle(main);
          const mRow = mcs.display.includes("flex") && !mcs.flexDirection.startsWith("column");
          if (!mRow) return { anchor: child, mode: "full" };
        } catch {}
      }
    }

    // Last fallback: mount after compact input row with viewport breakout sizing
    return { anchor: findCompactInputRow(input), mode: "full-breakout" };
  }

  function enhanceNativeSearch() {
    if (!enabled) return;
    const input = findSearchInput();
    if (!input) {
      document.getElementById("gq-search-wrap")?.remove();
      return;
    }

    if (!boundInputs.has(input)) {
      boundInputs.add(input);
      input.addEventListener("input", onInputEvent);
      input.addEventListener("keyup", onInputEvent);
      input.addEventListener("keydown", onKeyDown);
      const val = (input.value || "").trim();
      if (val && val !== lastQuery) triggerLiveInput(val, true);
    }

    const { anchor, mode } = findMountTarget(input);
    if (!anchor || !anchor.parentElement) return;

    let wrap = document.getElementById("gq-search-wrap");
    if (!wrap || !wrap.isConnected) {
      wrap = document.createElement("div");
      wrap.id = "gq-search-wrap";
      anchor.after(wrap);
    } else if (wrap.previousElementSibling !== anchor) {
      anchor.after(wrap);
    }

    wrap.classList.toggle("is-drawer", mode === "drawer");
    wrap.classList.toggle("is-full", mode !== "drawer");
    wrap.classList.toggle("is-breakout", mode === "full-breakout");
    wrap.classList.toggle("is-light", isInstagramLightTheme());

    if (mode === "full-breakout") {
      // Calculate available canvas width without touching Instagram's left nav rail
      const nav = document.querySelector('nav, div[role="navigation"]');
      const navRight = nav ? Math.min(nav.getBoundingClientRect().right, 260) : 76;
      const avail = Math.max(320, Math.min(1220, window.innerWidth - navRight - 56));
      wrap.style.setProperty("--gq-breakout-w", Math.round(avail) + "px");
    } else {
      wrap.style.removeProperty("--gq-breakout-w");
    }

    if (!wrap.querySelector(".gq-search-bar")) {
      wrap.appendChild(buildHeaderBar());
    }
    if (!wrap.querySelector(".gq-results")) {
      const box = document.createElement("div");
      box.className = "gq-results";
      wrap.appendChild(box);
    }

    syncTabs();
    render(false);
  }

  function buildHeaderBar() {
    const bar = document.createElement("div");
    bar.className = "gq-search-bar";

    const tabs = document.createElement("div");
    tabs.className = "gq-tabs";
    tabs.setAttribute("role", "tablist");

    for (const [id, label] of [
      ["videos", "Reels & Videos"],
      ["accounts", "Accounts"],
      ["tags", "Tags"],
    ]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "gq-tab";
      b.dataset.tab = id;
      b.setAttribute("role", "tab");
      b.textContent = label;
      b.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        activeTab = id;
        syncTabs();
        render(true);
      });
      tabs.appendChild(b);
    }
    bar.appendChild(tabs);

    const right = document.createElement("div");
    right.className = "gq-bar-right";

    const status = document.createElement("span");
    status.className = "gq-live-status";
    right.appendChild(status);

    const openLink = document.createElement("a");
    openLink.className = "gq-open-ig";
    openLink.href = "#";
    openLink.innerHTML = `Explore on IG ${ic("external", 11)}`;
    right.appendChild(openLink);

    bar.appendChild(right);
    return bar;
  }

  function syncTabs() {
    const vc = (lastData.videos || []).length;
    const uc = (lastData.users || []).length;
    const tc = (lastData.hashtags || []).length;

    document.querySelectorAll(".gq-tab").forEach((b) => {
      const id = b.dataset.tab;
      const active = id === activeTab;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", active ? "true" : "false");
      if (id === "videos") b.textContent = lastQuery && vc ? `Reels & Videos (${vc})` : "Reels & Videos";
      else if (id === "accounts") b.textContent = lastQuery && uc ? `Accounts (${uc})` : "Accounts";
      else if (id === "tags") b.textContent = lastQuery && tc ? `Tags (${tc})` : "Tags";
    });

    document.querySelectorAll(".gq-live-status").forEach((el) => {
      if (isSearching) {
        el.innerHTML = `<span class="gq-pulse"></span>Searching…`;
      } else if (lastQuery && vc) {
        el.textContent = `${vc} video${vc === 1 ? "" : "s"}`;
      } else {
        el.textContent = "";
      }
    });

    const openHref = lastQuery
      ? `/explore/search/keyword/?q=${encodeURIComponent(lastQuery)}`
      : "#";
    document.querySelectorAll(".gq-open-ig").forEach((a) => {
      a.href = openHref;
      a.style.display = lastQuery ? "" : "none";
    });
  }

  function onInputEvent(e) {
    const val = (e.target.value || "").trim();
    triggerLiveInput(val, false);
  }

  function triggerLiveInput(val, immediate = false) {
    clearTimeout(debounce);
    if (!val || val.length < 2) {
      lastQuery = val;
      isSearching = false;
      isLoadingMore = false;
      clearTimeout(settleTimer);
      try { aborter?.abort(); } catch {}
      activeSearchCtx = null;
      lastData = emptyData();
      visibleCap = INITIAL_VISIBLE;
      syncTabs();
      render(true);
      return;
    }
    if (val === lastQuery && !immediate) return;
    lastQuery = val;
    visibleCap = INITIAL_VISIBLE;
    if (immediate) {
      runLiveSearch(val);
      return;
    }
    isSearching = true;
    syncTabs();
    if (!lastData.videos.length) renderSkeleton();
    debounce = setTimeout(() => runLiveSearch(val), 180);
  }

  function onKeyDown(e) {
    if (e.key === "Enter" && (e.target.value || "").trim()) {
      e.preventDefault();
      e.stopPropagation();
      clearTimeout(debounce);
      const val = e.target.value.trim();
      lastQuery = val;
      visibleCap = INITIAL_VISIBLE;
      runLiveSearch(val);
    }
  }

  /* ---------------- Global / shortcut ---------------- */

  function bindGlobalKeys() {
    document.addEventListener("keydown", (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      const typing = t?.matches?.("input, textarea, select, [contenteditable], [role='textbox']");
      if (e.key === "/" && !typing) {
        e.preventDefault();
        const existing = findSearchInput();
        if (existing) {
          existing.focus();
          return;
        }
        const navSvg = document.querySelector('nav svg[aria-label="Search"], svg[aria-label="Search"]');
        const navBtn = navSvg?.closest("a, div[role='link'], div[role='button'], button");
        if (navBtn && navBtn.offsetParent !== null) {
          navBtn.click();
          setTimeout(() => findSearchInput()?.focus(), 220);
        }
      }
    });
  }

  /* ---------------- Delegated Clicks + Live Hover Video Preview ---------------- */

  function stopHoverPreview(card) {
    clearTimeout(hoverPreviewTimer);
    if (!card) return;
    const vid = card.querySelector("video.gq-vcard-preview");
    if (vid) {
      try { vid.pause(); vid.removeAttribute("src"); vid.load(); } catch {}
      vid.remove();
    }
    card.classList.remove("is-previewing");
  }

  function bindDelegatedActions() {
    // 1-click MP4 / MP3 downloads + Load More + Retry
    document.addEventListener("click", (e) => {
      const dlBtn = e.target.closest?.("[data-gq-dl]");
      if (dlBtn) {
        e.preventDefault();
        e.stopPropagation();
        const fmt = dlBtn.dataset.gqDl;
        const code = dlBtn.dataset.gqCode;
        const dl = window.GramiqoDl;
        if (!dl || !code || dlBtn.dataset.busy === "1") return;
        dlBtn.dataset.busy = "1";
        const orig = dlBtn.textContent;
        dlBtn.textContent = "…";
        const url = dl.pageUrlForShortcode(code);
        const fn = fmt === "mp3" ? dl.downloadMp3(null, url) : dl.downloadMp4(null, url);
        fn.then((r) => {
          dlBtn.textContent = r?.ok ? "✓" : "!";
          if (r?.ok) {
            window.GramiqoToast?.(
              fmt === "mp3"
                ? "Saved 320kbps MP3"
                : r.resolution >= 1080
                ? "Saved 1080p MP4"
                : "Saved full-quality MP4"
            );
          }
          setTimeout(() => {
            dlBtn.textContent = orig;
            dlBtn.dataset.busy = "";
          }, 1800);
        });
        return;
      }

      const moreBtn = e.target.closest?.("[data-gq-more]");
      if (moreBtn) {
        e.preventDefault();
        e.stopPropagation();
        loadMoreVideos();
        return;
      }

      const retryBtn = e.target.closest?.("[data-gq-retry]");
      if (retryBtn && lastQuery) {
        e.preventDefault();
        e.stopPropagation();
        cache.delete(lastQuery.toLowerCase());
        runLiveSearch(lastQuery);
      }
    });

    // Live muted hover video preview on search tiles
    document.addEventListener("pointerenter", (e) => {
      const card = e.target.closest?.(".gq-vcard");
      if (!card) return;
      const vurl = card.dataset.gqVurl;
      if (!vurl) return;
      clearTimeout(hoverPreviewTimer);
      hoverPreviewTimer = setTimeout(() => {
        if (!card.isConnected || !card.matches(":hover")) return;
        if (card.querySelector("video.gq-vcard-preview")) return;
        const v = document.createElement("video");
        v.className = "gq-vcard-preview";
        v.src = vurl;
        v.muted = true;
        v.loop = true;
        v.playsInline = true;
        v.autoplay = true;
        v.preload = "auto";
        v.setAttribute("referrerpolicy", "no-referrer");
        v.addEventListener("playing", () => card.classList.add("is-previewing"), { once: true });
        v.addEventListener("error", () => v.remove(), { once: true });
        card.prepend(v);
        v.play().catch(() => v.remove());
      }, 220);
    }, true);

    document.addEventListener("pointerleave", (e) => {
      const card = e.target.closest?.(".gq-vcard");
      if (card) stopHoverPreview(card);
    }, true);

    // Gracefully hide any card whose thumbnail fails to load (no broken image squares)
    document.addEventListener("error", (e) => {
      const img = e.target;
      if (img?.tagName === "IMG" && img.closest?.(".gq-vcard")) {
        const card = img.closest(".gq-vcard");
        if (card) card.style.display = "none";
      }
    }, true);
  }

  /* ---------------- Authenticated Instagram API Helpers ---------------- */

  function getCsrf() {
    const m = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
    return m ? m[1] : "";
  }

  function apiHeaders(isForm = false) {
    let claim = igHeadersCache["x-ig-www-claim"] || "0";
    try {
      const sc = sessionStorage.getItem("www-claim-v2");
      if (sc && sc !== "0") claim = sc;
    } catch {}

    const h = {
      "x-ig-app-id": igHeadersCache["x-ig-app-id"] || APP_ID,
      "x-asbd-id": igHeadersCache["x-asbd-id"] || "129477",
      "x-ig-www-claim": claim,
      "x-requested-with": "XMLHttpRequest",
      "x-csrftoken": getCsrf(),
    };
    if (igHeadersCache["x-instagram-ajax"]) h["x-instagram-ajax"] = igHeadersCache["x-instagram-ajax"];
    if (igHeadersCache["x-fb-lsd"]) h["x-fb-lsd"] = igHeadersCache["x-fb-lsd"];
    if (isForm) h["Content-Type"] = "application/x-www-form-urlencoded";
    return h;
  }

  const lastDiag = { accounts: 0, taps: 0, statuses: {} };

  async function fetchJson(url, signal, opts = {}) {
    const tag = (url.match(/\/api\/v1\/([^?]+)/) || [])[1] || "api";
    const r = await mainWorldFetch(url, signal, {
      method: opts.method || "GET",
      body: opts.body ? (opts.body instanceof URLSearchParams ? opts.body.toString() : String(opts.body)) : "",
      asHtml: false,
      timeout: opts.timeout || FETCH_TIMEOUT,
    });
    lastDiag.statuses[tag] = r?.status || 0;
    if (r?.ok && r.text) {
      return JSON.parse(r.text);
    }
    // Lightweight GET-only fallback in isolated world if MAIN world bridge didn't respond
    if ((!opts.method || opts.method === "GET") && r?.status === 0 && !signal?.aborted) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), opts.timeout || FETCH_TIMEOUT);
      try {
        const res = await fetch(url, {
          credentials: "include",
          headers: {
            "x-ig-app-id": APP_ID,
            "x-requested-with": "XMLHttpRequest",
            "x-csrftoken": getCsrf(),
          },
          signal: ctrl.signal,
        });
        lastDiag.statuses[tag] = res.status;
        if (res.ok) return await res.json();
      } finally {
        clearTimeout(timer);
      }
    }
    throw new Error("HTTP " + (r?.status || 0));
  }

  async function fetchHtml(url, signal, timeout = FETCH_TIMEOUT) {
    const r = await mainWorldFetch(url, signal, {
      method: "GET",
      asHtml: true,
      timeout,
    });
    if (r?.ok && r.text) return r.text;
    throw new Error("HTTP " + (r?.status || 0));
  }

  function cleanThumb(u) {
    u = String(u || "").replace(/\\\//g, "/").replace(/\\u0026/gi, "&").replace(/&amp;/g, "&").trim();
    if (!/^https?:\/\//.test(u)) return "";
    if (!/cdninstagram\.com|fbcdn\.net/i.test(u)) return "";
    if (/profile_pic|s150x150|sprite|emoji/i.test(u)) return "";
    return u;
  }

  function cleanVideoUrl(u) {
    try {
      let s = String(u || "").replace(/\\\//g, "/").replace(/\\u0026/gi, "&").replace(/&amp;/g, "&").trim();
      if (!/^https?:\/\//.test(s)) return "";
      const p = new URL(s);
      p.searchParams.delete("bytestart");
      p.searchParams.delete("byteend");
      return p.toString();
    } catch {
      return "";
    }
  }

  /* ---------------- Universal Video Extractor (JSON + SSR HTML) ---------------- */

  function extractVideosFromJson(root, cap = 24, sourceRank = 2) {
    const out = [];
    const seen = new Set();
    if (!root || typeof root !== "object") return out;

    const stack = [root];
    const visited = new WeakSet();
    let steps = 0;

    while (stack.length && out.length < cap && steps < 6000) {
      steps++;
      const cur = stack.pop();
      if (!cur || typeof cur !== "object" || visited.has(cur)) continue;
      visited.add(cur);

      if (Array.isArray(cur)) {
        for (let i = cur.length - 1; i >= 0; i--) {
          if (cur[i] && typeof cur[i] === "object") stack.push(cur[i]);
        }
        continue;
      }

      const code = cur.code || cur.shortcode;
      if (typeof code === "string" && code.length >= 5 && !seen.has(code)) {
        const carouselVideo = Array.isArray(cur.carousel_media)
          ? cur.carousel_media.find((cm) => cm && (cm.media_type === 2 || cm.video_versions?.length || cm.is_video))
          : null;
        const vNode = carouselVideo || cur;
        const isVideo =
          Boolean(carouselVideo) ||
          cur.media_type === 2 ||
          Boolean(cur.video_versions?.length) ||
          Boolean(cur.is_video) ||
          Boolean(cur.video_url) ||
          Boolean(cur.video_dash_manifest) ||
          /clip|reel|igtv/i.test(String(cur.product_type || ""));

        if (isVideo) {
          let thumb = "";
          const cands = vNode.image_versions2?.candidates || cur.image_versions2?.candidates;
          if (Array.isArray(cands)) {
            for (const c of cands) {
              const t = cleanThumb(c?.url);
              if (t) { thumb = t; break; }
            }
          }
          if (!thumb) {
            thumb = cleanThumb(
              vNode.image_versions2?.additional_candidates?.first_frame?.url ||
                vNode.image_versions2?.additional_candidates?.igtv_first_frame?.url ||
                vNode.display_url ||
                cur.display_url ||
                cur.thumbnail_src ||
                cur.thumbnail_url ||
                ""
            );
          }
          if (thumb) {
            seen.add(code);
            let bestProg = "";
            let bestW = 0;
            if (Array.isArray(vNode.video_versions)) {
              for (const vv of vNode.video_versions) {
                const u = cleanVideoUrl(vv?.url);
                const w = Number(vv?.width) || 0;
                if (u && (!bestProg || w >= bestW)) {
                  bestProg = u;
                  bestW = w;
                }
              }
            }
            if (!bestProg && typeof vNode.video_url === "string") {
              bestProg = cleanVideoUrl(vNode.video_url);
              bestW = 720;
            }
            const dm =
              typeof vNode.video_dash_manifest === "string"
                ? vNode.video_dash_manifest
                : typeof vNode.dash_info?.video_dash_manifest === "string"
                ? vNode.dash_info.video_dash_manifest
                : "";
            out.push({
              code,
              pk: String(cur.pk || cur.id || "").split("_")[0],
              thumb,
              videoUrl: bestProg,
              width: bestW,
              dashManifest: dm,
              link: `/reel/${encodeURIComponent(code)}/`,
              views: Number(cur.play_count || cur.view_count || cur.video_view_count || 0),
              likes: Number(cur.like_count || cur.edge_liked_by?.count || 0),
              duration: Number(vNode.video_duration || cur.video_duration || 0),
              author: cur.user?.username || cur.owner?.username || "",
              rank: sourceRank,
            });
          }
        }
      }

      let keys;
      try { keys = Object.keys(cur); } catch { continue; }
      for (let i = 0; i < keys.length; i++) {
        const v = cur[keys[i]];
        if (v && typeof v === "object") stack.push(v);
      }
    }
    return out;
  }

  function extractVideosFromHtml(html, cap = 20, sourceRank = 3) {
    const out = [];
    const seen = new Set();
    if (!html || html.length < 1000) return out;

    // 1. Parse embedded JSON script payloads when possible (gives rich metadata + videoUrl)
    try {
      const scriptRe = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi;
      let sm;
      let count = 0;
      while ((sm = scriptRe.exec(html)) && out.length < cap && count < 40) {
        count++;
        const raw = sm[1];
        if (!raw || raw.length < 100) continue;
        if (
          raw.indexOf("video_versions") < 0 &&
          raw.indexOf("media_type") < 0 &&
          raw.indexOf("is_video") < 0 &&
          raw.indexOf("shortcode") < 0
        ) {
          continue;
        }
        try {
          const parsed = JSON.parse(raw);
          for (const v of extractVideosFromJson(parsed, cap - out.length, sourceRank)) {
            if (!seen.has(v.code)) {
              seen.add(v.code);
              out.push(v);
            }
          }
        } catch {}
      }
    } catch {}

    if (out.length >= cap) return out;

    // 2. Regex sweep fallback for shortcode/code + nearby thumbnail URL
    const re = /"(?:shortcode|code)"\s*:\s*"([A-Za-z0-9_-]{5,18})"/g;
    let m;
    let guard = 0;
    while ((m = re.exec(html)) && out.length < cap && guard < 180) {
      guard++;
      const code = m[1];
      if (seen.has(code)) continue;
      const win = html.slice(Math.max(0, m.index - 600), m.index + 3000);
      const looksVideo =
        /"media_type"\s*:\s*2\b/.test(win) ||
        /"is_video"\s*:\s*true\b/.test(win) ||
        /"video_versions"\s*:/.test(win) ||
        /"product_type"\s*:\s*"clips"/.test(win) ||
        /"play_count"\s*:/.test(win);
      if (!looksVideo) continue;

      const t =
        win.match(/"(?:thumbnail_src|display_url|thumbnail_url)"\s*:\s*"([^"]{20,2000})"/) ||
        win.match(/"image_versions2"[\s\S]{0,450}?"url"\s*:\s*"([^"]{20,2000})"/);
      const thumb = t ? cleanThumb(t[1]) : "";
      if (!thumb) continue;

      seen.add(code);
      const views = win.match(/"(?:play_count|video_view_count|view_count)"\s*:\s*(\d{1,12})/);
      const author = win.match(/"username"\s*:\s*"([A-Za-z0-9._]{2,30})"/);
      out.push({
        code,
        pk: "",
        thumb,
        videoUrl: "",
        width: 0,
        link: `/reel/${encodeURIComponent(code)}/`,
        views: views ? Number(views[1]) || 0 : 0,
        likes: 0,
        duration: 0,
        author: author ? author[1] : "",
        rank: sourceRank,
      });
    }
    return out;
  }

  /* ---------------- Live DOM Native Account Scraper (0ms, ALWAYS works!) ---------------- */

  function scrapeNativeSearchAccounts() {
    const out = [];
    const seen = new Set();
    try {
      const input = findSearchInput();
      if (!input) return out;
      const ir = input.getBoundingClientRect();
      const drawer = input.closest('div[role="dialog"], aside');
      const scope = drawer || document.body;

      const pushUser = (uname, fullName, verified) => {
        if (!uname) return;
        const low = uname.toLowerCase();
        if (RESERVED_PATHS.has(low) || seen.has(low)) return;
        if (!/^[a-z0-9._]{2,30}$/i.test(uname) || !/[a-z]/i.test(uname)) return;
        seen.add(low);
        out.push({
          pk: "",
          username: uname,
          full_name: fullName || "",
          is_verified: Boolean(verified),
          is_private: false,
        });
      };

      // 1. Standard <a> account links (handles both /user/ and /user/?query=...)
      const links = scope.querySelectorAll('a[href]');
      for (const a of links) {
        if (a.closest("#gq-search-wrap, nav, footer")) continue;
        const r = a.getBoundingClientRect();
        if (r.width < 40 || r.height < 18) continue;
        if (r.top < ir.top - 10 || r.top > window.innerHeight) continue;
        if (!drawer && r.left < 92) continue;
        let pathname = "";
        try {
          const parsed = new URL(a.href, location.origin);
          if (parsed.origin !== location.origin) continue;
          pathname = parsed.pathname;
        } catch {
          continue;
        }
        const m = pathname.match(/^\/([A-Za-z0-9._]{2,30})\/?$/);
        if (!m) continue;
        const textLines = (a.innerText || "").split("\n").map((s) => s.trim()).filter(Boolean);
        pushUser(m[1], textLines[1] || "", a.querySelector('svg[aria-label="Verified"]'));
        if (out.length >= 10) return out;
      }

      // 2. Non-<a> React button/link rows rendered right under the search bar
      if (!out.length) {
        const rows = scope.querySelectorAll('div[role="button"], div[role="link"]');
        for (const el of rows) {
          if (el.closest("#gq-search-wrap, nav, footer")) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 120 || r.height < 36 || r.height > 90) continue;
          if (r.top < ir.bottom - 4 || r.top > ir.bottom + 540) continue;
          if (!drawer && r.left < 92) continue;
          if (!el.querySelector("img")) continue; // account rows have an avatar <img>
          const lines = (el.innerText || "").split("\n").map((s) => s.trim()).filter(Boolean);
          const candidate = lines[0]?.replace(/\s+Verified$/i, "").trim() || "";
          pushUser(candidate, lines[1] || "", el.querySelector('svg[aria-label="Verified"]'));
          if (out.length >= 10) break;
        }
      }
    } catch {}
    return out;
  }

  /* ---------------- 7 Live Video Fetchers (All Fast & Parallel) ---------------- */

  // Source 1: Keyword & Reels SERP (returns direct keyword-matched Reels + pagination cursor!)
  async function fetchTopSerp(q, signal, maxId = "", rankToken = "") {
    try {
      const rt = rankToken || (Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2));
      const params = new URLSearchParams({
        enable_metadata: "true",
        query: q,
        search_surface: "web_top_search",
        rank_token: rt,
        timezone_offset: String(-new Date().getTimezoneOffset() * 60),
      });
      if (maxId) params.set("next_max_id", maxId);
      const j = await fetchJson(
        `https://www.instagram.com/api/v1/fbsearch/web/top_serp/?${params}`,
        signal
      );
      return {
        videos: extractVideosFromJson(j, 25, 1),
        nextMaxId: String(j?.media_grid?.next_max_id || j?.next_max_id || ""),
        rankToken: String(j?.media_grid?.rank_token || j?.rank_token || rt),
      };
    } catch {
      return { videos: [], nextMaxId: "", rankToken: "" };
    }
  }

  async function fetchReelsSerp(q, signal) {
    try {
      const params = new URLSearchParams({
        query: q,
        search_surface: "clips_search_page",
        rank_token: Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2),
        timezone_offset: String(-new Date().getTimezoneOffset() * 60),
      });
      const j = await fetchJson(
        `https://www.instagram.com/api/v1/fbsearch/web/reels_serp/?${params}`,
        signal
      );
      return extractVideosFromJson(j, 20, 1);
    } catch {
      return [];
    }
  }

  // Source 2: Instagram /explore/search/keyword/?q=... SSR page
  async function fetchKeywordPage(q, signal) {
    try {
      const html = await fetchHtml(
        `https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(q)}`,
        signal
      );
      return extractVideosFromHtml(html, 20, 1);
    } catch {
      return [];
    }
  }

  // Source 3: Account Reels by numeric userId (POST clips/user)
  async function fetchUserClips(userId, signal, count = 10) {
    if (!userId || !/^\d+$/.test(String(userId))) return [];
    try {
      const body = new URLSearchParams({
        target_user_id: String(userId),
        page_size: String(count),
        include_feed_video: "true",
      });
      const j = await fetchJson("https://www.instagram.com/api/v1/clips/user/", signal, {
        method: "POST",
        body,
      });
      return extractVideosFromJson(j, count, 2);
    } catch {
      return [];
    }
  }

  // Source 4: Account Feed & Reels directly by @username (NO numeric pk required!)
  // Tries feed/user -> clips/user (using returned user pk) -> web_profile_info -> /{u}/reels/ SSR HTML!
  async function fetchUserFeedByUsername(username, signal, count = 12) {
    const u = String(username || "").trim();
    if (!u) return [];
    const found = [];
    const seen = new Set();
    const add = (list) => {
      for (const v of list || []) {
        if (v?.code && !seen.has(v.code)) {
          seen.add(v.code);
          found.push(v);
        }
      }
    };

    let discoveredPk = "";
    try {
      const j = await fetchJson(
        `https://www.instagram.com/api/v1/feed/user/${encodeURIComponent(u)}/username/?count=${count}`,
        signal
      );
      discoveredPk = String(j?.user?.pk || j?.user?.id || j?.items?.[0]?.user?.pk || "").split("_")[0];
      add(extractVideosFromJson(j, count, 2));
    } catch {}

    // If we learned the user's numeric pk and still want pure Reels, call clips/user!
    if (found.length < 4 && discoveredPk && /^\d+$/.test(discoveredPk) && !signal?.aborted) {
      add(await fetchUserClips(discoveredPk, signal, count));
    }

    if (found.length < 3 && !signal?.aborted) {
      try {
        const j2 = await fetchJson(
          `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(u)}`,
          signal
        );
        add(extractVideosFromJson(j2, count, 2));
        const uid = String(j2?.data?.user?.id || "").split("_")[0];
        if (found.length < 3 && uid && /^\d+$/.test(uid) && !signal?.aborted) {
          add(await fetchUserClips(uid, signal, count));
        }
      } catch {}
    }

    // Final unstoppable fallback: user's authenticated /{username}/reels/ page SSR HTML
    if (!found.length && !signal?.aborted) {
      try {
        const html = await fetchHtml(`https://www.instagram.com/${encodeURIComponent(u)}/reels/`, signal);
        add(extractVideosFromHtml(html, count, 2));
      } catch {}
    }

    return found;
  }

  // Source 5: Hashtag videos (all 3 tag endpoints fired IN PARALLEL, never sequential!)
  function fetchTagVideosParallel(tagName, signal, onChunk) {
    const tag = String(tagName || "").toLowerCase().replace(/[^a-z0-9_]/g, "");
    if (!tag || tag.length < 2) return Promise.resolve();

    const p1 = fetchJson(
      `https://www.instagram.com/api/v1/tags/web_info/?tag_name=${encodeURIComponent(tag)}`,
      signal
    )
      .then((j) => onChunk(extractVideosFromJson(j, 15, 2)))
      .catch(() => {});

    const p2 = fetchJson(
      `https://www.instagram.com/api/v1/tags/${encodeURIComponent(tag)}/sections/`,
      signal,
      { method: "POST", body: new URLSearchParams({ tab: "top", surface: "grid" }) }
    )
      .then((j) => onChunk(extractVideosFromJson(j, 15, 2)))
      .catch(() => {});

    const p3 = fetchHtml(
      `https://www.instagram.com/explore/tags/${encodeURIComponent(tag)}/`,
      signal
    )
      .then((html) => onChunk(extractVideosFromHtml(html, 15, 2)))
      .catch(() => {});

    return Promise.allSettled([p1, p2, p3]);
  }

  // Source 6: Blended topsearch + topsearch_flat (parallel)
  async function fetchBlendedSearch(q, signal) {
    const rt = Math.random().toString(36).slice(2);
    const enc = encodeURIComponent(q);
    const [r1, r2] = await Promise.allSettled([
      fetchJson(
        `https://www.instagram.com/api/v1/web/search/topsearch/?context=blended&query=${enc}&rank_token=${rt}&include_reel=true`,
        signal
      ),
      fetchJson(
        `https://www.instagram.com/api/v1/fbsearch/topsearch_flat/?context=blended&query=${enc}&rank_token=${rt}&include_reel=true`,
        signal
      ),
    ]);

    const users = [];
    const hashtags = [];
    const seenU = new Set();
    const seenH = new Set();

    for (const r of [r1, r2]) {
      if (r.status !== "fulfilled" || !r.value) continue;
      const d = r.value;
      const uList = Array.isArray(d.users) ? d.users : [];
      for (const item of uList) {
        const u = item?.user || item;
        if (!u?.username) continue;
        const low = u.username.toLowerCase();
        if (seenU.has(low)) continue;
        seenU.add(low);
        users.push({
          pk: String(u.pk || u.id || "").split("_")[0],
          username: u.username,
          full_name: u.full_name || "",
          is_verified: Boolean(u.is_verified),
          is_private: Boolean(u.is_private),
        });
      }
      const hList = Array.isArray(d.hashtags) ? d.hashtags : [];
      for (const item of hList) {
        const h = item?.hashtag || item;
        if (!h?.name) continue;
        const low = h.name.toLowerCase();
        if (seenH.has(low)) continue;
        seenH.add(low);
        hashtags.push({
          name: h.name,
          media_count: Number(h.media_count || 0),
        });
      }
    }
    return { users, hashtags };
  }

  // Source 7: Instagram /popular/<slug>/ topic Reels
  async function fetchPopularVideos(q, signal) {
    const slug = String(q || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .trim()
      .replace(/\s+/g, "-");
    if (!slug || slug.length < 2) return { items: [], slug: null };
    try {
      const html = await fetchHtml(`https://www.instagram.com/popular/${encodeURIComponent(slug)}/`, signal);
      const items = extractVideosFromHtml(html, 18, 3);
      return { items, slug: items.length ? slug : null };
    } catch {
      return { items: [], slug: null };
    }
  }

  /* ---------------- Master Progressive Streaming Search ---------------- */

  async function runLiveSearch(q) {
    const seq = ++searchSeq;
    clearTimeout(settleTimer);
    try { aborter?.abort(); } catch {}
    aborter = new AbortController();
    const { signal } = aborter;

    const cacheKey = q.toLowerCase();
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.at < CACHE_TTL && hit.data.videos.length > 0) {
      lastData = { ...hit.data, videos: [...hit.data.videos] };
      isSearching = false;
      syncTabs();
      render(true);
      return;
    }

    isSearching = true;
    isLoadingMore = false;
    syncTabs();

    const state = emptyData();
    const seenVideoCodes = new Set();
    const seenUsers = new Set();
    const seenTags = new Set();
    const fetchedUserKeys = new Set();
    const fetchedTagKeys = new Set();

    const mergeUsers = (list) => {
      if (seq !== searchSeq || signal.aborted) return [];
      const fresh = [];
      for (const u of list || []) {
        if (!u?.username) continue;
        const low = u.username.toLowerCase();
        if (seenUsers.has(low)) continue;
        seenUsers.add(low);
        state.users.push(u);
        fresh.push(u);
      }
      if (fresh.length) {
        lastData = { ...state, videos: [...state.videos], users: [...state.users], hashtags: [...state.hashtags] };
        syncTabs();
        if (activeTab === "accounts") render(true);
      }
      return fresh;
    };

    const mergeTags = (list) => {
      if (seq !== searchSeq || signal.aborted) return [];
      const fresh = [];
      for (const h of list || []) {
        if (!h?.name) continue;
        const low = h.name.toLowerCase();
        if (seenTags.has(low)) continue;
        seenTags.add(low);
        state.hashtags.push(h);
        fresh.push(h);
      }
      if (fresh.length) {
        lastData = { ...state, videos: [...state.videos], users: [...state.users], hashtags: [...state.hashtags] };
        syncTabs();
        if (activeTab === "tags") render(true);
      }
      return fresh;
    };

    const mergeVideos = (list) => {
      if (seq !== searchSeq || signal.aborted) return;
      const added = [];
      for (const v of list || []) {
        if (!v?.code || !v?.thumb || seenVideoCodes.has(v.code)) continue;
        seenVideoCodes.add(v.code);
        state.videos.push(v);
        added.push(v);
      }
      if (added.length) {
        seedPageTapMedia(added);
        lastData = { ...state, videos: [...state.videos], users: [...state.users], hashtags: [...state.hashtags] };
        syncTabs();
        if (activeTab === "videos") appendOrRenderVideos(added);
      }
    };

    const fanOutAccountVideos = (accounts, maxToFetch = 5) => {
      const tasks = [];
      let count = 0;
      for (const u of accounts || []) {
        if (count >= maxToFetch) break;
        if (!u || u.is_private) continue;
        const key = (u.username || u.pk || "").toLowerCase();
        if (!key || fetchedUserKeys.has(key)) continue;
        fetchedUserKeys.add(key);
        count++;
        if (u.pk && /^\d+$/.test(String(u.pk))) {
          tasks.push(
            fetchUserClips(u.pk, signal, 10)
              .then((vids) => {
                if (vids.length) {
                  mergeVideos(vids);
                } else if (u.username) {
                  return fetchUserFeedByUsername(u.username, signal, 10).then(mergeVideos);
                }
              })
              .catch(() => {})
          );
        } else if (u.username) {
          tasks.push(fetchUserFeedByUsername(u.username, signal, 10).then(mergeVideos).catch(() => {}));
        }
      }
      return Promise.allSettled(tasks);
    };

    const fanOutTagVideos = (tags, maxTags = 2) => {
      const tasks = [];
      let count = 0;
      for (const h of tags || []) {
        if (count >= maxTags) break;
        const t = String(h?.name || h || "").toLowerCase().replace(/[^a-z0-9_]/g, "");
        if (!t || t.length < 2 || fetchedTagKeys.has(t)) continue;
        fetchedTagKeys.add(t);
        count++;
        tasks.push(fetchTagVideosParallel(t, signal, mergeVideos));
      }
      return Promise.allSettled(tasks);
    };

    // Context so live MAIN-world SEARCH_TAP events stream straight into this active query!
    activeSearchCtx = {
      startedAt: Date.now(),
      ingestTapData(data) {
        if (seq !== searchSeq || signal.aborted || !data) return;
        if (data.videos?.length) mergeVideos(data.videos);
        const newUsers = mergeUsers(data.users);
        const newTags = mergeTags(data.hashtags);
        if (newUsers.length && state.videos.length < 30) {
          fanOutAccountVideos(newUsers, 4);
        }
        if (newTags.length && state.videos.length < 25) {
          fanOutTagVideos(newTags, 1);
        }
      },
    };

    // Hard 5.5s settle guarantee — NEVER stuck on "Searching…" / skeletons!
    settleTimer = setTimeout(() => {
      if (seq !== searchSeq) return;
      isSearching = false;
      syncTabs();
      if (!state.videos.length) render(true);
    }, MAX_SEARCH_MS);

    // 0. Immediately ingest any recent page-tap search results (< 1.5s old) + DOM accounts
    if (Date.now() - lastTapSearch.at < 1500) {
      activeSearchCtx.ingestTapData(lastTapSearch);
    }

    const domAccountsNow = mergeUsers(scrapeNativeSearchAccounts());
    const directTag = q.toLowerCase().replace(/[^a-z0-9_]/g, "");
    if (directTag.length >= 2) fetchedTagKeys.add(directTag);

    // Fire ALL primary video sources concurrently!
    const pTopSerp = fetchTopSerp(q, signal)
      .then((res) => {
        if (seq !== searchSeq || signal.aborted) return;
        state.serpNextMaxId = res.nextMaxId;
        state.serpRankToken = res.rankToken;
        mergeVideos(res.videos);
      })
      .catch(() => {});

    const pReelsSerp = fetchReelsSerp(q, signal).then(mergeVideos).catch(() => {});
    const pKeywordPage = fetchKeywordPage(q, signal).then(mergeVideos).catch(() => {});
    const pDirectTag = directTag.length >= 2
      ? fetchTagVideosParallel(directTag, signal, mergeVideos)
      : Promise.resolve();
    const pDomAccounts = fanOutAccountVideos(domAccountsNow, 5);

    const pBlended = fetchBlendedSearch(q, signal)
      .then(async ({ users, hashtags }) => {
        if (seq !== searchSeq || signal.aborted) return;
        const freshUsers = mergeUsers(users);
        const freshTags = mergeTags(hashtags);
        state.extraAccounts = state.users.slice(5);
        state.extraTags = state.hashtags.slice(2);
        await Promise.allSettled([
          fanOutAccountVideos(freshUsers, 5),
          fanOutTagVideos(freshTags, 2),
        ]);
      })
      .catch(() => {});

    const pPopular = fetchPopularVideos(q, signal)
      .then((res) => {
        if (seq !== searchSeq || signal.aborted) return;
        if (res.slug) state.popSlug = res.slug;
        mergeVideos(res.items);
      })
      .catch(() => {});

    // Sweep DOM again at +420ms and +1050ms to catch accounts IG just finished rendering!
    const domSweep = async (delayMs) => {
      await new Promise((r) => setTimeout(r, delayMs));
      if (seq !== searchSeq || signal.aborted) return;
      const lateAccounts = mergeUsers(scrapeNativeSearchAccounts());
      if (lateAccounts.length) {
        await fanOutAccountVideos(lateAccounts, 5);
      }
    };

    // Related tag expansion if < 10 videos after 1.7s
    const pExpand = (async () => {
      await new Promise((r) => setTimeout(r, 1700));
      if (seq !== searchSeq || signal.aborted) return;
      if (state.videos.length < 10 && directTag.length >= 3) {
        await Promise.allSettled([
          fetchTagVideosParallel(directTag + "reels", signal, mergeVideos),
          fetchTagVideosParallel(directTag + "edit", signal, mergeVideos),
        ]);
      }
    })();

    await Promise.allSettled([
      pTopSerp,
      pReelsSerp,
      pKeywordPage,
      pDirectTag,
      pDomAccounts,
      pBlended,
      pPopular,
      domSweep(420),
      domSweep(1050),
      pExpand,
    ]);

    if (seq !== searchSeq || signal.aborted) return;
    clearTimeout(settleTimer);
    isSearching = false;
    lastData = { ...state, videos: [...state.videos], users: [...state.users], hashtags: [...state.hashtags] };
    if (state.videos.length || state.users.length) {
      cache.set(cacheKey, { at: Date.now(), data: lastData });
      if (cache.size > 30) cache.delete(cache.keys().next().value);
    }
    syncTabs();
    render(true);
  }

  /* ---------------- Load More Pagination ---------------- */

  async function loadMoreVideos() {
    if (isLoadingMore || !lastQuery) return;
    isLoadingMore = true;
    visibleCap += 25;

    const btn = document.querySelector("[data-gq-more]");
    if (btn) btn.textContent = "Loading more…";

    // If we already have buffered videos beyond old cap, reveal them immediately
    const seen = new Set(lastData.videos.map((v) => v.code));
    const added = [];
    const appendNew = (list) => {
      for (const v of list || []) {
        if (!v?.code || !v?.thumb || seen.has(v.code)) continue;
        seen.add(v.code);
        lastData.videos.push(v);
        added.push(v);
      }
    };

    const sig = aborter?.signal;
    const tasks = [];

    if (lastData.serpNextMaxId) {
      tasks.push(
        fetchTopSerp(lastQuery, sig, lastData.serpNextMaxId, lastData.serpRankToken).then((res) => {
          lastData.serpNextMaxId = res.nextMaxId;
          appendNew(res.videos);
        })
      );
    }

    const nextAccounts = (lastData.extraAccounts || []).splice(0, 4);
    for (const u of nextAccounts) {
      if (!u || u.is_private) continue;
      if (u.pk && /^\d+$/.test(String(u.pk))) {
        tasks.push(fetchUserClips(u.pk, sig, 10).then(appendNew).catch(() => {}));
      } else if (u.username) {
        tasks.push(fetchUserFeedByUsername(u.username, sig, 10).then(appendNew).catch(() => {}));
      }
    }

    const nextTag = (lastData.extraTags || []).shift();
    if (nextTag?.name) {
      tasks.push(fetchTagVideosParallel(nextTag.name, sig, appendNew));
    } else if (!tasks.length) {
      const base = lastQuery.toLowerCase().replace(/[^a-z0-9_]/g, "");
      if (base.length >= 2) {
        tasks.push(fetchTagVideosParallel(base + "clips", sig, appendNew));
        tasks.push(fetchTagVideosParallel(base + "edits", sig, appendNew));
      }
    }

    await Promise.allSettled(tasks);
    if (added.length) seedPageTapMedia(added);
    isLoadingMore = false;
    syncTabs();
    render(true);
  }

  /* ---------------- Smooth Rendering (Zero Flicker!) ---------------- */

  function skeletonCount() {
    const wrap = document.getElementById("gq-search-wrap");
    return wrap?.classList.contains("is-drawer") ? 6 : 10;
  }

  function renderSkeleton() {
    const wrap = document.getElementById("gq-search-wrap");
    if (wrap) wrap.classList.add("has-query");
    const html = `<div class="gq-vgrid">${'<div class="gq-vsk"></div>'.repeat(skeletonCount())}</div>`;
    document.querySelectorAll(".gq-results").forEach((box) => {
      if (box.isConnected) box.innerHTML = html;
    });
  }

  function buildVideoCardHtml(v) {
    const count = fmtCount(v.views || v.likes);
    const dur = fmtDuration(v.duration);
    const author = v.author ? "@" + v.author : "";
    return `
      <a class="gq-vcard" href="${v.link}" data-gq-code="${escAttr(v.code)}" ${v.videoUrl ? `data-gq-vurl="${escAttr(v.videoUrl)}"` : ""} title="${escAttr(author || lastQuery)}">
        <img src="${escAttr(v.thumb)}" referrerpolicy="no-referrer" loading="lazy" alt="" />
        <span class="gq-vcard-shade"></span>
        ${dur ? `<span class="gq-vcard-dur">${dur}</span>` : ""}
        <span class="gq-vcard-dl">
          <button type="button" data-gq-dl="mp4" data-gq-code="${escAttr(v.code)}" title="Download 1080p MP4">MP4</button>
          ${showMp3 ? `<button type="button" data-gq-dl="mp3" data-gq-code="${escAttr(v.code)}" title="Download 320kbps MP3">MP3</button>` : ""}
        </span>
        <span class="gq-vcard-foot">
          <span class="gq-vcard-meta">${ic("play", 10)}<span>${count || "Reel"}</span></span>
          ${author ? `<span class="gq-vcard-author">${esc(author)}</span>` : ""}
        </span>
      </a>`;
  }

  // Append newly arrived cards into existing .gq-vgrid without wiping live thumbnails/hover previews
  function appendOrRenderVideos(newItems) {
    const wrap = document.getElementById("gq-search-wrap");
    if (wrap) wrap.classList.add("has-query");
    const boxes = [...document.querySelectorAll(".gq-results")].filter((b) => b.isConnected);
    if (!boxes.length) return;

    for (const box of boxes) {
      const grid = box.querySelector(".gq-vgrid");
      const hasSkeletons = Boolean(box.querySelector(".gq-vsk"));
      if (!grid || hasSkeletons) {
        render(true);
        return;
      }
      const currentCount = grid.querySelectorAll(".gq-vcard").length;
      if (currentCount >= visibleCap) continue;
      const room = visibleCap - currentCount;
      const slice = newItems.slice(0, room);
      const frag = document.createElement("template");
      frag.innerHTML = slice.map(buildVideoCardHtml).join("");
      grid.appendChild(frag.content);
    }
  }

  function render(force = false) {
    const wrap = document.getElementById("gq-search-wrap");
    const boxes = [...document.querySelectorAll(".gq-results")].filter((b) => b.isConnected);
    if (!boxes.length) return;

    // Stay completely invisible when input is empty so IG's native Recent list stays clean
    if (!lastQuery || lastQuery.length < 2) {
      if (wrap) wrap.classList.remove("has-query");
      boxes.forEach((b) => { b.innerHTML = ""; });
      return;
    }

    if (wrap) wrap.classList.add("has-query");
    if (!force && activeTab === "videos" && boxes[0].querySelector(".gq-vcard") && lastData.videos.length) {
      return;
    }

    let html = "";
    const videos = lastData.videos || [];
    const users = lastData.users || [];
    const tags = lastData.hashtags || [];
    const slug = lastData.popSlug || lastQuery.toLowerCase().replace(/[^a-z0-9\s]/g, "").trim().replace(/\s+/g, "-");
    const kwHref = `/explore/search/keyword/?q=${encodeURIComponent(lastQuery)}`;
    const tagSlug = lastQuery.toLowerCase().replace(/[^a-z0-9_]/g, "");
    const tagHref = `/explore/tags/${encodeURIComponent(tagSlug || lastQuery)}/`;
    const popHref = `/popular/${encodeURIComponent(slug || lastQuery)}/`;

    if (activeTab === "videos") {
      if (videos.length) {
        const shown = videos.slice(0, visibleCap);
        const canLoadMore =
          videos.length > visibleCap ||
          Boolean(lastData.serpNextMaxId) ||
          (lastData.extraAccounts?.length || 0) > 0 ||
          (lastData.extraTags?.length || 0) > 0 ||
          shown.length < 25;

        html = `
          <div class="gq-vgrid">${shown.map(buildVideoCardHtml).join("")}</div>
          <div class="gq-grid-foot">
            ${canLoadMore ? `<button type="button" class="gq-more-btn" data-gq-more="1">${isLoadingMore ? "Loading…" : "Load more videos"}</button>` : ""}
            <a class="gq-ig-link" href="${kwHref}">All results on Instagram ${ic("external", 12)}</a>
          </div>`;
      } else if (isSearching) {
        html = `<div class="gq-vgrid">${'<div class="gq-vsk"></div>'.repeat(skeletonCount())}</div>`;
      } else {
        html = `
          <div class="gq-fallback-bar">
            <div class="gq-fallback-copy">
              <span class="gq-fallback-t1">No instant clips returned for “${esc(lastQuery)}”</span>
              <span class="gq-fallback-t2">Instagram may be rate-limiting search or this topic has no public Reels yet.</span>
            </div>
            <div class="gq-fallback-actions">
              <button type="button" class="gq-more-btn" data-gq-retry="1">Retry</button>
              <a class="gq-more-btn" href="${kwHref}">Keyword Search ${ic("external", 11)}</a>
              <a class="gq-more-btn" href="${tagHref}">#${esc(tagSlug || lastQuery)}</a>
              <a class="gq-more-btn" href="${popHref}">Popular Reels</a>
            </div>
          </div>`;
      }
    } else if (activeTab === "accounts") {
      html = users.length
        ? `<div class="gq-list-grid">${renderAccounts(users)}</div>`
        : `<div class="gq-empty">${isSearching ? "Searching accounts…" : `No accounts found for “${esc(lastQuery)}”`}</div>`;
    } else if (activeTab === "tags") {
      html = tags.length
        ? `<div class="gq-list-grid">${renderTags(tags)}</div>`
        : `<div class="gq-empty">${isSearching ? "Searching tags…" : `No hashtags found for “${esc(lastQuery)}”`}</div>`;
    }

    boxes.forEach((b) => { b.innerHTML = html; });
  }

  function renderAccounts(users) {
    return users
      .map((u) => {
        const name = u.username || "";
        if (!name) return "";
        return `
          <a class="gq-row" href="/${encodeURIComponent(name)}/">
            <span class="gq-av">${esc(name.charAt(0).toUpperCase())}</span>
            <span class="gq-row-txt">
              <span class="gq-row-t1">${esc(name)}${u.is_verified ? `<span class="gq-ver">${ic("check", 12)}</span>` : ""}</span>
              <span class="gq-row-t2">${esc(u.full_name || "")}</span>
            </span>
          </a>`;
      })
      .join("");
  }

  function renderTags(tags) {
    return tags
      .map((t) => {
        const name = t.name || "";
        if (!name) return "";
        return `
          <a class="gq-row" href="/explore/tags/${encodeURIComponent(name)}/">
            <span class="gq-av">${ic("hash", 15)}</span>
            <span class="gq-row-txt">
              <span class="gq-row-t1">#${esc(name)}</span>
              <span class="gq-row-t2">${Number(t.media_count || 0) ? Number(t.media_count).toLocaleString() + " posts" : "Hashtag feed"}</span>
            </span>
          </a>`;
      })
      .join("");
  }

  function fmtCount(n) {
    n = Number(n || 0);
    if (!n) return "";
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
    return String(n);
  }

  function fmtDuration(sec) {
    sec = Math.round(Number(sec || 0));
    if (!sec || sec < 1) return "";
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  }

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function escAttr(s) {
    return String(s ?? "").replace(/"/g, "&quot;");
  }
})();
