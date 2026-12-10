// Pagination: one chapter at a time is laid out in CSS columns, a column per page, and the
// strip is moved a screen (one page, or a two-page spread) at a time. True page numbers come
// from measuring every chapter in the background with the same geometry.
import { renderRange, locate, caretAt, pointToPos, rangeIn } from "./render.js";
import { SIZES } from "../data/store.js";

const PAPERS = { A4: [210, 297], LETTER: [216, 279], LEGAL: [216, 356], A5: [148, 210] };
const SERIF = `"Charter", "Bitstream Charter", "Sitka Text", "Iowan Old Style", Cambria, Georgia, "Times New Roman", serif`;
const SANS = `"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;

export class Pager {
  constructor(root, frame, book, resUrl) {
    this.root = root; this.frame = frame; this.book = book; this.resUrl = resUrl;
    this.viewport = frame.querySelector(".viewport");
    this.flow = frame.querySelector(".flow");
    this.section = -1; this.screen = 0; this.screens = 1; this.cols = 1;
    this.counts = new Map(); this.sig = ""; this.measureJob = null; this.onCounts = null;
  }

  /** Applies settings to the root (type) and computes the page geometry. */
  configure(s, { doc = false, stageW, stageH }) {
    const r = this.root.style;
    const fs = SIZES[Math.max(0, Math.min(SIZES.length - 1, s.sizeStep))];
    const mobile = stageW < 600;
    r.setProperty("--fs", `${mobile ? fs * 0.95 : fs * 1.08}px`);
    r.setProperty("--lh", String(s.lineHeight));
    r.setProperty("--fw", String(s.weight));
    r.setProperty("--ls", `${s.letterSpacing}em`);
    r.setProperty("--ws", `${s.wordSpacing}em`);
    r.setProperty("--align", s.justify ? "justify" : "left");
    r.setProperty("--hyph", s.hyphenate ? "auto" : "manual");
    r.setProperty("--book-font", s.font === "SANS" ? SANS : SERIF);
    r.setProperty("--head-font", s.font === "SANS" ? SANS : `"Cormorant", ${SERIF}`);
    this.flow.classList.toggle("spaced", !!s.spacedParagraphs);
    this.flow.lang = this.book.meta.language || "en";

    // The sheet: the whole stage for books; a sheet of paper on the desk for documents.
    let W = stageW, H = stageH;
    this.frame.classList.remove("fill");
    if (doc) {
      const p = PAPERS[s.docPaper];
      if (!p) { this.frame.classList.add("fill"); W = stageW - (mobile ? 0 : 48); H = stageH - (mobile ? 0 : 40); }
      else {
        const [pw, ph] = s.docLandscape ? [p[1], p[0]] : p;
        const k = Math.min((stageW - (mobile ? 16 : 64)) / pw, (stageH - (mobile ? 24 : 56)) / ph);
        W = Math.floor(pw * k); H = Math.floor(ph * k);
      }
      this.frame.style.width = W + "px"; this.frame.style.height = H + "px";
    } else { this.frame.style.width = ""; this.frame.style.height = ""; }

    const spread = !doc && (s.columns === 2 || (s.columns === 0 && stageW >= 960 && stageW > stageH * 1.15));
    this.frame.classList.toggle("spread", spread);
    const fr = this.frame.getBoundingClientRect();
    W = fr.width || W; H = fr.height || H;
    const margins = [0.035, 0.06, 0.09, 0.13][Math.max(0, Math.min(3, s.margins))];
    let padX = Math.round(Math.max(14, Math.min(80, (spread ? W / 2 : W) * margins)));
    const padTop = Math.round(Math.max(34, H * 0.055)), padBot = Math.round(Math.max(38, H * 0.06));
    let vpW = W - padX * 2;
    let colW, gap;
    if (spread) { gap = padX * 2; colW = (vpW - gap) / 2; this.cols = 2; }
    else {
      // A comfortable measure: never wider than ~70 characters on a single page.
      const maxMeasure = parseFloat(getComputedStyle(this.root).getPropertyValue("--fs")) * 36;
      if (!doc && vpW > maxMeasure) { padX = Math.round((W - maxMeasure) / 2); vpW = W - padX * 2; }
      colW = vpW; gap = padX * 2; this.cols = 1;
    }
    this.geo = { W, H, padX, padTop, padBot, vpW, vpH: H - padTop - padBot, colW, gap, step: colW + gap, spread, doc };
    Object.assign(this.viewport.style, { left: padX + "px", top: padTop + "px", width: vpW + "px", height: this.geo.vpH + "px" });
    Object.assign(this.flow.style, { width: vpW + "px", columnWidth: colW + "px", columnGap: gap + "px", columnCount: "auto" });
    this.root.style.setProperty("--pad-x", padX + "px");
    this.root.style.setProperty("--page-h", this.geo.vpH + "px");
    const sig = [W, H, s.sizeStep, s.lineHeight, s.weight, s.letterSpacing, s.wordSpacing, s.justify, s.hyphenate, s.font, s.margins, s.columns, s.spacedParagraphs, s.bionic, doc, s.docPaper, s.docLandscape].join("|");
    if (sig !== this.sig) { this.sig = sig; this.counts = new Map(); }
    this.bionic = !!s.bionic;
    return this.geo;
  }

  renderSection(i) {
    const sec = this.book.sections[i];
    this.flow.replaceChildren(renderRange(this.book, sec.firstBlock, sec.endBlock, { bionic: this.bionic, resUrl: this.resUrl }));
    if (i === this.book.sections.length - 1) { const end = document.createElement("p"); end.className = "end-mark"; end.dataset.x = "1"; end.textContent = "❦"; this.flow.append(end); }
    this.section = i;
    this.measure();
  }
  /** Re-renders the current section (after a settings change) and keeps pos in view. */
  rerender(pos) { const i = this.section; this.section = -1; this.show(pos ?? this.startPos(), i); }

  measure() {
    const w = this.flow.scrollWidth;
    const pages = Math.max(1, Math.round((w + this.geo.gap) / this.geo.step));
    this.pages = pages;
    this.screens = Math.max(1, Math.ceil(pages / this.cols));
    this.counts.set(this.section, pages);
    // Images arrive late and can push text on; measure again when they do.
    for (const img of this.flow.querySelectorAll("img")) if (!img.complete) img.addEventListener("load", () => { const before = this.screens; this.measureQuiet(); if (this.screens !== before) this.onReflow?.(); }, { once: true });
  }
  measureQuiet() { const w = this.flow.scrollWidth; this.pages = Math.max(1, Math.round((w + this.geo.gap) / this.geo.step)); this.screens = Math.max(1, Math.ceil(this.pages / this.cols)); this.counts.set(this.section, this.pages); }

  setScreen(i, animate = false) {
    this.screen = Math.max(0, Math.min(this.screens - 1, i));
    this.flow.classList.toggle("turning", animate);
    this.flow.style.transform = `translateX(${-this.screen * this.cols * this.geo.step}px)`;
  }

  /** Shows the screen holding pos = {block, offset}. */
  show(pos, sectionHint) {
    const bi = Math.max(0, Math.min(this.book.blocks.length - 1, pos.block));
    const sec = sectionHint ?? this.book.blocks[bi].section;
    if (sec !== this.section) this.renderSection(sec);
    this.setScreen(this.screenOf(pos));
  }

  screenOf(pos) {
    const el = this.flow.querySelector(`[data-b="${pos.block}"]`);
    if (!el) return 0;
    const fr = this.flow.getBoundingClientRect();
    let x;
    const loc = pos.offset > 0 ? locate(el, pos.offset) : null;
    if (loc) {
      const r = document.createRange();
      try { r.setStart(loc.node, loc.offset); r.setEnd(loc.node, Math.min(loc.node.data.length, loc.offset + 1)); } catch { /* clamp */ }
      const rects = r.getClientRects();
      x = (rects[0] || el.getBoundingClientRect()).left;
    } else {
      const rects = el.getClientRects();
      x = (rects[0] || el.getBoundingClientRect()).left;
    }
    const col = Math.floor((x - fr.left + 1) / this.geo.step);
    return Math.max(0, Math.min(this.screens - 1, Math.floor(col / this.cols)));
  }

  /** The first character on the current screen. */
  startPos() {
    const vr = this.viewport.getBoundingClientRect();
    for (const [dx, dy] of [[3, 6], [12, 14], [30, 30], [3, 50]]) {
      const c = caretAt(vr.left + dx, vr.top + dy);
      if (c && this.flow.contains(c.node)) { const p = pointToPos(c.node, c.offset); if (p) return { block: p.block, offset: p.offset }; }
    }
    // Fallback: the first block that reaches this screen.
    const left = vr.left - 1;
    for (const el of this.flow.querySelectorAll("[data-b]")) {
      const rects = el.getClientRects();
      for (const r of rects) if (r.right > left && r.left < vr.right) return { block: +el.dataset.b, offset: 0 };
    }
    return { block: this.book.sections[this.section]?.firstBlock ?? 0, offset: 0 };
  }
  /** The last character on the current screen (approximate, by the bottom-right corner). */
  endPos() {
    const vr = this.viewport.getBoundingClientRect();
    for (const [dx, dy] of [[6, 8], [20, 20], [40, 40], [80, 60]]) {
      const c = caretAt(vr.right - dx, vr.bottom - dy);
      if (c && this.flow.contains(c.node)) { const p = pointToPos(c.node, c.offset); if (p) return { block: p.block, offset: p.offset }; }
    }
    const sec = this.book.sections[this.section];
    if (this.screen >= this.screens - 1) { const b = this.book.blocks[sec.endBlock - 1]; return { block: b.id, offset: b.text.length }; }
    return this.startPos();
  }

  /** Blocks visible on the current screen. */
  visibleBlocks() {
    const vr = this.viewport.getBoundingClientRect(); const out = [];
    for (const el of this.flow.querySelectorAll("[data-b]")) { for (const r of el.getClientRects()) if (r.right > vr.left + 2 && r.left < vr.right - 2) { out.push(el); break; } }
    return out;
  }

  rangeFor(block, start, end) { const el = this.flow.querySelector(`[data-b="${block}"]`); return el ? rangeIn(el, start, end) : null; }

  // ---- page numbers ----------------------------------------------------------------------------
  totalPages() {
    let n = 0, measured = 0, chars = 0;
    for (const [i, c] of this.counts) { n += c; measured++; chars += this.book.sections[i].end - this.book.sections[i].start + 1; }
    const all = this.book.sections.length;
    if (measured >= all) return { total: n, exact: true };
    const perChar = chars ? n / chars : 1 / 1500;
    let est = n;
    for (const s of this.book.sections) if (!this.counts.has(s.index)) est += Math.max(1, Math.round((s.end - s.start + 1) * perChar));
    return { total: est, exact: false };
  }
  pageNumber() {
    let before = 0; const { exact } = this.totalPages();
    let perChar = null;
    for (let i = 0; i < this.section; i++) {
      if (this.counts.has(i)) before += this.counts.get(i);
      else { if (perChar == null) { let n = 0, c = 0; for (const [k, v] of this.counts) { n += v; c += this.book.sections[k].end - this.book.sections[k].start + 1; } perChar = c ? n / c : 1 / 1500; } before += Math.max(1, Math.round((this.book.sections[i].end - this.book.sections[i].start + 1) * perChar)); }
    }
    const first = before + this.screen * this.cols + 1;
    return { first, last: Math.min(before + this.pages, first + this.cols - 1), exact, inChapterLeft: Math.max(0, this.pages - (this.screen + 1) * this.cols) };
  }
  pagesBeforeSection(i) { let n = 0; for (let k = 0; k < i; k++) n += this.counts.get(k) ?? 0; return n; }

  /** Measures every chapter in idle time with an off-screen copy of the page. */
  measureAll() {
    cancelIdle(this.measureJob);
    const probe = this.frame.cloneNode(false);
    const vp = this.viewport.cloneNode(false), fl = this.flow.cloneNode(false);
    vp.append(fl); probe.append(vp);
    Object.assign(probe.style, { position: "absolute", left: "-99999px", top: "0", width: this.geo.W + "px", height: this.geo.H + "px", visibility: "hidden", pointerEvents: "none" });
    fl.style.transform = "none";
    this.root.append(probe);
    const sig = this.sig;
    const queue = this.book.sections.map((s) => s.index).filter((i) => !this.counts.has(i));
    const step = (deadline) => {
      if (sig !== this.sig || !probe.isConnected) { probe.remove(); return; }
      while (queue.length && (deadline.timeRemaining() > 4 || deadline.didTimeout)) {
        const i = queue.shift(); const sec = this.book.sections[i];
        fl.replaceChildren(renderRange(this.book, sec.firstBlock, sec.endBlock, { bionic: this.bionic, resUrl: null }));
        const w = fl.scrollWidth;
        this.counts.set(i, Math.max(1, Math.round((w + this.geo.gap) / this.geo.step)));
        if (deadline.didTimeout) break;
      }
      this.onCounts?.();
      if (queue.length) this.measureJob = idle(step); else probe.remove();
    };
    this.measureJob = idle(step);
  }
  destroy() { cancelIdle(this.measureJob); }
}

const idle = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 600 }) : setTimeout(() => fn({ timeRemaining: () => 12, didTimeout: false }), 30));
const cancelIdle = (id) => { if (id == null) return; if (window.cancelIdleCallback) cancelIdleCallback(id); else clearTimeout(id); };
