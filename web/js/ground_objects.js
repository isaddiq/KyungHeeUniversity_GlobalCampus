// 3D ground details use mapped outlines where available and estimated geometry from campus photographs.
import { Mesh, Frame, Local, STY, hex, createFacadeAppearance } from "./mesh.js";
import { figure } from "./khu_landmarks.js";
import { geometryFromItems } from "./baked.js";
const Cesium = window.Cesium;

const GRANITE = hex("#dcd8cf"), TILE = hex("#4aa3d4"), WHITE = hex("#f3f1ec"), HEDGE = hex("#3c6a2c"), JET = hex("#e8f4fb");

function centroidOf(ring) {
  let x = 0, y = 0;
  const pts = ring.slice(0, -1);
  for (const [a, b] of pts) { x += a; y += b; }
  return [x / pts.length, y / pts.length];
}

/** Annulus top (flat ring) between radii r0 < r1 at height z. */
function annulus(G, r0, r1, z, col, seg = 40) {
  for (let k = 0; k < seg; k++) {
    const A = k / seg * 2 * Math.PI, B = (k + 1) / seg * 2 * Math.PI;
    const P = (r, a) => [Math.cos(a) * r, Math.sin(a) * r, z];
    G.quad(P(r0, A), P(r0, B), P(r1, B), P(r1, A), [0, 0, 1], [[A * r1, 0], [B * r1, 0], [B * r1, r1 - r0], [A * r1, r1 - r0]], col, STY.STATUE, 1, 2 * Math.PI * r1);
  }
}

function fountain(mesh, water, o, dem) {
  const ring = o.c;
  const [clon, clat] = centroidOf(ring);
  // basins are level: sit on the highest DTM point of the outline (the 30 m DTM slopes across small basins)
  const gmin = Math.max(...ring.map(([lo, la]) => dem.heightEllipsoid(lo, la)), dem.heightEllipsoid(clon, clat));
  const f = new Frame(clon, clat, gmin);
  const G = new Local(mesh, f, [1, 0]);
  // basin radius from the mapped outline area
  let area = 0;
  const loc = ring.map(([lo, la]) => f.local(lo, la));
  for (let k = 0; k < loc.length - 1; k++) area += loc[k][0] * loc[k + 1][1] - loc[k + 1][0] * loc[k][1];
  const R = Math.sqrt(Math.abs(area) / 2 / Math.PI), Ro = R + o.rim_w, zr = o.rim_h, zw = o.water;
  G.cyl({ s: 0, t: 0, z0: -1.5, z1: zr, r0: Ro, seg: 48, col: GRANITE, sty: STY.ASHLAR });          // outer rim wall
  G.cyl({ s: 0, t: 0, z0: 0, z1: zr, r0: R, seg: 48, col: TILE, sty: STY.STATUE });                // tiled inner wall
  annulus(G, R, Ro, zr, GRANITE, 48);
  G.cyl({ s: 0, t: 0, z0: 0.02, z1: 0.05, r0: R, seg: 48, col: TILE, sty: STY.STATUE, cap: true }); // basin floor
  const pos = Cesium.Cartesian3.fromDegreesArray(ring.slice(0, -1).flat());
  water.push(new Cesium.GeometryInstance({
    id: { kind: "landmark", props: { id: o.id, name: o.name || "분수 · Fountain", source: "OSM outline; rim, jets and centrepiece estimated from photographs", ground: gmin } },
    geometry: new Cesium.PolygonGeometry({ polygonHierarchy: new Cesium.PolygonHierarchy(pos), height: gmin + zw, vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT }),
    attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(Cesium.Color.fromCssColorString("#4fb0dc").withAlpha(0.45)) },
  }));
  if (o.jets_ring) {                       // nozzle ring on the basin floor; the water itself is drawn by water.js
    const n = 36, rj = R * NOZZLE_RING, dark = hex("#4b4f50");
    for (let k = 0; k < n; k++) {
      const at = (q, r = rj) => [Math.cos(q / n * 2 * Math.PI) * r, Math.sin(q / n * 2 * Math.PI) * r];
      G.cylBetween([...at(k), zw - 0.06], [...at(k + 1), zw - 0.06], 0.035, dark, STY.STATUE, 6);
      G.cylBetween([...at(k), zw - 0.1], [...at(k), zw + 0.34], 0.016, dark, STY.STATUE, 5);
      if (k % 3 === 0) G.cylBetween([...at(k + .5), zw - 0.05], [...at(k + .5, rj * 1.05), zw + 0.12], 0.055, dark, STY.STATUE, 7);    // lamps
    }
  }
  const cp = o.centre;
  if (cp?.type === "obelisk") {
    // figure faces along `facing` (unit E,N) - towards the open side of the plaza
    const fa = cp.facing ?? [0.6, -0.8];
    const P = new Local(mesh, f, [-fa[1], fa[0]]);                          // +t = facing direction
    const b = cp.base, z0 = zw - 0.2, zp = zw + 1.3;
    P.box({ s0: -b / 2 - 0.15, s1: b / 2 + 0.15, t0: -b / 2 - 0.15, t1: b / 2 + 0.15, z0, z1: zw + 0.25, col: WHITE, sty: STY.STATUE });
    P.box({ s0: -b / 2, s1: b / 2, t0: -b / 2, t1: b / 2, z0: zw + 0.25, z1: zp, col: WHITE, sty: STY.STATUE });
    P.box({ s0: -b / 2 - 0.08, s1: b / 2 + 0.08, t0: -b / 2 - 0.08, t1: b / 2 + 0.08, z0: zp, z1: zp + 0.12, col: WHITE, sty: STY.CORNICE });
    const top = cp.h - 0.45 + zw - 0.2;
    P.cyl({ s: 0, t: 0, z0: zp + 0.12, z1: top, r0: 0.3 * Math.SQRT2, r1: 0.2 * Math.SQRT2, seg: 4, a0: Math.PI / 4, col: WHITE, sty: STY.OBELISK });
    P.cyl({ s: 0, t: 0, z0: top, z1: top + 0.45, r0: 0.2 * Math.SQRT2, r1: 0.02, seg: 4, a0: Math.PI / 4, col: WHITE, sty: STY.STATUE });
    if (cp.figure === "seated") {
      P.box({ s0: -0.45, s1: 0.45, t0: b / 2, t1: b / 2 + 0.55, z0: zw + 0.25, z1: zw + 0.55, col: WHITE, sty: STY.STATUE });
      figure(P, 0, b / 2 + 0.3, zw + 0.55, 1.15, "seated", WHITE);
    }
  }
}

/** Radius of the nozzle ring of a jets_ring fountain, as a share of the basin radius (water.js starts its jets there). */
export const NOZZLE_RING = 0.62;

/** Stone basins standing in the library pool: a wide two-tier bowl and two small flower-shaped ones (photographs). */
function poolBasins(mesh, o, dem) {
  const f = new Frame(o.p[0], o.p[1], dem.heightEllipsoid(...o.p)), G = new Local(mesh, f, o.axis);
  const stone = hex("#d9d6cc"), light = hex("#e6e3da");
  const bowl = (s, t, z, r0, r1, h, seg, col) => {
    G.cyl({ s, t, z0: z, z1: z + h, r0, r1, seg, col, sty: STY.STATUE });
    G.cyl({ s, t, z0: z + h, z1: z + h + 0.12, r0: r1 * 1.03, seg, col: light, sty: STY.STATUE, cap: true });
  };
  for (const [z, r] of [[0, 1.5], [0.35, 1.15]]) G.cyl({ s: 0, t: 0, z0: z, z1: z + 0.4, r0: r, seg: 16, col: stone, sty: STY.STATUE, cap: true });
  G.cyl({ s: 0, t: 0, z0: 0.7, z1: 1.35, r0: 0.75, r1: 0.6, seg: 16, col: stone, sty: STY.COLUMN });
  bowl(0, 0, 1.3, 0.8, 3.1, 0.5, 24, stone);
  for (let k = 0; k < 12; k++) {                                   // lobes round the edge of the lower bowl
    const a = k / 12 * 2 * Math.PI;
    G.sphere({ s: Math.cos(a) * 3.0, t: Math.sin(a) * 3.0, z: 1.82, r: 0.36, sz: 0.55, col: light, seg: 8 });
  }
  G.cyl({ s: 0, t: 0, z0: 1.85, z1: 2.55, r0: 0.5, r1: 0.4, seg: 14, col: stone, sty: STY.COLUMN });
  bowl(0, 0, 2.5, 0.45, 1.35, 0.35, 18, stone);
  G.sphere({ s: 0, t: 0, z: 3.05, r: 0.34, sz: 1.2, col: light, seg: 10, jit: 0.15 });
  for (const t of [-8.2, 8.2]) {
    G.cyl({ s: -11.5, t, z0: 0, z1: 0.75, r0: 0.62, r1: 0.42, seg: 8, col: stone, sty: STY.STATUE });
    bowl(-11.5, t, 0.72, 0.5, 1.45, 0.62, 8, stone);
    for (let k = 0; k < 8; k++) { const a = (k + .5) / 8 * 2 * Math.PI; G.sphere({ s: -11.5 + Math.cos(a) * 1.34, t: t + Math.sin(a) * 1.34, z: 1.36, r: 0.3, sz: 0.5, col: light, seg: 6 }); }
  }
}

/** White copy of The Thinker on its inscribed plinth, facing the library (photographs in folder 25). */
function thinker(mesh, o, dem) {
  const f = new Frame(o.p[0], o.p[1], dem.heightEllipsoid(...o.p)), G = new Local(mesh, f, [o.axis[1], -o.axis[0]]);
  const h = o.h, col = hex("#f1f0ec"), z = 0.85, sty = STY.STATUE;
  const at = (s, t, q) => [s * h, t * h, z + q * h];
  const limb = (a, b, r0, r1) => { G.cylBetween(at(...a), at(...b), r0 * h, col, sty, 10, r1 * h); ball(b, r1 * 1.04); };
  const ball = ([s, t, q], r, sz = 1) => G.sphere({ s: s * h, t: t * h, z: z + q * h, r: r * h, sz, col, seg: 12 });
  G.box({ s0: -1.05, s1: 1.05, t0: -0.85, t1: 0.85, z0: -0.2, z1: z - 0.03, col: hex("#cbc9c3"), sty: STY.STATUE });
  G.box({ s0: -0.8, s1: 0.8, t0: -0.86, t1: -0.85, z0: 0.24, z1: 0.62, col: hex("#b9b7b0"), sty: STY.TABLET });
  G.sphere({ s: 0.02, t: 0.16 * h, z: z + 0.2 * h, r: 0.27 * h, sz: 0.85, jit: 0.1, col: hex("#e6e4de"), seg: 12 });      // rock
  G.box({ s0: -0.24 * h, s1: 0.24 * h, t0: -0.34 * h, t1: 0.36 * h, z0: z - 0.03, z1: z + 0.05 * h, col: hex("#e6e4de"), sty });
  ball([0, .08, .47], .135, .85);                                                            // hips
  limb([0, .08, .48], [0, -.08, .74], .115, .14); ball([0, -.05, .72], .158, .95);            // bent torso
  ball([-.135, -.10, .79], .07); ball([.135, -.10, .79], .07);
  limb([0, -.12, .82], [.01, -.21, .88], .055, .05); ball([.01, -.25, .925], .078, 1.2); ball([.01, -.235, .965], .074, .8);
  limb([-.08, .03, .45], [-.10, -.30, .50], .082, .06); limb([.08, .03, .45], [.10, -.29, .49], .082, .06);      // thighs
  limb([-.10, -.30, .50], [-.075, -.17, .09], .058, .036); limb([.10, -.29, .49], [.085, -.21, .09], .058, .036);
  for (const [s, t] of [[-.075, -.20], [.085, -.24]]) ball([s, t, .065], .05, .55);
  limb([.15, -.11, .79], [-.03, -.29, .58], .05, .042); limb([-.03, -.29, .58], [.01, -.29, .85], .04, .03);     // elbow on the other knee
  limb([-.15, -.11, .79], [-.18, -.18, .58], .05, .042); limb([-.18, -.18, .58], [-.02, -.35, .55], .04, .032);
}

const at = (o, dem) => new Frame(o.p[0], o.p[1], dem.heightEllipsoid(...o.p));

/** Low green steel railing between the roadside lawn and the footpath. */
function railing(mesh, o, dem) {
  const f = new Frame(...o.c[0], 0), G = new Local(mesh, f, [1, 0]), col = hex("#2f7a55");
  const p = o.c.map((q) => [...f.local(...q), dem.heightEllipsoid(...q)]);
  p.forEach(([x, y, z], k) => {
    G.cyl({ s: x, t: y, z0: z - 0.4, z1: z + 0.95, r0: 0.045, seg: 6, col, sty: STY.STATUE });
    const n = p[k + 1];
    if (!n) return;
    for (const h of [0.88, 0.5, 0.14]) G.cylBetween([x, y, z + h], [n[0], n[1], n[2] + h], h > 0.8 ? 0.028 : 0.016, col, STY.STATUE, 4);
    for (let q = 1; q < 8; q++) { const u = q / 8, at_ = (h) => [x + (n[0] - x) * u, y + (n[1] - y) * u, z + (n[2] - z) * u + h]; G.cylBetween(at_(0.14), at_(0.88), 0.011, col, STY.STATUE, 3); }
  });
}

/** Concrete balustrade round the stadium: solid piers with square posts between them under one heavy rail. */
function balustrade(mesh, o, dem) {
  const f = new Frame(...o.c[0], 0), col = hex("#b3aea2"), top = hex("#c3beb2");
  const p = o.c.map((q) => [...f.local(...q), dem.heightEllipsoid(...q)]);
  for (let k = 0; k + 1 < p.length; k++) {
    const [a, b] = [p[k], p[k + 1]], L = Math.hypot(b[0] - a[0], b[1] - a[1]), G = new Local(mesh, f, [(b[0] - a[0]) / L, (b[1] - a[1]) / L], [a[0], a[1]]);
    const z = (s) => a[2] + (b[2] - a[2]) * s / L;
    G.box({ s0: -0.05, s1: 0.75, t0: -0.17, t1: 0.17, z0: a[2] - 1.2, z1: z(0.35) + 0.92, col, sty: STY.STATUE, top: false });
    for (let q = 0; q < 5; q++) { const s = 0.75 + (q + 0.75) * (L - 0.75) / 5.5; G.box({ s0: s - 0.13, s1: s + 0.13, t0: -0.13, t1: 0.13, z0: z(s) - 0.1, z1: z(s) + 0.92, col, sty: STY.STATUE, top: false }); }
    for (const [lo, hi, w, c] of [[0.88, 1.06, 0.22, top], [-1.2, 0.12, 0.18, col]]) {
      for (const t of [-w, w]) G.quad([0, t, z(0) + lo], [L, t, z(L) + lo], [L, t, z(L) + hi], [0, t, z(0) + hi], [0, Math.sign(t), 0], [[0, 0], [L, 0], [L, 1], [0, 1]], c, STY.STATUE, 1, L);
      G.quad([0, -w, z(0) + hi], [L, -w, z(L) + hi], [L, w, z(L) + hi], [0, w, z(0) + hi], [0, 0, 1], [[0, 0], [L, 0], [L, 1], [0, 1]], c, STY.STATUE, 1, L);
    }
  }
}

/** Concrete steps round the stadium pitch (scripts/stadium.py): one closed ring, with low stairs through it. */
function stands(mesh, o, dem) {
  const N = dem.geoidN(...o.p), f = new Frame(...o.p, N), G = new Local(mesh, f, [1, 0]), n = o.c.length;
  const tread = hex("#b1ada1"), pale = hex("#bbb7ab"), riser = hex("#77746b"), stair = hex("#c6c2b6");
  const P = o.c.map((q) => f.local(...q)), at = (k, d) => [P[k][0] + o.in[k][0] * d, P[k][1] + o.in[k][1] * d];
  let run = 0;
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n, L = Math.hypot(P[j][0] - P[k][0], P[j][1] - P[k][1]), u = [run, run += L];
    if (o.gap[k] || o.gap[j]) {
      for (const [a, open, m] of [[k, o.gap[k], 1], [j, o.gap[j], -1]]) if (!open) {                      // end walls beside the ramp
        const e = [at(a, 0), at(a, o.ledge + o.tread * o.steps)], top = o.z[a], t = [(P[j][0] - P[k][0]) / L * m, (P[j][1] - P[k][1]) / L * m, 0];
        G.quad([...e[0], o.field - 1], [...e[1], o.field - 1], [...e[1], o.field + .3], [...e[0], top + .3], t, [[0, 0], [7, 0], [7, 1], [0, 4]], tread, STY.STATUE, 4, 7);
      }
      continue;
    }
    const nx = o.in[k][0] + o.in[j][0], ny = o.in[k][1] + o.in[j][1], l = Math.hypot(nx, ny), out = [nx / l, ny / l, 0];
    const quad = (d0, d1, s0, s1, nrm, col, h) => {                              // d: metres from the balustrade; s: steps below the top
      const z = (a, s) => o.z[a] - (o.z[a] - o.field) * s / o.steps + .03;
      G.quad([...at(k, d0), z(k, s0)], [...at(j, d0), z(j, s0)], [...at(j, d1), z(j, s1)], [...at(k, d1), z(k, s1)], nrm, [[u[0], 0], [u[1], 0], [u[1], h], [u[0], h]], col, STY.STATUE, h, L);
    };
    quad(-.3, o.ledge, 0, 0, [0, 0, 1], pale, 1);
    const aisle = o.aisles.includes(k);
    for (let q = 0; q < o.steps; q++) {
      const d = o.ledge + q * o.tread;
      quad(d, d + .012, q, q + 1, out, riser, .4);
      if (q < o.steps - 1) quad(d, d + o.tread, q + 1, q + 1, [0, 0, 1], q % 2 ? tread : pale, o.tread);
      if (aisle) {                                                                // half steps make a stair of it
        const z = o.z[k] - (o.z[k] - o.field) * (q + .5) / o.steps + .03, A = at(k, d), ax = [(P[j][0] - P[k][0]) / L, (P[j][1] - P[k][1]) / L];
        new Local(mesh, f, ax, A).box({ s0: .2, s1: 1.5, t0: 0, t1: o.tread * .5, z0: z - .4, z1: z, col: stair, sty: STY.STATUE });
      }
    }
  }
}

/** Height of the stadium steps at a point (orthometric), or undefined away from them. */
export function standsTop(o) {
  const mx = 88620, my = 110950, n = o.c.length, P = o.c.map(([a, b]) => [(a - o.p[0]) * mx, (b - o.p[1]) * my]), D = o.ledge + o.tread * o.steps;
  const R = Math.max(...P.map((q) => Math.hypot(...q))) + 1;
  return (lon, lat) => {
    const x = (lon - o.p[0]) * mx, y = (lat - o.p[1]) * my;
    if (Math.hypot(x, y) > R) return undefined;
    let best = 1e9, z;
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n, [ax, ay] = P[k], bx = P[j][0] - ax, by = P[j][1] - ay, u = Math.min(1, Math.max(0, ((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by)));
      const dx = x - ax - bx * u, dy = y - ay - by * u, d = Math.hypot(dx, dy);
      if (d >= best) continue;
      best = d;
      const side = dx * o.in[k][0] + dy * o.in[k][1], top = o.z[k] * (1 - u) + o.z[j] * u;
      z = side < -.05 || d > D || o.gap[k] || o.gap[j] ? undefined : top - (top - o.field) * Math.min(o.steps, d < o.ledge ? 0 : 1 + Math.floor((d - o.ledge) / o.tread)) / o.steps + .03;
    }
    return z;
  };
}

/** Brown brick wall beside the lower road, with a coping and the bank above it (scripts/stadium.py). */
function laneWall(mesh, o, dem) {
  const f = new Frame(...o.p, 0), G = new Local(mesh, f, [1, 0]), brick = hex("#8a6a55"), cap = hex("#a79c8c"), bank = hex("#7b7a4c");
  const P = o.c.map((q, k) => [...f.local(...q), dem.heightEllipsoid(...q)]), F = o.foot.map((q) => f.local(...q));
  const base = P.map((q, k) => Math.min(...P.slice(Math.max(0, k - 1), k + 2).map((r) => r[2])));
  let run = 0;
  for (let k = 0; k + 1 < P.length; k++) {
    const a = P[k], b = P[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], out = [-t[1], t[0], 0], u0 = run % 100, u1 = u0 + L; run += L;
    const za = base[k] + o.h[k], zb = base[k + 1] + o.h[k + 1], W = new Local(mesh, f, t, [a[0], a[1]]);
    W.fh = 3.8;
    const n = 2.6;                                                      // small bricks: the pattern is drawn 2.6 times finer
    G.quad([a[0], a[1], base[k] - 1], [b[0], b[1], base[k + 1] - 1], [b[0], b[1], zb], [a[0], a[1], za], out, [[u0 * n, 0], [u1 * n, 0], [u1 * n, (o.h[k + 1] + 1) * n], [u0 * n, (o.h[k] + 1) * n]], brick, STY.ASHLAR, 60, 320);
    for (const [t0, t1, z0, z1, nn] of [[.06, .06, -.02, .14, [0, 1, 0]], [.06, -.3, .14, .14, [0, 0, 1]]])
      W.quad([0, t0, za + z0], [L, t0, zb + z0], [L, t1, zb + z1], [0, t1, za + z1], nn, [[0, 0], [L, 0], [L, .3], [0, .3]], cap, STY.STATUE, 1, L);
    const c = F[k], d = F[k + 1], up = [0, 0, 1];
    G.quad([a[0], a[1], za + .06], [b[0], b[1], zb + .06], [d[0], d[1], base[k + 1] + o.bank[k + 1]], [c[0], c[1], base[k] + o.bank[k]], up, [[u0, 0], [u1, 0], [u1, 5], [u0, 5]], bank, STY.FOLIAGE, 5, L);
  }
}

/** Steel guard rail: posts and one corrugated beam. */
function guardRail(mesh, o, dem) {
  const f = new Frame(...o.c[0], 0), G = new Local(mesh, f, [1, 0]), steel = hex("#a9afb2"), dark = hex("#858b8e");
  const p = o.c.map((q) => [...f.local(...q), dem.heightEllipsoid(...q)]);
  p.forEach(([x, y, z], k) => {
    G.cyl({ s: x, t: y, z0: z - 0.6, z1: z + 0.74, r0: 0.06, seg: 6, col: dark, sty: STY.STATUE });
    const n = p[k + 1];
    if (!n) return;
    for (const h of [0.52, 0.68]) G.cylBetween([x, y, z + h], [n[0], n[1], n[2] + h], 0.075, steel, STY.STATUE, 6);
    G.cylBetween([x, y, z + .6], [n[0], n[1], n[2] + .6], 0.05, dark, STY.STATUE, 4);
  });
}

/** Campus lantern: fluted post with two lamps on arms, some with a crimson banner. */
function lamp(mesh, o, dem) {
  const G = new Local(mesh, at(o, dem), o.axis), col = hex(o.col), glass = hex("#f2ead2"), post = (z0, z1, r0, r1 = r0, seg = 8) => G.cyl({ s: 0, t: 0, z0, z1, r0, r1, seg, col, sty: STY.STATUE });
  post(-0.4, 0.55, 0.17, 0.12); post(0.55, 0.7, 0.15); post(0.7, 3.7, 0.06, 0.045); post(3.7, 3.95, 0.09, 0.03);
  G.cylBetween([-0.62, 0, 3.35], [0.62, 0, 3.35], 0.028, col, STY.STATUE, 5);
  for (const s of [-0.62, 0.62]) {
    G.cyl({ s, t: 0, z0: 3.35, z1: 3.5, r0: 0.05, r1: 0.12, seg: 6, col, sty: STY.STATUE });
    G.cyl({ s, t: 0, z0: 3.5, z1: 3.85, r0: 0.12, r1: 0.19, seg: 6, col: glass, sty: STY.STATUE });
    G.cyl({ s, t: 0, z0: 3.85, z1: 4.08, r0: 0.22, r1: 0.02, seg: 6, col, sty: STY.STATUE });
  }
  if (o.banner) { G.box({ s0: 0.09, s1: 0.55, t0: -0.012, t1: 0.012, z0: 1.75, z1: 3.05, col: hex("#b0345c"), sty: STY.STATUE }); G.cylBetween([0, 0, 3.07], [0.58, 0, 3.07], 0.015, col, STY.STATUE, 4); }
}

/** Polished steel globe with round windows, on a stone block. */
function globe(mesh, o, dem) {
  const G = new Local(mesh, at(o, dem), [1, 0]), r = o.r, z = 0.55 + r * 0.97, steel = hex("#d6dde1"), pale = hex("#a9bcc4");
  G.box({ s0: -0.7, s1: 0.7, t0: -0.7, t1: 0.7, z0: -0.3, z1: 0.58, col: hex("#cfccc4"), sty: STY.STATUE });
  G.sphere({ s: 0, t: 0, z, r, col: steel, sty: STY.STATUE, seg: 28 });
  for (const [x, y, h] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [.57, .57, .57], [-.57, .57, .57], [.57, -.57, .57], [-.57, -.57, .57], [.57, .57, -.57], [-.57, .57, -.57], [.57, -.57, -.57], [-.57, -.57, -.57]]) {
    const q = (k) => [x * r * k, y * r * k, z + h * r * k], big = Math.abs(x) + Math.abs(y) + Math.abs(h) < 1.1 ? 0.42 : 0.3;
    G.cylBetween(q(0.88), q(1.012 * Math.cos(Math.asin(big)) + 0.02), big * r, hex("#aeb9bf"), STY.STATUE, 20);
    G.sphere({ s: q(0.6)[0], t: q(0.6)[1], z: q(0.6)[2], r: r * 0.4, col: pale, seg: 12 });
  }
}

/** Low concrete walls beside the ramp into the stadium, with striped posts and a barrier at the top. */
function stadiumRamp(mesh, o, dem) {
  const f = at(o, dem), G = new Local(mesh, f, o.axis), [ax, ay] = o.axis, L = o.length - 4, w = o.half + 0.1, z0 = dem.heightEllipsoid(...o.p);
  const h = (s, t) => { const [lo, la] = f.lonlat(ax * s - ay * t, ay * s + ax * t); return dem.heightEllipsoid(lo, la) - z0; };
  const col = hex("#a9a598"), cap = hex("#c0bbae"), yellow = hex("#e2ad1f"), ink = hex("#26292c"), n = 9;
  for (const q of [-1, 1]) {
    for (let k = 0; k < n; k++) {
      const a = 2 + k * (L - 2) / n, b = 2 + (k + 1) * (L - 2) / n, top = (s) => Math.max(h(s, 0) + 0.55, Math.min(h(s, q * (w + 1.7)) + 0.35, h(s, 0) + 2.6));
      const za = top(a), zb = top(b);
      for (const [t, m] of [[q * w, -q], [q * (w + 0.35), q]]) G.quad([a, t, h(a, 0) - 0.8], [b, t, h(b, 0) - 0.8], [b, t, zb], [a, t, za], [0, m, 0], [[a, 0], [b, 0], [b, 2], [a, 2]], col, STY.STATUE, 2, L);
      G.quad([a, q * w, za], [b, q * w, zb], [b, q * (w + 0.35), zb], [a, q * (w + 0.35), za], [0, 0, 1], [[a, 0], [b, 0], [b, .3], [a, .3]], cap, STY.STATUE, 1, L);
    }
    for (let j = 0; j < 5; j++) G.cyl({ s: 1.5, t: q * (w + 0.1), z0: h(1.5, 0) + j * 0.2, z1: h(1.5, 0) + (j + 1) * 0.2, r0: 0.09, seg: 8, col: j % 2 ? ink : yellow, sty: STY.STATUE, cap: true });
  }
  const g = h(-3, w + .9);
  G.box({ s0: -3.2, s1: -2.8, t0: w + .6, t1: w + 1.1, z0: g - .2, z1: g + 1.05, col: hex("#dd8a1c"), sty: STY.STATUE });
  G.box({ s0: -3.25, s1: -2.75, t0: w + .55, t1: w + 1.15, z0: g + 1.05, z1: g + 1.25, col: hex("#2c4f78"), sty: STY.STATUE });
  for (let k = 0; k < 9; k++) G.cylBetween([-2.75, w + .85 - k * .12, g + 1 + k * .5], [-2.75, w + .73 - k * .12, g + 1.5 + k * .5], 0.05, hex(k % 2 ? "#f2f2f0" : "#2457b8"), STY.STATUE, 6);
}

/** Steel bicycle shelter with a row of bicycles and three plain banners above it. */
function bikeShelter(mesh, o, dem) {
  const G = new Local(mesh, at(o, dem), o.axis), steel = hex("#8b9094"), L = o.n * 0.62 + 0.6, roof = hex("#59636a");
  for (const s of [0.2, L / 2, L - 0.2]) { G.cyl({ s, t: 0.9, z0: -0.3, z1: 2.1, r0: 0.05, seg: 6, col: steel, sty: STY.STATUE }); G.cylBetween([s, 0.9, 1.95], [s, -0.7, 2.25], 0.035, steel, STY.STATUE, 5); }
  G.box({ s0: 0, s1: L, t0: -0.9, t1: 1.1, z0: 2.2, z1: 2.27, col: roof, sty: STY.STATUE, bottom: true });
  for (const s of [-0.15, L + 0.15]) G.cyl({ s, t: 1.35, z0: -0.3, z1: 5.0, r0: 0.05, seg: 6, col: steel, sty: STY.STATUE });
  for (const [k, c] of ["#e8c94a", "#5a3d92", "#dfe4ea"].entries()) {
    const z = 2.5 + k * 0.85;
    G.box({ s0: 0, s1: L, t0: 1.33, t1: 1.37, z0: z, z1: z + 0.72, col: hex(c), sty: STY.STATUE });
    G.box({ s0: L * .2, s1: L * .8, t0: 1.31, t1: 1.33, z0: z + 0.25, z1: z + 0.47, col: hex(["#8a2a3c", "#f1ead2", "#33507c"][k]), sty: STY.STATUE });
  }
  const paint = ["#23272a", "#3f7d4a", "#8f2f35", "#2e4a78", "#c9ccd0"].map((c) => hex(c)), tyre = hex("#1d1f21");
  for (let k = 0; k < o.n; k++) {
    const s = 0.55 + k * 0.62, c = paint[(k * 3) % 5], R = 0.32;
    for (const t of [-0.55, 0.45]) for (let j = 0; j < 10; j++) { const a = j * .2 * Math.PI, b = (j + 1) * .2 * Math.PI; G.cylBetween([s, t + Math.cos(a) * R, R + Math.sin(a) * R], [s, t + Math.cos(b) * R, R + Math.sin(b) * R], 0.02, tyre, STY.STATUE, 3); }
    for (const [p, q] of [[[-.55, .32], [-.4, .85]], [[-.42, .75], [.12, .72]], [[-.42, .7], [-.05, .3]], [[-.05, .3], [.15, .85]], [[-.05, .3], [.45, .32]], [[.12, .72], [.45, .32]]]) G.cylBetween([s, ...p], [s, ...q], 0.02, c, STY.STATUE, 4);
    G.cylBetween([s - .24, -.4, .95], [s + .24, -.4, .95], 0.015, tyre, STY.STATUE, 4);
    G.box({ s0: s - .06, s1: s + .06, t0: .05, t1: .28, z0: .84, z1: .9, col: tyre, sty: STY.STATUE });
  }
}

/** Orange crossing posts with white bands. */
function posts(mesh, o, dem) {
  const f = new Frame(...o.p[0], 0), G = new Local(mesh, f, [1, 0]), red = hex("#d8452c"), white = hex("#f3f1ec");
  for (const q of o.p) {
    const [s, t] = f.local(...q), z = dem.heightEllipsoid(...q);
    G.cyl({ s, t, z0: z - .1, z1: z + .06, r0: .13, seg: 8, col: red, sty: STY.STATUE, cap: true });
    for (const [a, b, c] of [[0, .4, red], [.4, .48, white], [.48, .58, red], [.58, .66, white], [.66, .78, red]]) G.cyl({ s, t, z0: z + a, z1: z + b, r0: .045, seg: 8, col: c, sty: STY.STATUE, cap: true });
  }
}

/** Boulders and clipped shrubs on a bank. */
function rockery(mesh, o, dem) {
  const f = new Frame(...o.p[0], 0), G = new Local(mesh, f, [1, 0]), rock = [hex("#b5b0a5"), hex("#a19c92"), hex("#c4bfb3")];
  o.p.forEach((q, k) => {
    const [x, y] = f.local(...q), z = dem.heightEllipsoid(...q), v = (Math.sin(k * 12.9 + o.row * 5) + 1) / 2;
    if ((k + o.row) % 3) {                                         // split granite: a leaning block with a sloping top
      const r = 0.5 + 0.4 * v, h = 0.6 + 0.75 * v, a0 = k * 2.4, seg = 5 + k % 2, col = rock[k % 3], u = Math.sin(k * 5.3) * 0.12, w = Math.cos(k * 3.1) * 0.12;
      G.cyl({ s: x, t: y, z0: z - 0.35, z1: z + h * 0.45, r0: r * 1.05, r1: r, seg, a0, col, sty: STY.STATUE });
      G.cyl({ s: x + u * 0.4, t: y + w * 0.4, z0: z + h * 0.42, z1: z + h * 0.85, r0: r * 0.98, r1: r * 0.72, seg, a0, col, sty: STY.STATUE, cap: true });
      G.cyl({ s: x + u, t: y + w, z0: z + h * 0.8, z1: z + h, r0: r * 0.66, r1: r * 0.4, seg, a0: a0 + 0.3, col, sty: STY.STATUE, cap: true });
    }
    else G.sphere({ s: x, t: y, z: z + 0.35, r: 0.75 + 0.25 * v, sz: 0.8, jit: 0.06, ph: k, col: HEDGE, sty: STY.FOLIAGE, seg: 10 });
  });
}

/** Round stone bowl of red flowers. */
function flowerBowl(mesh, o, dem) {
  const G = new Local(mesh, at(o, dem), [1, 0]), k0 = Math.round(o.p[0] * 1e6) % 7;
  G.cyl({ s: 0, t: 0, z0: -0.1, z1: 0.42, r0: 0.3, r1: 0.62, seg: 14, col: hex("#6b6a63"), sty: STY.STATUE });
  G.sphere({ s: 0, t: 0, z: 0.4, r: 0.62, sz: 0.42, col: hex("#4f7d35"), sty: STY.FOLIAGE, seg: 12, jit: 0.1, ph: k0 });
  for (let k = 0; k < 9; k++) { const a = k * 2.4 + k0, r = 0.17 * Math.sqrt(k); G.sphere({ s: Math.cos(a) * r, t: Math.sin(a) * r, z: 0.62 - r * 0.22, r: 0.15, sz: 0.75, col: hex(k % 3 ? "#d3203f" : "#ea4a63"), sty: STY.FOLIAGE, seg: 6, jit: 0.2, ph: k }); }
}

/** Glazed bus shelter with a bench and a stop sign; -t faces the road. */
function busShelter(mesh, o, dem) {
  const G = new Local(mesh, at(o, dem), o.axis), dark = hex("#24493f"), pane = hex("#9fb9b6");
  for (const s of [-2.1, 0, 2.1]) G.box({ s0: s - 0.05, s1: s + 0.05, t0: 0.55, t1: 0.65, z0: -0.3, z1: 2.45, col: dark, sty: STY.STATUE });
  for (const s of [-1.05, 1.05]) G.box({ s0: s - 0.95, s1: s + 0.95, t0: 0.58, t1: 0.61, z0: 0.35, z1: 2.1, col: s < 0 ? hex("#e9ecec") : pane, sty: s < 0 ? STY.STATUE : STY.GLASS });
  for (const s of [-2.12, 2.12]) G.box({ s0: s - 0.02, s1: s + 0.02, t0: -0.3, t1: 0.58, z0: 0.35, z1: 2.1, col: pane, sty: STY.GLASS });
  G.box({ s0: -2.4, s1: 2.4, t0: -0.85, t1: 0.8, z0: 2.45, z1: 2.58, col: dark, sty: STY.STATUE, bottom: true });
  G.box({ s0: -1.8, s1: 1.8, t0: 0.12, t1: 0.5, z0: 0.42, z1: 0.48, col: hex("#a5825c"), sty: STY.STATUE, bottom: true });
  for (const s of [-1.6, 1.6]) G.box({ s0: s - 0.04, s1: s + 0.04, t0: 0.15, t1: 0.47, z0: -0.1, z1: 0.42, col: dark, sty: STY.STATUE });
  G.cyl({ s: 3.1, t: -0.7, z0: -0.3, z1: 2.3, r0: 0.04, seg: 6, col: hex("#3c4a55"), sty: STY.STATUE });
  G.box({ s0: 2.82, s1: 3.38, t0: -0.73, t1: -0.67, z0: 1.45, z1: 2.35, col: hex("#1f3a63"), sty: STY.STATUE });
}

/** Ramp down to the car park under the turf and the tennis courts: white walls, height bar, dark portal. */
function parkingRamp(mesh, o, dem) {
  const f = at(o, dem), G = new Local(mesh, f, o.axis), [ax, ay] = o.axis, L = o.length, w = o.half;
  const white = hex("#efeeea"), floor = hex("#8d8a84"), dark = hex("#121518"), yellow = hex("#e3b21c"), ink = hex("#23272a");
  const sample = (s, t) => { const [lo, la] = f.lonlat(ax * s - ay * t, ay * s + ax * t); return dem.heightEllipsoid(lo, la) - dem.heightEllipsoid(...o.p); };
  // level of the ground beside the ramp: straight between its two ends (the cut itself is not sampled)
  const ground = (s, t) => { const u = Math.min(1, Math.max(0, s / L)), q = t ? Math.sign(t) * (w + 3.4) : 0; return t ? sample(-1, q) * (1 - u) + sample(L + 4, q) * u : sample(L + 5, 0); };
  const slope = (s) => 0.03 - o.drop * Math.max(0, s) / L, n = 9;
  for (let k = 0; k < n; k++) {
    const a = k * L / n, b = (k + 1) * L / n;
    G.quad([a, -w, slope(a)], [b, -w, slope(b)], [b, w, slope(b)], [a, w, slope(a)], [0, 0, 1], [[a, 0], [b, 0], [b, 2 * w], [a, 2 * w]], floor, STY.STATUE, 1, L);
    for (const q of [-1, 1]) {
      const out = q * (w + 2.3), za = ground(a, out), zb = ground(b, out), za1 = Math.max(za, slope(a)) + (q < 0 ? .45 : .8), zb1 = Math.max(zb, slope(b)) + (q < 0 ? .45 : .8);
      const inner = q * w, wall = q * (w + 0.3);
      const face = (t, nrm, lo) => G.quad([a, t, lo(a) - 0.6], [b, t, lo(b) - 0.6], [b, t, zb1], [a, t, za1], [0, nrm, 0], [[a, 0], [b, 0], [b, 2], [a, 2]], white, STY.STATUE, 3, L);
      face(inner, -q, slope); face(wall, q, (s) => (s === a ? za : zb));
      G.quad([a, inner, za1], [b, inner, zb1], [b, wall, zb1], [a, wall, za1], [0, 0, 1], [[a, 0], [b, 0], [b, .3], [a, .3]], q < 0 ? yellow : white, STY.STATUE, 1, L);
      G.quad([a, wall, za + 0.04], [b, wall, zb + 0.04], [b, out, zb + 0.04], [a, out, za + 0.04], [0, 0, 1], [[a, 0], [b, 0], [b, 2], [a, 2]], hex("#a9a79d"), STY.STATUE, 1, L);   // covers the cut beside the wall
    }
  }
  const zb = slope(L), top = Math.max(zb + 2.95, ground(L + 4, 0) + 0.5);
  G.box({ s0: L, s1: L + 0.1, t0: -w, t1: w, z0: zb - 0.5, z1: zb + 2.4, col: dark, sty: STY.STATUE });
  G.box({ s0: L - 0.25, s1: L + 2.6, t0: -w - 0.3, t1: w + 0.3, z0: zb + 2.35, z1: top, col: white, sty: STY.STATUE, bottom: true });
  for (const t of [-w - 0.3, w]) G.box({ s0: L - 0.25, s1: L + 2.6, t0: t, t1: t + 0.3, z0: zb - 0.8, z1: top, col: white, sty: STY.STATUE });
  G.box({ s0: L + 2.3, s1: L + 2.6, t0: -w, t1: w, z0: zb - 0.8, z1: top, col: white, sty: STY.STATUE });
  G.box({ s0: L - 0.32, s1: L - 0.24, t0: -w * 0.7, t1: w * 0.7, z0: zb + 2.42, z1: zb + 2.85, col: ink, sty: STY.STATUE });
  // height bar over the entrance and the sign wall beside it
  for (const t of [-w + 0.1, w - 0.1]) G.box({ s0: 1.5, s1: 1.62, t0: t - 0.06, t1: t + 0.06, z0: slope(1.5) - 0.3, z1: 2.75, col: yellow, sty: STY.STATUE });
  G.box({ s0: 1.42, s1: 1.7, t0: -w, t1: w, z0: 2.35, z1: 2.85, col: ink, sty: STY.STATUE, bottom: true });
  const P = (s, t0, z, h, col) => {                               // the letter P, read when driving in
    const k = h / 5, bar = (a, b, c, d) => G.box({ s0: s - 0.03, s1: s, t0: t0 - b * k, t1: t0 - a * k, z0: z + c * k, z1: z + d * k, col, sty: STY.STATUE });
    bar(0, 1, 0, 5); bar(1, 3, 4, 5); bar(1, 3, 2, 3); bar(2.4, 3.3, 2.4, 4.6);
  };
  P(1.42, w * 0.75, 2.42, 0.36, yellow);
  G.box({ s0: 0.2, s1: 0.5, t0: w + 0.35, t1: w + 3.0, z0: -0.4, z1: 2.3, col: white, sty: STY.STATUE });
  G.box({ s0: 0.15, s1: 0.2, t0: w + 0.6, t1: w + 2.5, z0: 1.4, z1: 2.05, col: ink, sty: STY.STATUE });
  P(0.15, w + 2.3, 1.5, 0.45, hex("#ffffff"));
  for (let k = 0; k < 3; k++) for (const u of [-1, 1]) G.cylBetween([0.13, w + 1.45 - k * 0.24, 1.72 + u * 0.17], [0.13, w + 1.3 - k * 0.24, 1.72], 0.028, hex("#ffffff"), STY.STATUE, 4);
}

/** "I ♥ KHU" letters on the paving inside the main gate. */
function loveSign(mesh, o, dem) {
  const f = new Frame(o.p[0], o.p[1], dem.heightEllipsoid(...o.p)), G = new Local(mesh, f, o.axis);
  const H = o.h, w = H * 0.19, white = hex("#fafaf7"), red = hex("#d62839"), base = 0.22;
  const stroke = (s, [ax, az], [bx, bz]) => {
    const k = w / 2 / Math.hypot(bx - ax, bz - az), nx = -(bz - az) * k, nz = (bx - ax) * k;
    G.profile([[s + ax - nx, base + az - nz], [s + bx - nx, base + bz - nz], [s + bx + nx, base + bz + nz], [s + ax + nx, base + az + nz]], -0.17, 0.17, white);
  };
  const L = { I: [[[w / 2, 0], [w / 2, H]]], K: [[[w / 2, 0], [w / 2, H]], [[w, H * .42], [H * .68, H * .95]], [[w * 1.3, H * .55], [H * .7, H * .05]]],
    H: [[[w / 2, 0], [w / 2, H]], [[H * .66, 0], [H * .66, H]], [[w, H / 2], [H * .6, H / 2]]], U: [[[w / 2, w * .5], [w / 2, H]], [[H * .66, w * .5], [H * .66, H]], [[0, w / 2], [H * .75, w / 2]]] };
  let s = -H * 2.05;
  const put = (c, step) => { for (const [a, b] of L[c]) stroke(s, a, b); s += step; };
  put("I", H * .38);
  const heart = Array.from({ length: 40 }, (_, k) => { const q = k / 40 * 2 * Math.PI; return [s + H * .5 + 16 * Math.sin(q) ** 3 * H * .031, base + H * .55 + (13 * Math.cos(q) - 5 * Math.cos(2 * q) - 2 * Math.cos(3 * q) - Math.cos(4 * q)) * H * .031]; });
  G.profile(heart.reverse(), -0.2, 0.2, red); s += H * 1.14;
  put("K", H * .92); put("H", H * .95); put("U", H * .8);
  G.box({ s0: -H * 2.15, s1: s + 0.1, t0: -0.4, t1: 0.4, z0: -0.2, z1: base, col: hex("#8f9193"), sty: STY.STATUE });
}

function hedge(mesh, o, dem) {
  const ring = o.c;
  const [clon, clat] = centroidOf(ring);
  const f = new Frame(clon, clat, 0);
  const loc = ring.map(([lo, la]) => [...f.local(lo, la), dem.heightEllipsoid(lo, la)]);
  let area = 0;
  for (let k = 0; k < loc.length - 1; k++) area += loc[k][0] * loc[k + 1][1] - loc[k + 1][0] * loc[k][1];
  const ccw = area > 0;
  for (let k = 0; k < loc.length - 1; k++) {
    const a = loc[k], b = loc[k + 1];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.2) continue;
    const ax = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const G = new Local(mesh, f, ax, [a[0], a[1]]);
    const tin = ccw ? 1 : -1;                                                // left normal points inward on a CCW ring
    const z = Math.min(a[2], b[2]);
    G.box({ s0: -0.1, s1: L + 0.1, t0: Math.min(0, tin * o.w), t1: Math.max(0, tin * o.w), z0: z - 1.2, z1: z + o.h, col: HEDGE, sty: STY.FOLIAGE });
    // scalloped edge: rounded bulges along the hedge (as in the photographs)
    for (let s = 0.6; s < L - 0.3; s += 1.4) G.sphere({ s, t: tin * o.w * 0.5, z: z + o.h * 0.75, r: o.w * 0.75, col: HEDGE, sty: STY.FOLIAGE, seg: 7, sz: 0.8 });
  }
}

function planter(mesh, o, dem) {
  const [lon, lat] = o.p;
  const f = new Frame(lon, lat, dem.heightEllipsoid(lon, lat));
  const G = new Local(mesh, f, [1, 0]);
  const r = Math.min(1.6, Math.max(0.5, o.r));
  G.cyl({ s: 0, t: 0, z0: -1.2, z1: 0.15, r0: r * 0.55, r1: r * 0.7, seg: 18, col: GRANITE, sty: STY.ASHLAR });
  G.cyl({ s: 0, t: 0, z0: 0.15, z1: 0.6, r0: r * 0.7, r1: r, seg: 18, col: GRANITE, sty: STY.ASHLAR });
  G.sphere({ s: 0, t: 0, z: 0.55, r: r * 0.82, col: hex("#557a36"), sty: STY.FOLIAGE, seg: 9, sz: 0.38, jit: 0.15 });
}

/** Ball-stop net along a line: steel posts every 4 m, top rail, see-through net (NET shader style). */
function net(mesh, o, dem) {
  const [a0, b0] = [o.c[0], o.c[o.c.length - 1]];
  const f = new Frame(a0[0], a0[1], 0);
  const A = f.local(...a0), B = f.local(...b0);
  const L = Math.hypot(B[0] - A[0], B[1] - A[1]);
  const ax = [(B[0] - A[0]) / L, (B[1] - A[1]) / L];
  const G = new Local(mesh, f, ax, A);
  const zAt = (s) => { const [lo, la] = f.lonlat(A[0] + ax[0] * s, A[1] + ax[1] * s); return dem.heightEllipsoid(lo, la); };
  const n = Math.max(1, Math.round(L / (o.post_spacing ?? 4)));
  const POST = hex("#5b6a62"), NETC = hex("#2f6e4e");
  for (let k = 0; k < n; k++) {
    const s0 = k * L / n, s1 = (k + 1) * L / n, z0 = Math.min(zAt(s0), zAt(s1)) - 1.0, z1 = Math.max(zAt(s0), zAt(s1)) + o.h;
    G.quad([s0, 0, z0], [s1, 0, z0], [s1, 0, z1], [s0, 0, z1], [0, 1, 0], [[0, 0], [s1 - s0, 0], [s1 - s0, z1 - z0], [0, z1 - z0]], NETC, STY.NET, z1 - z0, s1 - s0);
  }
  for (let k = 0; k <= n; k++) { const s = k * L / n, z = zAt(s); G.cyl({ s, t: 0, z0: z - 1.2, z1: z + o.h + 0.1, r0: 0.06, seg: 6, col: POST, sty: STY.STATUE }); }
  G.cylBetween([0, 0, zAt(0) + o.h], [L, 0, zAt(L) + o.h], 0.04, POST, STY.STATUE, 5);
  if (o.wall) for (let k = 0; k < n; k++) {                              // low green-painted wall under the fence
    const s0 = k * L / n, s1 = (k + 1) * L / n, z = Math.min(zAt(s0), zAt(s1));
    G.box({ s0, s1, t0: -0.11, t1: 0.11, z0: z - 1.2, z1: z + o.wall, col: hex("#4f8a66"), sty: STY.STATUE });
  }
}

/** Floodlight mast with two lamps on a cross arm, facing along `axis`. */
function mast(mesh, o, dem) {
  const G = new Local(mesh, new Frame(...o.p, dem.heightEllipsoid(...o.p)), o.axis), C = hex("#c9ccc8");
  G.cyl({ s: 0, t: 0, z0: -0.5, z1: o.h, r0: 0.13, r1: 0.07, seg: 7, col: C, sty: STY.STATUE });
  G.box({ s0: -0.05, s1: 0.05, t0: -0.9, t1: 0.9, z0: o.h - 0.15, z1: o.h, col: C, sty: STY.STATUE });
  for (const t of [-0.7, 0.7]) G.box({ s0: 0, s1: 0.45, t0: t - 0.28, t1: t + 0.28, z0: o.h - 0.42, z1: o.h - 0.12, col: hex("#e9ebe6"), sty: STY.STATUE });
}

const TERRACE_TOP = {
  tread: "#cfcec8", nosing: "#8f918e", landing: "#c6c5be", rim: "#e9e7e0",
  grass: "#5f8f3f", stone: "#828585", soil: "#8c8268", brick: "#bd8a74",
};

/** Polygonal treads with a level run and a terrain-derived crossfall. */
function terrace(mesh, o, dem) {
  const f = new Frame(...o.p);
  const G = new Local(mesh, f, o.axis);
  const [ax, ay] = o.axis;
  const height = (s, t) => dem.heightEllipsoid(...f.lonlat(ax * s - ay * t, ay * s + ax * t));
  const castConcrete = hex("#b4b3ac"), rimWall = hex("#e3e1d9");
  for (const part of o.surfaces) {
    const points = [], holes = [];
    const top = hex(TERRACE_TOP[part.k]);
    const topAt = (s, t) => height(s, part.t ?? t) + part.lift;
    const sty = part.k === "grass" ? STY.FOLIAGE : STY.STATUE;
    const wall = part.k === "rim" ? rimWall : castConcrete;
    for (const ring of part.c) {
      if (points.length) holes.push(points.length);
      points.push(...ring.slice(0, -1));
      for (let i = 0; i < ring.length - 1; i++) {
        const [s0, t0] = ring[i], [s1, t1] = ring[i + 1];
        const ds = s1 - s0, dt = t1 - t0, len = Math.hypot(ds, dt);
        if (len < 0.002) continue;
        const z0 = topAt(s0, t0), z1 = topAt(s1, t1), depth = 4.5;
        G.quad([s0, t0, z0 - depth], [s1, t1, z1 - depth], [s1, t1, z1], [s0, t0, z0],
          [dt / len, -ds / len, 0], [[0, 0], [len, 0], [len, depth], [0, depth]], wall, STY.STATUE, depth, len);
      }
    }
    const tri = Cesium.PolygonPipeline.triangulate(points.map(([s, t]) => new Cesium.Cartesian2(s, t)), holes);
    const up = G.D(0, 0, 1);
    const ids = points.map(([s, t]) => mesh.v(G.P(s, t, topAt(s, t)), up, s, t, [...top, 1],
      [3.6, 3.6, sty, 1], [0, -99]));
    for (let i = 0; i < tri.length; i += 3) mesh.tri(ids[tri[i]], ids[tri[i + 1]], ids[tri[i + 2]]);
  }
  const bark = hex("#665143"), leaves = hex("#58783c");
  for (const tree of o.trees) {
    const [s, t] = tree.p, z = height(s, tree.t) + 0.2;
    G.cyl({ s, t, z0: z - 0.07, z1: z + 3.05, r0: 0.18, r1: 0.12, col: bark, sty: STY.STATUE });
    for (const [ds, dt, dz, r] of [[-0.62, 0.2, 3.1, 1.4], [0.68, 0.35, 3.35, 1.48], [0, -0.54, 3.65, 1.46]]) {
      G.sphere({ s: s + ds, t: t + dt, z: z + dz, r, col: leaves, sty: STY.FOLIAGE, seg: 9, sz: 0.72, jit: 0.14 });
    }
  }
}

const KERBC = hex("#cfcbc2");
/** Granite kerb (0.2 m wide, 0.15 m upstand) following the DTM along a road edge, in <= 4 m pieces. */
function kerb(mesh, o, dem) {
  const f = new Frame(o.c[0][0], o.c[0][1], 0);
  const pts = o.c.map(([lo, la]) => f.local(lo, la));
  for (let k = 0; k < pts.length - 1; k++) {
    const A = pts[k], B = pts[k + 1];
    const L = Math.hypot(B[0] - A[0], B[1] - A[1]);
    if (L < 0.05) continue;
    const ax = [(B[0] - A[0]) / L, (B[1] - A[1]) / L];
    const G = new Local(mesh, f, ax, A);
    const n = Math.max(1, Math.ceil(L / 4));
    for (let j = 0; j < n; j++) {
      const s0 = j * L / n, s1 = (j + 1) * L / n;
      const [l0, a0] = f.lonlat(A[0] + ax[0] * s0, A[1] + ax[1] * s0), [l1, a1] = f.lonlat(A[0] + ax[0] * s1, A[1] + ax[1] * s1);
      const z0 = dem.heightEllipsoid(l0, a0), z1 = dem.heightEllipsoid(l1, a1);
      G.box({ s0, s1, t0: -0.1, t1: 0.1, z0: Math.min(z0, z1) - 0.25, z1: (z0 + z1) / 2 + 0.15, col: KERBC, sty: STY.STATUE });
    }
  }
}

/** Korean stone pagoda (석탑): two-stage podium, body stones and thin roof stones per tier, finial; hedge ring. */
function pagoda(mesh, o, dem) {
  const [lon, lat] = o.p;
  const f = new Frame(lon, lat, dem.heightEllipsoid(lon, lat));
  const G = new Local(mesh, f, o.axis ?? [1, 0]);
  const ST = hex("#b8b3a8"), DK = hex("#a39e93");
  const H = o.h, n = o.tiers;
  G.box({ s0: -1.5, s1: 1.5, t0: -1.5, t1: 1.5, z0: -0.4, z1: 0.35, col: ST, sty: STY.ASHLAR });
  G.box({ s0: -1.1, s1: 1.1, t0: -1.1, t1: 1.1, z0: 0.35, z1: 0.95, col: ST, sty: STY.ASHLAR });
  G.box({ s0: -1.25, s1: 1.25, t0: -1.25, t1: 1.25, z0: 0.95, z1: 1.1, col: DK, sty: STY.STATUE });
  let z = 1.1;
  const tierH = (H - 1.1 - 0.7) / n;
  for (let k = 0; k < n; k++) {
    const w = 1.15 - k * 0.09, bw = w * 0.55;
    const bh = k === 0 ? tierH * 1.25 : tierH * 0.6;
    G.box({ s0: -bw, s1: bw, t0: -bw, t1: bw, z0: z, z1: z + bh, col: ST, sty: STY.STATUE });      // body stone
    z += bh;
    G.box({ s0: -w, s1: w, t0: -w, t1: w, z0: z, z1: z + 0.12, col: DK, sty: STY.STATUE });          // roof stone
    G.cyl({ s: 0, t: 0, z0: z + 0.12, z1: z + 0.22, r0: w * Math.SQRT2, r1: w * 0.75 * Math.SQRT2, seg: 4, a0: Math.PI / 4, col: DK, sty: STY.STATUE });
    z += 0.22;
  }
  G.cyl({ s: 0, t: 0, z0: z, z1: z + 0.55, r0: 0.08, seg: 8, col: DK, sty: STY.STATUE });
  G.sphere({ s: 0, t: 0, z: z + 0.25, r: 0.16, col: DK, seg: 8 });
  G.sphere({ s: 0, t: 0, z: z + 0.5, r: 0.11, col: DK, seg: 8 });
  if (o.hedge) {                                   // clipped hedge blocks around the base, gaps on the path axes
    const r = o.hedge / 2, HC = hex("#3c6a2c");
    for (const [sa, ta] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      G.box({ s0: Math.min(sa * 0.9, sa * r), s1: Math.max(sa * 0.9, sa * r), t0: Math.min(ta * (r - 0.6), ta * r), t1: Math.max(ta * (r - 0.6), ta * r), z0: -1.2, z1: 0.9, col: HC, sty: STY.FOLIAGE });
      G.box({ s0: Math.min(sa * (r - 0.6), sa * r), s1: Math.max(sa * (r - 0.6), sa * r), t0: Math.min(ta * 0.9, ta * r), t1: Math.max(ta * 0.9, ta * r), z0: -1.2, z1: 0.9, col: HC, sty: STY.FOLIAGE });
    }
  }
}

/** Football goal: two white posts 7.32 m apart and a crossbar at 2.44 m, across `axis`. */
function goal(mesh, o, dem) {
  const [lon, lat] = o.p;
  const f = new Frame(lon, lat, dem.heightEllipsoid(lon, lat));
  const G = new Local(mesh, f, o.axis ?? [1, 0]);
  const W = hex("#f4f4f2");
  for (const s of [-3.66, 3.66]) G.cyl({ s, t: 0, z0: -1.0, z1: 2.44, r0: 0.06, seg: 8, col: W, sty: STY.STATUE });
  G.cylBetween([-3.66, 0, 2.44], [3.66, 0, 2.44], 0.06, W, STY.STATUE, 8);
}

/** Movable basketball stand behind the baseline: blue padded base, arm, white backboard, orange ring with its net.
 *  `p` = middle of the baseline, `axis` points into the court. */
function hoop(mesh, o, dem) {
  const G = new Local(mesh, new Frame(...o.p, dem.heightEllipsoid(...o.p)), o.axis);
  const PAD = hex("#2b4a93"), STEEL = hex("#d6dadb"), BOARD = hex("#f7f8f7"), MARK = hex("#c8372d"), RING = hex("#e2581f"), CORD = hex("#fbfbf7"), ST = STY.STATUE;
  const box = (s0, s1, t0, t1, z0, z1, col) => G.box({ s0, s1, t0, t1, z0, z1, col, sty: ST, bottom: true });
  box(-1.30, -.10, -.55, .55, .04, .42, PAD);
  for (const t of [-.4, .4]) for (const q of [-1.15, -.25]) G.cylBetween([q, t - .04, .06], [q, t + .04, .06], .06, hex("#2c2e30"), ST, 8);
  box(-.45, -.10, -.2, .2, .42, 2.0, PAD);
  G.cylBetween([-.28, 0, 2.0], [.65, 0, 3.30], .075, STEEL, ST, 8); G.cylBetween([-.28, 0, 1.7], [.65, 0, 2.95], .055, STEEL, ST, 8);
  G.cylBetween([-1.15, 0, .42], [-.28, 0, 1.85], .05, STEEL, ST, 8);
  const s = 1.2;                                                            // the board hangs 1.2 m inside the baseline
  G.cylBetween([.65, 0, 3.30], [s, 0, 3.30], .06, STEEL, ST, 8); G.cylBetween([.65, 0, 2.95], [s, 0, 2.95], .05, STEEL, ST, 8);
  box(s, s + .04, -.9, .9, 2.90, 3.95, BOARD);
  const line = (t0, t1, z0, z1, col) => box(s + .035, s + .05, t0, t1, z0, z1, col);
  for (const t of [-.9, .85]) line(t, t + .05, 2.90, 3.95, MARK);
  for (const z of [2.90, 3.90]) line(-.9, .9, z, z + .05, MARK);
  for (const t of [-.295, .245]) line(t, t + .05, 3.05, 3.50, MARK);
  for (const z of [3.05, 3.45]) line(-.295, .295, z, z + .05, MARK);
  const R = .225, c = s + .04 + .15 + R, at = (a, r, z) => [c + Math.cos(a) * r, Math.sin(a) * r, z], N = 12, step = 2 * Math.PI / N;
  box(s + .04, s + .2, -.05, .05, 3.0, 3.06, RING);
  for (let k = 0; k < 16; k++) G.cylBetween(at(k / 16 * 2 * Math.PI, R, 3.05), at((k + 1) / 16 * 2 * Math.PI, R, 3.05), .012, RING, ST, 6);
  const rows = [[3.045, R], [2.94, .185], [2.84, .155], [2.74, .135], [2.63, .14]];
  for (let r = 1; r < rows.length; r++) for (let k = 0; k < N; k++) for (const q of [-.5, .5]) {
    const a = (k + ((r - 1) % 2) * .5) * step;
    G.cylBetween(at(a, rows[r - 1][1], rows[r - 1][0]), at(a + q * step, rows[r][1], rows[r][0]), .0075, CORD, ST, 3);
  }
}

function pergola(mesh, o, dem) {
  const f = new Frame(...o.p, dem.heightEllipsoid(...o.p));
  const G = new Local(mesh, f, o.axis);
  const a = o.length / 2, b = o.width / 2, h = 2.68;
  const concrete = o.open_roof ? WHITE : hex("#c8c4b6");
  const box = (s0, s1, t0, t1, z0, z1, col = concrete) => G.box({s0, s1, t0, t1, z0, z1, col, sty: STY.STATUE});
  if (o.open_roof) {
    for (let t = -b + 0.22; t < b; t += (2 * b - 0.40) / 4) {
      G.profile([[-a + 0.25, -0.04], [-a + 0.51, -0.04], [-a - 0.14, h], [-a - 0.40, h]], t - 0.12, t + 0.12, concrete);
      G.profile([[a - 0.32, -0.04], [a - 0.06, -0.04], [a - 0.23, h], [a - 0.49, h]], t - 0.12, t + 0.12, concrete);
      box(-a - 0.52, a + 0.23, t - 0.13, t + 0.13, h - 0.07, h + 0.16);
    }
    for (const s of [-a + 0.42, 0, a - 0.48]) box(s - 0.06, s + 0.06, -b, b, h + 0.04, h + 0.15);
  } else {
    for (const s of [-a + 0.62, a - 0.62]) for (const t of [-b + 0.32, b - 0.32]) {
      box(s - 0.13, s + 0.13, t - 0.13, t + 0.13, -0.12, h);
    }
    box(-a, a, -b, b, h - 0.17, h + 0.05, hex("#736e62"));
  }
  for (const s of [-a + 0.6, a - 0.6]) {
    box(s - 0.26, s + 0.26, -b + 0.34, b - 0.34, 0.43, 0.55, hex("#806950"));
    for (const t of [-b + 0.49, b - 0.49]) box(s - 0.17, s + 0.17, t - 0.10, t + 0.10, 0.02, 0.44);
  }
}

function accessStair(mesh, o, dem) {
  // granite flight with sloping stone cheeks and wider bottom steps (street view, July 2026)
  const f = new Frame(...o.c[0], 0), [x, y] = f.local(...o.c.at(-1)), L = Math.hypot(x, y), G = new Local(mesh, f, [x / L, y / L]);
  const z0 = dem.heightEllipsoid(...o.c[0]) + 0.08, rise = dem.heightEllipsoid(...o.c.at(-1)) + 0.09 - z0, w = o.w / 2;
  const stone = hex("#b9b4ad"), dark = hex("#a7a29b"), cheek = hex("#cbc7bf"), count = Math.max(4, Math.round(rise / 0.165)), low = 6, rest = 0, run = L / count;
  const S = (j) => j * run + (j >= low ? rest : 0), Z = (j) => z0 + rise * j / count;
  for (let j = 0; j < count; j++) {
    const wide = j < 4 ? 0.9 : 0;
    G.box({ s0: S(j), s1: j + 1 === low ? S(low) + 0.02 : S(j) + run + 0.02, t0: -w - wide, t1: w, z0: Z(j) - 0.7, z1: Z(j + 1), col: j % 2 ? stone : dark, sty: STY.STATUE });
  }
  for (const t of [-w - 0.28, w]) {
    for (const [a, b] of [[t < 0 ? 4 : 0, low], [low, count]]) {
      const sa = a === low ? S(low) - 0.02 : S(a), sb = b === low ? S(low) - rest : S(b), za = Z(a) + 0.32, zb = Z(b) + 0.32;
      const strip = (s0, s1, h0, h1) => {
        for (const [u, m] of [[t, -1], [t + 0.28, 1]]) G.quad([s0, u, h0 - 1.2], [s1, u, h1 - 1.2], [s1, u, h1], [s0, u, h0], [0, m, 0], [[s0, 0], [s1, 0], [s1, 1], [s0, 1]], cheek, STY.STATUE, 1, L);
        G.quad([s0, t, h0], [s1, t, h1], [s1, t + 0.28, h1], [s0, t + 0.28, h0], [0, 0, 1], [[s0, 0], [s1, 0], [s1, .3], [s0, .3]], cheek, STY.STATUE, 1, L);
      };
      strip(sa, sb, za, zb);
    }
  }
}

/** Stair with landings along a bent line: granite steps, with sloping stone cheeks or a steel railing (street views, 2026). */
function flights(mesh, o, dem) {
  const f = new Frame(...o.c[0], 0), N = dem.geoidN(...o.c[0]), P = o.c.map((q) => f.local(...q)), Z = o.z.map((z) => z + N);
  const stone = hex("#bcb8b1"), dark = hex("#a8a49d"), cheek = hex("#cdc9c2"), steel = hex("#b4b4aa"), R = new Local(mesh, f, [1, 0]);
  const steelRail = o.rail === "steel";
  P.slice(1).forEach((b, i) => {
    const a = P[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]), G = new Local(mesh, f, [(b[0] - a[0]) / L, (b[1] - a[1]) / L], a);
    const z0 = Z[i], rise = Z[i + 1] - z0, w = o.w[i] / 2, n = Math.max(1, Math.round(rise / 0.16)), over = rise ? 0.02 : w * 0.5;
    for (let j = 0; j < n; j++) {
      G.box({ s0: j * L / n - (rise ? 0 : over), s1: (j + 1) * L / n + over, t0: -w, t1: w, z0: z0 - 2.2, z1: z0 + rise * (j + 1) / n, col: j % 2 ? stone : dark, sty: STY.STATUE });
      if (rise) G.box({ s0: j * L / n - 0.03, s1: j * L / n + 0.02, t0: -w, t1: w, z0: z0 + rise * (j + 1) / n - 0.045, z1: z0 + rise * (j + 1) / n + 0.004, col: cheek, sty: STY.STATUE });
    }
    const h = (s) => z0 + rise * Math.min(1, Math.max(0, s / L));
    for (const side of [-1, 1]) {
      if (steelRail) {
        if (!rise) continue;
        const t = side * (w - 0.06), at_ = (s, up) => [a[0] + G.ax[0] * s - G.ax[1] * t, a[1] + G.ax[1] * s + G.ax[0] * t, h(s) + up], m = Math.ceil(L / 1.5);
        for (let k = 0; k <= m; k++) { const s = k * L / m, q = at_(s, 0); R.cyl({ s: q[0], t: q[1], z0: q[2] - 0.2, z1: q[2] + 1.18, r0: 0.042, seg: 6, col: steel, sty: STY.STATUE }); }
        for (const [up, r] of [[1.12, 0.034], [0.92, 0.018], [0.3, 0.018]]) R.cylBetween(at_(0, up), at_(L, up), r, steel, STY.STATUE, 5);
        for (let s = 0.17; s < L; s += 0.17) R.cylBetween(at_(s, 0.3), at_(s, 0.92), 0.01, steel, STY.STATUE, 3);
      } else {
        const t0 = side > 0 ? w : -w - 0.45, t1 = t0 + 0.45, za = z0 + 0.42, zb = za + rise, s0 = i ? -over : -0.5, s1 = L + over;
        for (const [t, d] of [[t0, -1], [t1, 1]]) G.quad([s0, t, za - 2.6], [s1, t, zb - 2.6], [s1, t, zb], [s0, t, za], [0, d, 0], [[s0, 0], [s1, 0], [s1, 2.6], [s0, 2.6]], cheek, STY.STATUE, 2.6, L);
        G.quad([s0, t0, za], [s1, t0, zb], [s1, t1, zb], [s0, t1, za], [0, 0, 1], [[s0, 0], [s1, 0], [s1, .45], [s0, .45]], cheek, STY.STATUE, .45, L);
        if (!i) G.box({ s0: -1.3, s1: 0.15, t0: t0 - 0.2, t1: t1 + 0.2, z0: z0 - 0.4, z1: z0 + 0.75, col: cheek, sty: STY.ASHLAR });
      }
    }
  });
}

/** Terrace of split boulders in courses, between the library road and the student union forecourt (street view, 2026). */
function rockSteps(mesh, o, dem) {
  const f = new Frame(...o.a, 0), [x, y] = f.local(...o.b), L = Math.hypot(x, y), ax = [x / L, y / L], up = [-ax[1], ax[0]];
  const tones = ["#a89a88", "#b3a694", "#998d7d", "#bcae9b", "#9f9891", "#a68f79"].map(hex);
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const ground = (s, t) => dem.heightEllipsoid(...f.lonlat(ax[0] * s + up[0] * t, ax[1] * s + up[1] * t));
  const run = o.depth / o.courses;
  for (let j = 0; j < o.courses; j++) for (let s = -rnd(); s < L;) {
    const wide = 0.9 + 1.5 * rnd(), c = s + wide / 2, q = Math.min(L, Math.max(0, c)), lo = ground(q, 0), hi = ground(q, o.depth + 0.6);
    const z = lo + (hi - lo) * (j + 1) / o.courses + (rnd() - 0.5) * 0.12, turn = (rnd() - 0.5) * 0.24, t = j * run + (rnd() - 0.5) * 0.24;
    const d = [ax[0] * Math.cos(turn) - ax[1] * Math.sin(turn), ax[1] * Math.cos(turn) + ax[0] * Math.sin(turn)];
    const G = new Local(mesh, f, d, [ax[0] * c + up[0] * t, ax[1] * c + up[1] * t]), a = wide / 2 - 0.02, h = (hi - lo) / o.courses + 0.35, col = tones[Math.floor(rnd() * 6)];
    // a split block: sloping face, uneven top edge
    const e = 0.1 + 0.14 * rnd(), k = (rnd() - 0.5) * 0.14, B = run + 0.55;
    const p = [[-a, 0, z - h], [a, 0, z - h], [a - e, 0.16, z + k], [-a + e * 0.6, 0.12, z - k], [a - e * 0.4, B, z + 0.03], [-a + e * 0.3, B, z + 0.03]];
    const uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
    G.quad(p[0], p[1], p[2], p[3], [0, -0.94, 0.34], uv, col, STY.STATUE, 1, 1);
    G.quad(p[3], p[2], p[4], p[5], [0, -0.05, 1], uv, col.map((v) => Math.min(1, v * 1.09)), STY.STATUE, 1, 1);
    G.quad([-a, B, z - h], p[0], p[3], p[5], [-1, 0, 0.1], uv, col, STY.STATUE, 1, 1);
    G.quad(p[1], [a, B, z - h], p[4], p[2], [1, 0, 0.1], uv, col, STY.STATUE, 1, 1);
    s += wide;
  }
}

/** White pavilion on a raised deck at the east end of the turf plaza (Engineering Annex renderings, 2026).
 *  Local frame: s along `axis` (south), t to the east; the anchor is the deck's north-east corner. */
function turfPavilion(mesh, o, dem) {
  const f = new Frame(...o.p, dem.heightEllipsoid(...o.p));
  const G = new Local(mesh, f, o.axis);
  const [S, T, H] = o.deck;
  const white = hex("#f1f0eb"), deckTop = hex("#d8d6cf"), stepC = hex("#ecebe5"), leaf = hex("#5f8a3e");
  const box = (s0, s1, t0, t1, z0, z1, col = white, sty = STY.STATUE) => G.box({ s0, s1, t0, t1, z0, z1, col, sty });
  box(0, S, -T, 0, -0.8, H - 0.06);                                     // deck
  box(0.15, S - 0.15, -T + 0.15, -0.15, H - 0.06, H, deckTop);
  const n = 6, run = 0.75;                                              // steps down to the west
  for (let k = 0; k < n; k++) box(0, S, -T - run * (k + 1), -T - run * k, -0.8, H * (n - k - 1) / n + 0.02, stepC);
  const roofZ = H + 3.2;                                                // flat-roofed pavilion on the east side
  box(1.0, 12.0, -1.0, -0.4, H, roofZ);                                 // solid back wall
  box(1.0, 1.5, -5.6, -0.4, H, roofZ);                                  // north end wall
  for (const s of [6.4, 11.6]) G.cyl({ s, t: -5.5, z0: H, z1: roofZ, r0: 0.14, seg: 10, col: white, sty: STY.STATUE });
  box(0.5, 12.5, -6.1, 0.1, roofZ, roofZ + 0.38);
  for (const s of [2.4, 6.0, 9.6]) {                                    // planters and small trees on the deck
    box(s - 0.8, s + 0.8, -8.2, -7.0, H, H + 0.55);
    G.sphere({ s, t: -7.6, z: H + 0.75, r: 0.75, col: leaf, sty: STY.FOLIAGE, seg: 8, sz: 0.6, jit: 0.2 });
  }
  for (const s of [4.2, 11.5]) {
    G.cyl({ s, t: -10.2, z0: H, z1: H + 2.6, r0: 0.12, r1: 0.08, col: hex("#6a5444"), sty: STY.STATUE, seg: 7 });
    G.sphere({ s, t: -10.2, z: H + 3.1, r: 1.25, col: leaf, sty: STY.FOLIAGE, seg: 9, sz: 0.75, jit: 0.15 });
  }
  const frameTop = H + 2.9;                                             // pergola frames over the steps
  for (const t of [-T - 0.5, -T - 2.4, -T - 4.3]) {
    for (const s of [0.4, S / 2, S - 0.4]) box(s - 0.13, s + 0.13, t - 0.13, t + 0.13, -0.3, frameTop);
    box(0.25, S - 0.25, t - 0.14, t + 0.14, frameTop - 0.25, frameTop);
  }
  for (const s of [0.4, S - 0.4]) box(s - 0.12, s + 0.12, -T - 4.45, -T + 0.2, frameTop - 0.22, frameTop - 0.02);
  for (let t = -1.5; t > -T - 12; t -= 6) {                            // pillars and hedges along the tennis fence
    box(S + 2.2, S + 2.7, t - 0.5, t + 0.5, -0.5, 3.3, hex("#e6e3da"), STY.RELIEF);
    if (t - 3 > -T - 12) box(S + 2.25, S + 2.65, t - 5.4, t - 0.6, -0.4, 0.85, hex("#3c6a2c"), STY.FOLIAGE);
  }
}

/** Clipped hedge band just inside a closed outline (lawn edging). */
function edging(mesh, o, dem) {
  const f = new Frame(...o.c[0], 0), pts = o.c.map((p) => [...f.local(...p), dem.heightEllipsoid(...p)]);
  let area = 0;
  for (let k = 0; k < pts.length - 1; k++) area += pts[k][0] * pts[k + 1][1] - pts[k + 1][0] * pts[k][1];
  const side = area > 0 ? 1 : -1;
  for (let k = 0; k < pts.length - 1; k++) {
    const [a, b] = [pts[k], pts[k + 1]], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(L / 9));
    const G = new Local(mesh, f, [(b[0] - a[0]) / L, (b[1] - a[1]) / L], a);
    for (let j = 0; j < n; j++) {
      const s0 = j * L / n, s1 = (j + 1) * L / n, z = (s) => a[2] + (b[2] - a[2]) * s / L;
      G.box({ s0, s1, t0: Math.min(0, side * o.w), t1: Math.max(0, side * o.w), z0: Math.min(z(s0), z(s1)) - 0.5, z1: (z(s0) + z(s1)) / 2 + o.h, col: HEDGE, sty: STY.FOLIAGE });
    }
  }
}

/** Clipped round shrubs. */
function shrubs(mesh, o, dem) {
  const f = new Frame(...o.p[0], 0), G = new Local(mesh, f, [1, 0]);
  for (const p of o.p) {
    const [s, t] = f.local(...p), z = dem.heightEllipsoid(...p);
    G.sphere({ s, t, z: z + o.h * 0.4, r: o.r, col: HEDGE, sty: STY.FOLIAGE, seg: 9, sz: o.h * 0.6 / o.r, jit: 0.1 });
  }
}

/** Flat-topped planting bed, optionally on a stone curb. */
function bed(mesh, o, dem) {
  const f = new Frame(...o.c[0], 0), G = new Local(mesh, f, [1, 0]), ring = o.c.slice(0, -1).map((p) => f.local(...p));
  const z = Math.max(...o.c.map((p) => dem.heightEllipsoid(...p)));
  const slab = (pts, z0, z1, col, sty) => {
    let area = 0;
    pts.forEach((a, k) => { const b = pts[(k + 1) % pts.length]; area += a[0] * b[1] - b[0] * a[1]; });
    pts.forEach((a, k) => {
      const b = pts[(k + 1) % pts.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), q = (area > 0 ? 1 : -1) / L;
      G.quad([...a, z0], [...b, z0], [...b, z1], [...a, z1], [(b[1] - a[1]) * q, -(b[0] - a[0]) * q, 0], [[0, 0], [L, 0], [L, z1 - z0], [0, z1 - z0]], col, sty, z1 - z0, L);
    });
    const up = G.D(0, 0, 1), ids = pts.map(([s, t]) => mesh.v(G.P(s, t, z1), up, s, t, [...col, 1], [3.6, 3.6, sty, 1], [0, -99]));
    const tri = Cesium.PolygonPipeline.triangulate(pts.map(([s, t]) => new Cesium.Cartesian2(s, t)), []);
    for (let i = 0; i < tri.length; i += 3) mesh.tri(ids[tri[i]], ids[tri[i + 1]], ids[tri[i + 2]]);
  };
  let inner = ring;
  if (o.curb) {
    slab(ring, z - 0.6, z + o.curb, GRANITE, STY.ASHLAR);
    const c = [0, 1].map((j) => ring.reduce((a, p) => a + p[j], 0) / ring.length);
    inner = ring.map((p) => p.map((q, j) => c[j] + (q - c[j]) * 0.86));
  }
  slab(inner, z - 0.4, z + o.h, HEDGE, STY.FOLIAGE);
}

/** Row of free-standing white stone arches joined by a beam at springing height (east edge of the library pool). */
function arches(mesh, o, dem) {
  const f = new Frame(...o.p, dem.heightEllipsoid(...o.p)), G = new Local(mesh, f, o.axis);
  const C = hex("#dcd9d0"), R = 1.62, W = 0.52, D = 0.5, H = 3.0;               // clear radius, ring width, depth, springing
  const box = (s0, s1, z0, z1, d = D) => G.box({ s0, s1, t0: -d / 2, t1: d / 2, z0, z1, col: C, sty: STY.STATUE });
  for (let k = 0; k < o.n; k++) {
    const c = (k - (o.n - 1) / 2) * o.pitch;
    for (const q of [-1, 1]) {
      box(Math.min(c + q * R, c + q * (R + W)), Math.max(c + q * R, c + q * (R + W)), -0.4, H);
      box(c + q * (R + W / 2) - 0.42, c + q * (R + W / 2) + 0.42, -0.4, 0.35, 0.8);
      box(c + q * (R + W / 2) - 0.36, c + q * (R + W / 2) + 0.36, H - 0.16, H + 0.02, 0.62);
    }
    const n = 14, P = (r, a, t) => [c + r * Math.cos(a), t, H + r * Math.sin(a)];
    for (let j = 0; j < n; j++) {
      const a = Math.PI * j / n, b = Math.PI * (j + 1) / n, m = (a + b) / 2, uv = [[0, 0], [.5, 0], [.5, .5], [0, .5]];
      for (const t of [-D / 2, D / 2]) G.quad(P(R, a, t), P(R + W, a, t), P(R + W, b, t), P(R, b, t), [0, Math.sign(t), 0], uv, C, STY.STATUE, 1, 1);
      for (const [r, q] of [[R, -1], [R + W, 1]]) G.quad(P(r, a, -D / 2), P(r, a, D / 2), P(r, b, D / 2), P(r, b, -D / 2), [q * Math.cos(m), 0, q * Math.sin(m)], uv, C, STY.STATUE, 1, 1);
    }
    const end = k === o.n - 1 ? c + R + W + 0.9 : c + o.pitch - R - W;            // beam to the next arch, short stubs at both ends
    box(c + R + W, end, H - 0.42, H - 0.08, 0.36);
    if (!k) box(c - R - W - 0.9, c - R - W, H - 0.42, H - 0.08, 0.36);
  }
}

/** White column pergola with a vine roof along the outer edge of the plaza gardens. */
function vinePergola(mesh, o, dem) {
  const f = new Frame(...o.p, dem.heightEllipsoid(...o.p)), G = new Local(mesh, f, o.axis);
  const a = o.length / 2, b = o.width / 2, n = Math.round(o.length / 3.6), H = 2.9, vine = hex("#5b7a3a"), C = hex("#e2dfd6");
  const g = (s) => dem.heightEllipsoid(...f.lonlat(o.axis[0] * s, o.axis[1] * s)) - dem.heightEllipsoid(...o.p);
  for (let k = 0; k <= n; k++) {
    const s = -a + 0.4 + k * (2 * a - 0.8) / n, z = g(s);
    for (const t of [-b + 0.5, b - 0.5]) {
      G.box({ s0: s - 0.28, s1: s + 0.28, t0: t - 0.28, t1: t + 0.28, z0: z - 0.5, z1: z + 0.3, col: C, sty: STY.STATUE });
      G.cyl({ s, t, z0: z + 0.3, z1: H, r0: 0.17, r1: 0.15, seg: 8, col: C, sty: STY.STATUE });
    }
    G.box({ s0: s - 0.09, s1: s + 0.09, t0: -b, t1: b, z0: H + 0.24, z1: H + 0.44, col: C, sty: STY.STATUE });
  }
  for (const t of [-b + 0.5, b - 0.5]) G.box({ s0: -a, s1: a, t0: t - 0.13, t1: t + 0.13, z0: H, z1: H + 0.26, col: C, sty: STY.STATUE });
  for (let s = -a + 0.9, k = 0; s < a - 0.5; s += 1.75, k++) for (const t of [-1.15, 1.05]) {
    G.sphere({ s: s + 0.4 * Math.sin(k * 2.1 + t), t, z: H + 0.55, r: 1.25, col: vine, sty: STY.FOLIAGE, seg: 7, sz: 0.34, jit: 0.22 });
  }
}

/** White stepped court on the Engineering side of the turf: a sunken paved floor below two landings, flanked by two
 *  stairs that spread out towards the road. s runs uphill (east), t to the north; o.rise = road above plaza. */
function stairCourt(mesh, o, dem) {
  const f = new Frame(...o.p, dem.heightEllipsoid(...o.p)), G = new Local(mesh, f, o.axis), H = o.rise, L = o.length;
  const white = hex("#e6e3db"), floor = hex("#a9adab"), step = hex("#d9d6cd"), grass = hex("#6f8f45");
  const wall = (s0, s1, w0, w1, z0, z1, col = white, top = null) => {              // trapezoid block, half widths w0 -> w1
    const P = [[s0, -w0], [s1, -w1], [s1, w1], [s0, w0]];
    P.forEach((a, k) => {
      const b = P[(k + 1) % 4], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      G.quad([...a, z0], [...b, z0], [...b, z1], [...a, z1], [(b[1] - a[1]) / l, -(b[0] - a[0]) / l, 0], [[0, 0], [l, 0], [l, z1 - z0], [0, z1 - z0]], col, STY.STATUE, z1 - z0, l);
    });
    G.quad(...P.map((p) => [...p, z1]), [0, 0, 1], P, top ?? col, STY.STATUE, 1, 1);
  };
  const w = (s) => 3.6 + 4.6 * s / L;                                               // half width between the stairs
  wall(-0.5, L * 0.42, w(0), w(L * 0.42), -2, 0.12, white, floor);
  wall(L * 0.42, L * 0.72, w(L * 0.42), w(L * 0.72), -2, H * 0.44, white, floor);
  wall(L * 0.72, L + 0.6, w(L * 0.72), w(L), -2, H - 0.9, white, grass);
  wall(L + 0.3, L + 0.9, w(L), w(L), -2, H + 0.95);                                   // parapet at the road
  wall(L * 0.42, L * 0.42 + 0.35, w(L * 0.42), w(L * 0.42), H * 0.44, H * 0.44 + 0.9);
  wall(L * 0.72, L * 0.72 + 0.35, w(L * 0.72), w(L * 0.72), H * 0.44, H + 0.1);
  const n = Math.round(H / 0.17), len = Math.hypot(L, 4.6), c = L / len, k = 4.6 / len;
  for (const q of [-1, 1]) {
    const A = o.axis, ax = [A[0] * c - q * A[1] * k, A[1] * c + q * A[0] * k];        // stair direction in east/north
    const off = 3.6 + 0.35, S = new Local(mesh, f, ax, [-A[1] * q * off, A[0] * q * off]);
    const t0 = Math.min(0, q * 3), t1 = Math.max(0, q * 3);
    for (let j = 0; j < n; j++) S.box({ s0: j * len / n, s1: (j + 1) * len / n, t0, t1, z0: j * H / n - 2.2, z1: (j + 1) * H / n, col: step, sty: STY.STATUE });
    S.box({ s0: len, s1: len + 1.4, t0, t1, z0: H - 2, z1: H + 0.03, col: step, sty: STY.STATUE });
    for (const t of [-q * 0.17, q * 3.17]) S.profile([[-0.4, -1.5], [len + 0.4, H - 1.5], [len + 0.4, H + 0.75], [-0.4, 0.75]], t - 0.17, t + 0.17, white);
  }
}

const BUILDERS = { mast, edging, shrubs, bed, arches, vine_pergola: vinePergola, stair_court: stairCourt, fountain: null, hedge, planter, net, terrace, kerb, pagoda, goal, pergola, stair: accessStair, flights, rock_steps: rockSteps, turf_pavilion: turfPavilion,
  pool_basins: poolBasins, thinker, sign: loveSign,
  railing, hoop, balustrade, stands, lane_wall: laneWall, guard_rail: guardRail, rockery, stadium_ramp: stadiumRamp, bike_shelter: bikeShelter, posts, lamp, globe, flower_bowl: flowerBowl, bus_shelter: busShelter, parking_ramp: parkingRamp };
const KIND_NAMES = { mast: "Floodlight", edging: "Hedge", shrubs: "Clipped shrubs", bed: "Planting bed", arches: "Stone arches", vine_pergola: "Pergola", stair_court: "Stair court", fountain: "Fountain", hedge: "Hedge", planter: "Planter", net: "Ball-stop net", terrace: "Terrace seating", kerb: "Kerb",
  pagoda: "Pavilion", goal: "Goal", hoop: "Basketball hoop", pergola: "Pergola", stair: "Access stair", flights: "Stair", rock_steps: "Rock terrace", turf_pavilion: "Turf pavilion",
  pool_basins: "Pool basins", thinker: "The Thinker", sign: "I love KHU sign",
  railing: "Railing", rockery: "Rocks and shrubs", stadium_ramp: "Stadium ramp", bike_shelter: "Bicycle shelter", posts: "Crossing posts", balustrade: "Balustrade", stands: "Stadium steps", lane_wall: "Brick wall", guard_rail: "Guard rail", lamp: "Lantern", globe: "Steel globe", flower_bowl: "Flower bowl", bus_shelter: "Bus shelter", parking_ramp: "Car park ramp" };

/** One item per ground object (each is its own node in the GLB export): [{ key, name, kind, group, pick, mesh }]. */
export function groundObjectItems(dem, objects) {
  const items = [];
  (objects ?? []).forEach((o, i) => {
    if (!(o.k in BUILDERS)) return;
    const mesh = new Mesh();
    try {
      if (o.k === "fountain") fountain(mesh, [], o, dem);
      else BUILDERS[o.k](mesh, o, dem);
    } catch (e) { console.warn("ground object skipped", o.id, e.message); return; }
    if (mesh.empty) return;
    items.push({ key: o.id ?? `${o.k}-${i}`, name: `${o.name || KIND_NAMES[o.k]}${o.id ? ` (${o.id})` : ""}`, kind: o.k,
      group: "ground_objects", pick: { kind: "ground_detail" }, mesh });
  });
  return items;
}

/** Water surfaces of the fountains (translucent Cesium polygons, built at run time: they are tiny). */
function fountainWater(dem, objects) {
  const water = [];
  for (const o of objects ?? []) if (o.k === "fountain") try { fountain(new Mesh(), water, o, dem); } catch { /* skipped above too */ }
  return water;
}

/**
 * Ground details: from the baked group (`baked` = { group, recs }) or generated in the browser.
 * Kerbs are left out on mobile.
 */
export function buildGroundObjects(viewer, dem, objects, mobile, { baked = null } = {}) {
  const keep = (k) => !(mobile && k === "kerb");
  let geometry = null;
  if (baked) {
    const recs = baked.recs.filter((r) => keep(r.kind));
    if (recs.length) geometry = geometryFromItems(baked.group, recs);
  } else {
    const items = groundObjectItems(dem, (objects ?? []).filter((o) => keep(o.k)));
    if (items.length) {
      const mesh = new Mesh();
      for (const it of items) mesh.append(it.mesh);
      geometry = mesh.geometry();
    }
  }
  const water = fountainWater(dem, objects);
  const prims = [];
  const attributes = { color: Cesium.ColorGeometryInstanceAttribute.fromColor(new Cesium.Color(1, 1, 1, 0)) };
  if (geometry) prims.push(viewer.scene.primitives.add(new Cesium.Primitive({
    geometryInstances: new Cesium.GeometryInstance({ id: { kind: "ground_detail" }, geometry, attributes }),
    appearance: createFacadeAppearance(), asynchronous: true, compressVertices: false,
    shadows: mobile ? Cesium.ShadowMode.DISABLED : Cesium.ShadowMode.ENABLED,
  })));
  if (water.length) prims.push(viewer.scene.primitives.add(new Cesium.Primitive({
    geometryInstances: water, appearance: new Cesium.PerInstanceColorAppearance({ translucent: true, closed: false }), asynchronous: false,
  })));
  return { prims, exportGeoms: water.map((inst) => ({ group: "Water features", name: inst.id?.props?.name ?? "Fountain water", inst })) };
}
