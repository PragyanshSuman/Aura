#!/usr/bin/env node
// Moves or backs up everything on an Aura server: accounts, sessions (so people stay signed in),
// encrypted libraries and book files. Each side is either a running Aura server or a folder.
//
//   Back up:   node tools/migrate.mjs --from https://aura.example.com --to backups/2026-12-10
//   Restore:   node tools/migrate.mjs --from backups/2026-12-10 --to https://aura.example.com
//   Move:      node tools/migrate.mjs --from https://old.example.com --to https://new.example.com
//
// A server side needs its admin token (AURA_ADMIN_TOKEN on that server), given as
// --from-token / --to-token, or the environment variables AURA_FROM_TOKEN / AURA_TO_TOKEN.
// Everything stays encrypted the whole way: neither this tool nor a backup can read a library.
// Backing up into an existing folder only copies files that changed.
import { createReadStream, createWriteStream, existsSync, promises as fs } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const TABLES = ["users", "sessions", "vaults", "files"];
const BLOB_KEY = /^(v|f)\/[0-9a-f]{24}\/[A-Za-z0-9_-]{1,128}$/;

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") ? true : argv[++i];
  return out;
}
const isUrl = (s) => /^https?:\/\//i.test(String(s));

// ---- a running server ----------------------------------------------------------------------------
function server(base, token) {
  if (!token) throw new Error(`An admin token is needed for ${base} (--from-token / --to-token, or AURA_FROM_TOKEN / AURA_TO_TOKEN).`);
  const api = (path) => new URL(`api/admin/${path}`, base.endsWith("/") ? base : base + "/");
  const call = async (path, init = {}) => {
    const r = await fetch(api(path), { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) } });
    if (!r.ok) throw new Error(`${base}: ${path.split("?")[0]} answered ${r.status} ${(await r.text()).slice(0, 200)}`);
    return r;
  };
  return {
    name: base,
    async stats() { return (await call("stats")).json(); },
    async *rows(table) {
      let after = null;
      do {
        const r = await (await call(`export?table=${table}&limit=500${after ? `&after=${encodeURIComponent(after)}` : ""}`)).json();
        yield* r.rows;
        after = r.next;
      } while (after);
    },
    async blob(key) { const r = await call(`blob/${key}`); return { size: Number(r.headers.get("Content-Length")), body: r.body }; },
    async hasBlob() { return false; },
    async putBlob(key, body, size) { await call(`blob/${key}`, { method: "PUT", body, duplex: "half", headers: { "Content-Type": "application/octet-stream", "Content-Length": String(size) } }); },
    async putRows(table, rows) {
      for (let i = 0; i < rows.length; i += 40) await call("import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ table, rows: rows.slice(i, i + 40) }) });
    },
    async finish() { await call("recount", { method: "POST" }); },
  };
}

// ---- a backup folder ------------------------------------------------------------------------------
function folder(dir) {
  dir = resolve(dir);
  const blobPath = (key) => join(dir, "blobs", ...key.split("/"));
  return {
    name: dir,
    async stats() { return JSON.parse(await fs.readFile(join(dir, "manifest.json"), "utf8")); },
    async *rows(table) {
      const text = await fs.readFile(join(dir, `${table}.jsonl`), "utf8").catch(() => "");
      for (const line of text.split("\n")) if (line.trim()) yield JSON.parse(line);
    },
    async blob(key) { const p = blobPath(key); return { size: (await fs.stat(p)).size, body: Readable.toWeb(createReadStream(p)) }; },
    async hasBlob(key, size) { try { return (await fs.stat(blobPath(key))).size === size; } catch { return false; } },
    async putBlob(key, body, size) {
      const p = blobPath(key), tmp = p + ".part";
      await fs.mkdir(dirname(p), { recursive: true });
      await pipeline(Readable.fromWeb(body), createWriteStream(tmp));
      if ((await fs.stat(tmp)).size !== size) throw new Error(`${key} arrived incomplete`);
      await fs.rename(tmp, p);
    },
    async putRows(table, rows) {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(join(dir, `${table}.jsonl`), rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
    },
    async finish(summary) {
      await fs.writeFile(join(dir, "manifest.json"), JSON.stringify({ format: "aura-backup", version: 1, created: new Date().toISOString(), ...summary }, null, 2));
    },
  };
}

async function copy(from, to, { log = console.log } = {}) {
  const t0 = Date.now();
  const rows = {};
  for (const t of TABLES) { rows[t] = []; for await (const r of from.rows(t)) rows[t].push(r); }
  const keys = [...rows.vaults.map((v) => [v.blob, v.size]), ...rows.files.map((f) => [`f/${f.user_id}/${f.id}`, f.size])];
  for (const [k] of keys) if (!BLOB_KEY.test(k)) throw new Error(`Unexpected storage key: ${k}`);
  log(`${from.name} → ${to.name}`);
  log(`  ${rows.users.length} accounts, ${rows.sessions.length} signed-in devices, ${rows.vaults.length} libraries, ${rows.files.length} book files`);
  let done = 0, skipped = 0, bytes = 0;
  const queue = [...keys];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let item; (item = queue.shift());) {
      const [key, size] = item;
      if (await to.hasBlob(key, size)) { skipped++; continue; }
      const b = await from.blob(key);
      await to.putBlob(key, b.body, b.size);
      done++; bytes += b.size;
      if ((done + skipped) % 25 === 0) log(`  ${done + skipped}/${keys.length} files…`);
    }
  }));
  // Rows go in after the files they point to, so the destination never refers to a missing file.
  for (const t of TABLES) await to.putRows(t, rows[t]);
  await to.finish({ tables: Object.fromEntries(TABLES.map((t) => [t, rows[t].length])), bytes: keys.reduce((n, [, s]) => n + s, 0) });
  log(`  copied ${done} file${done === 1 ? "" : "s"} (${(bytes / 1048576).toFixed(1)} MB)${skipped ? `, ${skipped} already there` : ""} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return { rows: Object.fromEntries(TABLES.map((t) => [t, rows[t].length])), copied: done, skipped };
}

export { copy, server, folder };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = args(process.argv.slice(2));
  if (!a.from || !a.to) {
    console.log("Usage: node tools/migrate.mjs --from <server URL or folder> --to <server URL or folder> [--from-token T] [--to-token T]");
    process.exit(1);
  }
  const side = (where, token) => (isUrl(where) ? server(where, token) : folder(where));
  try {
    if (!isUrl(a.from) && !existsSync(join(resolve(a.from), "manifest.json"))) throw new Error(`${a.from} isn't an Aura backup folder (no manifest.json).`);
    await copy(side(a.from, a["from-token"] || process.env.AURA_FROM_TOKEN), side(a.to, a["to-token"] || process.env.AURA_TO_TOKEN));
    console.log("Done.");
  } catch (e) {
    console.error(`Stopped: ${e.message}`);
    process.exit(1);
  }
}
