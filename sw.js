// Offline: the app itself is cached when first opened, so Aura opens and reads without a connection.
// Your books live in IndexedDB, not here. Dictionary shards, PDF fonts and covers are cached as they're used.
const VERSION = "aura-1.5.1";
const SHELL = [
  "js/core/account.js", "js/data/account.js", "js/ui/account.js", "js/data/server.js",
  "./", "privacy.html", "terms.html", "js/legal.js", "css/legal.css", "js/theme-boot.js",
  "assets/fonts/cormorant_italic.ttf",
  "assets/fonts/cormorant_medium.ttf",
  "assets/fonts/cormorant_semibold.ttf",
  "assets/fonts/inter_medium.ttf",
  "assets/fonts/inter_regular.ttf",
  "assets/fonts/inter_semibold.ttf",
  "assets/img/favicon.svg",
  "assets/img/favicon-32.png",
  "assets/img/emblem.svg",
  "assets/img/apple-touch-icon.png",
  "assets/img/icon-maskable-512.png",
  "assets/img/icon-192.png",
  "assets/img/icon-512.png",
  "assets/img/room.svg",
  "css/app.css",
  "css/reader.css",
  "css/room.css",
  "index.html",
  "js/core/companion.js",
  "js/core/dictionary.js",
  "js/core/group.js",
  "js/core/index.js",
  "js/core/librarian.js",
  "js/core/memory.js",
  "js/core/model.js",
  "js/core/sync.js",
  "js/core/textutil.js",
  "js/data/classics.js",
  "js/data/db.js",
  "js/data/fulltext.js",
  "js/data/store.js",
  "js/data/sync.js",
  "js/ingest/assembler.js",
  "js/ingest/epub.js",
  "js/ingest/html.js",
  "js/ingest/ingest.js",
  "js/ingest/pdf.js",
  "js/ingest/textformats.js",
  "js/ingest/zip.js",
  "js/main.js",
  "js/reader/curl.js",
  "js/reader/desk.js",
  "js/reader/original.js",
  "js/reader/paginator.js",
  "js/reader/panels.js",
  "js/reader/reader.js",
  "js/reader/render.js",
  "js/reader/sound.js",
  "js/reader/speech.js",
  "js/room/room3d.js",
  "js/room/roomView.js",
  "js/room/secret.js",
  "js/ui/articles.js",
  "js/ui/covers.js",
  "js/ui/dom.js",
  "js/ui/groups.js",
  "js/ui/home.js",
  "js/ui/insights.js",
  "js/ui/notebook.js",
  "js/ui/palette.js",
  "js/ui/settings.js",
  "manifest.webmanifest",
  "vendor/pdfjs/pdf.min.mjs",
  "vendor/pdfjs/pdf.worker.min.mjs",
];

// Some hosts answer "index.html" with a redirect to "/" (Cloudflare does). A page that came through a
// redirect can't be handed to the browser as a navigation, so the cache keeps a plain copy instead.
const plain = async (res) => res.redirected
  ? new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers })
  : res;

self.addEventListener("install", (e) => {
  // "no-cache" revalidates each file, so a new version never picks up an older copy on the way in.
  e.waitUntil(caches.open(VERSION).then((c) => Promise.all(SHELL.map(async (u) => {
    const res = await fetch(new Request(u, { cache: "no-cache" }));
    if (!res.ok) throw new Error(`${u}: ${res.status}`);
    await c.put(u, await plain(res));
  }))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Once installed, Aura opens straight from this cache: instantly, offline or not, and with every
// file from the same version. When a new version is published, the browser notices the changed
// sw.js, this worker installs the new files in the background, and main.js switches over.
// While developing on localhost the code is fetched fresh every time instead, so edits show up.
// Big files that never change (the dictionary, fonts, pdf.js) always come from the cache.
const IMMUTABLE = /\/(assets\/(dict|fonts)|vendor)\//;
const DEV = ["localhost", "127.0.0.1", "[::1]"].includes(self.location.hostname);
self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.includes("/proxy/") || url.pathname.includes("/api/")) return;
  e.respondWith(caches.open(VERSION).then(async (cache) => {
    const keep = async (res) => {
      if (!res.ok || res.type !== "basic") return res;
      res = await plain(res);
      cache.put(req, res.clone());
      return res;
    };
    if (IMMUTABLE.test(url.pathname) || !DEV) {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (IMMUTABLE.test(url.pathname)) return fetch(req).then(keep);
    }
    try {
      return keep(await fetch(req, { cache: "no-cache" }));
    } catch {
      return (await cache.match(req, { ignoreSearch: true })) || (req.mode === "navigate" ? cache.match("./") : Response.error());
    }
  }));
});
