/* Gramiqo v3.2.0 — yt-tap.js (MAIN world on *://*.youtube.com/*, document_start)
   1. Passive MSE SourceBuffer.appendBuffer 1080p/1440p/4K stream capture:
      Records the exact unencrypted fMP4/WebM init + media segments YouTube's
      player buffers (even on SABR/UMP streams!), with exact timestamps and
      resolution parsed from moov/tkhd/mdhd/tfdt so Clip MP4 & MP3 finish in
      < 1 second at TRUE 1080p/4K with zero 403s!
   2. Parallel InnerTube resolver (ANDROID_VR 1080p + IOS 1080p HLS + ANDROID)
      for unbuffered timestamps on long videos.
*/
(() => {
  "use strict";
  if (window.__GRAMIQO_YT_TAP__) return;
  window.__GRAMIQO_YT_TAP__ = true;

  const nativeFetch = typeof window.fetch === "function" ? window.fetch.bind(window) : null;
  const playerCache = new Map();
  const passiveResponses = new Map();

  function currentVideoId() {
    try {
      const path = location.pathname || "";
      if (path.startsWith("/shorts/")) {
        const m = path.match(/^\/shorts\/([A-Za-z0-9_-]{8,15})/);
        if (m) return m[1];
      }
      const sp = new URLSearchParams(location.search);
      const v = sp.get("v");
      if (v && /^[A-Za-z0-9_-]{8,15}$/.test(v)) return v;
      const mp = document.getElementById("movie_player");
      const vd = mp?.getVideoData?.();
      if (vd?.video_id) return String(vd.video_id);
    } catch {}
    return "";
  }

  /* ---------------- Passive MSE 1080p/4K Segment Capture ---------------- */

  const MSE_MAX_BYTES = 180 * 1024 * 1024; // 180 MB rolling RAM cap
  let mseVid = "";
  let mseTotalBytes = 0;
  let mseVideoTracks = new Map(); // trackKey -> { mime, initBytes, timescale, defaultDur, width, height, segs: Map<key, {bytes, start, end, at}> }
  let mseAudioTracks = new Map();
  const sbMeta = new WeakMap(); // SourceBuffer -> { kind, mime, curTrackKey }

  function resetMseForVideo(vid) {
    if (vid && vid !== mseVid) {
      mseVid = vid;
      mseTotalBytes = 0;
      mseVideoTracks = new Map();
      mseAudioTracks = new Map();
    }
  }

  function evictOldMseIfNeeded() {
    while (mseTotalBytes > MSE_MAX_BYTES) {
      let oldest = null;
      let oldestMap = null;
      let oldestKey = null;
      for (const tracks of [mseVideoTracks, mseAudioTracks]) {
        for (const tr of tracks.values()) {
          for (const [k, s] of tr.segs.entries()) {
            if (!oldest || s.at < oldest.at) {
              oldest = s;
              oldestMap = tr.segs;
              oldestKey = k;
            }
          }
        }
      }
      if (!oldest || !oldestMap) break;
      oldestMap.delete(oldestKey);
      mseTotalBytes -= oldest.bytes.byteLength;
    }
  }

  function readU32(u8, o) {
    return ((u8[o] << 24) | (u8[o + 1] << 16) | (u8[o + 2] << 8) | u8[o + 3]) >>> 0;
  }
  function fourCC(u8, o) {
    return String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  }

  function walkMp4Boxes(u8, start, end, cb) {
    let off = start;
    while (off + 8 <= end) {
      let size = readU32(u8, off);
      const type = fourCC(u8, off + 4);
      let hdr = 8;
      if (size === 1 && off + 16 <= end) {
        size = readU32(u8, off + 8) * 4294967296 + readU32(u8, off + 12);
        hdr = 16;
      } else if (size === 0) {
        size = end - off;
      }
      if (size < hdr || off + size > end) break;
      cb(type, off, off + hdr, off + size);
      off += size;
    }
  }

  function parseMoovMeta(u8, moovBodyStart, moovEnd) {
    let timescale = 0;
    let width = 0;
    let height = 0;
    let defaultDur = 0;
    const scanContainer = (s, e, depth) => {
      if (depth > 5) return;
      walkMp4Boxes(u8, s, e, (type, _bs, body, bend) => {
        if (type === "trak" || type === "mdia" || type === "mvex") {
          scanContainer(body, bend, depth + 1);
        } else if (type === "mdhd" && body + 24 <= bend) {
          const ver = u8[body];
          const ts = ver === 1 && body + 28 <= bend ? readU32(u8, body + 20) : readU32(u8, body + 12);
          if (ts > 0) timescale = ts;
        } else if (type === "tkhd" && body + 84 <= bend) {
          const ver = u8[body];
          const wOff = ver === 1 ? body + 88 : body + 76;
          if (wOff + 8 <= bend) {
            const w = readU32(u8, wOff) >>> 16;
            const h = readU32(u8, wOff + 4) >>> 16;
            if (w > 0 && h > 0) { width = w; height = h; }
          }
        } else if (type === "trex" && body + 20 <= bend) {
          const d = readU32(u8, body + 12);
          if (d > 0) defaultDur = d;
        }
      });
    };
    scanContainer(moovBodyStart, moovEnd, 0);
    return { timescale, width, height, defaultDur };
  }

  function parseMoofTiming(u8, moofBodyStart, moofEnd, timescale, defaultDur) {
    if (!timescale) return null;
    let tfdt = -1;
    let sampleCount = 0;
    let totalDur = 0;
    let tfhdDur = defaultDur || 0;

    walkMp4Boxes(u8, moofBodyStart, moofEnd, (type, _bs, body, bend) => {
      if (type !== "traf") return;
      walkMp4Boxes(u8, body, bend, (t2, _b2, d2, e2) => {
        if (t2 === "tfhd" && d2 + 8 <= e2) {
          const flags = (u8[d2 + 1] << 16) | (u8[d2 + 2] << 8) | u8[d2 + 3];
          let pos = d2 + 8;
          if (flags & 0x000001) pos += 8;
          if (flags & 0x000002) pos += 4;
          if (flags & 0x000008 && pos + 4 <= e2) {
            tfhdDur = readU32(u8, pos);
          }
        } else if (t2 === "tfdt" && d2 + 8 <= e2) {
          const ver = u8[d2];
          if (ver === 1 && d2 + 12 <= e2) {
            tfdt = readU32(u8, d2 + 4) * 4294967296 + readU32(u8, d2 + 8);
          } else if (d2 + 8 <= e2) {
            tfdt = readU32(u8, d2 + 4);
          }
        } else if (t2 === "trun" && d2 + 8 <= e2) {
          const flags = (u8[d2 + 1] << 16) | (u8[d2 + 2] << 8) | u8[d2 + 3];
          const count = readU32(u8, d2 + 4);
          sampleCount += count;
          let pos = d2 + 8;
          if (flags & 0x000001) pos += 4;
          if (flags & 0x000004) pos += 4;
          const hasDur = Boolean(flags & 0x000100);
          const hasSize = Boolean(flags & 0x000200);
          const hasFlags = Boolean(flags & 0x000400);
          const hasCto = Boolean(flags & 0x000800);
          const entrySize = (hasDur ? 4 : 0) + (hasSize ? 4 : 0) + (hasFlags ? 4 : 0) + (hasCto ? 4 : 0);
          if (hasDur && entrySize > 0) {
            for (let i = 0; i < count && pos + 4 <= e2; i++) {
              totalDur += readU32(u8, pos);
              pos += entrySize;
            }
          } else if (tfhdDur > 0) {
            totalDur += count * tfhdDur;
          }
        }
      });
    });

    if (tfdt < 0) return null;
    const startSec = tfdt / timescale;
    const durSec = totalDur > 0 ? totalDur / timescale : sampleCount > 0 && tfhdDur > 0 ? (sampleCount * tfhdDur) / timescale : 2.0;
    return { start: startSec, end: startSec + Math.max(0.1, durSec) };
  }

  function quickHashBytes(u8) {
    let h = 2166136261 >>> 0;
    const step = Math.max(1, Math.floor(u8.byteLength / 64));
    for (let i = 0; i < u8.byteLength; i += step) {
      h ^= u8[i];
      h = Math.imul(h, 16777619) >>> 0;
    }
    return `${u8.byteLength}_${h.toString(36)}`;
  }

  function snapshotBuffered(sb) {
    const out = [];
    try {
      const b = sb.buffered;
      for (let i = 0; i < b.length; i++) out.push([b.start(i), b.end(i)]);
    } catch {}
    return out;
  }

  function diffBufferedRange(before, after) {
    if (!after.length) return null;
    if (!before.length) return after[after.length - 1];
    // Find range in `after` that grew or appeared
    for (const [as, ae] of after) {
      let matched = false;
      for (const [bs, be] of before) {
        if (as >= bs - 0.15 && ae <= be + 0.15) { matched = true; break; }
        if (Math.abs(as - bs) < 0.25 && ae > be + 0.1) return [be, ae];
        if (Math.abs(ae - be) < 0.25 && as < bs - 0.1) return [as, bs];
      }
      if (!matched) return [as, ae];
    }
    return null;
  }

  function recordMseChunk(sb, meta, u8, beforeBuf) {
    const vid = currentVideoId();
    if (!vid) return;
    resetMseForVideo(vid);

    const isMp4 = meta.mime.includes("mp4");
    const isWebm = meta.mime.includes("webm");
    if (!isMp4 && !isWebm) return;

    const map = meta.kind === "video" ? mseVideoTracks : mseAudioTracks;

    if (isMp4) {
      let initParts = [];
      let moovMeta = null;
      let mediaStart = -1;
      let timing = null;
      let curTrack = meta.curTrackKey ? map.get(meta.curTrackKey) : null;

      walkMp4Boxes(u8, 0, u8.byteLength, (type, bs, body, bend) => {
        if (type === "ftyp" || type === "moov") {
          initParts.push(u8.subarray(bs, bend));
          if (type === "moov") moovMeta = parseMoovMeta(u8, body, bend);
        } else if (type === "moof") {
          if (mediaStart < 0) mediaStart = bs;
          if (!timing && curTrack?.timescale) {
            timing = parseMoofTiming(u8, body, bend, curTrack.timescale, curTrack.defaultDur);
          } else if (!timing && moovMeta?.timescale) {
            timing = parseMoofTiming(u8, body, bend, moovMeta.timescale, moovMeta.defaultDur);
          }
        }
      });

      if (initParts.length && moovMeta) {
        const len = initParts.reduce((s, p) => s + p.byteLength, 0);
        const initBytes = new Uint8Array(len);
        let o = 0;
        for (const p of initParts) { initBytes.set(p, o); o += p.byteLength; }
        const key = `${meta.mime}|${quickHashBytes(initBytes)}`;
        if (!map.has(key)) {
          map.set(key, {
            mime: meta.mime,
            initBytes,
            timescale: moovMeta.timescale || 0,
            defaultDur: moovMeta.defaultDur || 0,
            width: moovMeta.width || 0,
            height: moovMeta.height || 0,
            segs: new Map(),
          });
          mseTotalBytes += initBytes.byteLength;
        }
        meta.curTrackKey = key;
        curTrack = map.get(key);
      }

      if (mediaStart >= 0 && curTrack) {
        const segBytes = mediaStart === 0 ? u8 : u8.slice(mediaStart);
        if (timing) {
          const segKey = Math.round(timing.start * 100);
          const prev = curTrack.segs.get(segKey);
          if (prev) mseTotalBytes -= prev.bytes.byteLength;
          curTrack.segs.set(segKey, { bytes: segBytes, start: timing.start, end: timing.end, at: Date.now() });
          mseTotalBytes += segBytes.byteLength;
          evictOldMseIfNeeded();
        } else {
          // Fallback: capture timing from SourceBuffer.buffered after updateend
          const trackRef = curTrack;
          sb.addEventListener(
            "updateend",
            () => {
              const rng = diffBufferedRange(beforeBuf, snapshotBuffered(sb));
              if (!rng) return;
              const segKey = Math.round(rng[0] * 100);
              const prev = trackRef.segs.get(segKey);
              if (prev) mseTotalBytes -= prev.bytes.byteLength;
              trackRef.segs.set(segKey, { bytes: segBytes, start: rng[0], end: rng[1], at: Date.now() });
              mseTotalBytes += segBytes.byteLength;
              evictOldMseIfNeeded();
            },
            { once: true }
          );
        }
      }
      return;
    }

    if (isWebm && u8.byteLength >= 4) {
      const isEbml = u8[0] === 0x1a && u8[1] === 0x45 && u8[2] === 0xdf && u8[3] === 0xa3;
      const isCluster = u8[0] === 0x1f && u8[1] === 0x43 && u8[2] === 0xb6 && u8[3] === 0x75;
      if (isEbml) {
        // Parse WebM PixelWidth (0xB0) / PixelHeight (0xBA) loosely inside Tracks
        let width = 0, height = 0;
        for (let i = 0; i < Math.min(u8.byteLength - 4, 4096); i++) {
          if (u8[i] === 0xb0 && (u8[i + 1] === 0x82 || u8[i + 1] === 0x81)) {
            const w = u8[i + 1] === 0x82 ? (u8[i + 2] << 8) | u8[i + 3] : u8[i + 2];
            if (w >= 256 && w <= 7680) width = w;
          } else if (u8[i] === 0xba && (u8[i + 1] === 0x82 || u8[i + 1] === 0x81)) {
            const h = u8[i + 1] === 0x82 ? (u8[i + 2] << 8) | u8[i + 3] : u8[i + 2];
            if (h >= 144 && h <= 4320) height = h;
          }
        }
        const key = `${meta.mime}|${quickHashBytes(u8)}`;
        if (!map.has(key)) {
          map.set(key, { mime: meta.mime, initBytes: u8, timescale: 1000, defaultDur: 0, width, height, segs: new Map() });
          mseTotalBytes += u8.byteLength;
        }
        meta.curTrackKey = key;
      } else if (isCluster && meta.curTrackKey) {
        const trackRef = map.get(meta.curTrackKey);
        if (trackRef) {
          sb.addEventListener(
            "updateend",
            () => {
              const rng = diffBufferedRange(beforeBuf, snapshotBuffered(sb));
              if (!rng) return;
              const segKey = Math.round(rng[0] * 100);
              const prev = trackRef.segs.get(segKey);
              if (prev) mseTotalBytes -= prev.bytes.byteLength;
              trackRef.segs.set(segKey, { bytes: u8, start: rng[0], end: rng[1], at: Date.now() });
              mseTotalBytes += u8.byteLength;
              evictOldMseIfNeeded();
            },
            { once: true }
          );
        }
      }
    }
  }

  try {
    if (typeof MediaSource !== "undefined" && MediaSource.prototype?.addSourceBuffer) {
      const origAdd = MediaSource.prototype.addSourceBuffer;
      MediaSource.prototype.addSourceBuffer = function (mimeType) {
        const sb = origAdd.apply(this, arguments);
        try {
          const m = String(mimeType || "").toLowerCase();
          const kind = m.startsWith("video/") ? "video" : m.startsWith("audio/") ? "audio" : "";
          if (kind) sbMeta.set(sb, { kind, mime: m, curTrackKey: "" });
        } catch {}
        return sb;
      };
    }
    if (typeof SourceBuffer !== "undefined" && SourceBuffer.prototype?.appendBuffer) {
      const origAppend = SourceBuffer.prototype.appendBuffer;
      SourceBuffer.prototype.appendBuffer = function (data) {
        try {
          const meta = sbMeta.get(this);
          if (meta && data && (data.byteLength || 0) >= 16) {
            const view = ArrayBuffer.isView(data)
              ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
              : new Uint8Array(data);
            const copy = new Uint8Array(view.byteLength);
            copy.set(view);
            const before = snapshotBuffered(this);
            recordMseChunk(this, meta, copy, before);
          }
        } catch {}
        return origAppend.apply(this, arguments);
      };
    }
  } catch {}

  function assembleMseTrack(tracksMap, startSec, endSec, preferHighRes) {
    const reqStart = Math.max(0, Number(startSec) || 0);
    const reqEnd = Math.max(reqStart + 0.5, Number(endSec) || 0);
    if (!reqEnd) return null;

    const candidates = [...tracksMap.values()];
    if (preferHighRes) {
      candidates.sort((a, b) => {
        const ra = a.width && a.height ? Math.min(a.width, a.height) : a.height || 0;
        const rb = b.width && b.height ? Math.min(b.width, b.height) : b.height || 0;
        const mp4A = a.mime.includes("mp4") ? 1 : 0;
        const mp4B = b.mime.includes("mp4") ? 1 : 0;
        return rb - ra || mp4B - mp4A || b.segs.size - a.segs.size;
      });
    } else {
      candidates.sort((a, b) => (b.mime.includes("mp4") ? 1 : 0) - (a.mime.includes("mp4") ? 1 : 0) || b.segs.size - a.segs.size);
    }

    for (const tr of candidates) {
      if (!tr.initBytes || !tr.segs.size) continue;
      const sorted = [...tr.segs.values()].sort((a, b) => a.start - b.start);
      const overlapping = sorted.filter((s) => s.end > reqStart - 0.5 && s.start < reqEnd + 0.5);
      if (!overlapping.length) continue;

      // Verify full contiguous coverage of [reqStart, reqEnd] (allow 1.2s tolerance at edges)
      if (overlapping[0].start > reqStart + 1.2) continue;
      if (overlapping[overlapping.length - 1].end < reqEnd - 1.2) continue;
      let hasGap = false;
      for (let i = 1; i < overlapping.length; i++) {
        if (overlapping[i].start - overlapping[i - 1].end > 1.5) {
          hasGap = true;
          break;
        }
      }
      if (hasGap) continue;

      const total = tr.initBytes.byteLength + overlapping.reduce((s, x) => s + x.bytes.byteLength, 0);
      const merged = new Uint8Array(total);
      merged.set(tr.initBytes, 0);
      let off = tr.initBytes.byteLength;
      for (const s of overlapping) {
        merged.set(s.bytes, off);
        off += s.bytes.byteLength;
      }
      const res = tr.width && tr.height ? Math.min(tr.width, tr.height) : tr.height || 0;
      return { buffer: merged.buffer, res, mime: tr.mime };
    }
    return null;
  }

  /* ---------------- InnerTube Multi-Tier Stream Resolver ---------------- */

  function extractFromPlayerResp(playerResp, sourceLabel) {
    if (!playerResp || typeof playerResp !== "object") return null;
    if (playerResp.playabilityStatus?.status && playerResp.playabilityStatus.status !== "OK") {
      return null;
    }
    const sd = playerResp.streamingData;
    const vd = playerResp.videoDetails || {};
    if (!sd) return null;

    const adaptive = Array.isArray(sd.adaptiveFormats) ? sd.adaptiveFormats : [];
    const formats = Array.isArray(sd.formats) ? sd.formats : [];
    const hlsUrl = typeof sd.hlsManifestUrl === "string" ? sd.hlsManifestUrl : "";

    let bestVideo = null;
    let bestVScore = -1;
    let bestAudio = null;
    let bestAScore = -1;
    let bestProg = null;
    let bestPScore = -1;

    for (const f of formats) {
      if (!f?.url) continue;
      const h = Number(f.height) || 0;
      const w = Number(f.width) || 0;
      const res = w && h ? Math.min(w, h) : h || w;
      const score = res * 100000 + (Number(f.bitrate) || 0);
      if (score > bestPScore) {
        bestPScore = score;
        bestProg = {
          label: sourceLabel,
          url: f.url,
          res,
          mime: String(f.mimeType || "video/mp4"),
          len: Number(f.contentLength) || 0,
        };
      }
    }

    for (const f of adaptive) {
      if (!f?.url) continue;
      const mime = String(f.mimeType || "").toLowerCase();
      const bw = Number(f.bitrate) || 0;

      if (mime.startsWith("video/")) {
        const w = Number(f.width) || 0;
        const h = Number(f.height) || 0;
        const res = w && h ? Math.min(w, h) : h || w;
        const isAvc = mime.includes("avc1");
        const isMp4 = mime.startsWith("video/mp4");
        const isVp9 = mime.includes("vp9") || mime.includes("vp09");
        const effRes = Math.min(res, 1080);
        const avcBonus = isAvc && res >= 1080 ? 500_000_000_000 : isAvc ? 200_000_000_000 : 0;
        const codecBonus = isAvc ? 80_000_000 : isMp4 ? 40_000_000 : isVp9 ? 20_000_000 : 0;
        const score = avcBonus + effRes * 1_000_000_000 + codecBonus + bw;
        if (score > bestVScore) {
          bestVScore = score;
          bestVideo = {
            url: f.url,
            res,
            mime,
            itag: f.itag || 0,
            len: Number(f.contentLength) || 0,
          };
        }
      } else if (mime.startsWith("audio/")) {
        const isAacMp4 = mime.startsWith("audio/mp4") || mime.includes("mp4a");
        const score = (isAacMp4 ? 10_000_000 : 0) + bw;
        if (score > bestAScore) {
          bestAScore = score;
          bestAudio = {
            url: f.url,
            mime,
            itag: f.itag || 0,
            len: Number(f.contentLength) || 0,
          };
        }
      }
    }

    if (!bestVideo && !bestAudio && !bestProg && !hlsUrl) return null;

    return {
      label: sourceLabel,
      videoId: String(vd.videoId || ""),
      title: String(vd.title || ""),
      duration: Number(vd.lengthSeconds) || 0,
      hlsUrl,
      video: bestVideo,
      audio: bestAudio,
      prog: bestProg,
    };
  }

  async function fetchInnerTubeClient(videoId, clientCfg) {
    if (!nativeFetch || !videoId) return null;
    const url = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false";
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 5000) : null;
    try {
      const res = await nativeFetch(url, {
        method: "POST",
        credentials: clientCfg.creds || "omit",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoId,
          context: {
            client: {
              clientName: clientCfg.clientName,
              clientVersion: clientCfg.clientVersion,
              ...(clientCfg.extra || {}),
              hl: "en",
              gl: "US",
            },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        }),
        signal: ctrl?.signal,
      });
      if (!res.ok) return null;
      const json = await res.json();
      return extractFromPlayerResp(json, clientCfg.label);
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function resolveYouTubeVideo(videoId) {
    const vid = String(videoId || currentVideoId() || "").trim();
    if (!vid) return null;

    const cached = playerCache.get(vid);
    if (
      cached &&
      Date.now() - cached.at < 6 * 60 * 1000 &&
      (cached.hlsUrl || cached.directPairs.length || cached.progressives.length)
    ) {
      return cached;
    }

    const extracts = [];

    try {
      const mp = document.getElementById("movie_player");
      const liveResp = mp?.getPlayerResponse?.();
      if (liveResp?.videoDetails?.videoId === vid) {
        const ex = extractFromPlayerResp(liveResp, "movie_player");
        if (ex) extracts.push(ex);
      }
    } catch {}
    if (window.ytInitialPlayerResponse?.videoDetails?.videoId === vid) {
      const ex = extractFromPlayerResp(window.ytInitialPlayerResponse, "initial");
      if (ex) extracts.push(ex);
    }
    const passive = passiveResponses.get(vid);
    if (passive) extracts.push(passive);

    const clients = [
      {
        label: "android_vr_inc",
        clientName: "ANDROID_VR",
        clientVersion: "1.61.48",
        creds: "include",
        extra: { deviceMake: "Oculus", deviceModel: "Quest 3", osName: "Android", osVersion: "12L", androidSdkVersion: 32 },
      },
      {
        label: "android_vr",
        clientName: "ANDROID_VR",
        clientVersion: "1.61.48",
        creds: "omit",
        extra: { deviceMake: "Oculus", deviceModel: "Quest 3", osName: "Android", osVersion: "12L", androidSdkVersion: 32 },
      },
      {
        label: "ios",
        clientName: "IOS",
        clientVersion: "20.10.4",
        creds: "omit",
        extra: { deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iOS", osVersion: "18.3.2.22D82" },
      },
      {
        label: "android",
        clientName: "ANDROID",
        clientVersion: "20.10.38",
        creds: "omit",
        extra: { osName: "Android", osVersion: "14", androidSdkVersion: 34 },
      },
    ];

    const results = await Promise.all(clients.map((cfg) => fetchInnerTubeClient(vid, cfg)));
    for (const r of results) {
      if (r) extracts.push(r);
    }

    let title = (document.title || "").replace(/\s*-\s*YouTube\s*$/i, "").trim() || vid;
    let duration = 0;
    let hlsUrl = "";
    const directPairs = [];
    const progressives = [];
    const seenV = new Set();
    const seenP = new Set();

    const priority = { android_vr_inc: 1, android_vr: 2, movie_player: 3, initial: 4, passive: 5, ios: 6, android: 7 };
    extracts.sort((a, b) => (priority[a.label] || 99) - (priority[b.label] || 99));

    for (const ex of extracts) {
      if (ex.title && (!title || title === vid)) title = ex.title;
      if (ex.duration > duration) duration = ex.duration;
      if (ex.hlsUrl && !hlsUrl) hlsUrl = ex.hlsUrl;

      if (ex.video?.url && ex.audio?.url && !seenV.has(ex.video.url)) {
        seenV.add(ex.video.url);
        directPairs.push({
          label: ex.label,
          videoUrl: ex.video.url,
          videoRes: ex.video.res || 0,
          videoMime: ex.video.mime || "",
          videoLen: ex.video.len || 0,
          audioUrl: ex.audio.url,
          audioMime: ex.audio.mime || "",
          audioLen: ex.audio.len || 0,
        });
      }
      if (ex.prog?.url && !seenP.has(ex.prog.url)) {
        seenP.add(ex.prog.url);
        progressives.push(ex.prog);
      }
    }

    progressives.sort((a, b) => (b.res || 0) - (a.res || 0));

    const bundle = {
      videoId: vid,
      title,
      duration,
      hlsUrl,
      directPairs,
      progressives,
      at: Date.now(),
    };

    if (hlsUrl || directPairs.length || progressives.length) {
      playerCache.set(vid, bundle);
      if (playerCache.size > 20) playerCache.delete(playerCache.keys().next().value);
    }
    return bundle;
  }

  // Passive tap of YouTube's own /youtubei/v1/player responses
  try {
    if (nativeFetch) {
      window.fetch = function (...args) {
        const p = nativeFetch(...args);
        try {
          const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
          if (url.includes("/youtubei/v1/player")) {
            p.then((res) => {
              if (!res || !res.ok) return;
              res.clone().json().then((j) => {
                const ex = extractFromPlayerResp(j, "passive");
                if (ex?.videoId && (ex.hlsUrl || ex.video?.url || ex.prog?.url)) {
                  passiveResponses.set(ex.videoId, ex);
                  if (passiveResponses.size > 12) passiveResponses.delete(passiveResponses.keys().next().value);
                }
              }).catch(() => {});
            }).catch(() => {});
          }
        } catch {}
        return p;
      };
    }
  } catch {}

  window.addEventListener("message", (ev) => {
    if (ev.source !== window) return;
    const msg = ev.data;
    if (!msg || msg.source !== "gramiqo-yt-cs") return;

    if (msg.type === "YT_RESOLVE" && msg.reqId) {
      resolveYouTubeVideo(msg.videoId)
        .then((data) => {
          window.postMessage({ source: "gramiqo-yt-main", type: "YT_RESOLVE_RES", reqId: msg.reqId, data: data || null }, "*");
        })
        .catch(() => {
          window.postMessage({ source: "gramiqo-yt-main", type: "YT_RESOLVE_RES", reqId: msg.reqId, data: null }, "*");
        });
    } else if (msg.type === "YT_GET_MSE_CLIP" && msg.reqId) {
      try {
        const vid = String(msg.videoId || currentVideoId() || "");
        if (!vid || vid !== mseVid) {
          window.postMessage({ source: "gramiqo-yt-main", type: "YT_GET_MSE_CLIP_RES", reqId: msg.reqId, data: null }, "*");
          return;
        }
        const needV = msg.needVideo !== false;
        const needA = msg.needAudio !== false;
        const vOut = needV ? assembleMseTrack(mseVideoTracks, msg.startSec, msg.endSec, true) : null;
        const aOut = needA ? assembleMseTrack(mseAudioTracks, msg.startSec, msg.endSec, false) : null;
        if ((needV && !vOut) || (needA && !aOut)) {
          window.postMessage({ source: "gramiqo-yt-main", type: "YT_GET_MSE_CLIP_RES", reqId: msg.reqId, data: null }, "*");
          return;
        }
        const transfers = [];
        if (vOut?.buffer) transfers.push(vOut.buffer);
        if (aOut?.buffer) transfers.push(aOut.buffer);
        window.postMessage(
          {
            source: "gramiqo-yt-main",
            type: "YT_GET_MSE_CLIP_RES",
            reqId: msg.reqId,
            data: {
              vBuf: vOut?.buffer || null,
              vRes: vOut?.res || 0,
              aBuf: aOut?.buffer || null,
            },
          },
          "*",
          transfers
        );
      } catch {
        window.postMessage({ source: "gramiqo-yt-main", type: "YT_GET_MSE_CLIP_RES", reqId: msg.reqId, data: null }, "*");
      }
    }
  });
})();
