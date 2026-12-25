"""Paints the walker's clothes: the Kyung Hee varsity jacket (burgundy wool, white sleeves, striped ribs, KH patch, back print) and
plain black trousers, straight onto the surface laid out by tools/player_mesh.py.

python tools/player_jacket.py          (needs data/raw/jacket: layout.npz and the pictures of the real jacket, back.png and back_close.png)
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage as ni
from scipy.interpolate import RBFInterpolator

RAW = Path(__file__).resolve().parents[1] / "data" / "raw"
SRC, OUT, IN = RAW / "rocketbox/Player/src", RAW / "rocketbox/Player/Textures", RAW / "jacket"
S = 2048
WINE, WHITE, INK = np.array([122, 14, 40.]), np.array([226, 225, 221.]), np.array([29, 28, 28.])
smooth = lambda x, a, b: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))


def layout():
    """for every texel: position on the body (m), height in the collar, and whether anything uses it"""
    d = np.load(IN / "layout.npz")
    P, up, uv, V, L = d["P"], d["up"], d["uv"], d["V"], d["L"]
    pos, used = np.zeros((S, S, 4), np.float32), np.zeros((S, S), bool)
    for v, l in zip(V, L):
        q = np.column_stack([uv[l, 0] * S - .5, (1 - uv[l, 1]) * S - .5])
        x0, y0 = np.maximum(np.floor(q.min(0)).astype(int) - 1, 0)
        x1, y1 = np.minimum(np.ceil(q.max(0)).astype(int) + 2, S)
        X, Y = np.meshgrid(np.arange(x0, x1), np.arange(y0, y1))
        (ax, ay), (bx, by), (cx, cy) = q
        den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(den) < 1e-9:
            continue
        a = ((by - cy) * (X - cx) + (cx - bx) * (Y - cy)) / den
        b = ((cy - ay) * (X - cx) + (ax - cx) * (Y - cy)) / den
        c = 1 - a - b
        ins = (a > -.02) & (b > -.02) & (c > -.02)
        val = a[..., None] * np.r_[P[v[0]], up[v[0]]] + b[..., None] * np.r_[P[v[1]], up[v[1]]] + c[..., None] * np.r_[P[v[2]], up[v[2]]]
        pos[y0:y1, x0:x1][ins] = val[ins]
        used[y0:y1, x0:x1] |= ins
    near = ni.distance_transform_edt(~used, return_distances=False, return_indices=True)     # the gutters repeat the edge
    return pos[tuple(near)], used


def fill(img, hole, s):
    """what lies under a zip or a stripe, taken from around it"""
    w = (~hole).astype(float)
    k = ni.gaussian_filter(w, s) + 1e-4
    out = img.copy()
    for c in range(img.shape[2]):
        out[..., c] = np.where(hole, ni.gaussian_filter(img[..., c] * w, s) / k, img[..., c])
    return out


# ---------------------------------------------------------------- the print on the back, seen square on
# the same points in the close picture and in the straight one (enlarged crops: x3 from 130, 75 and x5 from 195, 130)
CLOSE = [(97, 165), (165, 285), (425, 57), (740, 92), (1197, 415), (1055, 490), (497, 888), (218, 375), (960, 545), (540, 362), (722, 420), (685, 1118), (240, 1000), (250, 880), (60, 1025), (772, 1255), (635, 440)]
FRONT = [(1310, 308), (1408, 403), (1548, 125), (1828, 90), (2298, 318), (2222, 402), (1805, 826), (1470, 455), (2135, 462), (1725, 367), (1888, 385), (2010, 980), (1615, 965), (1612, 872), (1497, 1035), (2123, 1075), (1822, 415)]


def back_print(scale=6):
    """RGBA of the print; also its place in the straight picture: left, top, right, bottom"""
    a = np.array(CLOSE, float) / 3 + [130, 75]
    b = (np.array(FRONT, float) - [1245, 0]) / 5 + [195, 130]
    box = (200, 138, 412, 352)
    w, h = (box[2] - box[0]) * scale, (box[3] - box[1]) * scale
    X, Y = np.meshgrid(box[0] + (np.arange(w) + .5) / scale, box[1] + (np.arange(h) + .5) / scale)
    f = RBFInterpolator(b, a, kernel="thin_plate_spline", smoothing=2.0)
    g = f(np.column_stack([X[::8, ::8].ravel(), Y[::8, ::8].ravel()])).reshape(*X[::8, ::8].shape, 2)
    g = np.stack([ni.zoom(g[..., k], (h / g.shape[0], w / g.shape[1]), order=1) for k in (0, 1)])
    im = np.asarray(Image.open(IN / "back_close.png").convert("RGB")).astype(float)
    c = np.stack([ni.map_coordinates(im[..., k], [g[1] - .5, g[0] - .5], order=3, mode="nearest") for k in range(3)], -1).clip(0, 255)
    green = c[..., 1]
    # letters are white, everything else gold thread
    white = ni.gaussian_filter((green > 175).astype(float), 4) > .12
    cloth = ni.gaussian_filter(np.where(green < 45, green, 14.), 25)
    aw, ag = smooth(green, 55, 120), smooth(green - cloth, 38, 105)
    alpha = np.where(white, aw, ag)
    gold = np.array([222, 176, 112.]) * (.72 + .5 * np.clip((green - 60) / 160, 0, 1))[..., None]
    col = np.where(white[..., None], np.clip(c * 1.02, 0, 238), gold)
    ids, _ = ni.label(alpha > .02)                                              # the sleeves at the edge of the picture
    rim = np.unique(np.r_[ids[:3].ravel(), ids[-3:].ravel(), ids[:, :3].ravel(), ids[:, -3:].ravel()])
    alpha[np.isin(ids, rim[rim > 0])] = 0
    return np.dstack([col, alpha * 255]), box


def patch(px=700):
    """the K and H on the chest: white block letters with a grey edge"""
    im = Image.new("L", (px, px))
    d = ImageDraw.Draw(im)
    u = px / 100

    def letters(grow):
        r = lambda x0, y0, x1, y1: d.rectangle([(x0 - grow) * u, (y0 - grow) * u, (x1 + grow) * u, (y1 + grow) * u], fill=255)

        def poly(*p):
            q = np.array(p, float)
            m = q.mean(0)
            q = m + (q - m) * (1 + grow / 12)
            d.polygon([tuple(v * u) for v in q], fill=255)
        for x, y in ((6, 6),):                                                  # K
            r(x, y, x + 20, y + 9); r(x, y + 36, x + 20, y + 45); r(x + 5, y, x + 15, y + 45)
            poly((x + 15, y + 27), (x + 32, y + 5), (x + 43, y + 5), (x + 22, y + 32))
            poly((x + 20, y + 20), (x + 29, y + 17), (x + 45, y + 40), (x + 33, y + 40))
            r(x + 27, y, x + 47, y + 8); r(x + 28, y + 37, x + 49, y + 45)
        for x, y in ((46, 48),):                                                # H
            for k in (0, 27):
                r(x + k, y, x + k + 20, y + 9); r(x + k, y + 36, x + k + 20, y + 45); r(x + k + 5, y, x + k + 15, y + 45)
            r(x + 10, y + 18, x + 37, y + 27)
    letters(1.6)
    outer = np.asarray(im).astype(float) / 255
    im.paste(0, (0, 0, px, px))
    letters(0)
    inner = np.asarray(im).astype(float) / 255
    col = np.array([150, 146, 146.]) * (1 - inner[..., None]) + np.array([238, 237, 233.]) * inner[..., None]
    a = np.dstack([col, outer * 255])
    return np.dstack([ni.gaussian_filter(a[..., k], 1.2) for k in range(4)])


def paw(px=300):
    """the mark on the sleeves"""
    im = Image.new("L", (px, px))
    d = ImageDraw.Draw(im)
    u = px / 100
    for x, y, a, b in ((50, 66, 25, 21), (20, 42, 10, 14), (40, 24, 10, 15), (62, 24, 10, 15), (81, 42, 10, 14)):
        d.ellipse([(x - a) * u, (y - b) * u, (x + a) * u, (y + b) * u], fill=255)
    a = ni.gaussian_filter(np.asarray(im).astype(float), 1.5)
    return np.dstack([np.full((px, px), WINE[k]) for k in range(3)] + [a])


def put(img, art, u, v, where, strength=1.0):
    """lay a picture on the cloth; u, v = 0..1 across and down the picture for every texel"""
    h, w = art.shape[:2]
    ins = where & (u > 0) & (u < 1) & (v > 0) & (v < 1)
    yy, xx = v[ins] * h - .5, u[ins] * w - .5
    c = np.stack([ni.map_coordinates(art[..., k], [yy, xx], order=1, mode="nearest") for k in range(4)], -1)
    a = c[:, 3:] / 255 * strength
    img[ins] = img[ins] * (1 - a) + c[:, :3] * a
    return ins


def main():
    pos, used = layout()
    x, y, z, up = np.moveaxis(pos, -1, 0)
    X, Y = np.meshgrid(np.arange(S), np.arange(S))
    old = np.asarray(Image.open(SRC / "m024_body_color.png").convert("RGB")).astype(float)
    nrm = np.asarray(Image.open(SRC / "m024_body_normal.png").convert("RGB")).astype(float)
    mid = (X > 660) & (X < 1390)
    back, front = mid & (Y < 945), mid & (Y >= 945) & (Y < 1682)
    collar = up > .02
    sleeve = ((X < 640) | (X > 1405)) & (Y > 880) & (Y < 1730) & (np.abs(x) > .15) & (z > 1.02)
    legs = (Y < 880) & ((X < 640) | (X > 1405))
    tee = front & (old.min(-1) > 120) & (np.abs(x) < .05) & (z > 1.408)          # the shirt in the open collar
    # the old piping, zips and stripes: gone from colour and relief
    lum = old.mean(-1)
    red = old[..., 0] - old[..., 1:].mean(-1)
    junk = ni.binary_dilation(((red < 42) & (back | front | sleeve)) | (legs & (lum > 95)), iterations=9)
    junk |= front & (np.abs(x) < .012)
    junk |= (Y > 890) & (Y < 985) & mid & (np.abs(z - 1.49) < .06)
    junk |= legs & (np.abs(X - np.where(X < 640, 294, 1762)) < 26)
    nrm = fill(nrm, junk, 16)
    shade = fill(lum[..., None], junk, 16)[..., 0]
    part = [back, front, sleeve & (X < 1000), sleeve & (X > 1000), legs & (X < 1000), legs & (X > 1000)]
    fold = np.ones((S, S))
    for m in part:                                                              # folds = the old cloth against its own average
        w = (m & used).astype(float)
        k = ni.gaussian_filter(w, 90) + 1e-3
        fold = np.where(m, shade / np.maximum(ni.gaussian_filter(shade * w, 90) / k, 1), fold)
    fold = np.clip(ni.gaussian_filter(fold, 1.0), .55, 1.5)
    rng = np.random.default_rng(3)
    wool = ni.gaussian_filter(rng.normal(0, 1, (S, S)), 1.1)
    wool = 1 + .035 * wool / wool.std()
    img = old.copy()
    lay = lambda m, col, f=1.0, g=1.0: img.__setitem__(m, (col * ((1 + (fold - 1) * f) * (1 + (wool - 1) * g))[..., None])[m])
    trunk = (back | front) & ~tee
    lay(trunk, WINE, .75)
    lay(sleeve, WHITE, .42, .25)
    lay(legs, INK, .9, .8)

    # ribbed bands: wine with two pairs of white lines
    def rib(m, t, across):
        lines = [(.20, .34), (.44, .58)] if False else [(.16, .30), (.42, .56)]
        a = sum(smooth(t, p - .025, p + .025) * (1 - smooth(t, q - .025, q + .025)) for p, q in lines)
        c = WINE * (1 - a[..., None]) + WHITE * a[..., None]
        c = c * (.86 + .14 * np.cos(across * 2 * np.pi / 6.0))[..., None]
        img[m] = c[m]
    hem = trunk & (z < .997)
    rib(hem, (z - .938) / (.997 - .938), X)
    rib(collar, 1.02 - up * .92, X + Y)
    axis = np.array([.378, -.106, -.382])                                       # shoulder to wrist
    a0 = np.array([.21, .025, 1.428])
    run = ((np.abs(x) - a0[0]) * axis[0] + (y - a0[1]) * axis[1] + (z - a0[2]) * axis[2]) / (axis @ axis)
    end = np.percentile(run[sleeve & used], 99.7)
    cuff = sleeve & (run > end - .135)
    rib(cuff, (end - run) / .135, X)
    for m, t in ((trunk, z - .997), (sleeve, end - .135 - run)):                # the seam above a band
        s = np.exp(-(t / (.0035 if m is trunk else .008)) ** 2) * .35
        img[m] *= (1 - s)[..., None][m]
    arm = ni.distance_transform_edt(~sleeve)                                    # and round the armholes
    img[trunk] *= (1 - .4 * np.exp(-(arm / 7) ** 2))[..., None][trunk]

    # front: button band, snaps, pockets, patch
    f = front & ~tee & (z < 1.405)
    img[f] *= (1 - .45 * np.exp(-((x - .016) / .0016) ** 2) - .25 * np.exp(-((x + .016) / .0016) ** 2) * (z > .997))[..., None][f]
    for zz in (1.375, 1.30, 1.225, 1.15, 1.075, 1.01, .968):
        r = np.hypot(x, z - zz)
        k = f & (r < .0085)
        img[k] = (np.array([236, 235, 231.]) * (1 - .22 * smooth(r, .004, .0078))[..., None])[k]
        k = f & (r >= .0085) & (r < .0115)
        img[k] *= .72
    for s in (-1, 1):
        top, bot = np.array([.098, 1.185]), np.array([.128, 1.065])
        d = (bot - top) / np.linalg.norm(bot - top)
        q0, q1 = s * x - top[0], z - top[1]
        t, n = q0 * d[0] + q1 * d[1], q0 * d[1] - q1 * d[0]
        k = f & (t > 0) & (t < np.linalg.norm(bot - top)) & (np.abs(n) < .0085)
        img[k] = np.where((np.abs(n) < .0015)[..., None], WINE * .45, WHITE * .98)[k]
    put(img, patch(), (x - .045) / .088, (1.375 - z) / .088, f)
    # back print: the straight picture is the ruler (the body is 262 px = 0.40 m wide there)
    art, box = back_print()
    mm = .00139
    cx, cz = 308, 1.4475
    put(img, art, (-x / mm + cx - box[0]) / (box[2] - box[0]), ((cz - z) / mm + 148 - box[1]) / (box[3] - box[1]), back & (z > 1.0))
    for s, m in ((-1, sleeve & (x < 0)), (1, sleeve & (x > 0))):                # sleeves: the mark on the outside of the upper arm
        put(img, paw(), .5 + (y - .012) * s / .062, .5 + (run - .30) * .55 / .062, m & (z > 1.18) & outside(pos, s))
    # the shirt and the skin of the hands
    img[tee] = np.array([228, 228, 226.]) * np.clip(lum[tee] / 205, .75, 1.06)[:, None]
    hand = (Y > 1690) & ((X < 520) | (X > 1540)) & (red > 40)
    face = np.asarray(Image.open(RAW / "rocketbox/Business_Male_02/Textures/m008_head_color.png").convert("RGB")).astype(float)
    skin = (face[..., 0] > 150) & (face[..., 0] - face[..., 2] > 25)
    img[hand] = img[hand] * (np.median(face[skin], 0) / np.median(img[hand & (lum > 110)], 0))     # one skin
    OUT.mkdir(parents=True, exist_ok=True)
    img = np.where(used[..., None], img, img[tuple(ni.distance_transform_edt(~used, return_distances=False, return_indices=True))])
    Image.fromarray(img.clip(0, 255).astype("uint8")).save(OUT / "player_body_color.png")
    Image.fromarray(nrm.clip(0, 255).astype("uint8")).save(OUT / "player_body_normal.png")
    for a, b in (("head_color", "head_color"), ("head_normal", "head_normal"), ("opacity_color", "opacity_color")):
        Image.open(RAW / f"rocketbox/Business_Male_02/Textures/m008_{a}.png").save(OUT / f"player_{b}.png")
    print("jacket painted")


def outside(pos, side):
    """the half of a sleeve that faces away from the body"""
    x, z = np.abs(pos[..., 0]), pos[..., 2]
    line = 1.428 - (x - .21) * 1.01                                             # centre line of the arm
    del side
    return z > line - .012


if __name__ == "__main__":
    main()
