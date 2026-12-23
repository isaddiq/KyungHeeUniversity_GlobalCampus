"""The buildings file for the browser: only the university's own buildings (in_campus = true).

The full layers with the ~600 m context ring stay in data/model/ (buildings, roads, landcover). They are the
pipeline's inputs and are not published. The site paints roads and landcover from the ground tiles, so
web/data/buildings_campus.geojson is the only feature layer it needs besides the boundary and the POIs.
"""
from __future__ import annotations

from common import MODEL_DATA, WEB_DATA, read_json, write_json


def main():
    fc = read_json(MODEL_DATA / "buildings.geojson")
    sub = [f for f in fc["features"] if f["properties"].get("in_campus")]
    write_json(WEB_DATA / "buildings_campus.geojson", {"type": "FeatureCollection", "features": sub}, compact=True)
    print("web subset: buildings", len(fc["features"]), "->", len(sub))


if __name__ == "__main__":
    main()
