// The command palette (Ctrl/⌘ + K) and the keyboard shortcuts that work everywhere.
// Everything Aura can do is a few keystrokes away: open any book, jump to a chapter, find a
// highlight, search inside every book at once, change a setting, start a focus session.
import { store } from "../data/store.js";
import { account } from "../data/account.js";
import { CLASSICS } from "../data/classics.js";
import { h, clear, icon, layer, closeTop, toast, dialog, esc } from "./dom.js";

const SCREENS = [
  ["home", "Home", "home", "g h"], ["library", "Library", "library", "g l"], ["discover", "Discover free classics", "discover", "g d"], ["shelves", "Shelves", "shelves", "g s"],
  ["notebook", "Notebook — all highlights & notes", "note", "g n"], ["review", "Review — today's flashcards", "star", "g v"], ["insights", "Insights — goal, streaks & pace", "timeline", "g i"],
  ["room", "Reading room", "room", "g r"], ["groups", "Study groups", "group", "g g"], ["settings", "Settings", "settings", "g ,"],
];
const THEMES = [["PAPER", "Paper"], ["SEPIA", "Sepia"], ["CREAM", "Cream"], ["NIGHT", "Night"], ["BLACK", "Black"], ["CONTRAST", "High contrast"]];

/** How well `q` matches `text`: 0 for no match; words in order and at word starts score higher. */
export function fuzzy(q, text) {
  q = q.toLowerCase().trim(); text = text.toLowerCase();
  if (!q) return 1;
  const i = text.indexOf(q);
  if (i >= 0) return 100 - Math.min(40, i) + (i === 0 || /\W/.test(text[i - 1]) ? 30 : 0);
  const words = q.split(/\s+/);
  if (words.length > 1 && words.every((w) => text.includes(w))) return 50;
  let t = 0, run = 0, score = 0;
  for (const c of q.replace(/\s+/g, "")) { const k = text.indexOf(c, t); if (k < 0) return 0; run = k === t ? run + 1 : 0; score += 1 + run; t = k + 1; }
  return Math.min(40, score);
}

let allHighlights = null;
async function highlights() {
  if (allHighlights) return allHighlights;
  const out = [];
  for (const e of store.visibleLibrary()) { const a = await store.getAnn(e.id); for (const x of a.highlights) out.push({ e, x }); }
  allHighlights = out; setTimeout(() => { allHighlights = null; }, 60000);
  return out;
}

function items(q, hl) {
  const R = window.__auraReader;
  const out = [];
  const add = (group, label, run, { ic = "fwd", hint = "", sub = "", weight = 1, text = label } = {}) => {
    const s = fuzzy(q, text); if (s > 0) out.push({ group, label, sub, run, ic, hint, score: s * weight });
  };
  const lib = store.visibleLibrary();
  const cont = lib.filter((e) => e.lastOpened && !e.finished).sort((a, b) => b.lastOpened - a.lastOpened)[0];
  if (cont && !R) add("Continue", `Continue “${cont.title}”`, () => go(`#/read/${encodeURIComponent(cont.id)}`), { ic: "play", hint: "C", weight: q ? 0.8 : 3, text: `continue ${cont.title}` });
  if (R) {
    add("This book", "Contents", () => import("../reader/panels.js").then((p) => p.openContents(R)), { ic: "toc", hint: "T", weight: 1.3 });
    add("This book", "Notes beside the page", () => R.desk.toggleDock(), { ic: "note", hint: "N", weight: 1.3, text: "notes dock highlights side panel" });
    add("This book", "Start a focus session", () => R.desk.startDialog(), { ic: "history", hint: "S", weight: 1.3, text: "focus session timer pomodoro ambient sound rain" });
    add("This book", "Pop out the reader", () => R.desk.popOut(), { ic: "layout", hint: "P", weight: 1.3, text: "pop out picture in picture mini always on top" });
    add("This book", "Ask the companion", () => import("../reader/panels.js").then((p) => p.openCompanion(R)), { ic: "companion", hint: "C", weight: 1.2 });
    add("This book", "Search in this book", () => import("../reader/panels.js").then((p) => p.openSearch(R)), { ic: "search", hint: "/", weight: 1.2 });
    add("This book", "Type & layout", () => import("../reader/panels.js").then((p) => p.openType(R)), { ic: "type", hint: "A", weight: 1.1 });
    add("This book", R.speech?.playing ? "Pause reading aloud" : "Read aloud", () => R.toggleSpeech(), { ic: "speak", hint: "R" });
    if (q) for (const s of R.book.sections) {
      if (!s.title || s.start > R.furthest + 2000 && store.settings.spoilerDial === "STRICT") continue;
      const t = R.companion?.tocTitle?.(s, R.gate) ?? s.title;
      add("Chapters", t, () => R.jumpTo({ block: blockOf(R.book, s.start), offset: 0 }), { ic: "toc", weight: 1.15 });
    }
  }
  for (const e of lib) add("Books", e.title, () => go(`#/read/${encodeURIComponent(e.id)}`), { ic: e.format === "PDF" ? "pdf" : "library", sub: [e.author, e.progress > 0 && !e.finished ? `${Math.round(e.progress * 100)}%` : e.finished ? "finished" : ""].filter(Boolean).join(" · "), text: `${e.title} ${e.author}`, weight: q ? 1.2 : 0.2 });
  for (const [r, label, ic, keys] of SCREENS) add("Go to", label, () => go(`#/${r}`), { ic, hint: keys, weight: q ? 1 : 0.6 });
  if (account.signedIn()) {
    add("Account", `Your account — ${account.user.name}`, () => go("#/account"), { ic: "person", text: "account profile devices storage password recovery " + account.user.email });
    add("Account", "Sync my library now", () => account.syncNow().then(() => toast("Your library is up to date."), (e) => toast(e.message)), { ic: "sync", text: "sync now upload download cloud account" });
    add("Account", "Log out", () => go("#/account"), { ic: "logout", text: "log out sign out logout signout", weight: 0.8 });
  } else {
    add("Account", "Log in", () => go("#/account/login"), { ic: "person", text: "log in login sign in signin account" });
    add("Account", "Create an account", () => go("#/account/signup"), { ic: "person", text: "sign up signup register create account new" });
  }
  add("Actions", "Add books from your computer", async () => (await import("./home.js")).addBooks(), { ic: "add", hint: "Ctrl O", text: "add import books files upload epub pdf" });
  add("Actions", "Save an article from a link", async () => (await import("./articles.js")).saveArticleDialog(), { ic: "link", text: "save article web page link url read later", weight: 1.1 });
  add("Actions", "Paste text as a new document", async () => (await import("./articles.js")).pasteTextDialog(), { ic: "note", text: "paste text clipboard new document note" });
  add("Actions", "Set your daily reading goal", () => goalDialog(), { ic: "star", text: "daily goal minutes target habit" });
  for (const [k, t, ic] of [["dark", "Switch to the dark app theme", "moon"], ["light", "Switch to the light app theme", "sun"], ["system", "Make the app theme match the system", "sun"]]) if ((store.settings.uiTheme || "dark") !== k)
    add("Theme", t, () => { store.updateSettings({ uiTheme: k }); }, { ic, weight: 1.05, text: `app theme ${k} mode appearance light dark night day colour color` });
  for (const [k, t] of THEMES) add("Theme", `Reading theme: ${t}`, () => { store.updateSettings({ theme: k, followSystemDark: false }); toast(`Theme: ${t}.`); }, { ic: k === "NIGHT" || k === "BLACK" ? "moon" : "sun", weight: 0.9, text: `theme ${t} dark light mode` });
  add("Settings", store.settings.pageSound ? "Turn page sound off" : "Turn page sound on", () => store.updateSettings({ pageSound: !store.settings.pageSound }), { ic: "soundOn", text: "page sound turn audio mute" });
  add("Settings", store.settings.pageTurn === "CURL" ? "Page turn: slide instead of curl" : "Page turn: paper curl", () => store.updateSettings({ pageTurn: store.settings.pageTurn === "CURL" ? "SLIDE" : "CURL" }), { ic: "layout", text: "page turn curl slide animation" });
  add("Settings", store.settings.reduceMotion ? "Reduce motion: off" : "Reduce motion: on", () => store.updateSettings({ reduceMotion: !store.settings.reduceMotion }), { ic: "eye", text: "reduce motion animation" });
  add("Settings", "Keyboard shortcuts", () => shortcutsDialog(), { ic: "key", hint: "?", text: "keyboard shortcuts keys help" });
  if (q) for (const c of CLASSICS) if (!lib.some((e) => e.gutenbergId === c.id)) add("Free classics", c.title, async () => (await import("./home.js")).getClassic(c), { ic: "globe", sub: `${c.author} · free download`, text: `${c.title} ${c.author}`, weight: 0.7 });
  if (q.length >= 3 && hl) for (const { e, x } of hl) { const text = `${x.text} ${x.note || ""}`; const s = fuzzy(q, text); if (s >= 60) out.push({ group: "Highlights", label: x.text.length > 110 ? x.text.slice(0, 110) + "…" : x.text, sub: e.title + (x.note ? ` · ${x.note}` : ""), ic: "highlight", score: s * 0.8, run: () => go(`#/read/${encodeURIComponent(e.id)}/${x.block}`) }); }
  if (q.trim().length >= 3) out.push({ group: "Everywhere", label: `Search inside every book for “${q.trim()}”`, ic: "search", hint: "Enter", score: 0.5, deep: true });
  const order = ["Continue", "This book", "Books", "Chapters", "Highlights", "Go to", "Actions", "Account", "Theme", "Settings", "Free classics", "Everywhere"];
  out.sort((a, b) => b.score - a.score || order.indexOf(a.group) - order.indexOf(b.group));
  return out.slice(0, q ? 40 : 18);
}
const blockOf = (book, g) => { let lo = 0, hi = book.blocks.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (book.blocks[m].start <= g) lo = m; else hi = m - 1; } return lo; };
const go = (hash) => { if (location.hash === hash) window.dispatchEvent(new HashChangeEvent("hashchange")); else location.hash = hash; };

export async function openPalette(initial = "") {
  if (document.querySelector(".scrim.palette")) return;
  const input = h("input.pal-input", { type: "text", placeholder: "Type a book, a chapter, a highlight, a screen or a command…", "aria-label": "Command palette", autofocus: true, autocomplete: "off", spellcheck: false, value: initial });
  const list = h("div.pal-list", { role: "listbox" });
  const foot = h("div.pal-foot", h("span", h("span.kbd", "↑↓"), " move"), h("span", h("span.kbd", "Enter"), " open"), h("span", h("span.kbd", "Esc"), " close"), h("span.grow"), h("span", "Search inside every book: type, then pick the last line"));
  const box = h("div.pal-box", h("div.pal-top", { html: icon("search", 20) }, input), list, foot);
  const l = layer(box, { kind: "palette", lux: true, label: "Command palette" });
  let shown = [], sel = 0, hl = null, deep = null;
  highlights().then((x) => { hl = x; if (input.value.trim().length >= 3) draw(); });
  const draw = () => {
    deep = null;
    shown = items(input.value, hl); sel = 0; render();
  };
  const render = () => {
    clear(list);
    let group = null;
    shown.forEach((it, i) => {
      if (it.group !== group) { group = it.group; list.append(h("div.pal-group", group)); }
      list.append(h("button.pal-item", { role: "option", "aria-selected": String(i === sel), class: i === sel ? "on" : "", onmousemove: () => { if (sel !== i) { sel = i; mark(); } }, onclick: () => run(i) },
        h("span.pal-ic", { html: icon(it.ic, 18) }), h("span.pal-text", h("span", it.label), it.sub ? h("small", it.sub) : null), it.hint ? h("span.kbd", it.hint) : null));
    });
    if (!shown.length) list.append(h("p.pal-empty", "Nothing matches. Try fewer letters, or search inside every book."));
  };
  const mark = () => { [...list.querySelectorAll(".pal-item")].forEach((b, i) => { b.classList.toggle("on", i === sel); b.setAttribute("aria-selected", String(i === sel)); }); list.querySelectorAll(".pal-item")[sel]?.scrollIntoView({ block: "nearest" }); };
  const run = async (i) => {
    const it = shown[i]; if (!it) return;
    if (it.deep) return searchDeep(input.value.trim());
    l.close(); setTimeout(() => it.run(), 30);
  };
  const searchDeep = async (q) => {
    deep = q;
    clear(list).append(h("p.pal-empty", "Looking inside your books…"));
    const { searchAll } = await import("../data/fulltext.js");
    const res = await searchAll(q, { onProgress: (n, of) => { if (deep === q) list.firstChild.textContent = `Looking inside your books… ${n} of ${of}`; } });
    if (deep !== q) return;
    shown = res.map((r) => ({ group: `Inside your books — “${q}”`, label: r.snippet, sub: r.entry.title, ic: "quote", run: () => go(`#/read/${encodeURIComponent(r.entry.id)}/${r.block}`) }));
    sel = 0; render();
    if (!shown.length) list.append(h("p.pal-empty", `No book mentions “${q}”.`));
  };
  input.addEventListener("input", draw);
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "ArrowDown") { e.preventDefault(); sel = Math.min(shown.length - 1, sel + 1); mark(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); sel = Math.max(0, sel - 1); mark(); }
    else if (e.key === "Enter") { e.preventDefault(); run(sel); }
    else if (e.key === "Escape") { e.preventDefault(); if (deep) draw(); else l.close(); }
  });
  draw();
}

export async function goalDialog() {
  const cur = store.settings.dailyGoal;
  const opts = [[0, "No goal"], [10, "10 min"], [20, "20 min"], [30, "30 min"], [45, "45 min"], [60, "1 hour"]];
  let v = cur;
  await dialog({
    title: "Daily reading goal", lux: true,
    body: h("div.form", h("p.small.muted", "A small daily goal is the surest way to read more. Your streak counts every day you read at least a minute; the goal ring on Home fills as you read."),
      h("div.seg.wrap", opts.map(([m, t]) => h("button", { "aria-pressed": String(m === cur), text: t, onclick: (e) => { v = m; for (const b of e.target.parentNode.children) b.setAttribute("aria-pressed", String(b === e.target)); } })))),
    actions: [{ label: "Cancel" }, { label: "Save", primary: true, onClick: () => { store.updateSettings({ dailyGoal: v }); toast(v ? `Daily goal: ${v} minutes.` : "No daily goal."); } }],
  });
}

export function shortcutsDialog() {
  const rows = [["Ctrl K / ⌘ K", "Command palette: books, chapters, highlights, commands"], ["/", "Search this screen"], ["C", "Continue reading"], ["Ctrl O", "Add books"],
    ["g h · g l · g d · g s", "Home · Library · Discover · Shelves"], ["g n · g v · g i", "Notebook · Review · Insights"], ["g r · g g · g ,", "Reading room · Study groups · Settings"], ["?", "These shortcuts"],
    ["In a book", "→ ← turn · T contents · N notes · S focus session · P pop-out · / search · ? all reading keys"]];
  dialog({ title: "Keyboard shortcuts", lux: true, body: h("div.keys-grid", rows.flatMap(([k, v]) => [h("span", k.split(" · ").map((x, i) => [i ? " · " : "", h("span.kbd", x)])), h("span.muted", v)])), actions: [{ label: "Close" }] });
}

/** Shortcuts that work on every screen (the reader adds its own). */
export function installShortcuts() {
  let gPending = 0;
  addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey, k = e.key;
    if (mod && k.toLowerCase() === "k") { e.preventDefault(); if (document.querySelector(".scrim.palette")) closeTop(); else openPalette(); return; }
    if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
    if (document.querySelector(".scrim.on:not(.toast)") && k !== "Escape") return;
    const inReader = !!window.__auraReader;
    if (mod && k.toLowerCase() === "o") { e.preventDefault(); import("./home.js").then((m) => m.addBooks()); return; }
    if (mod || e.altKey || inReader) return;
    if (k === "Escape") { closeTop(); return; }
    if (gPending && Date.now() - gPending < 1200) {
      gPending = 0;
      const to = { h: "home", l: "library", d: "discover", s: "shelves", n: "notebook", v: "review", i: "insights", r: "room", g: "groups", ",": "settings" }[k.toLowerCase()];
      if (to) { e.preventDefault(); location.hash = `#/${to}`; }
      return;
    }
    if (k === "g") { gPending = Date.now(); return; }
    if (k === "?") { e.preventDefault(); shortcutsDialog(); return; }
    if (k === "/") { const f = document.querySelector("#main input[type=search], #main .search-pill input, #main input.field"); e.preventDefault(); if (f) f.focus(); else openPalette(); return; }
    if (k === "c" || k === "C") { const c = store.visibleLibrary().filter((x) => x.lastOpened && !x.finished).sort((a, b) => b.lastOpened - a.lastOpened)[0]; if (c) location.hash = `#/read/${encodeURIComponent(c.id)}`; }
  });
}
void esc;
