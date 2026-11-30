# Gramiqo v3.4.4

A Manifest V3 browser extension for desktop `instagram.com` and `youtube.com`.

Everything runs **in the browser by default** — no account, no server, no build step, no install.
Works on any PC (Windows, macOS, Linux) out of the box.
Optionally pair it with the **Local HD Helper** and downloads become dramatically faster
and always true 1080p (details below).

| Feature | Where |
|---|---|
| 1-click full-quality **MP4** + **320kbps MP3** on Instagram Reels, feed videos, Explore dialogs & Stories | Instagram |
| **5-column live Reels/video search** inside Instagram's own search | Instagram |
| **Click & drag time bar** on Reels | Instagram |
| YouTube **MP4 / 320k MP3** with a **2-handle clip trimmer** (download any exact segment) | YouTube |
| **Ad blocker** — YouTube player ad-stripping + 163 declarativeNetRequest rules + cosmetic cleanup | Everywhere |
| Web downloader (`/d.html`) for pasting a link | gramiqo.vercel.app |

---

## Install (60 seconds)

1. Download the [latest ZIP](https://github.com/kabirprokk/Gramiqo/archive/refs/heads/main.zip) (or `git clone`).
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the folder containing `manifest.json`.
4. Open or refresh `instagram.com` / `youtube.com`.

Requires Chrome **111+** (`world: "MAIN"` content scripts).

### Updates

The extension checks `gramiqo.vercel.app/version.json` every six hours and when
you open the popup. If a newer version is available, an **UP** badge appears
and the popup offers the current ZIP. Extract it over the same extension folder,
then click **Reload** on `chrome://extensions`. The website build generates the
ZIP and version file from the current source and `manifest.json` version.

Chrome does not silently install updates for extensions loaded with **Load
unpacked**. Automatic installation is available only through a supported
extension host (normally the Chrome Web Store, or enterprise managed hosting).
Increase `manifest.json`'s version for every release.

---

## Local HD Helper — the fast path (optional, recommended)

The extension can only see what Instagram/YouTube already shipped to the tab. The helper
resolves the **real** streams natively and downloads them with a proper pipeline:

* **YouTube** — `yt-dlp` + `yt-dlp-ejs` on the local **Node.js** runtime (`--js-runtimes node`)
  solves the n-parameter/signature obfuscation, with multi-client rotation
  (`android_vr, tv, mweb, ios, web`) and PO-token-free fast passes.
* **Instagram / Facebook** — `curl_cffi` BoringSSL **TLS/HTTP2 fingerprint impersonation**
  (`--impersonate chrome`) passes anti-bot checks; your browser cookies are exported so
  login-gated posts resolve too.
* **Adaptive HD** — pulls split DASH (`bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]`,
  progressive fallbacks) and **losslessly container-muxes** to MP4 with ffmpeg
  (`--merge-output-format mp4`) — no video re-encoding.
* **Audio** — extracted straight to **320 kbps MP3** via ffmpeg.
* **Throughput** — 8 parallel fragments (`--concurrent-fragments 8`), 10 MB HTTP range
  chunks (`--http-chunk-size 10M`), 512 KB buffers (`--buffer-size 512K`), IPv4 socket
  pinning (`--force-ipv4`), and no intermediate files (`--no-part --no-cache-dir`).
* **Concurrency** — up to **4 worker jobs** (`MAX_CONCURRENT_DOWNLOADS`), finished files
  streamed back over **HTTP 206 Partial Content**.

### Setup

```bat
cd helper
Setup-Gramiqo-Helper.bat
```

That installs `yt-dlp[default,curl-cffi]`, `yt-dlp-ejs` and `imageio-ffmpeg`, starts the
helper hidden on `127.0.0.1:8765`, and registers it to auto-start with Windows.

The popup shows a live status line:

```
Helper online · yt-dlp 2026.11.23 · ffmpeg ✓ · curl_cffi ✓
```

Toggle it any time with **Local HD Helper** in the popup. When the helper is offline the
extension silently falls back to its in-browser engine, so nothing ever breaks.

### Security

Binds `127.0.0.1` only. Mutating requests require an `X-Gramiqo` header and a
`chrome-extension://` origin, URLs are allow-listed to YouTube/Instagram/Facebook, there is
no `shell=True`, job IDs are random tokens, and temp files are deleted automatically.

---

## How the in-browser engine works (no helper)

1. **MAIN-world taps** (`page-tap.js`, `yt-tap.js`) hook `fetch`/`XMLHttpRequest`, read SSR
   JSON payloads and walk React Fiber props — zero mutation of the site.
2. **Quality is measured, never guessed.** `background.js` decodes Instagram's `efg`
   `vencode_tag`, reads exact stream size from `Content-Range`, and strips
   `bytestart`/`byteend` so a 360p ABR startup chunk can never beat the 1080p stream.
3. **Escalation ladder** for Instagram: Fiber tap → `/api/v1/media/{id}/info/` →
   `/reel/{code}/` SSR `video_dash_manifest` → `og:video` → network memory.
4. **Lossless mux** of DASH video + AAC audio via `vendor/mp4-muxer.min.js` (a Mediabunny
   bundle exposing `window.GramiqoMux`), with silent fallback to progressive MP4.
5. **320 kbps MP3** is encoded on-device by `vendor/lame.min.js`.
6. **YouTube** additionally rebuilds split MSE `SourceBuffer.appendBuffer` byte streams
   (MP4 `moof`/`mdat`, WebM clusters) to recover true 1080p/1440p/4K from the player's own
   buffer — immune to 403s and SABR/UMP splits.
7. **Search** replays Instagram's own captured keyword GraphQL (`doc_id` + `variables`)
   live as you type.

---

## Project layout

```
manifest.json          MV3 manifest (v3.4.4, min Chrome 111)
background.js          Helper bridge, webRequest capture, verified downloads, byte relay
download-core.js       Helper-first resolver + in-browser 1080p DASH mux + 320k MP3
content.js / .css      Viewport-tracked MP4 | MP3 pill + draggable Reel time bar
search.js / .css       5-column live Reels search inside IG Search
page-tap.js            MAIN-world IG tap (SSR JSON, fetch/XHR, React Fiber, GraphQL replay)
yt-content.js / .css   YouTube dock: MP4/MP3 + 2-handle trimmer
yt-tap.js              MAIN-world YT tap (MSE byte reassembly, 1080p auto-buffer, InnerTube)
yt-adblock.js          MAIN-world YouTube ad payload stripper
adblock-all.js / .css  Universal cosmetic + dynamic ad cleanup
popup.html/css/js      Six toggles + live helper status
icons.js               Inline SVG icons
icons/                 16/48/128px PNGs + logo.svg
rules/                 163 declarativeNetRequest block rules
vendor/                lame.min.js (MP3 encoder), mp4-muxer.min.js (Mediabunny muxer)
helper/                Local HD Helper: yt-dlp + curl_cffi + ffmpeg (optional)
api/resolve.js         Vercel serverless resolver for the web downloader
website/               React + Vite + Tailwind v4 + Framer Motion landing page & /d.html
```

---

## Website (`website/`)

```bash
cd website
npm install
npm run dev    # local preview (proxies /api to production)
npm run build  # production build -> website/dist
```

The build also regenerates `website/public/gramiqo-extension.zip` from the real extension
files, so the downloadable ZIP can never go stale.

---

## License

MIT — see [LICENSE](LICENSE).
