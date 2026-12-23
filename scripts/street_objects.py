"""Street furniture seen in the street views of July 2026 and the campus photographs: the two ramps to the car park under the
turf and tennis courts, green railings, lanterns, flower bowls, bus shelters and the steel globe in Renaissance Park.
Positions are read from aerial imagery and the views; sizes are estimated."""
from __future__ import annotations

import math

from shapely.geometry import LineString, Point, Polygon, shape

import stadium
from common import MODEL_DATA, WEB_DATA, read_json

LAT_C, LON_C = 37.2424, 127.08
MX, MY = 111_320.0 * math.cos(math.radians(LAT_C)), 110_950.0
MAIN_ROAD = "way/764171420"
SOURCE = "street view of July 2026 and aerial imagery; position and size estimated"
# start at the road, direction (east, north), length, half width, road level, floor at the portal
RAMPS = {
    "parking-ramp-south": {"p": (127.078655, 37.245556), "axis": (1.0, 0.004), "length": 30.0, "half": 2.2, "top": 69.25, "floor": 66.1},
    "parking-ramp-north": {"p": (127.078915, 37.247005), "axis": (0.032, -0.9995), "length": 27.0, "half": 3.0, "top": 69.35, "floor": 66.2},
}
VERGE = 2.35                     # lawn between the carriageway of the boulevard and its railing (m)


def deg(x, y):
    return [round(LON_C + x / MX, 7), round(LAT_C + y / MY, 7)]


def met(lon, lat):
    return (lon - LON_C) * MX, (lat - LAT_C) * MY


def ramp_mods():
    """Ground cut 0.45 m below the ramp floor (the floor itself is part of the model)."""
    out = []
    for name, r in RAMPS.items():
        x, y = met(*r["p"])
        ends = [deg(x + r["axis"][0] * s, y + r["axis"][1] * s) for s in (0, 3, r["length"] + 0.4)]
        z = [r["top"], r["top"] - (r["top"] - r["floor"]) * 3 / r["length"] - 0.45, r["floor"] - 0.45]
        out.append({"type": "profile", "id": name, "points": [[*p, round(h, 2)] for p, h in zip(ends, z)], "width_m": r["half"] + 0.6, "ramp_m": 0.8,
                    "taper_m": [1.0, 0.1], "crown": 0, "status": "estimated", "source": SOURCE})
    return out


def objects():
    out = []

    def add(kind, name, **kw):
        out.append({"k": kind, "id": name, **kw, "source": SOURCE})

    for name, r in RAMPS.items():
        add("parking_ramp", name, p=list(r["p"]), axis=list(r["axis"]), length=r["length"], half=r["half"], drop=round(r["top"] - r["floor"], 2))
    roads = {f["properties"]["id"]: f for f in read_json(MODEL_DATA / "roads.geojson")["features"] if f["geometry"]["type"] == "LineString"}
    line = lambda oid: LineString([met(*p[:2]) for p in shape(roads[oid]["geometry"]).coords])
    main = line(MAIN_ROAD)
    others = [line(k).buffer(f["properties"]["width_m"] / 2 + 3.4) for k, f in roads.items() if k != MAIN_ROAD and f["properties"]["highway"] not in ("steps", "footway", "path")]
    w = roads[MAIN_ROAD]["properties"]["width_m"] / 2
    end = main.length - 47                                                   # the gate paving starts here
    for side in (1, -1):
        rail = main.offset_curve(side * (w + 0.2 + VERGE))
        lamp = main.offset_curve(side * (w + 0.55 + VERGE))
        run, s = [], 14.0
        while s <= end:                                                      # railing panels, open at every junction
            p = rail.interpolate(s)
            if any(o.contains(p) for o in others):
                if len(run) > 1:
                    add("railing", f"railing-{side}-{len(out)}", c=run)
                run = []
            else:
                run.append(deg(p.x, p.y))
            s += 4.0
        if len(run) > 1:
            add("railing", f"railing-{side}-{len(out)}", c=run)
        for k, s in enumerate(range(26 if side > 0 else 40, int(end), 28)):
            p = lamp.interpolate(s)
            if not any(o.contains(p) for o in others):
                add("lamp", f"lamp-{side}-{k}", p=deg(p.x, p.y), axis=[1, 0], banner=k % 2, col="#6b4f3e")
    for k, p in enumerate(((127.078430, 37.246318), (127.078432, 37.246192))):   # the red pair at the drive down to Woojeongwon
        add("lamp", f"lamp-woojungwon-{k}", p=list(p), axis=[1, 0], banner=0, col="#a5402f")
    from terrain_mods import STADIUM_RAMP, WOOJUNGWON_STAIR, annex_point
    for k, s in enumerate((6, 34, 62)):                                       # red lanterns along the car park at the 공과대학관 entrance
        add("lamp", f"lamp-engineering-{k}", p=annex_point(s, 27.4), axis=[1, 0], banner=0, col="#a5402f")
    for k, s in enumerate((20, 47)):
        add("flower_bowl", f"bowl-engineering-{k}", p=annex_point(s, 46.5))
    # boulders and clipped shrubs on the bank between Woojeongwon's car park and the boulevard
    lot = next(f for f in read_json(MODEL_DATA / "landcover.geojson")["features"] if f["properties"]["id"] == "way/829334051")
    ring = LineString([met(*p[:2]) for p in shape(lot["geometry"]).exterior.coords])
    east, stair = ring.bounds[2], LineString([met(*q) for q in WOOJUNGWON_STAIR])
    for row, (off, step) in enumerate(((1.0, 1.7), (2.6, 2.1))):
        edge, s = LineString(shape(Polygon(ring).buffer(off, join_style=2)).exterior.coords), 0.0
        pts = []
        while s < edge.length:
            p = edge.interpolate(s)
            if (p.x > east - 6 or p.y < ring.bounds[1]) and p.x > ring.bounds[0] + 14 and p.distance(stair) > 2.7 and not any(o.buffer(-2.6).contains(p) for o in others):
                pts.append(deg(p.x, p.y))
            s += step
        add("rockery", f"rockery-{row}", p=pts, row=row)
    # boulders down both sides of the stair from Woojeongwon's car park
    a, b = met(*WOOJUNGWON_STAIR[0]), met(*WOOJUNGWON_STAIR[1])
    n = math.dist(a, b)
    ux, uy = (b[0] - a[0]) / n, (b[1] - a[1]) / n
    for side in (1, -1):
        add("rockery", f"rockery-stair-{side}", row=2, p=[deg(a[0] + ux * s - uy * side * t, a[1] + uy * s + ux * side * t) for s in (1.0, 3.0, 5.0, 7.1, 9.2, 11.4, 13.4) for t in (2.7, 4.3, 6.0)])
    # Woojeongwon corner: bicycle shelter with banners, crossing posts (street view, June 2026)
    add("bike_shelter", "bike-shelter", p=[127.07757, 37.246490], axis=[0.9775, -0.211], n=11)
    add("posts", "crossing-posts", p=[[127.077800, 37.246335], [127.077815, 37.246285], [127.077765, 37.246275], [127.07772, 37.246225]])
    add("globe", "renaissance-globe", p=[127.078205, 37.24694], r=1.15)
    # flower bowls: along the kerb inside the gate, and at the Foreign Languages junction
    for k in range(5):
        for lon in (127.078375, 127.078555):
            add("flower_bowl", f"bowl-gate-{k}-{lon}", p=[round(lon - k * 5e-7, 7), round(37.24738 - k * 4.4e-5 - 5e-5, 7)])
    for k, (off, s) in enumerate(((w + 1.6, 6), (w + 1.6, 1), (-w - 1.6, 4), (-w - 1.6, 10))):
        q = main.offset_curve(off).interpolate(s)
        add("flower_bowl", f"bowl-languages-{k}", p=deg(q.x, q.y))
    # 학생회관: pergola behind the parked cars, rocks and clipped shrubs beside the wide stair and on the rock terrace, bowls on the forecourt edge
    add("vine_pergola", "pergola-student-union", p=deg(44.6, -73.6), axis=[1, 0], length=14.4, width=3.6)
    add("rockery", "rockery-union-stair-south", row=1, p=[deg(x, y) for x, y in ((54.5, -93.4), (56, -92), (57.8, -92.6), (57.2, -90.6), (59.3, -91.4), (61, -90.2), (59.6, -89.3), (62.6, -88.6), (61.6, -87.4), (64.6, -86.8), (66.4, -85.2), (55.4, -95.4), (58.6, -94.4), (61.6, -92.4))])
    add("rockery", "rockery-union-stair-north", row=2, p=[deg(x, y) for x, y in ((53.8, -80.6), (55.2, -79.4), (56.6, -80.2), (57.6, -78.6), (59.2, -78.9), (60.8, -77.4), (62.4, -77.2))])
    add("rockery", "rockery-union-terrace", row=0, p=[deg(x, y) for x, y in ((11.4, -103.4), (12.6, -102.6), (13.6, -103.9), (14.4, -102.4), (12.9, -101.6), (15.6, -103.2), (10.2, -102.2))])
    add("shrubs", "shrubs-union-front", r=0.8, h=1.1, p=[deg(x, -83.4) for x in (20.5, 22.6, 24.7, 26.8, 28.6, -20, -17.8, -15.6)])
    for k, x in enumerate((2, 7.5, 19, 24.5, 31)):
        add("flower_bowl", f"bowl-union-{k}", p=deg(x, -99.7))
    for k, (x, y) in enumerate(((66.6, -83.2), (69.4, -81.6))):               # at the head of the stair
        add("flower_bowl", f"bowl-union-stair-{k}", p=deg(x, y))
    from plaza_layout import lonlat                                          # rows across both ends of the library promenade
    for v in (61.0, -60.0):
        for k in range(8):
            add("flower_bowl", f"bowl-library-{'n' if v > 0 else 's'}{k}", p=[round(q, 7) for q in lonlat(19.5 + k * 2.5, v)])
    # planted bank below 전자정보대학관 with the railed stair (street view, July 2026)
    from terrain_mods import FLIGHTS
    foot = LineString([met(*q) for q in FLIGHTS["electronics-stair"]["c"]]).buffer(2.0)
    clear = lambda pts: [deg(x, y) for x, y in pts if not foot.contains(Point(x, y))]
    add("rockery", "rockery-electronics-low", row=1, p=clear([(x, -248.2 - 0.6 * math.sin(x)) for x in range(262, 340, 2)]))
    add("shrubs", "shrubs-electronics", r=1.0, h=1.4, p=clear([(x + 0.8, -250.6 - 0.5 * math.sin(x * 1.7)) for x in range(262, 340, 3)]))
    add("rockery", "rockery-electronics-stair", row=1, p=clear([(296.5, -249), (295.4, -250.6), (297.2, -252.4), (296.2, -254), (298.4, -255.4), (303.6, -251.9), (305.6, -250.6), (304.4, -253.4), (307, -252.4)]))
    for x0, x1 in ((262, 306.6), (311.2, 340)):
        add("edging", f"hedge-electronics-{x0}", c=[deg(x, y) for x, y in ((x0, -245.9), (x1, -245.9), (x1, -245.0), (x0, -245.0), (x0, -245.9))], h=0.55, w=0.9)
    # steps, balustrade, lower road wall and guard rail of the stadium (stadium.py)
    from dem import load
    ground = load()[0]
    rx, ry = met(*STADIUM_RAMP["p"])
    cut = LineString([(rx, ry), (rx + STADIUM_RAMP["axis"][0] * 31, ry + STADIUM_RAMP["axis"][1] * 31)]).buffer(STADIUM_RAMP["half"] + 1.2, cap_style=2)
    out.extend(stadium.objects(ground.sample, cut))
    add("stadium_ramp", "stadium-ramp", **STADIUM_RAMP)
    drive = [(line(k), f["properties"]["width_m"]) for k, f in roads.items() if f["properties"]["in_campus"] and f["properties"]["highway"] in ("service", "tertiary", "residential")]
    built = [shape(f["geometry"]) for f in read_json(MODEL_DATA / "buildings.geojson")["features"] if f["properties"]["in_campus"]]
    for f in read_json(WEB_DATA / "pois.geojson")["features"]:
        if f["properties"]["kind"] != "bus_stop" or not f["properties"]["in_campus"]:
            continue
        p = Point(met(*f["geometry"]["coordinates"][:2]))
        near, width = min(drive, key=lambda q: q[0].distance(p))
        s = near.project(p)
        c, a, b = near.interpolate(s), near.interpolate(max(0, s - 2)), near.interpolate(min(near.length, s + 2))
        L = a.distance(b)
        ux, uy = (b.x - a.x) / L, (b.y - a.y) / L
        side = 1 if -uy * (p.x - c.x) + ux * (p.y - c.y) >= 0 else -1
        q = Point(c.x - uy * side * (width / 2 + 2.0), c.y + ux * side * (width / 2 + 2.0))
        if any(g.distance(Point(deg(q.x, q.y))) * MY < 2.5 for g in built):
            continue
        add("bus_shelter", "bus-shelter-" + f["properties"]["id"][5:], p=deg(q.x, q.y), axis=[round(ux * -side, 5), round(uy * -side, 5)])   # +t = away from the road
    return out
