// Checks on the app's own files that catch the mistakes that would only show up for readers:
// a file missing from the offline cache, an inline script the security policy would block, an
// import of a file that doesn't exist, or a release whose version wasn't raised.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");
const walk = (dir) => readdirSync(join(root, dir)).flatMap((n) => { const p = `${dir}/${n}`; return statSync(join(root, p)).isDirectory() ? walk(p) : [p]; });
const sw = read("sw.js");
const shell = new Set(JSON.parse("[" + /const SHELL = \[([\s\S]*?)\];/.exec(sw)[1].replace(/,\s*$/, "") + "]"));

test("every script, style and page is in the offline cache", () => {
  const needed = [...walk("js").filter((p) => p.endsWith(".js")), ...walk("css").filter((p) => p.endsWith(".css")), "index.html", "privacy.html", "terms.html", "manifest.webmanifest"];
  const missing = needed.filter((p) => !shell.has(p));
  assert.deepEqual(missing, [], "add these to SHELL in sw.js");
  for (const p of shell) if (p !== "./") assert.ok(existsSync(join(root, p)), `${p} is in SHELL but doesn't exist`);
});

test("the version in sw.js and package.json move together", () => {
  const pkg = JSON.parse(read("package.json")).version;
  assert.equal(/const VERSION = "aura-([\d.]+)"/.exec(sw)[1], pkg, "raise both when releasing, so installed copies update");
});

test("pages have no inline scripts or handlers (the security policy forbids them)", () => {
  const csp = /Content-Security-Policy: (.*)/.exec(read("_headers"))[1];
  assert.match(csp, /script-src 'self' https:\/\/accounts\.google\.com\/gsi\/client;/);
  for (const page of ["index.html", "privacy.html", "terms.html"]) {
    const html = read(page).replace(/<noscript>[\s\S]*?<\/noscript>/g, "");
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), `${page} has an inline <script>; move it into a file under js/`);
    assert.ok(!/\son[a-z]+="/i.test(html), `${page} has an inline event handler`);
  }
});

test("every import points at a file that exists", () => {
  for (const file of [...walk("js").filter((p) => p.endsWith(".js")), ...walk("server").filter((p) => p.endsWith(".js")), "tools/migrate.mjs"]) {
    for (const [, spec] of read(file).matchAll(/(?:^|\s)(?:import|export)\s[^"'`]*?from\s+["'](\.[^"']+)["']|import\(\s*["'](\.[^"']+)["']\s*\)/gm)) {
      if (!spec) continue;
      const target = resolve(join(root, dirname(file)), spec);
      assert.ok(existsSync(target), `${file} imports ${spec}, which doesn't exist`);
    }
  }
});

test("nothing in the app still points people at the old Python server", () => {
  for (const file of [...walk("js"), "index.html"]) assert.ok(!/serve\.py/.test(read(file)), `${file} mentions serve.py`);
});

test("files that must stay private are kept out of the website", () => {
  const ignore = read(".assetsignore");
  for (const p of ["server", "tests", "tools", "aura-data", "docs", "*.md", "package.json"]) assert.ok(ignore.split(/\r?\n/).includes(p), `.assetsignore should list ${p}`);
  assert.ok(!ignore.includes("_headers"), "_headers must reach Cloudflare");
});
