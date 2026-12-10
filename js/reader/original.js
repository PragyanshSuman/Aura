// Original layout: the publisher's own pages. EPUB chapters are shown in a sandboxed frame
// with scripts off; PDFs are drawn page by page; HTML and text files as they came.
import { store, mimeOf } from "../data/store.js";
import { h, icon, iconBtn, toast } from "../ui/dom.js";
import { loadPdfJs, pdfOptions } from "../ingest/pdf.js";
import { decodeText } from "../ingest/assembler.js";

const resolve = (base, rel) => {
  if (/^([a-z]+:|#|\/\/)/i.test(rel)) return null;
  const parts = base.split("/"); parts.pop();
  for (const seg of rel.split("#")[0].split("?")[0].split("/")) { if (seg === "..") parts.pop(); else if (seg && seg !== ".") parts.push(decodeURIComponent(seg)); }
  return parts.join("/");
};

export class OriginalView {
  constructor(R) { this.R = R; this.urls = []; }

  async mount() {
    const R = this.R, e = R.entry;
    this.el = h("div", { style: { position: "absolute", inset: "0", zIndex: "15", background: "var(--desk)", display: "flex", flexDirection: "column" } });
    this.bar = h("div.reach-top", { style: { position: "relative", transform: "none", opacity: "1" } },
      iconBtn("back", "Back to library", () => R.exit()),
      h("div.title", h("b", R.book.meta.title), h("small", "Original layout")),
      this.pageInfo = h("span.small", { style: { color: "var(--secondary)", padding: "0 8px" } }),
      iconBtn("back", "Previous page", () => this.go(-1)), iconBtn("fwd", "Next page", () => this.go(1)),
      h("button.btn.small.primary", { style: { marginLeft: "6px" }, html: `${icon("layout", 16)} Aura layout`, onclick: () => R.showOriginal(false) }));
    this.body = h("div", { style: { position: "relative", flex: "1", minHeight: "0" } });
    this.el.append(this.bar, this.body);
    R.root.append(this.el);
    this.onKey = (ev) => { if (ev.target.closest?.("input")) return; if (ev.key === "ArrowRight" || ev.key === "PageDown") { ev.preventDefault(); ev.stopImmediatePropagation(); this.go(1); } if (ev.key === "ArrowLeft" || ev.key === "PageUp") { ev.preventDefault(); ev.stopImmediatePropagation(); this.go(-1); } };
    addEventListener("keydown", this.onKey, true);
    try {
      if (e.format === "PDF") await this.pdf();
      else if (e.format === "EPUB") await this.epub();
      else if (e.format === "HTML") await this.html();
      else if (e.format === "TXT" || e.format === "MARKDOWN") await this.text();
      else { this.body.append(h("div.loading-book", "This format has no original layout to show.")); }
    } catch (err) { console.error(err); this.body.append(h("div.loading-book", `Couldn't show the original: ${err.message}`)); }
  }

  // ---- PDF ----
  async pdf() {
    const file = await store.getFile(this.R.entry.id);
    const pdfjs = await loadPdfJs();
    this.doc = await pdfjs.getDocument(pdfOptions(new Uint8Array(await file.arrayBuffer()))).promise;
    this.n = this.doc.numPages;
    this.page = Math.max(1, Math.min(this.n, (this.R.st.originalPage || 0) + 1));
    this.wrap = h("div.pdf-wrap"); this.body.append(this.wrap);
    this.canvas = h("canvas", { "aria-label": "PDF page" }); this.wrap.append(this.canvas);
    this.ro = new ResizeObserver(() => this.renderPdf()); this.ro.observe(this.wrap);
    await this.renderPdf();
  }
  async renderPdf() {
    if (!this.doc) return;
    const p = await this.doc.getPage(this.page);
    const base = p.getViewport({ scale: 1 });
    const w = this.wrap.clientWidth - 32, hgt = this.wrap.clientHeight - 32;
    const scale = Math.min(w / base.width, Math.max(hgt / base.height, w / base.width * 0.5)) * (devicePixelRatio || 1);
    const vp = p.getViewport({ scale: Math.max(0.5, Math.min(scale, 4)) });
    const c = this.canvas; c.width = vp.width; c.height = vp.height; c.style.width = vp.width / (devicePixelRatio || 1) + "px";
    this.task?.cancel?.();
    this.task = p.render({ canvasContext: c.getContext("2d"), viewport: vp });
    try { await this.task.promise; } catch { /* cancelled */ }
    this.pageInfo.textContent = `Page ${this.page} of ${this.n}`;
  }

  // ---- EPUB ----
  async epub() {
    const orig = await store.getOriginal(this.R.entry.id);
    if (!orig) { this.body.append(h("div.loading-book", "The original pages weren't kept for this book.")); return; }
    this.orig = orig;
    const blob = new Map();
    const urlFor = (path) => {
      if (blob.has(path)) return blob.get(path);
      const data = orig[path]; if (!data) return null;
      let bytes = data, type = mimeOf(path);
      if (/\.css$/i.test(path)) bytes = new TextEncoder().encode(this.rewriteCss(decodeText(data), path, urlFor));
      const u = URL.createObjectURL(new Blob([bytes], { type })); this.urls.push(u); blob.set(path, u); return u;
    };
    this.urlFor = urlFor;
    this.chapters = [...new Set(this.R.book.sections.map((s) => s.href).filter((x) => x && orig[x]))];
    if (!this.chapters.length) this.chapters = Object.keys(orig).filter((k) => /\.x?html?$/i.test(k));
    const cur = this.R.book.sections[this.R.pager.section]?.href;
    this.page = Math.max(1, this.chapters.indexOf(cur) + 1); this.n = this.chapters.length;
    this.frame = h("iframe.orig-frame", { sandbox: "allow-same-origin", title: "Original layout", referrerpolicy: "no-referrer" });
    this.body.append(this.frame);
    this.showChapter();
  }
  rewriteCss(css, path, urlFor) { return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, rel) => { const p = resolve(path, rel); const u = p && urlFor(p); return u ? `url("${u}")` : m; }); }
  showChapter() {
    const path = this.chapters[this.page - 1]; if (!path) return;
    const src = decodeText(this.orig[path]);
    const doc = new DOMParser().parseFromString(src, /<\?xml|xmlns=/.test(src.slice(0, 300)) ? "application/xhtml+xml" : "text/html");
    const d = doc.querySelector("parsererror") ? new DOMParser().parseFromString(src, "text/html") : doc;
    d.querySelectorAll("script, iframe, object, embed").forEach((x) => x.remove());
    for (const el of d.querySelectorAll("[src], [href], image, use")) {
      for (const at of ["src", "href", "xlink:href"]) {
        const v = el.getAttribute(at); if (!v) continue;
        if (el.localName === "a") { el.removeAttribute("href"); continue; }
        const p = resolve(path, v); const u = p && this.urlFor(p); if (u) el.setAttribute(at, u);
      }
    }
    for (const st of d.querySelectorAll("style")) st.textContent = this.rewriteCss(st.textContent, path, this.urlFor);
    const head = d.querySelector("head") || d.documentElement;
    const meta = d.createElement("style"); meta.textContent = "html{background:#fff}body{margin:1.5em auto;max-width:46em;padding:0 1.2em;}img,svg{max-width:100%;height:auto}";
    head.prepend(meta);
    this.frame.srcdoc = "<!DOCTYPE html>" + d.documentElement.outerHTML;
    this.pageInfo.textContent = `Chapter ${this.page} of ${this.n}`;
  }

  async html() {
    const file = await store.getFile(this.R.entry.id); const text = decodeText(new Uint8Array(await file.arrayBuffer()));
    this.frame = h("iframe.orig-frame", { sandbox: "", title: "Original layout", srcdoc: text.replace(/<script[\s\S]*?<\/script>/gi, "") });
    this.body.append(this.frame); this.n = 1; this.page = 1;
  }
  async text() {
    const file = await store.getFile(this.R.entry.id); const text = decodeText(new Uint8Array(await file.arrayBuffer()));
    this.body.append(h("pre", { style: { position: "absolute", inset: "0", margin: "0", overflow: "auto", padding: "24px", background: "var(--bg)", color: "var(--text)", font: "14px/1.6 ui-monospace, Consolas, monospace", whiteSpace: "pre-wrap" } }, text));
    this.n = 1; this.page = 1;
  }

  go(d) {
    if (!this.n) return;
    const next = Math.max(1, Math.min(this.n, this.page + d));
    if (next === this.page) { toast(d > 0 ? "That's the last page." : "That's the first page."); return; }
    this.page = next;
    if (this.doc) { this.renderPdf(); this.R.st.originalPage = this.page - 1; this.R.saveSoon(); }
    else if (this.chapters) this.showChapter();
  }

  destroy() {
    removeEventListener("keydown", this.onKey, true);
    this.ro?.disconnect(); this.task?.cancel?.(); this.doc?.destroy?.();
    for (const u of this.urls) URL.revokeObjectURL(u);
    this.el?.remove();
  }
}
