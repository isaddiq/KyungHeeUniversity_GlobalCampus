"""Ground surfaces + markings for the university grounds (draped on the terrain in the viewer).

Surfaces are based on OSM geometry and site imagery within the campus view:
  roads/paths  : surface strips at their OSM (or class-default) width; centre lines on through roads
  steps        : OSM highway=steps drawn with tread stripes every 0.4 m
  sports       : leisure=pitch/stadium/track filled by surface type; soccer, tennis and basketball line
                 markings laid out to standard dimensions inside each pitch's minimum rotated rectangle
  parking      : amenity=parking asphalt + 2.5 m stall lines along the long edges
  plazas/grass : place=square, landuse=grass/flowerbed ...
Markings are standard-dimension layouts fitted to the mapped outline (illustrative, not surveyed paint).
Output: web/data/ground.json
"""
from __future__ import annotations

import math

from shapely.affinity import affine_transform
from shapely.geometry import LineString, MultiLineString, Point, Polygon, box, shape
from shapely.geometry.polygon import orient
from shapely.ops import substring, unary_union

import plaza_layout
import street_objects
from common import MODEL_DATA, WEB_DATA, read_json, read_osm, write_json

LAT_C = 37.2424
MX = 111_320.0 * math.cos(math.radians(LAT_C))
MY = 110_950.0
O = (127.0818, 37.2427)
TO_M = [MX, 0, 0, MY, -O[0] * MX, -O[1] * MY]
TO_D = [1 / MX, 0, 0, 1 / MY, O[0], O[1]]


def m(g):
    return affine_transform(g, TO_M)


def d(g):
    return affine_transform(g, TO_D)


def coords(g, nd=7):
    return [[round(x, nd), round(y, nd)] for x, y in g.coords]


fills, lines = [], []


def add_fill(poly_m, kind, src):
    poly = d(poly_m)
    for p in ([poly] if poly.geom_type == "Polygon" else getattr(poly, "geoms", [])):
        if p.geom_type == "Polygon" and not p.is_empty:
            fills.append({"k": kind, "src": src, "c": [coords(p.exterior)] + [coords(r) for r in p.interiors]})


def add_line(line_m, kind, w, src=None):
    if line_m.is_empty:
        return
    parts = [line_m] if line_m.geom_type == "LineString" else [g for g in getattr(line_m, "geoms", []) if g.geom_type == "LineString"]
    for ln in parts:
        if ln.length < 0.05:
            continue
        e = {"k": kind, "w": round(w, 2), "c": coords(d(ln))}
        if src:
            e["src"] = src
        lines.append(e)


def rect_frame(poly_m):
    """centre, unit long axis, unit short axis, long length, short length of the min rotated rectangle."""
    r = list(poly_m.minimum_rotated_rectangle.exterior.coords)
    e0 = (r[1][0] - r[0][0], r[1][1] - r[0][1])
    e1 = (r[2][0] - r[1][0], r[2][1] - r[1][1])
    l0, l1 = math.hypot(*e0), math.hypot(*e1)
    if l0 < l1:
        e0, e1, l0, l1 = e1, e0, l1, l0
    c = poly_m.minimum_rotated_rectangle.centroid
    return (c.x, c.y), (e0[0] / l0, e0[1] / l0), (e1[0] / l1, e1[1] / l1), l0, l1


def F(c, ua, ub):
    """local field coords (x along long axis, y along short axis) -> metres"""
    return lambda x, y: (c[0] + ua[0] * x + ub[0] * y, c[1] + ua[1] * x + ub[1] * y)


def rect_line(P, x0, y0, x1, y1):
    return LineString([P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1), P(x0, y0)])


def arc_line(P, cx, cy, r, a0, a1, n=36):
    return LineString([P(cx + r * math.cos(a0 + (a1 - a0) * k / n), cy + r * math.sin(a0 + (a1 - a0) * k / n)) for k in range(n + 1)])


# ---- photo-derived per-feature details (estimated; see docs/MODEL_PROGRESS.md) ----
PLAZA_SURFACE = {"way/1385685748": "brick"}     # 05: terracotta brick around the courts
# Paving around both gate wings, traced from aerial imagery and checked against the ground photos.
# The entrance road takes priority where it passes between the wings.
GATE_PAVING = [
    (127.0779669, 37.2474881), (127.0781922, 37.2474903), (127.0782620, 37.2475159),
    (127.0784470, 37.2475159), (127.0785114, 37.2475116), (127.0785677, 37.2475223),
    (127.0787260, 37.2475543), (127.0788199, 37.2475693), (127.0788494, 37.2474945),
    (127.0788574, 37.2474454), (127.0788628, 37.2473195), (127.0788574, 37.2472340),
    (127.0788145, 37.2471999), (127.0788038, 37.2471615), (127.0788118, 37.2471038),
    (127.0788279, 37.2470632), (127.0784739, 37.2470462), (127.0783719, 37.2470462),
    (127.0782727, 37.2470056), (127.0782459, 37.2470355), (127.0781869, 37.2470675),
    (127.0781010, 37.2470867), (127.0780957, 37.2471550), (127.0780635, 37.2472170),
    (127.0780393, 37.2472960), (127.0780045, 37.2473387), (127.0779964, 37.2473750),
    (127.0779669, 37.2474198),
]
# The south curb of Deogyeong-daero defines the street edge of the gate paving.
GATE_STREET = [
    (127.0772508, 37.2479344), (127.0794797, 37.2479344), (127.0794797, 37.2477038),
    (127.0791927, 37.2476354), (127.0789164, 37.2475799), (127.0788199, 37.2475693),
    (127.0787260, 37.2475543), (127.0785677, 37.2475223), (127.0785114, 37.2475116),
    (127.0784470, 37.2475159), (127.0782620, 37.2475159), (127.0781922, 37.2474903),
    (127.0779669, 37.2474881), (127.0776263, 37.2474796), (127.0772508, 37.2474839),
]
# paved lots east of the outdoor courts, not mapped in OSM (winter aerial imagery): cars, buses, overflow
TERMINUS_LOTS = [(127.08386, 37.24026, 127.08431, 37.24099), (127.08438, 37.24024, 127.08497, 37.24100), (127.08503, 37.24022, 127.08577, 37.24099)]
GATE_CONNECTOR = "way/1224707680"
BB_SCHEME = {"way/585696427": "green", "way/585696429": "green"}          # 05: mint courts, terracotta keys
ENGINEERING_TERRACE = "way/1385685749"
TERRACE_BEDS = {"way/1385685750", "way/1385685751", "way/1385685752"}
TURF_TENNIS = "way/455725380"
OBSERVATORY_PATH = "way/778946322"  # pale paved perimeter visible around the dome
SOCCER_SPECS = {
    # 05 인조잔디구장: striped turf, centre logo, ball-stop nets and the Engineering-side terrace
    "way/326869014": {"stripes": 5.0, "logo": "KHU", "net_h": 6.0, "courts": "way/585696427",
                      "terrace": ENGINEERING_TERRACE},
}
STROKES = {  # letter strokes in a 0.9 x 1.6 box
    "K": [[(0, 0), (0, 1.6)], [(0.9, 1.6), (0, 0.75), (0.9, 0)]],
    "H": [[(0, 0), (0, 1.6)], [(0.9, 0), (0.9, 1.6)], [(0, 0.8), (0.9, 0.8)]],
    "U": [[(0, 1.6), (0, 0.4), (0.15, 0.1), (0.45, 0), (0.75, 0.1), (0.9, 0.4), (0.9, 1.6)]],
}
OBJ_EXTRA = []   # 3D ground objects produced while laying out surfaces (nets and terraces)
STADIUM_SPECS = {
    # 14 대운동장: concrete terrace steps all round the oval, sand running track, natural-grass field
    # with goals at both ends and no railing round the grass (reference photos; user). Draped on the
    # ground grid.
    "way/455725379": {"track": 9.0, "goals": True},
}
import stadium as site
from terrain_mods import (GATE_GROUND, BASKETBALL_COURTS, ENGINEERING_LEVEL, OBSERVATORY_APRON, STADIUM_RAMP, STAIR_COURT,
                          WOOJUNGWON_STAIR, WOOJUNGWON_STAIR_W, WOOJUNGWON_WALK, FLIGHTS, FORECOURT, ROCK_TERRACE)


def _segments(ring_line, tol=1.5):
    """Straight pieces of a (simplified) ring, as [[x,y],[x,y]] pairs in metres."""
    pts = list(ring_line.simplify(tol).coords)
    return [LineString([pts[i], pts[i + 1]]) for i in range(len(pts) - 1) if math.dist(pts[i], pts[i + 1]) > 0.5]


def stadium(src):
    """Pitch and track; the steps, the lower road and the walls round them come from stadium.py."""
    sp, rim = STADIUM_SPECS[src], m(site.degrees(site.plan()["rim"]))
    inner = rim.buffer(-site.STANDS)
    field = inner.buffer(-sp["track"])
    add_fill(rim.difference(inner.buffer(-0.3)), "terrace", src)
    add_fill(inner.difference(field), "sand", src)
    add_fill(field, "field", src)
    add_fill(m(site.degrees(site.lane_area())), "concrete", "stadium-lower-road")
    if sp["goals"]:
        c, ua, ub, L, W = rect_frame(field)
        for sg in (-1, 1):
            gx, gy = c[0] + ua[0] * sg * (L / 2 - 1.0), c[1] + ua[1] * sg * (L / 2 - 1.0)
            lon, lat = d(Point(gx, gy)).coords[0]
            OBJ_EXTRA.append({"k": "goal", "id": src, "p": [round(lon, 7), round(lat, 7)], "axis": [round(ub[0], 4), round(ub[1], 4)]})


def engineering_terrace(land, oid, field_c, ua, ub, field_width):
    """Terraced stairs from the mapped square and planters on the Engineering side of the pitch."""
    # s runs south along the pitch, t runs uphill from its east edge towards Engineering.
    origin = F(field_c, ua, ub)(0, -field_width / 2)
    ax, ay = -ua[0], -ua[1]
    to_local = [ax, ay, -ay, ax, -(ax * origin[0] + ay * origin[1]), ay * origin[0] - ax * origin[1]]
    allow = TERRACE_BEDS | {oid}
    mapped = {f["properties"]["id"]: affine_transform(m(shape(f["geometry"])), to_local)
              for f in land if f["properties"]["id"] in allow}
    if oid not in mapped:
        return
    stairs = mapped[oid]
    gardens = [g for key, g in mapped.items() if key in TERRACE_BEDS]
    pockets = list(stairs.convex_hull.difference(stairs).geoms)
    left, toe, right, crest = stairs.bounds
    surfaces, trees = [], []

    def surface(kind, polygon, sample, lift):
        # Subdivide long treads along the contour so they follow the DTM crossfall.
        if polygon.is_empty:
            return
        xmin, ymin, xmax, ymax = polygon.bounds
        span = math.ceil((xmax - xmin) / 6.0)
        for i in range(span):
            a, b = xmin + (xmax - xmin) * i / span, xmin + (xmax - xmin) * (i + 1) / span
            section = polygon.intersection(box(a, ymin - 1, b, ymax + 1))
            for piece in ([section] if section.geom_type == "Polygon" else section.geoms):
                if piece.geom_type != "Polygon" or piece.area < 0.015:
                    continue
                piece = orient(piece)
                surfaces.append({"k": kind, "t": round(sample, 3) if sample is not None else None, "lift": lift,
                                 "c": [coords(r, 3) for r in (piece.exterior, *piece.interiors)]})

    def inset(polygon, kind, sample, lift, border=0.26):
        inside = polygon.buffer(-border, join_style=2)
        surface("rim", polygon.difference(inside), sample, lift)
        surface(kind, inside, sample, lift - 0.07)

    # Thin pitch-side landing and two low planted inserts visible near the tapered ends.
    foot = Polygon([(-23.6, 0.72), (24.7, 0.72), (26.6, toe + 0.2), (-24.6, toe + 0.2)]).difference(stairs)
    lower_beds = [Polygon([(s - 2.1, 1.05), (s + 2.1, 1.05), (s + 3.45, toe - 0.23),
                           (s - 3.45, toe - 0.23)]) for s in (-20.5, 21.5)]
    surface("landing", foot.difference(unary_union(lower_beds)), toe + 0.15, 0.09)
    for bed in lower_beds:
        inset(bed, "grass", toe + 0.15, 0.25)

    # Paired small triangular stone inserts alternate with the three mapped planted diamonds.
    accents = [Polygon([(s - 2.9, toe + 1.8), (s + 2.9, toe + 1.8), (s, toe + 5.05)])
               for s in (-10.25, 10.5)]
    outline = list(stairs.convex_hull.exterior.coords)
    side_edges = [LineString([a, b]).buffer(0.27, cap_style=2)
                  for a, b in zip(outline, outline[1:]) if abs(a[1] - b[1]) > 2]
    edging = stairs.intersection(unary_union(side_edges))
    surface("rim", edging, None, 0.49)
    stepped = stairs.difference(unary_union([*gardens, *accents, edging]))
    rows = 14
    for i in range(rows):
        down = toe + (crest - toe) * i / rows
        up = toe + (crest - toe) * (i + 1) / rows
        nose = down + 0.17
        surface("nosing", stepped.intersection(box(left, down, right, nose)), up, 0.12)
        surface("tread", stepped.intersection(box(left, nose, right, up)), up, 0.12)
    for bed in gardens:
        inset(bed, "grass", bed.bounds[3] + 0.3, 0.24)
    for accent in accents:
        inset(accent, "stone", accent.bounds[3], 0.22)

    # The upper outline has three triangular notches. Their raised walls hold tree pockets.
    for pocket in pockets:
        sample = pocket.bounds[3]
        inset(pocket, "soil", sample, 0.28, border=0.35)
        p = pocket.centroid
        trees.append({"p": [round(p.x, 3), round(p.y, 3)], "t": round(sample, 3)})
    upper_walk = box(left + 0.6, crest - 1.7, right - 0.6, crest + 3.55).difference(stairs.convex_hull)
    surface("brick", upper_walk, None, 0.13)

    OBJ_EXTRA.append({"k": "terrace", "id": oid, "p": coords(d(Point(origin)))[0],
                      "axis": [round(ax, 8), round(ay, 8)], "surfaces": surfaces, "trees": trees,
                      "source": "OSM terrace and three planter outlines. Treads, additional inserts and landings estimated from KHU aerial and ground photographs."})


def soccer(poly_m, src, land=None):
    c, ua, ub, L, W = rect_frame(poly_m)
    spec = SOCCER_SPECS.get(src)
    if spec and land is not None:
        cg = next((m(shape(f["geometry"])).centroid for f in land if f["properties"]["id"] == spec["courts"]), None)
        if cg is not None and ((cg.x - c[0]) * ub[0] + (cg.y - c[1]) * ub[1]) < 0:
            ub = (-ub[0], -ub[1])                              # +y (short axis) points to the courts
        if ua[0] * ub[1] - ua[1] * ub[0] < 0:
            ua = (-ua[0], -ua[1])                              # right-handed: logo letters must not be mirrored
    P = F(c, ua, ub)
    if spec:
        k = 0
        x = -L / 2
        while x < L / 2:
            if k % 2:
                add_fill(Polygon([P(x, -W / 2), P(x + spec["stripes"], -W / 2), P(x + spec["stripes"], W / 2), P(x, W / 2)]).intersection(poly_m), "turf2", src)
            x += spec["stripes"]; k += 1
        # logo: letters upright for a viewer on the stand side (-y), text along the long axis
        sc, gap = 4.5, 1.3      # letters ~7.2 m tall, text ~15 m: fills the 18.3 m centre circle as in the aerial photo
        tw = len(spec["logo"]) * 0.9 * sc + (len(spec["logo"]) - 1) * gap
        for i, ch in enumerate(spec["logo"]):
            x0 = -tw / 2 + i * (0.9 * sc + gap)
            for stroke in STROKES[ch]:
                add_line(LineString([P(x0 + u * sc, -0.8 * sc + v * sc) for u, v in stroke]), "paint", 0.55)
        # Ball-stop nets behind the goals and lower mesh fencing along both touchlines.
        hl, hw = L / 2 - 0.3, W / 2 - 0.3
        edge = list(rect_line(P, -hl, -hw, hl, hw).coords)
        for a, b, height in zip(edge, edge[1:], (1.55, spec["net_h"], 1.55, spec["net_h"])):
            OBJ_EXTRA.append({"k": "net", "id": src, "c": coords(d(LineString([a, b]))), "h": height})
        if land is not None:
            engineering_terrace(land, spec["terrace"], c, ua, ub, W)
    hl, hw = L / 2 - 1.5, W / 2 - 1.5
    s = min(1.0, (2 * hl) / 105.0, (2 * hw) / 68.0) if hl > 0 and hw > 0 else 1.0
    add_line(rect_line(P, -hl, -hw, hl, hw), "paint", 0.14, src)
    add_line(LineString([P(0, -hw), P(0, hw)]), "paint", 0.14)
    add_line(arc_line(P, 0, 0, 9.15 * s, 0, 2 * math.pi, 48), "paint", 0.14)
    for sg in (-1, 1):
        x = sg * hl
        add_line(LineString([P(x, -20.15 * s), P(x - sg * 16.5 * s, -20.15 * s), P(x - sg * 16.5 * s, 20.15 * s), P(x, 20.15 * s)]), "paint", 0.14)
        add_line(LineString([P(x, -9.16 * s), P(x - sg * 5.5 * s, -9.16 * s), P(x - sg * 5.5 * s, 9.16 * s), P(x, 9.16 * s)]), "paint", 0.14)
        a = math.acos(min(1.0, 5.5 / 9.15))
        add_line(arc_line(P, x - sg * 11 * s, 0, 9.15 * s, (math.pi if sg > 0 else 0) - a, (math.pi if sg > 0 else 0) + a, 16), "paint", 0.14)


TENNIS = {  # surface, number of courts; the courts lie side by side along the longer side of the outline
    TURF_TENNIS: ("hard", 4),                 # aerial panorama 4680: four north-south courts
    "way/829334052": ("clay", 4),             # panorama 4744 and winter aerial: tan clay, four east-west courts, nets in one line
}


def tennis(poly_m, src):
    c, ua, ub, L, W = rect_frame(poly_m)
    surface, n = TENNIS.get(src, ("acrylic", 0))
    if n:
        ua, ub, L, W = ub, ua, W, L
    n = n or max(1, int((W + 3) // 17.0))
    surround, play = {"hard": ("tennis_runoff", "tennis_hard"), "clay": ("clay", "clay_in"), "acrylic": ("court_out", "court_in")}[surface]
    P, pitch = F(c, ua, ub), W / n
    for k in range(n):
        yc = -W / 2 + pitch * (k + 0.5)
        Q = lambda x, y, yc=yc: P(x, y + yc)
        half = min(18.0, L / 2)
        add_fill(Polygon([Q(-half, -pitch / 2), Q(half, -pitch / 2), Q(half, pitch / 2), Q(-half, pitch / 2)]).intersection(poly_m), surround, src)
        add_fill(Polygon([Q(-11.885, -5.485), Q(11.885, -5.485), Q(11.885, 5.485), Q(-11.885, 5.485)]), play, src)
        paint = 0.13 if surface == "clay" else 0.08
        add_line(rect_line(Q, -11.885, -5.485, 11.885, 5.485), "paint", paint)
        for y in (-4.115, 4.115):
            add_line(LineString([Q(-11.885, y), Q(11.885, y)]), "paint", paint)
        for x in (-6.4, 6.4):
            add_line(LineString([Q(x, -4.115), Q(x, 4.115)]), "paint", paint)
        add_line(LineString([Q(-6.4, 0), Q(6.4, 0)]), "paint", paint)
        net = LineString([Q(0, -6.3), Q(0, 6.3)])
        if surface == "acrylic":
            add_line(net, "net", 0.12)
        else:
            OBJ_EXTRA.append({"k": "net", "id": src, "c": coords(d(net)), "h": 0.94, "post_spacing": 14})
    if surface == "acrylic":
        return
    for segment in _segments(poly_m.exterior):
        OBJ_EXTRA.append({"k": "net", "id": src, "c": coords(d(segment)), "h": 3.1, **({"wall": 0.9} if surface == "clay" else {})})
    if surface == "clay":                     # fence between the northern and southern pair, floodlight masts along both sides
        OBJ_EXTRA.append({"k": "net", "id": src, "c": coords(d(LineString([P(-L / 2, 0), P(L / 2, 0)]).intersection(poly_m))), "h": 3.1})
        for x in (-L / 2 + 0.7, L / 2 - 0.7):
            for y in (-W / 2 + 1, -W / 4, W / 4, W / 2 - 1):
                OBJ_EXTRA.append({"k": "mast", "id": src, "p": coords(d(Point(P(x, y))))[0], "h": 9.5, "axis": [round(-math.copysign(ua[0], x), 4), round(-math.copysign(ua[1], x), 4)]})


def stair_frame(s, t):
    """Point s metres uphill and t to the north in the frame of the Engineering stair court."""
    (x0, y0), (x1, y1) = (m(Point(p)).coords[0] for p in STAIR_COURT)
    L = math.hypot(x1 - x0, y1 - y0)
    ux, uy = (x1 - x0) / L, (y1 - y0) / L
    return x0 + ux * s - uy * t, y0 + uy * s + ux * t


STAIR_DEPTH = 3.2          # plaza to the underground car park (estimated)


def stair_court_cuts():
    """Ground kept below the floor of the stair well: (polygon in degrees, level, margin)."""
    turf = next(q["height_m"] for q in read_json(WEB_DATA / "terrain" / "terrain_mods.json")["base"] if q["id"] == "sports-plaza")
    part = lambda a, b, w: d(Polygon([stair_frame(a, -w), stair_frame(b, -w), stair_frame(b, w), stair_frame(a, w)]))
    return [(part(-0.7, 16.8, 5.9), turf - STAIR_DEPTH - 0.3, 0.0)]


def turf_access():
    """Plaza structures registered from the overhead aerial with the turf corners as control points."""
    for name, p, long, wide in [
        ("west", [127.0788814, 37.2459879], 8.8, 2.65),
        ("centre", [127.0791501, 37.2460099], 6.3, 8.9),
    ]:
        OBJ_EXTRA.append({"k": "pergola", "id": "turf-shelter-" + name, "p": p, "axis": [0.03345, -0.99944],
                          "length": long, "width": wide, "open_roof": name == "centre",
                          "source": "KHU aerial panorama 4680; approximate plan registration from the turf corners"})
    (x0, y0), (x1, y1) = (m(Point(p)).coords[0] for p in STAIR_COURT)
    L = math.hypot(x1 - x0, y1 - y0)
    plaza = next(q["height_m"] for q in read_json(WEB_DATA / "terrain" / "terrain_mods.json")["base"] if q["id"] == "sports-plaza")
    OBJ_EXTRA.append({"k": "stair_court", "id": "turf-engineering-stair", "p": STAIR_COURT[0], "level": [round(STAIR_COURT[0][0] - 6 / MX, 7), STAIR_COURT[0][1]], "axis": [round((x1 - x0) / L, 6), round((y1 - y0) / L, 6)],
                      "length": round(L, 2), "rise": round(ENGINEERING_LEVEL - plaza, 2), "depth": STAIR_DEPTH,
                      "source": "overhead photograph in reference folder 05 and winter aerial imagery; dimensions estimated"})
    # The east shelter is replaced by the white pavilion of the Engineering Annex renderings (KHU, 2026): a raised
    # deck at the east end of the plaza with a flat-roofed pavilion, planters, pergola-covered steps down to the
    # west and white pillars along the tennis fence. Anchor = north-east corner of the deck; s runs south.
    OBJ_EXTRA.append({"k": "turf_pavilion", "id": "turf-pavilion", "p": [127.0796398, 37.2460544],
                      "axis": [0.03345, -0.99944], "deck": [14.0, 12.0, 1.2],
                      "source": "Official College of Engineering Annex renderings (KHU, 2026); plan estimated from the turf and court outlines"})


def library_plaza():
    """Paving, lawns and planting beds of 사색의 광장 (plaza_layout.py)."""
    poly = lambda pts: m(Polygon(plaza_layout.ring(pts)))
    rect = plaza_layout.rect
    add_fill(poly(rect(4, 194, -45, 48)), "plaza_stone", PLAZA_ID)
    for v in plaza_layout.BANDS_V:
        for side in (-0.55, 0.55):
            add_fill(poly(rect(20, 157, v + side - 0.16, v + side + 0.16)), "plaza_band", PLAZA_ID)
    for u in plaza_layout.BANDS_U:
        for side in (-0.55, 0.55):
            add_fill(poly(rect(u + side - 0.16, u + side + 0.16, -44, 47)), "plaza_band", PLAZA_ID)
    for g in [*(rect(*r) for r in plaza_layout.LAWNS.values()), *plaza_layout.TRIANGLES.values()]:
        add_fill(poly(g), "lawn", PLAZA_ID)
    for g in plaza_layout.BEDS.values():
        add_fill(poly(rect(*g)), "bed", PLAZA_ID)
    OBJ_EXTRA.extend(plaza_layout.objects())
    OBJ_EXTRA.extend(street_objects.objects())


AVENUE = "way/326869059"       # 벚꽃길: climbs south from the 예술·디자인대학관 car park, in line with its portico
PLAZA_ID = "way/585696477"     # 사색의 광장


def cherry_blossoms(roads, land, clip):
    """Yoshino cherries (왕벚나무) where the spring photographs show them. Rows and sides come from the photographs;
    the spacing and each trunk position are estimated, except the OSM-mapped trunks on the boulevard."""
    by_id = {f["properties"]["id"]: m(shape(f["geometry"])) for f in roads}
    areas = {f["properties"]["id"]: m(shape(f["geometry"])) for f in land}
    buildings = read_json(MODEL_DATA / "buildings.geojson")["features"]
    blocked = unary_union(
        [m(shape(f["geometry"])).buffer(3.2) for f in buildings if f["properties"]["in_campus"]] +
        [m(shape(f["geometry"])).buffer(0.8) for f in land if f["properties"]["in_campus"] and f["properties"]["class"] in ("sport", "parking", "water")] +
        [m(Polygon(plaza_layout.ring(plaza_layout.rect(4, 194, -44.5, 48))))] +
        [by_id[f["properties"]["id"]].buffer(f["properties"]["width_m"] / 2 + 0.9)
         for f in roads if f["properties"]["in_campus"] and f["geometry"]["type"] == "LineString"
         and f["properties"].get("tunnel") not in ("yes", "building_passage")])
    result, placed = [], []

    def add(p, source, tree_id=None, size=1.0):
        if not clip.covers(p) or blocked.covers(p) or any(p.distance(q) < 4.6 for q in placed):
            return
        i = len(placed)
        placed.append(p)
        h = (7.6 + 2.0 * math.sin(i * 4.31)) * size
        result.append({"id": tree_id or f"photo-cherry-{i + 1}", "p": coords(d(p))[0], "h": round(h, 2), "source": source})

    def row(line, offsets, step, source, a=0.0, b=None, size=1.0):
        """A row at each signed offset (m, + = left) from a line, between stations a and b."""
        for k, off in enumerate(offsets):
            e = line.offset_curve(off) if off else line
            for part in ([e] if e.geom_type == "LineString" else e.geoms):
                k0, k1 = a / line.length * part.length, (line.length if b is None else b) / line.length * part.length
                s_ = k0 + (step / 2 if k % 2 else 0.0)
                while s_ < k1:
                    j = len(placed) + k * 17
                    q = part.interpolate(s_)
                    add(Point(q.x + 0.7 * math.sin(j * 2.3), q.y + 0.7 * math.cos(j * 1.7)), source, size=size)
                    s_ += step

    src = "gate boulevard spring photographs (blossoms along both sides)"
    for e in read_osm()["elements"]:
        lon, lat = e.get("lon", 0), e.get("lat", 0)
        if e.get("tags", {}).get("natural") == "tree" and 127.07859 <= lon <= 127.07867 and 37.24574 <= lat <= 37.24669:
            add(m(Point(lon, lat)), src + "; mapped trunk position, species inferred from the row", f"node/{e['id']}")
    row(by_id["way/764171420"], (11.2, -11.2), 7.5, src, 20, 285)

    # OSM order runs from the Art and Design car park uphill: the first ~135 m are the avenue
    row(by_id[AVENUE], (6.3, -6.3, 12.5, -12.5), 6.5, "campus cherry avenue photographs: both sides, closing overhead", 4, 175, 1.12)
    row(by_id["way/326869074"], (5.0, -5.0), 8.0, "amphitheatre approach, continuing the avenue")

    # blossom belts behind the pergolas along both long sides of the plaza (spring aerial from the side)
    for k, v in enumerate((56, 73, 80, -46.5, -53, -66, -73)):
        ends = [plaza_layout.lonlat(u, v) for u in (22, 186 - 4 * (k % 3))]
        row(m(LineString(ends)), (0,), 6.8, "spring aerial of 사색의 광장: blossom belts along both long sides", size=1.05)

    row(LineString(list(by_id["way/423471655"].coords)[8:]), (4.9, -4.9), 7.5, "Multimedia Hall and stadium spring photographs")
    row(LineString(list(by_id["way/455725472"].coords)[1:6]), (5.6,), 9.0, "College of Engineering front through blossoms")
    row(LineString(areas["way/326869038"].buffer(4.0).exterior.coords), (0,), 9.0, "theatre pond bank (visitor reports of blossoms at the pond)")
    row(LineString(areas["way/455726192"].buffer(-4.0).exterior.coords), (0,), 13.0, "Renaissance Park spring photograph", size=0.85)
    return result


def basketball_frames(land):
    """Put both painted courts on the same axis parallel to the turf touchline."""
    sites = {p["id"]: m(shape(f["geometry"])) for f in land if (p := f["properties"])["id"]
             in (*BASKETBALL_COURTS, "way/326869014")}
    _, ua, ub, _, _ = rect_frame(sites["way/326869014"])
    centers = [rect_frame(sites[oid])[0] for oid in BASKETBALL_COURTS]
    lateral = [x * ub[0] + y * ub[1] for x, y in centers]
    row = sum(lateral) / len(lateral)
    return {oid: ((x + (row - offset) * ub[0], y + (row - offset) * ub[1]), ua, ub)
            for oid, (x, y), offset in zip(BASKETBALL_COURTS, centers, lateral)}


def basketball(poly_m, src, frame=None, turf=None):
    c, ua, ub, L, W = rect_frame(poly_m)
    if frame is not None:
        c, ua, ub = frame
    P = F(c, ua, ub)
    # A common inset fits both mapped pads and matches the spacing in the overhead photograph.
    s = 0.94 if frame is not None else min(1.0, (L - 2) / 28.0, (W - 2) / 15.0)
    hl, hw = 14 * s, 7.5 * s
    green = BB_SCHEME.get(src) == "green"
    surround = poly_m if frame is None else Polygon(rect_line(P, -hl - 0.7, -hw - 0.6, hl + 0.7, hw + 0.6))
    add_fill(surround, "court_surround", src)
    add_fill(Polygon([P(-hl, -hw), P(hl, -hw), P(hl, hw), P(-hl, hw)]), "court_bbg" if green else "court_bb", src)
    if green:   # terracotta keys and centre circle (photographs)
        add_fill(Point(P(0, 0)).buffer(1.8 * s, 24), "court_key", src)
        for sg in (-1, 1):
            x = sg * hl
            add_fill(Polygon([P(x, -2.45 * s), P(x - sg * 5.8 * s, -2.45 * s), P(x - sg * 5.8 * s, 2.45 * s), P(x, 2.45 * s)]).union(
                Point(P(x - sg * 5.8 * s, 0)).buffer(1.8 * s, 24)), "court_key", src)
    add_line(rect_line(P, -hl, -hw, hl, hw), "paint", 0.08)
    add_line(LineString([P(0, -hw), P(0, hw)]), "paint", 0.08)
    add_line(arc_line(P, 0, 0, 1.8 * s, 0, 2 * math.pi, 24), "paint", 0.08)
    for sg in (-1, 1):
        x = sg * hl
        add_line(LineString([P(x, -2.45 * s), P(x - sg * 5.8 * s, -2.45 * s), P(x - sg * 5.8 * s, 2.45 * s), P(x, 2.45 * s)]), "paint", 0.08)
        add_line(arc_line(P, x - sg * 1.575 * s, 0, 6.75 * s, (math.pi if sg > 0 else 0) - 1.35, (math.pi if sg > 0 else 0) + 1.35, 24), "paint", 0.08)
        OBJ_EXTRA.append({"k": "hoop", "id": src, "p": coords(d(Point(P(x, 0))))[0], "axis": [round(-sg * ua[0], 4), round(-sg * ua[1], 4)]})
    if frame is not None and turf is not None:  # two lamp posts per court on the side of the turf field
        side = 1 if Point(P(0, 40)).distance(turf) < Point(P(0, -40)).distance(turf) else -1
        for x in (-hl * 0.6, hl * 0.6):
            OBJ_EXTRA.append({"k": "mast", "id": src, "p": coords(d(Point(P(x, side * (hw + 0.4)))))[0], "h": 6.5, "axis": [round(-side * ub[0], 4), round(-side * ub[1], 4)]})


def parking(poly_m, src):
    add_fill(poly_m, "parking", src)
    c, ua, ub, L, W = rect_frame(poly_m)
    if L < 8 or W < 4.5:
        return
    P = F(c, ua, ub)
    inner = poly_m.buffer(-0.3)
    rows = [(-W / 2, 1)] + ([(W / 2, -1)] if W >= 11 else [])
    for y0, sg in rows:
        x = -L / 2 + 1.0
        while x < L / 2 - 1.0:
            add_line(LineString([P(x, y0), P(x, y0 + sg * 5.0)]).intersection(inner), "stall", 0.1)
            x += 2.5
        add_line(LineString([P(-L / 2, y0 + sg * 5.0), P(L / 2, y0 + sg * 5.0)]).intersection(inner), "stall", 0.1)


def dashed(ln, dash, gap):
    out, s, L = [], 0.0, ln.length
    while s < L:
        out.append(substring(ln, s, min(L, s + dash)))
        s += dash + gap
    return MultiLineString(out) if out else ln


def main():
    roads = read_json(MODEL_DATA / "roads.geojson")["features"]
    land = read_json(MODEL_DATA / "landcover.geojson")["features"]
    details = read_json(WEB_DATA / "campus_details.json")
    clip = details["clip"]
    clip_m = m(Polygon(clip["rings"][0]))
    terrain = read_json(WEB_DATA / "terrain" / "terrain_mods.json")
    observatory_parking = next(mod for mod in terrain["base"] if mod["id"] == "observatory-parking")
    add_fill(m(Polygon(observatory_parking["ring"])).intersection(clip_m), "concrete", OBSERVATORY_APRON)
    court_frames = basketball_frames(land)
    turf_m = next((m(shape(f["geometry"])) for f in land if f["properties"]["id"] == "way/326869014"), None)
    surf = {"trunk": "asphalt", "primary": "asphalt", "secondary": "asphalt", "tertiary": "asphalt", "unclassified": "asphalt",
            "residential": "asphalt", "service": "asphalt", "living_street": "asphalt", "track": "gravel",
            "pedestrian": "paving", "footway": "paving", "cycleway": "asphalt_red", "path": "path", "steps": "steps"}
    counts = {}
    # ---- landcover-derived fills (campus only) ----
    for f in land:
        p = f["properties"]
        if not p["in_campus"]:
            continue
        g = m(shape(f["geometry"])).intersection(clip_m)
        if g.is_empty:
            continue
        k, src = p["class"], p["id"]
        sport = (p.get("sport") or "").lower()
        if k == "sport":
            if "soccer" in sport:
                add_fill(g, "turf", src); soccer(g, src, land)
            elif "tennis" in sport:
                add_fill(g, "court_surround", src); tennis(g, src)
            elif "basketball" in sport:
                basketball(g, src, court_frames.get(src), turf_m)
            elif src in STADIUM_SPECS:
                stadium(src)
            elif "baseball" in sport:
                add_fill(g, "dirt", src)
            else:
                add_fill(g, "dirt", src)
        elif k == "parking":
            parking(g, src)
        elif k in ("plaza",):
            add_fill(g, PLAZA_SURFACE.get(src, "plaza"), src)
        elif k in ("grass", "park", "golf"):
            add_fill(g, "grass", src)
        elif k in ("garden",):
            add_fill(g, "garden", src)
        elif k == "water":
            add_fill(g, "water", src)
        elif k in ("forest", "scrub"):
            add_fill(g, "forest", src)   # forest floor, shown in the rendered (no-imagery) mode
        else:
            continue
        counts[k] = counts.get(k, 0) + 1
    add_fill(m(Polygon(GATE_PAVING)).intersection(clip_m), "paving", "main-gate-paving")
    add_fill(m(Polygon(GATE_STREET)).intersection(clip_m), "asphalt", "main-gate-street")
    # 선승관 (Peace Hall): paved forecourt between the arcade and the hilltop road (reference folder 17)
    halls = {f["properties"]["id"]: m(shape(f["geometry"])) for f in read_json(MODEL_DATA / "buildings.geojson")["features"]
             if f["properties"]["in_campus"]}
    hill_road = m(shape(next(f["geometry"] for f in roads if f["properties"]["id"] == "way/164635797")))
    add_fill(halls["way/585696506"].buffer(13).intersection(hill_road.buffer(27)).intersection(clip_m), "parking", "peace-hall-forecourt")
    for oid, g in halls.items():             # narrow paved strip along the walls
        if g.area > 150 and oid not in ("way/474531805", "way/473963422"):   # not at the amphitheatre or under the open gate
            add_fill(g.buffer(1.8, join_style=2).difference(g).intersection(clip_m), "concrete", oid)
    unmarked_areas = []
    for oid, model in details.get("photo_buildings", {}).items():
        for surface in model.get("pavement", []):
            outer, *holes = surface["rings"]
            g = m(Polygon(outer, holes)).intersection(clip_m)
            add_fill(g, surface["kind"], oid)
            if surface.get("unmarked"):
                unmarked_areas.append(g)
    turf_access()
    library_plaza()
    for k, lot in enumerate(TERMINUS_LOTS):
        add_fill(m(box(*lot)), "parking", f"terminus-lot-{k + 1}")
    r = STADIUM_RAMP
    x, y = m(Point(r["p"])).coords[0]
    add_line(LineString([(x - r["axis"][0] * 2, y - r["axis"][1] * 2), (x + r["axis"][0] * (r["length"] - 1.5), y + r["axis"][1] * (r["length"] - 1.5))]), "road_asphalt", 2 * r["half"], "stadium-ramp")
    add_line(m(LineString(WOOJUNGWON_WALK)), "road_paving", WOOJUNGWON_STAIR_W, "woojungwon-foreign-languages-walk")
    OBJ_EXTRA.append({"k": "stair", "id": "woojungwon-foreign-languages-stair", "c": WOOJUNGWON_STAIR,
                      "w": WOOJUNGWON_STAIR_W,
                      "source": "street view of July 2026; position and size estimated"})
    for name, f in FLIGHTS.items():
        OBJ_EXTRA.append({"k": "flights", "id": name, **f, "source": "street view of July 2026; position and size estimated"})
    OBJ_EXTRA.append({"k": "rock_steps", "id": "student-union-rocks", **ROCK_TERRACE, "source": "street view of July 2026; position and size estimated"})
    add_fill(m(Polygon(FORECOURT["ring"])).difference(halls["way/474085535"]), "concrete", "student-union-forecourt")
    # ---- roads, paths, steps ----
    for f in roads:
        p = f["properties"]
        if (not p["in_campus"] and p["id"] != GATE_CONNECTOR) or p.get("tunnel") in ("yes", "building_passage"):
            continue
        g = m(shape(f["geometry"])).intersection(clip_m)
        if g.is_empty:
            continue
        hw_ = p["highway"]
        if f["geometry"]["type"] == "Polygon":
            add_fill(g, "paving", p["id"]); continue
        if hw_ in ("steps", "footway", "path", "pedestrian"):      # the modelled library stairs and square replace these
            g = g.difference(m(Polygon(plaza_layout.ring(plaza_layout.rect(-3, 150, -44, 47)))))
            if g.is_empty:
                continue
        if p["id"] == OBSERVATORY_PATH:
            add_line(g, "road_paving", 3.3, OBSERVATORY_PATH)
            continue
        kind = surf.get(hw_, "paving")
        w = 9.5 if p["id"] == GATE_CONNECTOR else max(1.2, p["width_m"])
        add_line(g, "road_" + kind, w, p["id"])
        for ln in ([g] if g.geom_type == "LineString" else getattr(g, "geoms", [])):
            if ln.geom_type != "LineString":
                continue
            if hw_ in ("tertiary", "secondary", "primary", "unclassified", "residential"):
                add_line(ln, "centre_yellow", 0.15)
            elif p["id"] in NO_SIDEWALK:                # yellow lines along both edges, none in the middle (street view, 2020)
                for off in (0.45 - w / 2, w / 2 - 0.45):
                    cl = ln.offset_curve(off)
                    if not cl.is_empty:
                        add_line(cl, "centre_yellow", 0.13)
            elif hw_ == "service" and w >= 6 and p["id"] != GATE_CONNECTOR and p.get("service") != "parking_aisle" and p.get("oneway") != "yes":
                for off in (-0.14, 0.14):          # double yellow centre line (campus road photos)
                    cl = ln.offset_curve(off)
                    if not cl.is_empty:
                        add_line(cl, "centre_yellow", 0.12)
            if hw_ == "steps":
                s = 0.2
                while s < ln.length:
                    a = ln.interpolate(s); b = ln.interpolate(min(ln.length, s + 0.05))
                    dx, dy = b.x - a.x, b.y - a.y
                    L = math.hypot(dx, dy) or 1
                    nx, ny = -dy / L * w / 2, dx / L * w / 2
                    add_line(LineString([(a.x - nx, a.y - ny), (a.x + nx, a.y + ny)]), "tread", 0.07)
                    s += 0.4
        counts["road:" + kind] = counts.get("road:" + kind, 0) + 1
    sidewalks_and_crossings(roads, land, clip_m)
    # forest floor from the canopy-height model (Copernicus DSM - FABDEM >= 3.5 m), 10 m cells, minus built/sport areas
    import numpy as np
    from shapely.geometry import box as _box
    from shapely.ops import unary_union as _uu
    from dem import load as _load
    dtm, dsm = _load(raw=True)
    B = read_json(MODEL_DATA / "buildings.geojson")["features"]
    blocked = _uu([m(shape(f["geometry"])).buffer(6) for f in B if f["properties"]["in_campus"]] +
                  [m(shape(f["geometry"])) for f in land if f["properties"]["in_campus"] and f["properties"]["class"] in ("sport", "parking", "plaza", "water")])
    x0, y0, x1, y1 = clip_m.bounds
    cells = []
    for x in np.arange(x0, x1, 10.0):
        for y in np.arange(y0, y1, 10.0):
            lon, lat = O[0] + (x + 5) / MX, O[1] + (y + 5) / MY
            if float(dsm.sample(lon, lat) - dtm.sample(lon, lat)) >= 3.5:
                cells.append(_box(x, y, x + 10, y + 10))
    canopy = _uu(cells).buffer(4).buffer(-4).simplify(2.0).intersection(clip_m).difference(blocked)
    add_fill(canopy, "forest", "Copernicus DSM - FABDEM canopy model")
    counts["canopy_ha"] = round(canopy.area / 1e4, 1)
    # Lines -> metre-width polygons. (Cesium GroundPolylineGeometry widths are in screen PIXELS, so roads were
    # hairlines at every zoom and 0.14 m paint was invisible.) Roads keep their OSM/class width.
    LINE_KIND = {"road_asphalt": "asphalt", "road_paving": "paving", "road_gravel": "gravel", "road_path": "path",
                 "road_steps": "steps", "road_asphalt_red": "asphalt_red", "centre_yellow": "line_yellow",
                 "centre_white": "line_white", "paint": "line_white", "net": "line_dark", "stall": "line_white", "tread": "tread"}
    unmarked = unary_union(unmarked_areas)
    for l in lines:
        k2 = LINE_KIND.get(l["k"])
        if not k2 or len(l["c"]) < 2:
            continue
        road = l["k"].startswith("road_")
        g = m(LineString(l["c"])).buffer(l["w"] / 2, cap_style=1 if road else 2, join_style=1 if road else 2)
        if k2 == "line_yellow":
            g = g.difference(unmarked)
        if not g.is_empty:
            add_fill(g, k2, l.get("src") or "marking")
    lines.clear()
    # Overlapping ground fills inside one GroundPrimitive have no defined draw order (a park polygon could
    # hide the plaza and flowerbeds inside it), so make them disjoint: every fill minus all higher-priority fills.
    prio = {"forest": 0, "grass": 1, "plaza": 2, "brick": 2, "paving": 3, "parking": 3, "dirt": 4, "turf": 4, "court_surround": 4,
            "terrace": 4.2, "sand": 4.3, "field": 4.4, "turf2": 4.5, "garden": 5.45, "court_out": 6, "tennis_runoff": 6, "court_in": 7, "tennis_hard": 7, "court_bb": 7, "court_bbg": 7, "court_key": 7.5, "water": 8,
            "path": 5.2, "gravel": 5.3, "sidewalk": 5.35, "kerb": 5.36, "paving": 5.4, "asphalt": 5.5, "concrete": 5.55, "asphalt_red": 5.6, "steps": 5.7, "plaza_stone": 5.82, "plaza_band": 5.84, "lawn": 5.9, "bed": 5.92, "clay": 6, "clay_in": 7,
            "tread": 9, "line_dark": 9.1, "line_yellow": 9.2, "line_white": 9.3}
    fills.sort(key=lambda e: -prio.get(e["k"], 2))
    taken, disjoint = None, []
    for e in fills:
        g = m(Polygon(e["c"][0], e["c"][1:])).buffer(0)
        part = g if taken is None else g.difference(taken)
        taken = g if taken is None else taken.union(g)
        for q in ([part] if part.geom_type == "Polygon" else [x for x in getattr(part, "geoms", []) if x.geom_type == "Polygon"]):
            q = q.simplify(0.01)
            if q.area >= 0.5:
                dq = d(q)
                disjoint.append({**e, "c": [coords(dq.exterior)] + [coords(r) for r in dq.interiors]})
    fills[:] = sorted(disjoint, key=lambda e: prio.get(e["k"], 2))
    objects = ground_objects(land) + OBJ_EXTRA + pin_landmarks(roads)
    write_json(WEB_DATA / "steps.json", next(o for o in objects if o["k"] == "stands"), compact=True)      # what people stand on (web/js/curbs.js)
    from terrain_mods import write_surface
    write_surface(terrain["base"], details)
    write_json(WEB_DATA / "ground.json", {
        "note": "Surfaces based on OSM geometry and site imagery, made disjoint by priority. Sports markings and parking stall lines are standard-dimension layouts fitted to each mapped outline - illustrative, not surveyed paint. 'objects' are 3D ground details (fountains, hedges, planters) on OSM outlines; their heights and forms are estimated from reference photographs.",
        "fills": fills, "lines": lines, "objects": objects, "cherries": cherry_blossoms(roads, land, clip_m)}, compact=True)
    print("fills", len(fills), "lines", len(lines), "objects", len(objects), counts)


# ---------------------------------------------------------------- sidewalks, kerbs, zebra crossings
SIDEWALK_W, KERB_W = 2.5, 0.2   # estimated from the campus road photos (red-brown walks behind a granite kerb)


def _lines(g):
    return [g] if g.geom_type == "LineString" else [x for x in getattr(g, "geoms", []) if x.geom_type == "LineString"]


# only a kerb and grass beside these roads (street views): the two theatre roads
NO_SIDEWALK = {"way/326869074", "way/9000000001"}


def sidewalks_and_crossings(roads, land, clip_m):
    """Sidewalks on both sides of campus through-roads (OSM maps almost none), skipped where a mapped
    footway already runs alongside; clipped off buildings, pitches, water and parking. Zebra crossings at
    OSM highway=crossing nodes. Illustrative layout on OSM centre lines (widths estimated)."""
    import json as _json
    from shapely.ops import unary_union as _uu
    B = read_json(MODEL_DATA / "buildings.geojson")["features"]
    walk_ways, walk_lines, drive, drive_polys = [], [], [], []
    for f in roads:
        p = f["properties"]
        if not p["in_campus"] or p.get("tunnel") in ("yes", "building_passage"):
            continue
        g = m(shape(f["geometry"])).intersection(clip_m)
        if g.is_empty:
            continue
        if f["geometry"]["type"] == "Polygon":
            walk_ways.append(g.boundary)              # pedestrian areas count as existing walks
        elif p["highway"] in ("footway", "pedestrian", "path", "steps", "cycleway") or p["id"] == OBSERVATORY_PATH:
            walk_ways.append(g)
            walk_lines.extend(_lines(g))
        elif p["highway"] in ("service", "tertiary", "secondary", "residential", "unclassified"):
            drive.append((p, g))
            drive_polys.append(g.buffer(p["width_m"] / 2, cap_style=2))
    walk_u = _uu(walk_ways).buffer(3.5) if walk_ways else None
    blocked = _uu([m(shape(f["geometry"])).buffer(0.3) for f in B if f["properties"]["in_campus"]] +
                  [m(shape(f["geometry"])) for f in land if f["properties"]["in_campus"] and f["properties"]["class"] in ("sport", "water", "parking")] +
                  [m(site.degrees(site.works()))])
    roads_u = _uu(drive_polys)
    n_sw = 0
    for p, g in drive:
        if p.get("service") in ("parking_aisle", "driveway"):
            continue
        w = p["width_m"]
        own = g.buffer(w / 2 + 0.05, cap_style=2)
        others = roads_u.difference(own).buffer(0.3)
        for ln in _lines(g):
            if ln.length < 20:
                continue
            for side in (-1, 1):
                edge = ln.offset_curve(side * (w / 2 + KERB_W / 2))
                verge = street_objects.VERGE if p["id"] == street_objects.MAIN_ROAD else 0
                mid = ln.offset_curve(side * (w / 2 + KERB_W + verge + SIDEWALK_W / 2))
                if edge.is_empty or mid.is_empty:
                    continue
                if not verge and walk_u is not None and mid.intersection(walk_u).length > 0.4 * mid.length:
                    continue                                  # a mapped footway already runs along this side
                sw = mid.buffer(SIDEWALK_W / 2, cap_style=2, join_style=2).difference(blocked).difference(roads_u)
                if sw.area < 5:
                    continue
                if p["id"] not in NO_SIDEWALK:
                    add_fill(sw, "sidewalk", p["id"])
                if verge:                                     # lawn strip with clipped shrubs between the road and the railing
                    strip = ln.offset_curve(side * (w / 2 + KERB_W + verge / 2)).buffer(verge / 2, cap_style=2).difference(blocked).difference(roads_u.buffer(0.3))
                    add_fill(strip.difference(m(Polygon(GATE_GROUND)).buffer(0.5)), "lawn", p["id"])
                kerb = edge.difference(blocked).difference(others)
                if not kerb.is_empty:   # draped strip: 3D kerbs floated where rendered terrain differs from the DTM
                    add_fill(kerb.buffer(KERB_W / 2, cap_style=2, join_style=2), "kerb", p["id"])
                n_sw += 1
    # zebra crossings: OSM highway=crossing nodes + every point where a mapped footway/path crosses a campus
    # road (OSM has no crossing nodes inside the campus; the photos show zebras at these walk/road junctions)
    raw = read_osm()["elements"]
    xpts = [m(Point(el["lon"], el["lat"])) for el in raw if el["type"] == "node" and el.get("tags", {}).get("highway") == "crossing"]
    for wl in walk_lines:
        for p, g in drive:
            if p.get("service") in ("parking_aisle", "driveway"):
                continue
            x = wl.intersection(g)
            xpts += [q for q in getattr(x, "geoms", [x]) if q.geom_type == "Point"]
    uniq = []
    for q in xpts:
        if all(q.distance(u) > 6 for u in uniq):
            uniq.append(q)
    n_x = 0
    uniq.append(m(Point(127.08 + 308.6 / MX, 37.2424 - 240 / MY)))          # at the stair up to the Electronics building (street view, July 2026)
    uniq += [m(Point(127.07846, la)) for la in (37.247140, 37.247098)]      # double crossing inside the main gate (street view, June 2026)
    for pt in uniq:
        cands = [(ln.distance(pt), p, ln) for p, g in drive for ln in _lines(g)]
        best = min(cands, key=lambda q: q[0], default=None)
        if best is None or best[0] > 1.5:
            continue
        _, p, ln = best
        s0 = ln.project(pt)
        a, b = ln.interpolate(max(0, s0 - 1)), ln.interpolate(min(ln.length, s0 + 1))
        L = math.hypot(b.x - a.x, b.y - a.y) or 1
        ux, uy = (b.x - a.x) / L, (b.y - a.y) / L          # along the road
        vx, vy = -uy, ux                                   # across the road
        hw = p["width_m"] / 2 - 0.3
        k = -hw
        while k < hw - 0.3:
            c0, c1 = k, min(hw, k + 0.5)
            add_fill(Polygon([(pt.x + vx * c0 - ux * 1.6, pt.y + vy * c0 - uy * 1.6), (pt.x + vx * c1 - ux * 1.6, pt.y + vy * c1 - uy * 1.6),
                              (pt.x + vx * c1 + ux * 1.6, pt.y + vy * c1 + uy * 1.6), (pt.x + vx * c0 + ux * 1.6, pt.y + vy * c0 + uy * 1.6)]), "line_white", "crossing")
            k += 1.0
        n_x += 1
    print("sidewalk sides", n_sw, "zebra crossings", n_x)


# ---------------------------------------------------------------- 3D ground objects (on OSM outlines)
# Photo-derived parameters per OSM feature (estimated; see docs/MODEL_PROGRESS.md)
FOUNTAIN_SPECS = {
    # 03 르네상스공원: round granite basin, blue-tiled pool, ring of jets, white obelisk inscribed 인간적인 인간사회
    # with a seated figure on the front of its pedestal (10 reference photos)
    "way/764320697": {"rim_h": 0.62, "rim_w": 0.5, "water": 0.36,
                      "centre": {"type": "obelisk", "h": 5.0, "base": 1.25, "figure": "seated", "face_towards": "way/1385683781"},
                      "jets_ring": True, "name": "르네상스공원 분수 · Renaissance Park fountain"},
}
# Point landmarks not mapped in OSM, placed at the official KHU campus-map pin (approximate position).
PIN_LANDMARKS = [
    # 11 경희공원: 7-tier stone pagoda ringed by clipped hedges (5 panoramas; its shadow sits on the pin in imagery).
    # Square hedge ring aligned with the adjacent campus road way/1224707679.
    {"k": "pagoda", "id": "khu-map-11-pagoda", "p": [127.076893925102, 37.2453837393951], "h": 5.4, "tiers": 7,
     "align_road": "way/1224707679", "hedge": 5.2, "name": "경희공원 석탑 · stone pagoda (Kyung Hee Park)",
     "source": "position: official KHU campus-map pin no. 11 (approximate); form and height estimated from 5 reference photos"},
]
# flowerbeds edged with clipped box hedges (scalloped) in the photographs
HEDGED_AREAS = ["way/455726192"]          # 03 르네상스공원 (park polygon)


def pin_landmarks(roads):
    out = []
    for o in PIN_LANDMARKS:
        o = dict(o)
        r = next((f for f in roads if f["properties"]["id"] == o.pop("align_road", None)), None)
        if r is not None:
            ln = m(shape(r["geometry"]))
            pt = m(Point(*o["p"]))
            s0 = ln.project(pt)
            a, b = ln.interpolate(max(0, s0 - 5)), ln.interpolate(min(ln.length, s0 + 5))
            L = math.hypot(b.x - a.x, b.y - a.y) or 1
            o["axis"] = [round((b.x - a.x) / L, 4), round((b.y - a.y) / L, 4)]
        out.append(o)
    return out


def ground_objects(land):
    import json as _json
    from shapely.geometry import shape as _shape
    raw = read_osm()["elements"]
    clip = read_json(WEB_DATA / "campus_details.json")["clip"]
    clip_g = Polygon(clip["rings"][0])
    areas = {f["properties"]["id"]: _shape(f["geometry"]) for f in land if f["properties"]["id"] in HEDGED_AREAS}
    hedge_zone = None
    for g in areas.values():
        hedge_zone = g if hedge_zone is None else hedge_zone.union(g)
    objs = []
    for el in raw:
        t = el.get("tags", {})
        if el["type"] != "way" or not el.get("geometry"):
            continue
        pts = [(q["lon"], q["lat"]) for q in el["geometry"]]
        if len(pts) < 4 or pts[0] != pts[-1]:
            continue
        g = Polygon(pts)
        if not clip_g.contains(g.representative_point()):
            continue
        oid = f"way/{el['id']}"
        area = m(g).area
        if oid in FOUNTAIN_SPECS:            # (사색의 광장 fountains and the theatre pond are drawn by the landmark code)
            spec = _json.loads(_json.dumps(FOUNTAIN_SPECS[oid]))
            tgt = (spec.get("centre") or {}).pop("face_towards", None)
            if tgt:                           # centrepiece figure faces the open side of the mapped plaza
                tg = next(_shape(f["geometry"]) for f in land if f["properties"]["id"] == tgt).centroid
                v = (m(tg).x - m(g.centroid).x, m(tg).y - m(g.centroid).y)
                L = math.hypot(*v)
                spec["centre"]["facing"] = [round(v[0] / L, 4), round(v[1] / L, 4)]
            objs.append({"k": "fountain", "id": oid, "c": coords(g.exterior), **spec})
        elif t.get("man_made") == "planter":
            c = g.centroid
            objs.append({"k": "planter", "id": oid, "p": [round(c.x, 7), round(c.y, 7)], "r": round(math.sqrt(area / math.pi), 2)})
        elif t.get("landuse") == "flowerbed" and hedge_zone is not None and hedge_zone.contains(g.representative_point()):
            objs.append({"k": "hedge", "id": oid, "c": coords(g.exterior), "h": 0.6, "w": 0.55})
    return objs


if __name__ == "__main__":
    main()
