# Aura for the web

Aura is a reading app that understands the book you're in and never spoils it. This is the web version: the same library, reader, companion, reading room and study groups as the Android app, running entirely in your browser.

Everything stays on your device. Books, highlights, notes and reading positions are kept in the browser's own storage. There are no accounts, no servers of ours, no ads and no trackers.

## Run it

Aura is plain HTML, CSS and JavaScript, with no build step and no dependencies to install.

```sh
python serve.py
```

Then open <http://localhost:8090>. Any static web server also works, for example `python -m http.server`. `serve.py` adds one thing: it fetches free classics from Project Gutenberg on the browser's behalf, because Gutenberg doesn't allow downloads made directly from other websites. Without it, search still works, and you can download an EPUB from gutenberg.org and drop it in.

Open the page in Chrome or Edge to get everything. Firefox and Safari run the reader and library fully, but can't open folders, which sync and study groups need.

Aura installs as an app from the browser's address bar. Once installed it works offline, opens EPUB, PDF and other book files from your system, and accepts things shared to it.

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
- Type settings: presets, size, typeface, weight, line height, margins, spacing, justification, hyphenation, columns, focus mode and bionic reading.
- Highlights in five colours, notes, bookmarks with silk ribbons, and undo (two-finger tap or shake).
- Contents shows chapters, page numbers, ribbons, highlights and saved words.
- Search inside the book, with results past your furthest point hidden behind a spoiler gate.
- A built-in offline dictionary picks the sense that fits the sentence. Translate uses the browser's built-in translator where there is one, and offers Google Translate otherwise.
- Read aloud highlights each word as it's spoken and turns pages by itself.
- Footnotes, links and images open in place.
- Documents show as paper sheets (A4, Letter, Legal, A5), and you can switch to the original layout of a PDF, EPUB or HTML file.
- Keyboard shortcuts throughout; press `?` while reading.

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
serve.py              local server, with the Gutenberg helper
sw.js                 offline cache
css/                  app, reader and room styles
js/main.js            routing and start-up
js/core/              the book model, indexing, companion, dictionary, librarian, memory, sync and group crypto
js/ingest/            readers for EPUB, PDF, DOCX, HTML, Markdown and text
js/data/              IndexedDB storage, library store, sync, classics
js/reader/            pagination, page curl, rendering, panels, speech and sound
js/room/              the 3D reading room, its screens and the secret room
js/ui/                home, library, discover, shelves, settings and study groups
assets/               fonts, dictionary shards, images and licences
vendor/pdfjs/         pdf.js, for PDFs
tools/                builds the dictionary shards
```

## Licences

- Cormorant Garamond and Inter, under the SIL Open Font License.
- WordNet 3.0, © 2006 Princeton University, and Webster's Revised Unabridged Dictionary (1913), in the public domain.
- pdf.js, © Mozilla, under the Apache License 2.0.

The full texts are in `assets/licenses` and `vendor/pdfjs/LICENSE`.
