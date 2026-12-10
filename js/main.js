// Aura (web) — the app shell: navigation, routing, importing and the reader's front door.
import { store, bus } from "./data/store.js";
import { h, clear, icon, toast, closeTop } from "./ui/dom.js";
import { coversReady } from "./ui/covers.js";
import { renderHome, renderLibrary, renderDiscover, renderShelves, importWithProgress, addBooks } from "./ui/home.js";

const NAV = [
  { route: "home", label: "Home", icon: "home" },
  { route: "library", label: "Library", icon: "library" },
  { route: "discover", label: "Discover", icon: "discover" },
  { route: "shelves", label: "Shelves", icon: "shelves" },
  { route: "room", label: "Reading room", short: "Room", icon: "room" },
  { route: "groups", label: "Study groups", short: "Groups", icon: "group" },
  { route: "settings", label: "Settings", icon: "settings" },
];

const app = document.getElementById("app");
let shell = null, main = null, current = null, cleanup = null;

function buildShell() {
  clear(app);
  app.className = "lux";
  const amb = h("div.ambience", h("div.spines"));
  const rail = h("nav.rail", { "aria-label": "Main" }, h("div.brand", "Aura"),
    NAV.map((n) => h("a.nav-item", { href: `#/${n.route}`, dataset: { route: n.route }, html: `${icon(n.icon)}<span>${n.label}</span>` })),
    h("div.spacer"),
    h("button.btn.primary.add-books", { onclick: () => addBooks(), html: `${icon("add", 20)}<span>Add books</span>` }),
    h("div.rail-foot", "Your books stay in this browser. No accounts, no trackers."));
  const bar = h("nav.bottombar", { "aria-label": "Main" },
    NAV.filter((n) => n.route !== "groups").map((n) => h("a.nav-item", { href: `#/${n.route}`, dataset: { route: n.route }, html: `${icon(n.icon, 22)}<span>${n.short || n.label}</span>` })));
  main = h("main.main", { id: "main", tabindex: "-1" });
  shell = h("div", { style: { display: "contents" } }, amb, rail, main, bar);
  app.append(shell);
}

async function route() {
  const hash = location.hash.replace(/^#\/?/, "") || (store.settings.libraryRoom ? "room" : "home");
  const [name, ...rest] = hash.split("/");
  cleanup?.(); cleanup = null;
  while (closeTop()) { /* close any open layer */ }
  if (name === "read") {
    const { openReader } = await import("./reader/reader.js");
    shell?.remove(); shell = null;
    current = "read";
    cleanup = await openReader(app, decodeURIComponent(rest[0] || ""), { at: rest[1] ? +rest[1] : null });
    return;
  }
  if (!shell) buildShell();
  current = name;
  document.querySelectorAll(".nav-item").forEach((a) => (a.dataset.route === name ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  main.scrollTop = 0;
  clear(main);
  const page = h("div.page");
  main.append(page);
  try {
    switch (name) {
      case "library": cleanup = renderLibrary(page); break;
      case "discover": cleanup = renderDiscover(page); break;
      case "shelves": cleanup = renderShelves(page, rest[0] ? decodeURIComponent(rest[0]) : null); break;
      case "settings": { const m = await import("./ui/settings.js"); cleanup = m.renderSettings(page); break; }
      case "groups": { const m = await import("./ui/groups.js"); cleanup = await m.renderGroups(page, rest[0]); break; }
      case "room": { const m = await import("./room/roomView.js"); page.classList.add("room-page"); cleanup = await m.renderRoom(page); break; }
      default: cleanup = await renderHome(page);
    }
  } catch (e) {
    console.error(e);
    page.append(h("div.empty", h("p.h2", "Something went wrong."), h("p", e.message || String(e))));
  }
  document.title = name === "home" ? "Aura" : `${NAV.find((n) => n.route === name)?.label || "Aura"} · Aura`;
}

// ---- dropping files anywhere imports them ----
function setupDrop() {
  const hint = h("div.drop-hint", h("p.h1", "Drop to add to your library"), h("p.muted", "EPUB, PDF, TXT, Markdown, HTML and DOCX"));
  document.body.append(hint);
  let depth = 0;
  addEventListener("dragenter", (e) => { if (!e.dataTransfer?.types?.includes("Files")) return; depth++; hint.classList.add("on"); e.preventDefault(); });
  addEventListener("dragover", (e) => { if (e.dataTransfer?.types?.includes("Files")) e.preventDefault(); });
  addEventListener("dragleave", () => { depth = Math.max(0, depth - 1); if (!depth) hint.classList.remove("on"); });
  addEventListener("drop", (e) => {
    depth = 0; hint.classList.remove("on");
    const files = [...(e.dataTransfer?.files || [])];
    if (!files.length) return;
    e.preventDefault();
    importWithProgress(files);
  });
}

function applyGlobalPrefs() {
  document.documentElement.classList.toggle("reduce-motion", !!store.settings.reduceMotion);
  window.__auraHaptics = store.settings.haptics;
}

async function boot() {
  await store.load();
  applyGlobalPrefs();
  bus.on("settings", applyGlobalPrefs);
  coversReady();
  setupDrop();
  addEventListener("hashchange", route);
  await route();
  // Opened with files (installed app, "Open with Aura").
  if ("launchQueue" in window) launchQueue.setConsumer(async (params) => {
    const files = await Promise.all((params.files || []).map((fh) => fh.getFile()));
    if (files.length) importWithProgress(files);
  });
  if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js").catch(() => { /* offline mode unavailable */ });
  addEventListener("unhandledrejection", (e) => { console.error(e.reason); });
  // Bring sync and study groups up to date quietly, when the browser still has your OK to use their folders.
  const background = async () => {
    const [{ autoSync }, { autoSyncGroups }] = await Promise.all([import("./data/sync.js"), import("./ui/groups.js")]);
    await autoSync(); await autoSyncGroups();
  };
  setTimeout(() => background().catch(() => {}), 4000);
  let last = "";
  addEventListener("hashchange", () => { const now = location.hash; if (last.startsWith("#/read/") && !now.startsWith("#/read/")) import("./data/sync.js").then((m) => m.autoSync()).catch(() => {}); last = now; });
  last = location.hash;
}

if (location.protocol === "file:") {
  clear(app).append(h("div.boot", h("div.boot-mark", "Aura"), h("p.boot-line", "Aura needs to be served over http. In this folder run: python serve.py — then open http://localhost:8090")));
} else boot().catch((e) => { console.error(e); clear(app).append(h("div.boot", h("div.boot-mark", "Aura"), h("p.boot-line", `Couldn't open your library: ${e.message}`))); });

export { route };
export const navigate = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
