import React, { useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { motion, AnimatePresence } from "framer-motion";
import {
  Download,
  Music,
  Check,
  Loader2,
  Play,
  Search,
  Heart,
  MessageCircle,
  Send,
  Bookmark,
  Volume2,
} from "lucide-react";

const EASE = [0.22, 1, 0.36, 1];

const SEARCH_PRESETS = {
  kyoto: [
    { id: "k1", author: "kengo.studio", views: "2.4M", duration: "0:18", title: "Stone courtyard in rain", img: "/reel-still.jpg", pos: "object-center" },
    { id: "k2", author: "nordic.lines", views: "890K", duration: "0:24", title: "Timber joinery detail", img: "/reel-still.jpg", pos: "object-left-top" },
    { id: "k3", author: "atelier.form", views: "1.3M", duration: "0:14", title: "Afternoon shadow study", img: "/reel-still.jpg", pos: "object-right-bottom" },
    { id: "k4", author: "mono.space", views: "640K", duration: "0:31", title: "Reflecting pool stillness", img: "/reel-still.jpg", pos: "object-bottom" },
    { id: "k5", author: "swiss.grid", views: "412K", duration: "0:19", title: "Cedar roof overhang", img: "/reel-still.jpg", pos: "object-top" },
    { id: "k6", author: "frame.archive", views: "1.9M", duration: "0:27", title: "Maple branch at 5pm", img: "/reel-still.jpg", pos: "object-right" },
    { id: "k7", author: "still.light", views: "715K", duration: "0:15", title: "Travertine stair dusk", img: "/reel-still.jpg", pos: "object-left" },
    { id: "k8", author: "zen.spaces", views: "1.6M", duration: "0:21", title: "Bamboo shadow play", img: "/reel-still.jpg", pos: "object-right-top" },
    { id: "k9", author: "arch.notes", views: "530K", duration: "0:11", title: "Courtyard rain ripple", img: "/reel-still.jpg", pos: "object-left-bottom" },
    { id: "k10", author: "quiet.stone", views: "980K", duration: "0:29", title: "Evening lantern walk", img: "/reel-still.jpg", pos: "object-center" },
  ],
  "street film": [
    { id: "s1", author: "35mm.tokyo", views: "3.1M", duration: "0:16", title: "Evening commute 35mm", img: "/reel-still.jpg", pos: "object-right-top" },
    { id: "s2", author: "cine.frame", views: "1.1M", duration: "0:22", title: "Quiet alley sunlight", img: "/reel-still.jpg", pos: "object-center" },
    { id: "s3", author: "analog.walk", views: "780K", duration: "0:12", title: "Station platform pause", img: "/reel-still.jpg", pos: "object-left-bottom" },
    { id: "s4", author: "leica.notes", views: "945K", duration: "0:29", title: "Morning coffee pour", img: "/reel-still.jpg", pos: "object-bottom" },
    { id: "s5", author: "night.reel", views: "2.2M", duration: "0:15", title: "Crosswalk reflections", img: "/reel-still.jpg", pos: "object-left" },
    { id: "s6", author: "portra.lab", views: "520K", duration: "0:20", title: "Golden hour tram", img: "/reel-still.jpg", pos: "object-top" },
    { id: "s7", author: "grain.club", views: "840K", duration: "0:17", title: "Rain on subway glass", img: "/reel-still.jpg", pos: "object-right" },
    { id: "s8", author: "shibuya.log", views: "1.5M", duration: "0:25", title: "Midnight neon fade", img: "/reel-still.jpg", pos: "object-left-top" },
    { id: "s9", author: "film.diary", views: "610K", duration: "0:13", title: "Afternoon crosswalk", img: "/reel-still.jpg", pos: "object-right-bottom" },
    { id: "s10", author: "kodak.walk", views: "1.2M", duration: "0:23", title: "Sunset bridge pan", img: "/reel-still.jpg", pos: "object-center" },
  ],
};

export function InteractivePreview() {
  const [tab, setTab] = useState("download");
  const [mp4State, setMp4State] = useState("idle");
  const [mp3State, setMp3State] = useState("idle");
  const [toast, setToast] = useState("");
  const [query, setQuery] = useState("kyoto");
  const [cardSaved, setCardSaved] = useState({});
  const [scrubPct, setScrubPct] = useState(0.58);
  const [isScrubbing, setIsScrubbing] = useState(false);

  const fmtDemoTime = (ratio) => {
    const s = Math.round(ratio * 28);
    return `0:${s < 10 ? "0" : ""}${s}`;
  };

  const updateDemoScrub = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width) return;
    setScrubPct(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
  };

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 2400);
  };

  const triggerVideoSave = (kind) => {
    if (kind === "mp4") {
      if (mp4State !== "idle") return;
      setMp4State("finding");
      setTimeout(() => setMp4State("saving"), 450);
      setTimeout(() => {
        setMp4State("done");
        showToast("Saved gramiqo-reel-1080p.mp4");
      }, 1050);
      setTimeout(() => setMp4State("idle"), 2900);
    } else {
      if (mp3State !== "idle") return;
      setMp3State("finding");
      setTimeout(() => setMp3State("saving"), 500);
      setTimeout(() => {
        setMp3State("done");
        showToast("Saved gramiqo-audio-320k.mp3");
      }, 1200);
      setTimeout(() => setMp3State("idle"), 3100);
    }
  };

  const triggerCardSave = (id, fmt) => {
    const key = `${id}-${fmt}`;
    setCardSaved((p) => ({ ...p, [key]: "loading" }));
    setTimeout(() => {
      setCardSaved((p) => ({ ...p, [key]: "done" }));
      showToast(fmt === "mp3" ? "Saved 320kbps MP3" : "Saved full-quality MP4");
    }, 600);
    setTimeout(() => {
      setCardSaved((p) => {
        const next = { ...p };
        delete next[key];
        return next;
      });
    }, 2200);
  };

  const presetKey =
    Object.keys(SEARCH_PRESETS).find((k) => k.includes(query.toLowerCase().trim())) || "kyoto";
  const gridItems = SEARCH_PRESETS[presetKey];

  return (
    <Tabs.Root value={tab} onValueChange={setTab} className="w-full">
      {/* Quiet segmented control adapting to current theme */}
      <div className="mb-3 flex items-center justify-between gap-4">
        <Tabs.List className="inline-flex rounded-[10px] border border-[var(--line)] bg-[var(--bg-raised)] p-1">
          {[
            { id: "download", label: "On-video download" },
            { id: "search", label: "Mobile video search" },
          ].map((item) => {
            const active = tab === item.id;
            return (
              <Tabs.Trigger
                key={item.id}
                value={item.id}
                className={`relative rounded-[6px] px-3 py-1.5 text-[13px] font-medium transition-colors duration-150 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                  active ? "text-[var(--ink)]" : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="gq-preview-tab"
                    transition={{ duration: 0.22, ease: EASE }}
                    className="absolute inset-0 rounded-[6px] bg-[var(--bg-card)] border border-[var(--line)]"
                  />
                )}
                <span className="relative z-10">{item.label}</span>
              </Tabs.Trigger>
            );
          })}
        </Tabs.List>

        <span className="hidden sm:inline font-mono text-[12px] text-[var(--ink-3)] tabular-nums">
          1080p · 320k
        </span>
      </div>

      {/* Product window (Instagram dark chrome + warm sunlit photograph moment) */}
      <div
        className="relative overflow-hidden rounded-[16px] border border-[var(--line-strong)] bg-[#12110f]"
        style={{ boxShadow: "var(--shadow-window)" }}
      >
        {/* Quiet browser top bar */}
        <div className="flex h-10 items-center justify-between border-b border-[#efe9de]/8 bg-[#181614] px-4">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-[#efe9de]/14" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#efe9de]/14" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#efe9de]/14" />
          </div>
          <div className="font-mono text-[12px] text-[#8a847a]">
            {tab === "download" ? "instagram.com/reels/C9xK2m" : "instagram.com · Search"}
          </div>
          <div className="w-10" />
        </div>

        <div className="relative min-h-[448px] bg-[#12110f] p-5 sm:p-6">
          <AnimatePresence mode="wait">
            {tab === "download" ? (
              <motion.div
                key="download"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.24, ease: EASE }}
                className="mx-auto flex max-w-[420px] items-center justify-center gap-5"
              >
                {/* The bright moment: real sunlit Kyoto courtyard photograph */}
                <div className="relative aspect-[3/4] w-[280px] sm:w-[300px] overflow-hidden rounded-[12px] border border-[#efe9de]/10 bg-[#1c1a18]">
                  <img
                    src="/reel-still.jpg"
                    alt="Sunlit Kyoto travertine courtyard video frame"
                    className="h-full w-full object-cover"
                    fetchPriority="high"
                  />

                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/25 via-transparent to-black/75" />

                  {/* Gramiqo 1-Click MP4 | MP3 Control — exact real placement */}
                  <div className="absolute right-3 top-3 z-20 inline-flex h-[34px] items-center gap-0.5 rounded-[10px] border border-[#efe9de]/16 bg-[#12110f]/82 p-[3px] backdrop-blur-md">
                    <button
                      type="button"
                      onClick={() => triggerVideoSave("mp4")}
                      className={`inline-flex h-7 items-center gap-1.5 rounded-[7px] px-2.5 text-[12px] font-medium transition-colors duration-150 active:scale-[0.97] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#c83e18] ${
                        mp4State === "done"
                          ? "bg-[#16a34a] text-white"
                          : mp4State !== "idle"
                          ? "bg-[#262421] text-[#efe9de]"
                          : "text-[#efe9de] hover:bg-[#c83e18] hover:text-white"
                      }`}
                    >
                      {mp4State === "idle" && (
                        <>
                          <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
                          <span>MP4</span>
                        </>
                      )}
                      {(mp4State === "finding" || mp4State === "saving") && (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#efe9de]" strokeWidth={1.5} />
                          <span>{mp4State === "finding" ? "HD" : "Saving"}</span>
                        </>
                      )}
                      {mp4State === "done" && (
                        <>
                          <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
                          <span>Saved</span>
                        </>
                      )}
                    </button>

                    <span className="h-3.5 w-px bg-[#efe9de]/14" />

                    <button
                      type="button"
                      onClick={() => triggerVideoSave("mp3")}
                      className={`inline-flex h-7 items-center gap-1.5 rounded-[7px] px-2.5 text-[12px] font-medium transition-colors duration-150 active:scale-[0.97] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#c83e18] ${
                        mp3State === "done"
                          ? "bg-[#16a34a] text-white"
                          : mp3State !== "idle"
                          ? "bg-[#262421] text-[#efe9de]"
                          : "text-[#efe9de] hover:bg-[#efe9de] hover:text-[#12110f]"
                      }`}
                    >
                      {mp3State === "idle" && (
                        <>
                          <Music className="h-3.5 w-3.5" strokeWidth={1.5} />
                          <span>MP3</span>
                        </>
                      )}
                      {(mp3State === "finding" || mp3State === "saving") && (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#efe9de]" strokeWidth={1.5} />
                          <span>{mp3State === "finding" ? "Audio" : "320k"}</span>
                        </>
                      )}
                      {mp3State === "done" && (
                        <>
                          <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
                          <span>Saved</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Native-feeling Reel caption overlay */}
                  <div className="absolute inset-x-0 bottom-0 p-4">
                    <div className="flex items-center gap-2">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#efe9de]/20 text-[11px] font-medium text-[#efe9de]">
                        K
                      </span>
                      <span className="text-[13px] font-medium text-[#efe9de]">kengo.studio</span>
                      <span className="rounded-[5px] border border-[#efe9de]/25 px-1.5 py-0.5 text-[11px] text-[#efe9de]/85">
                        Follow
                      </span>
                    </div>
                    <p className="mt-1.5 truncate text-[12px] text-[#efe9de]/75">
                      Kyoto courtyard light · Original audio
                    </p>
                    <div className="mt-3 flex items-center gap-2.5">
                      <div
                        role="slider"
                        aria-label="Interactive reel timeline"
                        aria-valuemin={0}
                        aria-valuemax={28}
                        aria-valuenow={Math.round(scrubPct * 28)}
                        onPointerDown={(e) => {
                          setIsScrubbing(true);
                          e.currentTarget.setPointerCapture?.(e.pointerId);
                          updateDemoScrub(e);
                        }}
                        onPointerMove={(e) => {
                          if (isScrubbing) updateDemoScrub(e);
                        }}
                        onPointerUp={(e) => {
                          setIsScrubbing(false);
                          e.currentTarget.releasePointerCapture?.(e.pointerId);
                        }}
                        className="group/scrub relative flex h-5 flex-1 cursor-pointer items-center touch-none select-none"
                      >
                        <div
                          className="pointer-events-none absolute -top-6 -translate-x-1/2 rounded-[5px] border border-[#efe9de]/14 bg-[#12110f]/90 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#efe9de] tabular-nums opacity-0 transition-opacity duration-150 group-hover/scrub:opacity-100"
                          style={{
                            left: `${Math.max(14, Math.min(86, scrubPct * 100))}%`,
                            opacity: isScrubbing ? 1 : undefined,
                          }}
                        >
                          {fmtDemoTime(scrubPct)} / 0:28
                        </div>
                        <div className="relative h-[2.5px] w-full rounded-full bg-[#efe9de]/25 transition-all duration-150 group-hover/scrub:h-[4.5px]">
                          <div
                            className="h-full rounded-full bg-[#efe9de]"
                            style={{ width: `${(scrubPct * 100).toFixed(1)}%` }}
                          />
                          <div
                            className={`absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full transition-transform duration-150 ${
                              isScrubbing
                                ? "scale-110 bg-[#ff4d1c]"
                                : "scale-0 bg-white group-hover/scrub:scale-95"
                            }`}
                            style={{ left: `${(scrubPct * 100).toFixed(1)}%` }}
                          />
                        </div>
                      </div>
                      <Volume2 className="h-3.5 w-3.5 text-[#efe9de]/80" strokeWidth={1.5} />
                    </div>
                  </div>
                </div>

                {/* Instagram right rail */}
                <div className="hidden sm:flex flex-col items-center gap-5 self-end pb-3 text-[#aaa398]">
                  <div className="flex flex-col items-center gap-1">
                    <Heart className="h-[18px] w-[18px]" strokeWidth={1.5} />
                    <span className="font-mono text-[11px] tabular-nums">48.2K</span>
                  </div>
                  <div className="flex flex-col items-center gap-1">
                    <MessageCircle className="h-[18px] w-[18px]" strokeWidth={1.5} />
                    <span className="font-mono text-[11px] tabular-nums">312</span>
                  </div>
                  <Send className="h-[18px] w-[18px]" strokeWidth={1.5} />
                  <Bookmark className="h-[18px] w-[18px]" strokeWidth={1.5} />
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="search"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.24, ease: EASE }}
                className="mx-auto w-full"
              >
                <div className="flex h-10 items-center gap-2.5 rounded-[10px] border border-[#efe9de]/10 bg-[#262421] px-3">
                  <Search className="h-4 w-4 text-[#8a847a]" strokeWidth={1.5} />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search"
                    aria-label="Search preview"
                    className="w-full bg-transparent text-[13px] text-[#efe9de] placeholder:text-[#8a847a] outline-none"
                  />
                  <kbd className="rounded-[4px] border border-[#efe9de]/14 bg-[#1c1a18] px-1.5 py-0.5 font-mono text-[11px] text-[#8a847a]">
                    /
                  </kbd>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="rounded-[6px] bg-[#c83e18] px-2.5 py-1 text-[12px] font-medium text-white">
                      Top
                    </span>
                    <span className="rounded-[6px] border border-[#efe9de]/10 px-2.5 py-1 text-[12px] text-[#aaa398] tabular-nums">
                      Videos ({gridItems.length})
                    </span>
                    <span className="rounded-[6px] border border-[#efe9de]/10 px-2.5 py-1 text-[12px] text-[#aaa398]">
                      Accounts
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    {Object.keys(SEARCH_PRESETS).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setQuery(preset)}
                        className={`rounded-[6px] px-2 py-1 font-mono text-[11px] transition-colors duration-150 cursor-pointer ${
                          presetKey === preset
                            ? "bg-[#262421] text-[#efe9de]"
                            : "text-[#8a847a] hover:text-[#efe9de]"
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-3 sm:grid-cols-5 gap-2">
                  {gridItems.map((item) => {
                    const mp4St = cardSaved[`${item.id}-mp4`];
                    const mp3St = cardSaved[`${item.id}-mp3`];
                    return (
                      <div
                        key={item.id}
                        className="group relative aspect-[9/14] overflow-hidden rounded-[10px] border border-[#efe9de]/8 bg-[#1c1a18]"
                      >
                        <img
                          src={item.img}
                          alt={item.title}
                          className={`h-full w-full object-cover ${item.pos} brightness-90`}
                        />
                        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/20" />

                        <div className="absolute right-1.5 top-1.5 z-10 flex gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity duration-150">
                          <button
                            type="button"
                            onClick={() => triggerCardSave(item.id, "mp4")}
                            className={`rounded-[5px] px-1.5 py-0.5 text-[10px] font-medium transition-colors duration-150 cursor-pointer ${
                              mp4St === "done"
                                ? "bg-[#16a34a] text-white"
                                : "bg-[#12110f]/85 text-[#efe9de] hover:bg-[#c83e18]"
                            }`}
                          >
                            {mp4St === "loading" ? "…" : mp4St === "done" ? "✓" : "MP4"}
                          </button>
                          <button
                            type="button"
                            onClick={() => triggerCardSave(item.id, "mp3")}
                            className={`rounded-[5px] px-1.5 py-0.5 text-[10px] font-medium transition-colors duration-150 cursor-pointer ${
                              mp3St === "done"
                                ? "bg-[#16a34a] text-white"
                                : "bg-[#12110f]/85 text-[#efe9de] hover:bg-[#efe9de] hover:text-[#12110f]"
                            }`}
                          >
                            {mp3St === "loading" ? "…" : mp3St === "done" ? "✓" : "MP3"}
                          </button>
                        </div>

                        <div className="absolute inset-x-0 bottom-0 flex items-center justify-between px-2 pb-1.5 text-[11px] font-medium text-[#efe9de] tabular-nums">
                          <span className="inline-flex items-center gap-1">
                            <Play className="h-2.5 w-2.5 fill-current" />
                            {item.views}
                          </span>
                          <span className="font-mono text-[10px] text-[#efe9de]/65">{item.duration}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {toast && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={{ duration: 0.18, ease: EASE }}
                className="pointer-events-none absolute bottom-4 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-[8px] border border-[#efe9de]/12 bg-[#1c1a18] px-3.5 py-1.5 text-[12px] font-medium text-[#efe9de]"
              >
                {toast}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </Tabs.Root>
  );
}
