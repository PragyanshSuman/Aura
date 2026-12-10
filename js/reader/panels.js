// Everything layered over the page: the selection menu, cards (people, notes, highlights,
// the dictionary, explain), search, contents, type & layout and the companion.
import { store, withPreset, SIZES } from "../data/store.js";
import { h, clear, icon, iconBtn, iconEl, toast, layer, dialog, menu, confirmDialog, closeTop, fmt } from "../ui/dom.js";
import { HIGHLIGHT_RGB, HighlightColor } from "../core/memory.js";
import { BookSearch, EntityKind } from "../core/index.js";
import { NOT_FOUND, RecapSize, cardLines } from "../core/companion.js";
import { Dictionary, posLabel } from "../core/dictionary.js";
import { sentences } from "../core/textutil.js";
import { aboutBook, exportDialog } from "../ui/home.js";

const dict = new Dictionary();
const COLORS = Object.keys(HighlightColor);
const COLOR_NAMES = { YELLOW: "Yellow", BLUE: "Blue", PINK: "Pink", GREEN: "Green", ORANGE: "Orange" };

// ---- helpers ---------------------------------------------------------------------------------------
/** A card that floats by a rectangle on the page; a tap elsewhere closes it. */
function pop(R, content, rect, { width } = {}) {
  const card = h("div.card-pop", { role: "dialog" }, content);
  if (width) card.style.width = `min(${width}px, calc(100vw - 24px))`;
  const l = layer(card, { kind: "popover card-layer" });
  requestAnimationFrame(() => {
    const cw = card.offsetWidth, ch = card.offsetHeight, m = 12;
    const r = rect || { left: innerWidth / 2, right: innerWidth / 2, top: innerHeight / 2, bottom: innerHeight / 2 };
    let x = (r.left + r.right) / 2 - cw / 2; x = Math.max(m, Math.min(innerWidth - cw - m, x));
    let y = r.bottom + 10; if (y + ch > innerHeight - m) y = r.top - ch - 10; if (y < m) y = Math.max(m, (innerHeight - ch) / 2);
    card.style.left = x + "px"; card.style.top = y + "px";
  });
  return l;
}
/** A citation that jumps to its passage. */
function citeEl(R, c, { sectionLabel = true } = {}) {
  const where = c.citation.bookTitle ? `${c.citation.bookTitle}` : sectionLabel ? (R.companion?.tocTitle(R.book.sections[c.citation.section], R.gate) ?? c.citation.sectionTitle) : "";
  const pct = Math.round((c.citation.start / Math.max(1, R.len)) * 100);
  return h("button.cite", { "aria-label": `Jump to the passage in ${where}`, onclick: () => { if (c.citation.bookTitle) return; closeAll(); R.jumpTo(R.toPos(c.citation.start), { flashRange: { block: c.citation.block, start: c.citation.start - R.book.blocks[c.citation.block].start, end: c.citation.end - R.book.blocks[c.citation.block].start } }); } },
    c.text, h("small", [where, c.citation.bookTitle ? "earlier in the series" : `${pct}%`].filter(Boolean).join(" · ")));
}
function closeAll() { while (closeTop()) { /* close every layer */ } }
const sheet = (R, title, body, { side = "right", actions = null, label = title } = {}) => {
  const head = h("div.sheet-head", h("h2", title), actions, iconBtn("close", "Close", () => l.close()));
  const l = layer(h("div", head, body), { kind: "sheet", side, label });
  return l;
};
function sentenceAround(b, offset) {
  for (const [s, e] of sentences(b.text)) if (offset >= s && offset <= e) return [s, e];
  return [0, b.text.length];
}

// ---- the selection menu --------------------------------------------------------------------------------
export function selectionMenu(R, ranges) {
  R.selMenu?.close();
  const sel = getSelection(); const rect = sel?.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null;
  const text = R.selectedText(ranges);
  const single = ranges.length === 1 && !/\s/.test(text.trim()) && text.trim().length > 0 && text.length < 40;
  const act = (ic, label, fn) => h("button.act", { onclick: () => { fn(); }, html: `${icon(ic, 20)}<span>${label}</span>` });
  const box = h("div.sel-menu", { role: "menu", "aria-label": "Selection" },
    h("div.swatches", COLORS.map((c) => h("button.swatch", { "aria-label": `Highlight ${COLOR_NAMES[c]}`, title: `Highlight ${COLOR_NAMES[c]}${c === R.lastColor ? " (H)" : ""}`, "aria-pressed": String(c === R.lastColor), style: { background: HIGHLIGHT_RGB[c] }, onclick: () => { R.addHighlights(ranges, c); done(); toast("Highlighted.", { action: "Undo", onAction: () => R.undo() }); } }))),
    h("div.acts",
      act("note", "Note", () => { done(); noteEditor(R, { ranges }); }),
      act("copy", "Copy", async () => { const quote = `“${text}”\n— ${R.book.meta.title}${R.book.meta.author ? ", " + R.book.meta.author : ""}`; try { await navigator.clipboard.writeText(quote); toast("Copied with its citation."); } catch { toast("Couldn't copy."); } done(); }),
      R.aiDisabled ? null : act("explain", "Explain", () => { done(); explain(R, ranges); }),
      act("translate", "Translate", () => { done(); translate(R, text); }),
      single ? act("define", "Define", () => { done(); define(R, ranges); }) : null,
      act("share", "Share", async () => { done(); const quote = `“${text}”\n— ${R.book.meta.title}${R.book.meta.author ? ", " + R.book.meta.author : ""}`; if (navigator.share) { try { await navigator.share({ text: quote, title: R.book.meta.title }); } catch { /* cancelled */ } } else { await navigator.clipboard?.writeText(quote); toast("Copied — paste it anywhere."); } }),
      act("search", "Search", () => { done(); openSearch(R, text.slice(0, 60)); })));
  const l = layer(box, { kind: "popover card-layer", onClose: () => { R.selMenu = null; } });
  R.selMenu = l;
  const done = () => { l.close(); R.clearSelection(); };
  requestAnimationFrame(() => {
    const r = rect || { left: innerWidth / 2, right: innerWidth / 2, top: 100, bottom: 100 };
    const w = box.offsetWidth, hh = box.offsetHeight;
    let x = Math.max(8, Math.min(innerWidth - w - 8, (r.left + r.right) / 2 - w / 2));
    let y = r.top - hh - 12; if (y < 8) y = r.bottom + 12; if (y + hh > innerHeight - 8) y = Math.max(8, innerHeight - hh - 8);
    box.style.left = x + "px"; box.style.top = y + "px";
  });
  // Keep the selection visible under the transparent layer.
  l.scrim.addEventListener("pointerdown", () => R.clearSelection(), { once: true });
}

export function noteEditor(R, { ranges, highlight }) {
  const quote = highlight ? highlight.text : R.selectedText(ranges);
  const ta = h("textarea.field", { placeholder: "In your words…", "aria-label": "Your note", value: highlight?.note || "", autofocus: true });
  let color = highlight?.color || R.lastColor;
  const sw = h("div.swatches", { style: { display: "flex", gap: "8px", margin: "10px 0" } });
  const drawSw = () => { clear(sw); for (const c of COLORS) sw.append(h("button.swatch", { "aria-label": COLOR_NAMES[c], "aria-pressed": String(c === color), style: { background: HIGHLIGHT_RGB[c] }, onclick: () => { color = c; drawSw(); } })); };
  drawSw();
  dialog({ title: highlight ? "Edit note" : "Add a note", body: h("div", h("blockquote", { style: { margin: "0 0 12px", padding: "8px 12px", borderLeft: `4px solid ${HIGHLIGHT_RGB[color]}`, font: "16px/1.45 var(--book-font)" } }, quote.length > 300 ? quote.slice(0, 300) + "…" : quote), ta, sw),
    actions: [{ label: "Cancel" }, { label: "Save", primary: true, onClick: () => {
      if (highlight) R.updateHighlight(highlight, { ...highlight, note: ta.value.trim(), color, updated: Date.now() });
      else R.addHighlights(ranges, color, ta.value.trim());
      toast("Note saved.");
    } }] });
}

// ---- cards --------------------------------------------------------------------------------------------
export function highlightCard(R, hl, rect) {
  const body = h("div",
    h("div.kind", "Your highlight"),
    h("p", { style: { font: "17px/1.45 var(--book-font)", margin: "6px 0 8px", borderLeft: `4px solid ${HIGHLIGHT_RGB[hl.color]}`, paddingLeft: "10px" } }, hl.text.length > 360 ? hl.text.slice(0, 360) + "…" : hl.text),
    hl.note ? h("p", { style: { margin: "0 0 8px" } }, hl.note) : null,
    h("div", { style: { display: "flex", gap: "8px", margin: "8px 0" } }, COLORS.map((c) => h("button.swatch", { "aria-label": `Make it ${COLOR_NAMES[c]}`, "aria-pressed": String(c === hl.color), style: { background: HIGHLIGHT_RGB[c] }, onclick: () => { R.updateHighlight(hl, { ...hl, color: c, updated: Date.now() }); R.lastColor = c; l.close(); } }))),
    h("div.dlg-actions", { style: { marginTop: "4px" } },
      h("button.btn.text", { html: `${icon("note", 18)} ${hl.note ? "Edit note" : "Add note"}`, onclick: () => { l.close(); noteEditor(R, { highlight: hl }); } }),
      h("button.btn.text", { html: `${icon("copy", 18)} Copy`, onclick: async () => { await navigator.clipboard?.writeText(hl.text); toast("Copied."); l.close(); } }),
      h("button.btn.text", { html: `${icon("trash", 18)} Remove`, onclick: () => { R.removeHighlight(hl); l.close(); toast("Highlight removed.", { action: "Undo", onAction: () => R.undo() }); } })));
  const l = pop(R, body, rect);
}

export function noteCard(R, note, rect) {
  const body = h("div", h("div.kind", "Footnote"), h("p", { style: { font: "16px/1.5 var(--book-font)", margin: "6px 0 4px", whiteSpace: "pre-wrap" } }, note.text));
  pop(R, body, rect);
}

export function externalLink(R, href) {
  dialog({ title: "Open this link?", body: h("p.dlg-body", { style: { wordBreak: "break-all" } }, href), actions: [{ label: "Cancel" }, { label: "Open in a new tab", primary: true, onClick: () => window.open(href, "_blank", "noopener,noreferrer") }] });
}

export function blockViewer(R, b) {
  let content;
  if (b.kind === "IMAGE") { content = h("img", { alt: b.alt || "", style: { maxWidth: "100%", maxHeight: "78vh", display: "block", margin: "0 auto", borderRadius: "4px" } }); store.resourceUrl(R.entry.id, b.resource).then((u) => { if (u) content.src = u; }); }
  else if (b.kind === "TABLE") { const src = R.flowEl.querySelector(`[data-b="${b.id}"]`); content = h("div", { style: { overflow: "auto", maxHeight: "74vh", font: "15px/1.45 var(--book-font)" } }, src ? src.cloneNode(true) : b.text); }
  else content = h("pre", { style: { overflow: "auto", maxHeight: "74vh", font: "13px/1.5 ui-monospace, monospace", whiteSpace: "pre", background: "var(--code-bg)", padding: "12px", borderRadius: "8px" } }, b.text);
  dialog({ title: b.kind === "IMAGE" ? (b.alt || "Illustration") : b.kind === "TABLE" ? "Table" : "Code", body: h("div", content, b.kind === "IMAGE" && b.text ? h("p.muted", b.text) : null), cls: "wide", actions: [{ label: "Close" }] });
}

export function quickCard(R, entity, rect) {
  if (!R.companion) return;
  const c = R.companion.card(entity, R.gate);
  const body = h("div");
  body.append(h("div.kind", c.kindLabel), h("h3", entity.name));
  if (!c.known) body.append(h("p.muted", "Not in what you've read so far."));
  for (const [label, cite] of [["Where you met", c.firstMet], ["The book describes", c.described], ["Last seen", c.lastSeen]]) if (cite) body.append(h("div.label-cap", label), citeEl(R, cite));
  if (c.relations.length) body.append(h("div.label-cap", "Seen with"), h("div.chips", c.relations.map((r) => h("button.chip", { text: r.other.name, onclick: () => { l.close(); quickCard(R, r.other, rect); } }))));
  if (c.appearsLater) body.append(h("p.small.muted", { style: { marginTop: "10px" } }, "Appears again later in the book."));
  if (c.earlierInSeries) body.append(h("div.label-cap", "Earlier in the series"), citeEl(R, c.earlierInSeries));
  body.append(h("p.small.muted", { style: { marginTop: "10px" } }, "Built only from pages you've read. Aura quotes the book; it doesn't guess."),
    h("div.dlg-actions", h("button.btn.text", { text: "Report a spoiler", onclick: () => { l.close(); reportSpoiler(R, entity.name); } }), h("button.btn.primary.small", { text: "More in Companion", onclick: () => { l.close(); openCompanion(R, "people", entity); } })));
  const l = pop(R, body, rect, { width: 440 });
}

function reportSpoiler(R, what) {
  dialog({ title: "Report a spoiler", body: h("div", h("p.dlg-body", `If a card about “${what}” told you something you hadn't read yet, wind the companion back to this page. It will forget everything after it.`)),
    actions: [{ label: "Cancel" }, { label: "Wind back to this page", primary: true, onClick: () => R.resetFurthestToHere() }] });
}

// ---- explain, define, translate -------------------------------------------------------------------
export function explain(R, ranges) {
  if (!R.companion) { toast("Getting to know this book… try again in a moment."); return; }
  const r = ranges[0];
  const x = R.companion.explain(r.block, r.start, ranges.length === 1 ? r.end : R.book.blocks[r.block].text.length, R.gate);
  const body = h("div");
  body.append(h("p.muted.small", "In the book's own words, only from pages you've read."), h("blockquote", { style: { margin: "8px 0", padding: "8px 12px", borderLeft: "3px solid var(--accent)", font: "16px/1.45 var(--book-font)" } }, x.selection.length > 300 ? x.selection.slice(0, 300) + "…" : x.selection));
  if (x.notes?.length) { body.append(h("div.label-cap", "Footnote")); for (const n of x.notes) body.append(h("p", { style: { font: "15px/1.45 var(--book-font)" } }, n.text)); }
  if (x.justBefore) body.append(h("div.label-cap", "Just before"), citeEl(R, x.justBefore));
  if (x.people.length) { body.append(h("div.label-cap", "Who's been around")); for (const c of x.people) body.append(h("button.person", { onclick: () => { l.close(); openCompanion(R, "people", c.entity); } }, h("span.dot", c.entity.name[0]), h("span", h("b", c.entity.name), h("small.muted", { style: { display: "block" } }, c.described?.text?.slice(0, 120) || c.firstMet?.text?.slice(0, 120) || "")))); }
  if (x.earlier.length) { body.append(h("div.label-cap", "Earlier, the book said")); for (const c of x.earlier) body.append(citeEl(R, c)); }
  else body.append(h("p.muted.small", { style: { marginTop: "12px" } }, "Nothing earlier in the book connects to this passage yet."));
  const l = sheet(R, "Explain this", body);
}

export async function define(R, ranges) {
  const r = ranges[0], b = R.book.blocks[r.block];
  const word = b.text.slice(r.start, r.end);
  const [ss, se] = sentenceAround(b, r.start);
  const sentence = b.text.slice(ss, se), before = b.text.slice(ss, r.start);
  const body = h("div", h("p.muted", "Looking it up…"));
  const l = sheet(R, `Define “${word}”`, body);
  let d = null;
  try { d = await dict.define(word, sentence, before); } catch (e) { console.error(e); }
  clear(body);
  if (!d) { body.append(h("p.muted", `No definition for “${word}” in the built-in dictionary.`), h("button.btn.text", { text: "Search the book instead", onclick: () => { l.close(); openSearch(R, word); } })); return; }
  const meaning = (m) => h("div", { style: { margin: "6px 0 10px" } }, h("p", { style: { margin: 0, fontSize: "16px", lineHeight: "1.45" } }, h("i.muted", posLabel(m.pos) + " · "), m.gloss),
    m.examples?.length ? h("p.small.muted", { style: { margin: "4px 0 0", fontStyle: "italic" } }, m.examples.slice(0, 2).map((e) => `“${e}”`).join("  ")) : null,
    m.synonyms?.length ? h("p.small", { style: { margin: "4px 0 0" } }, h("span.muted", "Also: "), m.synonyms.slice(0, 6).join(", ")) : null);
  body.append(h("p", { style: { font: "600 30px/1.1 var(--head-font)", margin: "0 0 2px" } }, d.lemma !== d.word ? `${d.word} → ${d.lemma}` : d.word));
  if (d.best) { body.append(h("div.label-cap", d.fitsContext ? "In this sentence" : "Most common meaning"), meaning(d.best)); }
  const others = d.others.flatMap(([, list]) => list);
  if (others.length) {
    body.append(h("div.label-cap", "Other meanings"));
    const list = h("div"); const draw = (all) => { clear(list); for (const m of (all ? others : others.slice(0, 3))) list.append(meaning(m)); if (others.length > 3) list.append(h("button.btn.text", { text: all ? "Show fewer" : `Show all ${others.length}`, onclick: () => draw(!all) })); };
    draw(false); body.append(list);
  }
  if (d.older?.length) {
    body.append(h("div.label-cap", "In older books · Webster's 1913"));
    const o = d.older[d.olderBest ?? 0];
    body.append(h("p", { style: { font: "15px/1.5 var(--book-font)", margin: "4px 0" } }, h("i.muted", (o.pos || "") + " "), o.text.length > 400 ? o.text.slice(0, 400) + "…" : o.text));
  }
  const uses = dict.usages(R.book, d, Math.max(R.furthest, R.posOf(R.pager.endPos())), [b.start + ss, b.start + se], 3);
  if (uses.length) { body.append(h("div.label-cap", "In the book")); for (const u of uses) body.append(citeEl(R, { text: u.text, citation: { start: u.start, end: u.end, block: u.block, section: R.book.blocks[u.block].section, sectionTitle: R.book.sections[R.book.blocks[u.block].section]?.title } })); }
  const saved = R.ann.words.some((w) => w.word.toLowerCase() === d.word.toLowerCase());
  body.append(h("div.dlg-actions", h("button.btn.primary", { disabled: saved, text: saved ? "In your word list" : "Save word", onclick: (e) => { R.saveWord(d.word, sentence.trim(), r.block); e.target.disabled = true; e.target.textContent = "In your word list"; } })),
    h("p.small.muted", "Dictionary built in and offline: WordNet 3.0 and Webster's Revised Unabridged (1913)."));
}

async function translate(R, text) {
  const target = (navigator.language || "en").split("-")[0];
  const src = (R.book.meta.language || "en").split("-")[0];
  const body = h("div", h("blockquote", { style: { margin: "0 0 10px", font: "16px/1.45 var(--book-font)", borderLeft: "3px solid var(--accent)", paddingLeft: "12px" } }, text.slice(0, 600)));
  const out = h("p", { style: { font: "17px/1.5 var(--book-font)" } });
  body.append(out);
  const l = sheet(R, "Translate", body);
  // On-device translation where the browser offers it.
  try {
    if ("Translator" in self && src !== target) {
      out.textContent = "Translating on this device…";
      const avail = await self.Translator.availability({ sourceLanguage: src, targetLanguage: target });
      if (avail !== "unavailable") { const tr = await self.Translator.create({ sourceLanguage: src, targetLanguage: target }); out.textContent = await tr.translate(text.slice(0, 4000)); body.append(h("p.small.muted", "Translated on this device by your browser.")); return; }
    }
  } catch (e) { console.warn(e); }
  out.textContent = src === target ? "This book is already in your language." : "This browser can't translate on the device.";
  body.append(h("p.small.muted", "You can open the passage in an online translator. That sends the passage to it."),
    h("div.dlg-actions", h("button.btn.primary", { text: "Open in Google Translate", onclick: () => { window.open(`https://translate.google.com/?sl=${src}&tl=${target}&text=${encodeURIComponent(text.slice(0, 2000))}&op=translate`, "_blank", "noopener"); l.close(); } })));
}

// ---- search ---------------------------------------------------------------------------------------
export function openSearch(R, initial = "") {
  const input = h("input.field", { type: "search", placeholder: "Search this book", value: initial, autofocus: true, "aria-label": "Search this book" });
  const info = h("p.small.muted", "Type at least two letters. Accents, case and quote marks don't matter.");
  const list = h("div", { role: "list" });
  let showAll = false;
  const run = () => {
    const q = input.value.trim(); clear(list);
    if (q.length < 2) { info.textContent = "Type at least two letters. Accents, case and quote marks don't matter."; return; }
    const t = performance.now();
    R.searcher = R.searcher || new BookSearch(R.book);
    const hits = R.searcher.search(q, 2000);
    R.perf.search = Math.round(performance.now() - t);
    const limit = R.gate.dial === "OFF" ? R.len : Math.max(R.furthest, R.posOf(R.pager.endPos()));
    const read = hits.filter((x) => x.pos < limit), later = hits.filter((x) => x.pos >= limit);
    info.textContent = hits.length ? `${read.length} in what you've read${later.length ? ` · ${later.length} further on` : ""}` : "No matches.";
    if (!read.length && hits.length) list.append(h("p.muted", "No matches in what you've read so far."));
    const shown = showAll ? hits : read;
    R.search = { q, hits: shown, cursor: -1 };
    shown.slice(0, 300).forEach((x, i) => {
      const sec = R.book.sections[x.section];
      list.append(h("button.search-hit", { role: "listitem", onclick: () => { l.close(); openHit(R, i); } },
        h("small", `${R.companion?.tocTitle(sec, R.gate) ?? sec?.title ?? ""} · ${Math.round((x.pos / R.len) * 100)}%`),
        x.snippet.slice(0, x.snippetMatchStart), h("mark", x.snippet.slice(x.snippetMatchStart, x.snippetMatchEnd)), x.snippet.slice(x.snippetMatchEnd)));
    });
    if (later.length && !showAll && R.gate.dial !== "OFF") list.append(h("button.btn.text", { text: `Show · may spoil (${later.length})`, onclick: () => { showAll = true; run(); } }));
    R.paintMarks();
  };
  let tmr; input.addEventListener("input", () => { clearTimeout(tmr); tmr = setTimeout(run, 160); });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && R.search.hits.length) { l.close(); openHit(R, 0); } });
  const l = sheet(R, "Search in book", h("div", input, info, list), { side: "right" });
  if (initial) run();
}
function openHit(R, i) {
  const x = R.search.hits[i]; if (!x) return;
  R.search.cursor = i;
  R.jumpTo({ block: x.block, offset: x.start }, { remember: i === 0 || !R.searchBar });
  R.paintMarks();
  drawSearchBar(R);
}
function drawSearchBar(R) {
  R.searchBar?.remove();
  const n = R.search.hits.length;
  R.searchBar = h("div.search-bar", { role: "toolbar", "aria-label": "Search results" }, h("span", { "aria-live": "polite" }, `“${R.search.q}” · ${R.search.cursor + 1} of ${n}`),
    iconBtn("back", "Previous match (Shift+N)", () => stepSearch(R, -1)), iconBtn("fwd", "Next match (N)", () => stepSearch(R, 1)),
    iconBtn("toc", "Open results", () => openSearch(R, R.search.q)), iconBtn("close", "End search", () => endSearch(R)));
  R.root.append(R.searchBar);
}
export function stepSearch(R, d) { const n = R.search.hits.length; if (!n) return; openHit(R, (R.search.cursor + d + n) % n); }
export function endSearch(R) { R.search = { q: "", hits: [], cursor: -1 }; R.searchBar?.remove(); R.searchBar = null; R.paintMarks(); }

// ---- contents -------------------------------------------------------------------------------------
export function openContents(R, tab = "chapters") {
  const tabs = h("div.tabs", { role: "tablist" });
  const body = h("div");
  const draw = () => {
    clear(tabs);
    for (const [k, label, n] of [["chapters", "Chapters", R.book.toc.length || R.book.sections.length], ["ribbons", "Ribbons", R.ann.bookmarks.length], ["highlights", "Highlights", R.ann.highlights.length], ["words", "Words", R.ann.words.length]])
      tabs.append(h("button", { role: "tab", "aria-selected": String(tab === k), "aria-label": `${label}, ${n}`, onclick: () => { tab = k; draw(); } }, h("span", label), h("small", String(n))));
    clear(body);
    if (tab === "chapters") {
      const cur = R.pager.section;
      const entries = R.book.toc.length ? R.book.toc : R.book.sections.map((s) => ({ title: s.title, block: s.firstBlock, level: 0 }));
      body.append(h("p.small.muted", `Up to ${Math.round((R.furthest * 100) / Math.max(1, R.len))}% of the book${R.gate.dial === "STRICT" ? " · titles of chapters you haven't reached stay hidden" : ""}`));
      for (const t of entries) {
        const b = R.book.blocks[t.block]; if (!b) continue;
        const sec = R.book.sections[b.section];
        const unread = b.start >= R.furthest + 1 && R.gate.dial !== "OFF";
        const title = unread && R.gate.dial === "STRICT" ? (R.companion?.tocTitle({ ...sec, title: t.title, start: b.start }, R.gate) ?? t.title) : t.title;
        const pg = R.pager.counts.size === R.book.sections.length ? R.pager.pagesBeforeSection(b.section) + 1 : null;
        body.append(h("button.toc-item", { class: `${b.section === cur ? "cur" : ""} ${unread ? "unread" : ""}`, style: { paddingLeft: `${8 + (t.level || 0) * 16}px` }, onclick: () => { l.close(); R.jumpTo({ block: t.block, offset: 0 }); } },
          h("span", title), pg ? h("span.pg", String(pg)) : null));
      }
    }
    if (tab === "ribbons") {
      if (!R.ann.bookmarks.length) body.append(h("p.muted", "No ribbons yet. Tap the top-right corner of any page to lay one there."));
      for (const bm of [...R.ann.bookmarks].sort((a, c) => R.posOf(a) - R.posOf(c))) {
        body.append(h("div", { style: { display: "flex", alignItems: "center", gap: "6px" } },
          h("button.toc-item", { style: { flex: 1 }, onclick: () => { l.close(); R.jumpTo({ block: bm.block, offset: bm.offset }); } }, iconEl("ribbon", 18), h("span", h("b", bm.label || "Ribbon"), h("small.muted", { style: { display: "block" } }, (bm.snippet || "").slice(0, 80) + "…")), h("span.pg", `${Math.round((R.posOf(bm) / R.len) * 100)}%`)),
          iconBtn("trash", "Remove ribbon", () => { R.setAnn({ ...R.ann, bookmarks: R.ann.bookmarks.filter((m) => m.id !== bm.id), deleted: [...R.ann.deleted, bm.id] }); R.push({ type: "bm-remove", bm }); R.updateRibbon(); draw(); })));
      }
    }
    if (tab === "highlights") {
      if (!R.ann.highlights.length) body.append(h("p.muted", "Select words while you read to highlight them. They gather here, and you can export them."));
      else body.append(h("div.dlg-actions", { style: { justifyContent: "flex-start", marginTop: 0 } }, h("button.btn.ghost.small", { html: `${icon("download", 16)} Export highlights & notes`, onclick: () => exportDialog(R.entry) })));
      for (const hl of [...R.ann.highlights].sort((a, c) => a.block - c.block || a.start - c.start)) {
        body.append(h("button.hl-item", { style: { borderColor: HIGHLIGHT_RGB[hl.color] }, onclick: () => { l.close(); R.jumpTo({ block: hl.block, offset: hl.start }, { flashRange: hl }); } },
          h("q", hl.text.length > 240 ? hl.text.slice(0, 240) + "…" : hl.text), hl.note ? h("span", { style: { display: "block", marginTop: "4px" } }, hl.note) : null, h("small", `${R.book.sections[R.book.blocks[hl.block]?.section]?.title ?? ""} · ${fmt.ago(hl.created)}`)));
      }
    }
    if (tab === "words") {
      if (!R.ann.words.length) body.append(h("p.muted", "Define a word and save it to build a word list for this book."));
      for (const w of R.ann.words) body.append(h("button.hl-item", { style: { borderColor: "var(--accent)" }, onclick: () => { l.close(); R.jumpTo({ block: w.block, offset: 0 }); } }, h("b", w.word), h("q", w.sentence)));
    }
  };
  draw();
  const l = sheet(R, "Contents", h("div", tabs, body), { side: "left" });
}

// ---- type & layout --------------------------------------------------------------------------------
// A preset sets type, spacing and page colour in one tap; changing any of them by hand makes the setup "custom".
const PRESETS = [
  ["COMFORTABLE", "Comfortable", "Serif type and balanced spacing. The everyday setting."],
  ["DYSLEXIA", "Dyslexia-friendly", "Plain sans type, wider letter and word gaps, ragged edges, a cream page."],
  ["LOW_VISION", "Low vision", "Big, heavier type in one column, white on black."],
  ["FOCUS", "Focus", "Comfortable, with every paragraph but the one you are on dimmed."],
];
function presets(cur, pick) {
  return h("div.preset-block",
    h("div.label-cap", { style: { marginTop: 0 } }, "Reading preset"),
    h("div.preset-grid", { role: "radiogroup", "aria-label": "Reading preset" }, PRESETS.map(([v, title, sub]) =>
      h("button.preset", { type: "button", role: "radio", "aria-checked": String(cur === v), onclick: () => pick(v) }, h("b", title), h("small", sub)))),
    h("p.preset-note", cur === "CUSTOM" || !PRESETS.some(([v]) => v === cur) ? "Custom: you've adjusted the settings below by hand. Pick a preset to start again from it." : "Fine-tune anything below; the preset then becomes your own custom setup."));
}
export function openType(R) {
  const body = h("div");
  const set = (patch) => { store.updateSettings((s) => ({ ...s, ...patch, preset: patch.preset ?? (Object.keys(patch).some((k) => ["theme", "sizeStep", "pageTurn", "paperTexture", "columns", "followSystemDark", "pageSound", "docFlip", "docPaper", "docLandscape", "ttsRate", "spoilerDial"].includes(k)) ? s.preset : "CUSTOM") })); draw(); };
  const seg = (label, opts, cur, fn) => h("div", { style: { margin: "12px 0" } }, h("div.label-cap", { style: { marginTop: 0 } }, label), h("div.seg", opts.map(([v, t]) => h("button", { "aria-pressed": String(cur === v), text: t, onclick: () => fn(v) }))));
  const sw = (label, on, fn, sub) => h("label.switch-row", h("span.label", label, sub ? h("small", sub) : null), h("span.switch", h("input", { type: "checkbox", checked: !!on, onchange: (e) => fn(e.target.checked) }), h("span.track"), h("span.thumb")));
  const slider = (label, min, max, stepv, val, show, fn) => { const i = h("input", { type: "range", min, max, step: stepv, value: val, "aria-label": label }); const out = h("span", show(val)); const p = () => i.style.setProperty("--p", `${((i.value - min) / (max - min)) * 100}%`); p(); i.addEventListener("input", () => { out.textContent = show(+i.value); p(); }); i.addEventListener("change", () => fn(+i.value)); return h("div.slider-row", h("div.top", h("span", label), out), i); };
  const draw = () => {
    const s = store.settings; clear(body);
    body.append(h("div.preview-type", { style: { "--fs": `${SIZES[s.sizeStep]}px` } }, "It was the best of times, it was the worst of times, it was the age of wisdom, it was the age of foolishness…"));
    body.append(presets(s.preset, (p) => { store.updateSettings((x) => withPreset(x, p)); draw(); }));
    body.append(h("div.label-cap", "Theme"), h("div.theme-swatches", { style: { gridTemplateColumns: "repeat(6, 1fr)" } }, [["PAPER", "#f6f1e6", "#1e1c19"], ["SEPIA", "#f0e2c8", "#38291b"], ["CREAM", "#fbf5e6", "#1a1a1a"], ["NIGHT", "#1a1b1e", "#e3ded5"], ["BLACK", "#000", "#d9d4cb"], ["CONTRAST", "#000", "#fff"]].map(([t, bg, fg]) =>
      h("button.theme-sw", { "aria-pressed": String(s.theme === t), "aria-label": t[0] + t.slice(1).toLowerCase(), style: { background: bg, color: fg, borderColor: s.theme === t ? "var(--accent)" : "var(--rule)" }, onclick: () => set({ theme: t }) }, "Aa", h("small", t[0] + t.slice(1).toLowerCase())))));
    body.append(slider("Type size", 0, 15, 1, s.sizeStep, (v) => `${SIZES[v]} pt`, (v) => set({ sizeStep: v })));
    body.append(seg("Typeface", [["SERIF", "Serif"], ["SANS", "Sans"]], s.font, (v) => set({ font: v })));
    body.append(seg("Weight", [[400, "Regular"], [500, "Heavier"]], s.weight, (v) => set({ weight: v })));
    body.append(seg("Line spacing", [[1.3, "Compact"], [1.5, "Comfortable"], [1.75, "Relaxed"]], s.lineHeight, (v) => set({ lineHeight: v })));
    body.append(seg("Margins", [[0, "Narrow"], [1, "Normal"], [2, "Wide"], [3, "Widest"]], s.margins, (v) => set({ margins: v })));
    body.append(seg("Pages on screen", [[0, "Automatic"], [1, "One"], [2, "Two"]], s.columns, (v) => set({ columns: v })));
    body.append(seg("Page turn", [["CURL", "Paper curl"], ["SLIDE", "Slide"]], s.pageTurn, (v) => set({ pageTurn: v })));
    body.append(sw("Justify text", s.justify, (v) => set({ justify: v })), sw("Hyphenation", s.hyphenate, (v) => set({ hyphenate: v })), sw("Space between paragraphs", s.spacedParagraphs, (v) => set({ spacedParagraphs: v })),
      sw("Focus: dim all but the current paragraph", s.focusMode, (v) => set({ focusMode: v }), "↑ and ↓ move between paragraphs."), sw("Bionic-style emphasis (reading aid)", s.bionic, (v) => set({ bionic: v })),
      sw("Paper texture and book depth", s.paperTexture, (v) => set({ paperTexture: v })), sw("Night theme when the system is dark", s.followSystemDark, (v) => set({ followSystemDark: v })), sw("Page-turn sound", s.pageSound, (v) => set({ pageSound: v })));
    body.append(slider("Letter spacing", 0, 0.12, 0.01, s.letterSpacing, (v) => `${Math.round(v * 100)}%`, (v) => set({ letterSpacing: v })), slider("Word spacing", 0, 0.3, 0.02, s.wordSpacing, (v) => `${Math.round(v * 100)}%`, (v) => set({ wordSpacing: v })));
    if (R.doc) body.append(h("div.label-cap", "Documents"), sw("Documents flip up, like a clipped stack of paper", s.docFlip, (v) => set({ docFlip: v })),
      seg("Paper", [["FIT", "Fill the screen"], ["A4", "A4"], ["LETTER", "Letter"], ["LEGAL", "Legal"], ["A5", "A5"]], s.docPaper, (v) => set({ docPaper: v })), seg("Orientation", [[false, "Portrait"], [true, "Landscape"]], s.docLandscape, (v) => set({ docLandscape: v })));
    body.append(slider("Read-aloud speed", 0.5, 2, 0.1, s.ttsRate, (v) => `${v.toFixed(1)}×`, (v) => set({ ttsRate: v })));
    body.append(h("div.dlg-actions", h("a.btn.text", { href: "#/settings", text: "All settings" })));
  };
  draw();
  sheet(R, "Type & layout", body);
}

// ---- the companion --------------------------------------------------------------------------------
export function openCompanion(R, tab = "ask", focus = null) {
  const body = h("div"), tabs = h("div.tabs.scroll", { role: "tablist" });
  const head = h("div");
  const draw = () => {
    clear(head); clear(tabs); clear(body);
    if (R.aiDisabled) { body.append(h("p.muted", "The publisher has turned off companion features for this title. Your notes and highlights still work.")); return; }
    if (!R.companion) { body.append(h("p.muted", "Getting to know this book…")); setTimeout(() => { if (R.companion) draw(); }, 600); return; }
    const pct = Math.round((Math.min(R.furthest, R.len) * 100) / Math.max(1, R.len));
    head.append(h("p.small.muted", { style: { margin: "0 0 8px" } }, R.gate.dial === "OFF" ? "Spoilers off: using the whole book." : `Knows the book up to ${pct}% — only what you've read. Every answer quotes the page it came from.`));
    for (const [k, label] of [["ask", "Ask"], ["people", "People"], ["places", "Places & terms"], ["recap", "Recap"], ["timeline", "Timeline"], ["map", "Character map"], ["dial", "Spoilers"]])
      tabs.append(h("button", { role: "tab", "aria-selected": String(tab === k), text: label, onclick: () => { tab = k; focus = null; draw(); } }));
    const C = R.companion, gate = R.gate;
    if (tab === "ask") {
      const input = h("input.field", { type: "search", placeholder: "Who is…? What happened to…?", "aria-label": "Ask the book", autofocus: true });
      const out = h("div");
      const ask = (q) => {
        clear(out); if (!q.trim()) return;
        const a = C.ask(q, gate);
        out.append(h("p.answer-lead", a.lead));
        for (const s of a.sentences) out.append(citeEl(R, s));
        if (!a.found && a.related?.length) { out.append(h("div.label-cap", "Closest passages you've read")); for (const s of a.related) out.append(citeEl(R, s)); }
        else if (a.related?.length) { out.append(h("div.label-cap", "Related passages")); for (const s of a.related.slice(0, 3)) out.append(citeEl(R, s)); }
      };
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") ask(input.value); });
      const tops = C.topCharacters(Math.max(0, R.furthest - 40000), R.furthest, 3);
      body.append(h("p.muted", "Ask the book anything about what you've read so far."), input,
        h("div.chips", { style: { margin: "10px 0" } }, h("button.chip", { text: "What happened so far?", onclick: () => { input.value = "What happened so far?"; ask(input.value); } }), tops.map((e) => h("button.chip", { text: `Who is ${e.name}?`, onclick: () => { input.value = `Who is ${e.name}?`; ask(input.value); } }))),
        out, h("p.small.muted", { style: { marginTop: "14px" } }, "Aura answers with sentences from the book and shows where each came from. If the book hasn't said it yet, Aura says so. No language model is involved."));
    }
    if (tab === "people" || tab === "places") {
      const kinds = tab === "people" ? [EntityKind.CHARACTER] : [EntityKind.PLACE, EntityKind.TERM];
      const limit = gate.dial === "OFF" ? R.len : R.furthest;
      if (focus) {
        const c = C.card(focus, gate);
        body.append(h("button.btn.text", { html: `${icon("back", 16)} ${tab === "people" ? "All people" : "All places & terms"}`, onclick: () => { focus = null; draw(); } }), h("p.h2", { style: { font: "600 26px var(--head-font)", margin: "6px 0" } }, focus.name), h("div.kind.muted.small", `${c.kindLabel} · ${c.mentions} mentions so far`));
        if (!c.known) body.append(h("p.muted", `Nothing about ${focus.name} in what you've read so far.`));
        for (const [label, cite] of [["Where you met", c.firstMet], ["The book describes", c.described], ["Last seen", c.lastSeen]]) if (cite) body.append(h("div.label-cap", label), citeEl(R, cite));
        if (c.relations.length) { body.append(h("div.label-cap", "Relationships so far")); for (const r of c.relations) body.append(h("button.person", { onclick: () => { focus = r.other; draw(); } }, h("span.dot", r.other.name[0]), h("span", h("b", r.other.name), h("small.muted", { style: { display: "block" } }, `together ${r.strength} ${r.strength === 1 ? "time" : "times"}`)))); }
        if (c.appearsLater) body.append(h("p.small.muted", "Appears again later in the book."));
        if (c.earlierInSeries) body.append(h("div.label-cap", "Earlier in the series"), citeEl(R, c.earlierInSeries));
      } else {
        const list = R.index.entities.entities.filter((e) => kinds.includes(e.kind) && e.isMetBy(limit)).map((e) => [e, e.countBefore(limit)]).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]);
        body.append(h("p.muted.small", "Grows as you read. People you haven't met don't exist here yet."));
        if (!list.length) body.append(h("p.muted", "Nobody yet — read a little further."));
        for (const [e, n] of list.slice(0, 120)) body.append(h("button.person", { onclick: () => { focus = e; draw(); } }, h("span.dot", e.name[0]), h("span", h("b", e.name), h("small.muted", { style: { display: "block" } }, `${n} ${n === 1 ? "mention" : "mentions"}`))));
      }
    }
    if (tab === "recap") {
      let size = RecapSize.SHORT;
      const out = h("div");
      const run = () => {
        clear(out);
        const r = C.recap(size, R.posOf(R.pos), gate);
        if (!r.parts.length) { out.append(h("p.muted", "Read a little first — the recap uses only pages you've reached.")); return; }
        if (r.people.length) out.append(h("div.label-cap", "Who's been around"), h("div.chips", r.people.map((e) => h("button.chip", { text: e.name, onclick: () => { tab = "people"; focus = e; draw(); } }))));
        for (const p of r.parts) { if (p.heading) out.append(h("div.label-cap", p.heading)); for (const s of p.sentences) out.append(citeEl(R, s, { sectionLabel: false })); }
        if (r.stoppedAt) out.append(h("div.label-cap", "Where you stopped"), citeEl(R, r.stoppedAt));
      };
      const segEl = h("div.seg", { style: { margin: "4px 0 10px" } });
      const drawSeg = () => { clear(segEl); for (const [v, t] of [[RecapSize.SHORT, "Short"], [RecapSize.PARAGRAPH, "Paragraph"], [RecapSize.CHAPTERS, "Chapter by chapter"]]) segEl.append(h("button", { "aria-pressed": String(size === v), text: t, onclick: () => { size = v; drawSeg(); run(); } })); };
      drawSeg(); run();
      body.append(h("p.muted.small", "Previously in this book — in its own words, from pages you've read."), segEl, out);
    }
    if (tab === "timeline") {
      body.append(h("p.muted.small", "Events in story order, up to your page."));
      const tl = C.timeline(gate);
      if (!tl.length) body.append(h("p.muted", "Read a little first."));
      for (const sec of tl) {
        const el = h("div.tl-sec", h("h4", C.tocTitle(sec.section, gate)));
        if (sec.introduced.length) el.append(h("div.chips", { style: { margin: "4px 0" } }, sec.introduced.slice(0, 6).map((e) => h("button.chip", { html: `${icon("person", 14)} Enter ${e.name}`, onclick: () => { tab = "people"; focus = e; draw(); } }))));
        for (const ev of sec.events) el.append(citeEl(R, ev, { sectionLabel: false }));
        if (sec.partial) el.append(h("p.small.muted", "…you're partway through this one."));
        body.append(el);
      }
    }
    if (tab === "map") {
      const map = C.characterMap(gate);
      if (map.nodes.length < 3) body.append(h("p.muted", "The map appears once you've met a few characters."));
      else { body.append(h("p.muted.small", `Character map with ${map.nodes.length} people. Lines join people who appear together; tap a name for their card.`), characterMap(map, (e) => { tab = "people"; focus = e; draw(); })); }
    }
    if (tab === "dial") {
      const cur = store.settings.spoilerDial;
      const opt = (v, t, d) => h("button.glass", { style: { textAlign: "left", padding: "14px 16px", borderRadius: "14px", border: cur === v ? "2px solid var(--accent)" : "2px solid transparent", width: "100%", margin: "6px 0", color: "inherit" }, onclick: () => { store.updateSettings({ spoilerDial: v }); setTimeout(draw, 30); } }, h("b", t), h("p.small.muted", { style: { margin: "4px 0 0" } }, d));
      body.append(h("div.label-cap", "Spoiler protection"), opt("STRICT", "Strict", "The companion uses only pages you've reached, and unread chapter titles stay hidden."), opt("LIGHT", "Light hints", "Still only what you've read, but cards may say a character appears again later."), opt("OFF", "Off", "For rereads and study: the companion can use the whole book."),
        h("div.label-cap", "What the companion knows"), h("p", `Up to ${Math.round((R.furthest * 100) / Math.max(1, R.len))}% of the book · ${R.book.sections[R.book.blocks[Math.min(R.book.blocks.length - 1, Math.max(0, R.toPos(Math.max(0, R.furthest - 1)).block))].section]?.title ?? ""}`),
        h("button.btn.ghost", { html: `${icon("wind", 18)} Wind back to this page`, onclick: () => { R.resetFurthestToHere(); draw(); } }),
        h("p.small.muted", { style: { marginTop: "10px" } }, "Jumped ahead by accident? Winding back makes the companion forget everything after the page you're on."));
    }
  };
  draw();
  sheet(R, "Companion", h("div", head, tabs, body));
}

/** A small force-directed layout of who appears with whom. */
function characterMap(map, onPick) {
  const NS = "http://www.w3.org/2000/svg", W = 600, H = 400;
  const svg = document.createElementNS(NS, "svg"); svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.classList.add("cmap"); svg.setAttribute("role", "img");
  const nodes = map.nodes.map((n, i) => ({ ...n, x: W / 2 + Math.cos(i * 2.4) * (60 + i * 6), y: H / 2 + Math.sin(i * 2.4) * (40 + i * 4), vx: 0, vy: 0, r: 6 + Math.min(16, Math.sqrt(n.weight)) }));
  const byId = new Map(nodes.map((n) => [n.entity.id, n]));
  const edges = map.edges.map((e) => ({ a: byId.get(e.a), b: byId.get(e.b), s: e.strength })).filter((e) => e.a && e.b);
  const maxS = Math.max(1, ...edges.map((e) => e.s));
  for (let it = 0; it < 260; it++) {
    for (const a of nodes) for (const b of nodes) { if (a === b) continue; const dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy + 0.01, f = 1800 / d2; a.vx += dx * f / Math.sqrt(d2); a.vy += dy * f / Math.sqrt(d2); }
    for (const e of edges) { const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, d = Math.hypot(dx, dy) || 1, k = (d - 90) * 0.012 * (0.4 + e.s / maxS); e.a.vx += dx / d * k * d * 0.05; e.a.vy += dy / d * k * d * 0.05; e.b.vx -= dx / d * k * d * 0.05; e.b.vy -= dy / d * k * d * 0.05; }
    for (const n of nodes) { n.vx += (W / 2 - n.x) * 0.004; n.vy += (H / 2 - n.y) * 0.006; n.x += Math.max(-8, Math.min(8, n.vx)); n.y += Math.max(-8, Math.min(8, n.vy)); n.vx *= 0.6; n.vy *= 0.6; n.x = Math.max(30, Math.min(W - 30, n.x)); n.y = Math.max(20, Math.min(H - 20, n.y)); }
  }
  for (const e of edges) { const l = document.createElementNS(NS, "line"); l.setAttribute("x1", e.a.x); l.setAttribute("y1", e.a.y); l.setAttribute("x2", e.b.x); l.setAttribute("y2", e.b.y); l.setAttribute("stroke-width", String(0.6 + 3 * e.s / maxS)); svg.append(l); }
  for (const n of nodes) {
    const g = document.createElementNS(NS, "g");
    const c = document.createElementNS(NS, "circle"); c.setAttribute("cx", n.x); c.setAttribute("cy", n.y); c.setAttribute("r", n.r); c.setAttribute("tabindex", "0"); c.setAttribute("aria-label", n.entity.name);
    c.addEventListener("click", () => onPick(n.entity)); c.addEventListener("keydown", (e) => e.key === "Enter" && onPick(n.entity));
    const t = document.createElementNS(NS, "text"); t.setAttribute("x", n.x); t.setAttribute("y", n.y + n.r + 12); t.setAttribute("text-anchor", "middle"); t.textContent = n.entity.name;
    g.append(c, t); svg.append(g);
  }
  return h("div", svg, h("ul.sr-only", nodes.map((n) => h("li", n.entity.name))));
}

// ---- other things ---------------------------------------------------------------------------------
export function recapPrompt(R, gapDays) {
  if (!R.companion) return;
  const size = R.companion.recapSizeFor(gapDays);
  const r = R.companion.recap(size, R.posOf(R.pos), R.gate);
  if (!r.parts.length) return;
  const body = h("div", h("p.muted", `It's been ${Math.round(gapDays)} days. Here's the story so far, in the book's own words.`));
  if (r.people.length) body.append(h("div.label-cap", "Who's been around"), h("div.chips", r.people.map((e) => h("span.chip", e.name))));
  for (const p of r.parts.slice(-4)) { if (p.heading) body.append(h("div.label-cap", p.heading)); for (const s of p.sentences.slice(0, 4)) body.append(citeEl(R, s, { sectionLabel: false })); }
  if (r.stoppedAt) body.append(h("div.label-cap", "Where you stopped"), citeEl(R, r.stoppedAt));
  body.append(h("div.dlg-actions", h("button.btn.primary", { text: "Continue reading", onclick: () => l.close() })));
  const l = sheet(R, "Previously in this book", body);
}

export function finishedCard(R) {
  const ann = R.ann;
  dialog({ title: "The end.", body: h("div", h("p.dlg-body", `You finished “${R.book.meta.title}”. ${ann.highlights.length ? `You kept ${ann.highlights.length} highlight${ann.highlights.length === 1 ? "" : "s"}.` : ""}`), h("p.small.muted", "It moves to your Finished shelf, and its spine in the reading room shows the wear.")),
    actions: [{ label: "Stay here" }, ann.highlights.length ? { label: "Export highlights", onClick: () => exportDialog(R.entry) } : null, { label: "Back to library", primary: true, onClick: () => R.exit() }].filter(Boolean) });
}

export function moreMenu(R, anchor) {
  menu(anchor, [
    { label: "About this book", icon: "info", onClick: () => aboutBook(R.entry) },
    { label: "Export highlights & notes", icon: "download", onClick: () => exportDialog(R.entry) },
    { label: R.original ? "Show Aura layout" : "Show original layout", icon: "original", onClick: () => R.showOriginal(!R.original) },
    { label: store.settings.focusMode ? "Focus mode off" : "Focus mode", icon: "eye", onClick: () => store.updateSettings({ focusMode: !store.settings.focusMode }) },
    { label: "Notes beside the page", icon: "note", onClick: () => R.desk.toggleDock() },
    { label: "Focus session", icon: "history", onClick: () => R.desk.startDialog() },
    { label: "Pop out the reader", icon: "layout", onClick: () => R.desk.popOut() },
    { label: "Wind back the companion to here", icon: "wind", onClick: () => R.resetFurthestToHere() },
    { label: document.fullscreenElement ? "Leave full screen" : "Full screen", icon: "fullscreen", onClick: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()) },
    { label: "Replay the gesture guide", icon: "play", onClick: () => { R.coachStep = 0; R.renderCoach(); } },
    { label: "Keyboard shortcuts", icon: "key", onClick: () => shortcuts(R) },
    "-",
    { label: "Back to library", icon: "back", onClick: () => R.exit() },
  ]);
}

export function shortcuts() {
  const rows = [["→ / Space / PgDn", "Next page"], ["← / Shift+Space / PgUp", "Previous page"], ["M", "Reading menu"], ["T", "Contents"], ["A", "Type & layout"], ["C", "Companion"], ["/ or Ctrl+F", "Search"], ["N / Shift+N", "Next / previous match"], ["B", "Ribbon (bookmark)"],
    ["H", "Highlight the selection"], ["D", "Define the selection"], ["X", "Explain the selection"], ["R", "Read aloud / pause"], ["F", "Focus mode"], ["N", "Notes beside the page"], ["S", "Focus session (timer and sound)"], ["P", "Pop-out reader"], ["Ctrl+K", "Command palette"], ["↑ / ↓", "Move focus between paragraphs"], ["O", "Original layout"], ["Ctrl+Z", "Undo"], ["Ctrl + / −, Ctrl+wheel", "Type size"], ["Backspace", "Back to where you were"], ["Home / End", "Start / furthest read"], ["Esc", "Close, or back to library"]];
  dialog({ title: "Keyboard shortcuts", body: h("div", { style: { display: "grid", gridTemplateColumns: "auto 1fr", gap: "8px 18px", fontSize: "14px" } }, rows.flatMap(([k, v]) => [h("span", k.split(" / ").map((x, i) => [i ? " / " : "", h("span.kbd", x)])), h("span.muted", v)])), actions: [{ label: "Close" }] });
}
void confirmDialog; void cardLines; void NOT_FOUND;
