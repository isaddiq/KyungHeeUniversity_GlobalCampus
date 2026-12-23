"""Ground sampler: the raw 30 m DEM crops (build_terrain.py) and the corrected campus ground (campus_terrain.py)."""
from __future__ import annotations

import numpy as np

from common import RAW, read_json


class Grid:
    def __init__(self, arr: np.ndarray, meta: dict):
        self.z = arr
        self.west, self.north = meta["west"], meta["north"]
        self.dlon, self.dlat = meta["dlon"], meta["dlat"]
        self.rows, self.cols = arr.shape

    def sample(self, lon, lat):
        lon = np.asarray(lon, float)
        lat = np.asarray(lat, float)
        fx = np.clip((lon - self.west) / self.dlon, 0, self.cols - 1.000001)
        fy = np.clip((self.north - lat) / self.dlat, 0, self.rows - 1.000001)
        x0 = np.floor(fx).astype(int)
        y0 = np.floor(fy).astype(int)
        tx, ty = fx - x0, fy - y0
        z = self.z
        return (z[y0, x0] * (1 - tx) * (1 - ty) + z[y0, x0 + 1] * tx * (1 - ty)
                + z[y0 + 1, x0] * (1 - tx) * ty + z[y0 + 1, x0 + 1] * tx * ty)


class Conditioned:
    """Corrected campus ground (campus_terrain.py) with the local grades of terrain_mods.py on top."""

    def __init__(self, ground, cond):
        self.ground, self.cond = ground, cond

    def sample(self, lon, lat):
        z = self.ground.sample(lon, lat)
        return self.cond(lon, lat, z) if self.cond else z


def load(raw: bool = False):
    """(dtm, dsm). By default dtm is the ground the viewer shows (campus_terrain.py + terrain_mods.py);
    raw=True returns the untouched FABDEM crop (accuracy checks)."""
    meta = read_json(RAW / "crop_meta.json")
    dsm = Grid(np.load(RAW / "dsm_crop.npy"), meta)
    arr = np.load(RAW / "dtm_crop.npy")
    if not raw:
        from terrain_mods import load_conditioner
        from campus_terrain import CampusGround
        return Conditioned(CampusGround(Grid(arr, meta)), load_conditioner()), dsm
    return Grid(arr, meta), dsm
