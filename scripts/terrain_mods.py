"""Estimated local grades taken from photographs, applied on top of the corrected ground (campus_terrain.py).

dem.load() samples the finished surface; dem.load(raw=True) returns the untouched FABDEM (accuracy checks).
write_surface() resamples the finished surface to the 2 m grid the browser loads (dtm.bin.gz), so the site, the
baked models and this pipeline all stand on the same ground.
Types
  stadium  : pitch, steps, lower road and wall of the stadium (stadium.py); formerly a plain bowl: - inside the OSM outline, a retaining slope (ramp_m), then the stands
             (steps x rise_m, as one even slope) down to a level field (field_m).
  platform : a levelled site below the surrounding ground - inside the region, ground = level_m; outside, a
             cut slope rising at `slope` (m per m) until it meets the original DTM.
  grade    : a flat playing surface inside its mapped outline, with a smooth shoulder outside it.
  level    : a building apron that blends back to the DTM just inside its boundary.
  profile  : a centreline elevation profile with a fixed cross-section and blended shoulders.

Run as a pipeline step (after build_terrain.py, before build_features.py): writes terrain_mods.json.
"""
from __future__ import annotations

import math

import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

import stadium
from campus_terrain import ANNEX_FLOOR, CAR_PARK_LEVEL, ENGINEERING_LEVEL, RIM_LEVEL
from common import MODEL_DATA, RAW, ROOT, WEB_DATA, read_json, read_osm, write_json

LAT_C = 37.2424
MX = 111_320.0 * math.cos(math.radians(LAT_C))
MY = 110_950.0

# short ramp from the Foreign Languages junction down to the track (street view of 2010, aerial imagery)
STADIUM_RAMP = {"p": [127.07848, 37.244635], "axis": [-0.692, -0.722], "length": 31.0, "half": 2.6}
# 04 우정원: the dormitory and its parking lots sit on one level below the main road, reached by a slope down
# from the road (user report + photo "front from across the road"). Level = a low percentile of the DTM over
# the region; cut slope back up to the original ground.
PLATFORMS = {"woojungwon": {"members": ["relation/8269760", "way/829334051", "way/1365659109"], "pad": 3.0, "slope": 0.42, "percentile": 40,
                            "source": "user report (lower than the main road, slope down from the road) + photo 'front from across the road'"}}
PLAYING_SURFACES = {
    "way/326869014": ("artificial turf field, reference folder 05", 7),
    "way/455725380": ("four hard tennis courts beside the artificial turf, KHU panoramas 4743 and 4680", 3),
    "way/829334052": ("four clay tennis courts beside the stadium, KHU panorama 4744", 4),
    "way/801815068": ("southern sports ground, reference folder 27", 9),
    "way/326869011": ("west baseball field, reference folder 28", 8),
    "way/801815067": ("east baseball field, reference folder 28", 8),
}

# white stepped court between the brick plaza and the Engineering road (overhead photograph, folder 05; winter aerial imagery)
STAIR_COURT = [[127.0796850, 37.2459700], [127.0798750, 37.2459700]]
ENGINEERING_ROAD = "way/455725472"
# the stand and grass banks between the turf and that road: foot and head of the slope (way/1385685749 lies between them)
ENGINEERING_BANK, BANK_HALF, BANK_FOOT = [[127.0796600, 37.2465053], [127.0798575, 37.2465107]], 47.0, 3.4
GATE_LEVEL = 69.4        # gate, paving and boulevard are one level (user; the open FABDEM posts along the road read 68.3-69.8 m)
PARK_LEVEL = 69.8        # Renaissance Park beside the road: flat, a little above it (user)
TURF_LEVEL = 69.65       # the deck with the turf and the courts lies a little above the main road beside it, 69.2-69.4 (user)
# Engineering annex site in the annex frame: origin = its north-west corner, s southwards along the front, t eastwards
ANNEX_FRONT = [[127.0800835, 37.2466033], [127.0801115, 37.2459909]]
# the 공과대학관 entrance (CAR_PARK_LEVEL) lies above the road; the annex stands in that slope, with a
# sloped drive at either end (user and a street view of July 2026; the 2.6 m rise is estimated from it)
# ground just inside the gate: paving either side of the road, down to the head of the slope
GATE_GROUND = [[127.07800, 37.24752], [127.07892, 37.24752], [127.07892, 37.24703], [127.07820, 37.24700], [127.07800, 37.24712], [127.07800, 37.24752]]
RENAISSANCE_PLAZA = "way/1385683781"
# lawn between the square and the road, from the gate paving to the Woojungwon drive
PARK_VERGE = [[127.07800, 37.24700], [127.07850, 37.24700], [127.07855, 37.24632], [127.07800, 37.24632], [127.07800, 37.24700]]

# The straight stone flight is visible from Woojungwon's lot in panorama 4733.
WOOJUNGWON_STAIR = [[127.07805, 37.245545], [127.07812, 37.245415]]       # granite flight between boulders (street view, July 2026)
WOOJUNGWON_STAIR_W, WOOJUNGWON_STAIR_RISE = 3.6, 4.3
WOOJUNGWON_WALK = [[127.07803, 37.245582], *WOOJUNGWON_STAIR, [127.07821, 37.24533], [127.07832, 37.24523], [127.07846, 37.24517]]

def _deg(x, y):
    return [round(127.08 + x / MX, 7), round(LAT_C + y / MY, 7)]


# flights and landings: points, level at each point, width of each part, "steel" rail or "stone" cheeks (street views, July 2026)
FLIGHTS = {
    "student-union-stair": {"c": [_deg(*p) for p in ((53.2, -87.2), (58.2, -84.6), (61.2, -83.0), (67.2, -79.9))], "z": [73.9, 76.6, 76.6, 79.75],
                            "w": [9.6, 9.6, 5.2], "rail": "stone"},
    "electronics-stair": {"c": [_deg(*p) for p in ((308.6, -245.6), (301.0, -250.6), (299.4, -251.8), (300.2, -253.4), (305.0, -258.6))],
                          "z": [66.8, 69.65, 69.65, 69.65, 71.5], "w": [2.0, 2.0, 2.0, 2.0], "rail": "steel"},
}
FORECOURT = {"ring": [_deg(*p) for p in ((-40, -84), (31.5, -84), (31.5, -72.0), (52.2, -72.0), (52.6, -84), (52.6, -100.3), (-40, -100.3), (-40, -84))], "level": 73.9}     # 학생회관
ROCK_TERRACE = {"a": _deg(-9, -105.4), "b": _deg(37, -105.0), "depth": 4.6, "courses": 7}      # up to the forecourt from the library road

OBSERVATORY_APRON = "way/1385686357"
OBSERVATORY_BAYS = ("way/829334053", "way/1385686355", "way/1385686356")
BASKETBALL_COURTS = ("way/585696427", "way/585696429")


def _profile(oid, line, stations, half_width, shoulder, source, taper=(5, 5), crown=0):
    """Sample grade breakpoints and preserve every bend in the mapped horizontal alignment."""
    metric = _to_m(LineString(line))
    run = np.r_[0, np.cumsum(np.linalg.norm(np.diff(np.asarray(metric.coords), axis=0), axis=1))]
    chain, height = np.array(stations).T
    chain[-1] = run[-1]
    points = []
    for s in sorted(set(run) | set(chain)):
        p = metric.interpolate(s)
        points.append([round(p.x / MX + 127.08, 8), round(p.y / MY + LAT_C, 8), round(float(np.interp(s, chain, height)), 3)])
    return {"type": "profile", "id": oid, "points": points, "width_m": half_width, "ramp_m": shoulder,
            "taper_m": taper, "crown": crown, "status": "estimated", "source": source}


def annex_length():
    return _to_m(LineString(ANNEX_FRONT)).length


def annex_point(s, t):
    """lon, lat of a point in the annex frame (metres)."""
    (x0, y0), (x1, y1) = _to_m(LineString(ANNEX_FRONT)).coords
    ux, uy = (x1 - x0) / annex_length(), (y1 - y0) / annex_length()
    x, y = x0 + ux * s - uy * t, y0 + uy * s + ux * t
    return [round(x / MX + 127.08, 8), round(y / MY + LAT_C, 8)]


def _stations(line):
    return np.r_[0, np.cumsum(np.linalg.norm(np.diff(np.asarray(_to_m(LineString(line)).coords), axis=0), axis=1))]


def _raw_els():
    return {f"{e['type']}/{e['id']}": e for e in read_osm()["elements"]}


def _poly(el):
    from build_features import element_polygon   # import here: build_features imports dem, which imports us
    return element_polygon(el)


def _to_m(g):
    return shapely.transform(g, lambda c: np.column_stack([(c[:, 0] - 127.08) * MX, (c[:, 1] - LAT_C) * MY]))


def _rings(g):
    gs = [g] if g.geom_type == "Polygon" else list(g.geoms)
    return [[[round(x, 7), round(y, 7)] for x, y in p.exterior.coords] for p in gs]


def build(dtm_raw):
    els = _raw_els()
    mods = []
    for name, sp in PLATFORMS.items():
        parts = [_poly(els[m]) for m in sp["members"] if m in els]
        reg_m = unary_union([_to_m(p).buffer(sp["pad"], join_style=2) for p in parts if p is not None])
        reg = shapely.transform(reg_m, lambda c: np.column_stack([c[:, 0] / MX + 127.08, c[:, 1] / MY + LAT_C]))
        x0, y0, x1, y1 = reg.bounds
        xs, ys = np.meshgrid(np.linspace(x0, x1, 60), np.linspace(y0, y1, 60))
        inside = shapely.contains_xy(reg, xs.ravel(), ys.ravel())
        z = dtm_raw.sample(xs.ravel()[inside], ys.ravel()[inside])
        level = round(float(np.percentile(z, sp["percentile"])), 2)
        mods.append({"type": "platform", "id": name, "members": sp["members"], "rings": _rings(reg), "level_m": level, "slope": sp["slope"],
                     "status": "estimated", "source": sp["source"] + f"; level = {sp['percentile']}th percentile of the DTM over the region ({level} m)"})
    first_playing = len(mods)
    for oid, (site, shoulder) in PLAYING_SURFACES.items():
        g = _poly(els[oid])
        w, s, e, n = g.bounds
        lon, lat = np.meshgrid(np.arange(w, e, 3 / MX), np.arange(s, n, 3 / MY))
        x, y = (lon - 127.08) * MX, (lat - LAT_C) * MY
        inside = shapely.contains_xy(_to_m(g).buffer(-12), x, y)
        height = round(float(np.median(dtm_raw.sample(lon[inside], lat[inside]))), 2)
        mods.append({"type": "grade", "id": oid, "ring": _rings(g)[0], "height_m": height,
                     "ramp_m": shoulder, "status": "estimated",
                     "source": f"OSM outline and photo evidence of a level {site}; height from the median of the FABDEM interior, at least 12 m from the edge"})
    turf_level = TURF_LEVEL
    next(m for m in mods if m["id"] == "way/326869014").update(height_m=TURF_LEVEL, source="OSM outline; the field lies a little above the main road (user)")
    # courts and brick plaza lie level with the edge wall of the turf (panorama 4680)
    courts4 = next(m for m in mods if m["id"] == "way/455725380")
    courts4.update(height_m=round(turf_level + 0.05, 2), source="OSM outline; level with the brick plaza in KHU panorama 4680")
    mods.insert(first_playing, {"type": "grade", "id": "sports-plaza", "height_m": round(turf_level + 0.1, 2), "ramp_m": 3.0,
                 "ring": [[127.078859, 37.2459], [127.079644, 37.245906], [127.079681, 37.246078],
                          [127.078864, 37.246059], [127.078859, 37.2459]], "status": "estimated",
                 "source": "KHU aerial panorama 4680: near-level brick plaza between the artificial turf and the hard courts"})

    mods.append({"type": "grade", "id": "main-gate-ground", "ring": GATE_GROUND, "height_m": GATE_LEVEL, "ramp_m": 7.0, "status": "estimated",
                 "source": "level paved ground inside the main gate (user)"})
    plaza_m = _to_m(_poly(els[RENAISSANCE_PLAZA]))
    kerb = _to_m(LineString([(p["lon"], p["lat"]) for p in els["way/764171420"]["geometry"]])).buffer(9.4, cap_style=2)
    verge = Polygon([(x, y) for x, y in _to_m(Polygon(PARK_VERGE)).exterior.coords]).difference(kerb)
    park = _rings(shapely.transform(unary_union([plaza_m.buffer(0.5).difference(kerb), verge]).buffer(1).buffer(-1), lambda c: np.column_stack([c[:, 0] / MX + 127.08, c[:, 1] / MY + LAT_C])))[0]
    mods.append({"type": "grade", "id": RENAISSANCE_PLAZA, "ring": park, "height_m": PARK_LEVEL, "ramp_m": 13.0,
                 "status": "estimated", "source": "Renaissance Park: flat, a little above the road, falling away towards Woojungwon (user)"})

    def road(oid):
        return [[p["lon"], p["lat"]] for p in els[oid]["geometry"]]

    apron = unary_union([_poly(els[oid]) for oid in (OBSERVATORY_APRON, *OBSERVATORY_BAYS)]).convex_hull
    w, s, e, n = apron.bounds
    lon, lat = np.meshgrid(np.linspace(w, e, 36), np.linspace(s, n, 36))
    inside = shapely.contains_xy(apron, lon, lat)
    lot_height = round(float(np.median(dtm_raw.sample(lon[inside], lat[inside]))), 2)
    entry = road("way/423471674")[1:7]
    length = _to_m(LineString(entry)).length
    mods.append(_profile("observatory-access", entry,
                         [(0, dtm_raw.sample(*entry[0])), (27, 86.0), (50, lot_height),
                          (length, lot_height)], 3.2, 5.0,
                         "Observatory access road approaching the level forecourt in KHU panorama 5226", taper=(12, 8)))
    mods.append({"type": "grade", "id": "observatory-parking", "ring": _rings(apron)[0],
                 "height_m": lot_height, "ramp_m": 11, "status": "estimated",
                 "source": "KHU panorama 5226 shows the concrete parking forecourt below the ramp; bounds from the OSM plaza and parking rows, elevation inferred from FABDEM"})

    courts_m = unary_union([_to_m(_poly(els[oid])) for oid in BASKETBALL_COURTS]).convex_hull.buffer(1.0, join_style=2)
    courts = shapely.transform(courts_m, lambda c: np.column_stack([c[:, 0] / MX + 127.08, c[:, 1] / MY + LAT_C]))
    mods.append({"type": "grade", "id": "turf-basketball-courts", "ring": _rings(courts)[0],
                 "height_m": round(turf_level + 0.1, 2),
                 "ramp_m": 2.0, "status": "estimated",
                 "source": "KHU overhead photograph shows two parallel courts on the deck west of the turf"})

    main = road("way/764171420")    # OSM order is from the Foreign Languages junction towards the gate.
    mods.append(_profile("way/764171420", main,
                         [(0, GATE_LEVEL - 0.4), (150, GATE_LEVEL - 0.2), (246, GATE_LEVEL), (303, GATE_LEVEL)],
                         7.2, 6.5, "Straight and level from the gate to the Foreign Languages junction (user); height from the open FABDEM posts",
                         taper=(4, 1), crown=0.008))
    mods.append({**next(m for m in mods if m["id"] == RENAISSANCE_PLAZA), "id": "renaissance-park-edge", "ramp_m": 1.4})      # lawn up to the kerb
    spur = road("way/423471649")[:2]  # upper road junction to the edge of the lower Woojungwon drive
    current = Conditioner(mods)
    ends = [current(*pt, dtm_raw.sample(*pt)) for pt in spur]
    mods.append(_profile("woojungwon-junction", spur, [(0, ends[0]), (7, ends[0] - 0.03),
                         (26, ends[0] + (ends[1] - ends[0]) * 0.45), (49, ends[1] + 0.6), (60, ends[1])], 3.2, 5.0,
                         "Ramp between the boulevard and Woojungwon from the aerial panorama and parking approach photos",
                         taper=(7, 7), crown=0.012))
    walk = road("way/1365659114")                                            # footpath beside that ramp, level with it
    grade = Conditioner(mods)
    drive = _to_m(LineString(road("way/423471649")))
    walk_m = _to_m(LineString(walk))
    knots, z = np.linspace(0, walk_m.length, 9), []
    for q in knots:
        c = drive.interpolate(drive.project(walk_m.interpolate(q)))
        lonlat_ = (c.x / MX + 127.08, c.y / MY + LAT_C)
        z.append(float(grade(*lonlat_, dtm_raw.sample(*lonlat_))) + 0.1)
    mods.append(_profile("woojungwon-drive-walk", walk, list(zip(knots, z)), 1.7, 1.6, "Footpath beside the ramp (street view, June 2026)", taper=(2, 2)))
    # Engineering road: climbs along the north side of the turf, runs level past the annex, and drops along the courts
    lane = road(ENGINEERING_ROAD)
    s = _stations(lane)
    mods.append(_profile("engineering-road", lane, [(0, GATE_LEVEL - 0.1), (s[1], GATE_LEVEL - 0.1), (s[2], ENGINEERING_LEVEL),
                         (s[6], ENGINEERING_LEVEL), (s[7] - 12, GATE_LEVEL - 0.2), (s[7], GATE_LEVEL - 0.2)], 5.6, 4.5,
                         "Climbs beside the turf, level above it in front of the Engineering annex (user), down again beside the tennis courts", taper=(6, 6)))
    bank = _to_m(LineString(ENGINEERING_BANK)).length
    mods.append(_profile("engineering-bank", ENGINEERING_BANK, [(0, turf_level), (BANK_FOOT, turf_level + 0.05), (bank - 1.7, ENGINEERING_LEVEL),
                         (bank, ENGINEERING_LEVEL)], BANK_HALF, 4.0,
                         "Stand and grass banks climbing from the turf to the Engineering road (aerial photograph, folder 05)", taper=(0.5, 0.5)))
    # drives climb evenly past both ends of the annex to the car park in front of the main entrance (photographs, user)
    length = annex_length()
    for name, s0, s1, t0, t1, z in (("annex-site", -1.0, length + 1.0, -9.0, 26.5, ANNEX_FLOOR),
                                    ("engineering-car-park", -13.6, length + 7.4, 27.5, 52.5, CAR_PARK_LEVEL)):
        ring = [annex_point(*q) for q in ((s0, t0), (s1, t0), (s1, t1), (s0, t1), (s0, t0))]
        mods.append({"type": "grade", "id": name, "ring": ring, "height_m": z, "ramp_m": 0.8, "status": "estimated",
                     "source": "level ground between the Engineering road and the main entrance (user, photographs)"})
    for name, sc, half in (("engineering-drive-north", -7.3, 6.0), ("engineering-drive-south", length + 4.2, 3.0)):
        mods.append(_profile(name, [annex_point(sc, -9.0), annex_point(sc, 33.0)],
                             [(0, ENGINEERING_LEVEL), (4, ENGINEERING_LEVEL), (42, CAR_PARK_LEVEL)], half, 0.9,
                             "Sloped drive between the annex and the Engineering building (user, photographs)", taper=(1, 1)))
    plaza_edge = turf_level + 0.1
    court = [STAIR_COURT[0], [round(STAIR_COURT[1][0] + 3.5 / MX, 7), STAIR_COURT[1][1]]]      # level from the top step to the footpath
    mods.append(_profile("turf-engineering-stair", court, [(0, plaza_edge), (_to_m(LineString(STAIR_COURT)).length, ENGINEERING_LEVEL), (20, ENGINEERING_LEVEL)], 11.0, 3.0,
                         "Stepped court on the Engineering side of the brick plaza (folder 05 overhead photograph)", taper=(0.5, 0.5)))
    from plaza_layout import LENGTH, lonlat
    mods.append(_profile("philosophers-square", [lonlat(3, 0), lonlat(LENGTH + 4, 0)],
                         [(0, 71.9), (13, 71.7), (55, 71.5), (145, 71.1), (188, 70.6), (198, 70.2)], 49.0, 9.0,
                         "Near-level paved square below the library stairs, photographs in reference folder 25", taper=(1, 5)))
    stair_lower = current(*WOOJUNGWON_STAIR[0], dtm_raw.sample(*WOOJUNGWON_STAIR[0]))
    walk_m = _to_m(LineString(WOOJUNGWON_WALK))
    stations = np.r_[0, np.cumsum(np.linalg.norm(np.diff(np.asarray(walk_m.coords), axis=0), axis=1))]
    walk_z = [current(*p, dtm_raw.sample(*p)) for p in WOOJUNGWON_WALK]
    walk_z[1:4] = [stair_lower, stair_lower + WOOJUNGWON_STAIR_RISE, max(walk_z[3], stair_lower + WOOJUNGWON_STAIR_RISE + 0.5)]
    mods.append(_profile("woojungwon-foreign-languages-walk", WOOJUNGWON_WALK, list(zip(stations, walk_z)),
                         WOOJUNGWON_STAIR_W / 2, 2.5,
                         "Woojungwon lot stair in the street view of July 2026 and the university barrier-free map; alignment and rise estimated",
                         taper=(2, 4)))
    top = stadium.heights(lambda lon, lat: current(lon, lat, dtm_raw.sample(lon, lat)))
    mods.append({"type": "stadium", "id": stadium.ID, "ring": _rings(shapely.transform(stadium.plan()["rim"], lambda c: np.column_stack([c[:, 0] / MX + 127.08, c[:, 1] / MY + LAT_C])))[0],
                 "field_m": stadium.FIELD, "top_m": [round(float(v), 2) for v in top], "status": "estimated",
                 "source": "street views of 2010 and 2024, 13 reference photos, aerial imagery; pitch about 2 m below the path on the north and west, ten steps up to the lower road in the south; levels estimated"})
    r, field = STADIUM_RAMP, stadium.FIELD
    x, y = _to_m(Point(r["p"])).coords[0]
    way = [[round((x + r["axis"][0] * s) / MX + 127.08, 8), round((y + r["axis"][1] * s) / MY + LAT_C, 8)] for s in (0, r["length"])]
    mods.append(_profile("stadium-ramp", way, [(0, current(*way[0], dtm_raw.sample(*way[0]))), (r["length"] - 1, field), (r["length"], field)], r["half"] + 0.3, 0.8,
                         "Ramp to the stadium between low walls (street view, 2010); gradient estimated", taper=(3, 1)))
    mods.append({"type": "grade", "id": "emart24-forecourt", "height_m": 63.35, "ramp_m": 2.2, "status": "estimated",
                 "ring": [[127.077725, 37.246548], [127.077880, 37.246438], [127.077835, 37.246300], [127.077745, 37.246330], [127.077640, 37.246500], [127.077725, 37.246548]],
                 "source": "Shops open level with the Woojeongwon corner (street view, June 2026)"})
    mods.append({"type": "grade", "id": "student-union-forecourt", "ring": FORECOURT["ring"], "height_m": FORECOURT["level"], "ramp_m": 4.4, "status": "estimated",
                 "source": "Level forecourt a little above the library park, held by a rock terrace (user, street view of July 2026)"})
    for name, half in (("student-union-stair", 5.4), ("electronics-stair", 1.3)):
        f = FLIGHTS[name]
        run = np.r_[0, np.cumsum(np.linalg.norm(np.diff(np.asarray(_to_m(LineString(f["c"])).coords), axis=0), axis=1))]
        mods.append(_profile(name, f["c"], list(zip(run, np.array(f["z"]) - 0.45)), half, 2.6, "Stair in the street views of July 2026; rise and position estimated", taper=(0.4, 0.4)))
    rim = read_json(ROOT / "scripts" / "street_fixes.json")["ways"]["way/9000000001"]["xy"]
    mods.append(_profile("theatre-rim-road", [_deg(*p) for p in rim], [(0, 74.7), (9, 75.9), (61, 85.2), (80, RIM_LEVEL), (200, RIM_LEVEL)], 3.3, 4.0,
                         "Steep road up to the rim of the theatre, level behind the seats (street views of 2020 and 2024)", taper=(3, 1)))
    # the shoulders of the roads and banks beside the turf and two tennis areas must not lift their edges
    mods += [{**mod, "ramp_m": 0.8} for mod in mods if mod["id"] in ("way/326869014", "way/455725380", "way/829334052")]
    from street_objects import ramp_mods
    mods += ramp_mods()
    return mods


class Conditioner:
    """Vectorised application of the mods to DTM samples (orthometric heights)."""

    def __init__(self, mods):
        self.items = []
        for m in mods:
            if m["type"] in ("grade", "level"):
                g = _to_m(Polygon(m["ring"]))
                reach = m["ramp_m"] if m["type"] == "grade" else 0
                w, s, e, n = g.bounds
                self.items.append((m, g, g.boundary, (w - reach, s - reach, e + reach, n + reach)))
            elif m["type"] == "platform":
                g = _to_m(unary_union([Polygon(r) for r in m["rings"]]))
                reach = 40.0 / max(m["slope"], 1e-3)          # the cut slope never needs to run further than this
                b = g.bounds
                self.items.append((m, g, g.boundary, (b[0] - reach, b[1] - reach, b[2] + reach, b[3] + reach)))
            elif m["type"] == "stadium":
                w, s, e, n = _to_m(Polygon(m["ring"])).bounds
                self.items.append((m, None, None, (w - 45, s - 30, e + 60, n + 20)))
            elif m["type"] == "profile":
                g = _to_m(LineString([p[:2] for p in m["points"]]))
                w, s, e, n = g.bounds
                reach = m["width_m"] + m["ramp_m"]
                self.items.append((m, g, None, (w - reach, s - reach, e + reach, n + reach)))

    def __call__(self, lon, lat, z):
        lon = np.asarray(lon, float); lat = np.asarray(lat, float); z = np.array(z, float)
        shape_ = z.shape
        x = ((lon - 127.08) * MX).ravel(); y = ((lat - LAT_C) * MY).ravel(); zz = z.ravel()
        for m, g, bnd, (bx0, by0, bx1, by1) in self.items:
            sel = np.nonzero((x >= bx0) & (x <= bx1) & (y >= by0) & (y <= by1))[0]
            if not len(sel):
                continue
            px, py = x[sel], y[sel]
            if m["type"] == "stadium":
                zz[sel] = stadium.ground(x[sel], y[sel], zz[sel], np.array(m["top_m"]))
                continue
            if m["type"] == "profile":
                pts = shapely.points(px, py)
                station = shapely.line_locate_point(g, pts)
                along = np.r_[0, np.cumsum(np.linalg.norm(np.diff(np.asarray(g.coords), axis=0), axis=1))]
                d = shapely.distance(g, pts)
                left, right = m["taper_m"]
                t = np.clip(np.minimum.reduce([(m["width_m"] + m["ramp_m"] - d) / m["ramp_m"],
                                              station / left, (along[-1] - station) / right]), 0, 1)
                height = np.interp(station, along, [pt[2] for pt in m["points"]]) - np.minimum(d, m["width_m"]) * m["crown"]
                weight = t * t * (3 - 2 * t)
                zz[sel] += weight * (height - zz[sel])
                continue
            ins = shapely.contains_xy(g, px, py)
            d = shapely.distance(bnd, shapely.points(px, py))
            v = zz[sel]
            if m["type"] == "platform":
                cap = np.where(ins, m["level_m"], m["level_m"] + m["slope"] * d)
                zz[sel] = np.minimum(v, cap)
            else:
                if m["type"] == "grade":
                    t = np.where(ins, 1, np.clip(1 - d / m["ramp_m"], 0, 1))
                else:
                    t = np.where(ins, np.clip(d / m["ramp_m"], 0, 1), 0)
                weight = t * t * (3 - 2 * t)
                zz[sel] = v + weight * (m["height_m"] - v)
        return zz.reshape(shape_) if shape_ else float(zz[0])


def load_conditioner():
    p = WEB_DATA / "terrain" / "terrain_mods.json"
    if not p.exists():
        return None
    mods = read_json(p).get("base", [])
    return Conditioner(mods) if mods else None


def write_surface(base, details=None):
    """Publish the finished ground grid and its overlays for the viewer."""
    import gzip
    from campus_terrain import CampusGround
    from dem import load
    from build_terrain import write_overlays

    target = WEB_DATA / "terrain" / "terrain_mods.json"
    pads = [{**pad, "id": oid} for oid, model in (details or {}).get("photo_buildings", {}).items()
            for pad in model.get("terrain_mods", [])]
    mods = base + pads
    write_json(target, {
        "note": "Estimated local grades on top of the corrected campus ground (record only: dtm.bin.gz already "
                "contains them). 'mods' adds the photo-derived entrance aprons to 'base'.",
        "base": base, "mods": mods}, compact=True)
    dtm_raw, _ = load(raw=True)
    ground = CampusGround(dtm_raw)
    h = ground.h
    rows, cols = ground.z.shape
    w, s = 127.08 + ground.x0 / MX, LAT_C + ground.y0 / MY
    e, n = w + (cols - 1) * h / MX, s + (rows - 1) * h / MY
    x, y = np.meshgrid(np.linspace(w, e, cols), np.linspace(n, s, rows))
    z = Conditioner(mods)(x, y, ground.sample(x, y))
    if details:
        z = clear_structures(z, x, y, details)
    offset = math.floor(float(z.min())) - 1.0
    q = np.round((z - offset) / 0.01).astype(np.int32)
    # deltas along each row (first column: along the column) compress ~5x better than plain heights
    dq = np.diff(q, axis=1, prepend=0)
    dq[:, 0] = np.diff(q[:, 0], prepend=0)
    (target.with_name("dtm.bin.gz")).write_bytes(gzip.compress(dq.astype("<i2").tobytes(), 9, mtime=0))
    meta_p = target.with_name("dtm.json")
    meta = read_json(meta_p)
    meta.update({
        "description": "Campus ground (orthometric, EGM2008): FABDEM V1-2 with building/canopy residue removed, graded roads, "
                       "lots and building platforms (scripts/campus_terrain.py) and local grades from photographs (estimated)",
        "format": "gzip of int16 little-endian deltas along each row (column 0: along the column), row 0 = north edge; "
                  "height = value*scale + offset",
        "rows": rows, "cols": cols, "west": w, "south": s, "east": e, "north": n,
        "dlon": (e - w) / (cols - 1), "dlat": (n - s) / (rows - 1), "scale": 0.01, "offset": offset,
        "quantisation_error_max_m": 0.005, "spacing_m": {"x": h, "y": h},
        "stats": {"min": round(float(z.min()), 2), "max": round(float(z.max()), 2), "mean": round(float(z.mean()), 2)},
    })
    meta["overlays"] = write_overlays(z, w, s, e, n, (e - w) * MX / (cols - 1),
                                     (n - s) * MY / (rows - 1), target.parent, width=cols)
    meta["overlays"]["conditioned"] = True
    write_json(meta_p, meta)


def clear_structures(z, lon, lat, details):
    """Last word on the published ground: nothing rises above a building's floor inside its walls, or through the pond."""
    z = z.copy()
    X, Y = (lon - 127.08) * MX, (lat - LAT_C) * MY
    cuts = [(shapely.geometry.shape(f["geometry"]), f["properties"]["ground_min_m"], -1.8 if f["properties"]["id"] == "way/455725718" else 1.6)      # its car park keeps its own grade
            for f in read_json(MODEL_DATA / "buildings.geojson")["features"]
            if f["properties"]["in_campus"] and f["properties"]["id"] != details.get("theatre", {}).get("id")]
    pond = details.get("theatre", {}).get("pond")
    if pond and pond["coords"]:
        cuts.append((Polygon(pond["coords"]), pond["ground_mean_m"] - 0.5, -1.0))
    from build_ground import stair_court_cuts      # late import: build_ground imports this module's constants
    cuts += stair_court_cuts()
    for g, level, margin in cuts:
        m = shapely.contains_xy(_to_m(g).buffer(margin, join_style=2), X, Y)
        z[m] = np.minimum(z[m], level)
    return z


def main():
    from campus_terrain import CampusGround
    from dem import load
    base = build(CampusGround(load(raw=True)[0]))
    write_surface(base)
    for mod in base:
        print("terrain grade", mod["type"], mod["id"], mod.get("height_m", mod.get("field_m", mod.get("level_m"))))


if __name__ == "__main__":
    main()
