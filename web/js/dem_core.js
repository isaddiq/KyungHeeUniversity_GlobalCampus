// DEM sampling core with no Cesium dependency, shared by the page (terrain.js) and the terrain tile
// workers (terrain_worker.js): the 2 m campus ground grid (EGM2008 orthometric, scripts/campus_terrain.py)
// and the EGM2008 geoid grid. The grid already holds every road, platform and local grade.
export class DemGrid {
  constructor(meta, buffer) {
    this.meta = meta;
    this.rows = meta.rows;
    this.cols = meta.cols;
    this.west = meta.west; this.north = meta.north;
    this.east = meta.east; this.south = meta.south;
    this.dlon = meta.dlon; this.dlat = meta.dlat;
    const dq = new Int16Array(buffer), { rows, cols } = this;
    if (dq.length !== rows * cols) throw new Error("DEM size mismatch");
    this.h = new Float32Array(dq.length);
    for (let r = 0, first = 0; r < rows; r++) {
      let v = first += dq[r * cols];                    // column 0 is delta-coded down the column, the rest along the row
      for (let c = 0; c < cols; c++) {
        if (c) v += dq[r * cols + c];
        this.h[r * cols + c] = v * meta.scale + meta.offset;
      }
    }
    const g = meta.geoid;
    this.geoid = { ...g, N: g.N_m.flat(), gdx: (g.east - g.west) / (g.nx - 1), gdy: (g.north - g.south) / (g.ny - 1) };
    // edge mean, used to fade terrain smoothly to a constant outside the data window
    let s = 0, n = 0;
    for (let c = 0; c < this.cols; c++) { s += this.h[c] + this.h[(this.rows - 1) * this.cols + c]; n += 2; }
    for (let r = 0; r < this.rows; r++) { s += this.h[r * this.cols] + this.h[r * this.cols + this.cols - 1]; n += 2; }
    this.edgeMean = s / n;
  }

  contains(lon, lat) {
    return lon >= this.west && lon <= this.east && lat >= this.south && lat <= this.north;
  }

  /** Bilinear orthometric height (m, EGM2008). Outside the grid, fades to the edge mean over ~2 km. */
  heightOrtho(lon, lat) {
    const fxRaw = (lon - this.west) / this.dlon;
    const fyRaw = (this.north - lat) / this.dlat;
    const fx = Math.min(Math.max(fxRaw, 0), this.cols - 1.000001);
    const fy = Math.min(Math.max(fyRaw, 0), this.rows - 1.000001);
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    const i = y0 * this.cols + x0, h = this.h;
    const v = h[i] * (1 - tx) * (1 - ty) + h[i + 1] * tx * (1 - ty) +
      h[i + this.cols] * (1 - tx) * ty + h[i + this.cols + 1] * tx * ty;
    const ox = Math.max(0, -fxRaw, fxRaw - (this.cols - 1)) * this.meta.spacing_m.x;
    const oy = Math.max(0, -fyRaw, fyRaw - (this.rows - 1)) * this.meta.spacing_m.y;
    const out = Math.hypot(ox, oy);
    if (out <= 0) return v;
    const t = Math.min(1, out / 2000);
    const s = t * t * (3 - 2 * t);
    return v * (1 - s) + this.edgeMean * s;
  }

  /** EGM2008 geoid undulation N (m), bilinear on the 9x9 PROJ-derived grid (clamped). */
  geoidN(lon, lat) {
    const g = this.geoid;
    const fx = Math.min(Math.max((lon - g.west) / g.gdx, 0), g.nx - 1.000001);
    const fy = Math.min(Math.max((g.north - lat) / g.gdy, 0), g.ny - 1.000001);
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    const i = y0 * g.nx + x0, N = g.N;
    return N[i] * (1 - tx) * (1 - ty) + N[i + 1] * tx * (1 - ty) + N[i + g.nx] * (1 - tx) * ty + N[i + g.nx + 1] * tx * ty;
  }

  /** WGS84 ellipsoidal height of the bare-earth surface: h = H + N */
  heightEllipsoid(lon, lat) {
    return this.heightOrtho(lon, lat) + this.geoidN(lon, lat);
  }

  orthoToEllipsoid(lon, lat, H) { return H + this.geoidN(lon, lat); }

  statsInRect(w, s, e, n) {
    let mn = Infinity, mx = -Infinity;
    for (let r = 0; r < this.rows; r++) {
      const lat = this.north - r * this.dlat;
      if (lat < s || lat > n) continue;
      for (let c = 0; c < this.cols; c++) {
        const lon = this.west + c * this.dlon;
        if (lon < w || lon > e) continue;
        const v = this.heightOrtho(lon, lat);
        if (v < mn) mn = v; if (v > mx) mx = v;
      }
    }
    return { min: mn, max: mx };
  }
}

/** Ellipsoidal heights of a W x H heightmap tile (row 0 = north), exactly as the terrain provider needs. */
export function sampleTile(dem, w, s, e, n, W, H) {
  const out = new Float32Array(W * H);
  for (let r = 0; r < H; r++) {
    const lat = n - (r / (H - 1)) * (n - s);
    for (let c = 0; c < W; c++) {
      const lon = w + (c / (W - 1)) * (e - w);
      out[r * W + c] = dem.heightEllipsoid(lon, lat);
    }
  }
  return out;
}
