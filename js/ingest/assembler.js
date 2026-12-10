// Inline accumulation and block assembly shared by every format.
import { Align, BlockKind, LayoutKind, makeBlock, blockEnd } from "../core/model.js";

export class IngestError extends Error {
  constructor(message, kind = "UNSUPPORTED") { super(message); this.kind = kind; }
}

/**
 * Accumulates inline content for one block: collapses whitespace like a browser, records
 * styled runs, and tracks line breaks (with per-line indents for verse).
 */
export class InlineBuffer {
  constructor() { this.clear(); }
  get length() { return this.sb.length; }
  isBlank() { return !this.sb.trim(); }
  atLineStart() { return !this.sb.length || this.sb[this.sb.length - 1] === "\n"; }
  text(raw, style = 0, link = null, lang = null, pre = false) {
    if (!raw) return;
    const from = this.sb.length;
    let out = "";
    let last = this.sb.length ? this.sb[this.sb.length - 1] : "";
    for (const ch of raw) {
      if (ch === "­") continue; // soft hyphen: Aura hyphenates itself
      if (pre && ch === "\n") { out += "\n"; this.indents.push(0); last = "\n"; continue; }
      if (pre) { const c = ch === "\t" ? " " : ch; out += c; last = c; continue; }
      if (/\s/.test(ch) && ch !== " ") {
        if ((this.sb.length + out.length) > 0 && last !== "\n") this.pendingSpace = true;
        continue;
      }
      if (this.pendingSpace) { out += " "; this.pendingSpace = false; }
      out += ch; last = ch;
    }
    this.sb += out;
    const to = this.sb.length;
    let s = from;
    while (s < to && this.sb[s] === " " && !pre) s++;
    if (to > s && (style !== 0 || link != null || lang != null)) this.addRun(s, to, style, link, lang);
  }
  addRun(s, e, style, link, lang) {
    const last = this.runs[this.runs.length - 1];
    const adjacent = last && (last.end === s || (last.end === s - 1 && this.sb[s - 1] === " "));
    if (last && adjacent && last.style === style && last.link === link && last.lang === lang) last.end = e;
    else this.runs.push({ start: s, end: e, style, link, lang });
  }
  lineBreak() {
    this.pendingSpace = false;
    this.sb = this.sb.replace(/ +$/, "");
    if (!this.sb.length || this.sb[this.sb.length - 1] === "\n") return;
    this.sb += "\n";
    this.indents.push(0);
  }
  indentCurrentLine(em) { if (em > 0) this.indents[this.indents.length - 1] = Math.max(this.indents[this.indents.length - 1], em); }
  /** [text, runs clipped to the trimmed text, indents per line] */
  build() {
    const sb = this.sb;
    let end = sb.length;
    while (end > 0 && (sb[end - 1] === " " || sb[end - 1] === "\n")) end--;
    let start = 0;
    while (start < end && (sb[start] === " " || sb[start] === "\n")) start++;
    const text = sb.slice(start, end);
    const runs = [];
    for (const r of this.runs) {
      const s = Math.min(Math.max(r.start - start, 0), text.length), e = Math.min(Math.max(r.end - start, 0), text.length);
      if (e > s) runs.push({ ...r, start: s, end: e });
    }
    const lineCount = (text.match(/\n/g) || []).length + 1;
    const leading = (sb.slice(0, start).match(/\n/g) || []).length;
    let li = this.indents.slice(leading, leading + lineCount);
    while (li.length < lineCount) li.push(0);
    return [text, runs, li];
  }
  clear() { this.sb = ""; this.runs = []; this.indents = [0]; this.pendingSpace = false; }
}

export const MAX_SECTION_CHARS = 60000;

/** Builds the block list with global positions, anchors and section boundaries. */
export class BookAssembler {
  constructor() {
    this.blocks = []; this.anchors = {}; this.notes = {}; this.toc = [];
    this.sectionStarts = []; this.pos = 0; this.pendingAnchors = []; this.lastKind = null;
  }
  anchor(key) { this.pendingAnchors.push(key); }
  startSection(title, href = null) { this.sectionStarts.push({ block: this.blocks.length, title, href, priority: 0 }); this.lastKind = null; }
  startSectionAt(block, title, href) { this.sectionStarts.push({ block, title, href, priority: 1 }); }
  get blockCount() { return this.blocks.length; }
  add(kind, text, o = {}) {
    if (kind !== BlockKind.RULE && kind !== BlockKind.IMAGE && kind !== BlockKind.TABLE && !text.trim()) return;
    const id = this.blocks.length;
    for (const a of this.pendingAnchors) this.anchors[a] = id;
    this.pendingAnchors = [];
    const start = this.blocks.length ? this.pos + 1 : 0;
    const align = o.align ?? Align.START;
    const lk = this.lastKind;
    const autoNoIndent = kind === BlockKind.PARA && (lk == null || lk === BlockKind.HEADING || lk === BlockKind.RULE || lk === BlockKind.IMAGE || align !== Align.START);
    this.blocks.push(makeBlock({ ...o, id, kind, section: 0, start, text, align, noIndent: !!o.noIndent || autoNoIndent }));
    this.pos = start + text.length;
    this.lastKind = kind;
  }
  addFrom(kind, buf, o = {}) {
    const [text, runs, indents] = buf.build();
    buf.clear();
    if (!text.trim()) return;
    this.add(kind, text, { ...o, runs, lineIndents: kind === BlockKind.VERSE ? indents : [] });
  }
  firstHeading(from) {
    for (let i = from; i < Math.min(this.blocks.length, from + 6); i++) if (this.blocks[i].kind === BlockKind.HEADING) return this.blocks[i].text.replace(/\n/g, " ");
    return null;
  }
  splitOversized(starts) {
    const out = [];
    starts.forEach((s, i) => {
      out.push(s);
      const end = i + 1 < starts.length ? starts[i + 1].block : this.blocks.length;
      let chars = 0, part = 2;
      for (let b = s.block; b < end; b++) {
        chars += this.blocks[b].text.length;
        if (chars > MAX_SECTION_CHARS && b + 1 < end && this.blocks[b + 1].kind !== BlockKind.LIST_ITEM) {
          const nb = this.blocks[b + 1];
          out.push({ block: b + 1, title: nb.kind === BlockKind.HEADING ? nb.text : `${s.title} (${part++})`, href: s.href });
          chars = 0;
        }
      }
    });
    return out;
  }
  /** Finalises sections: explicit starts win; otherwise one section, split by size. */
  build(fallbackTitle) {
    if (!this.blocks.length) return [[], [], []];
    const byBlock = new Map();
    for (const s of this.sectionStarts) {
      if (s.block >= this.blocks.length) continue;
      const cur = byBlock.get(s.block);
      if (!cur || s.priority > cur.priority) byBlock.set(s.block, s);
    }
    const starts = [...byBlock.values()].sort((a, b) => a.block - b.block).map((s) => ({ block: s.block, title: s.title, href: s.href }));
    if (!starts.length || starts[0].block !== 0) starts.unshift({ block: 0, title: this.firstHeading(0) ?? fallbackTitle, href: starts[0]?.href ?? null });
    const bounded = this.splitOversized(starts);
    const sections = [], out = [];
    bounded.forEach((s, i) => {
      const endBlock = i + 1 < bounded.length ? bounded[i + 1].block : this.blocks.length;
      if (endBlock <= s.block) return;
      const idx = sections.length;
      for (let b = s.block; b < endBlock; b++) out.push({ ...this.blocks[b], section: idx });
      sections.push({ index: idx, title: (s.title || "").trim() || `Section ${idx + 1}`, firstBlock: s.block, endBlock, start: this.blocks[s.block].start, end: blockEnd(this.blocks[endBlock - 1]), href: s.href ?? null });
    });
    const toc = this.toc.length ? [...this.toc] : sections.map((s) => ({ title: s.title, block: s.firstBlock, level: 0 }));
    return [out, sections, toc];
  }
}

/** Confidence that the Aura layout is faithful. */
export function qualityScore(blocks, sections, layout, sourceDocs = 1) {
  const notes = [];
  let q = 1;
  if (layout === LayoutKind.FIXED) { q = 0.2; notes.push("Fixed-layout book: shown as pages, reflow is not attempted."); }
  let textChars = 0, images = 0, replacement = 0;
  for (const b of blocks) {
    if (b.kind === BlockKind.IMAGE) images++; else textChars += b.text.length;
    for (const c of b.text) if (c === "�" || (c >= "\u0080" && c <= "\u009f")) replacement++;
  }
  if (textChars < 400 * Math.max(1, Math.floor(sourceDocs / 4)) && images > 0) { q = Math.min(q, 0.3); notes.push("Mostly images: the original layout will look better."); }
  if (blocks.length && images / blocks.length > 0.5) { q = Math.min(q, 0.4); notes.push("Picture-heavy book."); }
  if (textChars > 0 && replacement / textChars > 0.005) { q -= 0.4; notes.push("Some characters could not be decoded."); }
  if (!sections.length) q = 0;
  return [Math.min(1, Math.max(0, q)), notes];
}

export function assemble(asm, id, meta, format, quality = null, qualityNotes = []) {
  const [blocks, sections, toc] = asm.build(meta.title);
  if (!blocks.length) throw new IngestError("There's no readable text in this file.", "EMPTY");
  const [q, notes] = qualityScore(blocks, sections, LayoutKind.REFLOWABLE);
  return { id, meta: { author: "", ...meta }, format, layout: LayoutKind.REFLOWABLE, sections, blocks, toc, notes: asm.notes, anchors: asm.anchors,
    quality: quality ?? q, qualityNotes: [...qualityNotes, ...notes] };
}

// ---- paths inside zipped publications
export const Paths = {
  dir: (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : ""),
  decode(s) { try { return decodeURIComponent(s); } catch { return s; } },
  resolve(base, href) {
    if (!href || !href.trim() || href.startsWith("data:") || href.includes("://")) return null;
    const clean = this.decode(href.split("#")[0].split("?")[0]);
    if (!clean) return null;
    return this.normalise(clean.startsWith("/") ? clean.slice(1) : this.join(this.dir(base), clean));
  },
  resolveLink(base, href) {
    if (href.includes("://")) return null;
    const hi = href.indexOf("#");
    const frag = hi >= 0 ? href.slice(hi + 1) : "";
    const file = hi >= 0 ? href.slice(0, hi) : href;
    const path = file ? this.resolve(base, file) : base;
    if (path == null) return null;
    return frag ? `${path}#${this.decode(frag)}` : path;
  },
  join: (d, r) => (d ? `${d}/${r}` : r),
  normalise(p) {
    const out = [];
    for (const part of p.split("/")) { if (part === "" || part === ".") continue; if (part === "..") out.pop(); else out.push(part); }
    return out.join("/");
  },
};

/** Decodes text bytes: BOMs, declared charsets, UTF-8 with a windows-1252 fallback. */
export function decodeText(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder("utf-8").decode(bytes.subarray(3));
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  const head = latin1(bytes.subarray(0, 1024));
  const m = /encoding=["']([\w-]+)["']|charset=["']?([\w-]+)/i.exec(head);
  const declared = m ? m[1] || m[2] : null;
  if (declared && declared.toLowerCase() !== "utf-8") { try { return new TextDecoder(declared).decode(bytes); } catch { /* fall through */ } }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}

export function latin1(bytes) { let s = ""; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return s; }

export const titleFromFileName = (name) => name.split("/").pop().replace(/\.[^.]*$/, "").replace(/[_-]/g, " ").trim() || "Untitled";
