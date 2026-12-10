// A small zip reader (central directory, stored + deflate via DecompressionStream)
// and a writer for stored archives (used by "Export everything").
import { IngestError } from "./assembler.js";

const u16 = (d, o) => d[o] | (d[o + 1] << 8);
const u32 = (d, o) => (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0;

async function inflateRaw(data) {
  const ds = new DecompressionStream("deflate-raw");
  const stream = new Blob([data]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Lists entries without decompressing: [{name, method, offset, csize, usize}]. */
export function zipEntries(bytes) {
  const d = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let eocd = -1;
  for (let i = d.length - 22; i >= Math.max(0, d.length - 22 - 65557); i--) if (u32(d, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new IngestError("This archive is damaged and can't be opened.", "UNREADABLE");
  let count = u16(d, eocd + 10), cdOff = u32(d, eocd + 16);
  // Zip64: fall back to scanning local headers when the directory offset is out of range.
  if (cdOff === 0xffffffff || cdOff >= d.length) return scanLocal(d);
  const out = [];
  let p = cdOff;
  const dec = new TextDecoder();
  for (let n = 0; n < count && p + 46 <= d.length; n++) {
    if (u32(d, p) !== 0x02014b50) break;
    const method = u16(d, p + 10), csize = u32(d, p + 20), usize = u32(d, p + 24);
    const nl = u16(d, p + 28), xl = u16(d, p + 30), cl = u16(d, p + 32), lho = u32(d, p + 46 - 4);
    const name = dec.decode(d.subarray(p + 46, p + 46 + nl)).replace(/\\/g, "/");
    out.push({ name, method, csize, usize, lho });
    p += 46 + nl + xl + cl;
  }
  return out.filter((e) => !e.name.endsWith("/"));
}

function scanLocal(d) {
  const out = [];
  const dec = new TextDecoder();
  let p = 0;
  while (p + 30 <= d.length && u32(d, p) === 0x04034b50) {
    const flags = u16(d, p + 6), method = u16(d, p + 8);
    let csize = u32(d, p + 18);
    const usize = u32(d, p + 22), nl = u16(d, p + 26), xl = u16(d, p + 28);
    const name = dec.decode(d.subarray(p + 30, p + 30 + nl));
    const dataStart = p + 30 + nl + xl;
    if (flags & 8 && csize === 0) { // data descriptor: search for the next signature
      let q = dataStart;
      while (q + 4 <= d.length && u32(d, q) !== 0x08074b50 && u32(d, q) !== 0x04034b50 && u32(d, q) !== 0x02014b50) q++;
      csize = q - dataStart;
      out.push({ name, method, csize, usize, lho: p });
      p = u32(d, q) === 0x08074b50 ? q + 16 : q;
      continue;
    }
    out.push({ name, method, csize, usize, lho: p });
    p = dataStart + csize;
  }
  return out.filter((e) => !e.name.endsWith("/"));
}

export async function readEntry(d, e) {
  const nl = u16(d, e.lho + 26), xl = u16(d, e.lho + 28);
  const start = e.lho + 30 + nl + xl;
  const raw = d.subarray(start, start + e.csize);
  if (e.method === 0) return raw.slice();
  if (e.method === 8) return inflateRaw(raw);
  throw new IngestError("This archive uses a compression method Aura can't read.", "UNREADABLE");
}

const normalise = (p) => { const out = []; for (const s of p.split("/")) { if (!s || s === ".") continue; if (s === "..") out.pop(); else out.push(s); } return out.join("/"); };

/** Reads every entry into memory: { path: Uint8Array }. */
export async function unzip(bytes, maxTotal = 400 * 1024 * 1024) {
  const d = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const out = {};
  let total = 0;
  for (const e of zipEntries(d)) {
    const data = await readEntry(d, e);
    total += data.length;
    if (total > maxTotal) throw new IngestError("Archive is too large to open", "UNREADABLE");
    out[normalise(e.name)] = data;
  }
  return out;
}

// ---- writer (stored entries, CRC-32)
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(d) { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** files: [{name, data: Uint8Array|string}] → Blob (application/zip). */
export function zipStore(files) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  const w16 = (v) => [v & 255, (v >>> 8) & 255], w32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = typeof f.data === "string" ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    const local = new Uint8Array([...w32(0x04034b50), ...w16(20), ...w16(0x0800), ...w16(0), ...w16(0), ...w16(0), ...w32(crc), ...w32(data.length), ...w32(data.length), ...w16(name.length), ...w16(0)]);
    parts.push(local, name, data);
    central.push(new Uint8Array([...w32(0x02014b50), ...w16(20), ...w16(20), ...w16(0x0800), ...w16(0), ...w16(0), ...w16(0), ...w32(crc), ...w32(data.length), ...w32(data.length), ...w16(name.length), ...w16(0), ...w16(0), ...w16(0), ...w16(0), ...w32(0), ...w32(offset)]), name);
    offset += local.length + name.length + data.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new Uint8Array([...w32(0x06054b50), ...w16(0), ...w16(0), ...w16(files.length), ...w16(files.length), ...w32(cdSize), ...w32(offset), ...w16(0)]);
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}
