"""Vegetation: closed woodland on the hills, cherry rows, pines and clipped shrubs.

Positions are ILLUSTRATIVE except the OSM-mapped trunks. Woodland = campus ground that is neither surfaced, built on,
lawn nor garden; aerial imagery shows practically all of it wooded. Evergreen (pine) stands were located on winter
aerial imagery. Cherry rows come from ground.json (photograph based, see build_ground.py).
Output: web/data/trees.bin.gz (planar: uint16 x, uint16 y in 2 cm steps from the south-west corner, uint8 height in
0.1 m, uint8 kind) and web/data/trees.json.
"""
from __future__ import annotations

import gzip

import numpy as np
import shapely
from scipy.ndimage import distance_transform_edt, gaussian_filter
from shapely.geometry import LineString, Polygon, shape

import plaza_layout
from build_ground import d as to_deg, stair_frame
from common import MODEL_DATA, RAW, WEB_DATA, read_json, read_osm, write_json
from terrain_mods import GATE_GROUND
from ground_raster import MX, MY, Window, building_polygons, fills_by_kind

KINDS = ["broadleaf", "pine", "cherry", "shrub"]
SPACING = 5.6                                                  # woodland trunk spacing (m)
SOFT = {"forest", "grass", "garden"}                           # everything else in ground.json is a hard surface
# evergreen stands seen on winter imagery: lon, lat, radius (m)
PINE_STANDS = [(127.0820, 37.2438, 95), (127.0817, 37.2397, 55), (127.0873, 37.2388, 150), (127.0840, 37.2362, 110),
               (127.0842, 37.2448, 120), (127.0813, 37.2447, 45), (127.0772, 37.2470, 30)]
SHRUB_ROADS = {"way/326869059": (6.7, 0, 180), "way/164635797": (8.3, 0, 330), "way/764171420": (6.1, 18, 255)}       # offset, from, to (m)


def main():
    rng = np.random.default_rng(1949)
    clip_d = read_json(WEB_DATA / "campus_details.json")["clip"]
    clip = shapely.union_all([Polygon(r) for r in clip_d["rings"]])
    w, s, e, n = clip_d["bbox"]
    W = Window(w, s, e, n, round((e - w) * MX), round((n - s) * MY))        # 1 m pixels
    fills = fills_by_kind()
    zero = np.zeros((W.h, W.w), np.float32)
    hard = W.mask([p for k, v in fills.items() if k not in SOFT for p in v])
    lawn = W.mask([p for k in ("grass", "garden") for p in fills.get(k, [])])
    built = W.mask(building_polygons())
    lawn = zero if lawn is None else lawn
    d_hard, d_built = distance_transform_edt(hard < 0.5), distance_transform_edt(built < 0.5)
    at = lambda grid, x, y: grid[np.clip(((n - y) / (n - s) * W.h).astype(int), 0, W.h - 1), np.clip(((x - w) / (e - w) * W.w).astype(int), 0, W.w - 1)]

    # ---- woodland on a jittered grid ----
    gx, gy = np.meshgrid(np.arange(w, e, SPACING / MX), np.arange(s, n, SPACING * 0.92 / MY))
    gx[1::2] += SPACING / 2 / MX
    x = (gx + rng.uniform(-0.42, 0.42, gx.shape) * SPACING / MX).ravel()
    y = (gy + rng.uniform(-0.42, 0.42, gx.shape) * SPACING / MY).ravel()
    ok = shapely.contains_xy(clip.buffer(-2 / MX), x, y) & (at(d_hard, x, y) > 3.4) & (at(d_built, x, y) > 5.5) & (at(lawn, x, y) < 0.5)
    # narrow verges between surfaces carry only scattered trees
    ok &= (at(d_hard, x, y) > 6.5) | (rng.random(x.size) < 0.45)
    x, y = x[ok], y[ok]
    stand = np.zeros(x.size)
    for lo, la, r in PINE_STANDS:
        d = np.hypot((x - lo) * MX, (y - la) * MY) / r
        stand = np.maximum(stand, np.clip(1.35 - d, 0, 1))
    patch = gaussian_filter(rng.standard_normal((W.h, W.w)), 22)
    patch /= patch.std()
    pine = rng.random(x.size) < np.clip(0.10 + 0.72 * stand + 0.10 * at(patch, x, y), 0.02, 0.88)
    wild = ~pine & (rng.random(x.size) < np.where(at(d_hard, x, y) < 14, 0.07, 0.025))    # wild cherries among the oaks
    from dem import load
    dtm, dsm = load(raw=True)
    canopy = np.clip(dsm.sample(x, y) - dtm.sample(x, y), 0, 14)
    edge = np.clip((np.minimum(at(d_hard, x, y), at(d_built, x, y)) - 3) / 14, 0, 1)
    h = (8.2 + 0.28 * canopy + 3.0 * edge) * rng.uniform(0.82, 1.2, x.size)
    kind = np.where(pine, 1, np.where(wild, 2, 0))
    h = np.where(wild, h * 0.97, h)
    trees = [np.column_stack([x, y, h, kind])]
    n_wood = x.size

    # ---- cherry rows ----
    cherries = read_json(WEB_DATA / "ground.json")["cherries"]
    c = np.array([[*q["p"], q["h"], 2] for q in cherries])
    # ---- OSM-mapped trees that are not cherries ----
    mapped = []
    for el in read_osm()["elements"]:
        if el["type"] == "node" and el.get("tags", {}).get("natural") == "tree" and clip.contains(shapely.Point(el["lon"], el["lat"])):
            mapped.append([el["lon"], el["lat"], 8.5 + (el["id"] % 17) / 8, 0])
    m = np.array(mapped).reshape(-1, 4)
    dist = lambda a, b: np.hypot((a[:, None, 0] - b[None, :, 0]) * MX, (a[:, None, 1] - b[None, :, 1]) * MY)
    if len(m):
        m = m[(dist(m, c).min(1) > 4) & (at(d_built, m[:, 0], m[:, 1]) > 2)]
    fixed = np.vstack([c, m])
    wood = trees[0]
    wood = wood[dist(wood, fixed).min(1) > 5.2]

    # ---- ornamental pines on the larger lawns, clipped shrubs along the main drives ----
    extra = []
    for p in fills.get("garden", []) + fills.get("grass", []):
        g = Polygon(p[0], p[1:])
        a = g.area * MX * MY
        if 260 < a < 6000:
            for _ in range(int(min(5, a // 420)) or 1):
                q = g.buffer(-3 / MX)
                if q.is_empty:
                    break
                bx = q.bounds
                for _ in range(12):
                    px, py = rng.uniform(bx[0], bx[2]), rng.uniform(bx[1], bx[3])
                    if q.contains(shapely.Point(px, py)):
                        extra.append([px, py, rng.uniform(4.2, 6.5), 1])
                        break
    roads = {f["properties"]["id"]: shape(f["geometry"]) for f in read_json(MODEL_DATA / "roads.geojson")["features"] if f["properties"]["in_campus"]}
    for oid, (off, a, b) in SHRUB_ROADS.items():
        ln = shapely.transform(roads[oid], lambda q: q * [MX, MY])
        for side in (off, -off):
            o = ln.offset_curve(side)
            for t in np.arange(a, min(b, o.length), 4.6 if off < 7 and oid == "way/764171420" else 2.3):
                q = o.interpolate(t)
                extra.append([(q.x + rng.normal(0, 0.15)) / MX, (q.y + rng.normal(0, 0.15)) / MY, rng.uniform(0.7, 1.25), 3])
    # tall metasequoias along the south side of the road to the car park and the Engineering building (street view, July 2026)
    lane = LineString([(127.07868, 37.24540), (127.07990, 37.24544)])
    extra += [[*lane.interpolate(t, normalized=True).coords[0], rng.uniform(12.5, 16.5), 1] for t in np.linspace(0, 1, 19)]
    # maples and pines on the bank below 전자정보대학관 (street view, July 2026)
    bank = [(127.08 + x / MX, 37.2424 + (-252.6 - 3.2 * (k % 2)) / MY) for k, x in enumerate(np.arange(262, 342, 5.2))]
    extra += [[*q, rng.uniform(4.8, 7.4), 1 if k % 4 == 3 else 0] for k, q in enumerate(bank)]
    specimens = [[*plaza_layout.lonlat(u, v), h, 1] for (u, v), h in zip(plaza_layout.LIBRARY_PINES, (6.2, 5.4, 6.0, 5.6, 6.3, 5.2))]
    for u, v in plaza_layout.SPREADING_PINES:            # broad domed crowns that reach the lawn
        specimens += [[*plaza_layout.lonlat(u + a, v + b), h, 3] for a, b, h in ((0, 0, 7.4), (-2.9, 1.4, 5.6), (2.8, 1.8, 5.8), (0.5, -3.0, 5.6))]
    ex = np.array(extra)
    k = shapely.contains_xy(clip, ex[:, 0], ex[:, 1]) & (at(d_built, ex[:, 0], ex[:, 1]) > 2.5) & (at(hard, ex[:, 0], ex[:, 1]) < 0.5)
    ex = ex[k & ((dist(ex, fixed).min(1) > 3.2) | (ex[:, 3] == 3))]

    paving = shapely.union_all([Polygon(GATE_GROUND).buffer(6 / MX)])            # no trees on the paving inside the main gate (user, photographs)
    c, m, ex, wood = (q[~shapely.contains_xy(paving, q[:, 0], q[:, 1])] for q in (c, m, ex, wood))
    court = to_deg(Polygon([stair_frame(-6, -9), stair_frame(20, -14), stair_frame(20, 14), stair_frame(-6, 9)]))
    c, m, ex, wood = (q[~shapely.contains_xy(court, q[:, 0], q[:, 1])] for q in (c, m, ex, wood))
    # stairs, the rock terrace and forecourt of 학생회관 and the west wing of 전자정보대학관 (not a mapped footprint) stay clear
    from terrain_mods import FLIGHTS, FORECOURT, ROCK_TERRACE
    flat = lambda pts: [(a * MX, b * MY) for a, b in pts]
    keep = [LineString(flat(f["c"])).buffer(max(f["w"]) / 2 + 1.2) for f in FLIGHTS.values()] + [Polygon(flat(FORECOURT["ring"])).buffer(1.0)]
    keep.append(LineString(flat([ROCK_TERRACE["a"], ROCK_TERRACE["b"]])).buffer(6))
    keep.append(shapely.box(*[v for a, b in ((240.5, -304.0), (268.0, -262.0)) for v in ((127.08 * MX + a), (37.2424 * MY + b))]))
    keep = shapely.union_all(keep)
    c, m, ex, wood = (q[~shapely.contains_xy(keep, q[:, 0] * MX, q[:, 1] * MY)] for q in (c, m, ex, wood))
    plaza = next(shape(f["geometry"]) for f in read_json(MODEL_DATA / "landcover.geojson")["features"] if f["properties"]["id"] == "way/1385685748")
    m[shapely.contains_xy(plaza.buffer(2 / MX), m[:, 0], m[:, 1]), 2] *= 0.46        # planter trees around the turf stay small
    T = np.vstack([c, m, ex, np.array(specimens), wood])
    q = lambda v, unit: np.clip(np.round(v / unit), 0, 65535).astype("<u2")
    raw = q((T[:, 0] - w) * MX, 0.02).tobytes() + q((T[:, 1] - s) * MY, 0.02).tobytes() \
        + np.clip(np.round(T[:, 2] * 10), 1, 255).astype(np.uint8).tobytes() + T[:, 3].astype(np.uint8).tobytes()
    (WEB_DATA / "trees.bin.gz").write_bytes(gzip.compress(raw, 9, mtime=0))
    counts = {k: int((T[:, 3] == i).sum()) for i, k in enumerate(KINDS)}
    write_json(WEB_DATA / "trees.json", {
        "count": len(T), "kinds": KINDS, "counts": counts, "planted_cherries": len(c), "origin": [w, s], "metres_per_degree": [MX, MY], "step_m": 0.02,
        "layout": "gzip; planar: uint16 x, uint16 y (x step_m, metres east/north of origin), uint8 height (0.1 m), uint8 kind; "
                  "the first planted_cherries entries are the cherry rows of ground.json",
        "status": "VISUAL APPROXIMATION - not surveyed tree positions. Cherry rows follow spring photographs (trunk positions estimated); "
                  "woodland extent follows the unbuilt campus ground; evergreen stands located on winter aerial imagery."})
    print("trees", len(T), counts, "woodland", n_wood, "bytes", (WEB_DATA / "trees.bin.gz").stat().st_size)


if __name__ == "__main__":
    main()
