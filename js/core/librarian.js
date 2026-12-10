// The librarian: understands plain questions about your library and answers from the
// catalogue and the full text of every book and document. No language model: a small grammar
// of intents, forgiving title matching (typos, word order, missing words) and BM25 over passages.
import { fold, splitPassages } from "./index.js";
import { bookText } from "./model.js";
import * as T from "./textutil.js";

export const PlaceKind = Object.freeze({ SHELF: "SHELF", DRAWER: "DRAWER", ELSEWHERE: "ELSEWHERE" });

export function describePlace(p) {
  if (p.kind === PlaceKind.SHELF) return `on the “${p.name}” bookcase` + (p.detail ? `, ${p.detail}` : "") + (p.wing ? ` in the ${p.wing}` : "");
  if (p.kind === PlaceKind.DRAWER) return `in the “${p.name}” drawer of the archive cabinet` + (p.detail ? ` (${p.detail})` : "") + (p.wing ? ` in the ${p.wing}` : "");
  return "in your library";
}

/** A compact full-text index of one book: passages and, per term, the passages containing it. */
export const TextIndex = {
  build(book) {
    const passages = splitPassages(book);
    const spans = new Array(passages.length * 2), lengths = new Array(passages.length), postings = {};
    passages.forEach((p, i) => {
      spans[i * 2] = p.start; spans[i * 2 + 1] = p.end;
      const ts = T.terms(bookText(book, p.start, p.end));
      lengths[i] = ts.length;
      for (const t of ts) (postings[t] ||= []).push(i);
    });
    return { version: 1, spans, lengths, postings };
  },
  /** BM25: [[passage, score, matchedTerms]] best first. */
  search(ix, terms, limit = 3) {
    const count = ix.lengths.length;
    if (!count || !terms.length) return [];
    const avg = Math.max(1, ix.lengths.reduce((a, b) => a + b, 0) / count);
    const score = new Map(), matched = new Map();
    for (const t of new Set(terms)) {
      const post = ix.postings[t];
      if (!post) continue;
      const tf = new Map();
      for (const p of post) tf.set(p, (tf.get(p) || 0) + 1);
      const idf = Math.log(1 + (count - tf.size + 0.5) / (tf.size + 0.5));
      for (const [p, f] of tf) {
        const s = (idf * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * ix.lengths[p]) / avg));
        score.set(p, (score.get(p) || 0) + s);
        matched.set(p, (matched.get(p) || 0) + 1);
      }
    }
    return [...score.entries()].map(([p, s]) => [p, s, matched.get(p) || 0]).sort((a, b) => b[2] - a[2] || b[1] - a[1]).slice(0, limit);
  },
};

const STOP = new Set(["the", "a", "an", "of", "and"]);
export const words = (s) => fold(s).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w && !STOP.has(w));
const trigrams = (s) => { const t = "  " + s + " "; const out = new Set(); for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3)); return out; };
export function trigramSim(a, b) {
  const x = trigrams(a), y = trigrams(b);
  if (!x.size || !y.size) return 0;
  let n = 0; for (const g of x) if (y.has(g)) n++;
  return (2 * n) / (x.size + y.size);
}
/** How well query names title, 0–1: word overlap blended with character trigrams so typos still match. */
export function similar(title, query) {
  const tw = words(title), qw = words(query);
  if (!tw.length || !qw.length) return 0;
  let hit = 0;
  for (const q of qw) {
    if (tw.includes(q)) hit += 1;
    else if (q.length >= 3 && tw.some((t) => t.startsWith(q))) hit += 0.85;
    else if (tw.some((t) => trigramSim(t, q) > 0.55)) hit += 0.7;
  }
  const recall = hit / qw.length, precision = hit / tw.length;
  const w = 0.75 * recall + 0.25 * Math.min(1, precision * 1.5);
  return Math.max(w, trigramSim(tw.join(" "), qw.join(" ")) * 0.95);
}
export function snippetOf(passage, terms) {
  const lower = passage.toLowerCase();
  let at = -1;
  for (const t of terms) { const i = lower.indexOf(t.slice(0, Math.max(3, t.length - 1))); if (i >= 0 && (at < 0 || i < at)) at = i; }
  if (at < 0) return [passage.slice(0, 160).trim() + "…", 0];
  let s = -1;
  for (const c of ".!?\n") s = Math.max(s, passage.lastIndexOf(c, at));
  s = s < 0 ? 0 : s + 1;
  let e = passage.length;
  for (const c of ".!?\n") { const i = passage.indexOf(c, at); if (i >= 0) e = Math.min(e, i + 1); }
  const raw = passage.slice(s, e).trim();
  return [raw.length > 220 ? raw.slice(0, 217) + "…" : raw, s];
}

const FILLER = /^(?:(?:please|can you|could you|would you|kindly|tell me|i want|i need|i'm looking for|im looking for|looking for|help me|me|where(?:'s| is| are)?|can i find|do i have|is there|find|search(?: for)?|look(?: for)?|locate|show(?: me)?|get|bring(?: me)?|take me to|my|the|a|an|book|books|document|documents|file|files|pdf|called|named|titled)\b\s*)+/;

export class Librarian {
  /** holdings: [{id,title,author,format,place,progress,finished,lastOpened,addedAt,length,collections}] */
  constructor(holdings, indexOf, slice) { this.holdings = holdings; this.indexOf = indexOf; this.slice = slice; }

  clean(s) {
    return s.replace(FILLER, "").replace(/\b(book|document|file|pdf|please|kept|stored|located|placed)\b/g, " ").replace(/\s+/g, " ").trim().replace(/^["'“”]+|["'“”]+$/g, "");
  }

  async ask(question) {
    const q = fold(question.trim()).toLowerCase().replace(/[?.! ]+$/, "");
    if (!q) return this.greet();
    if (!this.holdings.length) return { text: "Your shelves are empty so far — add a book or a document and I'll keep track of it for you.", findings: [], suggestions: ["What can you do?"] };
    if (/^(hi|hello|hey|namaste)( there)?$/.test(q)) return this.greet();
    if (q.includes("what can you") || q === "help") return this.help();
    if (/(where (did|was) i|what was i reading|continue|left off|carry on|resume)/.test(q)) return this.lastRead();
    if (/\b(unread|not (yet )?(read|started|opened)|haven'?t (read|opened|started))\b/.test(q)) return this.unread();
    if (/\b(finished|read already|i'?ve read|done reading|completed)\b/.test(q)) return this.finished();
    if (/\b(new|recent(ly)?|latest|just added)\b/.test(q) && !q.includes(" about ")) return this.recent();
    if (/\b(short|quick|small)\b.*\b(read|book|something)\b|something short/.test(q)) return this.short();

    const bym = /\b(?:by|written by|from author|author)\s+(.+)$/.exec(q);
    if (bym) {
      const who = this.clean(bym[1]);
      const hits = this.byAuthor(who);
      if (hits.length) return { text: hits.length === 1 ? `There's one by ${hits[0].holding.author}: “${hits[0].holding.title}”, ${describePlace(hits[0].holding.place)}.` : `${hits.length} by ${hits[0].holding.author || who}. The first is ${describePlace(hits[0].holding.place)}.`, findings: hits };
    }
    const fmt = this.formatOf(q);
    if (fmt) {
      const im = /\bin (?:the )?(.+?)(?: drawer| shelf| bookcase)?$/.exec(q);
      const inPlace = im ? this.clean(im[1]) : null;
      const hits = this.holdings.filter((h) => (fmt === "DOC" && h.format !== "EPUB") || h.format === fmt).filter((h) => !inPlace || similar(h.place.name, inPlace) > 0.5).map((h) => ({ holding: h, why: h.format }));
      if (hits.length) {
        const groups = new Map();
        for (const f of hits) { const k = f.holding.place.name; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); }
        const label = fmt === "DOC" ? "document" : fmt;
        const parts = [...groups.entries()].slice(0, 3).map(([p, l]) => { const d = l[0].holding.place.kind === PlaceKind.DRAWER; return `${l.length} ${d ? "in the" : "on the"} “${p}” ${d ? "drawer" : "bookcase"}.`; });
        return { text: `${hits.length} ${label}${hits.length === 1 ? "" : "s"}${inPlace ? ` in “${hits[0].holding.place.name}”` : ""}. ` + parts.join(" "), findings: hits.slice(0, 20) };
      }
    }
    const pm = /(?:what'?s|what is|show me|open|list)\s+(?:in|on)?\s*(?:the|my)?\s*(.+?)\s*(?:drawer|shelf|bookcase)$/.exec(q);
    if (pm) {
      const name = this.clean(pm[1]);
      const groups = new Map();
      for (const h of this.holdings) { if (!groups.has(h.place.name)) groups.set(h.place.name, []); groups.get(h.place.name).push(h); }
      let best = null, bs = 0.6;
      for (const [p, l] of groups) { const s = similar(p, name); if (s > bs) { bs = s; best = [p, l]; } }
      if (best) {
        const [p, list] = best;
        return { text: `The “${p}” ${list[0].place.kind === PlaceKind.DRAWER ? "drawer" : "bookcase"} holds ${list.length}: ` + list.slice(0, 4).map((h) => `“${h.title}”`).join(", ") + (list.length > 4 ? "…" : "."), findings: list.map((h) => ({ holding: h, why: "here" })) };
      }
    }
    const tm = /(?:about|mention(?:s|ing)?|talks? about|on the topic of|regarding|related to|containing|that says|with the word|explain(?:s|ing)?)\s+(.+)$/.exec(q);
    if (tm) return this.aboutTopic(this.clean(tm[1]));

    const what = this.clean(q);
    const titled = this.byTitle(what);
    if (titled.length && titled[0].score >= 0.55) {
      const top = titled[0];
      const text = titled.length > 1 && titled[1].score > top.score - 0.08
        ? `I found ${titled.length} that could be it. “${top.holding.title}” is ${describePlace(top.holding.place)}.`
        : `“${top.holding.title}”${top.holding.author ? ` by ${top.holding.author}` : ""} is ${describePlace(top.holding.place)}. Shall I take you there?`;
      return { text, findings: titled.slice(0, 6) };
    }
    const authors = this.byAuthor(what);
    if (authors.length && authors[0].score >= 0.6) return { text: `You have ${authors.length} by ${authors[0].holding.author}. The first is ${describePlace(authors[0].holding.place)}.`, findings: authors };
    const inside = await this.aboutTopic(what);
    if (inside.findings.length) return inside;
    if (titled.length) return { text: `I'm not sure, but “${titled[0].holding.title}” is the closest — ${describePlace(titled[0].holding.place)}.`, findings: titled.slice(0, 4) };
    return { text: `I couldn't find “${what}” on any shelf, in any drawer, or inside any book. Try other words, or add it with ＋.`, findings: [], suggestions: ["What's unread?", "What was I reading?"] };
  }

  greet() { return { text: "Good to see you. Ask me where anything is — a title, an author, or a subject inside your books and documents — and I'll take you to it.", findings: [], suggestions: ["What was I reading?", "What's unread?", "Show me my PDFs", "Something short to read"] }; }
  help() { return { text: "I keep the catalogue. Ask “where is Organic chemistry notes”, “books by Austen”, “anything about photosynthesis”, “what's in the Receipts drawer”, “my PDFs”, “what's unread” or “what was I reading” — I'll show you, and walk you there.", findings: [], suggestions: ["What was I reading?", "What's unread?", "Show me my PDFs"] }; }
  lastRead() {
    const h = this.holdings.filter((x) => x.lastOpened > 0).sort((a, b) => b.lastOpened - a.lastOpened);
    if (!h.length) return { text: "You haven't opened anything yet. The first book is the hardest — try “Something short to read”.", findings: [], suggestions: ["Something short to read"] };
    const pct = Math.floor(h[0].progress * 100);
    return { text: `You were reading “${h[0].title}”${pct > 0 ? `, ${pct}% of the way through` : ""}. It's ${describePlace(h[0].place)}.`, findings: h.slice(0, 5).map((x) => ({ holding: x, why: "recently read" })) };
  }
  unread() {
    const h = this.holdings.filter((x) => x.progress === 0 && !x.finished).sort((a, b) => b.addedAt - a.addedAt);
    if (!h.length) return { text: "You've opened everything you own. Impressive.", findings: [] };
    return { text: `${h.length} waiting to be opened. The newest is “${h[0].title}”, ${describePlace(h[0].place)}.`, findings: h.slice(0, 20).map((x) => ({ holding: x, why: "unread" })) };
  }
  finished() {
    const h = this.holdings.filter((x) => x.finished);
    if (!h.length) return { text: "Nothing marked finished yet.", findings: [], suggestions: ["What was I reading?"] };
    return { text: `You've finished ${h.length}.`, findings: h.map((x) => ({ holding: x, why: "finished" })) };
  }
  recent() {
    const h = [...this.holdings].sort((a, b) => b.addedAt - a.addedAt).slice(0, 8);
    return { text: `The latest arrival is “${h[0].title}”, ${describePlace(h[0].place)}.`, findings: h.map((x) => ({ holding: x, why: "recently added" })) };
  }
  short() {
    const h = this.holdings.filter((x) => !x.finished && x.length > 0).sort((a, b) => a.length * (1 - a.progress) - b.length * (1 - b.progress));
    if (!h.length) return this.unread();
    const minutes = Math.max(1, Math.floor((h[0].length * (1 - h[0].progress)) / 5.5 / 230));
    return { text: `“${h[0].title}” — about ${minutes} minutes left. It's ${describePlace(h[0].place)}.`, findings: h.slice(0, 5).map((x) => ({ holding: x, why: "short" })) };
  }

  async aboutTopic(topic) {
    const terms = T.terms(topic);
    if (!terms.length) return { text: "What subject should I look for?", findings: [] };
    const found = [];
    for (const h of this.holdings) {
      const tt = new Set(T.terms(h.title + " " + (h.collections || []).join(" ")));
      const hit = terms.filter((t) => tt.has(t)).length;
      if (hit > 0) found.push({ holding: h, why: "title", score: (10 * hit) / terms.length });
    }
    const inText = [];
    for (const h of this.holdings) {
      const ix = await this.indexOf(h.id);
      if (!ix) continue;
      const best = TextIndex.search(ix, terms, 1)[0];
      if (!best || best[2] < Math.max(1, Math.floor((terms.length + 1) / 2))) continue;
      inText.push([h, ix, best]);
    }
    for (const [h, ix, best] of inText.sort((a, b) => b[2][1] * b[2][2] - a[2][1] * a[2][2]).slice(0, 12)) {
      const start = ix.spans[best[0] * 2], end = ix.spans[best[0] * 2 + 1];
      const passage = await this.slice(h.id, start, end);
      if (!passage) continue;
      const [snippet, offset] = snippetOf(passage, terms);
      found.push({ holding: h, why: `mentions “${topic}”`, snippet, position: start + offset, score: (best[1] * best[2]) / terms.length });
    }
    const byId = new Map();
    for (const f of found) { if (!byId.has(f.holding.id)) byId.set(f.holding.id, []); byId.get(f.holding.id).push(f); }
    const merged = [...byId.values()].map((l) => {
      const f = l.reduce((a, b) => (b.score > a.score ? b : a));
      if (f.snippet == null) { const s = l.find((x) => x.snippet != null); return s ? { ...s, why: "title and text", score: f.score } : f; }
      return f;
    }).sort((a, b) => b.score - a.score);
    if (!merged.length) return { text: `Nothing on the shelves or in the drawers mentions “${topic}”.`, findings: [], suggestions: ["What's unread?"] };
    const top = merged[0];
    const text = merged.length === 1 ? `“${top.holding.title}” ${top.snippet ? `talks about ${topic}` : "is the one"} — it's ${describePlace(top.holding.place)}.`
      : `${merged.length} talk about ${topic}. The best is “${top.holding.title}”, ${describePlace(top.holding.place)}.`;
    return { text, findings: merged.slice(0, 8) };
  }

  formatOf(q) {
    if (/\bpdfs?\b/.test(q) && !/\b(about|mention)/.test(q)) return "PDF";
    if (/\b(word (docs?|documents?|files?)|docx)\b/.test(q)) return "DOCX";
    if (/\bepubs?\b/.test(q)) return "EPUB";
    if (/^(?:show me |list |all )?(?:my |the )?(?:documents|docs|papers|files)(?: in .+)?$/.test(q)) return "DOC";
    return null;
  }
  byTitle(what) { return this.holdings.map((h) => ({ holding: h, why: "title", score: similar(h.title, what) })).filter((f) => f.score > 0.3).sort((a, b) => b.score - a.score); }
  byAuthor(who) {
    return this.holdings.filter((h) => h.author.trim()).map((h) => ({ holding: h, why: `by ${h.author}`, score: Math.max(similar(h.author, who), this.lastNameMatch(h.author, who)) }))
      .filter((f) => f.score >= 0.6).sort((a, b) => b.score - a.score);
  }
  lastNameMatch(author, who) {
    const a = words(author), w = words(who);
    return a.length && w.length && (a[a.length - 1] === w[w.length - 1] || w.includes(a[a.length - 1])) ? 0.9 : 0;
  }
}
