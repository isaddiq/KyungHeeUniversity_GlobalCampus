"""Characters for the third-person walk and the dancers inside the main gate.

Inputs (git-ignored): data/raw/actors/*.glb (tools/slim_characters.py, tools/rocketbox.py, tools/make_animals.py: Blender steps) and
data/raw/mocap/*.bvh, clips of the CMU Graphics Lab Motion Capture Database (free to use, see README.md).
Outputs: web/data/actors/<name>.glb (WebP textures), clips.bin.gz and actors.json (web/js/actors.js plays them).

A clip stores, for 22 bones, the rotation away from the T-pose in world axes. Every character gets one correction per
bone (its own rest pose turned into the same T-pose), so all of them share the same clips.
"""
from __future__ import annotations

import gzip
import io
import json
import struct

import numpy as np
from PIL import Image

import dance_routine
from common import RAW, WEB_DATA, write_json

OUT = WEB_DATA / "actors"
FPS = 24
BONES = ["Hips", "LowerBack", "Spine", "Spine1", "Neck1", "Head", "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand", "RightShoulder", "RightArm",
         "RightForeArm", "RightHand", "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase", "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase"]
UE = ["pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "head", "clavicle_l", "upperarm_l", "lowerarm_l", "hand_l", "clavicle_r", "upperarm_r",
      "lowerarm_r", "hand_r", "thigh_l", "calf_l", "foot_l", "ball_l", "thigh_r", "calf_r", "foot_r", "ball_r"]
MIXAMO = ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head", "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand", "RightShoulder", "RightArm",
          "RightForeArm", "RightHand", "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase", "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase"]
PEOPLE = {"student": MIXAMO, "Noelle": UE, "Holly": UE, "Snow": UE, "Ruby": UE}
AIM = {7: 8, 8: 9, 11: 12, 12: 13, 14: 15, 15: 16, 18: 19, 19: 20}        # bone -> bone it points at (limbs only)
FOLLOW = {9: 8, 13: 12}                                                   # hands turn with the forearm

# name: file, start, end (s), mode. cycle = one gait cycle inside the window; loop = ends blended; once = played once
CLIPS = {
    "idle": ("77_02", 1.0, 6.0, "loop"), "walk": ("104_19", 1.6, 4.8, "cycle"), "run": ("09_01", 0.1, 1.05, "cycle"),
    "jump": ("13_39", 0.9, 2.2, "once"),
    "punch1": ("14_01", 1.1, 1.95, "once"), "punch2": ("14_01", 2.35, 3.1, "once"), "punch3": ("14_01", 4.9, 5.7, "once"),
    "kick": ("113_13", 7.4, 8.9, "once"), "flykick": ("90_05", 1.2, 3.1, "once"), "backflip": ("87_04", 0.7, 1.75, "once"),
    "wave": ("113_27", 0.4, 2.0, "once"),
    "dance1": ("94_03", 2.0, 14.0, "loop"), "dance2": ("94_05", 1.0, 12.0, "loop"), "dance3": ("113_04", 0.5, 5.8, "loop"),
    "dance4": ("93_03", 0.45, 3.3, "loop"), "dance5": ("85_14", 3.0, 13.0, "loop"),
}

HEAD_UP = {"idle": .22, "walk": .6, "run": .35}                            # share of the recorded head movement that is kept


# ---------------------------------------------------------------- quaternions [x, y, z, w]
def mul(a, b):
    ax, ay, az, aw = np.moveaxis(np.asarray(a), -1, 0)
    bx, by, bz, bw = np.moveaxis(np.asarray(b), -1, 0)
    return np.stack([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
                     aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz], -1)


def conj(q):
    return np.asarray(q) * [-1, -1, -1, 1]


def rotate(q, v):
    q, v = np.asarray(q), np.asarray(v, float)
    t = 2 * np.cross(q[..., :3], v)
    return v + q[..., 3:] * t + np.cross(q[..., :3], t)


def arc(a, b):
    """shortest rotation taking direction a to b"""
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    q = np.r_[np.cross(a, b), 1 + a @ b]
    return q / np.linalg.norm(q)


def yaw(a):
    a = np.asarray(a)
    z = np.zeros_like(a)
    return np.stack([z, np.sin(a / 2), z, np.cos(a / 2)], -1)


def from_matrix(M):
    from scipy.spatial.transform import Rotation
    return Rotation.from_matrix(M.reshape(-1, 3, 3)).as_quat().reshape(*M.shape[:-2], 4)


def continuous(q):
    """same hemisphere from frame to frame"""
    q = q.copy()
    for k in range(1, len(q)):
        q[k][(q[k] * q[k - 1]).sum(-1) < 0] *= -1
    return q


# ---------------------------------------------------------------- motion capture
def load_bvh(path):
    lines = path.read_text().split("\n")
    names, parent, offset, channels, stack, i, end = [], [], [], [], [], 0, False
    while not lines[i].strip().startswith("MOTION"):
        t = lines[i].split()
        i += 1
        if not t:
            continue
        if t[0] in ("ROOT", "JOINT"):
            names.append(t[1]); parent.append(stack[-1] if stack else -1); offset.append(None); channels.append([])
            cur = len(names) - 1
        elif t[0] == "End":
            end = True
        elif t[0] == "{":
            stack.append(-9 if end else cur)
        elif t[0] == "}":
            stack.pop()
            end = False
        elif t[0] == "OFFSET" and not end:
            offset[cur] = [float(v) for v in t[1:4]]
        elif t[0] == "CHANNELS":
            channels[cur] = t[2:]
    n, dt = int(lines[i + 1].split()[1]), float(lines[i + 2].split()[2])
    data = np.array([l.split() for l in lines[i + 3:i + 3 + n] if l.strip()], float)
    local, pos, k = [], None, 0
    for c in channels:
        R = np.tile(np.eye(3), (len(data), 1, 1))
        for a in c:
            v, k = data[:, k], k + 1
            if "position" in a:
                pos = np.zeros((len(data), 3)) if pos is None else pos
                pos[:, "XYZ".index(a[0])] = v
                continue
            r, x = np.radians(v), "XYZ".index(a[0])
            y, z = (x + 1) % 3, (x + 2) % 3
            M = np.tile(np.eye(3), (len(data), 1, 1))
            M[:, y, y] = M[:, z, z] = np.cos(r)
            M[:, y, z], M[:, z, y] = -np.sin(r), np.sin(r)
            R = R @ M
        local.append(R)
    G, P = [], []
    for j, p in enumerate(parent):
        G.append(local[j] if p < 0 else G[p] @ local[j])
        P.append(pos if p < 0 else P[p] + np.einsum("nij,j->ni", G[p], np.array(offset[j])))
    return names, np.stack(G, 1), np.stack(P, 1), dt


def heading(q):
    """turn about the vertical axis of the hips: where +z points"""
    f = rotate(q, [0, 0, 1.0])
    return np.arctan2(f[..., 0], f[..., 2])


def clip(name, spec):
    file, t0, t1, mode = spec
    names, G, P, dt = load_bvh(RAW / "mocap" / f"{file}.bvh")
    ix = [names.index(b) for b in BONES]
    D = continuous(from_matrix(G[:, ix] @ np.swapaxes(G[:1, ix], -1, -2)))          # frame 0 is the T-pose
    P = P[:, ix]
    leg = np.linalg.norm(P[0, 14] - P[0, 15]) + np.linalg.norm(P[0, 15] - P[0, 16])
    P = P / leg
    feet = [16, 17, 20, 21]
    ground = np.percentile((P[1:, feet, 1] - P[0, feet, 1]).min(1), 3)
    clear = (P[:, feet, 1] - P[0, feet, 1]).min(1) - ground                         # lowest foot above its standing height
    a, b = int(round(t0 / dt)), min(int(round(t1 / dt)), len(P) - 1)
    if mode == "cycle":                                                            # best matching pair of frames about one cycle apart
        lo, hi = (0.8, 1.35) if name == "walk" else (0.55, 0.85)
        best = min(((float(np.sum(1 - np.abs((D[i] * D[j]).sum(-1)))), i, j) for i in range(a, b, 3)
                    for j in range(i + int(lo / dt), min(b, i + int(hi / dt)) + 1, 2)), key=lambda v: v[0])
        _, a, b = best
    blend = 0 if mode == "once" else 0.10 if mode == "cycle" else 0.6
    n = max(2, int(round((b - a) * dt * FPS)))
    extra = int(round(blend * FPS))
    total = n + (extra if mode != "once" else 1)
    f = np.clip(a + np.arange(total) / FPS / dt, 0, len(P) - 1.001)
    i, w = f.astype(int), (f % 1)[:, None]
    lerp = lambda x: x[i] * (1 - w.reshape(-1, *[1] * (x.ndim - 1))) + x[i + 1] * w.reshape(-1, *[1] * (x.ndim - 1))
    q, p, c = lerp(D), lerp(P[:, 0]), lerp(clear)
    q /= np.linalg.norm(q, axis=-1, keepdims=True)
    # face +z on average (loops) or at the start (actions); walking clips stay on the spot
    h = np.unwrap(heading(q[:, 0]))
    turn = -(np.mean(h[:n]) if mode != "once" else h[0])
    speed = 0.0
    if mode == "cycle":
        travel = p[n if extra else -1] - p[0]
        speed = float(np.hypot(travel[0], travel[2]) / (n / FPS))
        turn = -np.arctan2(travel[0], travel[2])
        p = p - travel * (np.arange(total) / n)[:, None] * [1, 0, 1]
    T = yaw(turn)
    q, p = mul(T, q), rotate(T, p)
    mid = p[:n].mean(0) if mode != "once" else p[0]
    p = (p - mid * [1, 0, 1])
    if mode != "once":                                                             # the end melts into the beginning
        for k in range(extra):
            u = (k + 1) / (extra + 1)
            u = u * u * (3 - 2 * u)
            s = np.sign((q[k] * q[n + k]).sum(-1, keepdims=True))
            q[k] = q[n + k] * (1 - u) + q[k] * s * u
            p[k], c[k] = p[n + k] * (1 - u) + p[k] * u, c[n + k] * (1 - u) + c[k] * u
        q, p, c = q[:n], p[:n], c[:n]
        q /= np.linalg.norm(q, axis=-1, keepdims=True)
    if name in HEAD_UP:                                                             # the actor looked at the floor and aside: head up, eyes ahead
        k = HEAD_UP[name]
        for b in (4, 5):
            s = np.where(q[:, b, 3:] < 0, -1, 1)
            q[:, b] = q[:, b] * s * k + np.array([0, 0, 0, 1.0]) * (1 - k)
        q /= np.linalg.norm(q, axis=-1, keepdims=True)
    return continuous(q), p, np.maximum(c, 0), speed


def bow():
    """인사: a polite bow, hands at the sides"""
    n = int(1.9 * FPS)
    t = np.arange(n) / (n - 1)
    lean = np.radians(42) * np.clip(np.minimum(t / 0.32, (1 - t) / 0.36), 0, 1) ** 1.0
    lean = lean * lean / np.radians(42) * (3 - 2 * lean / np.radians(42))
    q = np.zeros((n, 22, 4))
    q[..., 3] = 1
    x = lambda a: np.stack([np.sin(a / 2), 0 * a, 0 * a, np.cos(a / 2)], -1)
    z = lambda a: np.stack([0 * a, 0 * a, np.sin(a / 2), np.cos(a / 2)], -1)
    for b, share in ((0, .35), (1, .55), (2, .75), (3, .9), (4, 1.0), (5, 1.1)):
        q[:, b] = x(lean * share)
    for b, s in ((7, -1), (8, -1), (9, -1), (11, 1), (12, 1), (13, 1)):              # arms down along the thighs
        q[:, b] = mul(x(lean * .35), z(np.full(n, s * np.radians(80))))
    for b, s in ((6, -1), (10, 1)):
        q[:, b] = x(lean * .9)
    p = np.zeros((n, 3))
    p[:, 1] = 1.0
    p[:, 2] = -0.16 * np.sin(lean)
    return q, p, np.zeros(n), 0.0


# ---------------------------------------------------------------- characters
def read_glb(path):
    b = path.read_bytes()
    n = struct.unpack("<I", b[12:16])[0]
    return json.loads(b[20:20 + n]), b[28 + n:]


def write_glb(path, j, blobs):
    data, views = b"", []
    for v, blob in zip(j["bufferViews"], blobs):
        data += b"\0" * (-len(data) % 4)
        views.append({**{k: x for k, x in v.items() if k not in ("byteOffset", "byteLength")}, "buffer": 0, "byteOffset": len(data), "byteLength": len(blob)})
        data += blob
    data += b"\0" * (-len(data) % 4)
    j["bufferViews"], j["buffers"] = views, [{"byteLength": len(data)}]
    head = json.dumps(j, separators=(",", ":"), ensure_ascii=False).encode()
    head += b" " * (-len(head) % 4)
    path.write_bytes(struct.pack("<4sII", b"glTF", 2, 28 + len(head) + len(data)) + struct.pack("<I4s", len(head), b"JSON") + head
                     + struct.pack("<I4s", len(data), b"BIN\0") + data)


def slim_glb(src, dst, limit=1024):
    """textures as WebP, cut-out instead of blended hair"""
    j, data = read_glb(src)
    blobs = [data[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]] for v in j["bufferViews"]]
    for im in j.get("images", []):
        if im.get("mimeType") == "image/webp":
            continue
        p = Image.open(io.BytesIO(blobs[im["bufferView"]]))
        p.thumbnail((limit, limit), Image.LANCZOS)
        out = io.BytesIO()
        p.save(out, "WEBP", quality=84, method=6, exact=False)
        blobs[im["bufferView"]], im["mimeType"] = out.getvalue(), "image/webp"
    for t in j.get("textures", []):
        if "source" in t:
            t["extensions"] = {"EXT_texture_webp": {"source": t.pop("source")}}
    if j.get("images"):
        for key in ("extensionsUsed", "extensionsRequired"):
            j[key] = sorted({*j.get(key, []), "EXT_texture_webp"})
    for m in j.get("materials", []):
        if m.get("alphaMode") == "BLEND":
            m["alphaMode"], m["alphaCutoff"] = "MASK", 0.42
        m.setdefault("pbrMetallicRoughness", {}).update(metallicFactor=0.0)
        m["pbrMetallicRoughness"].pop("metallicRoughnessTexture", None)
    write_glb(dst, j, blobs)
    return j


def rig(j, bones, tpose):
    """rest pose of a skeleton and its correction to the shared T-pose"""
    nodes = j["nodes"]
    parent = {c: i for i, n in enumerate(nodes) for c in n.get("children", [])}
    ids = {n.get("name"): i for i, n in enumerate(nodes)}

    def world(i):
        n = nodes[i]
        r, t = np.array(n.get("rotation", [0, 0, 0, 1.0])), np.array(n.get("translation", [0, 0, 0.0]))
        if i in parent:
            R, T = world(parent[i])
            return mul(R, r), T + rotate(R, t)
        return r, t

    W = [world(ids[b]) for b in bones]
    fix = [np.array([0, 0, 0, 1.0])] * 22
    for b, child in AIM.items():
        fix[b] = arc(W[child][1] - W[b][1], tpose[child] - tpose[b])
    for b, a in FOLLOW.items():
        fix[b] = fix[a]
    base = [mul(f, r) for f, (r, _) in zip(fix, W)]
    up = lambda i: bones.index(nodes[parent[i]]["name"]) if nodes[parent[i]].get("name") in bones else -1
    q = lambda v: [round(float(x), 5) for x in v]
    leg = np.linalg.norm(W[14][1] - W[15][1]) + np.linalg.norm(W[15][1] - W[16][1])
    hip = nodes[parent[ids[bones[0]]]] if ids[bones[0]] in parent else None
    root = world(parent[ids[bones[0]]]) if hip else (np.array([0, 0, 0, 1.0]), np.zeros(3))
    return {"bones": bones, "parent": [up(ids[b]) for b in bones], "base": [q(v) for v in base],
            "offset": [q(nodes[ids[b]].get("translation", [0, 0, 0])) for b in bones], "root": [q(root[0]), q(root[1])],
            "feet": [round(float(W[k][1][1]), 4) for k in (16, 17, 20, 21)], "leg": round(float(leg), 4), "hip": round(float(W[0][1][1]), 4),
            "fingers": {n["name"]: q(n.get("rotation", [0, 0, 0, 1])) for n in nodes if any(k in n.get("name", "") for k in ("index_0", "middle_0", "ring_0", "pinky_0", "HandIndex", "HandMiddle", "HandRing", "HandPinky"))}}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    names, _, P, _ = load_bvh(RAW / "mocap" / "77_02.bvh")
    tpose = P[0, [names.index(b) for b in BONES]]
    rigs = {}
    for who, bones in PEOPLE.items():
        j = slim_glb(RAW / "actors" / f"{who}.glb", OUT / f"{who.lower()}.glb", 2048 if who == "student" else 1024)      # the print on the back is read from close by
        rigs[who.lower()] = rig(j, bones, tpose)
        print(who, f"{(OUT / f'{who.lower()}.glb').stat().st_size / 1e6:.2f} MB, leg {rigs[who.lower()]['leg']} m")
    for a in ("cat", "duck", "rabbit", "goat"):
        if (RAW / "actors" / f"{a}.glb").exists():
            slim_glb(RAW / "actors" / f"{a}.glb", OUT / f"{a}.glb", 512)
            print(a, f"{(OUT / f'{a}.glb').stat().st_size / 1e3:.0f} kB")
    table, blob, at = {}, [], 0
    *kiss, fingers = dance_routine.kiss(rigs["holly"])
    for name, spec in [*CLIPS.items(), ("bow", None), ("kiss", None)]:
        q, p, c, speed = clip(name, spec) if spec else kiss if name == "kiss" else bow()
        n = len(q)
        frame = np.concatenate([np.round(q.reshape(n, -1) * 32767), np.round(np.column_stack([p, c]) * 8000)], 1).clip(-32767, 32767).astype("<i2")
        blob.append(frame)
        table[name] = {"at": at, "n": n, "loop": name == "kiss" or bool(spec and spec[3] != "once"), **({"speed": round(speed, 3)} if speed else {})}
        at += n
    data = np.concatenate(blob)
    packed = gzip.compress(np.diff(data.astype(np.int32), axis=0, prepend=0).astype("<i2").tobytes(), 9, mtime=0)
    (OUT / "clips.bin.gz").write_bytes(packed)
    write_json(OUT / "actors.json", {
        "note": "Generated by scripts/build_actors.py. Motion: mocap.cs.cmu.edu (created with funding from NSF EIA-0196217).",
        "fps": FPS, "stride": data.shape[1], "clips": table, "rigs": rigs,
        "kiss": {"beats": dance_routine.BEATS, "fingers": fingers.ravel().tolist()}}, compact=True)
    print("clips", len(table), "frames", at, f"{len(packed) / 1e3:.0f} kB")
    print({k: (v["n"], v.get("speed")) for k, v in table.items()})


if __name__ == "__main__":
    main()
