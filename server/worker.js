// Aura on Cloudflare: one Worker that serves the app's files from Cloudflare's network and runs
// the accounts server and the small proxies. Bindings (see wrangler.toml):
//   ASSETS  the app's files      DB  the D1 database      BLOBS  the R2 bucket
// The same handlers run under Node (server/node.js); only this file is Cloudflare-specific.
import { handleApi } from "./core.js";
import { handleProxy } from "./proxy.js";
import { configFrom } from "./config.js";
import { d1 } from "./store/d1.js";
import { r2 } from "./store/r2.js";
import { scrypt } from "node:crypto";

// Accounts moved from the first (Python) server have scrypt hashes; each is checked this way once,
// then upgraded on that log-in.
const legacyHash = (key, salt) => new Promise((ok, fail) => scrypt(key, salt, 32, { N: 2 ** 14, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, out) => (e ? fail(e) : ok(new Uint8Array(out)))));

let cached = null; // adapters and settings, made once per isolate

function setup(env) {
  // Keep the same adapters (and so the "already migrated" mark) while the bindings are the same.
  if (cached && cached.rawDb === env.DB && cached.rawBlobs === env.BLOBS) return cached;
  cached = { rawDb: env.DB, rawBlobs: env.BLOBS, db: env.DB ? d1(env.DB) : null, blobs: env.BLOBS ? r2(env.BLOBS) : null, config: configFrom(env, "cloudflare") };
  return cached;
}

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    const api = pathname.startsWith("/api/"), proxy = pathname.startsWith("/proxy/");
    if (!api && !proxy) return env.ASSETS.fetch(request);
    const s = setup(env);
    const context = {
      db: s.db, blobs: s.blobs, config: s.config,
      ip: request.headers.get("CF-Connecting-IP") || "unknown",
      waitUntil: (p) => ctx.waitUntil(p),
      scrypt: legacyHash,
    };
    return api ? handleApi(request, context) : handleProxy(request, context);
  },
};
