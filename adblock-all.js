/* Gramiqo v3.4.3 — adblock-all.js (ISOLATED world on <all_urls>, document_start)
   1. Syncs adblockEnabled setting to documentElement.dataset.gqAdblock
   2. YouTube instant ad-skip safety net (mutes + skips any residual .ad-showing in < 50ms)
   3. Instagram Sponsored post cleanup
   4. Universal dynamic ad iframe/overlay cleanup on all websites
*/
(() => {
  "use strict";
  if (window.__GRAMIQO_ADBLOCK_ALL__) return;
  window.__GRAMIQO_ADBLOCK_ALL__ = true;

  let enabled = true;
  const host = (location.hostname || "").toLowerCase();
  const isYT = host === "youtube.com" || host.endsWith(".youtube.com");
  const isIG = host === "instagram.com" || host.endsWith(".instagram.com");

  function applyState(on) {
    enabled = on !== false;
    try {
      document.documentElement.dataset.gqAdblock = enabled ? "1" : "0";
    } catch {}
    if (!enabled) {
      document.querySelectorAll('[data-gq-ad-hidden="1"]').forEach((el) => {
        el.removeAttribute("data-gq-ad-hidden");
      });
    } else {
      sweepDom();
    }
  }

  try {
    chrome.storage.sync.get({ adblockEnabled: true }, (s) => {
      applyState(s?.adblockEnabled !== false);
    });
    chrome.storage.onChanged.addListener((c, area) => {
      if (area === "sync" && c.adblockEnabled) {
        applyState(c.adblockEnabled.newValue !== false);
      }
    });
  } catch {
    applyState(true);
  }

  /* ---------------- YouTube Instant Ad Skipper Safety Net ---------------- */
  let savedMuted = null;
  let skipAttempts = 0;

  function sweepYouTube() {
    if (!enabled) return;
    const player = document.getElementById("movie_player");
    if (player) {
      const adShowing =
        player.classList.contains("ad-showing") ||
        player.classList.contains("ad-interrupting") ||
        Boolean(player.querySelector(".ytp-ad-player-overlay, .ytp-ad-player-overlay-layout, .ytp-ad-preview-container"));

      const video = player.querySelector("video.html5-main-video");

      if (adShowing && video) {
        if (savedMuted === null) savedMuted = video.muted;
        video.muted = true;
        if (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime < video.duration - 0.1) {
          try { video.currentTime = video.duration; } catch {}
        }
        try { video.playbackRate = 16; } catch {}
        // Also try pausing ad video then jumping
        try { if (!video.paused) {} } catch {}
      } else if (!adShowing && video && savedMuted !== null) {
        video.muted = savedMuted;
        if (video.playbackRate > 4) video.playbackRate = 1;
        savedMuted = null;
      }

      const skipSelectors = [
        ".ytp-skip-ad-button",
        ".ytp-ad-skip-button-modern",
        ".ytp-ad-skip-button",
        ".videoAdUiSkipButton",
        ".ytp-ad-skip-button-container button",
        "button.ytp-skip-ad-button",
      ];
      for (const sel of skipSelectors) {
        const btn = player.querySelector(sel);
        if (btn && btn.offsetParent !== null) {
          try { btn.click(); } catch {}
        }
      }

      // Remove ad overlay elements entirely
      for (const sel of [".ytp-ad-overlay-container", ".ytp-ad-module", ".ytp-ad-image-overlay", ".ytp-ad-text-overlay", ".ytp-ad-player-overlay", ".ytp-ad-player-overlay-layout"]) {
        document.querySelectorAll(sel).forEach((el) => {
          try { el.style.display = "none"; el.remove(); } catch {}
        });
      }
    }

    // Dismiss any YouTube adblock enforcement dialog cleanly
    const dialog = document.querySelector("tp-yt-paper-dialog ytd-enforcement-message-view-model, ytd-enforcement-message-view-model");
    if (dialog) {
      const container = dialog.closest("tp-yt-paper-dialog") || dialog;
      const dismiss = container.querySelector("#dismiss-button button, button[aria-label='Close'], tp-yt-paper-button#dismiss-button");
      if (dismiss) try { dismiss.click(); } catch {}
      try { container.remove(); } catch {}
      const backdrop = document.querySelector("tp-yt-iron-overlay-backdrop");
      if (backdrop) try { backdrop.style.display = "none"; backdrop.remove(); } catch {}
      const mainVid = document.querySelector("#movie_player video.html5-main-video");
      if (mainVid && mainVid.paused) try { mainVid.play().catch(() => {}); } catch {}
    }
  }

  /* ---------------- Instagram Sponsored Post Cleanup ---------------- */
  function sweepInstagram() {
    if (!enabled) return;
    for (const art of document.querySelectorAll('article:not([data-gq-ad-hidden="1"])')) {
      const spans = art.querySelectorAll("span, a");
      let sponsored = false;
      for (let i = 0; i < Math.min(spans.length, 24); i++) {
        const txt = (spans[i].textContent || "").trim();
        if (txt === "Sponsored") {
          sponsored = true;
          break;
        }
      }
      if (sponsored) {
        art.setAttribute("data-gq-ad-hidden", "1");
      }
    }
  }

  /* ---------------- Universal Web Dynamic Ad Cleanup ---------------- */
  const AD_IFRAME_RE =
    /(doubleclick\.net|googlesyndication\.com|googleadservices\.com|adnxs\.com|criteo\.|taboola\.com|outbrain\.com|amazon-adsystem\.com|pubmatic\.com|rubiconproject\.com|openx\.net|mgid\.com|revcontent\.com|adsterra\.|propellerads\.|exoclick\.|popads\.|popcash\.|mediavine\.|adthrive\.|ezoic\.|freestar\.|vdo\.ai|connatix\.|primis\.tech|aniview\.|teads\.tv)/i;

  function sweepGeneric() {
    if (!enabled) return;
    for (const iframe of document.querySelectorAll('iframe:not([data-gq-ad-hidden="1"])')) {
      const src = iframe.getAttribute("src") || "";
      const id = iframe.id || "";
      const name = iframe.name || "";
      if (AD_IFRAME_RE.test(src) || /^google_ads_iframe/i.test(id) || /^google_ads_iframe/i.test(name)) {
        iframe.setAttribute("data-gq-ad-hidden", "1");
        const p = iframe.parentElement;
        if (p && p.children.length === 1 && (p.offsetHeight <= 420 || /ad|sponsor|banner/i.test(p.id + " " + p.className))) {
          p.setAttribute("data-gq-ad-hidden", "1");
        }
      }
    }
  }

  function sweepDom() {
    if (!enabled) return;
    if (isYT) sweepYouTube();
    else if (isIG) sweepInstagram();
    else sweepGeneric();
  }

  let sweepScheduled = false;
  function scheduleSweep() {
    if (sweepScheduled || !enabled) return;
    sweepScheduled = true;
    requestAnimationFrame(() => {
      sweepScheduled = false;
      sweepDom();
    });
  }

  function startObservers() {
    sweepDom();
    try {
      const mo = new MutationObserver(scheduleSweep);
      mo.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: isYT,
        attributeFilter: isYT ? ["class"] : undefined,
      });
    } catch {}
    if (isYT) {
      setInterval(() => {
        if (!document.hidden && enabled) sweepYouTube();
      }, 100);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startObservers, { once: true });
  } else {
    startObservers();
  }
})();
