// Settings: make Aura yours. Every choice stays on this device.
import { store, bus, SIZES } from "../data/store.js";
import { sync, canKeepFile } from "../data/sync.js";
import { db } from "../data/db.js";
import { account } from "../data/account.js";
import { h, clear, icon, toast, dialog, confirmDialog, download, pickFiles, fmt } from "./dom.js";

const THEMES = [["PAPER", "Paper", "#f6f1e6", "#1e1c19"], ["SEPIA", "Sepia", "#f0e2c8", "#38291b"], ["CREAM", "Cream", "#fbf5e6", "#1a1a1a"], ["NIGHT", "Night", "#1a1b1e", "#e3ded5"], ["BLACK", "Black", "#000", "#d9d4cb"], ["CONTRAST", "Contrast", "#000", "#fff"]];
export const VERSION = "1.3.0";

const sw = (label, on, fn, sub) => h("label.switch-row", h("span.label", label, sub ? h("small", sub) : null), h("span.switch", h("input", { type: "checkbox", checked: !!on, onchange: (e) => fn(e.target.checked) }), h("span.track"), h("span.thumb")));
const seg = (label, opts, cur, fn) => h("div", { style: { padding: "10px 0" } }, h("div", { style: { fontSize: "15px", marginBottom: "8px" } }, label), h("div.seg", opts.map(([v, t]) => h("button", { "aria-pressed": String(cur === v), text: t, onclick: () => fn(v) }))));
function slider(label, min, max, step, val, show, fn) {
  const i = h("input", { type: "range", min, max, step, value: val, "aria-label": label }); const out = h("span", show(val));
  const p = () => i.style.setProperty("--p", `${((i.value - min) / (max - min)) * 100}%`); p();
  i.addEventListener("input", () => { out.textContent = show(+i.value); p(); }); i.addEventListener("change", () => fn(+i.value));
  return h("div.slider-row", h("div.top", h("span", label), out), i);
}

export function renderSettings(root) {
  root.classList.add("settings");
  let gen = 0;
  // Built off-screen and swapped in whole, so overlapping redraws never interleave.
  const draw = async () => {
    const my = ++gen;
    const s = store.settings, set = (patch) => store.updateSettings({ ...patch });
    const page = h("div", { style: { display: "contents" } });
    page.append(h("h1.h1", "Settings"), h("p.muted", { style: { margin: "8px 0 0" } }, "Make Aura yours. These choices stay on this device."));

    // ---- account
    if (account.signedIn() || (await account.available())) {
      const { initials, syncLine } = await import("./account.js");
      page.append(account.signedIn()
        ? h("a.group.glass.acct-settings", { href: "#/account" }, h("span.acct-avatar", initials(account.user.name)), h("div.grow", h("b", account.user.name), h("p.small.muted", `${account.user.email} · ${syncLine()}`)), h("span", { html: icon("fwd", 20) }))
        : h("section.group.glass.acct-settings", h("span.acct-avatar.out", { html: icon("person", 20) }), h("div.grow", h("b", "Sync with an Aura account"), h("p.small.muted", "Log in to keep your books, notes and reading places on every device, encrypted end to end.")),
          h("a.btn.ghost.small", { href: "#/account/login", text: "Log in" }), h("a.btn.primary.small", { href: "#/account/signup", text: "Sign up" })));
    }

    // ---- you
    const name = h("input.field", { value: s.name || "", placeholder: "Your name (for the greeting)", "aria-label": "Your name", onchange: (e) => set({ name: e.target.value.trim() }) });
    page.append(h("section.group.glass", h("h2", { html: `${icon("person")} You` }), name, h("p.small.faint", "Used only for the greeting on Home.")));

    // ---- appearance
    const dark = matchMedia("(prefers-color-scheme: dark)").matches && s.followSystemDark && !["NIGHT", "BLACK", "CONTRAST"].includes(s.theme);
    const ui = s.uiTheme || "dark";
    page.append(h("section.group.glass", h("h2", { html: `${icon("sun")} Appearance` }),
      h("div", { style: { fontSize: "15px", marginTop: "6px" } }, "App theme"),
      h("div.seg", { style: { margin: "10px 0 4px", maxWidth: "420px" }, role: "group", "aria-label": "App theme" },
        [["dark", "Dark"], ["light", "Light"], ["system", "Match system"]].map(([k, n]) => h("button", { type: "button", "aria-pressed": String(ui === k), text: n, onclick: () => set({ uiTheme: k }) }))),
      h("p.small.faint", { style: { margin: "6px 0 14px" } }, "The library, menus and dialogs. Books have their own reading themes below."),
      h("div", { style: { fontSize: "15px", marginTop: "6px" } }, "Reading theme"),
      h("div.theme-swatches", THEMES.map(([k, n, bg, fg]) => h("button.theme-sw", { "aria-pressed": String(s.theme === k), style: { background: bg, color: fg }, onclick: () => set({ theme: k }) }, "Aa", h("small", n)))),
      dark ? h("p.small.muted", `Your device is in dark mode, so Aura is showing Night. Turn off the switch below to always use ${THEMES.find((t) => t[0] === s.theme)[1]}.`) : null,
      sw("Night theme when the system is dark", s.followSystemDark, (v) => set({ followSystemDark: v })),
      sw("Paper texture and book depth", s.paperTexture, (v) => set({ paperTexture: v })),
      seg("Page turn", [["CURL", "Paper curl"], ["SLIDE", "Slide"]], s.pageTurn, (v) => set({ pageTurn: v })),
      sw("Documents flip up, like a clipped stack of paper", s.docFlip, (v) => set({ docFlip: v })),
      seg("Document paper", [["FIT", "Fill the screen"], ["A4", "A4"], ["LETTER", "Letter"], ["LEGAL", "Legal"], ["A5", "A5"]], s.docPaper, (v) => set({ docPaper: v })),
      seg("Document orientation", [[false, "Portrait"], [true, "Landscape"]], s.docLandscape, (v) => set({ docLandscape: v })),
      slider("Type size", 0, 15, 1, s.sizeStep, (v) => `${SIZES[v]} pt`, (v) => set({ sizeStep: v }))));

    // ---- sound & touch
    page.append(h("section.group.glass", h("h2", { html: `${icon("soundOn")} Sound & touch` }),
      sw("Page-turn sound", s.pageSound, (v) => set({ pageSound: v }), "A soft paper rustle, made in the browser — different every turn. Silent while reading aloud."),
      slider("Volume", 0, 1, 0.05, s.soundVolume, (v) => `${Math.round(v * 100)}%`, (v) => set({ soundVolume: v })),
      h("button.btn.ghost.small", { text: "Play a page turn", onclick: async () => { const { pageSound } = await import("../reader/sound.js"); pageSound(store.settings.soundVolume); } }),
      sw("Haptics (a light tick as the page lands)", s.haptics, (v) => set({ haptics: v }), "On phones that support vibration.")));

    // ---- reading
    page.append(h("section.group.glass", h("h2", { html: `${icon("library")} Reading` }),
      sw("Tap the page edges to turn", s.edgeTaps, (v) => set({ edgeTaps: v })),
      sw("Shake to undo", s.shakeToUndo, (v) => set({ shakeToUndo: v }), "On phones with motion sensors."),
      sw("Reduce motion (cross-fade pages)", s.reduceMotion, (v) => set({ reduceMotion: v }), "Aura also follows your system's reduce-motion setting."),
      sw("Open into the reading room", s.libraryRoom, (v) => set({ libraryRoom: v }), "Start in the 3D library instead of Home."),
      h("div", { style: { display: "flex", gap: "10px", flexWrap: "wrap", padding: "8px 0" } },
        h("button.btn.ghost.small", { text: "Replay the gesture guide", onclick: () => { set({ coachDone: false, hintsShown: [] }); toast("The gesture guide will play next time you open a book."); } }),
        h("button.btn.ghost.small", { text: "Keyboard shortcuts", onclick: () => import("./palette.js").then((m) => m.shortcutsDialog()) })),
      seg("Daily reading goal", [[0, "None"], [10, "10 min"], [20, "20 min"], [30, "30 min"], [45, "45 min"], [60, "1 hour"]], s.dailyGoal, (v) => set({ dailyGoal: v })),
      sw("Notes beside the page on wide screens", s.dockNotes, (v) => set({ dockNotes: v }), "Your highlights and a notes pad, docked to the right of the book. Press N while reading."),
      h("p.small.faint", "Keys while reading: ← → turn, M menu, T contents, A type, C companion, / search, B ribbon, R read aloud, ? all shortcuts.")));

    // ---- read aloud
    const voices = ("speechSynthesis" in window) ? speechSynthesis.getVoices() : [];
    const sel = h("select.field", { "aria-label": "Voice", onchange: (e) => set({ ttsVoice: e.target.value }) }, h("option", { value: "", text: "Automatic (the book's language)" }), voices.map((v) => h("option", { value: v.name, selected: v.name === s.ttsVoice, text: `${v.name} · ${v.lang}${v.localService ? "" : " · online"}` })));
    if (!voices.length && "speechSynthesis" in window) speechSynthesis.addEventListener?.("voiceschanged", () => draw(), { once: true });
    page.append(h("section.group.glass", h("h2", { html: `${icon("speak")} Read aloud` }),
      "speechSynthesis" in window ? h("div", sel, slider("Speed", 0.5, 2, 0.1, s.ttsRate, (v) => `${v.toFixed(1)}×`, (v) => set({ ttsRate: v })), h("p.small.faint", "Voices come from your device. Words are highlighted as they're spoken, and the page turns by itself.")) : h("p.muted", "This browser has no speech voices.")));

    // ---- sync
    page.append(await syncSection(draw));

    // ---- study groups
    page.append(h("section.group.glass", h("h2", { html: `${icon("group")} Study groups` }),
      h("p.muted", "Read and discuss with others through a shared folder: invites, roles and a thread for every document. Everything in it is encrypted for its members."),
      h("a.btn.ghost.small", { href: "#/groups", text: "Open study groups" })));

    // ---- companion
    page.append(h("section.group.glass", h("h2", { html: `${icon("companion")} Companion` }),
      seg("Spoiler protection", [["STRICT", "Strict"], ["LIGHT", "Light hints"], ["OFF", "Off"]], s.spoilerDial, (v) => set({ spoilerDial: v })),
      seg("Offer a recap after", [[1, "A day"], [3, "3 days"], [7, "A week"], [9999, "Never"]], s.recapAfterDays, (v) => set({ recapAfterDays: v })),
      h("p.small.muted", "The companion runs entirely in this browser. It never uses a language model: every answer is assembled from sentences you've already read, and every sentence shows where it came from.")));

    // ---- performance
    let perf = null; try { perf = JSON.parse(localStorage.getItem("aura.perf") || "null"); } catch { /* none */ }
    const budgets = [
      ["Open a book to its first page", 1000, perf?.open, "ms"], ["Page turn: slowest frame", 34, perf?.worst != null ? Math.round(perf.worst) : null, "ms"],
      ["Companion ready (indexing)", 3000, perf?.index, "ms"], ["Search a whole book", 150, perf?.search || null, "ms"],
    ];
    page.append(h("section.group.glass", h("h2", { html: `${icon("timeline")} Performance budgets` }),
      h("p.small.muted", "Release gates, measured live in this browser during your last reading session."),
      perf ? budgets.map(([n, lim, m, u]) => h("div.budget", h("span.grow", n, h("small.faint", { style: { display: "block" } }, m == null ? "Not measured yet" : `Budget ${lim} ${u} · measured ${m} ${u}`)), m == null ? h("span.faint.small", "—") : h("span", { class: m <= lim ? "pass" : "miss" }, m <= lim ? "PASS" : "MISS"))) : h("p.muted", "Open a book and turn a few pages to measure."),
      sw("Show performance overlay while reading", s.perfHud, (v) => set({ perfHud: v }))));

    // ---- privacy
    const est = await db.estimate();
    page.append(h("section.group.glass", h("h2", { html: `${icon("lock")} Privacy & your data` }),
      h("p.muted", account.signedIn() ? "Books, highlights, notes and reading positions live in this browser, and an encrypted copy is kept in your Aura account so it can follow you. Only your devices hold the key. There are no ads, no trackers and no analytics." : "Books, highlights, notes and reading positions live only in this browser unless you log in to an Aura account. There are no ads, no trackers and no analytics."),
      h("p.muted", "Aura goes online only to search and download public-domain books you choose, to fetch your area's weather if you turn it on in the reading room, to translate a passage online if you ask it to, and to Google only when you choose Sign in with Google."),
      est ? h("p.small.faint", `Using ${fmt.bytes(est.usage || 0)} of this browser's storage for ${store.library.length} ${store.library.length === 1 ? "book" : "books"}.`) : null,
      h("div", { style: { display: "flex", gap: "10px", flexWrap: "wrap", margin: "10px 0" } },
        h("button.btn.ghost.small", { html: `${icon("download", 16)} Export everything`, onclick: async () => { const t = toast("Packing your library…", { ms: 30000 }); try { const blob = await store.exportAll(); t.remove(); download(blob, `Aura library ${new Date().toISOString().slice(0, 10)}.zip`); toast("Exported your library."); } catch (e) { t.remove(); console.error(e); toast("Export failed."); } } }),
        h("button.btn.danger.small", { html: `${icon("trash", 16)} Delete all data`, onclick: async () => { if (await confirmDialog("Delete everything?", "Every book, highlight, note and reading position in this browser will be removed. This can't be undone.", "Delete", true, true)) { await store.deleteAll(); await db.del("kv", "secret"); toast("Everything is gone from this browser."); location.hash = "#/home"; } } }))));

    // ---- about
    page.append(h("section.group.glass", h("h2", { html: `${icon("info")} About` }),
      h("p", h("b", `Aura ${VERSION} · web`)), h("p.muted", "The reading engine that understands the book you're in, and never spoils it."),
      h("p.small.muted", "Principles: the text is the interface · fast is a feature · never surprise the reader · respect the author · invisible, never inaccessible."),
      h("p.small.faint", "Typefaces: Cormorant Garamond and Inter, under the SIL Open Font License. "), h("p.small.faint", "Dictionary, built in and offline: WordNet 3.0, © 2006 Princeton University (WordNet licence), and Webster's Revised Unabridged Dictionary (1913), public domain via Project Gutenberg. PDF rendering: pdf.js, © Mozilla, Apache License 2.0."),
      h("p.small", h("a", { href: "privacy.html", target: "_blank", text: "Privacy" }), " · ", h("a", { href: "terms.html", target: "_blank", text: "Terms" }), " · ", h("a", { href: "assets/licenses/OFL-CormorantGaramond.txt", target: "_blank", text: "Font licences" }), " · ", h("a", { href: "assets/licenses/WordNet-LICENSE.txt", target: "_blank", text: "WordNet licence" }), " · ", h("a", { href: "vendor/pdfjs/LICENSE", target: "_blank", text: "pdf.js licence" }))));
    if (my === gen) clear(root).append(page);
  };
  draw();
  const offs = [bus.on("settings", () => { /* the controls already show the change */ }), bus.on("sync-status", () => draw()), bus.on("account", () => draw())];
  return () => offs.forEach((o) => o());
}

async function syncSection(redraw) {
  const c = await sync.cfg(), st = sync.status;
  const box = h("section.group.glass", h("h2", { html: `${icon("sync")} Sync across devices` }));
  const statusText = c.on ? (st.kind === "syncing" ? "Syncing…" : st.kind === "failed" ? `Sync needs attention: ${st.message}` : st.kind === "ok" ? `Synced ${fmt.ago(st.at)}.${st.remoteOnly ? ` ${st.remoteOnly} book${st.remoteOnly === 1 ? " is" : "s are"} only on your other devices — import ${st.remoteOnly === 1 ? "its file" : "their files"} here to sync ${st.remoteOnly === 1 ? "it" : "them"}.` : ""}` : c.last ? `Synced ${fmt.ago(c.last)}.` : "Sync is on.") : "Sync is off";
  box.append(h("p", h("b", statusText)), h("p.muted", "Keep your place, highlights, notes, ribbons and shelves the same on your phone, tablet and this browser."),
    h("p.small.muted", "Aura keeps one encrypted sync file wherever you choose — Google Drive, Dropbox, OneDrive or any folder. It's locked with a passphrase that never leaves your devices, so not even the cloud can read it. It's the same file the Android app uses."));
  const row = h("div", { style: { display: "flex", gap: "10px", flexWrap: "wrap", margin: "10px 0" } });
  const ask = (title, create) => passphraseDialog(title, create);
  if (c.on && c.mode === "file") {
    row.append(h("button.btn.primary.small", { text: "Sync now", onclick: async () => { try { await sync.syncNow(); toast("Synced. Your other devices' places and notes are here."); } catch (e) { toast(e.message); } redraw(); } }),
      h("button.btn.ghost.small", { text: "Turn off", onclick: async () => { await sync.turnOff(); redraw(); } }));
    box.append(h("p.small.faint", `File: ${c.name || "your sync file"} · Aura syncs when you open it and when you close a book.`));
  } else if (canKeepFile()) {
    row.append(h("button.btn.primary.small", { text: "Create sync file", onclick: async () => { const p = await ask("Choose a sync passphrase", true); if (!p) return; try { await sync.create(p); toast("Sync is on. Use the same file and passphrase on your other devices."); } catch (e) { if (e.name !== "AbortError") toast(e.message); } redraw(); } }),
      h("button.btn.ghost.small", { text: "Use existing file", onclick: async () => { const p = await ask("Unlock your sync file", false); if (!p) return; try { await sync.useExisting(p); toast("Synced. Your other devices' places and notes are here."); } catch (e) { if (e.name !== "AbortError") toast(e.message); } redraw(); } }));
  }
  // Works in every browser: bring the file in, take the merged file out.
  row.append(h("button.btn.ghost.small", { text: canKeepFile() ? "Merge a file by hand" : "Merge with a sync file", onclick: async () => {
    const [f] = await pickFiles(".aurasync,application/octet-stream", false); const p = f && (await ask("Unlock your sync file", false)); if (!f || !p) return;
    try { const { blob } = await sync.mergeUpload(f, p); download(blob, f.name || "Aura sync.aurasync"); toast("Merged. Put the downloaded file back where your other devices find it."); } catch (e) { toast(e.message); } redraw();
  } }));
  if (!canKeepFile()) row.append(h("button.btn.ghost.small", { text: "Start a new sync file", onclick: async () => { const p = await ask("Choose a sync passphrase", true); if (!p) return; const { blob } = await sync.mergeUpload(null, p); download(blob, "Aura sync.aurasync"); redraw(); } }));
  box.append(row);
  return box;
}

function passphraseDialog(title, create) {
  return new Promise((resolve) => {
    let out = null;
    const p1 = h("input.field", { type: "password", placeholder: create ? "At least 8 characters" : "Passphrase", "aria-label": "Passphrase", autocomplete: create ? "new-password" : "current-password", autofocus: true });
    const p2 = create ? h("input.field", { type: "password", placeholder: "Repeat passphrase", "aria-label": "Repeat passphrase", autocomplete: "new-password", style: { marginTop: "8px" } }) : null;
    const err = h("p.field-error");
    dialog({ lux: true, title, body: h("div", h("p.dlg-body", create ? "Use the same passphrase on every device. Aura can't recover it if it's lost — but your books and notes stay safe on each device." : "Enter the passphrase you chose when you created the sync file."), p1, p2, err),
      actions: [{ label: "Cancel" }, { label: create ? "Choose where to save" : "Choose the file", primary: true, onClick: () => {
        if (create && p1.value.length < 8) { err.textContent = "At least 8 characters"; return false; }
        if (create && p1.value !== p2.value) { err.textContent = "Passphrases don't match"; return false; }
        if (!p1.value) return false;
        out = p1.value;
      } }] }).then(() => resolve(out));
  });
}
