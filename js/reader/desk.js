// The reader's desk: things that make Aura a good place to read and study on a laptop.
//  · the notes dock — this book's highlights and your own notes, beside the page (N)
//  · focus sessions — a timer with an ambient soundscape, counted toward your daily goal (S)
//  · the pop-out reader — a small always-on-top window for reading while you work (P)
//  · pace — learns how fast you read, so "time left" is yours, not an average
import { store, bus } from "../data/store.js";
import { db } from "../data/db.js";
import { h, clear, icon, iconBtn, toast, dialog, fmt, esc } from "../ui/dom.js";
import { HIGHLIGHT_RGB } from "../core/memory.js";
import { renderRange } from "./render.js";

// ---- ambient soundscapes, made in the browser ---------------------------------------------------
export const SOUNDS = [["RAIN", "Rain"], ["FIRE", "Fireplace"], ["CAFE", "Café"], ["WIND", "Wind"], ["BROWN", "Deep noise"], ["OFF", "Silence"]];
export class Ambience {
  constructor() { this.ctx = null; this.nodes = []; this.timers = []; this.kind = "OFF"; }
  noise(sec, brown = false) {
    const c = this.ctx, b = c.createBuffer(2, c.sampleRate * sec, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); let last = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; } }
    return b;
  }
  loop(buf, type, freq, q, gain) {
    const c = this.ctx, s = c.createBufferSource(); s.buffer = buf; s.loop = true;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.value = gain; s.connect(f).connect(g).connect(this.master); s.start();
    this.nodes.push(s); return { f, g };
  }
  every(ms, jitter, fn) { const go = () => { fn(); this.timers.push(setTimeout(go, ms + Math.random() * jitter)); }; this.timers.push(setTimeout(go, Math.random() * jitter)); }
  burst(dur, type, freq, vol) {
    const c = this.ctx, s = c.createBufferSource(); s.buffer = this.short; const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = c.createGain(); g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur); s.connect(f).connect(g).connect(this.master); s.start(); s.stop(c.currentTime + dur + 0.02);
  }
  tone(freq, dur, vol) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.frequency.value = freq; o.type = "sine";
    g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur); o.connect(g).connect(this.master); o.start(); o.stop(c.currentTime + dur);
  }
  play(kind, volume = 0.5) {
    this.stop();
    this.kind = kind;
    if (kind === "OFF") return;
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    this.ctx ??= new AC(); this.ctx.resume();
    this.master = this.ctx.createGain(); this.master.gain.value = 0; this.master.connect(this.ctx.destination);
    this.master.gain.setTargetAtTime(volume, this.ctx.currentTime, 1.2);
    const white = this.noise(3), brown = this.noise(4, true); this.short = this.noise(0.5);
    if (kind === "RAIN") {
      this.loop(white, "highpass", 900, 0.4, 0.22); this.loop(brown, "lowpass", 500, 0.5, 0.5);
      this.every(35, 60, () => this.burst(0.03 + Math.random() * 0.04, "bandpass", 2500 + Math.random() * 4000, 0.04 + Math.random() * 0.08));
    } else if (kind === "FIRE") {
      this.loop(brown, "lowpass", 420, 0.6, 0.9);
      this.every(90, 420, () => this.burst(0.015 + Math.random() * 0.03, "highpass", 1600 + Math.random() * 3000, 0.08 + Math.random() * 0.25));
    } else if (kind === "CAFE") {
      const m = this.loop(brown, "bandpass", 520, 0.8, 1.0);
      const lfo = this.ctx.createOscillator(), lg = this.ctx.createGain(); lfo.frequency.value = 0.15; lg.gain.value = 140; lfo.connect(lg).connect(m.f.frequency); lfo.start(); this.nodes.push(lfo);
      this.loop(white, "bandpass", 1800, 2, 0.02);
      this.every(2600, 5200, () => { const f = 2200 + Math.random() * 1400; this.tone(f, 0.25, 0.025); setTimeout(() => this.tone(f * 1.5, 0.2, 0.015), 60); });
    } else if (kind === "WIND") {
      const w = this.loop(white, "bandpass", 400, 1.2, 0.35);
      const lfo = this.ctx.createOscillator(), lg = this.ctx.createGain(); lfo.frequency.value = 0.07; lg.gain.value = 260; lfo.connect(lg).connect(w.f.frequency); lfo.start(); this.nodes.push(lfo);
      this.loop(brown, "lowpass", 200, 0.5, 0.6);
    } else if (kind === "BROWN") {
      this.loop(brown, "lowpass", 800, 0.4, 1.1);
    }
  }
  setVolume(v) { if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.2); }
  chime() {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    this.ctx ??= new AC(); this.ctx.resume();
    const master = this.master; this.master = this.ctx.createGain(); this.master.gain.value = 0.6; this.master.connect(this.ctx.destination);
    [784, 1047, 1319].forEach((f, i) => setTimeout(() => this.tone(f, 1.6, 0.12), i * 180));
    setTimeout(() => { this.master = master; }, 700);
  }
  stop() {
    for (const t of this.timers) clearTimeout(t); this.timers = [];
    if (this.master && this.ctx) { const m = this.master, n = this.nodes; m.gain.setTargetAtTime(0, this.ctx.currentTime, 0.3); setTimeout(() => { for (const x of n) try { x.stop(); } catch { /* stopped */ } m.disconnect(); }, 1200); }
    this.nodes = []; this.master = null; this.kind = "OFF";
  }
  close() { this.stop(); setTimeout(() => { try { this.ctx?.close(); } catch { /* closed */ } this.ctx = null; }, 1300); }
}

export class Desk {
  constructor(R) {
    this.R = R;
    this.ambience = new Ambience();
    this.session = null;
    this.lastG = R.posOf(R.pos);
    this.turns = 0;
    // Pace: how far you actually read forward, every half minute.
    R.every(30000, () => this.tallyPace());
    if (store.settings.dockNotes && innerWidth >= 1100) this.toggleDock(true, false);
    this.offs = [bus.on("annotations", ({ id }) => { if (id === R.entry.id && this.dockEl) this.drawHighlights(); })];
  }

  tallyPace() {
    const g = this.R.posOf(this.R.pos), d = g - this.lastG;
    if (d > 0 && d < 15000 && document.visibilityState === "visible" && Date.now() - this.R.lastInteraction < 300000) store.addCharsRead(d);
    this.lastG = g;
  }

  /** Called after every move: the tab title shows where you are; the dock follows. */
  onMove() {
    const R = this.R, p = Math.min(1, R.posOf(R.pos) / Math.max(1, R.len));
    document.title = `${R.book.meta.title} — ${Math.round(p * 100)}% · Aura`;
    this.turns++;
    if (this.dockLeft) this.dockLeft.textContent = this.leftText();
  }
  leftText() {
    const R = this.R, g = R.posOf(R.pos), sec = R.book.sections.find((s, i) => s.start <= g && (R.book.sections[i + 1]?.start ?? Infinity) > g);
    const nextSec = sec ? (R.book.sections[R.book.sections.indexOf(sec) + 1]?.start ?? R.len) : R.len;
    const ch = store.minutesFor(nextSec - g), all = store.minutesFor(R.len - g), pace = store.pace();
    return `${fmt.minutes(ch)} left in this chapter · ${fmt.minutes(all)} in the book${pace ? ` · at your ${pace} wpm` : ""}`;
  }

  // ---- the notes dock ---------------------------------------------------------------------------
  async toggleDock(force, remember = true) {
    const R = this.R, on = force ?? !this.dockEl;
    if (!on) { this.dockEl?.remove(); this.dockEl = null; R.root.classList.remove("docked"); }
    else {
      const note = h("textarea.dock-pad", { placeholder: "Your notes on this book — ideas, questions, a summary. Saved as you type.", "aria-label": "Notes on this book" });
      note.value = (await db.get("kv", `booknote:${R.entry.id}`)) || "";
      let t; note.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => db.put("kv", `booknote:${R.entry.id}`, note.value), 400); });
      note.addEventListener("keydown", (e) => e.stopPropagation());
      this.hlFilter = h("input.dock-filter", { type: "search", placeholder: "Filter highlights", "aria-label": "Filter highlights" });
      this.hlFilter.addEventListener("input", () => this.drawHighlights()); this.hlFilter.addEventListener("keydown", (e) => e.stopPropagation());
      this.hlList = h("div.dock-list");
      this.dockEl = h("aside.dock", { "aria-label": "Notes" },
        h("div.dock-head", h("b", "Notes"), h("span.grow"), iconBtn("download", "Export highlights & notes", async () => { const { exportDialog } = await import("../ui/home.js"); exportDialog(R.entry); }), iconBtn("close", "Close notes (N)", () => this.toggleDock(false))),
        this.dockLeft = h("p.dock-left", this.leftText()),
        h("div.dock-sec", h("div.tiny", "Your notes"), note),
        h("div.dock-sec.grow", h("div.dock-row", h("div.tiny", "Highlights"), this.hlFilter), this.hlList));
      R.root.append(this.dockEl); R.root.classList.add("docked");
      this.drawHighlights();
    }
    if (remember) store.updateSettings({ dockNotes: on });
    if (innerWidth >= 1100) R.relayout();
  }
  drawHighlights() {
    const R = this.R; if (!this.hlList) return;
    const q = this.hlFilter.value.trim().toLowerCase();
    const list = [...R.ann.highlights].sort((a, b) => a.block - b.block || a.start - b.start).filter((x) => !q || `${x.text} ${x.note || ""}`.toLowerCase().includes(q));
    clear(this.hlList);
    if (!R.ann.highlights.length) { this.hlList.append(h("p.dock-empty", "Select text and press H (or pick a colour) to highlight it. Highlights and their notes collect here.")); return; }
    for (const x of list) {
      const sec = R.book.sections[R.book.blocks[x.block]?.section];
      const card = h("div.dock-hl", { style: { "--c": HIGHLIGHT_RGB[x.color] || "#F0E442" }, tabindex: "0", role: "button", title: "Go to this passage",
        onclick: (e) => { if (e.target.closest("textarea")) return; R.jumpTo({ block: x.block, offset: x.start }); },
        onkeydown: (e) => { if (e.key === "Enter" && !e.target.closest("textarea")) R.jumpTo({ block: x.block, offset: x.start }); } },
      h("small", sec?.title ? R.companion?.tocTitle?.(sec, R.gate) ?? sec.title : ""), h("q", x.text.length > 320 ? x.text.slice(0, 320) + "…" : x.text));
      const n = h("textarea.dock-note", { rows: 1, placeholder: "Add a note…", "aria-label": "Note on this highlight", value: x.note || "" });
      n.value = x.note || "";
      n.addEventListener("keydown", (e) => e.stopPropagation());
      n.addEventListener("change", () => { const a = { ...R.ann, highlights: R.ann.highlights.map((y) => (y.id === x.id ? { ...y, note: n.value.trim(), updated: Date.now() } : y)) }; R.setAnn(a); });
      card.append(n);
      this.hlList.append(card);
    }
  }

  // ---- focus sessions -----------------------------------------------------------------------------
  startDialog() {
    if (this.session) return this.sessionMenu();
    const s = store.settings;
    let minutes = s.focusMinutes, sound = s.ambient;
    const durs = h("div.seg.wrap", [[15, "15 min"], [25, "25 min"], [45, "45 min"], [60, "1 hour"], [0, "To chapter end"]].map(([m, t]) => h("button", { "aria-pressed": String(m === minutes), text: t, onclick: (e) => { minutes = m; for (const b of e.target.parentNode.children) b.setAttribute("aria-pressed", String(b === e.target)); } })));
    const snds = h("div.seg.wrap", SOUNDS.map(([k, t]) => h("button", { "aria-pressed": String(k === sound), text: t, onclick: (e) => { sound = k; for (const b of e.target.parentNode.children) b.setAttribute("aria-pressed", String(b === e.target)); this.ambience.play(k, s.ambientVolume); clearTimeout(this.previewT); this.previewT = setTimeout(() => { if (!this.session) this.ambience.stop(); }, 2500); } })));
    const goal = s.dailyGoal, today = store.todayMinutes();
    dialog({
      title: "Focus session", cls: "focus-dlg",
      body: h("div.form", h("p.small.muted", "The menus stay out of the way, the timer runs quietly at the top, and the time counts toward your daily goal."),
        h("label.field-label", "How long"), durs, h("label.field-label", "Sound"), snds,
        goal ? h("p.small.faint", { style: { marginTop: "10px" } }, today >= goal ? `You've met today's goal of ${goal} minutes — this is a bonus.` : `${today} of ${goal} minutes read today.`) : null),
      actions: [{ label: "Cancel", onClick: () => { if (!this.session) this.ambience.stop(); } }, { label: "Start", primary: true, onClick: () => { store.updateSettings({ focusMinutes: minutes, ambient: sound }); this.start(minutes, sound); } }],
    });
  }
  start(minutes, sound) {
    const R = this.R;
    let until = minutes;
    if (!minutes) { // to the end of this chapter, at your pace
      const g = R.posOf(R.pos), i = R.book.sections.findIndex((s, k) => s.start <= g && (R.book.sections[k + 1]?.start ?? Infinity) > g);
      const end = R.book.sections[i + 1]?.start ?? R.len; until = Math.max(5, Math.min(120, store.minutesFor(end - g)));
    }
    this.ambience.play(sound, store.settings.ambientVolume);
    const startG = R.posOf(R.pos);
    this.session = { started: Date.now(), ms: until * 60000, paused: 0, pausedAt: 0, sound, startG, turns: this.turns };
    this.pill = h("button.focus-pill", { onclick: () => this.sessionMenu(), "aria-live": "off", title: "Focus session (S)" });
    R.root.append(this.pill);
    R.root.classList.add("in-session");
    R.toggleReach(false);
    this.tick(); this.timer = setInterval(() => this.tick(), 1000);
    toast(`Focus session: ${until} minutes${sound !== "OFF" ? ` with ${SOUNDS.find((x) => x[0] === sound)[1].toLowerCase()}` : ""}.`);
  }
  remaining() { const s = this.session; const now = s.pausedAt || Date.now(); return Math.max(0, s.ms - (now - s.started - s.paused)); }
  tick() {
    if (!this.session) return;
    const r = this.remaining(), m = Math.floor(r / 60000), sec = Math.floor((r % 60000) / 1000);
    this.pill.innerHTML = `<i class="${this.session.pausedAt ? "paused" : ""}"></i>${m}:${String(sec).padStart(2, "0")}`;
    this.pill.style.setProperty("--p", `${(1 - r / this.session.ms) * 100}%`);
    if (r <= 0) this.finish(true);
  }
  sessionMenu() {
    const s = this.session; if (!s) return;
    const pause = () => { if (s.pausedAt) { s.paused += Date.now() - s.pausedAt; s.pausedAt = 0; this.ambience.play(s.sound, store.settings.ambientVolume); } else { s.pausedAt = Date.now(); this.ambience.stop(); } this.tick(); };
    const vol = h("input", { type: "range", min: 0, max: 1, step: 0.05, value: store.settings.ambientVolume, "aria-label": "Volume", oninput: (e) => this.ambience.setVolume(+e.target.value), onchange: (e) => store.updateSettings({ ambientVolume: +e.target.value }) });
    vol.style.setProperty("--p", `${store.settings.ambientVolume * 100}%`); vol.addEventListener("input", () => vol.style.setProperty("--p", `${vol.value * 100}%`));
    dialog({
      title: "Focus session",
      body: h("div.form", h("p.muted", `${Math.ceil(this.remaining() / 60000)} minutes left.`), h("label.field-label", "Sound"),
        h("div.seg.wrap", SOUNDS.map(([k, t]) => h("button", { "aria-pressed": String(k === s.sound), text: t, onclick: (e) => { s.sound = k; store.updateSettings({ ambient: k }); if (!s.pausedAt) this.ambience.play(k, store.settings.ambientVolume); for (const b of e.target.parentNode.children) b.setAttribute("aria-pressed", String(b === e.target)); } }))),
        h("label.field-label", "Volume"), h("div.slider-row", vol)),
      actions: [{ label: "End now", danger: true, onClick: () => this.finish(false) }, { label: s.pausedAt ? "Resume" : "Pause", onClick: pause }, { label: "Keep reading", primary: true }],
    });
  }
  finish(completed, quiet = false) {
    const s = this.session; if (!s) return;
    clearInterval(this.timer); this.session = null;
    this.pill?.remove(); this.R.root.classList.remove("in-session");
    this.ambience.stop();
    this.tallyPace();
    const R = this.R, minutes = Math.round((Date.now() - s.started - s.paused - (s.pausedAt ? Date.now() - s.pausedAt : 0)) / 60000);
    const chars = Math.max(0, R.posOf(R.pos) - s.startG), pages = Math.max(0, this.turns - s.turns);
    store.addSession({ at: s.started, minutes, bookId: R.entry.id, chars, completed });
    if (quiet) return;
    if (completed) this.ambience.chime();
    const goal = store.settings.dailyGoal, today = store.todayMinutes();
    dialog({
      title: completed ? "Session complete" : "Session ended",
      body: h("div.session-sum",
        h("div.stat", h("b", `${minutes}`), h("span", "minutes")),
        h("div.stat", h("b", `${pages}`), h("span", pages === 1 ? "page turn" : "page turns")),
        h("div.stat", h("b", `${Math.round(chars / 5.7)}`), h("span", "words")),
        goal ? h("p.small.muted", { style: { gridColumn: "1 / -1" } }, today >= goal ? `Daily goal met — ${today} of ${goal} minutes today.` : `${today} of ${goal} minutes today. ${goal - today} to go.`) : null),
      actions: [{ label: "Done" }, { label: "Another session", primary: true, onClick: () => setTimeout(() => this.startDialog(), 250) }],
    });
  }

  // ---- the pop-out reader ---------------------------------------------------------------------------
  async popOut() {
    const R = this.R;
    if (!("documentPictureInPicture" in window)) { toast("The pop-out reader needs Chrome or Edge (version 116 or later)."); return; }
    if (this.pip) { this.pip.close(); return; }
    const pip = this.pip = await window.documentPictureInPicture.requestWindow({ width: 400, height: 560 });
    const doc = pip.document;
    for (const href of ["css/app.css", "css/reader.css"]) { const l = doc.createElement("link"); l.rel = "stylesheet"; l.href = new URL(href, location.href).href; doc.head.append(l); }
    const cs = getComputedStyle(R.root), vars = ["--bg", "--text", "--secondary", "--accent", "--rule", "--code-bg", "--book-font", "--lh", "--fw", "--align", "--hyph", "--selection", "--chrome", "--chrome-text"];
    const style = vars.map((v) => `${v}:${cs.getPropertyValue(v)}`).join(";");
    doc.body.className = "pip-body";
    doc.body.setAttribute("style", style);
    const flow = doc.createElement("div"); flow.className = "flow pip-flow"; flow.style.setProperty("--fs", "17px");
    const head = doc.createElement("div"); head.className = "pip-head";
    head.innerHTML = `<b>${esc(R.book.meta.title)}</b><span class="pip-pct"></span><button class="pip-a" title="Smaller">A−</button><button class="pip-a" title="Larger">A+</button>`;
    doc.body.append(head, flow);
    let fs = 17; const [smaller, larger] = head.querySelectorAll("button");
    smaller.onclick = () => { fs = Math.max(12, fs - 1); flow.style.setProperty("--fs", fs + "px"); };
    larger.onclick = () => { fs = Math.min(28, fs + 1); flow.style.setProperty("--fs", fs + "px"); };
    const from = R.pos.block;
    let to = from;
    const els = [];
    const more = () => {
      const end = Math.min(R.book.blocks.length, to + 120); if (end <= to) return;
      const frag = renderRange(R.book, to, end, { resUrl: (p) => store.resourceUrl(R.entry.id, p) });
      let i = to; for (const el of [...frag.children]) { el.dataset.i = i++; els.push(el); io.observe(el); }
      flow.append(frag); to = end;
    };
    let top = from;
    const visible = new Set();
    const io = new pip.IntersectionObserver((es) => {
      for (const e of es) (e.isIntersecting ? visible.add(+e.target.dataset.i) : visible.delete(+e.target.dataset.i));
      if (visible.size) top = Math.min(...visible);
      head.querySelector(".pip-pct").textContent = `${Math.round((R.book.blocks[top].start / Math.max(1, R.len)) * 100)}%`;
      if (to - top < 40) more();
    }, { root: flow });
    more();
    flow.scrollTop = 0;
    doc.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "PageDown" || e.key === "ArrowRight") { e.preventDefault(); flow.scrollBy({ top: flow.clientHeight * 0.9, behavior: "smooth" }); } if (e.key === "PageUp" || e.key === "ArrowLeft") { e.preventDefault(); flow.scrollBy({ top: -flow.clientHeight * 0.9, behavior: "smooth" }); } });
    const keepAlive = setInterval(() => { R.lastInteraction = Date.now(); }, 20000);
    R.root.classList.add("popped");
    pip.addEventListener("pagehide", () => {
      clearInterval(keepAlive); io.disconnect(); this.pip = null; R.root.classList.remove("popped");
      if (top !== from) { R.jumpTo({ block: top, offset: 0 }, { remember: true }); toast("Back where you left off in the pop-out."); }
    });
    toast("The pop-out stays on top of your other windows. Close it to come back here, at the same place.");
  }

  close() {
    this.tallyPace();
    if (this.session) this.finish(false, true);
    this.pip?.close();
    this.ambience.close();
    clearInterval(this.timer);
    for (const off of this.offs) off();
    document.title = "Aura";
  }
}
