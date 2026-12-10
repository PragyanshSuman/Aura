// Local-first storage and the app's shared state. Everything lives in this browser's
// IndexedDB: the original file, the parsed book, images, annotations and reading state.
// Nothing is sent anywhere.
import { db } from "./db.js";
import { ingest } from "../ingest/ingest.js";
import { IngestError } from "../ingest/assembler.js";
import { bookLength, LayoutKind, QUALITY_GATE } from "../core/model.js";
import { emptyAnnotations, Resurface } from "../core/memory.js";
import { zipStore } from "../ingest/zip.js";
import { serverUrl } from "./server.js";

export const SIZES = [13, 14, 15, 16, 17, 18, 19, 20, 22, 24, 26, 28, 31, 34, 38, 42];

export const DEFAULT_SETTINGS = {
  uiTheme: "dark", preset: "COMFORTABLE", sizeStep: 5, theme: "PAPER", followSystemDark: true, font: "SERIF", weight: 400,
  lineHeight: 1.5, margins: 1, justify: true, hyphenate: true, spacedParagraphs: false, letterSpacing: 0, wordSpacing: 0,
  columns: 0, focusMode: false, bionic: false, spoilerDial: "STRICT", edgeTaps: true, volumeKeys: false, reduceMotion: false,
  haptics: true, shakeToUndo: true, recapAfterDays: 3, perfHud: false, coachDone: false, hintsShown: [], ttsRate: 1, ttsVoice: "",
  pageTurn: "CURL", docFlip: true, docPaper: "A4", docLandscape: false, paperTexture: true, pageSound: true, soundVolume: 0.55,
  librarySort: "RECENT", libraryRoom: false, roomLight: "AUTO", roomSound: true, roomWeather: "CLEAR", name: "",
  dailyGoal: 20, focusMinutes: 25, ambient: "RAIN", ambientVolume: 0.5, dockNotes: false,
};

/** Reading presets, exactly as the app defines them. */
export function withPreset(s, p) {
  switch (p) {
    case "COMFORTABLE": return { ...s, preset: p, font: "SERIF", weight: 400, lineHeight: 1.5, justify: true, hyphenate: true, spacedParagraphs: false, letterSpacing: 0, wordSpacing: 0, focusMode: false, theme: s.theme === "CREAM" || s.theme === "CONTRAST" ? "PAPER" : s.theme };
    case "DYSLEXIA": return { ...s, preset: p, font: "SANS", weight: 500, lineHeight: 1.75, justify: false, hyphenate: false, spacedParagraphs: true, letterSpacing: 0.05, wordSpacing: 0.18, focusMode: false, theme: "CREAM", sizeStep: Math.max(s.sizeStep, 6) };
    case "LOW_VISION": return { ...s, preset: p, font: "SANS", weight: 500, lineHeight: 1.45, justify: false, hyphenate: false, spacedParagraphs: true, letterSpacing: 0.02, wordSpacing: 0.05, focusMode: false, theme: "CONTRAST", sizeStep: Math.max(s.sizeStep, 11), columns: 1 };
    case "FOCUS": return { ...withPreset(s, "COMFORTABLE"), preset: p, focusMode: true };
    default: return { ...s, preset: "CUSTOM" };
  }
}

export const DEFAULT_ROOM = {
  slots: {}, caseSpots: {}, names: {}, drawers: ["Documents"], wings: ["Main hall"], wing: 0, dusted: {}, recall: {},
};
export const WING_NAMES = ["Main hall", "East wing", "West wing", "North gallery", "The tower", "Garden room", "Long room", "Crypt"];
export const MAX_DRAWERS = 24;
const PARSER = 3;

const listeners = new Map();
export const bus = {
  on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(fn); return () => listeners.get(ev).delete(fn); },
  emit(ev, data) { for (const fn of listeners.get(ev) || []) try { fn(data); } catch (e) { console.error(e); } },
};

const todayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const store = {
  settings: { ...DEFAULT_SETTINGS },
  stats: { readingSeconds: {}, charsRead: {}, sessions: [], shelves: [], shelvesAdded: {}, shelvesRemoved: {}, lastResurfaceDay: null, resurfaceBook: null, resurfaceHighlight: null, deletedBooks: [] },
  room: { ...DEFAULT_ROOM },
  library: [],
  device: { id: "", name: "" },
  bookCache: new Map(),
  urlCache: new Map(),

  async load() {
    const [s, st, room, entries, dev] = await Promise.all([db.get("kv", "settings"), db.get("kv", "stats"), db.get("kv", "room"), db.all("entries"), db.get("kv", "device")]);
    this.settings = { ...DEFAULT_SETTINGS, ...(s || {}) };
    this.stats = { ...this.stats, ...(st || {}) };
    this.room = { ...DEFAULT_ROOM, ...(room || {}) };
    this.library = entries || [];
    this.device = dev || { id: crypto.randomUUID(), name: deviceName() };
    if (!dev) await db.put("kv", "device", this.device);
    try { await navigator.storage?.persist?.(); } catch { /* best effort */ }
  },

  // ---- settings, stats, room --------------------------------------------------------------
  updateSettings(fn) {
    const next = typeof fn === "function" ? fn(this.settings) : { ...this.settings, ...fn };
    this.settings = next; db.put("kv", "settings", next); bus.emit("settings", next);
  },
  saveStats() { db.put("kv", "stats", this.stats); bus.emit("stats", this.stats); },
  updateRoom(fn) { this.room = typeof fn === "function" ? fn(this.room) : { ...this.room, ...fn }; db.put("kv", "room", this.room); bus.emit("room", this.room); },

  addReadingSeconds(sec) {
    if (sec <= 0) return;
    const k = todayKey();
    this.stats.readingSeconds = { ...this.stats.readingSeconds, [k]: (this.stats.readingSeconds[k] || 0) + Math.round(sec) };
    this.saveStats();
  },
  /** Characters read forward today (for pace: words per minute and time left). */
  addCharsRead(n) {
    if (!(n > 0)) return;
    const k = todayKey();
    this.stats.charsRead = { ...(this.stats.charsRead || {}), [k]: ((this.stats.charsRead || {})[k] || 0) + Math.round(n) };
    this.saveStats();
  },
  /** Your reading pace over the last 30 days, in words per minute (null until there's enough to say). */
  pace() {
    let chars = 0, sec = 0; const d = new Date();
    for (let i = 0; i < 30; i++) { const k = todayKey(d); const c = (this.stats.charsRead || {})[k] || 0; if (c) { chars += c; sec += this.stats.readingSeconds[k] || 0; } d.setDate(d.getDate() - 1); }
    if (sec < 300 || chars < 3000) return null;
    return Math.max(80, Math.min(900, Math.round(chars / 5.7 / (sec / 60))));
  },
  /** Minutes it would take you to read `chars` characters. */
  minutesFor(chars) { return Math.max(0, Math.round(chars / 5.7 / (this.pace() || 238))); },
  todayMinutes() { return Math.round((this.stats.readingSeconds[todayKey()] || 0) / 60); },
  addSession(s) { this.stats.sessions = [...(this.stats.sessions || []), s].slice(-200); this.saveStats(); },
  /** Minutes per day for the past `days` days (oldest first). */
  history(days = 365) {
    const out = []; const d = new Date(); d.setDate(d.getDate() - days + 1);
    for (let i = 0; i < days; i++) { const k = todayKey(d); out.push({ day: new Date(d), key: k, minutes: Math.round((this.stats.readingSeconds[k] || 0) / 60) }); d.setDate(d.getDate() + 1); }
    return out;
  },
  bestStreak() {
    const keys = Object.keys(this.stats.readingSeconds).filter((k) => this.stats.readingSeconds[k] >= 60).sort();
    let best = 0, run = 0, prev = null;
    for (const k of keys) { const t = new Date(k + "T12:00:00").getTime(); run = prev != null && Math.round((t - prev) / 864e5) === 1 ? run + 1 : 1; best = Math.max(best, run); prev = t; }
    return best;
  },
  /** Minutes per day for the last 7 days, oldest first. */
  week() {
    const out = [];
    for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); out.push({ day: d, key: todayKey(d), minutes: Math.round((this.stats.readingSeconds[todayKey(d)] || 0) / 60) }); }
    return out;
  },
  streak() {
    let n = 0; const d = new Date();
    if (!(this.stats.readingSeconds[todayKey(d)] >= 60)) d.setDate(d.getDate() - 1);
    while ((this.stats.readingSeconds[todayKey(d)] || 0) >= 60) { n++; d.setDate(d.getDate() - 1); }
    return n;
  },

  // ---- library ------------------------------------------------------------------------------
  entry(id) { return this.library.find((e) => e.id === id); },
  async putEntry(e) { const i = this.library.findIndex((x) => x.id === e.id); if (i >= 0) this.library[i] = e; else this.library.push(e); await db.put("entries", e.id, e); bus.emit("library", this.library); },
  async updateEntry(id, patch) { const e = this.entry(id); if (!e) return; await this.putEntry({ ...e, ...(typeof patch === "function" ? patch(e) : patch) }); },
  visibleLibrary() { return this.library.filter((e) => !e.secret); },

  /** Imports one file. Returns { entry, alreadyHad } or throws IngestError. */
  async importBytes(bytes, fileName, extra = {}, onProgress) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const result = await ingest(u8, fileName, onProgress);
    const { book } = result;
    const had = this.entry(book.id);
    if (had && had.parser >= PARSER) { if (extra.drawer || extra.groupId || extra.gutenbergId) await this.updateEntry(book.id, extra); return { entry: this.entry(book.id), alreadyHad: true }; }
    const resEntries = Object.entries(result.resources || {}).map(([k, v]) => [`${book.id}/${k}`, new Blob([v], { type: mimeOf(k) })]);
    await db.putMany("res", resEntries);
    await db.put("books", book.id, book);
    await db.put("files", book.id, new Blob([u8], { type: "application/octet-stream" }));
    if (result.original) await db.put("orig", book.id, result.original);
    const entry = {
      id: book.id, title: book.meta.title || fileName, author: book.meta.author || "", format: book.format, layout: book.layout,
      addedAt: Date.now(), lastOpened: 0, progress: 0, finished: false, series: book.meta.series || null, seriesIndex: book.meta.seriesIndex ?? null,
      hasCover: !!book.meta.cover, cover: book.meta.cover || null, quality: book.quality ?? 1, aiOptOut: !!book.meta.aiOptOut, fileName,
      language: book.meta.language || null, gutenbergId: null, collections: [], blocks: book.blocks.length, length: bookLength(book), parser: PARSER,
      drawer: null, groupId: null, secret: false, description: book.meta.description || "", publisher: book.meta.publisher || "",
      ...(had ? { addedAt: had.addedAt, collections: had.collections, lastOpened: had.lastOpened, progress: had.progress, finished: had.finished, drawer: had.drawer, secret: had.secret } : {}),
      ...extra,
    };
    this.bookCache.set(book.id, book);
    this.stats.deletedBooks = (this.stats.deletedBooks || []).filter((x) => x !== book.id);
    await this.putEntry(entry);
    return { entry, alreadyHad: !!had };
  },

  async importFiles(files, extra = {}, onEach) {
    const out = [];
    for (const f of files) {
      try {
        onEach?.({ name: f.name, phase: "start" });
        const r = await this.importBytes(new Uint8Array(await f.arrayBuffer()), f.name, extra, (p) => onEach?.({ name: f.name, phase: "progress", p }));
        out.push({ ok: true, ...r, name: f.name });
      } catch (e) {
        console.error(e);
        out.push({ ok: false, name: f.name, message: e instanceof IngestError ? e.message : (e?.message || "Couldn't open this file.") });
      }
    }
    return out;
  },

  async getBook(id) {
    if (this.bookCache.has(id)) return this.bookCache.get(id);
    const b = await db.get("books", id);
    if (b) { this.bookCache.set(id, b); if (this.bookCache.size > 4) this.bookCache.delete(this.bookCache.keys().next().value); }
    return b;
  },
  async getFile(id) { return db.get("files", id); },
  async getOriginal(id) { return db.get("orig", id); },
  async resourceUrl(id, path) {
    const key = `${id}/${path}`;
    if (this.urlCache.has(key)) return this.urlCache.get(key);
    const blob = await db.get("res", key);
    const url = blob ? URL.createObjectURL(blob) : null;
    this.urlCache.set(key, url);
    return url;
  },
  async coverUrl(e) { return e.cover ? this.resourceUrl(e.id, e.cover) : null; },

  async getAnn(id) { return { ...emptyAnnotations(), ...((await db.get("ann", id)) || {}) }; },
  async saveAnn(id, a) { await db.put("ann", id, a); bus.emit("annotations", { id, a }); },
  async getState(id) { return { block: 0, offset: 0, furthest: 0, lastOpened: 0, originalLayout: null, originalPage: 0, device: "", deviceName: "", handoffFrom: null, updated: 0, ...((await db.get("state", id)) || {}) }; },
  async saveState(id, s, length) {
    const st = { ...s, updated: Date.now(), device: this.device.id, deviceName: this.device.name };
    await db.put("state", id, st);
    const e = this.entry(id);
    if (e && length) {
      const book = this.bookCache.get(id);
      const pos = book ? (book.blocks[st.block]?.start ?? 0) + st.offset : 0;
      const progress = Math.min(1, pos / Math.max(1, length));
      await this.putEntry({ ...e, progress, lastOpened: Date.now(), finished: e.finished || progress > 0.985 });
    }
  },

  async removeBook(id) {
    await Promise.all([db.del("entries", id), db.del("books", id), db.del("files", id), db.del("orig", id), db.del("ann", id), db.del("state", id), db.delPrefix("res", id + "/")]);
    this.library = this.library.filter((e) => e.id !== id); this.bookCache.delete(id);
    this.stats.deletedBooks = [...new Set([...(this.stats.deletedBooks || []), id])]; this.saveStats();
    bus.emit("library", this.library);
  },

  // ---- shelves ------------------------------------------------------------------------------
  shelves() { return this.stats.shelves || []; },
  addShelf(name) {
    name = name.trim(); if (!name || this.shelves().includes(name)) return;
    this.stats.shelves = [...this.shelves(), name]; this.stats.shelvesAdded = { ...this.stats.shelvesAdded, [name]: Date.now() }; this.saveStats();
  },
  async renameShelf(from, to) {
    to = to.trim(); if (!to || from === to) return;
    this.stats.shelves = this.shelves().map((s) => (s === from ? to : s));
    this.stats.shelvesRemoved = { ...this.stats.shelvesRemoved, [from]: Date.now() }; this.stats.shelvesAdded = { ...this.stats.shelvesAdded, [to]: Date.now() };
    this.saveStats();
    for (const e of this.library.filter((x) => x.collections.includes(from))) await this.putEntry({ ...e, collections: e.collections.map((c) => (c === from ? to : c)) });
  },
  async removeShelf(name) {
    this.stats.shelves = this.shelves().filter((s) => s !== name); this.stats.shelvesRemoved = { ...this.stats.shelvesRemoved, [name]: Date.now() }; this.saveStats();
    for (const e of this.library.filter((x) => x.collections.includes(name))) await this.putEntry({ ...e, collections: e.collections.filter((c) => c !== name) });
  },
  async toggleShelf(id, name) {
    const e = this.entry(id); if (!e) return;
    if (!this.shelves().includes(name)) this.addShelf(name);
    await this.putEntry({ ...e, collections: e.collections.includes(name) ? e.collections.filter((c) => c !== name) : [...e.collections, name] });
  },

  // ---- resurfacing: one highlight a day, on an expanding schedule ----------------------------
  async resurfaced() {
    const day = todayKey();
    if (this.stats.lastResurfaceDay === day && this.stats.resurfaceBook) {
      const a = await this.getAnn(this.stats.resurfaceBook); const h = a.highlights.find((x) => x.id === this.stats.resurfaceHighlight);
      const e = this.entry(this.stats.resurfaceBook);
      return h && e && !e.secret ? { entry: e, highlight: h } : null;
    }
    const all = [];
    for (const e of this.library) { if (e.secret) continue; const a = await this.getAnn(e.id); for (const h of a.highlights) all.push({ entry: e, highlight: h }); }
    const pick = Resurface.pick(all, Date.now());
    if (!pick) return null;
    const a = await this.getAnn(pick.entry.id);
    a.highlights = a.highlights.map((h) => (h.id === pick.highlight.id ? { ...h, lastResurfaced: Date.now(), resurfaceCount: (h.resurfaceCount || 0) + 1 } : h));
    await this.saveAnn(pick.entry.id, a);
    Object.assign(this.stats, { lastResurfaceDay: day, resurfaceBook: pick.entry.id, resurfaceHighlight: pick.highlight.id }); this.saveStats();
    return pick;
  },

  // ---- Project Gutenberg ----------------------------------------------------------------------
  async downloadGutenberg(id, title, onProgress) {
    const urls = [serverUrl(`proxy/gutenberg/${id}`), `https://www.gutenberg.org/cache/epub/${id}/pg${id}-images.epub`, `https://www.gutenberg.org/ebooks/${id}.epub3.images`];
    let lastErr = null;
    for (const u of urls) {
      try {
        const r = await fetch(u);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const type = r.headers.get("content-type") || "";
        if (type.includes("text/html")) throw new Error("not an EPUB");
        const bytes = await readWithProgress(r, onProgress);
        return await this.importBytes(bytes, `${title || "gutenberg-" + id}.epub`, { gutenbergId: id });
      } catch (e) { lastErr = e; }
    }
    const err = new Error(`Your browser couldn't download this book directly (Project Gutenberg doesn't allow downloads from other websites). Open Aura from its own server (or Aura on the web), or download the EPUB from gutenberg.org/ebooks/${id} and drop it here.`);
    err.cause = lastErr; err.gutenbergId = id;
    throw err;
  },

  // ---- everything ---------------------------------------------------------------------------
  async exportAll() {
    const files = [];
    const meta = { exported: new Date().toISOString(), app: "Aura (web)", settings: this.settings, stats: this.stats, room: this.room, library: this.library };
    files.push(["aura-library.json", JSON.stringify(meta, null, 2)]);
    for (const e of this.library) {
      const [ann, st, file] = await Promise.all([this.getAnn(e.id), this.getState(e.id), this.getFile(e.id)]);
      files.push([`books/${safeName(e.title)}-${e.id}/annotations.json`, JSON.stringify({ annotations: ann, state: st }, null, 2)]);
      if (file) files.push([`books/${safeName(e.title)}-${e.id}/${e.fileName.split("/").pop()}`, new Uint8Array(await file.arrayBuffer())]);
    }
    return zipStore(files.map(([name, data]) => ({ name, data: typeof data === "string" ? new TextEncoder().encode(data) : data })));
  },
  async deleteAll() {
    await db.clearAll();
    for (const u of this.urlCache.values()) if (u) URL.revokeObjectURL(u);
    this.urlCache.clear(); this.bookCache.clear(); this.library = [];
    this.settings = { ...DEFAULT_SETTINGS }; this.room = { ...DEFAULT_ROOM };
    this.stats = { readingSeconds: {}, charsRead: {}, sessions: [], shelves: [], shelvesAdded: {}, shelvesRemoved: {}, deletedBooks: [] };
    bus.emit("library", this.library); bus.emit("settings", this.settings);
  },

  /** Whether the book should open in Original layout by default (the quality gate). */
  prefersOriginal(e, st) { return st?.originalLayout ?? (e.layout === LayoutKind.FIXED || (e.quality ?? 1) < QUALITY_GATE); },
};

async function readWithProgress(r, onProgress) {
  const total = +r.headers.get("content-length") || 0;
  if (!r.body || !onProgress) return new Uint8Array(await r.arrayBuffer());
  const reader = r.body.getReader(); const chunks = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; onProgress(total ? got / total : -1); }
  const out = new Uint8Array(got); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

export function mimeOf(path) {
  const ext = path.toLowerCase().split(".").pop();
  return ({ jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", css: "text/css", ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2", xhtml: "application/xhtml+xml", html: "text/html" })[ext] || "application/octet-stream";
}
const safeName = (s) => s.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 60).replace(/\s+/g, "-") || "book";

function deviceName() {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "this device";
  const br = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "browser";
  return `${br} on ${os}`;
}
export { todayKey };
