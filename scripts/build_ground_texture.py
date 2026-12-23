"""Paints the campus ground once, offline, into image tiles that the viewer drapes over the terrain.

Replaces ~1,800 terrain-draped polygons (one stencil pass per surface kind and frame) with ordinary imagery, and adds
what flat polygons cannot show: worn asphalt, leaf litter, mown stripes, paving joints, stone on steep cuts, contact
shadow around buildings and trees, fallen petals under the cherries. Everything is generated from ground.json,
trees.json and the ground grid; no aerial imagery or photograph is used.

Output: web/data/ground/{level}/{x}_{y}.webp (512 px, y from the north) + web/data/ground/tiles.json
"""
from __future__ import annotations

import gzip
import hashlib
import math
import os
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

from common import MODEL_DATA, WEB_DATA, read_json, write_json
from ground_raster import MX, MY, Window, building_polygons, fills_by_kind

TILE, LEVELS = 512, 5                      # level 4 = 16 x 16 tiles
BLOCK = 2                                  # tiles per block side in one worker task
PADPX = 48
OUT = WEB_DATA / "ground"
AVENUE = "way/326869059"

# base colours (sRGB 0-255) judged from the campus photographs
COL = {
    "asphalt": (124, 122, 118), "parking": (134, 132, 127), "concrete": (178, 173, 163), "asphalt_red": (150, 92, 80),
    "sidewalk": (149, 101, 90), "kerb": (190, 187, 180), "paving": (186, 178, 164), "plaza": (199, 192, 178), "brick": (172, 116, 98),
    "path": (150, 126, 96), "gravel": (160, 148, 126), "steps": (178, 173, 163), "tread": (134, 130, 122),
    "terrace": (164, 161, 152), "sand": (201, 178, 139), "field": (110, 142, 68), "dirt": (205, 183, 144),
    "turf": (58, 126, 60), "turf2": (68, 141, 68), "court_surround": (86, 122, 102), "court_out": (74, 116, 90), "court_in": (74, 104, 140),
    "tennis_runoff": (96, 122, 100), "tennis_hard": (82, 104, 92), "court_bb": (176, 108, 72), "court_bbg": (78, 160, 122), "court_key": (184, 98, 80),
    "grass": (124, 140, 72), "garden": (132, 146, 70), "water": (70, 108, 116),
    "plaza_stone": (212, 206, 195), "plaza_band": (150, 141, 132), "lawn": (108, 142, 66), "bed": (92, 92, 58), "clay": (196, 160, 116), "clay_in": (205, 170, 126),
    "line_white": (228, 227, 220), "line_yellow": (214, 172, 62), "line_dark": (50, 50, 50),
}
NOISE = {"plaza_stone": .03, "plaza_band": .04, "lawn": .09, "bed": .16, "clay": .05, "clay_in": .05, "asphalt": .055, "parking": .045, "concrete": .04, "plaza": .03, "paving": .03, "brick": .04, "sidewalk": .04, "grass": .16, "garden": .13, "field": .24, "dirt": .09, "sand": .10, "path": .16,
         "gravel": .2, "turf": .025, "turf2": .025, "water": .05, "line_white": .04, "line_yellow": .04}
ORDER = ["forest", "grass", "garden", "field", "sand", "dirt", "terrace", "turf", "turf2", "brick", "plaza", "path", "gravel", "sidewalk", "paving",
         "kerb", "parking", "asphalt", "concrete", "asphalt_red", "steps", "plaza_stone", "plaza_band", "lawn", "bed", "clay", "clay_in", "court_surround", "court_out", "tennis_runoff", "court_in", "tennis_hard",
         "court_bb", "court_bbg", "court_key", "water", "tread", "line_dark", "line_yellow", "line_white"]
S = {}                                     # per-process state


def fbm(n, octaves, seed):
    """Periodic noise, zero mean, unit deviation."""
    r = np.random.default_rng(seed)
    out = np.zeros((n, n), np.float32)
    for sigma, amp in octaves:
        a = gaussian_filter(r.standard_normal((n, n)).astype(np.float32), sigma, mode="wrap")
        out += a / a.std() * amp
    return out / out.std()


def load_ground():
    meta = read_json(WEB_DATA / "terrain" / "dtm.json")
    d = np.frombuffer(gzip.decompress((WEB_DATA / "terrain" / "dtm.bin.gz").read_bytes()), "<i2").reshape(meta["rows"], meta["cols"]).astype(np.int64)
    d = d.copy()
    d[:, 0] = np.cumsum(d[:, 0])
    return meta, np.cumsum(d, axis=1) * meta["scale"] + meta["offset"]


def load_trees():
    t = read_json(WEB_DATA / "trees.json")
    b = gzip.decompress((WEB_DATA / "trees.bin.gz").read_bytes())
    n = t["count"]
    x, y = np.frombuffer(b, "<u2", n) * t["step_m"], np.frombuffer(b, "<u2", n, 2 * n) * t["step_m"]
    return x, y, np.frombuffer(b, np.uint8, n, 4 * n) / 10, np.frombuffer(b, np.uint8, n, 5 * n)


def init(rect):
    S["rect"] = rect
    S["fills"], S["buildings"] = fills_by_kind(), building_polygons()
    S["meta"], S["z"] = load_ground()
    S["trees"] = load_trees()
    S["fine"] = fbm(1024, [(0.7, 1.0), (2.2, .8), (6, .6)], 1)
    S["mid"] = fbm(811, [(5, .7), (16, 1.0), (45, .8)], 2)
    S["leaf"] = fbm(947, [(1.1, 1.0), (3.0, 1.0)], 3)
    S["big"] = fbm(256, [(3, 1.0), (8, 1.0)], 4)
    S["roads"] = {f["properties"]["id"]: f["geometry"]["coordinates"] for f in read_json(MODEL_DATA / "roads.geojson")["features"] if f["properties"]["in_campus"]
                  if f["geometry"]["type"] == "LineString"}


def discs(W, x, y, r):
    """Coverage of soft discs, for tree shade and petals (metres in, 1/4 resolution, upsampled)."""
    k = 4
    h, w = W.h // k + 1, W.w // k + 1
    g = np.zeros((h, w), np.float32)
    x0, y1 = (W.west - S["rect"][0]) * MX, (W.north - S["rect"][1]) * MY      # trees are in metres from the tile corner
    cx, cy = (x - x0) / W.mx / k, (y1 - y) / W.my / k
    rx, ry = r / W.mx / k, r / W.my / k
    sel = (cx > -rx) & (cx < w + rx) & (cy > -ry) & (cy < h + ry)
    for a, b, p, q in zip(cx[sel], cy[sel], rx[sel], ry[sel]):
        i0, i1, j0, j1 = max(0, int(b - q)), min(h, int(b + q) + 2), max(0, int(a - p)), min(w, int(a + p) + 2)
        if i0 >= i1 or j0 >= j1:
            continue
        yy, xx = np.ogrid[i0:i1, j0:j1]
        v = np.clip(1.25 - 1.25 * (((xx - a) / p) ** 2 + ((yy - b) / q) ** 2), 0, 1)
        np.maximum(g[i0:i1, j0:j1], v, out=g[i0:i1, j0:j1])
    return np.asarray(Image.fromarray(g).resize((w * k, h * k), Image.BILINEAR))[:W.h, :W.w]


def paint(task):
    bx, by = task
    w, s, e, n = S["rect"]
    N = TILE * 2 ** (LEVELS - 1)
    size = TILE * BLOCK
    px0, py0 = bx * size - PADPX, by * size - PADPX
    m = size + 2 * PADPX
    lon = lambda p: w + p / N * (e - w)
    lat = lambda p: n - p / N * (n - s)
    W = Window(lon(px0), lat(py0 + m), lon(px0 + m), lat(py0), m, m)
    ix, iy = np.arange(px0, px0 + m), np.arange(py0, py0 + m)
    tex = lambda name, zoom=1: (lambda a: a[np.ix_((iy // zoom) % a.shape[0], (ix // zoom) % a.shape[1])])(S[name])
    fine, mid, leaf = tex("fine"), tex("mid"), tex("leaf")
    big = map_coordinates(S["big"], np.meshgrid(iy / 64.0 % 256, ix / 64.0 % 256, indexing="ij"), order=1, mode="grid-wrap").astype(np.float32)
    # metres east / north, for paving patterns
    E, Nn = np.meshgrid((ix / N * (e - w)) * MX, ((n - s) - iy / N * (n - s)) * MY)

    # ground shape: relief shading and slope
    meta, z = S["meta"], S["z"]
    k = 8
    cx, cy = np.meshgrid(ix[::k], iy[::k])
    zz = map_coordinates(z, [(meta["north"] - lat(cy)) / meta["dlat"], (lon(cx) - meta["west"]) / meta["dlon"]], order=1, mode="nearest")
    gy, gx = np.gradient(gaussian_filter(zz, 1.0), k * W.my, k * W.mx)
    up = lambda a: np.asarray(Image.fromarray(a.astype(np.float32)).resize((a.shape[1] * k, a.shape[0] * k), Image.BILINEAR))[:m, :m]
    slope = up(np.hypot(gx, gy))
    shade = up(np.clip((1 + 0.42 * gx - 0.42 * -gy) / np.sqrt(1 + gx ** 2 + gy ** 2), 0.62, 1.22))    # soft light from the south-west

    tx, ty, th, tk = S["trees"]
    crown = np.choose(tk, [0.40, 0.30, 0.52, 0.7]) * th
    wood = tk < 2
    shadow = discs(W, tx, ty, crown)
    litter = gaussian_filter(discs(W, tx[wood], ty[wood], crown[wood] * 1.5), 6)

    # unsurfaced ground: rough grass that turns into leaf litter under the trees
    green = np.stack([116 + 9 * big, 130 + 7 * big, 72 + 3 * big], -1) * (1 + 0.10 * leaf + 0.06 * mid)[..., None]
    floor = np.stack([98 + 12 * mid, 85 + 8 * mid, 60 + 4 * mid], -1) * (1 + 0.20 * leaf + 0.05 * fine)[..., None]
    moss = np.clip(0.42 + 0.35 * big + 0.25 * mid, 0, 1)[..., None]
    floor = floor * (1 - moss) + np.array([78, 92, 50]) * (1 + 0.2 * leaf)[..., None] * moss
    a = np.clip(litter * 1.15 + 0.12 * mid, 0, 1)[..., None]
    img = green * (1 - a) + floor * a

    hard = np.zeros((m, m), np.float32)
    for kind in ORDER:
        if kind == "forest" or kind not in S["fills"]:
            continue
        cov = W.mask(S["fills"][kind], 3 if kind.startswith(("line", "kerb", "tread")) else 2)
        if cov is None:
            continue
        c = np.array(COL[kind], np.float32) * (1 + NOISE.get(kind, .05) * (0.7 * fine + 0.45 * mid))[..., None]
        if kind in ("asphalt", "parking"):
            crack = np.clip(1 - np.abs(tex("mid", 2) - 0.35) * 26, 0, 1) * (big > 0.1)
            c *= (1 - 0.11 * crack)[..., None]
            c *= np.where(np.abs(big - 1.2) < 0.16, 0.90, 1.0)[..., None]            # patched stretches
        elif kind in ("plaza", "plaza_stone", "paving", "concrete"):
            step = 1.2 if kind == "plaza" else 2.4 if kind == "plaza_stone" else 0.9 if kind == "paving" else 3.0
            joint = np.minimum(np.abs((E / step) % 1 - .5), np.abs((Nn / step) % 1 - .5))
            cell = np.sin(np.floor(E / step) * 12.9898 + np.floor(Nn / step) * 78.233) * 43758.5453
            c *= (1 - 0.13 * np.clip(1 - (0.5 - np.abs(0.5 - (joint))) / 0.10, 0, 1) + 0.05 * (cell - np.floor(cell) - .5))[..., None]
        elif kind in ("brick", "sidewalk"):
            band = ((np.floor(E / 0.4) + np.floor(Nn / 0.4)) % 2) * 0.09 - 0.045
            c *= (1 + band)[..., None]
        elif kind in ("grass", "garden", "lawn"):
            c *= (1 + 0.035 * np.sign(np.sin(E * 2 * math.pi / 5.0)) + 0.07 * leaf)[..., None]
        elif kind == "field":                                                        # worn natural pitch
            worn = np.clip(0.4 + 0.5 * mid + 0.3 * big, 0, 1)[..., None]
            c = c * (1 - worn) + np.array(COL["sand"]) * 0.96 * worn
        if kind.startswith("line"):
            cov = cov * np.clip(0.93 + 0.07 * fine, 0.6, 1)
        cov = cov[..., None]
        img = img * (1 - cov) + c * cov
        if kind not in ("grass", "garden", "lawn", "bed"):
            hard = np.maximum(hard, cov[..., 0])

    # broad pale rumble bands across the cherry avenue (photographs)
    pts = np.array(S["roads"][AVENUE])[:7] * [MX, MY]
    seg = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
    bands = []
    for t in np.arange(12, seg[-1] - 6, 5.2):
        i = np.searchsorted(seg, t) - 1
        u = (pts[i + 1] - pts[i]) / (seg[i + 1] - seg[i])
        p, v = pts[i] + u * (t - seg[i]), np.array([-u[1], u[0]])
        bands.append([[(q / [MX, MY]).tolist() for q in (p - v * 3 - u * .9, p + v * 3 - u * .9, p + v * 3 + u * .9, p - v * 3 + u * .9)]])
    cov = W.mask(bands, 2)
    if cov is not None:
        img += (cov * 34)[..., None]

    # stone facing on cuts steeper than ~40 degrees
    stone = np.clip((slope - 0.85) / 0.35, 0, 1) * (1 - hard)
    img = img * (1 - stone[..., None]) + np.array([146, 139, 126]) * (1 + 0.16 * mid + 0.12 * leaf)[..., None] * stone[..., None]

    # fallen petals
    ch = tk == 2
    if ch.any():
        petals = discs(W, tx[ch], ty[ch], crown[ch] * 1.25)
        speck = np.clip(petals * 1.25 - 0.45 + 0.42 * fine, 0, 1) * np.minimum(1, petals * 3) * 0.62
        img = img * (1 - speck[..., None]) + np.array([240, 214, 222]) * speck[..., None]

    # light: relief, tree shade, contact shadow of buildings
    b = W.mask(S["buildings"])
    light = shade * (1 - 0.34 * gaussian_filter(shadow, 4) * (0.9 + 0.12 * mid))
    if b is not None:
        light *= 1 - 0.38 * gaussian_filter(b, [2.0 / W.my, 2.0 / W.mx]) * (1 - b)
    img = np.clip(img * light[..., None], 0, 255).astype(np.uint8)[PADPX:-PADPX, PADPX:-PADPX]

    lv = LEVELS - 1
    for j in range(BLOCK):
        for i in range(BLOCK):
            save(img[j * TILE:(j + 1) * TILE, i * TILE:(i + 1) * TILE], lv, bx * BLOCK + i, by * BLOCK + j)
    small = np.asarray(Image.fromarray(img).resize((size // 2, size // 2), Image.BOX))
    return bx, by, small


def save(a, level, x, y):
    Image.fromarray(a).save(OUT / str(level) / f"{x}_{y}.webp", quality=72 if level == LEVELS - 1 else 78, method=4)


def main():
    clip = read_json(WEB_DATA / "campus_details.json")["clip"]
    w, s, e, n = clip["bbox"]
    rect = [round(w - 20 / MX, 7), round(s - 20 / MY, 7), round(e + 20 / MX, 7), round(n + 20 / MY, 7)]
    for lv in range(LEVELS):
        (OUT / str(lv)).mkdir(parents=True, exist_ok=True)
    # trees.json counts from the crop corner, the tiles from 20 m further out
    k = 2 ** (LEVELS - 1) // BLOCK
    half = TILE * BLOCK // 2
    top = np.zeros((k * half, k * half, 3), np.uint8)
    workers = max(1, min(6, (os.cpu_count() or 4) - 2))
    with ProcessPoolExecutor(workers, initializer=init_tiles, initargs=(rect, [w, s])) as ex:
        for bx, by, a in ex.map(paint, [(x, y) for y in range(k) for x in range(k)]):
            top[by * half:(by + 1) * half, bx * half:(bx + 1) * half] = a
    for lv in range(LEVELS - 2, -1, -1):
        for y in range(2 ** lv):
            for x in range(2 ** lv):
                save(top[y * TILE:(y + 1) * TILE, x * TILE:(x + 1) * TILE], lv, x, y)
        if lv:
            top = np.asarray(Image.fromarray(top).resize((top.shape[1] // 2, top.shape[0] // 2), Image.BOX))
    files = sorted(OUT.rglob("*.webp"))
    version = hashlib.sha256(b"".join(f.read_bytes() for f in files)).hexdigest()[:8]
    write_json(OUT / "tiles.json", {"rectangle_deg": rect, "tile_px": TILE, "levels": LEVELS, "version": version,
               "source": "painted from ground.json, trees.json and the ground grid (scripts/build_ground_texture.py); illustrative materials"})
    N = TILE * 2 ** (LEVELS - 1)
    print(f"ground tiles {len(files)}, {sum(f.stat().st_size for f in files) / 1e6:.1f} MB, finest pixel "
          f"{(e - w) * MX / N:.2f} x {(n - s) * MY / N:.2f} m, {workers} workers")


def init_tiles(rect, crop):
    init(rect)
    x, y, h, k = S["trees"]
    S["trees"] = (x + (crop[0] - rect[0]) * MX, y + (crop[1] - rect[1]) * MY, h, k)


if __name__ == "__main__":
    main()
