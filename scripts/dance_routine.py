"""The dancers' routine for "KISS N TELL": 64 beats, written here as poses on the beat (common pop-dance gestures in an order of its own, not the artists' choreography).

A pose names where the hands, feet, hips, chest and head are; the joints follow by two-bone inverse kinematics. Units are
leg lengths of the dancer, in her own axes: x to her left, y up, z forward, measured from the hips. Right hand and foot
are `R`, left ones `L`. build_actors.py stores the result as the clip "kiss".
"""
from __future__ import annotations

import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.spatial.transform import Rotation as Rot

BEATS, PER_BEAT = 64, 9
rad = np.radians

# hand = position of the wrist, direction of the fingers, direction the palm faces, side the elbow points to
REST = {
    "R": (-.27, .06, .10), "Rd": (-.1, -1, .25), "Rp": (1, 0, .2), "Re": (-.6, -.3, -.8),
    "L": (.27, .06, .10), "Ld": (.1, -1, .25), "Lp": (-1, 0, .2), "Le": (.6, -.3, -.8),
    "hips": (0, 0, 0), "tilt": (0, 0, 0), "chest": (0, 0, 0), "head": (0, 0, 0),      # tilt, chest, head: nod, turn, lean (degrees)
    "fR": (-.15, 0), "fL": (.15, 0), "hR": 0, "hL": 0, "tR": -14, "tL": 14,            # feet x z, raised heel (degrees), toes out
    "turn": 0, "cR": .25, "iR": .25, "cL": .25, "iL": .25,                             # whole turn; curl of the fingers and of the index finger
}
FLIP = np.array([-1, 1, 1])


def hand(side, at, d, palm, elbow=None, curl=None, index=None):
    """a hand given for her left side; mirrored for the right"""
    f = FLIP if side == "R" else 1
    out = {side: np.array(at) * f, side + "d": np.array(d, float) * f, side + "p": np.array(palm, float) * f}
    if elbow is not None:
        out[side + "e"] = np.array(elbow, float) * f
    if curl is not None:
        out["c" + side], out["i" + side] = curl, curl if index is None else index
    return out


HIP = lambda s: hand(s, (.23, .10, .05), (-.75, -.45, .35), (-.8, -.3, -.5), (1, .1, -.45), .35)
LIPS = lambda s: hand(s, (.05, .635, .255), (-.12, 1, -.16), (-.9, 0, -.4), (.55, -1, .1), 1.05, .02)     # finger on the lips
KISS = lambda s: hand(s, (.10, .70, .25), (-.35, .75, -.45), (-.35, .15, -1), (.8, -.8, .1), .12)         # finger tips at the mouth
BLOW = lambda s: hand(s, (.27, .66, .56), (.25, .55, .8), (0, 1, -.35), (.7, -1, 0), .05)                 # sent off, palm up
WIDE = lambda s: hand(s, (.62, .62, .20), (.85, .5, .2), (0, .5, 1), (0, -1, -.3), .08)
UP = lambda s: hand(s, (.26, 1.08, .05), (.1, 1, .1), (0, 0, 1), (1, 0, -.1), .08)
CROWN = lambda s: hand(s, (.155, 1.13, .06), (-.85, -.35, .1), (-.3, -1, 0), (1, .25, .15), .3)           # both: a heart over the head
CUP = lambda s: hand(s, (.17, .75, .20), (-.1, .9, .2), (-.9, 0, -.5), (.9, -.7, 0), .12)                 # a hand beside the mouth: telling
POINT = lambda s: hand(s, (.20, .56, .57), (0, .05, 1), (0, -1, 0), (.7, -.8, 0), 1.1, .0)
CROSS = lambda s: hand(s, (-.02, .50, .24), (-.75, .5, .05), (0, 0, -1), (.7, -1, .1), .15)
HIGH = lambda s: hand(s, (.19, 1.09, .06), (.12, 1, .05), (-.2, 0, 1), (1, 0, -.1), .1)                    # one arm thrown up
FLICK = lambda s, out: hand(s, (.33 if out else .24, .80, .20), (.75, .65, .1) if out else (-.45, .85, .1), (0, .3, 1), (.8, -1, -.1), .15)
CHEEK = lambda s: hand(s, (.175, .63, .15), (-.18, 1, -.04), (-1, 0, .1), (.7, -1, .2), .08)              # palm on the cheek
CHIN = lambda s: hand(s, (.17, .655, .20), (-.86, .42, -.05), (0, -1, .15), (.6, -1, .1), .3)             # back of the hand under the chin
PROP = lambda s: hand(s, (-.02, .31, .23), (-1, .05, .05), (0, .3, -1), (1, -.2, -.2), .3)                # forearm across the waist


def sway(s, much=1.0, nod=0):
    """weight on one foot (s = 1 left, -1 right), hip out, free heel up"""
    side = "L" if s > 0 else "R"
    free = "R" if s > 0 else "L"
    return {"hips": (.085 * s * much, -.03, 0), "tilt": (0, 6 * s * much, -9 * s * much), "chest": (2, -5 * s * much, 6 * s * much), "head": (nod, 0, 7 * s * much),
            "h" + free: 34 * much, "h" + side: 0}


def routine():
    K = []
    add = lambda beat, *parts, **more: K.append((beat, {**{k: v for p in parts for k, v in p.items()}, **more}))
    # 1: one arm thrown up, the other hand on the hip, hips to and fro; the free wrist flicks on the way down
    for a, up, o in ((0, "R", "L"), (4, "L", "R")):
        d = -1 if up == "R" else 1
        for k in range(4):
            arm = HIGH(up) if k % 2 == 0 else FLICK(up, k == 1)
            add(a + k, arm, HIP(o), sway(-d if k % 2 == 0 else d, 1.15, -4 if k % 2 == 0 else 3), chest=(-3 if k % 2 == 0 else 3, 8 * d, (-9 if k % 2 == 0 else 4) * d))
    # 2: blow a kiss to the right, to the left, then with both hands
    add(8, KISS("R"), HIP("L"), sway(-1, .7, 6)); add(9.5, BLOW("R"), HIP("L"), sway(1, 1, -6), head=(-5, -14, 8))
    add(11, KISS("L"), HIP("R"), sway(1, .7, 6)); add(12.5, BLOW("L"), HIP("R"), sway(-1, 1, -6), head=(-5, 14, -8))
    add(13.5, KISS("L"), KISS("R"), sway(0), hips=(0, -.06, 0), head=(9, 0, 0))
    add(14.5, WIDE("L"), WIDE("R"), sway(0), hips=(0, -.01, .02), head=(-8, 0, 0), chest=(-7, 0, 0), hL=20, hR=20)
    # 3: step and touch, wrists flicking beside the head
    for k in range(8):
        s = 1 if (k // 2) % 2 == 0 else -1
        wide = k % 2 == 0
        x = .10 * s
        feet = {"fL": (x + .24, 0) if s < 0 or wide else (x + .13, 0), "fR": (x - .24, 0) if s > 0 or wide else (x - .13, 0)}
        add(16 + k, FLICK("L", wide), FLICK("R", wide), sway(s if not wide else s * .3, 1), feet,
            hips=(x + .06 * s, -.10 if wide else -.03, 0), chest=(4, 14 * s if wide else 5 * s, 5 * s), head=(-2 if wide else 5, 6 * s, 8 * s))
    # 4: a heart over the head, swaying; then both hands to the cheeks, looking to one side and the other
    for k in range(4):
        add(24 + k, CROWN("L"), CROWN("R"), sway(1 if k % 2 == 0 else -1, 1.1, -3))
    for k in range(4):
        d = 1 if k < 2 else -1
        add(28 + k, CHEEK("L"), CHEEK("R"), sway(d, .9 if k % 2 == 0 else .5), hips=(.07 * d, -.075 if k % 2 == 0 else -.02, 0), chest=(5, 10 * d, 5 * d), head=(3, 12 * d, 12 * d))
    # 5: hands on the hips, hip bumps: single, single, double
    for beat, s in ((32, 1), (33, -1), (34, 1), (34.5, .2), (35, 1), (36, -1), (37, 1), (38, -1), (38.5, -.2), (39, -1)):
        add(beat, HIP("L"), HIP("R"), sway(s, 1.25, 1), head=(0, -10 * np.sign(s), 9 * s))
    # 6: chin on the hand, dreaming, once each way; then telling a secret to the right and to the left
    for k in range(4):
        t, o, d = ("R", "L", -1) if k < 2 else ("L", "R", 1)
        add(40 + k, CHIN(t), PROP(o), sway(d, .9 if k % 2 == 0 else .6), chest=(3, 12 * d, 4 * d), head=(-2, 8 * d, 11 * d), hips=(.08 * d, -.06 if k % 2 == 0 else -.02, 0))
    for k in range(4):
        t, o, d = ("R", "L", -1) if k < 2 else ("L", "R", 1)
        add(44 + k, CUP(t), HIP(o), sway(d, 1.1 if k % 2 == 0 else .7), chest=(12 if k % 2 == 0 else 7, 24 * d, -7 * d), head=(5 if k % 2 == 0 else 0, 14 * d, -6 * d), hips=(.09 * d, -.07 if k % 2 == 0 else -.03, 0))
    # 7: point right, left, right, cross, open
    for k, s in enumerate("RLRL"):
        d = 1 if s == "L" else -1
        add(48 + k, POINT(s), HIP("L" if s == "R" else "R"), sway(-d, .9), chest=(4, -14 * d, 3 * d), head=(3, 4 * d, -7 * d))
    add(52, CROSS("L"), CROSS("R"), sway(0), hips=(0, -.12, 0), chest=(11, 0, 0), head=(14, 0, 0), hL=0, hR=0)
    add(53, WIDE("L"), UP("R"), sway(1, .8), head=(-6, 0, 6))
    add(54, UP("L"), WIDE("R"), sway(-1, .8), head=(-6, 0, -6))
    add(55, UP("L"), UP("R"), sway(0), hips=(0, -.02, 0), hL=25, hR=25, head=(-10, 0, 0))
    # 8: once round, a last kiss, and the closing pose
    for k in range(4):
        up = [hand(s, (.40, .78, .12), (.7, .7, .1), (0, .4, 1), (0, -1, -.4), .1) for s in "LR"]
        add(56 + k, *up, sway(1 if k % 2 else -1, .35), turn=90 * (k + 1), hL=22, hR=22)
    add(60, KISS("R"), HIP("L"), sway(-1, .8, 5), turn=360); add(61.5, BLOW("R"), HIP("L"), sway(1, 1.1, -5), turn=360)
    add(62.5, HIP("L"), LIPS("R"), sway(-1, 1.3, 0), turn=360, head=(0, 12, -13))
    return K


def tracks():
    """every value on every frame: a pose is reached on its beat and left shortly before the next one"""
    K = [(b, {**REST, **p}) for b, p in routine()]
    K = [(K[-1][0] - BEATS, {**K[-1][1], "turn": 0})] + K + [(BEATS, {**K[0][1], "turn": 360})]
    t = np.arange(BEATS * PER_BEAT) / PER_BEAT
    out, moved = {}, {"L": 0, "R": 0}
    for name in REST:
        v = np.array([np.atleast_1d(np.asarray(p[name], float)) for _, p in K])
        y = np.zeros((len(t), v.shape[1]))
        for (b0, _), (b1, _), a, b in zip(K[:-1], K[1:], v[:-1], v[1:]):
            m = (t >= b0) & (t < b1)
            go = min(b1 - b0, 1.0 if name in ("hips", "tilt", "chest", "head", "turn") else .8)      # the body flows, hands and feet snap
            u = np.clip((t[m] - (b1 - go)) / go, 0, 1)
            y[m] = a + (b - a) * (u * u * (3 - 2 * u))[:, None]
            if name in ("fL", "fR") and np.hypot(*(b - a)) > .03:
                moved[name[1]] = moved[name[1]] + np.bincount(np.flatnonzero(m), np.sin(np.pi * u) * .07, len(t))
        out[name] = gaussian_filter1d(y, .055 * PER_BEAT, axis=0, mode="nearest" if name == "turn" else "wrap")
    spin = (t >= 55) & (t < 59)                                              # little steps while turning
    for s, o in (("L", 0), ("R", .5)):
        out["lift" + s] = moved[s] + spin * .055 * np.maximum(0, np.sin(2 * np.pi * (t + o)))
    out["hips"][:, 1] -= .036 * (.5 + .5 * np.cos(2 * np.pi * t))            # a soft bounce into every beat
    return t, out


unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def frame(d, n):
    """orthonormal frames: first axis d, second as close to n as possible"""
    d = unit(d)
    n = unit(n - (n * d).sum(-1, keepdims=True) * d)
    return np.stack([d, n, np.cross(d, n)], -1)


def chain(root, target, l1, l2, pole):
    """directions of the two bones from root to target, the joint pushed towards pole; and the hinge axis"""
    v = target - root
    r = np.linalg.norm(v, axis=-1, keepdims=True)
    e = v / r
    r = np.clip(r, abs(l1 - l2) + .02, (l1 + l2) * .998)
    a = (r * r + l1 * l1 - l2 * l2) / (2 * r)
    h = np.sqrt(np.maximum(l1 * l1 - a * a, 0))
    side = unit(pole - (pole * e).sum(-1, keepdims=True) * e)
    knee = e * a + side * h
    return unit(knee), unit(e * r - knee), root + e * r


def kiss(rig):
    """(rotations away from the T-pose for 22 bones, hips position, foot clearance, 0) and the finger shapes per beat"""
    from build_actors import rotate
    T, up = [], rig["parent"]
    for b in range(22):                                                     # joints of the T-pose, in leg lengths from the hips
        T.append(np.zeros(3) if up[b] < 0 else T[up[b]] + rotate(np.array(rig["base"][up[b]]), rig["offset"][b]) / rig["leg"])
    T = np.array(T)
    t, k = tracks()
    n = len(t)
    euler = lambda a: Rot.from_euler("YXZ", np.column_stack([rad(a[:, 1]), rad(a[:, 0]), rad(a[:, 2])]))
    hips, chest, head, turn = euler(k["tilt"]), euler(k["chest"]), euler(k["head"]), Rot.from_rotvec(np.outer(rad(k["turn"][:, 0]), [0, 1, 0]))
    R = [None] * 22
    share = lambda u: Rot.from_rotvec(hips.as_rotvec() * (1 - u) + chest.as_rotvec() * u)
    R[0], R[1], R[2], R[3] = hips, share(.35), share(.7), chest
    R[4] = Rot.from_rotvec(chest.as_rotvec() * .5 + head.as_rotvec() * .5)
    R[5] = head
    pos = {0: k["hips"].copy()}
    pos[0][:, 1] = k["hips"][:, 1]
    for b in (1, 2, 3, 4, 5, 6, 10):
        pos[b] = pos[up[b]] + R[up[b]].apply(T[b] - T[up[b]])
    body = lambda p: pos[3] + chest.apply(p - T[3])                          # a point carried by the chest
    for s, (c, a, f, h) in (("L", (6, 7, 8, 9)), ("R", (10, 11, 12, 13))):
        m = 1 if s == "L" else -1
        raise_ = np.clip((k[s][:, 1] - .7) / .4, 0, 1) * 22                    # the shoulder goes up with the arm
        R[c] = chest * Rot.from_rotvec(np.outer(rad(raise_ * m), [0, 0, 1]))
        pos[a] = pos[c] + R[c].apply(T[a] - T[c])
        u, w, wrist = chain(pos[a], body(k[s]), np.linalg.norm(T[f] - T[a]), np.linalg.norm(T[h] - T[f]), chest.apply(k[s + "e"]))
        hinge = np.cross(u, w)
        hinge = np.where(np.linalg.norm(hinge, axis=-1, keepdims=True) > .02, hinge, np.cross(u, chest.apply(np.array([0, 0, 1.0]))))
        rest_h = np.array([0, -1.0 * m, 0])
        to = lambda d, axis, d0, axis0: Rot.from_matrix(frame(d, axis) @ np.swapaxes(frame(d0[None], np.asarray(axis0, float)[None]), 1, 2))
        R[a] = to(u, hinge, T[f] - T[a], rest_h)
        free = to(w, hinge, T[h] - T[f], rest_h)
        R[h] = to(chest.apply(k[s + "d"]), chest.apply(k[s + "p"]), T[h] - T[f], (0, -1, 0))
        # the forearm takes half of the hand's twist
        rel = free.inv() * R[h]
        axis = unit(T[h] - T[f])
        q = rel.as_quat()
        twist = 2 * np.arctan2((q[:, :3] * axis).sum(1), q[:, 3])
        twist = np.unwrap((twist + np.pi) % (2 * np.pi) - np.pi)
        R[f] = free * Rot.from_rotvec(axis * twist[:, None] * .6)
    for s, (a, f, h, toe) in (("L", (14, 15, 16, 17)), ("R", (18, 19, 20, 21))):
        heel, out = k["h" + s][:, 0], k["t" + s][:, 0]
        R[h] = Rot.from_euler("YX", np.column_stack([rad(out), rad(heel)]))
        R[toe] = Rot.from_rotvec(np.outer(rad(out), [0, 1, 0]))
        ball = np.column_stack([k["f" + s][:, 0], np.full(n, T[toe][1]) + k["lift" + s] + .055, k["f" + s][:, 1] + T[toe][2] - T[h][2] - .03])
        ankle = ball - R[h].apply(T[toe] - T[h])
        hip = pos[0] + hips.apply(T[a])
        u, w, _ = chain(hip, ankle, np.linalg.norm(T[f] - T[a]), np.linalg.norm(T[h] - T[f]), Rot.from_rotvec(np.outer(rad(out * .8), [0, 1, 0])).apply(np.array([0, 0, 1.0])))
        R[a] = Rot.from_matrix(frame(u, np.cross(u, w)) @ np.swapaxes(frame((T[f] - T[a])[None], np.array([[1.0, 0, 0]])), 1, 2))
        R[f] = Rot.from_matrix(frame(w, np.cross(u, w)) @ np.swapaxes(frame((T[h] - T[f])[None], np.array([[1.0, 0, 0]])), 1, 2))
    q = np.stack([(turn * r).as_quat() for r in R], 1)
    for i in range(1, n):
        q[i][(q[i] * q[i - 1]).sum(-1) < 0] *= -1
    fingers = np.column_stack([k["cL"], k["iL"], k["cR"], k["iR"]])[::PER_BEAT // 3]
    return q, turn.apply(pos[0]), np.minimum(k["liftL"], k["liftR"]), 0.0, np.round(fingers, 2)
