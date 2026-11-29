#!/usr/bin/env python3
"""Gramiqo Helper v1 - local download engine (yt-dlp + EJS/Node + curl_cffi + ffmpeg).

The Gramiqo browser extension talks to this helper through its background worker.
Pipeline (same stack as OSIEN apps):
  * YouTube : yt-dlp + yt-dlp-ejs on local Node (--js-runtimes node), multi-client rotation
              (android_vr, tv, mweb, ios, web) to solve n/signature + PO-token gates.
  * Instagram/Facebook : curl_cffi BoringSSL TLS/HTTP2 impersonation (--impersonate chrome).
  * Video : bestvideo[<=1080][mp4] + bestaudio[m4a] lossless-muxed into MP4 (no re-encode).
  * Audio : extracted straight to 320k MP3 via ffmpeg.
  * Speed : 8 parallel fragments, 10M range chunks, 512K buffers, IPv4 pinning,
            --no-part / --no-cache-dir, up to 4 concurrent jobs, finished files served
            with HTTP 206 range streaming.

Security: binds 127.0.0.1 only. Mutating requests need the X-Gramiqo header (forces a CORS
preflight that is only answered for chrome-extension:// origins), URLs are allow-listed,
no shell=True, job ids are random tokens, temp files are deleted automatically.
"""
import http.server
import json
import os
import re
import secrets
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse

VERSION = "1.0.0"
HOST = "127.0.0.1"
PORT = 8765
MAX_CONCURRENT_DOWNLOADS = 4
JOB_TTL_SEC = 15 * 60
WORK_ROOT = os.path.join(tempfile.gettempdir(), "gramiqo-helper")

ALLOWED_HOSTS = (
    "youtube.com", "youtu.be", "youtube-nocookie.com",
    "instagram.com", "facebook.com", "fb.watch",
)
# YouTube now gates most https formats behind GVS PO tokens. web_embedded still serves a
# token-free 1080p HLS ladder, android_vr serves token-free DASH on many videos. The fast
# pass tries those two; the rotation pass adds every other client (tv, mweb, ios, web...).
YT_CLIENTS_FAST = "web_embedded,android_vr"
YT_CLIENTS_ROTATE = "web_embedded,android_vr,tv,mweb,ios,web_safari,web"
FORMAT_VIDEO = (
    "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/"
    "bestvideo[height<=1080]+bestaudio/"
    "best[height<=1080][ext=mp4]/best[height<=1080]/best"
)

JOBS = {}
JOBS_LOCK = threading.Lock()
SLOTS = threading.BoundedSemaphore(MAX_CONCURRENT_DOWNLOADS)


# --------------------------------------------------------------------------- tooling


def find_ytdlp_cmd():
    exe = shutil.which("yt-dlp") or shutil.which("yt-dlp.exe")
    if exe:
        return [exe]
    try:
        import yt_dlp  # noqa: F401
        return [sys.executable, "-m", "yt_dlp"]
    except Exception:
        return None


def find_ffmpeg():
    exe = shutil.which("ffmpeg") or shutil.which("ffmpeg.exe")
    if exe:
        return exe
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return None


def has_module(name):
    try:
        __import__(name)
        return True
    except Exception:
        return False


def tool_report():
    cmd = find_ytdlp_cmd()
    version = ""
    if cmd:
        try:
            version = subprocess.run(cmd + ["--version"], capture_output=True, text=True, timeout=20).stdout.strip()
        except Exception:
            version = ""
    return {
        "ok": True,
        "service": "gramiqo-helper",
        "version": VERSION,
        "ytdlp": version or None,
        "ffmpeg": bool(find_ffmpeg()),
        "node": bool(shutil.which("node")),
        "ejs": has_module("yt_dlp_ejs"),
        "curl_cffi": has_module("curl_cffi"),
        "maxConcurrent": MAX_CONCURRENT_DOWNLOADS,
    }


def allowed_url(url):
    try:
        p = urllib.parse.urlparse(url)
        if p.scheme not in ("http", "https"):
            return False
        host = (p.hostname or "").lower()
        return any(host == h or host.endswith("." + h) for h in ALLOWED_HOSTS)
    except Exception:
        return False


def host_kind(url):
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    if "youtu" in host:
        return "youtube"
    if "instagram" in host:
        return "instagram"
    return "facebook"


# --------------------------------------------------------------------------- jobs


def new_job(payload):
    jid = secrets.token_urlsafe(12)
    job = {
        "id": jid,
        "state": "queued",
        "pct": 0.0,
        "stage": "queued",
        "error": "",
        "file": "",
        "dir": os.path.join(WORK_ROOT, jid),
        "created": time.time(),
        "format": payload["format"],
    }
    with JOBS_LOCK:
        JOBS[jid] = job
    return job


def write_cookies(job, cookies):
    """cookies: list of {domain,path,secure,expirationDate,name,value} from chrome.cookies."""
    if not cookies:
        return None
    path = os.path.join(job["dir"], "cookies.txt")
    lines = ["# Netscape HTTP Cookie File"]
    for c in cookies[:600]:
        try:
            dom = str(c.get("domain") or "")
            if not dom or not any(dom.lstrip(".").endswith(h) for h in ALLOWED_HOSTS):
                continue
            sub = "TRUE" if dom.startswith(".") else "FALSE"
            secure = "TRUE" if c.get("secure") else "FALSE"
            exp = int(c.get("expirationDate") or 0)
            name = str(c.get("name") or "").replace("\t", " ").replace("\n", "")
            value = str(c.get("value") or "").replace("\t", " ").replace("\n", "")
            lines.append("\t".join([dom, sub, str(c.get("path") or "/"), secure, str(exp), name, value]))
        except Exception:
            continue
    if len(lines) <= 1:
        return None
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(lines) + "\n")
    return path


def build_cmd(job, payload, cookie_path, clients=YT_CLIENTS_FAST):
    base = find_ytdlp_cmd()
    kind = host_kind(payload["url"])
    fmt = payload["format"]
    out_tpl = os.path.join(job["dir"], "out.%(ext)s")

    cmd = list(base) + [
        "--no-playlist", "--no-warnings", "--newline",
        "--concurrent-fragments", "8",
        "--http-chunk-size", "10M",
        "--buffer-size", "512K",
        "--force-ipv4",
        "--no-part", "--no-cache-dir", "--no-mtime",
        "--retries", "6", "--fragment-retries", "6",
        "--progress-template", "download:GQP|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s",
        "-o", out_tpl,
    ]

    ffmpeg = find_ffmpeg()
    if ffmpeg:
        cmd += ["--ffmpeg-location", ffmpeg]

    if kind == "youtube":
        if shutil.which("node") and has_module("yt_dlp_ejs"):
            cmd += ["--js-runtimes", "node"]
        cmd += ["--extractor-args", f"youtube:player_client={clients}"]
    elif has_module("curl_cffi"):
        cmd += ["--impersonate", "chrome"]

    if cookie_path:
        cmd += ["--cookies", cookie_path]

    try:
        st = payload.get("start")
        en = payload.get("end")
        if st is not None and en is not None and float(en) > float(st) + 0.25:
            cmd += ["--download-sections", f"*{max(0.0, float(st)):.2f}-{float(en):.2f}"]
    except Exception:
        pass

    if fmt == "mp3":
        cmd += ["-f", "bestaudio[ext=m4a]/bestaudio/best", "-x", "--audio-format", "mp3", "--audio-quality", "320K"]
    else:
        cmd += ["-f", FORMAT_VIDEO, "--merge-output-format", "mp4"]

    cmd.append(payload["url"])
    return cmd


def run_ytdlp(job, cmd):
    proc = subprocess.Popen(
        cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    tail = []
    stream_idx = 0
    last_pct = 0.0
    for line in proc.stdout:
        line = line.rstrip()
        if line.startswith("GQP|"):
            try:
                _, done, total, est = line.split("|")
                done = float(done) if done not in ("NA", "None") else 0.0
                tot = float(total) if total not in ("NA", "None") else (float(est) if est not in ("NA", "None") else 0.0)
                if tot > 0:
                    pct = min(99.0, done * 100.0 / tot)
                    if pct + 20 < last_pct:
                        stream_idx += 1
                    last_pct = pct
                    job["pct"] = min(99.0, pct if job["format"] == "mp3" else (pct * 0.8 if stream_idx == 0 else 80 + pct * 0.2))
                    job["stage"] = "downloading"
            except Exception:
                pass
        else:
            if "[Merger]" in line or "[ExtractAudio]" in line or "[VideoRemuxer]" in line:
                job["stage"] = "muxing"
                job["pct"] = max(job["pct"], 96.0)
            tail.append(line)
            tail = tail[-14:]
    proc.wait()
    return proc.returncode, "\n".join(tail)


def pick_output(job):
    want = ".mp3" if job["format"] == "mp3" else ".mp4"
    try:
        files = [f for f in os.listdir(job["dir"]) if f.startswith("out.") and not f.endswith((".part", ".ytdl"))]
    except Exception:
        return ""
    files.sort(key=lambda f: (not f.endswith(want), f))
    for f in files:
        full = os.path.join(job["dir"], f)
        if os.path.isfile(full) and os.path.getsize(full) > 4096:
            return full
    return ""


def worker(job, payload, cookies):
    with SLOTS:
        job["state"] = "running"
        job["stage"] = "starting"
        os.makedirs(job["dir"], exist_ok=True)
        if not find_ytdlp_cmd():
            job.update(state="error", error="yt-dlp is not installed (run start-helper again)")
            return
        cookie_path = write_cookies(job, cookies)
        if host_kind(payload["url"]) == "youtube":
            # fast pass (no cookies) -> full client rotation (+cookies when the browser sent them)
            attempts = [(YT_CLIENTS_FAST, None), (YT_CLIENTS_ROTATE, cookie_path)]
        else:
            attempts = [(YT_CLIENTS_FAST, cookie_path)]
        last = ""
        for clients, ck in attempts:
            job["pct"] = 0.0
            try:
                code, tail = run_ytdlp(job, build_cmd(job, payload, ck, clients))
            except Exception as exc:  # noqa: BLE001
                code, tail = 1, str(exc)
            out = pick_output(job)
            if code == 0 and out:
                job.update(state="done", pct=100.0, stage="done", file=out)
                return
            last = tail
            for f in os.listdir(job["dir"]):
                if f.startswith("out."):
                    try:
                        os.remove(os.path.join(job["dir"], f))
                    except OSError:
                        pass
        job.update(state="error", error=(last or "download failed")[-400:])


def cleanup_loop():
    while True:
        time.sleep(60)
        now = time.time()
        stale = []
        with JOBS_LOCK:
            for jid, j in list(JOBS.items()):
                if now - j["created"] > JOB_TTL_SEC:
                    stale.append(JOBS.pop(jid))
        for j in stale:
            shutil.rmtree(j["dir"], ignore_errors=True)


# --------------------------------------------------------------------------- http


class Handler(http.server.BaseHTTPRequestHandler):
    server_version = "GramiqoHelper/" + VERSION
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def _origin_ok(self):
        origin = self.headers.get("Origin") or ""
        return origin == "" or origin.startswith("chrome-extension://")

    def _cors(self):
        origin = self.headers.get("Origin") or ""
        if origin.startswith("chrome-extension://"):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")

    def _json(self, code, obj):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.send_response(204)
        if self._origin_ok():
            self._cors()
            self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Gramiqo")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path in ("/", "/health", "/gramiqo"):
            if not self._origin_ok():
                return self._json(403, {"ok": False})
            return self._json(200, tool_report())
        m = re.match(r"^/job/([A-Za-z0-9_-]+)$", path)
        if m:
            if not self._origin_ok() or not self.headers.get("X-Gramiqo"):
                return self._json(403, {"ok": False})
            job = JOBS.get(m.group(1))
            if not job:
                return self._json(404, {"ok": False, "error": "unknown-job"})
            return self._json(200, {
                "ok": True, "state": job["state"], "pct": round(job["pct"], 1),
                "stage": job["stage"], "error": job["error"],
                "file": f"/file/{job['id']}" if job["state"] == "done" else "",
            })
        m = re.match(r"^/file/([A-Za-z0-9_-]+)$", path)
        if m:
            return self._serve_file(m.group(1))
        return self._json(404, {"ok": False})

    def _serve_file(self, jid):
        job = JOBS.get(jid)
        if not job or job["state"] != "done" or not os.path.isfile(job["file"]):
            return self._json(404, {"ok": False})
        full = job["file"]
        size = os.path.getsize(full)
        start, end = 0, size - 1
        rng = self.headers.get("Range")
        code = 200
        if rng:
            m = re.match(r"bytes=(\d*)-(\d*)$", rng.strip())
            if m:
                if m.group(1):
                    start = int(m.group(1))
                    end = int(m.group(2)) if m.group(2) else size - 1
                elif m.group(2):
                    start = max(0, size - int(m.group(2)))
                end = min(end, size - 1)
                if start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                code = 206
        ctype = "audio/mpeg" if full.endswith(".mp3") else "video/mp4"
        self.send_response(code)
        # Let extension pages / the service worker fetch these bytes too, not just
        # chrome.downloads (which needs no CORS). Without this the Blob fallback dies.
        self._cors()
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if code == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        with open(full, "rb") as fh:
            fh.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = fh.read(min(512 * 1024, left))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    break
                left -= len(chunk)

    def do_POST(self):
        if self.path.rstrip("/") != "/job":
            return self._json(404, {"ok": False})
        if not self._origin_ok() or not self.headers.get("X-Gramiqo"):
            return self._json(403, {"ok": False, "error": "forbidden"})
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except Exception:
            length = 0
        if length <= 0 or length > 2 * 1024 * 1024:
            return self._json(400, {"ok": False, "error": "bad-body"})
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8", "ignore"))
        except Exception:
            return self._json(400, {"ok": False, "error": "bad-json"})
        url = str(body.get("url") or "")
        if not allowed_url(url):
            return self._json(400, {"ok": False, "error": "bad-url"})
        payload = {
            "url": url,
            "format": "mp3" if str(body.get("format") or "").lower() == "mp3" else "mp4",
            "start": body.get("start"),
            "end": body.get("end"),
        }
        job = new_job(payload)
        threading.Thread(target=worker, args=(job, payload, body.get("cookies") or []), daemon=True).start()
        return self._json(200, {"ok": True, "id": job["id"]})

    def do_DELETE(self):
        m = re.match(r"^/job/([A-Za-z0-9_-]+)$", urllib.parse.urlparse(self.path).path)
        if not m or not self._origin_ok() or not self.headers.get("X-Gramiqo"):
            return self._json(403, {"ok": False})
        with JOBS_LOCK:
            job = JOBS.pop(m.group(1), None)
        if job:
            shutil.rmtree(job["dir"], ignore_errors=True)
        return self._json(200, {"ok": True})


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    shutil.rmtree(WORK_ROOT, ignore_errors=True)
    os.makedirs(WORK_ROOT, exist_ok=True)
    threading.Thread(target=cleanup_loop, daemon=True).start()
    rep = tool_report()
    print(f"Gramiqo Helper v{VERSION} on http://{HOST}:{PORT}")
    print(f"  yt-dlp   : {rep['ytdlp'] or 'MISSING'}")
    print(f"  ffmpeg   : {'ok' if rep['ffmpeg'] else 'MISSING'}")
    print(f"  node/EJS : {'ok' if rep['node'] and rep['ejs'] else 'MISSING (YouTube signatures need both)'}")
    print(f"  curl_cffi: {'ok' if rep['curl_cffi'] else 'MISSING (Instagram impersonation off)'}")
    try:
        Server((HOST, PORT), Handler).serve_forever()
    except OSError as exc:
        print(f"Cannot bind {HOST}:{PORT} - helper already running? ({exc})")


if __name__ == "__main__":
    main()
