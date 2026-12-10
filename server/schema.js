// The account database. Plain SQLite, so the same tables work in Cloudflare D1, node:sqlite,
// Turso/libSQL or any SQLite file. Changes go in MIGRATIONS as new steps (never edit an old
// one): every server applies the steps it hasn't seen yet when it first starts.
//
// What's stored here is metadata only. Libraries and book files are blobs (see store/), kept
// already encrypted by the browser, so nothing in either place can be read by the server.
//
// users     an account: email, name, hashes of the sign-in key and recovery check, the data
//           key (locked with the password, so useless here), and a linked Google account
// sessions  one per signed-in device; only a hash of each token is kept
// vaults    which blob is the current encrypted library, and its version for safe merging
// files     the encrypted book files each account has on the server
// limits    short-lived counters that slow down password guessing (keys are hashed)
// meta      the schema version and the total bytes stored, for the server-wide cap

export const MIGRATIONS = [
  {
    version: 1,
    sql: [
      "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
      `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
        auth_salt TEXT NOT NULL, auth_hash TEXT NOT NULL, auth_kdf INTEGER NOT NULL DEFAULT 2,
        wrapped_key TEXT NOT NULL,
        recovery_salt TEXT NOT NULL, recovery_hash TEXT NOT NULL, recovery_kdf INTEGER NOT NULL DEFAULT 2,
        google_sub TEXT, created INTEGER NOT NULL)`,
      "CREATE UNIQUE INDEX IF NOT EXISTS users_google ON users(google_sub) WHERE google_sub IS NOT NULL",
      `CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, user_id TEXT NOT NULL,
        device TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL)`,
      "CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)",
      `CREATE TABLE IF NOT EXISTS vaults (
        user_id TEXT PRIMARY KEY, version INTEGER NOT NULL, blob TEXT NOT NULL,
        size INTEGER NOT NULL, updated INTEGER NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS files (
        user_id TEXT NOT NULL, id TEXT NOT NULL, size INTEGER NOT NULL, updated INTEGER NOT NULL,
        PRIMARY KEY (user_id, id))`,
      "CREATE TABLE IF NOT EXISTS limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, since INTEGER NOT NULL)",
      "INSERT OR IGNORE INTO meta (key, value) VALUES ('bytes', '0')",
    ],
  },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

/** The columns each table carries, in order: what export, import and backups move. */
export const TABLES = {
  users: ["id", "email", "name", "auth_salt", "auth_hash", "auth_kdf", "wrapped_key", "recovery_salt", "recovery_hash", "recovery_kdf", "google_sub", "created"],
  sessions: ["id", "token_hash", "user_id", "device", "created", "seen"],
  vaults: ["user_id", "version", "blob", "size", "updated"],
  files: ["user_id", "id", "size", "updated"],
};
export const KEYS = { users: ["id"], sessions: ["id"], vaults: ["user_id"], files: ["user_id", "id"] };

const ready = new WeakMap();

/** Brings the database up to date once per process (or isolate). Cheap after the first call. */
export function migrate(db) {
  if (!ready.has(db)) {
    const p = (async () => {
      let current = 0;
      try { current = Number((await db.first("SELECT value FROM meta WHERE key = 'schema'"))?.value || 0); } catch { current = 0; }
      for (const step of MIGRATIONS) {
        if (step.version <= current) continue;
        await db.batch([
          ...step.sql.map((sql) => [sql, []]),
          ["INSERT INTO meta (key, value) VALUES ('schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [String(step.version)]],
        ]);
      }
    })();
    ready.set(db, p);
    p.catch(() => ready.delete(db));
  }
  return ready.get(db);
}
