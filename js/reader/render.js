// Turns the semantic model into DOM. The text inside every block element is exactly the block's
// text, character for character, so positions map both ways; anything extra (list markers) is
// marked data-x and skipped when counting.
import { BlockKind, Style } from "../core/model.js";

const WORD = /[\p{L}\p{N}’']+/gu;

function styleClass(s) {
  const c = [];
  if (s & Style.ITALIC) c.push("s-i"); if (s & Style.BOLD) c.push("s-b"); if (s & Style.SMALLCAPS) c.push("s-sc");
  if (s & Style.CODE) c.push("s-code"); if (s & Style.UNDERLINE) c.push("s-u"); if (s & Style.STRIKE) c.push("s-x");
  return c.join(" ");
}

/** Appends text, optionally with bionic-style emphasis on the first part of each word. */
function emit(parent, text, bionic) {
  if (!bionic) { parent.append(text); return; }
  let last = 0;
  for (const m of text.matchAll(WORD)) {
    const w = m[0]; if (w.length < 2) continue;
    if (m.index > last) parent.append(text.slice(last, m.index));
    const k = Math.ceil(w.length * (w.length > 6 ? 0.45 : 0.5));
    const b = document.createElement("b"); b.className = "bio"; b.textContent = w.slice(0, k);
    parent.append(b, w.slice(k));
    last = m.index + w.length;
  }
  if (last < text.length) parent.append(text.slice(last));
}

/** Inline content of a block: text with its runs (styles, links, languages). */
function inline(parent, b, bionic, from = 0, to = b.text.length) {
  const text = b.text;
  let pos = from;
  const runs = b.runs.filter((r) => r.end > from && r.start < to);
  for (const r of runs) {
    const s = Math.max(r.start, from), e = Math.min(r.end, to);
    if (s > pos) emit(parent, text.slice(pos, s), bionic);
    let el;
    if (r.link) {
      el = document.createElement("a");
      if (r.link.startsWith("fn:")) { el.className = "fn"; el.dataset.fn = r.link.slice(3); el.setAttribute("role", "button"); }
      else { el.className = "ln"; el.dataset.href = r.link; }
    } else if (r.style & Style.SUP) el = document.createElement("sup");
    else if (r.style & Style.SUB) el = document.createElement("sub");
    else el = document.createElement("span");
    const cls = styleClass(r.style); if (cls) el.className += (el.className ? " " : "") + cls;
    if (r.lang) el.lang = r.lang;
    if (r.link && (r.style & Style.SUP)) { const sup = document.createElement("sup"); emit(sup, text.slice(s, e), false); el.append(sup); }
    else emit(el, text.slice(s, e), bionic && !(r.style & Style.CODE));
    parent.append(el);
    pos = e;
  }
  if (pos < to) emit(parent, text.slice(pos, to), bionic);
}

/** Splits text on newlines into display lines, keeping the newline character inside each line. */
function lines(parent, b, bionic, indents) {
  let start = 0, i = 0;
  for (;;) {
    const nl = b.text.indexOf("\n", start);
    const end = nl < 0 ? b.text.length : nl + 1;
    const span = document.createElement("span"); span.className = "vl";
    const ind = indents?.[i] || 0; if (ind) span.style.paddingLeft = `${2 + ind}em`;
    inline(span, b, bionic, start, end);
    parent.append(span);
    if (nl < 0) break;
    start = end; i++;
  }
}

export function renderBlock(b, ctx) {
  const { bionic, resUrl, prev } = ctx;
  let el;
  const alignCls = b.align === "CENTER" ? "center" : b.align === "END" ? "end" : "";
  switch (b.kind) {
    case BlockKind.HEADING: {
      el = document.createElement(`h${Math.min(6, Math.max(1, b.level || 2))}`);
      inline(el, b, false);
      break;
    }
    case BlockKind.PARA: {
      el = document.createElement("p");
      if (b.text.includes("\n")) { el.style.whiteSpace = "normal"; lines(el, b, bionic, b.lineIndents); el.classList.add("no-indent"); }
      else inline(el, b, bionic);
      if (b.noIndent) el.classList.add("no-indent");
      if (prev?.kind === BlockKind.HEADING) el.classList.add("first");
      break;
    }
    case BlockKind.VERSE: { el = document.createElement("p"); el.className = "verse"; lines(el, b, bionic, b.lineIndents); break; }
    case BlockKind.QUOTE: { el = document.createElement("blockquote"); const p = document.createElement("p"); if (b.text.includes("\n")) lines(p, b, bionic, b.lineIndents); else inline(p, b, bionic); el.append(p); break; }
    case BlockKind.LIST_ITEM: {
      el = document.createElement("li"); el.className = "item";
      el.style.marginLeft = `${1.6 + (b.level || 0) * 1.4}em`;
      if (b.marker) { const mk = document.createElement("span"); mk.className = "mk"; mk.dataset.x = "1"; mk.setAttribute("aria-hidden", "true"); mk.textContent = b.marker; el.append(mk); }
      inline(el, b, bionic);
      break;
    }
    case BlockKind.CODE: { el = document.createElement("pre"); el.textContent = b.text; break; }
    case BlockKind.MATH: { el = document.createElement("div"); el.className = "math"; el.textContent = b.text; break; }
    case BlockKind.RULE: { el = document.createElement("hr"); el.className = "scene"; break; }
    case BlockKind.IMAGE: {
      el = document.createElement("figure");
      const img = document.createElement("img"); img.alt = b.alt || ""; img.decoding = "async";
      if (b.resource) { img.dataset.res = b.resource; const u = resUrl?.(b.resource); if (typeof u === "string") img.src = u; else u?.then?.((x) => { if (x) img.src = x; }); }
      el.append(img);
      if (b.text) { const cap = document.createElement("figcaption"); inline(cap, b, false); el.append(cap); }
      break;
    }
    case BlockKind.TABLE: {
      el = document.createElement("table");
      const rows = b.rows || [];
      rows.forEach((row) => { const tr = document.createElement("tr"); for (const cell of row) { const td = document.createElement(cell?.header ? "th" : "td"); td.textContent = typeof cell === "string" ? cell : cell?.text ?? ""; tr.append(td); } el.append(tr); });
      el.dataset.x = "1";
      break;
    }
    default: { el = document.createElement("p"); inline(el, b, bionic); }
  }
  if (alignCls && b.kind !== BlockKind.HEADING) el.classList.add(alignCls);
  if (b.lang) el.lang = b.lang;
  el.dataset.b = b.id;
  return el;
}

/** Renders blocks [from, to) of the book. */
export function renderRange(book, from, to, ctx) {
  const frag = document.createDocumentFragment();
  let prev = null;
  for (let i = from; i < to; i++) {
    const b = book.blocks[i];
    const el = renderBlock(b, { ...ctx, prev });
    frag.append(el);
    prev = b;
  }
  return frag;
}

// ---- positions <-> DOM -----------------------------------------------------------------------------
const textWalker = (el) => document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement?.closest("[data-x]") && n.parentElement.closest("[data-x]") !== el ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });

/** The text node and offset for a character offset inside a block element. */
export function locate(el, offset) {
  const w = textWalker(el);
  let n, acc = 0, last = null;
  while ((n = w.nextNode())) {
    const len = n.data.length;
    if (offset <= acc + len) return { node: n, offset: offset - acc };
    acc += len; last = n;
  }
  return last ? { node: last, offset: last.data.length } : null;
}

/** The character offset inside a block element for a DOM point. */
export function offsetOf(el, node, nodeOffset) {
  if (node.nodeType !== 3) {
    // An element point: count text before the child at nodeOffset.
    const child = node.childNodes[nodeOffset];
    if (!child) return totalLength(el);
    const w = textWalker(el); let n, acc = 0;
    while ((n = w.nextNode())) { if (child.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING || child === n || child.contains(n)) return acc; acc += n.data.length; }
    return acc;
  }
  const w = textWalker(el); let n, acc = 0;
  while ((n = w.nextNode())) { if (n === node) return acc + nodeOffset; acc += n.data.length; }
  return acc;
}
export function totalLength(el) { const w = textWalker(el); let n, acc = 0; while ((n = w.nextNode())) acc += n.data.length; return acc; }

/** A DOM Range over [start, end) of a block element. */
export function rangeIn(el, start, end) {
  const a = locate(el, start), b = locate(el, end);
  if (!a || !b) return null;
  const r = document.createRange();
  try { r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset); } catch { return null; }
  return r;
}

/** The DOM point under the given client coordinates (cross-browser). */
export function caretAt(x, y) {
  if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(x, y); return p ? { node: p.offsetNode, offset: p.offset } : null; }
  if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(x, y); return r ? { node: r.startContainer, offset: r.startOffset } : null; }
  return null;
}

/** Block id and offset for a DOM point inside the flow, or null. */
export function pointToPos(node, offset) {
  const host = (node.nodeType === 3 ? node.parentElement : node)?.closest?.("[data-b]");
  if (!host) return null;
  return { block: +host.dataset.b, offset: offsetOf(host, node, offset), el: host };
}
