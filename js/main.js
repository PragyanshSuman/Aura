// Aura (web) — the app shell: navigation, routing, importing and the reader's front door.
import { store, bus } from "./data/store.js";
import { h, clear, icon, toast, closeTop } from "./ui/dom.js";
import { coversReady } from "./ui/covers.js";
import { renderHome, renderLibrary, renderDiscover, renderShelves, importWithProgress, addBooks } from "./ui/home.js";
import { account, startAccountSync } from "./data/account.js";
import { accountChip } from "./ui/account.js";
import { db } from "./data/db.js";

const NAV = [
  { route: "home", label: "Home", icon: "home" },
  { route: "library", label: "Library", icon: "library" },
  { route: "discover", label: "Discover", icon: "discover" },
  { route: "shelves", label: "Shelves", icon: "shelves" },
  { route: "notebook", label: "Notebook", short: "Notes", icon: "note" },
  { route: "insights", label: "Insights", icon: "timeline" },
  { route: "room", label: "Reading room", short: "Room", icon: "room" },
  { route: "groups", label: "Study groups", short: "Groups", icon: "group" },
  { route: "settings", label: "Settings", icon: "settings" },
];

const app = document.getElementById("app");
let shell = null, main = null, current = null, cleanup = null;
let installPrompt = null, installBtn = null, reloadedForUpdate = false, themeBtn = null;

// ---- the app theme: dark (lamplight), light (morning) or the system's choice ----
const prefersLight = matchMedia("(prefers-color-scheme: light)");
export const isLightUi = () => { const t = store.settings.uiTheme || "dark"; return t === "light" || (t === "system" && prefersLight.matches); };
function paintThemeButton() {
  if (!themeBtn) return;
  const light = isLightUi();
  themeBtn.innerHTML = icon(light ? "moon" : "sun", 18);
  themeBtn.title = themeBtn.ariaLabel = light ? "Switch to the dark theme" : "Switch to the light theme";
}
function applyUiTheme(animate) {
  const light = isLightUi(), root = document.documentElement;
  try { localStorage.setItem("aura-ui-theme", store.settings.uiTheme || "dark"); } catch { /* private mode */ }
  if (root.classList.contains("theme-light") === light) return paintThemeButton();
  const flip = () => { root.classList.toggle("theme-light", light); document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light ? "#f6f0e6" : "#0d0a08"); paintThemeButton(); dispatchEvent(new Event("aura-theme")); };
  const still = store.settings.reduceMotion || matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (animate && document.startViewTransition && !still) document.startViewTransition(flip); else flip();
}
export function toggleUiTheme() { store.updateSettings({ uiTheme: isLightUi() ? "dark" : "light" }); }
prefersLight.addEventListener("change", () => applyUiTheme(true));
// Installing makes Aura a real app on a laptop: its own window, in the taskbar or dock, offline.
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; if (installBtn) installBtn.hidden = false; });
addEventListener("appinstalled", () => { installPrompt = null; if (installBtn) installBtn.hidden = true; toast("Aura is installed. Open it from your taskbar, dock or start menu."); });
async function install() { if (!installPrompt) return; installPrompt.prompt(); await installPrompt.userChoice.catch(() => null); installPrompt = null; if (installBtn) installBtn.hidden = true; }
export { install };

function buildShell() {
  clear(app);
  app.className = "lux";
  const amb = h("div.ambience", h("div.spines"));
  const rail = h("nav.rail", { "aria-label": "Main" },
    h("div.rail-top", h("a.brand", { href: "#/home", title: "Home" }, h("img.brand-emblem", { src: "assets/img/emblem.svg", alt: "" }), h("span", "Aura")),
      themeBtn = h("button.icon-btn.theme-toggle", { type: "button", onclick: toggleUiTheme })),
    h("button.rail-search", { onclick: () => import("./ui/palette.js").then((m) => m.openPalette()), title: "Command palette (Ctrl+K)" }, h("span", { html: icon("search", 18) }), h("span.grow", "Search or jump to…"), h("span.kbd", navigator.platform?.startsWith("Mac") ? "⌘K" : "Ctrl K")),
    NAV.map((n) => h("a.nav-item", { href: `#/${n.route}`, dataset: { route: n.route }, html: `${icon(n.icon)}<span>${n.label}</span>` })),
    h("div.spacer"),
    installBtn = h("button.btn.ghost.install-btn", { hidden: !installPrompt, onclick: install, html: `${icon("download", 18)}<span>Install Aura</span>`, title: "Install as an app: its own window, in your taskbar or dock, works offline" }),
    h("button.btn.primary.add-books", { onclick: () => addBooks(), html: `${icon("add", 20)}<span>Add books</span>` }),
    accountChip(),
    h("div.rail-foot", "Encrypted on your device. No ads, no trackers."));
  const bar = h("nav.bottombar", { "aria-label": "Main" },
    NAV.filter((n) => !["groups", "insights", "shelves"].includes(n.route)).map((n) => h("a.nav-item", { href: `#/${n.route}`, dataset: { route: n.route }, html: `${icon(n.icon, 22)}<span>${n.short || n.label}</span>` })));
  main = h("main.main", { id: "main", tabindex: "-1" });
  shell = h("div", { style: { display: "contents" } }, amb, rail, main, bar);
  paintThemeButton();
  app.append(shell);
}

async function route() {
  const hash = location.hash.replace(/^#\/?/, "") || (store.settings.libraryRoom ? "room" : "home");
  const [name, ...rest] = hash.split("/");
  cleanup?.(); cleanup = null;
  while (closeTop()) { /* close any open layer */ }
  if (name === "continue") {
    const c = store.visibleLibrary().filter((e) => e.lastOpened && !e.finished).sort((a, b) => b.lastOpened - a.lastOpened)[0];
    location.replace(c ? `#/read/${encodeURIComponent(c.id)}` : "#/home"); return;
  }
  if (name === "save") { location.replace("#/home"); setTimeout(() => import("./ui/articles.js").then((m) => m.saveArticleDialog()), 300); return; }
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
      case "notebook": { const m = await import("./ui/notebook.js"); cleanup = await m.renderNotebook(page, rest[0] === "words" ? "words" : "highlights"); break; }
      case "review": { const m = await import("./ui/notebook.js"); cleanup = await m.renderNotebook(page, "review"); break; }
      case "insights": { const m = await import("./ui/insights.js"); cleanup = m.renderInsights(page); break; }
      case "account": { const m = await import("./ui/account.js"); cleanup = await m.renderAccount(page, ["signup", "recover"].includes(rest[0]) ? rest[0] : "login"); break; }
      case "welcome": { const m = await import("./ui/account.js"); cleanup = await m.renderAccount(page, "signup", { welcome: true }); break; }
      case "room": { const m = await import("./room/roomView.js"); page.classList.add("room-page"); cleanup = await m.renderRoom(page); break; }
      default: cleanup = await renderHome(page);
    }
  } catch (e) {
    console.error(e);
    page.append(h("div.empty", h("p.h2", "Something went wrong."), h("p", e.message || String(e))));
  }
  document.title = name === "home" ? "Aura" : `${NAV.find((n) => n.route === name)?.label || { review: "Review", account: account.signedIn() ? "Your account" : "Log in", welcome: "Welcome" }[name] || "Aura"} · Aura`;
  if (name === "review") document.querySelector('.nav-item[data-route="notebook"]')?.setAttribute("aria-current", "page");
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
  applyUiTheme(booted);
}
let booted = false;

async function boot() {
  await store.load();
  applyGlobalPrefs();
  booted = true;
  bus.on("settings", applyGlobalPrefs);
  coversReady();
  setupDrop();
  const [{ installShortcuts }, { installPaste }] = await Promise.all([import("./ui/palette.js"), import("./ui/articles.js")]);
  installShortcuts(); installPaste();
  addEventListener("hashchange", route);
  // First visit: offer an account (when this copy of Aura has the account server).
  await account.load();
  if (!location.hash && !account.signedIn() && !store.library.length && !(await db.get("kv", "welcomed")) && (await account.available())) location.replace("#/welcome");
  await route();
  startAccountSync().catch(() => {});
  // Books that arrive from your other devices show up on the screen you're looking at.
  bus.on("account-status", (st) => { if (st.kind === "ok" && st.down && ["home", "library", "shelves", "room"].includes(current) && !document.querySelector(".scrim")) route(); });
  // Opened with files (installed app, "Open with Aura").
  if ("launchQueue" in window) launchQueue.setConsumer(async (params) => {
    const files = await Promise.all((params.files || []).map((fh) => fh.getFile()));
    if (files.length) importWithProgress(files);
  });
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    // When a new version of Aura takes over, reload once so you're running it (unless you're mid-book).
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (!hadController || reloadedForUpdate) return; reloadedForUpdate = true; if (window.__auraReader) toast("Aura was updated. It'll use the new version next time you open it."); else location.reload(); });
    navigator.serviceWorker.register("sw.js").catch(() => { /* offline mode unavailable */ });
  }
  addEventListener("unhandledrejection", (e) => { console.error(e.reason); });
  // Bring sync and study groups up to date quietly, when the browser still has your OK to use their folders.
  const background = async () => {
    const [{ autoSync }, { autoSyncGroups }] = await Promise.all([import("./data/sync.js"), import("./ui/groups.js")]);
    await autoSync(); await autoSyncGroups();
  };
  setTimeout(() => background().catch(() => {}), 4000);
  // Build the search-inside-every-book index in idle moments, and show due reviews on the app icon.
  setTimeout(() => import("./data/fulltext.js").then((m) => m.warmUp()).catch(() => {}), 8000);
  const badge = () => import("./ui/notebook.js").then(async (m) => { const n = await m.dueCount(); if ("setAppBadge" in navigator) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {}); }).catch(() => {});
  setTimeout(badge, 5000); bus.on("room", () => { clearTimeout(badge.t); badge.t = setTimeout(badge, 2000); });
  let last = "";
  addEventListener("hashchange", () => { const now = location.hash; if (last.startsWith("#/read/") && !now.startsWith("#/read/")) { import("./data/sync.js").then((m) => m.autoSync()).catch(() => {}); account.syncNow({ quiet: true }); } last = now; });
  last = location.hash;
}

if (location.protocol === "file:") {
  clear(app).append(h("div.boot", h("img.boot-emblem", { src: "assets/img/emblem.svg", alt: "" }), h("div.boot-mark", "Aura"), h("p.boot-line", "Aura needs to be served over http. In this folder run: python serve.py — then open http://localhost:8090")));
} else boot().catch((e) => { console.error(e); clear(app).append(h("div.boot", h("img.boot-emblem", { src: "assets/img/emblem.svg", alt: "" }), h("div.boot-mark", "Aura"), h("p.boot-line", `Couldn't open your library: ${e.message}`))); });

export { route };
export const navigate = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
