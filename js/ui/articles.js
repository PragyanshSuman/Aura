// Read it later: save a web article (or pasted text) into your library, cleaned of menus, ads
// and clutter, so it reads like a book — with highlights, notes, the dictionary and read aloud.
import { store } from "../data/store.js";
import { serverUrl } from "../data/server.js";
import { h, toast, dialog } from "./dom.js";

const KEEP = new Set(["P", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "UL", "OL", "LI", "PRE", "CODE", "EM", "I", "STRONG", "B", "A", "BR", "HR", "TABLE", "THEAD", "TBODY", "TR", "TD", "TH", "SUP", "SUB", "FIGCAPTION", "DL", "DT", "DD", "SMALL", "MARK", "S", "U", "Q", "CITE", "ABBR"]);
const DROP = "script,style,noscript,iframe,svg,canvas,form,button,input,select,textarea,nav,footer,aside,header:not(article header),[role=navigation],[role=banner],[role=complementary],[aria-hidden=true],.ad,.ads,.advert,.share,.social,.newsletter,.related,.comments,#comments,.cookie,.subscribe,.promo,.sidebar,.breadcrumb,.paywall";
const escHtml = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

async function fetchPage(url) {
  const tries = [serverUrl(`proxy/fetch?url=${encodeURIComponent(url)}`), url];
  let last;
  for (const u of tries) {
    try {
      const r = await fetch(u, { credentials: "omit" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const type = r.headers.get("content-type") || "";
      if (!/html|xml|text\/plain/.test(type)) throw new Error("That link isn't a web page.");
      return { text: await r.text(), plain: type.includes("text/plain") };
    } catch (e) { last = e; }
  }
  const err = new Error(`Couldn't fetch that page${last?.message?.startsWith("HTTP") ? ` (${last.message})` : ""}. Most sites only allow it through Aura's own server, which this copy of Aura isn't using. Or copy the article's text and use “Paste text”.`);
  err.cause = last; throw err;
}

/** The main readable part of a page, Readability-style: the block with the most real prose. */
export function extract(html, url) {
  // Older sites separate paragraphs with <br><br> instead of <p>: make those real paragraphs.
  html = html.replace(/(?:<br\s*\/?>\s*(?:&nbsp;)?\s*){2,}/gi, "</p>\n\n<p>");
  const doc = new DOMParser().parseFromString(html, "text/html");
  const meta = (sel) => doc.querySelector(sel)?.getAttribute("content")?.trim();
  const title = meta('meta[property="og:title"]') || doc.querySelector("h1")?.textContent?.trim() || doc.title?.trim() || url;
  const author = meta('meta[name="author"]') || meta('meta[property="article:author"]') || doc.querySelector('[rel="author"], .byline, .author')?.textContent?.trim() || "";
  const site = meta('meta[property="og:site_name"]') || new URL(url).hostname.replace(/^www\./, "");
  const date = meta('meta[property="article:published_time"]') || doc.querySelector("time[datetime]")?.getAttribute("datetime") || "";
  const desc = meta('meta[name="description"]') || meta('meta[property="og:description"]') || "";
  doc.querySelectorAll(DROP).forEach((n) => n.remove());
  let best = doc.querySelector("article") || doc.querySelector("[role=main], main");
  const prose = (el) => [...el.querySelectorAll("p")].reduce((s, p) => s + (p.textContent.trim().length > 40 && !p.querySelector("p") ? p.textContent.trim().length : 0), 0);
  if (!best || prose(best) < 500) {
    let score = 0;
    for (const el of doc.body?.querySelectorAll("div, section, article, main, td") || []) {
      const text = prose(el); if (text < 300) continue;
      const links = [...el.querySelectorAll("a")].reduce((s, a) => s + a.textContent.length, 0);
      const sc = text * (1 - Math.min(0.9, links / Math.max(1, el.textContent.length))) - el.querySelectorAll("div").length * 8;
      if (sc > score) { score = sc; best = el; }
    }
  }
  best ||= doc.body;
  const clean = (node) => {
    let out = "";
    for (const c of node.childNodes) {
      if (c.nodeType === 3) { out += escHtml(c.textContent); continue; }
      if (c.nodeType !== 1) continue;
      const tag = c.tagName;
      const inner = clean(c);
      // Layout tables (no header cells) are unwrapped; real data tables are kept.
      const layoutTable = /^(TABLE|TBODY|THEAD|TR|TD|TH)$/.test(tag) && !c.closest("table")?.querySelector("th");
      if (!KEEP.has(tag) || layoutTable) { out += /^(DIV|SECTION|ARTICLE|FIGURE|MAIN|TABLE|TBODY|TR|TD|CENTER)$/.test(tag) && inner.trim() ? `\n\n${inner}\n\n` : inner; continue; }
      if (tag === "A") { const href = c.getAttribute("href"); let abs = ""; try { abs = href && !href.startsWith("#") ? new URL(href, url).href : ""; } catch { /* bad link */ } out += abs.startsWith("http") ? `<a href="${escHtml(abs)}">${inner}</a>` : inner; continue; }
      if (tag === "BR" || tag === "HR") { out += `<${tag.toLowerCase()}>`; continue; }
      if (/^H[1-6]$/.test(tag) && c.textContent.trim() === title) continue;
      if (!inner.trim() && !/^(TD|TH)$/.test(tag)) continue;
      out += `<${tag.toLowerCase()}>${inner}</${tag.toLowerCase()}>`;
    }
    return out;
  };
  let body = clean(best).replace(/\n{3,}/g, "\n\n");
  // Bare text runs between blocks become paragraphs.
  body = body.split(/\n\n+/).map((chunk) => (/^\s*</.test(chunk) || !chunk.trim() ? chunk : `<p>${chunk.trim()}</p>`)).join("\n");
  const words = body.replace(/<[^>]+>/g, " ").trim().split(/\s+/).length;
  return { title: title.slice(0, 200), author: author.slice(0, 120), site, date, desc, body, words };
}

function wrap({ title, author, site, date, desc, body }, url) {
  const when = date ? new Date(date) : null;
  const dateText = when && !isNaN(when) ? when.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) : "";
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escHtml(title)}</title>${author ? `<meta name="author" content="${escHtml(author)}">` : ""}<meta name="description" content="${escHtml(desc)}"><meta name="publisher" content="${escHtml(site)}"></head>
<body><h1>${escHtml(title)}</h1><p><em>${escHtml([author, site, dateText].filter(Boolean).join(" · "))}</em></p>${body}
<hr><p><small>Saved from <a href="${escHtml(url)}">${escHtml(url)}</a> on ${new Date().toLocaleDateString()}.</small></p></body></html>`;
}

export async function saveArticle(url, { open = false } = {}) {
  url = url.trim(); if (!/^https?:\/\//i.test(url)) url = "https://" + url;
  try { new URL(url); } catch { throw new Error("That doesn't look like a web address."); }
  const t = toast("Fetching the article…", { ms: 60000 });
  try {
    const page = await fetchPage(url);
    const a = page.plain ? { title: new URL(url).pathname.split("/").pop() || url, author: "", site: new URL(url).hostname, date: "", desc: "", body: page.text.split(/\n{2,}/).map((p) => `<p>${escHtml(p.trim())}</p>`).join("\n"), words: page.text.split(/\s+/).length } : extract(page.text, url);
    if (a.words < 60) throw new Error("There's hardly any text on that page — it may need you to sign in, or it's mostly pictures. Copy the text and use “Paste text” instead.");
    const html = wrap(a, url);
    const name = `${a.title.replace(/[\\/:*?"<>|]+/g, " ").slice(0, 80) || "Article"}.html`;
    const r = await store.importBytes(new TextEncoder().encode(html), name, { article: true, sourceUrl: url, site: a.site, author: a.author });
    t.remove();
    if (r.entry.author !== a.author && a.author) await store.updateEntry(r.entry.id, { author: a.author });
    toast(r.alreadyHad ? `“${r.entry.title}” is already in your library.` : `Saved “${r.entry.title}” · about ${Math.max(1, Math.round(a.words / (store.pace() || 238)))} min read.`, { action: "Read", onAction: () => { location.hash = `#/read/${encodeURIComponent(r.entry.id)}`; } });
    if (open) location.hash = `#/read/${encodeURIComponent(r.entry.id)}`;
    return r.entry;
  } catch (e) { t.remove(); throw e; }
}

export async function saveArticleDialog(prefill = "") {
  const input = h("input.field", { type: "url", placeholder: "https://…", value: prefill, autofocus: true, "aria-label": "Article link" });
  const err = h("p.field-error");
  await dialog({
    title: "Save an article", lux: true,
    body: h("div.form", h("p.small.muted", "Paste a link to an essay, a news story, a blog post or documentation. Aura keeps just the text, so it reads like a book — with highlights, notes, the dictionary and read aloud — even offline."), input, err,
      h("p.small.faint", "Tip: copy a link anywhere and press Ctrl+V on any Aura screen.")),
    actions: [{ label: "Cancel" }, { label: "Save", primary: true, onClick: async () => { try { await saveArticle(input.value); } catch (e) { err.textContent = e.message; return false; } } }, { label: "Save & read", onClick: async () => { try { await saveArticle(input.value, { open: true }); } catch (e) { err.textContent = e.message; return false; } } }],
  });
}

export async function saveText(text, title) {
  const lines = text.trim().split(/\r?\n/);
  const t = (title || lines[0] || "Untitled note").trim().slice(0, 80);
  const md = title ? `# ${t}\n\n${text.trim()}\n` : (lines[0].startsWith("#") ? text.trim() : `# ${t}\n\n${lines.slice(1).join("\n").trim() || t}\n`);
  const r = await store.importBytes(new TextEncoder().encode(md), `${t.replace(/[\\/:*?"<>|]+/g, " ")}.md`, { article: true });
  toast(`Saved “${r.entry.title}”.`, { action: "Read", onAction: () => { location.hash = `#/read/${encodeURIComponent(r.entry.id)}`; } });
  return r.entry;
}

export async function pasteTextDialog(prefill = "") {
  const title = h("input.field", { placeholder: "Title (optional)", "aria-label": "Title" });
  const text = h("textarea.field", { rows: 10, placeholder: "Paste or type text — notes from a lecture, an email worth keeping, a chapter someone sent you. Markdown works.", value: prefill, autofocus: true, "aria-label": "Text" });
  await dialog({
    title: "New document from text", lux: true,
    body: h("div.form", title, text),
    actions: [{ label: "Cancel" }, { label: "Save", primary: true, onClick: async () => { if (text.value.trim().length < 20) { text.focus(); return false; } await saveText(text.value, title.value.trim()); } }],
  });
}

/** Ctrl+V on any screen (outside text fields): a link becomes an article, a long text a document. */
export function installPaste() {
  addEventListener("paste", (e) => {
    if (e.target.closest?.("input, textarea, [contenteditable]") || window.__auraReader || document.querySelector(".scrim.on")) return;
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); import("./home.js").then((m) => m.importWithProgress(files)); return; }
    const text = e.clipboardData?.getData("text/plain")?.trim();
    if (!text) return;
    if (/^https?:\/\/\S+$/i.test(text)) { e.preventDefault(); toast("Save this link as an article?", { action: "Save", onAction: () => saveArticle(text).catch((err) => toast(err.message, { ms: 8000 })), ms: 8000 }); }
    else if (text.length > 200) { e.preventDefault(); pasteTextDialog(text); }
  });
}
