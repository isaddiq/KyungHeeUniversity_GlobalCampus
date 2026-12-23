"""The party speaker between the four dancers: web/data/actors/speaker.glb (own model; y up, z forward, metres).

Nodes "cone_low" and "cone_high" move and "glow" lights up on the beat (web/js/actors.js).
"""
from __future__ import annotations

import json
import struct

import numpy as np

from common import WEB_DATA

W, D, H, R = 0.60, 0.44, 1.18, 0.075        # cabinet and its rounded edges
WOOFERS = {"cone_low": 0.36, "cone_high": 0.80}
MATERIALS = {
    "body": dict(baseColorFactor=[.028, .028, .032, 1], roughnessFactor=.55, metallicFactor=0.0),
    "trim": dict(baseColorFactor=[.30, .31, .33, 1], roughnessFactor=.35, metallicFactor=.7),
    "cone": dict(baseColorFactor=[.15, .15, .165, 1], roughnessFactor=.8, metallicFactor=0.0),
    "cap": dict(baseColorFactor=[.34, .34, .37, 1], roughnessFactor=.3, metallicFactor=.2),
    "glow": dict(baseColorFactor=[.75, .10, .28, 1], roughnessFactor=.4, metallicFactor=0.0),
}


def outline(w, d, r, n=6):
    """rounded rectangle, counter-clockwise seen from above (x, z)"""
    p = []
    for cx, cz, a0 in ((w / 2 - r, d / 2 - r, 0), (-w / 2 + r, d / 2 - r, 90), (-w / 2 + r, -d / 2 + r, 180), (w / 2 - r, -d / 2 + r, 270)):
        for k in range(n + 1):
            a = np.radians(a0 + 90 * k / n)
            p.append((cx + r * np.cos(a), cz + r * np.sin(a)))
    return np.array(p)


def loft(rings):
    """smooth skin through rings of equal length [[x, y, z] ...], closed round"""
    P = np.array(rings, float)
    m, n = P.shape[:2]
    idx = [(a * n + k, a * n + (k + 1) % n, (a + 1) * n + (k + 1) % n, (a + 1) * n + k) for a in range(m - 1) for k in range(n)]
    tri = np.array([t for a, b, c, d in idx for t in ((a, d, c), (a, c, b))])
    V = P.reshape(-1, 3)
    N = np.zeros_like(V)
    f = np.cross(V[tri[:, 1]] - V[tri[:, 0]], V[tri[:, 2]] - V[tri[:, 0]])
    for k in range(3):
        np.add.at(N, tri[:, k], f)
    return V, N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9), tri


def cabinet(w, d, r, levels):
    """stack of rounded rectangles [(y, shrink)], closed at both ends"""
    rings = [[(x, y, z) for x, z in outline(w - 2 * s, d - 2 * s, max(r - s, .01))] for y, s in levels]
    lo, hi = rings[0], rings[-1]
    mid = lambda q: [(0, q[0][1], 0)] * len(q)
    return [loft(rings), loft([mid(lo), lo]), loft([hi, mid(hi)])]


def dish(profile, seg=36, flip=False):
    """surface of revolution about z: [(radius, z)] from the outside in"""
    a = np.linspace(0, 2 * np.pi, seg, endpoint=False)
    V, N, t = loft([[(r * np.cos(q), r * np.sin(q), z) for q in a] for r, z in profile])
    if N[:, 2].sum() < 0:
        N, t = -N, t[:, ::-1]
    return V, N, t


def bar(a, b, r, seg=10):
    a, b = np.array(a, float), np.array(b, float)
    d = (b - a) / np.linalg.norm(b - a)
    u = np.cross(d, [0, 0, 1.0] if abs(d[2]) < .9 else [1.0, 0, 0])
    u /= np.linalg.norm(u)
    v = np.cross(d, u)
    q = [np.cos(t) * u + np.sin(t) * v for t in np.linspace(0, 2 * np.pi, seg, endpoint=False)]
    V, N, t = loft([[a + r * k for k in q], [b + r * k for k in q]])
    if ((V - (a + b) / 2) * N).sum() < 0:
        N, t = -N, t[:, ::-1]
    return V, N, t


def main():
    front = D / 2
    at = lambda m, y, z=0.0: (m[0] + [0, y, z], m[1], m[2])
    parts = {"static": {"body": [], "trim": [], "cone": []}, "glow": {"glow": []}}
    body = cabinet(W, D, R, [(.05, .03), (.075, .0), (H - .05, .0), (H - .012, .018), (H, .05)])
    out = []
    for V, N, t in body:                                          # outward normals
        c = V - np.array([0, H / 2, 0])
        out.append((V, N, t) if (c * N).sum() > 0 else (V, -N, t[:, ::-1]))
    s = parts["static"]
    s["body"] += out
    for y in WOOFERS.values():
        s["trim"].append(at(dish([(.215, front - .005), (.213, front + .016), (.198, front + .020), (.192, front + .004), (.190, front - .01)]), y))
        parts["glow"]["glow"].append(at(dish([(.236, front + .001), (.232, front + .010), (.220, front + .010), (.216, front + .001)]), y))
    s["cone"].append(at(dish([(.075, front + .002), (.07, front + .012), (.04, front - .0), (.012, front + .004), (.0005, front + .012)]), 1.075))       # tweeter
    s["trim"].append(at(dish([(.084, front + .0), (.082, front + .014), (.074, front + .014), (.072, front + .003)]), 1.075))
    for x in (-.17, .17):                                          # handle on top, wheels, feet
        s["trim"].append(bar((x, H - .02, -.05), (x, H + .075, -.05), .013))
        s["cone"].append(bar((x * 1.62 - .025 * np.sign(x), .055, -D / 2 + .03), (x * 1.62 + .035 * np.sign(x), .055, -D / 2 + .03), .055, 18))
        s["cone"].append(bar((x, 0, .14), (x, .06, .14), .03))
    s["trim"].append(bar((-.183, H + .075, -.05), (.183, H + .075, -.05), .017))
    parts["glow"]["glow"].append(bar((-.10, .115, front + .002), (.10, .115, front + .002), .008))
    for name, y in WOOFERS.items():
        parts[name] = {"cone": [dish([(.191, .0), (.182, .013), (.168, .012), (.160, .0), (.075, -.045)])], "cap": [dish([(.080, -.044), (.066, -.022), (.04, -.008), (.0005, -.002)])]}

    j = {"asset": {"version": "2.0", "generator": "scripts/build_speaker.py"}, "scene": 0, "scenes": [{"nodes": list(range(len(parts)))}], "nodes": [], "meshes": [],
         "materials": [{"name": k, "pbrMetallicRoughness": v, "doubleSided": True, **({"emissiveFactor": [.9, .12, .34]} if k == "glow" else {})} for k, v in MATERIALS.items()],
         "accessors": [], "bufferViews": []}
    blob = b""

    def put(a, target, kind, comp):
        nonlocal blob
        blob += b"\0" * (-len(blob) % 4)
        j["bufferViews"].append({"buffer": 0, "byteOffset": len(blob), "byteLength": a.nbytes, "target": target})
        j["accessors"].append({"bufferView": len(j["bufferViews"]) - 1, "componentType": comp, "count": len(a), "type": kind,
                               **({"min": a.min(0).tolist(), "max": a.max(0).tolist()} if kind == "VEC3" else {})})
        blob += a.tobytes()
        return len(j["accessors"]) - 1

    names, tris = list(MATERIALS), 0
    for name, mats in parts.items():
        prim = []
        for mat, meshes in mats.items():
            if not meshes:
                continue
            V, N, T, n = [], [], [], 0
            for v, nn, t in meshes:
                V.append(v); N.append(nn); T.append(np.asarray(t) + n); n += len(v)
            T = np.concatenate(T).astype("<u2")
            tris += len(T)
            prim.append({"attributes": {"POSITION": put(np.concatenate(V).astype("<f4"), 34962, "VEC3", 5126), "NORMAL": put(np.concatenate(N).astype("<f4"), 34962, "VEC3", 5126)},
                         "indices": put(T.reshape(-1), 34963, "SCALAR", 5123), "material": names.index(mat)})
        j["meshes"].append({"name": name, "primitives": prim})
        j["nodes"].append({"name": name, "mesh": len(j["meshes"]) - 1, **({"translation": [0, WOOFERS[name], front - .004]} if name in WOOFERS else {})})
    blob += b"\0" * (-len(blob) % 4)
    j["buffers"] = [{"byteLength": len(blob)}]
    head = json.dumps(j, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    out = WEB_DATA / "actors" / "speaker.glb"
    out.write_bytes(struct.pack("<4sII", b"glTF", 2, 28 + len(head) + len(blob)) + struct.pack("<I4s", len(head), b"JSON") + head + struct.pack("<I4s", len(blob), b"BIN\0") + blob)
    print(f"speaker {tris} triangles, {out.stat().st_size / 1e3:.0f} kB")


if __name__ == "__main__":
    main()
