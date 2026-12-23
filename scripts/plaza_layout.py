"""사색의 광장 (Philosophers' Square): plan of the lawns, hedges, arches and pergolas between the library and the road.

Frame: origin = middle of the library facade, u = metres from the facade towards the road (east), v = metres to the
north. The frame agrees with the OSM pool and obelisk outlines within 1 m. Positions were read from winter aerial
imagery, forms and heights from the photographs in reference folder 25; both are estimates, not a survey.
"""
from __future__ import annotations

import math

LAT_C = 37.2424
MX = 111_320.0 * math.cos(math.radians(LAT_C))
MY = 110_950.0
ORIGIN = (127.0798779, 37.2408101)
OUT = (0.999926, -0.012132)                       # u axis (east, north)
SOURCE = "winter aerial imagery (plan) and reference folder 25 (form); estimated"
LENGTH = 197.0                                    # facade to the road

# lawns: u0, u1, v0, v1
LAWNS = {
    "north-west": (39, 61, 24.7, 36.5), "north-middle": (65.6, 97, 25.7, 39.4), "north-east": (106, 138, 25.7, 39.4),
    "south-west": (37, 59, -33, -20.8), "south-middle": (63, 95, -37, -21), "south-east": (103, 136, -36.6, -20.6),
    "shrubs-north": (38, 60.8, 8, 18), "shrubs-south": (37, 59, -15.2, -3.8), "road": (158.2, 192.4, -9.0, 10.5),
}
TRIANGLES = {
    "north": [(160.6, 14.3), (194, 14.7), (194, 49)], "south": [(159.7, -16.9), (193.4, -15.8), (193.4, -54)],
    "north-small": [(161.6, 26.8), (161.6, 38.3), (173, 38.3)], "south-small": [(159.7, -26.3), (171, -37.6), (159.7, -37.6)],
    "north-outer": [(140, 42.2), (176, 42.4), (190, 53), (140, 53)], "south-outer": [(134, -42.5), (175, -43), (188, -55), (134, -55)],
}
BEDS = {"north-corner": (40, 53, 41.5, 54), "pool-east": (125.6, 137, -11.3, 14.5),
        "library-north": (9, 19, 25, 46), "library-south": (9, 19, -46, -25)}
SPREADING_PINES = [(180.6, 25.5), (180.0, -25.5)]           # the two broad trees on the triangular lawns
LIBRARY_PINES = [(14, 29), (13, 36), (15, 43), (14, -29), (13, -36), (15, -43)]
PERGOLAS = [(55.7, 97, 50.5), (106, 137, 50.5), (52.5, 95, -41.2), (103.6, 134, -41.2)]      # u0, u1, v of the axis
ARCHES = {"u": 124.0, "v": 1.7, "n": 7, "pitch": 6.2}
BANDS_V, BANDS_U = (19.4, -18.6, 2.0), (23.5, 31.5, 62.5, 100.5, 152.0)      # dark paving bands


def lonlat(u, v):
    e, n = OUT[0] * u - OUT[1] * v, OUT[1] * u + OUT[0] * v
    return [round(ORIGIN[0] + e / MX, 7), round(ORIGIN[1] + n / MY, 7)]


def rect(u0, u1, v0, v1):
    return [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]


def ring(points):
    r = [lonlat(*p) for p in points]
    return [*r, r[0]]


def objects():
    """3D ground objects (web/js/ground_objects.js)."""
    out = []

    def add(kind, name, **kw):
        out.append({"k": kind, "id": f"plaza-{name}", **kw, "source": SOURCE})

    for name, r in {**{k: rect(*v) for k, v in LAWNS.items()}, **TRIANGLES}.items():
        if not name.endswith("outer"):
            add("edging", f"hedge-{name}", c=ring(r), h=0.42, w=0.5)
    # tall scalloped hedge on the pool side of the four long lawns, rows of clipped balls elsewhere
    for name, side in (("north-middle", 2), ("north-east", 2), ("south-middle", 3), ("south-east", 3)):
        u0, u1, *v = LAWNS[name]
        edge = v[0] + 1.3 if side == 2 else v[1] - 1.3
        n = round((u1 - u0) / 2.3)
        add("shrubs", f"row-{name}", p=[lonlat(u0 + (k + .5) * (u1 - u0) / n, edge) for k in range(n)], r=1.35, h=1.5)
    for name in ("shrubs-north", "shrubs-south"):
        u0, u1, v0, v1 = LAWNS[name]
        add("shrubs", f"balls-{name}", p=[lonlat(u0 + 1.6 + k * (u1 - u0 - 3.2) / 4, v) for v in (v0 + 1.2, v1 - 1.2) for k in range(5)], r=0.85, h=1.0)
    for name, v in (("north-west", 25.9), ("south-west", -22.0)):
        u0, u1 = LAWNS[name][:2]
        add("shrubs", f"balls-{name}", p=[lonlat(u0 + 1.6 + k * (u1 - u0 - 3.2) / 4, v) for k in range(5)], r=0.85, h=1.0)
    add("bed", "bed-pool", c=ring(rect(*BEDS["pool-east"])), h=0.7)
    add("bed", "bed-corner", c=ring(rect(*BEDS["north-corner"])), h=0.6)
    # hedge round the pool (OSM pool outline, u 74.6..122.3)
    add("edging", "hedge-pool", c=ring(rect(73.4, 122.9, -11.6, 15.0)), h=0.55, w=0.95)
    add("pool_basins", "pool-basins", p=lonlat(98.4, 1.7), axis=list(OUT))
    add("thinker", "thinker", p=lonlat(71.4, 1.7), axis=list(OUT), h=1.9)
    for name, v in (("north", 32.0), ("south", -30.3)):      # four curved planters round each obelisk
        for q in range(4):
            a = math.radians(45 + 90 * q)
            arc = [a + math.radians(t) for t in range(-28, 29, 8)]
            u = 149.3 if v > 0 else 147.5
            c = [(u + 8.4 * math.cos(t), v + 8.4 * math.sin(t)) for t in arc] + [(u + 6.4 * math.cos(t), v + 6.4 * math.sin(t)) for t in reversed(arc)]
            add("bed", f"obelisk-{name}-{q}", c=ring(c), h=0.95, curb=0.55)
    a = ARCHES
    add("arches", "arches", p=lonlat(a["u"], a["v"]), axis=[round(-OUT[1], 6), round(OUT[0], 6)], n=a["n"], pitch=a["pitch"])
    for i, (u0, u1, v) in enumerate(PERGOLAS):
        add("vine_pergola", f"pergola-{i + 1}", p=lonlat((u0 + u1) / 2, v), axis=list(OUT), length=round(u1 - u0, 1), width=4.4)
    out.append({"k": "sign", "id": "love-khu", "p": [127.0783, 37.24725], "axis": [1.0, 0.0], "h": 1.7,
                "source": "photographs just inside the main gate; position estimated"})
    return out
