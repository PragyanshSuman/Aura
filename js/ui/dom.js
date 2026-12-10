// Small DOM helpers shared by every screen: element builder, icons, toasts, dialogs and sheets.

/** h("div.card#id", {onclick, style:{}, attrs}, children...) */
export function h(sel, props, ...kids) {
  if (props == null || typeof props !== "object" || props instanceof Node || Array.isArray(props)) { if (props != null) kids.unshift(props); props = {}; }
  const m = sel.match(/^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i);
  const el = document.createElement(m?.[1] || "div");
  if (m?.[2]) for (const part of m[2].match(/[.#][\w-]+/g)) part[0] === "." ? el.classList.add(part.slice(1)) : (el.id = part.slice(1));
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "style" && typeof v === "object") { for (const [sk, sv] of Object.entries(v)) if (sk.startsWith("--")) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
    else if (k === "class") el.className += " " + v;
    else if (k === "html") el.innerHTML = v;
    else if (k === "text") el.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  append(el, kids);
  return el;
}
function append(el, kids) { for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k))); }
export const clear = (el) => { while (el.firstChild) el.firstChild.remove(); return el; };
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ---- icons (24px, outlined; drawn for Aura) -----------------------------------------------------
const P = {
  home: "M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z",
  library: "M5 4h3v16H5zM10 4h3v16h-3zM15.2 4.6l2.9-.8 3.6 15.4-2.9.8z",
  discover: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm3.5 5.5-2 5-5 2 2-5z",
  shelves: "M3 6h18M3 12h18M3 18h18M6 6v-2M10 6V3M14 12V9M18 12v-2M8 18v-3M15 18v-2",
  room: "M3 21V9l9-6 9 6v12M7 21v-7h4v7M14 14h4v3h-4z",
  settings: "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM19.4 13a7.5 7.5 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-1.7-1L15 3.5h-4l-.4 2.5a7.6 7.6 0 0 0-1.7 1l-2.4-1-2 3.4L6.6 11a7.5 7.5 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 1.7 1l.4 2.5h4l.4-2.5a7.6 7.6 0 0 0 1.7-1l2.4 1 2-3.4z",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.6-4.6",
  add: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6 6 18",
  back: "M15 5l-7 7 7 7",
  fwd: "M9 5l7 7-7 7",
  more: "M12 6h.01M12 12h.01M12 18h.01",
  menu: "M4 7h16M4 12h16M4 17h16",
  bookmark: "M6 3h12v18l-6-4.5L6 21z",
  type: "M4 7V5h11v2M9.5 5v14M7 19h5M14 12v-1.5h7V12M17.5 10.5V19M16 19h3",
  toc: "M4 6h2M9 6h11M4 12h2M9 12h11M4 18h2M9 18h11",
  companion: "M12 3l1.8 4.7L18.5 9l-4.7 1.8L12 15.5l-1.8-4.7L5.5 9l4.7-1.3zM18.5 15l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z",
  speak: "M4 9v6h4l5 4V5L8 9zM16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12",
  pause: "M8 5h3v14H8zM13 5h3v14h-3z",
  play: "M7 5l12 7-12 7z",
  stop: "M6 6h12v12H6z",
  undo: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  copy: "M8 8h11v13H8zM5 16V3h11",
  note: "M5 4h14v11l-5 5H5zM14 20v-5h5",
  explain: "M12 3a6 6 0 0 0-3.5 10.9V17h7v-3.1A6 6 0 0 0 12 3zM9.5 20.5h5",
  translate: "M4 5h10M9 3v2M6 5c1 4 4 7 8 8M12 5c-1 4-4 7-8 8M14 21l4-10 4 10M15.5 17.5h5",
  define: "M5 4h9a4 4 0 0 1 4 4v12H9a4 4 0 0 1-4-4zM5 16a4 4 0 0 1 4-4h9",
  share: "M18 8a3 3 0 1 0-2.8-4M6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 10.5l6.8-4M8.6 13.5l6.8 4",
  highlight: "M15 4l5 5-9 9H6v-5zM4 21h16",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  edit: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
  download: "M12 4v11M7 10l5 5 5-5M5 20h14",
  upload: "M12 20V9M7 14l5-5 5 5M5 4h14",
  sun: "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z",
  lock: "M6 11h12v10H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  unlock: "M6 11h12v10H6zM8.5 11V8a3.5 3.5 0 0 1 6.8-1.2",
  sync: "M4 12a8 8 0 0 1 14-5.3M20 4v4h-4M20 12a8 8 0 0 1-14 5.3M4 20v-4h4",
  group: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14a6.5 6.5 0 0 1 3.5 6",
  check: "M5 12.5l4.5 4.5L19 7.5",
  star: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z",
  fullscreen: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
  sound: "M4 9v6h4l5 4V5L8 9zM16 9l5 6M21 9l-5 6",
  soundOn: "M4 9v6h4l5 4V5L8 9zM16 8.5a5 5 0 0 1 0 7",
  owl: "M6 4l2 3a6 6 0 0 1 8 0l2-3v9a6 6 0 0 1-12 0zM9.5 11h.01M14.5 11h.01M12 13l-1 1.5h2z",
  cabinet: "M4 3h16v18H4zM4 9h16M4 15h16M10 6h4M10 12h4M10 18h4",
  file: "M6 3h8l5 5v13H6zM14 3v5h5",
  pdf: "M6 3h8l5 5v13H6zM14 3v5h5M9 13h1.5a1.5 1.5 0 0 1 0 3H9v-5",
  filter: "M4 5h16l-6 8v6l-4-2v-4z",
  sort: "M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  layout: "M4 4h16v16H4zM12 4v16",
  original: "M5 3h14v18H5zM8 7h8M8 11h8M8 15h5",
  info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7.5h.01",
  globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18",
  key: "M15 3a6 6 0 0 0-5.7 7.9L3 17.2V21h3.8v-2.2H9v-2.2h2.2l1.9-1.9A6 6 0 1 0 15 3zM16.5 7.5h.01",
  fingerprint: "M12 11v3a8 8 0 0 0 1.5 5M8.5 8.8A4 4 0 0 1 16 11v1M5.5 12a6.5 6.5 0 0 1 13 0v1.5M8 18a10 10 0 0 0 .5-4.5V11",
  chat: "M4 5h16v11H9l-5 4z",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1",
  timeline: "M4 12h16M7 8v8M12 6v12M17 9v6",
  map: "M6 6a2 2 0 1 0 0 .01M18 6a2 2 0 1 0 0 .01M12 18a2 2 0 1 0 0 .01M7.5 7.5l3.3 8.8M16.5 7.5l-3.3 8.8M8 6h8",
  person: "M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  place: "M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11zM12 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
  history: "M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4M12 8v4l3 2",
  wind: "M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8",
  quote: "M7 7h4v4c0 3-2 5-4 6M15 7h4v4c0 3-2 5-4 6",
  folder: "M3 6h6l2 2h10v11H3z",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  ribbon: "M7 2h10v20l-5-5-5 5z",
  cloud: "M7 18a5 5 0 0 1-.6-10A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z",
  phone: "M7 2h10v20H7zM11 18h2",
  devices: "M3 5h14v10H3zM1 19h12M17 9h6v12h-6zM19.5 18h1",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5",
  logout: "M10 4H5v16h5M14 8l4 4-4 4M18 12H9",
};
export function icon(name, size = 22, extra = "") {
  const d = P[name] || P.info;
  const filled = name === "play" || name === "pause" || name === "stop";
  return `<svg class="ic ${extra}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" fill="${filled ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
}
export const iconEl = (name, size, extra) => { const s = document.createElement("span"); s.className = "ic-wrap"; s.innerHTML = icon(name, size, extra); return s.firstChild; };

/** An icon button with an accessible label and tooltip. */
export function iconBtn(name, label, onclick, cls = "") {
  return h("button.icon-btn", { class: cls, "aria-label": label, title: label, onclick, html: icon(name) });
}

// ---- toasts ------------------------------------------------------------------------------------
let toastHost = null;
export function toast(msg, { action, onAction, ms = 4200, html = false } = {}) {
  if (!toastHost) { toastHost = h("div.toasts", { role: "status", "aria-live": "polite" }); document.body.append(toastHost); }
  const t = h("div.toast");
  if (html) t.innerHTML = msg; else t.textContent = msg;
  if (action) t.append(h("button.toast-action", { text: action, onclick: () => { onAction?.(); t.remove(); } }));
  toastHost.append(t);
  requestAnimationFrame(() => t.classList.add("on"));
  setTimeout(() => { t.classList.remove("on"); setTimeout(() => t.remove(), 300); }, ms);
  return t;
}

// ---- dialogs and sheets ------------------------------------------------------------------------
const stack = [];
export function closeTop() { const top = stack[stack.length - 1]; if (top) { top.close(); return true; } return false; }
addEventListener("keydown", (e) => { if (e.key === "Escape" && stack.length) { e.preventDefault(); e.stopPropagation(); closeTop(); } }, true);

/** A modal layer: kind "dialog" (centred) or "sheet" (bottom on phones, side on wide screens). */
export function layer(content, { kind = "dialog", cls = "", onClose, label = "", side = "right", lux = false } = {}) {
  const scrim = h("div.scrim", { class: `${kind} ${cls} ${lux ? "lux" : ""} side-${side}` });
  const panel = h("div.panel", { role: "dialog", "aria-modal": "true", "aria-label": label, tabindex: "-1" });
  panel.append(content);
  scrim.append(panel);
  const prev = document.activeElement;
  const api = {
    el: panel, scrim,
    close() {
      const i = stack.indexOf(api); if (i < 0) return; stack.splice(i, 1);
      scrim.classList.remove("on"); setTimeout(() => scrim.remove(), 220);
      onClose?.(); try { prev?.focus?.(); } catch { /* gone */ }
    },
  };
  scrim.addEventListener("pointerdown", (e) => { if (e.target === scrim) scrim._down = true; });
  scrim.addEventListener("click", (e) => { if (e.target === scrim && scrim._down) api.close(); scrim._down = false; });
  (document.querySelector(".reader-root") && !lux ? document.querySelector(".reader-root") : document.body).append(scrim);
  stack.push(api);
  requestAnimationFrame(() => { scrim.classList.add("on"); (panel.querySelector("[autofocus]") || panel).focus({ preventScroll: true }); });
  return api;
}

export function dialog({ title, body, actions = [], cls = "", lux } = {}) {
  return new Promise((resolve) => {
    let result = null;
    const content = h("div.dlg");
    if (title) content.append(h("h2.dlg-title", title));
    if (body) content.append(typeof body === "string" ? h("p.dlg-body", body) : body);
    const row = h("div.dlg-actions");
    for (const a of actions) row.append(h("button.btn", { class: a.primary ? "primary" : a.danger ? "danger" : "text", text: a.label, onclick: async () => { if (a.onClick) { const r = await a.onClick(); if (r === false) return; } result = a.value ?? a.label; l.close(); } }));
    content.append(row);
    const l = layer(content, { kind: "dialog", cls, onClose: () => resolve(result), lux });
  });
}

export const confirmDialog = (title, body, ok = "OK", danger = false, lux) =>
  dialog({ title, body, lux, actions: [{ label: "Cancel", value: false }, { label: ok, value: true, primary: !danger, danger }] }).then((v) => v === true);

export function promptDialog(title, { hint = "", value = "", ok = "Save", type = "text", label = "", validate, lux } = {}) {
  return new Promise((resolve) => {
    const input = h("input.field", { type, value, placeholder: hint, autofocus: true, "aria-label": label || title });
    const err = h("p.field-error");
    let out = null;
    const submit = () => { const v = input.value; const m = validate?.(v); if (m) { err.textContent = m; return false; } out = v; l.close(); return true; };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } });
    const body = h("div", label ? h("label.field-label", label) : null, input, err);
    const content = h("div.dlg", h("h2.dlg-title", title), body, h("div.dlg-actions", h("button.btn.text", { text: "Cancel", onclick: () => l.close() }), h("button.btn.primary", { text: ok, onclick: submit })));
    const l = layer(content, { onClose: () => resolve(out), lux });
  });
}

export function menu(anchor, items) {
  const r = anchor.getBoundingClientRect();
  const m = h("div.menu", { role: "menu" });
  for (const it of items) {
    if (it === "-") { m.append(h("hr")); continue; }
    m.append(h("button.menu-item", { role: "menuitem", class: it.danger ? "danger" : "", onclick: () => { l.close(); it.onClick(); } }, it.icon ? iconEl(it.icon, 18) : null, h("span", it.label)));
  }
  const l = layer(m, { kind: "popover", lux: !!anchor.closest(".lux") });
  const w = 240;
  m.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w)) + "px";
  const below = r.bottom + 6, height = items.length * 44;
  m.style.top = (below + height > innerHeight - 8 ? Math.max(8, r.top - height - 6) : below) + "px";
  return l;
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function pickFiles(accept, multiple = true) {
  return new Promise((resolve) => {
    const i = h("input", { type: "file", accept, multiple, style: { display: "none" } });
    i.addEventListener("change", () => { resolve([...i.files]); i.remove(); });
    i.addEventListener("cancel", () => { resolve([]); i.remove(); });
    document.body.append(i); i.click();
  });
}

export const fmt = {
  minutes(m) { if (m < 1) return "under a minute"; if (m < 60) return `${m} min`; const hrs = Math.floor(m / 60), r = m % 60; return r ? `${hrs} h ${r} min` : `${hrs} h`; },
  ago(t) {
    if (!t) return "never"; const s = (Date.now() - t) / 1000;
    if (s < 60) return "just now"; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    const d = Math.floor(s / 86400); return d === 1 ? "yesterday" : d < 30 ? `${d} days ago` : new Date(t).toLocaleDateString();
  },
  pct: (f) => `${Math.round(f * 100)}%`,
  bytes(n) { if (n < 1024) return `${n} B`; if (n < 1048576) return `${(n / 1024).toFixed(0)} KB`; if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`; return `${(n / 1073741824).toFixed(2)} GB`; },
};

/** Light haptic tick where the device supports it. */
export function haptic(ms = 8) { try { if (navigator.vibrate && window.__auraHaptics !== false) navigator.vibrate(ms); } catch { /* unsupported */ } }
