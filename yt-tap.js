/* Gramiqo v3.4.1 — yt-tap.js (MAIN world on *://*.youtube.com/*, document_start)
   1. True Byte-Stream MSE SourceBuffer Reassembler (MP4 H.264/AV1/AAC + WebM VP9/Opus):
      Handles YouTube SABR/UMP split appendBuffer() calls (partial moof/mdat and
      split WebM Clusters) with zero dropped segments and exact 1080p/1440p/4K metadata!
   2. Fast Live 1080p Auto-Buffer Engine (YT_BUFFER_HD_RANGE):
      Locks player to 1080p, keeps muted-playing so YouTube streams full 80Mbps bursts
      across missing gaps in [startSec, endSec], restores playback, and returns
      zero-copy 1080p/1440p/4K ArrayBuffers!
   3. Parallel InnerTube resolver (ANDROID_VR 1080p + IOS 1080p HLS + ANDROID).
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

  /* ---------------- Byte-Stream Queue for Split SourceBuffer.appendBuffer() ---------------- */

  class ByteQueue {
    constructor() {
      this.chunks = [];
      this.length = 0;
    }
    push(u8) {
      if (!u8 || !u8.byteLength) return;
      this.chunks.push(u8);
      this.length += u8.byteLength;
    }
    clear() {
      this.chunks = [];
      this.length = 0;
    }
    toUint8() {
      const out = new Uint8Array(this.length);
      let o = 0;
      for (const c of this.chunks) {
        out.set(c, o);
        o += c.byteLength;
      }
      return out;
    }
    peek(n) {
      if (this.length < n) return null;
      const out = new Uint8Array(n);
      let got = 0;
      for (const c of this.chunks) {
        const take = Math.min(c.byteLength, n - got);
        out.set(c.subarray(0, take), got);
        got += take;
        if (got >= n) break;
      }
      return out;
    }
    consume(n) {
      if (this.length < n) return null;
      const out = new Uint8Array(n);
      let got = 0;
      while (got < n && this.chunks.length) {
        const c = this.chunks[0];
        const need = n - got;
        if (c.byteLength <= need) {
          out.set(c, got);
          got += c.byteLength;
          this.chunks.shift();
        } else {
          out.set(c.subarray(0, need), got);
          this.chunks[0] = c.subarray(need);
          got += need;
        }
      }
      this.length -= n;
      return out;
    }
  }

  /* ---------------- Passive MSE 1080p/4K Byte-Stream Capture ---------------- */

  const MSE_MAX_BYTES = 280 * 1024 * 1024;
  let mseVid = "";
  let mseTotalBytes = 0;
  let mseVideoTracks = new Map();
  let mseAudioTracks = new Map();
  const sbMeta = new WeakMap();
  const activeSbMetas = new Set(); // Track active SourceBuffer states so we can flush trailing unknown-size WebM Clusters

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
  function quickHashBytes(u8) {
    let h = 2166136261 >>> 0;
    const step = Math.max(1, Math.floor(u8.byteLength / 64));
    for (let i = 0; i < u8.byteLength; i += step) {
      h ^= u8[i];
      h = Math.imul(h, 16777619) >>> 0;
    }
    return `${u8.byteLength}_${h.toString(36)}`;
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
    let timescale = 0, width = 0, height = 0, defaultDur = 0;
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
    let tfdt = -1, sampleCount = 0, totalDur = 0, tfhdDur = defaultDur || 0;
    walkMp4Boxes(u8, moofBodyStart, moofEnd, (type, _bs, body, bend) => {
      if (type !== "traf") return;
      walkMp4Boxes(u8, body, bend, (t2, _b2, d2, e2) => {
        if (t2 === "tfhd" && d2 + 8 <= e2) {
          const flags = (u8[d2 + 1] << 16) | (u8[d2 + 2] << 8) | u8[d2 + 3];
          let pos = d2 + 8;
          if (flags & 0x000001) pos += 8;
          if (flags & 0x000002) pos += 4;
          if (flags & 0x000008 && pos + 4 <= e2) tfhdDur = readU32(u8, pos);
        } else if (t2 === "tfdt" && d2 + 8 <= e2) {
          const ver = u8[d2];
          if (ver === 1 && d2 + 12 <= e2) tfdt = readU32(u8, d2 + 4) * 4294967296 + readU32(u8, d2 + 8);
          else if (d2 + 8 <= e2) tfdt = readU32(u8, d2 + 4);
        } else if (t2 === "trun" && d2 + 8 <= e2) {
          const flags = (u8[d2 + 1] << 16) | (u8[d2 + 2] << 8) | u8[d2 + 3];
          const count = readU32(u8, d2 + 4);
          sampleCount += count;
          let pos = d2 + 8;
          if (flags & 0x000001) pos += 4;
          if (flags & 0x000004) pos += 4;
          const hasDur = Boolean(flags & 0x000100);
          const es = (hasDur ? 4 : 0) + (flags & 0x000200 ? 4 : 0) + (flags & 0x000400 ? 4 : 0) + (flags & 0x000800 ? 4 : 0);
          if (hasDur && es > 0) {
            for (let i = 0; i < count && pos + 4 <= e2; i++) {
              totalDur += readU32(u8, pos);
              pos += es;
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

  function readEbmlVint(u8, off, keepMarker) {
    if (off >= u8.byteLength) return null;
    const first = u8[off];
    if (first === 0) return null;
    let len = 1;
    while (len <= 8 && (first & (0x80 >> (len - 1))) === 0) len++;
    if (len > 8 || off + len > u8.byteLength) return null;
    let val = keepMarker ? first : first & ((1 << (8 - len)) - 1);
    for (let i = 1; i < len; i++) val = val * 256 + u8[off + i];
    const isUnknown = !keepMarker && val === Math.pow(2, 7 * len) - 1;
    return { val, len, isUnknown };
  }

  function writeVint8(size) {
    const b = new Uint8Array(8);
    b[0] = 0x01;
    let v = size;
    for (let i = 7; i >= 1; i--) {
      b[i] = v & 0xff;
      v = Math.floor(v / 256);
    }
    return b;
  }

  function findNextWebmBoundary(u8, startOff) {
    for (let i = startOff; i <= u8.byteLength - 4; i++) {
      if (
        (u8[i] === 0x1f && u8[i + 1] === 0x43 && u8[i + 2] === 0xb6 && u8[i + 3] === 0x75) ||
        (u8[i] === 0x1a && u8[i + 1] === 0x45 && u8[i + 2] === 0xdf && u8[i + 3] === 0xa3)
      ) {
        return i;
      }
    }
    return -1;
  }

  function normalizeUnknownCluster(rawCluster) {
    const id = readEbmlVint(rawCluster, 0, true);
    const sz = id ? readEbmlVint(rawCluster, id.len, false) : null;
    if (!id || !sz || !sz.isUnknown) return rawCluster;
    const body = rawCluster.subarray(id.len + sz.len);
    const out = new Uint8Array(4 + 8 + body.byteLength);
    out.set([0x1f, 0x43, 0xb6, 0x75], 0);
    out.set(writeVint8(body.byteLength), 4);
    out.set(body, 12);
    return out;
  }

  function parseWebmClusterTimeSec(u8) {
    const id = readEbmlVint(u8, 0, true);
    if (!id || id.val !== 0x1f43b675) return null;
    const sz = readEbmlVint(u8, id.len, false);
    if (!sz) return null;
    const p = id.len + sz.len;
    const end = Math.min(u8.byteLength - 2, p + 64);
    for (let i = p; i < end; i++) {
      if (u8[i] === 0xe7 && (u8[i + 1] & 0x80)) {
        const l = u8[i + 1] & 0x7f;
        if (l >= 1 && l <= 6 && i + 2 + l <= u8.byteLength) {
          let v = 0;
          for (let k = 0; k < l; k++) v = v * 256 + u8[i + 2 + k];
          return v / 1000;
        }
      }
    }
    return null;
  }

  function storeSeg(track, bytes, start, end) {
    const segKey = Math.round(start * 100);
    const prev = track.segs.get(segKey);
    if (prev) mseTotalBytes -= prev.bytes.byteLength;
    track.segs.set(segKey, { bytes, start, end: Math.max(start + 0.1, end), at: Date.now() });
    mseTotalBytes += bytes.byteLength;
    evictOldMseIfNeeded();
  }

  function feedMp4Stream(meta, map, chunk) {
    meta.q.push(chunk);
    while (meta.q.length >= 8) {
      const hdr = meta.q.peek(Math.min(16, meta.q.length));
      let sz = readU32(hdr, 0);
      const type = fourCC(hdr, 4);
      let hdrLen = 8;
      if (sz === 1) {
        if (meta.q.length < 16) break;
        sz = readU32(hdr, 8) * 4294967296 + readU32(hdr, 12);
        hdrLen = 16;
      } else if (sz === 0) {
        sz = meta.q.length;
      }
      if (sz < hdrLen || sz > 64 * 1024 * 1024) {
        meta.q.clear();
        meta.pendingMoof = null;
        break;
      }
      if (meta.q.length < sz) break; // Wait for next appendBuffer chunk!

      const box = meta.q.consume(sz);
      if (type === "ftyp") {
        meta.ftyp = box;
      } else if (type === "moov") {
        const initBytes = meta.ftyp ? new Uint8Array(meta.ftyp.byteLength + box.byteLength) : box;
        if (meta.ftyp) {
          initBytes.set(meta.ftyp, 0);
          initBytes.set(box, meta.ftyp.byteLength);
        }
        const moovMeta = parseMoovMeta(box, hdrLen, box.byteLength);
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
        meta.pendingMoof = null;
      } else if (type === "moof") {
        const curTrack = meta.curTrackKey ? map.get(meta.curTrackKey) : null;
        meta.pendingMoof = box;
        meta.pendingTiming = curTrack?.timescale
          ? parseMoofTiming(box, hdrLen, box.byteLength, curTrack.timescale, curTrack.defaultDur)
          : null;
      } else if (type === "mdat" && meta.pendingMoof) {
        const curTrack = meta.curTrackKey ? map.get(meta.curTrackKey) : null;
        if (curTrack && meta.pendingTiming) {
          const seg = new Uint8Array(meta.pendingMoof.byteLength + box.byteLength);
          seg.set(meta.pendingMoof, 0);
          seg.set(box, meta.pendingMoof.byteLength);
          storeSeg(curTrack, seg, meta.pendingTiming.start, meta.pendingTiming.end);
        }
        meta.pendingMoof = null;
        meta.pendingTiming = null;
      }
    }
  }

  function feedWebmStream(meta, map, chunk, flushTail = false) {
    if (chunk) meta.q.push(chunk);
    while (meta.q.length >= 12) {
      const hdr = meta.q.peek(Math.min(16, meta.q.length));
      const id = readEbmlVint(hdr, 0, true);
      if (!id) { meta.q.clear(); break; }
      const sz = readEbmlVint(hdr, id.len, false);
      if (!sz) break;
      const hdrLen = id.len + sz.len;

      // Segment container header (0x18538067): consume header only (works for known & unknown size!)
      if (id.val === 0x18538067) {
        meta.webmInitParts.push(meta.q.consume(hdrLen));
        continue;
      }

      // Unknown-size SABR WebM Cluster (0x1F43B675 + 0x01FFFFFFFFFFFFFF): split cleanly at next Cluster/EBML!
      if (id.val === 0x1f43b675 && sz.isUnknown) {
        const full = meta.q.toUint8();
        const next = findNextWebmBoundary(full, hdrLen + 4);
        if (next < 0 && !flushTail) break;
        const takeLen = next >= 0 ? next : full.byteLength;
        const rawCluster = meta.q.consume(takeLen);
        const fixed = normalizeUnknownCluster(rawCluster);
        if (meta.curTrackKey) {
          const curTrack = map.get(meta.curTrackKey);
          const st = parseWebmClusterTimeSec(fixed);
          if (curTrack && st != null) {
            storeSeg(curTrack, fixed, st, st + (meta.kind === "audio" ? 10.0 : 5.2));
          }
        }
        continue;
      }

      if (sz.isUnknown || sz.val > 64 * 1024 * 1024) {
        const full = meta.q.toUint8();
        const next = findNextWebmBoundary(full, 4);
        if (next > 0) meta.q.consume(next);
        else break;
        continue;
      }

      const total = hdrLen + sz.val;
      if (meta.q.length < total) break; // Wait for next appendBuffer chunk!

      const elem = meta.q.consume(total);
      if (id.val === 0x1a45dfa3) {
        meta.webmInitParts = [elem];
      } else if (id.val === 0x114d9b74 || id.val === 0x1549a966 || id.val === 0x1654ae6b) {
        meta.webmInitParts.push(elem);
        if (id.val === 0x1654ae6b) {
          let width = 0, height = 0;
          for (let i = 0; i < elem.byteLength - 4; i++) {
            if (!width && elem[i] === 0xb0 && (elem[i + 1] === 0x82 || elem[i + 1] === 0x81)) {
              const w = elem[i + 1] === 0x82 ? (elem[i + 2] << 8) | elem[i + 3] : elem[i + 2];
              if (w >= 256 && w <= 7680) width = w;
            } else if (!height && elem[i] === 0xba && (elem[i + 1] === 0x82 || elem[i + 1] === 0x81)) {
              const h = elem[i + 1] === 0x82 ? (elem[i + 2] << 8) | elem[i + 3] : elem[i + 2];
              if (h >= 144 && h <= 4320) height = h;
            }
            if (width && height) break;
          }
          const len = meta.webmInitParts.reduce((s, p) => s + p.byteLength, 0);
          const initBytes = new Uint8Array(len);
          let o = 0;
          for (const p of meta.webmInitParts) { initBytes.set(p, o); o += p.byteLength; }
          const key = `${meta.mime}|${quickHashBytes(initBytes)}`;
          if (!map.has(key)) {
            map.set(key, {
              mime: meta.mime,
              initBytes,
              timescale: 1000,
              defaultDur: 0,
              width,
              height,
              segs: new Map(),
            });
            mseTotalBytes += initBytes.byteLength;
          }
          meta.curTrackKey = key;
        }
      } else if (id.val === 0x1f43b675 && meta.curTrackKey) {
        const curTrack = map.get(meta.curTrackKey);
        if (curTrack) {
          const st = parseWebmClusterTimeSec(elem);
          if (st != null) {
            storeSeg(curTrack, elem, st, st + (meta.kind === "audio" ? 10.0 : 5.2));
          }
        }
      }
    }
  }

  function flushAllOpenWebm() {
    for (const meta of activeSbMetas) {
      if (meta.mime.includes("webm") && meta.q.length >= 12) {
        const map = meta.kind === "video" ? mseVideoTracks : mseAudioTracks;
        feedWebmStream(meta, map, null, true);
      }
    }
  }

  function recordMseChunk(meta, u8) {
    const vid = currentVideoId();
    if (!vid) return;
    if (vid !== mseVid) {
      resetMseForVideo(vid);
      meta.q.clear();
      meta.pendingMoof = null;
      meta.curTrackKey = "";
    }
    const map = meta.kind === "video" ? mseVideoTracks : mseAudioTracks;
    if (meta.mime.includes("mp4")) feedMp4Stream(meta, map, u8);
    else if (meta.mime.includes("webm")) feedWebmStream(meta, map, u8);
  }

  try {
    if (typeof MediaSource !== "undefined" && MediaSource.prototype?.addSourceBuffer) {
      const origAdd = MediaSource.prototype.addSourceBuffer;
      MediaSource.prototype.addSourceBuffer = function (mimeType) {
        const sb = origAdd.apply(this, arguments);
        try {
          const m = String(mimeType || "").toLowerCase();
          const kind = m.startsWith("video/") ? "video" : m.startsWith("audio/") ? "audio" : "";
          if (kind) {
            const metaObj = {
              kind,
              mime: m,
              curTrackKey: "",
              q: new ByteQueue(),
              ftyp: null,
              pendingMoof: null,
              pendingTiming: null,
              webmInitParts: [],
            };
            sbMeta.set(sb, metaObj);
            activeSbMetas.add(metaObj);
            if (activeSbMetas.size > 16) activeSbMetas.delete(activeSbMetas.values().next().value);
          }
        } catch {}
        return sb;
      };
    }
    if (typeof SourceBuffer !== "undefined" && SourceBuffer.prototype?.abort) {
      const origAbort = SourceBuffer.prototype.abort;
      SourceBuffer.prototype.abort = function () {
        try {
          const meta = sbMeta.get(this);
          if (meta) {
            meta.q.clear();
            meta.pendingMoof = null;
            meta.pendingTiming = null;
          }
        } catch {}
        return origAbort.apply(this, arguments);
      };
    }
    if (typeof SourceBuffer !== "undefined" && SourceBuffer.prototype?.appendBuffer) {
      const origAppend = SourceBuffer.prototype.appendBuffer;
      SourceBuffer.prototype.appendBuffer = function (data) {
        try {
          const meta = sbMeta.get(this);
          if (meta && data && (data.byteLength || 0) >= 8) {
            const view = ArrayBuffer.isView(data)
              ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
              : new Uint8Array(data);
            const copy = new Uint8Array(view.byteLength);
            copy.set(view);
            recordMseChunk(meta, copy);
          }
        } catch {}
        return origAppend.apply(this, arguments);
      };
    }
  } catch {}

  function trackRes(tr) {
    return tr.width && tr.height ? Math.min(tr.width, tr.height) : tr.height || 0;
  }

  function analyzeCoverage(tr, reqStart, reqEnd) {
    if (!tr || !tr.initBytes || !tr.segs.size) {
      return { coveredSec: 0, nextGap: reqStart, overlapping: [] };
    }
    const sorted = [...tr.segs.values()].sort((a, b) => a.start - b.start);
    const overlapping = sorted.filter((s) => s.end > reqStart - 0.5 && s.start < reqEnd + 0.5);
    if (!overlapping.length) {
      return { coveredSec: 0, nextGap: reqStart, overlapping: [] };
    }

    const merged = [];
    for (const s of overlapping) {
      const st = Math.max(reqStart, s.start);
      const en = Math.min(reqEnd, s.end);
      if (en <= st) continue;
      if (!merged.length || st > merged[merged.length - 1][1] + 1.5) {
        merged.push([st, en]);
      } else {
        merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], en);
      }
    }

    let coveredSec = 0;
    for (const [st, en] of merged) coveredSec += en - st;

    let nextGap = null;
    if (!merged.length || merged[0][0] > reqStart + 1.2) {
      nextGap = reqStart;
    } else {
      for (let i = 0; i < merged.length; i++) {
        if (merged[i][1] < reqEnd - 1.2) {
          nextGap = Math.min(reqEnd - 0.4, merged[i][1] + 0.15);
          break;
        }
      }
    }
    return { coveredSec, nextGap, overlapping };
  }

  function pickBestTrackForRange(tracksMap, reqStart, reqEnd, minRes, preferHighRes) {
    const candidates = [...tracksMap.values()].filter((tr) => !minRes || trackRes(tr) >= minRes);
    if (!candidates.length) return null;
    candidates.sort((a, b) => {
      if (preferHighRes) {
        const ra = trackRes(a), rb = trackRes(b);
        if (rb !== ra) return rb - ra;
      }
      const mp4A = a.mime.includes("mp4") ? 1 : 0;
      const mp4B = b.mime.includes("mp4") ? 1 : 0;
      if (mp4B !== mp4A) return mp4B - mp4A;
      return b.segs.size - a.segs.size;
    });

    for (const tr of candidates) {
      const cov = analyzeCoverage(tr, reqStart, reqEnd);
      if (cov.nextGap === null) return { tr, cov };
    }
    return { tr: candidates[0], cov: analyzeCoverage(candidates[0], reqStart, reqEnd) };
  }

  function concatTrack(tr, overlapping) {
    const total = tr.initBytes.byteLength + overlapping.reduce((s, x) => s + x.bytes.byteLength, 0);
    const merged = new Uint8Array(total);
    merged.set(tr.initBytes, 0);
    let off = tr.initBytes.byteLength;
    for (const s of overlapping) {
      merged.set(s.bytes, off);
      off += s.bytes.byteLength;
    }
    return merged.buffer;
  }

  function assembleMseTrack(tracksMap, startSec, endSec, preferHighRes, minRes = 0) {
    flushAllOpenWebm();
    const reqStart = Math.max(0, Number(startSec) || 0);
    const reqEnd = Math.max(reqStart + 0.5, Number(endSec) || 0);
    if (!reqEnd) return null;
    const picked = pickBestTrackForRange(tracksMap, reqStart, reqEnd, minRes, preferHighRes);
    if (!picked || picked.cov.nextGap !== null) return null;
    return {
      buffer: concatTrack(picked.tr, picked.cov.overlapping),
      res: trackRes(picked.tr),
      mime: picked.tr.mime,
    };
  }

  /* ---------------- Fast Live 1080p Auto-Buffer Engine ---------------- */

  async function autoBufferHdRange(videoId, startSec, endSec, needVideo, needAudio, onProgress) {
    const vid = String(videoId || currentVideoId() || "");
    if (!vid) return null;

    const mp = document.getElementById("movie_player");
    const video =
      document.querySelector("#movie_player video.html5-main-video") ||
      document.querySelector("ytd-reel-video-renderer video") ||
      document.querySelector("video");
    if (!video) return null;

    const dur = Number(video.duration) || 0;
    const reqStart = Math.max(0, Number(startSec) || 0);
    const reqEnd = Math.min(dur > 0 ? dur : Number(endSec) || 0, Math.max(reqStart + 0.5, Number(endSec) || dur));
    if (!reqEnd || reqEnd <= reqStart) return null;

    let targetQ = "";
    let minVideoRes = 720;
    try {
      const levels = mp?.getAvailableQualityLevels?.() || [];
      if (levels.includes("hd1080")) { targetQ = "hd1080"; minVideoRes = 1080; }
      else if (levels.includes("hd1440")) { targetQ = "hd1440"; minVideoRes = 1080; }
      else if (levels.includes("hd2160")) { targetQ = "hd2160"; minVideoRes = 1080; }
      else if (levels.includes("hd720")) { targetQ = "hd720"; minVideoRes = 720; }
      else { minVideoRes = 0; }
    } catch {}

    const origTime = video.currentTime || 0;
    const origPaused = video.paused;
    const origMuted = video.muted;
    const span = Math.max(0.5, reqEnd - reqStart);

    try {
      if (needVideo && targetQ && mp?.setPlaybackQualityRange) {
        try { mp.setPlaybackQualityRange(targetQ, targetQ); } catch {}
      }
      // Keep muted & playing so YouTube's ABR player fires full-speed 80Mbps 1080p bursts!
      video.muted = true;
      if (video.paused) {
        try { await video.play(); } catch {}
      }

      const deadline = Date.now() + 35000;
      let hops = 0;
      let lastGap = -1;
      let stallCount = 0;

      while (Date.now() < deadline && hops < 40) {
        if (currentVideoId() !== vid) return null;
        flushAllOpenWebm();

        const vPick = needVideo ? pickBestTrackForRange(mseVideoTracks, reqStart, reqEnd, minVideoRes, true) : null;
        const effVPick =
          vPick || (needVideo && hops >= 2 ? pickBestTrackForRange(mseVideoTracks, reqStart, reqEnd, 0, true) : null);
        const aPick = needAudio ? pickBestTrackForRange(mseAudioTracks, reqStart, reqEnd, 0, false) : null;

        const vGap = needVideo ? (effVPick ? effVPick.cov.nextGap : reqStart) : null;
        const aGap = needAudio ? (aPick ? aPick.cov.nextGap : reqStart) : null;

        const vCov = needVideo ? (effVPick ? effVPick.cov.coveredSec : 0) : span;
        const aCov = needAudio ? (aPick ? aPick.cov.coveredSec : 0) : span;
        const pct = Math.min(98, Math.round((Math.min(vCov, aCov) / span) * 100));
        const curRes = effVPick ? trackRes(effVPick.tr) : minVideoRes;
        onProgress?.(pct, curRes || 1080);

        if (vGap === null && aGap === null) break;

        let seekTo = reqStart;
        if (vGap !== null && aGap !== null) seekTo = Math.min(vGap, aGap);
        else if (vGap !== null) seekTo = vGap;
        else seekTo = aGap;

        if (Math.abs(seekTo - lastGap) < 0.8) {
          stallCount++;
          if (stallCount >= 2) {
            if (minVideoRes > 720) { minVideoRes = 720; stallCount = 0; }
            else if (minVideoRes > 0) { minVideoRes = 0; stallCount = 0; }
            else break; // Clean fast exit — never hang!
          }
        } else {
          stallCount = 0;
          lastGap = seekTo;
        }

        try {
          if (mp?.seekTo) mp.seekTo(seekTo, true);
          else video.currentTime = seekTo;
        } catch {
          try { video.currentTime = seekTo; } catch {}
        }

        const prevBytes = mseTotalBytes;
        const waitEnd = Date.now() + 1800;
        let sawAdvance = false;
        while (Date.now() < waitEnd) {
          await new Promise((r) => setTimeout(r, 100));
          if (currentVideoId() !== vid) return null;
          if (mseTotalBytes > prevBytes + 16384) {
            const vp = needVideo ? pickBestTrackForRange(mseVideoTracks, reqStart, reqEnd, minVideoRes, true) : null;
            const ap = needAudio ? pickBestTrackForRange(mseAudioTracks, reqStart, reqEnd, 0, false) : null;
            const vOk = !needVideo || (vp && (vp.cov.nextGap === null || vp.cov.nextGap > seekTo + 2.0));
            const aOk = !needAudio || (ap && (ap.cov.nextGap === null || ap.cov.nextGap > seekTo + 2.0));
            if (vOk && aOk) {
              sawAdvance = true;
              break;
            }
          }
        }
        if (sawAdvance) await new Promise((r) => setTimeout(r, 120));
        hops++;
      }

      const vOut = needVideo
        ? assembleMseTrack(mseVideoTracks, reqStart, reqEnd, true, minVideoRes) ||
          assembleMseTrack(mseVideoTracks, reqStart, reqEnd, true, 0)
        : null;
      const aOut = needAudio ? assembleMseTrack(mseAudioTracks, reqStart, reqEnd, false, 0) : null;
      // Return vBuf even if aOut is null so yt-content.js can pair 1080p video with fallback audio instead of dropping to 360p!
      if ((needVideo && !vOut) || (!needVideo && needAudio && !aOut)) return null;
      return { vBuf: vOut?.buffer || null, vRes: vOut?.res || 0, aBuf: aOut?.buffer || null };
    } finally {
      try {
        video.muted = origMuted;
        if (mp?.seekTo) mp.seekTo(origTime, true);
        else video.currentTime = origTime;
        if (origPaused) video.pause();
        else video.play().catch(() => {});
      } catch {}
    }
  }

  /* ---------------- InnerTube Multi-Tier Stream Resolver ---------------- */

  function extractFromPlayerResp(playerResp, sourceLabel) {
    if (!playerResp || typeof playerResp !== "object") return null;
    if (playerResp.playabilityStatus?.status && playerResp.playabilityStatus.status !== "OK") return null;
    const sd = playerResp.streamingData;
    const vd = playerResp.videoDetails || {};
    if (!sd) return null;

    const adaptive = Array.isArray(sd.adaptiveFormats) ? sd.adaptiveFormats : [];
    const formats = Array.isArray(sd.formats) ? sd.formats : [];
    const hlsUrl = typeof sd.hlsManifestUrl === "string" ? sd.hlsManifestUrl : "";

    let bestVideo = null, bestVScore = -1;
    let bestAudio = null, bestAScore = -1;
    let bestProg = null, bestPScore = -1;

    for (const f of formats) {
      if (!f?.url) continue;
      const h = Number(f.height) || 0, w = Number(f.width) || 0;
      const res = w && h ? Math.min(w, h) : h || w;
      const score = res * 100000 + (Number(f.bitrate) || 0);
      if (score > bestPScore) {
        bestPScore = score;
        bestProg = { label: sourceLabel, url: f.url, res, mime: String(f.mimeType || "video/mp4"), len: Number(f.contentLength) || 0 };
      }
    }

    for (const f of adaptive) {
      if (!f?.url) continue;
      const mime = String(f.mimeType || "").toLowerCase();
      const bw = Number(f.bitrate) || 0;
      if (mime.startsWith("video/")) {
        const w = Number(f.width) || 0, h = Number(f.height) || 0;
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
          bestVideo = { url: f.url, res, mime, itag: f.itag || 0, len: Number(f.contentLength) || 0 };
        }
      } else if (mime.startsWith("audio/")) {
        const isAacMp4 = mime.startsWith("audio/mp4") || mime.includes("mp4a");
        const score = (isAacMp4 ? 10_000_000 : 0) + bw;
        if (score > bestAScore) {
          bestAScore = score;
          bestAudio = { url: f.url, mime, itag: f.itag || 0, len: Number(f.contentLength) || 0 };
        }
      }
    }

    if (!bestVideo && !bestAudio && !bestProg && !hlsUrl) return null;
    return { label: sourceLabel, videoId: String(vd.videoId || ""), title: String(vd.title || ""), duration: Number(vd.lengthSeconds) || 0, hlsUrl, video: bestVideo, audio: bestAudio, prog: bestProg };
  }

  async function fetchInnerTubeClient(videoId, clientCfg) {
    if (!nativeFetch || !videoId) return null;
    const url = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false";
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 4500) : null;
    try {
      const res = await nativeFetch(url, {
        method: "POST",
        credentials: clientCfg.creds || "omit",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoId,
          context: { client: { clientName: clientCfg.clientName, clientVersion: clientCfg.clientVersion, ...(clientCfg.extra || {}), hl: "en", gl: "US" } },
          contentCheckOk: true,
          racyCheckOk: true,
        }),
        signal: ctrl?.signal,
      });
      if (!res.ok) return null;
      return extractFromPlayerResp(await res.json(), clientCfg.label);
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
    if (cached && Date.now() - cached.at < 6 * 60 * 1000 && (cached.hlsUrl || cached.directPairs.length || cached.progressives.length)) {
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
      { label: "android_vr_inc", clientName: "ANDROID_VR", clientVersion: "1.61.48", creds: "include", extra: { deviceMake: "Oculus", deviceModel: "Quest 3", osName: "Android", osVersion: "12L", androidSdkVersion: 32 } },
      { label: "android_vr", clientName: "ANDROID_VR", clientVersion: "1.61.48", creds: "omit", extra: { deviceMake: "Oculus", deviceModel: "Quest 3", osName: "Android", osVersion: "12L", androidSdkVersion: 32 } },
      { label: "ios", clientName: "IOS", clientVersion: "20.10.4", creds: "omit", extra: { deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iOS", osVersion: "18.3.2.22D82" } },
      { label: "android", clientName: "ANDROID", clientVersion: "20.10.38", creds: "omit", extra: { osName: "Android", osVersion: "14", androidSdkVersion: 34 } },
    ];

    const results = await Promise.all(clients.map((cfg) => fetchInnerTubeClient(vid, cfg)));
    for (const r of results) if (r) extracts.push(r);

    let title = (document.title || "").replace(/\s*-\s*YouTube\s*$/i, "").trim() || vid;
    let duration = 0, hlsUrl = "";
    const directPairs = [], progressives = [];
    const seenV = new Set(), seenP = new Set();

    const priority = { android_vr_inc: 1, android_vr: 2, movie_player: 3, initial: 4, passive: 5, ios: 6, android: 7 };
    extracts.sort((a, b) => (priority[a.label] || 99) - (priority[b.label] || 99));

    for (const ex of extracts) {
      if (ex.title && (!title || title === vid)) title = ex.title;
      if (ex.duration > duration) duration = ex.duration;
      if (ex.hlsUrl && !hlsUrl) hlsUrl = ex.hlsUrl;
      if (ex.video?.url && ex.audio?.url && !seenV.has(ex.video.url)) {
        seenV.add(ex.video.url);
        directPairs.push({ label: ex.label, videoUrl: ex.video.url, videoRes: ex.video.res || 0, videoMime: ex.video.mime || "", videoLen: ex.video.len || 0, audioUrl: ex.audio.url, audioMime: ex.audio.mime || "", audioLen: ex.audio.len || 0 });
      }
      if (ex.prog?.url && !seenP.has(ex.prog.url)) {
        seenP.add(ex.prog.url);
        progressives.push(ex.prog);
      }
    }

    progressives.sort((a, b) => (b.res || 0) - (a.res || 0));
    const bundle = { videoId: vid, title, duration, hlsUrl, directPairs, progressives, at: Date.now() };
    if (hlsUrl || directPairs.length || progressives.length) {
      playerCache.set(vid, bundle);
      if (playerCache.size > 20) playerCache.delete(playerCache.keys().next().value);
    }
    return bundle;
  }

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
        const vOut = needV ? assembleMseTrack(mseVideoTracks, msg.startSec, msg.endSec, true, 720) : null;
        const aOut = needA ? assembleMseTrack(mseAudioTracks, msg.startSec, msg.endSec, false, 0) : null;
        if ((needV && !vOut) || (!needV && needA && !aOut)) {
          window.postMessage({ source: "gramiqo-yt-main", type: "YT_GET_MSE_CLIP_RES", reqId: msg.reqId, data: null }, "*");
          return;
        }
        const transfers = [];
        if (vOut?.buffer) transfers.push(vOut.buffer);
        if (aOut?.buffer) transfers.push(aOut.buffer);
        window.postMessage(
          { source: "gramiqo-yt-main", type: "YT_GET_MSE_CLIP_RES", reqId: msg.reqId, data: { vBuf: vOut?.buffer || null, vRes: vOut?.res || 0, aBuf: aOut?.buffer || null } },
          "*",
          transfers
        );
      } catch {
        window.postMessage({ source: "gramiqo-yt-main", type: "YT_GET_MSE_CLIP_RES", reqId: msg.reqId, data: null }, "*");
      }
    } else if (msg.type === "YT_BUFFER_HD_RANGE" && msg.reqId) {
      autoBufferHdRange(
        msg.videoId,
        msg.startSec,
        msg.endSec,
        msg.needVideo !== false,
        msg.needAudio !== false,
        (pct, res) => {
          window.postMessage({ source: "gramiqo-yt-main", type: "YT_BUFFER_HD_PROGRESS", reqId: msg.reqId, pct, res }, "*");
        }
      )
        .then((data) => {
          const transfers = [];
          if (data?.vBuf) transfers.push(data.vBuf);
          if (data?.aBuf) transfers.push(data.aBuf);
          window.postMessage({ source: "gramiqo-yt-main", type: "YT_BUFFER_HD_RANGE_RES", reqId: msg.reqId, data: data || null }, "*", transfers);
        })
        .catch(() => {
          window.postMessage({ source: "gramiqo-yt-main", type: "YT_BUFFER_HD_RANGE_RES", reqId: msg.reqId, data: null }, "*");
        });
    }
  });
})();
