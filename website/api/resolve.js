/* Vercel Serverless (ESM): GET /api/resolve?url=<instagram-or-youtube-link>
   Resolves public Instagram Reels/Posts AND YouTube Videos/Shorts cleanly. */

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

function igShortcode(raw) {
  try {
    const u = new URL(String(raw));
    const h = u.hostname.toLowerCase();
    if (h !== "instagram.com" && !h.endsWith(".instagram.com")) return "";
    const m = u.pathname.match(/\/(p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/);
    return m ? m[2] : "";
  } catch {
    return "";
  }
}

function ytVideoId(raw) {
  try {
    const u = new URL(String(raw));
    const h = u.hostname.toLowerCase();
    if (h === "youtu.be") {
      const m = u.pathname.match(/^\/([A-Za-z0-9_-]{8,15})/);
      return m ? m[1] : "";
    }
    if (h === "youtube.com" || h.endsWith(".youtube.com")) {
      if (u.pathname.startsWith("/shorts/")) {
        const m = u.pathname.match(/^\/shorts\/([A-Za-z0-9_-]{8,15})/);
        return m ? m[1] : "";
      }
      const v = u.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{8,15}$/.test(v)) return v;
    }
    return "";
  } catch {
    return "";
  }
}

function normPayload(t) {
  return String(t || "")
    .replace(/\\"/g, '"')
    .replace(/\\\//g, "/")
    .replace(/\\u0026/gi, "&")
    .replace(/&#x26;/gi, "&")
    .replace(/&amp;/g, "&");
}

function cleanUrl(s) {
  const u = String(s || "")
    .replace(/\\u0026/gi, "&")
    .replace(/\\&/g, "&")
    .replace(/\\/g, "")
    .replace(/&amp;/g, "&");
  const m = u.match(/https?:\/\/[^"'\s<>]+/);
  const out = (m ? m[0] : u).trim().replace(/[.,;!?]+$/, "");
  if (!/^https?:\/\//.test(out)) return "";
  if (/[?&](bytestart|byteend)=/i.test(out)) return "";
  return out;
}

function qualityFor(w, kind) {
  if (kind === "audio") return "Original Audio";
  if (kind !== "video") return "Original JPG";
  const n = Number(w) || 0;
  if (n >= 2160) return "4K MP4";
  if (n >= 1440) return "1440p MP4";
  if (n >= 1080) return "1080p MP4";
  if (n >= 720) return "720p MP4";
  return "Original MP4";
}

async function getText(url, ms = 9000, extraHeaders = {}) {
  try {
    const r = await fetch(url, {
      headers: {
        "User-Agent": UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        ...extraHeaders,
      },
      redirect: "follow",
      signal: AbortSignal.timeout(ms),
    });
    if (!r.ok) return "";
    return await r.text();
  } catch {
    return "";
  }
}

function extractIgMedia(text, videos, audios, images) {
  const src = normPayload(text);
  if (!src) return;

  for (const m of src.matchAll(/"video_versions"\s*:\s*\[([\s\S]{0,40000}?)\]/g)) {
    const block = m[1];
    for (const v of block.matchAll(/"width"\s*:\s*(\d+)[^}]{0,600}?"url"\s*:\s*"([^"]+)"/g)) {
      const u = cleanUrl(v[2]);
      if (u && (/\.mp4/i.test(u) || /fbcdn|cdninstagram/i.test(u))) {
        const w = Number(v[1]) || 0;
        if (!videos.has(u) || videos.get(u) < w) videos.set(u, w);
      }
    }
    for (const v of block.matchAll(/"url"\s*:\s*"([^"]+?\.mp4[^"]*)"[^}]{0,600}?"width"\s*:\s*(\d+)/gi)) {
      const u = cleanUrl(v[1]);
      if (u) {
        const w = Number(v[2]) || 0;
        if (!videos.has(u) || videos.get(u) < w) videos.set(u, w);
      }
    }
    for (const v of block.matchAll(/"url"\s*:\s*"([^"]+?\.mp4[^"]*)"/gi)) {
      const u = cleanUrl(v[1]);
      if (u && !videos.has(u)) videos.set(u, 0);
    }
  }

  for (const m of src.matchAll(/"video_url"\s*:\s*"([^"]+)"/g)) {
    const u = cleanUrl(m[1]);
    if (u && (/\.mp4/i.test(u) || /fbcdn|cdninstagram/i.test(u)) && !videos.has(u)) {
      videos.set(u, 720);
    }
  }

  // Embedded DASH audio & 1080p video BaseURLs
  for (const rep of src.matchAll(/<Representation([^>]+)>[\s\S]{0,1600}?<BaseURL>([^<]+)<\/BaseURL>/gi)) {
    const attrs = rep[1] || "";
    const u = cleanUrl(rep[2]);
    if (!u) continue;
    if (/mimeType="audio|audio\/mp4/i.test(attrs)) {
      const bwM = attrs.match(/bandwidth="(\d+)"/i);
      const bw = bwM ? Number(bwM[1]) : 128000;
      if (!audios.has(u) || audios.get(u) < bw) audios.set(u, bw);
    }
  }

  for (const m of src.matchAll(/https?:\/\/(?:[^"'\s<>]*?\.)?(?:cdninstagram\.com|fbcdn\.net)[^"'\s<>]*?\.mp4[^"'\s<>]*/gi)) {
    const u = cleanUrl(m[0]);
    if (u && !videos.has(u)) videos.set(u, 0);
  }

  for (const m of src.matchAll(/"display_url"\s*:\s*"([^"]+)"/g)) {
    const u = cleanUrl(m[1]);
    if (u && /cdninstagram|fbcdn/i.test(u) && !images.has(u)) images.set(u, 1080);
  }
}

async function fetchIgGraphqlPublic(code) {
  try {
    // 1. Grab fresh anonymous csrftoken + LSD token from Instagram
    const r0 = await fetch(`https://www.instagram.com/reel/${encodeURIComponent(code)}/`, {
      headers: { "User-Agent": UA, Accept: "text/html" },
      signal: AbortSignal.timeout(7000),
    });
    const html0 = r0.ok ? await r0.text() : "";
    const setCookies = typeof r0.headers.getSetCookie === "function" ? r0.headers.getSetCookie() : [];
    const cookieStr = setCookies.map((c) => c.split(";")[0]).join("; ");
    const csrf = (cookieStr.match(/csrftoken=([^;]+)/) || html0.match(/"csrf_token":"([^"]+)"/) || [])[1] || "";
    const lsd = (html0.match(/"LSD",\[\],\{"token":"([^"]+)"\}/) || html0.match(/"lsd":"([^"]+)"/) || [])[1] || "AVqbxe3J_YA";

    for (const [endpoint, docId] of [
      ["https://www.instagram.com/graphql/query", "8845758582119845"],
      ["https://www.instagram.com/api/graphql", "8845758582119845"],
      ["https://www.instagram.com/api/graphql", "10015901848480474"],
    ]) {
      const form = new URLSearchParams({
        av: "0",
        __d: "www",
        __user: "0",
        __a: "1",
        lsd,
        fb_api_caller_class: "RelayModern",
        fb_api_req_friendly_name: "PolarisPostActionLoadPostQueryQuery",
        variables: JSON.stringify({
          shortcode: code,
          fetch_tagged_user_count: null,
          hoisted_comment_id: null,
          hoisted_reply_id: null,
        }),
        doc_id: docId,
      });
      const r = await fetch(endpoint, {
        method: "POST",
        headers: {
          "User-Agent": UA,
          "Content-Type": "application/x-www-form-urlencoded",
          "X-CSRFToken": csrf,
          "X-IG-App-ID": "936619743392459",
          "X-FB-LSD": lsd,
          "X-ASBD-ID": "129477",
          "X-FB-Friendly-Name": "PolarisPostActionLoadPostQueryQuery",
          Origin: "https://www.instagram.com",
          Referer: `https://www.instagram.com/reel/${encodeURIComponent(code)}/`,
          "Sec-Fetch-Site": "same-origin",
          "Sec-Fetch-Mode": "cors",
          ...(cookieStr ? { Cookie: cookieStr } : {}),
        },
        body: form.toString(),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) continue;
      const j = await r.json().catch(() => null);
      const media = j?.data?.xdt_shortcode_media;
      if (media) return { media, html0, gated: false };
      if (j?.require_login || j?.errors?.some((e) => e?.code === 1675004)) {
        return { media: null, html0, gated: true };
      }
    }
    return { media: null, html0, gated: false };
  } catch {
    return { media: null, html0: "", gated: false };
  }
}

async function resolveInstagram(target, code) {
  const enc = encodeURIComponent(code);
  const videos = new Map();
  const audios = new Map();
  const images = new Map();
  let title = "";
  let author = "";
  let thumb = "";

  // 1. Public Instagram GraphQL shortcode query with live csrf + lsd
  const gqlRes = await fetchIgGraphqlPublic(code);
  if (gqlRes?.media) {
    const gqlMedia = gqlRes.media;
    title = String(gqlMedia.edge_media_to_caption?.edges?.[0]?.node?.text || "").slice(0, 140);
    author = String(gqlMedia.owner?.username || "");
    thumb = cleanUrl(gqlMedia.display_url || gqlMedia.thumbnail_src || "");
    if (gqlMedia.video_url) {
      const u = cleanUrl(gqlMedia.video_url);
      if (u) videos.set(u, Number(gqlMedia.dimensions?.width) || 1080);
    }
    extractIgMedia(JSON.stringify(gqlMedia), videos, audios, images);
  }
  if (gqlRes?.html0) {
    extractIgMedia(gqlRes.html0, videos, audios, images);
  }

  // 2. Embed captioned fallback
  if (!videos.size) {
    for (const u of [
      `https://www.instagram.com/p/${enc}/embed/captioned/`,
      `https://www.instagram.com/reel/${enc}/embed/`,
    ]) {
      const html = await getText(u, 7500);
      if (!html) continue;
      extractIgMedia(html, videos, audios, images);
      if (videos.size) break;
    }
  }

  // Always grab oembed metadata (works reliably even when video stream is login-gated)
  if (!title || !author || !thumb) {
    try {
      const r = await fetch(`https://www.instagram.com/api/v1/oembed/?url=${encodeURIComponent(target)}`, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(5000),
      });
      if (r.ok) {
        const j = await r.json();
        if (!title) title = String(j.title || "").slice(0, 140);
        if (!author) author = String(j.author_name || "");
        if (!thumb) thumb = cleanUrl(j.thumbnail_url || "");
      }
    } catch {}
  }

  if (!videos.size && !images.size) {
    if (gqlRes?.gated || title || author) {
      return {
        status: 403,
        body: { ok: false, error: "instagram-login-required", title, author, thumbnail: thumb },
      };
    }
    return { status: 404, body: { ok: false, error: "not-found-or-private" } };
  }

  const isVideo = videos.size > 0;
  const medias = [];
  if (isVideo) {
    const bestVideos = [...videos.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2);
    for (const [u, w] of bestVideos) {
      medias.push({ url: u, kind: "video", quality: qualityFor(w, "video"), width: w });
    }
    const bestAudio = [...audios.entries()].sort((a, b) => b[1] - a[1])[0];
    if (bestAudio) {
      medias.push({ url: bestAudio[0], kind: "audio", quality: qualityFor(0, "audio"), width: 0 });
    }
  } else {
    const pics = [...images.keys()].slice(0, 10);
    if (thumb && !pics.includes(thumb)) pics.unshift(thumb);
    for (const u of pics.slice(0, 10)) {
      medias.push({ url: u, kind: "image", quality: "Original JPG", width: 1080 });
    }
  }

  return {
    status: 200,
    body: {
      ok: true,
      type: isVideo ? "video" : images.size > 1 ? "carousel" : "image",
      title,
      author,
      thumbnail: thumb || medias[0]?.url || "",
      medias,
    },
  };
}

async function resolveYouTube(videoId) {
  const clients = [
    {
      clientName: "ANDROID_VR",
      clientVersion: "1.60.19",
      headerId: "28",
      extra: { deviceMake: "Oculus", deviceModel: "Quest 3", osName: "Android", osVersion: "12L", androidSdkVersion: 32 },
    },
    {
      clientName: "IOS",
      clientVersion: "20.10.4",
      headerId: "5",
      extra: { deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.3.2.22D82" },
    },
  ];

  for (const c of clients) {
    try {
      const r = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": UA,
          "X-YouTube-Client-Name": c.headerId,
          "X-YouTube-Client-Version": c.clientVersion,
        },
        body: JSON.stringify({
          videoId,
          context: { client: { clientName: c.clientName, clientVersion: c.clientVersion, ...c.extra, hl: "en", gl: "US" } },
          contentCheckOk: true,
          racyCheckOk: true,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) continue;
      const j = await r.json();
      if (j?.playabilityStatus?.status !== "OK" || !j?.streamingData) continue;

      const vd = j.videoDetails || {};
      const formats = Array.isArray(j.streamingData.formats) ? j.streamingData.formats : [];
      const adaptive = Array.isArray(j.streamingData.adaptiveFormats) ? j.streamingData.adaptiveFormats : [];
      const medias = [];

      const bestProg = formats.filter((f) => f?.url).sort((a, b) => (b.height || 0) - (a.height || 0))[0];
      if (bestProg) {
        medias.push({
          url: bestProg.url,
          kind: "video",
          quality: `${bestProg.height || 720}p MP4 (Video + Audio)`,
          width: bestProg.height || 720,
        });
      }

      const bestAdaptiveVid = adaptive
        .filter((f) => f?.url && String(f.mimeType || "").startsWith("video/mp4"))
        .sort((a, b) => (b.height || 0) - (a.height || 0) || (b.bitrate || 0) - (a.bitrate || 0))[0];
      if (bestAdaptiveVid && (!bestProg || (bestAdaptiveVid.height || 0) > (bestProg.height || 0))) {
        // Adaptive renditions carry NO audio. Label it honestly and flag it so the
        // UI never presents a silent video track as a finished MP4.
        medias.unshift({
          url: bestAdaptiveVid.url,
          kind: "video",
          quality: `${bestAdaptiveVid.height || 1080}p MP4 (video only — no audio)`,
          width: bestAdaptiveVid.height || 1080,
          videoOnly: true,
        });
      }

      const bestAudio = adaptive
        .filter((f) => f?.url && String(f.mimeType || "").startsWith("audio/mp4"))
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
      if (bestAudio) {
        medias.push({ url: bestAudio.url, kind: "audio", quality: "Original M4A Audio", width: 0 });
      }

      if (medias.length) {
        return {
          status: 200,
          body: {
            ok: true,
            type: "video",
            title: String(vd.title || "YouTube Video").slice(0, 140),
            author: String(vd.author || ""),
            thumbnail: `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`,
            hasAudio: Boolean(bestProg || bestAudio),
            medias,
          },
        };
      }
    } catch {}
  }
  return { status: 404, body: { ok: false, error: "youtube-unavailable" } };
}

export default async function handler(req, res) {
  try {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    if (req.method === "OPTIONS") return res.status(204).end();

    const target = String((req.query && req.query.url) || "").trim();
    const igCode = igShortcode(target);
    const ytId = ytVideoId(target);

    if (!igCode && !ytId) {
      return res.status(400).json({ ok: false, error: "bad-url" });
    }

    const out = igCode ? await resolveInstagram(target, igCode) : await resolveYouTube(ytId);
    if (out.status === 200) {
      res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    }
    return res.status(out.status).json(out.body);
  } catch (err) {
    return res.status(500).json({ ok: false, error: String(err?.message || "server-error") });
  }
}
