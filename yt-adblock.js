/* Gramiqo v3.4.0 — yt-adblock.js (MAIN world on *://*.youtube.com/*, document_start)
   Pre-strips YouTube adPlacements, playerAds, adSlots, and promoted feed cards
   directly from player/browse/next JSON responses before ads ever load.
   Respects live toggle via document.documentElement.dataset.gqAdblock.
*/
(() => {
  "use strict";
  if (window.__GRAMIQO_YT_ADBLOCK__) return;
  window.__GRAMIQO_YT_ADBLOCK__ = true;

  const isEnabled = () => document.documentElement?.dataset?.gqAdblock !== "0";

  const AD_RENDERER_KEYS = new Set([
    "adSlotRenderer",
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
    "instreamVideoAdRenderer",
    "adBreakServiceRenderer",
  ]);

  function stripAdsDeep(obj, depth = 0) {
    if (!obj || typeof obj !== "object" || depth > 14) return obj;
    if (Array.isArray(obj)) {
      for (let i = obj.length - 1; i >= 0; i--) {
        const item = obj[i];
        if (item && typeof item === "object") {
          let isAd = false;
          for (const k of Object.keys(item)) {
            if (AD_RENDERER_KEYS.has(k)) {
              isAd = true;
              break;
            }
            if (
              k === "richItemRenderer" &&
              item[k]?.content &&
              Object.keys(item[k].content).some((ck) => AD_RENDERER_KEYS.has(ck))
            ) {
              isAd = true;
              break;
            }
          }
          if (isAd) {
            obj.splice(i, 1);
            continue;
          }
          stripAdsDeep(item, depth + 1);
        }
      }
      return obj;
    }

    if ("adPlacements" in obj) obj.adPlacements = [];
    if ("playerAds" in obj) obj.playerAds = [];
    if ("adSlots" in obj) obj.adSlots = [];
    if ("adBreakHeartbeatParams" in obj) delete obj.adBreakHeartbeatParams;

    for (const key of Object.keys(obj)) {
      if (AD_RENDERER_KEYS.has(key)) {
        delete obj[key];
        continue;
      }
      const val = obj[key];
      if (val && typeof val === "object") {
        // Avoid recursing into huge non-ad arrays/maps (like streamingData)
        if (key === "streamingData" || key === "storyboards" || key === "captions") continue;
        stripAdsDeep(val, depth + 1);
      }
    }
    return obj;
  }

  // 1. Intercept window.ytInitialPlayerResponse & ytInitialData assignment
  function trapGlobal(propName) {
    try {
      let current = window[propName];
      if (current && typeof current === "object" && isEnabled()) {
        stripAdsDeep(current);
      }
      Object.defineProperty(window, propName, {
        configurable: true,
        enumerable: true,
        get() {
          return current;
        },
        set(val) {
          current = val && typeof val === "object" && isEnabled() ? stripAdsDeep(val) : val;
        },
      });
    } catch {}
  }

  trapGlobal("ytInitialPlayerResponse");
  trapGlobal("ytInitialData");

  // 2. Patch JSON.parse for YouTube SPA player/browse payloads
  try {
    const origParse = JSON.parse;
    JSON.parse = function (text, reviver) {
      const parsed = origParse.call(this, text, reviver);
      if (
        isEnabled() &&
        parsed &&
        typeof parsed === "object" &&
        ("adPlacements" in parsed || "playerAds" in parsed || "adSlots" in parsed)
      ) {
        try {
          stripAdsDeep(parsed);
        } catch {}
      }
      return parsed;
    };
  } catch {}

  // 3. Patch Response.prototype.json for /youtubei/v1/player, /next, /browse, /search
  try {
    const origJson = Response.prototype.json;
    Response.prototype.json = function () {
      const p = origJson.apply(this, arguments);
      const u = String(this.url || "");
      if (
        !u ||
        (!u.includes("/youtubei/v1/player") &&
          !u.includes("/youtubei/v1/next") &&
          !u.includes("/youtubei/v1/browse") &&
          !u.includes("/youtubei/v1/search"))
      ) {
        return p;
      }
      return p.then((data) => {
        if (isEnabled() && data && typeof data === "object") {
          try {
            stripAdsDeep(data);
          } catch {}
        }
        return data;
      });
    };
  } catch {}
})();
