// Search inside every book at once. Each book's passage index is built the first time it's
// needed (in idle moments where possible) and kept, so later searches are instant.
import { store } from "./store.js";
import { db } from "./db.js";
import { TextIndex, snippetOf } from "../core/librarian.js";
import { bookText, blockAt } from "../core/model.js";
import * as T from "../core/textutil.js";

const memo = new Map();
const KEY = (id) => `tix:${id}`;

export async function indexOf(id) {
  if (memo.has(id)) return memo.get(id);
  const e = store.entry(id);
  let ix = await db.get("kv", KEY(id));
  if (!ix || ix.parser !== e?.parser) {
    const book = await store.getBook(id);
    if (!book) return null;
    ix = { ...TextIndex.build(book), parser: e?.parser };
    db.put("kv", KEY(id), ix);
  }
  memo.set(id, ix);
  return ix;
}
export const forget = (id) => { memo.delete(id); db.del("kv", KEY(id)); };

/** Builds missing indexes a few at a time while the browser is idle. */
export function warmUp() {
  const todo = store.visibleLibrary().map((e) => e.id).filter((id) => !memo.has(id));
  const step = () => {
    const id = todo.shift(); if (!id) return;
    indexOf(id).catch(() => {}).finally(() => (window.requestIdleCallback ? requestIdleCallback(step, { timeout: 4000 }) : setTimeout(step, 300)));
  };
  (window.requestIdleCallback ? requestIdleCallback(step, { timeout: 4000 }) : setTimeout(step, 1500));
}

/** [{ entry, snippet, block, score }] best first, a few passages per book. */
export async function searchAll(query, { limit = 30, perBook = 3, onProgress } = {}) {
  const terms = T.terms(query);
  if (!terms.length) return [];
  const need = Math.max(1, Math.ceil(terms.length * 0.6));
  const out = [];
  const lib = store.visibleLibrary();
  let n = 0;
  for (const e of lib) {
    onProgress?.(++n, lib.length);
    const ix = await indexOf(e.id).catch(() => null);
    if (!ix) continue;
    const hits = TextIndex.search(ix, terms, perBook).filter((x) => x[2] >= need);
    if (!hits.length) continue;
    const book = await store.getBook(e.id);
    for (const [p, score, matched] of hits) {
      const start = ix.spans[p * 2], end = ix.spans[p * 2 + 1];
      const [snippet, off] = snippetOf(bookText(book, start, end), terms);
      out.push({ entry: e, snippet, block: blockAt(book, start + off), score: score * matched });
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}
