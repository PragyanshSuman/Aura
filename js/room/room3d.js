/*
 * Aura — the reading room.
 *
 * A WebGL2 port of the app's own room: the layout in metres (room/RoomScene.kt), every surface
 * (RoomGeometry.kt), the materials painted procedurally (RoomTextures*.kt), the light at each
 * time of day and weather (RoomLight.kt), and the shaders and post-processing (RoomShaders.kt,
 * RoomPost.kt): shadow-mapped sun with ray-marched light shafts, six flickering lamps, HDR,
 * dual-filter bloom, ACES tone mapping, rain and frost on the glass, the fire and the dust.
 *
 * No libraries and no network: everything is built here, in this file. Your own books stand on the
 * shelves; taps on the owl, the drawers, the lever, the clock, the desk and the spines go to `opts`.
 */
const escH = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function mountRoom3D(host, opts = {}) {
  const canvas = host.querySelector("canvas");
  const gl = canvas && canvas.getContext("webgl2", { antialias: false, alpha: false, depth: true, stencil: false, powerPreference: "high-performance" });
  if (!gl) return null; // the illustrated room and its 2D effects stay in place
  host.dataset.live = "1";

  /* ============================== constants (RoomScene.kt) ============================== */
  const PI = Math.PI;
  const W = 4.5, D = 5.0, H = 3.8;
  const CASE_W = 1.30, CASE_H = 2.60, CASE_D = 0.40;
  const SHELF_Y = [0.12, 0.52, 0.92, 1.32, 1.72, 2.12];
  const BOARD = 0.025, TOP_Y = 2.48, DOOR_HALF = 0.8, DOOR_H = 2.4;
  const TZ = 0.5;
  const WINDOWS_Z = [-2.04, 0.68], WIN_HALF = 0.45, WIN_Y0 = 0.95, WIN_Y1 = 3.15;
  const BREAST_HALF = 0.68, BREAST_D = 0.38;
  const CLOCK = [3.86, -4.8], GLOBE = [-3.32, -2.04];
  const RAIL_X = 3.98, RAIL_Y = 2.54, LADDER_FOOT = 0.72, LADDER_MIN_Z = -3.7, LADDER_MAX_Z = 2.35;
  const CABINET = { cx: -W + 0.225, cz: 2.04, yaw: PI / 2 };
  const CAB_W = 1.3, CAB_D = 0.45, CAB_COLS = 4, CAB_ROWS = 6, CAB_TOP = 1.46, CAB_BOTTOM = 0.16;
  const DRAWER_W = (CAB_W - 0.1 - (CAB_COLS - 1) * 0.02) / CAB_COLS;
  const DRAWER_H = (CAB_TOP - CAB_BOTTOM - 0.1 - (CAB_ROWS - 1) * 0.02) / CAB_ROWS;
  const SECRET_CASE = 2, SECRET_X = -2.72;
  const SECRET_PIVOT = [SECRET_X + CASE_W / 2, -D + CASE_D];
  const STUDY_X0 = -3.62, STUDY_X1 = -1.82, STUDY_Z0 = -7.4, STUDY_H = 2.9;
  const LEVER_SHELF = 3, LEVER_GAP = 0.065;
  const SHELF_ORDER = [3, 2, 4, 1, 5, 0];
  const OWL_PERCH = [-0.72, 1.02, TZ - 0.3];
  const STUDY_CANDLE = [-2.35, 0.98, -6.05];
  const rgb = (r, g, b) => [r, g, b];
  const tint = (r, g, b) => [r / 255, g / 255, b / 255];

  /* ============================== matrices (column-major, like android.opengl.Matrix) ============================== */
  const m4 = () => { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; };
  const mul = (a, b) => {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
  };
  const rotM = (deg, x, y, z) => {
    const m = m4(); const a = deg * PI / 180; const l = Math.hypot(x, y, z); x /= l; y /= l; z /= l;
    const c = Math.cos(a), s = Math.sin(a), nc = 1 - c;
    m[0] = x * x * nc + c; m[1] = y * x * nc + z * s; m[2] = x * z * nc - y * s;
    m[4] = x * y * nc - z * s; m[5] = y * y * nc + c; m[6] = y * z * nc + x * s;
    m[8] = x * z * nc + y * s; m[9] = y * z * nc - x * s; m[10] = z * z * nc + c;
    return m;
  };
  const T = (m, x, y, z) => { for (let i = 0; i < 4; i++) m[12 + i] += m[i] * x + m[4 + i] * y + m[8 + i] * z; return m; };
  const R = (m, deg, x, y, z) => { m.set(mul(m, rotM(deg, x, y, z))); return m; };
  const RX = (m, d) => R(m, d, 1, 0, 0), RY = (m, d) => R(m, d, 0, 1, 0), RZ = (m, d) => R(m, d, 0, 0, 1);
  const S = (m, x, y, z) => { for (let i = 0; i < 4; i++) { m[i] *= x; m[4 + i] *= y; m[8 + i] *= z; } return m; };
  const mat = (f, base) => { const m = base ? Float32Array.from(base) : m4(); if (f) f(m); return m; };
  const xf = (m, x, y, z, w = 1) => [m[0] * x + m[4] * y + m[8] * z + m[12] * w, m[1] * x + m[5] * y + m[9] * z + m[13] * w, m[2] * x + m[6] * y + m[10] * z + m[14] * w, m[3] * x + m[7] * y + m[11] * z + m[15] * w];
  const perspective = (fovy, aspect, n, f) => {
    const m = new Float32Array(16); const k = 1 / Math.tan(fovy * PI / 360);
    m[0] = k / aspect; m[5] = k; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = 2 * f * n / (n - f); return m;
  };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const lookAt = (e, c, up) => {
    const f = norm(sub(c, e)); const s = norm(cross(f, up)); const u = cross(s, f); const m = m4();
    m[0] = s[0]; m[4] = s[1]; m[8] = s[2]; m[1] = u[0]; m[5] = u[1]; m[9] = u[2]; m[2] = -f[0]; m[6] = -f[1]; m[10] = -f[2];
    m[12] = -dot(s, e); m[13] = -dot(u, e); m[14] = dot(f, e); return m;
  };
  const ortho = (l, r, b, t, n, f) => { const m = m4(); m[0] = 2 / (r - l); m[5] = 2 / (t - b); m[10] = -2 / (f - n); m[12] = -(r + l) / (r - l); m[13] = -(t + b) / (t - b); m[14] = -(f + n) / (f - n); return m; };
  const invert = (m) => {
    const a = m, o = new Float32Array(16);
    const b00 = a[0] * a[5] - a[1] * a[4], b01 = a[0] * a[6] - a[2] * a[4], b02 = a[0] * a[7] - a[3] * a[4], b03 = a[1] * a[6] - a[2] * a[5];
    const b04 = a[1] * a[7] - a[3] * a[5], b05 = a[2] * a[7] - a[3] * a[6], b06 = a[8] * a[13] - a[9] * a[12], b07 = a[8] * a[14] - a[10] * a[12];
    const b08 = a[8] * a[15] - a[11] * a[12], b09 = a[9] * a[14] - a[10] * a[13], b10 = a[9] * a[15] - a[11] * a[13], b11 = a[10] * a[15] - a[11] * a[14];
    const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06; if (!det) return m4(); const id = 1 / det;
    o[0] = (a[5] * b11 - a[6] * b10 + a[7] * b09) * id; o[1] = (a[2] * b10 - a[1] * b11 - a[3] * b09) * id; o[2] = (a[13] * b05 - a[14] * b04 + a[15] * b03) * id; o[3] = (a[10] * b04 - a[9] * b05 - a[11] * b03) * id;
    o[4] = (a[6] * b08 - a[4] * b11 - a[7] * b07) * id; o[5] = (a[0] * b11 - a[2] * b08 + a[3] * b07) * id; o[6] = (a[14] * b02 - a[12] * b05 - a[15] * b01) * id; o[7] = (a[8] * b05 - a[10] * b02 + a[11] * b01) * id;
    o[8] = (a[4] * b10 - a[5] * b08 + a[7] * b06) * id; o[9] = (a[1] * b08 - a[0] * b10 - a[3] * b06) * id; o[10] = (a[12] * b04 - a[13] * b02 + a[15] * b00) * id; o[11] = (a[9] * b02 - a[8] * b04 - a[11] * b00) * id;
    o[12] = (a[5] * b07 - a[4] * b09 - a[6] * b06) * id; o[13] = (a[0] * b09 - a[1] * b07 + a[2] * b06) * id; o[14] = (a[13] * b01 - a[12] * b03 - a[14] * b00) * id; o[15] = (a[8] * b03 - a[9] * b01 + a[10] * b00) * id;
    return o;
  };

  /* ============================== MeshBuilder (RoomGl.kt) ============================== */
  class MB {
    constructor() { this.d = []; this.m = m4(); }
    transform(mm) { this.m = mm ? Float32Array.from(mm) : m4(); return this; }
    push(x, y, z, nx, ny, nz, u, v) {
      const m = this.m;
      this.d.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14],
        m[0] * nx + m[4] * ny + m[8] * nz, m[1] * nx + m[5] * ny + m[9] * nz, m[2] * nx + m[6] * ny + m[10] * nz, u, v);
    }
    quad(p, n, u0, v0, u1, v1) {
      const uv = [[u0, v1], [u1, v1], [u1, v0], [u0, v0]];
      for (const i of [0, 1, 2, 0, 2, 3]) this.push(p[i][0], p[i][1], p[i][2], n[0], n[1], n[2], uv[i][0], uv[i][1]);
    }
    box(x0, y0, z0, x1, y1, z1, uv) {
      let r;
      if ((r = uv(0))) this.quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0], r[0], r[1], r[2], r[3]);
      if ((r = uv(1))) this.quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], r[0], r[1], r[2], r[3]);
      if ((r = uv(2))) this.quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0], r[0], r[1], r[2], r[3]);
      if ((r = uv(3))) this.quad([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], r[0], r[1], r[2], r[3]);
      if ((r = uv(4))) this.quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], r[0], r[1], r[2], r[3]);
      if ((r = uv(5))) this.quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1], r[0], r[1], r[2], r[3]);
    }
    tiledBox(x0, y0, z0, x1, y1, z1, scale, ou = 0) {
      const dx = (x1 - x0) * scale, dy = (y1 - y0) * scale, dz = (z1 - z0) * scale;
      this.box(x0, y0, z0, x1, y1, z1, (f) => (f < 2 ? [ou, 0, ou + dz, dy] : f < 4 ? [ou, 0, ou + dx, dz] : [ou, 0, ou + dx, dy]));
    }
    cylinder(cx, y0, cz, r0, r1, h, seg = 24, caps = true) {
      for (let i = 0; i < seg; i++) {
        const a0 = 2 * PI * i / seg, a1 = 2 * PI * (i + 1) / seg;
        const p00 = [cx + r0 * Math.cos(a0), y0, cz + r0 * Math.sin(a0)], p01 = [cx + r0 * Math.cos(a1), y0, cz + r0 * Math.sin(a1)];
        const p10 = [cx + r1 * Math.cos(a0), y0 + h, cz + r1 * Math.sin(a0)], p11 = [cx + r1 * Math.cos(a1), y0 + h, cz + r1 * Math.sin(a1)];
        const nm = [Math.cos((a0 + a1) / 2), (r0 - r1) / h, Math.sin((a0 + a1) / 2)];
        this.quad([p01, p00, p10, p11], nm, i / seg, 0, (i + 1) / seg, 1);
        if (caps) {
          this.push(cx, y0 + h, cz, 0, 1, 0, 0.5, 0.5); this.push(p11[0], p11[1], p11[2], 0, 1, 0, 0.5, 0.5); this.push(p10[0], p10[1], p10[2], 0, 1, 0, 0.5, 0.5);
          this.push(cx, y0, cz, 0, -1, 0, 0.5, 0.5); this.push(p00[0], p00[1], p00[2], 0, -1, 0, 0.5, 0.5); this.push(p01[0], p01[1], p01[2], 0, -1, 0, 0.5, 0.5);
        }
      }
    }
    sphere(cx, cy, cz, r, seg = 16) {
      const p = (a, b) => { const th = 2 * PI * a / seg, ph = PI * b / (seg / 2); return [Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th)]; };
      for (let i = 0; i < seg; i++) for (let j = 0; j < seg / 2; j++) {
        const q = [p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)];
        for (const k of [0, 1, 2, 0, 2, 3]) this.push(cx + q[k][0] * r, cy + q[k][1] * r, cz + q[k][2] * r, q[k][0], q[k][1], q[k][2], 0.5, 0.5);
      }
    }
    surface(nu, nv, u0, v0, u1, v1, f) {
      const w = nu + 1; const pts = [];
      for (let k = 0; k < w * (nv + 1); k++) pts.push(f((k % w) / nu, Math.floor(k / w) / nv));
      const at = (i, j) => pts[Math.min(Math.max(j, 0), nv) * w + Math.min(Math.max(i, 0), nu)];
      const nrm = pts.map((_, k) => {
        const i = k % w, j = Math.floor(k / w); const a = at(i + 1, j), b = at(i - 1, j), c = at(i, j + 1), d = at(i, j - 1);
        return norm(cross(sub(a, b), sub(c, d)));
      });
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) for (const [di, dj] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
        const k = (j + dj) * w + i + di; const p = pts[k], n = nrm[k];
        this.push(p[0], p[1], p[2], n[0], n[1], n[2], u0 + (u1 - u0) * (i + di) / nu, v0 + (v1 - v0) * (j + dj) / nv);
      }
    }
    uvSphere(cx, cy, cz, r, seg = 40) { this.surface(seg, seg / 2, 0, 0, 1, 1, (u, v) => { const th = 2 * PI * u, ph = PI * v; return [cx + r * Math.sin(ph) * Math.cos(th), cy + r * Math.cos(ph), cz - r * Math.sin(ph) * Math.sin(th)]; }); }
    ring(radius, tube, seg = 48) { this.surface(seg, 8, 0, 0, 1, 1, (u, v) => { const a = 2 * PI * u, b = 2 * PI * v; const rr = radius + tube * Math.cos(b); return [rr * Math.cos(a), rr * Math.sin(a), tube * Math.sin(b)]; }); }
    cylinderX(x0, x1, r, seg = 18, uRepeat = 1) { this.surface(seg, 1, 0, 0, uRepeat, (x1 - x0) * 2, (u, v) => { const a = 2 * PI * u; return [x0 + (x1 - x0) * v, r * Math.cos(a), r * Math.sin(a)]; }); }
    get empty() { return this.d.length === 0; }
  }

  /* ============================== the library on the shelves ============================== */
  const CLOTHS = [rgb(110, 24, 28), rgb(32, 58, 42), rgb(28, 40, 76), rgb(92, 56, 28), rgb(64, 22, 46), rgb(18, 18, 22), rgb(120, 82, 40), rgb(46, 70, 74), rgb(140, 110, 70), rgb(80, 30, 20)];
  const javaHash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0; return h; };
  const seeded = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

  // Your books (up to 64 spines in the atlas): { id, title, author, group, progress, length, wear, dusty, flags, ribbon }.
  const books = (opts.books || []).slice(0, 64).map((b, i) => ({ ...b, author: b.author || "", length: b.length || 200000, cloth: CLOTHS[Math.abs(javaHash(b.id) >> 3) % CLOTHS.length], atlas: i }));

  const spots = () => {
    const out = [];
    for (const x of [-1.36, 1.36, -2.72, 2.72]) out.push({ cx: x, cz: -D + CASE_D / 2, yaw: 0 });
    const left = PI / 2, right = -PI / 2, lx = -W + CASE_D / 2, rx = W - CASE_D / 2;
    out.push({ cx: rx, cz: -2.04, yaw: right }, { cx: lx, cz: -0.68, yaw: left }, { cx: rx, cz: -0.68, yaw: right });
    out.push({ cx: lx, cz: -3.40, yaw: left }, { cx: rx, cz: -3.40, yaw: right }, { cx: rx, cz: 0.68, yaw: right }, { cx: rx, cz: 2.04, yaw: right });
    for (const x of [-1.75, 1.75, -3.12, 3.12]) out.push({ cx: x, cz: D - CASE_D / 2, yaw: PI });
    return out;
  };
  const CASES = opts.cases || [];
  const cases = spots().map((spot, i) => {
    const key = CASES[i]?.key ?? null;
    const model = mat((m) => { T(m, spot.cx, 0, spot.cz); RY(m, spot.yaw * 180 / PI); });
    return { index: i, spot, key, label: CASES[i]?.label ?? null, model, inverse: invert(model), nx: Math.sin(spot.yaw), nz: Math.cos(spot.yaw) };
  });
  cases.push({ index: 15, spot: { cx: SECRET_X, cz: STUDY_Z0 + CASE_D / 2, yaw: 0 }, key: "Private", label: "Private", model: mat((m) => T(m, SECRET_X, 0, STUDY_Z0 + CASE_D / 2)), private: true });
  cases[15].inverse = invert(cases[15].model);

  const thickOf = (b) => Math.min(0.07, Math.max(0.022, 0.022 + b.length / 1e6 * 0.05));
  const placed = [];
  const fillCase = (cs, list, rnd) => {
    const inner = CASE_W / 2 - 0.045; const queue = list.slice(); const hasReal = list.length > 0;
    for (const shelf of SHELF_ORDER) {
      const floorY = SHELF_Y[shelf] + BOARD; const ceilY = shelf + 1 < SHELF_Y.length ? SHELF_Y[shelf + 1] : TOP_Y; const maxH = ceilY - floorY - 0.035;
      let x = -inner + 0.01;
      if (cs.index === SECRET_CASE && shelf === LEVER_SHELF) x += LEVER_GAP;
      while (x < inner - 0.02) {
        const real = queue[0];
        if (real) {
          const th = thickOf(real); if (x + th > inner) break;
          const hh = javaHash(real.id); const h = Math.min(maxH, 0.21 + (hh & 0xff) / 255 * 0.06); const d = 0.15 + ((hh >>> 8) & 0xff) / 255 * 0.04;
          placed.push({ book: real, cs, x: x + th / 2, y: floorY + h / 2, z: CASE_D / 2 - 0.035 - d / 2, thick: th, height: h, depth: d, lean: 0 });
          x += th + 0.002; queue.shift(); continue;
        }
        const roll = rnd();
        if (hasReal && roll < 0.04) { x = Math.min(inner, x + 0.06 + rnd() * 0.12); continue; }
        if (roll < 0.06 && x < inner - 0.3) {
          const w = 0.17 + rnd() * 0.06; let y = floorY; const n = 2 + Math.floor(rnd() * 3);
          for (let k = 0; k < n; k++) { const t = 0.025 + rnd() * 0.025; if (y + t < ceilY - 0.03) { const d = 0.15 + rnd() * 0.04; placed.push({ variant: Math.floor(rnd() * 32), cs, x: x + w / 2 + (rnd() - 0.5) * 0.01, y: y + t / 2, z: CASE_D / 2 - 0.04 - d / 2, thick: w, height: t, depth: d, lean: 0 }); y += t; } }
          x += w + 0.01; continue;
        }
        const thick = 0.018 + rnd() * 0.045; const h = Math.min(maxH, 0.17 + rnd() * 0.13); if (x + thick > inner) break;
        const d = 0.14 + rnd() * 0.06; const leanLast = x + thick + 0.05 > inner && rnd() < 0.5; const lean = leanLast ? 0.12 + rnd() * 0.12 : 0;
        placed.push({ variant: Math.floor(rnd() * 32), cs, x: x + thick / 2 + (lean ? h * Math.sin(lean) : 0), y: floorY + h / 2, z: CASE_D / 2 - 0.03 - d / 2 - rnd() * 0.015, thick, height: h, depth: d, lean });
        x += thick + 0.001 + (rnd() < 0.15 ? rnd() * 0.01 : 0);
        if (lean) break;
      }
    }
  };
  for (const cs of cases) fillCase(cs, cs.key && !cs.private ? books.filter((b) => b.group === cs.key) : [], seeded(cs.private ? 777 : 1000 + cs.index));
  const modelOf = (p) => {
    const m = T(Float32Array.from(p.cs.model), p.x, p.y, p.z);
    if (p.lean) { T(m, p.thick / 2, -p.height / 2, 0); RZ(m, p.lean * 180 / PI); T(m, -p.thick / 2, p.height / 2, 0); }
    return m;
  };

  /* ============================== materials and geometry (RoomGeometry.kt) ============================== */
  const Mat = (tex, o = {}) => Object.assign({ tex, spec: 0.15, gloss: 24, emissive: 0, ao: 1, bump: 0, reflect: 0, shelf: false, roomAO: false, tint: [1, 1, 1], unlit: false, shadow: true, glow: "none" }, o);
  const OAK = Mat("oak", { spec: 0.4, gloss: 42, bump: 0.0012, reflect: 0.12 });
  const DARK_OAK = Mat("oak", { spec: 0.45, gloss: 48, bump: 0.0012, reflect: 0.15, tint: tint(150, 98, 78) });
  const BRASS = Mat("brass", { spec: 1.4, gloss: 70, reflect: 0.6, tint: tint(200, 160, 90) });
  const MARBLE = Mat("marble", { spec: 0.5, gloss: 60, reflect: 0.35, bump: 0.0006 });
  const IRON = Mat("dark", { spec: 0.5, gloss: 30, tint: tint(120, 120, 120) });

  function statics() {
    const out = [];
    const part = (key, m, build) => { const mb = new MB(); build(mb); out.push({ key, mb, mat: m }); };
    part("floor", Mat("floor", { spec: 0.35, gloss: 60, bump: 0.0015, reflect: 0.55, roomAO: true }), (b) => b.quad([[-W, 0, D], [W, 0, D], [W, 0, -D], [-W, 0, -D]], [0, 1, 0], 0, 0, 2 * W / 1.44, 2 * D / 1.44));
    part("corridor", Mat("stone", { tint: tint(90, 84, 76), ao: 0.5, bump: 0.002 }), (b) => {
      b.quad([[-1.6, 0, 9], [1.6, 0, 9], [1.6, 0, D], [-1.6, 0, D]], [0, 1, 0], 0, 0, 3, 4);
      for (const sx of [-1.6, 1.6]) b.quad([[sx, 0, 9], [sx, 0, D], [sx, 3, D], [sx, 3, 9]], [-sx, 0, 0], 0, 0, 4, 3);
      b.quad([[1.6, 0, 9], [-1.6, 0, 9], [-1.6, 3, 9], [1.6, 3, 9]], [0, 0, -1], 0, 0, 3, 3);
      b.quad([[-1.6, 3, D], [1.6, 3, D], [1.6, 3, 9], [-1.6, 3, 9]], [0, -1, 0], 0, 0, 3, 4);
    });
    part("ceiling", Mat("plaster", { ao: 0.9, bump: 0.001, roomAO: true }), (b) => b.quad([[-W, H, -D], [W, H, -D], [W, H, D], [-W, H, D]], [0, -1, 0], 0, 0, 2 * W / 1.6, 2 * D / 1.6));

    const wain = new MB(), paper = new MB(), trim = new MB();
    const wall = (ax, az, bx, bz, nx, nz, y0, y1, mb, tile) => {
      const len = Math.hypot(bx - ax, bz - az); const dx = (bx - ax) / len, dz = (bz - az) / len;
      mb.quad([[ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az]], [nx, 0, nz], (ax * dx + az * dz) / tile, -y1 / tile, (bx * dx + bz * dz) / tile, -y0 / tile);
    };
    { const a = SECRET_X - CASE_W / 2, b = SECRET_X + CASE_W / 2, top = CASE_H - 0.05;
      wall(-W, -D, a, -D, 0, 1, 0, 0.95, wain, 0.95); wall(b, -D, W, -D, 0, 1, 0, 0.95, wain, 0.95);
      wall(-W, -D, a, -D, 0, 1, 0.95, H, paper, 0.9); wall(b, -D, W, -D, 0, 1, 0.95, H, paper, 0.9);
      wall(a, -D, b, -D, 0, 1, top, H, paper, 0.9); }
    wall(W, -D, W, D, -1, 0, 0, 0.95, wain, 0.95); wall(W, -D, W, D, -1, 0, 0.95, H, paper, 0.9);
    wall(-W, D, -W, -D, 1, 0, 0, 0.95, wain, 0.95);
    const wz = WINDOWS_Z, wh = WIN_HALF;
    const cuts = [D, wz[1] + wh, wz[1] - wh, wz[0] + wh, wz[0] - wh, -D];
    for (let k = 0; k < 3; k++) wall(-W, cuts[k * 2], -W, cuts[k * 2 + 1], 1, 0, 0.95, H, paper, 0.9);
    for (const c of wz) wall(-W, c + wh, -W, c - wh, 1, 0, WIN_Y1, H, paper, 0.9);
    const dh = DOOR_HALF, dH = DOOR_H;
    wall(W, D, dh, D, 0, -1, 0, 0.95, wain, 0.95); wall(-dh, D, -W, D, 0, -1, 0, 0.95, wain, 0.95);
    wall(W, D, dh, D, 0, -1, 0.95, H, paper, 0.9); wall(-dh, D, -W, D, 0, -1, 0.95, H, paper, 0.9);
    wall(dh, D, -dh, D, 0, -1, dH, H, paper, 0.9);
    out.push({ key: "wain", mb: wain, mat: Mat("panels", { spec: 0.25, gloss: 32, bump: 0.0015, reflect: 0.1, roomAO: true }) });
    out.push({ key: "paper", mb: paper, mat: Mat("wallpaper", { spec: 0.06, bump: 0.0012, roomAO: true }) });

    trim.tiledBox(-W, 0.93, -D, SECRET_X - CASE_W / 2, 0.99, -D + 0.03, 1);
    trim.tiledBox(SECRET_X + CASE_W / 2, 0.93, -D, W, 0.99, -D + 0.03, 1);
    trim.tiledBox(-W, 0.93, -D, -W + 0.03, 0.99, D, 1);
    trim.tiledBox(W - 0.03, 0.93, -D, W, 0.99, D, 1);
    trim.tiledBox(-W, H - 0.16, -D, W, H, -D + 0.07, 1);
    trim.tiledBox(-W, H - 0.16, -D, -W + 0.07, H, D, 1);
    trim.tiledBox(W - 0.07, H - 0.16, -D, W, H, D, 1);
    trim.tiledBox(-W, H - 0.16, D - 0.07, W, H, D, 1);
    trim.tiledBox(-dh - 0.12, 0, D - 0.08, -dh, dH + 0.12, D + 0.08, 2);
    trim.tiledBox(dh, 0, D - 0.08, dh + 0.12, dH + 0.12, D + 0.08, 2);
    trim.tiledBox(-dh - 0.12, dH, D - 0.08, dh + 0.12, dH + 0.14, D + 0.08, 2);
    for (const c of [-3.75, -1.25, 1.25, 3.75]) trim.tiledBox(-W, H - 0.22, c - 0.11, W, H, c + 0.11, 0.8);
    out.push({ key: "trim", mb: trim, mat: DARK_OAK });

    windows(out); cabinet(out); fireplace(out); paintings(out); clockCase(out); globeStand(out);

    // Bookcases: frames, boards, backs, nameplates, antique volumes; the secret door's case apart.
    const set = () => ({ frame: new MB(), boards: new MB(), backs: new MB(), plates: new MB(), antique: new MB() });
    const normal = set(), door = set();
    const cw = CASE_W / 2, cd = CASE_D / 2;
    const setOf = (i) => (i === SECRET_CASE ? door : normal);
    for (const c of cases) {
      const b = setOf(c.index);
      b.frame.transform(c.model);
      b.frame.tiledBox(-cw, 0, -cd, -cw + 0.04, CASE_H, cd, 1.6);
      b.frame.tiledBox(cw - 0.04, 0, -cd, cw, CASE_H, cd, 1.6, 0.3);
      b.frame.tiledBox(-cw - 0.04, TOP_Y, -cd - 0.01, cw + 0.04, CASE_H, cd + 0.04, 1.6, 0.5);
      b.frame.tiledBox(-cw - 0.01, CASE_H, -cd, cw + 0.01, CASE_H + 0.03, cd + 0.06, 1.6);
      b.frame.tiledBox(-cw - 0.02, 0, -cd, cw + 0.02, 0.12, cd + 0.02, 1.6, 0.2);
      b.boards.transform(c.model);
      SHELF_Y.forEach((y, i) => { if (i) b.boards.tiledBox(-cw + 0.04, y, -cd + 0.02, cw - 0.04, y + BOARD, cd - 0.005, 1.6, i * 0.17); });
      b.backs.transform(c.model);
      b.backs.box(-cw + 0.04, 0.12, -cd, cw - 0.04, TOP_Y, -cd + 0.02, (f) => (f === 4 ? [0, 0, 1, 1] : null));
      b.plates.transform(c.model);
      const v0 = c.index * 64 / 1024, v1 = v0 + 64 / 1024;
      b.plates.box(-0.27, TOP_Y + 0.02, cd + 0.04, 0.27, TOP_Y + 0.105, cd + 0.047, (f) => (f === 4 ? [0, v0, 1, v1] : null));
      if (b === door) b.frame.tiledBox(-cw, 0, -cd - 0.02, cw, CASE_H, -cd, 1.6);
    }
    for (const p of placed) {
      if (p.book) continue;
      const ab = setOf(p.cs.index).antique; ab.transform(modelOf(p));
      const col = p.variant % 16, row = Math.floor(p.variant / 16);
      const u0 = col * 64 / 1024, u1 = u0 + 64 / 1024, v0 = row * 448 / 1024, v1 = v0 + 448 / 1024;
      const spine = [u0, v0, u1, v1], side = [u0 + 0.01, v0 + 0.05, u1 - 0.01, v1 - 0.05], pages = [u0, 896 / 1024, u1, 1];
      ab.box(-p.thick / 2, -p.height / 2, -p.depth / 2, p.thick / 2, p.height / 2, p.depth / 2, (f) => (f === 4 ? spine : f < 2 ? side : pages));
    }
    for (const [prefix, b] of [["", normal], ["secret:", door]]) {
      out.push({ key: prefix + "frame", mb: b.frame, mat: OAK });
      out.push({ key: prefix + "boards", mb: b.boards, mat: Mat("oak", { spec: 0.4, gloss: 42, bump: 0.0012, shelf: !prefix }) });
      out.push({ key: prefix + "backs", mb: b.backs, mat: Mat("caseBack", { spec: 0.05, ao: 0.85, shelf: !prefix }) });
      out.push({ key: prefix + "plates", mb: b.plates, mat: Mat("plates", { spec: 1.2, gloss: 60, reflect: 0.4 }) });
      out.push({ key: prefix + "antique", mb: b.antique, mat: Mat("antique", { spec: 0.22, gloss: 28, ao: 0.92, bump: 0.0008, shelf: !prefix }) });
    }
    study(out);

    // The reading table, banker's lamp, armchairs, chandelier, sconces, the ladder's rail.
    const oakF = new MB(), leatherF = new MB(), brassF = new MB(), shadeF = new MB(), bulbs = new MB(), sconceGlow = new MB(), lampGlow = new MB();
    oakF.tiledBox(-0.95, 0.72, TZ - 0.5, 0.95, 0.77, TZ + 0.5, 1.4);
    oakF.tiledBox(-0.88, 0.62, TZ - 0.43, 0.88, 0.72, TZ + 0.43, 1.4, 0.3);
    for (const lx of [-0.84, 0.78]) for (const lz of [-0.39, 0.33]) oakF.tiledBox(lx, 0, TZ + lz, lx + 0.07, 0.62, TZ + lz + 0.07, 2);
    brassF.cylinder(0.45, 0.77, TZ - 0.15, 0.1, 0.08, 0.03);
    brassF.cylinder(OWL_PERCH[0], 0.77, OWL_PERCH[2], 0.07, 0.055, 0.025, 18);
    brassF.cylinder(OWL_PERCH[0], 0.795, OWL_PERCH[2], 0.01, 0.01, OWL_PERCH[1] - 0.8, 10);
    brassF.transform(mat((m) => T(m, OWL_PERCH[0], OWL_PERCH[1] - 0.008, OWL_PERCH[2]))); brassF.cylinderX(-0.09, 0.09, 0.009, 10); brassF.transform(null);
    brassF.cylinder(0.45, 0.80, TZ - 0.15, 0.012, 0.012, 0.27, 10);
    shadeF.cylinder(0.45, 1.02, TZ - 0.15, 0.2, 0.07, 0.13, 28, false);
    lampGlow.sphere(0.45, 1.06, TZ - 0.15, 0.045);
    for (const side of [-1, 1]) {
      const m = mat((mm) => { T(mm, side * 1.68, 0, TZ); RY(mm, side < 0 ? 90 : -90); });
      leatherF.transform(m);
      leatherF.tiledBox(-0.4, 0.1, -0.38, 0.4, 0.45, 0.38, 2);
      leatherF.tiledBox(-0.4, 0.45, -0.4, 0.4, 1.05, -0.24, 2);
      leatherF.tiledBox(-0.5, 0.1, -0.4, -0.36, 0.68, 0.4, 2);
      leatherF.tiledBox(0.36, 0.1, -0.4, 0.5, 0.68, 0.4, 2);
      leatherF.tiledBox(-0.36, 0.45, -0.24, 0.36, 0.52, 0.36, 2);
      for (const ax of [-0.43, 0.43]) { leatherF.transform(mat((mm) => { T(mm, ax, 0.68, 0); RY(mm, 90); }, m)); leatherF.cylinderX(-0.41, 0.41, 0.085, 20, 2); }
      leatherF.transform(mat((mm) => T(mm, 0, 1.05, -0.32), m)); leatherF.cylinderX(-0.45, 0.45, 0.08, 20, 2);
      leatherF.transform(mat((mm) => T(mm, 0, 0.52, 0.06), m)); leatherF.cylinderX(-0.355, 0.355, 0.035, 16, 2);
      brassF.transform(m);
      for (const ax of [-0.43, 0.43]) for (let k = 0; k < 7; k++) brassF.sphere(ax, 0.16 + k * 0.075, 0.405, 0.009, 6);
      oakF.transform(m);
      for (const fx of [-0.46, 0.42]) for (const fz of [-0.36, 0.32]) oakF.tiledBox(fx, 0, fz, fx + 0.04, 0.1, fz + 0.04, 3);
    }
    oakF.transform(null); brassF.transform(null);
    brassF.cylinder(0, 3.25, 0, 0.012, 0.012, H - 3.25, 10);
    brassF.sphere(0, 3.18, 0, 0.09);
    for (let k = 0; k < 8; k++) {
      const a = 2 * PI * k / 8, ax = Math.cos(a) * 0.42, az = Math.sin(a) * 0.42;
      brassF.cylinder(ax, 3.08, az, 0.035, 0.05, 0.05, 12);
      brassF.cylinder(ax * 0.5, 3.14, az * 0.5, 0.008, 0.008, 0.02, 6);
      bulbs.cylinder(ax, 3.13, az, 0.012, 0.012, 0.08, 8);
      bulbs.sphere(ax, 3.24, az, 0.022, 8);
    }
    for (let k = 0; k < 8; k++) { brassF.transform(mat((m) => { T(m, 0, 3.14, 0); RY(m, k * 45); })); brassF.tiledBox(0, -0.006, -0.006, 0.42, 0.006, 0.006, 4); }
    brassF.transform(null);
    for (const sx of [-1, 1]) for (const sz of [-0.68, 2.72]) {
      const x = sx * (W - 0.02);
      brassF.tiledBox(x - 0.02 * sx - 0.01, 2.92, sz - 0.06, x + 0.01, 3.12, sz + 0.06, 4);
      sconceGlow.sphere(x - sx * 0.12, 3.05, sz, 0.07, 14);
    }
    brassF.transform(mat((m) => { T(m, RAIL_X, RAIL_Y, 0); RY(m, -90); })); brassF.cylinderX(-4.05, 2.72, 0.016, 12); brassF.transform(null);
    for (const z of [-4.0, -2.72, -1.36, 0, 1.36, 2.68]) brassF.tiledBox(RAIL_X - 0.01, RAIL_Y - 0.012, z - 0.012, W - 0.38, RAIL_Y + 0.012, z + 0.012, 4);
    out.push({ key: "oakF", mb: oakF, mat: Mat("oak", { spec: 0.55, gloss: 60, bump: 0.0012, reflect: 0.45 }) });
    out.push({ key: "leatherF", mb: leatherF, mat: Mat("leather", { spec: 0.3, gloss: 22, bump: 0.002 }) });
    out.push({ key: "brass", mb: brassF, mat: BRASS });
    out.push({ key: "shade", mb: shadeF, mat: Mat("shade", { spec: 0.6, gloss: 40, emissive: 0.35 }) });
    out.push({ key: "bulbs", mb: bulbs, mat: Mat("glow", { emissive: 6, glow: "bulbs", shadow: false }) });
    out.push({ key: "sconceGlow", mb: sconceGlow, mat: Mat("glow", { emissive: 4.5, glow: "sconces", shadow: false }) });
    out.push({ key: "lampGlow", mb: lampGlow, mat: Mat("glow", { emissive: 7, glow: "lamp", shadow: false }) });
    part("rug", Mat("rug", { spec: 0, bump: 0.003 }), (b) => b.quad([[-1.9, 0.006, TZ + 1.3], [1.9, 0.006, TZ + 1.3], [1.9, 0.006, TZ - 1.3], [-1.9, 0.006, TZ - 1.3]], [0, 1, 0], 0, 0, 1, 1));
    part("sky", Mat("sky", { unlit: true, emissive: 1, glow: "sky", shadow: false }), (b) => b.quad([[-W - 7, -3.5, 12], [-W - 7, -3.5, -12], [-W - 7, 8.5, -12], [-W - 7, 8.5, 12]], [1, 0, 0], 0, 0, 1, 1));
    return out;
  }

  function windows(out) {
    const reveal = new MB(), sash = new MB(), sill = new MB(), brass = new MB(), curtains = new MB();
    const wh = WIN_HALF, y0 = WIN_Y0, y1 = WIN_Y1, depth = 0.32;
    for (const c of WINDOWS_Z) {
      reveal.tiledBox(-W - depth, y0, c - wh - 0.02, -W, y1, c - wh, 1.5);
      reveal.tiledBox(-W - depth, y0, c + wh, -W, y1, c + wh + 0.02, 1.5);
      reveal.tiledBox(-W - depth, y1, c - wh - 0.02, -W, y1 + 0.02, c + wh + 0.02, 1.5);
      sill.tiledBox(-W - depth, y0 - 0.04, c - wh - 0.05, -W + 0.07, y0, c + wh + 0.05, 2);
      const sx = -W - 0.2, t = 0.025;
      sash.tiledBox(sx - t, y0, c - wh, sx + t, y0 + 0.07, c + wh, 3);
      sash.tiledBox(sx - t, y1 - 0.07, c - wh, sx + t, y1, c + wh, 3);
      sash.tiledBox(sx - t, y0, c - wh, sx + t, y1, c - wh + 0.06, 3);
      sash.tiledBox(sx - t, y0, c + wh - 0.06, sx + t, y1, c + wh, 3);
      sash.tiledBox(sx - t, y0, c - 0.018, sx + t, y1, c + 0.018, 3);
      sash.tiledBox(sx - t - 0.01, 2.0, c - wh, sx + t + 0.01, 2.05, c + wh, 3);
      for (const y of [1.47, 2.6]) sash.tiledBox(sx - t * 0.7, y - 0.015, c - wh, sx + t * 0.7, y + 0.015, c + wh, 3);
      for (const side of [-1, 1]) {
        const edge = c + side * (wh + 0.26);
        curtains.surface(18, 40, 0, 0, 2, 3, (u, v) => {
          const y = 3.3 - v * 3.29; const tie = Math.exp(-(((y - 1.12) / 0.32) ** 2));
          const w = (0.25 + 0.1 * Math.min(1, Math.max(0, (y - 1.1) / 2.2))) * (1 - tie) + 0.12 * tie;
          const folds = Math.sin(u * 5 * 2 * PI + side); const amp = 0.02 + 0.025 * (1 - tie);
          return [-W + 0.075 + amp * (0.5 + 0.5 * folds) + 0.02 * tie, y, edge - side * u * w];
        });
        brass.transform(mat((m) => T(m, -W + 0.09, 3.28, c + side * (wh + 0.33)))); brass.sphere(0, 0, 0, 0.028, 10);
        brass.transform(mat((m) => T(m, -W + 0.075, 1.12, edge - side * 0.06))); brass.tiledBox(-0.012, -0.02, -0.07, 0.03, 0.02, 0.07, 4);
      }
      brass.transform(mat((m) => { T(m, -W + 0.09, 3.28, 0); RY(m, -90); })); brass.cylinderX(c - wh - 0.33, c + wh + 0.33, 0.016, 12); brass.transform(null);
    }
    out.push({ key: "reveal", mb: reveal, mat: Mat("plaster", { ao: 0.85, bump: 0.001, tint: tint(220, 210, 190) }) });
    out.push({ key: "sash", mb: sash, mat: Mat("oak", { spec: 0.3, gloss: 30, tint: tint(90, 70, 55) }) });
    out.push({ key: "sill", mb: sill, mat: Mat("oak", { spec: 0.5, gloss: 55, bump: 0.001, reflect: 0.3 }) });
    out.push({ key: "curtains", mb: curtains, mat: Mat("velvet", { spec: 0.22, gloss: 10, bump: 0.0015 }) });
    out.push({ key: "windowBrass", mb: brass, mat: BRASS });
  }

  function fireplace(out) {
    const bh = BREAST_HALF, bd = BREAST_D;
    const breast = new MB(), marble = new MB(), brick = new MB(), iron = new MB(), ash = new MB(), brass = new MB(), wax = new MB(), logs = new MB();
    breast.tiledBox(-bh, 1.18, -D, bh, H - 0.16, -D + bd, 1 / 0.9);
    marble.tiledBox(-bh, 0, -D, -0.42, 1.12, -D + bd + 0.02, 1.2);
    marble.tiledBox(0.42, 0, -D, bh, 1.12, -D + bd + 0.02, 1.2);
    marble.tiledBox(-0.42, 0.8, -D, 0.42, 1.12, -D + bd + 0.02, 1.2);
    marble.tiledBox(-0.78, 1.12, -D, 0.78, 1.19, -D + bd + 0.1, 1.2);
    marble.tiledBox(-bh - 0.03, 1.0, -D, bh + 0.03, 1.12, -D + bd + 0.05, 1.2);
    marble.tiledBox(-0.84, 0, -D + bd, 0.84, 0.025, -D + bd + 0.5, 1.2);
    brick.tiledBox(-0.42, 0, -D, 0.42, 0.8, -D + 0.04, 1.2);
    brick.tiledBox(-0.42, 0, -D, -0.40, 0.8, -D + bd, 1.2);
    brick.tiledBox(0.40, 0, -D, 0.42, 0.8, -D + bd, 1.2);
    brick.tiledBox(-0.42, 0.78, -D, 0.42, 0.8, -D + bd, 1.2);
    ash.tiledBox(-0.4, 0, -D + 0.04, 0.4, 0.01, -D + bd, 2);
    for (const x of [-0.22, 0.22]) {
      iron.tiledBox(x - 0.012, 0.01, -D + 0.08, x + 0.012, 0.06, -D + bd - 0.02, 4);
      iron.tiledBox(x - 0.015, 0.01, -D + bd - 0.04, x + 0.015, 0.2, -D + bd - 0.01, 4);
      brass.sphere(x, 0.22, -D + bd - 0.025, 0.022, 10);
    }
    iron.tiledBox(-0.3, 0.06, -D + 0.28, 0.3, 0.075, -D + 0.295, 4);
    logs.transform(mat((m) => { T(m, -0.27, 0.08, -D + 0.17); RY(m, 4); })); logs.cylinderX(0, 0.56, 0.055, 18, 2);
    logs.transform(mat((m) => { T(m, -0.25, 0.075, -D + 0.29); RY(m, -3); })); logs.cylinderX(0, 0.5, 0.048, 18, 2);
    logs.transform(mat((m) => { T(m, -0.18, 0.16, -D + 0.2); RY(m, 18); RZ(m, 9); })); logs.cylinderX(0, 0.38, 0.042, 18, 2);
    logs.transform(null);
    for (const x of [-0.52, 0.52]) {
      const z = -D + 0.25;
      brass.cylinder(x, 1.19, z, 0.045, 0.035, 0.02, 16); brass.cylinder(x, 1.21, z, 0.012, 0.014, 0.16, 10); brass.cylinder(x, 1.37, z, 0.02, 0.032, 0.02, 14);
      wax.cylinder(x, 1.39, z, 0.014, 0.0135, 0.12, 12);
    }
    brass.tiledBox(-0.7, 0.025, -D + bd + 0.42, 0.7, 0.07, -D + bd + 0.44, 4);
    out.push({ key: "breast", mb: breast, mat: Mat("wallpaper", { spec: 0.06, bump: 0.0012 }) });
    out.push({ key: "marble", mb: marble, mat: MARBLE });
    out.push({ key: "brick", mb: brick, mat: Mat("brick", { spec: 0.05, bump: 0.004 }) });
    out.push({ key: "ash", mb: ash, mat: Mat("dark", { ao: 0.6, tint: tint(60, 52, 46) }) });
    out.push({ key: "iron", mb: iron, mat: IRON });
    out.push({ key: "logs", mb: logs, mat: Mat("logs", { spec: 0.1, emissive: 1.8, bump: 0.004, glow: "embers" }) });
    out.push({ key: "fireBrass", mb: brass, mat: BRASS });
    out.push({ key: "wax", mb: wax, mat: Mat("wax", { spec: 0.3, gloss: 20, emissive: 0.08 }) });
  }

  function study(out) {
    const x0 = STUDY_X0, x1 = STUDY_X1, z0 = STUDY_Z0, h = STUDY_H;
    const stone = new MB();
    stone.tiledBox(x0 - 0.1, 0, z0, x0, h, -D, 1.2); stone.tiledBox(x1, 0, z0, x1 + 0.1, h, -D, 1.2);
    stone.tiledBox(x0 - 0.1, 0, z0 - 0.1, x1 + 0.1, h, z0, 1.2); stone.tiledBox(x0 - 0.1, h, z0 - 0.1, x1 + 0.1, h + 0.1, -D, 1.2);
    out.push({ key: "studyStone", mb: stone, mat: Mat("brick", { spec: 0.08, bump: 0.004, tint: tint(200, 180, 160), ao: 0.8 }) });
    const fl = new MB(); fl.quad([[x0, 0.001, -D], [x1, 0.001, -D], [x1, 0.001, z0], [x0, 0.001, z0]], [0, 1, 0], 0, 0, 1.3, 1.7);
    out.push({ key: "studyFloor", mb: fl, mat: Mat("floor", { spec: 0.3, gloss: 50, bump: 0.0015, reflect: 0.3 }) });
    const desk = new MB(), dz = -6.05;
    desk.tiledBox(-3.15, 0.72, dz - 0.3, -2.15, 0.76, dz + 0.3, 1.4);
    for (const lx of [-3.1, -2.24]) for (const lz of [dz - 0.26, dz + 0.22]) desk.tiledBox(lx, 0, lz, lx + 0.05, 0.72, lz + 0.05, 2);
    desk.tiledBox(-2.95, 0.42, dz + 0.45, -2.55, 0.46, dz + 0.8, 2);
    for (const lx of [-2.93, -2.61]) for (const lz of [dz + 0.47, dz + 0.74]) desk.tiledBox(lx, 0, lz, lx + 0.04, 0.42, lz + 0.04, 3);
    out.push({ key: "studyDesk", mb: desk, mat: DARK_OAK });
    const brass = new MB();
    brass.cylinder(STUDY_CANDLE[0], 0.76, STUDY_CANDLE[2], 0.05, 0.04, 0.02, 16); brass.cylinder(STUDY_CANDLE[0], 0.78, STUDY_CANDLE[2], 0.012, 0.014, 0.08, 10);
    out.push({ key: "studyBrass", mb: brass, mat: BRASS });
    const w = new MB(); w.cylinder(STUDY_CANDLE[0], 0.86, STUDY_CANDLE[2], 0.016, 0.015, 0.11, 12);
    out.push({ key: "studyWax", mb: w, mat: Mat("wax", { spec: 0.3, gloss: 20, emissive: 0.1 }) });
    const l = new MB(); l.quad([[-2.95, 0.7605, dz + 0.12], [-2.6, 0.7605, dz + 0.16], [-2.58, 0.7605, dz - 0.1], [-2.93, 0.7605, dz - 0.14]], [0, 1, 0], 0, 0, 1, 1);
    out.push({ key: "studyLetter", mb: l, mat: Mat("wax", { spec: 0.05, tint: tint(235, 222, 196) }) });
  }

  const cabinetModel = mat((m) => { T(m, CABINET.cx, 0, CABINET.cz); RY(m, 90); });
  const drawerCentre = (i) => {
    const col = i % CAB_COLS, row = Math.floor(i / CAB_COLS);
    return [-CAB_W / 2 + 0.05 + DRAWER_W / 2 + col * (DRAWER_W + 0.02), CAB_TOP - 0.05 - DRAWER_H / 2 - row * (DRAWER_H + 0.02), CAB_D / 2];
  };
  function cabinet(out) {
    const hw = CAB_W / 2, hd = CAB_D / 2, top = CAB_TOP, bot = CAB_BOTTOM;
    const body = new MB().transform(cabinetModel);
    body.tiledBox(-hw - 0.025, top, -hd, hw + 0.025, top + 0.045, hd + 0.025, 1.6);
    body.tiledBox(-hw, bot - 0.05, -hd, -hw + 0.05, top, hd, 1.6);
    body.tiledBox(hw - 0.05, bot - 0.05, -hd, hw, top, hd, 1.6);
    body.tiledBox(-hw, bot - 0.05, -hd, hw, bot + 0.05, hd, 1.6);
    body.tiledBox(-hw, bot, -hd, hw, top, hd - 0.022, 1.6);
    for (const lx of [-hw + 0.06, hw - 0.06]) for (const lz of [-hd + 0.06, hd - 0.06]) body.cylinder(lx, 0, lz, 0.022, 0.032, bot - 0.05, 12);
    out.push({ key: "cabinet", mb: body, mat: DARK_OAK });
    const holes = new MB().transform(cabinetModel);
    for (let i = 0; i < CAB_COLS * CAB_ROWS; i++) {
      const c = drawerCentre(i), w = DRAWER_W / 2 - 0.004, h = DRAWER_H / 2 - 0.004;
      holes.quad([[c[0] - w, c[1] - h, hd - 0.021], [c[0] + w, c[1] - h, hd - 0.021], [c[0] + w, c[1] + h, hd - 0.021], [c[0] - w, c[1] + h, hd - 0.021]], [0, 0, 1], 0, 0, 1, 1);
    }
    out.push({ key: "cabinetHoles", mb: holes, mat: Mat("dark", { ao: 0.4, shadow: false }) });
  }

  const FRAMES = [
    { x: 0, y: 1.95, z: -D + BREAST_D + 0.005, w: 1.0, h: 0.74, yaw: 0 },
    { x: W - 0.02, y: 3.1, z: -2.04, w: 0.92, h: 0.56, yaw: -90 },
    { x: W - 0.02, y: 3.1, z: 0.68, w: 0.92, h: 0.56, yaw: -90 },
    { x: 0, y: 3.08, z: D - 0.02, w: 1.36, h: 0.56, yaw: 180 },
  ];
  function paintings(out) {
    const gilt = new MB();
    FRAMES.forEach((f, i) => {
      const m = mat((mm) => { T(mm, f.x, f.y, f.z); RY(mm, f.yaw); });
      const canvasMb = new MB().transform(m);
      canvasMb.quad([[-f.w / 2, -f.h / 2, 0.012], [f.w / 2, -f.h / 2, 0.012], [f.w / 2, f.h / 2, 0.012], [-f.w / 2, f.h / 2, 0.012]], [0, 0, 1], 0, 0, 1, 1);
      out.push({ key: "canvas" + i, mb: canvasMb, mat: Mat("canvas" + i, { spec: 0.25, gloss: 30, bump: 0.0015 }) });
      gilt.transform(m);
      const b = 0.065, hw = f.w / 2, hh = f.h / 2;
      gilt.tiledBox(-hw - b, -hh - b, 0, hw + b, -hh, 0.045, 6); gilt.tiledBox(-hw - b, hh, 0, hw + b, hh + b, 0.045, 6);
      gilt.tiledBox(-hw - b, -hh, 0, -hw, hh, 0.045, 6); gilt.tiledBox(hw, -hh, 0, hw + b, hh, 0.045, 6);
    });
    out.push({ key: "gilt", mb: gilt, mat: Mat("gilt", { spec: 1.1, gloss: 50, reflect: 0.3, bump: 0.002 }) });
  }

  function clockCase(out) {
    const m = mat((mm) => T(mm, CLOCK[0], 0, CLOCK[1]));
    const cs = new MB().transform(m);
    cs.tiledBox(-0.27, 0, -0.16, 0.27, 0.42, 0.16, 2); cs.tiledBox(-0.29, 0, -0.17, 0.29, 0.06, 0.18, 2);
    cs.tiledBox(-0.2, 0.42, -0.12, 0.2, 1.45, 0.12, 2); cs.tiledBox(-0.24, 1.4, -0.14, 0.24, 1.46, 0.15, 2);
    cs.tiledBox(-0.26, 1.46, -0.155, 0.26, 2.0, 0.155, 2); cs.tiledBox(-0.29, 2.0, -0.17, 0.29, 2.07, 0.17, 2); cs.tiledBox(-0.2, 2.07, -0.12, 0.2, 2.13, 0.12, 2);
    out.push({ key: "clockCase", mb: cs, mat: DARK_OAK });
    const brass = new MB().transform(m);
    for (const x of [-0.22, 0, 0.22]) brass.sphere(x, 2.16 + (x === 0 ? 0.02 : 0), 0, 0.03, 10);
    brass.transform(mat((mm) => T(mm, CLOCK[0], 1.72, CLOCK[1] + 0.158))); brass.ring(0.19, 0.012);
    out.push({ key: "clockBrass", mb: brass, mat: BRASS });
    const dark = new MB().transform(m); dark.box(-0.14, 0.55, 0.1205, 0.14, 1.36, 0.121, (f) => (f === 4 ? [0, 0, 1, 1] : null));
    out.push({ key: "clockRecess", mb: dark, mat: Mat("dark", { ao: 0.5 }) });
    const dial = new MB().transform(mat((mm) => T(mm, CLOCK[0], 1.72, CLOCK[1] + 0.157)));
    dial.quad([[-0.19, -0.19, 0], [0.19, -0.19, 0], [0.19, 0.19, 0], [-0.19, 0.19, 0]], [0, 0, 1], 0, 0, 1, 1);
    out.push({ key: "dial", mb: dial, mat: Mat("dial", { spec: 0.35, gloss: 40 }) });
  }

  function globeStand(out) {
    const gx = GLOBE[0], gz = GLOBE[1], wood = new MB();
    for (let k = 0; k < 3; k++) { const a = 2 * PI * k / 3 + 0.4; wood.cylinder(gx + Math.cos(a) * 0.3, 0, gz + Math.sin(a) * 0.3, 0.024, 0.017, 0.84, 10); }
    for (let k = 0; k < 3; k++) { const a = 2 * PI * k / 3 + 0.4; wood.transform(mat((m) => { T(m, gx, 0.2, gz); RY(m, -a * 180 / PI); })); wood.tiledBox(0, -0.012, -0.012, 0.3, 0.012, 0.012, 4); }
    wood.transform(mat((m) => { T(m, gx, 0.84, gz); RX(m, 90); })); wood.ring(0.36, 0.022, 56); wood.transform(null);
    out.push({ key: "globeStand", mb: wood, mat: DARK_OAK });
    const brass = new MB().transform(mat((m) => { T(m, gx, 0.88, gz); RZ(m, -23.4); }));
    brass.ring(0.325, 0.008, 56); brass.cylinder(0, -0.34, 0, 0.006, 0.006, 0.68, 6);
    out.push({ key: "globeMeridian", mb: brass, mat: BRASS });
  }

  function dynamics() {
    const out = {};
    const part = (key, m, build) => { const mb = new MB(); build(mb); out[key] = { mb, mat: m }; };
    const dh = DOOR_HALF, dH = DOOR_H;
    const doorUv = (f) => (f === 4 || f === 5 ? [0, 0, 1, 1] : [0, 0, 0.05, 1]);
    part("doorL", Mat("door", { spec: 0.4, gloss: 40, bump: 0.0015 }), (b) => b.box(0, 0, -0.025, dh, dH, 0.025, doorUv));
    part("doorR", Mat("door", { spec: 0.4, gloss: 40, bump: 0.0015 }), (b) => b.box(-dh, 0, -0.025, 0, dH, 0.025, doorUv));
    part("knobsL", BRASS, (b) => { b.sphere(dh - 0.08, 1.05, 0.05, 0.03, 10); b.sphere(dh - 0.08, 1.05, -0.05, 0.03, 10); });
    part("knobsR", BRASS, (b) => { b.sphere(-dh + 0.08, 1.05, 0.05, 0.03, 10); b.sphere(-dh + 0.08, 1.05, -0.05, 0.03, 10); });
    part("hourHand", Mat("dark", { spec: 0.6, gloss: 40 }), (b) => b.tiledBox(-0.007, -0.02, 0, 0.007, 0.11, 0.004, 1));
    part("minuteHand", Mat("dark", { spec: 0.6, gloss: 40 }), (b) => b.tiledBox(-0.004, -0.025, 0, 0.004, 0.16, 0.003, 1));
    part("pendulum", BRASS, (b) => { b.tiledBox(-0.005, -0.68, -0.003, 0.005, 0, 0.003, 2); b.transform(mat((m) => { T(m, 0, -0.7, 0); RX(m, 90); })); b.cylinder(0, -0.006, 0, 0.06, 0.06, 0.012, 24); });
    part("globe", Mat("globe", { spec: 0.5, gloss: 50, reflect: 0.2, bump: 0.0015 }), (b) => b.uvSphere(0, 0, 0, 0.3, 48));
    const lean = Math.atan2(LADDER_FOOT, RAIL_Y), len = Math.hypot(LADDER_FOOT, RAIL_Y);
    const lm = mat((m) => { T(m, RAIL_X - LADDER_FOOT, 0, 0); RZ(m, -lean * 180 / PI); });
    part("ladder", OAK, (b) => {
      b.transform(lm);
      for (const z of [-0.23, 0.23]) b.tiledBox(-0.022, 0.03, z - 0.018, 0.022, len - 0.02, z + 0.018, 2);
      for (let y = 0.28; y < len - 0.15; y += 0.29) b.tiledBox(-0.018, y, -0.21, 0.018, y + 0.035, 0.21, 3);
    });
    part("ladderBrass", BRASS, (b) => {
      b.transform(lm);
      for (const z of [-0.23, 0.23]) { b.tiledBox(-0.012, len - 0.04, z - 0.012, 0.06, len + 0.035, z + 0.012, 4); b.transform(mat((m) => T(m, RAIL_X - LADDER_FOOT, 0.03, z))); b.cylinderX(-0.012, 0.012, 0.03, 14); b.transform(lm); }
    });
    part("openPages", Mat("openPages", { spec: 0.08, gloss: 12, bump: 0.0005 }), (b) => {
      for (const side of [-1, 1]) b.surface(24, 2, side < 0 ? 0 : 0.5, 0, side < 0 ? 0.5 : 1, 1, (u, v) => {
        const x = side < 0 ? -0.155 + u * 0.151 : 0.004 + u * 0.151; const sN = Math.abs(x) / 0.155;
        return [x, 0.008 + 0.02 * Math.pow(Math.sin(sN * PI * 0.62), 0.8), -0.115 + v * 0.23];
      });
    });
    part("openCover", Mat("leather", { spec: 0.3, gloss: 24 }), (b) => b.tiledBox(-0.166, 0, -0.122, 0.166, 0.005, 0.122, 4));
    part("openBlock", Mat("wax", { spec: 0.05 }), (b) => { b.tiledBox(-0.152, 0.005, -0.113, -0.004, 0.012, 0.113, 0); b.tiledBox(0.004, 0.005, -0.113, 0.152, 0.012, 0.113, 0); });
    part("note", Mat("note", { spec: 0.05 }), (b) => b.quad([[-0.08, 0, 0.055], [0.08, 0, 0.055], [0.08, 0, -0.055], [-0.08, 0, -0.055]], [0, 1, 0], 0, 0, 1, 1));
    const dw = DRAWER_W / 2, dhh = DRAWER_H / 2;
    part("drawerFront", DARK_OAK, (b) => b.tiledBox(-dw, -dhh, -0.02, dw, dhh, 0, 3));
    part("drawerTray", Mat("oak", { spec: 0.2, gloss: 20, tint: tint(210, 180, 150) }), (b) => {
      b.tiledBox(-dw + 0.01, -dhh + 0.006, -0.4, dw - 0.01, -dhh + 0.016, -0.02, 3);
      b.tiledBox(-dw + 0.01, -dhh + 0.006, -0.4, -dw + 0.02, dhh * 0.5, -0.02, 3);
      b.tiledBox(dw - 0.02, -dhh + 0.006, -0.4, dw - 0.01, dhh * 0.5, -0.02, 3);
      b.tiledBox(-dw + 0.01, -dhh + 0.006, -0.41, dw - 0.01, dhh * 0.5, -0.4, 3);
    });
    part("drawerBrass", BRASS, (b) => {
      b.tiledBox(-0.045, -0.05, 0, 0.045, -0.036, 0.016, 6); b.tiledBox(-0.065, 0.012, 0, 0.065, 0.016, 0.005, 6); b.tiledBox(-0.065, 0.052, 0, 0.065, 0.056, 0.005, 6);
      b.tiledBox(-0.065, 0.012, 0, -0.061, 0.056, 0.005, 6); b.tiledBox(0.061, 0.012, 0, 0.065, 0.056, 0.005, 6);
    });
    part("folders", Mat("manila", { spec: 0.05 }), (b) => {
      for (let k = 0; k < 8; k++) { const z = -0.07 - k * 0.04, tab = -dw + 0.03 + (k % 3) * (dw * 0.55); b.tiledBox(-dw + 0.022, -dhh + 0.016, z - 0.002, dw - 0.022, dhh * 0.62, z, 0); b.tiledBox(tab, dhh * 0.62, z - 0.002, tab + 0.06, dhh * 0.62 + 0.02, z, 0); }
    });
    for (let i = 0; i < 24; i++) part("label" + i, Mat("labels", { spec: 0.05 }), (b) => { const v0 = i * 40 / 1024, v1 = v0 + 40 / 1024; b.quad([[-0.058, 0.016, 0.0052], [0.058, 0.016, 0.0052], [0.058, 0.052, 0.0052], [-0.058, 0.052, 0.0052]], [0, 0, 1], 0, v0, 1, v1); });
    const feathers = Mat("feathers", { spec: 0.08, gloss: 10, bump: 0.0015 });
    part("owlBody", feathers, (b) => { b.transform(mat((m) => { T(m, 0, 0.12, 0); S(m, 0.085, 0.12, 0.075); })); b.uvSphere(0, 0, 0, 1, 24); b.transform(mat((m) => { T(m, 0, 0.02, 0.01); S(m, 0.05, 0.03, 0.04); })); b.uvSphere(0, 0, 0, 1, 12); });
    part("owlBelly", Mat("owlFace", { spec: 0.05, bump: 0.001 }), (b) => { b.transform(mat((m) => { T(m, 0, 0.11, 0.03); S(m, 0.068, 0.1, 0.055); })); b.uvSphere(0, 0, 0, 1, 20); });
    part("owlWing", Mat("feathers", { spec: 0.08, gloss: 10, bump: 0.0015, tint: tint(200, 190, 180) }), (b) => { b.transform(mat((m) => { T(m, 0, -0.07, -0.01); S(m, 0.022, 0.085, 0.06); })); b.uvSphere(0, 0, 0, 1, 16); });
    part("owlHead", feathers, (b) => { b.transform(mat((m) => S(m, 0.072, 0.066, 0.066))); b.uvSphere(0, 0, 0, 1, 20); });
    part("owlFace", Mat("owlFace", { spec: 0.1, gloss: 14 }), (b) => { for (const sx of [-1, 1]) { b.transform(mat((m) => { T(m, sx * 0.025, -0.004, 0.04); S(m, 0.034, 0.05, 0.028); })); b.uvSphere(0, 0, 0, 1, 14); } });
    part("owlEyes", Mat("dark", { spec: 2.2, gloss: 90, reflect: 0.6 }), (b) => { for (const sx of [-1, 1]) b.sphere(sx * 0.024, 0.004, 0.066, 0.012, 10); });
    part("owlBeak", Mat("wax", { spec: 0.4, gloss: 30, tint: tint(210, 190, 170) }), (b) => { b.transform(mat((m) => { T(m, 0, -0.012, 0.07); RX(m, 155); })); b.cylinder(0, 0, 0, 0.008, 0.001, 0.022, 8); });
    part("owlFeet", Mat("dark", { spec: 0.3, tint: tint(150, 140, 130) }), (b) => { for (const sx of [-0.025, 0.025]) for (let k = -1; k <= 1; k++) { b.transform(mat((m) => { T(m, sx, 0.006, 0); RY(m, k * 25); RX(m, 90); })); b.cylinder(0, 0, 0, 0.004, 0.003, 0.025, 6); } });
    part("leverBook", Mat("leather", { spec: 0.4, gloss: 30, bump: 0.002, tint: tint(200, 60, 60) }), (b) => b.tiledBox(-0.024, 0, -0.19, 0.024, 0.27, 0, 6));
    part("leverBands", BRASS, (b) => { for (const y of [0.035, 0.07, 0.2, 0.235]) b.tiledBox(-0.0245, y, -0.0015, 0.0245, y + 0.008, 0.0015, 6); });
    part("flame", Mat("glow"), (b) => b.quad([[-0.5, 0, 0], [0.5, 0, 0], [0.5, 1, 0], [-0.5, 1, 0]], [0, 0, 1], 0, 0, 1, 1));
    part("glass", Mat("glass"), (b) => { for (const c of WINDOWS_Z) { const x = -W - 0.2; b.quad([[x, WIN_Y0, c + WIN_HALF], [x, WIN_Y0, c - WIN_HALF], [x, WIN_Y1, c - WIN_HALF], [x, WIN_Y1, c + WIN_HALF]], [1, 0, 0], 0, 0, 1, 1); } });
    part("precip", Mat("glass"), (b) => { const x = -W - 1.4; b.quad([[x, -0.5, 3.5], [x, -0.5, -4.5], [x, 5, -4.5], [x, 5, 3.5]], [1, 0, 0], 0, 0, 1, 1); });
    part("blobs", Mat("blob"), (sh) => {
      const blob = (cx, cz, hw, hd, rot = 0) => { sh.transform(mat((m) => { T(m, cx, 0.009, cz); RY(m, rot * 180 / PI); })); sh.quad([[-hw, 0, hd], [hw, 0, hd], [hw, 0, -hd], [-hw, 0, -hd]], [0, 1, 0], 0, 0, 1, 1); };
      blob(0, TZ, 1.3, 0.85); blob(-1.68, TZ, 0.75, 0.7); blob(1.68, TZ, 0.75, 0.7);
      for (const c of cases) if (!c.private) blob(c.spot.cx + c.nx * 0.15, c.spot.cz + c.nz * 0.15, 0.95, 0.5, c.spot.yaw);
      blob(GLOBE[0], GLOBE[1], 0.5, 0.5); blob(CLOCK[0], CLOCK[1] + 0.05, 0.45, 0.35); blob(0, -D + 0.45, 1.0, 0.4); blob(CABINET.cx + 0.12, CABINET.cz, 0.95, 0.5, CABINET.yaw);
    });
    // Your own books: each with its spine from the atlas, and paper flags and a ribbon on the one you're reading.
    for (const p of placed) {
      if (!p.book) continue;
      const k = p.book.atlas, col = k % 32, row = Math.floor(k / 32);
      const u0 = col * 64 / 2048, u1 = u0 + 64 / 2048, v0 = row * 448 / 1024, v1 = v0 + 448 / 1024;
      const spine = [u0, v0, u1, v1], side = [u0 + 0.005, v0 + 0.05, u1 - 0.005, v1 - 0.05], pages = [u0, 896 / 1024, u1, 1];
      const mb = new MB(); mb.box(-p.thick / 2, -p.height / 2, -p.depth / 2, p.thick / 2, p.height / 2, p.depth / 2, (f) => (f === 4 ? spine : f < 2 ? side : pages));
      p.mesh = { mb, mat: Mat("spines", { spec: 0.22, gloss: 28, ao: 0.92, bump: 0.0008, shelf: true }) };
      if (p.book.flags || p.book.ribbon) {
        const flags = [0.1, 0.22, 0.31, 0.47].slice(0, Math.min(4, p.book.flags || 0)), colors = ["flag0", "flag1", "flag2", "flag3"]; p.extras = [];
        const ht = p.height / 2, dz = p.depth / 2;
        flags.forEach((f, i) => { const x = -p.thick / 2 + 0.003 + f * (p.thick - 0.006), z = dz - 0.035 - (i % 3) * 0.022, stick = 0.016 + (i % 2) * 0.006; const b = new MB(); b.box(x - 0.0007, ht - 0.02, z - 0.007, x + 0.0007, ht + stick, z + 0.007, () => [0, 0, 1, 1]); p.extras.push({ mb: b, mat: Mat(colors[i], { spec: 0.05 }) }); });
        if (p.book.ribbon) {
          const rb = new MB(), x = -p.thick / 2 + p.thick * 0.6;
          rb.box(x - 0.004, -ht - 0.001, dz - 0.02, x + 0.004, -ht + 0.0005, dz + 0.03, () => [0, 0, 1, 1]);
          rb.box(x - 0.004, -ht - 0.075, dz + 0.029, x + 0.004, -ht, dz + 0.031, () => [0, 0, 1, 1]);
          p.extras.push({ mb: rb, mat: Mat("ribbon", { spec: 0.3, gloss: 20 }) });
        }
      }
    }
    return out;
  }

  /* ============================== light (RoomLight.kt) ============================== */
  const MODES = { Day: "DAY", "Golden hour": "DUSK", Night: "NIGHT" };
  const WEATHERS = { Clear: "CLEAR", Rain: "RAIN", Thunderstorm: "STORM", Snow: "SNOW", Fog: "FOG" };
  function roomLight(mode, weather) {
    const [elev, az] = mode === "DAY" ? [38, 22] : mode === "DUSK" ? [13, 30] : [34, 12];
    const e = elev * PI / 180, a = az * PI / 180;
    const L = { sunDir: norm([-Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)]) };
    if (mode === "DAY") Object.assign(L, { sunColor: [5.2, 4.8, 4.1], ambTop: [0.30, 0.28, 0.26], ambBottom: [0.10, 0.085, 0.07], skyFill: [0.85, 0.95, 1.1], sky: 2.6, fog: 0.07, exposure: 0.95, chandelier: 0, sconces: 0, bloom: 0.55 });
    else if (mode === "DUSK") Object.assign(L, { sunColor: [5.6, 2.9, 1.15], ambTop: [0.25, 0.19, 0.14], ambBottom: [0.075, 0.055, 0.04], skyFill: [0.55, 0.38, 0.3], sky: 1.9, fog: 0.10, exposure: 1.05, chandelier: 0.75, sconces: 0.8, bloom: 0.75 });
    else Object.assign(L, { sunColor: [0.30, 0.40, 0.62], ambTop: [0.20, 0.155, 0.115], ambBottom: [0.06, 0.045, 0.032], skyFill: [0.08, 0.1, 0.16], sky: 0.55, fog: 0.05, exposure: 1.15, chandelier: 1, sconces: 1, bloom: 0.85 });
    if (weather !== "CLEAR") {
      const sunK = { FOG: 0.12, SNOW: 0.2, RAIN: 0.04 }[weather] || 0;
      L.sunColor = L.sunColor.map((c) => c * sunK);
      const grey = (L.skyFill[0] + L.skyFill[1] + L.skyFill[2]) / 3 * (weather === "SNOW" ? 1.25 : 0.85);
      L.skyFill = L.skyFill.map((c) => c * 0.3 + grey * 0.7);
      L.sky *= weather === "SNOW" ? 0.9 : 0.6; L.fog *= sunK; L.exposure += mode === "DAY" ? 0.12 : 0.05;
      L.chandelier = Math.max(L.chandelier, 0.75); L.sconces = Math.max(L.sconces, 0.7);
    }
    L.mode = mode; L.weather = weather; return L;
  }
  const modeNow = () => { const d = new Date(); const h = d.getHours() + d.getMinutes() / 60; return h >= 7 && h < 17 ? "DAY" : (h >= 17 && h < 19.5) || (h >= 5.5 && h < 7) ? "DUSK" : "NIGHT"; };

  /* ============================== textures (RoomTextures.kt, RoomTextures2.kt) ============================== */
  const N = (() => {
    const hash = (x, y, seed) => { let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h & 0x7fffffff) / 2147483647; };
    const value = (x, y, seed = 0) => { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf); const a = hash(xi, yi, seed), b = hash(xi + 1, yi, seed), c = hash(xi, yi + 1, seed), d = hash(xi + 1, yi + 1, seed); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; };
    const fbm = (x, y, oct = 4, seed = 0) => { let s = 0, amp = 0.5, f = 1; for (let i = 0; i < oct; i++) { s += amp * value(x * f, y * f, seed + i * 17); f *= 2; amp *= 0.5; } return s; };
    const mod = (a, p) => ((a % p) + p) % p;
    const tiled = (x, y, p, seed) => { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf); const h = (a, b) => hash(mod(a, p), mod(b, p), seed); const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; };
    return { value, fbm, tiled };
  })();
  const clamp01 = (t) => Math.min(1, Math.max(0, t));
  const lerpC = (a, b, t) => { const k = clamp01(t); return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; };
  const shadeC = (c, f) => [Math.min(255, c[0] * f), Math.min(255, c[1] * f), Math.min(255, c[2] * f)];
  const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const cv = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d", { willReadFrequently: true }); return c; }; // CPU-backed: textures are read back pixel by pixel
  const pixels = (w, h, f) => { const c = cv(w, h), g = c.getContext("2d"), img = g.createImageData(w, h), a = img.data; let i = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const col = f(x, y); a[i++] = col[0]; a[i++] = col[1]; a[i++] = col[2]; a[i++] = 255; } g.putImageData(img, 0, 0); return c; };
  const filterPx = (c, f) => { const g = c.getContext("2d"), img = g.getImageData(0, 0, c.width, c.height), a = img.data; for (let y = 0, i = 0; y < c.height; y++) for (let x = 0; x < c.width; x++, i += 4) { const k = f(x, y); a[i] = Math.min(255, a[i] * k); a[i + 1] = Math.min(255, a[i + 1] * k); a[i + 2] = Math.min(255, a[i + 2] * k); } g.putImageData(img, 0, 0); return c; };
  const solid = (c) => { const k = cv(2, 2), g = k.getContext("2d"); g.fillStyle = css(c); g.fillRect(0, 0, 2, 2); return k; };
  const SERIF = "Cormorant, 'Cormorant Garamond', Georgia, serif";
  const goldGrad = (g, y0, y1) => { const gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, "#f4dc9a"); gr.addColorStop(0.5, "#c89a48"); gr.addColorStop(1, "#8e6526"); return gr; };

  const TX = {
    oak(size, light, dark, seed) {
      const period = 8;
      return pixels(size, size, (x, y) => {
        const fx = x / size * period, fy = y / size * period;
        const warp = N.tiled(fx * 0.5, fy * 4, period * 2, seed) * 2.2 + N.tiled(fx * 2, fy * 8, period * 4, seed + 3) * 0.4;
        const r = Math.abs(Math.sin((fx * 3.2 + warp * 2.6) * PI)); const grain = Math.pow(r, 0.55);
        const fine = N.tiled(fx * 18, fy * 2, period * 18, seed + 7);
        let c = lerpC(dark, light, 0.25 + 0.6 * grain + 0.15 * (fine - 0.5));
        const fleck = N.tiled(fx * 6, fy * 40, period * 40, seed + 11);
        if (fleck > 0.86) c = lerpC(c, light, (fleck - 0.86) * 4);
        return c;
      });
    },
    floor() {
      const wood = TX.oak(512, rgb(150, 98, 54), rgb(84, 50, 24), 5), size = 1024, c = cv(size, size), g = c.getContext("2d"), rows = 8, bh = size / rows, rnd = seeded(5);
      for (let r = 0; r < rows; r++) {
        let x = -Math.floor(rnd() * size / 2);
        while (x < size) {
          const len = size / 2 + Math.floor(rnd() * size / 2); const sx = Math.floor(rnd() * 256), sy = Math.floor(rnd() * 256); const k = 0.82 + rnd() * 0.3;
          for (const wrap of [0, -size, size]) {
            g.drawImage(wood, sx, sy, 256, 256, x + wrap, r * bh, len, bh);
            g.fillStyle = k < 1 ? `rgba(0,0,0,${1 - k})` : `rgba(255,240,220,${(k - 1) * 0.8})`; g.fillRect(x + wrap, r * bh, len, bh);
            g.strokeStyle = "rgba(20,10,4,.63)"; g.lineWidth = 2; g.beginPath(); g.moveTo(x + len + wrap, r * bh); g.lineTo(x + len + wrap, (r + 1) * bh); g.stroke();
          }
          x += len;
        }
        g.strokeStyle = "rgba(18,9,3,.78)"; g.lineWidth = 3; g.beginPath(); g.moveTo(0, r * bh); g.lineTo(size, r * bh); g.stroke();
        const hl = g.createLinearGradient(0, r * bh + 2, 0, r * bh + 10); hl.addColorStop(0, "rgba(255,230,200,.16)"); hl.addColorStop(1, "rgba(255,230,200,0)"); g.fillStyle = hl; g.fillRect(0, r * bh, size, 10);
      }
      return c;
    },
    wallpaper(ground) {
      const size = 512, c = cv(size, size), g = c.getContext("2d");
      g.fillStyle = css(ground); g.fillRect(0, 0, size, size);
      g.fillStyle = "rgba(255,255,255,.07)"; for (let i = 0; i < 8; i++) g.fillRect(i * size / 8, 0, size / 32, size);
      g.fillStyle = "rgba(196,160,92,.27)";
      const motif = (cx, cy, s) => {
        for (let k = 0; k < 4; k++) {
          g.save(); g.translate(cx, cy); g.rotate(k * PI / 2); g.beginPath();
          g.moveTo(0, -s * 0.15); g.bezierCurveTo(s * 0.35, -s * 0.5, s * 0.1, -s * 0.95, 0, -s); g.bezierCurveTo(-s * 0.1, -s * 0.95, -s * 0.35, -s * 0.5, 0, -s * 0.15); g.fill(); g.restore();
        }
        g.beginPath(); g.arc(cx, cy, s * 0.12, 0, 2 * PI); g.fill();
      };
      for (const [x, y] of [[0, 0], [size, 0], [0, size], [size, size], [size / 2, size / 2]]) motif(x, y, size * 0.22);
      for (const [x, y] of [[size / 2, 0], [size / 2, size], [0, size / 2], [size, size / 2]]) motif(x, y, size * 0.1);
      return filterPx(c, (x, y) => N.tiled(x / 6, y / 6, Math.floor(size / 6) + 1, 3) * 0.12 + 0.94);
    },
    panels(w, h, cols, rows, seed) {
      const wood = TX.oak(512, rgb(120, 76, 40), rgb(66, 38, 18), seed), c = cv(w, h), g = c.getContext("2d");
      g.drawImage(wood, 0, 0, w, h);
      const pw = w / cols, ph = h / rows, inset = Math.min(pw, ph) * 0.16, b = inset * 0.35;
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
        const l = i * pw + inset, t = j * ph + inset, r = (i + 1) * pw - inset, bt = (j + 1) * ph - inset;
        g.fillStyle = "rgba(255,220,170,.27)"; g.fillRect(l - b, t - b, r - l + 2 * b, b); g.fillRect(l - b, t, b, bt - t + b);
        g.fillStyle = "rgba(0,0,0,.43)"; g.fillRect(l, bt, r - l + b, b); g.fillRect(r, t - b, b, bt - t + 2 * b);
        const gr = g.createRadialGradient((l + r) / 2, (t + bt) / 2, 0, (l + r) / 2, (t + bt) / 2, Math.max(r - l, bt - t) * 0.7); gr.addColorStop(0, "rgba(0,0,0,0)"); gr.addColorStop(1, "rgba(0,0,0,.2)"); g.fillStyle = gr; g.fillRect(l, t, r - l, bt - t);
      }
      return c;
    },
    plaster: (size = 256) => pixels(size, size, (x, y) => shadeC(rgb(226, 214, 190), 0.9 + (N.tiled(x / 9, y / 9, Math.floor(size / 9) + 1, 21) * 0.5 + N.tiled(x / 2.5, y / 2.5, Math.floor(size / 2.5) + 1, 22) * 0.5) * 0.12)),
    rug(field) {
      const w = 1024, h = 704, c = cv(w, h), g = c.getContext("2d"), navy = rgb(28, 36, 72), gold = rgb(200, 158, 80), ivory = rgb(222, 206, 170);
      g.fillStyle = css(field); g.fillRect(0, 0, w, h);
      const band = (inset, width, col) => { g.strokeStyle = css(col); g.lineWidth = width; g.strokeRect(inset, inset, w - 2 * inset, h - 2 * inset); };
      band(26, 52, navy); band(56, 8, gold); band(10, 8, gold); band(70, 6, ivory);
      const diamond = (x, y, s) => { g.beginPath(); g.moveTo(x, y - s); g.lineTo(x + s, y); g.lineTo(x, y + s); g.lineTo(x - s, y); g.closePath(); g.fill(); };
      g.fillStyle = css(gold); for (let x = 40; x < w - 40; x += 36) { diamond(x, 26, 12); diamond(x, h - 26, 12); } for (let y = 40; y < h - 40; y += 36) { diamond(26, y, 12); diamond(w - 26, y, 12); }
      g.fillStyle = "rgba(222,206,170,.35)"; for (let fy = 110; fy < h - 100; fy += 60) for (let fx = 110; fx < w - 100; fx += 60) diamond(fx, fy, 9);
      for (const [r, col] of [[200, navy], [172, gold], [160, field], [120, ivory], [104, navy], [60, gold], [40, field]]) {
        g.fillStyle = css(col); g.beginPath();
        for (let k = 0; k < 16; k++) { const a = PI * 2 * k / 16, rr = k % 2 === 0 ? r : r * 0.82; const px = w / 2 + rr * 1.25 * Math.cos(a), py = h / 2 + rr * 0.85 * Math.sin(a); k ? g.lineTo(px, py) : g.moveTo(px, py); }
        g.closePath(); g.fill();
      }
      return filterPx(c, (x, y) => N.value(x / 1.6, y / 1.6, 31) * 0.22 + N.value(x / 40, y / 40, 32) * 0.12 + 0.78);
    },
    leather: (size, base, seed) => pixels(size, size, (x, y) => shadeC(base, 0.72 + (N.tiled(x / 5, y / 5, Math.floor(size / 5) + 1, seed) * 0.6 + N.tiled(x / 22, y / 22, Math.floor(size / 22) + 1, seed + 1) * 0.4) * 0.4)),
    blob() { const s = 128, c = cv(s, s), g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, s, s); const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2); gr.addColorStop(0, "rgb(40,40,40)"); gr.addColorStop(0.55, "rgb(150,150,150)"); gr.addColorStop(1, "#fff"); g.fillStyle = gr; g.fillRect(0, 0, s, s); return c; },
    shadeFabric: (base) => pixels(128, 128, (x, y) => shadeC(base, ((Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0 ? 0.97 : 1) * (0.92 + 0.08 * N.value(x / 3, y / 3, 41)))),
    caseBack() {
      const w = 256, h = 1024, c = cv(w, h), g = c.getContext("2d");
      g.drawImage(TX.oak(256, rgb(70, 42, 20), rgb(34, 20, 9), 77), 0, 0, w, h);
      for (const sy of SHELF_Y.slice(1)) { const f = (sy - 0.12) / (TOP_Y - 0.12), y = (1 - f) * h; const gr = g.createLinearGradient(0, y, 0, y + 90); gr.addColorStop(0, "rgba(0,0,0,.75)"); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(0, y, w, 90); }
      const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, "rgba(0,0,0,.47)"); gr.addColorStop(0.12, "rgba(0,0,0,0)"); gr.addColorStop(0.88, "rgba(0,0,0,0)"); gr.addColorStop(1, "rgba(0,0,0,.47)"); g.fillStyle = gr; g.fillRect(0, 0, w, h);
      return c;
    },
    antique() {
      const c = cv(1024, 1024), g = c.getContext("2d"), rnd = seeded(2024);
      for (let i = 0; i < 32; i++) {
        const x0 = (i % 16) * 64, y0 = Math.floor(i / 16) * 448;
        const base = shadeC(CLOTHS[Math.floor(rnd() * CLOTHS.length)], 0.75 + rnd() * 0.4);
        g.drawImage(TX.leather(64, base, 100 + i), x0, y0, 64, 448);
        const n = 2 + Math.floor(rnd() * 4);
        for (let k = 0; k < n; k++) {
          const y = y0 + 448 * (0.08 + 0.84 * k / Math.max(1, n - 1));
          const bg = g.createLinearGradient(0, y - 5, 0, y + 5); bg.addColorStop(0, "rgba(0,0,0,.55)"); bg.addColorStop(0.5, "rgba(255,240,210,.27)"); bg.addColorStop(1, "rgba(0,0,0,.59)"); g.fillStyle = bg; g.fillRect(x0, y - 5, 64, 10);
          if (rnd() < 0.5) { g.strokeStyle = goldGrad(g, y - 9, y); g.lineWidth = 1.4; g.beginPath(); g.moveTo(x0 + 4, y - 8); g.lineTo(x0 + 60, y - 8); g.stroke(); }
        }
        if (rnd() < 0.6) {
          const ty = y0 + 448 * (0.25 + rnd() * 0.1); g.fillStyle = "rgba(0,0,0,.43)"; g.fillRect(x0 + 8, ty, 48, 448 * 0.22);
          g.strokeStyle = goldGrad(g, ty, ty + 40); g.lineWidth = 3; for (let yy = ty + 10; yy < ty + 448 * 0.2; yy += 9) { g.beginPath(); g.moveTo(x0 + 16, yy); g.lineTo(x0 + 16 + Math.floor(rnd() * 28), yy); g.stroke(); }
        }
        const wr = g.createLinearGradient(0, y0, 0, y0 + 448); wr.addColorStop(0, "rgba(0,0,0,.35)"); wr.addColorStop(0.05, "rgba(0,0,0,0)"); wr.addColorStop(0.95, "rgba(0,0,0,0)"); wr.addColorStop(1, "rgba(0,0,0,.4)"); g.fillStyle = wr; g.fillRect(x0, y0, 64, 448);
      }
      TX.pageStrip(g, 1024);
      return c;
    },
    pageStrip(g, w) {
      const pg = g.createLinearGradient(0, 896, 0, 1024); pg.addColorStop(0, "rgb(214,196,152)"); pg.addColorStop(1, "rgb(188,166,120)"); g.fillStyle = pg; g.fillRect(0, 896, w, 128);
      g.fillStyle = "rgba(80,60,30,.2)"; for (let y = 898; y < 1024; y += 2.4) g.fillRect(0, y, w, 1);
    },
    spines() {
      const c = cv(2048, 1024), g = c.getContext("2d");
      books.forEach((b) => {
        const x0 = (b.atlas % 32) * 64, y0 = Math.floor(b.atlas / 32) * 448;
        g.drawImage(TX.leather(64, b.cloth, 300 + b.atlas), x0, y0, 64, 448);
        for (const f of [0.08, 0.2, 0.72, 0.86]) { const y = y0 + 448 * f; const bg = g.createLinearGradient(0, y - 6, 0, y + 6); bg.addColorStop(0, "rgba(0,0,0,.55)"); bg.addColorStop(0.5, "rgba(255,240,210,.31)"); bg.addColorStop(1, "rgba(0,0,0,.59)"); g.fillStyle = bg; g.fillRect(x0, y - 6, 64, 12); }
        g.save(); g.translate(x0 + 32, y0 + 448 * 0.46); g.rotate(-PI / 2);
        let fs = 30; g.font = `600 ${fs}px ${SERIF}`; while (g.measureText(b.title).width > 448 * 0.48 && fs > 14) { fs -= 1; g.font = `600 ${fs}px ${SERIF}`; }
        g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = goldGrad(g, -fs, fs); g.fillText(b.title, 0, 0); g.restore();
        g.save(); g.translate(x0 + 32, y0 + 448 * 0.79); g.font = `500 13px ${SERIF}`; g.textAlign = "center"; g.fillStyle = "rgba(236,206,140,.9)"; g.fillText(b.author.split(" ").pop().toUpperCase(), 0, 4); g.restore();
      });
      TX.pageStrip(g, 2048);
      return c;
    },
    feathers: () => pixels(256, 256, (x, y) => shadeC(lerpC(rgb(196, 150, 92), rgb(150, 140, 132), N.tiled(x / 30, y / 30, 9, 82) * 0.7), 0.82 + N.tiled(x / 10, y / 6, 26, 81) * 0.3)),
    marble: () => pixels(512, 512, (x, y) => { const n = N.tiled(x / 40, y / 40, 13, 70) * 2 + N.tiled(x / 12, y / 12, 43, 71) * 0.6; return lerpC(rgb(120, 112, 104), rgb(226, 218, 204), Math.pow(Math.abs(Math.sin((x + y) / 60 + n * 4)), 0.25)); }),
    brick() {
      const size = 256, c = cv(size, size), g = c.getContext("2d"), rnd = seeded(3), bh = size / 8, bw = size / 3;
      g.fillStyle = "rgb(30,22,18)"; g.fillRect(0, 0, size, size);
      for (let r = 0; r < 8; r++) for (let x = -(r % 2 ? bw / 2 : 0); x < size; x += bw) { g.fillStyle = css(lerpC(rgb(110, 50, 34), rgb(40, 24, 18), 0.4 + rnd() * 0.5)); g.fillRect(x + 2, r * bh + 2, bw - 4, bh - 4); }
      const gr = g.createLinearGradient(0, 0, 0, size); gr.addColorStop(0, "rgba(0,0,0,.86)"); gr.addColorStop(1, "rgba(0,0,0,.24)"); g.fillStyle = gr; g.fillRect(0, 0, size, size);
      return c;
    },
    logs: () => pixels(256, 256, (x, y) => { const grain = N.tiled(x / 5, y / 26, 51, 93), crack = N.tiled(x / 18, y / 9, 14, 94); const c = lerpC(rgb(14, 10, 8), rgb(58, 40, 28), grain); const glow = clamp01((0.08 - Math.abs(crack - 0.5)) / 0.08); const under = Math.pow(0.5 + 0.5 * Math.cos(y / 256 * 2 * PI), 2); return lerpC(c, rgb(255, 120, 30), glow * (0.35 + 0.65 * under)); }),
    velvet: (base) => pixels(256, 256, (x, y) => shadeC(base, (0.55 + 0.45 * Math.cos(x / 256 * PI * 8) ** 2) * (0.9 + 0.1 * N.tiled(x / 2, y / 2, 128, 61)))),
    gilt: () => pixels(64, 64, (x, y) => shadeC(rgb(212, 166, 76), (0.6 + 0.4 * Math.abs(Math.sin(x / 64 * PI * 3))) * (0.9 + N.value(x / 3, y / 3, 11) * 0.15))),
    sky(mode, weather) {
      const w = 512, h = 256, over = weather !== "CLEAR";
      const [top, hor] = !over ? (mode === "DAY" ? [rgb(96, 150, 214), rgb(214, 228, 238)] : mode === "DUSK" ? [rgb(70, 74, 132), rgb(250, 168, 92)] : [rgb(6, 10, 26), rgb(26, 34, 62)])
        : (mode === "DAY" ? [rgb(112, 120, 132), rgb(178, 182, 186)] : mode === "DUSK" ? [rgb(70, 64, 78), rgb(150, 118, 104)] : [rgb(12, 14, 20), rgb(28, 30, 38)]);
      const cc = mode === "DAY" ? rgb(250, 250, 252) : mode === "DUSK" ? rgb(255, 180, 140) : rgb(40, 46, 70);
      const hy = Math.floor(h * 0.62);
      const c = pixels(w, h, (x, y) => {
        const t = clamp01(y / hy); let col = lerpC(top, hor, Math.pow(t, 1.6));
        if (y < hy) { const n = N.fbm(x / 80, y / 25, 5, mode === "DUSK" ? 8 : 3); const cloud = over ? clamp01(0.55 + (n - 0.5) * 1.6) : clamp01((n - 0.52) * 3) * (1 - t * 0.6); col = lerpC(col, cc, cloud * (mode === "NIGHT" ? 0.4 : 0.85)); }
        else { const d = (y - hy) / (h - hy); col = lerpC(col, mode === "NIGHT" ? rgb(8, 10, 14) : rgb(60, 72, 56), Math.min(1, 0.6 + d)); }
        return col;
      });
      const g = c.getContext("2d");
      if (mode === "NIGHT" && !over) {
        const rnd = seeded(77); for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(255,250,235,${0.25 + rnd() * 0.7})`; const s = rnd() < 0.1 ? 1.6 : 0.9; g.fillRect(rnd() * w, rnd() * hy * 0.95, s, s); }
        const mx = w * 0.53, my = h * 0.41; const gr = g.createRadialGradient(mx, my, 0, mx, my, 34); gr.addColorStop(0, "rgba(255,248,220,.55)"); gr.addColorStop(1, "rgba(255,248,220,0)"); g.fillStyle = gr; g.fillRect(mx - 34, my - 34, 68, 68);
        g.fillStyle = "rgb(250,244,222)"; g.beginPath(); g.arc(mx, my, 7, 0, 2 * PI); g.fill();
      }
      // A line of distant trees on the horizon.
      g.fillStyle = mode === "NIGHT" ? "rgb(6,8,10)" : mode === "DUSK" ? "rgb(40,30,34)" : "rgb(52,66,50)";
      g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += 4) g.lineTo(x, hy - 2 - N.fbm(x / 30, 2, 4, 12) * 16); g.lineTo(w, h); g.closePath(); g.fill();
      return c;
    },
    painting(seed) {
      const w = 512, h = 352, rnd = seeded(seed), c = cv(w, h), g = c.getContext("2d");
      const skyTop = [rgb(84, 112, 150), rgb(132, 104, 128), rgb(70, 96, 120)][seed % 3], skyLow = [rgb(236, 206, 150), rgb(244, 176, 120), rgb(214, 220, 206)][seed % 3];
      const sg = g.createLinearGradient(0, 0, 0, h * 0.65); sg.addColorStop(0, css(skyTop)); sg.addColorStop(1, css(skyLow)); g.fillStyle = sg; g.fillRect(0, 0, w, h);
      for (let layer = 0; layer < 4; layer++) {
        const base = h * (0.42 + layer * 0.12); g.fillStyle = css(lerpC(lerpC(skyLow, rgb(60, 80, 70), 0.35 + layer * 0.18), rgb(30, 40, 26), layer / 4));
        g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += 6) g.lineTo(x, base - N.fbm(x / (140 - layer * 20), layer * 3.1, 4, seed + layer) * (90 - layer * 15)); g.lineTo(w, h); g.closePath(); g.fill();
      }
      if (seed % 2 === 0) { const lg = g.createLinearGradient(0, h * 0.74, 0, h * 0.84); lg.addColorStop(0, css(shadeC(skyLow, 0.9))); lg.addColorStop(1, css(shadeC(skyTop, 0.7))); g.fillStyle = lg; g.fillRect(0, h * 0.74, w, h * 0.1); }
      g.fillStyle = "rgb(28,36,22)";
      for (let k = 0, n = 3 + Math.floor(rnd() * 4); k < n; k++) { const tx = rnd() * w, ty = h * (0.7 + rnd() * 0.2), th = 50 + rnd() * 70; g.fillRect(tx - 2, ty - th * 0.3, 4, th * 0.3); g.beginPath(); g.ellipse(tx, ty - th * 0.625, th * 0.25, th * 0.375, 0, 0, 2 * PI); g.fill(); }
      const img = g.getImageData(0, 0, w, h), a = img.data;
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) { const k = (N.value(x / 3, y / 9, seed) * 0.16 + 0.92) * (Math.abs(N.value(x / 6, y / 6, seed + 5) - 0.5) < 0.005 ? 0.75 : 1); a[i] = a[i] * k * 0.88 + 196 * 0.12; a[i + 1] = a[i + 1] * k * 0.88 + 160 * 0.12; a[i + 2] = a[i + 2] * k * 0.88 + 90 * 0.12; }
      g.putImageData(img, 0, 0); return c;
    },
    dial() {
      const size = 512, c = cv(size, size), g = c.getContext("2d"), cx = size / 2;
      g.fillStyle = "rgb(40,26,14)"; g.fillRect(0, 0, size, size);
      let gr = g.createLinearGradient(0, 0, size, size); gr.addColorStop(0, "rgb(230,190,104)"); gr.addColorStop(1, "rgb(130,92,34)"); g.fillStyle = gr; g.beginPath(); g.arc(cx, cx, cx * 0.98, 0, 2 * PI); g.fill();
      gr = g.createRadialGradient(cx, cx, 0, cx, cx, cx * 0.86); gr.addColorStop(0, "rgb(246,238,216)"); gr.addColorStop(1, "rgb(214,198,160)"); g.fillStyle = gr; g.beginPath(); g.arc(cx, cx, cx * 0.86, 0, 2 * PI); g.fill();
      g.fillStyle = "rgb(30,22,14)"; g.font = `bold ${size * 0.085}px Georgia, serif`; g.textAlign = "center"; g.textBaseline = "middle";
      ["XII", "I", "II", "III", "IIII", "V", "VI", "VII", "VIII", "IX", "X", "XI"].forEach((t, i) => { const a = i * PI / 6; g.save(); g.translate(cx + Math.sin(a) * cx * 0.66, cx - Math.cos(a) * cx * 0.66); g.rotate(a); g.fillText(t, 0, 0); g.restore(); });
      g.strokeStyle = "rgb(30,22,14)"; for (let i = 0; i < 60; i++) { const a = i * PI / 30, r0 = cx * (i % 5 ? 0.8 : 0.77); g.lineWidth = i % 5 ? 2 : 4; g.beginPath(); g.moveTo(cx + Math.sin(a) * r0, cx - Math.cos(a) * r0); g.lineTo(cx + Math.sin(a) * cx * 0.84, cx - Math.cos(a) * cx * 0.84); g.stroke(); }
      return c;
    },
    globe: () => pixels(512, 256, (x, y) => {
      const lon = x / 512 * 2 * PI, lat = (y / 256 - 0.5) * PI, sx = Math.cos(lat) * Math.cos(lon), sy = Math.sin(lat), sz = Math.cos(lat) * Math.sin(lon);
      const n = N.fbm(sx * 1.8 + 5, sy * 1.8 + sz * 1.3 + 5, 5, 404) + N.value(sz * 3 + 9, sx * 3, 405) * 0.18;
      let col = n > 0.53 ? lerpC(rgb(196, 160, 102), rgb(150, 112, 62), (n - 0.53) * 6) : lerpC(rgb(212, 198, 156), rgb(184, 170, 128), N.value(x / 15, y / 15, 406));
      if (Math.abs(n - 0.53) < 0.006) col = rgb(90, 62, 32);
      if (x % Math.floor(512 / 24) === 0 || y % Math.floor(256 / 12) === 0) col = lerpC(col, rgb(110, 84, 50), 0.45);
      return col;
    }),
    plates() {
      const c = cv(1024, 1024), g = c.getContext("2d");
      cases.forEach((cs, i) => {
        const y = i * 64; const gr = g.createLinearGradient(0, y, 0, y + 64); gr.addColorStop(0, "rgb(236,204,128)"); gr.addColorStop(0.5, "rgb(196,150,70)"); gr.addColorStop(1, "rgb(132,94,38)");
        g.fillStyle = gr; g.fillRect(0, y, 1024, 64); g.strokeStyle = "rgba(90,60,20,.8)"; g.lineWidth = 4; g.strokeRect(8, y + 6, 1008, 52);
        if (cs.label) { g.font = `600 40px ${SERIF}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = "rgba(255,240,200,.5)"; g.fillText(cs.label, 513, y + 34); g.fillStyle = "rgb(52,32,10)"; g.fillText(cs.label, 512, y + 33); }
      });
      return c;
    },
    openPages() {
      const c = cv(1024, 640), g = c.getContext("2d");
      g.fillStyle = "rgb(240,230,206)"; g.fillRect(0, 0, 1024, 640);
      const sp = g.createLinearGradient(452, 0, 572, 0); sp.addColorStop(0, "rgba(0,0,0,0)"); sp.addColorStop(0.5, "rgba(80,60,30,.35)"); sp.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = sp; g.fillRect(452, 0, 120, 640);
      const L = "Call me Ishmael. Some years ago—never mind how long precisely—having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world. It is a way I have of driving off the spleen and regulating the circulation.";
      const Rr = "Whenever I find myself growing grim about the mouth; whenever it is a damp, drizzly November in my soul; whenever I find myself involuntarily pausing before coffin warehouses, and bringing up the rear of every funeral I meet; then, I account it high time to get to sea as soon as I can.";
      const page = (text, x0, folio) => {
        g.fillStyle = "rgb(40,30,20)"; g.font = `500 24px ${SERIF}`; const words = text.split(" "); let line = "", y = 92;
        g.font = `italic 18px ${SERIF}`; g.fillStyle = "rgba(60,44,26,.75)"; g.fillText(folio === 1 ? "MOBY-DICK" : "LOOMINGS", x0 + 150, 52); g.font = `500 24px ${SERIF}`; g.fillStyle = "rgb(40,30,20)";
        for (const w of words) { const t = line ? line + " " + w : w; if (g.measureText(t).width > 400) { g.fillText(line, x0 + 50, y); y += 33; line = w; } else line = t; }
        g.fillText(line, x0 + 50, y); g.font = `500 18px ${SERIF}`; g.fillText(String(folio), x0 + 245, 610);
      };
      page(L, 0, 1); page(Rr, 512, 2);
      return c;
    },
    note() {
      const c = cv(512, 352), g = c.getContext("2d");
      g.fillStyle = "rgb(246,238,218)"; g.fillRect(0, 0, 512, 352); g.strokeStyle = "rgba(170,60,50,.55)"; g.lineWidth = 2; g.beginPath(); g.moveTo(0, 74); g.lineTo(512, 74); g.stroke();
      g.strokeStyle = "rgba(90,120,170,.3)"; for (let y = 110; y < 352; y += 36) { g.beginPath(); g.moveTo(0, y); g.lineTo(512, y); g.stroke(); }
      const note = opts.note || { heading: "Today's highlight", text: "Highlight a line as you read, and it comes back to you here.", source: "" };
      g.fillStyle = "rgb(120,60,40)"; g.font = `600 26px ${SERIF}`; g.fillText(note.heading, 28, 52);
      g.fillStyle = "rgb(36,28,20)"; g.font = `italic 28px ${SERIF}`;
      const lines = []; let cur = "";
      for (const w of `“${note.text}”`.split(/\s+/)) { const t = cur ? cur + " " + w : w; if (g.measureText(t).width > 456 && cur) { lines.push(cur); cur = w; } else cur = t; }
      if (cur) lines.push(cur);
      if (lines.length > 4) { lines.length = 4; lines[3] = lines[3].replace(/\s*\S*$/, "…”"); }
      lines.forEach((t, i) => g.fillText(t, 28, 136 + i * 36));
      if (note.source) { g.font = `500 20px ${SERIF}`; g.fillStyle = "rgba(60,44,26,.8)"; g.fillText(`— ${note.source}`.slice(0, 48), 28, 300); }
      return c;
    },
    labels() {
      const c = cv(256, 1024), g = c.getContext("2d");
      const names = Array.from({ length: 24 }, (_, i) => (opts.drawers || [])[i] || "");
      names.forEach((n, i) => { const y = i * 40; g.fillStyle = "rgb(238,228,204)"; g.fillRect(0, y, 256, 40); g.strokeStyle = "rgba(120,90,50,.4)"; g.strokeRect(1, y + 1, 254, 38); if (n) { g.fillStyle = "rgb(40,30,20)"; let fs = 24; g.font = `600 ${fs}px ${SERIF}`; while (g.measureText(n).width > 236 && fs > 12) { fs--; g.font = `600 ${fs}px ${SERIF}`; } g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(n, 128, y + 21); } });
      return c;
    },
  };

  /* ============================== shaders (RoomShaders.kt) ============================== */
  const LIT_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUv;
uniform mat4 uVP;
uniform mat4 uModel;
out vec3 vPos;
out vec3 vNormal;
out vec2 vUv;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vPos = w.xyz;
  vNormal = mat3(uModel) * aNormal;
  vUv = aUv;
  gl_Position = uVP * w;
}`;
  const DEPTH_FS = `#version 300 es
precision mediump float;
void main() { }`;
  const LIT_FS = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 vPos;
in vec3 vNormal;
in vec2 vUv;
uniform sampler2D uTex;
uniform sampler2DShadow uShadow;
uniform mat4 uLightVP;
uniform vec3 uLightPos[7];
uniform vec3 uLightColor[7];
uniform vec3 uEye;
uniform vec3 uTint;
uniform float uSpec, uGloss, uEmissive, uAO, uBump, uReflect, uShelf, uRoomAO, uUnlit;
uniform vec3 uSunDir, uSunColor, uAmbTop, uAmbBottom, uSkyFill, uSky;
uniform float uFog;
uniform vec4 uWin;
uniform vec2 uWinY;
uniform float uEncode, uFrame, uWear, uDust;
out vec4 frag;
float hash12(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
const float W = 4.5;
const float D = 5.0;
const float H = 3.8;
vec3 shadowCoord(vec3 p) { vec4 l = uLightVP * vec4(p, 1.0); return l.xyz / l.w * 0.5 + 0.5; }
float sunSoft(vec3 p) {
  vec3 s = shadowCoord(p);
  if (s.x <= 0.0 || s.x >= 1.0 || s.y <= 0.0 || s.y >= 1.0) return 0.0;
  vec2 t = 1.25 / vec2(textureSize(uShadow, 0));
  float v = texture(uShadow, vec3(s.xy + vec2(-t.x, -t.y), s.z));
  v += texture(uShadow, vec3(s.xy + vec2(t.x, -t.y), s.z));
  v += texture(uShadow, vec3(s.xy + vec2(-t.x, t.y), s.z));
  v += texture(uShadow, vec3(s.xy + vec2(t.x, t.y), s.z));
  return v * 0.25;
}
float edge(float lo, float hi, float x, float b) { return smoothstep(lo - b, lo + b, x) * (1.0 - smoothstep(hi - b, hi + b, x)); }
void main() {
  vec4 tex = texture(uTex, vUv);
  vec3 base = pow(tex.rgb, vec3(2.2)) * uTint;
  if (uUnlit > 0.5) { frag = vec4(base * uEmissive * uEncode, 0.0); return; }
  vec3 v = normalize(uEye - vPos);
  vec3 n = normalize(vNormal);
  if (dot(n, v) < 0.0) n = -n;
  vec3 gn = n;
  float specK = 1.0;
  if (uWear > 0.0) {
    float l = dot(base, vec3(0.3, 0.59, 0.11));
    vec2 e = min(vUv - floor(vUv), 1.0 - (vUv - floor(vUv)));
    float rub = smoothstep(0.06, 0.0, min(e.x, e.y)) * (0.6 + 0.4 * hash12(floor(vUv * 120.0)));
    base = mix(base, vec3(l) * 1.08 + vec3(0.025, 0.018, 0.01), uWear * (0.35 + 0.4 * rub));
  }
  if (uDust > 0.0) {
    float d = uDust * (0.22 + 0.78 * max(gn.y, 0.0)) * (0.65 + 0.35 * hash12(floor(vPos.xz * 900.0) + floor(vPos.y * 900.0)));
    base = mix(base, vec3(0.30, 0.285, 0.26), clamp(d, 0.0, 0.85));
    specK = 1.0 - clamp(d, 0.0, 0.9);
  }
  if (uBump > 0.0) {
    float h = dot(tex.rgb, vec3(0.299, 0.587, 0.114));
    vec3 dpdx = dFdx(vPos); vec3 dpdy = dFdy(vPos);
    vec3 r1 = cross(dpdy, n); vec3 r2 = cross(n, dpdx);
    float det = dot(dpdx, r1);
    vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
    n = normalize(abs(det) * n - grad * uBump);
  }
  float ao = uAO;
  float dw = min(W - abs(vPos.x), D - abs(vPos.z));
  if (uRoomAO > 0.5) {
    float a;
    if (abs(gn.y) > 0.5) a = dw;
    else if (abs(gn.x) > 0.5) a = min(min(vPos.y, H - vPos.y), D - abs(vPos.z));
    else a = min(min(vPos.y, H - vPos.y), W - abs(vPos.x));
    ao *= mix(0.5, 1.0, smoothstep(0.0, 0.75, a));
  }
  float lampOcc = 1.0;
  if (uShelf > 0.5 && dw < 0.43 && vPos.y > 0.1 && vPos.y < 2.5) {
    float front = clamp(dw / 0.4, 0.0, 1.0);
    float t = fract((vPos.y - 0.145) / 0.40);
    float under = smoothstep(0.3, 1.0, t) * (1.0 - front);
    float floorAO = mix(0.72, 1.0, smoothstep(0.0, 0.07, t));
    ao *= (0.5 + 0.5 * front) * floorAO;
    lampOcc = (1.0 - 0.6 * under) * (0.55 + 0.45 * front);
  }
  vec3 col = base * mix(uAmbBottom, uAmbTop, n.y * 0.5 + 0.5) * ao;
  vec3 Lw = normalize(vec3(-1.0, 0.35, 0.0));
  float wrap = (dot(n, Lw) + 0.35) / 1.35;
  float nearWin = 1.0 / (1.0 + 0.32 * (vPos.x + W) * (vPos.x + W) * 0.5);
  nearWin *= smoothstep(5.5, 1.5, abs(vPos.z - (uWin.x + uWin.y) * 0.5));
  col += base * uSkyFill * max(wrap, 0.0) * nearWin * ao;
  for (int i = 0; i < 7; i++) {
    vec3 L = uLightPos[i] - vPos;
    float d = length(L);
    L /= d;
    float att = 1.0 / (1.0 + 0.22 * d + 0.20 * d * d);
    float diff = max(dot(n, L), 0.0);
    vec3 hv = normalize(L + v);
    float spec = pow(max(dot(n, hv), 0.0), uGloss) * uSpec * specK * (uGloss + 8.0) / 64.0;
    float occ = L.y > 0.2 ? lampOcc : mix(lampOcc, 1.0, 0.5);
    col += (base * diff * ao + spec) * uLightColor[i] * att * occ;
  }
  float ndl = dot(gn, uSunDir);
  if (ndl > 0.0 && dot(uSunColor, vec3(1.0)) > 0.0) {
    float bias = 0.012 + 0.03 * (1.0 - ndl);
    float vis = sunSoft(vPos + gn * bias);
    if (vis > 0.0) {
      float diff = max(dot(n, uSunDir), 0.0);
      vec3 hv = normalize(uSunDir + v);
      float spec = pow(max(dot(n, hv), 0.0), uGloss * 2.0) * uSpec * (uGloss + 8.0) / 32.0;
      col += (base * diff + spec) * uSunColor * vis;
    }
  }
  if (uReflect > 0.0) {
    vec3 R = reflect(-v, n);
    if (R.x < -0.05) {
      float t = (-W - vPos.x) / R.x;
      vec3 hp = vPos + R * t;
      float blur = 0.015 + t * (1.0 - uReflect) * 0.22;
      float m = edge(uWinY.x, uWinY.y, hp.y, blur);
      m *= max(edge(uWin.x - uWin.z, uWin.x + uWin.z, hp.z, blur), edge(uWin.y - uWin.z, uWin.y + uWin.z, hp.z, blur));
      float fres = 0.04 + 0.96 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
      col += uSky * m * fres * uReflect * mix(1.0, 0.35, smoothstep(0.0, 6.0, t));
    }
  }
  col += base * uEmissive;
  float haze = 0.0;
  if (uFog > 0.0) {
    vec3 end = vPos;
    if (end.x < -W) end = uEye + (end - uEye) * ((-W - uEye.x) / (end.x - uEye.x));
    vec3 seg = end - uEye;
    float len = length(seg);
    float ign = hash12(gl_FragCoord.xy + vec2(uFrame * 7.13, uFrame * 3.71));
    vec3 s0 = shadowCoord(uEye);
    vec3 s1 = shadowCoord(end);
    float acc = 0.0;
    for (int i = 0; i < 10; i++) {
      vec3 s = mix(s0, s1, (float(i) + ign) / 10.0);
      if (s.x > 0.0 && s.x < 1.0 && s.y > 0.0 && s.y < 1.0) acc += texture(uShadow, s);
    }
    acc *= 0.1;
    float c = dot(seg / max(len, 1e-4), uSunDir);
    float g = 0.55;
    float phase = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5) * 0.25 + 0.06;
    haze = acc * min(len, 9.0) * uFog * phase * 0.75;
  }
  frag = vec4(col * uEncode, haze);
}`;
  const BLOB_FS = `#version 300 es
precision mediump float;
in vec3 vPos; in vec3 vNormal; in vec2 vUv;
uniform sampler2D uTex;
uniform float uStrength;
out vec4 frag;
void main() { float s = texture(uTex, vUv).r; frag = vec4(vec3(mix(1.0, s, uStrength)), 1.0); }`;
  const FLAME_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=2) in vec2 aUv;
uniform mat4 uVP;
uniform vec3 uCenter;
uniform vec2 uSize;
uniform vec3 uRight;
out vec2 vUv;
void main() { vec3 p = uCenter + uRight * aPos.x * uSize.x + vec3(0.0, aPos.y * uSize.y, 0.0); vUv = aUv; gl_Position = uVP * vec4(p, 1.0); }`;
  const FLAME_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform float uTime, uSeed, uIntensity, uCandle, uEncode;
out vec4 frag;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 p) { float a = 0.5; float s = 0.0; for (int i = 0; i < 4; i++) { s += a * noise(p); p *= 2.03; a *= 0.5; } return s; }
vec3 ramp(float h) { vec3 c = mix(vec3(0.5, 0.03, 0.0), vec3(1.0, 0.32, 0.04), smoothstep(0.0, 0.4, h)); return mix(c, vec3(1.0, 0.82, 0.45), smoothstep(0.45, 0.95, h)); }
void main() {
  float x = vUv.x - 0.5;
  float y = 1.0 - vUv.y;
  float heat;
  if (uCandle > 0.5) {
    float flick = noise(vec2(uTime * 6.0, uSeed)) - 0.5;
    float sx = x - flick * 0.08 * y;
    float d = length(vec2(sx / (0.2 * (1.0 - y * 0.75) + 0.02), (y - 0.32) / 0.55));
    heat = clamp(1.25 - d, 0.0, 1.0);
    float core = smoothstep(0.35, 0.0, length(vec2(sx / 0.08, (y - 0.18) / 0.12)));
    vec3 col = ramp(heat) * heat * uIntensity + vec3(0.25, 0.35, 0.9) * core * 0.6 * (1.0 - y);
    frag = vec4(col * uEncode, 1.0);
    return;
  }
  float n = fbm(vec2(vUv.x * 3.0 + uSeed, y * 2.2 - uTime * 1.9 + uSeed));
  float n2 = fbm(vec2(vUv.x * 7.0 - uSeed, y * 4.5 - uTime * 3.3));
  float width = mix(0.46, 0.05, pow(y, 0.75));
  float sway = (n - 0.5) * 0.45 * y;
  float d = abs(x - sway) / width;
  float body = 1.0 - smoothstep(0.45, 1.0, d);
  heat = body * (1.15 - y) * 1.5 + (n2 - 0.5) * 0.9 * y - y * 0.5 * n;
  heat = clamp(heat, 0.0, 1.0);
  float edgeFade = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.92, vUv.x) * smoothstep(0.0, 0.06, y);
  frag = vec4(ramp(heat) * heat * uIntensity * edgeFade * uEncode, 1.0);
}`;
  const DUST_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aInfo;
uniform mat4 uVP;
uniform mat4 uLightVP;
uniform highp sampler2DShadow uShadow;
uniform float uScale, uTime, uSun;
uniform vec3 uLightPos[7];
out float vGlow;
out vec3 vTint;
void main() {
  vec3 p = aPos;
  p.x += sin(uTime * 0.07 + aInfo.x * 6.28) * 0.35;
  p.y += sin(uTime * 0.05 + aInfo.y * 6.28) * 0.25;
  p.z += cos(uTime * 0.06 + aInfo.x * 3.0) * 0.35;
  vec4 c = uVP * vec4(p, 1.0);
  gl_Position = c;
  float near = 0.0;
  for (int i = 0; i < 7; i++) near = max(near, exp(-distance(p, uLightPos[i]) * 4.5));
  vec4 l = uLightVP * vec4(p, 1.0);
  vec3 s = l.xyz / l.w * 0.5 + 0.5;
  float sun = 0.0;
  if (uSun > 0.0 && s.x > 0.0 && s.x < 1.0 && s.y > 0.0 && s.y < 1.0 && p.x > -4.5) sun = texture(uShadow, s) * uSun;
  float twinkle = 0.6 + 0.4 * sin(uTime * (1.0 + aInfo.z * 2.0) + aInfo.y * 40.0);
  float lamp = near * (0.5 + 0.5 * aInfo.z) * 0.6;
  float motes = sun * (0.35 + 0.65 * aInfo.z) * twinkle * 2.2;
  float fade = smoothstep(7.0, 2.5, c.w) * smoothstep(0.3, 0.8, c.w);
  vGlow = (lamp + motes) * fade;
  vTint = mix(vec3(1.0, 0.82, 0.55), vec3(1.0, 0.97, 0.9), motes / max(vGlow, 1e-3));
  gl_PointSize = max(1.0, uScale * (0.5 + aInfo.z) / c.w);
}`;
  const DUST_FS = `#version 300 es
precision mediump float;
in float vGlow;
in vec3 vTint;
uniform float uEncode;
out vec4 frag;
void main() { vec2 d = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(d)); frag = vec4(vTint * a * vGlow * uEncode, 1.0); }`;
  const FULLSCREEN_VS = `#version 300 es
out vec2 vUv;
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
  const PREFILTER_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uThreshold, uDecode;
out vec4 frag;
void main() {
  vec3 c = texture(uSrc, vUv + uTexel * vec2(-0.5, -0.5)).rgb;
  c += texture(uSrc, vUv + uTexel * vec2(0.5, -0.5)).rgb;
  c += texture(uSrc, vUv + uTexel * vec2(-0.5, 0.5)).rgb;
  c += texture(uSrc, vUv + uTexel * vec2(0.5, 0.5)).rgb;
  c = min(c * 0.25 * uDecode, vec3(40.0));
  float br = max(c.r, max(c.g, c.b));
  float knee = uThreshold * 0.5;
  float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-4);
  float k = max(soft, br - uThreshold) / max(br, 1e-4);
  frag = vec4(c * k, 1.0);
}`;
  const DOWN_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uTexel;
out vec4 frag;
void main() { vec2 h = uTexel; vec3 s = texture(uSrc, vUv).rgb * 4.0; s += texture(uSrc, vUv - h).rgb; s += texture(uSrc, vUv + h).rgb; s += texture(uSrc, vUv + vec2(h.x, -h.y)).rgb; s += texture(uSrc, vUv - vec2(h.x, -h.y)).rgb; frag = vec4(s / 8.0, 1.0); }`;
  const UP_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uTexel;
out vec4 frag;
void main() {
  vec2 h = uTexel;
  vec3 s = texture(uSrc, vUv + vec2(-h.x * 2.0, 0.0)).rgb;
  s += texture(uSrc, vUv + vec2(-h.x, h.y)).rgb * 2.0;
  s += texture(uSrc, vUv + vec2(0.0, h.y * 2.0)).rgb;
  s += texture(uSrc, vUv + vec2(h.x, h.y)).rgb * 2.0;
  s += texture(uSrc, vUv + vec2(h.x * 2.0, 0.0)).rgb;
  s += texture(uSrc, vUv + vec2(h.x, -h.y)).rgb * 2.0;
  s += texture(uSrc, vUv + vec2(0.0, -h.y * 2.0)).rgb;
  s += texture(uSrc, vUv + vec2(-h.x, -h.y)).rgb * 2.0;
  frag = vec4(s / 12.0, 1.0);
}`;
  const COMPOSITE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomStrength, uDecode, uExposure, uTime;
uniform vec3 uHaze;
uniform vec2 uSceneTexel, uRes;
out vec4 frag;
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec3 c = texture(uScene, vUv).rgb * uDecode;
  c += texture(uBloom, vUv).rgb * uBloomStrength;
  float hz = texture(uScene, vUv).a * 0.2;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 0.5235988;
    float r = (i % 2 == 0) ? 2.2 : 4.4;
    hz += texture(uScene, vUv + vec2(cos(a), sin(a)) * r * uSceneTexel).a * (i % 2 == 0 ? 0.08 : 0.053);
  }
  c += uHaze * hz;
  c *= uExposure;
  c = aces(c);
  c = mix(c, c * vec3(1.04, 1.0, 0.92), 1.0 - smoothstep(0.0, 0.5, dot(c, vec3(0.33))));
  c = pow(c, vec3(1.0 / 2.2));
  vec2 q = vUv;
  float vig = 0.45 + 0.55 * pow(16.0 * q.x * q.y * (1.0 - q.x) * (1.0 - q.y), 0.24);
  c *= vig;
  c += (hash(vUv * uRes + fract(uTime) * 61.0) - 0.5) * 0.018;
  frag = vec4(c, 1.0);
}`;
  const GLASS_FS = `#version 300 es
precision highp float;
in vec3 vPos; in vec3 vNormal; in vec2 vUv;
uniform float uTime, uRain, uFrost, uEncode;
uniform vec3 uSky;
out vec4 frag;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
void main() {
  vec2 uv = vUv;
  float a = 0.035;
  vec3 col = uSky * 0.06;
  if (uRain > 0.0) {
    vec2 g = uv * vec2(22.0, 52.0);
    vec2 id = floor(g); vec2 f = fract(g) - 0.5;
    float h = hash(id);
    float life = fract(uTime * (0.15 + h * 0.3) + h * 7.0);
    float bead = smoothstep(0.2, 0.06, length(f - (vec2(hash(id + 3.1), hash(id + 7.7)) - 0.5) * 0.5)) * step(0.82, h) * smoothstep(1.0, 0.7, life);
    float run = 0.0; float trail = 0.0;
    for (int k = 0; k < 2; k++) {
      float cols = k == 0 ? 7.0 : 11.0;
      float cx = floor(uv.x * cols);
      float hc = hash(vec2(cx, float(k) * 13.0));
      float y = fract(uTime * (0.08 + hc * 0.12) + hc);
      float x = (cx + 0.5 + sin(uv.y * 30.0 + hc * 6.0) * 0.12) / cols;
      float dx = (uv.x - x) * cols;
      float dy = uv.y - y;
      run += smoothstep(0.22, 0.08, length(vec2(dx, dy * 30.0))) * step(0.35, hc);
      trail += smoothstep(0.1, 0.0, abs(dx)) * step(dy, 0.0) * smoothstep(-0.3, 0.0, dy) * 0.5 * step(0.35, hc);
    }
    float wet = clamp(bead * 0.7 + run + trail * 0.45, 0.0, 1.0) * uRain;
    col += (uSky * 0.28 + vec3(0.05)) * wet;
    a += wet * 0.22 + 0.06 * uRain;
  }
  if (uFrost > 0.0) {
    float e = min(min(uv.x, 1.0 - uv.x) * 2.4, min(uv.y, 1.0 - uv.y));
    float n = noise(uv * vec2(40.0, 90.0)) * 0.6 + noise(uv * vec2(9.0, 20.0)) * 0.4;
    float fr = smoothstep(0.32, 0.0, e - n * 0.12) * uFrost;
    col += vec3(0.85, 0.9, 1.0) * fr * 0.8;
    a += fr * 0.6;
  }
  a = clamp(a, 0.0, 0.9);
  frag = vec4(col * uEncode, a);
}`;
  const PRECIP_FS = `#version 300 es
precision highp float;
in vec3 vPos; in vec3 vNormal; in vec2 vUv;
uniform float uTime, uKind, uEncode;
uniform vec3 uSky;
out vec4 frag;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  float a = 0.0;
  for (int layer = 0; layer < 3; layer++) {
    float l = float(layer);
    if (uKind < 1.5) {
      vec2 p = vec2(vPos.z * (14.0 + l * 6.0) + vPos.y * 1.2, vPos.y * (1.6 + l * 0.5) + uTime * (6.0 + l * 2.0));
      vec2 id = floor(p); vec2 f = fract(p);
      float h = hash(id + l * 17.0);
      float x = abs(f.x - h);
      a += smoothstep(0.035, 0.0, x) * smoothstep(0.0, 0.2, f.y) * smoothstep(1.0, 0.55, f.y) * step(0.45, hash(id * 1.7 + l)) * (0.35 - l * 0.08);
    } else {
      vec2 p = vec2(vPos.z * (5.0 + l * 3.0) + sin(uTime * 0.4 + vPos.y * 2.0 + l) * 0.6, vPos.y * (5.0 + l * 3.0) + uTime * (0.8 + l * 0.4));
      vec2 id = floor(p); vec2 f = fract(p) - 0.5;
      vec2 c = (vec2(hash(id + l), hash(id + l + 9.0)) - 0.5) * 0.6;
      a += smoothstep(0.12 - l * 0.025, 0.0, length(f - c)) * step(0.5, hash(id * 2.3 + l)) * (0.9 - l * 0.2);
    }
  }
  a = clamp(a, 0.0, 1.0);
  vec3 col = (uKind < 1.5 ? uSky * 0.9 + vec3(0.15) : vec3(1.4)) * a;
  frag = vec4(col * uEncode, a);
}`;

  /* ============================== GL plumbing ============================== */
  const program = (vs, fs) => {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const locs = {}; return { p, use() { gl.useProgram(p); }, loc: (n) => (n in locs ? locs[n] : (locs[n] = gl.getUniformLocation(p, n))) };
  };
  const upload = (mb) => {
    if (!mb || mb.empty) return null;
    const data = new Float32Array(mb.d); const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const vbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
    gl.bindVertexArray(null); mb.d = null;
    return { vao, count: data.length / 8, draw() { gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, this.count); } };
  };
  const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
  const CLAMP = new Set(["plates", "sky", "openPages", "note", "canvas0", "canvas1", "canvas2", "canvas3", "dial", "labels", "spines", "blob"]);
  const textures = {};
  const setTexture = (name, src) => {
    const t = textures[name] || gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const wrap = CLAMP.has(name) ? gl.CLAMP_TO_EDGE : gl.REPEAT; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    textures[name] = t;
  };

  /* ============================== state ============================== */
  const ui = {
    label: host.querySelector(".tod-label"), toast: host.querySelector(".room-toast"), hint: host.querySelector(".room-hint"),
    tod: [...host.parentElement.querySelectorAll("[data-tod]")], wx: [...host.parentElement.querySelectorAll("[data-wx]")],
    sound: host.parentElement.querySelector("[data-room-sound]"), full: host.parentElement.querySelector("[data-room-full]"),
  };
  const st = {
    mode: opts.mode && opts.mode !== "AUTO" ? opts.mode : modeNow(), weather: opts.weather || "CLEAR", light: null, ready: false, visible: false, running: false,
    camX: 0, camZ: 3.6, tgtX: 0, tgtZ: 3.6, yaw: 0, pitch: -0.06, fov: 62, bob: 0, walkPhase: 0, touched: false,
    stoke: 0, fireFlick: 1, globeAngle: 0, globeVel: 0.15, ladderZ: -1.2, ladderTgt: -1.2, secret: 0, secretOpen: false, lever: 0,
    drawer: -1, drawerPull: new Array(24).fill(0), owlFacing: 0, owlHead: 0, blink: 0, nextBlink: 2, owlHop: 0,
    flash: 0, nextFlash: 6, thunderIn: 0, frame: 0, t0: performance.now(), last: 0, scale: 1, slow: 0, shadowDirty: true,
  };
  const eye = [0, 1.62, 0];
  let P = {}, parts = [], dyn = {}, realBooks = [], post = null, shadow = null, dust = null, fsVao = null;
  const lightPos = new Float32Array([0, 3.0, 0, 0.45, 1.12, TZ - 0.15, -4.25, 3.05, -0.68, 4.25, 3.05, -0.68, 0, 0.45, -D + 0.5, 0, 1.62, -D + 0.4, STUDY_CANDLE[0], STUDY_CANDLE[1] + 0.25, STUDY_CANDLE[2]]);
  const lightCol = new Float32Array(21);
  let vp = m4(), lightVP = m4();

  const say = (html, ms = 4200) => {
    if (!ui.toast) return; ui.toast.innerHTML = html; ui.toast.hidden = false; ui.toast.classList.add("on");
    clearTimeout(say.t); say.t = setTimeout(() => { ui.toast.classList.remove("on"); }, ms);
  };
  const labelText = () => { const m = Object.keys(MODES).find((k) => MODES[k] === st.mode), w = Object.keys(WEATHERS).find((k) => WEATHERS[k] === st.weather); return `${m} · ${w}`; };

  /* ============================== build ============================== */
  const tick = () => new Promise((r) => setTimeout(r, 0));
  async function build() {
    if (ui.label) ui.label.textContent = "Lighting the lamps…";
    try { await Promise.all([document.fonts.load(`600 30px Cormorant`), document.fonts.load(`italic 30px Cormorant`), document.fonts.load(`500 24px Cormorant`)]); } catch (e) { /* system serif */ }
    P.lit = program(LIT_VS, LIT_FS); P.depth = program(LIT_VS, DEPTH_FS); P.blob = program(LIT_VS, BLOB_FS); P.flame = program(FLAME_VS, FLAME_FS);
    P.dust = program(DUST_VS, DUST_FS); P.prefilter = program(FULLSCREEN_VS, PREFILTER_FS); P.down = program(FULLSCREEN_VS, DOWN_FS); P.up = program(FULLSCREEN_VS, UP_FS);
    P.composite = program(FULLSCREEN_VS, COMPOSITE_FS); P.glass = program(LIT_VS, GLASS_FS); P.precip = program(LIT_VS, PRECIP_FS);
    await tick();
    const jobs = [
      ["oak", () => TX.oak(512, rgb(132, 84, 46), rgb(70, 40, 18), 1)], ["floor", TX.floor], ["wallpaper", () => TX.wallpaper(rgb(30, 54, 44))], ["panels", () => TX.panels(512, 512, 2, 1, 9)],
      ["door", () => TX.panels(512, 1024, 1, 3, 13)], ["plaster", () => TX.plaster(256)], ["stone", () => TX.plaster(128)], ["caseBack", TX.caseBack], ["antique", TX.antique], ["spines", TX.spines],
      ["rug", () => TX.rug(rgb(128, 28, 30))], ["feathers", TX.feathers], ["owlFace", () => solid(rgb(240, 228, 212))], ["leather", () => TX.leather(256, rgb(92, 26, 22), 55)], ["blob", TX.blob],
      ["brass", () => solid(rgb(196, 150, 70))], ["glow", () => solid(rgb(255, 214, 150))], ["shade", () => TX.shadeFabric(rgb(46, 104, 72))], ["dark", () => solid(rgb(8, 7, 6))], ["wax", () => solid(rgb(236, 226, 200))],
      ["manila", () => solid(rgb(214, 186, 132))], ["marble", TX.marble], ["brick", TX.brick], ["logs", TX.logs], ["velvet", () => TX.velvet(rgb(112, 20, 30))], ["gilt", TX.gilt],
      ["ribbon", () => solid(rgb(150, 22, 34))], ["dial", TX.dial], ["globe", TX.globe], ["plates", TX.plates], ["openPages", TX.openPages], ["note", TX.note], ["labels", TX.labels],
      ["flag0", () => solid(rgb(240, 228, 66))], ["flag1", () => solid(rgb(86, 180, 233))], ["flag2", () => solid(rgb(204, 121, 167))], ["flag3", () => solid(rgb(0, 158, 115))],
      ["canvas0", () => TX.painting(3)], ["canvas1", () => TX.painting(10)], ["canvas2", () => TX.painting(17)], ["canvas3", () => TX.painting(24)],
    ];
    for (const [name, make] of jobs) { setTexture(name, make()); await tick(); }
    parts = statics().map((p) => ({ key: p.key, mat: p.mat, mesh: upload(p.mb), secret: p.key.startsWith("secret:") })).filter((p) => p.mesh);
    await tick();
    const d = dynamics(); for (const k in d) dyn[k] = { mesh: upload(d[k].mb), mat: d[k].mat };
    realBooks = placed.filter((p) => p.book).map((p) => ({ p, mesh: upload(p.mesh.mb), mat: p.mesh.mat, extras: (p.extras || []).map((e) => ({ mesh: upload(e.mb), mat: e.mat })) }));
    // Dust motes drifting through the room.
    const n = 900, data = new Float32Array(n * 6), rnd = seeded(5);
    for (let i = 0; i < n; i++) data.set([(rnd() * 2 - 1) * 4.2, 0.2 + rnd() * 3.2, (rnd() * 2 - 1) * 4.7, rnd(), rnd(), rnd()], i * 6);
    dust = { vao: gl.createVertexArray(), n }; gl.bindVertexArray(dust.vao); const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12); gl.bindVertexArray(null);
    fsVao = gl.createVertexArray();
    // The sun's shadow map: hardware PCF.
    const size = Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    shadow = { tex, fbo, size };
    setLight(); st.ready = true; host.classList.add("live");
    if (ui.label) ui.label.textContent = labelText();
  }
  function setLight() {
    st.light = roomLight(st.mode, st.weather); setTexture("sky", TX.sky(st.mode, st.weather)); st.shadowDirty = true; computeLightVP();
    ui.tod.forEach((b) => b.setAttribute("aria-pressed", String(MODES[b.dataset.tod] === st.mode)));
    ui.wx.forEach((b) => b.setAttribute("aria-pressed", String(WEATHERS[b.dataset.wx] === st.weather)));
    if (ui.label && (st.ready || !ui.label.textContent.startsWith("Lighting"))) ui.label.textContent = labelText();
  }
  function computeLightVP() {
    const d = st.light.sunDir, cy = H / 2;
    const lv = lookAt([d[0] * 20, cy + d[1] * 20, d[2] * 20], [0, cy, 0], [0, 1, 0]);
    let mnx = 1e9, mny = 1e9, mnz = 1e9, mxx = -1e9, mxy = -1e9, mxz = -1e9;
    for (let i = 0; i < 8; i++) {
      const o = xf(lv, i & 1 ? W + 0.5 : -W - 0.5, i & 2 ? H + 0.1 : -0.1, i & 4 ? D + 0.5 : -D - 0.5);
      mnx = Math.min(mnx, o[0]); mxx = Math.max(mxx, o[0]); mny = Math.min(mny, o[1]); mxy = Math.max(mxy, o[1]); mnz = Math.min(mnz, o[2]); mxz = Math.max(mxz, o[2]);
    }
    lightVP = mul(ortho(mnx, mxx, mny, mxy, -mxz - 0.5, -mnz + 0.5), lv);
  }

  /* ============================== render targets (RoomPost.kt) ============================== */
  function makePost(w, h) {
    if (post && post.w === w && post.h === h) return;
    if (post) post.free();
    const float = !!gl.getExtension("EXT_color_buffer_float");
    const ifmt = float ? gl.RGBA16F : gl.RGBA8, type = float ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
    const colorRb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, colorRb); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, ifmt, w, h);
    const depthRb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h);
    const msFbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, msFbo);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, colorRb); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);
    const target = (tw, th) => {
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, tw, th, 0, gl.RGBA, type, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return { t, f, w: tw, h: th };
    };
    const scene = target(w, h); const bloom = [];
    let bw = w >> 1, bh = h >> 1; while (bloom.length < 6 && bw >= 8 && bh >= 8) { bloom.push(target(bw, bh)); bw >>= 1; bh >>= 1; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    post = { w, h, msFbo, scene, bloom, encode: float ? 1 : 0.25, free() { gl.deleteRenderbuffer(colorRb); gl.deleteRenderbuffer(depthRb); gl.deleteFramebuffer(msFbo); for (const x of [scene, ...bloom]) { gl.deleteTexture(x.t); gl.deleteFramebuffer(x.f); } } };
  }

  /* ============================== per-frame update (RoomRenderer.kt) ============================== */
  const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  function setLights(t) {
    const L = st.light, fl = 1 + 0.035 * Math.sin(t * 7.3) * Math.sin(t * 3.1 + 1.7);
    const set = (i, r, g, b, k) => { lightCol[i * 3] = r * k; lightCol[i * 3 + 1] = g * k; lightCol[i * 3 + 2] = b * k; };
    set(0, 3.4 * fl, 2.5 * fl, 1.6 * fl, L.chandelier); set(1, 2.1, 1.55, 0.95, 1); set(2, 1.2, 0.85, 0.5, L.sconces); set(3, 1.2, 0.85, 0.5, L.sconces);
    set(4, 3.0, 1.3, 0.4, st.fireFlick * (1 + st.stoke * 0.9));
    const c = 1 + 0.08 * Math.sin(t * 13) * Math.sin(t * 7.7); set(5, 0.55, 0.36, 0.15, c); set(6, 0.9, 0.55, 0.22, c * (0.85 + 0.15 * Math.sin(t * 11)) * (st.secret > 0.05 ? 1 : 0.15));
  }
  const flashLevel = () => (st.flash <= 0 ? 0 : st.flash * st.flash * (st.flash > 0.55 && st.flash < 0.7 ? 0.25 : 1));

  // Where you can stand: inside the room, around the table, chairs, globe, clock, hearth and ladder.
  function walkable(x, z) {
    x = Math.min(W - 0.62, Math.max(-W + 0.62, x)); z = Math.min(D - 0.62, Math.max(-D + 0.62, z));
    const rect = (x0, x1, z0, z1) => { if (x > x0 && x < x1 && z > z0 && z < z1) { const d = [x - x0, x1 - x, z - z0, z1 - z], m = Math.min(...d); if (m === d[0]) x = x0; else if (m === d[1]) x = x1; else if (m === d[2]) z = z0; else z = z1; } };
    const circle = (cx, cz, r) => { const dx = x - cx, dz = z - cz, l = Math.hypot(dx, dz); if (l < r) { const k = r / (l || 1); x = cx + dx * k; z = cz + dz * k; } };
    rect(-1.3, 1.3, TZ - 0.85, TZ + 0.85); circle(-1.68, TZ, 0.75); circle(1.68, TZ, 0.75); circle(GLOBE[0], GLOBE[1], 0.62); circle(CLOCK[0], CLOCK[1], 0.6);
    rect(-0.95, 0.95, -D, -D + 1.15); rect(RAIL_X - 0.95, W, st.ladderZ - 0.45, st.ladderZ + 0.45); rect(-W, -W + 1.0, CABINET.cz - 0.85, CABINET.cz + 0.85);
    return [x, z];
  }

  function update(dt, t) {
    // Walking: route straight to the target, sliding round furniture; a gentle sway with each step.
    const dx = st.tgtX - st.camX, dz = st.tgtZ - st.camZ, dist = Math.hypot(dx, dz);
    if (dist > 0.02) {
      const step = Math.min(dist, dt * 1.7); const [nx, nz] = walkable(st.camX + dx / dist * step, st.camZ + dz / dist * step);
      if (Math.hypot(nx - st.camX, nz - st.camZ) < step * 0.2) { st.tgtX = st.camX; st.tgtZ = st.camZ; } else { st.camX = nx; st.camZ = nz; st.walkPhase += step * 6.5; }
    }
    st.bob += ((dist > 0.02 ? Math.sin(st.walkPhase) * 0.022 : 0) - st.bob) * Math.min(1, dt * 10);
    if (!st.touched) st.yaw = Math.sin(t * 0.09) * 0.32;
    st.fireFlick = 0.86 + 0.14 * Math.sin(t * 9.1) * Math.sin(t * 3.7 + 0.4) + 0.07 * Math.sin(t * 17.3 + 1.1) + 0.05 * Math.sin(t * 31.7);
    st.stoke = Math.max(0, st.stoke - dt * 0.18);
    st.globeAngle += st.globeVel * dt; st.globeVel += (0.15 - st.globeVel) * Math.min(1, dt * 0.6);
    if (Math.abs(st.ladderTgt - st.ladderZ) > 0.002) { st.ladderZ += (st.ladderTgt - st.ladderZ) * Math.min(1, dt * 1.6); st.shadowDirty = true; }
    const sTarget = st.secretOpen ? 1 : 0; st.lever += ((st.secretOpen ? 1 : 0) - st.lever) * Math.min(1, dt * 6);
    if (Math.abs(st.secret - sTarget) > 0.001) { st.secret += Math.sign(sTarget - st.secret) * Math.min(Math.abs(sTarget - st.secret), dt / 2.2); st.shadowDirty = true; }
    for (let i = 0; i < 24; i++) { const want = i === st.drawer ? 1 : 0; st.drawerPull[i] += (want - st.drawerPull[i]) * Math.min(1, dt * 5); }
    // The owl: head follows you, body settles to face you, blinks now and then.
    const toEye = Math.atan2(eye[0] - OWL_PERCH[0], eye[2] - OWL_PERCH[2]); let d = toEye - st.owlFacing; while (d > PI) d -= 2 * PI; while (d < -PI) d += 2 * PI;
    st.owlFacing += d * (1 - Math.exp(-dt * 0.8)); st.owlHead += (Math.max(-1.8, Math.min(1.8, d)) - st.owlHead) * (1 - Math.exp(-dt * 4));
    st.nextBlink -= dt; if (st.nextBlink <= 0) { st.blink = 0.16; st.nextBlink = 2.5 + Math.random() * 4; } st.blink = Math.max(0, st.blink - dt); st.owlHop = Math.max(0, st.owlHop - dt * 1.4);
    // Weather: lightning, then thunder.
    st.flash = Math.max(0, st.flash - dt * 3.2);
    if (st.weather === "STORM") { st.nextFlash -= dt; if (st.nextFlash <= 0) { st.flash = 1; st.nextFlash = 7 + Math.random() * 14; st.thunderIn = 0.7 + Math.random() * 2.4; st.shadowDirty = true; } }
    if (st.thunderIn > 0) { st.thunderIn -= dt; if (st.thunderIn <= 0) audio.thunder(); }
    if (st.flash > 0) st.shadowDirty = true;
    setLights(t);
    audio.update(dt);
  }

  /* ============================== drawing ============================== */
  const glowOf = (g) => ({ none: 1, bulbs: 0.04 + st.light.chandelier, sconces: 0.04 + st.light.sconces, lamp: 1, embers: st.fireFlick * (1 + st.stoke), sky: st.light.sky * (1 + flashLevel() * 5) }[g]);
  let pass = "lit";
  function item(mesh, m, model, extra = 0, wear = 0, dustK = 0, texName) {
    if (!mesh) return;
    if (pass === "depth") { if (m.unlit || !m.shadow) return; gl.uniformMatrix4fv(P.depth.loc("uModel"), false, model); mesh.draw(); return; }
    const L = P.lit; gl.bindTexture(gl.TEXTURE_2D, textures[texName || m.tex]);
    gl.uniformMatrix4fv(L.loc("uModel"), false, model);
    gl.uniform1f(L.loc("uSpec"), m.spec); gl.uniform1f(L.loc("uGloss"), m.gloss); gl.uniform1f(L.loc("uEmissive"), m.emissive * glowOf(m.glow) + extra);
    gl.uniform1f(L.loc("uAO"), m.ao); gl.uniform1f(L.loc("uBump"), m.bump); gl.uniform1f(L.loc("uReflect"), m.reflect); gl.uniform1f(L.loc("uShelf"), m.shelf ? 1 : 0);
    gl.uniform1f(L.loc("uRoomAO"), m.roomAO ? 1 : 0); gl.uniform1f(L.loc("uUnlit"), m.unlit ? 1 : 0); gl.uniform3fv(L.loc("uTint"), m.tint);
    gl.uniform1f(L.loc("uWear"), wear); gl.uniform1f(L.loc("uDust"), dustK);
    mesh.draw();
  }
  const I = m4();
  const secretM = () => mat((m) => { T(m, SECRET_PIVOT[0], 0, SECRET_PIVOT[1]); RY(m, 96 * ease(st.secret)); T(m, -SECRET_PIVOT[0], 0, -SECRET_PIVOT[1]); });
  function drawScene(time) {
    const sm = secretM();
    for (const p of parts) item(p.mesh, p.mat, p.secret ? sm : I);
    for (const rb of realBooks) {
      const m = rb.p.cs.index === SECRET_CASE ? mul(sm, modelOf(rb.p)) : modelOf(rb.p);
      const b = rb.p.book; const wear = b.wear ?? 0;
      const dustK = b.dusty ? 0.55 : 0;
      item(rb.mesh, rb.mat, m, 0, wear, dustK);
      for (const e of rb.extras) item(e.mesh, e.mat, m);
    }
    // Front doors stand open onto the corridor.
    item(dyn.doorL.mesh, dyn.doorL.mat, mat((m) => { T(m, -DOOR_HALF, 0, D); RY(m, -83); })); item(dyn.knobsL.mesh, dyn.knobsL.mat, mat((m) => { T(m, -DOOR_HALF, 0, D); RY(m, -83); }));
    item(dyn.doorR.mesh, dyn.doorR.mat, mat((m) => { T(m, DOOR_HALF, 0, D); RY(m, 83); })); item(dyn.knobsR.mesh, dyn.knobsR.mat, mat((m) => { T(m, DOOR_HALF, 0, D); RY(m, 83); }));
    // The clock keeps your time.
    const now = new Date(), hh = now.getHours() % 12 + now.getMinutes() / 60, mm = now.getMinutes() + now.getSeconds() / 60;
    item(dyn.hourHand.mesh, dyn.hourHand.mat, mat((m) => { T(m, CLOCK[0], 1.72, CLOCK[1] + 0.162); RZ(m, -hh * 30); }));
    item(dyn.minuteHand.mesh, dyn.minuteHand.mat, mat((m) => { T(m, CLOCK[0], 1.72, CLOCK[1] + 0.166); RZ(m, -mm * 6); }));
    item(dyn.pendulum.mesh, dyn.pendulum.mat, mat((m) => { T(m, CLOCK[0], 1.42, CLOCK[1] + 0.112); RZ(m, 5 * Math.sin(time * PI)); }));
    item(dyn.globe.mesh, dyn.globe.mat, mat((m) => { T(m, GLOBE[0], 0.88, GLOBE[1]); RZ(m, -23.4); RY(m, st.globeAngle * 180 / PI); }));
    const lm = mat((m) => T(m, 0, 0, st.ladderZ)); item(dyn.ladder.mesh, dyn.ladder.mat, lm); item(dyn.ladderBrass.mesh, dyn.ladderBrass.mat, lm);
    const bm = mat((m) => { T(m, -0.12, 0.77, TZ + 0.14); RY(m, -6); });
    item(dyn.openCover.mesh, dyn.openCover.mat, bm); item(dyn.openBlock.mesh, dyn.openBlock.mat, bm); item(dyn.openPages.mesh, dyn.openPages.mat, bm);
    item(dyn.note.mesh, dyn.note.mat, mat((m) => { T(m, 0.42, 0.7712, TZ + 0.28); RY(m, 14); }));
    for (let i = 0; i < 24; i++) {
      const c = drawerCentre(i), dm = mat((m) => T(m, c[0], c[1], c[2] + st.drawerPull[i] * 0.3), cabinetModel);
      item(dyn.drawerFront.mesh, dyn.drawerFront.mat, dm); item(dyn.drawerBrass.mesh, dyn.drawerBrass.mat, dm); item(dyn["label" + i].mesh, dyn["label" + i].mat, dm);
      if (st.drawerPull[i] > 0.02) { item(dyn.drawerTray.mesh, dyn.drawerTray.mat, dm); item(dyn.folders.mesh, dyn.folders.mat, dm); }
    }
    // The librarian on its perch.
    const hop = Math.sin(st.owlHop * PI) * 0.06 * (st.owlHop > 0 ? 1 : 0);
    const om = mat((m) => { T(m, OWL_PERCH[0], OWL_PERCH[1] + hop, OWL_PERCH[2]); RY(m, st.owlFacing * 180 / PI); });
    for (const k of ["owlBody", "owlBelly", "owlFeet"]) item(dyn[k].mesh, dyn[k].mat, om);
    for (const sx of [-1, 1]) item(dyn.owlWing.mesh, dyn.owlWing.mat, mat((m) => { T(m, sx * 0.074, 0.2, -0.005); RZ(m, sx * 6); }, om));
    const hm = mat((m) => { T(m, 0, 0.285, 0); RY(m, st.owlHead * 180 / PI); }, om);
    for (const k of ["owlHead", "owlFace", "owlBeak"]) item(dyn[k].mesh, dyn[k].mat, hm);
    item(dyn.owlEyes.mesh, dyn.owlEyes.mat, st.blink > 0 ? mat((m) => { T(m, 0, 0.004, 0); S(m, 1, 0.12, 1); T(m, 0, -0.004, 0); }, hm) : hm);
    // The lever: the crimson volume on the eye-level shelf of the secret case.
    const lev = mat((m) => { T(m, -CASE_W / 2 + 0.045 + 0.01 + 0.03, SHELF_Y[LEVER_SHELF] + BOARD, CASE_D / 2 - 0.03); RX(m, 16 * st.lever); }, mul(sm, cases[SECRET_CASE].model));
    item(dyn.leverBook.mesh, dyn.leverBook.mat, lev); item(dyn.leverBands.mesh, dyn.leverBands.mat, lev);
  }

  function renderShadow() {
    if (!st.shadowDirty) return; st.shadowDirty = false;
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.fbo); gl.viewport(0, 0, shadow.size, shadow.size);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3);
    P.depth.use(); gl.uniformMatrix4fv(P.depth.loc("uVP"), false, lightVP); pass = "depth"; drawScene(st.time);
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }

  function frame(now) {
    if (!st.running) return;
    requestAnimationFrame(frame);
    const t = (now - st.t0) / 1000, dt = Math.min(0.05, st.last ? (now - st.last) / 1000 : 0.016); st.last = now; st.time = t;
    // Keep it smooth: if frames run long, render at a lower resolution.
    st.slow = st.slow * 0.95 + (dt > 0.034 ? 1 : 0) * 0.05; if (st.slow > 0.6 && st.scale > 0.6) { st.scale -= 0.15; st.slow = 0; }
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75) * st.scale;
    const cw = Math.max(2, Math.round(canvas.clientWidth * dpr)), ch = Math.max(2, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    makePost(cw, ch);
    update(dt, t);

    const fwd = [Math.sin(st.yaw) * Math.cos(st.pitch), Math.sin(st.pitch), -Math.cos(st.yaw) * Math.cos(st.pitch)];
    eye[0] = st.camX; eye[1] = 1.62 + st.bob; eye[2] = st.camZ;
    vp = mul(perspective(st.fov, cw / ch, 0.05, 40), lookAt(eye, [eye[0] + fwd[0], eye[1] + fwd[1], eye[2] + fwd[2]], [0, 1, 0]));
    st.vp = vp;

    renderShadow();
    const L = st.light, fl = flashLevel(), enc = post.encode;
    gl.bindFramebuffer(gl.FRAMEBUFFER, post.msFbo); gl.viewport(0, 0, cw, ch);
    gl.colorMask(true, true, true, true); gl.clearColor(0, 0, 0, 0); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const Lp = P.lit; Lp.use();
    gl.uniformMatrix4fv(Lp.loc("uVP"), false, vp); gl.uniformMatrix4fv(Lp.loc("uLightVP"), false, lightVP);
    gl.uniform3fv(Lp.loc("uLightPos"), lightPos); gl.uniform3fv(Lp.loc("uLightColor"), lightCol); gl.uniform3fv(Lp.loc("uEye"), eye); gl.uniform3fv(Lp.loc("uSunDir"), L.sunDir);
    gl.uniform3f(Lp.loc("uSunColor"), L.sunColor[0] + fl * 7, L.sunColor[1] + fl * 7.5, L.sunColor[2] + fl * 9);
    gl.uniform3fv(Lp.loc("uAmbTop"), L.ambTop); gl.uniform3fv(Lp.loc("uAmbBottom"), L.ambBottom); gl.uniform3fv(Lp.loc("uSkyFill"), L.skyFill);
    const skyCol = L.mode === "DAY" ? [1.6, 1.75, 2.0] : L.mode === "DUSK" ? [1.9, 1.2, 0.75] : [0.12, 0.15, 0.25];
    const skyK = L.sky * (1 + fl * 5) * (L.weather !== "CLEAR" ? 0.7 : 1);
    gl.uniform3f(Lp.loc("uSky"), skyCol[0] * skyK, skyCol[1] * skyK, skyCol[2] * skyK);
    gl.uniform1f(Lp.loc("uFog"), L.fog + fl * 0.05); st.frame = (st.frame + 1) % 1000; gl.uniform1f(Lp.loc("uFrame"), st.frame);
    gl.uniform4f(Lp.loc("uWin"), WINDOWS_Z[0], WINDOWS_Z[1], WIN_HALF, 0); gl.uniform2f(Lp.loc("uWinY"), WIN_Y0, WIN_Y1); gl.uniform1f(Lp.loc("uEncode"), enc);
    gl.uniform1i(Lp.loc("uTex"), 0); gl.uniform1i(Lp.loc("uShadow"), 1);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, shadow.tex); gl.activeTexture(gl.TEXTURE0);
    pass = "lit"; drawScene(t);

    // Soft contact shadows on the floor: multiply what's there.
    gl.colorMask(true, true, true, false); gl.enable(gl.BLEND); gl.depthMask(false); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -1);
    gl.blendFunc(gl.DST_COLOR, gl.ZERO); P.blob.use(); gl.uniformMatrix4fv(P.blob.loc("uVP"), false, vp); gl.uniformMatrix4fv(P.blob.loc("uModel"), false, I);
    gl.uniform1f(P.blob.loc("uStrength"), 0.55); gl.uniform1i(P.blob.loc("uTex"), 0); gl.bindTexture(gl.TEXTURE_2D, textures.blob); dyn.blobs.mesh.draw();
    gl.disable(gl.POLYGON_OFFSET_FILL);
    // Rain or snow beyond the glass, then the glass itself (premultiplied).
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const wet = st.weather === "RAIN" || st.weather === "STORM", snow = st.weather === "SNOW";
    if (wet || snow) { P.precip.use(); gl.uniformMatrix4fv(P.precip.loc("uVP"), false, vp); gl.uniformMatrix4fv(P.precip.loc("uModel"), false, I); gl.uniform1f(P.precip.loc("uTime"), t); gl.uniform1f(P.precip.loc("uKind"), wet ? 1 : 2); gl.uniform3f(P.precip.loc("uSky"), 0.6 * skyK, 0.65 * skyK, 0.72 * skyK); gl.uniform1f(P.precip.loc("uEncode"), enc); dyn.precip.mesh.draw(); }
    P.glass.use(); gl.uniformMatrix4fv(P.glass.loc("uVP"), false, vp); gl.uniformMatrix4fv(P.glass.loc("uModel"), false, I); gl.uniform1f(P.glass.loc("uTime"), t);
    gl.uniform1f(P.glass.loc("uRain"), wet ? 1 : 0); gl.uniform1f(P.glass.loc("uFrost"), snow ? 1 : 0); gl.uniform3f(P.glass.loc("uSky"), 0.7 * skyK, 0.75 * skyK, 0.85 * skyK); gl.uniform1f(P.glass.loc("uEncode"), enc); dyn.glass.mesh.draw();
    // The fire and the candles: billboards that turn to face you.
    gl.blendFunc(gl.ONE, gl.ONE); P.flame.use(); gl.uniformMatrix4fv(P.flame.loc("uVP"), false, vp); gl.uniform1f(P.flame.loc("uTime"), t); gl.uniform1f(P.flame.loc("uEncode"), enc);
    const one = (x, y, z, w, h, seed, k, candle) => { let rx = eye[2] - z, rz = -(eye[0] - x); const l = Math.max(1e-4, Math.hypot(rx, rz)); gl.uniform3f(P.flame.loc("uCenter"), x, y, z); gl.uniform2f(P.flame.loc("uSize"), w, h); gl.uniform3f(P.flame.loc("uRight"), rx / l, 0, rz / l); gl.uniform1f(P.flame.loc("uSeed"), seed); gl.uniform1f(P.flame.loc("uIntensity"), k); gl.uniform1f(P.flame.loc("uCandle"), candle ? 1 : 0); dyn.flame.mesh.draw(); };
    const z0 = -D + 0.22, k = 3.2 * st.fireFlick * (1 + st.stoke * 0.8), grow = 1 + st.stoke * 0.45;
    one(-0.12, 0.1, z0, 0.32, 0.42 * grow, 1.3, k, false); one(0.1, 0.1, z0 + 0.02, 0.34, 0.5 * grow, 2.7, k, false); one(0, 0.12, z0 + 0.05, 0.46, 0.62 * grow, 4.1, k * 0.9, false);
    for (const x of [-0.52, 0.52]) one(x, 1.505, -D + 0.25, 0.028, 0.07, x, 2.6, true);
    if (st.secret > 0.05) one(STUDY_CANDLE[0], 0.968, STUDY_CANDLE[2], 0.03, 0.075, 7.7, 2.6, true);
    // Dust: only where the light is strong.
    P.dust.use(); gl.uniformMatrix4fv(P.dust.loc("uVP"), false, vp); gl.uniformMatrix4fv(P.dust.loc("uLightVP"), false, lightVP); gl.uniform1i(P.dust.loc("uShadow"), 1);
    gl.uniform1f(P.dust.loc("uScale"), ch * 0.006); gl.uniform1f(P.dust.loc("uTime"), t); gl.uniform1f(P.dust.loc("uSun"), Math.min(1, (L.sunColor[0] + L.sunColor[1]) / 6)); gl.uniform1f(P.dust.loc("uEncode"), enc); gl.uniform3fv(P.dust.loc("uLightPos"), lightPos);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, shadow.tex); gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(dust.vao); gl.drawArrays(gl.POINTS, 0, dust.n);
    gl.depthMask(true); gl.disable(gl.BLEND); gl.colorMask(true, true, true, true);

    // Resolve, bloom, composite.
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, post.msFbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, post.scene.f);
    gl.blitFramebuffer(0, 0, cw, ch, 0, 0, cw, ch, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(fsVao);
    const levels = post.bloom.length;
    if (levels) {
      const b0 = post.bloom[0];
      gl.bindFramebuffer(gl.FRAMEBUFFER, b0.f); gl.viewport(0, 0, b0.w, b0.h); P.prefilter.use(); gl.bindTexture(gl.TEXTURE_2D, post.scene.t);
      gl.uniform1i(P.prefilter.loc("uSrc"), 0); gl.uniform2f(P.prefilter.loc("uTexel"), 1 / cw, 1 / ch); gl.uniform1f(P.prefilter.loc("uThreshold"), 1.1); gl.uniform1f(P.prefilter.loc("uDecode"), 1 / enc);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      P.down.use(); gl.uniform1i(P.down.loc("uSrc"), 0);
      for (let i = 1; i < levels; i++) { const s = post.bloom[i - 1], d = post.bloom[i]; gl.bindFramebuffer(gl.FRAMEBUFFER, d.f); gl.viewport(0, 0, d.w, d.h); gl.bindTexture(gl.TEXTURE_2D, s.t); gl.uniform2f(P.down.loc("uTexel"), 1 / s.w, 1 / s.h); gl.drawArrays(gl.TRIANGLES, 0, 3); }
      P.up.use(); gl.uniform1i(P.up.loc("uSrc"), 0); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      for (let i = levels - 1; i >= 1; i--) { const s = post.bloom[i], d = post.bloom[i - 1]; gl.bindFramebuffer(gl.FRAMEBUFFER, d.f); gl.viewport(0, 0, d.w, d.h); gl.bindTexture(gl.TEXTURE_2D, s.t); gl.uniform2f(P.up.loc("uTexel"), 1 / s.w, 1 / s.h); gl.drawArrays(gl.TRIANGLES, 0, 3); }
      gl.disable(gl.BLEND);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, cw, ch);
    const C = P.composite; C.use();
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, levels ? post.bloom[0].t : post.scene.t); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, post.scene.t);
    gl.uniform1i(C.loc("uScene"), 0); gl.uniform1i(C.loc("uBloom"), 1); gl.uniform1f(C.loc("uBloomStrength"), levels ? L.bloom / levels : 0); gl.uniform1f(C.loc("uDecode"), 1 / enc);
    gl.uniform1f(C.loc("uExposure"), L.exposure); gl.uniform3f(C.loc("uHaze"), L.sunColor[0] + fl * 7, L.sunColor[1] + fl * 7.5, L.sunColor[2] + fl * 9);
    gl.uniform2f(C.loc("uSceneTexel"), 1 / cw, 1 / ch); gl.uniform1f(C.loc("uTime"), t); gl.uniform2f(C.loc("uRes"), cw, ch);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST);
    if (!st.shown) { st.shown = true; host.classList.add("shown"); }
  }

  /* ============================== sound, synthesised (RoomAudio.kt, in spirit) ============================== */
  const audio = (() => {
    let ctx = null, on = false, master, fireGain, rainGain, nextTick = 0, nextCrackle = 0, tock = false;
    const noise = (sec) => { const b = ctx.createBuffer(1, ctx.sampleRate * sec, ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; };
    const loop = (buf, type, freq, q) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; const g = ctx.createGain(); g.gain.value = 0; s.connect(f).connect(g).connect(master); s.start(); return g; };
    const blip = (freq, dur, vol, type = "sine") => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(vol, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur); o.connect(g).connect(master); o.start(); o.stop(ctx.currentTime + dur); };
    const pop = (vol) => { const s = ctx.createBufferSource(); s.buffer = noise(0.03); const f = ctx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 1800 + Math.random() * 2500; const g = ctx.createGain(); g.gain.setValueAtTime(vol, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.03); s.connect(f).connect(g).connect(master); s.start(); };
    return {
      toggle() {
        if (!ctx) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return false; ctx = new AC(); master = ctx.createGain(); master.gain.value = 0.7; master.connect(ctx.destination); const n = noise(2); fireGain = loop(n, "lowpass", 700, 0.5); rainGain = loop(n, "highpass", 2400, 0.3); }
        on = !on; if (on) ctx.resume(); else ctx.suspend(); return on;
      },
      update(dt) {
        if (!on || !ctx) return;
        const fireDist = Math.hypot(eye[0], eye[2] + D - 0.4); const near = 1 / (1 + 0.35 * fireDist * fireDist);
        fireGain.gain.setTargetAtTime(0.06 + 0.5 * near * (1 + st.stoke), ctx.currentTime, 0.2);
        rainGain.gain.setTargetAtTime(st.weather === "RAIN" || st.weather === "STORM" ? 0.12 : 0, ctx.currentTime, 0.5);
        nextCrackle -= dt; if (nextCrackle <= 0) { pop(0.25 * near * (1 + st.stoke)); nextCrackle = 0.05 + Math.random() * 0.4; }
        nextTick -= dt; if (nextTick <= 0) { const dc = Math.hypot(eye[0] - CLOCK[0], eye[2] - CLOCK[1]); blip(tock ? 1250 : 1650, 0.035, 0.12 / (1 + 0.22 * dc * dc), "triangle"); tock = !tock; nextTick = 1; }
      },
      thunder() { if (!on || !ctx) return; const s = ctx.createBufferSource(); s.buffer = noise(3.5); const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 160; const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.9, ctx.currentTime + 0.25); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 3.4); s.connect(f).connect(g).connect(master); s.start(); },
      chime() { if (!on || !ctx) return; blip(880, 1.2, 0.12); setTimeout(() => blip(1320, 1.4, 0.08), 120); },
      stoke() { if (!on || !ctx) return; for (let i = 0; i < 6; i++) setTimeout(() => pop(0.35), i * 60 + Math.random() * 80); },
      hoot() { if (!on || !ctx) return; const o = ctx.createOscillator(), g = ctx.createGain(); o.type = "sine"; o.frequency.setValueAtTime(420, ctx.currentTime); o.frequency.linearRampToValueAtTime(360, ctx.currentTime + 0.35); g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.4); o.connect(g).connect(master); o.start(); o.stop(ctx.currentTime + 0.45); },
      drawer() { if (!on || !ctx) return; const s = ctx.createBufferSource(); s.buffer = noise(0.4); const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 900; const g = ctx.createGain(); g.gain.setValueAtTime(0.12, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.38); s.connect(f).connect(g).connect(master); s.start(); },
      bookOut() { if (!on || !ctx) return; const s = ctx.createBufferSource(); s.buffer = noise(0.18); const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 1400; const g = ctx.createGain(); g.gain.setValueAtTime(0.18, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.16); s.connect(f).connect(g).connect(master); s.start(); },
      close() { try { ctx?.close(); } catch (e) { /* closed */ } ctx = null; on = false; },
      creak() { if (!on || !ctx) return; const o = ctx.createOscillator(), g = ctx.createGain(); o.type = "sawtooth"; o.frequency.setValueAtTime(90, ctx.currentTime); o.frequency.linearRampToValueAtTime(140, ctx.currentTime + 1.2); g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.05, ctx.currentTime + 0.2); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 1.4); const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 400; o.connect(f).connect(g).connect(master); o.start(); o.stop(ctx.currentTime + 1.5); },
    };
  })();

  /* ============================== touch, mouse and keys ============================== */
  function ray(clientX, clientY) {
    const r = canvas.getBoundingClientRect(), x = (clientX - r.left) / r.width * 2 - 1, y = 1 - (clientY - r.top) / r.height * 2;
    const inv = invert(st.vp || vp), a = xf(inv, x, y, -1, 1), b = xf(inv, x, y, 1, 1);
    const o = [a[0] / a[3], a[1] / a[3], a[2] / a[3]], f = [b[0] / b[3], b[1] / b[3], b[2] / b[3]];
    return { o, d: norm(sub(f, o)) };
  }
  const hitBox = (o, d, mn, mx) => { let t0 = -1e9, t1 = 1e9; for (let i = 0; i < 3; i++) { if (Math.abs(d[i]) < 1e-9) { if (o[i] < mn[i] || o[i] > mx[i]) return null; continue; } let a = (mn[i] - o[i]) / d[i], b = (mx[i] - o[i]) / d[i]; if (a > b) [a, b] = [b, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) return null; } return t1 < 0 ? null : Math.max(t0, 0); };
  const hitSphere = (o, d, c, r) => { const oc = sub(o, c), b = dot(oc, d), q = dot(oc, oc) - r * r, h = b * b - q; if (h < 0) return null; const t = -b - Math.sqrt(h); return t < 0 ? null : t; };
  function tap(clientX, clientY) {
    const { o, d } = ray(clientX, clientY);
    const hits = [];
    const add = (t, fn) => { if (t != null) hits.push([t, fn]); };
    add(hitSphere(o, d, [GLOBE[0], 0.88, GLOBE[1]], 0.34), () => { st.globeVel = 7; opts.onGlobe ? opts.onGlobe() : say("<b>The globe</b> spins under your hand."); });
    add(hitBox(o, d, [-0.45, 0, -D], [0.45, 0.85, -D + 0.45]), () => { st.stoke = 1; audio.stoke(); });
    add(hitBox(o, d, [CLOCK[0] - 0.3, 0, CLOCK[1] - 0.2], [CLOCK[0] + 0.3, 2.2, CLOCK[1] + 0.2]), () => { audio.chime(); say(opts.clockText ? opts.clockText() : `It's ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`); });
    add(hitBox(o, d, [RAIL_X - 0.8, 0, st.ladderZ - 0.3], [RAIL_X + 0.1, RAIL_Y + 0.1, st.ladderZ + 0.3]), () => {
      let dir = Math.sign(st.ladderZ - st.camZ) || 1, t = Math.min(LADDER_MAX_Z, Math.max(LADDER_MIN_Z, st.ladderZ + dir * 1.7));
      if (Math.abs(t - st.ladderZ) < 0.3) { dir = -dir; t = Math.min(LADDER_MAX_Z, Math.max(LADDER_MIN_Z, st.ladderZ + dir * 1.7)); }
      st.ladderTgt = t; audio.creak();
    });
    add(hitSphere(o, d, [OWL_PERCH[0], OWL_PERCH[1] + 0.2, OWL_PERCH[2]], 0.16), () => { st.owlHop = 1; st.blink = 0.16; audio.hoot(); opts.onOwl?.(); });
    add(hitSphere(o, d, [-0.12, 0.79, TZ + 0.14], 0.2), () => opts.onDesk ? opts.onDesk() : null);
    // The lever opens the secret door — once you've proved it's you.
    const levW = xf(mul(secretM(), cases[SECRET_CASE].model), -CASE_W / 2 + 0.085, SHELF_Y[LEVER_SHELF] + BOARD + 0.13, CASE_D / 2 - 0.1);
    add(hitSphere(o, d, [levW[0], levW[1], levW[2]], 0.09), async () => {
      if (st.secretOpen) { st.secretOpen = false; audio.creak(); opts.onSecretClosed?.(); return; }
      const ok = opts.onLever ? await opts.onLever() : true;
      if (!ok || destroyed) return;
      st.secretOpen = true; audio.creak();
    });
    // The archive cabinet: pull out the drawer you tapped.
    const cinv = invert(cabinetModel), co = xf(cinv, o[0], o[1], o[2]), cd = xf(cinv, d[0], d[1], d[2], 0);
    const tc = hitBox(co, cd, [-CAB_W / 2, CAB_BOTTOM, -CAB_D / 2], [CAB_W / 2, CAB_TOP, CAB_D / 2 + 0.05]);
    add(tc, () => {
      const hx = co[0] + cd[0] * tc, hy = co[1] + cd[1] * tc; let best = 0, bd = 1e9;
      for (let i = 0; i < 24; i++) { const c = drawerCentre(i), dd = Math.hypot(c[0] - hx, c[1] - hy); if (dd < bd) { bd = dd; best = i; } }
      st.drawer = st.drawer === best ? -1 : best; audio.drawer();
      opts.onDrawer?.(st.drawer);
    });
    // Your own books: tap a spine.
    for (const rb of realBooks) {
      const p = rb.p, m = p.cs.index === SECRET_CASE ? mul(secretM(), p.cs.model) : p.cs.model, inv = invert(m), lo = xf(inv, o[0], o[1], o[2]), ld = xf(inv, d[0], d[1], d[2], 0);
      add(hitBox(lo, ld, [p.x - p.thick / 2, p.y - p.height / 2, p.z - p.depth / 2], [p.x + p.thick / 2, p.y + p.height / 2, p.z + p.depth / 2]), () => { audio.bookOut(); opts.onBook ? opts.onBook(p.book.id) : say(`<b>${escH(p.book.title)}</b>`); });
    }
    // Nameplates: rename the bookcase.
    for (const cs of cases) {
      if (cs.private || !cs.label) continue;
      const lo = xf(cs.inverse, o[0], o[1], o[2]), ld = xf(cs.inverse, d[0], d[1], d[2], 0);
      add(hitBox(lo, ld, [-0.27, TOP_Y + 0.02, CASE_D / 2], [0.27, TOP_Y + 0.105, CASE_D / 2 + 0.05]), () => opts.onPlate?.(cs.index, cs.key, cs.label));
    }
    // The floor: walk there.
    if (d[1] < -0.01) {
      const t = -o[1] / d[1], x = o[0] + d[0] * t, z = o[2] + d[2] * t;
      if (Math.abs(x) < W && Math.abs(z) < D) hits.push([t + 0.001, () => { const [wx, wz] = walkable(x, z); st.tgtX = wx; st.tgtZ = wz; }]);
    }
    hits.sort((a, b) => a[0] - b[0]);
    if (hits.length) hits[0][1]();
  }

  /** Walk to and face a book (for the librarian's "take me there"). */
  function goTo(id) {
    const p = placed.find((x) => x.book?.id === id); if (!p) return false;
    const m = p.cs.model, w = xf(m, p.x, p.y, p.z), nx = p.cs.nx ?? 0, nz = p.cs.nz ?? 1;
    const [wx, wz] = walkable(w[0] + nx * 1.3, w[2] + nz * 1.3); st.tgtX = wx; st.tgtZ = wz;
    st.yaw = Math.atan2(w[0] - wx, -(w[2] - wz)); st.pitch = Math.max(-0.6, Math.min(0.4, Math.atan2(w[1] - 1.62, Math.hypot(w[0] - wx, w[2] - wz))));
    st.touched = true;
    return true;
  }

  const pointers = new Map(); let drag = null, pinch = null;
  canvas.addEventListener("pointerdown", (e) => {
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ } pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false };
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), fov: st.fov }; drag = null; }
    st.touched = true; if (ui.hint) ui.hint.classList.add("gone");
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return; pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) { const [a, b] = [...pointers.values()]; st.fov = Math.min(70, Math.max(30, pinch.fov * pinch.d / Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)))); return; }
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
    if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 5) drag.moved = true;
    if (drag.moved) { const k = 0.0042 * st.fov / 62; st.yaw += dx * k; st.pitch = Math.max(-0.95, Math.min(0.9, st.pitch - dy * k)); }
  });
  const up = (e) => {
    if (drag && !drag.moved && pointers.size === 1 && st.ready) tap(e.clientX, e.clientY);
    pointers.delete(e.pointerId); if (pointers.size < 2) pinch = null; if (!pointers.size) drag = null;
  };
  canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", (e) => { pointers.delete(e.pointerId); drag = null; pinch = null; });
  canvas.addEventListener("wheel", (e) => { if (document.activeElement !== canvas && !e.ctrlKey) return; e.preventDefault(); st.fov = Math.min(70, Math.max(30, st.fov + e.deltaY * 0.03)); }, { passive: false });
  canvas.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase(), f = [Math.sin(st.yaw), -Math.cos(st.yaw)], step = 0.6; st.touched = true;
    if (k === "arrowleft" || k === "a") st.yaw -= 0.12; else if (k === "arrowright" || k === "d") st.yaw += 0.12;
    else if (k === "arrowup" || k === "w") { [st.tgtX, st.tgtZ] = walkable(st.camX + f[0] * step, st.camZ + f[1] * step); }
    else if (k === "arrowdown" || k === "s") { [st.tgtX, st.tgtZ] = walkable(st.camX - f[0] * step, st.camZ - f[1] * step); }
    else if (k === "+" || k === "=") st.fov = Math.max(30, st.fov - 4); else if (k === "-") st.fov = Math.min(70, st.fov + 4);
    else return;
    e.preventDefault();
  });
  const syncChips = () => {
    ui.tod.forEach((b) => b.setAttribute("aria-pressed", String(MODES[b.dataset.tod] === st.mode)));
    ui.wx.forEach((b) => b.setAttribute("aria-pressed", String(WEATHERS[b.dataset.wx] === st.weather)));
    if (ui.label && st.ready) ui.label.textContent = labelText();
  };
  syncChips();
  ui.tod.forEach((b) => b.addEventListener("click", () => { st.mode = MODES[b.dataset.tod]; syncChips(); if (st.ready) setLight(); }));
  ui.wx.forEach((b) => b.addEventListener("click", () => { st.weather = WEATHERS[b.dataset.wx]; if (st.weather === "STORM") st.nextFlash = 1.2; syncChips(); if (st.ready) setLight(); }));
  if (ui.sound) ui.sound.addEventListener("click", () => { const on = audio.toggle(); ui.sound.setAttribute("aria-pressed", String(!!on)); });
  if (ui.full) ui.full.addEventListener("click", () => { const el = host; if (document.fullscreenElement) document.exitFullscreen(); else if (el.requestFullscreen) el.requestFullscreen(); });

  /* ============================== run only while it's on screen ============================== */
  let building = null, destroyed = false;
  const start = () => { if (destroyed || st.running || !st.ready || document.hidden || !st.visible) return; st.running = true; st.last = 0; requestAnimationFrame(frame); };
  const stop = () => { st.running = false; };
  const setVisible = (v) => {
    if (destroyed || (v === st.visible && (building || !v))) return;
    st.visible = v;
    if (v && !building) building = build().then(() => { start(); opts.onReady?.(); }).catch((err) => { console.error(err); host.dataset.live = ""; host.classList.remove("live"); host.dispatchEvent(new Event("room3d:fail")); if (ui.label) ui.label.textContent = "Night · Clear"; });
    else if (v) start(); else stop();
  };
  const onScreen = () => { const r = host.getBoundingClientRect(); return r.bottom > -300 && r.top < innerHeight + 300 && r.width > 0; };
  st.io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: "300px" }); st.io.observe(host);
  let scrollQueued = false;
  const recheck = () => { if (scrollQueued) return; scrollQueued = true; requestAnimationFrame(() => { scrollQueued = false; setVisible(onScreen()); }); };
  const onVis = () => (document.hidden ? stop() : start());
  addEventListener("resize", recheck); document.addEventListener("visibilitychange", onVis);
  const recheckT = setTimeout(recheck, 300);
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); stop(); });

  return {
    say, goTo,
    get secretOpen() { return st.secretOpen; },
    closeSecret() { st.secretOpen = false; },
    closeDrawer() { st.drawer = -1; },
    setMode(m) { st.mode = m === "AUTO" ? modeNow() : m; syncChips(); if (st.ready) setLight(); },
    setWeather(w) { st.weather = w; if (w === "STORM") st.nextFlash = 1.2; syncChips(); if (st.ready) setLight(); },
    get mode() { return st.mode; }, get weather() { return st.weather; },
    toggleSound() { return audio.toggle(); },
    relabelDrawers(names) { opts.drawers = names; if (st.ready) setTexture("labels", TX.labels()); },
    destroy() {
      destroyed = true; stop(); st.io.disconnect(); clearTimeout(recheckT);
      removeEventListener("resize", recheck); document.removeEventListener("visibilitychange", onVis);
      audio.close();
      try { gl.getExtension("WEBGL_lose_context")?.loseContext(); } catch (e) { /* gone */ }
    },
  };
}
