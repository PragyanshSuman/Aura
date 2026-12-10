// The cryptography behind Aura accounts. Your password never leaves the browser: it's stretched
// (PBKDF2, 600,000 rounds, salted with your email) and split with HKDF into
//   an auth key, which is all the server ever sees (and it keeps only a hash of that), and
//   a wrap key, which locks a random 256-bit data key.
// The data key encrypts your library and book files before they're uploaded. The recovery code
// is the data key itself, written out in letters, so it can unlock everything if the password is
// forgotten; the server keeps a hash of a check value derived from it, never the code.
const enc = new TextEncoder();
const ROUNDS = 600000;
const FILE_MAGIC = enc.encode("AURAF1");

export class WrongPassword extends Error { constructor() { super("That password doesn't unlock this account."); } }

export const normEmail = (e) => String(e || "").trim().toLowerCase();
export const b64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Password → { auth (base64, sent to the server), wrap (CryptoKey, stays here) }. */
export async function deriveKeys(email, password) {
  const base = await crypto.subtle.importKey("raw", enc.encode(String(password).normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode("aura-account-v1:" + normEmail(email)), iterations: ROUNDS }, base, 256);
  const root = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveBits", "deriveKey"]);
  const hkdf = (info) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(info) });
  const auth = new Uint8Array(await crypto.subtle.deriveBits(hkdf("aura-auth"), root, 256));
  const wrap = await crypto.subtle.deriveKey(hkdf("aura-wrap"), root, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  return { auth: b64(auth), wrap };
}

export const newDataKey = () => crypto.getRandomValues(new Uint8Array(32));

export async function wrapDataKey(raw, wrap) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode("aura-data-key") }, wrap, raw));
  return `v1.${b64(iv)}.${b64(ct)}`;
}

export async function unwrapDataKey(text, wrap) {
  const [v, iv, ct] = String(text).split(".");
  if (v !== "v1" || !iv || !ct) throw new WrongPassword();
  try { return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv), additionalData: enc.encode("aura-data-key") }, wrap, unb64(ct))); }
  catch { throw new WrongPassword(); }
}

/** The data key as a key this browser can use but never export. */
export const importDataKey = (raw) => crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);

/** What the server checks a recovery code against (it stores only a hash of this). */
export async function recoveryCheck(raw) {
  const tagged = new Uint8Array(16 + raw.length); tagged.set(enc.encode("aura-recovery-v1")); tagged.set(raw, 16);
  return b64(new Uint8Array(await crypto.subtle.digest("SHA-256", tagged)));
}

// ---- recovery codes: Crockford base32, groups of four (52 characters) ----------------------------
const ALPHA = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function toRecoveryCode(raw) {
  let bits = 0, value = 0, out = "";
  for (const b of raw) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += ALPHA[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += ALPHA[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g).join("-");
}
export function fromRecoveryCode(text) {
  const clean = String(text || "").toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (clean.length !== 52 || /[^0-9A-HJKMNP-TV-Z]/.test(clean)) return null;
  let bits = 0, value = 0; const out = [];
  for (const ch of clean) { value = (value << 5) | ALPHA.indexOf(ch); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return new Uint8Array(out.slice(0, 32));
}

/** How strong a password is, 0–4, with a word to say so. */
export function strength(pw, email = "") {
  if (!pw) return { score: 0, label: "" };
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26; if (/[A-Z]/.test(pw)) pool += 26; if (/\d/.test(pw)) pool += 10; if (/[^\w]/.test(pw)) pool += 33;
  let bits = pw.length * Math.log2(Math.max(pool, 1));
  if (/^(.)\1+$/.test(pw) || /^(?:password|qwerty|letmein|123456|abc123|iloveyou)/i.test(pw)) bits = Math.min(bits, 10);
  const local = normEmail(email).split("@")[0];
  if (local.length > 3 && pw.toLowerCase().includes(local)) bits -= 15;
  const score = bits < 28 ? 0 : bits < 40 ? 1 : bits < 55 ? 2 : bits < 70 ? 3 : 4;
  return { score, label: ["Too easy to guess", "Weak", "Fair", "Strong", "Very strong"][score] };
}

// ---- book files: encrypted before upload ---------------------------------------------------------
export async function sealFile(bytes, key, id) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode("aura-file:" + id) }, key, bytes));
  const out = new Uint8Array(FILE_MAGIC.length + 12 + ct.length);
  out.set(FILE_MAGIC); out.set(iv, FILE_MAGIC.length); out.set(ct, FILE_MAGIC.length + 12);
  return out;
}
export async function openFile(bytes, key, id) {
  if (!FILE_MAGIC.every((b, i) => bytes[i] === b)) throw new Error("That isn't an encrypted Aura book.");
  const iv = bytes.slice(FILE_MAGIC.length, FILE_MAGIC.length + 12);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: enc.encode("aura-file:" + id) }, key, bytes.slice(FILE_MAGIC.length + 12)));
}
