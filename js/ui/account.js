// Your Aura account: sign up, log in, recover a forgotten password, and manage the account —
// devices, storage, password, recovery code, signing out and deleting.
import { db } from "../data/db.js";
import { store, bus } from "../data/store.js";
import { account } from "../data/account.js";
import { strength, WrongPassword } from "../core/account.js";
import { h, clear, icon, toast, dialog, confirmDialog, promptDialog, download, fmt, closeTop } from "./dom.js";

export const initials = (name) => (String(name || "").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("") || "A").toUpperCase();
const mb = (n) => n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 ** 2 ? `${Math.round(n / 1024 ** 2)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

/** "Synced 2 minutes ago", "Syncing…", or why it isn't. */
export function syncLine() {
  const s = account.status;
  if (s.kind === "syncing") return s.phase ? `${s.phase}…` : "Syncing…";
  if (s.kind === "failed") return `Not synced: ${s.message}`;
  const at = s.kind === "ok" ? s.at : account.state?.last;
  return at ? `Synced ${fmt.ago(at)}` : "Not synced yet";
}

export async function markWelcomed() { await db.put("kv", "welcomed", true); }

// ---- the screen -----------------------------------------------------------------------------------
export async function renderAccount(page, mode = "login", { welcome = false } = {}) {
  page.classList.add("acct-page");
  let gen = 0, drawing = null; // drawing: whether the view being shown (or built) is the signed-in one
  const draw = async () => {
    const my = ++gen; // a newer draw wins; an older one that finishes late is dropped
    drawing = account.signedIn();
    const view = !(await account.available()) ? serverNeeded() : account.signedIn() ? await profile(draw) : authView(mode, welcome, (m) => { mode = m; draw(); });
    if (my !== gen) return;
    clear(page); page.append(view);
  };
  await draw();
  // Redraw only when signing in or out changes which view belongs here (saving fresh account
  // details while drawing also announces "account", and must not start another draw).
  const offs = [bus.on("account", () => { if (!page.isConnected) return; if (account.signedIn() !== drawing) draw(); })];
  return () => offs.forEach((off) => off());
}

function serverNeeded() {
  return h("section.acct-card.glass.acct-narrow",
    h("div.acct-mark", { html: icon("cloud", 30) }),
    h("h1.h1", "Accounts need the Aura server"),
    h("p.muted", "This copy of Aura is running on a plain web server, so there's nowhere to keep accounts. Start Aura with its own server (or put it on Cloudflare) and accounts appear here:"),
    h("pre.acct-code", "npm start"),
    h("p.small.faint", "Everything else works without an account: your books, highlights and progress stay in this browser, and you can still sync with an encrypted file in Settings."),
    h("div.acct-actions", h("a.btn.ghost", { href: "#/home", text: "Back to my library" })));
}

// ---- log in / sign up / recover -----------------------------------------------------------------
const PERKS = [
  ["sync", "Your library on every device", "Books, highlights, notes and your exact place follow you to any browser you log in on."],
  ["lock", "Encrypted before it leaves", "Your password locks everything on your device first. The server only ever stores scrambled data."],
  ["cloud", "Book files included", "Add a book on your laptop and it's waiting on your other devices."],
  ["history", "Pick up where you stopped", "Open a book anywhere and Aura offers the page you were on, wherever you read it last."],
];

function authView(mode, welcome, go) {
  const wrap = h("div.acct-split");
  const pitch = h("section.acct-pitch",
    h("img.acct-emblem", { src: "assets/img/emblem.svg", alt: "" }),
    h("h1.display.acct-headline", welcome ? "Welcome to Aura." : mode === "signup" ? "Take your library everywhere." : mode === "recover" ? "Let's get you back in." : "Welcome back."),
    h("p.greeting-sub", welcome ? "A reading app that understands the book you're in and never spoils it. Make a free account to keep your library on every device, or just start reading." : "One account keeps your books, notes and reading places in step across every device."),
    h("ul.acct-perks", PERKS.map(([ic, t, d]) => h("li", h("span.acct-perk-ic", { html: icon(ic, 20) }), h("div", h("b", t), h("span", d))))));
  const card = h("section.acct-card.glass");
  const tabs = mode === "recover" ? null : h("div.seg.acct-tabs", { role: "tablist" },
    h("button", { type: "button", role: "tab", "aria-pressed": String(mode === "signup"), text: "Create account", onclick: () => go("signup") }),
    h("button", { type: "button", role: "tab", "aria-pressed": String(mode === "login"), text: "Log in", onclick: () => go("login") }));
  card.append(tabs || h("button.btn.text.acct-back", { type: "button", html: `${icon("back", 18)} Back to log in`, onclick: () => go("login") }));
  if (tabs && account.googleClientId) {
    const gbox = h("div.acct-google");
    card.append(h("div.acct-google-wrap", gbox, h("div.acct-or", h("span", "or use your email"))));
    googleButton(gbox, mode === "signup" ? "signup_with" : "continue_with", (cred) => handleGoogleCredential(cred, card, go));
  }
  card.append(mode === "signup" ? signupForm() : mode === "recover" ? recoverForm(go) : loginForm(go));
  card.append(h("p.acct-guest", h("a", { href: "#/home", onclick: () => markWelcomed(), text: welcome ? "Start reading without an account" : "Continue without an account" }),
    h("span.faint", " · your books stay in this browser")));
  card.append(h("p.acct-legal.faint", mode === "signup" ? "By creating an account you agree to the " : "", h("a", { href: "terms.html", target: "_blank", text: "Terms" }), mode === "signup" ? " and the " : " · ", h("a", { href: "privacy.html", target: "_blank", text: mode === "signup" ? "Privacy policy" : "Privacy" }), mode === "signup" ? "." : ""));
  wrap.append(pitch, card);
  return wrap;
}

// ---- Sign in with Google ----------------------------------------------------------------------
// Google's own button and script, loaded only on these screens. Google proves who you are; your
// Aura password (a "library passphrase" for Google users) still unlocks the encrypted library.
let gisLoading = null, gisReady = false, onCredential = null, prefillEmail = "";
function loadGis() {
  if (window.google?.accounts?.id) return Promise.resolve();
  return (gisLoading ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client"; s.async = true;
    s.onload = resolve; s.onerror = () => { gisLoading = null; reject(new Error("Google sign-in couldn't load.")); };
    document.head.append(s);
  }));
}
// Google draws its button in its own frame, so a theme switch has to ask it to redraw.
addEventListener("aura-theme", () => document.querySelectorAll(".acct-google").forEach((el) => el._gbtn && el.isConnected && googleButton(el, ...el._gbtn)));
async function googleButton(el, text, fn) {
  try { await loadGis(); } catch { el.replaceWith(h("p.small.faint.acct-gfail", "Google sign-in couldn't load. Check your connection, or use your email below.")); return; }
  onCredential = fn;
  el._gbtn = [text, fn];
  if (!gisReady) { google.accounts.id.initialize({ client_id: account.googleClientId, callback: (r) => onCredential?.(r.credential), ux_mode: "popup", auto_select: false, itp_support: true }); gisReady = true; }
  const width = Math.round(el.getBoundingClientRect().width) || 360;
  google.accounts.id.renderButton(el, { type: "standard", theme: document.documentElement.classList.contains("theme-light") ? "outline" : "filled_black", size: "large", shape: "pill", text, logo_alignment: "left", width: Math.max(220, Math.min(400, width)) });
}

/** What happens after Google answers: set up a new library, or unlock an existing one. */
export async function handleGoogleCredential(credential, card = document.querySelector(".acct-card"), go = (m) => (location.hash = `#/account/${m}`)) {
  const saved = [...card.childNodes];
  const back = () => clear(card).append(...saved);
  clear(card).append(h("div.acct-gpanel", h("p.muted", "Checking with Google…")));
  let r;
  try { r = await account.googleStart(credential); }
  catch (e) { back(); toast(e.message); return; }
  clear(card).append(r.needsSetup ? googleSetupForm(credential, r, back) : googleUnlockForm(r, back, go));
  card.querySelector("input[type=password]")?.focus();
}
// Lets password managers file the passphrase under the right email.
const hiddenUser = (email) => h("input", { type: "email", autocomplete: "username", value: email, readOnly: true, tabIndex: -1, "aria-hidden": "true", style: { position: "absolute", width: "1px", height: "1px", opacity: "0", pointerEvents: "none" } });
const gid = (name, email) => h("div.acct-gid", h("span.acct-avatar", initials(name)), h("div", h("b", name), h("span", email)), h("span.acct-gbadge", { html: `${GOOGLE_G}<span>Google</span>` }));
const GOOGLE_G = `<svg viewBox="0 0 48 48" width="16" height="16" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.8 6.1C12.3 13.4 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.5 5.8c4.4-4 6.8-10 6.8-17.2z"/><path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6.1C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.8-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.7-3.9-13.6-9.6l-7.8 6.1C6.6 42.6 14.6 48 24 48z"/></svg>`;

function googleSetupForm(credential, g, back) {
  const name = field("Your name", { type: "text", autocomplete: "name", maxLength: 60, value: g.name });
  const pw = passwordField("Library passphrase", "new-password", { value: g.email });
  const err = h("p.field-error"), btn = submitButton("Create my library");
  const form = h("form.acct-form", { novalidate: true },
    h("h2.acct-form-title", "One last step"), gid(g.name, g.email), hiddenUser(g.email),
    h("p.muted.small", "Choose a library passphrase. It encrypts your books and notes on your device, so neither Google nor the Aura server can read them. You'll type it once on each new device. It also works as your Aura password with this email."),
    name.box, pw.box, pw.meter, err, btn,
    h("button.btn.text.small.acct-cancel", { type: "button", text: "Cancel", onclick: back }));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (pw.input.value.length < 10) { err.textContent = "Use at least 10 characters for your passphrase."; return pw.input.focus(); }
    if (strength(pw.input.value, g.email).score < 2) { err.textContent = "That passphrase is easy to guess. Add a few more words."; return pw.input.focus(); }
    const code = await busy(btn, "Creating your library…", () => account.googleSignUp({ credential, email: g.email, name: name.input.value || g.name, password: pw.input.value }), err);
    if (!code) return;
    if (!store.settings.name?.trim()) store.updateSettings({ name: account.user.name });
    await markWelcomed();
    await recoveryDialog(code, true);
    account.syncNow({ quiet: true });
    toast(`Welcome to Aura, ${account.user.name}. Your library is syncing.`);
    location.hash = store.library.length ? "#/account" : "#/home";
  });
  return form;
}

function googleUnlockForm(pending, back, go) {
  const pw = passwordField("Aura password or library passphrase", "current-password");
  const err = h("p.field-error"), btn = submitButton("Unlock my library");
  const cancel = () => { account.googleAbandon(pending); back(); };
  const form = h("form.acct-form", { novalidate: true },
    h("h2.acct-form-title", "Unlock your library"), gid(pending.user.name, pending.user.email), hiddenUser(pending.user.email),
    h("p.muted.small", "Google confirmed it's you. Your library is encrypted with your passphrase, which only you know, so enter it once to unlock it on this device."),
    pw.box, err, btn,
    h("div.acct-row", h("button.btn.text.small", { type: "button", text: "Cancel", onclick: cancel }), h("span.grow"),
      h("button.btn.text.small", { type: "button", text: "Forgot it? Use your recovery code", onclick: () => { account.googleAbandon(pending); prefillEmail = pending.user.email; go("recover"); } })));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!pw.input.value) { err.textContent = "Enter your passphrase."; return; }
    const r = await busy(btn, "Unlocking your library…", () => account.googleUnlock(pending, pw.input.value).catch((e) => { throw e instanceof WrongPassword ? new Error("That passphrase doesn't unlock this library.") : e; }), err);
    if (r) finishLogin(r);
  });
  return form;
}

function field(label, attrs) {
  const input = h("input.field", attrs);
  const box = h("label.acct-field", h("span.field-label", label), input);
  return { box, input };
}
function passwordField(label, autocomplete, emailInput) {
  const f = field(label, { type: "password", autocomplete, required: true, minLength: autocomplete === "new-password" ? 10 : 1, placeholder: autocomplete === "new-password" ? "At least 10 characters" : "" });
  const eye = h("button.acct-eye", { type: "button", title: "Show password", "aria-label": "Show password", html: icon("eye", 18), onclick: () => { const show = f.input.type === "password"; f.input.type = show ? "text" : "password"; eye.title = show ? "Hide password" : "Show password"; eye.classList.toggle("on", show); } });
  f.box.append(eye); f.box.classList.add("has-eye");
  if (autocomplete === "new-password") {
    const bar = h("div.acct-meter", h("i"), h("i"), h("i"), h("i")), word = h("span.acct-meter-word");
    f.meter = h("div.acct-meter-row", bar, word);
    f.input.addEventListener("input", () => { const s = strength(f.input.value, emailInput?.value); bar.dataset.score = f.input.value ? s.score : ""; word.textContent = s.label; });
  }
  return f;
}
function submitButton(text) { return h("button.btn.primary.acct-submit", { type: "submit", text }); }
async function busy(btn, text, fn, err) {
  const was = btn.textContent; btn.disabled = true; btn.textContent = text; err.textContent = "";
  try { return await fn(); }
  catch (e) { err.textContent = e instanceof WrongPassword ? "That email and password don't match an account." : e.message || "Something went wrong."; return null; }
  finally { btn.disabled = false; btn.textContent = was; }
}

function signupForm() {
  const name = field("Your name", { type: "text", autocomplete: "name", maxLength: 60, placeholder: "What should Aura call you?", value: store.settings.name || "" });
  const email = field("Email", { type: "email", autocomplete: "email", required: true, placeholder: "you@example.com" });
  const pw = passwordField("Password", "new-password", email.input);
  const err = h("p.field-error"), btn = submitButton("Create account");
  const form = h("form.acct-form", { novalidate: true }, name.box, email.box, pw.box, pw.meter,
    h("p.acct-note", { html: `${icon("lock", 16)}<span>Your password encrypts your library on this device. No one else can read it — not even the server — so there's no reset email. You'll get a recovery code instead.</span>` }),
    err, btn);
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.input.value.trim())) { err.textContent = "Enter your email address."; return email.input.focus(); }
    if (pw.input.value.length < 10) { err.textContent = "Use at least 10 characters for your password."; return pw.input.focus(); }
    if (strength(pw.input.value, email.input.value).score < 2) { err.textContent = "That password is easy to guess. Add a few more words or characters."; return pw.input.focus(); }
    const code = await busy(btn, "Creating your account…", () => account.signUp({ name: name.input.value, email: email.input.value, password: pw.input.value }), err);
    if (!code) return;
    if (!store.settings.name?.trim() && account.user?.name) store.updateSettings({ name: account.user.name });
    await markWelcomed();
    await recoveryDialog(code, true);
    account.syncNow({ quiet: true });
    toast(`Welcome to Aura, ${account.user.name}. Your library is syncing.`);
    location.hash = store.library.length ? "#/account" : "#/home";
  });
  return form;
}

function loginForm(go) {
  const email = field("Email", { type: "email", autocomplete: "username", required: true, placeholder: "you@example.com", value: prefillEmail });
  const pw = passwordField("Password", "current-password");
  const err = h("p.field-error"), btn = submitButton("Log in");
  const form = h("form.acct-form", { novalidate: true }, email.box, pw.box,
    h("div.acct-row", h("span.grow"), h("button.btn.text.small", { type: "button", text: "Forgot your password?", onclick: () => go("recover") })),
    err, btn);
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!email.input.value.trim() || !pw.input.value) { err.textContent = "Enter your email and password."; return; }
    const r = await busy(btn, "Unlocking your library…", () => account.logIn({ email: email.input.value, password: pw.input.value }), err);
    if (r) finishLogin(r);
  });
  return form;
}

function recoverForm(go) {
  const email = field("Email", { type: "email", autocomplete: "username", required: true, placeholder: "you@example.com", value: prefillEmail });
  const code = field("Recovery code", { type: "text", autocomplete: "off", spellcheck: false, placeholder: "XXXX-XXXX-XXXX-…", class: "acct-mono" });
  const pw = passwordField("New password", "new-password", email.input);
  const err = h("p.field-error"), btn = submitButton("Set new password");
  const form = h("form.acct-form", { novalidate: true },
    h("h2.acct-form-title", "Forgot your password?"),
    h("p.muted.small", "Because your library is encrypted with your password, only the recovery code you saved when you signed up can unlock it. Enter it to choose a new password."),
    email.box, code.box, pw.box, pw.meter, err, btn,
    h("p.small.faint", "Lost the code too? Your books are still in each browser you used; log out there, make a new account and they'll sync to it."));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (pw.input.value.length < 10) { err.textContent = "Use at least 10 characters for your new password."; return; }
    const r = await busy(btn, "Unlocking your library…", () => account.recover({ email: email.input.value, code: code.input.value, password: pw.input.value }), err);
    if (!r) return;
    toast("Your password is changed and you're logged in. Other devices were signed out.");
    finishLogin(r);
  });
  return form;
}

async function finishLogin(r) {
  await markWelcomed();
  if (r.otherAccountData) {
    const n = store.library.length;
    const choice = await dialog({ lux: true, title: "This browser has someone else's books", body: `There ${n === 1 ? "is 1 book" : `are ${n} books`} here from a different Aura account. Add ${n === 1 ? "it" : "them"} to ${r.user.name}'s account, or clear this browser first?`,
      actions: [{ label: "Clear this browser", value: "clear", danger: true }, { label: "Add to my account", value: "keep", primary: true }] });
    if (choice === "clear") { const keep = account.state; await store.deleteAll(); await db.put("kv", "account", keep); await db.put("kv", "accountOwner", r.user.id); }
  }
  toast(`Welcome back, ${r.user.name}. Bringing your library in…`);
  account.syncNow({ quiet: true });
  location.hash = "#/home";
}

// ---- the recovery code --------------------------------------------------------------------------
export function recoveryDialog(code, first = false) {
  const text = `Aura recovery code\n\n${code}\n\nAccount: ${account.user?.email || ""}\nKeep this somewhere safe. It's the only way back into your library if you forget your password.\n`;
  const ok = h("input", { type: "checkbox" });
  const groups = code.split("-");
  const content = h("div",
    h("p.dlg-body", first ? "Your library is locked with your password, so nobody can reset it for you. If you ever forget it, this code is the only way back in. Save it in a password manager or print it." : "This is your recovery code. Anyone with it and your email can get into your account, so keep it private."),
    h("div.acct-code-grid", groups.map((g) => h("span", g))),
    h("div.acct-actions.left",
      h("button.btn.ghost.small", { html: `${icon("copy", 16)} Copy`, onclick: async () => { try { await navigator.clipboard.writeText(code); toast("Copied the recovery code."); } catch { toast("Couldn't copy. Select the code and copy it."); } } }),
      h("button.btn.ghost.small", { html: `${icon("download", 16)} Download`, onclick: () => download(new Blob([text], { type: "text/plain" }), "Aura recovery code.txt") }),
      h("button.btn.ghost.small", { html: `${icon("file", 16)} Print`, onclick: () => { const w = open("", "_blank", "width=520,height=420"); if (!w) return; w.document.write(`<pre style="font:16px/1.6 ui-monospace,monospace;white-space:pre-wrap;padding:24px">${text.replace(/</g, "&lt;")}</pre>`); w.document.close(); w.print(); } })),
    first ? h("label.acct-check", ok, h("span", "I've saved my recovery code somewhere safe")) : null);
  return dialog({ lux: true, title: first ? "Save your recovery code" : "Your recovery code", body: content, cls: "acct-recovery",
    actions: [{ label: first ? "Continue" : "Done", primary: true, onClick: () => { if (first && !ok.checked) { toast("Tick the box once you've saved the code."); return false; } } }] });
}

function askPassword(title, body, ok = "Continue") {
  return promptDialog(title, { type: "password", label: body, ok, lux: true, validate: (v) => (v ? "" : "Enter your password.") });
}

// ---- signed in ------------------------------------------------------------------------------------
async function profile(redraw) {
  const u = account.user;
  const box = h("div.acct-profile");
  try { await account.me(); } catch (e) { if (e.status === 401) return h("div"); }
  const usage = account.state?.usage || { bytes: 0, quota: 1, files: 0 };

  const head = h("section.acct-hero.glass",
    h("div.acct-avatar.big", initials(u.name)),
    h("div.grow",
      h("div.acct-name-row", h("h1.h1", u.name), h("button.icon-btn", { title: "Change your name", "aria-label": "Change your name", html: icon("edit", 18), onclick: async () => {
        const v = await promptDialog("Your name", { value: u.name, ok: "Save", lux: true, validate: (x) => (x.trim() ? "" : "Enter a name.") });
        if (v) { await account.rename(v.trim()); redraw(); }
      } })),
      h("p.muted", u.email),
      h("p.small.faint", `Member since ${new Date(u.created * 1000).toLocaleDateString(undefined, { month: "long", year: "numeric" })} · end-to-end encrypted${account.user.google ? " · signs in with Google" : ""}`)),
    h("button.btn.ghost.small", { html: `${icon("logout", 16)} Log out`, onclick: () => logOutDialog() }));

  // sync
  const status = h("p.acct-sync-line"), bar = h("div.acct-progress", h("i")), detail = h("p.small.faint");
  const paint = () => {
    const s = account.status;
    status.className = `acct-sync-line ${s.kind}`;
    status.innerHTML = `<span class="dot"></span>${syncLine().replace(/</g, "&lt;")}`;
    bar.hidden = s.kind !== "syncing" || !s.total;
    if (!bar.hidden) bar.firstChild.style.width = `${Math.round(((s.done || 0) / s.total) * 100)}%`;
    const bits = [];
    if (s.kind === "ok") { if (s.up) bits.push(`${s.up} book${s.up === 1 ? "" : "s"} uploaded`); if (s.down) bits.push(`${s.down} brought here`); if (s.remoteOnly) bits.push(`${s.remoteOnly} still only on other devices`); }
    detail.textContent = bits.join(" · ");
  };
  paint();
  const used = Math.min(1, usage.bytes / usage.quota);
  const syncCard = h("section.group.glass",
    h("h2", { html: `${icon("sync")} Sync` }),
    status, bar, detail,
    h("div.acct-usage", h("div.acct-usage-bar", h("i", { style: { width: `${Math.max(used * 100, usage.bytes ? 1.5 : 0)}%` } })),
      h("p.small.muted", `${mb(usage.bytes)} of ${mb(usage.quota)} used · ${usage.files} book${usage.files === 1 ? "" : "s"} stored, encrypted`)),
    h("div.acct-actions.left",
      h("button.btn.primary.small", { html: `${icon("sync", 16)} Sync now`, onclick: async () => { try { await account.syncNow(); toast("Your library is up to date."); } catch (e) { toast(e.message); } redraw(); } }),
      h("span.small.faint", "Aura syncs when you open it, after changes, and when you leave a book.")));

  // devices
  const list = h("ul.acct-devices");
  const drawDevices = (sessions) => {
    clear(list);
    for (const s of sessions) list.append(h("li",
      h("span.acct-dev-ic", { html: icon(/Android|iPhone|iOS/.test(s.device) ? "phone" : "devices", 20) }),
      h("div.grow", h("b", s.device), h("span.small.faint", s.current ? "This browser · active now" : `Last active ${fmt.ago(s.seen * 1000)} · signed in ${new Date(s.created * 1000).toLocaleDateString()}`)),
      s.current ? h("span.acct-badge", "This device") : h("button.btn.text.small", { text: "Sign out", onclick: async () => drawDevices(await account.revoke(s.id)) })));
    others.hidden = sessions.length < 2;
  };
  const others = h("button.btn.ghost.small", { text: "Sign out everywhere else", onclick: async () => { if (await confirmDialog("Sign out other devices?", "Every other browser logged into this account will be signed out. Their books stay on them.", "Sign out", true, true)) drawDevices(await account.revoke()); } });
  const devCard = h("section.group.glass", h("h2", { html: `${icon("devices")} Devices` }), list, h("div.acct-actions.left", others));
  account.sessions().then(drawDevices).catch(() => list.append(h("li.small.faint", "Couldn't load your devices.")));

  // security
  const secCard = h("section.group.glass", h("h2", { html: `${icon("shield")} Security` }),
    h("p.small.muted", "Your password never leaves this device. It's turned into two keys here: one proves it's you, the other unlocks the key that encrypts your library. The server stores only scrambled data and a hash."),
    h("div.acct-actions.left",
      h("button.btn.ghost.small", { html: `${icon("key", 16)} Change password`, onclick: () => changePasswordDialog() }),
      account.user.google
        ? h("button.btn.ghost.small", { html: `${GOOGLE_G} Turn off Google sign-in`, title: "You'll log in with your email and password instead", onclick: async () => { if (await confirmDialog("Turn off Google sign-in?", "You'll log in with your email and Aura password instead. You can connect Google again any time.", "Turn off", false, true)) { await account.googleUnlink(); toast("Google sign-in is off."); redraw(); } } })
        : account.googleClientId ? h("button.btn.ghost.small", { html: `${GOOGLE_G} Connect Google`, onclick: () => connectGoogleDialog(redraw) }) : null,
      h("button.btn.ghost.small", { html: `${icon("lock", 16)} Show recovery code`, onclick: async () => {
        const p = await askPassword("Show your recovery code", "Enter your password to see your recovery code.");
        if (!p) return;
        try { await recoveryDialog(await account.showRecovery(p)); } catch (e) { toast(e instanceof WrongPassword ? "That password isn't right." : e.message); }
      } })));

  const danger = h("section.group.glass.acct-danger", h("h2", { html: `${icon("trash")} Delete account` }),
    h("p.small.muted", "Removes your account and everything stored with it from the server: your encrypted library and book files. Books in this browser stay unless you choose to remove them too."),
    h("div.acct-actions.left", h("button.btn.danger.small", { text: "Delete my account…", onclick: () => deleteDialog() })));

  // Refresh the figures only when a sync actually moved books; an idle sync just updates the status line.
  const offs = [bus.on("account-status", () => { if (!box.isConnected) return offs.forEach((o) => o()); paint(); const st = account.status; if (st.kind === "ok" && (st.up || st.down)) redraw(); })];
  box.append(head, h("div.acct-grid", syncCard, devCard, secCard, danger));
  return box;
}

function connectGoogleDialog(redraw) {
  const gbox = h("div.acct-google");
  dialog({ lux: true, title: "Connect your Google account", body: h("div", h("p.dlg-body", "Then you can sign in with Google on any device. Your library stays locked with your Aura password, so you'll still enter it once on each new device."), gbox), actions: [{ label: "Cancel" }] });
  googleButton(gbox, "continue_with", async (cred) => {
    try { const r = await account.googleLink(cred); closeTop(); toast(`Connected ${r.googleEmail}. You can sign in with Google now.`); redraw(); }
    catch (e) { toast(e.message); }
  });
}

async function logOutDialog() {
  const n = store.library.length;
  const choice = await dialog({ lux: true, title: "Log out of Aura?", body: `Your library stays safe in your account. You can keep ${n === 1 ? "the book" : `the ${n} books`} in this browser to read without an account, or remove ${n === 1 ? "it" : "them"} — useful on a shared computer.`,
    actions: [{ label: "Cancel", value: false }, { label: "Log out and remove from this browser", value: "wipe", danger: true }, { label: "Log out", value: "keep", primary: true }] });
  if (!choice) return;
  if (account.running) await account.running.catch(() => {});
  await account.logOut({ wipe: choice === "wipe" });
  toast(choice === "wipe" ? "Logged out. This browser is clear." : "Logged out. Your books are still here.");
  location.hash = "#/account/login";
}

function changePasswordDialog() {
  return new Promise((resolve) => {
    const cur = h("input.field", { type: "password", autocomplete: "current-password", placeholder: "Current password", "aria-label": "Current password" });
    const next = h("input.field", { type: "password", autocomplete: "new-password", placeholder: "New password (at least 10 characters)", "aria-label": "New password", style: { marginTop: "8px" } });
    const meter = h("div.acct-meter", h("i"), h("i"), h("i"), h("i")), word = h("span.acct-meter-word");
    next.addEventListener("input", () => { const s = strength(next.value, account.user.email); meter.dataset.score = next.value ? s.score : ""; word.textContent = s.label; });
    const err = h("p.field-error");
    dialog({ lux: true, title: "Change your password", body: h("div", h("p.dlg-body", "Your library is locked again with the new password. Other devices are signed out and will need it."), cur, next, h("div.acct-meter-row", meter, word), err),
      actions: [{ label: "Cancel" }, { label: "Change password", primary: true, onClick: async () => {
        if (next.value.length < 10 || strength(next.value, account.user.email).score < 2) { err.textContent = "Choose a longer, harder-to-guess password."; return false; }
        err.textContent = "Changing…";
        try { await account.changePassword(cur.value, next.value); toast("Password changed. Other devices were signed out."); }
        catch (e) { err.textContent = e instanceof WrongPassword || e.status === 403 ? "Your current password isn't right." : e.message; return false; }
      } }] }).then(resolve);
  });
}

function deleteDialog() {
  const pw = h("input.field", { type: "password", autocomplete: "current-password", placeholder: "Your password", "aria-label": "Your password" });
  const wipe = h("input", { type: "checkbox" });
  const err = h("p.field-error");
  return dialog({ lux: true, title: "Delete your account?", body: h("div", h("p.dlg-body", `This permanently deletes ${account.user.email} and your encrypted library from the server. It can't be undone.`), pw,
    h("label.acct-check", wipe, h("span", "Also remove my books from this browser")), err),
    actions: [{ label: "Cancel" }, { label: "Delete account", danger: true, onClick: async () => {
      if (!pw.value) { err.textContent = "Enter your password."; return false; }
      try { await account.deleteAccount(pw.value, { wipe: wipe.checked }); toast("Your account is deleted."); location.hash = "#/home"; }
      catch (e) { err.textContent = e instanceof WrongPassword ? "That password isn't right." : e.message; return false; }
    } }] });
}

// ---- the chip in the side rail -------------------------------------------------------------------
export function accountChip() {
  const el = h("a.acct-chip", { href: "#/account" });
  const paint = () => {
    clear(el);
    if (account.signedIn()) {
      const s = account.status.kind;
      el.title = `${account.user.email} · ${syncLine()}`;
      el.append(h("span.acct-avatar", initials(account.user.name)), h("span.acct-chip-text", h("b", account.user.name), h("span", { class: `acct-chip-sync ${s}` }, syncLine())));
    } else {
      el.title = "Log in or create an account to sync your library";
      el.append(h("span.acct-avatar.out", { html: icon("person", 18) }), h("span.acct-chip-text", h("b", "Log in or sign up"), h("span", "Sync your library everywhere")));
    }
  };
  paint();
  bus.on("account", paint); bus.on("account-status", paint);
  setInterval(paint, 60000);
  return el;
}
