// What people can stand on, and what stops them, on the models: steps, landings, ramps, decks, parapets, planters. buildWalk() works
// it out once from the models themselves (scripts/bake_models.py -> web/data/baked/walk.*); WalkSurface reads it on the site.
//
// Plan grid of 0.25 m. Every upward face is a possible floor. Starting from the open ground, a floor is kept when somebody can get
// there from the next cell with a step of at most CLIMB and has room to stand; what lies under or behind a model and is never
// reached is solid. So stairs carry, and nobody walks into walls or roofs, without a list of stairs.
const ORIGIN = [127.0818, 37.2427], MX = 88620, MY = 110950, CELL = .25, B = 32, HALF = 8192;
const CLIMB = .5, ROOM = 1.7, SLICE = .3, REACH = 18, SOLID = 65535;
const key = (i, j) => (j + HALF) * 2 * HALF + i + HALF;

/** meshes: [{ p, n, i, closed? }] in earth-fixed metres, closed = nobody climbs on it (planters, rocks); blocked(lon, lat): inside a building, closed anyway. */
export function buildWalk(meshes, dem, blocked) {
  const C = window.Cesium, floors = new Map(), walls = new Map(), shut = new Set();
  const add = (map, k, v) => { const a = map.get(k); if (a) a.push(v); else map.set(k, [v]); };
  const lonlat = (i, j) => [ORIGIN[0] + (i + .5) * CELL / MX, ORIGIN[1] + (j + .5) * CELL / MY];
  const known = new Map(), ground = (i, j) => { const k = key(i, j); let g = known.get(k); if (g === undefined) known.set(k, g = dem.heightEllipsoid(...lonlat(i, j))); return g; };
  const q = new C.Cartographic(), at = new C.Cartesian3(), D = 180 / Math.PI;
  for (const m of meshes) {
    const n = m.p.length / 3, X = new Float64Array(n), Y = new Float64Array(n), Z = new Float64Array(n);
    for (let v = 0; v < n; v++) {
      at.x = m.p[3 * v]; at.y = m.p[3 * v + 1]; at.z = m.p[3 * v + 2]; C.Cartographic.fromCartesian(at, undefined, q);
      X[v] = (q.longitude * D - ORIGIN[0]) * MX; Y[v] = (q.latitude * D - ORIGIN[1]) * MY; Z[v] = q.height;
    }
    const up = C.Cartesian3.normalize(new C.Cartesian3(m.p[0], m.p[1], m.p[2]), new C.Cartesian3());
    for (let t = 0; t < m.i.length; t += 3) {
      const [a, b, c] = [m.i[t], m.i[t + 1], m.i[t + 2]], ux = X[b] - X[a], uy = Y[b] - Y[a], uz = Z[b] - Z[a], vx = X[c] - X[a], vy = Y[c] - Y[a], vz = Z[c] - Z[a];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
      if (l < 1e-9) continue;
      const lo = Math.min(Z[a], Z[b], Z[c]), hi = Math.max(Z[a], Z[b], Z[c]), g = ground(Math.floor(X[a] / CELL), Math.floor(Y[a] / CELL));
      if (hi < g - 6 || lo > g + REACH) continue;
      if (Math.abs(nz) / l > .6) {
        if (m.n[3 * a] * up.x + m.n[3 * a + 1] * up.y + m.n[3 * a + 2] * up.z <= 0) continue;
        const i0 = Math.ceil(Math.min(X[a], X[b], X[c]) / CELL - .5), i1 = Math.floor(Math.max(X[a], X[b], X[c]) / CELL - .5);
        const j0 = Math.ceil(Math.min(Y[a], Y[b], Y[c]) / CELL - .5), j1 = Math.floor(Math.max(Y[a], Y[b], Y[c]) / CELL - .5);
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const x = (i + .5) * CELL - X[a], y = (j + .5) * CELL - Y[a], s = (x * vy - y * vx) / nz, r = (ux * y - uy * x) / nz;
          if (s >= -1e-6 && r >= -1e-6 && s + r <= 1 + 1e-6) { add(floors, key(i, j), Z[a] + s * uz + r * vz); if (m.closed && Z[a] + s * uz + r * vz > ground(i, j) + .1) shut.add(key(i, j)); }
        }
      } else {                                                                 // where the face stands, slice by slice
        for (let k = Math.ceil(Math.max(lo, g - 6) / SLICE); k * SLICE <= Math.min(hi, g + REACH); k++) {
          const z = k * SLICE, P = [];
          for (const [d, e] of [[a, b], [b, c], [c, a]]) if ((Z[d] > z) !== (Z[e] > z)) { const u = (z - Z[d]) / (Z[e] - Z[d]); P.push([X[d] + u * (X[e] - X[d]), Y[d] + u * (Y[e] - Y[d])]); }
          if (P.length < 2) continue;
          const [[ax, ay], [bx, by]] = P, steps = Math.ceil(Math.hypot(bx - ax, by - ay) / (CELL / 2)) || 1;
          for (let u = 0; u <= steps; u++) add(walls, key(Math.floor((ax + (bx - ax) * u / steps) / CELL), Math.floor((ay + (by - ay) * u / steps) / CELL)), z);
        }
      }
    }
  }
  // the possible floors of every cell under or in a model
  const cells = new Map();
  for (const k of new Set([...floors.keys(), ...walls.keys()])) {
    const i = k % (2 * HALF) - HALF, j = Math.floor(k / (2 * HALF)) - HALF, g = ground(i, j), W = walls.get(k) ?? [];
    if (blocked(...lonlat(i, j))) { cells.set(k, null); continue; }
    const H = [g];
    for (const z of (floors.get(k) ?? []).sort((a, b) => a - b)) if (z > H.at(-1) + .03) H.push(z);
    const inTheWay = (h, z) => z > h + CLIMB + .05 && z < h + ROOM;
    cells.set(k, { i, j, g, H: shut.has(k) ? [] : H.filter((h) => !W.some((z) => inTheWay(h, z)) && !H.some((z) => inTheWay(h, z))), got: new Set() });
  }
  const todo = [], near = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const reach = (c, from) => { for (const h of c.H) if (!c.got.has(h) && Math.abs(h - from) <= CLIMB) { c.got.add(h); todo.push([c, h]); } };
  for (const c of cells.values()) if (c) for (const [a, b] of near) if (!cells.has(key(c.i + a, c.j + b)) && !blocked(...lonlat(c.i + a, c.j + b))) reach(c, ground(c.i + a, c.j + b));
  while (todo.length) {
    const [c, h] = todo.pop();
    for (const [a, b] of near) { const o = cells.get(key(c.i + a, c.j + b)); if (o) reach(o, h); }
  }
  // blocks of 32 x 32 cells: centimetres above the block's own level, 0 = plain ground, SOLID = no way through
  const blocks = new Map();
  let steps = 0, solid = 0;
  for (const c of cells.values()) {
    if (!c) continue;
    const h = c.got.size ? Math.max(...c.got) : null;
    if (h !== null && h < c.g + .03) continue;
    if (h === null) solid++; else steps++;
    const bi = Math.floor(c.i / B), bj = Math.floor(c.j / B), k = `${bi},${bj}`;
    if (!blocks.has(k)) blocks.set(k, { bi, bj, list: [] });
    blocks.get(k).list.push([(c.j - bj * B) * B + c.i - bi * B, h]);
  }
  const head = [], data = new Uint16Array(blocks.size * B * B);
  [...blocks.values()].sort((a, b) => a.bj - b.bj || a.bi - b.bi).forEach((b, n) => {
    const zs = b.list.map((q) => q[1]).filter((z) => z !== null), z0 = zs.length ? Math.floor(Math.min(...zs) * 100) / 100 : 0;
    head.push([b.bi, b.bj, z0]);
    for (const [o, z] of b.list) data[n * B * B + o] = z === null ? SOLID : 1 + Math.round((z - z0) * 100);
  });
  const text = new TextEncoder().encode(JSON.stringify(head)), pad = (4 - text.length % 4) % 4, bytes = new Uint8Array(4 + text.length + pad + data.byteLength);
  new DataView(bytes.buffer).setUint32(0, text.length + pad, true); bytes.set(text, 4); bytes.fill(32, 4 + text.length, 4 + text.length + pad); bytes.set(new Uint8Array(data.buffer), 4 + text.length + pad);
  return { bytes, steps, solid, blocks: blocks.size };
}

export class WalkSurface {
  constructor(buffer) {
    const n = new DataView(buffer).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, n)));
    this.data = new Uint16Array(buffer, 4 + n);
    this.blocks = new Map(head.map(([i, j, z], k) => [key(i, j), [k * B * B, z]]));
  }

  _value(lon, lat) {
    const i = Math.floor((lon - ORIGIN[0]) * MX / CELL), j = Math.floor((lat - ORIGIN[1]) * MY / CELL), bi = Math.floor(i / B), bj = Math.floor(j / B);
    const b = this.blocks.get(key(bi, bj));
    this.z0 = b?.[1];
    return b ? this.data[b[0] + (j - bj * B) * B + i - bi * B] : 0;
  }

  /** Ellipsoidal height of the step, landing or deck at a point, or undefined where the plain ground counts. */
  top(lon, lat) { const v = this._value(lon, lat); return v && v !== SOLID ? this.z0 + (v - 1) / 100 : undefined; }
  solid(lon, lat) { return this._value(lon, lat) === SOLID; }
}
