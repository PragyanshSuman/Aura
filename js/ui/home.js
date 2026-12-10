// Home, Library, Discover and Shelves: the four tabs of the library.
import { store, bus } from "../data/store.js";
import { account } from "../data/account.js";
import { initials } from "./account.js";
import { CLASSICS, GENRES, MORE_GENRES, greeting, quoteOfTheDay } from "../data/classics.js";
import { h, clear, icon, iconBtn, toast, dialog, confirmDialog, promptDialog, menu, layer, pickFiles, download, fmt } from "./dom.js";
import { coverArt } from "./covers.js";
import { serverUrl } from "../data/server.js";
import { Export } from "../core/memory.js";
import { QUALITY_GATE } from "../core/model.js";

const ACCEPT = ".epub,.kepub,.pdf,.txt,.md,.markdown,.html,.htm,.xhtml,.docx,application/epub+zip,application/pdf,text/plain,text/markdown,text/html";
const open = (e) => { location.hash = `#/read/${encodeURIComponent(e.id)}`; };

// ---- covers ------------------------------------------------------------------------------------
export function coverEl(e, { badge = true } = {}) {
  const img = h("img", { alt: "", loading: "lazy", decoding: "async" });
  const box = h("div.cover", img);
  img.src = coverArt(e.title, e.author, e.id || e.title);
  if (e.hasCover && e.cover) store.coverUrl(e).then((u) => { if (u) img.src = u; });
  if (badge && e.format && e.format !== "EPUB") box.append(h("span.badge", e.format === "MARKDOWN" ? "MD" : e.format));
  if (e.finished) box.append(h("span.done", "Finished"));
  return box;
}

export function bookCard(e, { onOpen } = {}) {
  const card = h("div.book-card", { role: "button", tabindex: "0", "aria-label": `${e.title}${e.author ? ", " + e.author : ""}${e.progress ? ", " + fmt.pct(e.progress) + " read" : ""}` });
  card.append(coverEl(e), h("div.t", e.title), h("div.a", e.author || " "));
  if (e.progress > 0 && !e.finished) card.append(h("div.progress", h("i", { style: { width: fmt.pct(e.progress) } })));
  const more = iconBtn("more", `More for ${e.title}`, (ev) => { ev.stopPropagation(); bookMenu(more, e); }, "more");
  card.append(more);
  card.addEventListener("click", () => (onOpen || open)(e));
  card.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); (onOpen || open)(e); } });
  card.addEventListener("contextmenu", (ev) => { ev.preventDefault(); bookMenu(more, e); });
  return card;
}

// ---- the book menu -----------------------------------------------------------------------------
export function bookMenu(anchor, e) {
  const items = [
    { label: "Open", icon: "play", onClick: () => open(e) },
    { label: "About this book", icon: "info", onClick: () => aboutBook(e) },
    { label: "Add to shelf…", icon: "shelves", onClick: () => shelfDialog(e) },
    { label: "Export highlights & notes", icon: "download", onClick: () => exportDialog(e) },
    { label: e.finished ? "Mark as not finished" : "Mark as finished", icon: "check", onClick: () => store.updateEntry(e.id, { finished: !e.finished }) },
    { label: e.drawer ? `Take out of “${e.drawer}”` : "File in a drawer…", icon: "cabinet", onClick: () => drawerDialog(e) },
    { label: e.secret ? "Bring out of the secret room" : "Hide in the secret room", icon: "lock", onClick: () => toggleSecret(e) },
    { label: "Download original file", icon: "file", onClick: async () => { const f = await store.getFile(e.id); if (f) download(f, e.fileName.split("/").pop()); } },
    "-",
    { label: "Remove from library", icon: "trash", danger: true, onClick: async () => { if (await confirmDialog(`Remove “${e.title}”?`, "The book, its highlights, notes and your place in it will be removed from this browser.", "Remove", true, true)) { await store.removeBook(e.id); toast(`Removed “${e.title}”.`); } } },
  ];
  menu(anchor, items);
}

export async function aboutBook(e) {
  const book = await store.getBook(e.id);
  const m = book?.meta || {};
  const rows = [
    ["Author", e.author], ["Format", `${e.format}${e.layout === "FIXED" ? " · fixed layout" : ""}`], ["Language", e.language],
    ["Series", m.series ? `${m.series}${m.seriesIndex != null ? " · " + m.seriesIndex : ""}` : null], ["Publisher", m.publisher],
    ["Layout confidence", `${Math.round((e.quality ?? 1) * 100)}%${(e.quality ?? 1) < QUALITY_GATE ? " · opens in Original layout" : ""}`],
    ["Length", `${Math.round((e.length || 0) / 5.7 / 250)} pages (about ${fmt.minutes(Math.round((e.length || 0) / 5.7 / 238))} to read)`],
    ["Added", new Date(e.addedAt).toLocaleDateString()], ["File", e.fileName],
    ["Shelves", e.collections.join(", ")], ["Companion", e.aiOptOut ? "Off: the publisher reserved text-and-data-mining rights" : "On, spoiler-free"],
  ].filter((r) => r[1]);
  const body = h("div", h("div", { style: { display: "grid", gridTemplateColumns: "110px 1fr", gap: "18px", alignItems: "start" } }, coverEl(e), h("div", h("p.h2", e.title), h("p.muted", e.author || ""), m.description ? h("p.small.muted", { style: { lineHeight: "1.55" }, text: m.description.replace(/<[^>]+>/g, "").slice(0, 600) }) : null)),
    h("dl", { style: { display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 18px", marginTop: "18px", fontSize: "14px" } }, rows.flatMap(([k, v]) => [h("dt.muted", k), h("dd", { style: { margin: 0 } }, v)])),
    book?.qualityNotes?.length ? h("p.small.faint", book.qualityNotes.join(" · ")) : null);
  dialog({ title: "About this book", body, cls: "wide", lux: true, actions: [{ label: "Close" }, { label: "Open", primary: true, onClick: () => open(e) }] });
}

export function shelfDialog(e) {
  const list = h("div");
  const draw = () => {
    clear(list);
    const cur = store.entry(e.id);
    for (const s of store.shelves()) {
      const on = cur.collections.includes(s);
      list.append(h("label.switch-row", h("span.label", s), h("span.switch", h("input", { type: "checkbox", checked: on, onchange: async () => { await store.toggleShelf(e.id, s); draw(); } }), h("span.track"), h("span.thumb"))));
    }
    if (!store.shelves().length) list.append(h("p.muted", "No shelves yet. Make one for a mood, a project or a person."));
  };
  draw();
  const add = h("button.btn.ghost", { html: `${icon("add", 18)} New shelf`, onclick: async () => { const n = await promptDialog("New shelf", { hint: "e.g. Summer reading", ok: "Create", lux: true }); if (n?.trim()) { store.addShelf(n); await store.toggleShelf(e.id, n.trim()); draw(); } } });
  dialog({ title: `Shelves for “${e.title}”`, body: h("div", list, h("div", { style: { marginTop: "10px" } }, add)), lux: true, actions: [{ label: "Done", primary: true }] });
}

export function exportDialog(e) {
  const go = async (kind) => {
    const book = await store.getBook(e.id), ann = await store.getAnn(e.id);
    if (!ann.highlights.length && !ann.words.length) { toast("No highlights or saved words in this book yet."); return; }
    const base = e.title.replace(/[^\p{L}\p{N} ]+/gu, "").trim() || "highlights";
    if (kind === "csv") download(new Blob([Export.readwiseCsv(book, ann)], { type: "text/csv" }), `${base} (Readwise).csv`);
    else download(new Blob([Export.markdown(book, ann, kind === "obsidian")], { type: "text/markdown" }), `${base}${kind === "obsidian" ? " (Obsidian)" : ""}.md`);
  };
  dialog({ title: "Export highlights & notes", lux: true, body: h("p.dlg-body", "Your highlights, notes and word list, grouped by chapter."), actions: [{ label: "Cancel" }, { label: "Readwise CSV", onClick: () => go("csv") }, { label: "Obsidian", onClick: () => go("obsidian") }, { label: "Markdown / Notion", primary: true, onClick: () => go("md") }] });
}

async function drawerDialog(e) {
  if (e.drawer) { await store.updateEntry(e.id, { drawer: null }); toast(`“${e.title}” is back on the shelves.`); return; }
  const drawers = store.room.drawers;
  const body = h("div.chips", drawers.map((d) => h("button.chip", { text: d, onclick: async () => { await store.updateEntry(e.id, { drawer: d }); l?.close?.(); toast(`Filed in “${d}”. Documents in drawers open like a clipped stack of paper.`); } })),
    h("button.chip", { html: `${icon("add", 16)} New drawer`, onclick: async () => { const n = await promptDialog("Label a drawer", { hint: "e.g. Taxes 2026", ok: "Label", lux: true }); if (n?.trim()) { store.updateRoom((r) => ({ ...r, drawers: [...new Set([...r.drawers, n.trim()])].slice(0, 24 * r.wings.length) })); await store.updateEntry(e.id, { drawer: n.trim() }); toast(`Filed in “${n.trim()}”.`); } } }));
  let l = null;
  dialog({ title: "File in the archive cabinet", lux: true, body: h("div", h("p.dlg-body", "Drawers hold documents: letters, leases, notes. They stay out of the shelves and open as sheets of paper."), body), actions: [{ label: "Cancel" }] });
}

async function toggleSecret(e) {
  const { secretRoom } = await import("../room/secret.js");
  if (e.secret) { if (await secretRoom.unlock()) { await store.updateEntry(e.id, { secret: false }); toast(`“${e.title}” is back in the library.`); } return; }
  if (!(await secretRoom.ensureSetUp())) return;
  await store.updateEntry(e.id, { secret: true });
  toast(`“${e.title}” is behind the bookcase now. Open the secret room in the reading room to read it.`);
}

// ---- importing ----------------------------------------------------------------------------------
export async function addBooks(extra) {
  const files = await pickFiles(ACCEPT, true);
  if (files.length) return importWithProgress(files, extra);
}

export async function importWithProgress(files, extra = {}) {
  const card = h("div.import-progress.glass", { role: "status", "aria-live": "polite" });
  const title = h("p.h3", files.length === 1 ? "Adding a book…" : `Adding ${files.length} books…`), line = h("p.small.muted", ""), bar = h("i", { style: { width: "0%" } });
  card.append(title, line, h("div.progress", { style: { marginTop: "10px" } }, bar));
  document.body.append(card);
  let done = 0;
  const results = await store.importFiles(files, extra, (ev) => {
    if (ev.phase === "start") line.textContent = ev.name;
    if (ev.phase === "progress" && ev.p?.page) line.textContent = `${ev.name} · reading page ${ev.p.page} of ${ev.p.pages}`;
    if (ev.phase === "start") { bar.style.width = `${(done++ / files.length) * 100}%`; }
  });
  card.remove();
  const ok = results.filter((r) => r.ok), bad = results.filter((r) => !r.ok);
  for (const b of bad) toast(`${b.name}: ${b.message}`, { ms: 8000 });
  if (ok.length === 1) toast(ok[0].alreadyHad ? `“${ok[0].entry.title}” was already in your library.` : `Added “${ok[0].entry.title}”.`, { action: "Open", onAction: () => open(ok[0].entry) });
  else if (ok.length > 1) toast(`Added ${ok.length} books.`);
  return results;
}

export async function getClassic(c, { openAfter = true } = {}) {
  const owned = store.library.find((e) => e.gutenbergId === c.id);
  if (owned) { if (openAfter) open(owned); return owned; }
  const t = toast(`Downloading “${c.title}” from Project Gutenberg…`, { ms: 60000 });
  try {
    const r = await store.downloadGutenberg(c.id, c.title);
    t.remove();
    toast(`“${r.entry.title}” is on your shelf.`, { action: openAfter ? null : "Open", onAction: () => open(r.entry) });
    if (openAfter) open(r.entry);
    return r.entry;
  } catch (e) {
    t.remove();
    dialog({ title: "Couldn't download", lux: true, body: e.message, actions: [{ label: "Close" }, { label: "Open on gutenberg.org", primary: true, onClick: () => window.open(`https://www.gutenberg.org/ebooks/${c.id}`, "_blank", "noopener") }, { label: "Choose the file", onClick: () => addBooks({ gutenbergId: c.id }) }] });
    return null;
  }
}

function classicCard(c) {
  const owned = store.library.find((e) => e.gutenbergId === c.id);
  const e = owned || { id: `pg${c.id}`, title: c.title, author: c.author, format: "EPUB" };
  const card = bookCard(e, { onOpen: () => getClassic(c) });
  if (!owned) { card.querySelector(".more")?.remove(); card.append(h("div.a.gold", { style: { fontWeight: "600" } }, "Free · public domain")); }
  return card;
}

// The round button at the top right: your account, or a way to log in.
function accountButton(name) {
  const signed = account.signedIn();
  if (!signed) return h("a.btn.ghost.small.home-login", { href: "#/account/login", html: `${icon("person", 16)}<span>Log in</span>`, title: "Log in or create an account to sync your library" });
  const st = account.status.kind;
  return h("a.avatar.acct-home", { href: "#/account", "aria-label": "Your account", title: `${account.user.name} · ${account.user.email}`, dataset: { sync: st }, text: initials(account.user.name || name) });
}

// ---- Home -----------------------------------------------------------------------------------------
export async function renderHome(page) {
  const [title, sub] = greeting();
  const [q, who] = quoteOfTheDay();
  const lib = store.visibleLibrary();
  const reading = lib.filter((e) => e.lastOpened && !e.finished && !e.drawer).sort((a, b) => b.lastOpened - a.lastOpened);
  const search = h("input", { type: "search", placeholder: "Search your library", "aria-label": "Search your library", onkeydown: (ev) => { if (ev.key === "Enter" && ev.target.value.trim()) location.hash = `#/library/${encodeURIComponent(ev.target.value.trim())}`; } });
  const name = store.settings.name?.trim() || account.user?.name?.split(" ")[0];
  page.append(h("div.home-top", h("label.search-pill", { html: icon("search", 20) }, search, h("button.kbd-btn", { type: "button", title: "Command palette: books, chapters, highlights and commands", onclick: (ev) => { ev.preventDefault(); import("./palette.js").then((m) => m.openPalette(search.value)); }, text: navigator.platform?.startsWith("Mac") ? "⌘K" : "Ctrl K" })), h("div.grow", { style: { flex: 1 } }),
    accountButton(name)));

  const hero = h("section.hero");
  hero.append(h("div", h("h1.display", name ? `${title.replace(/\.$/, "")}, ${name}.` : title), h("p.greeting-sub", sub), h("p.quote", `“${q}”`, h("cite", `— ${who}`))));
  const cont = reading[0];
  if (cont) {
    const st = await store.getState(cont.id);
    const book = store.bookCache.get(cont.id);
    const left = store.minutesFor((1 - cont.progress) * (cont.length || 0));
    hero.append(h("div.continue.glass", { role: "button", tabindex: "0", onclick: () => open(cont), onkeydown: (ev) => ev.key === "Enter" && open(cont) },
      coverEl(cont), h("div.meta", h("div.tiny", "Continue reading"), h("p.h2", cont.title), h("p.muted.small", cont.author),
        h("div.progress", { style: { margin: "14px 0 8px" } }, h("i", { style: { width: fmt.pct(cont.progress) } })),
        h("p.small.muted", `${fmt.pct(cont.progress)} · about ${fmt.minutes(left)} left`, st.handoffFrom ? h("span.gold", ` · continuing from ${st.handoffFrom}`) : null),
        h("button.btn.primary.small", { style: { marginTop: "10px" }, html: `${icon("play", 16)} Continue` }))));
    void book;
  } else {
    hero.append(h("div.continue.glass", { style: { gridTemplateColumns: "1fr", cursor: "default" } },
      h("div.meta", h("div.tiny", "Welcome"), h("p.h2", lib.length ? "Pick up a book" : "Your library is empty — for now"),
        h("p.muted.small", { style: { lineHeight: "1.55" } }, `Drop an EPUB, PDF, Word, Markdown, HTML or text file anywhere on this page, or start with a free classic below. ${account.signedIn() ? "Books you add sync to your account, encrypted." : "Everything stays in this browser."}`),
        h("div.chips", { style: { marginTop: "12px" } }, h("button.btn.primary.small", { html: `${icon("add", 16)} Add books`, onclick: () => addBooks() }), h("button.btn.ghost.small", { text: "Browse classics", onclick: () => (location.hash = "#/discover") })))));
  }
  page.append(hero);

  // Week and streak.
  const week = store.week(), max = Math.max(30, ...week.map((d) => d.minutes)), total = week.reduce((s, d) => s + d.minutes, 0), streak = store.streak();
  const days = ["S", "M", "T", "W", "T", "F", "S"];
  const { goalRing } = await import("./insights.js");
  const goal = store.settings.dailyGoal, todayMin = store.todayMinutes();
  const ring = h("a.week-ring", { href: "#/insights", title: "Insights" }, goalRing(todayMin, goal, 92), h("small.muted", goal ? (todayMin >= goal ? "Goal met" : "Today's goal") : "Today"));
  const weekCard = h("div.week.glass", ring, h("div", { style: { display: "flex", alignItems: "baseline", gap: "12px" } }, h("p.h3", "This week"), h("span.muted.small", `${fmt.minutes(total)} read`), h("span", { style: { flex: 1 } }), streak ? h("span.gold.small", { style: { fontWeight: 600 } }, `${streak}-day streak`) : h("span.faint.small", "Read a minute today to start a streak")),
    h("div.week-bars", week.map((d, i) => h("div.bar", { class: i === 6 ? "today" : "", title: `${d.day.toLocaleDateString(undefined, { weekday: "long" })}: ${fmt.minutes(d.minutes)}` }, h("i", { style: { height: `${Math.max(3, (d.minutes / max) * 100)}%` } }), h("span", days[d.day.getDay()])))));
  const resCard = h("div.resurface.glass", h("div.tiny", "From your highlights"), h("p.muted.small", "Highlights come back on a spaced schedule — 1, 3, 7, 16, 35 days — so they stick."));
  page.append(h("section.stat-grid", weekCard, resCard));

  // Today's small things: review, save something to read, the notebook.
  const reviewTile = h("a.tile.glass", { href: "#/review" }, h("span.tile-ic", { html: icon("star", 22) }), h("div", h("b", "Review"), h("small.muted", "Checking…")));
  import("./notebook.js").then(async (m) => { const n = await m.dueCount(); reviewTile.querySelector("small").textContent = n ? `${n} highlight${n === 1 ? "" : "s"} due today` : "All caught up — come back tomorrow"; if (n) reviewTile.classList.add("due"); });
  const link = h("input", { type: "url", placeholder: "Paste a link to read later", "aria-label": "Save an article", onkeydown: (ev) => { if (ev.key === "Enter" && ev.target.value.trim()) { const v = ev.target.value; ev.target.value = ""; import("./articles.js").then((m) => m.saveArticle(v)).catch((err) => toast(err.message, { ms: 9000 })); } } });
  const saveTile = h("div.tile.glass.save-tile", h("span.tile-ic", { html: icon("link", 22) }), h("div.grow", h("b", "Save an article"), link),
    h("button.btn.text.small", { text: "Paste text", onclick: () => import("./articles.js").then((m) => m.pasteTextDialog()) }));
  const notesTile = h("a.tile.glass", { href: "#/notebook" }, h("span.tile-ic", { html: icon("note", 22) }), h("div", h("b", "Notebook"), h("small.muted", "Every highlight, in one place")));
  page.append(h("section.tiles", reviewTile, saveTile, notesTile));
  store.resurfaced().then((r) => {
    if (!r) { resCard.append(h("p.small.faint", "Highlight a passage while you read and it will resurface here.")); return; }
    resCard.append(h("blockquote", r.highlight.text.length > 280 ? r.highlight.text.slice(0, 280) + "…" : r.highlight.text), r.highlight.note ? h("p.small", r.highlight.note) : "",
      h("p.small.muted", `${r.entry.title}${r.entry.author ? " · " + r.entry.author : ""}`),
      h("div", h("button.btn.ghost.small", { text: "Go to the passage", onclick: () => (location.hash = `#/read/${encodeURIComponent(r.entry.id)}/${r.highlight.block}`) })));
  });

  if (reading.length > 1) {
    page.append(h("div.section-head", h("h2.h2", "Reading now"), h("span.count", `· ${reading.length}`)), h("div.carousel", reading.slice(0, 20).map((e) => bookCard(e))));
  }
  const recent = lib.filter((e) => !e.drawer).sort((a, b) => b.addedAt - a.addedAt).slice(0, 20);
  if (recent.length) page.append(h("div.section-head", h("h2.h2", "Recently added"), h("span.grow"), h("a.btn.text", { href: "#/library", text: "See all" })), h("div.carousel", recent.map((e) => bookCard(e))));
  page.append(h("div.section-head", h("h2.h2", "Free classics"), h("span.count", `· ${CLASSICS.length}`), h("span.grow"), h("a.btn.text", { href: "#/discover", text: "Discover more" })),
    h("div.carousel", CLASSICS.map(classicCard)));
  const off = bus.on("library", () => { /* refresh lightly */ });
  return off;
}

// ---- Library --------------------------------------------------------------------------------------
export function renderLibrary(page) {
  const initialQ = decodeURIComponent((location.hash.split("/")[2] || ""));
  let q = initialQ, filter = "All", shelf = null;
  const grid = h("div.grid"), head = h("div.section-head", { style: { marginTop: "6px" } });
  const search = h("input", { type: "search", value: q, placeholder: "Title, author or series", "aria-label": "Search your library", oninput: (e) => { q = e.target.value; draw(); } });
  const sortBtn = h("button.chip", { onclick: () => menu(sortBtn, [["RECENT", "Recently read"], ["TITLE", "Title"], ["AUTHOR", "Author & series"], ["PROGRESS", "Progress"]].map(([k, l]) => ({ label: (store.settings.librarySort === k ? "✓ " : "") + l, onClick: () => { store.updateSettings({ librarySort: k }); draw(); } }))) });
  const filters = h("div.chips.scroll");
  page.append(head, h("div.toolbar", h("label.search-pill", { style: { flex: "1 1 280px", maxWidth: "460px" }, html: icon("search", 20) }, search), h("span.grow"), sortBtn,
    h("button.btn.ghost.small", { html: `${icon("link", 16)} Save article`, onclick: () => import("./articles.js").then((m) => m.saveArticleDialog()) }),
    h("button.btn.primary.small", { html: `${icon("add", 16)} Add books`, onclick: () => addBooks() })), filters, h("div", { style: { height: "18px" } }), grid);

  function matches(e) {
    if (filter === "Reading" && !(e.progress > 0 && !e.finished)) return false;
    if (filter === "Unread" && (e.progress > 0 || e.finished)) return false;
    if (filter === "Finished" && !e.finished) return false;
    if (filter === "Documents" && !e.drawer) return false;
    if (filter === "Articles" && !e.article) return false;
    if (filter !== "Documents" && e.drawer && filter !== "All") return false;
    if (shelf && !e.collections.includes(shelf)) return false;
    if (q.trim()) { const s = `${e.title} ${e.author} ${e.series || ""} ${e.collections.join(" ")}`.toLowerCase(); return q.toLowerCase().split(/\s+/).every((w) => s.includes(w)); }
    return true;
  }
  function draw() {
    const sort = store.settings.librarySort;
    sortBtn.innerHTML = `${icon("sort", 16)} ${({ RECENT: "Recently read", TITLE: "Title", AUTHOR: "Author & series", PROGRESS: "Progress" })[sort]}`;
    clear(filters);
    for (const f of ["All", "Reading", "Unread", "Finished", "Documents", ...(store.library.some((x) => x.article) ? ["Articles"] : [])]) filters.append(h("button.chip", { "aria-pressed": String(filter === f && !shelf), text: f, onclick: () => { filter = f; shelf = null; draw(); } }));
    for (const s of store.shelves()) filters.append(h("button.chip", { "aria-pressed": String(shelf === s), html: `${icon("shelves", 15)} ${s}`, onclick: () => { shelf = shelf === s ? null : s; filter = "All"; draw(); } }));
    const list = store.visibleLibrary().filter(matches).sort((a, b) => {
      if (sort === "TITLE") return a.title.localeCompare(b.title);
      if (sort === "AUTHOR") return (a.author || "~").split(" ").pop().localeCompare((b.author || "~").split(" ").pop()) || (a.series || "").localeCompare(b.series || "") || (a.seriesIndex ?? 0) - (b.seriesIndex ?? 0);
      if (sort === "PROGRESS") return b.progress - a.progress;
      return (b.lastOpened || b.addedAt) - (a.lastOpened || a.addedAt);
    });
    clear(head).append(h("h1.h1", "Library"), h("span.count", `· ${store.visibleLibrary().length}`));
    clear(grid);
    if (!list.length) grid.append(h("div.empty", { style: { gridColumn: "1 / -1" } }, h("p.h2", store.library.length ? "Nothing matches." : "No books yet."), h("p", store.library.length ? "Try another word or filter." : "Add files, or drop them anywhere on this page.")));
    for (const e of list) grid.append(bookCard(e));
  }
  draw();
  return bus.on("library", draw);
}

// ---- Discover -------------------------------------------------------------------------------------
export function renderDiscover(page) {
  let genre = null;
  const grid = h("div.grid"), results = h("div");
  const input = h("input", { type: "search", placeholder: "Search 70,000 free books on Project Gutenberg", "aria-label": "Search Project Gutenberg", onkeydown: (e) => { if (e.key === "Enter") search(input.value); } });
  const chips = h("div.chips.scroll.genre-row");
  page.append(h("h1.h1", "Discover"), h("p.muted", { style: { margin: "8px 0 18px" } }, "Public-domain books from Project Gutenberg. Aura only goes online when you search or download."),
    h("div.toolbar", h("label.search-pill", { style: { flex: "1 1 320px", maxWidth: "620px" }, html: icon("search", 20) }, input), h("button.btn.primary.small", { text: "Search", onclick: () => search(input.value) })), results, chips, grid);
  const drawChips = () => { clear(chips); chips.append(h("button.chip", { "aria-pressed": String(!genre), text: "All", onclick: () => { genre = null; draw(); } })); for (const g of [...GENRES, ...MORE_GENRES]) chips.append(h("button.chip", { "aria-pressed": String(genre === g), text: g, onclick: () => { genre = g; draw(); } })); };
  const draw = () => { drawChips(); clear(grid); for (const c of CLASSICS.filter((c) => !genre || c.genres.includes(genre))) grid.append(classicCard(c)); };
  draw();
  async function search(term) {
    term = term.trim(); if (!term) return;
    clear(results).append(h("p.muted", "Searching…"));
    const local = CLASSICS.filter((c) => `${c.title} ${c.author}`.toLowerCase().includes(term.toLowerCase()));
    let hits = [];
    for (const u of [serverUrl(`proxy/gutendex?search=${encodeURIComponent(term)}`), `https://gutendex.com/books/?search=${encodeURIComponent(term)}`]) {
      try { const r = await fetch(u); if (!r.ok) continue; const j = await r.json(); hits = (j.results || []).map((b) => ({ id: b.id, title: b.title, author: (b.authors?.[0]?.name || "").split(", ").reverse().join(" "), language: (b.languages || []).join(", ") })); break; } catch { /* next */ }
    }
    if (!hits.length) hits = local.map((c) => ({ ...c, language: "en" }));
    clear(results);
    if (!hits.length) { results.append(h("p.muted", "No books found. Project Gutenberg's catalogue may be unreachable from here — try again later, or pick from the classics below.")); return; }
    results.append(h("div.section-head", { style: { marginTop: "6px" } }, h("h2.h3", `Results for “${term}”`), h("span.grow"), h("button.btn.text", { text: "Clear", onclick: () => clear(results) })));
    for (const r of hits.slice(0, 32)) {
      const owned = store.library.find((e) => e.gutenbergId === r.id);
      results.append(h("div.result-row", coverEl({ id: `pg${r.id}`, title: r.title, author: r.author }, { badge: false }), h("div.grow", h("div.t", r.title), h("div.small.muted", [r.author, r.language].filter(Boolean).join(" · "))),
        h("button.btn.small", { class: owned ? "ghost" : "primary", text: owned ? "Open" : "Read free", onclick: () => getClassic(r) })));
    }
  }
  return bus.on("library", draw);
}

// ---- Shelves --------------------------------------------------------------------------------------
export function renderShelves(page, openShelf) {
  const draw = () => {
    clear(page);
    if (openShelf) return drawShelf(openShelf);
    const lib = store.visibleLibrary();
    const groups = [["Reading", lib.filter((e) => e.progress > 0 && !e.finished && !e.drawer)], ["Finished", lib.filter((e) => e.finished)], ...store.shelves().map((s) => [s, lib.filter((e) => e.collections.includes(s))])];
    const docs = lib.filter((e) => e.drawer);
    if (docs.length) groups.push(["Documents", docs]);
    page.append(h("div.section-head", { style: { marginTop: 0 } }, h("h1.h1", "Shelves"), h("span.count", `· ${store.shelves().length}`), h("span.grow"),
      h("button.btn.primary.small", { html: `${icon("add", 16)} New shelf`, onclick: async () => { const n = await promptDialog("New shelf", { hint: "e.g. Book club", ok: "Create", lux: true }); if (n?.trim()) { store.addShelf(n); draw(); } } })),
      h("p.muted", { style: { margin: "0 0 22px" } }, "Group books however you like. Shelves stand as bookcases in the reading room, too."));
    const grid = h("div.shelf-grid");
    for (const [name, books] of groups) {
      const fan = h("div.fan");
      const show = books.slice(0, 5);
      if (!show.length) fan.append(h("div.empty-fan", "Empty shelf"));
      show.forEach((e, i) => { const c = coverEl(e, { badge: false }); const mid = (show.length - 1) / 2; c.style.transform = `translateX(-50%) translateX(${(i - mid) * 26}px) rotate(${(i - mid) * 7}deg)`; c.style.zIndex = String(10 - Math.abs(i - mid)); fan.append(c); });
      const custom = store.shelves().includes(name);
      const card = h("div.shelf-card.glass", { role: "button", tabindex: "0", onclick: () => (location.hash = `#/shelves/${encodeURIComponent(name)}`), onkeydown: (ev) => ev.key === "Enter" && (location.hash = `#/shelves/${encodeURIComponent(name)}`) },
        fan, h("div", { style: { display: "flex", alignItems: "center", gap: "6px" } }, h("div", { style: { flex: 1 } }, h("p.h3", name), h("p.small.muted", `${books.length} ${books.length === 1 ? "book" : "books"}`)),
          custom ? iconBtn("more", `Options for ${name}`, (ev) => { ev.stopPropagation(); shelfMenu(ev.currentTarget, name); }) : null));
      grid.append(card);
    }
    page.append(grid);
  };
  const shelfMenu = (anchor, name) => menu(anchor, [
    { label: "Rename", icon: "edit", onClick: async () => { const n = await promptDialog("Rename shelf", { value: name, ok: "Rename", lux: true }); if (n?.trim()) { await store.renameShelf(name, n); draw(); } } },
    { label: "Remove shelf", icon: "trash", danger: true, onClick: async () => { if (await confirmDialog(`Remove “${name}”?`, "The books stay in your library; only the shelf goes.", "Remove", true, true)) { await store.removeShelf(name); draw(); } } },
  ]);
  const drawShelf = (name) => {
    const lib = store.visibleLibrary();
    const books = name === "Reading" ? lib.filter((e) => e.progress > 0 && !e.finished && !e.drawer) : name === "Finished" ? lib.filter((e) => e.finished) : name === "Documents" ? lib.filter((e) => e.drawer) : lib.filter((e) => e.collections.includes(name));
    page.append(h("div.section-head", { style: { marginTop: 0 } }, iconBtn("back", "All shelves", () => (location.hash = "#/shelves")), h("h1.h1", name), h("span.count", `· ${books.length}`), h("span.grow"),
      store.shelves().includes(name) ? iconBtn("more", `Options for ${name}`, (ev) => shelfMenu(ev.currentTarget, name)) : null));
    const grid = h("div.grid");
    if (!books.length) grid.append(h("div.empty", { style: { gridColumn: "1 / -1" } }, h("p.h2", "Nothing here yet."), h("p", "Use a book's ⋯ menu to add it to this shelf.")));
    for (const e of books) grid.append(bookCard(e));
    page.append(grid);
  };
  draw();
  return bus.on("library", draw);
}
