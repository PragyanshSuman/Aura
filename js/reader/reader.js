// The reader: the page, turning it, touching the words, and everything layered over it.
import { store, bus } from "../data/store.js";
import { Desk } from "./desk.js";
import { h, clear, icon, iconBtn, toast, haptic, closeTop, fmt } from "../ui/dom.js";
import { blockAt, bookLength, sectionAt, LayoutKind } from "../core/model.js";
import { BookIndex, TEXT_KINDS, EntityKind } from "../core/index.js";
import { StoryCompanion } from "../core/companion.js";
import { uid } from "../core/memory.js";
import { Pager } from "./paginator.js";
import { Turn } from "./curl.js";
import { pageSound } from "./sound.js";
import { ReadAloud } from "./speech.js";
import { caretAt, pointToPos, rangeIn } from "./render.js";
import * as panels from "./panels.js";

const COACH = [
  ["Tap anywhere", "Shows the reading menu. Tap again to hide it."],
  ["Swipe to turn the page", "The page follows your finger. Edge taps, arrow keys and the wheel work too."],
  ["Select, then pick a colour", "Drag across words to highlight them. Undo is always one tap away."],
  ["Long-press a sentence", "Opens notes, copy, explain, translate and define. With a mouse, select and use the menu."],
  ["Pinch", "Changes the type size, keeping your line in place. Ctrl + wheel or + and − work too."],
  ["Tap with two fingers", "Undoes the last thing you did. Ctrl+Z, too."],
  ["Tap a character's name", "Recalls who they are — only from pages you've read."],
];
const DAY = 86400000;
let paperTex = null;

function paperTexture() {
  if (paperTex) return paperTex;
  const c = document.createElement("canvas"); c.width = c.height = 256; const g = c.getContext("2d");
  const img = g.createImageData(256, 256), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const n = Math.random(); const v = n < 0.5 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = Math.floor(Math.abs(n - 0.5) * 22); }
  g.putImageData(img, 0, 0);
  // Fibres.
  for (let k = 0; k < 140; k++) { g.strokeStyle = `rgba(${Math.random() < 0.5 ? "90,70,40" : "255,255,255"},${0.03 + Math.random() * 0.05})`; g.lineWidth = 0.6; g.beginPath(); const x = Math.random() * 256, y = Math.random() * 256, a = Math.random() * 6.28, l = 4 + Math.random() * 16; g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + 2, y + Math.sin(a) * l * 0.5 - 2, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
  paperTex = `url(${c.toDataURL()})`;
  return paperTex;
}

export async function openReader(app, id, opts = {}) {
  const t0 = performance.now();
  const entry = store.entry(id);
  clear(app); app.className = "";
  if (!entry) { app.append(h("div.boot", h("div.boot-mark", "Aura"), h("p.boot-line", "This book isn't in your library."), h("a.btn.primary", { href: "#/library", text: "Back to library", style: { marginTop: "16px" } }))); return () => {}; }
  if (entry.secret) {
    const { secretRoom } = await import("../room/secret.js");
    if (!secretRoom.unlocked && !(await secretRoom.unlock())) { location.hash = "#/room"; return () => {}; }
  }
  app.append(h("div.boot", h("div.boot-mark", "Aura"), h("p.boot-line", `Opening “${entry.title}”…`)));
  const [book, st, ann] = await Promise.all([store.getBook(id), store.getState(id), store.getAnn(id)]);
  if (!book) { clear(app).append(h("div.boot", h("div.boot-mark", "Aura"), h("p.boot-line", "This book's pages are missing. Remove it and import it again."))); return () => {}; }
  const r = new Reader(app, entry, book, st, ann, opts, t0);
  await r.mount();
  return () => r.close();
}

export class Reader {
  constructor(app, entry, book, st, ann, opts, t0) {
    Object.assign(this, { app, entry, book, st, ann, opts, t0 });
    this.len = bookLength(book);
    this.s = store.settings;
    this.doc = !!entry.drawer;
    this.furthest = st.furthest || 0;
    this.undoStack = []; this.history = []; this.lastColor = "YELLOW";
    this.search = { q: "", hits: [], cursor: -1 }; this.flash = null; this.ttsWord = null;
    this.speech = new ReadAloud();
    this.coachStep = this.s.coachDone ? null : 0;
    this.offs = []; this.timers = new Set();
    this.perf = { open: 0, turns: [], index: 0, search: 0 };
    this.lastInteraction = Date.now();
  }

  get gate() { return { furthest: this.furthest, dial: this.s.spoilerDial, bookLength: this.len }; }
  get aiDisabled() { return !!this.book.meta.aiOptOut; }
  posOf(p) { return (this.book.blocks[p.block]?.start ?? 0) + p.offset; }
  toPos(g) { const b = blockAt(this.book, g); return { block: b, offset: Math.max(0, Math.min(this.book.blocks[b].text.length, g - this.book.blocks[b].start)) }; }

  // ---- building the page -------------------------------------------------------------------------
  async mount() {
    const app = this.app;
    clear(app);
    const root = this.root = h("div.reader-root", { tabindex: "-1" });
    root.style.setProperty("--paper-tex", paperTexture());
    root.style.setProperty("--safe-t", "env(safe-area-inset-top, 0px)"); root.style.setProperty("--safe-b", "env(safe-area-inset-bottom, 0px)");
    if (!window.Highlight || !CSS.highlights) root.classList.add("no-highlight-api");
    this.frame = h("div.book-frame", h("div.doc-stack", h("i", { style: { transform: "translate(5px,6px) rotate(.6deg)" } }), h("i", { style: { transform: "translate(-4px,4px) rotate(-.5deg)" } })),
      h("div.page-edges.l", h("i")), h("div.page-edges.r", h("i")), this.runHead = h("div.run-head"),
      h("div.viewport", this.flowEl = h("div.flow", { role: "document", "aria-label": this.book.meta.title })),
      this.folio = h("div.folio", h("span"), h("span")),
      this.ribbon = h("button.ribbon", { "aria-label": "Bookmark this page", title: "Bookmark this page (B)", onclick: (e) => { e.stopPropagation(); this.toggleBookmark(); } }, h("i")));
    this.stage = h("div.stage", this.frame);
    root.append(this.stage);
    this.buildReach();
    this.overlay = h("div", { style: { display: "contents" } });
    root.append(this.overlay);
    app.append(root);
    this.applyTheme();

    this.pager = new Pager(root, this.frame, this.book, (path) => store.resourceUrl(this.entry.id, path));
    this.pager.onCounts = () => this.updateFolio();
    this.pager.onReflow = () => { const p = this.pos; this.pager.setScreen(this.pager.screenOf(p)); this.afterMove(false); };
    this.configure();
    // Where to start: a link from elsewhere, or where you stopped.
    let start = { block: this.st.block || 0, offset: this.st.offset || 0 };
    if (this.opts.at != null && !isNaN(this.opts.at)) start = { block: Math.max(0, Math.min(this.book.blocks.length - 1, this.opts.at)), offset: 0 };
    if (start.block >= this.book.blocks.length) start = { block: 0, offset: 0 };
    this.pager.show(start);
    this.pos = start;
    this.afterMove(false);
    this.perf.open = Math.round(performance.now() - this.t0);
    if (this.s.perfHud) this.hud = h("div.perf-hud"), root.append(this.hud), this.updateHud();
    requestAnimationFrame(() => this.pager.measureAll());

    this.bindInput();
    this.desk = new Desk(this);
    window.__auraReader = this;
    root.focus({ preventScroll: true });
    await store.updateEntry(this.entry.id, { lastOpened: Date.now() });

    // Original layout when the converted text can't be trusted (or you asked for it).
    if (store.prefersOriginal(this.entry, this.st) && this.entry.layout === LayoutKind.FIXED || (this.st.originalLayout === true)) this.showOriginal(true);
    else if (store.prefersOriginal(this.entry, this.st)) toast(`Layout confidence is ${Math.round(this.entry.quality * 100)}%. The original layout may read better.`, { action: "Show original", onAction: () => this.showOriginal(true), ms: 7000 });

    const gap = this.st.lastOpened ? (Date.now() - this.st.lastOpened) / DAY : 0;
    if (this.st.handoffFrom) { toast(`Continuing from ${this.st.handoffFrom}.`); this.st.handoffFrom = null; this.saveSoon(); }
    this.indexSoon(gap);
    if (this.coachStep != null) this.renderCoach();
    this.every(30000, () => { if (document.visibilityState === "visible" && Date.now() - this.lastInteraction < 300000 && !this.original) store.addReadingSeconds(30); });
    this.offs.push(bus.on("settings", (s) => this.onSettings(s)));
    const mq = matchMedia("(prefers-color-scheme: dark)"); const onMq = () => this.applyTheme(); mq.addEventListener("change", onMq); this.offs.push(() => mq.removeEventListener("change", onMq));
  }

  every(ms, fn) { const t = setInterval(fn, ms); this.timers.add(t); }
  later(ms, fn) { const t = setTimeout(() => { this.timers.delete(t); fn(); }, ms); this.timers.add(t); return t; }

  effectiveTheme() {
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    return this.s.followSystemDark && dark && !["NIGHT", "BLACK", "CONTRAST"].includes(this.s.theme) ? "NIGHT" : this.s.theme;
  }
  applyTheme() {
    const t = this.effectiveTheme();
    this.root.dataset.theme = t;
    this.root.classList.toggle("textured", !!this.s.paperTexture && !["BLACK", "CONTRAST"].includes(t));
    this.root.classList.toggle("depth", !!this.s.paperTexture);
    this.root.classList.toggle("doc", this.doc);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", getComputedStyle(this.root).getPropertyValue("--desk").trim() || "#000");
  }

  configure() {
    const sr = this.stage.getBoundingClientRect();
    this.geo = this.pager.configure(this.s, { doc: this.doc, stageW: sr.width, stageH: sr.height });
    this.flowEl.classList.toggle("focus", !!this.s.focusMode);
    this.paintStack(false);
  }

  onSettings(s) {
    const old = this.s; this.s = s;
    this.applyTheme();
    const layoutKeys = ["sizeStep", "lineHeight", "weight", "letterSpacing", "wordSpacing", "justify", "hyphenate", "font", "margins", "columns", "spacedParagraphs", "bionic", "docPaper", "docLandscape", "paperTexture"];
    if (layoutKeys.some((k) => old[k] !== s[k])) this.relayout();
    else { this.flowEl.classList.toggle("focus", !!s.focusMode); this.paintMarks(); }
    if (old.spoilerDial !== s.spoilerDial) this.updateFolio();
  }

  relayout(anchor) {
    const pos = anchor || this.pos;
    this.configure();
    this.pager.rerender(pos);
    this.afterMove(false);
    this.pager.measureAll();
  }

  // ---- moving through the book --------------------------------------------------------------------
  canTurn(dir) {
    const p = this.pager;
    if (dir > 0) return p.screen < p.screens - 1 || p.section < this.book.sections.length - 1;
    return p.screen > 0 || p.section > 0;
  }
  /** Moves the strip one screen, crossing chapters as needed (no animation). */
  step(dir) {
    const p = this.pager;
    if (dir > 0) { if (p.screen < p.screens - 1) p.setScreen(p.screen + 1); else { p.renderSection(p.section + 1); p.setScreen(0); } }
    else { if (p.screen > 0) p.setScreen(p.screen - 1); else { p.renderSection(p.section - 1); p.setScreen(p.screens - 1); } }
  }
  snapshot() { return this.pager.viewport.cloneNode(true); }

  turnMode() { return this.s.reduceMotion || matchMedia("(prefers-reduced-motion: reduce)").matches ? "FADE" : this.s.pageTurn === "SLIDE" ? "SLIDE" : "CURL"; }

  async turn(dir, { silent = false } = {}) {
    this.lastInteraction = Date.now();
    if (this.turning) { this.queued = dir; return; }
    if (!this.canTurn(dir)) { if (dir > 0) this.finishedBook(); else haptic(20); return; }
    this.turning = true;
    this.clearSelection();
    const t0 = performance.now(); let frames = 0, worst = 0, last = t0;
    const tick = (now) => { frames++; worst = Math.max(worst, now - last); last = now; if (this.turning) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    const old = this.snapshot();
    this.step(dir);
    const vertical = this.doc && this.s.docFlip;
    const mode = this.turnMode();
    const t = dir > 0
      ? new Turn({ frame: this.frame, earlier: old, later: null, dir, vertical, spread: this.geo.spread, mode })
      : new Turn({ frame: this.frame, earlier: this.snapshot(), later: old, dir, vertical, spread: this.geo.spread, mode });
    if (!silent && this.s.pageSound && !this.speech.playing) pageSound(this.s.soundVolume, { doc: this.doc });
    this.afterMove(true);
    await t.finish(true, mode === "FADE" ? 180 : mode === "SLIDE" ? 300 : 560);
    this.turning = false;
    if (this.s.haptics) haptic(6);
    this.perf.turns.push({ ms: performance.now() - t0, worst, frames });
    if (this.perf.turns.length > 30) this.perf.turns.shift();
    this.updateHud();
    if (this.coachStep === 1) this.advanceCoach();
    if (this.queued) { const q = this.queued; this.queued = null; this.turn(q); }
  }

  /** A turn that follows a finger. */
  beginDrag(dir, x, y) {
    if (this.turning || !this.canTurn(dir)) return null;
    this.turning = true; this.clearSelection();
    const old = this.snapshot(); const before = { ...this.pos };
    this.step(dir);
    const vertical = this.doc && this.s.docFlip, mode = this.turnMode() === "FADE" ? "FADE" : this.turnMode();
    const fr = this.frame.getBoundingClientRect();
    const start = [x - fr.left, y - fr.top];
    const t = dir > 0 ? new Turn({ frame: this.frame, earlier: old, later: null, dir, vertical, spread: this.geo.spread, start, mode })
      : new Turn({ frame: this.frame, earlier: this.snapshot(), later: old, dir, vertical, spread: this.geo.spread, start, mode });
    if (dir < 0) { t.P = [...t.F]; }
    t.apply();
    return {
      move: (cx, cy) => t.drag(cx, cy),
      end: async (commit) => {
        if (commit && this.s.pageSound && !this.speech.playing) pageSound(this.s.soundVolume, { doc: this.doc });
        await t.finish(commit, 380, () => { if (!commit) { this.pager.show(before); } });
        this.turning = false;
        if (commit) { this.afterMove(true); if (this.s.haptics) haptic(6); if (this.coachStep === 1) this.advanceCoach(); }
        else this.pos = before;
      },
    };
  }

  /**
   * The page block on each side of an open book. Its full thickness follows the book's length
   * (about a third of a pixel per leaf, between 6 and 30 px), and read pages move from the right
   * block to the left one. On a turn the change plays out over the same time as the page curl.
   */
  paintStack(animate) {
    const l = this.frame.querySelector(".page-edges.l"), r = this.frame.querySelector(".page-edges.r");
    if (!this.geo?.spread || this.doc) { l.style.width = r.style.width = "0px"; return; }
    // Leaves from the text length (about 1,400 characters a page), so the size stays put while
    // chapters are still being measured.
    const leaves = Math.max(1, this.len / 1400 / 2);
    const T = Math.max(6, Math.min(30, leaves * 0.34));
    const p = Math.min(1, Math.max(0, this.posOf(this.pos || { block: 0, offset: 0 }) / Math.max(1, this.len)));
    for (const el of [l, r]) el.style.transitionDuration = animate ? "" : "0s";
    l.style.width = `${(T * p).toFixed(2)}px`; r.style.width = `${(T * (1 - p)).toFixed(2)}px`;
  }

  /** After any move: remember the place, mark what's on screen, update chrome. */
  afterMove(sequential) {
    this.pos = this.pager.startPos();
    this.paintMarks();
    this.updateFolio();
    this.updateRibbon();
    this.updateFocus();
    this.scheduleDwell(sequential);
    this.saveSoon();
    this.paintStack(sequential);
    this.checkHints();
    this.desk?.onMove();
  }

  /** The furthest-read point advances only after you've stayed on a page a moment. */
  scheduleDwell() {
    clearTimeout(this.dwellT);
    this.dwellT = setTimeout(() => {
      const end = this.posOf(this.pager.endPos());
      if (end > this.furthest) { this.furthest = end; this.saveSoon(); this.updateFolio(); }
    }, 1200);
  }

  saveSoon() { clearTimeout(this.saveT); this.saveT = setTimeout(() => this.saveNow(), 600); }
  saveNow() {
    clearTimeout(this.saveT);
    const s = { ...this.st, block: this.pos.block, offset: this.pos.offset, furthest: this.furthest, lastOpened: Date.now(), originalLayout: this.st.originalLayout ?? null };
    this.st = s;
    return store.saveState(this.entry.id, s, this.len);
  }

  jumpTo(pos, { flashRange = null, remember = true } = {}) {
    if (remember) { this.history.push({ ...this.pos }); if (this.history.length > 20) this.history.shift(); }
    this.pager.show(pos);
    this.afterMove(false);
    if (flashRange) this.flashRange(flashRange);
    this.renderJumpPill();
  }
  goBack() { const p = this.history.pop(); if (!p) return; this.pager.show(p); this.afterMove(false); this.renderJumpPill(); }
  flashRange(r) { this.flash = r; this.paintMarks(); this.later(1600, () => { this.flash = null; this.paintMarks(); }); }

  resetFurthestToHere() { this.furthest = this.posOf(this.pager.endPos()); this.saveSoon(); this.updateFolio(); toast("The companion now knows the book only up to this page."); }

  finishedBook() {
    if (!this.entry.finished) store.updateEntry(this.entry.id, { finished: true, progress: 1 });
    this.furthest = this.len; this.saveNow();
    panels.finishedCard(this);
  }

  // ---- marks on the page: highlights, search, flash, read-aloud, focus --------------------------------
  paintMarks() {
    if (!window.Highlight || !CSS.highlights) return;
    const sec = this.book.sections[this.pager.section]; if (!sec) return;
    const by = { YELLOW: [], BLUE: [], PINK: [], GREEN: [], ORANGE: [] };
    for (const hl of this.ann.highlights) {
      if (hl.block < sec.firstBlock || hl.block >= sec.endBlock) continue;
      const r = this.pager.rangeFor(hl.block, hl.start, hl.end); if (r) by[hl.color]?.push(r);
    }
    for (const [c, rs] of Object.entries(by)) CSS.highlights.set(`hl-${c}`, new Highlight(...rs));
    const sr = [], cur = [];
    this.search.hits.forEach((x, i) => { if (x.block >= sec.firstBlock && x.block < sec.endBlock) { const r = this.pager.rangeFor(x.block, x.start, x.end); if (r) (i === this.search.cursor ? cur : sr).push(r); } });
    CSS.highlights.set("search", new Highlight(...sr)); CSS.highlights.set("search-cur", new Highlight(...cur));
    const f = this.flash && this.pager.rangeFor(this.flash.block, this.flash.start, this.flash.end);
    CSS.highlights.set("flash", f ? new Highlight(f) : new Highlight());
    const w = this.ttsWord && this.pager.rangeFor(this.ttsWord.block, this.ttsWord.start, this.ttsWord.end);
    CSS.highlights.set("tts", w ? new Highlight(w) : new Highlight());
  }
  clearMarks() { if (CSS.highlights) for (const k of ["hl-YELLOW", "hl-BLUE", "hl-PINK", "hl-GREEN", "hl-ORANGE", "search", "search-cur", "flash", "tts"]) CSS.highlights.delete(k); }

  updateFocus() {
    if (!this.s.focusMode) return;
    const vis = this.pager.visibleBlocks().filter((el) => TEXT_KINDS.has(this.book.blocks[+el.dataset.b]?.kind));
    if (!vis.length) return;
    if (!this.focusBlock || !vis.some((el) => +el.dataset.b === this.focusBlock)) this.focusBlock = +vis[0].dataset.b;
    this.flowEl.querySelectorAll(".cur").forEach((el) => el.classList.remove("cur"));
    this.flowEl.querySelector(`[data-b="${this.focusBlock}"]`)?.classList.add("cur");
  }
  moveFocus(dir) {
    const vis = this.pager.visibleBlocks().filter((el) => TEXT_KINDS.has(this.book.blocks[+el.dataset.b]?.kind));
    const i = vis.findIndex((el) => +el.dataset.b === this.focusBlock);
    if (i + dir >= vis.length) { this.focusBlock = null; this.turn(1); return; }
    if (i + dir < 0) { this.focusBlock = null; this.turn(-1); return; }
    this.focusBlock = +vis[i + dir].dataset.b; this.updateFocus();
  }

  // ---- the chrome ----------------------------------------------------------------------------------
  updateFolio() {
    const sec = this.book.sections[this.pager.section];
    const title = sec ? (this.companion?.tocTitle(sec, this.gate) ?? sec.title) : "";
    const pn = this.pager.pageNumber(), tot = this.pager.totalPages();
    const pageStr = pn.last > pn.first ? `${pn.first}–${pn.last}` : `${pn.first}`;
    const [a, b] = this.folio.children;
    a.textContent = this.doc ? this.entry.title : title;
    b.textContent = this.doc ? `Sheet ${pageStr} of ${tot.total}` : `${pageStr} of ${tot.exact ? "" : "~"}${tot.total}${pn.inChapterLeft ? ` · ${pn.inChapterLeft} left in chapter` : ""}`;
    this.runHead.textContent = this.geo.spread && !this.doc ? this.book.meta.title : "";
    if (this.reachPos) {
      const pct = this.posOf(this.pos) / Math.max(1, this.len);
      this.reachPos.textContent = `Page ${pageStr} of ${tot.total} · ${fmt.pct(pct)}`;
      this.scrub.value = String(Math.round(pct * 1000));
      this.scrub.style.setProperty("--p", `${pct * 100}%`); this.scrub.style.setProperty("--f", `${(this.furthest / Math.max(1, this.len)) * 100}%`);
      this.reachTitle.querySelector("small").textContent = title;
    }
  }

  buildReach() {
    const top = h("div.reach-top", { role: "toolbar", "aria-label": "Reading menu" },
      iconBtn("back", "Back to library", () => this.exit()),
      this.reachTitle = h("div.title", h("b", this.book.meta.title), h("small", "")),
      iconBtn("search", "Search in book (/)", () => panels.openSearch(this)),
      iconBtn("note", "Notes beside the page (N)", () => this.desk.toggleDock()),
      iconBtn("history", "Focus session (S)", () => this.desk.startDialog()),
      iconBtn("layout", "Pop out — keep reading on top of other windows (P)", () => this.desk.popOut()),
      this.ribbonBtn = iconBtn("bookmark", "Bookmark this page (B)", () => this.toggleBookmark()),
      iconBtn("more", "More", (e) => panels.moreMenu(this, e.currentTarget)));
    this.scrub = h("input", { type: "range", min: 0, max: 1000, step: 1, value: 0, "aria-label": "Position in book" });
    const ticks = this.ticks = h("div.ticks");
    this.scrub.addEventListener("input", () => { const pct = +this.scrub.value / 1000; this.scrub.style.setProperty("--p", `${pct * 100}%`); const g = Math.floor(pct * this.len); const sec = this.book.sections[sectionAt(this.book, g)]; this.reachPos.textContent = `${this.companion?.tocTitle(sec, this.gate) ?? sec?.title ?? ""} · ${fmt.pct(pct)}`; });
    this.scrub.addEventListener("change", () => { const g = Math.floor((+this.scrub.value / 1000) * this.len); this.jumpTo(this.toPos(g)); });
    const tool = (ic, label, fn, key) => h("button.reach-tool", { onclick: fn, title: key ? `${label} (${key})` : label, html: `${icon(ic, 22)}<span>${label}</span>` });
    this.ttsBtn = tool("speak", "Read aloud", () => this.toggleSpeech(), "R");
    this.undoBtn = tool("undo", "Undo", () => this.undo(), "Ctrl+Z");
    const bottom = h("div.reach-bottom", h("div.scrub", ticks, this.scrub),
      h("div.reach-row", tool("toc", "Contents", () => panels.openContents(this), "T"), tool("type", "Type", () => panels.openType(this), "A"),
        this.reachPos = h("div.pos"), tool("companion", "Companion", () => panels.openCompanion(this), "C"), this.ttsBtn, this.undoBtn));
    this.root.append(top, bottom);
  }
  drawTicks() {
    clear(this.ticks);
    if (this.book.sections.length < 120) for (const s of this.book.sections) if (s.start > 0) this.ticks.append(h("i", { style: { left: `${(s.start / this.len) * 100}%` } }));
    for (const bm of this.ann.bookmarks) this.ticks.append(h("b", { style: { left: `${(this.posOf(bm) / this.len) * 100}%` }, title: bm.label || "Ribbon" }));
  }
  toggleReach(force) {
    const on = force ?? !this.root.classList.contains("reach");
    this.root.classList.toggle("reach", on);
    if (on) { this.drawTicks(); this.updateFolio(); this.undoBtn.disabled = !this.undoStack.length; this.ttsBtn.setAttribute("aria-pressed", String(this.speech.playing)); }
    if (on && this.coachStep === 0) this.advanceCoach();
    if (on && !this.s.hintsShown.includes("ribbon")) this.showHint("ribbon", "Tap the dashed ribbon at the top-right to bookmark this page.");
  }

  renderJumpPill() {
    this.jumpPill?.remove(); this.jumpPill = null;
    const p = this.history[this.history.length - 1]; if (!p) return;
    const pct = Math.round((this.posOf(p) / this.len) * 100);
    this.jumpPill = h("button.jump-pill", { onclick: () => this.goBack(), html: `${icon("back", 18)}<span>Back to where you were · ${pct}%</span>` });
    this.root.append(this.jumpPill);
    clearTimeout(this.pillT); this.pillT = setTimeout(() => { this.jumpPill?.remove(); this.jumpPill = null; }, 12000);
  }

  // ---- bookmarks (ribbons) ----------------------------------------------------------------------------
  bookmarkOnScreen() {
    const a = this.posOf(this.pager.startPos()), b = this.posOf(this.pager.endPos());
    return this.ann.bookmarks.find((m) => { const p = this.posOf(m); return p >= a && p <= Math.max(a, b); });
  }
  updateRibbon() {
    const on = !!this.bookmarkOnScreen();
    this.ribbon.classList.toggle("on", on);
    this.ribbon.setAttribute("aria-pressed", String(on));
    this.ribbonBtn?.setAttribute("aria-pressed", String(on));
  }
  toggleBookmark() {
    const cur = this.bookmarkOnScreen();
    if (cur) { this.setAnn({ ...this.ann, bookmarks: this.ann.bookmarks.filter((m) => m.id !== cur.id), deleted: [...this.ann.deleted, cur.id] }); this.push({ type: "bm-remove", bm: cur }); toast("Ribbon removed."); }
    else {
      const p = this.pos, b = this.book.blocks[p.block];
      const bm = { id: uid("bm"), block: p.block, offset: p.offset, created: Date.now(), snippet: b.text.slice(p.offset, p.offset + 80), label: this.book.sections[b.section]?.title || "" };
      this.setAnn({ ...this.ann, bookmarks: [...this.ann.bookmarks, bm] }); this.push({ type: "bm-add", bm });
      toast("Ribbon laid here.", { action: "Undo", onAction: () => this.undo() });
    }
    this.updateRibbon(); this.drawTicks(); haptic(10);
  }

  // ---- annotations and undo ---------------------------------------------------------------------------
  setAnn(a) { this.ann = a; store.saveAnn(this.entry.id, a); this.paintMarks(); }
  push(a) { this.undoStack.push(a); if (this.undoStack.length > 50) this.undoStack.shift(); if (this.undoBtn) this.undoBtn.disabled = false; }
  addHighlights(ranges, color, note = "") {
    const now = Date.now();
    const made = ranges.map((r) => ({ id: uid("h"), block: r.block, start: r.start, end: r.end, text: this.book.blocks[r.block].text.slice(r.start, r.end), color, note, created: now, updated: now, resurfaceCount: 0, lastResurfaced: 0 }));
    // A new highlight replaces any it overlaps.
    const overl = (x) => made.some((m) => m.block === x.block && m.start < x.end && x.start < m.end);
    const removed = this.ann.highlights.filter(overl);
    this.setAnn({ ...this.ann, highlights: [...this.ann.highlights.filter((x) => !overl(x)), ...made], deleted: [...this.ann.deleted, ...removed.map((x) => x.id)] });
    this.push({ type: "hl-add", made, removed });
    this.lastColor = color;
    if (this.coachStep === 2) this.advanceCoach();
    return made;
  }
  removeHighlight(hl) { this.setAnn({ ...this.ann, highlights: this.ann.highlights.filter((x) => x.id !== hl.id), deleted: [...this.ann.deleted, hl.id] }); this.push({ type: "hl-remove", hl }); }
  updateHighlight(old, next) { this.setAnn({ ...this.ann, highlights: this.ann.highlights.map((x) => (x.id === old.id ? next : x)) }); this.push({ type: "hl-update", old }); }
  undo() {
    const a = this.undoStack.pop();
    if (!a) { toast("Nothing to undo."); return; }
    const A = this.ann;
    if (a.type === "hl-add") this.setAnn({ ...A, highlights: [...A.highlights.filter((x) => !a.made.some((m) => m.id === x.id)), ...a.removed], deleted: [...A.deleted.filter((d) => !a.removed.some((r) => r.id === d)), ...a.made.map((m) => m.id)] });
    if (a.type === "hl-remove") this.setAnn({ ...A, highlights: [...A.highlights, a.hl], deleted: A.deleted.filter((d) => d !== a.hl.id) });
    if (a.type === "hl-update") this.setAnn({ ...A, highlights: A.highlights.map((x) => (x.id === a.old.id ? a.old : x)) });
    if (a.type === "bm-add") this.setAnn({ ...A, bookmarks: A.bookmarks.filter((m) => m.id !== a.bm.id) });
    if (a.type === "bm-remove") this.setAnn({ ...A, bookmarks: [...A.bookmarks, a.bm], deleted: A.deleted.filter((d) => d !== a.bm.id) });
    if (a.type === "word") this.setAnn({ ...A, words: A.words.filter((w) => w.created !== a.w.created) });
    this.updateRibbon(); if (this.undoBtn) this.undoBtn.disabled = !this.undoStack.length;
    toast("Undone."); haptic(15);
    if (this.coachStep === 5) this.advanceCoach();
  }
  saveWord(word, sentence, block) {
    if (this.ann.words.some((w) => w.word.toLowerCase() === word.toLowerCase())) { toast(`“${word}” is already in your word list.`); return; }
    const w = { word, sentence, block, created: Date.now() };
    this.setAnn({ ...this.ann, words: [...this.ann.words, w] }); this.push({ type: "word", w });
    toast(`Saved “${word}” to your word list.`);
  }

  // ---- selection ------------------------------------------------------------------------------------
  /** The current text selection as block ranges, or []. */
  selectionRanges() {
    const sel = getSelection(); if (!sel || sel.isCollapsed || !sel.rangeCount) return [];
    const r = sel.getRangeAt(0);
    if (!this.flowEl.contains(r.commonAncestorContainer)) return [];
    const a = pointToPos(r.startContainer, r.startOffset), b = pointToPos(r.endContainer, r.endOffset);
    let start = a, end = b;
    if (!start) { const first = [...this.flowEl.querySelectorAll("[data-b]")].find((el) => r.intersectsNode(el)); if (first) start = { block: +first.dataset.b, offset: 0 }; }
    if (!end) { const all = [...this.flowEl.querySelectorAll("[data-b]")].filter((el) => r.intersectsNode(el)); const last = all[all.length - 1]; if (last) end = { block: +last.dataset.b, offset: this.book.blocks[+last.dataset.b].text.length }; }
    if (!start || !end) return [];
    const out = [];
    for (let id = start.block; id <= end.block; id++) {
      const blk = this.book.blocks[id]; if (!TEXT_KINDS.has(blk.kind)) continue;
      let s = id === start.block ? start.offset : 0, e = id === end.block ? end.offset : blk.text.length;
      // Whole words only, without stray spaces.
      while (s > 0 && /[\p{L}\p{N}’'-]/u.test(blk.text[s - 1]) && /[\p{L}\p{N}]/u.test(blk.text[s] || "")) s--;
      while (e < blk.text.length && /[\p{L}\p{N}’'-]/u.test(blk.text[e]) && /[\p{L}\p{N}]/u.test(blk.text[e - 1] || "")) e++;
      while (s < e && /\s/.test(blk.text[s])) s++; while (e > s && /\s/.test(blk.text[e - 1])) e--;
      if (e > s) out.push({ block: id, start: s, end: e });
    }
    return out;
  }
  selectedText(ranges = this.selectionRanges()) { return ranges.map((r) => this.book.blocks[r.block].text.slice(r.start, r.end)).join("\n"); }
  clearSelection() { try { getSelection()?.removeAllRanges(); } catch { /* none */ } this.selMenu?.close(); this.selMenu = null; }

  // ---- taps ---------------------------------------------------------------------------------------------
  onTap(x, y) {
    this.lastInteraction = Date.now();
    const sw = this.stage.getBoundingClientRect();
    const rx = x - sw.left, width = sw.width;
    const c = caretAt(x, y);
    const target = document.elementFromPoint(x, y);
    // Links and footnote markers.
    const a = target?.closest?.("a.fn, a.ln");
    if (a && this.flowEl.contains(a)) {
      if (a.classList.contains("fn")) { const n = this.book.notes[a.dataset.fn]; if (n) return panels.noteCard(this, n, a.getBoundingClientRect()); }
      const href = a.dataset.href || "";
      if (href.startsWith("#")) { const t = this.book.anchors?.[href.slice(1)]; if (t != null) return this.jumpTo({ block: t, offset: 0 }); }
      else if (/^(https?|mailto):/i.test(href)) return panels.externalLink(this, href);
    }
    const media = target?.closest?.("figure, table, pre");
    if (media && this.flowEl.contains(media)) { const b = this.book.blocks[+media.dataset.b]; if (b) return panels.blockViewer(this, b); }
    if (c && this.flowEl.contains(c.node) && c.node.nodeType === 3) {
      const p = pointToPos(c.node, c.offset);
      if (p) {
        // Only a tap on the words themselves acts on them; in the edge zones the finger must be on the word.
        const r = document.createRange(); const o = Math.min(c.offset, c.node.data.length - 1);
        try { r.setStart(c.node, Math.max(0, o)); r.setEnd(c.node, Math.max(0, o) + 1); } catch { /* clamp */ }
        const rect = r.getBoundingClientRect();
        const slop = rx < width * 0.16 || rx > width * 0.84 ? 2 : 14;
        const onGlyphs = rect.width > 0 && x >= rect.left - slop && x <= rect.right + slop && y >= rect.top - slop && y <= rect.bottom + slop;
        if (onGlyphs) {
          const hl = this.ann.highlights.find((q) => q.block === p.block && p.offset >= q.start && p.offset < q.end);
          if (hl) return panels.highlightCard(this, hl, rect);
          const e = this.entityAt(this.posOf(p));
          if (e) { if (this.coachStep === 6) this.advanceCoach(); return panels.quickCard(this, e, rect); }
        }
      }
    }
    if (this.s.edgeTaps && rx < width * 0.16) return this.turn(-1);
    if (this.s.edgeTaps && rx > width * 0.84) return this.turn(1);
    this.toggleReach();
  }

  entityAt(g) {
    if (this.aiDisabled || !this.index) return null;
    const limit = this.gate.dial === "OFF" ? this.len : this.furthest;
    const m = this.index.entities.mentionsIn(g, g + 1).map((x) => this.index.entities.byId(x.entity)).find((e) => e.isMetBy(Math.max(limit, this.posOf(this.pager.endPos()))));
    return m || null;
  }

  // ---- input -----------------------------------------------------------------------------------------
  bindInput() {
    const stage = this.stage;
    stage.style.touchAction = "none";
    const pts = new Map(); let g = null;
    stage.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".ribbon")) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() });
      if (pts.size === 2) { const [a, b] = [...pts.values()]; g = { kind: "pinch", d0: Math.hypot(a.x - b.x, a.y - b.y), steps: 0, t: performance.now(), moved: false }; if (this.drag) { this.drag.end(false); this.drag = null; } return; }
      const sw = stage.getBoundingClientRect(), rx = (e.clientX - sw.left) / sw.width;
      g = { kind: "tap", x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, type: e.pointerType, edge: rx < 0.12 || rx > 0.88, moved: false };
      this.lastInteraction = Date.now();
    });
    stage.addEventListener("pointermove", (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { ...pts.get(e.pointerId), x: e.clientX, y: e.clientY });
      if (!g) return;
      if (g.kind === "pinch" && pts.size === 2) {
        const [a, b] = [...pts.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); const steps = Math.trunc(Math.log(d / g.d0) / Math.log(1.18));
        if (Math.abs(d - g.d0) > 10) g.moved = true;
        if (steps !== g.steps) { const delta = steps - g.steps; g.steps = steps; this.changeSize(delta, (a.x + b.x) / 2, (a.y + b.y) / 2); }
        return;
      }
      if (g.kind === "tap") {
        const dx = e.clientX - g.x, dy = e.clientY - g.y;
        if (Math.hypot(dx, dy) > 8) g.moved = true;
        const canDrag = g.type !== "mouse" || g.edge;
        const sel = getSelection(); const selecting = sel && !sel.isCollapsed;
        const vertical = this.doc && this.s.docFlip;
        const main = vertical ? dy : dx, cross = vertical ? dx : dy;
        if (canDrag && !selecting && Math.abs(main) > 14 && Math.abs(main) > Math.abs(cross) * 1.2) {
          const dir = main < 0 ? 1 : -1;
          this.drag = this.beginDrag(dir, g.x, g.y);
          if (this.drag) { g = { kind: "drag", dir, x0: g.x, y0: g.y, last: [], id: e.pointerId }; try { stage.setPointerCapture(e.pointerId); } catch { /* gone */ } }
          else g.kind = "none";
        }
      }
      if (g?.kind === "drag" && this.drag) { this.drag.move(e.clientX, e.clientY); g.last.push([e.clientX, e.clientY, performance.now()]); if (g.last.length > 6) g.last.shift(); }
    });
    const up = (e) => {
      const had = pts.get(e.pointerId); pts.delete(e.pointerId);
      if (!g) return;
      if (g.kind === "pinch") {
        if (!pts.size) { if (!g.moved && performance.now() - g.t < 300) this.undo(); else if (this.coachStep === 4 && g.steps) this.advanceCoach(); g = null; }
        return;
      }
      if (g.kind === "drag" && this.drag) {
        const vertical = this.doc && this.s.docFlip, sw = stage.getBoundingClientRect();
        const travel = vertical ? (g.y0 - e.clientY) / sw.height : (g.x0 - e.clientX) / sw.width;
        const L = g.last; let v = 0; if (L.length >= 2) { const a = L[0], b = L[L.length - 1]; v = (vertical ? a[1] - b[1] : a[0] - b[0]) / Math.max(1, b[2] - a[2]); }
        const commit = g.dir > 0 ? travel > 0.18 || v > 0.45 : travel < -0.18 || v < -0.45;
        const d = this.drag; this.drag = null; d.end(e.type === "pointercancel" ? false : commit);
        g = null; return;
      }
      if (g.kind === "tap" && !g.moved && had && e.type === "pointerup") {
        const sel = getSelection();
        if (sel && !sel.isCollapsed && this.flowEl.contains(sel.anchorNode)) { g = null; return; }
        const dt = performance.now() - g.t;
        if (dt < 500) { const x = g.x, y = g.y; g = null; if (e.button === 0 || e.pointerType !== "mouse") this.onTap(x, y); return; }
      }
      g = null;
    };
    stage.addEventListener("pointerup", up); stage.addEventListener("pointercancel", up);
    stage.addEventListener("contextmenu", (e) => { if (e.pointerType === "touch" || getSelection()?.isCollapsed === false) return; });

    // Selections (mouse drag, or the browser's own long-press on touch) open the selection menu.
    const onSelEnd = () => {
      clearTimeout(this.selT);
      this.selT = setTimeout(() => {
        const ranges = this.selectionRanges();
        if (ranges.length) { panels.selectionMenu(this, ranges); if (this.coachStep === 3) this.advanceCoach(); }
      }, 220);
    };
    stage.addEventListener("mouseup", onSelEnd);
    const onSelChange = () => { const s = getSelection(); if (s && !s.isCollapsed && this.flowEl.contains(s.anchorNode) && (this.lastPointer === "touch")) onSelEnd(); };
    stage.addEventListener("pointerdown", (e) => { this.lastPointer = e.pointerType; });
    document.addEventListener("selectionchange", onSelChange);
    this.offs.push(() => document.removeEventListener("selectionchange", onSelChange));

    // Wheel: a notch is a page; with Ctrl it's the type size.
    // A mouse wheel notch is a page. A trackpad swipe (many small, smooth deltas, then momentum) is
    // also one page: after a turn, the rest of that gesture is ignored until the fingers rest.
    let wheelAcc = 0, wheelT = 0, lastWheel = 0, locked = false, pinchAcc = 0;
    stage.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.lastInteraction = Date.now();
      if (e.ctrlKey) { // pinch on a trackpad, or Ctrl + wheel
        pinchAcc += e.deltaY; if (Math.abs(pinchAcc) >= (Math.abs(e.deltaY) >= 50 ? 1 : 12)) { this.changeSize(pinchAcc < 0 ? 1 : -1, e.clientX, e.clientY); pinchAcc = 0; }
        return;
      }
      const now = performance.now(), gap = now - lastWheel; lastWheel = now;
      if (gap > 220) { locked = false; wheelAcc = 0; }
      if (locked) return;
      const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      const notch = e.deltaMode === 1 || Math.abs(d) >= 100;
      wheelAcc += d;
      if ((notch || Math.abs(wheelAcc) > 60) && now - wheelT > 200) { wheelT = now; this.turn(wheelAcc > 0 ? 1 : -1); wheelAcc = 0; locked = !notch; }
    }, { passive: false });

    const onKey = (e) => this.onKey(e);
    addEventListener("keydown", onKey);
    this.offs.push(() => removeEventListener("keydown", onKey));
    const onResize = () => { clearTimeout(this.rsT); this.rsT = setTimeout(() => { if (!this.original) this.relayout(); }, 160); };
    addEventListener("resize", onResize); this.offs.push(() => removeEventListener("resize", onResize));
    const onVis = () => { if (document.visibilityState === "hidden") this.saveNow(); };
    document.addEventListener("visibilitychange", onVis); this.offs.push(() => document.removeEventListener("visibilitychange", onVis));
    const onUnload = () => this.saveNow(); addEventListener("pagehide", onUnload); this.offs.push(() => removeEventListener("pagehide", onUnload));
    // Shake to undo, where the device can tell.
    if (this.s.shakeToUndo && "DeviceMotionEvent" in window) {
      let lastShake = 0;
      const onMotion = (ev) => { const a = ev.accelerationIncludingGravity; if (!a) return; const m = Math.hypot(a.x || 0, a.y || 0, a.z || 0); if (m > 32 && Date.now() - lastShake > 1500) { lastShake = Date.now(); this.undo(); } };
      addEventListener("devicemotion", onMotion); this.offs.push(() => removeEventListener("devicemotion", onMotion));
    }
  }

  onKey(e) {
    if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
    if (document.querySelector(".scrim.dialog, .scrim.sheet") && e.key !== "Escape") return;
    this.lastInteraction = Date.now();
    const k = e.key, mod = e.ctrlKey || e.metaKey;
    if (mod && k.toLowerCase() === "z") { e.preventDefault(); this.undo(); return; }
    if (mod && k.toLowerCase() === "f") { e.preventDefault(); panels.openSearch(this); return; }
    if (mod && (k === "=" || k === "+")) { e.preventDefault(); this.changeSize(1); return; }
    if (mod && k === "-") { e.preventDefault(); this.changeSize(-1); return; }
    if (mod) return;
    switch (k) {
      case "ArrowRight": case "PageDown": case " ": e.preventDefault(); if (k === " " && e.shiftKey) this.turn(-1); else this.turn(1); break;
      case "ArrowLeft": case "PageUp": e.preventDefault(); this.turn(-1); break;
      case "ArrowDown": if (this.s.focusMode) { e.preventDefault(); this.moveFocus(1); } else if (this.doc) { e.preventDefault(); this.turn(1); } break;
      case "ArrowUp": if (this.s.focusMode) { e.preventDefault(); this.moveFocus(-1); } else if (this.doc) { e.preventDefault(); this.turn(-1); } break;
      case "Home": e.preventDefault(); this.jumpTo({ block: 0, offset: 0 }); break;
      case "End": e.preventDefault(); this.jumpTo(this.toPos(Math.max(0, this.furthest - 1))); break;
      case "Escape": if (closeTop()) break; if (this.root.classList.contains("reach")) this.toggleReach(false); else if (this.search.hits.length) panels.endSearch(this); else this.exit(); break;
      case "/": e.preventDefault(); panels.openSearch(this); break;
      case "t": case "T": panels.openContents(this); break;
      case "a": case "A": panels.openType(this); break;
      case "c": case "C": panels.openCompanion(this); break;
      case "b": case "B": this.toggleBookmark(); break;
      case "r": case "R": this.toggleSpeech(); break;
      case "m": case "M": this.toggleReach(); break;
      case "h": case "H": { const r = this.selectionRanges(); if (r.length) { this.addHighlights(r, this.lastColor); this.clearSelection(); } break; }
      case "d": case "D": { const r = this.selectionRanges(); if (r.length) panels.define(this, r); break; }
      case "x": case "X": { const r = this.selectionRanges(); if (r.length) panels.explain(this, r); break; }
      case "n": case "N": if (this.search.hits.length) panels.stepSearch(this, e.shiftKey ? -1 : 1); else this.desk.toggleDock(); break;
      case "s": case "S": this.desk.startDialog(); break;
      case "p": case "P": this.desk.popOut(); break;
      case "f": case "F": store.updateSettings({ focusMode: !this.s.focusMode, preset: this.s.focusMode ? this.s.preset : "FOCUS" }); break;
      case "o": case "O": this.showOriginal(!this.original); break;
      case "Backspace": if (this.history.length) { e.preventDefault(); this.goBack(); } break;
      case "?": panels.shortcuts(this); break;
      default: return;
    }
  }

  changeSize(delta, x, y) {
    let anchor = this.pos;
    if (x != null) { const c = caretAt(x, y); const p = c && this.flowEl.contains(c.node) && pointToPos(c.node, c.offset); if (p) anchor = { block: p.block, offset: p.offset }; }
    const next = Math.max(0, Math.min(15, this.s.sizeStep + delta));
    if (next === this.s.sizeStep) return;
    this.pendingAnchor = anchor;
    this.s = { ...this.s, sizeStep: next };
    store.updateSettings((s) => ({ ...s, sizeStep: next, preset: s.preset === "COMFORTABLE" || s.preset === "FOCUS" ? s.preset : "CUSTOM" }));
    this.relayout(anchor);
    toast(`Type size ${next + 1} of 16`, { ms: 1200 });
  }

  // ---- read aloud ----------------------------------------------------------------------------------
  toggleSpeech() {
    const sp = this.speech;
    if (!sp.supported) { toast("This browser has no speech voices."); return; }
    if (sp.playing && !sp.paused) { sp.pause(); this.ttsBtn.setAttribute("aria-pressed", "false"); this.ttsBtn.querySelector("span").textContent = "Resume"; return; }
    if (sp.playing && sp.paused) { sp.resume(); this.ttsBtn.setAttribute("aria-pressed", "true"); this.ttsBtn.querySelector("span").textContent = "Pause"; return; }
    sp.onWord = (block, s, e) => {
      this.ttsWord = { block, start: s, end: e };
      const el = this.flowEl.querySelector(`[data-b="${block}"]`);
      if (!el && block >= (this.book.sections[this.pager.section]?.endBlock ?? 0)) { this.pager.show({ block, offset: s }); this.afterMove(true); }
      else if (el) {
        const r = rangeIn(el, s, e); const vr = this.pager.viewport.getBoundingClientRect(); const rr = r?.getBoundingClientRect();
        if (rr && rr.width && (rr.left > vr.right || rr.right < vr.left)) { const scr = this.pager.screenOf({ block, offset: s }); if (scr !== this.pager.screen) { this.pager.setScreen(scr); this.afterMove(true); } }
      }
      this.paintMarks();
    };
    sp.onEnd = () => { this.ttsWord = null; this.paintMarks(); this.ttsBtn?.setAttribute("aria-pressed", "false"); if (this.ttsBtn) this.ttsBtn.querySelector("span").textContent = "Read aloud"; this.speechChip?.remove(); };
    const start = this.pos;
    sp.play(this.book, start.block, start.offset, this.s.ttsRate, this.s.ttsVoice);
    this.ttsBtn.setAttribute("aria-pressed", "true"); this.ttsBtn.querySelector("span").textContent = "Pause";
    this.speechChip?.remove();
    this.speechChip = h("div.search-bar", { style: { top: "auto", bottom: "calc(16px + var(--safe-b))" } }, h("span", "Reading aloud"),
      iconBtn("pause", "Pause or resume (R)", () => this.toggleSpeech()), iconBtn("stop", "Stop", () => sp.stop()));
    this.root.append(this.speechChip);
  }

  // ---- companion -----------------------------------------------------------------------------------
  indexSoon(gapDays) {
    if (this.aiDisabled) return;
    this.later(250, async () => {
      const t = performance.now();
      try {
        this.index = BookIndex.build(this.book);
        this.perf.index = Math.round(performance.now() - t);
        this.companion = new StoryCompanion(this.index, await this.seriesIndexes());
        this.updateFolio();
        bus.emit("companion-ready", this);
        if (gapDays >= this.s.recapAfterDays && this.furthest > 2000) panels.recapPrompt(this, gapDays);
        this.updateHud();
      } catch (e) { console.error("index", e); }
    });
  }
  async seriesIndexes() {
    const m = this.book.meta; if (!m.series) return [];
    const earlier = store.library.filter((e) => e.id !== this.entry.id && e.series === m.series && (e.seriesIndex ?? 0) < (m.seriesIndex ?? Infinity) && e.finished);
    const out = [];
    for (const e of earlier.slice(0, 4)) { const b = await store.getBook(e.id); if (b && !b.meta.aiOptOut) out.push(BookIndex.build(b)); }
    return out;
  }

  // ---- hints and the coach --------------------------------------------------------------------------
  showHint(key, text) {
    if (this.s.hintsShown.includes(key) || this.coachStep != null) return;
    this.hintEl?.remove();
    this.hintEl = h("div.hint-bubble", { role: "status" }, h("span", { style: { flex: 1 } }, text), iconBtn("close", "Dismiss hint", () => { this.hintEl?.remove(); this.hintEl = null; }));
    this.root.append(this.hintEl);
    store.updateSettings((s) => ({ ...s, hintsShown: [...new Set([...s.hintsShown, key])] }));
    this.later(6000, () => { this.hintEl?.remove(); this.hintEl = null; });
  }
  checkHints() {
    if (!this.index || this.aiDisabled || this.s.hintsShown.includes("tap-name")) return;
    const a = this.posOf(this.pos), b = this.posOf(this.pager.endPos());
    const back = this.index.entities.mentionsIn(a, b).some((m) => {
      const e = this.index.entities.byId(m.entity); if (e.kind !== EntityKind.CHARACTER) return false;
      const i = e.starts.findIndex((s) => s >= m.start); return i > 0 && m.start - e.ends[i - 1] > 20000;
    });
    if (back) this.showHint("tap-name", "Tap a name to recall who they are — without spoilers.");
  }
  renderCoach() {
    this.coachEl?.remove(); this.coachEl = null;
    if (this.coachStep == null) return;
    const [t, b] = COACH[this.coachStep];
    this.coachEl = h("div.coach", { role: "dialog", "aria-label": "Gesture guide" }, h("small", `${this.coachStep + 1} of ${COACH.length} · learn by doing`), h("h3", t), h("p", b),
      h("div.row", h("button", { text: "Next", onclick: () => this.advanceCoach() }), h("button", { text: "Skip", onclick: () => this.finishCoach() })));
    this.root.append(this.coachEl);
  }
  advanceCoach() {
    if (this.coachStep == null) return;
    const next = this.coachStep + 1;
    const hasNames = !!this.index?.entities?.entities?.some((e) => e.kind === EntityKind.CHARACTER && e.isMetBy(this.gate.furthest));
    if (next >= COACH.length || (next === 6 && (!hasNames || this.aiDisabled))) { this.finishCoach(); return; }
    this.coachStep = next; this.renderCoach();
  }
  finishCoach() { this.coachStep = null; this.coachEl?.remove(); this.coachEl = null; store.updateSettings({ coachDone: true }); }

  updateHud() {
    if (!this.hud) return;
    const turns = this.perf.turns; const worst = turns.length ? Math.max(...turns.map((t) => t.worst)) : 0;
    this.hud.textContent = `open ${this.perf.open} ms\nindex ${this.perf.index} ms\nturn worst frame ${worst.toFixed(1)} ms\nturns ${turns.length}`;
    store.perf = { ...this.perf, at: Date.now() };
    try { localStorage.setItem("aura.perf", JSON.stringify({ open: this.perf.open, index: this.perf.index, worst, search: this.perf.search, at: Date.now() })); } catch { /* private mode */ }
  }

  // ---- original layout --------------------------------------------------------------------------------
  async showOriginal(on) {
    this.original?.destroy?.(); this.original = null;
    if (on) { const { OriginalView } = await import("./original.js"); this.original = new OriginalView(this); await this.original.mount(); }
    this.st.originalLayout = on; this.saveSoon();
  }

  exit() { this.saveNow(); location.hash = this.entry.secret ? "#/room" : "#/home"; }

  close() {
    this.saveNow();
    this.desk?.close();
    this.speech.stop(false);
    this.pager?.destroy();
    this.original?.destroy?.();
    clearTimeout(this.dwellT); clearTimeout(this.saveT); clearTimeout(this.pillT); clearTimeout(this.selT);
    for (const t of this.timers) { clearTimeout(t); clearInterval(t); }
    for (const off of this.offs) off();
    this.clearMarks();
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", "#0d0a08");
    while (closeTop()) { /* close layers */ }
    this.root?.remove();
    if (window.__auraReader === this) window.__auraReader = null;
  }
}
