// Read aloud with the browser's own voices, a block at a time, reporting each word as it is
// spoken so the page can follow along.
import { TEXT_KINDS } from "../core/index.js";

export class ReadAloud {
  constructor() { this.playing = false; this.paused = false; this.block = -1; this.onWord = null; this.onBlock = null; this.onEnd = null; this.gen = 0; }
  get supported() { return "speechSynthesis" in window; }
  voices() { return this.supported ? speechSynthesis.getVoices() : []; }

  play(book, block, offset = 0, rate = 1, voiceName = "") {
    if (!this.supported) return false;
    this.stop(false);
    this.book = book; this.rate = rate; this.voiceName = voiceName; this.playing = true; this.paused = false;
    const gen = ++this.gen;
    this.speakFrom(block, offset, gen);
    return true;
  }
  speakFrom(block, offset, gen) {
    const b = this.book.blocks;
    while (block < b.length && (!TEXT_KINDS.has(b[block].kind) || !b[block].text.trim())) { block++; offset = 0; }
    if (block >= b.length) { this.playing = false; this.onEnd?.(); return; }
    this.block = block; this.onBlock?.(block);
    const text = b[block].text.slice(offset);
    const u = new SpeechSynthesisUtterance(text);
    u.rate = this.rate; u.lang = b[block].lang || this.book.meta.language || "en";
    const v = this.voices().find((x) => x.name === this.voiceName) || this.voices().find((x) => x.lang?.startsWith((u.lang || "en").slice(0, 2)) && x.localService);
    if (v) u.voice = v;
    u.onboundary = (e) => {
      if (gen !== this.gen || e.name && e.name !== "word") return;
      const s = offset + e.charIndex; const m = /[\p{L}\p{N}’'-]+/u.exec(b[block].text.slice(s));
      this.onWord?.(block, s, s + (e.charLength || (m ? m.index + m[0].length : 1)));
    };
    u.onend = () => { if (gen !== this.gen || !this.playing) return; this.speakFrom(block + 1, 0, gen); };
    u.onerror = (e) => { if (gen !== this.gen) return; if (e.error !== "interrupted" && e.error !== "canceled") { this.playing = false; this.onEnd?.(e.error); } };
    speechSynthesis.speak(u);
    // Chrome stops long utterances after ~15 s unless nudged.
    clearInterval(this.keep); this.keep = setInterval(() => { if (!this.playing || this.paused) return; if (speechSynthesis.speaking) { speechSynthesis.pause(); speechSynthesis.resume(); } }, 12000);
  }
  pause() { if (!this.playing) return; speechSynthesis.pause(); this.paused = true; }
  resume() { if (!this.playing) return; speechSynthesis.resume(); this.paused = false; }
  stop(notify = true) { this.gen++; clearInterval(this.keep); if (this.supported) speechSynthesis.cancel(); const was = this.playing; this.playing = false; this.paused = false; if (was && notify) this.onEnd?.(); }
}
