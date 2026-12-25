"""Corrected 2 m campus ground: cleaned FABDEM + graded roads, lots and building platforms.

Why: FABDEM's 30 m posts keep part of the building and canopy height on this campus (jumps of up to 18 m between
neighbouring posts beside 체육대학관 and 제2기숙사), and buildings used to stand on the LOWEST ground under their footprint,
so their uphill side disappeared into the hill (up to 19 m).

1. Hillside  : a smooth surface fitted to the FABDEM posts. Posts under or beside a building count almost nothing,
               posts under canopy less than open ones, and remaining outliers are down-weighted (IRLS).
2. Site work : one sparse least-squares problem for the whole campus. Roads are level across and at most MAX_GRADE
               along; parking lots, courts and plazas are near-level planes; every building gets a platform (at most
               MAX_RELIEF of fall across it); everything else follows the hillside and blends in.
The local grades of terrain_mods.py (stadium bowl, turf, stairs ...) are applied on top of this surface.

Output: data/raw/campus_ground.npz (pipeline). terrain_mods.write_surface() publishes the final grid for the viewer.
Every level is ESTIMATED: no surveyed campus elevation is openly available.
"""
from __future__ import annotations

import math
import time

import numpy as np
import scipy.sparse as sp
import shapely
from scipy.ndimage import map_coordinates
from scipy.sparse.linalg import splu
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

from common import RAW, read_json, read_osm

LAT_C, LON_C = 37.2424, 127.08
MX = 111_320.0 * math.cos(math.radians(LAT_C))
MY = 110_950.0
SMOOTH = 700.0                  # thin-plate stiffness of the hillside
STEP = 2.0                      # published grid (m)
PAD = 45.0                      # beyond the campus boundary (the viewer crops at 30 m)
MAX_GRADE = 0.12                # along campus roads
CUT_MARGIN, BANK = 3.0, 0.8     # level ground kept around a building (m); slope of the cut beyond it
MAX_RELIEF = 1.6                # fall left across one building platform
# stage centre (m from LON_C, LAT_C), bearing of the seats' axis (math degrees), half angle, first and last seat radius (aerial imagery)
STAGE, SEATS_AXIS, SEATS_HALF, SEATS_R0, SEATS_R1 = (287.0, -463.0), 242.0, 82.0, 16.5, 50.5
RIM_LEVEL = 87.0                # road behind the last row (m)
THEATRE, POND = "way/474531805", "way/326869038"   # 평화노천극장: seats cut into the hillside above the pond
CAVEA_RISE, STAGE_ABOVE_POND = 0.33, 1.4          # seat pitch and stage level estimated from the photographs
DRIVE = {"service", "tertiary", "secondary", "primary", "residential", "unclassified", "trunk"}
WIDTH = {"service": 6.5, "tertiary": 8.0, "secondary": 14.0, "primary": 20.0, "trunk": 24.0}
MAIN_ROAD, PEACE_HALL = "way/764171420", "way/585696506"
# Engineering side: the road in front of the annex lies above the turf, up the stand of 14 steps (user; aerial photograph in
# folder 05, 0.15 m a step estimated); the annex floor is level with the road, the 공과대학관 and its car park stand higher still
ENGINEERING_LEVEL, ANNEX_FLOOR, CAR_PARK_LEVEL = 71.75, 71.85, 74.35
# Levels read from the eye-level KHU panoramas (horizon line; the 22.5 m gate gives the scale) and tied to the open
# turf, where FABDEM and Copernicus agree (69.8 m). FABDEM misses this relief: street trees cover the road.
#   pano 5147: the gate stands ~6 m above the road ~110 m further south; pano 5148: ~10 m, ~225 m south (+-2 m)
#   the turf, tennis and basketball deck lies a little above the main road beside it (user), as in both height models
#   pano 5139 + photos: the road beside the Peace Hall (선승관) runs level over the hilltop
CONTROL = [
    (127.07845, 37.24733, 69.4), (127.07800, 37.24733, 69.4), (127.07890, 37.24733, 69.4), (127.07850, 37.24705, 69.4),
    (127.07805, 37.24690, 69.8), (127.07832, 37.24650, 69.8),
    (127.07852, 37.24630, 69.2), (127.07857, 37.24540, 69.1), (127.07867, 37.24478, 69.0),
    (127.07930, 37.24680, 69.65), (127.07930, 37.24615, 69.75), (127.08070, 37.24285, 86.2), (127.08040, 37.24250, 86.0),
    # stadium: the path round it on the Foreign Languages and dormitory sides is ~2 m above the field, the road climbs along the south (street views, photographs)
    (127.07850, 37.24462, 66.8), (127.07807, 37.24472, 64.9), (127.07786, 37.24475, 64.7), (127.07745, 37.24470, 64.4), (127.07711, 37.24450, 64.2),
    (127.07702, 37.24402, 64.2), (127.07708, 37.24342, 64.8), (127.07723, 37.24299, 68.0), (127.07752, 37.24283, 70.0),
    # library: its ground is the level of the park, the road round it runs level too; the student union stands a little higher (user, photographs)
    (127.08158, 37.24138, 71.0), (127.08103, 37.24139, 71.3), (127.08056, 37.24139, 71.6), (127.08018, 37.24141, 71.8), (127.07977, 37.24142, 71.9),
    (127.07953, 37.24142, 72.0), (127.07930, 37.24130, 72.1), (127.07910, 37.24119, 72.2), (127.07910, 37.24087, 72.3), (127.07910, 37.24053, 72.3),
    (127.07916, 37.24041, 72.3), (127.07939, 37.24030, 72.2), (127.07995, 37.24023, 71.8), (127.08045, 37.24024, 71.5), (127.08091, 37.24024, 71.3),
    (127.08147, 37.24023, 71.0), (127.07956, 37.24159, 73.8), (127.08000, 37.24161, 73.9), (127.08045, 37.24161, 73.9), (127.08077, 37.24168, 78.9),
    (127.08088, 37.24182, 79.3),
    # International Business building opposite the Peace Hall: car park and forecourt just below the road (user, photographs)
    (127.08088, 37.24193, 80.0), (127.08077, 37.24216, 80.9), (127.08095, 37.24180, 79.6), (127.08115, 37.24179, 80.2), (127.08141, 37.24178, 81.0),
    (127.08169, 37.24178, 81.2), (127.08168, 37.24204, 81.9), (127.08168, 37.24234, 82.8), (127.08135, 37.24235, 82.4), (127.08111, 37.24235, 82.2), (127.08089, 37.24235, 81.9),
    # Engineering: the road in front of the annex, the slope behind it and the building
    (127.07990, 37.24700, ENGINEERING_LEVEL), (127.07995, 37.24630, ENGINEERING_LEVEL), (127.07998, 37.24560, ENGINEERING_LEVEL),
    (127.08020, 37.24630, 72.75), (127.08085, 37.24640, CAR_PARK_LEVEL),
    # service roads round the back of it: gentle climbs from the front road (estimated)
    (127.07995, 37.24741, 74.2), (127.08001, 37.24783, 76.6), (127.08044, 37.24712, 74.1), (127.08077, 37.24710, 75.5), (127.08095, 37.24690, 75.9),
    (127.08105, 37.24602, 75.9), (127.08092, 37.24569, 75.3), (127.08060, 37.24566, 74.3), (127.08036, 37.24556, 73.3),
] + [(LON_C + x / MX, LAT_C + y / MY, z) for x, y, z in (
    # car lane north of 생명과학대학, level with the hilltop road (street view, July 2026)
    (75, 80, 86.4), (100, 80, 86.5), (130, 80, 86.8), (155, 80, 87.2),
    # open-air theatre: the road to the stage is nearly level, the other one climbs steeply to the rim (street views of 2020 and 2024)
    (347, -366, 71.8), (316, -370, 72.9), (294, -390, 74.2), (288, -402, 74.7), (281, -428, 75.3), (278, -444, 75.6),
    (267, -420, 78.6), (255, -430, 81.4), (246, -438, 83.6), (237.5, -447, 85.8), (232, -466, 87.0), (238, -489, 87.0), (254, -508.5, 87.0),
    (280, -518, 87.0), (309, -513.5, 87.0), (328, -500, 87.0),
)]
# floor levels fixed by the level ground in front of them (m)
PAD_LEVEL = {"way/455725718": CAR_PARK_LEVEL, "planned/engineering-annex": ANNEX_FLOOR,
             "way/764320683": 63.4,       # Emart24 building: its lowest floor opens on the Woojeongwon side (street view)
             "way/474085534": 72.0, "way/474085535": 73.9, "way/474085539": 82.1,                       # 중앙도서관 and 학생회관 beside the park (user, photographs)
             "way/455726113": 78.0, "way/474521121": 86.2, "way/474521122": 88.0}         # 체육대학관 and 생명과학대학: level with their forecourts (photographs)
FLAT_AREAS = {"parking": 0.035, "pitch": 0.01, "plaza": 0.02, "water": 0.0}


def to_m(g):
    return shapely.transform(g, lambda c: np.column_stack([(c[:, 0] - LON_C) * MX, (c[:, 1] - LAT_C) * MY]))


class Lattice:
    """Regular metric grid (row 0 = south) with finite-difference operators."""

    def __init__(self, x0, y0, x1, y1, h):
        self.h = h
        self.x = np.arange(x0, x1 + h / 2, h)
        self.y = np.arange(y0, y1 + h / 2, h)
        self.shape = (len(self.y), len(self.x))
        self.X, self.Y = np.meshgrid(self.x, self.y)
        ny, nx = self.shape
        d = lambda n: sp.diags([-np.ones(n - 1), np.ones(n - 1)], [0, 1], shape=(n - 1, n))
        self.gx = sp.kron(sp.identity(ny), d(nx)).tocsr() / h            # forward differences
        self.gy = sp.kron(d(ny), sp.identity(nx)).tocsr() / h

    def edge_mean(self, a, axis):
        a = a.reshape(self.shape)
        return ((a[:, 1:] + a[:, :-1]) / 2 if axis == 0 else (a[1:] + a[:-1]) / 2).ravel()

    def mask(self, geom):
        return shapely.contains_xy(geom, self.X.ravel(), self.Y.ravel())


def laplacian(L):
    ny, nx = L.shape
    d2 = lambda n: sp.diags([np.ones(n - 1), np.r_[-1, -2 * np.ones(n - 2), -1], np.ones(n - 1)], [-1, 0, 1])
    return (sp.kron(sp.identity(ny), d2(nx)) + sp.kron(d2(ny), sp.identity(nx))).tocsr() / L.h ** 2


def load_layers():
    from build_features import element_polygon
    b, areas, roads = {}, [], []
    for e in read_osm()["elements"]:
        t, oid = e.get("tags", {}), f"{e['type']}/{e['id']}"
        if e["type"] not in ("way", "relation"):
            continue
        hw = t.get("highway")
        if hw in DRIVE and e.get("geometry") and t.get("tunnel") != "yes" and t.get("area") != "yes":
            w = WIDTH.get(hw, 6.0)
            try:
                w = float(t.get("width", w))
            except ValueError:
                pass
            roads.append((oid, to_m(LineString([(p["lon"], p["lat"]) for p in e["geometry"]])), w))
            continue
        kind = ("parking" if t.get("amenity") == "parking" and t.get("parking") not in ("underground", "multi-storey") else
                "pitch" if t.get("leisure") in ("pitch",) else
                "plaza" if t.get("place") == "square" else
                "water" if t.get("natural") == "water" else None)
        if "building" not in t and kind is None:
            continue
        g = element_polygon(e)
        if g is None or g.is_empty:
            continue
        g = to_m(g).buffer(0)
        if "building" in t:
            b[oid] = g
        else:
            areas.append((oid, kind, g))
    return b, areas, roads


def hillside(dtm, dsm, buildings, areas, roads, bbox):
    """Step 1: smooth ground on an 8 m lattice through the trustworthy FABDEM posts."""
    x0, y0, x1, y1 = bbox
    L = Lattice(x0 - 150, y0 - 150, x1 + 150, y1 + 150, 8.0)
    rows, cols = np.mgrid[0:dtm.rows, 0:dtm.cols]
    px = ((dtm.west + cols * dtm.dlon - LON_C) * MX).ravel()
    py = ((dtm.north - rows * dtm.dlat - LAT_C) * MY).ravel()
    keep = (px > L.x[1]) & (px < L.x[-2]) & (py > L.y[1]) & (py < L.y[-2])
    px, py = px[keep], py[keep]
    h, canopy = dtm.z.ravel()[keep], (dsm.z - dtm.z).ravel()[keep]
    near = lambda g, d: shapely.contains_xy(g.buffer(d), px, py)
    b_all = unary_union(list(buildings.values()))
    open_ = unary_union([a for _, _, a in areas] + [r.buffer(w / 2 + 4) for _, r, w in roads])
    # FABDEM keeps part of the canopy: under trees the ground lies at least ~8 m below the (radar) surface model
    paved = near(open_, 0)
    wooded = ~paved & ~near(b_all, 15) & (canopy > 1.5)
    h = np.where(wooded, np.minimum(h, dsm.z.ravel()[keep] - 8.0), h)
    w = np.where(wooded, 0.3, 0.7)
    w[paved & (canopy < 1.6)] = 5.0                         # open and hard: both elevation models see the ground
    w[near(b_all, 22)] *= 0.3
    w[near(b_all, 10)] = 0.02
    w[near(next(r for oid, r, _ in roads if oid == MAIN_ROAD), 28)] = 0.02      # under street trees
    w[near(unary_union([buildings["way/455725718"], *(r for oid, r, _ in roads if oid == "way/455725472")]), 34)] = 0.01      # residue of the 공과대학관
    w[near(unary_union([buildings["way/474085534"], buildings["way/474085535"], buildings["way/474085539"]]), 38)] = 0.01      # residue of the library, 학생회관 and 국제·경영대학관
    w[near(buildings[PEACE_HALL], 30)] = 0.01               # both models were flown while its pit was open
    control = np.array(CONTROL)
    px, py = np.r_[px, (control[:, 0] - LON_C) * MX], np.r_[py, (control[:, 1] - LAT_C) * MY]
    h, w = np.r_[h, control[:, 2]], np.r_[w, np.full(len(control), 12.0)]
    fixed = np.arange(len(px)) >= len(px) - len(control)
    fx, fy = (px - L.x[0]) / L.h, (py - L.y[0]) / L.h
    ix, iy = fx.astype(int), fy.astype(int)
    tx, ty = fx - ix, fy - iy
    n, nx = L.X.size, L.shape[1]
    k = np.arange(len(px))
    A = sp.csr_matrix((np.r_[(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty],
                       (np.r_[k, k, k, k], np.r_[iy * nx + ix, iy * nx + ix + 1, (iy + 1) * nx + ix, (iy + 1) * nx + ix + 1])), shape=(len(px), n))
    lap = laplacian(L)
    S = lap.T @ lap * SMOOTH + (L.gx.T @ L.gx + L.gy.T @ L.gy) * 0.02
    rob = np.ones(len(px))
    for _ in range(6):
        W = sp.diags(w * rob)
        z = splu((A.T @ W @ A + S).tocsc()).solve(A.T @ (W @ h))
        r = h - A @ z
        rob = np.where(fixed, 1.0, 1 / (1 + (r / 2.5) ** 2))
    print(f"hillside: {len(px)} posts, robust residual {np.sqrt(np.average(r**2, weights=w*rob)):.2f} m rms, "
          f"{int((np.abs(r) > 5).sum())} posts off by more than 5 m; control points off by at most {np.abs(r[fixed]).max():.2f} m")
    return L, z.reshape(L.shape)


def plane_gradient(L, z, m, limit):
    """Gradient of the plane fitted to z over cells m, shortened so that it falls at most `limit` (m) across them."""
    x, y = L.X.ravel()[m], L.Y.ravel()[m]
    c, *_ = np.linalg.lstsq(np.column_stack([x - x.mean(), y - y.mean(), np.ones(len(x))]), z.ravel()[m], rcond=None)
    fall = np.ptp(c[0] * x + c[1] * y)
    return c[:2] * min(1.0, limit / max(fall, 1e-6))


def site_work(L, base, buildings, areas, roads):
    """Step 2: ground z minimising the deviation from the hillside subject to weighted grading rules."""
    n = base.size
    W = np.full(n, 1.0)                                    # weight of |grad z - G|^2
    G = np.zeros((2, n))
    gb = np.gradient(base, L.h)
    G[1], G[0] = gb[0].ravel(), gb[1].ravel()              # free ground keeps the shape of the hillside
    data = np.full(n, 1 / 22.0 ** 2)
    X, Y = L.X.ravel(), L.Y.ravel()
    pts = shapely.points(X, Y)

    # roads: direction and offset per cell from the nearest centre line
    road = np.zeros(n, bool)
    lines = [r.segmentize(6.0) for _, r, _ in roads]
    width = np.array([w for *_, w in roads])
    tree = shapely.STRtree(lines)
    near_u = unary_union([r.buffer(w / 2 + 3.2) for _, r, w in roads])
    cand = np.nonzero(L.mask(near_u))[0]
    idx = tree.nearest(pts[cand])
    line = np.array(lines, dtype=object)[idx]
    s = shapely.line_locate_point(line, pts[cand])
    a, b = shapely.line_interpolate_point(line, np.maximum(s - 4, 0)), shapely.line_interpolate_point(line, s + 4)
    t = np.column_stack([shapely.get_x(b) - shapely.get_x(a), shapely.get_y(b) - shapely.get_y(a)])
    t /= np.maximum(np.linalg.norm(t, axis=1, keepdims=True), 1e-6)
    ok = shapely.distance(line, pts[cand]) <= width[idx] / 2 + 3.2
    cand, t = cand[ok], t[ok]
    # longitudinal grade: hillside grade averaged over ~45 m of road, capped
    foot = shapely.line_interpolate_point(line[ok], s[ok])
    zi = lambda p: map_coordinates(base, [(shapely.get_y(p) - L.y[0]) / L.h, (shapely.get_x(p) - L.x[0]) / L.h], order=1, mode="nearest")
    lo = shapely.line_interpolate_point(line[ok], np.maximum(s[ok] - 22, 0))
    hi = shapely.line_interpolate_point(line[ok], np.minimum(s[ok] + 22, shapely.length(line[ok])))
    span = np.maximum(shapely.line_locate_point(line[ok], hi) - shapely.line_locate_point(line[ok], lo), 6)
    grade = np.clip((zi(hi) - zi(lo)) / span, -MAX_GRADE, MAX_GRADE)
    del foot
    W[cand] = 260.0
    G[0, cand], G[1, cand] = t[:, 0] * grade, t[:, 1] * grade
    road[cand] = True
    data[cand] = 1 / 7.0 ** 2

    for oid, kind, g in areas:
        m = np.nonzero(L.mask(g.buffer(1.5)))[0]
        if len(m) < 6:
            continue
        size = math.sqrt(g.area)
        G[:, m] = plane_gradient(L, base, m, FLAT_AREAS[kind] * size)[:, None]
        W[m] = 150.0
        data[m] = 1 / 1.5 ** 2
    pads = {}
    for oid, g in buildings.items():
        if oid == THEATRE:
            continue
        m = np.nonzero(L.mask(g.buffer(3.0, join_style=2)))[0]
        if len(m) < 3:
            continue
        G[:, m] = plane_gradient(L, base, m, MAX_RELIEF)[:, None]
        W[m] = 6000.0
        data[m] = 1 / 40.0 ** 2
        pads[oid] = m

    if THEATRE in buildings:
        # level stage, seats rising evenly around it, stage floor a little above the pond
        th, pond = buildings[THEATRE], next(g for oid, _, g in areas if oid == POND)
        o, u = np.array(STAGE), -np.array([math.cos(math.radians(SEATS_AXIS)), math.sin(math.radians(SEATS_AXIS))])
        d = np.column_stack([X - o[0], Y - o[1]])
        r = np.hypot(*d.T)
        seats = d @ u < -math.cos(math.radians(SEATS_HALF)) * r
        m = np.nonzero((r < SEATS_R0) | seats & (r < SEATS_R1 + 6))[0]
        rise = np.where((r[m] > SEATS_R0) & (r[m] < SEATS_R1) & seats[m], CAVEA_RISE, 0.0)
        G[:, m] = (d[m] / np.maximum(r[m], 1e-6)[:, None] * rise[:, None]).T
        W[m], data[m] = 400.0, data[m] * 0.2
        gap = np.nonzero(L.mask(shapely.convex_hull(shapely.union(shapely.Point(o).buffer(14), pond))) & ~L.mask(th) & ~L.mask(pond))[0]
        G[:, gap] = (-u * STAGE_ABOVE_POND / max(1.0, pond.distance(shapely.Point(o).buffer(14))))[:, None]
        W[gap] = 150.0

    Wx, Wy = L.edge_mean(W, 0), L.edge_mean(W, 1)
    # a platform edge may drop away: an edge between two different surfaces takes the weaker weight
    w2 = W.reshape(L.shape)
    Wx = np.where(np.abs(w2[:, 1:] - w2[:, :-1]).ravel() > 1, np.minimum(w2[:, 1:], w2[:, :-1]).ravel(), Wx)
    Wy = np.where(np.abs(w2[1:] - w2[:-1]).ravel() > 1, np.minimum(w2[1:], w2[:-1]).ravel(), Wy)
    lap = laplacian(L)
    H = L.gx.T @ sp.diags(Wx) @ L.gx + L.gy.T @ sp.diags(Wy) @ L.gy + sp.diags(data) + lap.T @ lap * 2.0
    rhs = L.gx.T @ (Wx * L.edge_mean(G[0], 0)) + L.gy.T @ (Wy * L.edge_mean(G[1], 1)) + data * base.ravel() \
        + lap.T @ (lap @ base.ravel()) * 2.0
    z = splu(H.tocsc(), permc_spec="MMD_AT_PLUS_A", diag_pivot_thresh=0.0, options={"SymmetricMode": True}).solve(rhs)
    fall = {oid: float(np.ptp(z[m])) for oid, m in pads.items()}
    return cut_platforms(L, z, {k: buildings[k] for k in pads}, road).reshape(L.shape), fall


def cut_platforms(L, z, buildings, road):
    """Level ground under every building plus CUT_MARGIN, so the hill never reaches a wall at any level of detail.

    Outside the margin the cut (or fill) meets the hillside at BANK metres per metre; roads keep their grade.
    """
    out = z.copy()
    pts = shapely.points(L.X.ravel(), L.Y.ravel())
    level = np.full(len(z), np.inf)
    cap, floor = np.full(len(z), np.inf), np.full(len(z), -np.inf)
    for oid, g in buildings.items():
        near = np.nonzero(L.mask(g.buffer(CUT_MARGIN + 9)))[0]
        d = shapely.distance(g, pts[near])
        core = near[d <= CUT_MARGIN]
        h = PAD_LEVEL.get(oid) or float(np.median(z[core]))
        level[core] = np.minimum(level[core], h)
        rim, e = near[d > CUT_MARGIN], d[d > CUT_MARGIN] - CUT_MARGIN
        cap[rim], floor[rim] = np.minimum(cap[rim], h + BANK * e), np.maximum(floor[rim], h - BANK * e)
    free = ~road
    out[free] = np.minimum(np.maximum(out, floor), cap)[free]
    pad = np.isfinite(level)
    out[pad] = level[pad]
    return out


class CampusGround:
    """Bilinear sampler of the corrected ground; outside its window (and blended over 40 m) the raw FABDEM."""

    def __init__(self, raw):
        d = np.load(RAW / "campus_ground.npz")
        self.raw, self.z = raw, d["z"]
        self.x0, self.y0, self.h = (float(d[k]) for k in ("x0", "y0", "h"))

    def sample(self, lon, lat):
        lon, lat = np.asarray(lon, float), np.asarray(lat, float)
        x, y = (lon - LON_C) * MX, (lat - LAT_C) * MY
        ny, nx = self.z.shape
        fx, fy = (x - self.x0) / self.h, (y - self.y0) / self.h
        z = map_coordinates(self.z, [np.clip(fy, 0, ny - 1).ravel(), np.clip(fx, 0, nx - 1).ravel()], order=1).reshape(np.shape(fx))
        out = np.maximum.reduce([-fx, fx - (nx - 1), -fy, fy - (ny - 1), np.zeros_like(fx)]) * self.h
        if not np.any(out > 0):
            return z if np.ndim(z) else float(z)
        t = np.clip(out / 40.0, 0, 1)
        v = z * (1 - t) + self.raw.sample(lon, lat) * t
        return v if np.ndim(v) else float(v)


def main():
    from dem import load
    t0 = time.time()
    dtm, dsm = load(raw=True)
    buildings, areas, roads = load_layers()
    from shapely.geometry import shape
    from build_features import relation_polygon
    from common import CAMPUS_RELATION_ID
    camp = to_m(relation_polygon(next(e for e in read_osm()["elements"]
                                      if e["type"] == "relation" and e["id"] == CAMPUS_RELATION_ID)))
    planned = read_json(RAW.parent.parent / "scripts" / "planned_buildings.json")["buildings"]
    for pb in planned:
        for old in pb.get("supersedes", []):
            buildings.pop(old, None)
    real = dict(buildings)
    for pb in planned:
        buildings[pb["id"]] = to_m(Polygon(pb["ring"]))
    x0, y0, x1, y1 = camp.buffer(PAD).bounds
    window = shapely.box(x0 - 60, y0 - 60, x1 + 60, y1 + 60)
    C, zc = hillside(dtm, dsm, {k: g for k, g in real.items() if g.intersects(window.buffer(120))}, areas, roads, (x0, y0, x1, y1))
    L = Lattice(math.floor(x0), math.floor(y0), x1, y1, STEP)
    base = map_coordinates(zc, [(L.Y - C.y[0]) / C.h, (L.X - C.x[0]) / C.h], order=3)
    inside = lambda g: g.intersects(shapely.box(x0, y0, x1, y1))
    z, fall = site_work(L, base, {k: g for k, g in buildings.items() if inside(g)},
                        [a for a in areas if inside(a[2])], [r for r in roads if inside(r[1])])
    np.savez_compressed(RAW / "campus_ground.npz", z=z.astype(np.float32), base=base.astype(np.float32), x0=L.x[0], y0=L.y[0], h=STEP)
    in_campus = {k: v for k, v in fall.items() if camp.contains(buildings[k].centroid)}
    print("platforms falling more than 2 m:", {k: round(v, 1) for k, v in in_campus.items() if v > 2})
    print(f"ground {L.shape} at {STEP} m, {z.min():.1f}..{z.max():.1f} m, cut/fill p1..p99 "
          f"{np.percentile(z - base, 1):.1f}..{np.percentile(z - base, 99):.1f} m; largest fall across a campus building platform "
          f"{max(in_campus.values()):.2f} m; {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
