// Small helpers the browser can't do alone, because these sites don't allow other websites to
// download from them directly:
//
//   /proxy/gutenberg/<id>        a free classic's EPUB from gutenberg.org
//   /proxy/gutendex?search=...   catalogue search through gutendex.com
//   /proxy/fetch?url=...         a public web page, for "Save an article" (never local or private
//                                addresses, at most 8 MB, redirects checked at every hop)
//
// Classics and searches are kept in the host's cache when it has one (Cloudflare does), so a
// popular book downloads from nearby the second time.
import { ApiError } from "./util.js";

const AGENT = "Aura-Web/2 (reading app)";
const PAGE_LIMIT = 8 * 1024 * 1024;
const hits = new Map(); // ip → recent article fetches (per process; a gentle brake, not a wall)

const text = (message, status) => new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

export async function handleProxy(request, ctx) {
  const url = new URL(request.url);
  const all = url.pathname.split("/").filter(Boolean);
  const [kind, arg, extra] = all.slice(all.indexOf("proxy") + 1);
  if (request.method !== "GET") return text("Only GET is allowed here.", 405);
  try {
    if (kind === "gutenberg" && /^\d{1,7}$/.test(arg || "") && !extra) return await cached(request, ctx, () => gutenberg(arg));
    if (kind === "gutendex" && !arg) return await cached(request, ctx, () => gutendex(url.searchParams.get("search") || ""));
    if (kind === "fetch" && !arg) return await page(url.searchParams.get("url") || "", ctx);
  } catch (e) {
    if (!(e instanceof ApiError)) console.error("aura proxy:", e?.stack || e);
    return text(e instanceof ApiError ? e.message : "That didn't work. Try again in a moment.", e instanceof ApiError ? e.status : 502);
  }
  return text("No such address.", 404);
}

async function cached(request, ctx, make) {
  const cache = globalThis.caches?.default;
  const key = new Request(new URL(request.url).href, { method: "GET" });
  if (cache) { const hit = await cache.match(key); if (hit) return hit; }
  const res = await make();
  if (cache && res.ok) ctx.waitUntil(cache.put(key, res.clone()).catch(() => {}));
  return res;
}

async function gutenberg(id) {
  for (const src of [`https://www.gutenberg.org/cache/epub/${id}/pg${id}-images.epub`, `https://www.gutenberg.org/ebooks/${id}.epub3.images`, `https://www.gutenberg.org/ebooks/${id}.epub.images`]) {
    try {
      const r = await fetch(src, { headers: { "User-Agent": AGENT } });
      if (!r.ok || /html/i.test(r.headers.get("Content-Type") || "")) { r.body?.cancel().catch(() => {}); continue; }
      const headers = { "Content-Type": "application/epub+zip", "Cache-Control": "public, max-age=604800" };
      if (r.headers.get("Content-Length")) headers["Content-Length"] = r.headers.get("Content-Length");
      return new Response(r.body, { status: 200, headers });
    } catch { /* try the next address */ }
  }
  throw new ApiError(502, "Project Gutenberg didn't send the book.");
}

async function gutendex(search) {
  const r = await fetch(`https://gutendex.com/books/?search=${encodeURIComponent(search.slice(0, 120))}`, { headers: { "User-Agent": AGENT } });
  if (!r.ok) throw new ApiError(502, `The catalogue search failed (${r.status}).`);
  return new Response(r.body, { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" } });
}

// ---- "Save an article" ------------------------------------------------------------------------------
/** True for addresses that must never be fetched: this machine, private networks and the like. */
export function privateAddress(host) {
  const h = String(host).toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".home.arpa")) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
  }
  if (h.includes(":")) {
    if (h === "::" || h === "::1") return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
    if (mapped) return privateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(h);
  }
  return /^\d+$/.test(h) || /^0x/.test(h); // decimal or hex IP spellings
}

async function checkUrl(raw, ctx) {
  let u;
  try { u = new URL(raw); } catch { throw new ApiError(400, "That isn't a web address."); }
  if (!/^https?:$/.test(u.protocol) || !u.hostname || u.username || u.password) throw new ApiError(400, "Only public web pages can be saved.");
  if (privateAddress(u.hostname)) throw new ApiError(400, "Only public web pages can be saved.");
  if (ctx.checkHost && !(await ctx.checkHost(u.hostname))) throw new ApiError(400, "Only public web pages can be saved.");
  return u;
}

async function page(raw, ctx) {
  const t = Date.now(), mine = (hits.get(ctx.ip) || []).filter((x) => x > t - 600000);
  if (mine.length >= 60) throw new ApiError(429, "Too many pages saved in a few minutes. Try again shortly.");
  mine.push(t); hits.set(ctx.ip, mine);
  if (hits.size > 5000) hits.clear();

  let u = await checkUrl(raw, ctx), r;
  for (let hop = 0; ; hop++) {
    r = await fetch(u.href, { redirect: "manual", headers: { "User-Agent": "Mozilla/5.0 (compatible; Aura-Web reader)", "Accept": "text/html,application/xhtml+xml,text/plain;q=0.8" } });
    if (r.status < 300 || r.status >= 400 || !r.headers.get("Location")) break;
    r.body?.cancel().catch(() => {});
    if (hop >= 5) throw new ApiError(502, "That page redirects too many times.");
    u = await checkUrl(new URL(r.headers.get("Location"), u).href, ctx);
  }
  if (!r.ok) { r.body?.cancel().catch(() => {}); throw new ApiError(502, `Couldn't fetch that page (it answered ${r.status}).`); }
  const kind = r.headers.get("Content-Type") || "text/html";
  if (!/html|xml|text\/plain/i.test(kind)) { r.body?.cancel().catch(() => {}); throw new ApiError(415, "That link isn't a web page."); }
  if (Number(r.headers.get("Content-Length") || 0) > PAGE_LIMIT) { r.body?.cancel().catch(() => {}); throw new ApiError(413, "That page is too large."); }
  const reader = r.body.getReader(), parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > PAGE_LIMIT) { reader.cancel().catch(() => {}); throw new ApiError(413, "That page is too large."); }
    parts.push(value);
  }
  // Someone else's page must never run as Aura (it could read your library): if a link opens this
  // address directly, the page is sandboxed into a separate origin and offered as a download.
  return new Response(new Blob(parts), { status: 200, headers: { "Content-Type": kind, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'", "Content-Disposition": "attachment" } });
}
