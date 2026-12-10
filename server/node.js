#!/usr/bin/env node
// Run Aura on your own computer or server: the app, accounts and the proxies, with nothing to
// install but Node 22.13 or later. It runs exactly the same handlers as Aura on Cloudflare.
//
//   node server/node.js [port] [--host 0.0.0.0]        (or: npm start)
//
// By default only this computer can reach it, on http://localhost:8090. To let other people
// sign up, run it with --host 0.0.0.0 behind HTTPS (browsers only allow Aura's encryption on
// https:// or localhost). Accounts live in aura-data/ (or $AURA_DATA): accounts.db for the
// metadata and blobs/ for the encrypted libraries and books. See server/config.js for settings.
//
// The response headers come from _headers and the files kept private from .assetsignore, the
// same two files Cloudflare reads, so both servers always behave the same.
import http from "node:http";
import { createReadStream, promises as fs } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { lookup } from "node:dns/promises";
import { scrypt } from "node:crypto";
// node:sqlite still prints an "experimental" notice on every start; it's stable enough here.
const emitWarning = process.emitWarning;
process.emitWarning = (w, ...rest) => (String(w?.message || w).includes("SQLite") ? undefined : emitWarning.call(process, w, ...rest));

import { handleApi } from "./core.js";
import { handleProxy, privateAddress } from "./proxy.js";
import { configFrom } from "./config.js";
import { migrate } from "./schema.js";
import { disk } from "./store/disk.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
  ".ttf": "font/ttf", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8",
  ".pfb": "application/octet-stream", ".bcmap": "application/octet-stream", ".wasm": "application/wasm", ".gz": "application/gzip",
};
const HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer"]);

// ---- _headers and .assetsignore (Cloudflare's formats) -----------------------------------------------
export function parseHeaders(text) {
  const rules = [];
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith("#")) continue;
    if (!/^\s/.test(raw)) { cur = { re: new RegExp("^" + raw.trim().replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$"), headers: [] }; rules.push(cur); continue; }
    const at = raw.indexOf(":");
    if (cur && at > 0) cur.headers.push([raw.slice(0, at).trim(), raw.slice(at + 1).trim()]);
  }
  return (path) => {
    const out = {};
    for (const r of rules) if (r.re.test(path)) for (const [k, v] of r.headers) out[k] = out[k] ? `${out[k]}, ${v}` : v;
    return out;
  };
}
export function parseIgnore(text) {
  const pats = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map((p) => {
    const dir = p.endsWith("/"), body = p.replace(/^\/|\/$/g, "");
    const re = new RegExp("^" + body.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*") + "$");
    return { re, dir, anchored: body.includes("/") };
  });
  return (rel) => {
    const segs = rel.split("/").filter(Boolean);
    return pats.some(({ re, dir, anchored }) => {
      if (anchored) return re.test(segs.join("/")) || segs.some((_, i) => re.test(segs.slice(0, i + 1).join("/")));
      return segs.some((s, i) => re.test(s) && (!dir || i < segs.length - 1));
    });
  };
}

// ---- the server ------------------------------------------------------------------------------------
export async function createServer({ root = ROOT, data = process.env.AURA_DATA || join(root, "aura-data"), env = process.env, quiet = false } = {}) {
  await fs.mkdir(data, { recursive: true });
  const { sqlite } = await import("./store/sqlite.js"); // loaded here, after the notice filter above
  const { importLegacy } = await import("./legacy.js");
  const db = sqlite(join(data, "accounts.db"));
  const blobs = disk(join(data, "blobs"));
  await migrate(db);
  const imported = await importLegacy(data, db, blobs);
  if (imported && !quiet) console.log(`Moved ${imported.users} account${imported.users === 1 ? "" : "s"} from the previous Aura server (aura.db) into accounts.db.`);
  const config = configFrom(env, "node");
  const headersFor = parseHeaders(await fs.readFile(join(root, "_headers"), "utf8").catch(() => ""));
  const ignored = parseIgnore(await fs.readFile(join(root, ".assetsignore"), "utf8").catch(() => ""));
  const trustProxy = env.AURA_TRUST_PROXY === "1";
  const ctxBase = {
    db, blobs, config,
    waitUntil: (p) => { Promise.resolve(p).catch((e) => console.error("aura:", e)); },
    scrypt: (key, salt) => new Promise((ok, fail) => scrypt(key, salt, 32, { N: 2 ** 14, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, out) => (e ? fail(e) : ok(new Uint8Array(out))))),
    checkHost: async (host) => { try { const all = await lookup(host, { all: true }); return all.length > 0 && all.every((a) => !privateAddress(a.address)); } catch { return false; } },
  };

  async function serveFile(req, res, pathname) {
    let rel;
    try { rel = decodeURIComponent(pathname); } catch { return plain(res, 400, "Bad address."); }
    if (rel.includes("\0") || rel.split("/").some((s) => s === "..")) return plain(res, 400, "Bad address.");
    if (rel.endsWith("/")) rel += "index.html";
    const segs = rel.split("/").filter(Boolean);
    if (segs.some((s) => s.startsWith(".") && s !== ".well-known") || (segs.length && ignored(segs.join("/")))) return plain(res, 404, "Not found.");
    const file = resolve(root, ...segs);
    if (file !== root && !file.startsWith(root + sep)) return plain(res, 404, "Not found.");
    let st;
    try { st = await fs.stat(file); } catch { return plain(res, 404, "Not found."); }
    if (st.isDirectory()) return serveFile(req, res, pathname.replace(/\/?$/, "/"));
    const etag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    const headers = { "Content-Type": TYPES[extname(file).toLowerCase()] || "application/octet-stream", "ETag": etag, "Cache-Control": "public, max-age=0, must-revalidate", ...headersFor("/" + segs.join("/")) };
    if (req.headers["if-none-match"] === etag) { res.writeHead(304, headers); return res.end(); }
    res.writeHead(200, { ...headers, "Content-Length": st.size });
    if (req.method === "HEAD") return res.end();
    createReadStream(file).on("error", () => res.destroy()).pipe(res);
  }

  async function handle(req, res) {
    const started = Date.now();
    const url = new URL(req.url, "http://localhost");
    const api = url.pathname.startsWith("/api/"), proxy = url.pathname.startsWith("/proxy/");
    if (!api && !proxy) {
      if (req.method !== "GET" && req.method !== "HEAD") return plain(res, 405, "Only GET is allowed here.");
      return serveFile(req, res, url.pathname);
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k) && v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
    const hasBody = !["GET", "HEAD", "OPTIONS"].includes(req.method);
    const request = new Request(new URL(url.pathname + url.search, `http://${req.headers.host || "localhost"}`), { method: req.method, headers, body: hasBody ? Readable.toWeb(req) : undefined, duplex: "half" });
    const ip = (trustProxy && String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()) || req.socket.remoteAddress || "unknown";
    const response = await (api ? handleApi : handleProxy)(request, { ...ctxBase, ip });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (!response.body || req.method === "HEAD") { response.body?.cancel().catch(() => {}); res.end(); }
    else Readable.fromWeb(response.body).on("error", () => res.destroy()).pipe(res);
    res.on("finish", () => { if (!quiet && (response.status >= 400 || proxy)) console.log(`${req.method} ${url.pathname} → ${response.status} (${Date.now() - started} ms)`); });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => { console.error("aura:", e); if (!res.headersSent) plain(res, 500, "The server ran into a problem."); else res.destroy(); });
  });
  server.requestTimeout = 0; // big uploads on slow connections
  server.headersTimeout = 60000;
  return { server, db, blobs, config, close: () => new Promise((ok) => server.close(() => { db.close(); ok(); })) };
}

function plain(res, status, message) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" });
  res.end(message);
}

// ---- command line ---------------------------------------------------------------------------------
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const hostAt = argv.indexOf("--host");
  const host = hostAt >= 0 ? argv[hostAt + 1] : process.env.AURA_HOST || "127.0.0.1";
  const rest = argv.filter((a, i) => !a.startsWith("--") && !(hostAt >= 0 && i === hostAt + 1));
  const port = Number(rest[0] || process.env.PORT || 8090);
  const { server, db, blobs } = await createServer();
  server.on("error", (e) => {
    console.error(e.code === "EADDRINUSE" ? `Port ${port} is already in use. Stop the other server, or pick another port: node server/node.js 8091` : e);
    process.exit(1);
  });
  server.listen(port, host, () => {
    const where = ["127.0.0.1", "localhost", "::1"].includes(host) ? `http://localhost:${port}` : `http://${host}:${port} (put it behind HTTPS for other people)`;
    console.log(`Aura is open at ${where}  (Ctrl+C to stop).`);
    console.log(`Accounts are kept in ${db.path} and ${blobs.root}`);
  });
  const stop = () => { server.close(); db.close(); process.exit(0); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
}
