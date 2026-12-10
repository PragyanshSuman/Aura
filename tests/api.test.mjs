// Runs the accounts contract against the Node server, plus what only the Node server does:
// importing the first (Python) server's accounts, keeping files on disk, serving the app.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { scryptSync, randomBytes, createHash } from "node:crypto";
import { createServer } from "../server/node.js";
import { contract, fakeGoogle, client, key, wrappedKey, vaultBytes, fileBytes } from "./contract.mjs";
import { copy, server as remote, folder } from "../tools/migrate.mjs";

const ADMIN = "test-admin-token-" + randomBytes(12).toString("hex");
const QUOTA = 1024 * 1024, MAX_FILE = 256 * 1024;
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), "aura-test-")); dirs.push(d); return d; };
const env = (google) => ({ AURA_GOOGLE_CLIENT_ID: "test-client", AURA_GOOGLE_CERTS_URL: google.url, AURA_ADMIN_TOKEN: ADMIN, AURA_QUOTA_MB: String(QUOTA / 1048576), AURA_MAX_FILE_MB: String(MAX_FILE / 1048576) });

async function start(google, data = tempDir()) {
  const s = await createServer({ data, env: env(google), quiet: true });
  await new Promise((ok) => s.server.listen(0, "127.0.0.1", ok));
  return { ...s, data, base: `http://127.0.0.1:${s.server.address().port}/` };
}

const google = await fakeGoogle();
const main = await start(google);
after(async () => { await main.close(); google.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

contract({
  base: main.base, google, quota: QUOTA, maxFile: MAX_FILE, adminToken: ADMIN,
  blobGone: async (user) => {
    await new Promise((r) => setTimeout(r, 100));
    for (const kind of ["v", "f"]) {
      const dir = join(main.data, "blobs", kind, user);
      assert.ok(!existsSync(dir) || readdirSync(dir).length === 0, `no ${kind} blobs left for the deleted account`);
    }
  },
});

test("accounts from the first (Python) server move over by themselves, and keep working", async () => {
  const data = tempDir();
  // Build an aura.db exactly as accounts.py made it: scrypt hashes, binary columns, data inline.
  const old = new DatabaseSync(join(data, "aura.db"));
  old.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, auth_salt BLOB NOT NULL, auth_hash BLOB NOT NULL, wrapped_key TEXT NOT NULL, recovery_salt BLOB NOT NULL, recovery_hash BLOB NOT NULL, created INTEGER NOT NULL, google_sub TEXT);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, token_hash BLOB UNIQUE NOT NULL, user_id TEXT NOT NULL, device TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL);
    CREATE TABLE vaults (user_id TEXT PRIMARY KEY, data BLOB NOT NULL, version INTEGER NOT NULL, updated INTEGER NOT NULL);
    CREATE TABLE files (user_id TEXT NOT NULL, id TEXT NOT NULL, data BLOB NOT NULL, size INTEGER NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (user_id, id));`);
  const scrypt = (k, salt) => scryptSync(Buffer.from(k, "base64"), salt, 32, { N: 2 ** 14, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const authKey = key(), recoveryKey = key(), wk = wrappedKey(), user = randomBytes(12).toString("hex");
  const aSalt = randomBytes(16), rSalt = randomBytes(16), t = Math.floor(Date.now() / 1000);
  old.prepare("INSERT INTO users VALUES (?,?,?,?,?,?,?,?,?,?)").run(user, "old@example.com", "Old Reader", aSalt, scrypt(authKey, aSalt), wk, rSalt, scrypt(recoveryKey, rSalt), t, null);
  const token = randomBytes(32).toString("base64url");
  old.prepare("INSERT INTO sessions VALUES (?,?,?,?,?,?)").run("s1", createHash("sha256").update(token).digest(), user, "Old laptop", t, t);
  const vault = vaultBytes(500), book = fileBytes(700);
  old.prepare("INSERT INTO vaults VALUES (?,?,?,?)").run(user, vault, 7, t);
  old.prepare("INSERT INTO files VALUES (?,?,?,?,?)").run(user, "moby", book, book.length, t);
  old.close();

  const s = await start(google, data);
  try {
    const { call } = client(s.base);
    assert.ok(existsSync(join(data, "aura.db.imported")) && !existsSync(join(data, "aura.db")), "the old file is kept, renamed");
    const me = await call("me", { token });
    assert.equal(me.status, 200, "people stay signed in");
    assert.equal(me.data.user.email, "old@example.com");
    const v = await call("vault", { token });
    assert.equal(v.headers.get("X-Aura-Version"), "7");
    assert.deepEqual(Buffer.from(v.data), Buffer.from(vault));
    assert.deepEqual(Buffer.from((await call("files/moby", { token })).data), Buffer.from(book));
    assert.equal((await call("login", { method: "POST", json: { email: "old@example.com", authKey: key() } })).status, 401);
    assert.equal((await call("login", { method: "POST", json: { email: "old@example.com", authKey } })).status, 200);
    assert.equal((await s.db.first("SELECT auth_kdf FROM users WHERE id = ?", [user])).auth_kdf, 2, "the log-in upgraded the hash");
    const rec = await call("recover", { method: "POST", json: { email: "old@example.com", recoveryKey, authKey: key(), wrappedKey: wk } });
    assert.equal(rec.status, 200);
    assert.equal((await s.db.first("SELECT recovery_kdf FROM users WHERE id = ?", [user])).recovery_kdf, 2);
  } finally { await s.close(); }
});

test("the app is served with the shared headers; private folders are not", async () => {
  const home = await fetch(main.base);
  assert.equal(home.status, 200);
  assert.match(home.headers.get("Content-Security-Policy"), /frame-ancestors 'none'/);
  assert.equal(home.headers.get("X-Content-Type-Options"), "nosniff");
  const etag = home.headers.get("ETag");
  assert.equal((await fetch(main.base, { headers: { "If-None-Match": etag } })).status, 304);
  assert.match((await fetch(new URL("assets/fonts/inter_regular.ttf", main.base))).headers.get("Cache-Control"), /max-age=2592000/);
  for (const p of ["server/core.js", "tests/contract.mjs", "aura-data/accounts.db", ".git/config", "README.md", "wrangler.toml", "package.json", "%2e%2e/%2e%2e/etc/hosts", "js/../server/core.js"]) {
    assert.ok([400, 404].includes((await fetch(new URL(p, main.base))).status), p);
  }
  const page = await fetch(new URL("proxy/fetch?url=" + encodeURIComponent("https://example.com/"), main.base)).catch(() => null);
  if (page?.ok) {
    assert.match(page.headers.get("Content-Security-Policy"), /sandbox/, "fetched pages can't run as Aura");
    assert.equal(page.headers.get("Content-Disposition"), "attachment");
  }
});

test("a whole server moves to another one (and through a backup folder) with nobody noticing", async () => {
  const { call, signup } = client(main.base);
  const a = await signup("mover");
  const lib = vaultBytes(3000), book = fileBytes(5000);
  await call("vault", { method: "PUT", token: a.token, body: lib, headers: { "X-Aura-Base": "0" } });
  await call("files/kept-book", { method: "PUT", token: a.token, body: book });

  const backup = join(tempDir(), "backup");
  const quiet = { log: () => {} };
  await copy(remote(main.base, ADMIN), folder(backup), quiet);
  const again = await copy(remote(main.base, ADMIN), folder(backup), quiet);
  assert.equal(again.copied, 0, "a second backup only copies what changed");

  const b = await start(google);
  try {
    await copy(folder(backup), remote(b.base, ADMIN), quiet);
    const on = client(b.base).call;
    assert.equal((await on("me", { token: a.token })).status, 200, "still signed in on the new server");
    assert.equal((await on("login", { method: "POST", json: { email: a.email, authKey: a.authKey } })).status, 200);
    const v = await on("vault", { token: a.token });
    assert.equal(v.headers.get("X-Aura-Version"), "1");
    assert.deepEqual(Buffer.from(v.data), Buffer.from(lib));
    assert.deepEqual(Buffer.from((await on("files/kept-book", { token: a.token })).data), Buffer.from(book));
    const before = (await call("admin/stats", { headers: { Authorization: `Bearer ${ADMIN}` } })).data;
    const after = (await on("admin/stats", { headers: { Authorization: `Bearer ${ADMIN}` } })).data;
    assert.deepEqual([after.users, after.files, after.bytes], [before.users, before.files, before.bytes]);
    // and on to a third, server to server
    const c = await start(google);
    try {
      await copy(remote(b.base, ADMIN), remote(c.base, ADMIN), quiet);
      assert.equal((await client(c.base).call("me", { token: a.token })).status, 200);
    } finally { await c.close(); }
  } finally { await b.close(); }
});
