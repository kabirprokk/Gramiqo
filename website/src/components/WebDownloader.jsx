import React, { useEffect, useState, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Download,
  Music,
  Loader2,
  ArrowRight,
  Check,
  AlertCircle,
  ExternalLink,
} from "lucide-react";

const EASE = [0.22, 1, 0.36, 1];

function isValidMediaUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    if (h === "instagram.com" || h.endsWith(".instagram.com")) {
      return /\/(p|reel|reels|tv)\/[A-Za-z0-9_-]{5,}/.test(u.pathname) || /\/stories\//.test(u.pathname);
    }
    if (h === "youtu.be") return /^\/[A-Za-z0-9_-]{8,15}/.test(u.pathname);
    if (h === "youtube.com" || h.endsWith(".youtube.com")) {
      return Boolean(u.searchParams.get("v")) || /^\/shorts\/[A-Za-z0-9_-]{8,15}/.test(u.pathname);
    }
    return false;
  } catch {
    return false;
  }
}

export function WebDownloader({ standalone = false, initialParams = {} }) {
  const [url, setUrl] = useState(initialParams.url || "");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState({ type: "idle", text: "" });
  const [result, setResult] = useState(null);
  const [savingIdx, setSavingIdx] = useState(null);
  const bootedRef = useRef(false);

  const saveMediaFile = async (mediaUrl, filename, idx = 0) => {
    setSavingIdx(idx);
    const safeName = String(filename || `gramiqo-${Date.now()}.mp4`).slice(0, 110);
    try {
      const res = await fetch(mediaUrl, { credentials: "omit", referrerPolicy: "no-referrer" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const blob = await res.blob();
      if (!blob || blob.size < 1024) throw new Error("empty");
      const obj = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = obj;
      a.download = safeName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(obj), 15000);
      setStatus({ type: "ok", text: "Saved to Downloads" });
    } catch {
      window.open(mediaUrl, "_blank", "noopener");
      setStatus({ type: "ok", text: "Opened file in a new tab — press Ctrl+S to save" });
    } finally {
      setTimeout(() => setSavingIdx(null), 1100);
    }
  };

  const resolveLink = async (targetUrl, autoSave = false, customName = "") => {
    const clean = String(targetUrl || "").trim();
    if (!isValidMediaUrl(clean)) {
      setStatus({ type: "err", text: "Paste a public Instagram or YouTube URL" });
      return;
    }
    setLoading(true);
    setResult(null);
    setStatus({
      type: "info",
      text: autoSave ? "Fetching full-quality stream from extension" : "Fetching original stream",
    });

    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 20000);
      const res = await fetch(`/api/resolve?url=${encodeURIComponent(clean)}`, {
        signal: ctrl.signal,
      });
      clearTimeout(t);
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        const err = data?.error || `HTTP ${res.status}`;
        const label = data?.author ? ` (@${data.author})` : "";
        setStatus({
          type: "err",
          text: /private|login/i.test(err)
            ? `Instagram gated anonymous server downloads for this Reel${label}. Open it with the Gramiqo Chrome extension for instant 1-click 1080p MP4 / 320k MP3.`
            : `Could not resolve that link (${err})`,
        });
        return;
      }
      setResult(data);
      setStatus({
        type: "ok",
        text: data.type === "video" ? "Original MP4 ready" : "Original media ready",
      });
      if (autoSave) {
        // Never auto-save a silent DASH track — prefer a muxed/progressive file.
        const pick =
          (data.medias || []).find((m) => m?.url && !m.videoOnly) || data.medias?.[0];
        if (pick?.url) {
          const ext = data.type === "video" ? ".mp4" : ".jpg";
          setTimeout(() => {
            saveMediaFile(pick.url, customName || `gramiqo-${Date.now()}${ext}`, 0);
          }, 300);
        }
      }
    } catch {
      setStatus({ type: "err", text: "Request failed — try again" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    const { url: pUrl, mid, auto, fn } = initialParams;
    if (mid && /^https?:\/\//.test(mid)) {
      const isVid = /\.mp4(\?|#|$)/i.test(mid) || /video/i.test(mid);
      setResult({
        ok: true,
        type: isVid ? "video" : "image",
        title: "Extension handoff",
        author: "",
        thumbnail: isVid ? "" : mid,
        medias: [{ url: mid, kind: isVid ? "video" : "image", quality: isVid ? "Original MP4" : "Original JPG", width: 1080 }],
      });
      setStatus({ type: "ok", text: "Direct file ready" });
      if (auto === "1") {
        setTimeout(() => saveMediaFile(mid, fn || `gramiqo-${Date.now()}${isVid ? ".mp4" : ".jpg"}`, 0), 300);
      }
      return;
    }
    if (pUrl) resolveLink(pUrl, auto === "1", fn || "");
  }, []);

  return (
    <div className={standalone ? "mx-auto w-full max-w-xl" : "w-full"}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          resolveLink(url, false, "");
        }}
        className="flex flex-col gap-3 sm:flex-row"
      >
        <input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://www.instagram.com/reel/… or youtube.com/watch?v=…"
          aria-label="Instagram or YouTube link"
          className="h-11 flex-1 rounded-[10px] border border-[#efe9de]/12 bg-[#262421] px-4 text-[14px] text-[#efe9de] placeholder:text-[#8a847a] outline-none transition-colors duration-150 focus:border-[#efe9de]/35"
        />
        <button
          type="submit"
          disabled={loading}
          className="inline-flex h-11 items-center justify-center gap-2 rounded-[10px] bg-[#efe9de] px-5 text-[14px] font-medium text-[#12110f] transition-colors duration-150 hover:bg-white active:scale-[0.98] disabled:opacity-60 cursor-pointer"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
              <span>Fetching</span>
            </>
          ) : (
            <>
              <span>Fetch</span>
              <ArrowRight className="h-4 w-4" strokeWidth={1.5} />
            </>
          )}
        </button>
      </form>

      <AnimatePresence mode="wait">
        {status.text && (
          <motion.div
            key={status.text}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: EASE }}
            className={`mt-3 flex items-center gap-2 text-[13px] ${
              status.type === "err"
                ? "text-[#e5484d]"
                : status.type === "ok"
                ? "text-[#4cc38a]"
                : "text-[#aaa398]"
            }`}
          >
            {status.type === "err" ? (
              <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.5} />
            ) : status.type === "ok" ? (
              <Check className="h-4 w-4 shrink-0" strokeWidth={1.5} />
            ) : (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.5} />
            )}
            <span>{status.text}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {result && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22, ease: EASE }}
            className="mt-5 overflow-hidden rounded-[12px] border border-[#efe9de]/10 bg-[#1c1a18]"
          >
            {result.thumbnail && (
              <div className="max-h-64 overflow-hidden bg-[#12110f]">
                <img
                  src={result.thumbnail}
                  alt={result.title || "Post preview"}
                  referrerPolicy="no-referrer"
                  className="h-full max-h-64 w-full object-cover"
                />
              </div>
            )}
            <div className="border-b border-[#efe9de]/8 px-4 py-3">
              <div className="truncate text-[14px] font-medium text-[#efe9de]">
                {result.title || "Media ready"}
              </div>
              {result.author && (
                <div className="mt-0.5 text-[12px] text-[#8a847a]">@{result.author}</div>
              )}
            </div>
            <div className="divide-y divide-[#efe9de]/8">
              {(result.medias || []).map((m, idx) => (
                <div key={idx} className="flex items-center justify-between gap-4 px-4 py-3">
                  <div>
                    <div className="text-[13px] font-medium text-[#efe9de]">
                      {m.quality || (result.type === "video" ? "Original MP4" : "Original JPG")}
                    </div>
                    <div className="font-mono text-[12px] text-[#8a847a] tabular-nums">
                      {m.kind === "audio"
                        ? "Best bitrate audio"
                        : m.videoOnly
                        ? "Silent track — use the extension or helper to mux"
                        : m.width
                        ? `${m.width}px original`
                        : "Original file"}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        saveMediaFile(
                          m.url,
                          `gramiqo-${Date.now()}${m.kind === "audio" ? ".m4a" : result.type === "video" ? ".mp4" : ".jpg"}`,
                          idx
                        )
                      }
                      className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[#c83e18] px-3 text-[13px] font-medium text-white transition-colors duration-150 hover:bg-[#ad3412] active:scale-[0.98] cursor-pointer"
                    >
                      {savingIdx === idx ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
                      ) : m.kind === "audio" ? (
                        <Music className="h-3.5 w-3.5" strokeWidth={1.5} />
                      ) : (
                        <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
                      )}
                      <span>Save</span>
                    </button>
                    <a
                      href={m.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-[#efe9de]/12 text-[#aaa398] transition-colors duration-150 hover:border-[#efe9de]/30 hover:text-[#efe9de]"
                      aria-label="Open direct link"
                    >
                      <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.5} />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
