/* Vercel Serverless: GET /api/resolve?url=<instagram-link>
   Extracts original full-quality progressive MP4 (+ DASH audio track when present)
   from public Instagram Reels & Posts. */
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function shortcode(url) {
  try {
    const u = new URL(String(url));
    const h = u.hostname.toLowerCase();
    if (h !== "instagram.com" && !h.endsWith(".instagram.com")) return "";
    const m = u.pathname.match(/\/(p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/);
    return m ? m[2] : "";
  } catch {
    return "";
  }
}

function normPayload(t) {
  return String(t || "")
    .replace(/\\\//g, "/")
    .replace(/\\u0026/gi, "&")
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
  if (n >= 1080) return "Full HD MP4";
  if (n >= 720) return "HD MP4";
  return "Original MP4";
}

async function getText(url, ms, accept) {
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": UA, Accept: accept || "text/html" },
      signal: AbortSignal.timeout(ms || 12000),
    });
    if (!r.ok) return "";
    return await r.text();
  } catch {
    return "";
  }
}

function extractMedia(text, videos, audios, images) {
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
    if (u && /\.mp4/i.test(u) && !videos.has(u)) videos.set(u, 720);
  }

  // Embedded DASH audio BaseURL
  for (const rep of src.matchAll(/<Representation([^>]+)>[\s\S]{0,1200}?<BaseURL>([^<]+)<\/BaseURL>/gi)) {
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

module.exports = async (req, res) => {
  try {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    if (req.method === "OPTIONS") return res.status(204).end();

    const target = String((req.query && req.query.url) || "");
    const code = shortcode(target);
    if (!code) {
      return res.status(400).json({ ok: false, error: "bad-url" });
    }

    const enc = encodeURIComponent(code);
    const videos = new Map();
    const audios = new Map();
    const images = new Map();

    const pageHtml = await getText(`https://www.instagram.com/reel/${enc}/`, 12000);
    extractMedia(pageHtml, videos, audios, images);

    if (!videos.size) {
      for (const u of [
        `https://www.instagram.com/p/${enc}/embed/captioned/`,
        `https://www.instagram.com/p/${enc}/embed/`,
        `https://www.instagram.com/reel/${enc}/embed/`,
      ]) {
        const html = await getText(u, 10000);
        if (!html) continue;
        extractMedia(html, videos, audios, images);
        if (videos.size) break;
      }
    }

    if (!videos.size) {
      const j = await getText(`https://www.instagram.com/p/${enc}/?__a=1&__d=dis`, 10000, "application/json");
      if (j) extractMedia(j, videos, audios, images);
    }

    if (!videos.size && !images.size) {
      if (/login|not-logged-in/i.test(pageHtml.slice(0, 3000)) && pageHtml.length < 12000) {
        return res.status(403).json({ ok: false, error: "private-or-login" });
      }
      return res.status(404).json({ ok: false, error: "not-found-or-private" });
    }

    let title = "";
    let author = "";
    let thumb = "";
    try {
      const r = await fetch(`https://www.instagram.com/api/v1/oembed/?url=${encodeURIComponent(target)}`, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(7000),
      });
      if (r.ok) {
        const j = await r.json();
        title = String(j.title || "").slice(0, 140);
        author = String(j.author_name || "");
        thumb = cleanUrl(j.thumbnail_url || "");
      }
    } catch {}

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

    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    return res.status(200).json({
      ok: true,
      type: isVideo ? "video" : images.size > 1 ? "carousel" : "image",
      title,
      author,
      thumbnail: thumb || medias[0]?.url || "",
      medias,
    });
  } catch {
    return res.status(500).json({ ok: false, error: "server-error" });
  }
};
