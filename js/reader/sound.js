// A soft paper rustle, made in the browser, different every turn: a filtered noise swish as the
// leaf lifts and travels, and a faint papery settle as it lands.
let ctx = null, noiseBuf = null;

function ensure() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
    ctx = new AC();
    const n = ctx.sampleRate * 1.2; noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0); let b = 0;
    for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; b = 0.92 * b + 0.08 * w; d[i] = w * 0.55 + b * 1.6; }
  }
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}

export function pageSound(volume = 0.55, { doc = false } = {}) {
  const c = ensure(); if (!c || volume <= 0) return;
  const t = c.currentTime + 0.005, r = Math.random;
  const dur = 0.22 + r() * 0.14;
  // The swish.
  const src = c.createBufferSource(); src.buffer = noiseBuf; src.playbackRate.value = 0.8 + r() * 0.5;
  const bp = c.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 0.7 + r() * 0.6;
  bp.frequency.setValueAtTime(1400 + r() * 900, t); bp.frequency.exponentialRampToValueAtTime(3800 + r() * 2400, t + dur * 0.6); bp.frequency.exponentialRampToValueAtTime(2000 + r() * 800, t + dur);
  const hp = c.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 500;
  const g = c.createGain(); const peak = volume * (doc ? 0.16 : 0.22) * (0.8 + r() * 0.4);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + dur * 0.35); g.gain.exponentialRampToValueAtTime(peak * 0.4, t + dur * 0.75); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  const pan = c.createStereoPanner ? c.createStereoPanner() : null;
  if (pan) { pan.pan.setValueAtTime(0.35, t); pan.pan.linearRampToValueAtTime(-0.35, t + dur); }
  src.connect(bp).connect(hp).connect(g); (pan ? g.connect(pan).connect(c.destination) : g.connect(c.destination));
  src.start(t, r() * 0.5, dur + 0.05);
  // Little crinkles along the way.
  for (let k = 0, n = 2 + Math.floor(r() * 4); k < n; k++) {
    const ct = t + r() * dur * 0.8, s2 = c.createBufferSource(); s2.buffer = noiseBuf;
    const f = c.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 3000 + r() * 4000; f.Q.value = 3;
    const g2 = c.createGain(); g2.gain.setValueAtTime(0.0001, ct); g2.gain.exponentialRampToValueAtTime(volume * 0.05 * r(), ct + 0.004); g2.gain.exponentialRampToValueAtTime(0.0001, ct + 0.03);
    s2.connect(f).connect(g2).connect(c.destination); s2.start(ct, r(), 0.04);
  }
  // The settle.
  const st = t + dur * 0.92, s3 = c.createBufferSource(); s3.buffer = noiseBuf;
  const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 700 + r() * 300;
  const g3 = c.createGain(); g3.gain.setValueAtTime(0.0001, st); g3.gain.exponentialRampToValueAtTime(volume * 0.12, st + 0.01); g3.gain.exponentialRampToValueAtTime(0.0001, st + 0.09);
  s3.connect(lp).connect(g3).connect(c.destination); s3.start(st, r(), 0.12);
}
