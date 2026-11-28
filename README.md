# Gramiqo v2.0

A minimal, zero-bloat Manifest V3 browser extension for desktop `instagram.com` — focused strictly on two things done cleanly:

1. **1-Click Full-Quality MP4 & 320kbps MP3 Downloads** — A frosted-glass pill anchored cleanly to the top-right corner of every Instagram video (Reels, Feed videos, Explore dialogs, and Stories) with zero DOM mutation inside Instagram's React tree.
2. **Mobile-Style Video Search on Desktop** — Brings the 3-column 9:16 vertical Reels & video grid directly inside Instagram's Search section (`Top` · `Videos` · `Accounts` · `Tags`), with hover 1-click MP4 / MP3 downloads.

## Install (60 seconds)

1. Download the [latest ZIP](https://github.com/kabirprokk/Gramiqo/archive/refs/heads/main.zip) (or `git clone https://github.com/kabirprokk/Gramiqo.git`) and unzip.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the folder containing `manifest.json`.
4. Open or refresh `instagram.com`.

## Optional Local `yt-dlp` Bridge (for DASH-only / protected streams)

```bash
pip install yt-dlp
python ytdlp-server.py
```

When running locally on `127.0.0.1:8765`, Gramiqo automatically uses it for instant full-quality MP4 and 320k MP3 downloads directly to `~/Downloads/Gramiqo`.

## Website (`website/`)

Built with React, Vite, Tailwind CSS v4, Framer Motion, Radix UI, and Lucide Icons.

```bash
cd website
npm install
npm run dev    # local preview
npm run build  # production build -> website/dist
```

## Project Layout

```
manifest.json        MV3 extension manifest (v2.0.0)
background.js        Download queue, per-tab media memory, CORS-free audio byte relay
download-core.js     Full-quality MP4 resolver + on-device 320kbps MP3 encoder
content.js / .css    Zero-footprint viewport-tracked MP4 | MP3 pill on videos
search.js / .css     Mobile-style 3-column video search inside IG Search
popup.html/css/js    Minimal 3-toggle toolbar popup
icons.js             Inline SVG icons + Gramiqo monogram
icons/               New geometric Gramiqo SVG + 16/48/128px PNGs
vendor/lame.min.js   CSP-safe pure-JS 320kbps MP3 encoder
ytdlp-server.py      Optional local yt-dlp bridge (MP4 + MP3, CORS fixed)
website/             React + Tailwind + Framer Motion landing page & /d.html saver
```

## License

MIT — see [LICENSE](LICENSE).
