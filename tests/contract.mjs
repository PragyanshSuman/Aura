// The accounts API contract: what every Aura server must do, wherever it runs. The same checks
// run against the Node server (api.test.mjs) and against Cloudflare's runtime through
// `wrangler dev` (cloudflare.test.mjs), so the two can never quietly drift apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, randomBytes } from "node:crypto";
import http from "node:http";

export const enc = new TextEncoder();
export const key = () => randomBytes(32).toString("base64");
export const wrappedKey = () => `v1.${randomBytes(12).toString("base64")}.${randomBytes(48).toString("base64")}`;
export const vaultBytes = (n = 64) => { const b = new Uint8Array(9 + n); b.set(enc.encode("AURASYNC1")); b.set(randomBytes(n), 9); return b; };
export const fileBytes = (n = 64) => { const b = new Uint8Array(6 + n); b.set(enc.encode("AURAF1")); b.set(randomBytes(n), 6); return b; };
export const email = (tag) => `${tag}-${randomBytes(4).toString("hex")}@example.com`;

/** A stand-in for Google: a JWKS endpoint and a way to sign ID tokens with its key. */
export async function fakeGoogle(port = 0) {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-key", alg: "RS256", use: "sig" };
  const server = http.createServer((req, res) => { res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" }); res.end(JSON.stringify({ keys: [jwk] })); });
  await new Promise((ok) => server.listen(port, "127.0.0.1", ok));
  const b64u = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
  const tokenFor = (claims, { kid = "test-key", key = privateKey } = {}) => {
    const head = b64u({ alg: "RS256", kid, typ: "JWT" });
    const t = Math.floor(Date.now() / 1000);
    const body = b64u({ iss: "https://accounts.google.com", aud: "test-client", iat: t, exp: t + 3600, email_verified: true, ...claims });
    return `${head}.${body}.${sign("sha256", Buffer.from(`${head}.${body}`), key).toString("base64url")}`;
  };
  return { url: `http://127.0.0.1:${server.address().port}/certs`, port: server.address().port, tokenFor, close: () => server.close() };
}

export function client(base) {
  const call = async (path, { method = "GET", token, json, body, headers = {} } = {}) => {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    if (json !== undefined) { h["Content-Type"] = "application/json"; body = JSON.stringify(json); }
    const r = await fetch(new URL(`api/${path}`, base), { method, headers: h, body });
    const type = r.headers.get("Content-Type") || "";
    const data = type.includes("json") ? await r.json() : new Uint8Array(await r.arrayBuffer());
    return { status: r.status, headers: r.headers, data };
  };
  const signup = async (tag = "reader", extra = {}) => {
    const creds = { email: email(tag), authKey: key(), recoveryKey: key(), wrappedKey: wrappedKey() };
    const r = await call("signup", { method: "POST", json: { ...creds, name: "Test Reader", device: "Test browser", ...extra } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return { ...creds, token: r.data.token, user: r.data.user };
  };
  return { call, signup };
}

/**
 * opts: { base, google (fakeGoogle), quota, maxFile, adminToken }
 * The server under test must use AURA_GOOGLE_CLIENT_ID=test-client and the fake's certs URL.
 */
export function contract(opts) {
  const { call, signup } = client(opts.base);

  test("health says accounts are on and gives the limits", async () => {
    const r = await call("health");
    assert.equal(r.status, 200);
    assert.equal(r.data.accounts, true);
    assert.equal(r.data.api, 2);
    assert.equal(r.data.quota, opts.quota);
    assert.equal(r.data.maxFile, opts.maxFile);
    assert.equal(r.data.google, "test-client");
    assert.equal(r.headers.get("Cache-Control"), "no-store");
  });

  test("sign up, then the same email is refused", async () => {
    const a = await signup();
    assert.match(a.token, /^[A-Za-z0-9_-]{40,}$/);
    assert.equal(a.user.name, "Test Reader");
    assert.equal(a.user.google, false);
    const again = await call("signup", { method: "POST", json: { email: a.email.toUpperCase(), authKey: key(), recoveryKey: key(), wrappedKey: wrappedKey() } });
    assert.equal(again.status, 409);
  });

  test("bad input is refused clearly", async () => {
    assert.equal((await call("signup", { method: "POST", json: { email: "nope", authKey: key(), recoveryKey: key(), wrappedKey: wrappedKey() } })).status, 400);
    assert.equal((await call("signup", { method: "POST", json: { email: email("x"), authKey: "short", recoveryKey: key(), wrappedKey: wrappedKey() } })).status, 400);
    assert.equal((await call("signup", { method: "POST", json: { email: email("x"), authKey: key(), recoveryKey: key(), wrappedKey: "v2.nope" } })).status, 400);
    assert.equal((await call("signup", { method: "POST", body: "{not json", headers: { "Content-Type": "application/json" } })).status, 400);
    assert.equal((await call("nowhere")).status, 404);
    assert.equal((await call("me")).status, 401);
    assert.equal((await call("me", { token: "made-up-token" })).status, 401);
  });

  test("log in with the right key only, and the locked data key comes back", async () => {
    const a = await signup();
    assert.equal((await call("login", { method: "POST", json: { email: a.email, authKey: key() } })).status, 401);
    assert.equal((await call("login", { method: "POST", json: { email: email("ghost"), authKey: key() } })).status, 401);
    const ok = await call("login", { method: "POST", json: { email: ` ${a.email.toUpperCase()} `, authKey: a.authKey, device: "Second browser" } });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.wrappedKey, a.wrappedKey);
    assert.equal(ok.data.user.id, a.user.id);
  });

  test("password guessing is slowed down", async () => {
    const a = await signup();
    for (let i = 0; i < 10; i++) assert.equal((await call("login", { method: "POST", json: { email: a.email, authKey: key() } })).status, 401);
    const blocked = await call("login", { method: "POST", json: { email: a.email, authKey: a.authKey } });
    assert.equal(blocked.status, 429);
    assert.match(blocked.data.error, /Try again in \d+ minute/);
  });

  test("account details, renaming and devices", async () => {
    const a = await signup();
    const second = (await call("login", { method: "POST", json: { email: a.email, authKey: a.authKey, device: "Phone" } })).data.token;
    const me = await call("me", { token: a.token });
    assert.equal(me.status, 200);
    assert.equal(me.data.user.email, a.email);
    assert.equal(me.data.usage.quota, opts.quota);
    assert.equal(me.data.wrappedKey, a.wrappedKey);
    const renamed = await call("me", { method: "PATCH", token: a.token, json: { name: "  New   Name " } });
    assert.equal(renamed.data.user.name, "New Name");
    const list = await call("sessions", { token: a.token });
    assert.equal(list.data.sessions.length, 2);
    assert.equal(list.data.sessions.filter((s) => s.current).length, 1);
    const phone = list.data.sessions.find((s) => !s.current);
    assert.equal(phone.device, "Phone");
    const after = await call(`sessions/${phone.id}`, { method: "DELETE", token: a.token });
    assert.equal(after.data.sessions.length, 1);
    assert.equal((await call("me", { token: second })).status, 401);
    assert.equal((await call("logout", { method: "POST", token: a.token })).status, 200);
    assert.equal((await call("me", { token: a.token })).status, 401);
  });

  test("the library: empty, saved, unchanged (304) and protected from lost updates", async () => {
    const a = await signup();
    const empty = await call("vault", { token: a.token });
    assert.equal(empty.status, 200);
    assert.equal(empty.headers.get("X-Aura-Version"), "0");
    assert.equal(empty.data.length, 0);
    assert.equal((await call("vault", { token: a.token, headers: { "If-None-Match": '"0"' } })).status, 304);

    assert.equal((await call("vault", { method: "PUT", token: a.token, body: fileBytes(), headers: { "X-Aura-Base": "0" } })).status, 400);
    const v1 = vaultBytes(2000);
    const put = await call("vault", { method: "PUT", token: a.token, body: v1, headers: { "X-Aura-Base": "0" } });
    assert.equal(put.status, 200, JSON.stringify(put.data));
    assert.equal(put.data.version, 1);
    const stale = await call("vault", { method: "PUT", token: a.token, body: vaultBytes(), headers: { "X-Aura-Base": "0" } });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.version, 1);

    const got = await call("vault", { token: a.token });
    assert.equal(got.headers.get("X-Aura-Version"), "1");
    assert.deepEqual(Buffer.from(got.data), Buffer.from(v1));
    const same = await call("vault", { token: a.token, headers: { "If-None-Match": '"1"' } });
    assert.equal(same.status, 304);
    assert.equal(same.headers.get("X-Aura-Version"), "1");

    // Two devices racing from the same version: exactly one wins, and the library is whole.
    const [x, y] = [vaultBytes(5000), vaultBytes(5000)];
    const race = await Promise.all([x, y].map((body) => call("vault", { method: "PUT", token: a.token, body, headers: { "X-Aura-Base": "1" } })));
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
    const final = await call("vault", { token: a.token });
    assert.equal(final.headers.get("X-Aura-Version"), "2");
    const winner = race[0].status === 200 ? x : y;
    assert.deepEqual(Buffer.from(final.data), Buffer.from(winner));
    const usage = (await call("me", { token: a.token })).data.usage;
    assert.equal(usage.vaultVersion, 2);
    assert.equal(usage.bytes, winner.length);
  });

  test("book files: upload, list, download, limits, delete", async () => {
    const a = await signup();
    assert.equal((await call("files/book-1", { method: "PUT", token: a.token, body: vaultBytes() })).status, 400);
    assert.equal((await call("files/bad%20id", { method: "PUT", token: a.token, body: fileBytes() })).status, 404);
    const book = fileBytes(3000);
    const put = await call("files/book-1", { method: "PUT", token: a.token, body: book });
    assert.equal(put.status, 200, JSON.stringify(put.data));
    assert.equal(put.data.files, 1);
    assert.equal(put.data.bytes, book.length);
    const again = await call("files/book-1", { method: "PUT", token: a.token, body: book });
    assert.equal(again.data.files, 1);
    assert.equal(again.data.bytes, book.length);
    const list = await call("files", { token: a.token });
    assert.deepEqual(list.data.files.map((f) => [f.id, f.size]), [["book-1", book.length]]);
    const got = await call("files/book-1", { token: a.token });
    assert.deepEqual(Buffer.from(got.data), Buffer.from(book));
    assert.equal((await call("files/book-1", { token: (await signup()).token })).status, 404, "another account can't read it");

    assert.equal((await call("files/too-big", { method: "PUT", token: a.token, body: fileBytes(opts.maxFile) })).status, 413);
    const near = Math.floor(opts.maxFile * 0.9);
    let status = 200, n = 0;
    while (status === 200 && n < 50) status = (await call(`files/fill-${n++}`, { method: "PUT", token: a.token, body: fileBytes(near) })).status;
    assert.equal(status, 413, "the quota stops uploads");
    assert.ok(n * near > opts.quota - near * 2);

    const del = await call("files/book-1", { method: "DELETE", token: a.token });
    assert.equal(del.status, 200);
    assert.equal((await call("files/book-1", { token: a.token })).status, 404);
    assert.ok(!(await call("files", { token: a.token })).data.files.some((f) => f.id === "book-1"));
  });

  test("change password: old key stops working, other devices are signed out", async () => {
    const a = await signup();
    const other = (await call("login", { method: "POST", json: { email: a.email, authKey: a.authKey } })).data.token;
    const next = key(), wk = wrappedKey();
    assert.equal((await call("password", { method: "POST", token: a.token, json: { authKey: key(), newAuthKey: next, wrappedKey: wk } })).status, 403);
    assert.equal((await call("password", { method: "POST", token: a.token, json: { authKey: a.authKey, newAuthKey: next, wrappedKey: wk } })).status, 200);
    assert.equal((await call("me", { token: other })).status, 401);
    assert.equal((await call("me", { token: a.token })).status, 200);
    assert.equal((await call("login", { method: "POST", json: { email: a.email, authKey: a.authKey } })).status, 401);
    const ok = await call("login", { method: "POST", json: { email: a.email, authKey: next } });
    assert.equal(ok.data.wrappedKey, wk);
  });

  test("recovery code: resets the password and signs everything else out", async () => {
    const a = await signup();
    const next = key(), wk = wrappedKey();
    assert.equal((await call("recover", { method: "POST", json: { email: a.email, recoveryKey: key(), authKey: next, wrappedKey: wk } })).status, 401);
    const r = await call("recover", { method: "POST", json: { email: a.email, recoveryKey: a.recoveryKey, authKey: next, wrappedKey: wk } });
    assert.equal(r.status, 200);
    assert.equal(r.data.wrappedKey, wk);
    assert.equal((await call("me", { token: a.token })).status, 401);
    assert.equal((await call("me", { token: r.data.token })).status, 200);
    const fresh = key();
    assert.equal((await call("recovery", { method: "POST", token: r.data.token, json: { authKey: next, recoveryKey: fresh } })).status, 200);
    assert.equal((await call("recover", { method: "POST", json: { email: a.email, recoveryKey: a.recoveryKey, authKey: key(), wrappedKey: wk } })).status, 401, "the old code no longer works");
  });

  test("Sign in with Google: new, returning, linking and every kind of bad token", async () => {
    const g = opts.google;
    const sub = randomBytes(8).toString("hex"), mail = email("google");
    const first = await call("google", { method: "POST", json: { credential: g.tokenFor({ sub, email: mail, name: "Gina Google" }) } });
    assert.deepEqual(first.data, { needsSetup: true, email: mail, name: "Gina Google" });
    const creds = { authKey: key(), recoveryKey: key(), wrappedKey: wrappedKey() };
    const made = await call("google/signup", { method: "POST", json: { credential: g.tokenFor({ sub, email: mail }), ...creds } });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    assert.equal(made.data.user.google, true);
    const back = await call("google", { method: "POST", json: { credential: g.tokenFor({ sub, email: mail }) } });
    assert.equal(back.data.wrappedKey, creds.wrappedKey);
    assert.equal(back.data.user.id, made.data.user.id);
    assert.equal((await call("google/signup", { method: "POST", json: { credential: g.tokenFor({ sub, email: mail }), ...creds } })).status, 409);

    // A password account with the same verified email links on its first Google sign-in.
    const a = await signup("linkme");
    const linked = await call("google", { method: "POST", json: { credential: g.tokenFor({ sub: "other-" + sub, email: a.email }) } });
    assert.equal(linked.data.user.id, a.user.id);
    assert.equal(linked.data.user.google, true);
    assert.equal((await call("google", { method: "DELETE", token: a.token })).status, 200);
    assert.equal((await call("me", { token: a.token })).data.user.google, false);
    assert.equal((await call("google/link", { method: "POST", token: a.token, json: { credential: g.tokenFor({ sub, email: a.email }) } })).status, 409, "that Google account belongs to someone else");

    const bad = async (credential, status) => assert.equal((await call("google", { method: "POST", json: { credential } })).status, status);
    const t = g.tokenFor({ sub, email: mail });
    await bad(t.slice(0, -4) + (t.endsWith("AAAA") ? "BBBB" : "AAAA"), 401);
    await bad(g.tokenFor({ sub, email: mail, aud: "someone-else" }), 401);
    await bad(g.tokenFor({ sub, email: mail, iss: "https://evil.example" }), 401);
    await bad(g.tokenFor({ sub, email: mail, exp: Math.floor(Date.now() / 1000) - 3600 }), 401);
    await bad(g.tokenFor({ sub, email: mail, email_verified: false }), 403);
    await bad(g.tokenFor({ sub, email: mail }, { kid: "unknown" }), 401);
    await bad(g.tokenFor({ sub, email: mail }, { key: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey }), 401);
    await bad("not.a.token", 400);
  });

  test("deleting the account removes everything", async () => {
    const a = await signup();
    await call("vault", { method: "PUT", token: a.token, body: vaultBytes(), headers: { "X-Aura-Base": "0" } });
    await call("files/doomed", { method: "PUT", token: a.token, body: fileBytes() });
    assert.equal((await call("me", { method: "DELETE", token: a.token, json: { authKey: key() } })).status, 403);
    assert.equal((await call("me", { method: "DELETE", token: a.token, json: { authKey: a.authKey } })).status, 200);
    assert.equal((await call("me", { token: a.token })).status, 401);
    assert.equal((await call("login", { method: "POST", json: { email: a.email, authKey: a.authKey } })).status, 401);
    if (opts.blobGone) await opts.blobGone(a.user.id);
  });

  test("admin endpoints need the admin token", async () => {
    assert.equal((await call("admin/stats")).status, 401);
    assert.equal((await call("admin/stats", { headers: { Authorization: "Bearer wrong-wrong-wrong-wrong-wrong" } })).status, 401);
    const s = await call("admin/stats", { headers: { Authorization: `Bearer ${opts.adminToken}` } });
    assert.equal(s.status, 200);
    assert.ok(s.data.users > 0);
    const page = await call("admin/export?table=users&limit=2", { headers: { Authorization: `Bearer ${opts.adminToken}` } });
    assert.equal(page.data.rows.length, 2);
    assert.ok(page.data.next);
    const more = await call(`admin/export?table=users&limit=2&after=${encodeURIComponent(page.data.next)}`, { headers: { Authorization: `Bearer ${opts.adminToken}` } });
    assert.ok(more.data.rows.every((r) => r.id > page.data.rows[1].id), "pages continue after the cursor");
  });

  test("the proxies refuse private addresses and nonsense", async () => {
    for (const u of ["http://127.0.0.1/", "http://localhost:8090/api/health", "http://10.0.0.1/", "http://[::1]/", "http://169.254.169.254/latest/meta-data", "file:///etc/passwd", "http://2130706433/"]) {
      const r = await fetch(new URL(`proxy/fetch?url=${encodeURIComponent(u)}`, opts.base));
      assert.equal(r.status, 400, u);
    }
    assert.equal((await fetch(new URL("proxy/gutenberg/abc", opts.base))).status, 404);
    assert.equal((await fetch(new URL("proxy/nothing", opts.base))).status, 404);
  });
}
