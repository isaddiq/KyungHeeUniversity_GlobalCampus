"""People, buses and parked cars that give the campus its scale: web/data/life.json.

Everything here is ILLUSTRATIVE. Bus bays follow winter aerial imagery and the photographs in reference folder 26
(red-and-white wide-area buses waiting beside 예술·디자인대학관); route numbers are those seen in the photographs or named
by a resident. People are generic figures on mapped paths. Parked cars are placed at random in the mapped car parks.
"""
from __future__ import annotations

import heapq
import math

import numpy as np
import plaza_layout
import shapely
import shapely.ops
from build_ground import MX, MY, TERMINUS_LOTS, coords, d, m
from common import MODEL_DATA, WEB_DATA, read_json, write_json
from shapely.geometry import LineString, Point, Polygon, shape
from shapely.ops import unary_union

ROUTES = ["M5107", "5100", "7000", "1112", ""]            # last one: green bus, number not legible in the photograph
STOP = [127.08262, 37.24123]
MAIN_DRIVE, AVENUE, RING, ENGINEERING = "way/764171420", "way/326869059", "way/164635797", "way/455725472"


def buses():
    """lon, lat, heading (degrees), route index"""
    out = [[127.08256 + k * 0.0000835, 37.241015, 42, (0, 1, 1, 0, 2, 1, 0, 3, 1)[k]] for k in range(9)]
    out += [[127.08459, 37.24047 + k * 0.0000535, 263, (2, 2, 1, 3, 4, 2, 1, 0, 2)[k]] for k in range(9)]
    out += [[127.08474, 37.24034, 104, 1], [127.08502, 37.24083, 2, 3], [127.08567, 37.24071, 262, 0], [127.08567, 37.24061, 262, 1]]
    return out


def shortest_path(lines, a, b):
    """Dijkstra over road vertices (degrees), from the vertex nearest to a to the vertex nearest to b."""
    dist = lambda p, q: math.hypot((p[0] - q[0]) * MX, (p[1] - q[1]) * MY)
    graph = {}
    for f in lines:
        c = [tuple(p[:2]) for p in f["geometry"]["coordinates"]]
        for p, q in zip(c, c[1:]):
            graph.setdefault(p, []).append(q)
            graph.setdefault(q, []).append(p)
    start, goal = (min(graph, key=lambda p: dist(p, t)) for t in (a, b))
    best, before, queue = {start: 0.0}, {}, [(0.0, start)]
    while queue:
        cost, p = heapq.heappop(queue)
        if p == goal:
            break
        for q in graph[p]:
            c = cost + dist(p, q)
            if c < best.get(q, math.inf):
                best[q], before[q] = c, p
                heapq.heappush(queue, (c, q))
    path = [goal]
    while path[-1] != start:
        path.append(before[path[-1]])
    return path[::-1]


def main():
    rng = np.random.default_rng(1949)
    roads = {f["properties"]["id"]: f for f in read_json(MODEL_DATA / "roads.geojson")["features"] if f["geometry"]["type"] == "LineString"}
    land = [f for f in read_json(MODEL_DATA / "landcover.geojson")["features"] if f["properties"]["in_campus"]]
    built = unary_union([m(shape(f["geometry"])) for f in read_json(MODEL_DATA / "buildings.geojson")["features"] if f["properties"]["in_campus"]])
    line = lambda oid: m(shape(roads[oid]["geometry"]))
    ll = lambda g: coords(d(g))
    P = lambda *pts: m(LineString([plaza_layout.lonlat(*p) for p in pts]))

    # ---- walking routes: polyline, number of people
    walks = []

    def walk(g, n):
        for part in ([g] if g.geom_type == "LineString" else g.geoms):
            part = part.segmentize(8.0)
            if part.length > 12 and not part.intersects(built.buffer(0.4)):
                walks.append({"c": ll(part), "n": max(1, round(n * part.length / g.length))})

    drive, ring, lane = line(MAIN_DRIVE), line(RING), line(ENGINEERING)
    for off in (6.3, -6.3):
        walk(drive.offset_curve(off), 15)
        walk(ring.offset_curve(off), 16)
    walk(shapely.ops.substring(lane, 100, 290).offset_curve(-4.6), 8)
    avenue = shapely.ops.substring(line(AVENUE), 6, 170)
    for off in (-2.6, -1.0, 1.2, 2.7):
        walk(avenue.offset_curve(off), 9)
    for pts, n in (([(24, 19.4), (152, 19.4)], 9), ([(24, -18.6), (152, -18.6)], 9), ([(27.5, -42), (27.5, 45)], 8), ([(30, 2), (68, 2)], 4),
                   ([(155, 21), (178, 38), (192, 51)], 5), ([(155, -20), (177, -40), (191, -54)], 5), ([(152, -14), (152, 17)], 4),
                   ([(143, 12.4), (193, 12.4)], 4), ([(143, -12.5), (193, -12.5)], 4), ([(101.5, 19), (101.5, 46)], 2), ([(99, -19), (99, -43)], 2)):
        walk(P(*pts), n)
    for f in roads.values():
        p = f["properties"]
        if p["in_campus"] and p["highway"] in ("footway", "pedestrian") and p.get("tunnel") not in ("yes", "building_passage"):
            g = m(shape(f["geometry"]))
            if g.length > 35 and not g.intersects(P((0, 0), (195, 0)).buffer(52)):
                walk(g, max(1, round(g.length / 45)))
    gate = [(127.07822, 37.24738), (127.07838, 37.24715), (127.07868, 37.24712), (127.07882, 37.24738)]
    walk(m(LineString(gate)), 6)
    walk(m(LineString([(127.07906, 37.24601), (127.07955, 37.24603)])), 3)

    # ---- people standing or talking in small groups: lon, lat, heading
    stand = []

    def group(lon, lat, n, r=0.8):
        a0 = rng.uniform(0, 6.28)
        for k in range(n):
            a = a0 + k * 6.283 / n
            stand.append([round(lon + r * math.cos(a) / MX, 7), round(lat + r * math.sin(a) / MY, 7), round(math.degrees(math.atan2(-math.cos(a), -math.sin(a))) % 360)])

    for u, v, n in ((69, -5, 4), (70.5, 9, 3), (110, 17.5, 2), (112, -15, 3), (146, 6, 4), (141, 20, 2), (23, 3, 3), (45, -1, 2), (170, 12, 2), (60, 20, 3), (155, -28, 3)):
        group(*plaza_layout.lonlat(u, v), n)
    for k in range(12):                                                      # queue at the bus stop
        stand.append([round(STOP[0] + k * 1.0 / MX + rng.normal(0, .15) / MX, 7), round(STOP[1] + rng.normal(0, .25) / MY, 7), int(rng.choice([170, 180, 195, 90]))])
    for lon, lat, n in ((127.07838, 37.24720, 3), (127.07861, 37.24728, 2), (127.07886, 37.24600, 3), (127.0797, 37.24648, 3), (127.07972, 37.24638, 2), (127.08335, 37.24175, 3)):
        group(lon, lat, n)

    # ---- parked cars
    bays = [Point(m(Point(b[:2]))).buffer(9) for b in buses()]
    keep_out = unary_union([built.buffer(1.5), *bays, *[m(shape(f["geometry"])).buffer(1) for f in land if f["properties"]["class"] == "sport"],
                            *[m(shape(f["geometry"])).buffer(3.2) for f in roads.values() if f["properties"]["in_campus"]]])
    cars = []
    lots = [m(shape(f["geometry"])) for f in land if f["properties"]["class"] == "parking"] + [m(shapely.box(*q)) for q in TERMINUS_LOTS[:1]]
    for g in lots:
        q = list(g.minimum_rotated_rectangle.exterior.coords)
        e = [(q[1][0] - q[0][0], q[1][1] - q[0][1]), (q[2][0] - q[1][0], q[2][1] - q[1][1])]
        long_, short = sorted(e, key=lambda v: -math.hypot(*v))
        L, W = math.hypot(*long_), math.hypot(*short)
        a, b = np.array(long_) / L, np.array(short) / W
        c = np.array(g.minimum_rotated_rectangle.centroid.coords[0])
        rows, y = [], -W / 2 + 2.6
        while y < W / 2 - 2:                                                 # stall, aisle, two stalls, aisle ...
            rows.append((y, 1)); rows.append((y + 11.4, -1)); y += 16.6
        fill = 0.62 if g.area > 3000 else 0.5
        for y, side in rows:
            for x in np.arange(-L / 2 + 1.6, L / 2 - 1.4, 2.55):
                p = Point(c + a * x + b * y)
                if rng.random() < fill and g.contains(p.buffer(2.0)) and not keep_out.contains(p):
                    v = b * side * (1 if rng.random() < .7 else -1)
                    cars.append([*coords(d(p))[0], round(math.degrees(math.atan2(v[0], v[1])) % 360)])
    rng.shuffle(cars)
    # along the Engineering road and the sloped drive beside the annex (street view, July 2026)
    from terrain_mods import annex_length, annex_point
    row = [(-2.9, t, 270) for t in np.arange(0, 27, 5.6)] + [(s, -5.2, 178) for s in np.arange(4, annex_length() - 2, 6.2)]
    row += [(s, 30.4, 262) for s in np.arange(-10, annex_length() + 5, 2.9)]                       # nose to the slope in front of the entrance
    # forecourts in the street views of July 2026 (m from 127.08 E, 37.2424 N): 학생회관, 생명과학대학, 국제·경영대학관, 전자정보대학관
    spot = lambda x, y, h: ([round(127.08 + x / MX, 7), round(37.2424 + y / MY, 7)], h)
    fore = [spot(x, -97.6, 0) for x in np.arange(-8, 48, 2.6) if not 14 < x < 19] + [spot(x, -79.6, 180) for x in np.arange(39.5, 51, 2.6)]
    fore += [spot(x, 75.4, 0) for x in np.arange(83, 150, 2.6)] + [spot(x, 84.4, 180) for x in np.arange(80, 150, 2.6)]
    fore += [spot(x, -72.6, 0) for x in np.arange(79, 104, 2.6)] + [spot(x, -273.9, 90) for x in np.arange(270, 292, 5.4)]
    # cars on the edge of the running track and under the trees along the path round it (photographs, 2025)
    import stadium as site
    lower_road = m(site.degrees(site.lane_area(2.5)))
    track = m(shape(next(f for f in land if f["properties"]["id"] == "way/455725379")["geometry"]))
    c0 = track.centroid
    stadium = []
    for off, step, turn in ((-3.6, 2.75, 90), (site.OUTSET + 3.0, 5.9, 0)):
        edge = track.buffer(off).exterior
        for s in np.arange(0, edge.length, step):
            p, q = edge.interpolate(s), edge.interpolate((s + 1) % edge.length)
            if (p.x < c0.x - 20 or p.y > c0.y + 62) and p.x < c0.x + 24 and p.y > c0.y - 35 and not lower_road.contains(p) and rng.random() < .8:
                h = math.degrees(math.atan2(q.x - p.x, q.y - p.y)) + turn
                stadium.append([*coords(d(p))[0], round(h % 360)])
    cars[:0] = stadium
    cars[:0] = [[*annex_point(s, t), h] for s, t, h in row if rng.random() < .85]
    cars[:0] = [[*p, h] for p, h in fore if rng.random() < .8 and not built.buffer(2.0).contains(m(Point(p)))]

    # ---- the way a bus takes from the gate to the stop, driven on the right
    loop = shortest_path([f for f in roads.values() if f["properties"]["in_campus"] and f["properties"]["highway"] == "service"],
                          list(shape(roads[MAIN_DRIVE]["geometry"]).coords)[-1], STOP)
    centre = m(LineString(loop))
    out_, back = centre.offset_curve(-2.1), centre.offset_curve(2.1)
    circuit = LineString([*out_.coords, *reversed(back.coords)] if Point(out_.coords[0]).distance(Point(centre.coords[0])) < 9 else [*centre.coords])
    write_json(WEB_DATA / "life.json", {
        "note": "Illustrative life on campus: generic people on mapped paths, buses at the bays seen on aerial imagery, random parked cars.",
        "routes": ROUTES, "walks": walks, "standing": stand, "buses": [[round(x, 7), round(y, 7), h, r] for x, y, h, r in buses()],
        "cars": cars[:360], "circuit": ll(circuit.segmentize(10.0))}, compact=True)
    print("walkers", sum(w["n"] for w in walks), "on", len(walks), "paths; standing", len(stand), "buses", len(buses()), "cars", min(360, len(cars)),
          f"circuit {circuit.length:.0f} m, bytes", (WEB_DATA / "life.json").stat().st_size)


if __name__ == "__main__":
    main()
