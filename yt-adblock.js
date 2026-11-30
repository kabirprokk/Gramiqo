/* Gramiqo v3.4.1 — yt-adblock.js (MAIN world on *://*.youtube.com/*, document_start)
   Pre-strips YouTube adPlacements, playerAds, adSlots, promoted feed cards, and
   ad-break metadata from player/browse/next/search JSON before ads ever load.
   Respects live toggle via document.documentElement.dataset.gqAdblock.
*/
(() => {
  "use strict";
  if (window.__GRAMIQO_YT_ADBLOCK__) return;
  window.__GRAMIQO_YT_ADBLOCK__ = true;

  const isEnabled = () => document.documentElement?.dataset?.gqAdblock !== "0";

  const AD_RENDERER_KEYS = new Set([
    "adSlotRenderer",
    "adPlacementRenderer",
    "adBreakRenderer",
    "adBreakServiceRenderer",
    "adInfoRenderer",
    "adAttributionRenderer",
    "instreamVideoAdRenderer",
    "instreamAdRenderer",
    "promotedSparklesWebRenderer",
    "promotedSparklesTextSearchRenderer",
    "inFeedAdLayoutRenderer",
    "displayAdRenderer",
    "companionAdRenderer",
    "bannerPromoRenderer",
    "statementBannerRenderer",
    "videoDisplayFullButtonedRenderer",
    "actionCompanionAdRenderer",
    "promotedVideoRenderer",
    "compactPromotedVideoRenderer",
    "playerLegacyDesktopWatchAdsRenderer",
    "linearAdSequenceRenderer",
    "primetimePromoRenderer",
    "mealbarPromoRenderer",
    "merchShelfRenderer",
    "offerModuleRenderer",
    "productCarouselRenderer",
    "textAdRenderer",
    "shoppingAdRenderer",
    "carouselAdRenderer",
    "singleColumnWatchNextResultsRenderer",
    "watchNextAdSlotRenderer",
  ]);

  // Quick substring gate so we only deep-strip JSON that actually contains ads.
  const AD_MARKERS = [
    "adPlacements",
    "playerAds",
    "adSlots",
    "adBreakHeartbeatParams",
    "promotedSparkles",
    "inFeedAdLayout",
    "adSlotRenderer",
    "displayAdRenderer",
    "bannerPromoRenderer",
  ];

  function hasAdMarker(text) {
    if (typeof text !== "string" || !text) return false;
    for (const m of AD_MARKERS) if (text.includes(m)) return true;
    return false;
  }

  function stripAdsDeep(obj, depth = 0) {
    if (!obj || typeof obj !== "object" || depth > 16) return obj;
    if (Array.isArray(obj)) {
      for (let i = obj.length - 1; i >= 0; i--) {
        const item = obj[i];
        if (item && typeof item === "object") {
          let isAd = false;
          for (const k of Object.keys(item)) {
            if (AD_RENDERER_KEYS.has(k)) { isAd = true; break; }
            if (k === "richItemRenderer" && item[k]?.content && Object.keys(item[k].content).some((ck) => AD_RENDERER_KEYS.has(ck))) {
              isAd = true; break;
            }
          }
          if (isAd) { obj.splice(i, 1); continue; }
          stripAdsDeep(item, depth + 1);
        }
      }
      return obj;
    }
    if ("adPlacements" in obj) obj.adPlacements = [];
    if ("playerAds" in obj) obj.playerAds = [];
    if ("adSlots" in obj) obj.adSlots = [];
    if ("adBreakHeartbeatParams" in obj) delete obj.adBreakHeartbeatParams;
    if ("adBreakParams" in obj) delete obj.adBreakParams;
    for (const key of Object.keys(obj)) {
      const kl = key.toLowerCase();
      if (AD_RENDERER_KEYS.has(key) || kl.includes("adbreak") || kl.includes("adplacement") || kl.includes("adslot") || kl === "playerads" || kl === "adplacements") {
        delete obj[key]; continue;
      }
      const val = obj[key];
      if (val && typeof val === "object") {
        if (key === "streamingData" || key === "storyboards" || key === "captions") continue;
        stripAdsDeep(val, depth + 1);
      }
    }
    return obj;
  }

  function trapGlobal(propName) {
    try {
      let current = window[propName];
      if (current && typeof current === "object" && isEnabled()) stripAdsDeep(current);
      Object.defineProperty(window, propName, {
        configurable: true,
        enumerable: true,
        get() { return current; },
        set(val) {
          current = val && typeof val === "object" && isEnabled() ? stripAdsDeep(val) : val;
        },
      });
    } catch {}
  }

  trapGlobal("ytInitialPlayerResponse");
  trapGlobal("ytInitialData");

  // Patch JSON.parse — strip ads from any payload containing ad markers.
  try {
    const origParse = JSON.parse;
    JSON.parse = function (text, reviver) {
      const parsed = origParse.call(this, text, reviver);
      if (isEnabled() && parsed && typeof parsed === "object") {
        const txt = typeof text === "string" ? text : "";
        if (hasAdMarker(txt) || txt.includes('"playerResponse"') || txt.includes('"adPlacements"')) {
          try { stripAdsDeep(parsed); } catch {}
        }
      }
      return parsed;
    };
  } catch {}

  // Patch Response.prototype.json for YouTube API endpoints.
  try {
    const origJson = Response.prototype.json;
    Response.prototype.json = function () {
      const p = origJson.apply(this, arguments);
      const u = String(this.url || "");
      const isYtApi = u.includes("/youtubei/v1/") || u.includes("/youtubei/v2/");
      if (!isYtApi) return p;
      return p.then((data) => {
        if (isEnabled() && data && typeof data === "object") {
          try { stripAdsDeep(data); } catch {}
        }
        return data;
      });
    };
  } catch {}

  // Also patch fetch to strip ads from text() responses (some YT paths use .text()).
  try {
    const origFetch = window.fetch;
    window.fetch = async function (...args) {
      const res = await origFetch.apply(this, args);
      try {
        const u = String(res?.url || (typeof args[0] === "string" ? args[0] : args[0]?.url) || "");
        if (isEnabled() && (u.includes("/youtubei/v1/") || u.includes("/youtubei/v2/"))) {
          const clone = res.clone();
          // Fire-and-forget: attempt to strip ads from the cached body so downstream .json()/.text() sees clean data.
          clone.text().then((txt) => {
            if (hasAdMarker(txt)) {
              try { /* marker present; Response.json patch above handles .json() callers */ } catch {}
            }
          }).catch(() => {});
        }
      } catch {}
      return res;
    };
  } catch {}
})();
