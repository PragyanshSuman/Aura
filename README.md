<div align="center">

<img src="assets/img/emblem.svg" width="96" alt="Aura emblem: an open golden book under three arcs of light">

# Aura

**A reading app that understands the book you're in and never spoils it.**

The web version of Aura: a library, a paper-like reader, a companion that only knows the pages you've read,<br>
a 3D reading room you can walk around, and study groups. It runs in your browser, works offline, and keeps your books private.

### [**Open Aura →**](https://aura.prags-codes.workers.dev)

[![Live app](https://img.shields.io/badge/live-aura.prags--codes.workers.dev-d4af6a?style=flat-square&labelColor=1a140e)](https://aura.prags-codes.workers.dev)
![Plain JavaScript](https://img.shields.io/badge/JavaScript-no%20build%20step-d4af6a?style=flat-square&labelColor=1a140e)
![Installable app](https://img.shields.io/badge/PWA-installable%20%26%20offline-d4af6a?style=flat-square&labelColor=1a140e)
![End-to-end encrypted](https://img.shields.io/badge/accounts-end--to--end%20encrypted-d4af6a?style=flat-square&labelColor=1a140e)
![WebGL2](https://img.shields.io/badge/reading%20room-WebGL2-d4af6a?style=flat-square&labelColor=1a140e)
![No AI model](https://img.shields.io/badge/companion-no%20language%20model-d4af6a?style=flat-square&labelColor=1a140e)
![Runs on Cloudflare or Node](https://img.shields.io/badge/server-Cloudflare%20%C2%B7%20Node-d4af6a?style=flat-square&labelColor=1a140e)
[![Checks](https://github.com/PragyanshSuman/Aura/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/PragyanshSuman/Aura/actions/workflows/checks.yml)

[**Live app**](https://aura.prags-codes.workers.dev) · [Quick start](#quick-start) · [The reader](#the-reader) · [Reading room](#the-reading-room) · [Library](#your-library) · [Accounts and privacy](#accounts-and-privacy) · [Put it online](#put-it-online) · [Keyboard](#made-for-laptops) · [How it's built](#how-its-built)

<br>

<img src="docs/media/hero.webp" alt="Aura's Home screen, half in the dark theme and half in the light theme" width="100%">

</div>

<br>

## Why Aura

- **It reads like paper.** Two-page spreads with a curved spine, page blocks that thin as you read, a real page curl and six reading themes.
- **It never spoils.** The companion, search and contents only know the pages you've reached. A spoiler dial sets how strict they are.
- **It helps you remember.** Highlights come back on a spaced schedule, as a daily review and on Home, until they stick.
- **It's yours.** Books stay in your browser. With an account, everything is encrypted on your device before it's uploaded, so the server can't read it.
- **It's a place.** A lamp-lit 3D library holds your books on its shelves, with an owl librarian, weather at the windows and a secret room.

<br>

## Quick start

**Just want to read?** Open **[aura.prags-codes.workers.dev](https://aura.prags-codes.workers.dev)** in any modern browser. Nothing to install: add a book, or pick a free classic in Discover. To keep Aura as an app, use the install icon in the address bar on a computer or Android, or **Share → Add to Home Screen** on an iPhone or iPad.

To run your own copy:

Aura is plain HTML, CSS and JavaScript. There's nothing to build and nothing to install apart from [Node.js](https://nodejs.org) 22.13 or later, and no packages to download.

```sh
git clone https://github.com/PragyanshSuman/Aura.git
cd Aura
npm start
```

Open **<http://localhost:8090>**, drop in an EPUB or PDF, or pick a free classic from **Discover**.

> [!TIP]
> Use `localhost` rather than `127.0.0.1`. Sign in with Google only works on addresses registered for its client, and browsers only allow Aura's encryption on `https://` or `localhost`.

`python serve.py` does the same, if that's what you're used to. Any static web server also runs the app, but Aura's own server adds three things:

| With Aura's server | Without it |
|---|---|
| Accounts: sign up, log in, and an encrypted copy of your library on the server | Everything still works on this device; sync uses an encrypted file instead |
| Downloads free classics from Project Gutenberg (Gutenberg blocks direct downloads from other sites) | Search Gutenberg, then download the EPUB yourself and drop it in |
| Saves articles from a link as clean text (public web pages only, never your local network) | Paste the article's text instead |

Chrome and Edge get everything. Firefox and Safari run the reader and library fully but can't open folders, which study groups and file sync need.

<br>

## The reader

<img src="docs/media/page-turn.webp" alt="Dragging a page of Moby-Dick: the corner lifts, curls across the spine and lands on the next spread" width="100%">

Pages turn with a paper curl you can drag from the corner. The turning leaf shows the next page on its back and passes over a shaded, curved spine. The page blocks on either side grow and shrink as you read, in step with the turn. A tap on the edge or the arrow keys turns pages too, with a soft page sound. Slide and fade are there if you prefer them.

<table>
<tr>
<td width="50%"><img src="docs/media/reader.webp" alt="Moby-Dick open as a two-page spread on the Paper theme, with a yellow highlight on Call me Ishmael"><br><sub><b>Paper</b>: two-page spreads on wide screens, single pages on phones</sub></td>
<td width="50%"><img src="docs/media/reader-night.webp" alt="The same spread in the Night theme"><br><sub><b>Night</b>, one of six themes: Paper, Sepia, Cream, Night, Black and Contrast</sub></td>
</tr>
<tr>
<td><img src="docs/media/reader-type.webp" alt="The Type and layout panel with reading presets"><br><sub><b>Type &amp; layout</b>: presets (Comfortable, Dyslexia-friendly, Low vision, Focus), size, typeface, spacing, margins and more</sub></td>
<td><img src="docs/media/companion.webp" alt="The companion answering Who is Queequeg with quoted, cited passages"><br><sub><b>Companion</b>: answers from the pages you've read, quoting each page it used. No language model.</sub></td>
</tr>
<tr>
<td><img src="docs/media/reader-contents.webp" alt="Contents panel showing the highlights in this book"><br><sub><b>Contents</b>: chapters, ribbons, highlights and saved words, with unread chapter titles hidden</sub></td>
<td><img src="docs/media/reader-menu.webp" alt="The reading menu with the scrubber, Contents, Type, Companion and Read aloud"><br><sub><b>Reading menu</b>: tap the page for the scrubber, search, read aloud, notes and more</sub></td>
</tr>
</table>

<details>
<summary><b>Everything the reader does</b></summary>

- Imports EPUB, PDF, TXT, Markdown, HTML and DOCX.
- Highlights in five colours, notes, bookmarks with silk ribbons, and undo (two-finger tap, shake or Ctrl Z).
- Search inside the book, with results past your furthest point hidden behind a spoiler gate.
- A built-in offline dictionary picks the meaning that fits the sentence. Translate uses the browser's own translator where there is one.
- Read aloud highlights each word as it's spoken and turns pages by itself.
- Focus mode dims every paragraph but the one you're on. Bionic-style emphasis is available as a reading aid.
- Footnotes, links and images open in place.
- Documents show as sheets of paper (A4, Letter, Legal, A5) that flip up like a clipped stack, or switch to the original layout of a PDF, EPUB or HTML file.
- The companion also gives people and places, a recap when you come back after a few days, a timeline and a map of who knows whom, all worked out from the text on your device.

</details>

<br>

## The reading room

<img src="docs/media/room-walk.webp" alt="Looking around the 3D reading room: bookcases, a fireplace, a reading table, the owl and a card catalogue" width="100%">

A 3D library rendered live with WebGL2, with shadows, lamplight, a crackling fire and dust in the light. Day, golden hour and night follow your clock, and rain, storms, snow or fog show at the windows, or your area's live weather if you turn it on.

- **Your books on the shelves.** Bookcases hold what you're reading, what's new, what you've finished, the classics and your own shelves. Take a book down to read it. Reading wears its spine, unopened books gather dust, and paper flags and ribbons stick out where your highlights and bookmarks are.
- **The owl is the librarian.** Ask where anything is, or what's inside your books, even with typos, and it walks you there. The owl's exam quizzes you on your own highlights.
- **The archive cabinet** keeps documents in labelled drawers.
- **A lever opens the secret room**, behind Windows Hello, Touch ID or a PIN. Books kept there disappear from everywhere else.

<br>

## Your library

<table>
<tr>
<td width="50%"><img src="docs/media/library.webp" alt="The library grid with Moby-Dick, Sherlock Holmes, Alice, Dracula, Frankenstein and Pride and Prejudice"><br><sub><b>Library</b>: search, sort and filter; books without a cover get a cloth binding</sub></td>
<td width="50%"><img src="docs/media/discover.webp" alt="Discover, showing free classics from Project Gutenberg by genre"><br><sub><b>Discover</b>: 70,000 free books from Project Gutenberg, by genre</sub></td>
</tr>
<tr>
<td><img src="docs/media/notebook.webp" alt="The notebook listing highlights with notes from several books"><br><sub><b>Notebook</b>: every highlight, note and saved word from every book; export to Markdown or CSV</sub></td>
<td><img src="docs/media/insights.webp" alt="Insights with a goal ring, streaks, reading pace and a year heatmap"><br><sub><b>Insights</b>: daily goal, streaks, your pace in words per minute, a year heatmap and finish dates</sub></td>
</tr>
<tr>
<td><img src="docs/media/shelves.webp" alt="Shelves page with Reading, Finished, Sea stories, Favourites and Gothic nights"><br><sub><b>Shelves</b>: group books your way; each shelf becomes a bookcase in the room</sub></td>
<td><img src="docs/media/groups.webp" alt="Study groups explaining the Owner, Editor, Reader and Guest roles"><br><sub><b>Study groups</b>: share shelves with a class or reading circle, end-to-end encrypted</sub></td>
</tr>
</table>

**Remembering what you read.** A daily review turns your highlights into fill-in-the-gap and which-book questions on a spaced schedule (10 minutes, a day, 3 days, a week, 3 weeks), and Home brings one highlight back each day.

<br>

## Light and dark

The app comes in a lamp-lit dark theme and a warm-paper light theme, or it follows your system. Switch with the sun and moon button by the logo, in **Settings → Appearance**, or from the command palette. Every control has the same quiet hover, press and focus states in both.

<table>
<tr>
<td width="50%"><img src="docs/media/library-light.webp" alt="The library in the light theme"></td>
<td width="50%"><img src="docs/media/insights-light.webp" alt="Insights in the light theme"></td>
</tr>
</table>

<br>

## On your phone

<img src="docs/media/phones.webp" alt="Aura on four phones: Home, the reader on Sepia, Insights and the Library" width="100%">

Every screen is checked from a 320 px phone to a 2560 px ultra-wide monitor. On phones, the sidebar becomes a bottom bar and the reader shows single pages. Install Aura from the browser and it opens in its own window and works offline.

<br>

## Made for laptops

<img src="docs/media/palette.webp" alt="The command palette searching for whale across books, classics and the text of every book" width="100%">

- **Command palette (Ctrl K or ⌘K).** Open any book, jump to a chapter, find a highlight, change a setting or start a session. Its last line searches inside every book at once.
- **Notes beside the page.** On wide screens, the book's highlights and a notes pad sit to the right of the page.
- **Focus sessions.** A quiet timer with rain, fireplace, café, wind or deep-noise ambience, and a summary at the end.
- **Pop-out reader.** A small always-on-top window, so you can read while you work.
- **Read it later.** Paste a link anywhere and Aura saves the article as clean text.
- **Trackpad.** Two-finger swipe turns a page; pinch changes the type size.

<details>
<summary><b>Keyboard shortcuts</b></summary>

| Anywhere | |
|---|---|
| `Ctrl K` | Command palette |
| `g h` · `g l` · `g n` · `g i` | Home · Library · Notebook · Insights |
| `c` | Continue reading |
| `/` | Search |
| `Ctrl O` | Add books |
| `?` | Every shortcut |

| In a book | |
|---|---|
| `→` `Space` `PgDn` / `←` `PgUp` | Next / previous page |
| `M` · `T` · `A` · `C` | Menu · Contents · Type & layout · Companion |
| `/` or `Ctrl F`, then `N` / `Shift N` | Search, next / previous match |
| `B` · `H` · `D` · `X` | Ribbon · Highlight · Define · Explain |
| `R` | Read aloud / pause |
| `F` | Focus mode (`↑` `↓` move between paragraphs) |
| `N` · `S` · `P` | Notes beside the page · Focus session · Pop-out reader |
| `O` | Original layout |
| `Ctrl Z` | Undo |
| `Ctrl +` / `Ctrl −` | Type size |
| `Home` / `End` | Start / furthest point read |
| `Backspace` | Back to where you were |
| `Esc` | Close, or back to the library |

</details>

<br>

## Accounts and privacy

<img src="docs/media/accounts.webp" alt="The log-in screen with Continue with Google and email" width="100%">

An account is optional. Without one, your books, highlights and progress stay in this browser. Log in, by email or with Google, and an **end-to-end encrypted** copy follows you to every browser you use: the book files, highlights, notes, bookmarks, saved words, reading positions and shelves. Aura syncs when it opens, shortly after changes, when you leave a book and every ten minutes.

**The server can't read your library.**
- Your browser stretches your password with PBKDF2 (600,000 rounds, salted with your email) and splits the result into two keys.
- The first key proves it's you. The server stores only a salted hash of it (the slow part already happened in your browser).
- The second key locks a random 256-bit data key, which encrypts your library and every book file with AES-GCM before anything is uploaded.
- Repeated wrong passwords are slowed down.

**Sign in with Google** only proves who you are. Your library is still locked by a passphrase only you know, which you enter once on each new device. The server checks Google's signed token against Google's published keys and never sees a Google password.

**Syncing is light.** Your browser keeps the last copy of your library it saw, so a sync where nothing changed is a single request of about 200 bytes. Book files go up and down only when they're new, and uploads stream straight into storage.

**There is no password-reset email**, because nobody else can unlock your library. You get a recovery code when you sign up. Keep it somewhere safe; you can view it again from your account page.

**Without an account**, you can still sync through one encrypted file in a folder you choose (Settings → Sync across devices), and it works with Aura for Android. **Study groups** share shelves and drawers through a folder you already share (Google Drive, OneDrive, Dropbox or a network drive), end-to-end encrypted, with signed changes, four roles, invites, join requests and a discussion thread for every document.

<br>

## Put it online

The official copy runs at **[aura.prags-codes.workers.dev](https://aura.prags-codes.workers.dev)**.

Aura runs free on **Cloudflare**: the app is served from Cloudflare's network, and accounts use its free database (D1) and file storage (R2). Connect this repository in the Cloudflare dashboard and every push to `main` goes live in about a minute, while every push to `dev` gets its own preview address. The first deploy creates the database and the storage by itself.

**[DEPLOY.md](DEPLOY.md)** walks through it step by step, along with Google sign-in, backups and monitoring.

Nothing ties Aura to Cloudflare. The server is one set of web-standard handlers that reach storage only through two small adapters, so the same code also runs on Node on any computer or server (`npm start`), and moving takes one command:

```sh
node tools/migrate.mjs --from https://your-old-address --to https://your-new-address
```

It copies every account, encrypted library and book file, and people stay signed in. Pointed at a folder, the same command makes a backup.

<details>
<summary><b>Settings</b></summary>

| Variable | What it does | Default |
|---|---|---|
| `AURA_QUOTA_MB` | Storage for each account | 500 on Cloudflare, 2048 on Node |
| `AURA_MAX_FILE_MB` | Largest book file kept on the server | 95 on Cloudflare, 200 on Node |
| `AURA_TOTAL_MB` | Stop taking new books once the server holds this much | 9000 on Cloudflare, no limit on Node |
| `AURA_GOOGLE_CLIENT_ID` | Your own Google OAuth client, or empty to turn Google sign-in off | Aura's client |
| `AURA_ADMIN_TOKEN` | Turns on moving and backing up the server (24 characters or more) | off |
| `AURA_ORIGINS` | Other addresses allowed to use this server, if the app lives elsewhere | none |
| `AURA_DATA` | Node only: where accounts are kept | `aura-data/` |
| `AURA_HOST`, `PORT` | Node only: address and port to listen on | `127.0.0.1`, `8090` |

To open a Node server to other people, run `npm start -- 8090 --host 0.0.0.0` behind HTTPS. Browsers only allow Aura's encryption on `https://` or `localhost`.

</details>

<br>

## How it's built

No frameworks, no bundler and no runtime dependencies: native ES modules, IndexedDB, Web Crypto, WebGL2 and a service worker. The server is about 1,400 lines of dependency-free JavaScript written only with web-standard APIs, so it runs unchanged on Cloudflare Workers and Node (and Deno or Bun with a connector).

```text
index.html            the app shell
server/core.js        the accounts API: sign-up, log-in, Google, devices, the encrypted library and book files
server/proxy.js       free classics, catalogue search and saved articles
server/store/         storage adapters: D1 and R2 on Cloudflare, SQLite and a folder on Node
server/worker.js      the Cloudflare entry point     server/node.js   the Node server (npm start)
server/schema.js      the database tables and their numbered migrations
tests/                one API contract run on Node and inside Cloudflare's runtime, plus app checks
_headers              security headers, read by Cloudflare and the Node server alike
wrangler.toml         the Cloudflare setup        DEPLOY.md   putting Aura online
privacy.html          the privacy policy          terms.html  the terms
sw.js                 offline cache
css/                  app, reader and room styles
js/main.js            routing and start-up
js/core/              the book model, indexing, companion, dictionary, librarian, memory, sync, account and group crypto
js/ingest/            readers for EPUB, PDF, DOCX, HTML, Markdown and text
js/data/              IndexedDB storage, library store, full-text search, sync, account sync, classics
js/reader/            pagination, page curl, rendering, panels, speech, sound, and the desk (notes dock, focus sessions, pop-out)
js/room/              the 3D reading room, its screens and the secret room
js/ui/                home, library, discover, shelves, notebook, insights, palette, articles, account, settings and study groups
assets/               fonts, dictionary shards, images, licences and the logo artwork (assets/brand)
vendor/pdfjs/         pdf.js, for PDFs
tools/                migrate.mjs (move or back up a server), and builders for the dictionary and app icons
docs/media/           the screenshots and animations in this README
```

**Tests.** `npm test` runs the accounts contract against the Node server, checks the offline cache, the security policy and every import, and moves a whole server through a backup. `AURA_CF_TEST=1 node --test tests/cloudflare.test.mjs` runs the same contract inside Cloudflare's runtime. GitHub runs both on every push.

**Branches.** `main` is the stable version and what's live. New work happens on `dev`, which gets its own preview address, and is merged into `main` when it's ready. When releasing, raise the version in both `package.json` and `sw.js` (a test checks they match): that's how installed copies know to update.

<br>

## Licences

- Cormorant Garamond and Inter, under the SIL Open Font License.
- WordNet 3.0, © 2006 Princeton University, and Webster's Revised Unabridged Dictionary (1913), in the public domain.
- pdf.js, © Mozilla, under the Apache License 2.0.
- Books shown in the screenshots are public-domain texts from Project Gutenberg.

The full licence texts are in `assets/licenses` and `vendor/pdfjs/LICENSE`.

<div align="center">
<br>
<img src="assets/img/emblem.svg" width="40" alt="">
<br>
<sub>Made for readers by <a href="https://github.com/PragyanshSuman">PragyanshSuman</a>.</sub>
</div>
