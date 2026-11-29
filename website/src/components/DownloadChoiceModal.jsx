import React, { useEffect, useState } from "react";
import { Download, X, Check, ArrowUpRight } from "lucide-react";
import { BrandMark } from "./BrandMark.jsx";

const INSTAGRAM_URL = "https://www.instagram.com/osien.dev/";
const YOUTUBE_URL = "https://www.youtube.com/@Osien-dev";
const OSIEN_HUB_URL = "https://osien.is-a.dev/";

const OSIEN_PRODUCTS = [
  {
    name: "OSIN",
    tag: "AI Coding CLI",
    desc: "Windows-first terminal AI coding workspace with diff review and multi-model support.",
    url: "https://osin.pages.dev/",
    badge: "Live",
  },
  {
    name: "OSIEN Memories",
    tag: "Windows App",
    desc: "Local-first desktop app to import and organize iPhone photos & videos by date.",
    url: "https://github.com/kabirprokk/OSIEN/tree/main/OSIEN-Memories",
    badge: "New",
  },
  {
    name: "OSIEN Launcher",
    tag: "Android App",
    desc: "OLED always-on charging display & launcher with real hardware battery telemetry.",
    url: "https://github.com/kabirprokk/OSIEN/tree/main/OSIEN-Launcher",
    badge: "New",
  },
  {
    name: "OSIEN Probe",
    tag: "Desktop · CLI · MCP",
    desc: "Offline static code and secret scanner for local folders and Git repositories.",
    url: "https://github.com/kabirprokk/OSIEN/tree/main/OSIEN-Probe",
    badge: "Active",
  },
];

function InstagramIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="2.5" width="19" height="19" rx="5" />
      <circle cx="12" cy="12" r="4.2" />
      <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

function YouTubeIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="currentColor" aria-hidden="true">
      <path d="M21.58 7.19a2.75 2.75 0 0 0-1.94-1.95C17.93 4.78 12 4.78 12 4.78s-5.93 0-7.64.46A2.75 2.75 0 0 0 2.42 7.2 28.8 28.8 0 0 0 2 12a28.8 28.8 0 0 0 .42 4.81 2.75 2.75 0 0 0 1.94 1.95c1.71.46 7.64.46 7.64.46s5.93 0 7.64-.46a2.75 2.75 0 0 0 1.94-1.95A28.8 28.8 0 0 0 22 12a28.8 28.8 0 0 0-.42-4.81ZM10 15.1V8.9L15.3 12 10 15.1Z" />
    </svg>
  );
}

export function DownloadChoiceModal({ open, onClose, zipUrl, zipFilename, version }) {
  const [downloaded, setDownloaded] = useState(false);
  const [followedIg, setFollowedIg] = useState(false);
  const [subbedYt, setSubbedYt] = useState(false);

  useEffect(() => {
    if (!open) {
      setDownloaded(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const triggerDownload = () => {
    const a = document.createElement("a");
    a.href = zipUrl;
    a.download = zipFilename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setDownloaded(true);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gq-dl-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        className="relative max-h-[92vh] w-full max-w-[560px] overflow-y-auto rounded-[18px] border border-[var(--line-strong)] bg-[var(--bg-card)] p-6 text-[var(--ink)] sm:p-7"
        style={{ boxShadow: "var(--inset-top), 0 28px 72px rgba(0,0,0,0.55)" }}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-[var(--ink-3)] transition-colors hover:bg-[var(--bg-raised)] hover:text-[var(--ink)] cursor-pointer"
          aria-label="Close"
        >
          <X className="h-4 w-4" strokeWidth={1.6} />
        </button>

        {/* Header */}
        <div className="flex items-center gap-2.5 pr-8">
          <BrandMark size={26} />
          <span className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">Gramiqo</span>
          <span className="rounded-[6px] border border-[var(--line)] bg-[var(--bg-raised)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-2)]">
            v{version}
          </span>
        </div>

        <h2
          id="gq-dl-modal-title"
          className="mt-4 text-[22px] font-medium leading-[1.2] tracking-[-0.02em] text-[var(--ink)]"
        >
          Ready to download
        </h2>
        <p className="mt-1.5 text-[14px] leading-[1.55] text-[var(--ink-2)]">
          Gramiqo is free and ad-free. If you enjoy it, follow OSIEN below to support future updates
          — completely optional.
        </p>

        {/* Primary Download CTA */}
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={triggerDownload}
            className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-[10px] bg-[var(--btn-primary-bg)] px-5 text-[14px] font-medium text-[var(--btn-primary-ink)] transition-colors duration-150 hover:bg-[var(--btn-primary-hover)] active:scale-[0.99] cursor-pointer"
          >
            {downloaded ? (
              <>
                <Check className="h-4 w-4" strokeWidth={2} />
                <span>Download started · {zipFilename}</span>
              </>
            ) : (
              <>
                <Download className="h-4 w-4" strokeWidth={1.7} />
                <span>Continue download ({zipFilename})</span>
              </>
            )}
          </button>
        </div>

        {/* Optional Follow Section */}
        <div className="mt-6 border-t border-[var(--line)] pt-5">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[var(--ink-2)]">Support OSIEN</span>
            <span className="font-mono text-[11px] text-[var(--ink-3)]">Optional</span>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <a
              href={INSTAGRAM_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setFollowedIg(true)}
              className="group flex items-center justify-between rounded-[11px] border border-[var(--line)] bg-[var(--bg-raised)] px-3.5 py-2.5 transition-colors duration-150 hover:border-[var(--line-strong)]"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--bg-card)] text-[var(--ink)] border border-[var(--line)]">
                  <InstagramIcon />
                </span>
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[var(--ink)] leading-tight">Instagram</div>
                  <div className="truncate font-mono text-[11px] text-[var(--ink-3)]">@osien.dev</div>
                </div>
              </div>
              <span
                className={`ml-2 shrink-0 rounded-[6px] px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  followedIg
                    ? "bg-[var(--ok)]/15 text-[var(--ok)]"
                    : "bg-[var(--bg-card)] text-[var(--ink)] border border-[var(--line)] group-hover:border-[var(--accent)] group-hover:text-[var(--accent)]"
                }`}
              >
                {followedIg ? "Opened ✓" : "Follow"}
              </span>
            </a>

            <a
              href={YOUTUBE_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setSubbedYt(true)}
              className="group flex items-center justify-between rounded-[11px] border border-[var(--line)] bg-[var(--bg-raised)] px-3.5 py-2.5 transition-colors duration-150 hover:border-[var(--line-strong)]"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--bg-card)] text-[var(--accent)] border border-[var(--line)]">
                  <YouTubeIcon />
                </span>
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[var(--ink)] leading-tight">YouTube</div>
                  <div className="truncate font-mono text-[11px] text-[var(--ink-3)]">@Osien-dev</div>
                </div>
              </div>
              <span
                className={`ml-2 shrink-0 rounded-[6px] px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  subbedYt
                    ? "bg-[var(--ok)]/15 text-[var(--ok)]"
                    : "bg-[var(--bg-card)] text-[var(--ink)] border border-[var(--line)] group-hover:border-[var(--accent)] group-hover:text-[var(--accent)]"
                }`}
              >
                {subbedYt ? "Opened ✓" : "Subscribe"}
              </span>
            </a>
          </div>
        </div>

        {/* More OSIEN Products */}
        <div className="mt-6 border-t border-[var(--line)] pt-5">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[var(--ink-2)]">More from OSIEN</span>
            <a
              href={OSIEN_HUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[12px] text-[var(--ink-3)] transition-colors hover:text-[var(--ink)]"
            >
              <span>osien.is-a.dev</span>
              <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.6} />
            </a>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {OSIEN_PRODUCTS.map((p) => (
              <a
                key={p.name}
                href={p.url}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex flex-col justify-between rounded-[11px] border border-[var(--line)] bg-[var(--bg)] p-3.5 transition-all duration-150 hover:border-[var(--line-strong)] hover:bg-[var(--bg-raised)]"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13.5px] font-medium text-[var(--ink)] group-hover:text-[var(--accent)] transition-colors">
                      {p.name}
                    </span>
                    <ArrowUpRight
                      className="h-3.5 w-3.5 shrink-0 text-[var(--ink-3)] transition-transform duration-150 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-[var(--ink)]"
                      strokeWidth={1.6}
                    />
                  </div>
                  <div className="mt-0.5 font-mono text-[10.5px] text-[var(--ink-3)]">
                    {p.tag}
                  </div>
                  <p className="mt-2 text-[12px] leading-[1.5] text-[var(--ink-2)]">
                    {p.desc}
                  </p>
                </div>
              </a>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
