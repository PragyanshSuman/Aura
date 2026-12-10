// Encrypted sync through one file you choose. Merging is order-independent and never loses
// work: reading position — most recent wins; furthest-read point — the maximum; highlights,
// bookmarks, words — union, newest edit wins, deletions remembered. The file is sealed with
// AES-256-GCM; the key comes from a passphrase via PBKDF2-SHA256 (150 000 rounds).
// Layout: "AURASYNC1" | salt (16) | iv (12) | ciphertext+tag — the same as the Android app.
import { BookSearch } from "./index.js";
import { bookLength } from "./model.js";

const MAGIC = new TextEncoder().encode("AURASYNC1");
const SALT = 16, IV = 12;

export const SyncMerge = {
  merge(a, b) {
    const deleted = new Set([...(a.deletedBooks || []), ...(b.deletedBooks || [])]);
    const byId = new Map();
    for (const bk of [...(a.books || []), ...(b.books || [])]) {
      if (deleted.has(bk.id)) continue;
      byId.set(bk.id, byId.has(bk.id) ? this.mergeBook(byId.get(bk.id), bk) : bk);
    }
    return {
      version: 1, written: Math.max(a.written || 0, b.written || 0), device: a.device, books: [...byId.values()],
      shelves: this.shelves(a, b), deletedBooks: [...deleted],
      shelvesAdded: latest(a.shelvesAdded, b.shelvesAdded), shelvesRemoved: latest(a.shelvesRemoved, b.shelvesRemoved),
    };
  },
  shelves(a, b) {
    const added = latest(a.shelvesAdded, b.shelvesAdded), removed = latest(a.shelvesRemoved, b.shelvesRemoved);
    return [...new Set([...(a.shelves || []), ...(b.shelves || []), ...Object.keys(added)])].filter((n) => (removed[n] ?? -Infinity) < (added[n] ?? 0));
  },
  mergeBook(a, b) {
    const newer = (b.state?.updated || 0) > (a.state?.updated || 0) ? b : a;
    return { ...newer, finished: !!(a.finished || b.finished), progress: newer.progress,
      collections: [...new Set([...(a.collections || []), ...(b.collections || [])])],
      state: { ...newer.state, furthest: Math.max(a.state?.furthest || 0, b.state?.furthest || 0) },
      annotations: this.mergeAnnotations(a.annotations || {}, b.annotations || {}) };
  },
  mergeAnnotations(a, b) {
    const deleted = new Set([...(a.deleted || []), ...(b.deleted || [])]);
    const union = (x = [], y = [], key, stamp) => {
      const m = new Map();
      for (const item of [...x, ...y]) {
        const k = key(item);
        if (deleted.has(k)) continue;
        const cur = m.get(k);
        if (!cur || stamp(item) > stamp(cur)) m.set(k, item);
      }
      return [...m.values()];
    };
    return {
      highlights: union(a.highlights, b.highlights, (h) => h.id, (h) => h.updated || h.created),
      words: union(a.words, b.words, (w) => `w:${w.created}:${w.word}`, (w) => w.created),
      bookmarks: union(a.bookmarks, b.bookmarks, (m) => m.id, (m) => m.created),
      deleted: [...deleted],
    };
  },
};
function latest(x = {}, y = {}) { const out = {}; for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) out[k] = Math.max(x[k] ?? -Infinity, y[k] ?? -Infinity); return out; }

export class WrongPassphrase extends Error { constructor() { super("The passphrase doesn't match this sync file."); } }
export class NotASyncFile extends Error { constructor() { super("This isn't an Aura sync file."); } }

export const SyncCrypto = {
  newSalt: () => crypto.getRandomValues(new Uint8Array(SALT)),
  async deriveKey(passphrase, salt) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 150000 }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  },
  isSyncFile(bytes) { return bytes.length > MAGIC.length + SALT + IV && MAGIC.every((b, i) => bytes[i] === b); },
  saltOf(bytes) { if (!this.isSyncFile(bytes)) throw new NotASyncFile(); return bytes.slice(MAGIC.length, MAGIC.length + SALT); },
  async seal(payload, key, salt) {
    const iv = crypto.getRandomValues(new Uint8Array(IV));
    const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: MAGIC }, key, new TextEncoder().encode(JSON.stringify(payload))));
    const out = new Uint8Array(MAGIC.length + SALT + IV + body.length);
    out.set(MAGIC, 0); out.set(salt, MAGIC.length); out.set(iv, MAGIC.length + SALT); out.set(body, MAGIC.length + SALT + IV);
    return out;
  },
  async open(bytes, key) {
    if (!this.isSyncFile(bytes)) throw new NotASyncFile();
    const iv = bytes.slice(MAGIC.length + SALT, MAGIC.length + SALT + IV);
    const body = bytes.slice(MAGIC.length + SALT + IV);
    let plain;
    try { plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: MAGIC }, key, body); } catch { throw new WrongPassphrase(); }
    return JSON.parse(new TextDecoder().decode(plain));
  },
};

/** Re-anchors annotations by their text when two devices hold different editions of a book. */
export const Relocate = {
  highlights(list, fromBlocks, book) {
    const search = new BookSearch(book);
    const len = bookLength(book);
    return list.map((h) => {
      const b = book.blocks[h.block];
      if (b && h.end <= b.text.length && b.text.slice(h.start, h.end) === h.text) return h;
      const wanted = (len * h.block) / Math.max(1, fromBlocks);
      const probe = h.text.slice(0, 160);
      const hits = search.search(probe, 50).filter((x) => x.end - x.start === probe.length);
      if (!hits.length) return null;
      const best = hits.reduce((p, c) => (Math.abs(c.pos - wanted) < Math.abs(p.pos - wanted) ? c : p));
      const blk = book.blocks[best.block];
      if (best.start + h.text.length > blk.text.length || blk.text.slice(best.start, best.start + h.text.length) !== h.text) return null;
      return { ...h, block: best.block, start: best.start, end: best.start + h.text.length };
    }).filter(Boolean);
  },
  bookmarks(list, fromBlocks, book) {
    const search = new BookSearch(book);
    const len = bookLength(book);
    return list.map((bm) => {
      const probe = (bm.snippet || "").slice(0, 60).trim();
      const b = book.blocks[bm.block];
      if (b && (!probe || b.text.slice(bm.offset).trimStart().startsWith(probe))) return bm;
      const wanted = (len * bm.block) / Math.max(1, fromBlocks);
      const hits = search.search(probe, 50);
      if (!hits.length) return null;
      const best = hits.reduce((p, c) => (Math.abs(c.pos - wanted) < Math.abs(p.pos - wanted) ? c : p));
      return { ...bm, block: best.block, offset: best.start };
    }).filter(Boolean);
  },
};
