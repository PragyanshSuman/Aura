// Runs the same accounts contract inside Cloudflare's own runtime (workerd, with local D1 and
// R2), through `wrangler dev`. It's slower and needs wrangler, so it only runs when asked:
//
//   AURA_CF_TEST=1 node --test tests/cloudflare.test.mjs
//
// Set WRANGLER to a wrangler binary to skip `npx wrangler@4`.
import { test, after } from "node:test";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { contract, fakeGoogle } from "./contract.mjs";

if (process.env.AURA_CF_TEST !== "1") {
  test("Cloudflare runtime (set AURA_CF_TEST=1 to run)", { skip: true }, () => {});
} else {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const ADMIN = "cf-admin-token-" + randomBytes(12).toString("hex");
  const QUOTA = 1024 * 1024, MAX_FILE = 256 * 1024, PORT = 8787 + Math.floor(Math.random() * 100);
  const google = await fakeGoogle();
  const state = mkdtempSync(join(tmpdir(), "aura-cf-"));
  const vars = { AURA_GOOGLE_CLIENT_ID: "test-client", AURA_GOOGLE_CERTS_URL: google.url, AURA_ADMIN_TOKEN: ADMIN, AURA_QUOTA_MB: String(QUOTA / 1048576), AURA_MAX_FILE_MB: String(MAX_FILE / 1048576) };
  const args = ["dev", "--port", String(PORT), "--ip", "127.0.0.1", "--persist-to", state, "--log-level", "warn", ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`])];
  const [cmd, pre] = process.env.WRANGLER ? [process.env.WRANGLER, []] : ["npx", ["wrangler@4"]];
  // Its own process group (outside Windows), so stopping it also stops the wrangler and workerd
  // processes npx starts; otherwise they'd keep the test run open.
  const child = spawn(cmd, [...pre, ...args], { cwd: root, shell: process.platform === "win32", detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" } });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const base = `http://127.0.0.1:${PORT}/`;
  for (let i = 0; ; i++) {
    try { const r = await fetch(base + "api/health"); if (r.ok) break; } catch { /* starting */ }
    if (i > 120) { console.error(log); throw new Error("wrangler dev didn't start"); }
    await new Promise((r) => setTimeout(r, 1000));
  }
  after(() => {
    google.close();
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
    else try { process.kill(-child.pid, "SIGTERM"); } catch { child.kill("SIGKILL"); }
    child.stdout.destroy(); child.stderr.destroy(); child.unref();
    setTimeout(() => rmSync(state, { recursive: true, force: true }), 1500).unref();
  });
  test("the app's files come from Cloudflare's asset server, with the shared headers", async () => {
    const r = await fetch(base);
    if (r.status !== 200 || !/frame-ancestors/.test(r.headers.get("Content-Security-Policy") || "")) throw new Error(`home: ${r.status} ${r.headers.get("Content-Security-Policy")}`);
    for (const p of ["server/core.js", "tests/contract.mjs", "README.md", "wrangler.toml", "package.json"]) {
      const s = (await fetch(base + p)).status;
      if (s !== 404) throw new Error(`${p} should be private, got ${s}`);
    }
  });
  contract({ base, google, quota: QUOTA, maxFile: MAX_FILE, adminToken: ADMIN });
}
