// The reading room: your library as a 3D room you walk around. Bookcases hold what you're reading,
// what's new, what you've finished, the free classics and your own shelves; the archive cabinet
// holds documents in labelled drawers; the owl is the librarian (and sets the exam); a lever opens
// the secret room. Everything here works without the 3D view too, for browsers without WebGL2.
import { store, bus, WING_NAMES, MAX_DRAWERS } from "../data/store.js";
import { CLASSICS } from "../data/classics.js";
import { Librarian, TextIndex, PlaceKind } from "../core/librarian.js";
import { Quiz } from "../core/memory.js";
import { blockAt } from "../core/model.js";
import { secretRoom } from "./secret.js";
import { mountRoom3D } from "./room3d.js";
import { h, clear, icon, iconBtn, toast, layer, dialog, promptDialog, confirmDialog, menu, fmt, esc, pickFiles } from "../ui/dom.js";
import { coverEl, bookMenu, getClassic, importWithProgress } from "../ui/home.js";

const CASE_COUNT = 15;
const PER_WING_FIRST = CASE_COUNT - 4, PER_WING = CASE_COUNT;
const MODES = [["AUTO", "Follow the clock"], ["DAY", "Daylight"], ["DUSK", "Golden hour"], ["NIGHT", "Night, by lamplight"]];
const WEATHERS = [["CLEAR", "Clear skies"], ["RAIN", "Rain on the windows"], ["STORM", "Thunderstorm"], ["SNOW", "Snowfall"], ["FOG", "Fog"], ["LIVE", "Live: your area's weather"]];
const openBook = (id, block) => { location.hash = `#/read/${encodeURIComponent(id)}${block != null ? `/${block}` : ""}`; };

// ---- which book stands where ----------------------------------------------------------------
function layout() {
  const room = store.room, names = room.names || {};
  const lib = store.library.filter((e) => !e.secret && !e.drawer);
  const shelves = store.shelves();
  const wings = Math.max(1, 1 + Math.ceil(Math.max(0, shelves.length - PER_WING_FIRST) / PER_WING));
  const wing = Math.min(room.wing || 0, wings - 1);
  const onUserShelf = (e) => e.collections?.find((c) => shelves.includes(c));
  const builtin = [
    { key: "Reading", label: "Reading", test: (e) => !onUserShelf(e) && !e.finished && e.progress > 0 && !e.gutenbergId },
    { key: "New & unread", label: "New & unread", test: (e) => !onUserShelf(e) && !e.finished && !(e.progress > 0) && !e.gutenbergId },
    { key: "Finished", label: "Finished", test: (e) => !onUserShelf(e) && e.finished },
    { key: "Classics", label: "Public domain", test: (e) => !onUserShelf(e) && !e.finished && !!e.gutenbergId },
  ];
  const keys = wing === 0 ? [...builtin, ...shelves.slice(0, PER_WING_FIRST).map((s) => ({ key: s, label: s, test: (e) => onUserShelf(e) === s, user: true }))]
    : shelves.slice(PER_WING_FIRST + (wing - 1) * PER_WING, PER_WING_FIRST + wing * PER_WING).map((s) => ({ key: s, label: s, test: (e) => onUserShelf(e) === s, user: true }));
  const cases = keys.map((k) => ({ ...k, label: (names[k.key] || k.label).slice(0, 24) }));
  const books = [], placeOf = new Map();
  const wear = (e) => (e.finished ? 0.7 : e.progress > 0 ? 0.25 + e.progress * 0.5 : 0);
  for (const c of cases) {
    for (const e of lib.filter(c.test).sort((a, b) => (b.lastOpened || b.addedAt) - (a.lastOpened || a.addedAt))) {
      placeOf.set(e.id, c.label);
      books.push({ id: e.id, title: e.title, author: e.author, group: c.key, progress: e.progress || 0, length: e.length, wear: wear(e),
        dusty: !e.lastOpened && Date.now() - (e.addedAt || 0) > 30 * 864e5 && !(room.dusted || {})[e.id], flags: 0, ribbon: false });
    }
    if (c.key === "Classics") for (const k of CLASSICS.slice(0, 15)) if (!store.library.some((e) => e.gutenbergId === k.id))
      books.push({ id: `classic:${k.id}`, title: k.title, author: k.author, group: "Classics", progress: 0, length: 300000 + (k.id % 7) * 90000, wear: 0, dusty: k.id % 3 === 0 });
  }
  return { cases, books, wing, wings, placeOf };
}

async function decorate(books) {
  // Paper flags for highlights and a ribbon for a bookmark, on the books you've marked.
  for (const b of books.slice(0, 64)) {
    if (b.id.startsWith("classic:")) continue;
    const a = await store.getAnn(b.id);
    b.flags = a.highlights.length; b.ribbon = a.bookmarks.length > 0;
  }
}

const weekMinutes = () => store.week().reduce((s, d) => s + (d.minutes || 0), 0);
const weekText = () => { const m = weekMinutes(); return m ? `This week · ${Math.floor(m / 60)}h ${m % 60}m read` : "No reading yet this week"; };

// ---- live weather (opt-in) --------------------------------------------------------------------
async function liveWeather() {
  const pos = await new Promise((res, rej) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(res, rej, { maximumAge: 36e5, timeout: 12000 }) : rej(new Error("No location")));
  const lat = pos.coords.latitude.toFixed(1), lon = pos.coords.longitude.toFixed(1); // about 10 km: enough for the weather
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=weather_code,is_day`);
  const j = await r.json(), c = j.current?.weather_code ?? 0;
  const weather = c >= 95 ? "STORM" : (c >= 71 && c <= 77) || c === 85 || c === 86 ? "SNOW" : (c >= 51 && c <= 67) || (c >= 80 && c <= 82) ? "RAIN" : c === 45 || c === 48 ? "FOG" : "CLEAR";
  return { weather, day: j.current?.is_day === 1 };
}

// ---- the librarian ----------------------------------------------------------------------------
const indexes = new Map();
async function librarian(placeOf) {
  const wing = WING_NAMES[store.room.wing || 0];
  const holdings = store.library.filter((e) => !e.secret || secretRoom.unlocked).map((e) => ({
    id: e.id, title: e.title, author: e.author, format: e.format, progress: e.progress, finished: e.finished, lastOpened: e.lastOpened, addedAt: e.addedAt, length: e.length, collections: e.collections,
    place: e.secret ? { kind: PlaceKind.ELSEWHERE, name: "Secret room" } : e.drawer ? { kind: PlaceKind.DRAWER, name: e.drawer } : placeOf.has(e.id) ? { kind: PlaceKind.SHELF, name: placeOf.get(e.id), wing: store.room.wings?.length > 1 ? wing : null } : { kind: PlaceKind.ELSEWHERE, name: "Library" },
  }));
  const indexOf = async (id) => { if (!indexes.has(id)) { const b = await store.getBook(id); indexes.set(id, b ? TextIndex.build(b) : null); } return indexes.get(id); };
  const slice = async (id, s, e) => { const { bookText } = await import("../core/model.js"); const b = await store.getBook(id); return b ? bookText(b, s, e) : ""; };
  return new Librarian(holdings, indexOf, slice);
}

function librarianPanel(ctx) {
  const thread = h("div.lib-thread");
  const input = h("input.field", { placeholder: "Ask where anything is…", "aria-label": "Ask the librarian", autofocus: true });
  const ask = async (q, quiet = false) => {
    if (!q.trim()) return;
    if (!quiet) thread.append(h("div.lib-q", q));
    input.value = "";
    const lib = await librarian(ctx.placeOf);
    const r = await lib.ask(q);
    const turn = h("div.lib-a", h("div.who", { html: `${icon("owl", 16)} The librarian` }), h("p", r.text));
    for (const f of (r.findings || []).slice(0, 6)) {
      const e = store.entry(f.holding.id);
      turn.append(h("div.finding", e ? coverEl(e, { badge: false }) : null,
        h("div.grow", h("b", f.holding.title), h("small.muted", f.snippet ? `…${f.snippet}…` : f.why || f.holding.author || "")),
        ctx.api && ctx.api.goTo && ctx.placeOf.has(f.holding.id) ? h("button.btn.ghost.small", { text: "Take me there", onclick: () => { l.close(); ctx.api.goTo(f.holding.id); setTimeout(() => heldCard(ctx, f.holding.id), 1400); } }) : null,
        h("button.btn.primary.small", { text: "Open", onclick: async () => { l.close(); let block = null; if (f.position != null) { const b = await store.getBook(f.holding.id); if (b) block = blockAt(b, f.position); } openBook(f.holding.id, block); } })));
    }
    if (r.suggestions?.length) turn.append(h("div.chips", r.suggestions.map((s) => h("button.chip", { text: s, onclick: () => ask(s) }))));
    thread.append(turn); thread.scrollTop = thread.scrollHeight;
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") ask(input.value); });
  const body = h("div.lib-panel", h("div.sheet-head", h("h2.h2", { html: `${icon("owl", 24)} The librarian` }), iconBtn("close", "Close", () => l.close())),
    thread, h("div.lib-input", input, h("button.btn.primary", { text: "Ask", onclick: () => ask(input.value) })),
    h("div.row-actions", { style: { marginTop: "10px" } }, h("button.btn.ghost.small", { html: `${icon("star", 16)} The owl's exam`, onclick: () => { l.close(); examPanel(); } })));
  const l = layer(body, { kind: "sheet", lux: true, side: "right", label: "The librarian" });
  ask("hello", true);
}

// ---- the owl's exam: spaced recall of your own highlights ----------------------------------
async function examPanel() {
  const sources = [];
  for (const e of store.library) { if (e.secret) continue; const a = await store.getAnn(e.id); for (const x of a.highlights) sources.push({ id: x.id, text: x.text, bookId: e.id, bookTitle: e.title, position: x.block }); }
  const deck = Quiz.deck(sources, store.room.recall || {}, Date.now(), 10);
  const box = h("div.exam");
  const l = layer(h("div.lib-panel", h("div.sheet-head", h("h2.h2", { html: `${icon("owl", 24)} The owl's exam` }), iconBtn("close", "Close", () => l.close())), box), { kind: "sheet", lux: true, side: "right", label: "The owl's exam" });
  if (!deck.length) { box.append(h("p.muted", "Highlight a few passages in two or more books, and the owl will test you on them — on a schedule that brings back what you're about to forget.")); return; }
  let i = 0, right = 0;
  const show = () => {
    clear(box);
    if (i >= deck.length) { box.append(h("h3.h3", `${right} of ${deck.length}`), h("p.muted", right === deck.length ? "Perfect. The owl approves." : "The ones you missed come back sooner."), h("button.btn.primary", { text: "Done", onclick: () => l.close() })); return; }
    const q = deck[i];
    box.append(h("p.small.faint", `Question ${i + 1} of ${deck.length}`), h("p.exam-q", q.prompt));
    const choices = h("div.exam-choices");
    q.choices.forEach((c, k) => choices.append(h("button.btn.ghost", { text: c, onclick: () => {
      const ok = k === q.answer; if (ok) right++;
      store.updateRoom((r) => ({ ...r, recall: { ...(r.recall || {}), [q.source.id]: Quiz.after((r.recall || {})[q.source.id], ok, Date.now()) } }));
      [...choices.children].forEach((b, j) => { b.disabled = true; if (j === q.answer) b.classList.add("right"); else if (j === k) b.classList.add("wrong"); });
      box.append(h("div.row-actions", { style: { marginTop: "12px" } }, h("button.btn.text.small", { text: "See it in the book", onclick: () => { l.close(); openBook(q.source.bookId, q.source.position); } }), h("button.btn.primary.small", { text: "Next", onclick: () => { i++; show(); } })));
    } })));
    box.append(choices);
  };
  show();
}

// ---- holding a book ----------------------------------------------------------------------------
function heldCard(ctx, id) {
  if (id.startsWith("classic:")) {
    const c = CLASSICS.find((k) => `classic:${k.id}` === id); if (!c) return;
    const l = layer(h("div.held", h("div.grow", h("p.small.gold", "Free · public domain"), h("h3.h3", c.title), h("p.muted", c.author)),
      h("div.row-actions", h("button.btn.text", { text: "Put back", onclick: () => l.close() }), h("button.btn.primary", { text: "Download & read", onclick: () => { l.close(); getClassic(c); } }))), { kind: "sheet held-sheet", lux: true, side: "bottom", label: c.title });
    return;
  }
  const e = store.entry(id); if (!e) return;
  const more = h("button.btn.ghost", { html: `${icon("more", 18)} More`, onclick: () => bookMenu(more, e) });
  const l = layer(h("div.held", coverEl(e), h("div.grow", h("h3.h3", e.title), h("p.muted", e.author || e.format),
    h("p.small", e.finished ? "Finished" : e.progress > 0 ? `${fmt.pct(e.progress)} read${e.lastOpened ? ` · last opened ${fmt.ago(e.lastOpened)}` : ""}` : "Not started")),
  h("div.row-actions", h("button.btn.text", { text: "Put back", onclick: () => l.close() }), more, h("button.btn.primary", { text: "Read", onclick: () => { l.close(); openBook(e.id); } }))), { kind: "sheet held-sheet", lux: true, side: "bottom", label: e.title });
  if ((store.room.dusted || {})[id] == null && !e.lastOpened) store.updateRoom((r) => ({ ...r, dusted: { ...(r.dusted || {}), [id]: Date.now() } }));
}

// ---- the archive cabinet ---------------------------------------------------------------------
async function drawerPanel(ctx, index) {
  let label = store.room.drawers[index];
  if (!label) {
    const n = await promptDialog("Label this drawer", { hint: "Receipts, Thesis, Recipes…", ok: "Label", lux: true });
    if (!n?.trim()) { ctx.api?.closeDrawer(); return; }
    label = n.trim().slice(0, 24);
    store.updateRoom((r) => { const d = [...r.drawers]; while (d.length < index) d.push(""); d[index] = label; return { ...r, drawers: d.slice(0, MAX_DRAWERS) }; });
    ctx.api?.relabelDrawers?.(store.room.drawers);
  }
  const list = h("div.pick-list");
  const draw = () => {
    clear(list);
    const docs = store.library.filter((e) => e.drawer === label && !e.secret);
    if (!docs.length) list.append(h("p.muted.small", "Empty. File documents here from your library, or add files."));
    for (const e of docs) list.append(h("div.g-doc", coverEl(e, { badge: false }), h("div.grow", h("b", e.title), h("small.muted", `${e.format} · added ${fmt.ago(e.addedAt)}`)),
      iconBtn("close", "Take out of the drawer", () => store.updateEntry(e.id, { drawer: null })), h("button.btn.primary.small", { text: "Open", onclick: () => { l.close(); openBook(e.id); } })));
  };
  const off = bus.on("library", draw); draw();
  const body = h("div.lib-panel", h("div.sheet-head", h("h2.h2", { html: `${icon("cabinet", 22)} ${esc(label)}` }), iconBtn("close", "Close", () => l.close())),
    h("p.small.muted", "A drawer of the archive cabinet."), list,
    h("div.row-actions", { style: { marginTop: "14px" } },
      h("button.btn.ghost.small", { html: `${icon("add", 16)} Add files`, onclick: async () => { const files = await pickFiles(".epub,.pdf,.txt,.md,.markdown,.html,.htm,.xhtml,.docx"); if (files.length) importWithProgress(files, { drawer: label }); } }),
      h("button.btn.ghost.small", { html: `${icon("library", 16)} File from your library`, onclick: () => fileFromLibrary(label) }),
      h("button.btn.ghost.small", { html: `${icon("edit", 16)} Rename`, onclick: async () => {
        const n = await promptDialog("Rename drawer", { value: label, ok: "Rename", lux: true }); if (!n?.trim() || n.trim() === label) return;
        const to = n.trim().slice(0, 24);
        for (const e of store.library.filter((x) => x.drawer === label)) await store.updateEntry(e.id, { drawer: to });
        store.updateRoom((r) => ({ ...r, drawers: r.drawers.map((d) => (d === label ? to : d)) })); label = to; ctx.api?.relabelDrawers?.(store.room.drawers);
        body.querySelector(".h2").innerHTML = `${icon("cabinet", 22)} ${esc(to)}`;
      } }),
      h("button.btn.text.small.danger", { text: "Remove label", onclick: async () => {
        if (!(await confirmDialog(`Remove the “${label}” label?`, "Its documents stay in your library.", "Remove", true, true))) return;
        for (const e of store.library.filter((x) => x.drawer === label)) await store.updateEntry(e.id, { drawer: null });
        store.updateRoom((r) => ({ ...r, drawers: r.drawers.map((d) => (d === label ? "" : d)) })); ctx.api?.relabelDrawers?.(store.room.drawers); l.close();
      } })));
  const l = layer(body, { kind: "sheet", lux: true, side: "right", label, onClose: () => { off(); ctx.api?.closeDrawer(); } });
}
async function fileFromLibrary(label) {
  const books = store.visibleLibrary().filter((e) => e.drawer !== label);
  const chosen = new Set();
  const list = h("div.pick-list", books.map((e) => h("label.pick", h("input", { type: "checkbox", onchange: (ev) => (ev.target.checked ? chosen.add(e.id) : chosen.delete(e.id)) }), coverEl(e, { badge: false }), h("span", h("b", e.title), h("small.muted", e.author || e.format)))));
  await dialog({ title: `File in “${label}”`, lux: true, body: books.length ? list : h("p.muted", "Your library is empty."), actions: [{ label: "Cancel" }, { label: "File", primary: true, onClick: async () => { for (const id of chosen) await store.updateEntry(id, { drawer: label }); if (chosen.size) toast(`Filed ${chosen.size} in “${label}”.`); } }] });
}

// ---- the secret room --------------------------------------------------------------------------
function secretPanel(ctx) {
  const list = h("div.pick-list");
  const draw = () => {
    clear(list);
    const hidden = store.library.filter((e) => e.secret);
    if (!hidden.length) list.append(h("p.muted.small", "Nothing hidden yet. Choose “Hide in the secret room” from a book's menu, and it disappears from everywhere else."));
    for (const e of hidden) list.append(h("div.g-doc", coverEl(e, { badge: false }), h("div.grow", h("b", e.title), h("small.muted", e.author || e.format)),
      iconBtn("unlock", "Bring out of the secret room", () => store.updateEntry(e.id, { secret: false })), h("button.btn.primary.small", { text: "Read", onclick: () => { l.close(); openBook(e.id); } })));
  };
  const off = bus.on("library", draw); draw();
  const l = layer(h("div.lib-panel", h("div.sheet-head", h("h2.h2", { html: `${icon("lock", 22)} The secret room` }), iconBtn("close", "Close", () => l.close())),
    h("p.small.muted", "Only you can open it. Books here don't appear in your library, search, the librarian's answers or sync."), list,
    h("div.row-actions", { style: { marginTop: "14px" } }, h("button.btn.ghost.small", { html: `${icon("lock", 16)} Lock now`, onclick: () => { secretRoom.lock(); ctx.api?.closeSecret(); l.close(); } }))),
  { kind: "sheet", lux: true, side: "right", label: "The secret room", onClose: off });
}

// ---- find, bookcases, wings ------------------------------------------------------------------
function findPanel(ctx) {
  const q = h("input.field", { placeholder: "Title or author", "aria-label": "Find a book", autofocus: true });
  const list = h("div.pick-list");
  const draw = () => {
    clear(list); const t = q.value.trim().toLowerCase();
    for (const e of store.visibleLibrary().filter((x) => !t || `${x.title} ${x.author}`.toLowerCase().includes(t)).slice(0, 40))
      list.append(h("button.pick", { onclick: () => { l.close(); if (ctx.api?.goTo(e.id)) setTimeout(() => heldCard(ctx, e.id), 1400); else heldCard(ctx, e.id); } }, coverEl(e, { badge: false }),
        h("span", h("b", e.title), h("small.muted", e.drawer ? `In the “${e.drawer}” drawer` : ctx.placeOf.has(e.id) ? `On “${ctx.placeOf.get(e.id)}”` : "In another wing"))));
  };
  q.addEventListener("input", draw); draw();
  const l = layer(h("div.lib-panel", h("div.sheet-head", h("h2.h2", "Find a book"), iconBtn("close", "Close", () => l.close())), q, list), { kind: "sheet", lux: true, side: "right", label: "Find a book" });
}

async function renamePlate(ctx, index, key, label) {
  const user = store.shelves().includes(key);
  const n = await promptDialog("Name this bookcase", { value: label, ok: "Rename", lux: true, label: user ? "Renames the shelf everywhere." : "" });
  if (!n?.trim() || n.trim() === label) return;
  const to = n.trim().slice(0, 24);
  if (user) await store.renameShelf(key, to); else store.updateRoom((r) => ({ ...r, names: { ...(r.names || {}), [key]: to } }));
  ctx.rebuild();
}

// ---- the screen -------------------------------------------------------------------------------
export async function renderRoom(page) {
  clear(page);
  const ctx = { api: null, placeOf: new Map(), rebuild: null };
  const s = store.settings;
  const view = h("div#room-view.room-view", h("canvas", { tabindex: "0", "aria-label": "The reading room. Drag to look around, tap to walk, arrow keys to move." }),
    h("img.room-fallback", { src: "assets/img/room.svg", alt: "The reading room" }),
    h("div.tod-label", "Lighting the lamps…"), h("div.room-toast", { hidden: true, role: "status" }),
    h("div.room-hint", "Drag to look around · tap the floor to walk · tap a spine, the owl, a drawer or the lever"));
  const wingChip = h("button.chip.wing-chip");
  const week = h("span.room-week", weekText());
  let soundOn = false;
  const setSound = (want) => { if (!ctx.api || want === soundOn) return; soundOn = !!ctx.api.toggleSound(); soundBtn.innerHTML = icon(soundOn ? "soundOn" : "sound", 22); soundBtn.setAttribute("aria-pressed", String(soundOn)); };
  const soundBtn = iconBtn("sound", "Room sounds", () => { setSound(!soundOn); store.updateSettings({ roomSound: soundOn }); toast(soundOn ? "Room sounds on" : "Room sounds off"); });
  // Browsers only allow sound after a tap: the first one in the room turns it on, if you like it on.
  view.addEventListener("pointerdown", () => { if (store.settings.roomSound) setSound(true); }, { once: true });
  const bar = h("div.room-bar.glass",
    h("div.room-title", h("b", "The Library"), wingChip, week),
    h("div.room-tools",
      iconBtn("owl", "Ask the librarian", () => librarianPanel(ctx)),
      iconBtn("star", "The owl's exam", () => examPanel()),
      iconBtn("search", "Find a book", () => findPanel(ctx)),
      iconBtn("add", "Add books", async () => { const files = await pickFiles(".epub,.pdf,.txt,.md,.markdown,.html,.htm,.xhtml,.docx"); if (files.length) importWithProgress(files); }),
      iconBtn("globe", "Free classics from Project Gutenberg", () => { location.hash = "#/discover"; }),
      iconBtn("shelves", "Bookcases", () => { location.hash = "#/shelves"; }),
      iconBtn("group", "Study groups", () => { location.hash = "#/groups"; }),
      iconBtn("sun", "Light and weather", (e) => lightMenu(e.currentTarget)),
      soundBtn,
      iconBtn("fullscreen", "Full screen", () => { const el = page; if (document.fullscreenElement) document.exitFullscreen(); else el.requestFullscreen?.(); }),
      iconBtn("grid", "Switch to grid view", () => { location.hash = "#/home"; })));
  page.append(bar, view);

  const lightMenu = (anchor) => {
    const cur = store.settings;
    const pick = (k, v) => { store.updateSettings({ [k]: v }); apply(); };
    const items = [...MODES.map(([k, t]) => ({ label: `${cur.roomLight === k ? "● " : ""}${t}`, icon: k === "NIGHT" ? "moon" : "sun", onClick: () => pick("roomLight", k) })), "-",
      ...WEATHERS.map(([k, t]) => ({ label: `${cur.roomWeather === k ? "● " : ""}${t}`, icon: k === "LIVE" ? "globe" : "cloud", onClick: () => pick("roomWeather", k) }))];
    menu(anchor, items);
  };
  const apply = async () => {
    const api = ctx.api; if (!api) return;
    const { roomLight, roomWeather } = store.settings;
    api.setMode(roomLight);
    if (roomWeather === "LIVE") {
      try { const w = await liveWeather(); api.setWeather(w.weather); if (roomLight === "AUTO") api.setMode(w.day ? api.mode : "NIGHT"); api.say(`Live weather: <b>${WEATHERS.find((x) => x[0] === w.weather)[1]}</b>.`); }
      catch { toast("Couldn't get your area's weather — showing clear skies."); api.setWeather("CLEAR"); }
    } else api.setWeather(roomWeather);
  };

  let note = null;
  try { const r = await store.resurfaced(); if (r) note = { heading: "Today's highlight", text: r.highlight.text.slice(0, 220), source: r.entry.title, id: r.entry.id, block: r.highlight.block }; } catch { /* none */ }

  const mount = async () => {
    ctx.api?.destroy(); ctx.api = null;
    const L = layout(); ctx.placeOf = L.placeOf;
    await decorate(L.books);
    const names = WING_NAMES.slice(0, Math.max(L.wings, store.room.wings?.length || 1));
    wingChip.textContent = names[L.wing] + (L.wings > 1 ? " ▾" : "");
    wingChip.onclick = L.wings > 1 ? () => menu(wingChip, names.slice(0, L.wings).map((n, i) => ({ label: n, icon: "room", onClick: () => { store.updateRoom({ wing: i }); mount(); } }))) : () => toast("More wings open as you add more than eleven shelves.");
    const current = store.library.filter((e) => !e.secret && e.lastOpened && !e.finished).sort((a, b) => b.lastOpened - a.lastOpened)[0];
    view.classList.remove("live");
    ctx.api = mountRoom3D(view, {
      books: L.books, cases: L.cases, drawers: store.room.drawers, note, mode: store.settings.roomLight, weather: store.settings.roomWeather === "LIVE" ? "CLEAR" : store.settings.roomWeather,
      clockText: () => `It's ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}${weekMinutes() ? ` · ${Math.floor(weekMinutes() / 60)}h ${weekMinutes() % 60}m of reading this week` : ""}.`,
      onBook: (id) => heldCard(ctx, id),
      onOwl: () => librarianPanel(ctx),
      onDesk: () => { if (note?.id) openBook(note.id, note.block); else if (current) openBook(current.id); else toast("Open a book, and it waits for you here on the desk."); },
      onDrawer: (i) => { if (i >= 0) drawerPanel(ctx, i); },
      onPlate: (i, key, label) => renamePlate(ctx, i, key, label),
      onLever: async () => { const ok = await secretRoom.ensureSetUp(); if (ok) setTimeout(() => secretPanel(ctx), 900); return ok; },
      onReady: () => { if (store.settings.roomWeather === "LIVE") apply(); },
    });
    soundOn = false; soundBtn.innerHTML = icon("sound", 22);
    if (!ctx.api) fallback();
  };
  ctx.rebuild = mount;
  const fallback = () => {
    view.classList.add("flat");
    view.querySelector(".tod-label").textContent = "Your browser can't draw the 3D room — here are its bookcases.";
    const L = layout(); const grid = h("div.flat-cases");
    for (const c of L.cases) {
      const list = store.library.filter((e) => !e.secret && !e.drawer && c.test(e));
      grid.append(h("div.glass.card-pad", h("h3.h3", { html: `${icon("shelves", 18)} ${esc(c.label)}` }), list.length ? h("div.flat-books", list.slice(0, 12).map((e) => h("button.pick", { onclick: () => heldCard(ctx, e.id) }, coverEl(e, { badge: false }), h("span", h("b", e.title))))) : h("p.small.faint", "Empty")));
    }
    grid.append(h("div.glass.card-pad", h("h3.h3", { html: `${icon("cabinet", 18)} Archive cabinet` }), h("div.chips", store.room.drawers.map((d, i) => d ? h("button.chip", { text: d, onclick: () => drawerPanel(ctx, i) }) : null), h("button.chip", { text: "+ Label a drawer", onclick: () => drawerPanel(ctx, Math.max(store.room.drawers.length, store.room.drawers.findIndex((d) => !d) >= 0 ? store.room.drawers.findIndex((d) => !d) : store.room.drawers.length)) }))),
      h("div.glass.card-pad", h("h3.h3", { html: `${icon("lock", 18)} Secret room` }), h("button.btn.ghost.small", { text: "Open with your unlock", onclick: async () => { if (await secretRoom.ensureSetUp()) secretPanel(ctx); } })));
    page.append(grid);
  };
  view.addEventListener("room3d:fail", fallback);
  await mount();

  let pending = null;
  const later = () => { clearTimeout(pending); pending = setTimeout(() => { if (!document.querySelector(".scrim.on")) mount(); else later(); }, 600); };
  const offs = [bus.on("library", later), bus.on("stats", () => { week.textContent = weekText(); })];
  return () => { offs.forEach((f) => f()); clearTimeout(pending); ctx.api?.destroy(); ctx.api = null; };
}
