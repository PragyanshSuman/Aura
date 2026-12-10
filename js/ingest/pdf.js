// PDFs: positioned lines come from pdf.js; PdfRepair turns them into semantic blocks.
// It removes running headers/footers and page numbers, fixes ligatures, rejoins words
// hyphenated across lines, drops ornament noise, rebuilds paragraphs across page breaks
// and promotes large short lines to headings. Scanned books get conservative OCR clean-up
// and a low quality score, so they open in Original layout.
import { Align, BlockKind, SourceFormat } from "../core/model.js";
import { BookAssembler, IngestError, assemble, titleFromFileName } from "./assembler.js";

const LIGATURES = { "ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st" };
const HYPHENS = "-­‐‑";
const PAGE_NUMBER = /^[-–—\s]*(page\s*)?([0-9]{1,4}|[ivxlcdm]{1,7})[-–—\s]*$/i;
const LEADING_JUNK = /^(?:[\s.,~^\-–—>=:;'`!_|*•·<\\/]|\d\))+(?=[\p{Lu}“"‘])/u;
const median = (v) => { if (!v.length) return 0; const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const isLetter = (c) => /\p{L}/u.test(c);
const isLower = (c) => !!c && c !== c.toUpperCase() && c === c.toLowerCase();
const isUpper = (c) => !!c && c !== c.toLowerCase() && c === c.toUpperCase();

export function fixLigatures(s) { let o = s; for (const [k, v] of Object.entries(LIGATURES)) if (o.includes(k)) o = o.split(k).join(v); return o.replace(/ /g, " "); }
const cleanLine = (s) => s.replace(/\s+/g, " ").trim().replace(LEADING_JUNK, "");
const endsWithHyphen = (s) => s.length >= 2 && HYPHENS.includes(s[s.length - 1]) && isLetter(s[s.length - 2]);
function isNoise(t) {
  const s = t.trim();
  if (!s) return true;
  const letters = [...s].filter(isLetter).length;
  return s.length <= 30 && letters / s.length < 0.4 && !PAGE_NUMBER.test(s);
}
const looksGarbled = (w) => /[~^|\\{}<>@�]/.test(w) || /[a-z][0-9]|[0-9][a-z]/.test(w);

export function fixOcr(text) {
  let t = text;
  t = t.replace(/(?<=[\p{L}\s-]|^)n1(?=\p{Ll})/gu, "m");
  t = t.replace(/(?<=\p{Ll})1(?=\p{Ll})/gu, "i");
  t = t.replace(/(?<=\s|^|[“"])'v(?=\p{Ll}{2})/gu, "w");
  t = t.replace(/\bI (\d{3})\b/g, "1$1");
  t = t.replace(/\b(?:\p{Lu} ){2,}\p{Lu}\b/gu, (m) => m.replace(/ /g, ""));
  t = t.replace(/\s+([.,;:!?])(?=\s|$)/g, "$1");
  t = t.replace(/(?<=\s|^)[~^|<>\\{}]+(?=\s|$)/g, "");
  t = t.replace(/�/g, "");
  return t.replace(/\s{2,}/g, " ").trim();
}
const endsParagraph = (l, right, size) => { const t = l.text.trimEnd(); return l.endX < right - size * 3 && /[.?!"”:]$/.test(t); };
const startsParagraph = (l, left, size) => l.x - left > size * 0.8 || isUpper(l.text[0]);
const furnitureKey = (s) => [...s.toLowerCase()].filter(isLetter).join("");

function runningFurniture(pages) {
  if (pages.length < 4) return new Set();
  const counts = new Map();
  for (const p of pages) {
    const band = p.lines.filter((l) => l.y < p.height * 0.18 || l.y > p.height * 0.8);
    for (const k of new Set(band.map((l) => furnitureKey(l.text)))) if (k.length >= 3) counts.set(k, (counts.get(k) || 0) + 1);
  }
  return new Set([...counts].filter(([, v]) => v >= Math.max(3, Math.floor(pages.length / 12))).map(([k]) => k));
}

function isFurniture(l, i, lines, page, furniture, gap, body) {
  const top = l.y < page.height * 0.18, bottom = l.y > page.height * 0.8;
  if (!top && !bottom) return false;
  const t = l.text.trim();
  if (PAGE_NUMBER.test(t)) return true;
  const words = t.split(" ").length;
  if (furniture.has(furnitureKey(t)) && words <= 8) return true;
  const short = words <= 7 && !t.endsWith(".") && l.fontSize <= body * 1.25;
  if (top && i === 0 && short && lines.length > 1 && lines[1].y - l.y > gap * 1.35) return true;
  if (bottom && i === lines.length - 1 && short && i > 0 && l.y - lines[i - 1].y > gap * 1.35) return true;
  return false;
}

/** pages: [{index, width, height, lines:[{text,x,y,endX,fontSize}], hasImage}] */
export function pdfRepair(id, pages, title, author = "") {
  const textPages = pages.filter((p) => p.lines.reduce((s, l) => s + l.text.length, 0) > 40).length;
  const imagePages = pages.filter((p) => p.hasImage).length;
  const scannedRatio = pages.length ? 1 - textPages / pages.length : 1;
  const ocr = pages.length > 0 && imagePages >= pages.length * 0.8 && textPages >= pages.length * 0.5;
  const furniture = runningFurniture(pages);
  const bodySize = median(pages.flatMap((p) => p.lines.map((l) => l.fontSize)));
  const asm = new BookAssembler();
  asm.startSection(title);
  let para = "", paraIsHeading = false, lastLine = null, lastPageIndex = -1, pagesInSection = 0, garbage = 0, words = 0;
  const flush = () => {
    if (!para.trim()) { para = ""; return; }
    let text = para.trim();
    if (ocr) text = fixOcr(text);
    if (!paraIsHeading && /^([0-9]{1,4}|[ivx]{1,5})$/.test(text)) { para = ""; return; }
    if (paraIsHeading) { asm.startSection(text.slice(0, 80)); pagesInSection = 0; asm.add(BlockKind.HEADING, text, { level: 2, align: Align.CENTER }); }
    else asm.add(BlockKind.PARA, text);
    para = ""; paraIsHeading = false;
  };
  for (const page of pages) {
    const cleaned = page.lines.map((l) => ({ ...l, text: cleanLine(fixLigatures(l.text)) })).filter((l) => l.text.trim());
    const gaps = [];
    for (let i = 1; i < cleaned.length; i++) { const g = cleaned[i].y - cleaned[i - 1].y; if (g > 0) gaps.push(g); }
    const lineGap = median(gaps) > 0 ? median(gaps) : bodySize * 1.2;
    const lines = cleaned.filter((l, i) => !isFurniture(l, i, cleaned, page, furniture, lineGap, bodySize) && !isNoise(l.text));
    if (page.index !== lastPageIndex) {
      pagesInSection++;
      if (pagesInSection > 25 && !para) { asm.startSection(`Pages ${page.index + 1}–`); pagesInSection = 0; }
    }
    const xs = lines.map((l) => l.x).sort((a, b) => a - b), ex = lines.map((l) => l.endX).sort((a, b) => a - b);
    const leftEdge = xs.length ? xs[Math.floor(xs.length / 5)] : 0;
    const rightEdge = ex.length ? ex[Math.floor((ex.length * 4) / 5)] : page.width;
    for (const line of lines) {
      const t = line.text.trim();
      for (const w of t.split(" ")) { words++; if (looksGarbled(w)) garbage++; }
      const heading = line.fontSize >= bodySize * 1.3 && t.length < 90;
      const prev = lastLine;
      let newPara;
      if (!prev) newPara = true;
      else if (heading !== paraIsHeading) newPara = true;
      else if (page.index !== lastPageIndex) newPara = endsParagraph(prev, rightEdge, bodySize) && startsParagraph(line, leftEdge, bodySize);
      else if (line.y - prev.y > lineGap * 1.45) newPara = true;
      else if (line.x - leftEdge > bodySize * 0.8 && !heading) newPara = true;
      else newPara = endsParagraph(prev, rightEdge, bodySize) && !heading;
      if (newPara) { flush(); paraIsHeading = heading; }
      if (!para) para = t;
      else if (endsWithHyphen(para) && isLower(t[0])) {
        const soft = para[para.length - 1] !== "-";
        para = para.slice(0, -1);
        if (!soft && para.endsWith("-")) para += "-";
        para += t;
      } else para += " " + t;
      lastLine = line; lastPageIndex = page.index;
    }
  }
  flush();
  const garbageRatio = words ? garbage / words : 0;
  let quality = Math.min(1, Math.max(0, 1 - scannedRatio * 1.2 - garbageRatio * 8));
  const notes = [];
  if (ocr) { quality = Math.min(quality, 0.45); notes.push("This PDF is a scanned book, so Aura shows its printed pages exactly as they are. The Aura layout uses the scanner's recognised text, which can contain mistakes."); }
  else if (scannedRatio > 0.3) notes.push("Scanned pages have no text layer; showing the original pages.");
  if (asm.blockCount === 0) asm.add(BlockKind.PARA, "This PDF has no text layer. It opens in Original layout, showing its printed pages.");
  return { book: assemble(asm, id, { title, author }, SourceFormat.PDF, quality, notes), resources: {} };
}

let pdfjsPromise = null;
/** Options every getDocument call shares: fonts and character maps come from the vendored copy. */
export const pdfOptions = (data) => ({ data, isEvalSupported: false, cMapUrl: new URL("../../vendor/pdfjs/cmaps/", import.meta.url).href, cMapPacked: true, standardFontDataUrl: new URL("../../vendor/pdfjs/standard_fonts/", import.meta.url).href });
export function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import("../../vendor/pdfjs/pdf.min.mjs").then((m) => {
      m.GlobalWorkerOptions.workerSrc = new URL("../../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
      return m;
    });
  }
  return pdfjsPromise;
}

/** Extracts positioned lines with pdf.js, then repairs the layout. */
export async function ingestPdf(bytes, id, name, onProgress) {
  const pdfjs = await loadPdfJs();
  let doc;
  try { doc = await pdfjs.getDocument(pdfOptions(bytes.slice())).promise; }
  catch (e) {
    if (e?.name === "PasswordException") throw new IngestError("This PDF is password-protected.", "DRM");
    throw new IngestError("This PDF is damaged and can't be opened.", "UNREADABLE");
  }
  const info = (await doc.getMetadata().catch(() => null))?.info || {};
  const title = (info.Title || "").trim() || titleFromFileName(name);
  const author = (info.Author || "").trim();
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    // Group text items into lines by baseline.
    const items = tc.items.filter((it) => it.str !== undefined).map((it) => {
      const [a, b, , d, e, f] = it.transform;
      const size = Math.hypot(a, b) || Math.abs(d) || 10;
      return { str: it.str, x: e, y: vp.height - f, w: it.width, size, eol: it.hasEOL };
    });
    items.sort((p, q) => (Math.abs(p.y - q.y) > Math.min(p.size, q.size) * 0.4 ? p.y - q.y : p.x - q.x));
    const lines = [];
    let cur = null;
    for (const it of items) {
      if (!it.str && !it.eol) continue;
      if (cur && Math.abs(it.y - cur.y) <= Math.max(2, Math.min(it.size, cur.fontSize) * 0.4)) {
        const gap = it.x - cur.endX;
        if (it.str) { cur.text += (gap > it.size * 0.15 && !cur.text.endsWith(" ") && !it.str.startsWith(" ") ? " " : "") + it.str; cur.endX = Math.max(cur.endX, it.x + it.w); }
      } else {
        if (cur && cur.text.trim()) lines.push(cur);
        cur = it.str ? { text: it.str, x: it.x, y: it.y, endX: it.x + it.w, fontSize: it.size } : null;
      }
    }
    if (cur && cur.text.trim()) lines.push(cur);
    let hasImage = false;
    try {
      const ops = await page.getOperatorList();
      const imgOps = new Set([pdfjs.OPS.paintImageXObject, pdfjs.OPS.paintInlineImageXObject, pdfjs.OPS.paintJpegXObject].filter(Boolean));
      hasImage = ops.fnArray.some((f) => imgOps.has(f));
    } catch { /* ignore */ }
    pages.push({ index: n - 1, width: vp.width, height: vp.height, lines, hasImage });
    page.cleanup();
    onProgress?.(n / doc.numPages);
  }
  const res = pdfRepair(id, pages, title, author);
  await doc.destroy();
  return res;
}
