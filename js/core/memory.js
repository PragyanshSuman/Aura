// Highlights, the word list, bookmarks, spaced resurfacing, the owl's exam, and exports
// (Markdown, Obsidian, Notion via Markdown, Readwise CSV).
import { bookLength } from "./model.js";
import * as T from "./textutil.js";

export const HighlightColor = Object.freeze({ YELLOW: "YELLOW", BLUE: "BLUE", PINK: "PINK", GREEN: "GREEN", ORANGE: "ORANGE" });
/** Okabe–Ito-derived palette: distinguishable with colour blindness. */
export const HIGHLIGHT_RGB = { YELLOW: "#F0E442", BLUE: "#56B4E9", PINK: "#CC79A7", GREEN: "#009E73", ORANGE: "#E69F00" };

export const emptyAnnotations = () => ({ highlights: [], words: [], bookmarks: [], deleted: [] });
export const uid = (p = "") => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const DAY = 86400000;
const intervalDays = (n) => (n === 0 ? 1 : n === 1 ? 3 : n === 2 ? 7 : n === 3 ? 16 : 35 * (n - 3));

export const Resurface = {
  /** The most overdue highlight on an expanding schedule (1, 3, 7, 16, 35… days); skips the last day. */
  pick(all, now) {
    let best = null, bv = -1;
    for (const item of all) {
      const h = item.highlight;
      if (now - h.created <= DAY) continue;
      const last = h.lastResurfaced || h.created;
      const over = now - (last + intervalDays(h.resurfaceCount || 0) * DAY);
      if (over >= 0 && over > bv) { bv = over; best = item; }
    }
    return best;
  },
};

// ---- the owl's exam (Leitner boxes)
const INTERVALS = [0, 10 * 60000, 24 * 3600000, 3 * 24 * 3600000, 7 * 24 * 3600000, 21 * 24 * 3600000];
function seeded(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const shuffle = (arr, rnd) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const isUpper = (c) => !!c && c !== c.toLowerCase();

export const Quiz = {
  after(r = {}, correct, now) {
    const box = correct ? Math.min((r.box || 0) + 1, INTERVALS.length - 1) : 0;
    return { box, due: now + INTERVALS[box], right: (r.right || 0) + (correct ? 1 : 0), wrong: (r.wrong || 0) + (correct ? 0 : 1) };
  },
  keyWords(text) {
    const ws = (text.match(/[\p{L}][\p{L}'’-]{3,}/gu) || []).map((w) => w.replace(/^['’-]+|['’-]+$/g, ""));
    return ws.filter((w) => w.length >= 5 && !T.STOPWORDS.has(T.normalise(w)))
      .sort((a, b) => (isUpper(b[0]) && text.indexOf(b) > 0) - (isUpper(a[0]) && text.indexOf(a) > 0) || b.length - a.length);
  },
  /** sources: [{id,text,bookId,bookTitle,position}] → questions */
  deck(sources, recall, now, count = 10, seed = now & 0x7fffffff) {
    const usable = sources.filter((s) => s.text.length >= 30 && s.text.length <= 600);
    if (usable.length < 2) return [];
    const rnd = seeded(seed);
    const due = (s) => recall[s.id]?.due ?? 0;
    const ordered = [...usable.filter((s) => due(s) <= now).sort((a, b) => (recall[a.id]?.box ?? -1) - (recall[b.id]?.box ?? -1)),
      ...usable.filter((s) => due(s) > now).sort((a, b) => due(a) - due(b))];
    const seen = new Set(), pool = [];
    for (const s of usable) for (const w of this.keyWords(s.text).slice(0, 3)) if (!seen.has(w.toLowerCase())) { seen.add(w.toLowerCase()); pool.push(w); }
    const titles = [...new Set(usable.map((s) => s.bookTitle))];
    const out = [];
    ordered.forEach((s, i) => {
      if (out.length >= count) return;
      if (titles.length >= 4 && i % 3 === 2) {
        const decoys = shuffle(titles.filter((t) => t !== s.bookTitle), rnd).slice(0, 3);
        const choices = shuffle([...decoys, s.bookTitle], rnd);
        out.push({ kind: "WHICH_BOOK", prompt: `Which book is this from?\n\n“${s.text.trim().slice(0, 260)}”`, choices, answer: choices.indexOf(s.bookTitle), source: s });
        return;
      }
      const word = this.keyWords(s.text)[0];
      if (!word) return;
      const decoys = pool.filter((w) => w.toLowerCase() !== word.toLowerCase() && isUpper(w[0]) === isUpper(word[0]))
        .map((w) => [w, Math.abs(w.length - word.length) + Math.floor(rnd() * 3)]).sort((a, b) => a[1] - b[1]).slice(0, 3).map((x) => x[0]);
      if (decoys.length < 3) return;
      const esc = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const blanked = s.text.trim().replace(new RegExp(`\\b${esc}\\b`, "gi"), "_____");
      const choices = shuffle([...decoys, word], rnd);
      out.push({ kind: "CLOZE", prompt: `Fill the gap — from “${s.bookTitle}”:\n\n“${blanked.slice(0, 300)}”`, choices, answer: choices.indexOf(word), source: s });
    });
    return out;
  },
};

// ---- exports
const byPos = (a, b) => a.block - b.block || a.start - b.start;

export const Export = {
  markdown(book, ann, obsidian = false) {
    let sb = "";
    if (obsidian) {
      sb += "---\n" + `title: "${book.meta.title.replace(/"/g, "'")}"\n`;
      if (book.meta.author) sb += `author: "${book.meta.author.replace(/"/g, "'")}"\n`;
      sb += "source: Aura\ntags: [book, highlights]\n---\n\n";
    }
    sb += `# ${book.meta.title}\n`;
    if (book.meta.author) sb += `*${book.meta.author}*\n`;
    sb += "\n";
    const bySection = new Map();
    for (const h of [...ann.highlights].sort(byPos)) {
      const sec = book.blocks[h.block]?.section ?? 0;
      if (!bySection.has(sec)) bySection.set(sec, []);
      bySection.get(sec).push(h);
    }
    for (const sec of [...bySection.keys()].sort((a, b) => a - b)) {
      sb += `## ${book.sections[sec]?.title ?? `Section ${sec + 1}`}\n\n`;
      for (const h of bySection.get(sec)) {
        sb += "> " + h.text.replace(/\n/g, "\n> ") + "\n";
        if (h.note?.trim()) sb += "\n" + h.note.trim() + "\n";
        if (obsidian) sb += `\n#highlight/${h.color.toLowerCase()}\n`;
        sb += "\n";
      }
    }
    if (ann.words.length) {
      sb += "## Word list\n\n";
      for (const w of ann.words) sb += `- **${w.word}** — ${w.sentence}\n`;
    }
    return sb;
  },
  readwiseCsv(book, ann) {
    const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
    let sb = "Highlight,Title,Author,URL,Note,Location,Date\n";
    const total = Math.max(1, bookLength(book));
    for (const h of [...ann.highlights].sort(byPos)) {
      const pos = (book.blocks[h.block]?.start ?? 0) + h.start;
      const date = new Date(h.created).toISOString().replace("T", " ").split(".")[0];
      sb += [q(h.text), q(book.meta.title), q(book.meta.author || ""), "", q(h.note || ""), Math.floor((pos * 10000) / total), date].join(",") + "\n";
    }
    return sb;
  },
};
