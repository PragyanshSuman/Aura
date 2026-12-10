# Aura for the web

Aura is a reading app that understands the book you're in and never spoils it. This is the web version: the same library, reader, companion, reading room and study groups as the Android app, running entirely in your browser.

Your books, highlights, notes and reading positions are kept in the browser's own storage. An Aura account is optional: log in and an end-to-end encrypted copy follows you to every browser you use. There are no ads and no trackers.

## Run it

Aura is plain HTML, CSS and JavaScript, with no build step and no dependencies to install.

```sh
python serve.py
```

Then open <http://localhost:8090>. Any static web server also works, for example `python -m http.server`, but `serve.py` adds three things:
- Accounts: sign up, log in, and an encrypted copy of your library on the server (see [Accounts](#accounts)). Without `serve.py` the app works without accounts.
- It fetches free classics from Project Gutenberg on the browser's behalf, because Gutenberg doesn't allow downloads made directly from other websites.
- It fetches web pages for "Save an article", for the same reason. It only fetches public web pages, never this computer or your local network.

Without `serve.py`, Gutenberg search still works, and you can download an EPUB from gutenberg.org and drop it in, or paste an article's text.

Open the page in Chrome or Edge to get everything. Firefox and Safari run the reader and library fully, but can't open folders, which sync and study groups need.

Aura installs as an app from the browser's address bar. Once installed it works offline, opens EPUB, PDF and other book files from your system, and accepts things shared to it.

## Accounts

The first time you open Aura, it offers to create a free account, or you can start reading without one. You can log in later from the sidebar, from Home, from Settings or from the command palette.

- **What syncs:** everything you'd expect to find on another device.
  - Your books, including the files themselves.
  - Highlights, notes, bookmarks and saved words.
  - Where you are in each book, shelves and finished books.
  - Books you delete are removed everywhere.

  Aura syncs when it opens, shortly after you change something, when you leave a book or switch tabs, and every ten minutes.
- **Devices:** see every browser logged into your account, sign one out, or sign out all the others.
- **Security:** the server never sees your password, and it can't read your library.
  - The browser stretches your password with PBKDF2 (600,000 rounds, salted with your email) and splits the result into two keys:
    - The first key proves it's you. The server stores only a scrypt hash of it.
    - The second key locks a random 256-bit data key, which encrypts your library and book files with AES-GCM before anything is uploaded.
  - Repeated wrong passwords are slowed down.
- **Sign in with Google:** Google only proves who you are, and your library is still locked by a passphrase only you know.
  - Someone new to Aura chooses a library passphrase once. It also works as their Aura password with the same email.
  - On each new device, they sign in with Google and enter the passphrase once to unlock their library.
  - An existing account with the same email is linked automatically. Google can also be connected or turned off from the account page.
  - The server checks Google's signed sign-in token itself, against Google's published keys, and never sees a Google password.
  - Google's sign-in script only loads on the log-in screens.
- **Recovery code:** because nobody else can unlock your library, there is no password-reset email. You're shown a recovery code when you sign up. It can set a new password if you forget yours. You can see it again from your account page by entering your password.
- **Account page:**
  - Change your name or password.
  - See how much of your storage you've used.
  - Delete your account.
  - Log out, and choose whether to keep your books in this browser or remove them (useful on a shared computer).

Accounts are kept in `aura-data/aura.db`, a single SQLite file. It's ignored by git. To let other people use your server:
- Run `python serve.py 8090 --host 0.0.0.0` behind HTTPS. Browsers only allow Aura's encryption on `https://` addresses or on `localhost`.
- Set `AURA_DATA` to choose where accounts are kept.
- Set `AURA_QUOTA_MB` to change each account's storage (2048 MB by default).
- Set `AURA_GOOGLE_CLIENT_ID` to use your own Google OAuth client, or set it to an empty value to turn Google sign-in off. Every address Aura is opened from, such as `http://localhost:8090` or your `https://` domain, must be listed under **Authorized JavaScript origins** for that client in Google Cloud.

The older encrypted sync file still works without an account (Settings, Sync across devices). It also works with the Android app.

## Made for laptops

- **Command palette (Ctrl K, or ⌘K on a Mac).** Open any book, jump to a chapter, find a highlight, change a setting or start a session, all from the keyboard. Its last line searches inside every book at once.
- **Keyboard everywhere.**
  - Getting around: `g h`, `g l`, `g n` and `g i` go to Home, Library, Notebook and Insights; `c` continues reading; `/` searches; `Ctrl O` adds books; `?` lists every shortcut.
  - In a book: `N` opens notes, `S` starts a focus session, `P` pops out the reader.
- **Notes beside the page.** On wide screens, this book's highlights (each with its own note) and a notes pad sit to the right of the page.
- **Focus sessions.** A quiet timer with rain, fireplace, café, wind or deep-noise ambience, made in the browser. Each session ends with a summary.
- **Pop-out reader.** A small always-on-top window, so you can keep reading while you work. When you close it, the book picks up where you stopped.
- **Read it later.** Paste a link, on Home, in Library or with Ctrl V anywhere, and Aura saves the article as clean text. Pasted text becomes a document.
- **Trackpad.** A two-finger swipe turns one page; pinch changes the type size.
- **A daily habit.**
  - A daily goal ring and streaks.
  - A year heatmap.
  - Your own reading pace, which makes "time left" and "when you'll finish" estimates match you.
  - Today's review of your highlights, with the number due shown on the installed app's icon.
- **Install it.** Installed, Aura opens in its own window from the taskbar or dock, with shortcuts to Continue, Review, Notebook and Save an article.

## What's in it

**Library**
- Imports EPUB, PDF, TXT, Markdown, HTML and DOCX: drop files anywhere, pick them, or open them with Aura.
- Home shows a greeting, a quote of the day, the book you're reading, your week's reading with your streak, and a highlight brought back from your notes.
- Search, sort and filter the library, and arrange books on shelves.
- Covers come from the book; books without one get a cloth binding generated for them.
- Discover offers free classics from Project Gutenberg, with search and genres.
- You can export everything, or delete everything, at any time.

**Reader**
- Pages turn with a real paper curl (drag it, or tap the edges), with a soft page sound and a light haptic tick. Slide and fade are alternatives.
- Two-page spreads on wide screens, single pages on phones.
- Six themes (Paper, Sepia, Cream, Night, Black, Contrast), with optional paper texture.
- The app itself comes in a dark theme and a light (warm paper) theme, or follows the system. Switch with the sun/moon button next to the logo, in Settings → Appearance → App theme, or from the command palette. The reading themes above are separate, and the reading room always keeps its lamp-lit look.
- Type settings: presets, size, typeface, weight, line height, margins, spacing, justification, hyphenation, columns, focus mode and bionic reading.
- Highlights in five colours, notes, bookmarks with silk ribbons, and undo (two-finger tap or shake).
- Contents shows chapters, page numbers, ribbons, highlights and saved words.
- Search inside the book, with results past your furthest point hidden behind a spoiler gate.
- A built-in offline dictionary picks the sense that fits the sentence. Translate uses the browser's built-in translator where there is one, and offers Google Translate otherwise.
- Read aloud highlights each word as it's spoken and turns pages by itself.
- Footnotes, links and images open in place.
- Documents show as paper sheets (A4, Letter, Legal, A5), and you can switch to the original layout of a PDF, EPUB or HTML file.
- Keyboard shortcuts throughout; press `?` while reading.

**Notebook and review**
- Every highlight, note and saved word from every book, in one place: search, filter by book or colour, edit notes, copy as a quote.
- Export everything as Markdown for Obsidian, Notion or Logseq, and saved words as CSV.
- A daily review turns your highlights into fill-in-the-gap and which-book questions, on a spaced schedule (10 minutes, a day, 3 days, a week, 3 weeks). Answer with keys 1 to 4.

**Insights**
- Daily goal, current and best streak, minutes this week and this year, words per minute, books finished, focus sessions and words read.
- A heatmap of your year in reading, and when you'll finish each book at your pace.

**Companion**
- Answers questions about the book using only the pages you've read, with citations. The spoiler dial sets how strict it is.
- People and places, a recap when you come back after a few days, a timeline, and a map of who knows whom.
- No language model: everything is worked out from the text on your device.

**Reading room**
- A 3D library you walk around, rendered live with WebGL2: shadows, lamplight, fire, dust, day, golden hour and night, with rain, storms, snow, fog or your area's live weather.
- Bookcases hold what you're reading, what's new, what you've finished, the classics and your own shelves. Rename any bookcase by tapping its nameplate. More wings open as your shelves grow.
- Take a book from the shelf to read it. Reading wears its spine, unopened books gather dust, and paper flags and ribbons mark your highlights and bookmarks.
- The archive cabinet keeps documents in labelled drawers.
- The owl is the librarian: ask where anything is, or what's inside your books, and it walks you there. The owl's exam quizzes you on your own highlights, using spaced repetition.
- A lever opens the secret room, behind your device unlock (Windows Hello, Touch ID, fingerprint or face) or a PIN. Books hidden there disappear from everywhere else.

**Study groups**
- Share shelves and drawers with a class, a reading circle or a team, through a folder you already share (Google Drive, OneDrive, Dropbox or a network drive).
- End-to-end encrypted, with signed changes and four roles: Owner, Editor, Reader and Guest.
- Invites, join requests, per-shelf access and a discussion thread for every document.
- Works with groups made in Aura for Android.

**Sync**
- Keeps your place, highlights and notes in step across devices, through one encrypted file in a folder you choose, protected by a passphrase only you know.
- The file format matches the Android app. You can also merge by hand: download a merged file, then upload it anywhere.

## How it's put together

```
index.html            the app shell
serve.py              local server: Gutenberg and article helpers, and the accounts API
accounts.py           accounts, sessions and the encrypted library (SQLite)
sw.js                 offline cache
css/                  app, reader and room styles
js/main.js            routing and start-up
js/core/              the book model, indexing, companion, dictionary, librarian, memory, sync, account and group crypto
js/ingest/            readers for EPUB, PDF, DOCX, HTML, Markdown and text
js/data/              IndexedDB storage, library store, full-text search, sync, account sync, classics
js/reader/            pagination, page curl, rendering, panels, speech, sound, and the desk (notes dock, focus sessions, pop-out)
js/room/              the 3D reading room, its screens and the secret room
js/ui/                home, library, discover, shelves, notebook, insights, palette, articles, account, settings and study groups
assets/               fonts, dictionary shards, images, licences, and the logo artwork (assets/brand)
vendor/pdfjs/         pdf.js, for PDFs
tools/                builds the dictionary shards, and every app icon from the logo (make_icons.py)
```

## Licences

- Cormorant Garamond and Inter, under the SIL Open Font License.
- WordNet 3.0, © 2006 Princeton University, and Webster's Revised Unabridged Dictionary (1913), in the public domain.
- pdf.js, © Mozilla, under the Apache License 2.0.

The full texts are in `assets/licenses` and `vendor/pdfjs/LICENSE`.
