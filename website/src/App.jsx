import React, { useEffect, useMemo, useState } from "react";
import * as Accordion from "@radix-ui/react-accordion";
import { motion } from "framer-motion";
import {
  Download,
  Check,
  Copy,
  ChevronDown,
  ArrowLeft,
  Menu,
  X,
  Sun,
  Moon,
  Zap,
  Film,
  Music,
  Scissors,
  Shield,
  Search,
  Gauge,
} from "lucide-react";
import { BrandMark } from "./components/BrandMark.jsx";
import { InteractivePreview } from "./components/InteractivePreview.jsx";
import { WebDownloader } from "./components/WebDownloader.jsx";
import { DownloadChoiceModal } from "./components/DownloadChoiceModal.jsx";

const APP_VERSION = typeof __GRAMIQO_VERSION__ !== "undefined" ? __GRAMIQO_VERSION__ : "3.4.4";
const ZIP_URL = `/gramiqo-extension.zip?v=${APP_VERSION}`;
const ZIP_FILENAME = `Gramiqo-v${APP_VERSION}.zip`;
const REPO_URL = "https://github.com/kabirprokk/Gramiqo";
const ISSUE_URL = "https://github.com/kabirprokk/Gramiqo/issues/new";
const EASE = [0.22, 1, 0.36, 1];

const FAQS = [
  { q: "What quality?", a: "1080p+ MP4 and 320kbps MP3 by default. Lossless on-device muxing." },
  { q: "Ad blocker?", a: "160+ MV3 network rules + YouTube player ad-stripping. All sites." },
  { q: "Clip trimming?", a: "Drag 2 handles on any YouTube video to export an exact segment." },
  { q: "Data / account?", a: "None. Everything runs locally. No tracking, no login." },
  { q: "Browsers?", a: "Chrome, Edge, Brave, Arc, Opera — any Chromium MV3 browser." },
  { q: "Works offline?", a: "Yes. The helper is optional; the in-browser engine works anywhere." },
  { q: "How do updates work?", a: "The extension checks for new versions and shows an UP badge. For a Load unpacked install, download the new ZIP, replace the folder, and click Reload in chrome://extensions." },
];

const FEATURES = [
  { icon: Film, title: "1080p+ MP4", sub: "Full-quality video", desc: "Lossless on-device mux" },
  { icon: Music, title: "320 kbps MP3", sub: "Stereo audio", desc: "Encoded locally" },
  { icon: Scissors, title: "Clip trimmer", sub: "Any YT segment", desc: "Exact Start → End" },
  { icon: Search, title: "5-col search", sub: "Instagram grid", desc: "Live as you type" },
  { icon: Shield, title: "Ad blocker", sub: "All sites", desc: "160+ network rules" },
  { icon: Zap, title: "Fast mode", sub: "8× fragments", desc: "8 parallel fragments, 10M chunks" },
];

export default function App() {
  const [copiedPath, setCopiedPath] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [downloadModalOpen, setDownloadModalOpen] = useState(false);
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem("gq-theme");
      if (saved === "light" || saved === "dark") return saved;
    } catch {}
    return "dark";
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try { localStorage.setItem("gq-theme", theme); } catch {}
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "dark" ? "#161513" : "#f7f4ee");
  }, [theme]);

  const toggleTheme = () => setTheme((t) => (t === "dark" ? "light" : "dark"));

  const routeInfo = useMemo(() => {
    const path = window.location.pathname.toLowerCase();
    const sp = new URLSearchParams(window.location.search);
    const isDownloaderRoute =
      path.endsWith("/d.html") || path === "/d" || path === "/downloader" || sp.has("mid") || sp.has("auto");
    return {
      isDownloaderRoute,
      params: {
        url: sp.get("url") || "",
        mid: sp.get("mid") || "",
        auto: sp.get("auto") || "",
        fn: sp.get("fn") || "",
        fmt: sp.get("fmt") || "mp4",
      },
    };
  }, []);

  const openDownloadModal = (e) => {
    e?.preventDefault?.();
    setMobileMenu(false);
    setDownloadModalOpen(true);
  };

  const copyExtUrl = () => {
    navigator.clipboard?.writeText("chrome://extensions").then(() => {
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 1800);
    });
  };

  if (routeInfo.isDownloaderRoute) {
    return (
      <div className="min-h-screen bg-[#161513] text-[#efe9de] flex flex-col">
        <header className="border-b border-[#efe9de]/8 px-6">
          <div className="mx-auto flex h-16 max-w-4xl items-center justify-between">
            <a href="/" className="inline-flex items-center gap-2.5 text-[16px] font-medium">
              <BrandMark size={26} />
              <span>Gramiqo</span>
            </a>
            <a href="/" className="inline-flex items-center gap-2 text-[14px] text-[#aaa398] transition-colors duration-150 hover:text-[#efe9de]">
              <ArrowLeft className="h-4 w-4" strokeWidth={1.5} />
              <span>Back</span>
            </a>
          </div>
        </header>
        <main className="flex flex-1 flex-col justify-center px-6 py-16">
          <div className="mx-auto mb-8 max-w-xl">
            <h1 className="text-[32px] font-medium leading-[1.15] tracking-[-0.02em]">Instagram video saver</h1>
            <p className="mt-2 text-[15px] leading-[1.5] text-[#aaa398]">Paste a public Reel or Post URL.</p>
          </div>
          <WebDownloader standalone initialParams={routeInfo.params} />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      <header className="sticky top-0 z-50 border-b border-[var(--line)] backdrop-blur-md" style={{ backgroundColor: "var(--bg-header)" }}>
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between px-6">
          <a href="#" className="inline-flex items-center gap-2.5">
            <BrandMark size={26} />
            <span className="text-[17px] font-semibold tracking-[-0.01em] text-[var(--ink)]">Gramiqo</span>
          </a>
          <nav className="hidden md:flex items-center gap-8 text-[14px] text-[var(--ink-2)]">
            <a href="#flow" className="transition-colors duration-150 hover:text-[var(--ink)]">How</a>
            <a href="#features" className="transition-colors duration-150 hover:text-[var(--ink)]">Features</a>
            <a href="#install" className="transition-colors duration-150 hover:text-[var(--ink)]">Install</a>
            <a href="#faq" className="transition-colors duration-150 hover:text-[var(--ink)]">FAQ</a>
          </nav>
          <div className="hidden md:flex items-center gap-4">
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="text-[14px] text-[var(--ink-2)] transition-colors duration-150 hover:text-[var(--ink)]">GitHub</a>
            <button type="button" onClick={toggleTheme} className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--line)] bg-[var(--bg-card)] text-[var(--ink-2)] transition-colors duration-150 hover:border-[var(--line-strong)] hover:text-[var(--ink)] active:scale-[0.97] cursor-pointer" aria-label="Toggle theme">
              {theme === "dark" ? <Sun className="h-4 w-4" strokeWidth={1.5} /> : <Moon className="h-4 w-4" strokeWidth={1.5} />}
            </button>
            <button type="button" onClick={openDownloadModal} className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[var(--btn-primary-bg)] px-4 text-[14px] font-medium text-[var(--btn-primary-ink)] transition-colors duration-150 hover:bg-[var(--btn-primary-hover)] active:scale-[0.98] cursor-pointer">
              <Download className="h-4 w-4" strokeWidth={1.5} />
              <span>Download</span>
            </button>
          </div>
          <div className="flex items-center gap-2 md:hidden">
            <button type="button" onClick={toggleTheme} className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--line)] text-[var(--ink-2)]" aria-label="Toggle theme">
              {theme === "dark" ? <Sun className="h-4 w-4" strokeWidth={1.5} /> : <Moon className="h-4 w-4" strokeWidth={1.5} />}
            </button>
            <button type="button" onClick={() => setMobileMenu((v) => !v)} className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--line)] text-[var(--ink)]" aria-label="Toggle menu">
              {mobileMenu ? <X className="h-4 w-4" strokeWidth={1.5} /> : <Menu className="h-4 w-4" strokeWidth={1.5} />}
            </button>
          </div>
        </div>
        {mobileMenu && (
          <div className="border-t border-[var(--line)] bg-[var(--bg-card)] px-6 py-4 md:hidden">
            <div className="flex flex-col gap-3 text-[15px] text-[var(--ink-2)]">
              <a href="#flow" onClick={() => setMobileMenu(false)} className="py-1">How</a>
              <a href="#features" onClick={() => setMobileMenu(false)} className="py-1">Features</a>
              <a href="#install" onClick={() => setMobileMenu(false)} className="py-1">Install</a>
              <a href="#faq" onClick={() => setMobileMenu(false)} className="py-1">FAQ</a>
              <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="py-1">GitHub</a>
              <button type="button" onClick={openDownloadModal} className="mt-1 inline-flex h-10 items-center justify-center gap-2 rounded-[8px] bg-[var(--btn-primary-bg)] text-[14px] font-medium text-[var(--btn-primary-ink)] cursor-pointer">
                <Download className="h-4 w-4" strokeWidth={1.5} />
                <span>Download extension</span>
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Hero */}
      <section className="mx-auto max-w-[1200px] px-6 pb-16 pt-12 sm:pt-16 lg:pb-24 lg:pt-20">
        <div className="grid items-center gap-10 lg:grid-cols-[1fr_1fr] lg:gap-16">
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.42, ease: EASE }}>
            <h1 className="text-[44px] font-medium leading-[1.02] tracking-[-0.03em] text-[var(--ink)] sm:text-[64px]">
              Download anywhere.<br />No setup.
            </h1>
            <p className="mt-5 max-w-[30rem] text-[17px] leading-[1.5] text-[var(--ink-2)]">
              1080p+ MP4 and 320kbps MP3 on Instagram &amp; YouTube. Clip any segment. Block ads everywhere.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <button type="button" onClick={openDownloadModal} className="inline-flex h-11 items-center gap-2 rounded-[10px] bg-[var(--btn-primary-bg)] px-5 text-[15px] font-medium text-[var(--btn-primary-ink)] transition-colors duration-150 hover:bg-[var(--btn-primary-hover)] active:scale-[0.98] cursor-pointer">
                <Download className="h-4 w-4" strokeWidth={1.5} />
                <span>Download v{APP_VERSION}</span>
              </button>
              <a href="#flow" className="inline-flex h-11 items-center rounded-[10px] border border-[var(--line-strong)] bg-[var(--bg-card)] px-5 text-[15px] font-medium text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-raised)] active:scale-[0.98]">
                See how
              </a>
            </div>
            <div className="mt-6 flex items-center gap-4 text-[13px] text-[var(--ink-3)]">
              <span className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-[var(--ok)]" strokeWidth={2} />No account</span>
              <span className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-[var(--ok)]" strokeWidth={2} />No server</span>
              <span className="inline-flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-[var(--ok)]" strokeWidth={2} />Works offline</span>
            </div>
          </motion.div>
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.48, delay: 0.08, ease: EASE }}>
            <InteractivePreview />
          </motion.div>
        </div>
      </section>

      {/* Visual pipeline */}
      <section id="flow" className="border-t border-[var(--line)] py-20 lg:py-24">
        <div className="mx-auto max-w-[1200px] px-6">
          <h2 className="text-[32px] font-medium leading-[1.15] tracking-[-0.02em] text-[var(--ink)]">How it flows</h2>
          <div className="mt-10 grid gap-4 md:grid-cols-4">
            {[
              { n: "01", t: "Capture", d: "Tap the live stream", svg: <svg viewBox="0 0 48 48" className="h-12 w-12" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="6" y="10" width="36" height="28" rx="4" /><circle cx="24" cy="24" r="6" /><path d="M6 18h4M38 18h4" /></svg> },
              { n: "02", t: "Resolve", d: "Highest quality wins", svg: <svg viewBox="0 0 48 48" className="h-12 w-12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 24h12M28 24h12" /><circle cx="24" cy="24" r="4" /><path d="M24 8v8M24 32v8" /></svg> },
              { n: "03", t: "Mux", d: "Lossless on-device", svg: <svg viewBox="0 0 48 48" className="h-12 w-12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6 16h16v16H6zM26 16h16v16H26z" /><path d="M22 24h4" /></svg> },
              { n: "04", t: "Save", d: "To your Downloads", svg: <svg viewBox="0 0 48 48" className="h-12 w-12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M24 8v22M16 22l8 8 8-8" /><path d="M8 38h32" /></svg> },
            ].map((s) => (
              <div key={s.n} className="rounded-[16px] border border-[var(--line)] bg-[var(--bg-card)] p-6" style={{ boxShadow: "var(--inset-top)" }}>
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[12px] text-[var(--ink-3)] tabular-nums">{s.n}</span>
                  <span className="text-[var(--accent)]">{s.svg}</span>
                </div>
                <div className="mt-4 text-[18px] font-medium text-[var(--ink)]">{s.t}</div>
                <div className="mt-1 text-[13px] text-[var(--ink-3)]">{s.d}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Features grid */}
      <section id="features" className="border-t border-[var(--line)] bg-[var(--bg-card)] py-20 lg:py-24">
        <div className="mx-auto max-w-[1200px] px-6">
          <h2 className="text-[32px] font-medium leading-[1.15] tracking-[-0.02em] text-[var(--ink)]">Everything you need</h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => {
              const Icon = f.icon;
              return (
                <div
                  key={f.title}
                  className="group rounded-[16px] border border-[var(--line)] bg-[var(--bg-card)] p-6 transition-all duration-200 hover:border-[var(--line-strong)] hover:bg-[var(--bg-raised)]"
                  style={{ boxShadow: "var(--inset-top)" }}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[var(--accent)]/10 text-[var(--accent)]">
                      <Icon className="h-5 w-5" strokeWidth={1.5} />
                    </div>
                    <span className="rounded-full border border-[var(--line-strong)] bg-[var(--bg-raised)] px-2.5 py-0.5 font-mono text-[11px] text-[var(--ink-3)]">
                      {f.sub}
                    </span>
                  </div>
                  <h3 className="mt-4 text-[16px] font-medium text-[var(--ink)]">{f.title}</h3>
                  <p className="mt-1 text-[13px] leading-[1.5] text-[var(--ink-3)]">
                    {f.desc || f.sub}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Web saver */}
      <section id="saver" className="mx-auto max-w-[1200px] px-6 pb-20 lg:pb-24">
        <div className="rounded-[20px] border border-[var(--line-strong)] bg-[#12110f] p-8 text-[#efe9de] sm:p-12" style={{ boxShadow: "var(--inset-top)" }}>
          <div className="grid items-start gap-10 lg:grid-cols-[0.85fr_1.15fr]">
            <div>
              <h2 className="text-[28px] font-medium leading-[1.15] tracking-[-0.02em] sm:text-[32px]">Save a public link</h2>
              <p className="mt-3 text-[15px] leading-[1.6] text-[#aaa398]">Paste any public Reel or Post URL. For one-click inside Instagram, use the extension.</p>
            </div>
            <div className="lg:pt-1">
              <WebDownloader />
            </div>
          </div>
        </div>
      </section>

      {/* Install */}
      <section id="install" className="border-t border-[var(--line)] bg-[var(--bg-card)] py-20 lg:py-24">
        <div className="mx-auto max-w-[1200px] px-6">
          <h2 className="text-[32px] font-medium leading-[1.15] tracking-[-0.02em] text-[var(--ink)]">Install in 3 steps</h2>
          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {[
              { n: "01", t: "Download & unzip", d: "Get the ZIP, extract the folder." },
              { n: "02", t: "Developer mode on", d: "Open chrome://extensions, toggle it." },
              { n: "03", t: "Load unpacked", d: "Select the folder with manifest.json." },
            ].map((s) => (
              <div key={s.n} className="rounded-[14px] border border-[var(--line)] bg-[var(--bg)] p-6" style={{ boxShadow: "var(--inset-top)" }}>
                <div className="font-mono text-[12px] text-[var(--ink-3)] tabular-nums">{s.n}</div>
                <div className="mt-2 text-[16px] font-medium text-[var(--ink)]">{s.t}</div>
                <div className="mt-1 text-[14px] text-[var(--ink-2)]">{s.d}</div>
              </div>
            ))}
          </div>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <button type="button" onClick={openDownloadModal} className="inline-flex h-11 items-center gap-2 rounded-[10px] bg-[var(--btn-primary-bg)] px-5 text-[15px] font-medium text-[var(--btn-primary-ink)] transition-colors duration-150 hover:bg-[var(--btn-primary-hover)] active:scale-[0.98] cursor-pointer">
              <Download className="h-4 w-4" strokeWidth={1.5} />
              <span>Download v{APP_VERSION}</span>
            </button>
            <button type="button" onClick={copyExtUrl} className="inline-flex h-11 items-center gap-2 rounded-[10px] border border-[var(--line-strong)] bg-[var(--bg-card)] px-5 text-[15px] font-medium text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-raised)] active:scale-[0.98] cursor-pointer">
              <Copy className="h-4 w-4" strokeWidth={1.5} />
              <span>{copiedPath ? "Copied" : "chrome://extensions"}</span>
            </button>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="mx-auto max-w-3xl px-6 py-20 lg:py-24">
        <h2 className="text-[32px] font-medium leading-[1.15] tracking-[-0.02em] text-[var(--ink)]">Questions</h2>
        <Accordion.Root type="single" collapsible className="mt-8 divide-y divide-[var(--line)] border-y border-[var(--line)]">
          {FAQS.map((item, idx) => (
            <Accordion.Item key={idx} value={`faq-${idx}`}>
              <Accordion.Header>
                <Accordion.Trigger className="group flex w-full items-center justify-between gap-4 py-5 text-left text-[15px] font-medium text-[var(--ink)] transition-colors duration-150 hover:text-[var(--accent)] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
                  <span>{item.q}</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-[var(--ink-3)] transition-transform duration-200 group-data-[state=open]:rotate-180 group-data-[state=open]:text-[var(--ink)]" strokeWidth={1.5} />
                </Accordion.Trigger>
              </Accordion.Header>
              <Accordion.Content className="accordion-content overflow-hidden">
                <p className="pb-5 pr-8 text-[14px] leading-[1.65] text-[var(--ink-2)]">{item.a}</p>
              </Accordion.Content>
            </Accordion.Item>
          ))}
        </Accordion.Root>
      </section>

      {/* Footer */}
      <footer className="border-t border-[var(--line)] py-10">
        <div className="mx-auto flex max-w-[1200px] flex-col items-center justify-between gap-4 px-6 sm:flex-row">
          <div className="flex items-center gap-2.5 text-[14px]">
            <BrandMark size={22} />
            <span className="font-medium text-[var(--ink)]">Gramiqo</span>
            <span className="font-mono text-[12px] text-[var(--ink-3)]">v{APP_VERSION} · MIT</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-6 text-[13px] text-[var(--ink-2)]">
            <a href="/d.html" className="transition-colors duration-150 hover:text-[var(--ink)]">Web saver</a>
            <a href="https://osien.is-a.dev/" target="_blank" rel="noopener noreferrer" className="transition-colors duration-150 hover:text-[var(--ink)]">OSIEN</a>
            <a href={ISSUE_URL} target="_blank" rel="noopener noreferrer" className="transition-colors duration-150 hover:text-[var(--ink)]">Report a bug</a>
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="transition-colors duration-150 hover:text-[var(--ink)]">GitHub</a>
          </div>
        </div>
      </footer>

      <DownloadChoiceModal open={downloadModalOpen} onClose={() => setDownloadModalOpen(false)} zipUrl={ZIP_URL} zipFilename={ZIP_FILENAME} version={APP_VERSION} />
    </div>
  );
}
