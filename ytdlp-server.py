#!/usr/bin/env python3
"""Gramiqo v2.0 local yt-dlp bridge (optional, instant full-quality MP4 & MP3).

Usage:
  1. pip install yt-dlp
  2. python ytdlp-server.py
  3. Click MP4 or MP3 on any Instagram video — downloads directly to ~/Downloads/Gramiqo.

Security: binds 127.0.0.1 only, strict origin allowlist, sanitized filenames, no shell=True.
"""
import http.server
import json
import os
import re
import shutil
import subprocess
import urllib.parse

HOST = "127.0.0.1"
PORT = 8765
DOWNLOADS = os.path.join(os.path.expanduser("~"), "Downloads", "Gramiqo")
ALLOWED_ORIGINS = {
    "https://www.instagram.com",
    "https://instagram.com",
    "https://www.youtube.com",
    "https://youtube.com",
    "https://m.youtube.com",
    "https://gramiqo.vercel.app",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
}

SAFE = re.compile(r"[^A-Za-z0-9._-]+").sub


def safe_filename(name: str, fmt: str = "mp4"):
    ext = "mp3" if fmt == "mp3" else "mp4"
    name = (name or "").strip() or f"gramiqo-%(id)s.{ext}"
    name = os.path.basename(name)
    name = SAFE("-", name)[:120]
    name = re.sub(r"\.[a-z0-9]{2,5}$", "", name, flags=re.I)
    return f"{name}.{ext}"


def valid_media_url(url: str) -> bool:
    try:
        p = urllib.parse.urlparse(url)
        if p.scheme not in ("http", "https"):
            return False
        host = (p.netloc or "").lower()
        return (
            host == "instagram.com"
            or host.endswith(".instagram.com")
            or host == "youtube.com"
            or host.endswith(".youtube.com")
            or host == "youtu.be"
        )
    except Exception:
        return False


class Handler(http.server.BaseHTTPRequestHandler):
    server_version = "GramiqoBridge/2.0"

    def log_message(self, *a):
        pass

    def _cors(self):
        origin = self.headers.get("Origin") or ""
        if origin in ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")

    def _json(self, code, obj):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        if self.path.rstrip("/") in ("", "/", "/gramiqo", "/health"):
            return self._json(200, {"ok": True, "service": "gramiqo-yt-dlp-bridge", "version": "2.0"})
        return self._json(404, {"ok": False})

    def do_POST(self):
        if self.path.rstrip("/") not in ("/gramiqo", "/"):
            return self._json(404, {"ok": False})
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except Exception:
            length = 0
        if length <= 0 or length > 4096:
            return self._json(400, {"ok": False, "error": "bad-body"})
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8", "ignore"))
        except Exception:
            return self._json(400, {"ok": False, "error": "bad-json"})

        url = str(payload.get("url") or "")
        if not valid_media_url(url):
            return self._json(400, {"ok": False, "error": "bad-url"})

        fmt = "mp3" if str(payload.get("format") or "").lower() == "mp3" else "mp4"
        fname = safe_filename(str(payload.get("filename") or ""), fmt)
        os.makedirs(DOWNLOADS, exist_ok=True)
        out = os.path.join(DOWNLOADS, fname)

        ytdlp = shutil.which("yt-dlp") or shutil.which("yt-dlp.exe")
        if not ytdlp:
            return self._json(
                200,
                {"ok": False, "saved": False, "error": "yt-dlp not on PATH (pip install yt-dlp)"},
            )

        # Optional clip trimming (*start-end in seconds)
        trim_flags = []
        try:
            st = payload.get("start")
            en = payload.get("end")
            if st is not None and en is not None:
                st_f = max(0.0, float(st))
                en_f = float(en)
                if en_f > st_f + 0.25:
                    trim_flags = ["--download-sections", f"*{st_f:.2f}-{en_f:.2f}", "--force-keyframes-at-cuts"]
        except Exception:
            trim_flags = []

        if fmt == "mp3":
            base_flags = ["-x", "--audio-format", "mp3", "--audio-quality", "0", "--no-playlist", *trim_flags, "-o", out]
        else:
            base_flags = ["-f", "bv*[ext=mp4]+ba[ext=m4a]/bv*+ba/b", "--merge-output-format", "mp4", "--no-playlist", *trim_flags, "-o", out]

        cmds = [
            [ytdlp, "--cookies-from-browser", "chrome", *base_flags, url],
            [ytdlp, *base_flags, url],
        ]
        last_err = ""
        for cmd in cmds:
            try:
                proc = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
                if proc.returncode == 0 and os.path.exists(out):
                    return self._json(200, {"ok": True, "saved": True, "file": out, "format": fmt})
                last_err = (proc.stderr or proc.stdout or "")[-300:]
            except subprocess.TimeoutExpired:
                last_err = "yt-dlp timed out"
            except Exception as e:
                last_err = str(e)[:200]
        return self._json(200, {"ok": False, "saved": False, "error": last_err or "download failed"})


if __name__ == "__main__":
    os.makedirs(DOWNLOADS, exist_ok=True)
    print(f"Gramiqo v2.0 yt-dlp bridge running at http://{HOST}:{PORT}/gramiqo")
    print(f"Full-quality MP4 & MP3 downloads -> {DOWNLOADS}")
    http.server.HTTPServer((HOST, PORT), Handler).serve_forever()
