// Brings accounts over from the first Aura server (serve.py + accounts.py), automatically, the
// first time the new server starts next to its aura.db. Nobody has to do anything: people stay
// signed in, and their next log-in quietly upgrades the old password hash to the new kind.
// The old file is renamed to aura.db.imported, never deleted.
import { existsSync, promises as fs } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hex, randomHex } from "./util.js";

const asHex = (v) => (v instanceof Uint8Array ? hex(v) : typeof v === "string" ? v : "");

export async function importLegacy(dataDir, db, blobs) {
  const old = join(dataDir, "aura.db");
  if (!existsSync(old)) return null;
  let src;
  try { src = new DatabaseSync(old, { readOnly: true }); } catch (e) { console.error("aura: couldn't open the old aura.db:", e.message); return null; }
  try {
    const cols = src.prepare("PRAGMA table_info(users)").all().map((r) => r.name);
    if (!cols.includes("auth_hash")) return null;
    const users = src.prepare("SELECT * FROM users").all();
    const stmts = users.map((u) => ["INSERT OR IGNORE INTO users (id, email, name, auth_salt, auth_hash, auth_kdf, wrapped_key, recovery_salt, recovery_hash, recovery_kdf, google_sub, created) VALUES (?,?,?,?,?,1,?,?,?,1,?,?)",
      [u.id, u.email, u.name, asHex(u.auth_salt), asHex(u.auth_hash), u.wrapped_key, asHex(u.recovery_salt), asHex(u.recovery_hash), u.google_sub ?? null, u.created]]);
    for (const s of src.prepare("SELECT * FROM sessions").all()) {
      stmts.push(["INSERT OR IGNORE INTO sessions (id, token_hash, user_id, device, created, seen) VALUES (?,?,?,?,?,?)", [s.id, asHex(s.token_hash), s.user_id, s.device, s.created, s.seen]]);
    }
    for (const v of src.prepare("SELECT user_id, data, version, updated FROM vaults").all()) {
      const key = `v/${v.user_id}/${randomHex(8)}`;
      await blobs.put(key, new Blob([v.data]).stream(), v.data.length);
      stmts.push(["INSERT OR IGNORE INTO vaults (user_id, version, blob, size, updated) VALUES (?,?,?,?,?)", [v.user_id, v.version, key, v.data.length, v.updated]]);
    }
    for (const f of src.prepare("SELECT user_id, id, data, size, updated FROM files").all()) {
      await blobs.put(`f/${f.user_id}/${f.id}`, new Blob([f.data]).stream(), f.data.length);
      stmts.push(["INSERT OR IGNORE INTO files (user_id, id, size, updated) VALUES (?,?,?,?)", [f.user_id, f.id, f.data.length, f.updated]]);
    }
    stmts.push(["UPDATE meta SET value = CAST((SELECT COALESCE(SUM(size), 0) FROM files) + (SELECT COALESCE(SUM(size), 0) FROM vaults) AS TEXT) WHERE key = 'bytes'", []]);
    await db.batch(stmts);
    src.close(); src = null;
    for (const ext of ["", "-wal", "-shm"]) if (existsSync(old + ext)) await fs.rename(old + ext, `${old}.imported${ext}`);
    return { users: users.length };
  } finally { src?.close(); }
}
