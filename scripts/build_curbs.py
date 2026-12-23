"""Granite kerbs, raised footpaths and edging stones, from the outlines in web/data/ground.json.

Along every road and car park runs a kerb with a 15 cm upstand; the paving behind it is a level slab at the height of the
kerb. The kerb goes down to the road at crossings and where a path meets the road. Where the ground falls away behind a
footpath, the slab stays level and its back edge becomes a deeper kerb; where paving stands higher than the road, the kerb
takes up the difference. A thin edging stone separates paving from lawns and beds. Heights and sizes are estimated.

Output web/data/curbs.bin.gz: JSON header (length first), then int16 arrays, cut into the tiles of the painted ground
(web/data/ground), so the slabs show the same picture as the ground below them. web/js/curbs.js draws it.
"""
from __future__ import annotations

import gzip
import json
import math
import struct
from collections import defaultdict

import numpy as np
import shapely
from shapely.geometry import LineString, MultiLineString, Point, Polygon, box, shape
from shapely.ops import linemerge, unary_union

import dem
from common import MODEL_DATA, WEB_DATA, read_json

LON_C, LAT_C = 127.08, 37.2424
MX, MY = 111_320.0 * math.cos(math.radians(LAT_C)), 110_950.0
UP, LOW, WIDTH = 0.15, 0.02, 0.18          # upstand, dropped upstand, kerb width (m)
EDGE_UP, EDGE_WIDTH = 0.05, 0.11           # edging stone
SLAB, FADE = 2.7, 5.0                      # level slab behind the kerb, then it runs out into wide plazas (m)
CELL = 2.5

ROAD = ("asphalt", "asphalt_red", "parking", "line_yellow", "line_white")
WALK = ("sidewalk", "kerb", "paving", "plaza", "brick", "plaza_stone", "plaza_band")
SPORT = ("turf", "turf2", "court_surround", "court_out", "court_in", "court_bb", "court_bbg", "court_key", "tennis_runoff", "tennis_hard", "clay", "clay_in", "field", "terrace", "sand", "water", "steps", "tread")

met = lambda c: np.column_stack([(np.asarray(c, float)[:, 0] - LON_C) * MX, (np.asarray(c, float)[:, 1] - LAT_C) * MY])
GROUND, _ = dem.load()
z_at = lambda p: np.asarray(GROUND.sample(p[:, 0] / MX + LON_C, p[:, 1] / MY + LAT_C), float)


def polygons(g):
    return [q for q in getattr(g, "geoms", [g]) if q.geom_type == "Polygon" and q.area > 0.05]


def lines(g):
    if g.is_empty:
        return []
    g = linemerge([q for q in getattr(g, "geoms", [g]) if q.geom_type == "LineString"])
    return [q for q in getattr(g, "geoms", [g]) if q.length > 1.0]


def solid(parts, close=0.12):
    """union without hairline gaps and specks"""
    g = unary_union([p.buffer(close, join_style=2) for p in parts]).buffer(-close, join_style=2)
    return unary_union([Polygon(p.exterior, [r for r in p.interiors if Polygon(r).area > 1.5]) for p in polygons(g)])


def dense(line, step):
    p = shapely.get_coordinates(shapely.segmentize(line, step))
    return p[np.r_[True, np.hypot(*np.diff(p, axis=0).T) > 0.02]]


class Kerb:
    """the kerb lines with the height of their top edge, and the level of a slab behind them"""

    def __init__(self, road, walk, drop, keep_out):
        shapely.prepare(walk)
        shapely.prepare(drop)
        self.runs, A, B, za, zb = [], [], [], [], []
        ring = MultiLineString([r for p in polygons(road.buffer(WIDTH / 2, join_style=2)) for r in (shapely.orient_polygons(p).exterior, *shapely.orient_polygons(p).interiors)])
        for ln in lines(ring.difference(keep_out)):
            p = dense(ln.simplify(0.04), 1.6)
            if len(p) < 2:
                continue
            d = np.gradient(p, axis=0)
            d /= np.maximum(np.hypot(*d.T), 1e-6)[:, None]
            out = np.column_stack([d[:, 1], -d[:, 0]])                          # the road lies on the left
            z = z_at(p)
            paved = shapely.contains_xy(walk, *(p + out * 0.6).T)
            rise = np.clip(z_at(p + out * 1.1) - z, 0, 0.75) * paved            # paving above the road
            f = np.clip((shapely.distance(shapely.points(p), drop) - 0.35) / 1.3, 0, 1)
            f = f * f * (3 - 2 * f)
            h = LOW + (np.maximum(UP, rise + 0.03) - LOW) * f
            if len(h) > 4:
                h = np.minimum(h, np.convolve(np.pad(h, 1, "edge"), [.25, .5, .25], "valid") + 0.02)
            top = z + h
            self.runs.append((p, top))
            A.append(p[:-1]); B.append(p[1:]); za.append(top[:-1]); zb.append(top[1:])
        self.A, self.B, self.za, self.zb = map(np.concatenate, (A, B, za, zb))
        self.tree = shapely.STRtree(shapely.linestrings(np.stack([self.A, self.B], 1)))

    def level(self, p):
        """(top of the slab at p, distance to the kerb)"""
        i, k = self.tree.query_nearest(shapely.points(p), all_matches=False)
        order = np.argsort(i)
        k = k[order]
        a, b = self.A[k], self.B[k]
        t = np.clip(((p - a) * (b - a)).sum(1) / np.maximum(((b - a) ** 2).sum(1), 1e-9), 0, 1)
        d = np.hypot(*(p - a - (b - a) * t[:, None]).T)
        kerb, own = self.za[k] * (1 - t) + self.zb[k] * t, z_at(p)
        hold = np.maximum(kerb, own - 9)
        hold = np.where(own - hold > -0.9, hold, own + 0.9)                       # a back edge is never deeper than 0.9 m
        away = np.clip((d - SLAB) / (FADE - SLAB), 0, 1)
        away = away * away * (3 - 2 * away)
        return np.maximum(hold * (1 - away) + (own - 0.05) * away, np.where(away < 1, own + 0.03 - 0.08 * away, own - 0.05)), d


def mesh(area, kerb):
    """triangles of the slabs, cut on a grid so they follow the ground"""
    x0, y0, x1, y1 = area.bounds
    parts = polygons(area)
    tree = shapely.STRtree(parts)
    xs, ys = np.meshgrid(np.arange(math.floor(x0 / CELL), math.ceil(x1 / CELL)), np.arange(math.floor(y0 / CELL), math.ceil(y1 / CELL)))
    cells = shapely.box(xs.ravel() * CELL, ys.ravel() * CELL, (xs.ravel() + 1) * CELL, (ys.ravel() + 1) * CELL)
    i, k = tree.query(cells, predicate="intersects")[:2]
    cut = shapely.intersection(cells[i], np.array(parts, dtype=object)[k])
    tri = shapely.get_parts(shapely.constrained_delaunay_triangles(cut[shapely.area(cut) > 0.004]))
    tri = shapely.orient_polygons(tri[shapely.area(tri) > 0.001])
    return shapely.get_coordinates(tri).reshape(-1, 4, 2)[:, :3]


def main():
    ground = read_json(WEB_DATA / "ground.json")
    by = defaultdict(list)
    crossing = []
    for f in ground["fills"]:
        g = Polygon(met(f["c"][0]), [met(r) for r in f["c"][1:]]).buffer(0)
        by[f["k"]].append(g)
        if f["k"] == "line_white" and f.get("src") == "crossing":
            crossing.append(g)
    pick = lambda kinds: [g for k in kinds for g in by[k]]
    road, walk, sport = solid(pick(ROAD)), solid(pick(WALK), 0.13), unary_union(pick(SPORT))
    built = unary_union([shape(f["geometry"]) for f in read_json(WEB_DATA / "buildings_campus.geojson")["features"]
                         if f["properties"]["id"] != "way/473963422"])          # the road runs on under the open main gate
    built = shapely.transform(built, met)
    clip = Polygon(met(read_json(WEB_DATA / "campus_details.json")["clip"]["rings"][0]))
    portals = []
    for o in ground["objects"]:
        if o["k"] in ("parking_ramp", "stadium_ramp"):
            x, y = met([o["p"]])[0]
            portals.append(LineString([(x - o["axis"][0] * 1.5, y - o["axis"][1] * 1.5), (x + o["axis"][0] * o["length"], y + o["axis"][1] * o["length"])]).buffer(o["half"] + 1.2, cap_style=2))
        elif o["k"] == "stair":
            portals.append(LineString(met(o["c"])).buffer(o.get("w", 4) / 2 + 0.6))
        elif o["k"] == "stair_court":
            x, y = met([o["p"]])[0]
            portals.append(LineString([(x + o["axis"][0] * q, y + o["axis"][1] * q) for q in (-2.1, o["length"] + 0.6)]).buffer(8.6, cap_style=2))
    keep_out = unary_union([built.buffer(0.35), sport.buffer(0.35), *portals, clip.exterior.buffer(0.6)])
    # places where people cross or enter the road
    ways = [LineString(met(f["geometry"]["coordinates"])) for f in read_json(MODEL_DATA / "roads.geojson")["features"]
            if f["geometry"]["type"] == "LineString" and f["properties"]["highway"] in ("footway", "pedestrian", "path", "steps", "cycleway")]
    into = [w.intersection(road.buffer(0.7)).buffer(1.2) for w in ways if w.intersects(road)]
    drop = unary_union([c.buffer(0.35) for c in crossing] + into)

    kerb = Kerb(road, walk, drop, keep_out)
    inner = road.buffer(WIDTH * 0.75, join_style=2)
    slab = unary_union(polygons(walk.difference(inner).difference(keep_out).intersection(MultiLineString([LineString(p) for p, _ in kerb.runs]).buffer(FADE))))
    slab = unary_union([p for p in polygons(slab) if p.area > 1])
    T = mesh(slab, kerb)
    flat = T.reshape(-1, 2)
    zt, _ = kerb.level(flat)
    # edging: where paving ends at a lawn, a bed or open ground
    shapely.prepare(slab)
    rim = MultiLineString([r for p in polygons(solid([walk, road], 0.1)) for r in (shapely.orient_polygons(p).exterior, *shapely.orient_polygons(p).interiors)])
    aprons = unary_union(pick(("concrete", "path", "gravel", "dirt")))
    rim = rim.difference(unary_union([road.buffer(0.5), keep_out, aprons.buffer(0.3), unary_union([w.buffer(1.3) for w in ways if not w.is_empty]).intersection(aprons.buffer(2))]))
    edging = []
    for ln in lines(rim):
        p = dense(ln.simplify(0.04), 2.4)
        if len(p) < 2:
            continue
        d = np.gradient(p, axis=0)
        d /= np.maximum(np.hypot(*d.T), 1e-6)[:, None]
        inside = p + np.column_stack([-d[:, 1], d[:, 0]]) * 0.12
        on = shapely.contains_xy(slab, *inside.T)
        z, _ = kerb.level(p)
        edging.append((p, np.where(on, np.maximum(z, z_at(p)), z_at(p)) + EDGE_UP))

    # ---- write, tile by tile ----
    tiles = read_json(WEB_DATA / "ground" / "tiles.json")
    n = 2 ** (tiles["levels"] - 1)
    (w, s), (e, nn) = met([tiles["rectangle_deg"][:2]])[0], met([tiles["rectangle_deg"][2:]])[0]
    tw, th = (e - w) / n, (nn - s) / n
    out = defaultdict(lambda: {"tri": [], "z": [], "lines": []})
    c = T.mean(1)
    keys = np.floor((c[:, 0] - w) / tw).astype(int) * n + np.floor((nn - c[:, 1]) / th).astype(int)
    for key in np.unique(keys):
        m = keys == key
        out[key]["tri"], out[key]["z"] = T[m].reshape(-1, 2), zt.reshape(-1, 3)[m].ravel()
    total = [0.0, 0.0]
    for kind, runs in ((0, kerb.runs), (1, edging)):
        for p, top in runs:
            total[kind] += np.hypot(*np.diff(p, axis=0).T).sum()
            down = top - np.minimum.reduce([z_at(p + q) for q in ([0, 0], [.4, 0], [-.4, 0], [0, .4], [0, -.4])]) + 0.12
            mid = (p[:-1] + p[1:]) / 2
            key = np.floor((mid[:, 0] - w) / tw).astype(int) * n + np.floor((nn - mid[:, 1]) / th).astype(int)
            a = 0
            for b in [*(np.flatnonzero(np.diff(key)) + 1), len(key)]:               # a run changes tile between segments
                out[key[a]]["lines"].append((kind, np.column_stack([p, top, down])[a:b + 1]))
                a = b
    head, body = [], []
    for key in sorted(out):
        t, x, y = out[key], int(key) // n, int(key) % n
        ox, oy = w + x * tw, nn - (y + 1) * th
        zs = [t["z"]] if len(t["z"]) else []
        z0 = math.floor(min(np.min(v) for v in zs + [ln[1][:, 2] for ln in t["lines"]]))
        rec = {"t": [x, y], "z": z0, "v": 0, "i": 0, "l": []}
        if len(t["tri"]):
            q = np.round(np.column_stack([(t["tri"] - [ox, oy]) * 100, (t["z"] - z0) * 100])).astype(int)
            u, inv = np.unique(q, axis=0, return_inverse=True)
            idx = inv.reshape(-1, 3)
            idx = idx[(idx[:, 0] != idx[:, 1]) & (idx[:, 1] != idx[:, 2]) & (idx[:, 0] != idx[:, 2])]
            rec["v"], rec["i"] = len(u), idx.size
            body += [np.diff(u, axis=0, prepend=0).T.ravel(), np.diff(idx.ravel(), prepend=0)]
        for kind, ln in t["lines"]:
            q = np.round(np.column_stack([(ln[:, :2] - [ox, oy]) * 100, (ln[:, 2] - z0) * 100, ln[:, 3] * 100])).astype(int)
            rec["l"].append(len(q) * 2 + kind)
            body.append(np.diff(q, axis=0, prepend=0).T.ravel())
        head.append(rec)
    data = np.concatenate(body)
    assert np.abs(data).max() < 32767, np.abs(data).max()
    h = json.dumps({"origin": [LON_C, LAT_C], "m_per_deg": [round(MX, 3), MY], "corner": [round(float(w), 3), round(float(nn), 3)], "tile_m": [round(float(tw), 5), round(float(th), 5)],
                    "width": [WIDTH, EDGE_WIDTH], "tiles": head}, separators=(",", ":")).encode()
    h += b" " * (-len(h) % 4)
    blob = gzip.compress(struct.pack("<I", len(h)) + h + data.astype("<i2").tobytes(), 9, mtime=0)
    (WEB_DATA / "curbs.bin.gz").write_bytes(blob)
    lift = zt - z_at(flat)
    print(f"kerbs {total[0] / 1e3:.1f} km, edging {total[1] / 1e3:.1f} km, slabs {slab.area:.0f} m2 in {len(T)} triangles, {len(head)} tiles, {len(blob) / 1e3:.0f} kB; "
          f"slab above ground (cm) 5/50/95 %: {np.round(np.percentile(lift, [5, 50, 95]) * 100, 0)}, dropped places {len(polygons(drop))}")


if __name__ == "__main__":
    main()
