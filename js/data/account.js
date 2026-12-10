// Your Aura account: logging in, and keeping this browser's library in step with the encrypted
// copy on the Aura server. It merges with the same rules as the sync file (and the Android
// app): union of highlights and notes, newest reading place wins, deletions remembered. Book
// files go up encrypted, so a book you add on one device appears on the others.
import { db } from "./db.js";
import { store, bus } from "./store.js";
import { sync } from "./sync.js";
import { SyncCrypto } from "../core/sync.js";
import * as K from "../core/account.js";
import { serverUrl, SERVER } from "./server.js";

const MAX_UPLOAD = 150 * 1024 * 1024; // until the server says its own limit
const url = (p) => serverUrl("api/" + p);

export class ApiError extends Error { constructor(status, message, extra = {}) { super(message); this.status = status; Object.assign(this, extra); } }

export const account = {
  state: null,           // { token, user, key, last, usage }
  status: { kind: "off" },
  server: null,          // null unknown, true reachable, false not
  running: null, lastEnd: 0,

  async load() { this.state = (await db.get("kv", "account")) || null; return this.state; },
  get user() { return this.state?.user || null; },
  signedIn() { return !!this.state?.token; },
  async save(patch) { this.state = { ...(this.state || {}), ...patch }; await db.put("kv", "account", this.state); bus.emit("account", this.state); },
  setStatus(s) { this.status = s; bus.emit("account-status", s); },

  /** Whether this copy of Aura has an accounts server (Aura's own server, or Aura on Cloudflare). */
  async available() {
    if (this.server !== null) return this.server;
    try {
      const r = await fetch(url("health"), { cache: "no-store" }); const j = r.ok ? await r.json() : {};
      this.server = j.accounts === true; this.googleClientId = j.google || null;
      this.limits = { maxFile: j.maxFile || MAX_UPLOAD, quota: j.quota || 0 };
    } catch { this.server = false; }
    return this.server;
  },

  async api(path, { method = "GET", json, body, headers = {}, auth = true, raw = false } = {}) {
    const h = { ...headers };
    if (auth) { if (!this.state?.token) throw new ApiError(401, "Log in first."); h.Authorization = `Bearer ${this.state.token}`; }
    if (json !== undefined) { h["Content-Type"] = "application/json"; body = JSON.stringify(json); }
    let r;
    try { r = await fetch(url(path), { method, headers: h, body, cache: "no-store" }); }
    catch { throw new ApiError(0, "Can't reach the Aura server. Check your connection."); }
    if (r.status === 401 && auth) { await this.endedElsewhere(); throw new ApiError(401, "Your session has ended. Log in again."); }
    if (raw) { if (!r.ok && r.status !== 304) throw new ApiError(r.status, (await r.json().catch(() => ({}))).error || `The server said ${r.status}.`); return r; }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new ApiError(r.status, data.error || `The server said ${r.status}.`, data);
    return data;
  },

  // ---- signing up, in and out --------------------------------------------------------------
  /** Creates the account; returns the recovery code to show once. */
  async signUp({ name, email, password }) {
    email = K.normEmail(email);
    const { auth, wrap } = await K.deriveKeys(email, password);
    const raw = K.newDataKey();
    const res = await this.api("signup", { method: "POST", auth: false, json: { name, email, authKey: auth, wrappedKey: await K.wrapDataKey(raw, wrap), recoveryKey: await K.recoveryCheck(raw), device: store.device.name } });
    const code = K.toRecoveryCode(raw);
    await this.begin(res, raw);
    return code;
  },
  async logIn({ email, password }) {
    email = K.normEmail(email);
    const { auth, wrap } = await K.deriveKeys(email, password);
    const res = await this.api("login", { method: "POST", auth: false, json: { email, authKey: auth, device: store.device.name } });
    const raw = await K.unwrapDataKey(res.wrappedKey, wrap);
    return this.begin(res, raw);
  },
  /** Forgotten password: the recovery code unlocks the data key, which is locked again with a new password. */
  async recover({ email, code, password }) {
    email = K.normEmail(email);
    const raw = K.fromRecoveryCode(code);
    if (!raw) throw new ApiError(400, "A recovery code is 52 letters and numbers. Check it and try again.");
    const { auth, wrap } = await K.deriveKeys(email, password);
    const res = await this.api("recover", { method: "POST", auth: false, json: { email, recoveryKey: await K.recoveryCheck(raw), authKey: auth, wrappedKey: await K.wrapDataKey(raw, wrap), device: store.device.name } });
    return this.begin(res, raw);
  },
  // ---- Sign in with Google: Google proves who you are; your passphrase still unlocks the library.
  /** Returns { needsSetup, email, name } for someone new, or a pending sign-in to unlock. */
  googleStart(credential) {
    return this.api("google", { method: "POST", auth: false, json: { credential, device: store.device.name } });
  },
  async googleUnlock(pending, password) {
    const { wrap } = await K.deriveKeys(pending.user.email, password);
    const raw = await K.unwrapDataKey(pending.wrappedKey, wrap);
    return this.begin(pending, raw);
  },
  /** Gives up on a Google sign-in that was never unlocked. */
  googleAbandon(pending) { if (pending?.token) fetch(url("logout"), { method: "POST", headers: { Authorization: `Bearer ${pending.token}` } }).catch(() => {}); },
  async googleSignUp({ credential, email, name, password }) {
    const { auth, wrap } = await K.deriveKeys(email, password);
    const raw = K.newDataKey();
    const res = await this.api("google/signup", { method: "POST", auth: false, json: { credential, name, authKey: auth, wrappedKey: await K.wrapDataKey(raw, wrap), recoveryKey: await K.recoveryCheck(raw), device: store.device.name } });
    const code = K.toRecoveryCode(raw);
    await this.begin(res, raw);
    return code;
  },
  async googleLink(credential) { const r = await this.api("google/link", { method: "POST", json: { credential } }); await this.me(); return r; },
  async googleUnlink() { await this.api("google", { method: "DELETE" }); await this.me(); },

  async begin(res, raw) {
    const previous = await db.get("kv", "accountOwner");
    const key = await K.importDataKey(raw);
    raw.fill(0);
    await this.save({ token: res.token, user: res.user, key, last: 0, usage: null, point: null });
    await db.put("kv", "accountOwner", res.user.id);
    return { user: res.user, otherAccountData: !!previous && previous !== res.user.id && store.library.length > 0 };
  },
  async logOut({ wipe = false } = {}) {
    try { await this.api("logout", { method: "POST" }); } catch { /* already gone */ }
    await this.forget();
    if (wipe) { await store.deleteAll(); await db.del("kv", "secret"); await db.del("kv", "accountOwner"); }
  },
  async forget() { this.state = null; await db.del("kv", "account"); await db.del("kv", "vaultCache"); this.setStatus({ kind: "off" }); bus.emit("account", null); },
  async endedElsewhere() {
    if (!this.state) return;
    await this.forget();
    import("../ui/dom.js").then(({ toast }) => toast("You were signed out of your Aura account. Log in again to keep syncing.", { action: "Log in", onAction: () => (location.hash = "#/account") }));
  },

  // ---- managing the account ----------------------------------------------------------------
  async me() { const r = await this.api("me"); await this.save({ user: r.user, usage: r.usage }); return r; },
  async rename(name) { const r = await this.api("me", { method: "PATCH", json: { name } }); await this.save({ user: r.user }); return r.user; },
  sessions() { return this.api("sessions").then((r) => r.sessions); },
  revoke(id) { return this.api(id ? `sessions/${encodeURIComponent(id)}` : "sessions", { method: "DELETE" }).then((r) => r.sessions); },
  /** Checks the password against this account and returns its keys (nothing is sent but a hash). */
  async unlockRaw(password) {
    const { auth, wrap } = await K.deriveKeys(this.user.email, password);
    const { wrappedKey } = await this.api("me");
    return { auth, raw: await K.unwrapDataKey(wrappedKey, wrap) };
  },
  async changePassword(current, next) {
    const { auth, raw } = await this.unlockRaw(current);
    const fresh = await K.deriveKeys(this.user.email, next);
    await this.api("password", { method: "POST", json: { authKey: auth, newAuthKey: fresh.auth, wrappedKey: await K.wrapDataKey(raw, fresh.wrap) } });
    raw.fill(0);
  },
  /** A recovery code can't be shown twice; this checks the password and returns the code again. */
  async showRecovery(password) {
    const { raw } = await this.unlockRaw(password);
    const code = K.toRecoveryCode(raw); raw.fill(0);
    return code;
  },
  async deleteAccount(password, { wipe = false } = {}) {
    const { auth } = await K.deriveKeys(this.user.email, password);
    await this.api("me", { method: "DELETE", json: { authKey: auth } }).catch((e) => { throw e.status === 403 ? new K.WrongPassword() : e; });
    await this.forget(); await db.del("kv", "accountOwner");
    if (wipe) { await store.deleteAll(); await db.del("kv", "secret"); }
  },

  // ---- sync ---------------------------------------------------------------------------------
  syncNow({ quiet = false } = {}) {
    if (!this.signedIn()) return Promise.resolve(null);
    if (this.running) return this.running;
    this.running = this.doSync(quiet).finally(() => {
      this.running = null; this.lastEnd = Date.now();
      // Something changed here while that sync was under way: send it too.
      if (this.pending && this.signedIn()) { this.pending = false; setTimeout(() => this.syncNow({ quiet: true }), 1500); }
    });
    return this.running;
  },
  async doSync(quiet) {
    this.setStatus({ kind: "syncing", phase: "Checking for changes" });
    try {
      await this.available();
      const maxUpload = this.limits?.maxFile || MAX_UPLOAD;
      let res = null, up = 0, down = 0, usage = null, left = 0, vault = null;
      this.pending = false;
      const merged = new Set();
      for (let round = 0; round < 2; round++) {
        this.applying = true;
        try { store.library.forEach((e) => merged.add(e.id)); vault = await this.mergeVault({ mayIdle: round === 0 }); res = vault.res; } finally { this.applying = false; }
        if (vault.idle) {
          // Nothing changed here or anywhere else since the last sync: one tiny request, done.
          await this.save({ last: Date.now() });
          this.setStatus({ kind: "ok", at: Date.now(), books: res.books, up: 0, down: 0, remoteOnly: res.remoteOnly.length });
          return { ...res, up: 0, down: 0, idle: true };
        }
        this.setStatus({ kind: "syncing", phase: "Merging your library" });
        const list = await this.api("files");
        usage = list;
        const remote = new Map(list.files.map((f) => [f.id, f]));
        // Books only this browser has go up, encrypted.
        const missing = store.library.filter((e) => !remote.has(e.id));
        for (const [i, e] of missing.entries()) {
          const file = await store.getFile(e.id);
          if (!file) continue;
          if (file.size + 22 > maxUpload) { left++; if (!quiet) this.warn(`“${e.title}” is larger than this server keeps (${Math.round(maxUpload / 1048576)} MB), so it stays in this browser.`); continue; }
          if (usage.bytes + file.size > usage.quota) { left++; if (!quiet) this.warn("Your account's storage is full, so some books stay only in this browser."); break; }
          this.setStatus({ kind: "syncing", phase: `Uploading ${e.title}`, done: i, total: missing.length });
          const sealed = await K.sealFile(new Uint8Array(await file.arrayBuffer()), this.state.key, e.id);
          usage = await this.api(`files/${e.id}`, { method: "PUT", body: sealed, headers: { "Content-Type": "application/octet-stream" } });
          up++;
        }
        // Books deleted everywhere leave the server too.
        for (const id of store.stats.deletedBooks || []) if (remote.has(id)) usage = await this.api(`files/${id}`, { method: "DELETE" });
        // Books only your other devices had come down.
        let got = 0;
        const wanted = res.remoteOnly.filter((b) => remote.has(b.id));
        for (const [i, b] of wanted.entries()) {
          this.setStatus({ kind: "syncing", phase: `Downloading ${b.title}`, done: i, total: wanted.length });
          try {
            const r = await this.api(`files/${b.id}`, { raw: true });
            const bytes = await K.openFile(new Uint8Array(await r.arrayBuffer()), this.state.key, b.id);
            this.applying = true; merged.add(b.id);
            try { await store.importBytes(bytes, b.fileName || `${b.title}.${(b.format || "epub").toLowerCase()}`, { gutenbergId: b.gutenbergId ?? null, collections: b.collections || [] }); } finally { this.applying = false; }
            got++;
          } catch (e) { left++; console.error("Couldn't bring down", b.title, e); }
        }
        down += got;
        if (!got) break; // a second round brings the new books' places and notes in
      }
      if (store.library.some((e) => !merged.has(e.id))) this.pending = true; // added during the merge
      const remoteOnly = res.remoteOnly.length - down;
      // Remember this moment: the next sync can tell in one request whether anything changed.
      const point = { version: vault.version, fp: await this.fingerprint(), filesDone: !left && remoteOnly <= 0 && !this.pending };
      await this.save({ last: Date.now(), point, usage: { files: Array.isArray(usage.files) ? usage.files.length : usage.files, bytes: usage.bytes, quota: usage.quota } });
      this.setStatus({ kind: "ok", at: Date.now(), books: res.books, up, down, remoteOnly: Math.max(0, remoteOnly) });
      return { ...res, up, down };
    } catch (e) {
      console.error(e);
      if (e.status === 401) { this.setStatus({ kind: "off" }); return null; }
      this.setStatus({ kind: "failed", message: e.message || "Sync failed." });
      if (!quiet) throw e;
      return null;
    }
  },
  /** A short digest of this browser's library state (what a sync would send). */
  async fingerprint() {
    const snap = await sync.snapshot(); snap.written = 0;
    return K.b64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(snap)))));
  },
  /**
   * Merges with the library on the server, moving as little as possible: the browser keeps the
   * last copy it saw, so an unchanged library isn't downloaded again (the server answers 304),
   * and nothing is uploaded unless this browser changed something.
   */
  async mergeVault({ mayIdle = false } = {}) {
    const owner = `${SERVER.href}|${this.state.user.id}`; // a cached copy only counts for this server and account
    for (let attempt = 0; attempt < 4; attempt++) {
      const fp = await this.fingerprint();
      const kept = await db.get("kv", "vaultCache");
      const cache = kept?.user === owner ? kept : null;
      const r = await this.api("vault", { raw: true, headers: cache ? { "If-None-Match": `"${cache.version}"` } : {} });
      const same = r.status === 304 && cache;
      const version = same ? cache.version : Number(r.headers.get("X-Aura-Version") || 0);
      const bytes = same ? cache.bytes : new Uint8Array(await r.arrayBuffer());
      const point = this.state.point;
      const localSame = !!point && point.fp === fp;
      if (same && localSame && mayIdle && point.filesDone && point.version === version) {
        return { idle: true, version, res: { books: store.library.length, remoteOnly: (await db.get("kv", "syncRemote")) || [] } };
      }
      if (!same) await db.put("kv", "vaultCache", { user: owner, version, bytes });
      const have = bytes.length > 0;
      const salt = have ? SyncCrypto.saltOf(bytes) : SyncCrypto.newSalt();
      const { sealed, res } = await sync.mergeWith(have ? bytes : null, this.state.key, salt);
      // Only other devices changed things: they're merged in here, and the server already has it all.
      if (have && localSame && point.version <= version) return { version, res };
      try {
        const put = await this.api("vault", { method: "PUT", body: sealed, headers: { "Content-Type": "application/octet-stream", "X-Aura-Base": String(version) } });
        await db.put("kv", "vaultCache", { user: owner, version: put.version, bytes: sealed });
        return { version: put.version, res };
      } catch (e) { if (e.status !== 409) throw e; }
    }
    throw new ApiError(409, "Other devices kept syncing at the same moment. Try again.");
  },
  warn(msg) { import("../ui/dom.js").then(({ toast }) => toast(msg)); },
};

// Keeps the account in step: on open, every ten minutes, a little after changes, and when you
// leave the tab or a book.
export async function startAccountSync() {
  await account.load();
  const quiet = () => account.signedIn() && account.syncNow({ quiet: true });
  quiet();
  setInterval(quiet, 10 * 60 * 1000);
  let t = 0;
  const soon = () => {
    if (!account.signedIn()) return;
    if (account.running) { if (!account.applying) account.pending = true; return; }
    clearTimeout(t); t = setTimeout(quiet, 45000);
  };
  bus.on("library", soon); bus.on("annotations", soon);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && Date.now() - account.lastEnd > 30000) quiet(); });
  addEventListener("online", quiet);
}
