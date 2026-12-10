// Offline: the app itself is cached when first opened, so Aura opens and reads without a connection.
// Your books live in IndexedDB, not here. Dictionary shards, PDF fonts and covers are cached as they're used.
const VERSION = "aura-1.4.3";
const SHELL = [
  "js/core/account.js", "js/data/account.js", "js/ui/account.js",
  "./",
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

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// The app's own code is fetched fresh whenever you're online (so every file is the same version),
// and comes from the cache when you're not. Big files that never change — the dictionary, fonts,
// pdf.js — are served straight from the cache once they've been fetched.
const IMMUTABLE = /\/(assets\/(dict|fonts)|vendor)\//;
self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.includes("/proxy/") || url.pathname.includes("/api/")) return;
  e.respondWith(caches.open(VERSION).then(async (cache) => {
    const keep = (res) => { if (res.ok && res.type === "basic") cache.put(req, res.clone()); return res; };
    if (IMMUTABLE.test(url.pathname)) {
      const hit = await cache.match(req, { ignoreSearch: true });
      return hit || fetch(req).then(keep);
    }
    try {
      return keep(await fetch(req, { cache: "no-cache" }));
    } catch {
      return (await cache.match(req, { ignoreSearch: true })) || (req.mode === "navigate" ? cache.match("index.html") : Response.error());
    }
  }));
});
