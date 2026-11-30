// Gramiqo v3.4.3 — popup.js
const DEFAULTS = {
  adblockEnabled: true,
  downloadBtn: true,
  showMp3: true,
  videoScrubber: true,
  videoSearch: true,
  ytEnabled: true,
  useHelper: true,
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

  paintHelperStatus();
  paintUpdateStatus();

  const installBtn = document.getElementById("gqInstallHelper");
  if (installBtn) {
    installBtn.addEventListener("click", () => {
      try {
        chrome.downloads.download(
          {
            url: chrome.runtime.getURL("helper/Setup-Gramiqo-Helper.bat"),
            filename: "Gramiqo-Helper-Setup.bat",
            saveAs: false,
            conflictAction: "uniquify",
          },
          (id) => {
            if (id == null) {
              alert(
                "Could not download the helper installer. Please run helper/Setup-Gramiqo-Helper.bat from the extension folder."
              );
            }
          }
        );
      } catch {
        alert("Could not download the helper installer.");
      }
    });
  }
});

function paintUpdateStatus() {
  try {
    chrome.runtime.sendMessage({ type: "GRAMI_CHECK_UPDATE" }, (res) => {
      if (chrome.runtime.lastError || !res?.ok || !res.version) return;
      const row = document.getElementById("gqUpdateRow");
      const label = document.getElementById("gqUpdateText");
      const button = document.getElementById("gqGetUpdate");
      if (!row || !label || !button) return;
      label.textContent = `Gramiqo v${res.version} is ready`;
      button.addEventListener("click", () => {
        chrome.downloads.download({
          url: `https://gramiqo.vercel.app/gramiqo-extension.zip?v=${encodeURIComponent(res.version)}`,
          filename: `Gramiqo-v${res.version}.zip`,
          saveAs: true,
          conflictAction: "uniquify",
        });
      });
      row.style.display = "grid";
    });
  } catch {}
}

function paintHelperStatus() {
  const dot = document.getElementById("gqHelperDot");
  const txt = document.getElementById("gqHelperText");
  if (!dot || !txt) return;

  const paint = (status) => {
    if (status?.ok) {
      dot.classList.remove("off");
      const bits = [];
      if (status.ytdlp) bits.push(`yt-dlp ${status.ytdlp}`);
      bits.push(status.ffmpeg ? "ffmpeg ✓" : "ffmpeg ✗");
      bits.push(status.curl_cffi ? "curl_cffi ✓" : "curl_cffi ✗");
      txt.textContent = `Helper online · ${bits.join(" · ")}`;
      const row = document.getElementById("gqHelperInstallRow");
      if (row) row.style.display = "none";
    } else {
      dot.classList.add("off");
      txt.textContent = "Helper offline — in-browser engine active";
      const row = document.getElementById("gqHelperInstallRow");
      if (row) row.style.display = "";
    }
  };

  try {
    chrome.runtime.sendMessage({ type: "GRAMI_HELPER_STATUS", force: true }, (res) => {
      if (chrome.runtime.lastError) return paint(null);
      paint(res?.status || null);
    });
  } catch {
    paint(null);
  }
}
