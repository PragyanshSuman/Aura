// The notebook: everything you've marked, across every book, in one place — and a daily review
// that brings your highlights back on a spaced schedule so they stay with you.
import { store, bus } from "../data/store.js";
import { Quiz, HIGHLIGHT_RGB, Export } from "../core/memory.js";
import { h, clear, icon, toast, dialog, confirmDialog, download, fmt } from "./dom.js";
import { coverEl } from "./home.js";

const COLORS = ["YELLOW", "BLUE", "PINK", "GREEN", "ORANGE"];
const NAMES = { YELLOW: "Yellow", BLUE: "Blue", PINK: "Pink", GREEN: "Green", ORANGE: "Orange" };
const read = (id, block) => { location.hash = `#/read/${encodeURIComponent(id)}${block != null ? `/${block}` : ""}`; };

async function gather() {
  const books = store.visibleLibrary();
  const rows = [], words = [];
  for (const e of books) {
    const a = await store.getAnn(e.id);
    // Synced data can come from other versions of Aura (or the Android app): skip anything malformed.
    for (const x of a.highlights || []) if (x && typeof x.text === "string") rows.push({ e, x });
    for (const w of a.words || []) if (w && typeof w.word === "string") words.push({ e, w });
  }
  return { rows, words };
}

/** Highlights that are due for review today (never seen, or their interval has passed). */
export async function dueCount() {
  const { rows } = await gather();
  const recall = store.room.recall || {}, now = Date.now();
  return rows.filter(({ x }) => x.text.length >= 30 && x.text.length <= 600 && (recall[x.id]?.due ?? 0) <= now).length;
}

export async function renderNotebook(page, tab = "highlights") {
  page.classList.add("notebook");
  let data = await gather();
  const state = { q: "", color: null, book: null, sort: "recent" };
  const tabs = h("div.seg.nb-tabs", [["highlights", "Highlights"], ["review", "Review"], ["words", "Words"]].map(([k, t]) => h("button", { "aria-pressed": String(k === tab), text: t, onclick: () => { location.hash = k === "review" ? "#/review" : `#/notebook${k === "words" ? "/words" : ""}`; } })));
  const body = h("div");
  page.append(h("div.page-head", h("div", h("h1.h1", tab === "review" ? "Review" : "Notebook"), h("p.muted", { style: { margin: "6px 0 0" } }, tab === "review" ? "A few minutes a day keeps what you've read from slipping away." : "Every highlight, note and saved word, from every book.")), tabs), body);

  const drawHighlights = () => {
    clear(body);
    const search = h("label.search-pill", { html: icon("search", 18) }, h("input", { type: "search", placeholder: "Search highlights and notes", value: state.q, "aria-label": "Search highlights and notes", oninput: (e) => { state.q = e.target.value; list(); } }));
    const books = [...new Map(data.rows.map(({ e }) => [e.id, e])).values()];
    const bookSel = h("select.field.nb-select", { "aria-label": "Book", onchange: (e) => { state.book = e.target.value || null; list(); } }, h("option", { value: "", text: `All books (${books.length})` }), books.map((e) => h("option", { value: e.id, text: e.title, selected: state.book === e.id })));
    const sortSel = h("select.field.nb-select", { "aria-label": "Sort", onchange: (e) => { state.sort = e.target.value; list(); } }, [["recent", "Newest first"], ["book", "By book and page"], ["notes", "With notes first"]].map(([v, t]) => h("option", { value: v, text: t, selected: state.sort === v })));
    const chips = h("div.chips", h("button.chip", { "aria-pressed": String(!state.color), text: "All colours", onclick: () => { state.color = null; drawHighlights(); } }),
      COLORS.map((c) => h("button.chip", { "aria-pressed": String(state.color === c), onclick: () => { state.color = state.color === c ? null : c; drawHighlights(); } }, h("i.dot", { style: { background: HIGHLIGHT_RGB[c] } }), NAMES[c])));
    const exp = h("button.btn.ghost.small", { html: `${icon("download", 16)} Export all`, onclick: () => exportAll() });
    const out = h("div.nb-list");
    body.append(h("div.nb-tools", search, bookSel, sortSel, exp), chips, out);
    const list = () => {
      clear(out);
      const q = state.q.trim().toLowerCase();
      let rows = data.rows.filter(({ e, x }) => (!state.color || x.color === state.color) && (!state.book || e.id === state.book) && (!q || `${x.text} ${x.note || ""} ${e.title}`.toLowerCase().includes(q)));
      rows = rows.sort(state.sort === "book" ? (a, b) => a.e.title.localeCompare(b.e.title) || a.x.block - b.x.block || a.x.start - b.x.start : state.sort === "notes" ? (a, b) => !!b.x.note - !!a.x.note || b.x.created - a.x.created : (a, b) => (b.x.created || 0) - (a.x.created || 0));
      if (!data.rows.length) { out.append(h("div.empty", h("p.h2", "No highlights yet"), h("p", "Select a passage while you read and press H, or pick a colour. Everything you mark collects here."))); return; }
      if (!rows.length) { out.append(h("p.muted", "Nothing matches.")); return; }
      let lastBook = null;
      for (const { e, x } of rows.slice(0, 400)) {
        if (state.sort === "book" && lastBook !== e.id) { lastBook = e.id; out.append(h("div.nb-book", coverEl(e, { badge: false }), h("div", h("b", e.title), h("small.muted", e.author || "")))); }
        const note = h("textarea.nb-note", { rows: 1, placeholder: "Add a note…", "aria-label": "Note" }); note.value = x.note || "";
        note.addEventListener("change", async () => { const a = await store.getAnn(e.id); a.highlights = a.highlights.map((y) => (y.id === x.id ? { ...y, note: note.value.trim(), updated: Date.now() } : y)); await store.saveAnn(e.id, a); x.note = note.value.trim(); toast("Note saved."); });
        out.append(h("article.nb-card", { style: { "--c": HIGHLIGHT_RGB[x.color] || "#F0E442" } },
          h("blockquote", x.text), note,
          h("div.nb-meta", h("span", e.title), x.created ? h("span.faint", fmt.ago(x.created)) : null, h("span.grow"),
            h("button.btn.text.small", { html: `${icon("copy", 15)} Copy`, onclick: () => navigator.clipboard.writeText(`“${x.text}”\n— ${e.title}${e.author ? `, ${e.author}` : ""}${x.note ? `\n\n${x.note}` : ""}`).then(() => toast("Copied.")) }),
            h("button.btn.text.small", { html: `${icon("trash", 15)}`, title: "Delete highlight", "aria-label": "Delete highlight", onclick: async () => {
              if (!(await confirmDialog("Delete this highlight?", "Its note goes too.", "Delete", true, true))) return;
              const a = await store.getAnn(e.id); a.highlights = a.highlights.filter((y) => y.id !== x.id); a.deleted = [...(a.deleted || []), x.id]; await store.saveAnn(e.id, a);
              data.rows = data.rows.filter((r) => r.x.id !== x.id); list();
            } }),
            h("button.btn.ghost.small", { text: "Open in book", onclick: () => read(e.id, x.block) }))));
      }
      if (rows.length > 400) out.append(h("p.small.faint", `Showing 400 of ${rows.length}. Search or filter to narrow it down.`));
    };
    list();
  };

  const exportAll = async () => {
    const files = [];
    for (const e of store.visibleLibrary()) {
      const a = await store.getAnn(e.id);
      if (!a.highlights.length) continue;
      const book = await store.getBook(e.id);
      if (book) files.push({ name: `${e.title.replace(/[\\/:*?"<>|]+/g, " ").slice(0, 80)}.md`, data: new TextEncoder().encode(Export.markdown(book, a, true)) });
    }
    if (!files.length) { toast("No highlights to export yet."); return; }
    const { zipStore } = await import("../ingest/zip.js");
    download(new Blob([zipStore(files)], { type: "application/zip" }), `Aura notebook ${new Date().toISOString().slice(0, 10)}.zip`);
    toast(`Exported ${files.length} book${files.length === 1 ? "" : "s"} as Markdown — ready for Obsidian, Notion or Logseq.`);
  };

  const drawWords = async () => {
    clear(body);
    if (!data.words.length) { body.append(h("div.empty", h("p.h2", "No words yet"), h("p", "Define a word while you read (select it and press D), then save it. Your word list collects here, with the sentence you found it in."))); return; }
    const { Dictionary } = await import("../core/dictionary.js");
    const dict = new Dictionary();
    const grid = h("div.nb-words");
    body.append(h("div.nb-tools", h("span.muted", `${data.words.length} word${data.words.length === 1 ? "" : "s"}`), h("span.grow"),
      h("button.btn.ghost.small", { html: `${icon("download", 16)} Export as CSV`, onclick: () => { const csv = "word,sentence,book\n" + data.words.map(({ e, w }) => [w.word, w.sentence, e.title].map((v) => `"${String(v || "").replace(/"/g, '""')}"`).join(",")).join("\n"); download(new Blob([csv], { type: "text/csv" }), "Aura words.csv"); } })), grid);
    for (const { e, w } of data.words.sort((a, b) => (b.w.created || 0) - (a.w.created || 0))) {
      const gloss = h("p.small", "…");
      grid.append(h("article.nb-word.glass", h("h3.h3", w.word), gloss, h("q", w.sentence), h("div.nb-meta", h("span.faint", e.title), h("span.grow"), h("button.btn.text.small", { text: "In the book", onclick: () => read(e.id, w.block) }))));
      dict.define(w.word, w.sentence).then((d) => { gloss.textContent = d?.best ? d.best.gloss : d?.older?.[0]?.text?.slice(0, 200) || "—"; }).catch(() => { gloss.textContent = ""; });
    }
  };

  const drawReview = () => {
    clear(body);
    const sources = data.rows.map(({ e, x }) => ({ id: x.id, text: x.text, bookId: e.id, bookTitle: e.title, position: x.block }));
    const recall = store.room.recall || {}, now = Date.now();
    const due = sources.filter((s) => s.text.length >= 30 && s.text.length <= 600 && (recall[s.id]?.due ?? 0) <= now);
    const deck = Quiz.deck(sources, recall, now, Math.min(12, Math.max(5, due.length)));
    if (!deck.length) {
      body.append(h("div.empty", h("p.h2", "Nothing to review yet"), h("p", "Highlight passages in two or more books. Each day Aura turns a few into questions — fill-in-the-gap and which-book — and brings back the ones you're about to forget: after 10 minutes, a day, 3 days, a week, 3 weeks.")));
      return;
    }
    let i = 0, right = 0;
    const card = h("div.review-card.glass");
    const progress = h("div.review-progress", h("i"));
    body.append(h("p.muted.small", due.length ? `${due.length} highlight${due.length === 1 ? " is" : "s are"} due. Answer with 1–4, then Enter for the next.` : "Nothing is due — here's an extra round."), progress, card);
    const show = () => {
      clear(card);
      progress.firstChild.style.width = `${(i / deck.length) * 100}%`;
      if (i >= deck.length) {
        card.append(h("p.h2", `${right} of ${deck.length}`), h("p.muted", right === deck.length ? "Perfect. These come back later, further apart." : "The ones you missed come back sooner — that's how they stick."),
          h("div.row-actions", h("button.btn.ghost", { text: "Another round", onclick: () => { data && drawReview(); } }), h("a.btn.primary", { href: "#/home", text: "Done" })));
        return;
      }
      const q = deck[i];
      const [lead, quote] = q.prompt.split("\n\n");
      card.append(h("div.tiny", `${i + 1} of ${deck.length} · ${q.kind === "CLOZE" ? "Fill the gap" : "Which book?"}`), h("p.review-lead", lead), h("blockquote.review-q", (quote || "").replace(/^“|”$/g, "")));
      const choices = h("div.review-choices");
      let answered = false;
      const answer = (k) => {
        if (answered) return; answered = true;
        const ok = k === q.answer; if (ok) right++;
        store.updateRoom((r) => ({ ...r, recall: { ...(r.recall || {}), [q.source.id]: Quiz.after((r.recall || {})[q.source.id], ok, Date.now()) } }));
        [...choices.children].forEach((b, j) => { b.disabled = true; if (j === q.answer) b.classList.add("right"); else if (j === k) b.classList.add("wrong"); });
        card.append(h("div.row-actions", { style: { marginTop: "16px" } }, h("button.btn.text.small", { text: "See it in the book", onclick: () => read(q.source.bookId, q.source.position) }), h("span.grow"), h("button.btn.primary", { text: "Next ↵", onclick: next, autofocus: true })));
      };
      const next = () => { i++; show(); };
      q.choices.forEach((c, k) => choices.append(h("button.btn.ghost", { onclick: () => answer(k) }, h("span.kbd", String(k + 1)), h("span", c))));
      card.append(choices);
      card._answer = answer; card._next = () => answered && next();
    };
    show();
    const onKey = (e) => { if (e.target.closest?.("input, textarea") || !document.body.contains(card)) return; if (/^[1-4]$/.test(e.key)) card._answer?.(+e.key - 1); else if (e.key === "Enter") card._next?.(); };
    addEventListener("keydown", onKey);
    offs.push(() => removeEventListener("keydown", onKey));
  };

  const offs = [];
  (tab === "review" ? drawReview : tab === "words" ? drawWords : drawHighlights)();
  offs.push(bus.on("annotations", async () => { if (tab === "highlights") { data = await gather(); } }));
  return () => offs.forEach((f) => f());
}
void dialog;
