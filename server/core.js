// Aura accounts: sign up, log in, and an end-to-end encrypted copy of your library.
//
// One implementation for every host. It's a plain `request → response` function written with
// web-standard APIs, and it reaches storage only through two small adapters (see store/):
//   ctx.db     SQLite-style metadata (Cloudflare D1, node:sqlite, …)
//   ctx.blobs  the encrypted library and book files (Cloudflare R2, a folder on disk, …)
// Moving Aura to another host means writing a connector and, at most, one adapter.
//
// Your password never reaches the server. The browser stretches it (PBKDF2, 600,000 rounds)
// into an auth key, which is all this server sees (it keeps only a salted hash of it), and a
// wrap key, which stays in the browser and locks the data key that encrypts everything.
// Because the browser already did the slow stretching, the server's hash can be a fast one:
// a stolen database can only be attacked at the browser's 600,000-round cost either way.
//
// Sign in with Google only proves who someone is (see google.js); the library still opens
// with their own passphrase.
import { ApiError, json, readJson, now, hex, unhex, randomHex, randomToken, unb64, sha256, sameString, BASE_HEADERS, checkedUpload, declaredLength, discardBody, enc } from "./util.js";
import { migrate, TABLES, KEYS } from "./schema.js";
import { verifyGoogle } from "./google.js";

export const API_VERSION = 2;
const SESSION_SECONDS = 90 * 24 * 3600;
const SEEN_EVERY = 300; // refresh a session's "last seen" at most every 5 minutes
const LIMIT_WINDOW = 900;
const EMAIL = /^[^@\s]{1,64}@[^@\s.]+(\.[^@\s.]+)+$/;
const FILE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const BLOB_KEY = /^(v|f)\/[0-9a-f]{24}\/[A-Za-z0-9_-]{1,128}$/;
const VAULT_MAGIC = enc.encode("AURASYNC1");
const FILE_MAGIC = enc.encode("AURAF1");
const KDF_SCRYPT = 1; // accounts made by the first (Python) Aura server
const KDF_SHA256 = 2;

const USAGE_SQL = `SELECT
  (SELECT COUNT(*) FROM files WHERE user_id = ?1) AS files,
  (SELECT COALESCE(SUM(size), 0) FROM files WHERE user_id = ?1) AS fbytes,
  (SELECT size FROM vaults WHERE user_id = ?1) AS vbytes,
  (SELECT version FROM vaults WHERE user_id = ?1) AS vversion,
  (SELECT updated FROM vaults WHERE user_id = ?1) AS vupdated`;
const ROUTES = new Set(["signup", "login", "recover", "google", "me", "logout", "password", "recovery", "sessions", "vault", "files"]);
const ADD_BYTES = "UPDATE meta SET value = CAST(MAX(0, CAST(value AS INTEGER) + ?) AS TEXT) WHERE key = 'bytes'";

// ---- small checks ----------------------------------------------------------------------------
function key32(value, what) {
  const raw = unb64(value);
  if (!raw || raw.length !== 32) throw new ApiError(400, `The ${what} is malformed.`);
  return raw;
}
function wrapped(value) {
  if (typeof value !== "string" || !/^v1\.[A-Za-z0-9+/=]{8,64}\.[A-Za-z0-9+/=]{16,200}$/.test(value)) throw new ApiError(400, "The locked data key is malformed.");
  return value;
}
function cleanEmail(value) {
  const email = String(value ?? "").trim().toLowerCase();
  if (email.length > 254 || !EMAIL.test(email)) throw new ApiError(400, "That doesn't look like an email address.");
  return email;
}
const cleanName = (value, email = "") => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || email.split("@")[0].slice(0, 60) || "Reader";
const cleanDevice = (value) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || "A browser";
const isUnique = (e) => /UNIQUE constraint/i.test(String(e?.message || e));
const publicUser = (row) => ({ id: row.id, email: row.email, name: row.name, created: row.created, google: !!row.google_sub });

// ---- hashing the keys the browser sends --------------------------------------------------------
const hashKey = async (key, salt) => hex(await sha256("aura-key-v2:", unhex(salt), key));
async function newHash(key) { const salt = randomHex(16); return { salt, hash: await hashKey(key, salt), kdf: KDF_SHA256 }; }
async function keyMatches(ctx, key, salt, hash, kdf) {
  if (kdf === KDF_SHA256) return sameString(await hashKey(key, salt), hash);
  if (kdf === KDF_SCRYPT) {
    if (!ctx.scrypt) throw new ApiError(503, "This account came from an older Aura server and needs one log-in on a server that supports it. Contact whoever runs this server.");
    return sameString(hex(await ctx.scrypt(key, unhex(salt))), hash);
  }
  return false;
}

// ---- slowing down guessing (kept in the database, so it works across servers and isolates) ----
const limitKey = async (kind, value) => `${kind}:${hex(await sha256("aura-limit:", String(value))).slice(0, 32)}`;
async function checkLimits(db, limits) {
  const rows = await db.all(`SELECT key, count, since FROM limits WHERE key IN (${limits.map(() => "?").join(",")})`, limits.map((l) => l[0]));
  const t = now();
  for (const [key, max] of limits) {
    const r = rows.find((x) => x.key === key);
    if (r && r.since > t - LIMIT_WINDOW && r.count >= max) {
      const wait = Math.max(1, Math.ceil((r.since + LIMIT_WINDOW - t) / 60));
      throw new ApiError(429, `Too many attempts. Try again in ${wait} minute${wait !== 1 ? "s" : ""}.`);
    }
  }
  return rows;
}
function countStatements(limits) {
  const t = now(), old = t - LIMIT_WINDOW;
  const stmts = limits.map(([key]) => [
    `INSERT INTO limits (key, count, since) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN limits.since <= ? THEN 1 ELSE limits.count + 1 END,
       since = CASE WHEN limits.since <= ? THEN excluded.since ELSE limits.since END`, [key, t, old, old]]);
  if (Math.random() < 0.05) stmts.push(["DELETE FROM limits WHERE since <= ?", [old]]);
  return stmts;
}
const countAttempt = (db, limits) => db.batch(countStatements(limits));

// ---- sessions --------------------------------------------------------------------------------
async function newSession(user, device) {
  const token = randomToken(32), t = now();
  return { token, stmt: ["INSERT INTO sessions (id, token_hash, user_id, device, created, seen) VALUES (?, ?, ?, ?, ?, ?)", [randomHex(8), hex(await sha256(token)), user, cleanDevice(device), t, t]] };
}
async function authenticate(request, ctx) {
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ") || auth.length > 200) throw new ApiError(401, "Log in first.");
  const row = await ctx.db.first("SELECT id, user_id, seen FROM sessions WHERE token_hash = ?", [hex(await sha256(auth.slice(7).trim()))]);
  const t = now();
  if (!row || t - row.seen > SESSION_SECONDS) throw new ApiError(401, "Your session has ended. Log in again.");
  if (t - row.seen > SEEN_EVERY) ctx.waitUntil(ctx.db.run("UPDATE sessions SET seen = ? WHERE id = ?", [t, row.id]).catch(() => {}));
  return { user: row.user_id, session: row.id };
}

function usageOf(u, config) {
  return { files: u?.files || 0, bytes: (u?.fbytes || 0) + (u?.vbytes || 0), quota: config.quota, vaultVersion: u?.vversion || 0, vaultUpdated: u?.vupdated || 0 };
}
function checkRoom(config, usage, total, extra) {
  if (extra <= 0) return;
  if (usage.bytes + extra > config.quota) throw new ApiError(413, "Your account's storage is full.", { quota: config.quota });
  if (config.totalCap > 0 && Number(total?.value || 0) + extra > config.totalCap) throw new ApiError(507, "This Aura server is full right now, so new books stay in your browser. Your library still syncs.");
}

// ---- CORS (only when the app and the server live on different addresses) ---------------------
function corsHeaders(request, config) {
  const origin = request.headers.get("Origin");
  if (!origin || !config.origins?.length) return null;
  if (!config.origins.includes("*") && !config.origins.includes(origin)) return null;
  return { "Access-Control-Allow-Origin": origin, "Vary": "Origin", "Access-Control-Expose-Headers": "X-Aura-Version, ETag" };
}

// ---- the entry point ---------------------------------------------------------------------------
/**
 * ctx = { db, blobs, config, ip, waitUntil(promise), scrypt? }
 * config = { quota, maxFile, maxVault, totalCap, googleClientId, googleCertsUrl, adminToken, origins, platform }
 */
export async function handleApi(request, ctx) {
  const cors = corsHeaders(request, ctx.config);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: cors ? 204 : 403, headers: cors ? { ...cors, "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE", "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Aura-Base, If-None-Match", "Access-Control-Max-Age": "86400" } : {} });
  }
  let res;
  try {
    res = await route(request, ctx);
  } catch (e) {
    // Over HTTP/1.1 (Node) an answer before the upload is read reaches the browser as a cut
    // connection, so take the upload in first. Cloudflare (HTTP/2 and 3) delivers it as it is.
    if (ctx.config.platform !== "cloudflare") await discardBody(request, Math.max(ctx.config.maxFile, ctx.config.maxVault)).catch(() => {});
    if (e instanceof ApiError) res = json({ error: e.message, ...e.extra }, e.status);
    else { console.error("aura api:", e?.stack || e); res = json({ error: "The server ran into a problem. Try again in a moment." }, 500); }
  }
  if (cors) for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
  return res;
}

async function route(request, ctx) {
  const { method } = request;
  const url = new URL(request.url);
  const all = url.pathname.split("/").filter(Boolean);
  const parts = all.slice(all.indexOf("api") + 1).map(decodeURIComponent);
  const [route, arg] = parts;
  const { config } = ctx;

  if (!ctx.db || !ctx.blobs) {
    if (route === "health") return json({ accounts: false, reason: "Accounts aren't set up on this server yet." });
    throw new ApiError(503, "Accounts aren't set up on this server yet.");
  }
  await migrate(ctx.db);
  const db = ctx.db;

  if (route === "health" && method === "GET") {
    return json({ accounts: true, api: API_VERSION, quota: config.quota, maxFile: config.maxFile, maxVault: config.maxVault, google: config.googleClientId || null, storage: ctx.blobs.kind });
  }
  if (route === "admin") return admin(request, parts.slice(1), ctx);
  if (parts.length > 2 || !ROUTES.has(route)) throw new ApiError(404, "No such address.");

  if (method === "POST" && !arg && route === "signup") return json(await signup(await readJson(request), ctx));
  if (method === "POST" && !arg && route === "login") return json(await login(await readJson(request), ctx));
  if (method === "POST" && !arg && route === "recover") return json(await recover(await readJson(request), ctx));
  if (method === "POST" && route === "google" && !arg) return json(await googleLogin(await readJson(request), ctx));
  if (method === "POST" && route === "google" && arg === "signup") return json(await googleSignup(await readJson(request), ctx));

  const { user, session } = await authenticate(request, ctx);

  if (route === "google") {
    if (method === "POST" && arg === "link") return json(await googleLink(user, await readJson(request), ctx));
    if (method === "DELETE" && !arg) { await db.run("UPDATE users SET google_sub = NULL WHERE id = ?", [user]); return json({ ok: true }); }
  }
  if (route === "me" && !arg) {
    if (method === "GET") return json(await me(user, session, ctx));
    if (method === "PATCH") return json(await rename(user, await readJson(request), ctx));
    if (method === "DELETE") return json(await deleteAccount(user, await readJson(request), ctx));
  }
  if (route === "logout" && method === "POST") { await db.run("DELETE FROM sessions WHERE id = ?", [session]); return json({ ok: true }); }
  if (route === "password" && method === "POST") return json(await changePassword(user, session, await readJson(request), ctx));
  if (route === "recovery" && method === "POST") return json(await newRecovery(user, await readJson(request), ctx));
  if (route === "sessions") {
    if (method === "GET" && !arg) return json(await sessions(user, session, db));
    if (method === "DELETE") {
      if (arg) await db.run("DELETE FROM sessions WHERE id = ? AND user_id = ? AND id <> ?", [arg, user, session]);
      else await db.run("DELETE FROM sessions WHERE user_id = ? AND id <> ?", [user, session]);
      return json(await sessions(user, session, db));
    }
  }
  if (route === "vault" && !arg) {
    if (method === "GET") return getVault(request, user, ctx);
    if (method === "PUT") return json(await putVault(request, user, ctx));
  }
  if (route === "files") {
    if (method === "GET" && !arg) return json(await listFiles(user, ctx));
    if (arg && FILE_ID.test(arg)) {
      if (method === "GET") return getFile(user, arg, ctx);
      if (method === "PUT") return json(await putFile(request, user, arg, ctx));
      if (method === "DELETE") return json(await deleteFile(user, arg, ctx));
    }
  }
  throw new ApiError(404, "No such address.");
}

// ---- signing up, logging in and recovering --------------------------------------------------------
async function signup(b, ctx) {
  const email = cleanEmail(b.email);
  const auth = key32(b.authKey, "sign-in key");
  const recovery = key32(b.recoveryKey, "recovery check");
  const wk = wrapped(b.wrappedKey);
  const limits = [[await limitKey("signup", ctx.ip), 20]];
  await checkLimits(ctx.db, limits);
  if (await ctx.db.first("SELECT 1 AS x FROM users WHERE email = ?", [email])) {
    await countAttempt(ctx.db, limits);
    throw new ApiError(409, "There's already an account with this email. Log in instead.");
  }
  const user = randomHex(12), a = await newHash(auth), r = await newHash(recovery), t = now(), name = cleanName(b.name, email);
  const s = await newSession(user, b.device);
  try {
    await ctx.db.batch([
      ["INSERT INTO users (id, email, name, auth_salt, auth_hash, auth_kdf, wrapped_key, recovery_salt, recovery_hash, recovery_kdf, created) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        [user, email, name, a.salt, a.hash, a.kdf, wk, r.salt, r.hash, r.kdf, t]],
      s.stmt,
      ...countStatements(limits),
    ]);
  } catch (e) {
    if (isUnique(e)) throw new ApiError(409, "There's already an account with this email. Log in instead.");
    throw e;
  }
  return { token: s.token, user: { id: user, email, name, created: t, google: false }, wrappedKey: wk };
}

async function login(b, ctx) {
  const email = cleanEmail(b.email);
  const auth = key32(b.authKey, "sign-in key");
  const emailKey = await limitKey("email", email);
  const limits = [[await limitKey("ip", ctx.ip), 40], [emailKey, 10]];
  const [seen, row] = await Promise.all([checkLimits(ctx.db, limits), ctx.db.first("SELECT * FROM users WHERE email = ?", [email])]);
  // Hash even when there's no such account, so the answer takes as long either way.
  const good = row ? await keyMatches(ctx, auth, row.auth_salt, row.auth_hash, row.auth_kdf) : (await hashKey(auth, "00".repeat(16)), false);
  if (!good) {
    await countAttempt(ctx.db, limits);
    throw new ApiError(401, "That email and password don't match an account.");
  }
  const s = await newSession(row.id, b.device);
  const stmts = [s.stmt];
  if (seen.some((r) => r.key === emailKey)) stmts.push(["DELETE FROM limits WHERE key = ?", [emailKey]]);
  if (row.auth_kdf !== KDF_SHA256) { const a = await newHash(auth); stmts.push(["UPDATE users SET auth_salt = ?, auth_hash = ?, auth_kdf = ? WHERE id = ?", [a.salt, a.hash, a.kdf, row.id]]); }
  if (Math.random() < 0.05) stmts.push(["DELETE FROM sessions WHERE seen < ?", [now() - SESSION_SECONDS]]);
  await ctx.db.batch(stmts);
  return { token: s.token, user: publicUser(row), wrappedKey: row.wrapped_key };
}

async function recover(b, ctx) {
  const email = cleanEmail(b.email);
  const recovery = key32(b.recoveryKey, "recovery check");
  const auth = key32(b.authKey, "sign-in key");
  const wk = wrapped(b.wrappedKey);
  const limits = [[await limitKey("ip", ctx.ip), 40], [await limitKey("recover", email), 6]];
  const [, row] = await Promise.all([checkLimits(ctx.db, limits), ctx.db.first("SELECT * FROM users WHERE email = ?", [email])]);
  const good = row ? await keyMatches(ctx, recovery, row.recovery_salt, row.recovery_hash, row.recovery_kdf) : (await hashKey(recovery, "00".repeat(16)), false);
  if (!good) {
    await countAttempt(ctx.db, limits);
    throw new ApiError(401, "That recovery code doesn't match this email.");
  }
  const a = await newHash(auth);
  const s = await newSession(row.id, b.device);
  const stmts = [
    ["UPDATE users SET auth_salt = ?, auth_hash = ?, auth_kdf = ?, wrapped_key = ? WHERE id = ?", [a.salt, a.hash, a.kdf, wk, row.id]],
    ["DELETE FROM sessions WHERE user_id = ?", [row.id]],
    s.stmt,
  ];
  if (row.recovery_kdf !== KDF_SHA256) { const r = await newHash(recovery); stmts.push(["UPDATE users SET recovery_salt = ?, recovery_hash = ?, recovery_kdf = ? WHERE id = ?", [r.salt, r.hash, r.kdf, row.id]]); }
  await ctx.db.batch(stmts);
  return { token: s.token, user: publicUser(row), wrappedKey: wk };
}

/** Checks the current password before a change to the account. */
async function verifyPassword(user, b, ctx) {
  const auth = key32(b.authKey, "current password key");
  const limits = [[await limitKey("ip", ctx.ip), 40], [await limitKey("user", user), 10]];
  const [, row] = await Promise.all([checkLimits(ctx.db, limits), ctx.db.first("SELECT * FROM users WHERE id = ?", [user])]);
  if (!row || !(await keyMatches(ctx, auth, row.auth_salt, row.auth_hash, row.auth_kdf))) {
    await countAttempt(ctx.db, limits);
    throw new ApiError(403, "That password isn't right.");
  }
  return row;
}

// ---- Sign in with Google ------------------------------------------------------------------------
async function googleIdentity(b, ctx) {
  const limits = [[await limitKey("google", ctx.ip), 40]];
  await checkLimits(ctx.db, limits);
  try {
    return await verifyGoogle(b.credential, { clientId: ctx.config.googleClientId, certsUrl: ctx.config.googleCertsUrl });
  } catch (e) {
    if (e instanceof ApiError && e.status < 500) await countAttempt(ctx.db, limits);
    throw e;
  }
}

/** An existing account (by Google ID, or by the same verified email, which links it) gets a
 *  session and its locked data key; a new Google user is asked to choose a passphrase first. */
async function googleLogin(b, ctx) {
  const g = await googleIdentity(b, ctx);
  const row = await ctx.db.first("SELECT * FROM users WHERE google_sub = ? OR email = ? ORDER BY (google_sub = ?) DESC LIMIT 1", [g.sub, g.email, g.sub]);
  if (!row) return { needsSetup: true, email: g.email, name: cleanName(g.name, g.email) };
  const s = await newSession(row.id, b.device);
  const stmts = [s.stmt];
  if (!row.google_sub) { stmts.push(["UPDATE users SET google_sub = ? WHERE id = ? AND google_sub IS NULL", [g.sub, row.id]]); row.google_sub = g.sub; }
  await ctx.db.batch(stmts);
  return { token: s.token, user: publicUser(row), wrappedKey: row.wrapped_key };
}

async function googleSignup(b, ctx) {
  const g = await googleIdentity(b, ctx);
  const auth = key32(b.authKey, "sign-in key");
  const recovery = key32(b.recoveryKey, "recovery check");
  const wk = wrapped(b.wrappedKey);
  if (await ctx.db.first("SELECT 1 AS x FROM users WHERE email = ? OR google_sub = ?", [g.email, g.sub])) throw new ApiError(409, "There's already an account for this Google account. Sign in instead.");
  const user = randomHex(12), a = await newHash(auth), r = await newHash(recovery), t = now(), name = cleanName(b.name || g.name, g.email);
  const s = await newSession(user, b.device);
  try {
    await ctx.db.batch([
      ["INSERT INTO users (id, email, name, auth_salt, auth_hash, auth_kdf, wrapped_key, recovery_salt, recovery_hash, recovery_kdf, created, google_sub) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        [user, g.email, name, a.salt, a.hash, a.kdf, wk, r.salt, r.hash, r.kdf, t, g.sub]],
      s.stmt,
    ]);
  } catch (e) {
    if (isUnique(e)) throw new ApiError(409, "There's already an account for this Google account. Sign in instead.");
    throw e;
  }
  return { token: s.token, user: { id: user, email: g.email, name, created: t, google: true }, wrappedKey: wk };
}

async function googleLink(user, b, ctx) {
  const g = await googleIdentity(b, ctx);
  const other = await ctx.db.first("SELECT id FROM users WHERE google_sub = ?", [g.sub]);
  if (other && other.id !== user) throw new ApiError(409, "That Google account already signs in to a different Aura account.");
  await ctx.db.run("UPDATE users SET google_sub = ? WHERE id = ?", [g.sub, user]);
  return { ok: true, googleEmail: g.email };
}

// ---- your account ---------------------------------------------------------------------------------
async function me(user, session, ctx) {
  const [[row], [u]] = await ctx.db.batch([["SELECT * FROM users WHERE id = ?", [user]], [USAGE_SQL, [user]]]);
  if (!row) throw new ApiError(401, "This account no longer exists.");
  return { user: publicUser(row), session, usage: usageOf(u, ctx.config), wrappedKey: row.wrapped_key };
}

async function rename(user, b, ctx) {
  const row = await ctx.db.first("SELECT * FROM users WHERE id = ?", [user]);
  if (!row) throw new ApiError(401, "This account no longer exists.");
  const name = cleanName(b.name, row.email);
  await ctx.db.run("UPDATE users SET name = ? WHERE id = ?", [name, user]);
  return { user: { ...publicUser(row), name } };
}

async function changePassword(user, session, b, ctx) {
  await verifyPassword(user, b, ctx);
  const auth = key32(b.newAuthKey, "new sign-in key");
  const wk = wrapped(b.wrappedKey);
  const a = await newHash(auth);
  await ctx.db.batch([
    ["UPDATE users SET auth_salt = ?, auth_hash = ?, auth_kdf = ?, wrapped_key = ? WHERE id = ?", [a.salt, a.hash, a.kdf, wk, user]],
    ["DELETE FROM sessions WHERE user_id = ? AND id <> ?", [user, session]],
  ]);
  return { ok: true };
}

async function newRecovery(user, b, ctx) {
  await verifyPassword(user, b, ctx);
  const r = await newHash(key32(b.recoveryKey, "recovery check"));
  await ctx.db.run("UPDATE users SET recovery_salt = ?, recovery_hash = ?, recovery_kdf = ? WHERE id = ?", [r.salt, r.hash, r.kdf, user]);
  return { ok: true };
}

async function deleteAccount(user, b, ctx) {
  await verifyPassword(user, b, ctx);
  const [vault, files] = await ctx.db.batch([["SELECT blob, size FROM vaults WHERE user_id = ?", [user]], ["SELECT id, size FROM files WHERE user_id = ?", [user]]]);
  const bytes = (vault[0]?.size || 0) + files.reduce((n, f) => n + f.size, 0);
  await ctx.db.batch([
    ["DELETE FROM sessions WHERE user_id = ?", [user]],
    ["DELETE FROM files WHERE user_id = ?", [user]],
    ["DELETE FROM vaults WHERE user_id = ?", [user]],
    ["DELETE FROM users WHERE id = ?", [user]],
    [ADD_BYTES, [-bytes]],
  ]);
  const keys = [...vault.map((v) => v.blob), ...files.map((f) => `f/${user}/${f.id}`)];
  if (keys.length) ctx.waitUntil(ctx.blobs.delete(keys).catch((e) => console.error("aura: leftover blobs", e)));
  return { ok: true };
}

async function sessions(user, session, db) {
  const rows = await db.all("SELECT id, device, created, seen FROM sessions WHERE user_id = ? ORDER BY seen DESC", [user]);
  return { sessions: rows.map((r) => ({ id: r.id, device: r.device, created: r.created, seen: r.seen, current: r.id === session })) };
}

// ---- the encrypted library ---------------------------------------------------------------------------
/** Stores an upload that must be exactly `size` bytes and start with `magic`. */
async function storeUpload(request, ctx, key, size, magic) {
  if (!ctx.blobs.zeroCopy) return ctx.blobs.put(key, await checkedUpload(request, size, magic), size);
  if (!request.body) throw new ApiError(400, "The upload was empty.");
  const stored = await ctx.blobs.putRaw(key, request.body);
  if (stored !== size) {
    await ctx.blobs.delete([key]).catch(() => {});
    throw new ApiError(400, "The upload was cut short.");
  }
  if (!(await ctx.blobs.startsWith(key, magic))) {
    await ctx.blobs.delete([key]).catch(() => {});
    throw new ApiError(400, "That isn't an encrypted Aura file.");
  }
}

/** The library, or 304 when the browser already has this version (an idle sync costs almost nothing). */
async function getVault(request, user, ctx) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await ctx.db.first("SELECT version, blob FROM vaults WHERE user_id = ?", [user]);
    const version = row?.version || 0;
    const head = { ...BASE_HEADERS, "X-Aura-Version": String(version), ETag: `"${version}"` };
    if (request.headers.get("If-None-Match") === `"${version}"`) return new Response(null, { status: 304, headers: head });
    if (!row) return new Response(new Uint8Array(0), { status: 200, headers: { ...head, "Content-Type": "application/octet-stream" } });
    const obj = await ctx.blobs.get(row.blob);
    if (obj) return new Response(obj.body, { status: 200, headers: { ...head, "Content-Type": "application/octet-stream", "Content-Length": String(obj.size) } });
    // Another device replaced it a moment ago: read the new one.
  }
  throw new ApiError(503, "Your library was changing. Try again.");
}

/** Replaces the library only if it's still the version the browser merged with; otherwise 409,
 *  and the browser merges again. Each version is a new blob, so two devices can never mix. */
async function putVault(request, user, ctx) {
  const base = Number.parseInt(request.headers.get("X-Aura-Base") ?? "-1", 10);
  const size = declaredLength(request, ctx.config.maxVault);
  const [[cur], [u], [total]] = await ctx.db.batch([
    ["SELECT version, blob, size FROM vaults WHERE user_id = ?", [user]],
    [USAGE_SQL, [user]],
    ["SELECT value FROM meta WHERE key = 'bytes'", []],
  ]);
  const version = cur?.version || 0;
  if (base !== version) throw new ApiError(409, "Another device synced first.", { version });
  checkRoom(ctx.config, usageOf(u, ctx.config), total, size - (cur?.size || 0));
  const key = `v/${user}/${randomHex(8)}`;
  await storeUpload(request, ctx, key, size, VAULT_MAGIC);
  const t = now();
  const done = await ctx.db.batch(cur
    ? [
      ["UPDATE meta SET value = CAST(MAX(0, CAST(value AS INTEGER) + ?) AS TEXT) WHERE key = 'bytes' AND EXISTS (SELECT 1 FROM vaults WHERE user_id = ? AND version = ?)", [size - cur.size, user, version]],
      ["UPDATE vaults SET version = version + 1, blob = ?, size = ?, updated = ? WHERE user_id = ? AND version = ?", [key, size, t, user, version]],
    ]
    : [
      ["UPDATE meta SET value = CAST(CAST(value AS INTEGER) + ? AS TEXT) WHERE key = 'bytes' AND NOT EXISTS (SELECT 1 FROM vaults WHERE user_id = ?)", [size, user]],
      ["INSERT OR IGNORE INTO vaults (user_id, version, blob, size, updated) VALUES (?, 1, ?, ?, ?)", [user, key, size, t]],
    ]);
  if (!done[1].changes) {
    ctx.waitUntil(ctx.blobs.delete([key]).catch(() => {}));
    const latest = await ctx.db.first("SELECT version FROM vaults WHERE user_id = ?", [user]);
    throw new ApiError(409, "Another device synced first.", { version: latest?.version || 0 });
  }
  if (cur) ctx.waitUntil(ctx.blobs.delete([cur.blob]).catch(() => {}));
  return { version: version + 1 };
}

async function listFiles(user, ctx) {
  const [rows, [u]] = await ctx.db.batch([["SELECT id, size, updated FROM files WHERE user_id = ?", [user]], [USAGE_SQL, [user]]]);
  return { ...usageOf(u, ctx.config), files: rows.map((r) => ({ id: r.id, size: r.size, updated: r.updated })) };
}

async function getFile(user, id, ctx) {
  const obj = await ctx.blobs.get(`f/${user}/${id}`);
  if (!obj) throw new ApiError(404, "That book isn't on the server.");
  return new Response(obj.body, { status: 200, headers: { ...BASE_HEADERS, "Content-Type": "application/octet-stream", "Content-Length": String(obj.size) } });
}

async function putFile(request, user, id, ctx) {
  const size = declaredLength(request, ctx.config.maxFile);
  const [[had], [u], [total]] = await ctx.db.batch([
    ["SELECT size FROM files WHERE user_id = ? AND id = ?", [user, id]],
    [USAGE_SQL, [user]],
    ["SELECT value FROM meta WHERE key = 'bytes'", []],
  ]);
  const usage = usageOf(u, ctx.config);
  checkRoom(ctx.config, usage, total, size - (had?.size || 0));
  await storeUpload(request, ctx, `f/${user}/${id}`, size, FILE_MAGIC);
  await ctx.db.batch([
    ["UPDATE meta SET value = CAST(MAX(0, CAST(value AS INTEGER) + ? - COALESCE((SELECT size FROM files WHERE user_id = ? AND id = ?), 0)) AS TEXT) WHERE key = 'bytes'", [size, user, id]],
    ["INSERT INTO files (user_id, id, size, updated) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, id) DO UPDATE SET size = excluded.size, updated = excluded.updated", [user, id, size, now()]],
  ]);
  return { ...usage, files: usage.files + (had ? 0 : 1), bytes: usage.bytes + size - (had?.size || 0) };
}

async function deleteFile(user, id, ctx) {
  const [, , [u]] = await ctx.db.batch([
    ["UPDATE meta SET value = CAST(MAX(0, CAST(value AS INTEGER) - COALESCE((SELECT size FROM files WHERE user_id = ? AND id = ?), 0)) AS TEXT) WHERE key = 'bytes'", [user, id]],
    ["DELETE FROM files WHERE user_id = ? AND id = ?", [user, id]],
    [USAGE_SQL, [user]],
  ]);
  ctx.waitUntil(ctx.blobs.delete([`f/${user}/${id}`]).catch(() => {}));
  return usageOf(u, ctx.config);
}

// ---- moving and backing up a whole server (tools/migrate.mjs) ----------------------------------------
// Off unless AURA_ADMIN_TOKEN is set. Rows come out page by page and blobs one by one, so even a
// big server moves within any host's per-request limits.
async function admin(request, parts, ctx) {
  const token = ctx.config.adminToken;
  if (!token || token.length < 24) throw new ApiError(404, "No such address.");
  const given = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/, "");
  if (!sameString(hex(await sha256("aura-admin:", given)), hex(await sha256("aura-admin:", token)))) throw new ApiError(401, "That admin token isn't right.");
  const db = ctx.db, [what, ...rest] = parts, url = new URL(request.url), method = request.method;

  if (what === "stats" && method === "GET") {
    const [[s]] = await db.batch([["SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM sessions) AS sessions, (SELECT COUNT(*) FROM files) AS files, (SELECT COALESCE(SUM(size), 0) FROM files) + (SELECT COALESCE(SUM(size), 0) FROM vaults) AS bytes, (SELECT value FROM meta WHERE key = 'schema') AS schema", []]]);
    return json({ ...s, storage: ctx.blobs.kind, platform: ctx.config.platform, api: API_VERSION });
  }
  if (what === "export" && method === "GET") {
    const table = url.searchParams.get("table");
    if (!TABLES[table]) throw new ApiError(400, "Unknown table.");
    const keys = KEYS[table], limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit")) || 200));
    const after = url.searchParams.get("after");
    const cursor = after ? JSON.parse(after) : null;
    const where = cursor ? `WHERE (${keys.join(", ")}) > (${keys.map(() => "?").join(", ")})` : "";
    const rows = await db.all(`SELECT ${TABLES[table].join(", ")} FROM ${table} ${where} ORDER BY ${keys.join(", ")} LIMIT ${limit}`, cursor || []);
    const next = rows.length === limit ? JSON.stringify(keys.map((k) => rows[rows.length - 1][k])) : null;
    return json({ table, rows, next });
  }
  if (what === "import" && method === "POST") {
    const b = await readJson(request, 4 * 1024 * 1024);
    const cols = TABLES[b.table];
    if (!cols || !Array.isArray(b.rows) || b.rows.length > 200) throw new ApiError(400, "Send up to 200 rows of a known table.");
    const stmts = b.rows.map((r) => {
      const values = cols.map((c) => { const v = r[c] ?? null; if (v !== null && typeof v !== "string" && typeof v !== "number") throw new ApiError(400, `Bad value for ${c}.`); return v; });
      return [`INSERT OR REPLACE INTO ${b.table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, values];
    });
    if (stmts.length) await db.batch(stmts);
    return json({ ok: true, imported: stmts.length });
  }
  if (what === "recount" && method === "POST") {
    await db.run("UPDATE meta SET value = CAST((SELECT COALESCE(SUM(size), 0) FROM files) + (SELECT COALESCE(SUM(size), 0) FROM vaults) AS TEXT) WHERE key = 'bytes'");
    return json({ ok: true, bytes: Number((await db.first("SELECT value FROM meta WHERE key = 'bytes'")).value) });
  }
  if (what === "blob") {
    const key = rest.join("/");
    if (!BLOB_KEY.test(key)) throw new ApiError(400, "Bad blob key.");
    if (method === "GET") {
      const obj = await ctx.blobs.get(key);
      if (!obj) throw new ApiError(404, "No such blob.");
      return new Response(obj.body, { headers: { ...BASE_HEADERS, "Content-Type": "application/octet-stream", "Content-Length": String(obj.size) } });
    }
    if (method === "PUT") {
      const size = declaredLength(request, Math.max(ctx.config.maxFile, ctx.config.maxVault));
      await ctx.blobs.put(key, await checkedUpload(request, size, new Uint8Array(0)), size);
      return json({ ok: true });
    }
  }
  throw new ApiError(404, "No such address.");
}
