// Study groups in a shared folder, end-to-end encrypted, with no server or accounts.
// Roles are enforced by cryptography: you can only read a shelf if its key was wrapped for you,
// every change is signed by its author, and every device ignores changes the author's role
// (in the owner-signed member list) doesn't allow. Wire formats match the Android app:
// ECDSA P-256 (DER signatures), ECDH P-256 + HKDF-SHA256 key wrapping (ECIES), AES-256-GCM.

export const Roles = {
  OWNER: { label: "Owner", canAdd: true, canRemove: true, canNote: true, canManage: true, summary: "Everything, and decides who's in and what they may do" },
  EDITOR: { label: "Editor", canAdd: true, canRemove: true, canNote: true, canManage: false, summary: "Adds and removes documents, writes notes for the group" },
  READER: { label: "Reader", canAdd: false, canRemove: false, canNote: true, canManage: false, summary: "Reads everything shared with them and joins the discussion" },
  GUEST: { label: "Guest", canAdd: false, canRemove: false, canNote: false, canManage: false, summary: "Reads only the shelves you choose; can't post" },
};

const enc = new TextEncoder(), dec = new TextDecoder();
export const b64 = (b) => { let s = ""; const u = new Uint8Array(b); for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); };
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (b) => b64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s) => unb64(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
export const newId = () => b64url(rand(9));
export const newKey = () => rand(32);
const concat = (...parts) => { const n = parts.reduce((s, p) => s + p.length, 0); const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; };
export async function sha256Hex(b) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join(""); }

const EC = { name: "ECDSA", namedCurve: "P-256" }, DH = { name: "ECDH", namedCurve: "P-256" };

// ---- DER <-> raw ECDSA signatures (Java writes DER, WebCrypto raw r||s)
function derToRaw(der) {
  let p = 2; if (der[1] & 0x80) p += der[1] & 0x7f;
  const read = () => { p++; const len = der[p++]; let v = der.slice(p, p + len); p += len; while (v.length > 32 && v[0] === 0) v = v.slice(1); const o = new Uint8Array(32); o.set(v, 32 - v.length); return o; };
  return concat(read(), read());
}
function rawToDer(raw) {
  const int = (v) => { let i = 0; while (i < v.length - 1 && v[i] === 0) i++; v = v.slice(i); if (v[0] & 0x80) v = concat(new Uint8Array([0]), v); return concat(new Uint8Array([2, v.length]), v); };
  const body = concat(int(raw.slice(0, 32)), int(raw.slice(32)));
  return concat(new Uint8Array([0x30, body.length]), body);
}

export const GroupCrypto = {
  async newIdentity() {
    const sign = await crypto.subtle.generateKey(EC, true, ["sign", "verify"]);
    const box = await crypto.subtle.generateKey(DH, true, ["deriveBits"]);
    return { id: newId(), sign, box, signPublic: b64(await crypto.subtle.exportKey("spki", sign.publicKey)), boxPublic: b64(await crypto.subtle.exportKey("spki", box.publicKey)) };
  },
  async exportIdentity(me) {
    return { id: me.id, signPublic: me.signPublic, boxPublic: me.boxPublic,
      signPrivate: b64(await crypto.subtle.exportKey("pkcs8", me.sign.privateKey)), boxPrivate: b64(await crypto.subtle.exportKey("pkcs8", me.box.privateKey)) };
  },
  async importIdentity(o) {
    const sp = await crypto.subtle.importKey("pkcs8", unb64(o.signPrivate), EC, true, ["sign"]);
    const bp = await crypto.subtle.importKey("pkcs8", unb64(o.boxPrivate), DH, true, ["deriveBits"]);
    return { id: o.id, signPublic: o.signPublic, boxPublic: o.boxPublic, sign: { privateKey: sp }, box: { privateKey: bp } };
  },
  signKey: (s) => crypto.subtle.importKey("spki", unb64(s), EC, true, ["verify"]),
  boxKey: (s) => crypto.subtle.importKey("spki", unb64(s), DH, true, []),

  async sign(data, key) { return b64(rawToDer(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, data)))); },
  async verify(data, sig, pub) {
    try { return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, typeof pub === "string" ? await this.signKey(pub) : pub, derToRaw(unb64(sig)), data); }
    catch { return false; }
  },
  async seal(plain, key, aad = new Uint8Array(0)) {
    const iv = rand(12);
    const k = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]);
    return [iv, new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, k, plain))];
  },
  async open(iv, ct, key, aad = new Uint8Array(0)) {
    const k = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["decrypt"]);
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: aad }, k, ct));
  },
  async hmacRaw(key, data) {
    const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
  },
  async hmac(key, data) { return b64(await this.hmacRaw(key, data)); },
  async hkdf(secret, info) { const prk = await this.hmacRaw(new Uint8Array(32), secret); return this.hmacRaw(prk, concat(enc.encode(info), new Uint8Array([1]))); },

  /** ECIES: a fresh ephemeral key agrees a secret with `to`; only to's private key can open it. */
  async wrap(key, toB64) {
    const eph = await crypto.subtle.generateKey(DH, true, ["deriveBits"]);
    const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: await this.boxKey(toB64) }, eph.privateKey, 256));
    const [iv, ct] = await this.seal(key, await this.hkdf(secret, "aura-group-wrap"));
    const e = new Uint8Array(await crypto.subtle.exportKey("spki", eph.publicKey));
    return b64(concat(new Uint8Array([(e.length >> 8) & 255, e.length & 255]), e, iv, ct));
  },
  async unwrap(wrapped, minePrivate) {
    const buf = unb64(wrapped);
    const n = (buf[0] << 8) | buf[1];
    const e = buf.slice(2, 2 + n), iv = buf.slice(2 + n, 14 + n), ct = buf.slice(14 + n);
    const eph = await crypto.subtle.importKey("spki", e, DH, true, []);
    const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: eph }, minePrivate, 256));
    return this.open(iv, ct, await this.hkdf(secret, "aura-group-wrap"));
  },

  canRead: (m, member, shelf) => member.role === "OWNER" || member.scopes == null || member.scopes.includes(shelf),
  member: (m, id) => m.members.find((x) => x.id === id) ?? null,

  async signManifest(m, ownerPrivate) {
    const body = JSON.stringify(m);
    return enc.encode(JSON.stringify({ manifest: body, sig: await this.sign(enc.encode(body), ownerPrivate) }));
  },
  async openManifest(bytes, ownerSignKey) {
    try {
      const sm = JSON.parse(dec.decode(bytes));
      if (!(await this.verify(enc.encode(sm.manifest), sm.sig, ownerSignKey))) return null;
      return JSON.parse(sm.manifest);
    } catch { return null; }
  },
  async create(name, me, myName, now) {
    const shelf = { id: newId(), name: "Reading list", drawer: false }, drawer = { id: newId(), name: "Notes & papers", drawer: true };
    const owner = { id: me.id, name: myName, signKey: me.signPublic, boxKey: me.boxPublic, role: "OWNER", scopes: null, joined: now };
    const m = { groupId: newId(), name, version: 1, ownerId: me.id, members: [owner], shelves: [shelf, drawer], keys: {}, invites: [], removed: [] };
    return this.withShelfKeys(m, { [shelf.id]: newKey(), [drawer.id]: newKey() });
  },
  async withShelfKeys(m, fresh) {
    const keys = { ...m.keys };
    for (const mem of m.members) {
      const mine = { ...(keys[mem.id] || {}) };
      for (const [shelf, key] of Object.entries(fresh)) if (this.canRead(m, mem, shelf)) mine[shelf] = [...(mine[shelf] || []), await this.wrap(key, mem.boxKey)];
      keys[mem.id] = mine;
    }
    return { ...m, keys, version: m.version + 1 };
  },
  async shelfKeys(m, me) {
    const out = {};
    for (const [shelf, versions] of Object.entries(m.keys[me.id] || {})) {
      out[shelf] = [];
      for (const v of versions) { try { out[shelf].push(await this.unwrap(v, me.box.privateKey)); } catch { /* not for us */ } }
    }
    return out;
  },
  async admit(m, req, invite, ownerKeys, now) {
    const member = { id: req.memberId, name: req.name.slice(0, 40), signKey: req.signKey, boxKey: req.boxKey, role: invite.role, scopes: invite.scopes ?? null, joined: now };
    const keys = { ...m.keys };
    const mine = {};
    for (const [shelf, vs] of Object.entries(ownerKeys)) if (this.canRead(m, member, shelf)) { mine[shelf] = []; for (const k of vs) mine[shelf].push(await this.wrap(k, member.boxKey)); }
    keys[member.id] = mine;
    return { ...m, members: [...m.members.filter((x) => x.id !== member.id), member], keys, version: m.version + 1 };
  },
  async change(m, memberId, role, scopes, ownerKeys) {
    const old = this.member(m, memberId);
    if (!old || old.role === "OWNER") return m;
    const updated = { ...old, role, scopes };
    let next = { ...m, members: m.members.map((x) => (x.id === memberId ? updated : x)) };
    const ids = m.shelves.map((s) => s.id);
    const lost = ids.filter((s) => this.canRead(m, old, s) && !this.canRead(next, updated, s));
    const gained = ids.filter((s) => !this.canRead(m, old, s) && this.canRead(next, updated, s));
    const keys = { ...next.keys };
    const mine = Object.fromEntries(Object.entries(keys[memberId] || {}).filter(([s]) => !lost.includes(s)));
    for (const s of gained) { mine[s] = []; for (const k of ownerKeys[s] || []) mine[s].push(await this.wrap(k, updated.boxKey)); }
    keys[memberId] = mine;
    next = { ...next, keys, version: next.version + 1 };
    return lost.length ? this.withShelfKeys(next, Object.fromEntries(lost.map((s) => [s, newKey()]))) : next;
  },
  async remove(m, memberId) {
    const old = this.member(m, memberId);
    if (!old || old.role === "OWNER") return m;
    const keys = { ...m.keys }; delete keys[memberId];
    const next = { ...m, members: m.members.filter((x) => x.id !== memberId), keys, removed: [...m.removed, memberId], version: m.version + 1 };
    return this.withShelfKeys(next, Object.fromEntries(m.shelves.map((s) => s.id).filter((s) => this.canRead(m, old, s)).map((s) => [s, newKey()])));
  },
  async addShelf(m, name, drawer) {
    const s = { id: newId(), name: name.slice(0, 40), drawer };
    return this.withShelfKeys({ ...m, shelves: [...m.shelves, s] }, { [s.id]: newKey() });
  },

  // ---- invites
  inviteCode(m, invite, secret, ownerSignKey) {
    return "aura-group:" + b64url(enc.encode(JSON.stringify({ groupId: m.groupId, name: m.name, ownerSignKey, inviteId: invite.id, secret: b64(secret), role: invite.role })));
  },
  parseInvite(text) {
    try {
      const i = text.indexOf("aura-group:");
      if (i < 0) return null;
      const t = text.slice(i + 11).split(/\s/)[0];
      return t ? JSON.parse(dec.decode(unb64url(t))) : null;
    } catch { return null; }
  },
  requestBytes: (r) => enc.encode(`${r.inviteId}|${r.memberId}|${r.name}|${r.signKey}|${r.boxKey}|${r.at}`),
  async request(code, me, myName, now) {
    const r = { inviteId: code.inviteId, memberId: me.id, name: myName.slice(0, 40), signKey: me.signPublic, boxKey: me.boxPublic, at: now, mac: "" };
    r.mac = await this.hmac(unb64(code.secret), this.requestBytes(r));
    return r;
  },
  async checkRequest(r, secret) { return (await this.hmac(secret, this.requestBytes(r))) === r.mac; },

  // ---- journals
  journalBytes: (memberId, entries) => enc.encode(memberId + "|" + entries.map((e) => `${e.seq}:${e.shelf}:${e.keyVersion}:${e.iv}:${e.ct}`).join("|")),
  async sealOp(op, shelf, keys, seq) {
    const v = keys.length - 1;
    const [iv, ct] = await this.seal(enc.encode(JSON.stringify(op)), keys[v], enc.encode(shelf));
    return { seq, shelf, keyVersion: v, iv: b64(iv), ct: b64(ct) };
  },
  async signJournal(memberId, entries, key) { return { memberId, entries, sig: await this.sign(this.journalBytes(memberId, entries), key) }; },
  /** The group as this device can see and trust it. */
  async view(m, journals, myKeys) {
    const ops = [];
    let rejected = 0, unreadable = 0;
    for (const j of journals) {
      const author = this.member(m, j.memberId);
      if (!author || m.removed.includes(j.memberId)) { rejected += j.entries.length; continue; }
      if (!(await this.verify(this.journalBytes(j.memberId, j.entries), j.sig, author.signKey))) { rejected += j.entries.length; continue; }
      for (const e of j.entries) {
        const key = myKeys[e.shelf]?.[e.keyVersion];
        if (!key) { unreadable++; continue; }
        let op = null;
        try { op = JSON.parse(dec.decode(await this.open(unb64(e.iv), unb64(e.ct), key, enc.encode(e.shelf)))); } catch { op = null; }
        if (!op) { rejected++; continue; }
        const r = Roles[author.role];
        const allowed = this.canRead(m, author, e.shelf) && (op.kind === "ADD" ? r.canAdd : op.kind === "REMOVE" ? r.canRemove : r.canNote);
        if (allowed) ops.push({ op, shelf: e.shelf, by: author, version: e.keyVersion }); else rejected++;
      }
    }
    const docs = new Map(), notes = [];
    for (const a of ops.sort((x, y) => x.op.at - y.op.at)) {
      const op = a.op;
      if (op.kind === "ADD") docs.set(op.docId, { id: op.docId, shelf: a.shelf, title: op.title, author: op.author, fileName: op.fileName, format: op.format, sha256: op.sha256, size: op.size, addedBy: a.by.name, at: op.at, keyVersion: a.version });
      else if (op.kind === "REMOVE") docs.delete(op.docId);
      else notes.push({ docId: op.docId, shelf: a.shelf, by: a.by.name, text: op.text, quote: op.quote, at: op.at });
    }
    return { docs: [...docs.values()], notes, rejected, unreadable };
  },

  // ---- documents
  async sealDoc(bytes, docId, key) { const [iv, ct] = await this.seal(bytes, key, enc.encode(docId)); return concat(enc.encode("AURADOC1"), iv, ct); },
  async openDoc(sealed, docId, key) {
    if (sealed.length <= 20 || dec.decode(sealed.slice(0, 8)) !== "AURADOC1") throw new Error("Not a shared document");
    return this.open(sealed.slice(8, 20), sealed.slice(20), key, enc.encode(docId));
  },
};
