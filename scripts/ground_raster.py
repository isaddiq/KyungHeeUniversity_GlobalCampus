"""Rasterising helpers shared by build_trees.py and build_ground_texture.py (web/data/ground.json -> masks)."""
from __future__ import annotations

import math

import numpy as np
from PIL import Image, ImageDraw

from common import WEB_DATA, read_json

LAT_C, LON_C = 37.2424, 127.08
MX = 111_320.0 * math.cos(math.radians(LAT_C))
MY = 110_950.0


class Window:
    """A lon/lat rectangle drawn on a w x h pixel canvas (row 0 = north)."""

    def __init__(self, west, south, east, north, w, h):
        self.west, self.south, self.east, self.north, self.w, self.h = west, south, east, north, w, h
        self.mx, self.my = (east - west) * MX / w, (north - south) * MY / h      # metres per pixel

    def px(self, ring, k=1):
        a = np.asarray(ring, float)
        return np.column_stack([(a[:, 0] - self.west) / (self.east - self.west) * self.w * k,
                                (self.north - a[:, 1]) / (self.north - self.south) * self.h * k])

    def lonlat(self):
        lon = self.west + (np.arange(self.w) + 0.5) / self.w * (self.east - self.west)
        lat = self.north - (np.arange(self.h) + 0.5) / self.h * (self.north - self.south)
        return np.meshgrid(lon, lat)

    def overlaps(self, ring):
        a = np.asarray(ring, float)
        return a[:, 0].max() > self.west and a[:, 0].min() < self.east and a[:, 1].max() > self.south and a[:, 1].min() < self.north

    def mask(self, polygons, ss=1):
        """Coverage 0..1 of polygons ([outer, hole, ...] in lon/lat); ss = supersampling. None when nothing is inside."""
        polys = [p for p in polygons if self.overlaps(p[0])]
        if not polys:
            return None
        im = Image.new("L", (self.w * ss, self.h * ss), 0)
        dr = ImageDraw.Draw(im)
        polys.sort(key=lambda p: -np.ptp(np.asarray(p[0])[:, 0]) * np.ptp(np.asarray(p[0])[:, 1]))   # holes never erase smaller islands
        for p in polys:
            dr.polygon([tuple(q) for q in self.px(p[0], ss)], fill=255)
            for hole in p[1:]:
                dr.polygon([tuple(q) for q in self.px(hole, ss)], fill=0)
        if ss > 1:
            im = im.resize((self.w, self.h), Image.BOX)
        return np.asarray(im, np.float32) / 255.0


def fills_by_kind():
    out = {}
    for f in read_json(WEB_DATA / "ground.json")["fills"]:
        out.setdefault(f["k"], []).append(f["c"])
    return out


def building_polygons():
    out = []
    for f in read_json(WEB_DATA / "buildings_campus.geojson")["features"]:
        g = f["geometry"]
        out += [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
    return out
