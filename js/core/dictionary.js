// The offline dictionary: no network, no model. WordNet 3.0 (modern senses) and Webster's
// 1913 (the senses classics were written in), bundled as gzipped shards. It finds the word's
// dictionary form, then picks the meaning the sentence is using with a simplified Lesk
// algorithm, nudged by how common each sense is and by the grammar just before the word.
import { TEXT_KINDS } from "./index.js";
import * as T from "./textutil.js";

export const posLabel = (pos) => ({ n: "noun", v: "verb", a: "adjective", s: "adjective", r: "adverb" }[pos] ?? pos);
export function posOfWebster(p) {
  if (p.startsWith("n")) return "n";
  if (p.startsWith("v") || p.startsWith("imp") || p.startsWith("p. p")) return "v";
  if (p.startsWith("adv")) return "r";
  if (p.startsWith("a") || p.startsWith("p. a")) return "a";
  return p.replace(/\.+$/, "");
}

/** Loads shards on demand from assets/dict/<xx>.json.gz. */
export class WebLexicon {
  constructor(base = new URL("../../assets/dict/", import.meta.url).href) { this.base = base; this.cache = new Map(); }
  static shardOf(word) {
    const w = word.toLowerCase();
    let key = "";
    for (const c of w.slice(0, 2)) key += c >= "a" && c <= "z" ? c : "_";
    return (key + "_").slice(0, 2);
  }
  async load(key) {
    if (this.cache.has(key)) return this.cache.get(key);
    const p = (async () => {
      const res = await fetch(this.base + key + ".json.gz");
      if (!res.ok) return { s: {}, x: {}, w: {} };
      const buf = await res.arrayBuffer();
      const u8 = new Uint8Array(buf);
      // Some servers transparently decode .gz (Content-Encoding); detect the gzip magic.
      const text = u8[0] === 0x1f && u8[1] === 0x8b
        ? await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
        : new TextDecoder().decode(u8);
      return JSON.parse(text);
    })().catch(() => ({ s: {}, x: {}, w: {} }));
    this.cache.set(key, p);
    const v = await p;
    this.cache.set(key, Promise.resolve(v));
    this.ready = this.ready || new Map();
    this.ready.set(key, v);
    return v;
  }
  async prepare(words) { await Promise.all([...new Set(words.map(WebLexicon.shardOf))].map((k) => this.load(k))); }
  shard(word) { return this.ready?.get(WebLexicon.shardOf(word)) ?? { s: {}, x: {}, w: {} }; }
  senses(lemma) { return (this.shard(lemma).s[lemma] || []).map(([pos, rank, gloss, examples, words]) => ({ pos, rank, gloss, examples, words })); }
  irregular(form) { return this.shard(form).x[form] || []; }
  webster(word) {
    const out = [];
    for (const [pos, senses] of this.shard(word).w[word] || []) for (const s of senses) out.push({ pos, text: s.replace(/^†/, ""), obsolete: s.startsWith("†") });
    return out;
  }
}

const RULES = {
  n: [["s", ""], ["ses", "s"], ["xes", "x"], ["zes", "z"], ["ches", "ch"], ["shes", "sh"], ["men", "man"], ["ies", "y"]],
  v: [["s", ""], ["ies", "y"], ["es", "e"], ["es", ""], ["ed", "e"], ["ed", ""], ["ing", "e"], ["ing", ""]],
  a: [["er", ""], ["est", ""], ["er", "e"], ["est", "e"]],
};
const DOUBLED = /([bdgklmnprtz])\1$/;

/** WordNet's morphy: the forms a word in a sentence may be the dictionary entry of. */
function candidatesFor(word, irregular) {
  const out = new Set([word]);
  for (const [lemma] of irregular) out.add(lemma);
  for (const rules of Object.values(RULES)) for (const [suffix, ending] of rules) {
    if (word.length > suffix.length + 1 && word.endsWith(suffix)) {
      const stem = word.slice(0, -suffix.length) + ending;
      out.add(stem);
      if (!ending && DOUBLED.test(stem)) out.add(stem.slice(0, -1));
    }
  }
  return [...out];
}

const DETERMINERS = new Set(["the", "a", "an", "his", "her", "my", "their", "our", "your", "its", "this", "that", "these", "those", "some", "any", "no", "every", "each"]);
const VERB_CUES = new Set(["to", "will", "would", "shall", "should", "can", "could", "may", "might", "must", "did", "does", "do", "not", "i", "we", "they", "you"]);
const DEGREE = new Set(["very", "so", "too", "more", "most", "quite", "rather", "less", "least", "how"]);
const LIGHT = new Set(["see", "give", "make", "take", "get", "go", "come", "know", "say", "look", "put", "let", "use", "find", "tell", "ask", "seem",
  "feel", "try", "leave", "call", "keep", "turn", "begin", "show", "hear", "play", "run", "move", "live", "hold", "bring", "happen",
  "way", "time", "thing", "man", "woman", "people", "person", "day", "year", "part", "place", "case", "kind", "sort", "lot",
  "good", "new", "first", "last", "long", "great", "little", "own", "old", "right", "big", "high", "small", "large", "next", "young", "same",
  "one", "two", "much", "many", "well", "also", "still", "even", "back", "made", "used", "something", "someone", "usual", "especial"].map(T.stem));

/** "Wolves," → "wolves"; "Darcy's" → "darcy"; curly quotes and dashes removed. */
export const normaliseWord = (s) => s.trim().toLowerCase().replace(/’/g, "'").replace(/'s$/, "").replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "").replace(/\s+/g, " ");
const normPos = (p) => (p === "s" ? "a" : p);

export class Dictionary {
  constructor(lex = new WebLexicon()) { this.lex = lex; }

  /** Returns a Definition or null. */
  async define(selection, sentence = "", before = "") {
    const word = normaliseWord(selection);
    if (!word || (word.match(/ /g) || []).length > 3) return null;
    await this.lex.prepare([word]);
    const lemmas = candidatesFor(word, this.lex.irregular(word));
    await this.lex.prepare(lemmas);
    const lex = this.lex;
    const all = [], seen = new Set();
    for (const l of lemmas) for (const s of lex.senses(l)) { const k = s.pos + "|" + s.gloss; if (!seen.has(k)) { seen.add(k); all.push([l, s]); } }
    const lemma = all[0]?.[0] ?? lemmas.find((l) => lex.webster(l).length || l === word) ?? word;
    const exclude = new Set([...T.terms(word), ...T.terms(lemma)]);
    const context = new Set([...this.window(sentence, before)].filter((t) => !exclude.has(t)));
    const hint = this.posHint(word, before);
    const first = selection.trim()[0];
    const lowercase = !!first && first !== first.toUpperCase() && first === first.toLowerCase();
    const proper = ([l, s]) => s.words.some((w) => w.toLowerCase() === l.toLowerCase() && w[0] !== w[0].toLowerCase());
    let best = null, bestScore = -Infinity, bestOverlap = 0;
    for (const p of all) {
      const s = p[1];
      const overlap = this.overlap(context, s.gloss + " " + s.words.join(" ")) + 0.35 * this.overlap(context, s.examples.join(" "));
      const score = overlap + 0.6 / (s.rank + 1) + (hint && hint.has(normPos(s.pos)) ? 1 : 0) + (p[0] === word ? 0.1 : 0) - (lowercase && proper(p) ? 3 : 0);
      if (score > bestScore) { bestScore = score; best = p; bestOverlap = overlap; }
    }
    const grammarAgrees = !!hint && hint.size === 1 && !!best && hint.has(normPos(best[1].pos));
    const meaning = ([l, s]) => ({ pos: s.pos, gloss: s.gloss, examples: s.examples, synonyms: s.words.filter((w) => w.toLowerCase() !== l.toLowerCase()), lemma: l });
    const groupsMap = new Map();
    for (const p of all) { if (p === best) continue; const k = normPos(p[1].pos); if (!groupsMap.has(k)) groupsMap.set(k, []); groupsMap.get(k).push(p); }
    const bestP = best ? normPos(best[1].pos) : null;
    const others = [...groupsMap.entries()].sort((a, b) => (b[0] === bestP) - (a[0] === bestP) || b[1].length - a[1].length)
      .map(([pos, list]) => [pos, list.sort((a, b) => (lowercase && proper(a)) - (lowercase && proper(b)) || a[1].rank - b[1].rank).map(meaning)]);
    const bestPos = bestP ?? (hint && hint.size === 1 ? [...hint][0] : null);
    let older = [];
    for (const w of [word, ...lemmas]) { const o = lex.webster(w); if (o.length) { older = o; break; } }
    older = [...older].sort((a, b) => ((bestPos != null && posOfWebster(b.pos) === bestPos) - (bestPos != null && posOfWebster(a.pos) === bestPos)) || (a.obsolete - b.obsolete));
    let olderBest = null, ob = 0;
    older.forEach((o, i) => { if (bestPos != null && posOfWebster(o.pos) !== bestPos) return; const v = this.overlap(context, o.text); if (v > ob) { ob = v; olderBest = i; } });
    if (!all.length && !older.length) return null;
    return { word, lemma, best: best ? meaning(best) : null, fitsContext: bestOverlap >= 0.5 || grammarAgrees, others, older, olderBest };
  }

  /** Sentences already read (before limit) that use any form of the word. */
  usages(book, def, limit, exclude = null, max = 3) {
    const forms = this.forms(def);
    const out = [];
    outer: for (const b of book.blocks) {
      if (b.start >= limit) break;
      if (!TEXT_KINDS.has(b.kind)) continue;
      const lower = b.text.toLowerCase();
      if (![...forms].some((f) => lower.includes(f))) continue;
      for (const [rs, re] of T.sentences(b.text)) {
        const start = b.start + rs, end = b.start + re;
        if (end > limit) break;
        if (exclude && start < exclude[1] && end > exclude[0]) continue;
        const text = b.text.slice(rs, re);
        if (!T.words(text).some((w) => forms.has(normaliseWord(w.text)))) continue;
        out.push({ text: text.replace(/\n/g, " ").trim(), start, end, block: b.id });
        if (out.length >= max * 4) break outer;
      }
    }
    if (out.length <= max) return out;
    const picked = [];
    for (let i = 0; i < max; i++) { const u = out[Math.floor((i * (out.length - 1)) / Math.max(1, max - 1))]; if (!picked.includes(u)) picked.push(u); }
    return picked;
  }

  forms(def) {
    const l = def.lemma;
    const s = new Set([def.word, l, l + "s", l + "es", l + "ed", l + "d", l + "ing", l.replace(/e$/, "") + "ing", l + "er", l + "est", l + "ly"]);
    if (l.endsWith("y")) { s.add(l.slice(0, -1) + "ies"); s.add(l.slice(0, -1) + "ied"); }
    return s;
  }

  overlap(context, signature) {
    if (!context.size) return 0;
    let v = 0;
    for (const t of new Set(T.terms(signature))) if (context.has(t)) v += LIGHT.has(t) ? 0.3 : 1;
    return v;
  }

  window(sentence, before) {
    if (!sentence) return new Set();
    const toks = T.words(sentence);
    const at = Math.min(Math.max(T.words(before).length, 0), toks.length);
    const near = toks.slice(Math.max(0, at - 12), Math.min(toks.length, at + 13));
    return new Set(T.terms(near.map((t) => t.text).join(" ")));
  }

  posHint(word, before) {
    const bw = T.words(before);
    const prev = bw.length ? bw[bw.length - 1].text.toLowerCase() : null;
    if (word.endsWith("ly") && word.length > 4) return new Set(["r"]);
    if (DETERMINERS.has(prev)) return new Set(["n", "a"]);
    if (VERB_CUES.has(prev)) return new Set(["v"]);
    if (DEGREE.has(prev)) return new Set(["a", "r"]);
    return null;
  }
}
