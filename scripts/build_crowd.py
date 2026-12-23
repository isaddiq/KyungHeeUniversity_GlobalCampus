"""Pedestrians for the campus: twelve light Rocketbox people (MIT licence) in one file and one picture.

Inputs (git-ignored): data/raw/crowd/<name>.npz and .png from tools/crowd_people.py, the T-pose of data/raw/mocap/77_02.bvh.
Outputs: web/data/actors/crowd.bin.gz (JSON header, then int16 columns) and crowd.webp. web/js/crowd.js poses them with the
same motion clips as the other characters: per bone one correction `fix` that turns the model's own rest pose into the T-pose.
"""
from __future__ import annotations

import gzip
import json
import struct

import numpy as np
from PIL import Image

from build_actors import AIM, BONES, FOLLOW, OUT, arc, load_bvh
from common import RAW

SRC = RAW / "crowd"
CELL_W, CELL_H, COLS = 512, 384, 4


def main():
    names, _, P0, _ = load_bvh(RAW / "mocap" / "77_02.bvh")
    tpose = P0[0, [names.index(b) for b in BONES]]
    files = sorted(SRC.glob("*.npz"))
    rows = -(-len(files) // COLS)
    atlas = Image.new("RGBA", (COLS * CELL_W, rows * CELL_H))
    people, body = [], []
    for k, f in enumerate(files):
        d = np.load(f)
        gl = lambda a: np.column_stack([-a[:, 0], a[:, 2], a[:, 1]])                      # y up, z forward, as in the clips
        p, n, heads = gl(d["p"]), gl(d["n"]), gl(d["heads"])
        cx, cy = k % COLS, k // COLS
        a = np.asarray(Image.open(f.with_suffix(".png")).convert("RGBA")).astype(float)[:CELL_H]
        # hair: dark brown to black
        hair = np.zeros(a.shape[:2])
        hair[:, 320:] = np.clip((105 - a[:, 320:, :3].max(-1)) / 40, 0, 1)
        hair[192:, 320:] = 1
        grey = a[..., :3].mean(-1, keepdims=True)
        a[..., :3] = a[..., :3] * (1 - hair[..., None]) + (grey * 0.62 * [1.06, 0.98, 0.94] + 3) * hair[..., None]
        atlas.paste(Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA"), (cx * CELL_W, cy * CELL_H))
        uv = np.column_stack([(d["uv"][:, 0] + cx) / COLS, (d["uv"][:, 1] * 512 / CELL_H + cy) / rows])
        q = np.column_stack([np.round(p * 1000), np.round(n * 100), np.round(uv * 32000), d["b"][:, 0] + 22 * d["b"][:, 1], np.round(d["w"] * 250)]).astype(int)
        _, first, inv = np.unique(q, axis=0, return_index=True, return_inverse=True)
        order = np.argsort(first)
        rank = np.empty(len(order), int)
        rank[order] = np.arange(len(order))
        v, idx = q[first[order]], rank[inv.ravel()][d["t"].ravel()]
        fix = [np.array([0, 0, 0, 1.0])] * 22
        for b, child in AIM.items():
            fix[b] = arc(heads[child] - heads[b], tpose[child] - tpose[b])
        for b, src in FOLLOW.items():
            fix[b] = fix[src]
        r = lambda x: [round(float(c), 4) for c in x]
        leg = np.linalg.norm(heads[14] - heads[15]) + np.linalg.norm(heads[15] - heads[16])
        people.append({"name": f.stem, "v": len(v), "i": len(idx), "heads": [r(h) for h in heads], "fix": [r(x) for x in fix], "leg": round(float(leg), 4)})
        body += [np.diff(v, axis=0, prepend=0).T.ravel(), np.diff(idx, prepend=0)]
    data = np.concatenate(body)
    assert np.abs(data).max() < 65536
    h = json.dumps({"people": people}, separators=(",", ":")).encode()
    h += b" " * (-len(h) % 4)
    blob = gzip.compress(struct.pack("<I", len(h)) + h + data.astype(np.int64).astype("<i2", casting="unsafe").tobytes(), 9, mtime=0)
    (OUT / "crowd.bin.gz").write_bytes(blob)
    atlas.save(OUT / "crowd.webp", quality=80, alpha_quality=80, method=6)
    print(len(people), "people,", sum(q["i"] for q in people) // 3, "triangles,", sum(q["v"] for q in people), "vertices,", len(blob) // 1000, "kB +", (OUT / "crowd.webp").stat().st_size // 1000, "kB", atlas.size)


if __name__ == "__main__":
    main()
