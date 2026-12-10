// EPUB 2/3: OPF metadata, series, TDMRep opt-out, DRM refusal, fixed-layout detection,
// nav/NCX table of contents, footnotes and non-linear endnote documents.
import { LayoutKind, SourceFormat } from "../core/model.js";
import { BookAssembler, IngestError, Paths, decodeText, qualityScore } from "./assembler.js";
import { HtmlExtractor, attr, nm } from "./html.js";
import { unzip } from "./zip.js";

const FONT_OBFUSCATION = new Set(["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"]);
const NOTE_LABEL = /^\[?\(?([0-9]{1,3}|[*†‡§¶]{1,3}|[a-z])\)?]?$/;
const RES_EXT = /\.(jpe?g|png|gif|webp|svg|bmp)$/i;

const byTag = (root, local) => [...root.getElementsByTagName("*")].filter((e) => nm(e) === local.toLowerCase() || e.tagName === local);
const first = (root, local) => byTag(root, local)[0] ?? null;

export function parseXml(bytes) {
  const text = (typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes)).replace(/^﻿/, "");
  return new DOMParser().parseFromString(text, "application/xml");
}

/** Well-formed XHTML parses best as XML; fall back to the HTML parser. */
export function parseHtml(bytes, path) {
  const text = decodeText(bytes);
  if (path.endsWith(".xhtml") || text.trimStart().startsWith("<?xml")) {
    const doc = new DOMParser().parseFromString(text.replace(/^﻿/, ""), "application/xhtml+xml");
    if (!doc.getElementsByTagName("parsererror").length && first(doc, "body")) return doc;
  }
  return new DOMParser().parseFromString(text, "text/html");
}

export async function ingestEpub(bytes, id) {
  let zip;
  try { zip = await unzip(bytes); } catch (e) { if (e instanceof IngestError) throw e; throw new IngestError("This EPUB is damaged and can't be opened.", "UNREADABLE"); }
  checkDrm(zip);
  const containerBytes = zip["META-INF/container.xml"];
  if (!containerBytes) throw new IngestError("This EPUB has no container file.", "UNREADABLE");
  const container = parseXml(containerBytes);
  const rootfile = first(container, "rootfile");
  if (!rootfile) throw new IngestError("This EPUB has no package document.", "UNREADABLE");
  const opfPath = Paths.normalise(attr(rootfile, "full-path"));
  if (!zip[opfPath]) throw new IngestError("This EPUB's package document is missing.", "UNREADABLE");
  const opf = parseXml(zip[opfPath]);

  const manifest = {};
  for (const item of byTag(opf, "item")) {
    const href = Paths.resolve(opfPath, attr(item, "href"));
    if (!href) continue;
    manifest[attr(item, "id")] = { id: attr(item, "id"), href, mediaType: attr(item, "media-type"), properties: attr(item, "properties") };
  }
  const spineRefs = byTag(opf, "itemref").map((ref) => { const m = manifest[attr(ref, "idref")]; return m ? [m, attr(ref, "linear") !== "no"] : null; })
    .filter((x) => x && (x[0].mediaType.includes("html") || /\.(x?html?)$/i.test(x[0].href)));
  const spine = spineRefs.filter((x) => x[1]).map((x) => x[0]);
  const auxiliary = spineRefs.filter((x) => !x[1]).map((x) => x[0]);
  const meta = readMeta(opf, manifest);
  const layout = byTag(opf, "meta").some((m) => attr(m, "property") === "rendition:layout" && m.textContent.trim() === "pre-paginated") ? LayoutKind.FIXED : LayoutKind.REFLOWABLE;

  const docs = new Map();
  for (const item of spine) if (zip[item.href]) docs.set(item.href, parseHtml(zip[item.href], item.href));
  const auxDocs = auxiliary.filter((i) => zip[i.href]).map((i) => [i.href, parseHtml(zip[i.href], i.href)]);
  if (!docs.size) throw new IngestError("This EPUB has no readable chapters.", "EMPTY");

  // Pass 1: which link targets are footnotes?
  const noteKeys = new Set();
  for (const [path, doc] of [...docs.entries(), ...auxDocs]) {
    for (const a of byTag(doc, "a")) {
      const href = attr(a, "href");
      if (!href || href.includes("://")) continue;
      const t = (attr(a, "epub:type") + " " + attr(a, "role")).toLowerCase();
      const c = attr(a, "class").toLowerCase();
      const label = a.textContent.trim();
      const parentSup = a.parentElement && nm(a.parentElement) === "sup";
      const looksLikeRef = t.includes("noteref") || c.includes("fnanchor") || c.includes("noteref") || c.includes("footnote") ||
        (href.includes("#") && NOTE_LABEL.test(label) && (parentSup || byTag(a, "sup").length > 0 || label.startsWith("[")));
      if (looksLikeRef) { const k = Paths.resolveLink(path, href); if (k && k.includes("#")) noteKeys.add(k); }
    }
    for (const el of doc.querySelectorAll("[id]")) {
      const t = (attr(el, "epub:type") + " " + attr(el, "role")).toLowerCase();
      if (t.includes("footnote") || t.includes("endnote") || t.includes("rearnote")) noteKeys.add(`${path}#${el.id}`);
    }
  }

  const toc = readToc(manifest, zip);
  const firstTitleForDoc = {};
  for (const t of toc) { const k = t.href.split("#")[0]; if (!(k in firstTitleForDoc)) firstTitleForDoc[k] = t.title; }

  const asm = new BookAssembler();
  const resources = new Set(Object.keys(zip).filter((p) => RES_EXT.test(p)));
  for (const [path, doc] of docs) {
    const body = first(doc, "body") || doc.documentElement;
    const h = body.querySelector("h1, h2, h3");
    asm.startSection(firstTitleForDoc[path] ?? h?.textContent.trim() ?? first(doc, "title")?.textContent.trim() ?? "", path);
    new HtmlExtractor(asm, path, resources, noteKeys).extract(body);
  }
  for (const [path, doc] of auxDocs) {
    const scratch = new BookAssembler();
    new HtmlExtractor(scratch, path, resources, noteKeys).extract(first(doc, "body") || doc.documentElement);
    for (const [k, v] of Object.entries(scratch.notes)) if (!asm.notes[k]) asm.notes[k] = v;
  }
  const tocEntries = [];
  for (const t of toc) {
    const block = asm.anchors[t.href] ?? asm.anchors[t.href.split("#")[0]];
    if (block == null) continue;
    tocEntries.push({ title: t.title, block, level: t.level });
    if (t.level <= 1) asm.startSectionAt(block, t.title, t.href.split("#")[0]);
  }
  asm.toc.push(...tocEntries.sort((a, b) => a.block - b.block));

  const [blocks, sections, tocOut] = asm.build(meta.title);
  if (!blocks.length) throw new IngestError("This EPUB has no text Aura can read.", "EMPTY");
  const used = new Set(blocks.map((b) => b.resource).filter(Boolean));
  if (meta.cover) used.add(meta.cover);
  const [quality, notes] = qualityScore(blocks, sections, layout, docs.size);
  const res = {};
  for (const k of used) if (zip[k]) res[k] = zip[k];
  // Original layout keeps the chapter documents and their styles (shown sandboxed, scripts off).
  const original = {};
  for (const [k, v] of Object.entries(zip)) if (/\.(x?html?|css)$/i.test(k) || RES_EXT.test(k)) original[k] = v;
  return {
    book: { id, meta, format: SourceFormat.EPUB, layout, sections, blocks, toc: tocOut, notes: asm.notes, anchors: asm.anchors, quality, qualityNotes: notes },
    resources: res, original,
  };
}

function checkDrm(zip) {
  const drm = () => new IngestError("This book is protected by DRM. Aura doesn't remove DRM — open it in the store's app, or import a DRM-free copy.", "DRM");
  if (zip["META-INF/rights.xml"] || zip["META-INF/sinf.xml"]) throw drm();
  if (zip["META-INF/encryption.xml"]) {
    const doc = parseXml(zip["META-INF/encryption.xml"]);
    const algos = byTag(doc, "EncryptionMethod").map((e) => attr(e, "Algorithm"));
    if (algos.some((a) => !FONT_OBFUSCATION.has(a))) throw drm();
  }
}

function readMeta(opf, manifest) {
  const dc = (tag) => (first(opf, tag)?.textContent || "").trim() || null;
  const metas = byTag(opf, "meta");
  const series = metas.find((m) => attr(m, "name") === "calibre:series")?.getAttribute("content") ?? metas.find((m) => attr(m, "property") === "belongs-to-collection")?.textContent ?? null;
  const si = metas.find((m) => attr(m, "name") === "calibre:series_index")?.getAttribute("content") ?? metas.find((m) => attr(m, "property") === "group-position")?.textContent;
  const tdm = metas.some((m) => (attr(m, "property") === "tdm:reservation" && m.textContent.trim() === "1") || (attr(m, "name") === "tdm-reservation" && attr(m, "content").trim() === "1"));
  const coverId = metas.find((m) => attr(m, "name") === "cover")?.getAttribute("content");
  const items = Object.values(manifest);
  const cover = items.find((i) => i.properties.includes("cover-image"))?.href ?? (coverId && manifest[coverId]?.href) ?? items.find((i) => i.mediaType.startsWith("image/") && /cover/i.test(i.href))?.href ?? null;
  const creators = byTag(opf, "creator").map((c) => c.textContent.trim()).filter(Boolean);
  const desc = dc("description");
  return {
    title: dc("title") ?? "Untitled", author: creators.join(", ") || "", language: dc("language"), publisher: dc("publisher"),
    description: desc ? new DOMParser().parseFromString(desc, "text/html").body.textContent.trim() : null,
    series: series?.trim() || null, seriesIndex: si != null && !isNaN(parseFloat(si)) ? parseFloat(si) : null, aiOptOut: tdm, cover,
  };
}

function readToc(manifest, zip) {
  const out = [];
  const items = Object.values(manifest);
  const nav = items.find((i) => i.properties.split(" ").includes("nav"));
  if (nav && zip[nav.href]) {
    const doc = parseHtml(zip[nav.href], nav.href);
    const navs = byTag(doc, "nav");
    const tocNav = navs.find((n) => attr(n, "epub:type").includes("toc") || attr(n, "role") === "doc-toc") ?? navs[0];
    const list = tocNav && [...tocNav.children].find((c) => nm(c) === "ol" || nm(c) === "ul");
    if (list) walkNavList(list, nav.href, 0, out);
  }
  if (!out.length) {
    const ncx = items.find((i) => i.mediaType === "application/x-dtbncx+xml");
    if (ncx && zip[ncx.href]) {
      const navMap = first(parseXml(zip[ncx.href]), "navMap");
      if (navMap) walkNcx(navMap, ncx.href, 0, out);
    }
  }
  return out;
}

function walkNavList(list, base, level, out) {
  for (const li of list.children) {
    if (nm(li) !== "li") continue;
    const a = [...li.children].find((c) => nm(c) === "a" || nm(c) === "span");
    const href = a ? attr(a, "href") : "";
    const title = a ? a.textContent.replace(/\s+/g, " ").trim() : "";
    if (href && title) { const r = Paths.resolveLink(base, href); if (r) out.push({ title, href: r, level }); }
    const sub = [...li.children].find((c) => nm(c) === "ol" || nm(c) === "ul");
    if (sub) walkNavList(sub, base, level + 1, out);
  }
}

function walkNcx(parent, base, level, out) {
  for (const np of parent.children) {
    if (nm(np) !== "navpoint") continue;
    const title = (first(np, "text")?.textContent || "").trim();
    const src = attr(first(np, "content") || np, "src");
    if (title && src) { const r = Paths.resolveLink(base, src); if (r) out.push({ title, href: r, level }); }
    walkNcx(np, base, level + 1, out);
  }
}
