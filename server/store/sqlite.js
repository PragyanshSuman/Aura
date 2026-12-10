// Metadata in a SQLite file through Node's built-in node:sqlite (Node 22.13 or later), for
// running Aura on your own computer or server. Same four calls as store/d1.js.
import { DatabaseSync } from "node:sqlite";

const clean = (params = []) => params.map((v) => (v === undefined ? null : typeof v === "boolean" ? Number(v) : v));

export function sqlite(path) {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;");
  const cache = new Map();
  const prep = (sql) => {
    let s = cache.get(sql);
    if (!s) { if (cache.size > 300) cache.clear(); s = db.prepare(sql); cache.set(sql, s); }
    return s;
  };
  const exec = (sql, params) => {
    const s = prep(sql);
    if (s.columns().length) return Object.assign(s.all(...clean(params)).map((r) => ({ ...r })), { changes: 0 });
    return Object.assign([], { changes: Number(s.run(...clean(params)).changes) });
  };
  return {
    kind: "sqlite",
    path,
    close: () => db.close(),
    async first(sql, params) { return exec(sql, params)[0] ?? null; },
    async all(sql, params) { return exec(sql, params); },
    async run(sql, params) { return { changes: exec(sql, params).changes }; },
    async batch(stmts) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const out = stmts.map(([sql, params]) => exec(sql, params));
        db.exec("COMMIT");
        return out;
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
  };
}
