// Study groups: shelves and drawers shared with a class, a reading circle or a team.
// No server and no accounts — the group lives in a folder you share (Google Drive, OneDrive,
// Dropbox, a network drive…), encrypted end to end. The folder layout and wire formats match the
// Android app, so phones and browsers can be in the same group:
//   manifest.aura (owner-signed) · journal-<member>.aura (each member's signed changes)
//   request-<member>.aura (join requests) · doc-<id>.bin (encrypted documents)
import { GroupCrypto, Roles, b64, unb64, newId, newKey, sha256Hex } from "../core/group.js";
import { store, bus, MAX_DRAWERS } from "../data/store.js";
import { db } from "../data/db.js";
import { h, clear, icon, iconBtn, toast, dialog, confirmDialog, promptDialog, menu, fmt, esc } from "./dom.js";
import { coverEl } from "./home.js";

const MANIFEST = "manifest.aura";
const enc = new TextEncoder(), dec = new TextDecoder();
export const foldersSupported = () => typeof window.showDirectoryPicker === "function";

// ---- local state: your identity and the groups you're in ------------------------------------
let local = null, me = null;
const live = new Map(); // groupId → { manifest, view, myRole, requests, syncing }

async function loadLocal() {
  if (local) return local;
  local = (await db.get("kv", "groups")) || { memberId: "", name: "", identity: null, groups: [] };
  return local;
}
const saveLocal = () => db.put("kv", "groups", local);
const myName = () => local?.name || store.settings.name || "A reader";

async function identity(name) {
  await loadLocal();
  if (!local.identity) {
    const id = await GroupCrypto.newIdentity();
    local.identity = await GroupCrypto.exportIdentity(id);
    local.memberId = id.id;
  }
  if (name) local.name = name.trim().slice(0, 40);
  await saveLocal();
  me ??= await GroupCrypto.importIdentity(local.identity);
  return me;
}
const config = (gid) => local.groups.find((g) => g.groupId === gid) ?? (() => { throw new Error("You're not in that group."); })();
async function update(cfg) { local.groups = local.groups.map((g) => (g.groupId === cfg.groupId ? cfg : g)); await saveLocal(); }

// ---- the shared folder ----------------------------------------------------------------------
const dirKey = (gid) => `groupDir:${gid}`;
async function folder(gid, interactive = false) {
  const dir = await db.get("kv", dirKey(gid));
  if (!dir) throw new Error("This browser lost track of the group's folder. Choose it again.");
  const opts = { mode: "readwrite" };
  let p = await dir.queryPermission?.(opts) ?? "granted";
  if (p !== "granted" && interactive) p = await dir.requestPermission(opts);
  if (p !== "granted") { const e = new Error("Aura needs your OK to open the group's folder again."); e.needsPermission = true; throw e; }
  return dir;
}
async function list(dir) { const out = []; for await (const [name, handle] of dir.entries()) if (handle.kind === "file") out.push(name); return out; }
async function read(dir, name) { try { return new Uint8Array(await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer()); } catch { return null; } }
async function write(dir, name, bytes) { const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(bytes); await w.close(); }
async function remove(dir, name) { try { await dir.removeEntry(name); } catch { /* already gone */ } }
const readJson = async (dir, name) => { const b = await read(dir, name); try { return b ? JSON.parse(dec.decode(b)) : null; } catch { return null; } };

async function manifestOf(cfg, dir) {
  const b = await read(dir, MANIFEST);
  return b ? GroupCrypto.openManifest(b, cfg.ownerSignKey) : null;
}
async function journals(dir) {
  const out = [];
  for (const n of await list(dir)) if (n.startsWith("journal-")) { const j = await readJson(dir, n); if (j?.entries) out.push(j); }
  return out;
}

// ---- refresh what the UI shows --------------------------------------------------------------
async function refresh(gid, known, knownView) {
  const cfg = config(gid);
  let m = known, view = knownView, requests = [];
  try {
    const dir = await folder(gid);
    m ??= await manifestOf(cfg, dir);
    if (m) {
      const mine = GroupCrypto.member(m, local.memberId);
      if (!view && mine) view = await GroupCrypto.view(m, await journals(dir), await GroupCrypto.shelfKeys(m, me));
      if (m.ownerId === local.memberId) {
        for (const n of await list(dir)) if (n.startsWith("request-")) {
          const r = await readJson(dir, n);
          if (r && !GroupCrypto.member(m, r.memberId)) requests.push({ req: r, invite: m.invites.find((i) => i.id === r.inviteId) ?? null });
        }
      }
    }
  } catch (e) { live.set(gid, { ...(live.get(gid) || {}), needsPermission: !!e.needsPermission }); }
  const myRole = m ? GroupCrypto.member(m, local.memberId)?.role ?? null : null;
  live.set(gid, { ...(live.get(gid) || {}), manifest: m ?? live.get(gid)?.manifest ?? null, view: view ?? live.get(gid)?.view ?? null, myRole, requests, needsPermission: m ? false : live.get(gid)?.needsPermission });
  bus.emit("groups");
}

// ---- operations -----------------------------------------------------------------------------
export const groups = {
  async create(name, yourName) {
    const dir = await window.showDirectoryPicker({ id: "aura-group", mode: "readwrite" });
    if (await read(dir, MANIFEST)) throw new Error("That folder already holds a study group. Choose an empty folder, or join the group instead.");
    const meNow = await identity(yourName);
    const m = await GroupCrypto.create(name.trim().slice(0, 40), meNow, myName(), Date.now());
    await write(dir, MANIFEST, await GroupCrypto.signManifest(m, meNow.sign.privateKey));
    const cfg = { groupId: m.groupId, name: m.name, folderName: dir.name, ownerSignKey: meNow.signPublic, owner: true, inviteSecrets: {}, imported: {}, lastSync: 0, error: null };
    await db.put("kv", dirKey(m.groupId), dir);
    local.groups = [...local.groups.filter((g) => g.groupId !== cfg.groupId), cfg]; await saveLocal();
    await refresh(cfg.groupId);
    return cfg;
  },

  async invite(gid, role, scopes) {
    await loadLocal();
    const cfg = config(gid), dir = await folder(gid, true), meNow = await identity();
    const m = await manifestOf(cfg, dir) ?? (() => { throw new Error("The group's folder can't be read right now."); })();
    if (m.ownerId !== meNow.id) throw new Error("Only the owner can invite.");
    const inv = { id: newId(), role, scopes: scopes ?? null, created: Date.now(), note: "" };
    const secret = newKey();
    const next = { ...m, invites: [...m.invites, inv], version: m.version + 1 };
    await write(dir, MANIFEST, await GroupCrypto.signManifest(next, meNow.sign.privateKey));
    await update({ ...cfg, inviteSecrets: { ...cfg.inviteSecrets, [inv.id]: b64(secret) } });
    await refresh(gid, next);
    return GroupCrypto.inviteCode(next, inv, secret, meNow.signPublic);
  },

  async join(code, yourName) {
    const inv = GroupCrypto.parseInvite(code);
    if (!inv) throw new Error("That isn't an Aura study-group invite.");
    const dir = await window.showDirectoryPicker({ id: "aura-group", mode: "readwrite" });
    const bytes = await read(dir, MANIFEST);
    if (!bytes) throw new Error("That folder doesn't hold a study group. Choose the folder the owner shared with you.");
    const m = await GroupCrypto.openManifest(bytes, inv.ownerSignKey);
    if (!m) throw new Error("This folder's group isn't signed by the person who invited you.");
    if (m.groupId !== inv.groupId) throw new Error(`This folder holds a different group (“${m.name}”).`);
    const meNow = await identity(yourName);
    const req = await GroupCrypto.request(inv, meNow, myName(), Date.now());
    await write(dir, `request-${meNow.id}.aura`, enc.encode(JSON.stringify(req)));
    const cfg = { groupId: m.groupId, name: m.name, folderName: dir.name, ownerSignKey: inv.ownerSignKey, owner: false, inviteSecrets: {}, imported: {}, lastSync: 0, error: null };
    await db.put("kv", dirKey(m.groupId), dir);
    local.groups = [...local.groups.filter((g) => g.groupId !== cfg.groupId), cfg]; await saveLocal();
    await refresh(cfg.groupId, m);
    return cfg;
  },

  async answer(gid, memberId, admit) {
    await loadLocal();
    const cfg = config(gid), dir = await folder(gid, true), meNow = await identity();
    const m = await manifestOf(cfg, dir) ?? (() => { throw new Error("The group's folder can't be read right now."); })();
    const name = `request-${memberId}.aura`;
    if (admit) {
      const req = await readJson(dir, name); if (!req) throw new Error("That request has gone.");
      const inv = m.invites.find((i) => i.id === req.inviteId); if (!inv) throw new Error("That invite was withdrawn.");
      const s = cfg.inviteSecrets[inv.id]; if (!s) throw new Error("That invite wasn't made in this browser.");
      if (!(await GroupCrypto.checkRequest(req, unb64(s)))) throw new Error("That request wasn't made with your invite.");
      const next = await GroupCrypto.admit(m, req, inv, await GroupCrypto.shelfKeys(m, meNow), Date.now());
      await write(dir, MANIFEST, await GroupCrypto.signManifest(next, meNow.sign.privateKey));
    }
    await remove(dir, name);
    await refresh(gid);
  },

  async ownerEdit(gid, f) {
    await loadLocal();
    const cfg = config(gid), dir = await folder(gid, true), meNow = await identity();
    const m = await manifestOf(cfg, dir) ?? (() => { throw new Error("The group's folder can't be read right now."); })();
    if (m.ownerId !== meNow.id) throw new Error("Only the owner can change this.");
    const next = await f(m, meNow);
    await write(dir, MANIFEST, await GroupCrypto.signManifest(next, meNow.sign.privateKey));
    await refresh(gid, next);
  },
  setRole(gid, memberId, role, scopes) { return this.ownerEdit(gid, async (m, mm) => GroupCrypto.change(m, memberId, role, scopes, await GroupCrypto.shelfKeys(m, mm))); },
  removeMember(gid, memberId) { return this.ownerEdit(gid, (m) => GroupCrypto.remove(m, memberId)); },
  addShelf(gid, name, drawer) { return this.ownerEdit(gid, (m) => GroupCrypto.addShelf(m, name, drawer)); },

  async leave(gid) {
    await loadLocal();
    local.groups = local.groups.filter((g) => g.groupId !== gid); await saveLocal();
    await db.del("kv", dirKey(gid)); live.delete(gid); bus.emit("groups");
  },

  async mine(gid) {
    await loadLocal();
    const cfg = config(gid), dir = await folder(gid, true), meNow = await identity();
    const m = await manifestOf(cfg, dir) ?? (() => { throw new Error("The group's folder can't be read right now."); })();
    const mem = GroupCrypto.member(m, meNow.id); if (!mem) throw new Error("You haven't been let in yet.");
    return { cfg, dir, meNow, m, mem };
  },
  async append(dir, meNow, shelf, keys, op) {
    const name = `journal-${meNow.id}.aura`;
    const old = (await readJson(dir, name))?.entries ?? [];
    const seq = old.reduce((s, e) => Math.max(s, e.seq), 0) + 1;
    const entries = [...old, await GroupCrypto.sealOp(op, shelf, keys, seq)];
    await write(dir, name, enc.encode(JSON.stringify(await GroupCrypto.signJournal(meNow.id, entries, meNow.sign.privateKey))));
  },
  op: (kind, fields) => ({ kind, at: Date.now(), docId: "", title: "", author: "", fileName: "", format: "", sha256: "", size: 0, text: "", quote: "", ...fields }),

  async share(gid, shelfId, entry) {
    const { cfg, dir, meNow, m, mem } = await this.mine(gid);
    if (!Roles[mem.role].canAdd) throw new Error(`As a ${Roles[mem.role].label} you can read but not add documents.`);
    if (!GroupCrypto.canRead(m, mem, shelfId)) throw new Error("You don't have access to that shelf.");
    const keys = (await GroupCrypto.shelfKeys(m, meNow))[shelfId]; if (!keys?.length) throw new Error("You don't have that shelf's key.");
    const blob = await store.getFile(entry.id); if (!blob) throw new Error("That book's file isn't in this browser.");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const docId = newId();
    await write(dir, `doc-${docId}.bin`, await GroupCrypto.sealDoc(bytes, docId, keys[keys.length - 1]));
    await this.append(dir, meNow, shelfId, keys, this.op("ADD", { docId, title: entry.title, author: entry.author || "", fileName: entry.fileName || entry.title, format: entry.format, sha256: await sha256Hex(bytes), size: bytes.length }));
    await update({ ...config(gid), imported: { ...config(gid).imported, [docId]: entry.id } });
    await refresh(gid, m);
  },
  async unshare(gid, shelfId, docId) {
    const { dir, meNow, m, mem } = await this.mine(gid);
    if (!Roles[mem.role].canRemove) throw new Error(`As a ${Roles[mem.role].label} you can't remove documents.`);
    const keys = (await GroupCrypto.shelfKeys(m, meNow))[shelfId]; if (!keys?.length) throw new Error("You don't have that shelf's key.");
    await this.append(dir, meNow, shelfId, keys, this.op("REMOVE", { docId }));
    await remove(dir, `doc-${docId}.bin`);
    await refresh(gid, m);
  },
  async note(gid, shelfId, docId, text, quote = "") {
    const { dir, meNow, m, mem } = await this.mine(gid);
    if (!Roles[mem.role].canNote) throw new Error("Guests can read but not post.");
    const keys = (await GroupCrypto.shelfKeys(m, meNow))[shelfId]; if (!keys?.length) throw new Error("You don't have that shelf's key.");
    await this.append(dir, meNow, shelfId, keys, this.op("NOTE", { docId, text: text.trim().slice(0, 2000), quote: quote.slice(0, 400) }));
    await refresh(gid, m);
  },

  /** Brings shared documents you may read into your library and lets go of ones the group removed. */
  async sync(gid, interactive = false) {
    await loadLocal();
    const cfg = config(gid);
    live.set(gid, { ...(live.get(gid) || {}), syncing: true }); bus.emit("groups");
    try {
      const dir = await folder(gid, interactive), meNow = await identity();
      const m = await manifestOf(cfg, dir); if (!m) throw new Error("The group's folder can't be read right now.");
      const myKeys = await GroupCrypto.shelfKeys(m, meNow);
      const view = GroupCrypto.member(m, meNow.id) ? await GroupCrypto.view(m, await journals(dir), myKeys) : { docs: [], notes: [], rejected: 0, unreadable: 0 };
      let imported = { ...cfg.imported };
      for (const d of view.docs) {
        if (imported[d.id] && store.entry(imported[d.id])) continue;
        const key = myKeys[d.shelf]?.[d.keyVersion]; if (!key) continue;
        const sealed = await read(dir, `doc-${d.id}.bin`); if (!sealed) continue;
        let bytes; try { bytes = await GroupCrypto.openDoc(sealed, d.id, key); } catch { continue; }
        try {
          const r = await store.importBytes(bytes, d.fileName || d.title, { groupId: m.groupId });
          imported[d.id] = r.entry.id;
          await placeShared(m, d.shelf, r.entry.id);
        } catch (e) { console.warn("Couldn't open a shared document", d.title, e); }
      }
      const liveIds = new Set(view.docs.map((d) => d.id));
      for (const [docId, entryId] of Object.entries(imported)) if (!liveIds.has(docId)) { if (store.entry(entryId)?.groupId === gid) await store.removeBook(entryId); delete imported[docId]; }
      await update({ ...config(gid), imported, lastSync: Date.now(), error: null, name: m.name });
      await refresh(gid, m, view);
    } catch (e) {
      await update({ ...config(gid), error: e.needsPermission ? null : e.message || String(e) });
      live.set(gid, { ...(live.get(gid) || {}), needsPermission: !!e.needsPermission });
      throw e;
    } finally { live.set(gid, { ...(live.get(gid) || {}), syncing: false }); bus.emit("groups"); }
  },
  async syncAll(interactive = false) {
    await loadLocal(); if (local.groups.length) await identity();
    for (const g of local.groups) { try { await this.sync(g.groupId, interactive); } catch { /* shown on the card */ } }
  },
};

/** A shared document stands on the group's bookcase (or lies in its drawer) in your room. */
async function placeShared(m, shelfId, entryId) {
  const shelf = m.shelves.find((s) => s.id === shelfId); if (!shelf) return;
  const label = `${m.name} · ${shelf.name}`.slice(0, 40);
  if (shelf.drawer) {
    store.updateRoom((r) => (r.drawers.includes(label) || r.drawers.length >= MAX_DRAWERS ? r : { ...r, drawers: [...r.drawers, label] }));
    await store.updateEntry(entryId, { drawer: label, groupId: m.groupId });
  } else {
    store.addShelf(label);
    await store.updateEntry(entryId, (e) => ({ collections: [label, ...e.collections.filter((c) => c !== label)], drawer: null, groupId: m.groupId }));
  }
}

/** Called on start: quietly brings each group up to date if the browser still has the folder's OK. */
export async function autoSyncGroups() { try { await groups.syncAll(false); } catch { /* silent */ } }

// ---- UI -------------------------------------------------------------------------------------
const roleText = (r) => `${Roles[r].label} — ${Roles[r].summary.charAt(0).toLowerCase()}${Roles[r].summary.slice(1)}`;
const initial = (n) => (n || "?").trim().charAt(0).toUpperCase();
const tryToast = async (fn, ok) => { try { const r = await fn(); if (ok) toast(typeof ok === "function" ? ok(r) : ok); return r; } catch (e) { if (e?.name === "AbortError") return; toast(e?.message || "That didn't work."); } };

function roleSelect(cur) {
  return h("div.seg.wrap", Object.keys(Roles).filter((r) => r !== "OWNER").map((r) => h("button", { type: "button", "aria-pressed": String(cur.value === r), text: Roles[r].label, onclick: (e) => { cur.value = r; for (const b of e.target.parentNode.children) b.setAttribute("aria-pressed", String(b === e.target)); } })));
}
function scopePicker(m, chosen) {
  const all = h("label.check", h("input", { type: "checkbox", checked: chosen.value == null, onchange: (e) => { chosen.value = e.target.checked ? null : []; draw(); } }), h("span", "All shelves (including ones added later)"));
  const box = h("div.scope-list");
  const draw = () => { clear(box); if (chosen.value == null) return; for (const s of m.shelves) box.append(h("label.check", h("input", { type: "checkbox", checked: chosen.value.includes(s.id), onchange: (e) => { chosen.value = e.target.checked ? [...chosen.value, s.id] : chosen.value.filter((x) => x !== s.id); } }), h("span", { html: `${icon(s.drawer ? "cabinet" : "shelves", 16)} ${esc(s.name)}` }))); };
  draw();
  return h("div", all, box);
}

async function createDialog() {
  const name = h("input.field", { placeholder: "Physics 101", "aria-label": "Group name", autofocus: true });
  const you = h("input.field", { placeholder: "Your name", value: myName() === "A reader" ? "" : myName(), "aria-label": "Your name" });
  await dialog({
    title: "Create a study group",
    body: h("div.form", h("label.field-label", "Group name"), name, h("label.field-label", "Your name"), you,
      h("p.small.muted", "Next, choose a folder in Google Drive, OneDrive or Dropbox (synced to this computer) to keep the group in, and share that folder with the people you'll invite. Everything in it is encrypted in this browser.")),
    actions: [{ label: "Cancel" }, { label: "Choose folder…", primary: true, onClick: async () => {
      if (!name.value.trim()) { name.focus(); return false; }
      const cfg = await tryToast(() => groups.create(name.value, you.value || myName()));
      if (!cfg) return false;
      location.hash = `#/groups/${cfg.groupId}`;
    } }],
  });
}
async function joinDialog() {
  const code = h("textarea.field", { rows: 4, placeholder: "aura-group:…", "aria-label": "Invite code", autofocus: true });
  const you = h("input.field", { placeholder: "Your name", value: myName() === "A reader" ? "" : myName(), "aria-label": "Your name" });
  await dialog({
    title: "Join a study group",
    body: h("div.form", h("label.field-label", "Invite code"), code, h("label.field-label", "Your name"), you, h("p.small.muted", "Paste the invite you were sent, then choose the folder the owner shared with you.")),
    actions: [{ label: "Cancel" }, { label: "Choose folder…", primary: true, onClick: async () => {
      if (!GroupCrypto.parseInvite(code.value)) { toast("That isn't an Aura study-group invite."); return false; }
      const cfg = await tryToast(() => groups.join(code.value, you.value || myName()), (c) => `Asked to join “${c.name}”. You're in as soon as the owner lets you in.`);
      if (!cfg) return false;
      location.hash = `#/groups/${cfg.groupId}`;
    } }],
  });
}

async function inviteDialog(gid, m) {
  const role = { value: "READER" }, scopes = { value: null };
  const out = h("div");
  await dialog({
    title: `Invite to “${m.name}”`,
    body: h("div.form", h("label.field-label", "Role"), roleSelect(role), h("label.field-label", "Can see"), scopePicker(m, scopes), out),
    actions: [{ label: "Close" }, { label: "Make invite", primary: true, onClick: async () => {
      const code = await tryToast(() => groups.invite(gid, role.value, scopes.value));
      if (!code) return false;
      clear(out).append(h("h3.h3", { style: { marginTop: "14px" } }, "Invite ready"),
        h("p.small.muted", "Send this code, and share the group's folder with them in your cloud app (they need to be able to add files to it). They'll be able to ask to join; you let them in from here."),
        h("div.code-box", code),
        h("div.row-actions", h("button.btn.ghost.small", { html: `${icon("copy", 16)} Copy`, onclick: () => navigator.clipboard.writeText(code).then(() => toast("Copied.")) }),
          navigator.share ? h("button.btn.ghost.small", { html: `${icon("share", 16)} Send…`, onclick: () => navigator.share({ title: "Aura study group", text: `Join my study group “${m.name}” in Aura. Open Aura → Study groups → Join with invite, and paste:\n\n${code}` }).catch(() => {}) }) : null));
      return false;
    } }],
  });
}

async function memberDialog(gid, m, mem) {
  const role = { value: mem.role }, scopes = { value: mem.scopes ?? null };
  await dialog({
    title: `Change ${mem.name}'s role`,
    body: h("div.form", roleSelect(role), h("p.small.muted", { style: { marginTop: "6px" } }, Object.keys(Roles).filter((r) => r !== "OWNER").map((r) => h("span", { style: { display: "block" } }, roleText(r)))),
      h("label.field-label", `What ${mem.name} can see`), scopePicker(m, scopes), h("p.small.faint", "Shelves you untick get new keys, so nothing added there later reaches them.")),
    actions: [
      { label: "Remove from group", danger: true, onClick: async () => { if (await confirmDialog(`Remove ${mem.name}?`, "They keep what they already downloaded, but the shelves they could read get new keys, so nothing new reaches them.", "Remove", true)) await tryToast(() => groups.removeMember(gid, mem.id), `Removed ${mem.name}.`); } },
      { label: "Cancel" },
      { label: "Save", primary: true, onClick: () => tryToast(() => groups.setRole(gid, mem.id, role.value, scopes.value), "Saved.") },
    ],
  });
}

async function shareDialog(gid, m, mem, shelfId) {
  const books = store.visibleLibrary().filter((e) => e.groupId !== gid).sort((a, b) => (b.lastOpened || b.addedAt) - (a.lastOpened || a.addedAt));
  const readable = m.shelves.filter((s) => GroupCrypto.canRead(m, mem, s.id));
  const target = { value: shelfId || readable[0]?.id };
  const q = h("input.field", { placeholder: "Search your library", "aria-label": "Search your library" });
  const listEl = h("div.pick-list");
  let l;
  const draw = () => {
    clear(listEl);
    const t = q.value.trim().toLowerCase();
    const shown = books.filter((e) => !t || `${e.title} ${e.author}`.toLowerCase().includes(t)).slice(0, 60);
    if (!shown.length) listEl.append(h("p.muted.small", books.length ? "Nothing matches." : "Your library is empty — add a book first."));
    for (const e of shown) listEl.append(h("button.pick", { onclick: async () => {
      const ok = await tryToast(() => groups.share(gid, target.value, e).then(() => true), `Shared “${e.title}” with the group.`);
      if (ok) document.querySelector(".scrim.on .dlg-actions .btn")?.click();
    } }, coverEl(e, { badge: false }), h("span", h("b", e.title), h("small.muted", e.author || e.format))));
  };
  q.addEventListener("input", draw); draw();
  await dialog({
    title: "Share with the group",
    body: h("div.form", h("label.field-label", "Onto"), h("div.seg.wrap", readable.map((s) => h("button", { type: "button", "aria-pressed": String(target.value === s.id), html: `${icon(s.drawer ? "cabinet" : "shelves", 15)} ${esc(s.name)}`, onclick: (ev) => { target.value = s.id; for (const b of ev.currentTarget.parentNode.children) b.setAttribute("aria-pressed", String(b === ev.currentTarget)); } }))),
      q, listEl, h("p.small.faint", "Share only what you have the right to share.")),
    actions: [{ label: "Close" }],
  });
}

async function discussion(gid, m, mem, doc) {
  const st = live.get(gid);
  const notes = (st?.view?.notes || []).filter((n) => n.docId === doc.id).sort((a, b) => a.at - b.at);
  const thread = h("div.thread", notes.length ? notes.map((n) => h("div.msg", h("div.who", `${n.by} · ${fmt.ago(n.at)}`), n.quote ? h("q", n.quote) : null, h("div", n.text))) : h("p.muted", "No notes yet."));
  const canNote = Roles[mem.role].canNote;
  const quote = h("input.field", { placeholder: "A line from the text (optional)", "aria-label": "Quote" });
  const text = h("textarea.field", { rows: 3, placeholder: "Add a note for the group", "aria-label": "Add a note for the group" });
  await dialog({
    title: `Discussion · ${doc.title}`,
    body: h("div.form", thread, canNote ? h("div", { style: { marginTop: "12px" } }, quote, text) : h("p.small.muted", "As a guest you can read the discussion.")),
    actions: canNote ? [{ label: "Close" }, { label: "Post", primary: true, onClick: async () => { if (!text.value.trim()) return false; await tryToast(() => groups.note(gid, doc.shelf, doc.id, text.value, quote.value), "Posted."); } }] : [{ label: "Close" }],
  });
}

function intro() {
  return h("div.glass.card-pad",
    h("p", "Share shelves and drawers with a class, a reading circle or a team — each person sees and does only what their role allows:"),
    h("ul.roles", Object.keys(Roles).map((r) => h("li", h("b", Roles[r].label), ` — ${Roles[r].summary}`))),
    h("p.small.muted", "No server, no accounts: the group lives in a cloud folder you share, encrypted end to end. Keys decide who can read which shelf; signatures decide whose changes count. Groups made here work with Aura for Android, too."));
}

export async function renderGroups(page, gid) {
  page.classList.add("groups-page");
  await loadLocal();
  if (local.groups.length) await identity();
  let alive = true;
  const draw = () => { if (alive) (gid ? drawGroup : drawList)(); };

  function drawList() {
    clear(page);
    page.append(h("div.page-head", h("h1.h1", "Study groups"),
      h("div.row-actions", local.groups.length ? h("button.btn.ghost.small", { html: `${icon("sync", 16)} Sync all`, onclick: () => groups.syncAll(true) }) : null)));
    if (!foldersSupported()) {
      page.append(intro(), h("div.glass.card-pad.warn", h("p", h("b", "This browser can't open folders.")), h("p.small.muted", "Study groups keep their files in a folder you share. Open Aura in Chrome or Edge on a computer to create or join a group.")));
      return;
    }
    page.append(intro(), h("div.row-actions", { style: { margin: "18px 0" } },
      h("button.btn.primary", { html: `${icon("add", 18)} Create a group`, onclick: createDialog }),
      h("button.btn.ghost", { html: `${icon("key", 18)} Join with invite`, onclick: joinDialog })));
    if (!local.groups.length) return;
    page.append(h("h2.h2", { style: { margin: "10px 0" } }, "Your groups"));
    const grid = h("div.group-grid");
    for (const g of local.groups) {
      const st = live.get(g.groupId) || {};
      const m = st.manifest;
      const status = st.syncing ? "Syncing…" : st.needsPermission ? "Needs your OK to open the folder" : g.error ? g.error : !m ? "Not synced yet" : !st.myRole ? "Waiting — the owner hasn't let you in yet" : `${Roles[st.myRole].label} · ${m.members.length} member${m.members.length === 1 ? "" : "s"}${g.lastSync ? ` · synced ${fmt.ago(g.lastSync)}` : ""}`;
      grid.append(h("a.group-card.glass", { href: `#/groups/${g.groupId}` },
        h("div.avatar", initial(g.name)), h("div", h("b", g.name), h("small.muted", status), h("small.faint", `Folder: ${g.folderName || "—"}`)),
        st.requests?.length ? h("span.badge", String(st.requests.length)) : null));
    }
    page.append(grid);
  }

  function drawGroup() {
    clear(page);
    let cfg; try { cfg = config(gid); } catch { location.hash = "#/groups"; return; }
    const st = live.get(gid) || {}, m = st.manifest;
    const mem = m ? GroupCrypto.member(m, local.memberId) : null;
    const role = mem ? Roles[mem.role] : null;
    page.append(h("a.back-link", { href: "#/groups", html: `${icon("back", 18)} All groups` }),
      h("div.page-head", h("div", h("h1.h1", cfg.name), h("p.muted", { style: { margin: "6px 0 0" } }, mem ? `You're ${role.label === "Owner" ? "the owner" : `a ${role.label.toLowerCase()}`} · folder “${cfg.folderName || "—"}”` : "")),
        h("div.row-actions", h("button.btn.ghost.small", { disabled: !!st.syncing, html: `${icon("sync", 16)} ${st.syncing ? "Syncing…" : "Sync now"}`, onclick: () => tryToast(() => groups.sync(gid, true), "Synced.") }))));
    if (cfg.lastSync) page.append(h("p.small.faint", `Synced ${fmt.ago(cfg.lastSync)}`));
    if (st.needsPermission) page.append(h("div.glass.card-pad.warn", h("p", "This browser needs your OK to open the group's folder again."), h("button.btn.primary.small", { text: "Open the folder", onclick: () => tryToast(() => groups.sync(gid, true), "Synced.") })));
    else if (cfg.error) page.append(h("div.glass.card-pad.warn", h("p", cfg.error)));
    if (!m) { if (!st.needsPermission && !cfg.error) page.append(h("p.muted", "The group's folder can't be read right now. Check your connection, then sync.")); return footer(cfg); }
    if (!mem) { page.append(h("div.glass.card-pad", h("h3.h3", "Waiting"), h("p.muted", "The owner hasn't let you in yet. Sync after they do."))); return footer(cfg); }
    const owner = mem.role === "OWNER";

    // join requests
    if (owner && st.requests?.length) {
      page.append(h("section.glass.card-pad", h("h2.h2", "Asking to join"), st.requests.map(({ req, invite }) => h("div.member", h("div.avatar", initial(req.name)),
        h("div.grow", h("b", req.name), h("small.muted", invite ? `Invite: ${Roles[invite.role].label}${invite.scopes ? ` · ${invite.scopes.length} shelf${invite.scopes.length === 1 ? "" : "s"}` : ""}` : "Invite withdrawn")),
        h("button.btn.text.small", { text: "Decline", onclick: () => tryToast(() => groups.answer(gid, req.memberId, false)) }),
        h("button.btn.primary.small", { text: "Let in", disabled: !invite, onclick: () => tryToast(() => groups.answer(gid, req.memberId, true), `${req.name} is in.`) })))));
    }

    // shelves & drawers
    const view = st.view || { docs: [], notes: [] };
    const shelvesSec = h("section.glass.card-pad", h("div.sec-head", h("h2.h2", "Shelves & drawers"),
      h("div.row-actions", role.canAdd ? h("button.btn.ghost.small", { html: `${icon("upload", 16)} Share from your library`, onclick: () => shareDialog(gid, m, mem) }) : null,
        owner ? h("button.btn.ghost.small", { html: `${icon("add", 16)} New`, onclick: (e) => menu(e.currentTarget, [
          { label: "New shared shelf", icon: "shelves", onClick: () => newShelf(false) },
          { label: "New shared drawer", icon: "cabinet", onClick: () => newShelf(true) }]) }) : null)));
    const newShelf = async (drawer) => {
      const n = await promptDialog(drawer ? "New shared drawer" : "New shared shelf", { hint: drawer ? "Handouts" : "Set texts", ok: "Add" });
      if (n?.trim()) tryToast(() => groups.addShelf(gid, n.trim(), drawer), "Added.");
    };
    for (const s of m.shelves) {
      const canRead = GroupCrypto.canRead(m, mem, s.id);
      const docs = view.docs.filter((d) => d.shelf === s.id).sort((a, b) => b.at - a.at);
      const box = h("div.g-shelf", h("h3.h3", { html: `${icon(s.drawer ? "cabinet" : "shelves", 18)} ${esc(s.name)}` }));
      if (!canRead) box.append(h("p.small.faint", "Not shared with you"));
      else if (!docs.length) box.append(h("p.small.faint", role.canAdd ? "Nothing here yet — share something from your library." : "Nothing here yet."));
      for (const d of docs) {
        const entryId = cfg.imported[d.id], entry = entryId ? store.entry(entryId) : null;
        const notes = view.notes.filter((n) => n.docId === d.id).length;
        box.append(h("div.g-doc", entry ? coverEl(entry, { badge: false }) : h("div.g-doc-icon", { html: icon(d.format === "PDF" ? "pdf" : "file", 22) }),
          h("div.grow", h("b", d.title), h("small.muted", `${d.author ? d.author + " · " : ""}${fmt.bytes(d.size)} · shared by ${d.addedBy} ${fmt.ago(d.at)}`)),
          entry ? h("button.btn.primary.small", { text: "Open", onclick: () => { location.hash = `#/read/${entry.id}`; } }) : h("button.btn.ghost.small", { text: "Get", title: `Sync to bring “${d.title}” into your library.`, onclick: () => tryToast(() => groups.sync(gid, true), "Synced.") }),
          iconBtn("chat", `Discussion${notes ? ` (${notes})` : ""}`, () => discussion(gid, m, mem, d), notes ? "has-count" : ""),
          role.canRemove ? iconBtn("trash", "Remove from the group", async () => { if (await confirmDialog(`Remove “${d.title}” from the group?`, "Everyone's copy that came from the group leaves their library at their next sync.", "Remove", true)) tryToast(() => groups.unshare(gid, s.id, d.id), `Removed “${d.title}”.`); }) : null));
      }
      shelvesSec.append(box);
    }
    page.append(shelvesSec);

    // members
    page.append(h("section.glass.card-pad", h("div.sec-head", h("h2.h2", "Members"), owner ? h("button.btn.ghost.small", { html: `${icon("add", 16)} Invite someone`, onclick: () => inviteDialog(gid, m) }) : null),
      m.members.map((x) => h("div.member", h("div.avatar", initial(x.name)),
        h("div.grow", h("b", x.name + (x.id === local.memberId ? " (you)" : "")), h("small.muted", `${Roles[x.role].label}${x.role !== "OWNER" && x.scopes ? ` · ${x.scopes.length} shelf${x.scopes.length === 1 ? "" : "s"}` : ""} · joined ${fmt.ago(x.joined)}`)),
        owner && x.role !== "OWNER" ? h("button.btn.text.small", { text: "Change", onclick: () => memberDialog(gid, m, x) }) : null))));

    if (view.rejected) page.append(h("p.small.faint", `${view.rejected} change${view.rejected === 1 ? " was" : "s were"} ignored: not signed by a member, or not allowed by their role.`));
    footer(cfg);
  }

  function footer(cfg) {
    page.append(h("div.row-actions", { style: { margin: "26px 0 40px" } }, h("button.btn.danger.small", { html: `${icon("trash", 16)} Leave this group`, onclick: async () => {
      const body = cfg.owner ? "You own this group, and only this browser holds the owner's key. Members keep what they already have and the folder stays where it is, but no one will be able to let people in, change roles or add shelves again. Documents shared with you stay in your library." : "You'll stop syncing it. The folder stays where it is, and documents shared with you stay in your library.";
      if (await confirmDialog(`Remove “${cfg.name}”?`, body, "Leave", true)) { await groups.leave(cfg.groupId); location.hash = "#/groups"; }
    } })));
  }

  const offs = [bus.on("groups", draw), bus.on("library", () => { if (gid) draw(); })];
  draw();
  // bring things up to date in the background
  (async () => { for (const g of gid ? [config(gid)] : local.groups) { await refresh(g.groupId).catch(() => {}); } })();
  return () => { alive = false; offs.forEach((f) => f()); };
}
