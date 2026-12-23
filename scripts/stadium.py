"""대운동장: concrete steps round the pitch, and the lower road between their balustrade and the brick wall.

Seen in the street view of April 2010 from the men's dormitory: about ten curved steps go down to the pitch; a concrete
balustrade stands on top; behind it a narrow concrete road runs to the tennis courts beside the stadium; a brown brick
wall holds the bank below the upper road, which has a steel guard rail. Lines are placed with aerial imagery between the
mapped track edge and the mapped upper road. Heights and widths are estimated.
"""
from __future__ import annotations

import functools
import math

import numpy as np
import shapely
from scipy.ndimage import gaussian_filter1d
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import substring, unary_union

from common import WEB_DATA, read_json

ID, UPPER_ROAD = "way/455725379", "way/423471655"
LAT_C, LON_C = 37.2424, 127.08
MX, MY = 111_320.0 * math.cos(math.radians(LAT_C)), 110_950.0
FIELD = 62.6                                  # level of the pitch (m)
OUTSET = 6.4                                  # top of the steps outside the mapped track edge
LEDGE, TREAD, STEPS = 0.8, 0.64, 10           # walk behind the balustrade, depth and number of steps
STANDS = LEDGE + TREAD * STEPS
LANE_Z, LANE_W = 66.7, 4.4                    # the lower road is level with the top of the steps
LANE_OFF = 2.75                               # its centre line, measured from the balustrade
WALL_OFF = LANE_OFF + LANE_W / 2 + 0.15       # face of the brick wall
BANK = 5.4                                    # bank between the wall and the natural ground (covers the 2 m ground grid)
START, END = (127.07716, 37.24322), (127.07877, 37.24353)        # men's dormitory; tennis courts
UNDER = 0.5                                   # the ground grid lies this far below the steps

deg = lambda x, y: [round(LON_C + x / MX, 7), round(LAT_C + y / MY, 7)]
met = lambda lon, lat: ((lon - LON_C) * MX, (lat - LAT_C) * MY)
to_m = lambda g: shapely.transform(g, lambda c: np.column_stack([(c[:, 0] - LON_C) * MX, (c[:, 1] - LAT_C) * MY]))


degrees = lambda g: shapely.transform(g, lambda c: np.column_stack([c[:, 0] / MX + LON_C, c[:, 1] / MY + LAT_C]))      # other scripts measure from another origin


@functools.lru_cache(1)
def plan():
    """{rim: polygon, pts, n (inward normals), lane: line, wall: line} in metres"""
    from terrain_mods import _poly, _raw_els
    mapped = to_m(_poly(_raw_els()[ID])).buffer(OUTSET)
    road = to_m(LineString([(p["lon"], p["lat"]) for p in _raw_els()[UPPER_ROAD]["geometry"]]))
    a, b = sorted(road.project(Point(met(*p))) for p in (START, (127.0791, 37.2436)))
    if road.interpolate(a).x > road.interpolate(b).x:                      # the way runs from the tennis courts to the dormitory
        far = lambda s: b - s
    else:
        far = lambda s: s - a
    room = []
    for s in np.arange(a, b, 2.0):                                          # the lower road needs more and more room beside the climbing upper road
        u = np.clip((far(s) - 4) / 32, 0, 1)
        room.append(road.interpolate(s).buffer(7.0 + 6.0 * u * u * (3 - 2 * u)))
    rim = mapped.difference(unary_union(room))
    rim = max(getattr(rim, "geoms", [rim]), key=lambda g: g.area).buffer(-26, 32).buffer(26, 32).simplify(0.05)
    rim = shapely.orient_polygons(rim)
    n = int(round(rim.length / 3.0))
    p = np.array([rim.exterior.interpolate(k / n, normalized=True).coords[0] for k in range(n)])
    p = gaussian_filter1d(p, 1.2, axis=0, mode="wrap")
    t = np.roll(p, -1, 0) - np.roll(p, 1, 0)
    t /= np.hypot(*t.T)[:, None]
    inward = np.column_stack([-t[:, 1], t[:, 0]])
    rim = Polygon(p)
    # lower road: follows the balustrade from the dormitory round the south, then leaves for the tennis courts
    ring = LineString([*p, p[0]])
    s0, s1 = ring.project(Point(met(*START))), ring.project(Point(met(127.0785, 37.24318)))
    along = np.arange(s0, s1 if s1 > s0 else s1 + ring.length, 3.0) % ring.length
    k = np.round(along / ring.length * n).astype(int) % n
    lane = p[k] - inward[k] * LANE_OFF
    lane = np.vstack([lane, met(*END)])
    lane = np.vstack([lane[0] + (lane[0] - lane[2]) / np.hypot(*(lane[0] - lane[2])) * 5, lane])
    lane = shapely.segmentize(LineString(gaussian_filter1d(shapely.get_coordinates(shapely.segmentize(LineString(lane), 3.0)), 1.6, axis=0, mode="nearest")), 3.0)
    return {"rim": rim, "pts": p, "in": inward, "lane": lane, "road": road}


def heights(natural):
    """top of the steps at every point of the rim, from the ground outside it"""
    P = plan()
    out = P["pts"] - P["in"] * 2.2
    z = np.asarray(natural(out[:, 0] / MX + LON_C, out[:, 1] / MY + LAT_C), float)
    d = shapely.distance(P["lane"], shapely.points(P["pts"]))
    on = d < LANE_OFF + 1.2
    z = np.where(on, LANE_Z, np.clip(z, FIELD + 1.4, LANE_Z))
    return np.where(on, LANE_Z, gaussian_filter1d(z, 3.0, mode="wrap"))


def ground(x, y, z, top):
    """The ground grid: pitch, slope under the steps, level lower road, and the cut in front of the wall."""
    P = plan()
    z = z.copy()
    sel = np.flatnonzero(shapely.contains_xy(P["rim"].buffer(14), x, y) | (shapely.distance(P["lane"], shapely.points(x, y)) < 12))
    if not len(sel):
        return z
    q = shapely.points(x[sel], y[sel])
    ring = LineString([*P["pts"], P["pts"][0]])
    s = shapely.line_locate_point(ring, q)
    chain = np.r_[0, np.cumsum(np.hypot(*np.diff(np.vstack([P["pts"], P["pts"][:1]]), axis=0).T))]
    H = np.interp(s, chain, np.r_[top, top[0]])
    inside = shapely.contains(P["rim"], q)
    d = shapely.distance(ring, q)
    v = z[sel]
    # outside the balustrade the ground meets its foot
    u = np.clip((d - 1.2) / 3.0, 0, 1)
    out = H + (v - H) * u * u * (3 - 2 * u)
    # lower road, dug into the slope as far as the wall (and one grid cell behind it, under the bank)
    lane, L = P["lane"], P["lane"].length
    a = shapely.line_locate_point(lane, q)
    e = shapely.distance(lane, q)
    side = np.asarray(lane_side(lane, q, a))
    between = (side > 0) & (a > 0.01) & (d < 16)                              # nothing rises between the lower road and the steps
    out = np.where(between, np.minimum(out, H + 0.12 * np.maximum(d - 1.2, 0)), out)
    ends = np.clip(np.minimum(a / 9, (L - a) / 9), 0, 1)
    ends = ends * ends * (3 - 2 * ends)
    width = np.where(side < 0, LANE_W / 2 + 0.5 + 2.4 * np.clip(a / 26, 0, 1), LANE_OFF)          # the wall side lies on the right
    dug = (e < width) & (a > 0.01) & (a < L - 0.01)
    # behind the wall the ground stays under the bank
    start, foot = WALL_OFF - LANE_OFF, WALL_OFF - LANE_OFF + 0.6 + (BANK - 0.3) * np.clip((a - 0) / 26, 0.12, 1)
    crest = LANE_Z + np.clip(out - 0.4 - LANE_Z, 0.35, 5.0)
    bank = crest + (out - crest) * np.clip((e - start) / np.maximum(foot - start, .1), 0, 1) - 0.4
    out = np.where((side < 0) & (e < foot) & (a > 5) & (a < L - 3), np.minimum(out, np.maximum(bank, LANE_Z)), out)
    out = np.where(dug, out + (LANE_Z - out) * ends, out)
    slope = np.where(d < LEDGE, H, FIELD + (H - FIELD) * np.clip(1 - (d - LEDGE) / (STANDS - LEDGE), 0, 1))
    under = np.maximum(slope - UNDER * np.clip(d / LEDGE, 0, 1) * (d < STANDS), FIELD - UNDER * (d < STANDS - .5))
    z[sel] = np.where(inside, np.where(d < STANDS, under, FIELD), out)
    return z


def lane_side(lane, q, a):
    """+1 left, -1 right of the lower road"""
    p = shapely.get_coordinates(shapely.line_interpolate_point(lane, a))
    f = shapely.get_coordinates(shapely.line_interpolate_point(lane, np.minimum(a + 0.6, lane.length)))
    b = shapely.get_coordinates(shapely.line_interpolate_point(lane, np.maximum(a - 0.6, 0)))
    t, w = f - b, shapely.get_coordinates(q) - p
    return np.sign(t[:, 0] * w[:, 1] - t[:, 1] * w[:, 0])


def objects(ground_at, ramp):
    """steps, balustrade, brick wall with its bank, guard rail"""
    P = plan()
    pts, n = P["pts"], P["in"]
    top = heights_from(ground_at)
    gap = [bool(ramp.contains(Point(q))) for q in pts - (-n) * (STANDS / 2)]
    out = [{"k": "stands", "id": "stadium-steps", "p": deg(*pts.mean(0)), "field": FIELD, "ledge": LEDGE, "tread": TREAD, "steps": STEPS,
            "c": [deg(*q) for q in pts], "in": np.round(n, 4).tolist(), "z": np.round(top, 2).tolist(), "gap": [int(g) for g in gap],
            "aisles": [k for k in range(6, len(pts), 13) if not any(gap[(k + j) % len(pts)] for j in (-1, 0, 1, 2))]}]
    run, k0 = [], next((k for k in range(len(pts)) if gap[k - 1] and not gap[k]), 0)
    for j in range(len(pts) + 1):
        k = (k0 + j) % len(pts)
        if gap[k] or (j and j % 14 == 0) or j == len(pts):
            if not gap[k]:
                run.append(deg(*pts[k]))
            if len(run) > 1:
                out.append({"k": "balustrade", "id": f"stadium-balustrade-{k}", "c": run})
            run = []
            if gap[k]:
                continue
        run.append(deg(*pts[k]))
    if len(run) > 1:
        out.append({"k": "balustrade", "id": "stadium-balustrade-end", "c": run})
    lane = P["lane"]
    s = np.arange(7.0, lane.length - 4, 2.5)
    q = shapely.get_coordinates(shapely.line_interpolate_point(lane, s))
    t = shapely.get_coordinates(shapely.line_interpolate_point(lane, s + 0.5)) - shapely.get_coordinates(shapely.line_interpolate_point(lane, s - 0.5))
    t /= np.hypot(*t.T)[:, None]
    right = np.column_stack([t[:, 1], -t[:, 0]])
    face = q + right * (WALL_OFF - LANE_OFF)
    foot = face + right * (0.6 + (BANK - 0.3) * np.clip(s / 26, 0.12, 1))[:, None]
    level = lambda c: np.asarray(ground_at(c[:, 0] / MX + LON_C, c[:, 1] / MY + LAT_C), float)
    behind, base = level(foot + right * 0.3), level(q)
    wall = np.clip(gaussian_filter1d(behind - 0.4, 2.0) - base, 0.35, 5.0)
    keep = behind - base > 0.3
    a, b = np.flatnonzero(keep)[[0, -1]]
    out.append({"k": "lane_wall", "id": "stadium-brick-wall", "p": deg(*face[a]), "c": [deg(*v) for v in face[a:b + 1]], "foot": [deg(*v) for v in foot[a:b + 1]],
                "h": np.round(wall[a:b + 1], 2).tolist(), "bank": np.round(behind[a:b + 1] - base[a:b + 1] + 0.03, 2).tolist()})
    # guard rail along the edge of the upper road above the wall
    road = P["road"]
    e = [road.project(Point(v)) for v in (face[a], face[b])]
    part = substring(road, min(e), max(e))
    rails = [r for r in (part.offset_curve(o) for o in (2.75, -2.75)) if not r.is_empty]
    rail = min(rails, key=lambda r: r.distance(Point(P["rim"].centroid)))
    m = int(rail.length // 4)
    out.append({"k": "guard_rail", "id": "stadium-guard-rail", "c": [deg(*rail.interpolate(k * 4.0).coords[0]) for k in range(m + 1)]})
    return [{**o, "source": "street view of April 2010 and aerial imagery; heights and widths estimated"} for o in out]


def heights_from(ground_at):
    mod = next(m for m in read_json(WEB_DATA / "terrain" / "terrain_mods.json")["base"] if m["type"] == "stadium")
    return np.array(mod["top_m"])


def lane_area(extra=0.0):
    return plan()["lane"].buffer(LANE_W / 2 + extra, cap_style=2)


def works():
    """everything between the edge of the pitch and the top of the bank: no trees, cars or footpaths here"""
    P = plan()
    return unary_union([P["rim"].buffer(0.6), P["lane"].buffer(LANE_W / 2 + BANK + 0.6)])
