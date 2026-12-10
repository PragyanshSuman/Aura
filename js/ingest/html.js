// Converts (X)HTML content documents into semantic blocks.
// Keeps headings, paragraphs, verse line breaks and indents, block quotes, lists, tables,
// figures with captions, code, math (as its text/TeX), footnotes, emphasis, meaningful
// alignment and language tags. Drops fonts, sizes, colours and margins.
import { Align, BlockKind, Style } from "../core/model.js";
import { InlineBuffer, Paths } from "./assembler.js";

const BLOCK_TAGS = new Set(["address", "article", "aside", "blockquote", "center", "dd", "details", "dialog", "div", "dl", "dt",
  "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header",
  "hgroup", "hr", "li", "main", "menu", "nav", "ol", "p", "pre", "section", "table", "ul", "body",
  "summary", "lg", "poem", "stanza"]);
const VERSE_CLASS = /(^|[\s:_-])(poem|poetry|verse|stanza|lyrics?|song|lines|lg|z3998:verse|z3998:poem)($|[\s:_-])/;
const LINE_CLASS = /(^|\s)(line|verse-line|l|i\d+|indent\d*|ind\d+)(\s|$)/;
const INDENT_CLASS = /(?:^|\s)(?:i|indent|ind)(\d{1,2})(?:\s|$)/;
const INDENT_STYLE = /(margin-left|padding-left|text-indent)\s*:\s*(\d+(?:\.\d+)?)em/;
const CENTER_CLASSES = new Set(["center", "centre", "centered", "centred", "textcenter", "tc", "c", "titlepage"]);
const RIGHT_CLASSES = new Set(["right", "rgt", "ralign", "textright", "signature", "sig", "dateline", "attribution"]);
const NOTE_LABEL_START = /^\s*(\[[^\]]{1,6}]|\d{1,3}[.)]|[*†‡§]+)\s*/;
const NOTE_BACKLINK_END = /\s*(↩︎?|↑|\[?back]?|Return)\s*$/i;

export const nm = (el) => (el.localName || el.nodeName || "").toLowerCase();
export const attr = (el, n) => (el.getAttribute ? el.getAttribute(n) || "" : "");
const cls = (el) => attr(el, "class").toLowerCase();
const isText = (n) => n.nodeType === 3 || n.nodeType === 4;
const isEl = (n) => n.nodeType === 1;
const kids = (el) => [...(el.children || [])];
const epubType = (el) => (attr(el, "epub:type") || (el.getAttributeNS ? el.getAttributeNS("http://www.idpf.org/2007/ops", "type") || "" : "")).toLowerCase();
const langOf = (el) => attr(el, "xml:lang") || (el.getAttributeNS ? el.getAttributeNS("http://www.w3.org/XML/1998/namespace", "lang") : "") || attr(el, "lang") || null;
const textOf = (el) => el.textContent || "";

export class HtmlExtractor {
  constructor(out, docPath, resources, noteKeys) {
    this.out = out; this.docPath = docPath; this.resources = resources; this.noteKeys = noteKeys;
    this.loose = new InlineBuffer(); this.looseCtx = { quote: 0, list: 0, align: Align.START, lang: null, verse: false };
    this.pendingImages = [];
  }

  extract(body) {
    this.out.anchor(this.docPath);
    this.walkChildren(body, { quote: 0, list: 0, align: Align.START, lang: langOf(body), verse: false });
    this.flushLoose();
  }

  walkChildren(el, ctx) {
    for (const node of el.childNodes) {
      if (isText(node)) {
        if (node.data.trim()) { this.looseCtx = ctx; this.inline(node, this.loose, 0, ctx.lang); }
      } else if (isEl(node)) {
        if (this.isHidden(node)) continue;
        if (this.isBlockLevel(node)) { this.flushLoose(); this.block(node, ctx); }
        else { this.looseCtx = ctx; this.inline(node, this.loose, 0, ctx.lang); }
      }
    }
  }

  flushLoose() {
    if (!this.loose.isBlank()) {
      const c = this.looseCtx;
      const kind = c.verse ? BlockKind.VERSE : c.quote > 0 ? BlockKind.QUOTE : BlockKind.PARA;
      this.out.addFrom(kind, this.loose, { level: c.quote, align: c.align, lang: c.lang });
    } else this.loose.clear();
    this.emitPendingImages();
  }

  block(el, parent) {
    this.recordAnchor(el);
    const name = nm(el);
    const ctx = { ...parent, align: this.alignOf(el) ?? parent.align, lang: langOf(el) ?? parent.lang };
    const key = el.id ? `${this.docPath}#${el.id}` : null;
    if (key && this.noteKeys.has(key)) {
      this.captureNote(key, el);
      if (name === "aside" || epubType(el).includes("footnote")) return;
    }
    if (this.isNoteContainer(el)) {
      const inner = [...el.querySelectorAll("[id]")].find((x) => this.noteKeys.has(`${this.docPath}#${x.id}`));
      if (inner) this.captureNote(`${this.docPath}#${inner.id}`, el);
      if (name === "aside") return;
    }
    // Project Gutenberg's header and licence are not the book: the companion must never quote them.
    const gid = attr(el, "id"), gcls = attr(el, "class");
    if (gid === "pg-header" || gid === "pg-footer" || /\bpg-boilerplate\b/.test(gcls)) return;
    switch (name) {
      case "script": case "style": case "head": case "template": case "noscript": case "iframe": case "object":
      case "button": case "input": case "select": case "textarea": return;
      case "nav": { const t = epubType(el); if (t.includes("toc") || t.includes("landmarks") || t.includes("page-list")) return; break; }
      case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": {
        const buf = new InlineBuffer();
        this.inlineChildren(el, buf, 0, ctx.lang);
        const [text, runs] = buf.build();
        this.out.add(BlockKind.HEADING, text.replace(/\n/g, " "), { runs, level: +name[1], align: ctx.align, lang: ctx.lang });
        this.emitPendingImages();
        return;
      }
      case "hr": this.out.add(BlockKind.RULE, ""); return;
      case "pre": {
        const buf = new InlineBuffer();
        buf.text(textOf(el), Style.CODE, null, null, true);
        const [text, runs] = buf.build();
        this.out.add(BlockKind.CODE, text, { runs, lang: ctx.lang });
        return;
      }
      case "math": this.math(el, ctx); return;
      case "table": this.table(el, ctx); return;
      case "img": this.image(el, null); return;
      case "svg": { const im = el.querySelector("image"); if (im) this.image(im, null); return; }
      case "figure": this.figure(el, ctx); return;
      case "blockquote":
        if (this.hasBlockChildren(el)) this.walkChildren(el, { ...ctx, quote: ctx.quote + 1 });
        else this.paragraph(el, BlockKind.QUOTE, { ...ctx, quote: ctx.quote + 1 });
        return;
      case "ul": case "ol": this.list(el, ctx); return;
      case "dl":
        for (const c of kids(el)) {
          if (nm(c) === "dt") this.paragraph(c, BlockKind.PARA, ctx, Style.BOLD);
          else if (nm(c) === "dd") { if (this.hasBlockChildren(c)) this.walkChildren(c, { ...ctx, quote: ctx.quote + 1 }); else this.paragraph(c, BlockKind.QUOTE, { ...ctx, quote: ctx.quote + 1 }); }
        }
        return;
    }
    if (!ctx.verse && this.isVerse(el)) { this.verse(el, ctx); return; }
    if (name === "p" || !this.hasBlockChildren(el)) {
      const kind = ctx.verse ? BlockKind.VERSE : ctx.quote > 0 || this.isEpigraph(el) ? BlockKind.QUOTE : BlockKind.PARA;
      this.paragraph(el, kind, ctx);
    } else this.walkChildren(el, ctx);
  }

  paragraph(el, kind, ctx, extraStyle = 0) {
    const buf = new InlineBuffer();
    this.inlineChildren(el, buf, extraStyle, ctx.lang);
    this.out.addFrom(kind, buf, { level: Math.max(ctx.quote, kind === BlockKind.QUOTE ? 1 : 0), align: ctx.align, lang: ctx.lang });
    this.emitPendingImages();
  }

  list(el, ctx) {
    const ordered = nm(el) === "ol";
    let n = parseInt(attr(el, "start"), 10);
    if (!Number.isFinite(n)) n = 1;
    const type = attr(el, "type");
    for (const li of kids(el)) {
      if (nm(li) !== "li") continue;
      this.recordAnchor(li);
      const marker = ordered ? `${this.counter(n, type)}.` : "•";
      n++;
      const inner = new InlineBuffer();
      const nested = [];
      for (const node of li.childNodes) {
        const nn = isEl(node) ? nm(node) : "";
        if (isEl(node) && (nn === "ul" || nn === "ol")) nested.push(node);
        else if (isEl(node) && this.isBlockLevel(node) && nn !== "p" && nn !== "span") nested.push(node);
        else if (isEl(node) && nn === "p" && inner.isBlank()) this.inlineChildren(node, inner, 0, ctx.lang);
        else if (isEl(node) && nn === "p") nested.push(node);
        else this.inline(node, inner, 0, ctx.lang);
      }
      const [text, runs] = inner.build();
      if (text.trim()) this.out.add(BlockKind.LIST_ITEM, text, { runs, level: ctx.list + 1, marker, lang: ctx.lang });
      this.emitPendingImages();
      for (const child of nested) {
        if (nm(child) === "ul" || nm(child) === "ol") this.list(child, { ...ctx, list: ctx.list + 1 });
        else this.block(child, { ...ctx, quote: ctx.quote + 1 });
      }
    }
  }

  counter(n, type) {
    if (type === "a") return String.fromCharCode(97 + ((n - 1) % 26));
    if (type === "A") return String.fromCharCode(65 + ((n - 1) % 26));
    if (type === "i") return roman(n).toLowerCase();
    if (type === "I") return roman(n);
    return String(n);
  }

  table(el, ctx) {
    const rows = [];
    for (const tr of el.querySelectorAll("tr")) {
      if (tr.closest("table") !== el) continue;
      const cells = kids(tr).filter((c) => nm(c) === "td" || nm(c) === "th").map((c) => {
        const buf = new InlineBuffer();
        this.inlineChildren(c, buf, 0, ctx.lang);
        return { text: buf.build()[0].replace(/\n/g, " "), header: nm(c) === "th" };
      });
      if (cells.length) rows.push(cells);
    }
    const cap = el.querySelector("caption");
    if (cap) { const buf = new InlineBuffer(); this.inlineChildren(cap, buf, Style.ITALIC, ctx.lang); this.out.addFrom(BlockKind.PARA, buf, { align: Align.CENTER }); }
    if (!rows.length) return;
    if (rows.every((r) => r.length === 1)) { for (const r of rows) this.out.add(BlockKind.PARA, r[0].text, { lang: ctx.lang }); return; }
    this.out.add(BlockKind.TABLE, rows.map((r) => r.map((c) => c.text).join("\t")).join("\n"), { rows, lang: ctx.lang });
  }

  figure(el, ctx) {
    const imgs = [...el.querySelectorAll("img, image")];
    const capEl = el.querySelector("figcaption");
    let caption = null;
    if (capEl) { const b = new InlineBuffer(); this.inlineChildren(capEl, b, 0, ctx.lang); caption = b.build()[0]; }
    if (!imgs.length) { this.walkChildren(el, ctx); return; }
    imgs.forEach((img, i) => this.image(img, i === imgs.length - 1 ? caption : null));
    for (const c of kids(el)) if (c !== capEl && !c.querySelector("img, image") && nm(c) !== "img" && textOf(c).trim()) this.block(c, ctx);
  }

  image(el, caption) {
    const src = attr(el, "src") || attr(el, "xlink:href") || (el.getAttributeNS ? el.getAttributeNS("http://www.w3.org/1999/xlink", "href") || "" : "") || attr(el, "href");
    const key = Paths.resolve(this.docPath, src);
    if (!key || !this.resources.has(key)) return;
    const alt = attr(el, "alt").trim();
    this.out.add(BlockKind.IMAGE, caption ?? "", { resource: key, alt: alt || null });
  }

  emitPendingImages() {
    if (!this.pendingImages.length) return;
    const imgs = this.pendingImages;
    this.pendingImages = [];
    for (const img of imgs) this.image(img, null);
  }

  math(el, ctx) {
    const tex = [...el.querySelectorAll("annotation")].find((a) => attr(a, "encoding") === "application/x-tex")?.textContent;
    const text = (attr(el, "alttext").trim() || tex || textOf(el)).trim();
    if (text) this.out.add(BlockKind.MATH, text, { lang: ctx.lang, align: Align.CENTER });
  }

  // ---- verse
  isVerse(el) { return VERSE_CLASS.test(`${cls(el)} ${epubType(el)} ${attr(el, "role")}`.toLowerCase()); }
  isStanza(el) { return cls(el).includes("stanza") || epubType(el).includes("stanza") || nm(el) === "lg"; }
  lineLike(el) {
    const c = cls(el), n = nm(el);
    return LINE_CLASS.test(c) || n === "l" || (["div", "p", "span"].includes(n) && !el.querySelector("br") && textOf(el).length < 120);
  }
  verse(el, ctx) {
    const children = kids(el);
    const stanzas = children.filter((c) => ["div", "p", "section", "lg", "span"].includes(nm(c)) && (this.isStanza(c) || c.querySelector("br") || kids(c).filter((x) => this.lineLike(x)).length >= 2));
    const vctx = { ...ctx, verse: true };
    if (stanzas.length >= 2 || (stanzas.length === 1 && children.length === 1)) {
      for (const c of children) {
        this.recordAnchor(c);
        if (stanzas.includes(c)) this.emitStanza(c, vctx);
        else if (textOf(c).trim()) { if (/^h[1-6]$/.test(nm(c))) this.block(c, ctx); else this.emitStanza(c, vctx); }
      }
    } else this.emitStanza(el, vctx);
  }
  emitStanza(el, ctx) {
    const buf = new InlineBuffer();
    this.verseLines(el, buf, ctx.lang);
    this.out.addFrom(BlockKind.VERSE, buf, { level: ctx.quote, align: ctx.align, lang: ctx.lang });
    this.emitPendingImages();
  }
  verseLines(el, buf, lang) {
    for (const node of el.childNodes) {
      if (isText(node)) {
        const raw = node.data;
        if (buf.atLineStart()) {
          const lead = raw.match(/^[  ]*/)[0];
          const nb = (lead.match(/ /g) || []).length;
          if (nb >= 2) buf.indentCurrentLine(Math.floor(nb / 2));
          buf.text(raw.replace(/^[  ]+/, ""), 0, null, lang);
        } else buf.text(raw, 0, null, lang);
      } else if (isEl(node)) {
        if (this.isHidden(node)) continue;
        this.recordAnchor(node);
        const name = nm(node);
        if (name === "br") buf.lineBreak();
        else if (["div", "p", "l"].includes(name) || (name === "span" && this.lineLike(node) && LINE_CLASS.test(cls(node)))) {
          if (buf.length > 0) buf.lineBreak();
          buf.indentCurrentLine(this.indentOf(node));
          this.verseLines(node, buf, langOf(node) ?? lang);
          buf.lineBreak();
        } else this.inline(node, buf, 0, lang);
      }
    }
  }
  indentOf(el) {
    const m = INDENT_CLASS.exec(cls(el));
    if (m) return Math.min(12, parseInt(m[1], 10) || 0);
    const s = INDENT_STYLE.exec(attr(el, "style").toLowerCase());
    if (s) return Math.max(0, Math.min(12, Math.round(parseFloat(s[2]) || 0)));
    return 0;
  }

  // ---- inline
  inlineChildren(el, buf, style, lang) { for (const n of el.childNodes) this.inline(n, buf, style, lang); }

  inline(node, buf, style, lang, link = null) {
    if (isText(node)) { buf.text(node.data, style, link, lang); return; }
    if (!isEl(node) || this.isHidden(node)) return;
    this.recordAnchor(node);
    const name = nm(node);
    const l = langOf(node) ?? lang;
    let s = style | this.styleOf(node);
    switch (name) {
      case "br": buf.lineBreak(); break;
      case "img": {
        const alt = attr(node, "alt");
        if (this.isTinyImage(node) && alt.trim()) buf.text(alt, s, link, l); else this.pendingImages.push(node);
        break;
      }
      case "svg": { const im = node.querySelector("image"); if (im) this.pendingImages.push(im); break; }
      case "script": case "style": case "rt": case "rp": break;
      case "math": buf.text(attr(node, "alttext").trim() || textOf(node), s | Style.ITALIC, link, l); break;
      case "a": {
        const href = attr(node, "href");
        const target = href ? this.linkFor(href) : null;
        if (target && target.startsWith("fn:")) s |= Style.SUP;
        for (const c of node.childNodes) this.inline(c, buf, s, l, target ?? link);
        break;
      }
      case "q":
        buf.text("“", s, link, l); for (const c of node.childNodes) this.inline(c, buf, s, l, link); buf.text("”", s, link, l);
        break;
      default: for (const c of node.childNodes) this.inline(c, buf, s, l, link);
    }
  }

  linkFor(href) {
    if (/^(https?:|mailto:)/.test(href)) return href;
    const key = Paths.resolveLink(this.docPath, href);
    if (!key) return null;
    return this.noteKeys.has(key) ? `fn:${key}` : `#${key}`;
  }

  captureNote(key, el) {
    if (this.out.notes[key]) return;
    const buf = new InlineBuffer();
    this.inlineChildren(el, buf, 0, null);
    const [text, runs] = buf.build();
    const cleaned = text.replace(NOTE_LABEL_START, "").replace(NOTE_BACKLINK_END, "").trim();
    if (cleaned) {
      const shift = Math.max(0, text.indexOf(cleaned));
      const r = [];
      for (const x of runs) {
        const s = Math.min(Math.max(x.start - shift, 0), cleaned.length), e = Math.min(Math.max(x.end - shift, 0), cleaned.length);
        if (e > s && x.link == null) r.push({ ...x, start: s, end: e });
      }
      this.out.notes[key] = { text: cleaned, runs: r };
    }
    this.pendingImages = [];
  }

  recordAnchor(el) {
    if (el.id) this.out.anchor(`${this.docPath}#${el.id}`);
    const name = attr(el, "name");
    if (nm(el) === "a" && name) this.out.anchor(`${this.docPath}#${name}`);
  }

  styleOf(el) {
    let s = 0;
    switch (nm(el)) {
      case "em": case "i": case "cite": case "dfn": case "var": s = Style.ITALIC; break;
      case "strong": case "b": s = Style.BOLD; break;
      case "sup": s = Style.SUP; break;
      case "sub": s = Style.SUB; break;
      case "code": case "kbd": case "samp": case "tt": s = Style.CODE; break;
      case "u": case "ins": s = Style.UNDERLINE; break;
      case "s": case "strike": case "del": s = Style.STRIKE; break;
    }
    const c = cls(el), parts = c.split(" "), span = nm(el) === "span";
    if (c.includes("smcap") || c.includes("small-caps") || c.includes("smallcaps") || c.includes("sc ") || c === "sc") s |= Style.SMALLCAPS;
    if (parts.some((p) => p === "italic" || p === "it" || (p === "i" && span))) s |= Style.ITALIC;
    if (parts.some((p) => p === "bold" || (p === "b" && span))) s |= Style.BOLD;
    const st = attr(el, "style").toLowerCase().replace(/ /g, "");
    if (st) {
      if (st.includes("font-style:italic")) s |= Style.ITALIC;
      if (st.includes("font-weight:bold") || /font-weight:[6-9]00/.test(st)) s |= Style.BOLD;
      if (st.includes("font-variant:small-caps")) s |= Style.SMALLCAPS;
    }
    return s;
  }

  alignOf(el) {
    if (nm(el) === "center") return Align.CENTER;
    const st = attr(el, "style").toLowerCase().replace(/ /g, "");
    if (st.includes("text-align:center")) return Align.CENTER;
    if (st.includes("text-align:right") || st.includes("text-align:end")) return Align.END;
    const a = attr(el, "align").toLowerCase();
    if (a === "center") return Align.CENTER;
    if (a === "right") return Align.END;
    const c = cls(el).split(/[ _-]/);
    if (c.some((x) => CENTER_CLASSES.has(x))) return Align.CENTER;
    if (c.some((x) => RIGHT_CLASSES.has(x))) return Align.END;
    return null;
  }

  isEpigraph(el) { return cls(el).includes("epigraph") || epubType(el).includes("epigraph"); }
  isNoteContainer(el) {
    const t = epubType(el) + " " + attr(el, "role");
    if (t.includes("footnote") || t.includes("endnote") || t.includes("rearnote")) return true;
    return cls(el).split(" ").some((x) => x === "footnote" || x === "endnote" || x === "note");
  }
  isHidden(el) {
    if (el.hasAttribute && el.hasAttribute("hidden")) return true;
    const st = attr(el, "style").toLowerCase().replace(/ /g, "");
    if (st.includes("display:none") || st.includes("visibility:hidden")) return true;
    return epubType(el).includes("pagebreak") && !textOf(el).trim();
  }
  isTinyImage(el) {
    const w = parseInt(attr(el, "width").replace(/\D/g, ""), 10), h = parseInt(attr(el, "height").replace(/\D/g, ""), 10);
    return (w > 0 && w <= 48) || (h > 0 && h <= 48);
  }
  hasBlockChildren(el) { return kids(el).some((c) => this.isBlockLevel(c) && !this.isHidden(c)); }
  isBlockLevel(el) {
    const n = nm(el);
    if (BLOCK_TAGS.has(n)) return true;
    if (n === "math") return attr(el, "display") === "block";
    return n === "svg";
  }
}

function roman(n) {
  const v = [1000, 900, 500, 400, 100, 90, 50, 40, 10, 9, 5, 4, 1], s = ["M", "CM", "D", "CD", "C", "XC", "L", "XL", "X", "IX", "V", "IV", "I"];
  let x = n, out = "";
  for (let i = 0; i < v.length; i++) while (x >= v[i]) { out += s[i]; x -= v[i]; }
  return out;
}
