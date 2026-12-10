// Entry point of the ingestion pipeline: detect → extract → repair → normalise.
// (Indexing for the companion happens separately, in a worker.)
import { IngestError, decodeText, latin1 } from "./assembler.js";
import { ingestEpub } from "./epub.js";
import { ingestDocx, ingestHtmlFile, ingestMarkdown, ingestPlainText } from "./textformats.js";
import { ingestPdf } from "./pdf.js";

export async function bookId(bytes) {
  const d = await crypto.subtle.digest("SHA-1", bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

function looksLikeText(bytes) {
  const n = Math.min(bytes.length, 4096);
  if (!n) return false;
  let bad = 0;
  for (let i = 0; i < n; i++) { const b = bytes[i]; if (b === 0) return false; if (b < 9 || (b >= 0x0e && b <= 0x1f)) bad++; }
  return bad < Math.floor(n / 100) + 1;
}

export function detect(bytes, fileName) {
  const name = fileName.toLowerCase();
  const head = latin1(bytes.subarray(0, 120));
  if (head.startsWith("%PDF")) return "PDF";
  if (head.startsWith("PK") && (head.includes("application/epub+zip") || name.endsWith(".epub") || name.endsWith(".kepub"))) return "EPUB";
  if (head.startsWith("PK") && name.endsWith(".docx")) return "DOCX";
  if (head.startsWith("PK")) return latin1(bytes.subarray(0, 4000)).includes("word/") ? "DOCX" : "EPUB";
  if (bytes.length > 68) { const t = latin1(bytes.subarray(60, 68)); if (t === "BOOKMOBI" || t === "TEXtREAd") return "MOBI"; }
  if (/\.(azw3?|mobi|kfx)$/.test(name)) return "MOBI";
  if (/\.(md|markdown)$/.test(name)) return "MARKDOWN";
  if (/\.(html?|xhtml)$/.test(name)) return "HTML";
  const h = head.trimStart().toLowerCase();
  if (h.startsWith("<!doctype html") || h.startsWith("<html")) return "HTML";
  if (name.endsWith(".txt") || looksLikeText(bytes)) return "TXT";
  return "UNKNOWN";
}

/** Returns { book, resources: {key: Uint8Array}, original?: {...} } */
export async function ingest(bytes, fileName, onProgress) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const id = await bookId(u8);
  switch (detect(u8, fileName)) {
    case "EPUB": return ingestEpub(u8, id);
    case "DOCX": return ingestDocx(u8, id, fileName);
    case "MARKDOWN": return ingestMarkdown(decodeText(u8), id, fileName);
    case "HTML": return ingestHtmlFile(decodeText(u8), id, fileName);
    case "TXT": return ingestPlainText(decodeText(u8), id, fileName);
    case "PDF": return ingestPdf(u8, id, fileName, onProgress);
    case "MOBI": throw new IngestError("Kindle files (MOBI/AZW) aren't supported yet. Convert DRM-free copies to EPUB (for example with Calibre) and import that.");
    default: throw new IngestError("Aura doesn't recognise this file type.");
  }
}
