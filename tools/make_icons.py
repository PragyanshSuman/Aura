"""Builds Aura's emblem (SVG) and every app icon from the source artwork in assets/brand.

The emblem is traced from the gold-on-black app icon art, made exactly symmetrical, and saved
as a vector. All PNG icons are drawn from that vector at high resolution and scaled down, so
they stay crisp at every size.

    python tools/make_icons.py
"""
import os
import cv2
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "assets", "brand", "Golden Book Arc Icon.png")
OUT = os.path.join(ROOT, "assets", "img")
UP = 4                                   # trace at 4x the source resolution
CROP = (330, 320, 920, 920)              # x0, y0, x1, y1 around the emblem
INK = "#0d0a08"
GOLD = [(0.0, (240, 213, 158)), (0.5, (221, 182, 115)), (1.0, (192, 146, 78))]  # pale, gold, deep (RGB)


def trace():
    img = cv2.imread(SRC)
    x0, y0, x1, y1 = CROP
    lum = img[y0:y1, x0:x1].max(axis=2).astype(np.float32)
    big = cv2.resize(lum, None, fx=UP, fy=UP, interpolation=cv2.INTER_CUBIC)
    big = cv2.GaussianBlur(big, (0, 0), UP * 0.6)
    mask = (big > 115).astype(np.uint8) * 255
    # Exactly symmetrical: mirror the left half about the spine.
    ys, xs = np.nonzero(mask)
    cx = int(round((xs.min() + xs.max()) / 2))
    left = mask[:, :cx]
    mask = np.concatenate([left, left[:, ::-1]], axis=1)
    # Tidy specks.
    n, lab, st, _ = cv2.connectedComponentsWithStats(mask, 8)
    for i in range(1, n):
        if st[i][4] < 400:
            mask[lab == i] = 0
    ys, xs = np.nonzero(mask)
    box = (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)
    contours, hier = cv2.findContours(mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    polys = [cv2.approxPolyDP(c, 1.6, True)[:, 0, :].astype(np.float64) for c in contours if len(c) > 8]
    return polys, box


def normalise(polys, box, size=1000.0):
    """Fit the emblem in a size x size square, centred."""
    bx0, by0, bx1, by1 = box
    w, h = bx1 - bx0, by1 - by0
    s = size / max(w, h)
    ox, oy = (size - w * s) / 2, (size - h * s) / 2
    return [np.column_stack(((p[:, 0] - bx0) * s + ox, (p[:, 1] - by0) * s + oy)) for p in polys]


def svg_path(polys):
    return " ".join("M" + " L".join(f"{x:.1f} {y:.1f}" for x, y in p) + "Z" for p in polys)


def gradient_defs(gid):
    stops = "".join(f'<stop offset="{o}" stop-color="#{r:02x}{g:02x}{b:02x}"/>' for o, (r, g, b) in GOLD)
    return f'<linearGradient id="{gid}" x1="0.15" y1="0" x2="0.85" y2="1">{stops}</linearGradient>'


def emblem_svg(polys, pad=0.0, bg=None, radius=0.0, border=False):
    """A square SVG: optional rounded background, the emblem scaled into (1 - 2*pad)."""
    size = 1000
    inner = size * (1 - 2 * pad)
    tf = f'translate({size * pad:.1f} {size * pad:.1f}) scale({inner / size:.4f})'
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}">', f"<defs>{gradient_defs('g')}</defs>"]
    if bg:
        parts.append(f'<rect width="{size}" height="{size}" rx="{size * radius:.0f}" fill="{bg}"/>')
    if border:
        parts.append(f'<rect x="34" y="34" width="{size - 68}" height="{size - 68}" rx="{max(size * radius - 34, 0):.0f}" fill="none" stroke="url(#g)" stroke-width="10" opacity=".85"/>')
    parts.append(f'<path transform="{tf}" fill="url(#g)" fill-rule="evenodd" d="{svg_path(polys)}"/>')
    parts.append("</svg>")
    return "".join(parts)


def render(polys, px, pad=0.0, bg=None, radius=0.0, border=False, ss=4):
    """Rasterise like the SVG, supersampled, as RGBA."""
    S = px * ss
    canvas = np.zeros((S, S, 4), np.float32)
    k = S / 1000.0

    def fill_mask(draw):
        m = np.zeros((S, S), np.uint8); draw(m); return m.astype(np.float32) / 255

    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32) / S
    t = np.clip((xx * 0.7 + yy * 1.0 - 0.105) / 1.4, 0, 1)  # along the gradient direction
    grad = np.zeros((S, S, 3), np.float32)
    for (o0, c0), (o1, c1) in zip(GOLD, GOLD[1:]):
        seg = (t >= o0) & (t <= o1)
        f = ((t - o0) / (o1 - o0))[..., None]
        grad = np.where(seg[..., None], np.array(c0, np.float32) * (1 - f) + np.array(c1, np.float32) * f, grad)

    def over(rgb, a):
        a = a[..., None]
        canvas[..., :3] = rgb * a + canvas[..., :3] * (1 - a)
        canvas[..., 3:] = a + canvas[..., 3:] * (1 - a)

    def rounded(m, inset, r, thick=-1):
        x0 = y0 = int(inset * k); x1 = y1 = S - 1 - int(inset * k); r = int(r * k)
        if r <= 0:
            cv2.rectangle(m, (x0, y0), (x1, y1), 255, thick); return
        if thick < 0:
            cv2.rectangle(m, (x0 + r, y0), (x1 - r, y1), 255, -1); cv2.rectangle(m, (x0, y0 + r), (x1, y1 - r), 255, -1)
            for cx, cy in ((x0 + r, y0 + r), (x1 - r, y0 + r), (x0 + r, y1 - r), (x1 - r, y1 - r)):
                cv2.circle(m, (cx, cy), r, 255, -1, cv2.LINE_AA)
        else:
            outer = np.zeros_like(m); rounded(outer, inset - thick / k / 2, r / k + thick / k / 2)
            inner = np.zeros_like(m); rounded(inner, inset + thick / k / 2, max(r / k - thick / k / 2, 0))
            m[:] = np.maximum(m, outer - np.minimum(outer, inner))

    if bg:
        rgb = np.array([int(bg[i:i + 2], 16) for i in (1, 3, 5)], np.float32)
        over(np.broadcast_to(rgb, (S, S, 3)), fill_mask(lambda m: rounded(m, 0, 1000 * radius)))
    if border:
        over(grad, 0.85 * fill_mask(lambda m: rounded(m, 34, max(1000 * radius - 34, 0), thick=int(10 * k))))
    scale = (1 - 2 * pad) * k
    pts = [np.round((p * scale + 1000 * pad * k) * 8).astype(np.int32) for p in polys]
    m = np.zeros((S, S), np.uint8)
    cv2.fillPoly(m, pts, 255, cv2.LINE_AA, shift=3)
    over(grad, m.astype(np.float32) / 255)
    out = cv2.resize(canvas, (px, px), interpolation=cv2.INTER_AREA)
    out[..., :3] = np.where(out[..., 3:] > 1e-4, out[..., :3] / np.maximum(out[..., 3:], 1e-4), 0)  # un-premultiply
    rgba = np.clip(np.concatenate([out[..., 2::-1], out[..., 3:] * 255], axis=2), 0, 255).astype(np.uint8)
    return rgba


def save_png(path, rgba, alpha=True):
    cv2.imwrite(path, rgba if alpha else cv2.cvtColor(rgba, cv2.COLOR_BGRA2BGR), [cv2.IMWRITE_PNG_COMPRESSION, 9])


def main():
    polys, box = trace()
    polys = normalise(polys, box)
    os.makedirs(OUT, exist_ok=True)
    write = lambda name, text: open(os.path.join(OUT, name), "w", encoding="utf-8").write(text)
    write("emblem.svg", emblem_svg(polys))                                             # transparent, for the UI
    write("favicon.svg", emblem_svg(polys, pad=0.13, bg=INK, radius=0.22))           # browser tab
    for px in (192, 512):                                                             # installed app ("any")
        save_png(os.path.join(OUT, f"icon-{px}.png"), render(polys, px, pad=0.2, bg=INK, radius=0.22, border=True))
    save_png(os.path.join(OUT, "icon-maskable-512.png"), render(polys, 512, pad=0.27, bg=INK), alpha=False)  # Android masks
    save_png(os.path.join(OUT, "apple-touch-icon.png"), render(polys, 180, pad=0.2, bg=INK), alpha=False)     # iOS rounds it
    save_png(os.path.join(OUT, "favicon-32.png"), render(polys, 32, pad=0.1, bg=INK, radius=0.22))
    save_png(os.path.join(OUT, "emblem-512.png"), render(polys, 512))
    print("emblem traced from", len(polys), "shapes; icons written to", OUT)


if __name__ == "__main__":
    main()
