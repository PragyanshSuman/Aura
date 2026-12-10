// Position-tagged passages, BM25 retrieval gated by position, in-book search and
// deterministic entity extraction. Everything the companion needs, built once per book.
import { BlockKind, blockAt, blockEnd, bookText } from "./model.js";
import * as T from "./textutil.js";

export const TEXT_KINDS = new Set([BlockKind.PARA, BlockKind.QUOTE, BlockKind.LIST_ITEM, BlockKind.VERSE, BlockKind.HEADING]);

/** A table-of-contents line inside the book: nothing but a link to elsewhere in it. Its chapter titles
 *  would leak what comes later, so the companion never reads it. */
export function isNav(b) {
  if (!b.runs.length || b.text.length > 240) return false;
  let covered = 0;
  for (const r of b.runs) if (r.link && !r.link.startsWith("fn:") && !/^(https?|mailto):/i.test(r.link)) covered += r.end - r.start;
  return covered >= b.text.replace(/\s+/g, "").length * 0.8 && covered > 0;
}

const TARGET_WORDS = 160, MAX_WORDS = 260;

/** Splits along block boundaries (long blocks at sentence boundaries) into ~160-word passages. */
export function splitPassages(book) {
  const out = [];
  let startPos = -1, firstBlock = 0, words = 0, section = -1, endPos = 0, lastBlock = 0;
  const close = () => {
    if (startPos >= 0 && endPos > startPos) out.push({ id: out.length, start: startPos, end: endPos, firstBlock, lastBlock, section });
    startPos = -1; words = 0;
  };
  for (const b of book.blocks) {
    if ((b.kind === BlockKind.IMAGE && !b.text.trim()) || b.kind === BlockKind.RULE) continue;
    if (isNav(b)) { close(); continue; }
    if (b.section !== section) { close(); section = b.section; }
    const w = T.wordCount(b.text);
    if (w > MAX_WORDS) {
      close();
      let segStart = -1, segWords = 0;
      for (const [rs, re] of T.sentences(b.text)) {
        if (segStart < 0) segStart = rs;
        segWords += T.wordCount(b.text.slice(rs, re));
        if (segWords >= TARGET_WORDS) {
          out.push({ id: out.length, start: b.start + segStart, end: b.start + re, firstBlock: b.id, lastBlock: b.id, section: b.section });
          segStart = -1; segWords = 0;
        }
      }
      if (segStart >= 0) out.push({ id: out.length, start: b.start + segStart, end: blockEnd(b), firstBlock: b.id, lastBlock: b.id, section: b.section });
      continue;
    }
    if (startPos < 0) { startPos = b.start; firstBlock = b.id; }
    endPos = blockEnd(b); lastBlock = b.id; words += w;
    if (words >= TARGET_WORDS) close();
  }
  close();
  return out;
}

// Sentence splitting is the hot path of the companion; cache per block.
const sentenceCache = new WeakMap();
function blockSentences(b) {
  let s = sentenceCache.get(b);
  if (!s) { s = T.sentences(b.text); sentenceCache.set(b, s); }
  return s;
}

/** Sentences of the blocks in [from, to), clipped to whole sentences that end before limit. */
export function passageSentences(book, from, to, limit = Infinity) {
  const out = [];
  if (!book.blocks.length) return out;
  for (let i = blockAt(book, from); i < book.blocks.length && book.blocks[i].start < to; i++) {
    const b = book.blocks[i];
    if (!TEXT_KINDS.has(b.kind) || isNav(b)) continue;
    for (const [rs, re] of blockSentences(b)) {
      const s = b.start + rs, e = b.start + re;
      if (s < from || e > to) continue;
      if (e > limit) return out;
      out.push({ start: s, end: e, block: b.id, section: b.section, text: b.text.slice(rs, re).replace(/\n/g, " ") });
    }
  }
  return out;
}

/** Okapi BM25 over passages, with a position gate on every query. */
export class Bm25 {
  constructor(passages, termsOf) {
    this.passages = passages;
    this.postings = new Map();
    this.lengths = new Int32Array(passages.length);
    this.df = new Map();
    let total = 0;
    for (const p of passages) {
      const ts = termsOf(p);
      this.lengths[p.id] = ts.length;
      total += ts.length;
      const tf = new Map();
      for (const t of ts) tf.set(t, (tf.get(t) || 0) + 1);
      for (const [t, c] of tf) {
        let list = this.postings.get(t);
        if (!list) { list = []; this.postings.set(t, list); }
        list.push(p.id, c);
        this.df.set(t, (this.df.get(t) || 0) + 1);
      }
    }
    this.avgLen = passages.length ? total / passages.length : 1;
  }
  idf(term) {
    const n = this.df.get(term) || 0;
    return Math.log(1 + (this.passages.length - n + 0.5) / (n + 0.5));
  }
  /** Top passages for queryTerms that start before limit: [[passage, score]]. */
  search(queryTerms, limit, k = 8, k1 = 1.2, b = 0.75) {
    const scores = new Map();
    for (const t of new Set(queryTerms)) {
      const list = this.postings.get(t);
      if (!list) continue;
      const idf = this.idf(t);
      for (let i = 0; i < list.length; i += 2) {
        const pid = list[i], tf = list[i + 1];
        if (this.passages[pid].start >= limit) continue;
        const norm = (tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * this.lengths[pid]) / this.avgLen));
        scores.set(pid, (scores.get(pid) || 0) + idf * norm);
      }
    }
    return [...scores.entries()].sort((a, b2) => b2[1] - a[1]).slice(0, k).map(([pid, s]) => [this.passages[pid], s]);
  }
}

// ---------------------------------------------------------------- entities

export const EntityKind = Object.freeze({ CHARACTER: "CHARACTER", PLACE: "PLACE", TERM: "TERM" });

function lowerBoundEnds(ends, limit) { let lo = 0, hi = ends.length; while (lo < hi) { const m = (lo + hi) >>> 1; if (ends[m] <= limit) lo = m + 1; else hi = m; } return lo; }
export function countBelow(positions, limit) { let lo = 0, hi = positions.length; while (lo < hi) { const m = (lo + hi) >>> 1; if (positions[m] < limit) lo = m + 1; else hi = m; } return lo; }

export class Entity {
  constructor(id, name, aliases, kind, starts, ends) { Object.assign(this, { id, name, aliases, kind, starts, ends }); }
  get firstPos() { return this.starts.length ? this.starts[0] : Infinity; }
  get mentionCount() { return this.starts.length; }
  /** Number of mentions that end at or before limit. */
  countBefore(limit) { return lowerBoundEnds(this.ends, limit); }
  isMetBy(limit) { return this.starts.length > 0 && this.ends[0] <= limit; }
}

const entNorm = (s) => s.toLowerCase().replace(/’/g, "'").replace(/\b(mr|mrs|ms|dr|st)\./g, "$1").replace(/[^\p{L}\p{N}' ]/gu, " ").replace(/\s+/g, " ").trim();

export class EntityIndex {
  constructor(entities, mStarts, mEnds, mEntity, cooc) {
    this.entities = entities; this.mStarts = mStarts; this.mEnds = mEnds; this.mEntity = mEntity; this.cooc = cooc; // Map "a,b" -> sorted positions
  }
  byId(id) { return this.entities[id]; }
  /** Mentions overlapping [start, end). */
  mentionsIn(start, end) {
    let lo = 0, hi = this.mStarts.length;
    while (lo < hi) { const m = (lo + hi) >>> 1; if (this.mEnds[m] <= start) lo = m + 1; else hi = m; }
    const out = [];
    for (let i = lo; i < this.mStarts.length && this.mStarts[i] < end; i++) if (this.mEnds[i] > start) out.push({ start: this.mStarts[i], end: this.mEnds[i], entity: this.mEntity[i] });
    return out;
  }
  /** Other entities met alongside entity before limit, strongest first. */
  relations(entity, limit, kinds = new Set([EntityKind.CHARACTER])) {
    const out = [];
    for (const [key, positions] of this.cooc) {
      const [a, b] = key.split(",").map(Number);
      const other = entity === a ? b : entity === b ? a : -1;
      if (other < 0 || !kinds.has(this.entities[other].kind)) continue;
      const n = countBelow(positions, limit);
      if (n > 0) out.push({ other: this.entities[other], strength: n, firstTogether: positions[0] });
    }
    return out.sort((x, y) => y.strength - x.strength);
  }
  /** All edges between met characters, for the character map: [a, b, n]. */
  edges(limit, minStrength = 2) {
    const out = [];
    for (const [key, positions] of this.cooc) {
      const [a, b] = key.split(",").map(Number);
      if (this.entities[a].kind !== EntityKind.CHARACTER || this.entities[b].kind !== EntityKind.CHARACTER) continue;
      const n = countBelow(positions, limit);
      if (n >= minStrength) out.push([a, b, n]);
    }
    return out;
  }
  /** Resolves a name typed or tapped by the reader. */
  lookup(text) {
    const q = entNorm(text);
    if (!q) return null;
    const names = (e) => [...e.aliases, e.name];
    const exact = this.entities.filter((e) => names(e).some((n) => entNorm(n) === q));
    if (exact.length) return exact.reduce((a, b) => (b.mentionCount > a.mentionCount ? b : a));
    const contained = this.entities.filter((e) => names(e).some((a) => { const n = entNorm(a); return n.length > 2 && (` ${q} `.includes(` ${n} `) || ` ${n} `.includes(` ${q} `)); }));
    return contained.length ? contained.reduce((a, b) => (b.mentionCount > a.mentionCount ? b : a)) : null;
  }
  /** Entities whose name appears in text (longest names first). */
  findIn(text, limit) {
    const found = new Set();
    const lower = " " + entNorm(text) + " ";
    for (const e of [...this.entities].sort((a, b) => b.name.length - a.name.length)) {
      if (!e.isMetBy(limit)) continue;
      if ([...e.aliases, e.name].some((a) => { const n = entNorm(a); return n.length > 1 && lower.includes(` ${n} `); })) found.add(e);
    }
    return [...found];
  }
  toJSON() {
    return { entities: this.entities.map((e) => ({ id: e.id, name: e.name, aliases: e.aliases, kind: e.kind, starts: [...e.starts], ends: [...e.ends] })),
      mStarts: [...this.mStarts], mEnds: [...this.mEnds], mEntity: [...this.mEntity], cooc: [...this.cooc].map(([k, v]) => [k, [...v]]) };
  }
  static fromJSON(o) {
    return new EntityIndex(o.entities.map((e) => new Entity(e.id, e.name, e.aliases, e.kind, Int32Array.from(e.starts), Int32Array.from(e.ends))),
      Int32Array.from(o.mStarts), Int32Array.from(o.mEnds), Int32Array.from(o.mEntity), new Map(o.cooc.map(([k, v]) => [k, Int32Array.from(v)])));
  }
}

const TITLES = new Set(["Mr", "Mrs", "Ms", "Miss", "Mister", "Madam", "Madame", "Mme", "Mlle", "Monsieur", "Sir", "Lady", "Lord", "Dr", "Doctor",
  "Professor", "Prof", "Captain", "Capt", "Colonel", "Col", "General", "Major", "Lieutenant", "Sergeant", "Admiral",
  "King", "Queen", "Prince", "Princess", "Duke", "Duchess", "Count", "Countess", "Baron", "Baroness", "Uncle", "Aunt",
  "Saint", "St", "Rev", "Reverend", "Master", "Mistress", "Dame", "Emperor", "Empress", "Bishop", "Archbishop", "Father",
  "Brother", "Sister", "Inspector", "Detective", "Senator", "President", "Governor", "Mayor", "Judge", "Herr", "Frau", "Señor", "Señora"]);
const CONNECTORS = new Set(["of", "de", "la", "le", "van", "von", "du", "del", "da", "der", "the", "y", "di", "al", "bin", "ibn"]);
const EXCLUDED = new Set(["i've", "i’ve", "i'll", "i’ll", "i'm", "i’m", "i'd", "i’d", "o'er", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "january", "february", "march", "april",
  "may", "june", "july", "august", "september", "october", "november", "december", "christmas", "easter", "michaelmas",
  "chapter", "gutenberg", "gutenberg-tm", "ebook", "ebooks", "copyright", "license", "volume", "contents", "i", "o", "oh",
  "english", "french", "german", "italian", "spanish", "latin", "greek", "heaven", "god", "lord", "sir", "madam", "ok"]);
const SPEECH = new Set(["said", "replied", "cried", "asked", "answered", "exclaimed", "whispered", "shouted", "muttered", "continued", "added",
  "observed", "returned", "thought", "laughed", "smiled", "sighed", "rejoined", "remarked", "told", "says", "asks", "replies",
  "nodded", "frowned", "began", "wrote", "felt", "looked", "turned"]);
const PLACE_PREPS = new Set(["in", "at", "from", "near", "towards", "toward", "into", "through", "across", "reached", "visited", "leaving", "beyond", "outside", "inside"]);
const PLACE_WORDS = new Set(["park", "hall", "house", "street", "lane", "road", "town", "city", "castle", "abbey", "lodge", "manor", "river", "mountain",
  "mount", "mountains", "lake", "sea", "ocean", "island", "isles", "forest", "wood", "woods", "bridge", "square", "court",
  "church", "cathedral", "inn", "tavern", "valley", "hill", "hills", "bay", "harbour", "harbor", "palace", "tower", "gate",
  "kingdom", "empire", "county", "shire", "place", "row", "gardens", "garden", "farm", "village", "station", "desert"]);

const clean = (w) => { let x = w; if (x.endsWith("'s") || x.endsWith("’s")) x = x.slice(0, -2); return x.replace(/^['’-]+|['’-]+$/g, ""); };
const BREAK_CHARS = ".,;:!?()[]{}\"“”‘—–\n";
function breaksBetween(text, from, to, allowTitle) {
  if (from >= to) return false;
  const gap = text.slice(from, to);
  if (allowTitle && gap.trim() === ".") return false;
  for (const c of gap) if (BREAK_CHARS.includes(c)) return true;
  return gap.includes("’") && gap.trim() !== "’";
}
function isSentenceInitial(text, toks, k) {
  if (k === 0) return true;
  const gap = text.slice(toks[k - 1].end, toks[k].start);
  if (/[.!?\n:…]/.test(gap)) return !TITLES.has(clean(toks[k - 1].text));
  return gap.includes("“") || gap.includes("‘") || (gap.includes('"') && gap.trimEnd().endsWith('"')) || gap.includes("—");
}
const keyOf = (arr) => arr.join("\u0001");
const containsSeq = (hay, needle) => {
  if (needle.length > hay.length) return false;
  outer: for (let i = 0; i <= hay.length - needle.length; i++) { for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer; return true; }
  return false;
};

/**
 * Deterministic named-entity extraction (no model): capitalised word runs that are rarely written
 * in lowercase, grouped into aliases, classified by context.
 */
export function extractEntities(book, passages) {
  const capMid = new Map(), capInit = new Map(), lower = new Map();
  const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  const raw = [], ctx = [];

  for (const b of book.blocks) {
    if (!TEXT_KINDS.has(b.kind) || isNav(b)) continue;
    const text = b.text, toks = T.words(text);
    let run = [], runInitial = false, runFirstIdx = 0;
    const closeRun = (nextIdx) => {
      while (run.length && CONNECTORS.has(run[run.length - 1].text.toLowerCase()) && !T.isUpper(run[run.length - 1].text[0])) run.pop();
      if (run.length) {
        raw.push([b.id, run, runInitial]);
        const fi = runFirstIdx;
        const prev = fi > 0 && !breaksBetween(text, toks[fi - 1].end, run[0].start, false) ? toks[fi - 1].text.toLowerCase() : null;
        const next = [];
        for (let x = nextIdx; x < Math.min(toks.length, nextIdx + 3); x++) next.push(toks[x].text.toLowerCase());
        ctx.push([prev, next]);
      }
      run = []; runInitial = false;
    };
    for (let k = 0; k < toks.length; k++) {
      const t = toks[k];
      const w = clean(t.text);
      const initial = isSentenceInitial(text, toks, k);
      if (!w) continue;
      const isCap = T.isUpper(w[0]);
      if (isCap) inc(initial ? capInit : capMid, w); else inc(lower, w.toLowerCase());
      const isConn = CONNECTORS.has(w) && run.length > 0 && k + 1 < toks.length && T.isUpper(toks[k + 1].text[0]);
      if (run.length && breaksBetween(text, run[run.length - 1].end, t.start, TITLES.has(clean(run[run.length - 1].text)))) closeRun(k);
      if (isCap || isConn) {
        if (!run.length) { runInitial = initial; runFirstIdx = k; }
        run.push(t);
      } else closeRun(k);
    }
    closeRun(toks.length);
  }

  const lowerCount = (w) => lower.get(w.toLowerCase()) || 0;
  const nameLike = (w) => {
    if (w.length < 2 || T.STOPWORDS.has(w.toLowerCase()) || EXCLUDED.has(w.toLowerCase())) return false;
    const mid = capMid.get(w) || 0;
    if (mid < 1) return false;
    if (w.length >= 4 && [...w].every((c) => !T.isLetter(c) || T.isUpper(c)) && mid < 3) return false;
    return lowerCount(w) <= Math.max(1, Math.floor(mid * 0.15));
  };

  const occs = [];
  for (let i = 0; i < raw.length; i++) {
    const [blockId, runToks, init] = raw[i];
    const toks = [...runToks];
    let initial = init, prev = ctx[i][0];
    while (toks.length && initial) {
      const w = clean(toks[0].text);
      if (TITLES.has(w) || nameLike(w)) break;
      prev = w.toLowerCase();
      toks.shift(); initial = false;
    }
    while (toks.length && CONNECTORS.has(clean(toks[0].text).toLowerCase())) toks.shift();
    while (toks.length && (CONNECTORS.has(clean(toks[toks.length - 1].text).toLowerCase()) || TITLES.has(clean(toks[toks.length - 1].text)))) toks.pop();
    if (!toks.length) continue;
    const words = toks.map((t) => clean(t.text));
    if (words.every((w) => TITLES.has(w) || CONNECTORS.has(w.toLowerCase()))) continue;
    if (words.some((w) => EXCLUDED.has(w.toLowerCase()) && !TITLES.has(w))) continue;
    const block = book.blocks[blockId];
    const lastTxt = toks[toks.length - 1].text;
    const possessive = lastTxt.endsWith("'s") || lastTxt.endsWith("’s");
    const st = toks.map((t) => block.start + t.start);
    const en = toks.map((t) => block.start + t.start + clean(t.text).length);
    const surface = block.text.slice(toks[0].start, toks[0].start + (en[en.length - 1] - st[0]));
    occs.push({ key: words, k: keyOf(words), starts: st, ends: en, prev, next: ctx[i][1], possessive, surface });
  }

  const counts = new Map(), keyWords = new Map();
  for (const o of occs) { counts.set(o.k, (counts.get(o.k) || 0) + 1); keyWords.set(o.k, o.key); }
  const core = (key) => key.filter((w) => !TITLES.has(w) && !CONNECTORS.has(w.toLowerCase()));
  const accepted = [];
  for (const [k, n] of counts) {
    const key = keyWords.get(k), c = core(key), titled = key.length > c.length;
    let ok;
    if (!c.length) ok = false;
    else if (key.length === 1) ok = n >= 2 && (capMid.get(key[0]) || 0) >= 2 && nameLike(key[0]);
    else if (titled) ok = n >= 2 && c.every((w) => (capMid.get(w) || 0) >= 1 && !T.STOPWORDS.has(w.toLowerCase()));
    else ok = n >= 2 && c.every((w) => nameLike(w) || (capMid.get(w) || 0) >= 2);
    if (ok) accepted.push(k);
  }
  const acceptedSet = new Set(accepted);

  const parent = new Map();
  const find = (k) => { let x = k; while (parent.has(x) && parent.get(x) !== x) x = parent.get(x); return x; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  for (const k of accepted) parent.set(k, k);

  for (const k of accepted) {
    const kw = keyWords.get(k);
    const containing = accepted.filter((o) => keyWords.get(o).length > kw.length && containsSeq(keyWords.get(o), kw));
    if (!containing.length) continue;
    const total = containing.reduce((s, o) => s + counts.get(o), 0);
    const best = containing.reduce((a, b) => (counts.get(b) > counts.get(a) ? b : a));
    const distinctTitles = new Set(containing.map((c) => keyWords.get(c).filter((w) => TITLES.has(w)).join(" "))).size;
    const allSameCore = containing.every((c) => keyOf(core(keyWords.get(c))) === k);
    if (counts.get(best) >= total * 0.7 && !(distinctTitles > 1 && kw.length === 1 && allSameCore)) union(k, best);
  }
  const byLast = new Map(), titledByLast = new Map();
  for (const k of accepted) {
    const kw = keyWords.get(k), c = core(kw);
    if (c.length >= 2 && !kw.some((w) => TITLES.has(w))) { const l = c[c.length - 1]; if (!byLast.has(l)) byLast.set(l, []); byLast.get(l).push(k); }
    if (kw.length > c.length && c.length === 1) { if (!titledByLast.has(c[0])) titledByLast.set(c[0], []); titledByLast.get(c[0]).push(k); }
  }
  for (const [last, fulls] of byLast) {
    const titled = titledByLast.get(last);
    if (titled && fulls.length === 1 && titled.length === 1) union(fulls[0], titled[0]);
  }

  const groupMap = new Map();
  for (const k of accepted) { const r = find(k); if (!groupMap.has(r)) groupMap.set(r, []); groupMap.get(r).push(k); }
  const groups = [...groupMap.values()];
  const groupOf = new Map();
  groups.forEach((g, gi) => g.forEach((k) => groupOf.set(k, gi)));
  const mentionLists = groups.map(() => []), surfaces = groups.map(() => new Map());
  const person = new Float64Array(groups.length), place = new Float64Array(groups.length), occCount = new Int32Array(groups.length);

  for (const o of occs) {
    const hits = [];
    const g = groupOf.get(o.k);
    if (g !== undefined) hits.push([g, 0, o.key.length]);
    else {
      let i = 0;
      while (i < o.key.length) {
        let matched = false;
        for (let len = o.key.length - i; len >= 1; len--) {
          const sk = keyOf(o.key.slice(i, i + len));
          const sg = groupOf.get(sk);
          if (sg !== undefined && acceptedSet.has(sk)) { hits.push([sg, i, i + len]); i += len; matched = true; break; }
        }
        if (!matched) i++;
      }
    }
    for (const [gi, from, to] of hits) {
      mentionLists[gi].push([o.starts[from], o.ends[to - 1]]);
      if (from === 0 && to === o.key.length) surfaces[gi].set(o.surface, (surfaces[gi].get(o.surface) || 0) + 1);
      occCount[gi]++;
      const key = o.key.slice(from, to);
      if (key.some((w) => TITLES.has(w))) person[gi] += 3;
      if (o.next.slice(0, 2).some((w) => SPEECH.has(w)) || (from === 0 && SPEECH.has(o.prev))) person[gi] += 2;
      if (o.possessive) person[gi] += 0.5;
      if (from === 0 && PLACE_PREPS.has(o.prev)) place[gi] += 1.5;
      if (key.some((w) => PLACE_WORDS.has(w.toLowerCase()))) place[gi] += 5;
    }
  }

  const entities = [];
  groups.forEach((g, gi) => {
    const seen = new Set();
    const ms = mentionLists[gi].filter(([s, e]) => { const k = s + ":" + e; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => a[0] - b[0]);
    if (ms.length < 2) return;
    const n = Math.max(1, occCount[gi]);
    let kind;
    if (place[gi] / n >= 2.5) kind = EntityKind.PLACE;
    else if (person[gi] / n >= 0.12 && person[gi] >= place[gi]) kind = EntityKind.CHARACTER;
    else if (place[gi] / n >= 0.25) kind = EntityKind.PLACE;
    else kind = EntityKind.TERM;
    const multi = g.filter((k) => keyWords.get(k).length > 1);
    const maxCount = Math.max(...g.map((k) => counts.get(k)));
    const strongMulti = multi.filter((k) => counts.get(k) >= maxCount * 0.3);
    const pickMax = (arr) => arr.reduce((a, b) => (counts.get(b) > counts.get(a) ? b : a));
    const nameKey = keyWords.get(strongMulti.length ? pickMax(strongMulti) : pickMax(g));
    const nk = keyOf(nameKey);
    let display = null, best = -1;
    for (const [surf, c] of surfaces[gi]) if (keyOf(surf.replace(/\./g, "").split(/\s+/)) === nk && c > best) { best = c; display = surf; }
    if (!display) display = nameKey.join(" ");
    const disp = display.replace(/\./g, "");
    const aliases = [...new Set(g.map((k) => keyWords.get(k).join(" ")).filter((a) => a !== disp))];
    entities.push(new Entity(entities.length, display, aliases, kind, Int32Array.from(ms.map((m) => m[0])), Int32Array.from(ms.map((m) => m[1]))));
  });

  const all = [];
  for (const e of entities) for (let i = 0; i < e.starts.length; i++) all.push([e.starts[i], e.ends[i], e.id]);
  all.sort((a, b) => a[0] - b[0]);
  const pStarts = passages.map((p) => p.start);
  const upperBound = (a, v) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >>> 1; if (a[m] <= v) lo = m + 1; else hi = m; } return lo; };
  const inPassage = new Map();
  for (const [s, , e] of all) {
    const p = upperBound(pStarts, s) - 1;
    if (p >= 0) { if (!inPassage.has(p)) inPassage.set(p, new Set()); inPassage.get(p).add(e); }
  }
  const cooc = new Map();
  for (const p of [...inPassage.keys()].sort((a, b) => a - b)) {
    const ids = [...inPassage.get(p)].sort((a, b) => a - b);
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const key = ids[i] + "," + ids[j];
      if (!cooc.has(key)) cooc.set(key, []);
      cooc.get(key).push(passages[p].start);
    }
  }
  return new EntityIndex(entities, Int32Array.from(all.map((a) => a[0])), Int32Array.from(all.map((a) => a[1])), Int32Array.from(all.map((a) => a[2])),
    new Map([...cooc].map(([k, v]) => [k, Int32Array.from(v)])));
}

// ---------------------------------------------------------------- the book index

export class BookIndex {
  constructor(book, passages, bm25, entities) {
    this.book = book; this.passages = passages; this.bm25 = bm25; this.entities = entities;
    this.pStarts = Int32Array.from(passages.map((p) => p.start));
  }
  static build(book) {
    const passages = splitPassages(book);
    const bm25 = new Bm25(passages, (p) => T.terms(bookText(book, p.start, p.end)));
    const entities = extractEntities(book, passages);
    return new BookIndex(book, passages, bm25, entities);
  }
  passageAt(pos) {
    let lo = 0, hi = this.pStarts.length;
    while (lo < hi) { const m = (lo + hi) >>> 1; if (this.pStarts[m] <= pos) lo = m + 1; else hi = m; }
    return this.passages[lo - 1] ?? null;
  }
  /** The sentence containing pos. */
  sentenceAt(pos) {
    const b = this.book.blocks[blockAt(this.book, pos)];
    if (!b) return null;
    const local = pos - b.start;
    const r = blockSentences(b).find(([s, e]) => local >= s && local < e) ?? blockSentences(b).find(([s, e]) => local >= s && local <= e);
    if (!r) return null;
    return { start: b.start + r[0], end: b.start + r[1], block: b.id, section: b.section, text: b.text.slice(r[0], r[1]).replace(/\n/g, " ") };
  }
}

// ---------------------------------------------------------------- search inside a book

/** Same length as the input, so offsets map 1:1 back to the original text. */
export function fold(s) {
  let out = "";
  for (const c of s) {
    let r;
    if ("’‘`´".includes(c)) r = "'";
    else if ("“”«»„".includes(c)) r = '"';
    else if ("—–‐‑".includes(c)) r = "-";
    else if (c === " " || c === "\n" || c === "\t") r = " ";
    else if (c.charCodeAt(0) < 128) r = c.toLowerCase();
    else { const base = c.normalize("NFD")[0] || c; r = base.toLowerCase(); if (r.length !== 1) r = c; }
    out += c.length === 2 ? (r.length === 2 ? r : r + " ") : r[0];
  }
  return out;
}

/**
 * Full-text search that forgives the way people type: case, accents, curly quotes and dashes
 * don't matter. Phrase matches first; else every block containing all of the words.
 */
export class BookSearch {
  constructor(book) { this.book = book; this._folded = null; }
  get folded() { return (this._folded ??= this.book.blocks.map((b) => fold(b.text))); }
  search(query, max = 600) {
    const q = fold(query.trim()).replace(/\s+/g, " ");
    if (q.length < 2) return [];
    const phrase = [];
    const blocks = this.book.blocks;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.kind === BlockKind.IMAGE || b.kind === BlockKind.RULE) continue;
      const text = this.folded[i];
      let at = text.indexOf(q);
      while (at >= 0) {
        phrase.push(this.hit(i, at, at + q.length));
        if (phrase.length >= max) return phrase;
        at = text.indexOf(q, at + q.length);
      }
    }
    if (phrase.length) return phrase;
    const ws = q.split(" ").filter((w) => w.length >= 2);
    if (ws.length < 2) return phrase;
    const all = [];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.kind === BlockKind.IMAGE || b.kind === BlockKind.RULE) continue;
      const text = this.folded[i];
      if (ws.every((w) => text.includes(w))) {
        const first = ws.map((w) => [text.indexOf(w), w]).reduce((a, b2) => (b2[0] < a[0] ? b2 : a));
        all.push(this.hit(i, first[0], first[0] + first[1].length));
        if (all.length >= max) break;
      }
    }
    return all;
  }
  hit(bi, s, e) {
    const b = this.book.blocks[bi], text = b.text;
    let from = Math.max(0, s - 70), to = Math.min(text.length, e + 90);
    if (from > 0) { const sp = text.indexOf(" ", from); if (sp >= from && sp < s) from = sp + 1; }
    if (to < text.length) { const sp = text.lastIndexOf(" ", to); if (sp > e) to = sp; }
    const prefix = from > 0 ? "…" : "", suffix = to < text.length ? "…" : "";
    const snippet = prefix + text.slice(from, to).replace(/\n/g, " ") + suffix;
    const ms = prefix.length + (s - from);
    return { block: bi, start: s, end: e, section: b.section, pos: b.start + s, snippet, snippetMatchStart: ms, snippetMatchEnd: ms + (e - s) };
  }
}
