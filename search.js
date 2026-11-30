/* Gramiqo v3.4.1 — search.js
   Real Instagram Keyword Video Search (zero legacy /api/v1/ guessing, zero stuck skeletons!).
   How it works:
     1. Captures Instagram's OWN live Keyword Explore GraphQL query (`doc_id` + `variables`
        template) via MAIN-world page-tap.js the moment /explore/search/keyword/?q=... runs.
     2. Replays Instagram's EXACT GraphQL query live as you type in any Instagram Search bar,
        streaming real Reels & videos in ~250ms into an open 5-column × multi-row grid.
     3. On /explore/search/keyword/?q=... itself, upgrades the page with a live 5-column
        Reels & Videos grid + top live search bar + 1-click 1080p MP4 / 320k MP3 buttons.
     4. Dynamically clears Instagram's left sidebar rail so the grid NEVER overlaps icons.
*/
(() => {
  "use strict";

  const ic = (name, size) =>
    window.GramiqoIcons ? window.GramiqoIcons.svg(name, size || 14) : "";

  const CACHE_TTL = 5 * 60 * 1000;
  const INITIAL_VISIBLE = 25; // 5 rows × 5 columns

  let enabled = true;
  let showMp3 = true;
  let hasKwTemplate = false;
  let lastQuery = "";
  let videos = [];
  let nextCursor = "";
  let visibleCap = INITIAL_VISIBLE;
  let isSearching = false;
  let isLoadingMore = false;
  let showIgNativeGrid = false;
  let debounce = null;
  let enhanceTimer = null;
  let searchSeq = 0;
  let hoverPreviewTimer = null;
  let boundInputs = new WeakSet();
  let lastUrl = location.href;

  const pendingReplays = new Map();
  const cache = new Map();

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
    await checkTemplateStatus();

    new MutationObserver((mutations) => {
      if (document.hidden || !enabled) return;
      for (const m of mutations) {
        if (m.target?.closest?.("#gq-search-wrap, #gq-overlay-root, #gq-toast")) continue;
        const nodes = [...(m.addedNodes || []), ...(m.removedNodes || [])];
        if (!nodes.length) continue;
        const relevant = nodes.some(
          (n) =>
            n.nodeType === 1 &&
            (n.matches?.('div[role="dialog"], aside, input, main, article, a') ||
              n.querySelector?.('input[placeholder], input[aria-label], input[type="search"]'))
        );
        if (relevant) {
          queueEnhance(160);
          return;
        }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });

    // Poll cleanly for SPA route changes & React controlled input value resets
    setInterval(() => {
      if (document.hidden || !enabled) return;
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        onRouteChange();
      }
      if (isKeywordPage()) {
        if (!document.getElementById("gq-search-wrap")?.isConnected) {
          enhanceKeywordPage();
        }
        scrapeKeywordPageDomFallback();
        return;
      }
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
    onRouteChange();
    queueEnhance(220);
  }

  function cleanup() {
    document.getElementById("gq-search-wrap")?.remove();
    boundInputs = new WeakSet();
  }

  function isKeywordPage() {
    return (location.pathname || "").includes("/explore/search/keyword");
  }

  function onRouteChange() {
    if (isKeywordPage()) {
      const q = (new URLSearchParams(location.search).get("q") || "").trim();
      if (q && q !== lastQuery) {
        lastQuery = q;
        videos = [];
        nextCursor = "";
        visibleCap = INITIAL_VISIBLE;
      }
      queueEnhance(120);
    } else {
      const wrap = document.getElementById("gq-search-wrap");
      if (wrap?.classList.contains("is-kw-page")) wrap.remove();
      queueEnhance(160);
    }
  }

  function queueEnhance(delay = 140) {
    clearTimeout(enhanceTimer);
    enhanceTimer = setTimeout(() => {
      try {
        if (isKeywordPage()) enhanceKeywordPage();
        else enhanceNativeSearch();
      } catch {}
    }, delay);
  }

  /* ---------------- Bridge to MAIN-world page-tap.js ---------------- */

  function bindMainWorldBridge() {
    window.addEventListener("message", (ev) => {
      if (ev.source !== window) return;
      const msg = ev.data;
      if (!msg || msg.source !== "gramiqo-main") return;

      if (msg.type === "KW_TPL_READY") {
        hasKwTemplate = Boolean(msg.hasTemplate);
        return;
      }

      if (msg.type === "REPLAY_KW_RES" && msg.reqId) {
        const entry = pendingReplays.get(msg.reqId);
        if (entry) {
          pendingReplays.delete(msg.reqId);
          entry.resolve(msg);
        }
        return;
      }

      if (msg.type === "KW_PAGE_VIDEOS" && Array.isArray(msg.videos)) {
        hasKwTemplate = true;
        if (isKeywordPage()) {
          const pageQ = (new URLSearchParams(location.search).get("q") || "").trim();
          if (pageQ && !lastQuery) lastQuery = pageQ;
          if (msg.nextCursor) nextCursor = msg.nextCursor;
          mergeVideos(msg.videos);
          isSearching = false;
          syncBarState();
        }
      }
    });
  }

  function checkTemplateStatus() {
    return new Promise((resolve) => {
      const reqId = "tpl_" + Math.random().toString(36).slice(2);
      let done = false;
      const onMsg = (ev) => {
        if (ev.source !== window) return;
        const msg = ev.data;
        if (msg?.source === "gramiqo-main" && msg.type === "IG_HEADERS_RES" && msg.reqId === reqId) {
          done = true;
          window.removeEventListener("message", onMsg);
          hasKwTemplate = Boolean(msg.hasKwTemplate);
          resolve(hasKwTemplate);
        }
      };
      window.addEventListener("message", onMsg);
      window.postMessage({ source: "gramiqo-cs", type: "GET_IG_HEADERS", reqId }, "*");
      setTimeout(() => {
        if (!done) {
          window.removeEventListener("message", onMsg);
          resolve(hasKwTemplate);
        }
      }, 300);
    });
  }

  function replayKeywordGraphql(query, cursor = "") {
    return new Promise((resolve) => {
      const reqId = "kw_" + Math.random().toString(36).slice(2) + "_" + Date.now();
      let done = false;
      const finish = (res) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        pendingReplays.delete(reqId);
        resolve(res);
      };
      const timer = setTimeout(
        () => finish({ ok: false, hasTemplate: hasKwTemplate, videos: [], nextCursor: "" }),
        5200
      );
      pendingReplays.set(reqId, { resolve: finish });
      window.postMessage(
        { source: "gramiqo-cs", type: "REPLAY_KW_SEARCH", reqId, query, cursor },
        "*"
      );
    });
  }

  /* ---------------- Theme & Left-Sidebar Clearance ---------------- */

  function isInstagramLightTheme() {
    try {
      const bg = getComputedStyle(document.body).backgroundColor || "";
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) return 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]) > 150;
    } catch {}
    return false;
  }

  function measureLeftNavClearance() {
    if (window.innerWidth < 768) return 16;
    let navRight = 84;
    try {
      // Find Instagram's fixed left icon/text sidebar rail
      const candidates = document.querySelectorAll('nav, div[role="navigation"]');
      for (const el of candidates) {
        const r = el.getBoundingClientRect();
        if (r.left <= 8 && r.height > window.innerHeight * 0.6 && r.width >= 48 && r.width <= 320) {
          navRight = Math.max(navRight, Math.round(r.right));
        }
      }
      // Also check the vertical rail holding the Home SVG
      const homeSvg = document.querySelector('svg[aria-label="Home"]');
      if (homeSvg) {
        const hr = homeSvg.getBoundingClientRect();
        if (hr.left < 120) {
          let rail = homeSvg.closest('a, div[role="link"]')?.parentElement;
          for (let i = 0; i < 4 && rail; i++) {
            const rr = rail.getBoundingClientRect();
            if (rr.left <= 8 && rr.height > window.innerHeight * 0.5 && rr.width <= 320) {
              navRight = Math.max(navRight, Math.round(rr.right));
              break;
            }
            rail = rail.parentElement;
          }
        }
      }
    } catch {}
    return navRight + 20;
  }

  function applySidebarSafeBounds(wrap, isDrawer) {
    wrap.classList.toggle("is-light", isInstagramLightTheme());
    if (isDrawer) {
      wrap.style.removeProperty("--gq-nav-left");
      wrap.style.removeProperty("--gq-canvas-w");
      return;
    }
    const navClear = measureLeftNavClearance();
    const parentLeft = wrap.parentElement ? Math.max(0, Math.round(wrap.parentElement.getBoundingClientRect().left)) : 0;
    const neededPadLeft = Math.max(20, navClear - parentLeft);
    wrap.style.setProperty("--gq-nav-left", `${neededPadLeft}px`);
  }

  /* ---------------- Mode A: Direct /explore/search/keyword/?q=... Enhancer ---------------- */

  function enhanceKeywordPage() {
    if (!enabled) return;
    const main = document.querySelector("main") || document.body;
    if (!main) return;

    const urlQ = (new URLSearchParams(location.search).get("q") || "").trim();
    if (urlQ && !lastQuery) lastQuery = urlQ;

    let wrap = document.getElementById("gq-search-wrap");
    if (!wrap || !wrap.isConnected || !wrap.classList.contains("is-kw-page")) {
      wrap?.remove();
      wrap = document.createElement("div");
      wrap.id = "gq-search-wrap";
      wrap.className = "is-full is-kw-page has-query";
      main.prepend(wrap);
    }

    applySidebarSafeBounds(wrap, false);

    if (!wrap.querySelector(".gq-kw-top")) {
      const top = document.createElement("div");
      top.className = "gq-kw-top";
      top.innerHTML = `
        <form class="gq-kw-form">
          <span class="gq-kw-ico">${ic("search", 15)}</span>
          <input type="text" class="gq-kw-input" placeholder="Search Instagram videos…" value="${escAttr(lastQuery)}" autocomplete="off" />
          <button type="button" class="gq-kw-clear" title="Clear">×</button>
        </form>
        <div class="gq-kw-controls">
          <button type="button" class="gq-tab is-active" data-gq-kw-mode="videos">Reels &amp; Videos</button>
          <button type="button" class="gq-tab" data-gq-kw-mode="native">Instagram Grid</button>
          <span class="gq-live-status"></span>
        </div>`;
      wrap.appendChild(top);

      const form = top.querySelector(".gq-kw-form");
      const inp = top.querySelector(".gq-kw-input");
      const clr = top.querySelector(".gq-kw-clear");

      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const q = (inp.value || "").trim();
        if (!q) return;
        triggerKeywordPageSearch(q, true);
      });
      inp.addEventListener("input", () => {
        const q = (inp.value || "").trim();
        if (q.length >= 2 && hasKwTemplate) {
          triggerKeywordPageSearch(q, false);
        }
      });
      clr.addEventListener("click", () => {
        inp.value = "";
        inp.focus();
      });
      top.querySelectorAll("[data-gq-kw-mode]").forEach((btn) => {
        btn.addEventListener("click", () => {
          showIgNativeGrid = btn.dataset.gqKwMode === "native";
          top.querySelectorAll("[data-gq-kw-mode]").forEach((b) =>
            b.classList.toggle("is-active", b === btn)
          );
          render(true);
        });
      });
    }

    if (!wrap.querySelector(".gq-results")) {
      const box = document.createElement("div");
      box.className = "gq-results";
      wrap.appendChild(box);
    }

    scrapeKeywordPageDomFallback();
    syncBarState();
    render(false);
  }

  function triggerKeywordPageSearch(q, allowNav = false) {
    clearTimeout(debounce);
    if (q === lastQuery && videos.length) return;
    lastQuery = q;
    visibleCap = INITIAL_VISIBLE;
    if (!hasKwTemplate && allowNav) {
      location.href = `/explore/search/keyword/?q=${encodeURIComponent(q)}`;
      return;
    }
    debounce = setTimeout(() => runGraphqlReplaySearch(q, allowNav), allowNav ? 0 : 240);
  }

  // Backup: read any reel/post video cards Instagram already rendered onto /explore/search/keyword/
  function scrapeKeywordPageDomFallback() {
    if (!isKeywordPage()) return;
    try {
      const found = [];
      const links = document.querySelectorAll('main a[href*="/reel/"], main a[href*="/p/"]');
      for (const a of links) {
        if (a.closest("#gq-search-wrap")) continue;
        const href = a.getAttribute("href") || "";
        const m = href.match(/\/(reel|p)\/([A-Za-z0-9_-]{5,})/);
        if (!m) continue;
        const isReelLink = m[1] === "reel" || Boolean(a.querySelector('svg[aria-label*="Clip"], svg[aria-label*="Reel"], svg[aria-label*="Video"]'));
        if (!isReelLink) continue;
        const img = a.querySelector("img");
        const thumb = img?.currentSrc || img?.src || "";
        if (!thumb || !/^https?:\/\//.test(thumb)) continue;
        found.push({
          code: m[2],
          pk: "",
          thumb,
          videoUrl: "",
          link: `/reel/${encodeURIComponent(m[2])}/`,
          views: 0,
          likes: 0,
          duration: 0,
          author: "",
        });
      }
      if (found.length) mergeVideos(found);
    } catch {}
  }

  /* ---------------- Mode B: Native Instagram Search Input Enhancer ---------------- */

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
    return anchor;
  }

  function findMountTarget(input) {
    const drawerEl = input.closest('div[role="dialog"], aside');
    const isDrawer = Boolean(drawerEl && drawerEl.getBoundingClientRect().width < 600);
    if (isDrawer) return { anchor: findCompactInputRow(input), mode: "drawer" };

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
        if (r.width <= 760 && pr.width >= 840 && !pFlexRow) narrowCol = cur;
        if (parent.tagName === "MAIN" || (pFlexRow && !isSingleChildCenteringRow)) {
          if (parent.tagName === "MAIN" && pr.width >= 840 && !pFlexRow) narrowCol = cur;
          break;
        }
      }
      cur = cur.parentElement;
      depth++;
    }

    if (narrowCol && narrowCol.parentElement) return { anchor: narrowCol, mode: "full" };
    return { anchor: findCompactInputRow(input), mode: "full" };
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
      input.addEventListener("input", (e) => triggerLiveInput((e.target.value || "").trim(), false));
      input.addEventListener("keyup", (e) => triggerLiveInput((e.target.value || "").trim(), false));
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.target.value || "").trim()) {
          e.preventDefault();
          e.stopPropagation();
          const val = e.target.value.trim();
          lastQuery = val;
          if (hasKwTemplate) {
            runGraphqlReplaySearch(val, true);
          } else {
            location.href = `/explore/search/keyword/?q=${encodeURIComponent(val)}`;
          }
        }
      });
      const val = (input.value || "").trim();
      if (val && val !== lastQuery) triggerLiveInput(val, true);
    }

    const { anchor, mode } = findMountTarget(input);
    if (!anchor || !anchor.parentElement) return;

    let wrap = document.getElementById("gq-search-wrap");
    if (!wrap || !wrap.isConnected || wrap.classList.contains("is-kw-page")) {
      wrap?.remove();
      wrap = document.createElement("div");
      wrap.id = "gq-search-wrap";
      anchor.after(wrap);
    } else if (wrap.previousElementSibling !== anchor) {
      anchor.after(wrap);
    }

    const isDrawer = mode === "drawer";
    wrap.classList.toggle("is-drawer", isDrawer);
    wrap.classList.toggle("is-full", !isDrawer);
    applySidebarSafeBounds(wrap, isDrawer);

    if (!wrap.querySelector(".gq-search-bar")) {
      const bar = document.createElement("div");
      bar.className = "gq-search-bar";
      bar.innerHTML = `
        <div class="gq-bar-left">
          <span class="gq-tab is-active" data-gq-vtab>Reels &amp; Videos</span>
          <span class="gq-live-status"></span>
        </div>
        <a class="gq-open-ig" href="#">Explore on IG ${ic("external", 11)}</a>`;
      wrap.appendChild(bar);
    }
    if (!wrap.querySelector(".gq-results")) {
      const box = document.createElement("div");
      box.className = "gq-results";
      wrap.appendChild(box);
    }

    syncBarState();
    render(false);
  }

  function triggerLiveInput(val, immediate = false) {
    clearTimeout(debounce);
    if (!val || val.length < 2) {
      lastQuery = val;
      isSearching = false;
      videos = [];
      nextCursor = "";
      visibleCap = INITIAL_VISIBLE;
      syncBarState();
      render(true);
      return;
    }
    if (val === lastQuery && !immediate) return;
    lastQuery = val;
    visibleCap = INITIAL_VISIBLE;

    if (!hasKwTemplate) {
      // Zero stuck skeletons! Show instant 1-click activation bar to load Instagram's real keyword search
      isSearching = false;
      videos = [];
      syncBarState();
      render(true);
      return;
    }

    isSearching = true;
    syncBarState();
    if (!videos.length) renderSkeleton();
    debounce = setTimeout(() => runGraphqlReplaySearch(val, false), immediate ? 0 : 220);
  }

  /* ---------------- Real GraphQL Replay Search Engine ---------------- */

  async function runGraphqlReplaySearch(q, fallbackNavigate = false) {
    const seq = ++searchSeq;
    const key = q.toLowerCase();
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL && hit.videos.length) {
      videos = [...hit.videos];
      nextCursor = hit.nextCursor || "";
      isSearching = false;
      syncBarState();
      render(true);
      return;
    }

    isSearching = true;
    syncBarState();
    if (!videos.length) renderSkeleton();

    const res = await replayKeywordGraphql(q);
    if (seq !== searchSeq) return;

    isSearching = false;
    if (res?.ok && res.videos?.length) {
      videos = [];
      nextCursor = res.nextCursor || "";
      mergeVideos(res.videos);
      cache.set(key, { at: Date.now(), videos: [...videos], nextCursor });
      if (cache.size > 30) cache.delete(cache.keys().next().value);
      syncBarState();
      render(true);
      return;
    }

    // If template wasn't ready or IG rotated doc_id, offer instant 1-click sync (or navigate if Enter pressed)
    if (!res?.hasTemplate || res?.status === 400 || res?.status === 403 || res?.status === 404) {
      hasKwTemplate = false;
      if (fallbackNavigate) {
        location.href = `/explore/search/keyword/?q=${encodeURIComponent(q)}`;
        return;
      }
    }

    videos = [];
    syncBarState();
    render(true);
  }

  async function loadMoreVideos() {
    if (isLoadingMore || !lastQuery) return;
    visibleCap += 25;
    if (videos.length >= visibleCap) {
      render(true);
      return;
    }
    if (!nextCursor || !hasKwTemplate) {
      render(true);
      return;
    }
    isLoadingMore = true;
    const btn = document.querySelector("[data-gq-more]");
    if (btn) btn.textContent = "Loading more…";

    const res = await replayKeywordGraphql(lastQuery, nextCursor);
    isLoadingMore = false;
    if (res?.ok && res.videos?.length) {
      nextCursor = res.nextCursor || "";
      mergeVideos(res.videos);
    } else {
      nextCursor = "";
    }
    syncBarState();
    render(true);
  }

  function mergeVideos(list) {
    const seen = new Set(videos.map((v) => v.code));
    const added = [];
    for (const v of list || []) {
      if (!v?.code || !v?.thumb || seen.has(v.code)) continue;
      seen.add(v.code);
      videos.push(v);
      added.push(v);
    }
    if (added.length) {
      syncBarState();
      appendOrRenderVideos(added);
    }
  }

  /* ---------------- UI State & Rendering ---------------- */

  function syncBarState() {
    const vc = videos.length;
    document.querySelectorAll("[data-gq-vtab]").forEach((el) => {
      el.textContent = lastQuery && vc ? `Reels & Videos (${vc})` : "Reels & Videos";
    });
    document.querySelectorAll(".gq-live-status").forEach((el) => {
      if (isSearching) el.innerHTML = `<span class="gq-pulse"></span>Loading…`;
      else if (lastQuery && vc) el.textContent = `${vc} video${vc === 1 ? "" : "s"}`;
      else el.textContent = "";
    });
    const kwHref = lastQuery ? `/explore/search/keyword/?q=${encodeURIComponent(lastQuery)}` : "#";
    document.querySelectorAll(".gq-open-ig").forEach((a) => {
      a.href = kwHref;
      a.style.display = lastQuery ? "" : "none";
    });
  }

  function skeletonCount() {
    const wrap = document.getElementById("gq-search-wrap");
    return wrap?.classList.contains("is-drawer") ? 6 : 10;
  }

  function renderSkeleton() {
    const wrap = document.getElementById("gq-search-wrap");
    if (wrap) wrap.classList.add("has-query");
    const html = `<div class="gq-vgrid">${'<div class="gq-vsk"></div>'.repeat(skeletonCount())}</div>`;
    document.querySelectorAll(".gq-results").forEach((b) => {
      if (b.isConnected) b.innerHTML = html;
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

  function appendOrRenderVideos(newItems) {
    const wrap = document.getElementById("gq-search-wrap");
    if (wrap) wrap.classList.add("has-query");
    if (isKeywordPage() && showIgNativeGrid) return;

    const boxes = [...document.querySelectorAll(".gq-results")].filter((b) => b.isConnected);
    if (!boxes.length) return;
    for (const box of boxes) {
      const grid = box.querySelector(".gq-vgrid");
      const hasSk = Boolean(box.querySelector(".gq-vsk"));
      if (!grid || hasSk) {
        render(true);
        return;
      }
      const cur = grid.querySelectorAll(".gq-vcard").length;
      if (cur >= visibleCap) continue;
      const frag = document.createElement("template");
      frag.innerHTML = newItems.slice(0, visibleCap - cur).map(buildVideoCardHtml).join("");
      grid.appendChild(frag.content);
    }
  }

  function render(force = false) {
    const wrap = document.getElementById("gq-search-wrap");
    const boxes = [...document.querySelectorAll(".gq-results")].filter((b) => b.isConnected);
    if (!boxes.length) return;

    if (!lastQuery || lastQuery.length < 2) {
      if (wrap && !isKeywordPage()) wrap.classList.remove("has-query");
      boxes.forEach((b) => { b.innerHTML = ""; });
      return;
    }

    if (wrap) wrap.classList.add("has-query");
    if (isKeywordPage() && showIgNativeGrid) {
      boxes.forEach((b) => { b.innerHTML = ""; });
      return;
    }
    if (!force && boxes[0].querySelector(".gq-vcard") && videos.length) return;

    const kwHref = `/explore/search/keyword/?q=${encodeURIComponent(lastQuery)}`;
    let html = "";

    if (videos.length) {
      const shown = videos.slice(0, visibleCap);
      const canMore = videos.length > visibleCap || Boolean(nextCursor);
      html = `
        <div class="gq-vgrid">${shown.map(buildVideoCardHtml).join("")}</div>
        <div class="gq-grid-foot">
          ${canMore ? `<button type="button" class="gq-more-btn" data-gq-more="1">${isLoadingMore ? "Loading…" : "Load more videos"}</button>` : ""}
          ${!isKeywordPage() ? `<a class="gq-ig-link" href="${kwHref}">Open full page on Instagram ${ic("external", 12)}</a>` : ""}
        </div>`;
    } else if (isSearching) {
      html = `<div class="gq-vgrid">${'<div class="gq-vsk"></div>'.repeat(skeletonCount())}</div>`;
    } else if (!hasKwTemplate && !isKeywordPage()) {
      // Clean 1-click activation: opens IG's real keyword page ONCE & enables instant live typing everywhere!
      html = `
        <div class="gq-activate-bar">
          <div class="gq-fallback-copy">
            <span class="gq-fallback-t1">Load 5-column Reels for “${esc(lastQuery)}”</span>
            <span class="gq-fallback-t2">Opens Instagram's live video search once to sync live-as-you-type results — or press Enter.</span>
          </div>
          <a class="gq-cta-btn" href="${kwHref}">Show Live Videos ${ic("external", 12)}</a>
        </div>`;
    } else if (!isKeywordPage()) {
      html = `
        <div class="gq-activate-bar">
          <div class="gq-fallback-copy">
            <span class="gq-fallback-t1">No Reels returned for “${esc(lastQuery)}”</span>
            <span class="gq-fallback-t2">Open Instagram's keyword page directly or retry.</span>
          </div>
          <div class="gq-fallback-actions">
            <button type="button" class="gq-more-btn" data-gq-retry="1">Retry</button>
            <a class="gq-cta-btn" href="${kwHref}">Open on IG ${ic("external", 12)}</a>
          </div>
        </div>`;
    } else {
      html = `<div class="gq-empty">Loading Reels for “${esc(lastQuery)}”…</div>`;
    }

    boxes.forEach((b) => { b.innerHTML = html; });
  }

  /* ---------------- Global Keys, Hover Video Preview & 1-Click Saves ---------------- */

  function bindGlobalKeys() {
    document.addEventListener("keydown", (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      const typing = t?.matches?.("input, textarea, select, [contenteditable], [role='textbox']");
      if (e.key === "/" && !typing) {
        e.preventDefault();
        const existing = document.querySelector(".gq-kw-input") || findSearchInput();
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

      if (e.target.closest?.("[data-gq-more]")) {
        e.preventDefault();
        e.stopPropagation();
        loadMoreVideos();
        return;
      }

      if (e.target.closest?.("[data-gq-retry]") && lastQuery) {
        e.preventDefault();
        e.stopPropagation();
        cache.delete(lastQuery.toLowerCase());
        runGraphqlReplaySearch(lastQuery, false);
      }
    });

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

    document.addEventListener("error", (e) => {
      const img = e.target;
      if (img?.tagName === "IMG" && img.closest?.(".gq-vcard")) {
        const card = img.closest(".gq-vcard");
        if (card) card.style.display = "none";
      }
    }, true);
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
