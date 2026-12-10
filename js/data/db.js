// IndexedDB: everything Aura keeps lives in this browser, in one database.
//   kv      settings, stats, room layout, identity, sync and group handles
//   entries library entries (one per book)
//   books   the parsed book (semantic model)
//   files   the original file, as imported
//   res     images and other resources, keyed "bookId/path"
//   orig    Original-layout material (EPUB chapters and styles)
//   ann     highlights, words, bookmarks
//   state   reading position per book
const NAME = "aura", VERSION = 1;
const STORES = ["kv", "entries", "books", "files", "res", "orig", "ann", "state"];
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, VERSION);
    req.onupgradeneeded = () => { const db = req.result; for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("Aura is open in another tab that needs closing first."));
  });
  return dbp;
}

const wrap = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

export const db = {
  async get(store, key) { const d = await open(); return wrap(d.transaction(store).objectStore(store).get(key)); },
  async put(store, key, value) { const d = await open(); const tx = d.transaction(store, "readwrite"); tx.objectStore(store).put(value, key); return done(tx); },
  async del(store, key) { const d = await open(); const tx = d.transaction(store, "readwrite"); tx.objectStore(store).delete(key); return done(tx); },
  async all(store) { const d = await open(); return wrap(d.transaction(store).objectStore(store).getAll()); },
  async keys(store) { const d = await open(); return wrap(d.transaction(store).objectStore(store).getAllKeys()); },
  /** Deletes every key in a store that starts with prefix. */
  async delPrefix(store, prefix) {
    const d = await open(); const tx = d.transaction(store, "readwrite"); const os = tx.objectStore(store);
    const range = IDBKeyRange.bound(prefix, prefix + "￿");
    os.delete(range); return done(tx);
  },
  async putMany(store, entries) {
    const d = await open(); const tx = d.transaction(store, "readwrite"); const os = tx.objectStore(store);
    for (const [k, v] of entries) os.put(v, k);
    return done(tx);
  },
  async clearAll() { const d = await open(); const tx = d.transaction(STORES, "readwrite"); for (const s of STORES) tx.objectStore(s).clear(); return done(tx); },
  async estimate() { try { return await navigator.storage.estimate(); } catch { return null; } },
};
const done = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error("Storage was interrupted.")); });
