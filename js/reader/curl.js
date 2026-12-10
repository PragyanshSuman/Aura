// The page turn. A leaf is lifted at a corner and folded along the perpendicular bisector of
// the corner and the finger: everything on the corner's side of the fold is reflected across it
// to make the flap. The earlier page is on top; the later page lies underneath. A forward turn
// moves the fold from the corner to the spine, a backward turn plays the same motion in reverse.
// In a two-page spread the back of the leaf carries the next left page, exactly as paper would.

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]], dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const len = (a) => Math.hypot(a[0], a[1]);

function clip(poly, M, n, keepPositive) {
  const out = [], side = (p) => dot(sub(p, M), n) * (keepPositive ? 1 : -1);
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], sa = side(a), sb = side(b);
    if (sa >= 0) out.push(a);
    if ((sa >= 0) !== (sb >= 0)) { const t = sa / (sa - sb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}
const reflect = (p, M, n) => { const d = 2 * dot(sub(p, M), n); return [p[0] - d * n[0], p[1] - d * n[1]]; };
const poly = (pts) => (pts.length >= 3 ? `polygon(${pts.map((p) => `${p[0].toFixed(1)}px ${p[1].toFixed(1)}px`).join(",")})` : "polygon(0 0,0 0,0 0)");
const mul = (A, B) => [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3], A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
const reflMatrix = (M, n) => { const k = 2 * dot(M, n); return [1 - 2 * n[0] * n[0], -2 * n[0] * n[1], -2 * n[0] * n[1], 1 - 2 * n[1] * n[1], k * n[0], k * n[1]]; };
const css = (m) => `matrix(${m.map((v) => v.toFixed(5)).join(",")})`;

/** A layer that shows a snapshot of a page (a clone of the viewport inside a sheet of paper). */
function sheetOf(snapshot) { const s = document.createElement("div"); s.className = "sheet"; s.append(snapshot); return s; }

/**
 * frame: the .book-frame; earlier/later: snapshot nodes (clones of the viewport) or null for
 * "the real page underneath". dir 1 = forward, -1 = backward.
 */
export class Turn {
  constructor({ frame, earlier, later, dir, vertical = false, spread = false, start = null, mode = "CURL" }) {
    this.frame = frame; this.dir = dir; this.vertical = vertical; this.spread = spread; this.mode = mode;
    const r = frame.getBoundingClientRect(); this.W = r.width; this.H = r.height; this.left = r.left; this.ty = r.top;
    const W = this.W, H = this.H;
    this.layer = document.createElement("div"); this.layer.className = "curl";
    // Corner, spine and where the corner lands.
    if (vertical) {
      const cx = start && start[0] < W / 2 ? 0 : W;
      this.C = [cx, H]; this.spine = { y: 0 }; this.F = [cx, -H];
    } else {
      const cy = start && start[1] < H * 0.42 ? 0 : H;
      const sx = spread ? W / 2 : 0;
      this.C = [W, cy]; this.spine = { x: sx }; this.F = [2 * sx - W, cy];
    }
    this.rect = [[0, 0], [W, 0], [W, H], [0, H]];
    if (later) { this.under = sheetOf(later); this.layer.append(this.under); }
    if (mode === "CURL") {
      this.shade = document.createElement("div"); this.shade.className = "shade"; this.shadeStrip = document.createElement("div"); this.shade.append(this.shadeStrip); this.layer.append(this.shade);
    }
    this.top = sheetOf(earlier); this.layer.append(this.top);
    // The spine's shading belongs to the pages lying flat, so it goes over them but under the leaf.
    if (spread && !vertical) for (const k of ["surface", "gutter"]) { const g = document.createElement("div"); g.className = k; this.layer.append(g); }
    if (mode === "CURL") {
      this.flapWrap = document.createElement("div"); this.flapWrap.className = "flap-wrap";
      this.flap = document.createElement("div"); this.flap.className = "flap-face";
      this.flapLight = document.createElement("div"); this.flapLight.className = "flap-light";
      this.flapWrap.append(this.flap); this.layer.append(this.flapWrap);
      this.lightWrap = document.createElement("div"); this.lightWrap.className = "flap-light"; this.lightWrap.append(this.flapLight); this.flapWrap.append(this.lightWrap);
      if (spread) {
        // The back of the leaf: the later spread, placed so that its left page lands on the left.
        const src = later ? later.cloneNode(true) : frame.querySelector(".viewport").cloneNode(true);
        this.flapContent = sheetOf(src); this.flapContent.style.background = "transparent"; this.flap.append(this.flapContent);
      } else {
        // Single pages: blank paper, with the earlier page faintly showing through, mirrored.
        this.ghost = document.createElement("div"); this.ghost.className = "ghost"; this.ghost.append(earlier.cloneNode(true)); this.flapWrap.insertBefore(this.ghost, this.lightWrap);
      }
    }
    frame.append(this.layer);
    this.P = dir > 0 ? [...this.C] : [...this.F];
    this.apply();
  }

  /** Keeps the corner attached to the spine, as paper must stay. */
  constrain(p) {
    if (this.vertical) {
      const S = [this.C[0], 0], L = this.H;
      const d = sub(p, S), l = len(d); if (l > L) p = [S[0] + d[0] / l * L, S[1] + d[1] / l * L];
      return p;
    }
    const S = [this.spine.x, this.C[1]], L = Math.abs(this.C[0] - this.spine.x);
    const d = sub(p, S), l = len(d); if (l > L) p = [S[0] + d[0] / l * L, S[1] + d[1] / l * L];
    const S2 = [this.spine.x, this.H - this.C[1]], L2 = Math.hypot(L, this.H);
    const d2 = sub(p, S2), l2 = len(d2); if (l2 > L2) p = [S2[0] + d2[0] / l2 * L2, S2[1] + d2[1] / l2 * L2];
    return p;
  }

  apply() {
    const W = this.W, H = this.H;
    if (this.mode === "SLIDE") {
      // How far the earlier page has slid away (0..1).
      const t = Math.max(0, Math.min(1, (this.C[0] - this.P[0]) / Math.max(1, this.C[0] - this.F[0])));
      this.top.style.transform = this.vertical ? `translateY(${-t * H}px)` : `translateX(${-t * W}px)`;
      this.top.style.boxShadow = "8px 0 24px rgba(0,0,0,.25)";
      return;
    }
    if (this.mode === "FADE") { const t = Math.max(0, Math.min(1, len(sub(this.P, this.C)) / Math.max(1, len(sub(this.F, this.C))))); this.top.style.opacity = String(1 - t); return; }
    const P = this.constrain(this.P), C = this.C;
    const v = sub(C, P), l = len(v);
    if (l < 0.5) {
      this.top.style.clipPath = "none"; this.flapWrap.style.display = "none"; this.shade.style.display = "none"; if (this.ghost) this.ghost.style.display = "none";
      return;
    }
    this.flapWrap.style.display = this.shade.style.display = ""; if (this.ghost) this.ghost.style.display = "";
    const n = [v[0] / l, v[1] / l], M = [(C[0] + P[0]) / 2, (C[1] + P[1]) / 2];
    const visible = clip(this.rect, M, n, false), lifted = clip(this.rect, M, n, true);
    const flap = lifted.map((p) => reflect(p, M, n));
    this.top.style.clipPath = poly(visible);
    this.shade.style.clipPath = poly(lifted);
    // A strip of shadow on the page underneath, darkest at the fold.
    const ang = Math.atan2(n[1], n[0]) * 180 / Math.PI, D = Math.hypot(W, H) * 2;
    const depth = Math.min(1, l / (W * 0.5));
    Object.assign(this.shadeStrip.style, { position: "absolute", left: M[0] + "px", top: M[1] - D / 2 + "px", width: D + "px", height: D + "px", transformOrigin: "0 50%", transform: `rotate(${ang}deg)`,
      background: `linear-gradient(90deg, rgba(0,0,0,${0.42 * depth}) 0, rgba(0,0,0,${0.14 * depth}) ${18 + 30 * depth}px, transparent ${50 + 80 * depth}px)` });
    // The flap: its face, lit brightest just off the fold and shading toward its edge.
    if (this.spread) {
      const Ms = this.vertical ? [1, 0, 0, -1, 0, 2 * this.spine.y] : [-1, 0, 0, 1, 2 * this.spine.x, 0];
      const T = mul(reflMatrix(M, n), Ms);
      const local = lifted.map((p) => (this.vertical ? [p[0], 2 * this.spine.y - p[1]] : [2 * this.spine.x - p[0], p[1]]));
      Object.assign(this.flap.style, { transformOrigin: "0 0", transform: css(T), clipPath: poly(local) });
    } else {
      Object.assign(this.flap.style, { transform: "none", clipPath: poly(flap) });
      Object.assign(this.ghost.style, { transformOrigin: "0 0", transform: css(reflMatrix(M, n)), clipPath: poly(lifted) });
    }
    this.lightWrap.style.clipPath = poly(flap);
    Object.assign(this.flapLight.style, { position: "absolute", left: M[0] + "px", top: M[1] - D / 2 + "px", width: D + "px", height: D + "px", transformOrigin: "0 50%", transform: `rotate(${ang + 180}deg)`,
      background: `linear-gradient(90deg, rgba(0,0,0,.16) 0, rgba(255,255,255,.22) 6px, rgba(255,255,255,.06) ${30 + 40 * depth}px, rgba(0,0,0,${0.05 + 0.12 * depth}) ${Math.max(60, l * 0.9)}px)` });
    this.flapWrap.style.filter = `drop-shadow(${(-n[0] * 6 * depth).toFixed(1)}px ${(-n[1] * 6 * depth + 2).toFixed(1)}px ${(6 + 10 * depth).toFixed(1)}px rgba(0,0,0,${0.22 + 0.2 * depth}))`;
  }

  /** Follow a finger at client coordinates. */
  drag(clientX, clientY) { this.P = [clientX - this.left, clientY - this.ty]; this.apply(); }

  /** Plays to the end (commit) or back (cancel). Resolves when done; removes the layer. */
  finish(commit, ms = 520, beforeRemove = null) {
    const from = [...this.P], to = (commit ? this.dir > 0 : this.dir < 0) ? this.F : this.C;
    const lift = this.vertical ? 0 : (this.C[1] > this.H / 2 ? -1 : 1) * this.H * 0.12;
    const t0 = performance.now();
    return new Promise((resolve) => {
      const step = (now) => {
        const t = Math.min(1, (now - t0) / ms), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        const arc = Math.sin(Math.PI * e) * lift * (len(sub(from, to)) / Math.max(1, len(sub(this.F, this.C))));
        this.P = [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e + arc];
        this.apply();
        if (t < 1) requestAnimationFrame(step); else { beforeRemove?.(); this.layer.remove(); resolve(commit); }
      };
      requestAnimationFrame(step);
    });
  }
  remove() { this.layer.remove(); }
}
