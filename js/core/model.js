// The single semantic model every source format is converted into.
// Ingestion keeps meaning (structure, emphasis, verse lines, tables, language tags,
// alignment that carries meaning) and drops presentation. Every block has a global
// character position so the companion can gate what it may see by the furthest-read point.

export const BlockKind = Object.freeze({
  HEADING: "HEADING", PARA: "PARA", VERSE: "VERSE", QUOTE: "QUOTE", LIST_ITEM: "LIST_ITEM",
  TABLE: "TABLE", IMAGE: "IMAGE", CODE: "CODE", MATH: "MATH", RULE: "RULE",
});

export const Align = Object.freeze({ START: "START", CENTER: "CENTER", END: "END" });

export const Style = Object.freeze({ ITALIC: 1, BOLD: 2, SMALLCAPS: 4, SUP: 8, SUB: 16, CODE: 32, UNDERLINE: 64, STRIKE: 128 });

export const SourceFormat = Object.freeze({ EPUB: "EPUB", PDF: "PDF", TXT: "TXT", MARKDOWN: "MARKDOWN", HTML: "HTML", DOCX: "DOCX" });
export const LayoutKind = Object.freeze({ REFLOWABLE: "REFLOWABLE", FIXED: "FIXED" });

export const QUALITY_GATE = 0.6;

/** Block end position. */
export const blockEnd = (b) => b.start + b.text.length;

/** Book length in characters. */
export const bookLength = (book) => (book.blocks.length ? blockEnd(book.blocks[book.blocks.length - 1]) : 0);

/** Index of the block containing pos (or the nearest block before it). */
export function blockAt(book, pos) {
  const blocks = book.blocks;
  if (!blocks.length) return 0;
  let lo = 0, hi = blocks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (blocks[mid].start <= pos) lo = mid; else hi = mid - 1;
  }
  return lo;
}

export const sectionAt = (book, pos) => book.blocks[blockAt(book, pos)]?.section ?? 0;

/** Plain text between two global positions; blocks are joined with newlines. */
export function bookText(book, start, end) {
  if (end <= start || !book.blocks.length) return "";
  const parts = [];
  for (let i = blockAt(book, start); i < book.blocks.length && book.blocks[i].start < end; i++) {
    const b = book.blocks[i];
    const s = Math.min(Math.max(start - b.start, 0), b.text.length);
    const e = Math.min(Math.max(end - b.start, 0), b.text.length);
    if (e > s) parts.push(b.text.slice(s, e));
  }
  return parts.join("\n");
}

/** Builds a block with defaults filled in. */
export function makeBlock(o) {
  return {
    id: o.id, kind: o.kind, section: o.section ?? 0, start: o.start ?? 0, text: o.text ?? "",
    runs: o.runs ?? [], level: o.level ?? 0, align: o.align ?? Align.START, noIndent: !!o.noIndent,
    lineIndents: o.lineIndents ?? [], marker: o.marker ?? null, resource: o.resource ?? null, alt: o.alt ?? null,
    rows: o.rows ?? [], lang: o.lang ?? null,
  };
}
