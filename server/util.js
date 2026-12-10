// Small helpers shared by the Aura server. Web-standard APIs only (fetch, Request, Response,
// crypto.subtle, streams), so the same code runs on Cloudflare Workers, Node, Deno and Bun.

export class ApiError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

export const enc = new TextEncoder();
export const now = () => Math.floor(Date.now() / 1000);

export const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");
export function unhex(s) {
  const out = new Uint8Array(s.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}
export const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));
export const randomHex = (n) => hex(randomBytes(n));
export function randomToken(n = 32) {
  let s = "";
  for (const b of randomBytes(n)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Strict base64 → bytes, or null. */
export function unb64(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4) return null;
  try { return Uint8Array.from(atob(value), (c) => c.charCodeAt(0)); } catch { return null; }
}
export function b64urlDecode(s) {
  const t = String(s).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(t + "=".repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0));
}

export async function sha256(...parts) {
  const chunks = parts.map((p) => (typeof p === "string" ? enc.encode(p) : p));
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  return new Uint8Array(await crypto.subtle.digest("SHA-256", all));
}

/** Constant-time comparison of two equal-length strings (hex digests). */
export function sameString(a, b) {
  a = String(a); b = String(b);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export const BASE_HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

export function json(obj, status = 200, headers = {}) {
  return new Response(JSON.stringify(obj), { status, headers: { ...BASE_HEADERS, "Content-Type": "application/json", ...headers } });
}

/** Reads a request body up to `limit` bytes (whatever Content-Length claims). */
export async function readCapped(request, limit) {
  const claimed = Number(request.headers.get("Content-Length") || 0);
  if (claimed > limit) throw new ApiError(413, "That's too large to keep on the server.");
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { reader.cancel().catch(() => {}); throw new ApiError(413, "That's too large to keep on the server."); }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export async function readJson(request, limit = 64 * 1024) {
  const bytes = await readCapped(request, limit);
  let data;
  try { data = bytes.length ? JSON.parse(new TextDecoder().decode(bytes)) : {}; } catch { throw new ApiError(400, "Bad request."); }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new ApiError(400, "Bad request.");
  return data;
}

/**
 * Checks an upload as it streams through, without holding it in memory: it must start with
 * `magic`, and be exactly `size` bytes. Returns the stream to hand to the blob store.
 */
export async function checkedUpload(request, size, magic) {
  if (!request.body) throw new ApiError(400, "The upload was empty.");
  const reader = request.body.getReader();
  const head = [];
  let got = 0;
  while (got < magic.length) {
    const { done, value } = await reader.read();
    if (done) break;
    head.push(value); got += value.length;
  }
  const first = new Uint8Array(got);
  { let at = 0; for (const p of head) { first.set(p, at); at += p.length; } }
  if (got < magic.length || !magic.every((b, i) => first[i] === b)) {
    await drain(reader, size - got);
    throw new ApiError(400, "That isn't an encrypted Aura file.");
  }
  let seen = first.length;
  if (seen > size) { reader.cancel().catch(() => {}); throw new ApiError(400, "The upload was larger than it said."); }
  return new ReadableStream({
    start(controller) { controller.enqueue(first); },
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        if (seen !== size) controller.error(new ApiError(400, "The upload was cut short."));
        else controller.close();
        return;
      }
      seen += value.length;
      if (seen > size) { reader.cancel().catch(() => {}); controller.error(new ApiError(400, "The upload was larger than it said.")); return; }
      controller.enqueue(value);
    },
    cancel(reason) { return reader.cancel(reason); },
  }, { highWaterMark: 0 });
}

/** Reads and drops the rest of an upload, so the browser gets the answer instead of a cut connection. */
async function drain(reader, limit) {
  let left = limit;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    left -= value.length;
    if (left < 0) { reader.cancel().catch(() => {}); return; }
  }
}

/** When an answer comes before the upload was read (a conflict, a full account), take the upload
 *  in first: otherwise many browsers report a network error instead of the answer. */
export async function discardBody(request, limit) {
  if (!request.body || request.bodyUsed || request.body.locked) return;
  const claimed = Number(request.headers.get("Content-Length") || 0);
  if (claimed > limit) return;
  await drain(request.body.getReader(), limit);
}

export function declaredLength(request, limit) {
  const raw = request.headers.get("Content-Length");
  if (raw === null || !/^\d+$/.test(raw)) throw new ApiError(411, "The upload needs a length.");
  const n = Number(raw);
  if (n > limit) throw new ApiError(413, "That's too large to keep on the server.");
  return n;
}
