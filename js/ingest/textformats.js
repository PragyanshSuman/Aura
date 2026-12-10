// Plain text, Markdown, single HTML files and Word documents.
import { Align, BlockKind, SourceFormat, Style } from "../core/model.js";
import { BookAssembler, IngestError, Paths, assemble, titleFromFileName } from "./assembler.js";
import { HtmlExtractor } from "./html.js";
import { unzip } from "./zip.js";

export const CHAPTER_LINE = /^\s*((chapter|book|part|volume|letter|act|scene|canto|stave|section)\s+([0-9]+|[ivxlcdm]+|[a-z]+(-[a-z]+)?)\b.*|[ivxlcdm]+\.?|[0-9]{1,3}\.?)\s*$/i;
const isLower = (c) => c !== c.toUpperCase() && c === c.toLowerCase();
const hasLetter = (s) => /\p{L}/u.test(s);
const isAlnum = (c) => /[\p{L}\p{N}]/u.test(c);

/** Plain text: unwraps hard-wrapped prose, keeps verse line breaks, finds chapters. */
export function ingestPlainText(raw, id, fileName) {
  let text = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  let title = titleFromFileName(fileName), author = "";
  const sm = /\*\*\* ?START OF (THE|THIS) PROJECT GUTENBERG[^\n]*\n/i.exec(text);
  if (sm) {
    const header = text.slice(0, sm.index);
    const t = /^Title:\s*(.+)$/m.exec(header); if (t) title = t[1].trim();
    const a = /^Author:\s*(.+)$/m.exec(header); if (a) author = a[1].trim();
    text = text.slice(sm.index + sm[0].length);
  }
  const em = /\*\*\* ?END OF (THE|THIS) PROJECT GUTENBERG/i.exec(text);
  if (em) text = text.slice(0, em.index);

  const paragraphs = text.split(/\n[ \t]*\n+/).map((p) => p.replace(/\s+$/, "")).filter((p) => p.trim());
  const lens = paragraphs.flatMap((p) => p.split("\n").map((l) => l.replace(/\s+$/, "").length)).filter((n) => n > 0).sort((a, b) => a - b);
  const wrap = lens.length ? lens[Math.min(Math.floor(lens.length * 0.9), lens.length - 1)] : 0;
  const hardWrapped = wrap >= 50 && wrap <= 100;

  const asm = new BookAssembler();
  asm.startSection(title);
  for (const p of paragraphs) {
    const lines = p.split("\n");
    const first = lines[0].trim();
    if (lines.length === 1 && CHAPTER_LINE.test(first) && first.length < 60) {
      asm.startSection(first);
      asm.add(BlockKind.HEADING, first, { level: 2, align: Align.CENTER });
    } else if (lines.length <= 2 && first.length < 60 && hasLetter(first) && ![...first].some(isLower) && lines.every((l) => l.trim().length < 60)) {
      asm.add(BlockKind.HEADING, lines.map((l) => l.trim()).join(" "), { level: 3, align: Align.CENTER });
    } else if (lines.length === 1 && /^\s*([*·•]\s*){3,}\s*$/.test(first)) {
      asm.add(BlockKind.RULE, "");
    } else if (isVerse(lines, wrap, hardWrapped)) {
      const indents = lines.map((l) => Math.floor((l.length - l.replace(/^\s+/, "").length) / 2));
      const base = Math.min(...indents);
      asm.add(BlockKind.VERSE, lines.map((l) => l.trim()).join("\n"), { lineIndents: indents.map((x) => Math.max(0, Math.min(12, x - base))) });
    } else {
      const joined = hardWrapped ? joinWrapped(lines) : lines.map((l) => l.trim()).join("\n");
      const [t, runs] = underscoresToItalic(joined);
      asm.add(BlockKind.PARA, t, { runs });
    }
  }
  return { book: assemble(asm, id, { title, author }, SourceFormat.TXT), resources: {} };
}

function isVerse(lines, wrap, hardWrapped) {
  if (lines.length < 2) return false;
  const leading = lines.filter((l) => l.startsWith("  ")).length;
  if (!hardWrapped) return leading >= Math.floor(lines.length / 2) && lines.every((l) => l.trim().length < 80);
  const body = lines.slice(0, -1);
  const short = body.filter((l) => l.trim().length < wrap * 0.78).length;
  return short >= body.length * 0.75 || (leading >= Math.floor(lines.length / 2) && lines.every((l) => l.length < wrap));
}

function joinWrapped(lines) {
  let sb = "";
  for (const l of lines) {
    const t = l.trim();
    if (!sb) { sb = t; continue; }
    if (sb.endsWith("-") && t[0] && isLower(t[0]) && !sb.endsWith("--")) sb = sb.slice(0, -1) + t;
    else sb += " " + t;
  }
  return sb;
}

/** Gutenberg marks italics as _word_. */
function underscoresToItalic(s) {
  if (!s.includes("_")) return [s, []];
  let sb = "";
  const runs = [];
  let open = -1;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const before = i === 0 || !isAlnum(s[i - 1]);
    const after = i === s.length - 1 || !isAlnum(s[i + 1]);
    if (c === "_" && open < 0 && before && i + 1 < s.length && !/\s/.test(s[i + 1])) { open = sb.length; continue; }
    if (c === "_" && open >= 0 && after) { runs.push({ start: open, end: sb.length, style: Style.ITALIC, link: null, lang: null }); open = -1; continue; }
    sb += c;
  }
  return [sb, runs];
}

/** A small CommonMark subset. */
export function ingestMarkdown(raw, id, fileName) {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const asm = new BookAssembler();
  let title = titleFromFileName(fileName);
  const para = [];
  const flushPara = () => {
    if (!para.length) return;
    let sb = "";
    para.forEach((l, k) => {
      const hard = l.endsWith("  ") || l.endsWith("\\");
      sb += l.replace(/\s+$/, "").replace(/\\$/, "").trim();
      if (k < para.length - 1) sb += hard ? "\n" : " ";
    });
    const [t, runs] = mdInline(sb);
    const verse = para.length > 1 && para.slice(0, -1).every((l) => l.endsWith("  ") || l.endsWith("\\"));
    asm.add(verse ? BlockKind.VERSE : BlockKind.PARA, t, { runs });
    para.length = 0;
  };
  let sawH1 = false;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i], trimmed = line.trim();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      flushPara();
      const fence = trimmed.slice(0, 3);
      let code = "";
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) { code += lines[i] + "\n"; i++; }
      const c = code.replace(/\s+$/, "");
      asm.add(BlockKind.CODE, c, { runs: [{ start: 0, end: c.length, style: Style.CODE, link: null, lang: null }] });
    } else if (!trimmed) flushPara();
    else if (/^#{1,6}\s/.test(trimmed)) {
      flushPara();
      const level = trimmed.match(/^#+/)[0].length;
      const text = trimmed.slice(level).trim().replace(/#+$/, "").trim();
      if (level === 1 && !sawH1) { title = text; sawH1 = true; }
      if (level <= 2) asm.startSection(text);
      const [t, runs] = mdInline(text);
      asm.add(BlockKind.HEADING, t, { runs, level });
    } else if (/^([-*_])\s*(\1\s*){2,}$/.test(trimmed)) { flushPara(); asm.add(BlockKind.RULE, ""); }
    else if (trimmed.startsWith(">")) {
      flushPara();
      const quote = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) { quote.push(lines[i].trim().replace(/^>/, "").replace(/^ /, "")); i++; }
      for (const q of quote.join("\n").split(/\n\s*\n/)) { const [t, runs] = mdInline(q.split("\n").map((x) => x.trim()).join(" ")); asm.add(BlockKind.QUOTE, t, { runs, level: 1 }); }
      continue;
    } else if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      flushPara();
      const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
      const depth = Math.floor(m[1].length / 2);
      const marker = /\d/.test(m[2][0]) ? m[2].slice(0, -1) + "." : "•";
      const [t, runs] = mdInline(m[3]);
      asm.add(BlockKind.LIST_ITEM, t, { runs, level: depth + 1, marker });
    } else if (trimmed.startsWith("|") && i + 1 < lines.length && /^\|?\s*:?-{2,}/.test(lines[i + 1].trim())) {
      flushPara();
      const rows = [cells(trimmed, true)];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) { rows.push(cells(lines[i].trim(), false)); i++; }
      asm.add(BlockKind.TABLE, rows.map((r) => r.map((c) => c.text).join("\t")).join("\n"), { rows });
      continue;
    } else if (/^!\[([^\]]*)]\(([^)]*)\)$/.test(trimmed)) {
      flushPara();
      const alt = /^!\[([^\]]*)]/.exec(trimmed)[1];
      if (alt.trim()) asm.add(BlockKind.PARA, `[Image: ${alt}]`, { runs: [{ start: 0, end: alt.length + 8, style: Style.ITALIC, link: null, lang: null }], align: Align.CENTER });
    } else para.push(line);
    i++;
  }
  flushPara();
  return { book: assemble(asm, id, { title }, SourceFormat.MARKDOWN), resources: {} };
}

const cells = (row, header) => row.trim().replace(/^\|+|\|+$/g, "").split("|").map((c) => ({ text: mdInline(c.trim())[0], header }));

/** Inline markdown → [text, runs]. */
export function mdInline(s) {
  let sb = "";
  const runs = [];
  const push = (st, style, link) => {
    if (style === 0 && link == null) return;
    const last = runs[runs.length - 1];
    if (last && last.end === st && last.style === style && last.link === link) last.end = sb.length;
    else runs.push({ start: st, end: sb.length, style, link, lang: null });
  };
  const parse = (src, style, link) => {
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === "\\" && i + 1 < src.length && "\\`*_{}[]()#+-.!~|".includes(src[i + 1])) { const st = sb.length; sb += src[i + 1]; push(st, style, link); i += 2; continue; }
      if (c === "`") { const end = src.indexOf("`", i + 1); if (end > i) { const st = sb.length; sb += src.slice(i + 1, end); runs.push({ start: st, end: sb.length, style: style | Style.CODE, link, lang: null }); i = end + 1; continue; } }
      if ((c === "*" || c === "_") && src.startsWith(c + c, i)) { const end = src.indexOf(c + c, i + 2); if (end > i + 2) { parse(src.slice(i + 2, end), style | Style.BOLD, link); i = end + 2; continue; } }
      if (c === "~" && src.startsWith("~~", i)) { const end = src.indexOf("~~", i + 2); if (end > i + 2) { parse(src.slice(i + 2, end), style | Style.STRIKE, link); i = end + 2; continue; } }
      if ((c === "*" || c === "_") && i + 1 < src.length && !/\s/.test(src[i + 1])) { const end = src.indexOf(c, i + 1); if (end > i + 1 && !/\s/.test(src[end - 1])) { parse(src.slice(i + 1, end), style | Style.ITALIC, link); i = end + 1; continue; } }
      if (c === "[") {
        const close = src.indexOf("](", i);
        const paren = close > 0 ? src.indexOf(")", close) : -1;
        if (close > i && paren > close) {
          const url = src.slice(close + 2, paren).trim();
          parse(src.slice(i + 1, close), style, url.startsWith("http") || url.startsWith("mailto:") ? url : link);
          i = paren + 1; continue;
        }
      }
      const st = sb.length;
      sb += c;
      push(st, style, link);
      i++;
    }
  };
  parse(s, 0, null);
  return [sb, runs];
}

/** A single HTML file (a saved article, an exported chapter). */
export function ingestHtmlFile(text, id, fileName) {
  const doc = new DOMParser().parseFromString(text, "text/html");
  const asm = new BookAssembler();
  const title = doc.title.trim() || doc.querySelector("h1")?.textContent.trim() || titleFromFileName(fileName);
  const author = doc.querySelector("meta[name=author]")?.getAttribute("content") || "";
  const body = doc.querySelector("article") || doc.querySelector("main") || doc.body;
  asm.startSection(title);
  new HtmlExtractor(asm, "index.html", new Set(), new Set()).extract(body);
  return { book: assemble(asm, id, { title, author, language: doc.documentElement.getAttribute("lang") || null }, SourceFormat.HTML), resources: {} };
}

/** Word documents: paragraphs, headings, emphasis, lists, quotes, tables and images. */
export async function ingestDocx(bytes, id, fileName) {
  const zip = await unzip(bytes);
  const docXml = zip["word/document.xml"];
  if (!docXml) throw new IngestError("This Word file has no document body.", "UNREADABLE");
  const xml = (b) => new DOMParser().parseFromString(new TextDecoder().decode(b).replace(/^﻿/, ""), "application/xml");
  const doc = xml(docXml);
  const rels = zip["word/_rels/document.xml.rels"] ? xml(zip["word/_rels/document.xml.rels"]) : null;
  const relTargets = {};
  if (rels) for (const r of rels.getElementsByTagName("Relationship")) relTargets[r.getAttribute("Id")] = Paths.normalise("word/" + r.getAttribute("Target"));
  const core = zip["docProps/core.xml"] ? xml(zip["docProps/core.xml"]) : null;
  const title = core?.getElementsByTagName("dc:title")[0]?.textContent.trim() || titleFromFileName(fileName);
  const author = core?.getElementsByTagName("dc:creator")[0]?.textContent.trim() || "";
  const asm = new BookAssembler();
  asm.startSection(title);
  const usedImages = {};
  const body = doc.getElementsByTagName("w:body")[0];
  if (!body) throw new IngestError("This Word file has no document body.", "UNREADABLE");
  for (const el of body.children) {
    if (el.tagName === "w:p") {
      const pStyle = el.getElementsByTagName("w:pStyle")[0]?.getAttribute("w:val") || "";
      const jc = el.getElementsByTagName("w:jc")[0]?.getAttribute("w:val");
      const align = jc === "center" ? Align.CENTER : jc === "right" || jc === "end" ? Align.END : Align.START;
      const isList = el.getElementsByTagName("w:numPr").length > 0 || pStyle.startsWith("List");
      const [text, runs] = runsOf(el);
      for (const blip of el.getElementsByTagName("a:blip")) {
        const target = relTargets[blip.getAttribute("r:embed")];
        if (target && zip[target]) { usedImages[target] = zip[target]; asm.add(BlockKind.IMAGE, "", { resource: target }); }
      }
      if (!text.trim()) continue;
      const hm = /^(Heading|heading)\s?(\d)$/.exec(pStyle);
      const heading = hm ? +hm[2] : null;
      if (pStyle === "Title") asm.add(BlockKind.HEADING, text, { runs, level: 1, align: Align.CENTER });
      else if (heading != null) { if (heading <= 1) asm.startSection(text); asm.add(BlockKind.HEADING, text, { runs, level: heading, align }); }
      else if (/quote/i.test(pStyle)) asm.add(BlockKind.QUOTE, text, { runs, level: 1, align });
      else if (isList) asm.add(BlockKind.LIST_ITEM, text, { runs, level: 1, marker: "•" });
      else asm.add(BlockKind.PARA, text, { runs, align });
    } else if (el.tagName === "w:tbl") {
      const rows = [...el.getElementsByTagName("w:tr")].map((tr) => [...tr.getElementsByTagName("w:tc")].map((tc) => ({ text: [...tc.getElementsByTagName("w:p")].map((p) => runsOf(p)[0]).join(" ").trim(), header: false }))).filter((r) => r.length);
      if (rows.length) asm.add(BlockKind.TABLE, rows.map((r) => r.map((c) => c.text).join("\t")).join("\n"), { rows });
    }
  }
  return { book: assemble(asm, id, { title, author }, SourceFormat.DOCX), resources: usedImages };
}

function runsOf(p) {
  let sb = "";
  const runs = [];
  for (const r of p.getElementsByTagName("w:r")) {
    const pr = r.getElementsByTagName("w:rPr")[0];
    const on = (tag) => { const e = pr?.getElementsByTagName(tag)[0]; return !!e && !["0", "false", "none"].includes(e.getAttribute("w:val") || ""); };
    let style = 0;
    if (on("w:b")) style |= Style.BOLD;
    if (on("w:i")) style |= Style.ITALIC;
    if (on("w:u")) style |= Style.UNDERLINE;
    if (on("w:strike")) style |= Style.STRIKE;
    if (on("w:smallCaps")) style |= Style.SMALLCAPS;
    const va = pr?.getElementsByTagName("w:vertAlign")[0]?.getAttribute("w:val");
    if (va === "superscript") style |= Style.SUP; else if (va === "subscript") style |= Style.SUB;
    const st = sb.length;
    for (const c of r.children) {
      if (c.tagName === "w:t") sb += c.textContent;
      else if (c.tagName === "w:tab") sb += " ";
      else if (c.tagName === "w:br" || c.tagName === "w:cr") sb += "\n";
    }
    if (style && sb.length > st) runs.push({ start: st, end: sb.length, style, link: null, lang: null });
  }
  return [sb, runs];
}
