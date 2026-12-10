// Bindings for books that came without a cover: cloth over boards, gilt lettering, a tooled
// frame. Three period styles — a framed Victorian binding, a label binding with gilt bands,
// and an art-nouveau arch — chosen and coloured by the book, so each one is always the same.
const W = 360, H = 540;
const CLOTHS = [[36, 66, 50], [104, 28, 34], [32, 46, 86], [86, 58, 34], [68, 32, 58], [28, 28, 32], [34, 70, 78], [118, 90, 42], [60, 72, 40], [116, 52, 32]];
const cache = new Map();

export const javaHash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0; return h & 0x7fffffff; };
export const clothFor = (seed) => { const c = CLOTHS[javaHash(seed) % CLOTHS.length]; return `rgb(${c})`; };
const DISPLAY = "'Cormorant', 'Cormorant Garamond', Georgia, serif";

function rnd(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function leather(g, cloth, seed) {
  g.fillStyle = `rgb(${cloth})`; g.fillRect(0, 0, W, H);
  const r = rnd(seed), img = g.getImageData(0, 0, W, H), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const n = (r() - 0.5) * 18; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(img, 0, 0);
  // Pebbled grain.
  for (let k = 0; k < 900; k++) { g.fillStyle = r() < 0.5 ? "rgba(0,0,0,.08)" : "rgba(255,240,210,.05)"; g.beginPath(); g.arc(r() * W, r() * H, 1 + r() * 2.4, 0, 6.3); g.fill(); }
  g.strokeStyle = "rgba(255,255,255,.055)"; g.lineWidth = 1;
  for (let x = -H; x < W; x += 5) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + H, H); g.stroke(); }
}
const gold = (g, y0, y1) => { const gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, "rgb(248,220,140)"); gr.addColorStop(0.35, "rgb(180,132,52)"); gr.addColorStop(0.65, "rgb(238,200,116)"); gr.addColorStop(1, "rgb(160,114,40)"); return gr; };
const stroke = (g, w, y0 = 0, y1 = H) => { g.lineWidth = w; g.strokeStyle = gold(g, y0, y1); g.lineCap = "round"; };

function wrapLines(g, text, width, maxLines) {
  const words = text.split(/\s+/).filter(Boolean); const lines = []; let line = "";
  for (const w of words) { const t = line ? line + " " + w : w; if (g.measureText(t).width <= width || !line) line = t; else { lines.push(line); line = w; } }
  if (line) lines.push(line);
  return lines.length <= maxLines && lines.every((l) => g.measureText(l).width <= width) ? lines : null;
}
function lettering(g, text, cx, top, width, maxSize, minSize, maxLines, italic, box) {
  let size = maxSize, lines;
  for (;;) {
    g.font = `${italic ? "italic 500" : "600"} ${size}px ${DISPLAY}`;
    lines = wrapLines(g, text, width, maxLines);
    const hgt = (lines?.length || maxLines) * size * 0.98;
    if ((lines && (!box || hgt <= box.h - 20)) || size <= minSize) break;
    size -= 2;
  }
  if (!lines) { lines = wrapLines(g, text, width, 99) || [text]; lines = lines.slice(0, maxLines); const last = lines.length - 1; while (g.measureText(lines[last] + "…").width > width && lines[last].length > 1) lines[last] = lines[last].slice(0, -1); lines[last] += "…"; }
  const lh = size * 0.98, hgt = lines.length * lh;
  const y = box ? box.y + box.h / 2 - hgt / 2 : top;
  g.textAlign = "center"; g.textBaseline = "top";
  lines.forEach((l, i) => { g.fillStyle = "rgba(0,0,0,.6)"; g.fillText(l, cx + 1.5, y + i * lh + 1.5); });
  lines.forEach((l, i) => { g.fillStyle = gold(g, y + i * lh, y + i * lh + size * 1.1); g.fillText(l, cx, y + i * lh); });
  return y + hgt;
}
function fleuron(g, cx, cy, s) {
  g.fillStyle = gold(g, cy - s, cy + s); g.beginPath(); g.moveTo(cx, cy - s); g.lineTo(cx + s * 0.6, cy); g.lineTo(cx, cy + s); g.lineTo(cx - s * 0.6, cy); g.closePath(); g.fill();
  stroke(g, 1.6, cy - s, cy + s);
  for (const dir of [-1, 1]) { g.beginPath(); g.moveTo(cx + dir * s * 0.7, cy); g.bezierCurveTo(cx + dir * s * 1.6, cy - s * 0.9, cx + dir * s * 2.4, cy + s * 0.5, cx + dir * s * 1.7, cy + s * 0.55); g.stroke(); }
}
function rule(g, cx, y, half) {
  stroke(g, 1.6, y - 4, y + 4); g.beginPath(); g.moveTo(cx - half, y); g.lineTo(cx - 10, y); g.moveTo(cx + 10, y); g.lineTo(cx + half, y); g.stroke();
  g.fillStyle = gold(g, y - 5, y + 5); g.beginPath(); g.moveTo(cx, y - 5); g.lineTo(cx + 6, y); g.lineTo(cx, y + 5); g.lineTo(cx - 6, y); g.closePath(); g.fill();
}
function framed(g, left, title, author) {
  const o = { l: left, t: 24, r: W - 22, b: H - 24 };
  stroke(g, 3); g.strokeRect(o.l, o.t, o.r - o.l, o.b - o.t);
  const i = { l: o.l + 9, t: o.t + 9, r: o.r - 9, b: o.b - 9 };
  stroke(g, 1.4); g.strokeRect(i.l, i.t, i.r - i.l, i.b - i.t);
  for (const [x, y] of [[i.l, i.t], [i.r, i.t], [i.l, i.b], [i.r, i.b]]) { g.fillStyle = gold(g, y - 5, y + 5); g.beginPath(); g.arc(x, y, 5, 0, 6.3); g.fill(); }
  const cx = (o.l + o.r) / 2, w = i.r - i.l - 30;
  fleuron(g, cx, 74, 12);
  const end = lettering(g, title, cx, 112, w, 54, 26, 5, false);
  rule(g, cx, end + 26, 70);
  lettering(g, author, cx, H - 112, w, 25, 16, 2, true);
  fleuron(g, cx, H - 58, 9);
}
function labelled(g, left, title, author) {
  const cx = (left + W - 20) / 2;
  for (const y of [36, 46, H - 46, H - 36]) { stroke(g, y === 36 || y === H - 36 ? 3 : 1.4); g.beginPath(); g.moveTo(left, y); g.lineTo(W - 20, y); g.stroke(); }
  const L = { x: left + 22, y: H * 0.17, w: W - 42 - left - 22, h: H * 0.36 };
  g.fillStyle = "rgba(0,0,0,.47)"; round(g, L.x, L.y, L.w, L.h, 8); g.fill();
  stroke(g, 1.4); round(g, L.x + 6, L.y + 6, L.w - 12, L.h - 12, 6); g.stroke();
  lettering(g, title, cx, 0, L.w - 30, 50, 22, 4, false, L);
  const ey = H * 0.69;
  stroke(g, 2.2, ey - 34, ey + 34); g.beginPath(); g.arc(cx, ey, 34, 0, 6.3); g.stroke();
  stroke(g, 1, ey - 26, ey + 26); g.beginPath(); g.arc(cx, ey, 26, 0, 6.3); g.stroke();
  g.fillStyle = gold(g, ey - 20, ey + 20); g.beginPath();
  for (let k = 0; k < 16; k++) { const r = k % 2 ? 8 : 20, a = Math.PI * k / 8 - Math.PI / 2; const x = cx + r * Math.cos(a), y = ey + r * Math.sin(a); k ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.closePath(); g.fill();
  lettering(g, author, cx, H * 0.8, W - left - 70, 24, 16, 2, true);
}
function nouveau(g, left, title, author) {
  const l = left + 8, r = W - 28, top = 30, bottom = H - 30, cx = (l + r) / 2;
  const arch = (k) => { g.beginPath(); g.moveTo(l + k, bottom - k); g.lineTo(l + k, top + 90 + k * 0.6); g.bezierCurveTo(l + k, top + 20 + k * 1.4, cx - 40 + k * 0.4, top + k * 1.2, cx, top + k * 1.2); g.bezierCurveTo(cx + 40 - k * 0.4, top + k * 1.2, r - k, top + 20 + k * 1.4, r - k, top + 90 + k * 0.6); g.lineTo(r - k, bottom - k); g.closePath(); };
  stroke(g, 2.6); arch(0); g.stroke(); stroke(g, 1.2); arch(10); g.stroke();
  const end = lettering(g, title, cx, top + 70, r - l - 44, 52, 24, 4, false);
  lettering(g, author, cx, end + 14, r - l - 60, 23, 15, 2, true);
  const fy = bottom - 16;
  for (let k = 0; k < 7; k++) { const rad = 30 + k * 15; stroke(g, k % 2 ? 1 : 1.8, fy - rad, fy); g.beginPath(); g.arc(cx, fy, rad, (200 * Math.PI) / 180, (340 * Math.PI) / 180); g.stroke(); }
  for (let k = 0; k < 9; k++) { const a = ((200 + k * 17.5) * Math.PI) / 180; const x = cx + 128 * Math.cos(a), y = fy + 128 * Math.sin(a); g.fillStyle = gold(g, y - 5, y + 5); g.beginPath(); g.arc(x, y, 5, 0, 6.3); g.fill(); }
}
const round = (g, x, y, w, hh, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + hh, r); g.arcTo(x + w, y + hh, x, y + hh, r); g.arcTo(x, y + hh, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };

/** A data URL of the binding for this book (cached). */
export function coverArt(title, author, seed = title) {
  const key = `${seed}|${title}|${author}`;
  if (cache.has(key)) return cache.get(key);
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d", { willReadFrequently: true });
  const h = javaHash(seed), cloth = CLOTHS[h % CLOTHS.length], style = Math.floor(h / CLOTHS.length) % 3;
  leather(g, cloth, h);
  const left = 34;
  [framed, labelled, nouveau][style](g, left, title || "Untitled", author || "");
  let gr = g.createLinearGradient(0, 0, 22, 0); gr.addColorStop(0, "rgba(0,0,0,.51)"); gr.addColorStop(1, "rgba(0,0,0,.12)"); g.fillStyle = gr; g.fillRect(0, 0, 22, H);
  g.fillStyle = "rgba(0,0,0,.47)"; g.fillRect(18, 0, 2, H); g.fillStyle = "rgba(255,240,210,.16)"; g.fillRect(21.5, 0, 1.5, H);
  gr = g.createRadialGradient(W * 0.25, H * 0.15, 0, W * 0.25, H * 0.15, W * 1.1); gr.addColorStop(0, "rgba(255,236,200,.13)"); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, "rgba(0,0,0,.27)"); gr.addColorStop(0.04, "rgba(0,0,0,0)"); gr.addColorStop(0.95, "rgba(0,0,0,0)"); gr.addColorStop(1, "rgba(0,0,0,.35)"); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  gr = g.createLinearGradient(W - 14, 0, W, 0); gr.addColorStop(0, "rgba(0,0,0,0)"); gr.addColorStop(1, "rgba(0,0,0,.31)"); g.fillStyle = gr; g.fillRect(W - 14, 0, 14, H);
  const url = c.toDataURL("image/jpeg", 0.86);
  cache.set(key, url);
  return url;
}

/** Fonts must be ready before the first binding is drawn, or the lettering falls back. */
export async function coversReady() {
  try { await Promise.all([document.fonts.load(`600 40px Cormorant`), document.fonts.load(`italic 500 20px Cormorant`)]); } catch { /* system serif */ }
}
