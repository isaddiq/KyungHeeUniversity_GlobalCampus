"""Downloads the Microsoft Rocketbox models used for people and animals (MIT licence) into data/raw/rocketbox.

https://github.com/microsoft/Microsoft-Rocketbox - only colour (and, for the walker, relief) pictures, stored as 1024 px PNG.
"""
from __future__ import annotations

import io
import shutil
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

from common import RAW, read_json

BASE = "https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/master/"
LIST = "https://api.github.com/repos/microsoft/Microsoft-Rocketbox/git/trees/master?recursive=1"
WALKER, FACE, ANIMALS = "Male_Adult_10", "Business_Male_02", ("Goat_White_01", "Bird_Duck_Male_01")
CROWD = [f"Female_Adult_{k}" for k in ("02", "05", "07", "08", "09", "12", "14")] + [f"Male_Adult_{k}" for k in ("02", "06", "09", "11", "20")]
OUT = RAW / "rocketbox"


def fetch(path, size=1024):
    name = path.split("/")[-3]
    f = OUT / name / path.split("/")[-2] / path.split("/")[-1]
    f = f.with_suffix(".png") if f.suffix == ".tga" else f
    if not f.exists():
        f.parent.mkdir(parents=True, exist_ok=True)
        data = urllib.request.urlopen(BASE + path, timeout=90).read()
        if f.suffix == ".png":
            im = Image.open(io.BytesIO(data))
            im.thumbnail((size, size), Image.LANCZOS)
            im.save(f)
        else:
            f.write_bytes(data)
    return f


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    listing = OUT / "listing.json"
    if not listing.exists():
        listing.write_bytes(urllib.request.urlopen(LIST, timeout=60).read())
    want = []
    for e in read_json(listing)["tree"]:
        p = e["path"].split("/")
        if p[0] != "Assets" or len(p) < 3 or p[-3] not in (*CROWD, WALKER, FACE, *ANIMALS):
            continue
        n = p[-1].lower()
        if (n.endswith(".fbx") and "facial" not in n) or n.endswith("color.tga") or (p[-3] in (WALKER, FACE) and n.endswith("normal.tga")):
            want.append(e["path"])
    with ThreadPoolExecutor(10) as ex:
        files = list(ex.map(lambda p: fetch(p, 2048 if f"/{FACE}/" in p else 1024), want))
    # the walker = the body of WALKER with the head of FACE; tools/player_jacket.py paints on these full-size pictures
    player = OUT / "Player"
    (player / "Export").mkdir(parents=True, exist_ok=True)
    (player / "src").mkdir(exist_ok=True)
    shutil.copy(OUT / WALKER / "Export" / f"{WALKER}.fbx", player / "Export")
    for p in want:
        f = player / "src" / (p.split("/")[-1][:-4] + ".png")
        if f"/{WALKER}/" in p and "_body_" in p and not f.exists():
            Image.open(io.BytesIO(urllib.request.urlopen(BASE + p, timeout=90).read())).save(f)
    (OUT / "LICENSE.md").exists() or (OUT / "LICENSE.md").write_bytes(urllib.request.urlopen(BASE + "LICENSE.md", timeout=30).read())
    print(len(files), "files", round(sum(f.stat().st_size for f in files) / 1e6), "MB")


if __name__ == "__main__":
    main()
