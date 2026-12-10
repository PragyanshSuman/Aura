// The secret room behind the bookcase. Opening it asks you to prove it's you: your device's
// own unlock (fingerprint, face or Windows Hello, through WebAuthn) where the browser offers it,
// or a PIN. Books kept there disappear from the library, search, Home and the companion.
import { db } from "../data/db.js";
import { h, dialog, toast } from "../ui/dom.js";

const enc = new TextEncoder();
const b64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function hashPin(pin, salt) {
  const key = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  return b64(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 150000 }, key, 256));
}
async function platformAvailable() {
  try { return !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; }
}

export const secretRoom = {
  unlocked: false,
  async config() { return (await db.get("kv", "secret")) || null; },
  async isSetUp() { return !!(await this.config()); },

  /** Sets up the lock the first time; resolves true when the room can be used. */
  async ensureSetUp() {
    if (await this.isSetUp()) return this.unlocked || this.unlock();
    const bio = await platformAvailable();
    const pin = h("input.field", { type: "password", inputmode: "numeric", autocomplete: "new-password", placeholder: "At least 4 digits", "aria-label": "Choose a PIN", autofocus: true });
    const pin2 = h("input.field", { type: "password", inputmode: "numeric", autocomplete: "new-password", placeholder: "Repeat the PIN", "aria-label": "Repeat the PIN", style: { marginTop: "8px" } });
    const err = h("p.field-error");
    let ok = false;
    await dialog({ lux: !document.querySelector(".reader-root"), title: "Set up the secret room", body: h("div", h("p.dlg-body", "Books you keep behind the bookcase vanish from your library, search, Home and the companion. Only you can open it."),
      bio ? h("p.dlg-body", "Your device can unlock it with your fingerprint, face or screen lock. Choose a PIN too, as a fallback.") : h("p.dlg-body", "Choose a PIN to open it."), pin, pin2, err),
      actions: [{ label: "Cancel" }, { label: bio ? "Continue" : "Set PIN", primary: true, onClick: async () => {
        if (!/^\d{4,12}$/.test(pin.value)) { err.textContent = "Use 4 to 12 digits."; return false; }
        if (pin.value !== pin2.value) { err.textContent = "The PINs don't match."; return false; }
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const cfg = { salt: b64(salt), pin: await hashPin(pin.value, salt), cred: null, created: Date.now() };
        if (bio) {
          try {
            const c = await navigator.credentials.create({ publicKey: {
              challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { name: "Aura", id: location.hostname }, user: { id: crypto.getRandomValues(new Uint8Array(16)), name: "secret-room", displayName: "Aura secret room" },
              pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }], authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" }, timeout: 60000, attestation: "none" } });
            if (c) cfg.cred = b64(c.rawId);
          } catch (e) { console.warn(e); toast("Device unlock wasn't set up. The PIN will open the room."); }
        }
        await db.put("kv", "secret", cfg);
        ok = true; this.unlocked = true;
      } }] });
    return ok;
  },

  /** Asks for the device unlock or the PIN. Resolves true when open. */
  async unlock() {
    if (this.unlocked) return true;
    const cfg = await this.config();
    if (!cfg) return this.ensureSetUp();
    if (cfg.cred && (await platformAvailable())) {
      try {
        const a = await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{ type: "public-key", id: unb64(cfg.cred) }], userVerification: "required", timeout: 60000, rpId: location.hostname } });
        if (a) { this.unlocked = true; this.armRelock(); return true; }
      } catch (e) { console.warn(e); }
    }
    const pin = h("input.field", { type: "password", inputmode: "numeric", autocomplete: "current-password", placeholder: "PIN", "aria-label": "PIN", autofocus: true });
    const err = h("p.field-error");
    let ok = false;
    const tryIt = async () => { if ((await hashPin(pin.value, unb64(cfg.salt))) === cfg.pin) { ok = true; this.unlocked = true; this.armRelock(); return true; } err.textContent = "That PIN isn't right."; pin.value = ""; pin.focus(); return false; };
    pin.addEventListener("keydown", async (e) => { if (e.key === "Enter") { e.preventDefault(); if (await tryIt()) document.querySelector(".scrim.dialog .btn.primary")?.click(); } });
    await dialog({ lux: !document.querySelector(".reader-root"), title: "Open the secret room", body: h("div", h("p.dlg-body", "Prove it's you to swing the bookcase open."), pin, err), actions: [{ label: "Cancel" }, { label: "Open", primary: true, onClick: async () => ok || tryIt() }] });
    return ok;
  },
  /** The room locks itself again when you leave the app for a while. */
  armRelock() {
    if (this.armed) return; this.armed = true;
    let hiddenAt = 0;
    document.addEventListener("visibilitychange", () => { if (document.hidden) hiddenAt = Date.now(); else if (hiddenAt && Date.now() - hiddenAt > 120000) this.lock(); });
  },
  lock() { this.unlocked = false; },
  async reset() { await db.del("kv", "secret"); this.unlocked = false; },
};
