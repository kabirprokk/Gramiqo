import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const MANIFEST_PATH = path.join(REPO_ROOT, "manifest.json");
const PUBLIC_ZIP_PATH = path.join(__dirname, "public", "gramiqo-extension.zip");
const PUBLIC_VERSION_PATH = path.join(__dirname, "public", "version.json");

const EXT_ITEMS = [
  "manifest.json",
  "background.js",
  "adblock-all.js",
  "adblock-all.css",
  "content.js",
  "content.css",
  "download-core.js",
  "icons.js",
  "page-tap.js",
  "popup.html",
  "popup.css",
  "popup.js",
  "search.js",
  "search.css",
  "yt-adblock.js",
  "yt-content.js",
  "yt-content.css",
  "yt-tap.js",
  "rules",
  "icons",
  "vendor",
  "helper",
];

// Standard CRC32 table for pure-Node cross-platform ZIP creation (Windows + Vercel Linux)
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const SKIP_DIRS = new Set(["__pycache__", "node_modules", ".git"]);
const SKIP_FILES = /(^|\/)(\.DS_Store|Thumbs\.db)$|\.py[co]$/i;

function collectFiles(rootDir, items) {
  const out = [];
  const walk = (abs, rel) => {
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      for (const entry of fs.readdirSync(abs).sort()) {
        if (SKIP_DIRS.has(entry)) continue;
        walk(path.join(abs, entry), rel ? `${rel}/${entry}` : entry);
      }
    } else if (st.isFile()) {
      const relPath = rel.replace(/\\/g, "/");
      // Never ship bytecode or OS junk inside the published extension ZIP.
      if (SKIP_FILES.test(relPath)) return;
      out.push({ abs, rel: relPath });
    }
  };
  for (const item of items) {
    const abs = path.join(rootDir, item);
    if (fs.existsSync(abs)) walk(abs, item);
  }
  return out;
}

function buildZipBuffer(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const f of files) {
    const raw = fs.readFileSync(f.abs);
    const deflated = zlib.deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const data = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);
    const nameBuf = Buffer.from(f.rel, "utf8");

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, data);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    centralParts.push(central);
    offset += local.length + data.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function readManifestVersion() {
  try {
    return JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8")).version || "3.4.3";
  } catch {
    return "3.4.3";
  }
}

function syncExtensionZip() {
  if (!fs.existsSync(MANIFEST_PATH)) return;
  const version = readManifestVersion();
  const files = collectFiles(REPO_ROOT, EXT_ITEMS);
  if (!files.length) return;
  const zipBuf = buildZipBuffer(files);
  fs.mkdirSync(path.dirname(PUBLIC_ZIP_PATH), { recursive: true });
  fs.writeFileSync(PUBLIC_ZIP_PATH, zipBuf);
  fs.writeFileSync(PUBLIC_VERSION_PATH, JSON.stringify({ version }) + "\n");
}

function gramiqoAutoSyncPlugin() {
  return {
    name: "gramiqo-auto-sync-extension",
    buildStart() {
      syncExtensionZip();
    },
    configureServer(server) {
      syncExtensionZip();
      for (const item of EXT_ITEMS) {
        const abs = path.join(REPO_ROOT, item);
        if (fs.existsSync(abs)) server.watcher.add(abs);
      }
      server.watcher.on("change", (changed) => {
        if (!changed.startsWith(__dirname)) {
          syncExtensionZip();
        }
      });
    },
  };
}

export default defineConfig(() => {
  syncExtensionZip();
  const version = readManifestVersion();
  return {
    plugins: [react(), tailwindcss(), gramiqoAutoSyncPlugin()],
    define: {
      __GRAMIQO_VERSION__: JSON.stringify(version),
    },
    build: {
      outDir: "dist",
      emptyOutDir: true,
    },
    // `npm run dev` has no serverless functions — proxy /api to production.
    server: {
      proxy: {
        "/api": {
          target: "https://gramiqo.vercel.app",
          changeOrigin: true,
        },
      },
    },
  };
});
