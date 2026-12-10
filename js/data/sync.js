// Sync across devices through one encrypted file you choose (the same file format as the
// Android app). The passphrase never leaves the device: a non-extractable key derived from it
// is kept in this browser. Where the browser can keep a handle to the file (Chrome, Edge),
// Aura syncs on open, on close and when you leave a book; elsewhere you move the file by hand.
import { db } from "./db.js";
import { store, bus } from "./store.js";
import { SyncCrypto, SyncMerge, Relocate, WrongPassphrase } from "../core/sync.js";
import { emptyAnnotations } from "../core/memory.js";

const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const canKeepFile = () => "showSaveFilePicker" in window;

export const sync = {
  status: { kind: "off" },
  async cfg() { return (await db.get("kv", "sync")) || { on: false }; },
  async setCfg(c) { await db.put("kv", "sync", c); bus.emit("sync", c); },
  setStatus(s) { this.status = s; bus.emit("sync-status", s); },

  /** The local half of the merge. */
  async snapshot() {
    const books = [];
    for (const e of store.library) {
      const [st, ann] = await Promise.all([store.getState(e.id), store.getAnn(e.id)]);
      books.push({ id: e.id, title: e.title, author: e.author || "", format: e.format, fileName: e.fileName, gutenbergId: e.gutenbergId ?? null, series: e.series ?? null, seriesIndex: e.seriesIndex ?? null,
        finished: !!e.finished, progress: e.progress || 0, blockCount: e.blocks || 0, length: e.length || 0, collections: e.collections || [],
        state: { block: st.block, offset: st.offset, furthest: st.furthest, updated: st.updated || 0, device: st.device || store.device.id, deviceName: st.deviceName || store.device.name },
        annotations: { highlights: ann.highlights, words: ann.words, bookmarks: ann.bookmarks, deleted: ann.deleted } });
    }
    const remote = (await db.get("kv", "syncRemote")) || [];
    const have = new Set(books.map((b) => b.id));
    for (const r of remote) if (!have.has(r.id)) books.push(r);
    return { version: 1, written: Date.now(), device: store.device.id, books, shelves: store.shelves(), deletedBooks: store.stats.deletedBooks || [], shelvesAdded: store.stats.shelvesAdded || {}, shelvesRemoved: store.stats.shelvesRemoved || {} };
  },

  /** Brings the merged payload into this device. */
  async apply(merged) {
    const remoteOnly = [];
    for (const mb of merged.books) {
      const e = store.entry(mb.id);
      if (!e) { remoteOnly.push(mb); continue; }
      const book = await store.getBook(e.id);
      const [st, ann] = await Promise.all([store.getState(e.id), store.getAnn(e.id)]);
      const sameEdition = !mb.blockCount || mb.blockCount === (e.blocks || book?.blocks.length);
      let ma = mb.annotations || emptyAnnotations();
      if (!sameEdition && book) ma = { ...ma, highlights: Relocate.highlights(ma.highlights, mb.blockCount, book), bookmarks: Relocate.bookmarks(ma.bookmarks, mb.blockCount, book) };
      await store.saveAnn(e.id, { ...emptyAnnotations(), ...ma });
      const newer = (mb.state?.updated || 0) > (st.updated || 0) && mb.state.device !== store.device.id;
      const next = { ...st, furthest: Math.max(st.furthest || 0, mb.state?.furthest || 0) };
      if (newer && sameEdition) Object.assign(next, { block: mb.state.block, offset: mb.state.offset, updated: mb.state.updated, device: mb.state.device, deviceName: mb.state.deviceName, handoffFrom: mb.state.deviceName || "another device" });
      await db.put("state", e.id, next);
      await store.putEntry({ ...e, finished: e.finished || mb.finished, collections: [...new Set([...(e.collections || []), ...(mb.collections || [])])], progress: newer ? mb.progress : e.progress });
    }
    await db.put("kv", "syncRemote", remoteOnly);
    for (const id of merged.deletedBooks || []) if (store.entry(id)) await store.removeBook(id);
    store.stats.shelves = merged.shelves; store.stats.shelvesAdded = merged.shelvesAdded; store.stats.shelvesRemoved = merged.shelvesRemoved;
    store.stats.deletedBooks = merged.deletedBooks; store.saveStats();
    bus.emit("library", store.library);
    return { books: merged.books.length, remoteOnly };
  },

  /** Merges with sealed bytes (or nothing) and returns the new sealed bytes. */
  async mergeWith(bytes, key, salt) {
    let remote = { books: [] };
    if (bytes && bytes.length) remote = await SyncCrypto.open(bytes, key);
    const local = await this.snapshot();
    const merged = SyncMerge.merge(local, remote);
    const res = await this.apply(merged);
    merged.written = Date.now(); merged.device = store.device.id;
    const sealed = await SyncCrypto.seal(merged, key, salt);
    return { sealed, res };
  },

  async keyFor(passphrase, salt) { return SyncCrypto.deriveKey(passphrase, salt); },

  /** Create a new sync file (kept handle) with a passphrase. */
  async create(passphrase) {
    const handle = await showSaveFilePicker({ suggestedName: "Aura sync.aurasync", types: [{ description: "Aura sync file", accept: { "application/octet-stream": [".aurasync"] } }] });
    const salt = SyncCrypto.newSalt(); const key = await this.keyFor(passphrase, salt);
    const { sealed } = await this.mergeWith(null, key, salt);
    const w = await handle.createWritable(); await w.write(sealed); await w.close();
    await db.put("kv", "syncHandle", handle); await db.put("kv", "syncKey", key);
    await this.setCfg({ on: true, mode: "file", salt: b64(salt), name: handle.name, last: Date.now() });
    this.setStatus({ kind: "ok", at: Date.now(), books: store.library.length });
  },
  /** Use an existing sync file (kept handle). */
  async useExisting(passphrase) {
    const [handle] = await showOpenFilePicker({ types: [{ description: "Aura sync file", accept: { "application/octet-stream": [".aurasync"] } }] });
    const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
    if (!SyncCrypto.isSyncFile(bytes)) throw new Error("This isn't an Aura sync file.");
    const salt = SyncCrypto.saltOf(bytes); const key = await this.keyFor(passphrase, salt);
    try { await SyncCrypto.open(bytes, key); } catch { throw new WrongPassphrase(); }
    try { await handle.requestPermission?.({ mode: "readwrite" }); } catch { /* asked on write */ }
    await db.put("kv", "syncHandle", handle); await db.put("kv", "syncKey", key);
    await this.setCfg({ on: true, mode: "file", salt: b64(salt), name: handle.name, last: 0 });
    return this.syncNow();
  },
  async syncNow({ quiet = false } = {}) {
    const c = await this.cfg(); if (!c.on || c.mode !== "file") return null;
    const handle = await db.get("kv", "syncHandle"), key = await db.get("kv", "syncKey");
    if (!handle || !key) { this.setStatus({ kind: "failed", message: "Choose your sync file again." }); return null; }
    try {
      if (handle.queryPermission && (await handle.queryPermission({ mode: "readwrite" })) !== "granted") {
        if (quiet) { this.setStatus({ kind: "failed", message: "Allow Aura to use your sync file (Sync now)." }); return null; }
        if ((await handle.requestPermission({ mode: "readwrite" })) !== "granted") throw new Error("Permission to the sync file was refused.");
      }
      this.setStatus({ kind: "syncing" });
      const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
      const { sealed, res } = await this.mergeWith(bytes, key, unb64(c.salt));
      const w = await handle.createWritable(); await w.write(sealed); await w.close();
      await this.setCfg({ ...c, last: Date.now() });
      this.setStatus({ kind: "ok", at: Date.now(), books: res.books, remoteOnly: res.remoteOnly.length });
      return res;
    } catch (e) { console.error(e); this.setStatus({ kind: "failed", message: e instanceof WrongPassphrase ? e.message : e.message || "Sync failed." }); throw e; }
  },

  /** Browsers without file handles: merge an uploaded file and download the result. */
  async mergeUpload(file, passphrase) {
    const bytes = file ? new Uint8Array(await file.arrayBuffer()) : null;
    if (bytes && !SyncCrypto.isSyncFile(bytes)) throw new Error("This isn't an Aura sync file.");
    const salt = bytes ? SyncCrypto.saltOf(bytes) : SyncCrypto.newSalt();
    const key = await this.keyFor(passphrase, salt);
    if (bytes) { try { await SyncCrypto.open(bytes, key); } catch { throw new WrongPassphrase(); } }
    const { sealed, res } = await this.mergeWith(bytes, key, salt);
    await this.setCfg({ on: true, mode: "manual", salt: b64(salt), last: Date.now() });
    this.setStatus({ kind: "ok", at: Date.now(), books: res.books });
    return { blob: new Blob([sealed], { type: "application/octet-stream" }), res };
  },
  async turnOff() { await db.del("kv", "syncHandle"); await db.del("kv", "syncKey"); await this.setCfg({ on: false }); this.setStatus({ kind: "off" }); },
};

// Sync when the app opens, when you leave it, and when you close a book.
export async function autoSync() { try { const c = await sync.cfg(); if (c.on && c.mode === "file") await sync.syncNow({ quiet: true }); } catch { /* status shows it */ } }
