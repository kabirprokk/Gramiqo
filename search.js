/* Gramiqo v2.0.5 — search.js
   Live Mobile-Style Video Search directly under Instagram's Search bar.
   - Anchors tightly below the search input row inside the exact search column
     (works on both Instagram's centered Search page AND the left Search drawer)
   - Streams real Reels & videos LIVE as you type (150ms debounce, zero blocking)
   - Combines 4 live authenticated IG surfaces in parallel:
       1. Hashtag media sections (tags/web_info + POST tags/{tag}/sections)
       2. Top matching accounts' Reels (POST clips/user for topsearch accounts)
       3. Live SERP (fbsearch/web/reels_serp + fbsearch/web/top_serp)
       4. Instagram /popular/<slug>/ page extraction
   - Hover any video card for instant 1-click forced-1080p MP4 or 320k MP3 save!
*/
(() => {
  "use strict";

  const ic = (name, size) =>
    window.GramiqoIcons ? window.GramiqoIcons.svg(name, size || 14) : "";

  const APP_ID = "936619743392459";
  const FETCH_TIMEOUT = 8000;
  const CACHE_TTL = 5 * 60 * 1000;

  let enabled = true;
  let showMp3 = true;
  let activeTab = "videos"; // videos | accounts | tags
  let lastQuery = "";
  let lastData = emptyData();
  let isSearching = false;
  let debounce = null;
  let enhanceTimer = null;
  let aborter = null;
  let searchSeq = 0;
  let boundInputs = new WeakSet();
  const cache = new Map();

  function emptyData() {
    return { videos: [], users: [], hashtags: [], popSlug: null };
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
          render();
        }
      });
    } catch {}

    if (!enabled) return;

    bindDelegatedActions();
    bindGlobalKeys();

    new MutationObserver((mutations) => {
      if (document.hidden || !enabled) return;
      for (const m of mutations) {
        if (m.target?.closest?.("#gq-search-wrap, #gq-search-overlay, #gq-overlay-root, #gq-toast")) {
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
          queueEnhance(150);
          return;
        }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });

    // Catch React controlled input value resets (e.g. clicking the × clear button)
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
    }, 450);

    queueEnhance(250);
  }

  function cleanup() {
    try { aborter?.abort(); } catch {}
    document.getElementById("gq-search-wrap")?.remove();
    document.getElementById("gq-search-overlay")?.remove();
    boundInputs = new WeakSet();
  }

  function queueEnhance(delay = 150) {
    clearTimeout(enhanceTimer);
    enhanceTimer = setTimeout(() => {
      try { enhanceNativeSearch(); } catch {}
    }, delay);
  }

  /* ---------------- Locate IG's native search input & tight anchor ---------------- */

  function findSearchInput() {
    try {
      const all = [...document.querySelectorAll('input[type="text"], input[type="search"], input:not([type])')];
      const candidates = all
        .filter((i) => {
          if (i.closest("#gq-search-wrap, #gq-search-overlay")) return false;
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

  // Find the compact input-bar container (height <= 88px, containing NO result links)
  // so `#gq-search-wrap` mounts DIRECTLY beneath the search bar inside the exact same column!
  function findInputAnchor(input) {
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
    // If parent is a horizontal flex row (e.g. [Back <] [Search box]), step up once if still compact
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

    const anchor = findInputAnchor(input);
    if (!anchor || !anchor.parentElement) return;

    // Ensure the parent lays out vertically so wrap sits directly BELOW the search bar
    let wrap = document.getElementById("gq-search-wrap");
    if (!wrap || !wrap.isConnected) {
      wrap = document.createElement("div");
      wrap.id = "gq-search-wrap";
      anchor.after(wrap);
    } else if (wrap.previousElementSibling !== anchor) {
      anchor.after(wrap);
    }

    // Match width cleanly to the search input column
    try {
      const ar = anchor.getBoundingClientRect();
      const targetW = Math.max(Math.min(ar.width || 560, 680), 300);
      wrap.style.maxWidth = Math.round(targetW) + "px";
    } catch {}

    if (!wrap.querySelector(".gq-search-bar")) {
      wrap.appendChild(buildHeaderBar());
    }
    if (!wrap.querySelector(".gq-results")) {
      const box = document.createElement("div");
      box.className = "gq-results";
      wrap.appendChild(box);
    }

    syncTabs();
    render();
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
        render();
      });
      tabs.appendChild(b);
    }
    bar.appendChild(tabs);

    const status = document.createElement("span");
    status.className = "gq-live-status";
    bar.appendChild(status);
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
      if (id === "videos") b.textContent = lastQuery && vc ? `Videos (${vc})` : "Reels & Videos";
      else if (id === "accounts") b.textContent = lastQuery && uc ? `Accounts (${uc > 9 ? "9+" : uc})` : "Accounts";
      else if (id === "tags") b.textContent = lastQuery && tc ? `Tags (${tc > 9 ? "9+" : tc})` : "Tags";
    });
    document.querySelectorAll(".gq-live-status").forEach((el) => {
      el.textContent = isSearching ? "Live…" : "";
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
      try { aborter?.abort(); } catch {}
      lastData = emptyData();
      syncTabs();
      render();
      return;
    }
    if (val === lastQuery && !immediate) return;
    lastQuery = val;
    if (immediate) {
      runLiveSearch(val);
      return;
    }
    // Instant live feel as user types (160ms debounce)
    isSearching = true;
    syncTabs();
    if (!lastData.videos.length) renderSkeleton();
    debounce = setTimeout(() => runLiveSearch(val), 160);
  }

  function onKeyDown(e) {
    if (e.key === "Enter" && (e.target.value || "").trim()) {
      e.preventDefault();
      e.stopPropagation();
      clearTimeout(debounce);
      const val = e.target.value.trim();
      lastQuery = val;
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

  /* ---------------- Delegated clicks (1-click MP4/MP3 directly from search) ---------------- */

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
              fmt === "mp3" ? "Saved 320kbps MP3" : (r.resolution >= 1080 ? "Saved 1080p MP4" : "Saved full-quality MP4")
            );
          }
          setTimeout(() => {
            dlBtn.textContent = orig;
            dlBtn.dataset.busy = "";
          }, 1800);
        });
      }
    });
  }

  /* ---------------- Live Authenticated Instagram Video Fetchers ---------------- */

  function getCsrf() {
    const m = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
    return m ? m[1] : "";
  }

  function apiHeaders(isForm = false) {
    const h = {
      "x-ig-app-id": APP_ID,
      "x-requested-with": "XMLHttpRequest",
      "x-csrftoken": getCsrf(),
    };
    if (isForm) h["Content-Type"] = "application/x-www-form-urlencoded";
    return h;
  }

  async function fetchJson(url, signal, opts = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT);
    const onAbort = () => ctrl.abort();
    signal?.addEventListener?.("abort", onAbort, { once: true });
    try {
      const res = await fetch(url, {
        method: opts.method || "GET",
        credentials: "include",
        headers: apiHeaders(Boolean(opts.body)),
        body: opts.body || undefined,
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
    }
  }

  async function fetchHtml(url, signal) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT);
    const onAbort = () => ctrl.abort();
    signal?.addEventListener?.("abort", onAbort, { once: true });
    try {
      const res = await fetch(url, {
        credentials: "include",
        headers: { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.text();
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
    }
  }

  function cleanThumb(u) {
    u = String(u || "").replace(/\\\//g, "/").replace(/\\u0026/gi, "&").replace(/&amp;/g, "&");
    if (!/^https?:\/\//.test(u)) return "";
    if (!/cdninstagram\.com|fbcdn\.net/i.test(u)) return "";
    if (/profile_pic|s150x150|sprite|emoji/i.test(u)) return "";
    return u;
  }

  // Deeply extract video/reel media items from ANY Instagram API JSON payload
  function extractVideosFromJson(root, cap = 15) {
    const out = [];
    const seen = new Set();
    if (!root || typeof root !== "object") return out;

    const stack = [root];
    let steps = 0;
    while (stack.length && out.length < cap && steps < 4500) {
      steps++;
      const cur = stack.pop();
      if (!cur || typeof cur !== "object") continue;
      if (Array.isArray(cur)) {
        for (let i = cur.length - 1; i >= 0; i--) stack.push(cur[i]);
        continue;
      }

      const code = cur.code || cur.shortcode;
      if (typeof code === "string" && code.length >= 5 && !seen.has(code)) {
        const isVideo =
          cur.media_type === 2 ||
          Boolean(cur.video_versions?.length) ||
          Boolean(cur.is_video) ||
          /clip|reel|igtv/i.test(String(cur.product_type || ""));
        const thumb = cleanThumb(
          cur.image_versions2?.candidates?.[0]?.url ||
          cur.display_url ||
          cur.thumbnail_src ||
          cur.thumbnail_url ||
          ""
        );
        if (isVideo && thumb) {
          seen.add(code);
          out.push({
            code,
            thumb,
            link: `/reel/${encodeURIComponent(code)}/`,
            views: Number(cur.play_count || cur.view_count || cur.video_view_count || 0),
            likes: Number(cur.like_count || 0),
            author: cur.user?.username || cur.owner?.username || "",
          });
        }
      }

      for (const k of Object.keys(cur)) {
        const v = cur[k];
        if (v && typeof v === "object") stack.push(v);
      }
    }
    return out;
  }

  // 1. Reels directly from top matching accounts (ALWAYS works, super fast ~180ms!)
  async function fetchUserClips(userId, signal) {
    if (!userId) return [];
    try {
      const body = new URLSearchParams({
        target_user_id: String(userId),
        page_size: "6",
        include_feed_video: "true",
      });
      const j = await fetchJson("https://www.instagram.com/api/v1/clips/user/", signal, {
        method: "POST",
        body,
      });
      return extractVideosFromJson(j, 6);
    } catch {
      return [];
    }
  }

  // 2. Hashtag sections API (both web_info GET and sections POST)
  async function fetchTagVideos(tagName, signal) {
    const tag = String(tagName || "").toLowerCase().replace(/[^a-z0-9_]/g, "");
    if (!tag || tag.length < 2) return [];
    const results = [];
    const seen = new Set();
    const pushAll = (list) => {
      for (const v of list) {
        if (!seen.has(v.code)) {
          seen.add(v.code);
          results.push(v);
        }
      }
    };

    try {
      const j = await fetchJson(
        `https://www.instagram.com/api/v1/tags/web_info/?tag_name=${encodeURIComponent(tag)}`,
        signal
      );
      pushAll(extractVideosFromJson(j, 12));
    } catch {}

    if (results.length < 6 && !signal?.aborted) {
      try {
        const body = new URLSearchParams({ tab: "top", surface: "grid" });
        const j = await fetchJson(
          `https://www.instagram.com/api/v1/tags/${encodeURIComponent(tag)}/sections/`,
          signal,
          { method: "POST", body }
        );
        pushAll(extractVideosFromJson(j, 12));
      } catch {}
    }

    return results;
  }

  // 3. Live SERP (reels_serp + top_serp)
  async function fetchSerpVideos(q, signal) {
    const base = {
      timezone_offset: String(-new Date().getTimezoneOffset() * 60),
      query: q,
      rank_token: Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2),
    };
    const urls = [
      `https://www.instagram.com/api/v1/fbsearch/web/reels_serp/?${new URLSearchParams({ ...base, search_surface: "clips_search_page" })}`,
      `https://www.instagram.com/api/v1/fbsearch/web/top_serp/?${new URLSearchParams({ ...base, search_surface: "top_serp" })}`,
    ];
    for (const u of urls) {
      if (signal?.aborted) break;
      try {
        const j = await fetchJson(u, signal);
        const vids = extractVideosFromJson(j, 12);
        if (vids.length) return vids;
      } catch {}
    }
    return [];
  }

  // 4. Instagram /popular/<slug>/ fallback (matches both "code" and "shortcode")
  async function fetchPopularVideos(q, signal) {
    const slug = String(q || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .trim()
      .replace(/\s+/g, "-");
    if (!slug || slug.length < 2) return { items: [], slug: null };
    try {
      const html = await fetchHtml(`https://www.instagram.com/popular/${encodeURIComponent(slug)}/`, signal);
      if (!html || html.length < 4000) return { items: [], slug: null };
      const out = [];
      const seen = new Set();
      const re = /"(?:shortcode|code)"\s*:\s*"([A-Za-z0-9_-]{5,18})"/g;
      let m;
      let guard = 0;
      while ((m = re.exec(html)) && out.length < 12 && guard < 120) {
        guard++;
        const code = m[1];
        if (seen.has(code)) continue;
        const win = html.slice(Math.max(0, m.index - 500), m.index + 2800);
        const t =
          win.match(/"(?:thumbnail_src|display_url|thumbnail_url)"\s*:\s*"([^"]{20,2000})"/) ||
          win.match(/"image_versions2"[\s\S]{0,400}?"url"\s*:\s*"([^"]{20,2000})"/);
        const thumb = t ? cleanThumb(t[1]) : "";
        if (!thumb) continue;
        seen.add(code);
        const views = win.match(/"(?:video_view_count|view_count|play_count)"\s*:\s*(\d{1,12})/);
        out.push({
          code,
          thumb,
          link: `/reel/${encodeURIComponent(code)}/`,
          views: views ? Number(views[1]) || 0 : 0,
          likes: 0,
          author: "",
        });
      }
      return { items: out, slug: out.length ? slug : null };
    } catch {
      return { items: [], slug: null };
    }
  }

  /* ---------------- Progressive Streaming Live Search ---------------- */

  async function runLiveSearch(q) {
    const seq = ++searchSeq;
    try { aborter?.abort(); } catch {}
    aborter = new AbortController();
    const { signal } = aborter;

    const cacheKey = q.toLowerCase();
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.at < CACHE_TTL) {
      lastData = hit.data;
      isSearching = false;
      syncTabs();
      render();
      return;
    }

    const state = {
      videos: [],
      users: [],
      hashtags: [],
      popSlug: null,
    };
    const seenVideoCodes = new Set();

    const mergeVideos = (list) => {
      if (seq !== searchSeq || signal.aborted) return;
      let added = false;
      for (const v of list || []) {
        if (!v?.code || !v?.thumb || seenVideoCodes.has(v.code)) continue;
        seenVideoCodes.add(v.code);
        state.videos.push(v);
        added = true;
      }
      if (added) {
        state.videos = state.videos.slice(0, 18);
        lastData = { ...state, videos: [...state.videos] };
        syncTabs();
        render();
      }
    };

    const directTag = q.toLowerCase().replace(/[^a-z0-9]/g, "");

    // Fire ALL sources in parallel and stream results to UI the instant each arrives!
    const pTopSearch = fetchJson(
      `https://www.instagram.com/api/v1/web/search/topsearch/?context=blended&query=${encodeURIComponent(q)}&rank_token=${Math.random().toString(36).slice(2)}&include_reel=true`,
      signal
    )
      .then(async (top) => {
        if (seq !== searchSeq || signal.aborted || !top) return;
        const users = (Array.isArray(top.users) ? top.users : []).map((u) => u.user || u);
        const hashtags = (Array.isArray(top.hashtags) ? top.hashtags : []).map((h) => h.hashtag || h);
        state.users = users.slice(0, 12);
        state.hashtags = hashtags.slice(0, 10);
        lastData = { ...state, videos: [...state.videos] };
        syncTabs();
        if (activeTab !== "videos") render();

        // Stream Reels directly from top 3 matching accounts (instant live videos for ANY query!)
        const topAccountIds = users
          .filter((u) => u && (u.pk || u.id) && !u.is_private)
          .slice(0, 3)
          .map((u) => u.pk || u.id);

        const extraFetches = topAccountIds.map((uid) =>
          fetchUserClips(uid, signal).then(mergeVideos).catch(() => {})
        );

        // Also fetch top returned hashtag if different from directTag
        const firstTag = hashtags[0]?.name?.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (firstTag && firstTag !== directTag) {
          extraFetches.push(fetchTagVideos(firstTag, signal).then(mergeVideos).catch(() => {}));
        }

        await Promise.all(extraFetches);
      })
      .catch(() => {});

    const pDirectTag = directTag.length >= 2
      ? fetchTagVideos(directTag, signal).then(mergeVideos).catch(() => {})
      : Promise.resolve();

    const pSerp = fetchSerpVideos(q, signal).then(mergeVideos).catch(() => {});

    const pPopular = fetchPopularVideos(q, signal)
      .then((res) => {
        if (seq !== searchSeq || signal.aborted) return;
        if (res.slug) state.popSlug = res.slug;
        mergeVideos(res.items);
      })
      .catch(() => {});

    await Promise.allSettled([pTopSearch, pDirectTag, pSerp, pPopular]);

    if (seq !== searchSeq || signal.aborted) return;
    isSearching = false;
    lastData = { ...state, videos: [...state.videos] };
    if (state.videos.length || state.users.length) {
      cache.set(cacheKey, { at: Date.now(), data: lastData });
      if (cache.size > 30) cache.delete(cache.keys().next().value);
    }
    syncTabs();
    render();
  }

  /* ---------------- Rendering ---------------- */

  function renderSkeleton() {
    const wrap = document.getElementById("gq-search-wrap");
    if (wrap) wrap.classList.add("has-query");
    const html = `<div class="gq-vgrid">${'<div class="gq-vsk"></div>'.repeat(6)}</div>`;
    document.querySelectorAll(".gq-results").forEach((box) => {
      if (box.isConnected) box.innerHTML = html;
    });
  }

  function render() {
    const wrap = document.getElementById("gq-search-wrap");
    const boxes = [...document.querySelectorAll(".gq-results")].filter((b) => b.isConnected);
    if (!boxes.length) return;

    // When input is empty, stay completely out of the way so IG's native Recent list looks clean
    if (!lastQuery || lastQuery.length < 2) {
      if (wrap) wrap.classList.remove("has-query");
      boxes.forEach((b) => { b.innerHTML = ""; });
      return;
    }

    if (wrap) wrap.classList.add("has-query");

    let html = "";
    const videos = lastData.videos || [];
    const users = lastData.users || [];
    const tags = lastData.hashtags || [];
    const slug = lastData.popSlug || lastQuery.toLowerCase().replace(/[^a-z0-9\s]/g, "").trim().replace(/\s+/g, "-");
    const popHref = `/popular/${encodeURIComponent(slug || lastQuery)}/`;

    if (activeTab === "videos") {
      if (videos.length) {
        html = renderVideoGrid(videos, popHref);
      } else if (isSearching) {
        html = `<div class="gq-vgrid">${'<div class="gq-vsk"></div>'.repeat(6)}</div>`;
      } else {
        html = `
          <a class="gq-row" href="${popHref}">
            <span class="gq-av">${ic("film", 16)}</span>
            <span class="gq-row-txt">
              <span class="gq-row-t1">Open Reels for “${esc(lastQuery)}”</span>
              <span class="gq-row-t2">No public clips indexed yet — open Instagram's page</span>
            </span>
            <span class="gq-row-end">${ic("external", 14)}</span>
          </a>`;
      }
    } else if (activeTab === "accounts") {
      html = users.length
        ? renderAccounts(users)
        : `<div class="gq-empty">${isSearching ? "Searching accounts…" : `No accounts found for “${esc(lastQuery)}”`}</div>`;
    } else if (activeTab === "tags") {
      html = tags.length
        ? renderTags(tags)
        : `<div class="gq-empty">${isSearching ? "Searching tags…" : `No hashtags found for “${esc(lastQuery)}”`}</div>`;
    }

    boxes.forEach((b) => { b.innerHTML = html; });
  }

  function renderVideoGrid(videos, popHref) {
    const cards = videos
      .slice(0, 12)
      .map((v) => {
        const count = fmtCount(v.views || v.likes);
        return `
          <a class="gq-vcard" href="${v.link}" title="${escAttr(v.author ? "@" + v.author : lastQuery)}">
            <img src="${escAttr(v.thumb)}" crossorigin="anonymous" loading="lazy" alt="" />
            <span class="gq-vcard-shade"></span>
            <span class="gq-vcard-dl">
              <button type="button" data-gq-dl="mp4" data-gq-code="${escAttr(v.code)}" title="Download 1080p MP4">MP4</button>
              ${showMp3 ? `<button type="button" data-gq-dl="mp3" data-gq-code="${escAttr(v.code)}" title="Download 320kbps MP3">MP3</button>` : ""}
            </span>
            <span class="gq-vcard-meta">${ic("play", 10)}<span>${count || "Reel"}</span></span>
          </a>`;
      })
      .join("");

    return `
      <div class="gq-sec-row">
        <span class="gq-sec">Reels &amp; Videos</span>
        <a class="gq-more" href="${popHref}">See all ${ic("external", 11)}</a>
      </div>
      <div class="gq-vgrid">${cards}</div>`;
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
              <span class="gq-row-t2">${Number(t.media_count || 0).toLocaleString()} posts</span>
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

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function escAttr(s) {
    return String(s ?? "").replace(/"/g, "&quot;");
  }
})();
