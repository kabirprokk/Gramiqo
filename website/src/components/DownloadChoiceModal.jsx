import React, { useEffect, useState } from "react";
import { Download, Heart, X, Check } from "lucide-react";
import { AdSenseUnit } from "./AdSenseUnit.jsx";

export function DownloadChoiceModal({ open, onClose, zipUrl, zipFilename, version }) {
  const [step, setStep] = useState("choice"); // "choice" | "ad"
  const [secondsLeft, setSecondsLeft] = useState(5);
  const [downloaded, setDownloaded] = useState(false);

  useEffect(() => {
    if (!open) {
      setStep("choice");
      setSecondsLeft(5);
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

  useEffect(() => {
    if (!open || step !== "ad") return;
    if (secondsLeft <= 0) {
      if (!downloaded) triggerDownload();
      return;
    }
    const timer = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [open, step, secondsLeft, downloaded]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gq-dl-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        className="relative w-full max-w-[460px] rounded-[16px] border border-[var(--line-strong)] bg-[var(--bg-card)] p-6 text-[var(--ink)] shadow-2xl"
        style={{ boxShadow: "var(--inset-top), 0 24px 64px rgba(0,0,0,0.45)" }}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-[var(--ink-3)] transition-colors hover:bg-[var(--bg-raised)] hover:text-[var(--ink)] cursor-pointer"
          aria-label="Close"
        >
          <X className="h-4 w-4" strokeWidth={1.6} />
        </button>

        {step === "choice" ? (
          <div>
            <div className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--ink-3)]">
              Gramiqo v{version}
            </div>
            <h2
              id="gq-dl-modal-title"
              className="mt-1.5 text-[22px] font-medium leading-[1.2] tracking-[-0.02em] text-[var(--ink)]"
            >
              Choose how to download
            </h2>
            <p className="mt-2 text-[14px] leading-[1.55] text-[var(--ink-2)]">
              We never spam ads. If you'd like to support free updates, you can optionally view one
              short Google ad — or skip straight to your download.
            </p>

            <div className="mt-6 flex flex-col gap-3">
              <button
                type="button"
                onClick={() => {
                  setStep("ad");
                  setSecondsLeft(5);
                  setDownloaded(false);
                }}
                className="flex w-full items-center justify-between gap-3 rounded-[10px] bg-[var(--accent)] px-4 py-3.5 text-left text-white transition-opacity duration-150 hover:opacity-92 active:scale-[0.99] cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <Heart className="h-4 w-4 shrink-0" strokeWidth={1.8} />
                  <div>
                    <div className="text-[14px] font-medium leading-tight">
                      Help developer by seeing an ad
                    </div>
                    <div className="mt-0.5 text-[12px] text-white/80">
                      Shows 1 respectful Google ad, then downloads automatically
                    </div>
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerDownload();
                  onClose?.();
                }}
                className="flex w-full items-center justify-between gap-3 rounded-[10px] border border-[var(--line-strong)] bg-[var(--bg-raised)] px-4 py-3.5 text-left text-[var(--ink)] transition-colors duration-150 hover:border-[var(--ink-3)] active:scale-[0.99] cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <Download className="h-4 w-4 shrink-0 text-[var(--ink-2)]" strokeWidth={1.6} />
                  <div>
                    <div className="text-[14px] font-medium leading-tight">
                      Continue download
                    </div>
                    <div className="mt-0.5 text-[12px] text-[var(--ink-3)]">
                      Start downloading {zipFilename} immediately, no ads
                    </div>
                  </div>
                </div>
              </button>
            </div>
          </div>
        ) : (
          <div>
            <div className="flex items-center justify-between pr-8">
              <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--ink-3)]">
                Advertisement
              </span>
              <span className="text-[12px] text-[var(--ink-2)]">
                Thank you for supporting Gramiqo
              </span>
            </div>

            <div className="mt-3">
              <AdSenseUnit />
            </div>

            <div className="mt-5 flex items-center justify-between gap-3">
              <div className="text-[13px] text-[var(--ink-2)]">
                {downloaded ? (
                  <span className="inline-flex items-center gap-1.5 text-[var(--ok)]">
                    <Check className="h-4 w-4" strokeWidth={1.8} />
                    Download started
                  </span>
                ) : (
                  <span>Starting download in {secondsLeft}s…</span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={triggerDownload}
                  className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[var(--btn-primary-bg)] px-4 text-[13px] font-medium text-[var(--btn-primary-ink)] transition-colors hover:bg-[var(--btn-primary-hover)] active:scale-[0.98] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" strokeWidth={1.7} />
                  <span>{downloaded ? "Download again" : "Download now"}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
