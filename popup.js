// Gramiqo v3.2.0 — popup.js
const DEFAULTS = {
  adblockEnabled: true,
  downloadBtn: true,
  showMp3: true,
  videoScrubber: true,
  videoSearch: true,
  ytEnabled: true,
};

document.addEventListener("DOMContentLoaded", async () => {
  try {
    const vEl = document.getElementById("gqVer");
    const ver = chrome.runtime.getManifest?.()?.version;
    if (vEl && ver) vEl.textContent = `v${ver}`;
  } catch {}

  let stored = { ...DEFAULTS };
  try {
    stored = await chrome.storage.sync.get(DEFAULTS);
  } catch {}

  for (const key of Object.keys(DEFAULTS)) {
    const el = document.getElementById(key);
    if (!el) continue;
    el.checked = stored[key] ?? DEFAULTS[key];
    el.addEventListener("change", () => {
      try {
        chrome.storage.sync.set({ [key]: el.checked });
      } catch {}
    });
  }

  document.getElementById("openInsta")?.addEventListener("click", () => {
    chrome.tabs.create({ url: "https://www.instagram.com/" });
  });

  document.getElementById("openWeb")?.addEventListener("click", () => {
    chrome.tabs.create({ url: "https://gramiqo.vercel.app/d.html" });
  });
});
