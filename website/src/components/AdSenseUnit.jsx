import React, { useEffect, useRef, useState } from "react";
import { ADSENSE_CLIENT, ADSENSE_SLOT, isAdSenseConfigured } from "../adsense.js";

let scriptPromise = null;

function ensureAdSenseScript(clientId) {
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]');
    if (existing) {
      resolve();
      return;
    }
    const s = document.createElement("script");
    s.async = true;
    s.crossOrigin = "anonymous";
    s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(clientId)}`;
    s.onload = () => resolve();
    s.onerror = (e) => reject(e);
    document.head.appendChild(s);
  });
  return scriptPromise;
}

export function AdSenseUnit() {
  const insRef = useRef(null);
  const pushedRef = useRef(false);
  const [blocked, setBlocked] = useState(false);
  const configured = isAdSenseConfigured();

  useEffect(() => {
    if (!configured || pushedRef.current) return;
    let active = true;

    ensureAdSenseScript(ADSENSE_CLIENT)
      .then(() => {
        if (!active || pushedRef.current || !insRef.current) return;
        pushedRef.current = true;
        try {
          (window.adsbygoogle = window.adsbygoogle || []).push({});
        } catch {
          setBlocked(true);
        }
      })
      .catch(() => {
        if (active) setBlocked(true);
      });

    return () => {
      active = false;
    };
  }, [configured]);

  if (!configured) {
    return (
      <div className="flex min-h-[180px] flex-col items-center justify-center rounded-[10px] border border-dashed border-[var(--line-strong)] bg-[var(--bg)] px-5 py-6 text-center">
        <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--ink-3)]">
          Google AdSense Slot Ready
        </span>
        <p className="mt-2 max-w-sm text-[13px] leading-[1.55] text-[var(--ink-2)]">
          Thank you for choosing to support Gramiqo. Once Google AdSense approves your publisher ID,
          one clean display ad appears right here.
        </p>
      </div>
    );
  }

  if (blocked) {
    return (
      <div className="flex min-h-[140px] flex-col items-center justify-center rounded-[10px] border border-[var(--line)] bg-[var(--bg)] px-5 py-6 text-center">
        <p className="text-[13px] text-[var(--ink-2)]">
          Thanks for wanting to support Gramiqo — your download is ready below.
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-[180px] w-full overflow-hidden rounded-[10px] border border-[var(--line)] bg-[var(--bg)] p-2">
      <ins
        ref={insRef}
        className="adsbygoogle"
        style={{ display: "block", minHeight: "160px" }}
        data-ad-client={ADSENSE_CLIENT}
        data-ad-slot={ADSENSE_SLOT}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
    </div>
  );
}
