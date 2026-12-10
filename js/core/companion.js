// The Story Companion. No language model: every answer is assembled from sentences the
// reader has already passed, each with a citation, then passed through SpoilerGuard.
import { sectionAt } from "./model.js";
import { EntityKind, passageSentences } from "./index.js";
import * as T from "./textutil.js";

export const SpoilerDial = Object.freeze({ STRICT: "STRICT", LIGHT: "LIGHT", OFF: "OFF" });
export const RecapSize = Object.freeze({ SHORT: "SHORT", PARAGRAPH: "PARAGRAPH", CHAPTERS: "CHAPTERS" });

/** What the companion may see: nothing at or beyond limit. */
export const gateLimit = (g) => (g.dial === SpoilerDial.OFF ? g.bookLength : g.furthest);

export const NOT_FOUND = "That isn't in what you've read so far — or the book hasn't said it in words Aura can find.";
const WHO = /^(who's|whos|who\s+(is|was|are|were))\s+(.+)$/;
const WHAT = /^(what's|whats|what\s+(is|was|are|were))\s+(?:the\s+|a\s+|an\s+)?(.+)$/;
const WHERE = /^where\s+(is|was|are|were|did|does|has)\s+(.+?)(\s+(go|gone|live|stay|went|now))?$/;
const RECAP = /(what happened|catch me up|recap|so far|story until now|summari[sz]e)/;
const APPOSITIVE = /^['’]?s?\s*,\s*(a|an|the|his|her|their|my|our|who|whose)\b/;
const COPULA = /^\s+(was|is|had been|seemed|became|looked|appeared)\b/;
const NAMED = /(named|called|known as|whose name was)\s*$/;
const LOCATIVE = /\b(at|in|to|from|towards|into|arrived|reached|left|returned|went|travelled|traveled)\b/;
const NEUTRAL_TITLE = /^(chapter|book|part|volume|section|letter|act|scene|canto|stave)?\s*([0-9]+|[ivxlcdm]+|[a-z]+-?[a-z]*)\.?$/i;

const distinctBy = (arr, f) => { const seen = new Set(); return arr.filter((x) => { const k = f(x); if (seen.has(k)) return false; seen.add(k); return true; }); };
const maxBy = (arr, f) => { let best = null, bv = -Infinity; for (const x of arr) { const v = f(x); if (v > bv) { bv = v; best = x; } } return best; };

/** The last line of defence before anything is shown. */
export const SpoilerGuard = {
  ok(c, limit, index) {
    if (c.citation.bookTitle) return true; // an earlier, finished book in the series
    if (c.citation.end > limit) return false;
    return index.entities.mentionsIn(c.citation.start, c.citation.end).every((m) => index.entities.byId(m.entity).isMetBy(limit));
  },
  filter(items, limit, index) { return items.filter((c) => this.ok(c, limit, index)); },
  card(card, limit, index) {
    const keep = (c) => (c && this.ok(c, limit, index) ? c : null);
    return { ...card, firstMet: keep(card.firstMet), described: keep(card.described), lastSeen: keep(card.lastSeen), relations: card.relations.filter((r) => r.other.isMetBy(limit)) };
  },
};

export const cardLines = (c) => [
  c.firstMet && ["First met", c.firstMet], c.described && ["Described", c.described],
  c.lastSeen && ["Most recently", c.lastSeen], c.earlierInSeries && ["Earlier in the series", c.earlierInSeries],
].filter(Boolean);

/** Extractive summarisation: centroid relevance + character salience + MMR. */
export class Summarizer {
  constructor(index) { this.index = index; }
  vec(text) {
    const tf = new Map();
    for (const t of T.terms(text)) tf.set(t, (tf.get(t) || 0) + 1);
    const terms = new Map();
    let norm = 0;
    for (const [t, f] of tf) { const w = f * this.index.bm25.idf(t); terms.set(t, w); norm += w * w; }
    return { terms, norm: Math.sqrt(norm) };
  }
  static cos(a, b) {
    if (!a.norm || !b.norm) return 0;
    const [x, y] = a.terms.size < b.terms.size ? [a, b] : [b, a];
    let dot = 0;
    for (const [t, w] of x.terms) { const o = y.terms.get(t); if (o) dot += w * o; }
    return dot / (a.norm * b.norm);
  }
  summarize(sentences, k, sectionStarts = new Set()) {
    const candidates = sentences.filter((s) => { const w = T.wordCount(s.text); return w >= 5 && w <= 80; });
    if (!candidates.length) return sentences.slice(-Math.min(k, sentences.length));
    if (candidates.length <= k) return candidates;
    const vecs = candidates.map((s) => this.vec(s.text));
    const centroid = new Map();
    for (const v of vecs) for (const [t, w] of v.terms) centroid.set(t, (centroid.get(t) || 0) + w);
    const topTerms = new Map([...centroid.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40));
    let tn = 0; for (const w of topTerms.values()) tn += w * w;
    const top = { terms: topTerms, norm: Math.sqrt(tn) };
    const counts = new Map();
    const ents = this.index.entities;
    const mentions = candidates.map((s) => new Set(ents.mentionsIn(s.start, s.end).map((m) => m.entity)));
    for (const m of mentions) for (const e of m) if (ents.byId(e).kind === EntityKind.CHARACTER) counts.set(e, (counts.get(e) || 0) + 1);
    const salient = new Set([...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map((e) => e[0]));
    const base = candidates.map((s, i) => {
      const w = T.wordCount(s.text);
      const lengthFactor = w < 8 ? 0.6 : w > 45 ? 45 / w : 1;
      const dialogue = 1 - 0.45 * T.dialogueRatio(s.text);
      let p = 0; for (const e of mentions[i]) if (salient.has(e)) p++;
      const people = Math.min(0.3, 0.1 * p);
      const opening = sectionStarts.has(s.start) ? 0.05 : 0;
      return Summarizer.cos(vecs[i], top) * lengthFactor * dialogue + people + opening;
    });
    const chosen = [];
    const pool = base.map((_, i) => i).sort((a, b) => base[b] - base[a]).slice(0, 400);
    while (chosen.length < k && pool.length) {
      let best = -1, bestScore = -Infinity;
      for (const i of pool) {
        let red = 0; for (const c of chosen) red = Math.max(red, Summarizer.cos(vecs[i], vecs[c]));
        const sc = base[i] - 0.65 * red;
        if (sc > bestScore) { bestScore = sc; best = i; }
      }
      chosen.push(best); pool.splice(pool.indexOf(best), 1);
    }
    return chosen.sort((a, b) => a - b).map((i) => candidates[i]);
  }
}

export class StoryCompanion {
  /** series: indexes of earlier, finished books in the same series. */
  constructor(index, series = []) {
    this.index = index; this.series = series; this.book = index.book;
    this.summarizer = new Summarizer(index);
    this.sectionStarts = new Set(this.book.sections.map((s) => s.start));
  }

  cite(s, ofBook = this.index) {
    return { text: s.text, citation: { start: s.start, end: s.end, block: s.block, section: s.section,
      sectionTitle: ofBook.book.sections[s.section]?.title ?? "", bookTitle: ofBook === this.index ? null : ofBook.book.meta.title } };
  }

  // ---- who / what is this
  card(entity, gate) {
    const limit = gateLimit(gate);
    const kind = { CHARACTER: "Character", PLACE: "Place", TERM: "Term" }[entity.kind];
    const n = entity.countBefore(limit);
    if (n === 0) return { entity, kindLabel: kind, firstMet: null, described: null, lastSeen: null, mentions: 0, relations: [], appearsLater: false, earlierInSeries: this.seriesMention(entity.name), known: false };
    const step = Math.max(1, Math.floor(n / 250));
    const ms = new Map();
    const add = (pos) => { const s = this.index.sentenceAt(pos); if (s && s.end <= limit && !ms.has(s.start)) ms.set(s.start, s); };
    for (let i = 0; i < n; i += step) add(entity.starts[i]);
    add(entity.starts[n - 1]);
    const sentences = [...ms.values()].sort((a, b) => a.start - b.start);
    const first = sentences[0] ?? null;
    const lastS = sentences[sentences.length - 1];
    const last = lastS && lastS.start !== first?.start ? lastS : null;
    const mid = sentences.filter((s) => s.start !== first?.start && s.start !== last?.start);
    let described = maxBy(mid, (s) => this.describeScore(s, entity));
    if (described && this.describeScore(described, entity) <= 0.5) described = null;
    const relations = this.index.entities.relations(entity.id, limit).slice(0, 5);
    const later = gate.dial === SpoilerDial.LIGHT && [...entity.starts].some((p) => p >= limit);
    return SpoilerGuard.card({ entity, kindLabel: kind, firstMet: first && this.cite(first), described: described && this.cite(described), lastSeen: last && this.cite(last),
      mentions: n, relations, appearsLater: later, earlierInSeries: this.seriesMention(entity.name), known: true }, limit, this.index);
  }

  seriesMention(name) {
    for (const s of [...this.series].reverse()) {
      const e = s.entities.lookup(name);
      if (!e || !e.starts.length) continue;
      const sentence = s.sentenceAt(e.starts[e.starts.length - 1]);
      if (sentence) return this.cite(sentence, s);
    }
    return null;
  }

  describeScore(s, e) {
    const names = [...e.aliases, e.name].map((n) => n.toLowerCase());
    const lower = s.text.toLowerCase();
    let score = 0;
    for (const name of names) {
      const at = lower.indexOf(name);
      if (at < 0) continue;
      const after = lower.slice(at + name.length), before = lower.slice(0, at);
      if (APPOSITIVE.test(after)) score += 3;
      if (COPULA.test(after)) score += 2;
      if (NAMED.test(before)) score += 2.5;
      break;
    }
    const w = T.wordCount(s.text);
    score += w >= 8 && w <= 45 ? 1 : -1;
    if (T.dialogueRatio(s.text) > 0.5) score -= 1.5;
    const others = new Set(this.index.entities.mentionsIn(s.start, s.end).map((m) => m.entity));
    others.delete(e.id);
    if (others.size) score += 0.5;
    return score;
  }

  // ---- explain this
  explain(blockId, from, to, gate) {
    const b = this.book.blocks[blockId];
    const start = b.start + from, end = b.start + to;
    const selection = b.text.slice(Math.max(0, Math.min(from, b.text.length)), Math.max(0, Math.min(to, b.text.length)));
    const limit = Math.max(gateLimit(gate), end);
    const beforeS = passageSentences(this.book, Math.max(0, start - 1200), start).pop();
    const before = beforeS ? this.cite(beforeS) : null;
    const people = this.index.entities.findIn(selection, limit).slice(0, 4).map((e) => this.card(e, { ...gate, furthest: limit }));
    const terms = [...new Set(T.terms(selection))].sort((a, c) => this.index.bm25.idf(c) - this.index.bm25.idf(a)).slice(0, 8);
    const earlier = distinctBy(this.bestSentences(terms.map((t) => new Set([t])), Math.min(gateLimit(gate), start), [start, end], 8), (x) => x[0].text.trim().toLowerCase())
      .filter((x) => x[0].text.trim() !== before?.text?.trim()).slice(0, 3).map((x) => this.cite(x[0]));
    const notes = b.runs.filter((r) => r.link?.startsWith("fn:") && r.end > from && r.start < to).map((r) => this.book.notes[r.link.slice(3)]).filter(Boolean);
    return { selection, justBefore: before, people, earlier: SpoilerGuard.filter(earlier, limit, this.index), notes };
  }

  // ---- ask the book
  ask(question, gate) {
    const q = question.trim().replace(/[?.!]+$/, "").trim();
    const lower = q.toLowerCase();
    const limit = gateLimit(gate);
    const m = WHO.exec(lower) || WHAT.exec(lower);
    if (m) {
      const name = m[3];
      const e = T.wordCount(name) <= 4 ? this.index.entities.lookup(name) : null;
      if (e) return this.entityAnswer(e, gate);
    }
    if (RECAP.test(lower)) {
      const r = this.recap(RecapSize.PARAGRAPH, limit, gate);
      return { lead: "Here's the story so far, in the book's own words:", sentences: [...r.parts.flatMap((p) => p.sentences), ...(r.stoppedAt ? [r.stoppedAt] : [])], related: [], found: true };
    }
    const w = WHERE.exec(lower);
    if (w) {
      const e = this.index.entities.lookup(w[2]);
      if (e) {
        const located = this.locate(e, gate);
        if (located.length) return { lead: `The latest the book has said about where ${e.name} is:`, sentences: located, related: [], found: true };
      }
    }
    const concepts = this.concepts(q, limit);
    const terms = concepts.flatMap((c) => [...c]);
    if (!terms.length) return { lead: NOT_FOUND, sentences: [], related: [], found: false };
    const hits = distinctBy(this.bestSentences(concepts, limit, null, 8), (x) => x[0].text.trim().toLowerCase()).slice(0, 3);
    const strong = hits.filter((x) => x[1] >= 0.5);
    if (!strong.length) {
      const near = hits.filter((x) => x[1] >= 0.25).map((x) => this.cite(x[0]));
      return { lead: NOT_FOUND, sentences: [], related: SpoilerGuard.filter(near, limit, this.index), found: false };
    }
    const related = distinctBy(this.index.bm25.search(terms, limit, 3)
      .map(([p]) => passageSentences(this.book, p.start, p.end, limit)[0]).filter(Boolean)
      .filter((s) => !strong.some((x) => x[0].start === s.start || x[0].text.trim().toLowerCase() === s.text.trim().toLowerCase())), (s) => s.text.trim().toLowerCase())
      .map((s) => this.cite(s));
    return { lead: "From what you've read:", sentences: SpoilerGuard.filter(strong.map((x) => this.cite(x[0])), limit, this.index), related: SpoilerGuard.filter(related, limit, this.index), found: true };
  }

  entityAnswer(e, gate) {
    const c = this.card(e, gate);
    return c.known ? { lead: `${e.name} — what the book has told you so far:`, sentences: cardLines(c).map((l) => l[1]), related: [], found: true, card: c }
      : { lead: NOT_FOUND, sentences: [], related: [], found: false };
  }

  locate(e, gate) {
    const limit = gateLimit(gate);
    const n = e.countBefore(limit);
    const out = [];
    for (let i = n - 1; i >= 0 && out.length < 2 && i >= n - 120; i--) {
      const s = this.index.sentenceAt(e.starts[i]);
      if (s && s.end <= limit && !out.some((c) => c.citation.start === s.start)) {
        const places = this.index.entities.mentionsIn(s.start, s.end).some((m) => this.index.entities.byId(m.entity).kind === EntityKind.PLACE);
        if (places || LOCATIVE.test(s.text.toLowerCase())) out.push(this.cite(s));
      }
    }
    return SpoilerGuard.filter(out, limit, this.index);
  }

  concepts(q, limit) {
    const out = [];
    let rest = " " + q.toLowerCase() + " ";
    for (const e of this.index.entities.findIn(q, limit)) {
      const names = [...e.aliases, e.name];
      out.push(new Set(names.flatMap((n) => T.terms(n))));
      for (const n of [...names].sort((a, b) => b.length - a.length)) rest = rest.split(" " + n.toLowerCase().replace(/\./g, "") + " ").join(" ").split(" " + n.toLowerCase() + " ").join(" ");
    }
    for (const t of new Set(T.terms(rest))) if (!out.some((c) => c.has(t))) out.push(new Set([t]));
    return out;
  }

  /** BM25 picks passages, then each sentence is scored by the share of concepts it covers, weighted by rarity. */
  bestSentences(concepts, limit, exclude = null, k = 8) {
    if (!concepts.length) return [];
    const weights = concepts.map((c) => Math.max(...[...c].map((t) => this.index.bm25.idf(t))));
    const total = weights.reduce((a, b) => a + b, 0);
    if (!(total > 0)) return [];
    const scored = [];
    for (const [p] of this.index.bm25.search(concepts.flatMap((c) => [...c]), limit, 10)) {
      for (const s of passageSentences(this.book, p.start, p.end, limit)) {
        if (exclude && s.start < exclude[1] && s.end > exclude[0]) continue;
        const sTerms = new Set(T.terms(s.text));
        let cov = 0;
        concepts.forEach((c, i) => { if ([...c].some((t) => sTerms.has(t))) cov += weights[i]; });
        cov /= total;
        if (cov <= 0) continue;
        const brevity = T.wordCount(s.text) > 60 ? 0.85 : 1;
        scored.push([s, cov * brevity]);
      }
    }
    return distinctBy(scored.sort((a, b) => b[1] - a[1]), (x) => x[0].start).slice(0, k);
  }

  // ---- previously in this book
  recapSizeFor(gapDays) { return gapDays >= 30 ? RecapSize.CHAPTERS : gapDays >= 7 ? RecapSize.PARAGRAPH : RecapSize.SHORT; }

  recap(size, position, gate) {
    const limit = gateLimit(gate);
    const upTo = Math.min(position, limit);
    if (upTo <= 0) return { size, parts: [], stoppedAt: null, people: [] };
    const st = passageSentences(this.book, Math.max(0, upTo - 1500), upTo, upTo).pop();
    const stoppedAt = st ? this.cite(st) : null;
    const cur = sectionAt(this.book, upTo);
    const secs = this.book.sections;
    let parts;
    if (size === RecapSize.SHORT) {
      parts = [{ heading: null, sentences: this.summarizer.summarize(passageSentences(this.book, Math.max(0, upTo - 2500 * 7), upTo, upTo), 3, this.sectionStarts).map((s) => this.cite(s)) }];
    } else if (size === RecapSize.PARAGRAPH) {
      const from = secs[Math.max(0, cur - 2)].start;
      parts = [{ heading: null, sentences: this.summarizer.summarize(passageSentences(this.book, from, upTo, upTo), 5, this.sectionStarts).map((s) => this.cite(s)) }];
    } else {
      const read = secs.filter((s) => s.start < upTo);
      const recent = read.slice(-12), earlier = read.slice(0, Math.max(0, read.length - 12));
      parts = [];
      if (earlier.length) parts.push({ heading: "Earlier", sentences: this.summarizer.summarize(passageSentences(this.book, earlier[0].start, earlier[earlier.length - 1].end, upTo), 3, this.sectionStarts).map((s) => this.cite(s)) });
      for (const sec of recent) {
        const picked = this.summarizer.summarize(passageSentences(this.book, sec.start, Math.min(sec.end, upTo), upTo), 2, this.sectionStarts);
        if (picked.length) parts.push({ heading: sec.title, sentences: picked.map((s) => this.cite(s)) });
      }
    }
    const windowStart = size === RecapSize.SHORT ? Math.max(0, upTo - 15000) : size === RecapSize.PARAGRAPH ? secs[Math.max(0, cur - 2)].start : 0;
    return { size, parts: parts.map((p) => ({ heading: p.heading, sentences: SpoilerGuard.filter(p.sentences, limit, this.index) })).filter((p) => p.sentences.length),
      stoppedAt, people: this.topCharacters(windowStart, upTo, 5) };
  }

  topCharacters(from, to, k) {
    const counts = new Map();
    for (const m of this.index.entities.mentionsIn(from, to)) if (this.index.entities.byId(m.entity).kind === EntityKind.CHARACTER) counts.set(m.entity, (counts.get(m.entity) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, k).map(([id]) => this.index.entities.byId(id));
  }

  // ---- timeline and character map
  timeline(gate) {
    const limit = gateLimit(gate);
    return this.book.sections.filter((s) => s.start < limit).map((sec) => {
      const to = Math.min(sec.end, limit);
      const sentences = passageSentences(this.book, sec.start, to, limit);
      const narr = sentences.filter((s) => T.dialogueRatio(s.text) < 0.6);
      const events = this.summarizer.summarize(narr.length ? narr : sentences, 2, this.sectionStarts);
      const introduced = this.index.entities.entities.filter((e) => e.kind === EntityKind.CHARACTER && e.firstPos >= sec.start && e.firstPos < to && e.countBefore(limit) >= 3);
      return { section: sec, title: sec.title, events: SpoilerGuard.filter(events.map((s) => this.cite(s)), limit, this.index), introduced, partial: sec.end > limit };
    });
  }

  characterMap(gate, maxNodes = 36) {
    const limit = gateLimit(gate);
    const nodes = this.index.entities.entities.filter((e) => e.kind === EntityKind.CHARACTER && e.isMetBy(limit))
      .map((e) => ({ entity: e, weight: e.countBefore(limit) })).filter((n) => n.weight >= 3).sort((a, b) => b.weight - a.weight).slice(0, maxNodes);
    const ids = new Set(nodes.map((n) => n.entity.id));
    const edges = this.index.entities.edges(limit).filter(([a, b]) => ids.has(a) && ids.has(b)).map(([a, b, s]) => ({ a, b, strength: s }));
    return { nodes, edges };
  }

  /** Chapter titles can spoil; STRICT hides unread ones. */
  tocTitle(section, gate) {
    if (gate.dial !== SpoilerDial.STRICT || section.start < gateLimit(gate)) return section.title;
    return NEUTRAL_TITLE.test(section.title.trim()) ? section.title : `Section ${section.index + 1}`;
  }
}
