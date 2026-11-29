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
} from "lucide-react";
import { BrandMark } from "./components/BrandMark.jsx";
import { InteractivePreview } from "./components/InteractivePreview.jsx";
import { WebDownloader } from "./components/WebDownloader.jsx";
import { DownloadChoiceModal } from "./components/DownloadChoiceModal.jsx";

const APP_VERSION = typeof __GRAMIQO_VERSION__ !== "undefined" ? __GRAMIQO_VERSION__ : "3.2.0";
const ZIP_URL = `/gramiqo-extension.zip?v=${APP_VERSION}`;
const ZIP_FILENAME = `Gramiqo-v${APP_VERSION}.zip`;
const REPO_URL = "https://github.com/kabirprokk/Gramiqo";
const ISSUE_URL = "https://github.com/kabirprokk/Gramiqo/issues/new";
const EASE = [0.22, 1, 0.36, 1];

const FAQS = [
  {
    q: "What quality do MP4 and MP3 downloads use",
    a: "Full original 1080p+ by default on both Instagram and YouTube. Gramiqo captures the live 1080p/4K stream or highest-bitrate DASH/HLS tracks, losslessly muxes MP4 on-device, and encodes 320kbps stereo MP3 locally.",
  },
  {
    q: "How does the built-in Ad Blocker work",
    a: "Gramiqo combines 160+ Manifest V3 network-level declarativeNetRequest rules with YouTube player ad-stripping and clean cosmetic rules across all websites — blocking pre-rolls, mid-rolls, banners, and popunders automatically.",
  },
  {
    q: "How does YouTube clip trimming work",
    a: "Drag the two handles on the trim bar beneath any YouTube video (or click Trim on Shorts) to pick an exact Start and End timestamp, preview the loop, and download just that segment as MP4 or 320kbps MP3.",
  },
  {
    q: "Does Gramiqo collect data or require an account",
    a: "No. Everything runs locally in your browser with zero tracking, zero analytics, and no Gramiqo login.",
  },
  {
    q: "Which desktop browsers work with Gramiqo",
    a: "Google Chrome, Microsoft Edge, Brave, Arc, Opera, and any Chromium browser supporting Manifest V3 extensions.",
  },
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
    try {
      localStorage.setItem("gq-theme", theme);
    } catch {}
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "dark" ? "#161513" : "#f7f4ee");
  }, [theme]);

  const toggleTheme = () => setTheme((t) => (t === "dark" ? "light" : "dark"));

  const routeInfo = useMemo(() => {
    const path = window.location.pathname.toLowerCase().replace(/\/+$/, "") || "/";
    const sp = new URLSearchParams(window.location.search);
    const isDownloaderRoute =
      path.endsWith("/d.html") || path === "/d" || path === "/downloader" || sp.has("mid") || sp.has("auto");
    const isPrivacyRoute = path === "/privacy" || path === "/privacy-policy";
    const isAboutRoute = path === "/about" || path === "/contact";
    return {
      isDownloaderRoute,
      isPrivacyRoute,
      isAboutRoute,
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

  if (routeInfo.isPrivacyRoute) {
    return (
      <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] flex flex-col">
        <header className="border-b border-[var(--line)] px-6">
          <div className="mx-auto flex h-16 max-w-3xl items-center justify-between">
            <a href="/" className="inline-flex items-center gap-2.5 text-[16px] font-medium">
              <BrandMark size={26} />
              <span>Gramiqo</span>
            </a>
            <a href="/" className="inline-flex items-center gap-2 text-[14px] text-[var(--ink-2)] hover:text-[var(--ink)]">
              <ArrowLeft className="h-4 w-4" strokeWidth={1.5} />
              <span>Back to overview</span>
            </a>
          </div>
        </header>
        <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-14 space-y-6 text-[15px] leading-[1.7] text-[var(--ink-2)]">
          <h1 className="text-[32px] font-medium leading-[1.15] tracking-[-0.02em] text-[var(--ink)]">
            Privacy Policy
          </h1>
          <p>
            Gramiqo is built to respect your privacy. The Gramiqo Chrome extension runs entirely
            locally in your browser and does not collect, sell, or transmit your personal data,
            browsing history, or downloaded media to any external servers.
          </p>
          <h2 className="text-[19px] font-medium text-[var(--ink)] pt-2">
            Optional Google AdSense Advertising on This Website
          </h2>
          <p>
            This website does not display ads automatically on page load. Visitors downloading
            Gramiqo are given an explicit choice to either continue directly to the download with no
            ads, or optionally view a single Google AdSense advertisement to support ongoing
            development.
          </p>
          <p>
            When you explicitly choose to view an advertisement, Google and its partners may use
            cookies (such as the DoubleClick cookie) to serve relevant ads based on your prior
            visits to this or other websites. You can opt out of personalized advertising at any
            time through{" "}
            <a
              href="https://adssettings.google.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--ink)] underline underline-offset-2"
            >
              Google Ads Settings
            </a>{" "}
            or{" "}
            <a
              href="https://www.aboutads.info/choices/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--ink)] underline underline-offset-2"
            >
              aboutads.info
            </a>
            .
          </p>
          <h2 className="text-[19px] font-medium text-[var(--ink)] pt-2">Browser Extension Storage</h2>
          <p>
            Extension preferences (such as toggling features on or off) are stored locally using
            Chrome's built-in <code>chrome.storage.sync</code> API solely to remember your settings
            across sessions.
          </p>
          <h2 className="text-[19px] font-medium text-[var(--ink)] pt-2">Contact</h2>
          <p>
            Questions about this Privacy Policy can be submitted on our{" "}
            <a
              href={ISSUE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--ink)] underline underline-offset-2"
            >
              GitHub repository
            </a>
            .
          </p>
        </main>
      </div>
    );
  }

  if (routeInfo.isAboutRoute) {
    return (
      <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] flex flex-col">
        <header className="border-b border-[var(--line)] px-6">
          <div className="mx-auto flex h-16 max-w-3xl items-center justify-between">
            <a href="/" className="inline-flex items-center gap-2.5 text-[16px] font-medium">
              <BrandMark size={26} />
              <span>Gramiqo</span>
            </a>
            <a href="/" className="inline-flex items-center gap-2 text-[14px] text-[var(--ink-2)] hover:text-[var(--ink)]">
              <ArrowLeft className="h-4 w-4" strokeWidth={1.5} />
              <span>Back to overview</span>
            </a>
          </div>
        </header>
        <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-14 space-y-6 text-[15px] leading-[1.7] text-[var(--ink-2)]">
          <h1 className="text-[32px] font-medium leading-[1.15] tracking-[-0.02em] text-[var(--ink)]">
            About Gramiqo
          </h1>
          <p>
            Gramiqo is an open-source, lightweight Manifest V3 Chrome extension created to give
            desktop users clean, bloat-free tools for Instagram, YouTube, and everyday browsing:
            full-quality 1080p+ MP4 and 320kbps MP3 saves, a 2-handle YouTube clip trimmer, a
            minimal Reel time bar, a 5-column Instagram video search grid, and a fast universal Ad
            Blocker.
          </p>
          <p>
            Gramiqo is free to use and supported purely by visitors who optionally choose to view a
            single respectful ad when downloading.
          </p>
          <h2 className="text-[19px] font-medium text-[var(--ink)] pt-2">Contact &amp; Support</h2>
          <p>
            For bug reports, feature feedback, or inquiries, reach out directly via{" "}
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--ink)] underline underline-offset-2"
            >
              github.com/kabirprokk/Gramiqo
            </a>
            .
          </p>
        </main>
      </div>
    );
  }

  if (routeInfo.isDownloaderRoute) {
    return (
      <div className="min-h-screen bg-[#161513] text-[#efe9de] flex flex-col">
        <header className="border-b border-[#efe9de]/8 px-6">
          <div className="mx-auto flex h-16 max-w-4xl items-center justify-between">
            <a href="/" className="inline-flex items-center gap-2.5 text-[16px] font-medium">
              <BrandMark size={26} />
              <span>Gramiqo</span>
            </a>
            <a
              href="/"
              className="inline-flex items-center gap-2 text-[14px] text-[#aaa398] transition-colors duration-150 hover:text-[#efe9de]"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={1.5} />
              <span>Back to overview</span>
            </a>
          </div>
        </header>

        <main className="flex flex-1 flex-col justify-center px-6 py-16">
          <div className="mx-auto mb-8 max-w-xl">
            <h1 className="text-[32px] font-medium leading-[1.15] tracking-[-0.02em]">
              Instagram video saver
            </h1>
            <p className="mt-2 text-[15px] leading-[1.5] text-[#aaa398]">
              Paste a public Reel or Post URL to fetch the original stream.
            </p>
          </div>
          <WebDownloader standalone initialParams={routeInfo.params} />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      {/* Quiet Navigation */}
      <header
        className="sticky top-0 z-50 border-b border-[var(--line)] backdrop-blur-md"
        style={{ backgroundColor: "var(--bg-header)" }}
      >
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between px-6">
          <a href="#" className="inline-flex items-center gap-2.5">
            <BrandMark size={26} />
            <span className="text-[17px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
              Gramiqo
            </span>
          </a>

          <nav className="hidden md:flex items-center gap-8 text-[14px] text-[var(--ink-2)]">
            <a href="#details" className="transition-colors duration-150 hover:text-[var(--ink)]">
              How it works
            </a>
            <a href="#saver" className="transition-colors duration-150 hover:text-[var(--ink)]">
              Web saver
            </a>
            <a href="#install" className="transition-colors duration-150 hover:text-[var(--ink)]">
              Install
            </a>
            <a href="#faq" className="transition-colors duration-150 hover:text-[var(--ink)]">
              FAQ
            </a>
          </nav>

          <div className="hidden md:flex items-center gap-4">
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[14px] text-[var(--ink-2)] transition-colors duration-150 hover:text-[var(--ink)]"
            >
              GitHub
            </a>
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--line)] bg-[var(--bg-card)] text-[var(--ink-2)] transition-colors duration-150 hover:border-[var(--line-strong)] hover:text-[var(--ink)] active:scale-[0.97] cursor-pointer"
              aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" strokeWidth={1.5} />
              ) : (
                <Moon className="h-4 w-4" strokeWidth={1.5} />
              )}
            </button>
            <button
              type="button"
              onClick={openDownloadModal}
              className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[var(--btn-primary-bg)] px-4 text-[14px] font-medium text-[var(--btn-primary-ink)] transition-colors duration-150 hover:bg-[var(--btn-primary-hover)] active:scale-[0.98] cursor-pointer"
            >
              <Download className="h-4 w-4" strokeWidth={1.5} />
              <span>Download</span>
            </button>
          </div>

          <div className="flex items-center gap-2 md:hidden">
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--line)] text-[var(--ink-2)]"
              aria-label="Toggle theme"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" strokeWidth={1.5} />
              ) : (
                <Moon className="h-4 w-4" strokeWidth={1.5} />
              )}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenu((v) => !v)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--line)] text-[var(--ink)]"
              aria-label="Toggle menu"
            >
              {mobileMenu ? (
                <X className="h-4 w-4" strokeWidth={1.5} />
              ) : (
                <Menu className="h-4 w-4" strokeWidth={1.5} />
              )}
            </button>
          </div>
        </div>

        {mobileMenu && (
          <div className="border-t border-[var(--line)] bg-[var(--bg-card)] px-6 py-4 md:hidden">
            <div className="flex flex-col gap-3 text-[15px] text-[var(--ink-2)]">
              <a href="#details" onClick={() => setMobileMenu(false)} className="py-1">How it works</a>
              <a href="#saver" onClick={() => setMobileMenu(false)} className="py-1">Web saver</a>
              <a href="#install" onClick={() => setMobileMenu(false)} className="py-1">Install</a>
              <a href="#faq" onClick={() => setMobileMenu(false)} className="py-1">FAQ</a>
              <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="py-1">GitHub</a>
              <button
                type="button"
                onClick={openDownloadModal}
                className="mt-1 inline-flex h-10 items-center justify-center gap-2 rounded-[8px] bg-[var(--btn-primary-bg)] text-[14px] font-medium text-[var(--btn-primary-ink)] cursor-pointer"
              >
                <Download className="h-4 w-4" strokeWidth={1.5} />
                <span>Download extension</span>
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Asymmetric Split Hero */}
      <section className="mx-auto max-w-[1200px] px-6 pb-20 pt-12 sm:pt-16 lg:pb-28 lg:pt-20">
        <div className="grid items-center gap-12 lg:grid-cols-[0.88fr_1.12fr] lg:gap-16">
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.42, ease: EASE }}
          >
            <h1 className="text-[40px] font-medium leading-[1.06] tracking-[-0.03em] text-[var(--ink)] sm:text-[56px]">
              Video downloads, clip trimming, and universal ad blocking
            </h1>

            <p className="mt-5 max-w-[34rem] text-[18px] leading-[1.55] text-[var(--ink-2)]">
              Save full-quality 1080p+ MP4 and 320kbps MP3 on Instagram and YouTube, drag a
              2-handle bar to clip any YouTube segment, scrub Reels freely, browse 5-column
              Instagram video search, and block ads across YouTube and every website.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={openDownloadModal}
                className="inline-flex h-11 items-center gap-2 rounded-[10px] bg-[var(--btn-primary-bg)] px-5 text-[15px] font-medium text-[var(--btn-primary-ink)] transition-colors duration-150 hover:bg-[var(--btn-primary-hover)] active:scale-[0.98] cursor-pointer"
              >
                <Download className="h-4 w-4" strokeWidth={1.5} />
                <span>Download v{APP_VERSION}</span>
              </button>
              <a
                href="#saver"
                className="inline-flex h-11 items-center rounded-[10px] border border-[var(--line-strong)] bg-[var(--bg-card)] px-5 text-[15px] font-medium text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--bg-raised)] active:scale-[0.98]"
              >
                Open web saver
              </a>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.48, delay: 0.08, ease: EASE }}
          >
            <InteractivePreview />
          </motion.div>
        </div>
      </section>

      {/* Asymmetric Feature Architecture */}
      <section id="details" className="border-t border-[var(--line)] py-20 lg:py-24">
        <div className="mx-auto max-w-[1200px] px-6">
          <div className="max-w-lg">
            <h2 className="text-[32px] font-medium leading-[1.15] tracking-[-0.02em] text-[var(--ink)]">
              Instagram, YouTube &amp; web — zero bloat
            </h2>
            <p className="mt-3 text-[15px] leading-[1.6] text-[var(--ink-2)]">
              Only what you asked for: 1080p+ MP4 &amp; 320kbps MP3 saves, a 2-handle YouTube clip
              trimmer, minimal Reel time bar, 5-column Instagram search, and universal ad blocking.
            </p>
          </div>

          <div className="mt-12 grid gap-6 lg:grid-cols-12">
            <div
              className="flex flex-col justify-between rounded-[16px] border border-[var(--line)] bg-[var(--bg-card)] p-6 sm:p-8 lg:col-span-7"
              style={{ boxShadow: "var(--inset-top)" }}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-[var(--accent)]">Instagram &amp; YouTube</span>
                  <span className="font-mono text-[12px] text-[var(--ink-3)] tabular-nums">
                    1080p+ MP4 · 320k MP3
                  </span>
                </div>
                <h3 className="mt-3 text-[22px] font-medium leading-[1.25] tracking-[-0.015em] text-[var(--ink)]">
                  Full-quality downloads &amp; 2-handle clip trimming
                </h3>
                <p className="mt-3 max-w-xl text-[15px] leading-[1.6] text-[var(--ink-2)]">
                  Grab full 1080p+ MP4 and 320kbps stereo MP3 from Instagram Reels, Stories, and
                  YouTube videos or Shorts. Drag the 2-handle trim bar on YouTube to export any
                  exact Start → End clip losslessly on-device.
                </p>
              </div>

              <div className="mt-8 grid grid-cols-3 gap-4 border-t border-[var(--line)] pt-5">
                <div>
                  <div className="font-mono text-[20px] font-medium text-[var(--ink)] tabular-nums">
                    1080p+
                  </div>
                  <div className="mt-0.5 text-[13px] text-[var(--ink-3)]">Original video</div>
                </div>
                <div>
                  <div className="font-mono text-[20px] font-medium text-[var(--ink)] tabular-nums">
                    320 kbps
                  </div>
                  <div className="mt-0.5 text-[13px] text-[var(--ink-3)]">Stereo MP3</div>
                </div>
                <div>
                  <div className="font-mono text-[20px] font-medium text-[var(--ink)] tabular-nums">
                    Start → End
                  </div>
                  <div className="mt-0.5 text-[13px] text-[var(--ink-3)]">Exact YT clip</div>
                </div>
              </div>
            </div>

            <div
              className="flex flex-col justify-between rounded-[16px] border border-[var(--line)] bg-[var(--bg-card)] p-6 sm:p-8 lg:col-span-5"
              style={{ boxShadow: "var(--inset-top)" }}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-[var(--accent)]">Ad Blocker</span>
                  <span className="font-mono text-[12px] text-[var(--ink-3)] tabular-nums">
                    MV3 · All Sites
                  </span>
                </div>
                <h3 className="mt-3 text-[22px] font-medium leading-[1.25] tracking-[-0.015em] text-[var(--ink)]">
                  Blocks ads on YouTube &amp; every website
                </h3>
                <p className="mt-3 text-[15px] leading-[1.6] text-[var(--ink-2)]">
                  160+ network-level declarativeNetRequest rules paired with YouTube player
                  ad-stripping and clean cosmetic rules remove pre-rolls, mid-rolls, popunders, and
                  banners across the entire web.
                </p>
              </div>

              <div className="mt-8 flex items-center justify-between border-t border-[var(--line)] pt-5 text-[13px] text-[var(--ink-2)]">
                <span>Toggle anytime in extension popup</span>
                <span className="font-mono text-[12px] text-[var(--ink)]">YT · IG · Web</span>
              </div>
            </div>

            <div
              className="flex flex-col justify-between rounded-[16px] border border-[var(--line)] bg-[var(--bg-card)] p-6 sm:p-8 lg:col-span-12"
              style={{ boxShadow: "var(--inset-top)" }}
            >
              <div className="grid gap-6 lg:grid-cols-2 lg:items-center">
                <div>
                  <div className="flex items-center gap-3">
                    <span className="text-[13px] font-medium text-[var(--ink-2)]">Instagram Search &amp; Time Bar</span>
                    <kbd className="rounded-[4px] border border-[var(--line-strong)] bg-[var(--bg-raised)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ink-2)]">
                      /
                    </kbd>
                  </div>
                  <h3 className="mt-3 text-[22px] font-medium leading-[1.25] tracking-[-0.015em] text-[var(--ink)]">
                    5-column video search &amp; draggable Reel time bar
                  </h3>
                </div>
                <p className="text-[15px] leading-[1.6] text-[var(--ink-2)]">
                  Search Instagram topics in an open 5-column live video grid alongside Accounts and
                  Tags, and scrub any Instagram Reel or feed video with a subtle clickable and
                  draggable hairline time bar.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Deep Surface — Built-in Web Saver */}
      <section id="saver" className="mx-auto max-w-[1200px] px-6 pb-20 lg:pb-24">
        <div
          className="rounded-[20px] border border-[var(--line-strong)] bg-[#12110f] p-8 text-[#efe9de] sm:p-12"
          style={{ boxShadow: "var(--inset-top)" }}
        >
          <div className="grid items-start gap-10 lg:grid-cols-[0.85fr_1.15fr]">
            <div>
              <h2 className="text-[28px] font-medium leading-[1.15] tracking-[-0.02em] sm:text-[32px]">
                Save a public link without installing
              </h2>
              <p className="mt-3 text-[15px] leading-[1.6] text-[#aaa398]">
                Paste any public Reel or Post link to resolve the original file directly. For
                one-click downloads inside Instagram and logged-in posts, use the extension.
              </p>
            </div>
            <div className="lg:pt-1">
              <WebDownloader />
            </div>
          </div>
        </div>
      </section>

      {/* Quiet 3-Step Install Strip */}
      <section id="install" className="border-t border-[var(--line)] bg-[var(--bg-card)] py-20 lg:py-24">
        <div className="mx-auto max-w-[1200px] px-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <h2 className="text-[32px] font-medium leading-[1.15] tracking-[-0.02em] text-[var(--ink)]">
              Install in under a minute
            </h2>
            <button
              type="button"
              onClick={openDownloadModal}
              className="text-[14px] font-medium text-[var(--accent)] transition-opacity duration-150 hover:opacity-80 cursor-pointer"
            >
              Download Gramiqo v{APP_VERSION} ZIP →
            </button>
          </div>

          <div className="mt-10 grid gap-8 border-t border-[var(--line)] pt-8 md:grid-cols-3">
            <div>
              <div className="font-mono text-[12px] text-[var(--ink-3)] tabular-nums">01</div>
              <h3 className="mt-2 text-[16px] font-medium text-[var(--ink)]">Download and unzip</h3>
              <p className="mt-2 text-[14px] leading-[1.6] text-[var(--ink-2)]">
                Download the Gramiqo v{APP_VERSION} ZIP package and extract the folder to your computer.
              </p>
            </div>

            <div>
              <div className="font-mono text-[12px] text-[var(--ink-3)] tabular-nums">02</div>
              <h3 className="mt-2 text-[16px] font-medium text-[var(--ink)]">
                Turn on Developer mode
              </h3>
              <p className="mt-2 text-[14px] leading-[1.6] text-[var(--ink-2)]">
                Open your browser extensions page and switch Developer mode on in the top corner.
              </p>
              <button
                type="button"
                onClick={copyExtUrl}
                className="mt-3 inline-flex h-8 items-center gap-2 rounded-[6px] border border-[var(--line-strong)] bg-[var(--bg-raised)] px-2.5 font-mono text-[12px] text-[var(--ink)] transition-colors duration-150 hover:border-[var(--ink-3)] active:scale-[0.98] cursor-pointer"
              >
                <span>chrome://extensions</span>
                {copiedPath ? (
                  <Check className="h-3.5 w-3.5 text-[var(--ok)]" strokeWidth={1.5} />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-[var(--ink-3)]" strokeWidth={1.5} />
                )}
              </button>
            </div>

            <div>
              <div className="font-mono text-[12px] text-[var(--ink-3)] tabular-nums">03</div>
              <h3 className="mt-2 text-[16px] font-medium text-[var(--ink)]">
                Load unpacked and refresh
              </h3>
              <p className="mt-2 text-[14px] leading-[1.6] text-[var(--ink-2)]">
                Choose Load unpacked, select the folder with{" "}
                <code className="rounded-[4px] bg-[var(--bg-raised)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--ink)]">
                  manifest.json
                </code>
                , then reload Instagram.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Accessible Radix UI Accordion FAQ */}
      <section id="faq" className="mx-auto max-w-3xl px-6 py-20 lg:py-24">
        <h2 className="text-[32px] font-medium leading-[1.15] tracking-[-0.02em] text-[var(--ink)]">
          Questions
        </h2>

        <Accordion.Root
          type="single"
          collapsible
          className="mt-8 divide-y divide-[var(--line)] border-y border-[var(--line)]"
        >
          {FAQS.map((item, idx) => (
            <Accordion.Item key={idx} value={`faq-${idx}`}>
              <Accordion.Header>
                <Accordion.Trigger className="group flex w-full items-center justify-between gap-4 py-5 text-left text-[15px] font-medium text-[var(--ink)] transition-colors duration-150 hover:text-[var(--accent)] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
                  <span>{item.q}</span>
                  <ChevronDown
                    className="h-4 w-4 shrink-0 text-[var(--ink-3)] transition-transform duration-200 group-data-[state=open]:rotate-180 group-data-[state=open]:text-[var(--ink)]"
                    strokeWidth={1.5}
                  />
                </Accordion.Trigger>
              </Accordion.Header>
              <Accordion.Content className="accordion-content overflow-hidden">
                <p className="pb-5 pr-8 text-[14px] leading-[1.65] text-[var(--ink-2)]">{item.a}</p>
              </Accordion.Content>
            </Accordion.Item>
          ))}
        </Accordion.Root>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-[var(--line)] py-10">
        <div className="mx-auto flex max-w-[1200px] flex-col items-center justify-between gap-4 px-6 sm:flex-row">
          <div className="flex items-center gap-2.5 text-[14px]">
            <BrandMark size={22} />
            <span className="font-medium text-[var(--ink)]">Gramiqo</span>
            <span className="font-mono text-[12px] text-[var(--ink-3)]">v{APP_VERSION} · MIT</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-6 text-[13px] text-[var(--ink-2)]">
            <a href="/d.html" className="transition-colors duration-150 hover:text-[var(--ink)]">
              Web saver
            </a>
            <a href="/about" className="transition-colors duration-150 hover:text-[var(--ink)]">
              About
            </a>
            <a href="/privacy" className="transition-colors duration-150 hover:text-[var(--ink)]">
              Privacy Policy
            </a>
            <a
              href={ISSUE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors duration-150 hover:text-[var(--ink)]"
            >
              Report a bug
            </a>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors duration-150 hover:text-[var(--ink)]"
            >
              GitHub
            </a>
          </div>
        </div>
      </footer>

      <DownloadChoiceModal
        open={downloadModalOpen}
        onClose={() => setDownloadModalOpen(false)}
        zipUrl={ZIP_URL}
        zipFilename={ZIP_FILENAME}
        version={APP_VERSION}
      />
    </div>
  );
}
