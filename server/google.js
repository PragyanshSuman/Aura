// Sign in with Google: checks a Google ID token entirely on this server, with Google's published
// keys (RS256 through WebCrypto). Google only proves who someone is; their library stays locked
// by their own passphrase, which the server never sees.
import { ApiError, b64urlDecode, enc } from "./util.js";

export const GOOGLE_CERTS = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
const caches = new Map(); // certs URL → { keys: Map(kid → CryptoKey), expires, loading }

async function loadKeys(url, force = false) {
  let c = caches.get(url);
  if (!c) caches.set(url, (c = { keys: new Map(), expires: 0, loading: null }));
  if (!force && c.keys.size && Date.now() < c.expires) return c.keys;
  if (!c.loading) {
    c.loading = (async () => {
      try {
        const r = await fetch(url, { headers: { "User-Agent": "Aura accounts" } });
        if (!r.ok) throw new Error(`certs ${r.status}`);
        const data = await r.json();
        const keys = new Map();
        for (const k of data.keys || []) {
          if (k.kty !== "RSA" || !k.kid || !k.n || !k.e) continue;
          keys.set(k.kid, await crypto.subtle.importKey("jwk", { kty: "RSA", n: k.n, e: k.e, alg: "RS256", ext: true },
            { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]));
        }
        const age = /max-age=(\d+)/.exec(r.headers.get("Cache-Control") || "");
        c.keys = keys;
        c.expires = Date.now() + Math.min(age ? Number(age[1]) : 3600, 86400) * 1000;
      } catch (e) {
        if (!c.keys.size) throw new ApiError(502, "Couldn't reach Google to check your sign-in. Try again.");
      } finally { c.loading = null; }
    })();
  }
  await c.loading;
  return c.keys;
}

const cleanEmail = (v) => String(v || "").trim().toLowerCase();

/** Returns { sub, email, name } for a valid token, or throws an ApiError. */
export async function verifyGoogle(token, { clientId, certsUrl = GOOGLE_CERTS }) {
  if (!clientId) throw new ApiError(404, "Sign in with Google isn't set up on this server.");
  let head, body, header, claims, signature;
  try {
    [head, body] = String(token).split(".");
    const parts = String(token).split(".");
    if (parts.length !== 3) throw new Error();
    header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
    signature = b64urlDecode(parts[2]);
  } catch { throw new ApiError(400, "Google's sign-in answer was malformed."); }
  if (header.alg !== "RS256") throw new ApiError(401, "Google's sign-in couldn't be verified.");
  let keys = await loadKeys(certsUrl);
  if (!keys.has(header.kid)) keys = await loadKeys(certsUrl, true);
  const key = keys.get(header.kid);
  if (!key) throw new ApiError(401, "Google's sign-in couldn't be verified.");
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, enc.encode(`${head}.${body}`));
  if (!ok) throw new ApiError(401, "Google's sign-in couldn't be verified.");
  const t = Date.now() / 1000;
  if (claims.aud !== clientId || !ISSUERS.has(claims.iss)) throw new ApiError(401, "That Google sign-in was meant for a different app.");
  if (typeof claims.exp !== "number" || claims.exp < t - 60 || (claims.iat || 0) > t + 300) throw new ApiError(401, "That Google sign-in has expired. Try again.");
  if (!(claims.email_verified === true || claims.email_verified === "true") || !claims.email || !claims.sub) throw new ApiError(403, "Your Google account's email address isn't verified.");
  return { sub: String(claims.sub), email: cleanEmail(claims.email), name: String(claims.name || "") };
}
