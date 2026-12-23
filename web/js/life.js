// People, buses and cars (positions: scripts/build_life.py; illustrative, generic figures).
// Three small meshes drawn with GPU instancing: one draw call each. Only positions change while things move, and
// they move only when the camera is close enough to see it, so a still view costs nothing.
import { Crowd } from "./crowd.js";
import { footing } from "./curbs.js";
import { AROUND, CAR_FS, CAR_TYPES, CAR_VS, carBody } from "./vehicles.js";

const Cesium = window.Cesium;

const NEAR = 320;                       // metres: animate when something moving is at least this close
const FRAME_MS = 40;
const CAR_NEAR = 75, PERSON_NEAR = 55;  // metres: closer cars and people get the detailed models
const [SKIN, TOP, TROUSERS, HAIR, SHOE, BAG, LONG_HAIR] = [0, 1, 2, 3, 4, 5, 6];
const [PAINT, GLASS, TYRE, LAMP, REAR_LAMP, RIM, SHADOW, TEXTURED] = [10, 11, 12, 13, 14, 15, 16, 20];

function random(seed) { let s = seed; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }

// ------------------------------------------------------------------ meshes: x right, y forward, z up, metres
// vertex: position 3, normal 3, uv 2, part, limb (+-1 swings in step), pivot height of the limb
class Shape {
  constructor() { this.v = []; this.i = []; this.limb = 0; this.pivot = 0; }
  vertex(p, n, part, u = 0, v = 0) { this.v.push(...p, ...n, u, v, part, this.limb, this.pivot); return this.v.length / 11 - 1; }
  face(pts, n, part, uv = []) {
    const id = pts.map((p, k) => this.vertex(p, n, part, ...(uv[k] ?? [])));
    for (let k = 2; k < id.length; k++) this.i.push(id[0], id[k - 1], id[k]);
  }
  /** Stack of ellipses [z, rx, ry, cx, cy], smooth sides. */
  tube(rings, part, seg = 7, cap = true) {
    const id = rings.map(([z, rx, ry, cx = 0, cy = 0], k) => {
      const a = rings[Math.max(0, k - 1)], b = rings[Math.min(rings.length - 1, k + 1)], tilt = -((b[1] + b[2]) - (a[1] + a[2])) / 2 / ((b[0] - a[0]) || 1);
      return Array.from({ length: seg }, (_, j) => {
        const q = j / seg * 6.28319, c = Math.cos(q), s = Math.sin(q), l = Math.hypot(1, tilt);
        return this.vertex([cx + c * rx, cy + s * ry, z], [c / l, s / l, tilt / l], part);
      });
    });
    for (let k = 1; k < id.length; k++) for (let j = 0; j < seg; j++) {
      const n = (j + 1) % seg;
      this.i.push(id[k - 1][j], id[k - 1][n], id[k][n], id[k - 1][j], id[k][n], id[k][j]);
    }
    if (cap) { const t = rings.at(-1), c = this.vertex([t[3] ?? 0, t[4] ?? 0, t[0]], [0, 0, 1], part); for (let j = 0; j < seg; j++) this.i.push(id.at(-1)[j], id.at(-1)[(j + 1) % seg], c); }
  }
  ball(c, r, part, seg = 8, rows = 5) {
    const R = []; for (let k = 0; k <= rows; k++) { const a = -Math.PI / 2 + Math.PI * k / rows, q = Math.max(.02, Math.cos(a)); R.push([c[2] + Math.sin(a) * r[2], r[0] * q, r[1] * q, c[0], c[1]]); }
    this.tube(R, part, seg, false);
  }
  box(x0, x1, y0, y1, z0, z1, part) {
    const p = (x, y, z) => [x ? x1 : x0, y ? y1 : y0, z ? z1 : z0];
    this.face([p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)], [0, -1, 0], part); this.face([p(1, 1, 0), p(0, 1, 0), p(0, 1, 1), p(1, 1, 1)], [0, 1, 0], part);
    this.face([p(0, 1, 0), p(0, 0, 0), p(0, 0, 1), p(0, 1, 1)], [-1, 0, 0], part); this.face([p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)], [1, 0, 0], part);
    this.face([p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)], [0, 0, 1], part);
  }
  /** Convex side profile [[y, z]...] (counter-clockwise seen from the right) drawn out from x = -w to w. */
  extrude(profile, w, part, top = w) {
    const x = (z) => { const zs = profile.map((q) => q[1]), a = Math.min(...zs), b = Math.max(...zs); return w + (top - w) * (z - a) / (b - a || 1); };
    this.face(profile.map(([y, z]) => [x(z), y, z]), [1, 0, .1], part);
    this.face([...profile].reverse().map(([y, z]) => [-x(z), y, z]), [-1, 0, .1], part);
    profile.forEach(([y0, z0], k) => {
      const [y1, z1] = profile[(k + 1) % profile.length], l = Math.hypot(y1 - y0, z1 - z0);
      this.face([[x(z0), y0, z0], [-x(z0), y0, z0], [-x(z1), y1, z1], [x(z1), y1, z1]], [0, (z1 - z0) / l, -(y1 - y0) / l], part);
    });
  }
  wheel(x, y, r) {
    const n = 24, q = Math.sign(x) * .14, id = [];
    for (let k = 0; k < n; k++) { const a = k / n * 6.28319, c = Math.cos(a) * r, s = Math.sin(a) * r; id.push([[x + q, y + c, r + s], [x - q, y + c, r + s], [0, c / r, s / r]]); }
    id.forEach((a, k) => { const b = id[(k + 1) % n]; this.face([a[0], a[1], b[1], b[0]], a[2], TYRE); });
    this.face(id.map((a) => a[0]), [Math.sign(x), 0, 0], TYRE);
    const ring = (s, d) => id.map((a) => [a[0][0] + q * d, y + (a[0][1] - y) * s, r + (a[0][2] - r) * s]), side = [Math.sign(x), 0, 0];
    this.face(ring(.60, .04), side, RIM); this.face(ring(.50, .06), side, TYRE); this.face(ring(.46, .08), side, RIM); this.face(ring(.20, .5), side, LAMP);
    for (let k = 0; k < 8; k++) { const a = k / 8 * 6.28319, c = [x + q * 1.1, y + Math.cos(a) * r * .33, r + Math.sin(a) * r * .33], h = r * .055; this.face([[0, -h, -h], [0, h, -h], [0, h, h], [0, -h, h]].map((o) => o.map((v, j) => v + c[j])), side, TYRE); }
  }
  done() { return { vertices: new Float32Array(this.v), indices: new Uint16Array(this.i) }; }
}

function personMesh() {
  const S = new Shape();
  for (const q of [-1, 1]) {
    Object.assign(S, { limb: q, pivot: .88 });
    S.tube([[.09, .047, .05, q * .085], [.48, .055, .062, q * .088], [.90, .083, .092, q * .085]], TROUSERS, 7, false);
    S.box(q * .085 - .045, q * .085 + .045, -.09, .17, 0, .10, SHOE);
    Object.assign(S, { limb: -q * .8, pivot: 1.40 });
    S.tube([[.86, .036, .04, q * .225, .03], [1.12, .043, .048, q * .222], [1.41, .056, .062, q * .185]], TOP, 6);
    S.ball([q * .225, .035, .81], [.034, .042, .065], SKIN, 6, 3);
  }
  Object.assign(S, { limb: 0, pivot: 0 });
  S.tube([[.82, .155, .112], [1.0, .148, .102], [1.28, .178, .112], [1.41, .160, .092], [1.47, .065, .062]], TOP, 9);
  S.tube([[1.42, .052, .052], [1.55, .048, .05]], SKIN, 6, false);
  S.ball([0, .008, 1.625], [.074, .09, .112], SKIN, 9, 6);
  S.ball([0, -.014, 1.655], [.088, .097, .102], HAIR, 9, 6);
  S.tube([[1.36, .075, .03, 0, -.075], [1.52, .092, .055, 0, -.045], [1.66, .090, .075, 0, -.025]], LONG_HAIR, 8);
  S.box(-.135, .135, -.245, -.10, .98, 1.38, BAG);
  return S.done();
}

function carMesh() {
  const S = new Shape();
  S.extrude([[-2.25, .30], [2.2, .28], [2.28, .62], [1.95, .80], [1.05, .93], [-1.95, .98], [-2.28, .80]], .90, PAINT, .84);
  S.extrude([[-1.92, .95], [1.15, .91], [.42, 1.38], [-1.18, 1.42]], .82, GLASS, .62);
  S.extrude([[-1.25, 1.39], [.42, 1.36], [.30, 1.44], [-1.05, 1.47]], .64, PAINT, .58);
  for (const x of [-.82, .82]) for (const y of [-1.36, 1.36]) S.wheel(x, y, .32);
  for (const x of [-.62, .62]) { S.box(x - .17, x + .17, 2.18, 2.29, .60, .72, LAMP); S.box(x - .17, x + .17, -2.30, -2.2, .70, .84, REAR_LAMP); }
  return S.done();
}

const BUS = { L: 11.9, W: 2.5, H: 3.35, z: .32 };
function busMesh() {
  const S = new Shape(), { L, W, H, z } = BUS, y = L / 2, x = W / 2, t = TEXTURED;
  // atlas row: left side | right side | front | back (u ranges), v from the bottom of the body to the roof
  const c = .20, R = H - c;                                       // rounded roof edge
  S.face([[-x - .35, -y - .35, .035], [x + .35, -y - .35, .035], [x + .35, y + .35, .035], [-x - .35, y + .35, .035]], [0, 0, 1], SHADOW, [[-1, -1], [1, -1], [1, 1], [-1, 1]]);
  const v = (R - z) / (H - z);
  S.face([[-x, y, z], [-x, -y, z], [-x, -y, R], [-x, y - .06, R]], [-1, 0, 0], t, [[0, 0], [.4, 0], [.4, v], [.002, v]]);
  S.face([[x, -y, z], [x, y, z], [x, y - .06, R], [x, -y, R]], [1, 0, 0], t, [[.4, 0], [.8, 0], [.798, v], [.4, v]]);
  S.face([[x, y, z], [-x, y, z], [-x, y - .06, R], [x, y - .06, R]], [0, 1, .05], t, [[.8, 0], [.9, 0], [.9, v], [.8, v]]);
  S.face([[-x, -y, z], [x, -y, z], [x, -y, R], [-x, -y, R]], [0, -1, 0], t, [[.9, 0], [1, 0], [1, v], [.9, v]]);
  const arc = [0, 1, 2, 3, 4].map((k) => k / 4 * Math.PI / 2), low = (a) => R + c * Math.sin(a), ins = (a) => c * (1 - Math.cos(a));
  for (let k = 1; k < arc.length; k++) {
    const [a, b] = [arc[k - 1], arc[k]], m = (a + b) / 2, C = Math.cos(m), Z = Math.sin(m), vv = (h) => (h - z) / (H - z);
    for (const q of [-1, 1]) S.face([[q * (x - ins(a)), -y + ins(a), low(a)], [q * (x - ins(a)), y - .06 - ins(a), low(a)], [q * (x - ins(b)), y - .06 - ins(b), low(b)], [q * (x - ins(b)), -y + ins(b), low(b)]], [q * C, 0, Z], t,
      [[.41, vv(low(a))], [.79, vv(low(a))], [.79, vv(low(b))], [.41, vv(low(b))]]);
    S.face([[x - ins(a), y - .06 - ins(a), low(a)], [-x + ins(a), y - .06 - ins(a), low(a)], [-x + ins(b), y - .06 - ins(b), low(b)], [x - ins(b), y - .06 - ins(b), low(b)]], [0, C, Z], t, [[.8, vv(low(a))], [.9, vv(low(a))], [.9, vv(low(b))], [.8, vv(low(b))]]);
    S.face([[-x + ins(a), -y + ins(a), low(a)], [x - ins(a), -y + ins(a), low(a)], [x - ins(b), -y + ins(b), low(b)], [-x + ins(b), -y + ins(b), low(b)]], [0, -C, Z], t, [[.9, vv(low(a))], [1, vv(low(a))], [1, vv(low(b))], [.9, vv(low(b))]]);
  }
  S.face([[-x + c, -y + c, H], [x - c, -y + c, H], [x - c, y - c - .06, H], [-x + c, y - c - .06, H]], [0, 0, 1], LAMP);
  S.box(-.85, .85, -3.2, .8, H - .02, H + .20, LAMP);
  for (const q of [-x + .05, x - .05]) { S.wheel(q, 3.35, .5); S.wheel(q, -2.75, .5); }
  for (const q of [-x - .2, x + .05]) S.box(q, q + .15, y + .02, y + .3, 2.2, 2.65, TYRE);
  return S.done();
}

/** Bus sides, one atlas row per route: white below, red (or green) above, a dark window band and the route number. */
function busAtlas(routes) {
  const cv = document.createElement("canvas"), RH = 176, U = 1600;
  cv.width = U; cv.height = RH * routes.length;
  const g = cv.getContext("2d");
  routes.forEach((name, r) => {
    const main = name ? "#c8313b" : "#1f9c6c", dark = name ? "#a3222d" : "#157a53", Y = r * RH;
    const zone = (x0, w, draw) => { g.save(); g.translate(x0, Y); g.beginPath(); g.rect(0, 0, w, RH); g.clip(); draw(w); g.restore(); };
    const number = (x, y, size, col, align = "center") => { g.fillStyle = col; g.font = `800 ${size}px "Segoe UI", "Malgun Gothic", Arial, sans-serif`; g.textAlign = align; g.fillText(name, x, y); };
    for (const right of [false, true]) zone(right ? 640 : 0, 640, (w) => {
      const fx = (x, l) => right ? w - x - l : x;                     // x measured from the front of the bus
      g.fillStyle = "#eef0ef"; g.fillRect(0, 0, w, RH);
      g.fillStyle = main; g.fillRect(0, 0, w, 20);
      g.beginPath();                                                 // coloured nose sweeping down behind the front door
      [[0, 0], [150, 0], [96, RH], [0, RH]].forEach(([x, y]) => g.lineTo(right ? w - x : x, y)); g.fill();
      g.fillStyle = main; g.fillRect(fx(560, 80), 0, 80, RH);
      g.fillStyle = "#20262b"; g.fillRect(fx(14, 612), 24, 612, 62);
      g.fillStyle = "#3d4a54"; for (let x = 66; x < 600; x += 74) g.fillRect(fx(x, 4), 24, 4, 62);
      g.fillStyle = "rgba(170,196,212,.28)"; for (let x = 72; x < 590; x += 74) g.fillRect(fx(x, 62), 30, 62, 16);
      if (right) { g.fillStyle = "#1b2024"; g.fillRect(fx(22, 50), 26, 50, 132); g.fillStyle = "#5a6871"; g.fillRect(fx(45, 4), 30, 4, 124); }
      g.fillStyle = dark; g.fillRect(0, RH - 10, w, 10);
      number(fx(170, 0), 138, 42, main); number(fx(505, 0), 132, 30, main);
      if (name) { g.fillStyle = "#59636b"; g.font = '600 17px "Malgun Gothic", "Segoe UI", sans-serif'; g.textAlign = "center"; g.fillText("경희대학교 국제캠퍼스", fx(345, 0), 124); }
    });
    zone(1280, 160, (w) => {                                       // front
      g.fillStyle = main; g.fillRect(0, 0, w, RH); g.fillStyle = "#171c20"; g.fillRect(6, 30, w - 12, 82);
      g.fillStyle = "rgba(150,180,200,.25)"; g.fillRect(12, 40, w - 24, 26);
      g.fillStyle = "#0d0f10"; g.fillRect(24, 4, w - 48, 24); number(w / 2, 25, 24, "#ffb52e");
      g.fillStyle = "#eef0ef"; g.fillRect(0, 122, w, 40); g.fillStyle = "#fdf6d8"; g.fillRect(8, 128, 30, 14); g.fillRect(w - 38, 128, 30, 14);
      g.fillStyle = "#e7c32f"; g.fillRect(w / 2 - 22, 144, 44, 13);
    });
    zone(1440, 160, (w) => {                                       // back
      g.fillStyle = main; g.fillRect(0, 0, w, RH); g.fillStyle = "#1d2327"; g.fillRect(16, 26, w - 32, 44); g.fillStyle = "#eef0ef"; g.fillRect(0, 84, w, 62);
      number(w / 2, 124, 34, main); g.fillStyle = "#8c1a1a"; g.fillRect(6, 92, 12, 42); g.fillRect(w - 18, 92, 12, 42); g.fillStyle = "#e7c32f"; g.fillRect(w / 2 - 22, 150, 44, 13);
    });
  });
  return cv;
}

// ------------------------------------------------------------------ shaders
const VS = `
in vec3 position; in vec3 normal; in vec2 st; in vec3 part;    // part, limb, pivot
in vec4 place;                                               // east, north, up, heading
in vec4 look;                                                // scale, walking phase, stride, route
in vec4 tint;                                                // packed colours: skin/paint, top, trousers, hair (alpha bits: extras)
out vec3 v_normalEC; out vec2 v_st; flat out vec3 v_col; flat out float v_part; out vec3 v_nw; out vec3 v_eye;
vec3 unpack(float c) { return vec3(floor(c / 65536.0), mod(floor(c / 256.0), 256.0), mod(c, 256.0)) / 255.0; }
void main() {
  vec3 p = position, n = normal;
  float k = part.x, extra = floor(tint.w / 16777216.0);
  if (k == 6.0 && mod(extra, 2.0) < 1.0 || k == 5.0 && extra < 2.0) p = vec3(0.0, 0.0, 1.2);
  if (part.y != 0.0) {
    float a = part.y * look.z * sin(look.y), c = cos(a), s = sin(a);
    vec2 q = vec2(p.y, p.z - part.z);
    if (k <= 2.0 || k == 4.0) { p.y = q.x * c - q.y * s; p.z = part.z + q.x * s + q.y * c; }
  }
  float c = cos(place.w), s = sin(place.w);
  mat2 r = mat2(c, -s, s, c);                                 // heading: clockwise from north
  vec3 w = vec3(r * p.xy, p.z) * look.x + place.xyz;
  v_nw = vec3(r * n.xy, n.z); v_normalEC = czm_normal * v_nw; v_eye = (czm_inverseModelView * vec4(0., 0., 0., 1.)).xyz - w;
  v_col = k == 0.0 || k == 10.0 ? unpack(tint.x) : k == 1.0 ? unpack(tint.y) : k == 2.0 ? unpack(tint.z) : k == 3.0 || k == 6.0 ? unpack(mod(tint.w, 16777216.0))
        : k == 4.0 ? vec3(0.86, 0.85, 0.83) : k == 5.0 ? unpack(tint.z) * 0.6 + 0.05 : k == 11.0 ? vec3(0.13, 0.16, 0.19) : k == 12.0 ? vec3(0.09)
        : k == 14.0 ? vec3(0.62, 0.10, 0.09) : k == 15.0 ? vec3(0.62, 0.63, 0.65) : vec3(0.88, 0.89, 0.89);
  v_part = k; v_st = k == 16.0 ? st : vec2(st.x, (look.w + 1.0 - st.y) / ROUTES);
  gl_Position = czm_modelViewProjection * vec4(w, 1.0);
}`;
const FS = `
uniform sampler2D u_atlas; uniform vec3 u_sun;
in vec3 v_normalEC; in vec2 v_st; flat in vec3 v_col; flat in float v_part; in vec3 v_nw; in vec3 v_eye;
${AROUND}
void main() {
  if (v_part == 16.0) { vec2 q = v_st * v_st; q *= q; out_FragColor = vec4(vec3(0.02), .72 * smoothstep(1.05, .4, q.x + q.y)); return; }
  bool skin = v_part > 19.0;
  vec3 col = skin ? texture(u_atlas, v_st).rgb : v_col, n = normalize(v_normalEC), e = normalize(v_eye), w = normalize(v_nw);
  float d = clamp(0.45 + 0.55 * dot(n, czm_lightDirectionEC), 0.0, 1.0), sky = 0.5 + 0.5 * w.z;
  vec3 c = col * (vec3(0.44, 0.46, 0.49) * (0.75 + 0.45 * sky) + vec3(0.76, 0.72, 0.65) * d);
  if (skin) {                                                  // coachwork: gloss on the paint, mirroring windows
    float dark = 1. - smoothstep(.10, .34, dot(col, vec3(.3, .5, .2))), fres = pow(1. - max(dot(w, e), 0.), 5.);
    c += around(reflect(-e, w)) * mix(.05 + .45 * fres, .20 + .75 * fres, dark);
  }
  out_FragColor = vec4(min(c, 1.0), 1.0);
}`;
const STRIDE = 12;                                              // floats per instance

const rgb = (hex) => parseInt(hex, 16);
const HAIR_COLOURS = ["14110f", "1c1613", "241a15", "3a2a20", "4d3524", "0f0e10"];
const SKINS = ["e8c3a4", "f0cfb2", "ddb592", "e3ba9a"];
const TOPS = ["f2f0ea", "e9e4d8", "22262d", "2c3e5c", "5b6f8a", "8a2f35", "c9b28d", "4a5b46", "9aa3ab", "d8c6d8", "b9cfe0", "3a3a3e", "6f4e37", "f5e3c0"];
const TROUSERS_ = ["23262c", "31435f", "4a6388", "1a1a1d", "8d8573", "c8bda5", "59606a", "2e2a28"];
const PAINTS = ["f4f4f2", "f4f4f2", "e6e7e8", "c4c8cc", "8f959b", "3b4046", "17191c", "17191c", "24406b", "7d2a2c", "d9d4c4"];

/** A Cesium scene primitive. `moving` = animate (needs repeated frames, see tick()). */
export class LifeLayer {
  constructor(viewer, dem, data, { share = 1, base = null } = {}) {
    Object.assign(this, { base, show: true, moving: true, ready: false, scene: viewer.scene, near: false, clock: 0, last: 0 });
    const [lon0, lat0] = data.circuit[0];
    this.M = Cesium.Transforms.eastNorthUpToFixedFrame(Cesium.Cartesian3.fromDegrees(lon0, lat0, dem.heightEllipsoid(lon0, lat0)));
    const inv = Cesium.Matrix4.inverseTransformation(this.M, new Cesium.Matrix4());
    const at = ([lon, lat], lift = 0) => {      // people on footpaths stand on the slab
      const q = Cesium.Matrix4.multiplyByPoint(inv, Cesium.Cartesian3.fromDegrees(lon, lat, footing(dem, lon, lat) + lift), new Cesium.Cartesian3());
      return [q.x, q.y, q.z];
    };
    const track = (c, close) => {                                  // polyline with running length
      const p = c.map((q) => at(q)), s = [0];
      for (let k = 1; k < p.length; k++) s.push(s[k - 1] + Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]));
      return { p, s, len: s.at(-1), close };
    };
    this.routes = data.routes;
    const rnd = random(20031), pick = (a) => a[Math.floor(rnd() * a.length)];
    const person = (phase, walking) => {
      const long = rnd() < .48, bag = walking && rnd() < .5;
      return [(long ? .92 : .99) * (.96 + .08 * rnd()), phase, walking ? .5 : .03, 0, rgb(pick(SKINS)), rgb(pick(TOPS)), rgb(pick(TROUSERS_)), rgb(pick(HAIR_COLOURS)) + 16777216 * ((long ? 1 : 0) + (bag ? 2 : 0))];
    };
    const rad = Math.PI / 180, sets = { person: [], car: [], bus: [] };
    this.movers = { person: [], car: [], bus: [] };
    const add = (kind, place, look, mover) => { if (mover) this.movers[kind].push({ i: sets[kind].length, ...mover }); sets[kind].push([...place, ...look]); };
    for (const w of data.walks) {
      const t = track(w.c);
      for (let k = 0; k < Math.max(1, Math.round(w.n * share)); k++) {
        const s = rnd() * 2 * t.len, side = (rnd() - .5) * 1.1, v = 1.05 + .4 * rnd();
        add("person", [0, 0, 0, 0], person(0, true), { t, s, v, side, step: 4.3 });
        if (rnd() < .33) add("person", [0, 0, 0, 0], person(0, true), { t, s: s + .15, v, side: side + (side > 0 ? -.75 : .75), step: 4.4 });   // walking together
      }
    }
    data.standing.forEach(([lon, lat, h], k) => { if (k % Math.round(1 / share) === 0) add("person", [...at([lon, lat]), h * rad], person(rnd() * 6, false)); });
    const vehicle = (h, route, colour) => [1, 0, 0, route, colour, 0, 0, 0];
    // parked vehicles take the slope from the ground under both ends (height only: car parks are nearly level)
    for (const [lon, lat, h, r] of data.buses) add("bus", [...at([lon, lat], .02), h * rad], vehicle(h, r, 0));
    data.cars.forEach(([lon, lat, h], k) => { if (k % Math.round(1 / share) === 0) add("car", [...at([lon, lat], .02), h * rad], vehicle(h, 0, rgb(pick(PAINTS)))); });
    const loop = track(data.circuit, true);
    [[0, 0], [.52, 1]].forEach(([f, r]) => add("bus", [0, 0, 0, 0], vehicle(0, r, 0), { t: loop, s: f * loop.len, v: 6.2, side: 0 }));
    for (const f of [.12, .33, .41, .68, .86]) add("car", [0, 0, 0, 0], vehicle(0, 0, rgb(pick(PAINTS))), { t: loop, s: f * loop.len, v: 6.2, side: 0 });
    this.sets = Object.fromEntries(Object.entries(sets).map(([k, a]) => [k, { data: new Float32Array(a.flat()), count: a.length }]));
    this.count = this.sets.person.count;
    this.scales = Float32Array.from(sets.person, (q) => q[4]);
    let c = [0, 0, 0], n = 0, R = 0;
    for (const a of Object.values(sets)) for (const q of a) if (q[0]) { c = c.map((v, j) => v + q[j]); n++; }
    c = c.map((v) => v / n);
    for (const t of [...this.movers.person.map((m) => m.t), loop]) for (const q of t.p) R = Math.max(R, Math.hypot(q[0] - c[0], q[1] - c[1]));
    this.sphere = new Cesium.BoundingSphere(Cesium.Matrix4.multiplyByPoint(this.M, new Cesium.Cartesian3(...c), new Cesium.Cartesian3()), R + 200);
    this.inv = inv;
    this.local = (lon, lat) => at([lon, lat]);
    this.place(0);
    this.timer = setInterval(() => this.tick(), FRAME_MS);
  }

  /** Asks for the next frame only while something moving is close enough to be seen moving. */
  tick() {
    if (this.show && this.moving && this.near && !document.hidden) this.scene.requestRender();
  }

  /** Vehicles brake for the person walking in front of them. */
  giveWay(m, D, o, nose, dt) {
    const w = this.walker(), e = w ? w[0] - D[o] : 1e3, n = w ? w[1] - D[o + 1] : 0, h = D[o + 3];
    const ahead = e * Math.sin(h) + n * Math.cos(h), aside = Math.abs(e * Math.cos(h) - n * Math.sin(h));
    const free = aside > 2.3 || ahead < -nose - 1 ? 1 : Math.min(1, Math.max(0, (ahead - nose - 2.5) / 9));
    m.go = (m.go ?? 1) + (free - (m.go ?? 1)) * Math.min(1, dt * (free < (m.go ?? 1) ? 6 : 1));
  }

  /** Is there a parked or moving car or bus at this place? */
  hit(lon, lat) {
    const [x, y] = this.local(lon, lat);
    for (const [kind, w, l] of [["car", .95, 2.35], ["bus", 1.35, 6.05]]) {
      const { data: D, count } = this.sets[kind];
      for (let o = 0; o < count * STRIDE; o += STRIDE) {
        const e = x - D[o], n = y - D[o + 1];
        if (Math.abs(e) > 6.5 || Math.abs(n) > 6.5) continue;
        const s = Math.sin(D[o + 3]), c = Math.cos(D[o + 3]);
        if (Math.abs(e * c - n * s) < w && Math.abs(e * s + n * c) < l) return true;
      }
    }
    return false;
  }

  /** People step aside when the driven car comes: metres to the side, kept in m.away. */
  stepAside(m, D, o, dt) {
    const q = this.driver?.();
    let want = 0, s = 0, c = 1;
    if (q) {
      const e = D[o] - q.x, n = D[o + 1] - q.y;
      s = Math.sin(q.h); c = Math.cos(q.h);
      const ahead = e * s + n * c, aside = e * c - n * s;
      if (Math.abs(aside) < 2.1 && ahead > -3.2 && ahead < 4 + Math.abs(q.v) * .9) want = (aside < 0 ? -1 : 1) * 2.2 - aside;
    }
    if (!want && !m.away) return;
    m.away = (m.away ?? 0) + (want - (m.away ?? 0)) * Math.min(1, dt * (want ? 7 : 1.5));
    if (Math.abs(m.away) < .01 && !want) { m.away = 0; return; }
    if (q) m.dir = [c, -s];
    if (m.dir) { D[o] += m.dir[0] * m.away; D[o + 1] += m.dir[1] * m.away; }
  }

  /** The walk begins on the road inside the gate: moves vehicles away from that place. */
  clear(lon, lat) {
    const [x, y] = this.local(lon, lat);
    for (const k of ["car", "bus"]) for (const m of this.movers[k]) {
      const D = this.sets[k].data, o = STRIDE * m.i;
      if (Math.hypot(D[o] - x, D[o + 1] - y) < 32) m.s += 75;
    }
  }

  place(dt) {
    for (const [kind, list] of Object.entries(this.movers)) {
      const D = this.sets[kind].data;
      for (const m of list) {
        if (kind !== "person" && this.walker) this.giveWay(m, D, STRIDE * m.i, kind === "bus" ? 6 : 2.3, dt);
        m.s += m.v * (m.go ?? 1) * dt;
        const { p, s, len, close } = m.t;
        let q = close ? m.s % len : m.s % (2 * len), back = false;
        if (!close && q > len) { q = 2 * len - q; back = true; }
        let a = 0, b = s.length - 1;
        while (b - a > 1) { const h = (a + b) >> 1; if (s[h] <= q) a = h; else b = h; }
        const f = (q - s[a]) / (s[b] - s[a] || 1), A = p[a], B = p[b], l = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
        let ex = (B[0] - A[0]) / l, ny = (B[1] - A[1]) / l;
        const o = STRIDE * m.i, side = m.side;
        D[o] = A[0] + (B[0] - A[0]) * f + ny * side; D[o + 1] = A[1] + (B[1] - A[1]) * f - ex * side; D[o + 2] = A[2] + (B[2] - A[2]) * f + (kind === "person" ? 0.02 : 0.03);
        if (kind === "person" && (this.driver || m.away)) this.stepAside(m, D, o, dt);
        if (back) { ex = -ex; ny = -ny; }
        const h = Math.atan2(ex, ny);
        const turn = m.h === undefined ? 0 : Math.atan2(Math.sin(h - m.h), Math.cos(h - m.h));
        m.h = m.h === undefined || !dt ? h : m.h + turn * Math.min(1, dt * 3);
        D[o + 3] = m.h; if (m.step) D[o + 5] = m.s * m.step; else if (kind === "car") D[o + 5] = m.s / .33;
      }
    }
  }

  _init(context) {
    this.context = context;
    this.sun = new Cesium.Cartesian3(0, 0, 1);
    const B = Cesium.Buffer, S = Cesium.BufferUsage.STATIC_DRAW, F = Cesium.ComponentDatatype.FLOAT;
    const texture = this.texture = new Cesium.Texture({ context, source: busAtlas(this.routes), flipY: false, sampler: new Cesium.Sampler({
      minificationFilter: Cesium.TextureMinificationFilter.LINEAR, magnificationFilter: Cesium.TextureMagnificationFilter.LINEAR, maximumAnisotropy: 8 }) });
    this.program = Cesium.ShaderProgram.fromCache({ context, vertexShaderSource: new Cesium.ShaderSource({ sources: [VS.replace("ROUTES", `${this.routes.length}.0`)] }),
      fragmentShaderSource: new Cesium.ShaderSource({ sources: [FS] }), attributeLocations: { position: 0, normal: 1, st: 2, part: 3, place: 4, look: 5, tint: 6 } });
    const renderState = Cesium.RenderState.fromCache({ depthTest: { enabled: true }, depthMask: true, cull: { enabled: false }, blending: Cesium.BlendingState.ALPHA_BLEND });
    this.commands = {};
    for (const [kind, mesh] of Object.entries({ person: personMesh(), car: carMesh(), bus: busMesh() })) {
      const set = this.sets[kind], vb = B.createVertexBuffer({ context, typedArray: mesh.vertices, usage: S });
      set.vb = B.createVertexBuffer({ context, typedArray: set.data, usage: Cesium.BufferUsage.DYNAMIC_DRAW });
      const v = (index, n, off) => ({ index, vertexBuffer: vb, componentsPerAttribute: n, componentDatatype: F, offsetInBytes: off, strideInBytes: 44 });
      const p = (index, off) => ({ index, vertexBuffer: set.vb, componentsPerAttribute: 4, componentDatatype: F, offsetInBytes: off, strideInBytes: 4 * STRIDE, instanceDivisor: 1 });
      this.commands[kind] = new Cesium.DrawCommand({
        owner: this, modelMatrix: this.M, boundingVolume: this.sphere, primitiveType: Cesium.PrimitiveType.TRIANGLES,
        vertexArray: new Cesium.VertexArray({ context, indexBuffer: B.createIndexBuffer({ context, typedArray: mesh.indices, usage: S, indexDatatype: Cesium.IndexDatatype.UNSIGNED_SHORT }),
          attributes: [v(0, 3, 0), v(1, 3, 12), v(2, 2, 24), v(3, 3, 32), p(4, 0), p(5, 16), p(6, 32)] }),
        count: mesh.indices.length, instanceCount: set.count, shaderProgram: this.program, renderState, uniformMap: { u_atlas: () => texture, u_sun: () => this.sun },
        pass: Cesium.Pass.OPAQUE, castShadows: false, receiveShadows: false, cull: true,
      });
    }
    // detailed cars near the camera: one draw call per body type, instances picked by detail()
    const sun = () => this.sun;
    const carProgram = this.carProgram = Cesium.ShaderProgram.fromCache({ context, vertexShaderSource: new Cesium.ShaderSource({ sources: [CAR_VS] }), fragmentShaderSource: new Cesium.ShaderSource({ sources: [CAR_FS] }),
      attributeLocations: { position: 0, normal: 1, part: 2, place: 3, look: 4, tint: 5 } });
    const blended = Cesium.RenderState.fromCache({ depthTest: { enabled: true }, depthMask: true, cull: { enabled: false }, blending: Cesium.BlendingState.ALPHA_BLEND });
    this.nearCars = CAR_TYPES.map((type) => {
      const mesh = carBody(type), max = this.sets.car.count, data = new Float32Array(max * STRIDE);
      const mvb = B.createVertexBuffer({ context, typedArray: mesh.vertices, usage: S }), ivb = B.createVertexBuffer({ context, typedArray: data, usage: Cesium.BufferUsage.DYNAMIC_DRAW });
      const v = (index, n, off) => ({ index, vertexBuffer: mvb, componentsPerAttribute: n, componentDatatype: F, offsetInBytes: off, strideInBytes: 40 });
      const p = (index, off) => ({ index, vertexBuffer: ivb, componentsPerAttribute: 4, componentDatatype: F, offsetInBytes: off, strideInBytes: 4 * STRIDE, instanceDivisor: 1 });
      const uniforms = Object.fromEntries(Object.entries(mesh.info).map(([k, a]) => { const q = new Cesium.Cartesian4(...a); return [k, () => q]; }));
      return { data, ivb, count: 0, command: new Cesium.DrawCommand({
        owner: this, modelMatrix: this.M, boundingVolume: this.sphere, primitiveType: Cesium.PrimitiveType.TRIANGLES,
        vertexArray: new Cesium.VertexArray({ context, indexBuffer: B.createIndexBuffer({ context, typedArray: mesh.indices, usage: S, indexDatatype: Cesium.IndexDatatype.UNSIGNED_SHORT }),
          attributes: [v(0, 3, 0), v(1, 3, 12), v(2, 4, 24), p(3, 0), p(4, 16), p(5, 32)] }),
        count: mesh.indices.length, instanceCount: 0, shaderProgram: carProgram, renderState: blended, uniformMap: { u_sun: sun, ...uniforms }, pass: Cesium.Pass.OPAQUE, castShadows: false, receiveShadows: false, cull: true }) };
    });
    this.ready = true;
  }

  /** Hands the cars near the eye to the detailed bodies and hides their simple stand-ins. */
  detail(eye) {
    const { data: D, count, vb } = this.sets.car;
    for (const n of this.nearCars) n.count = 0;
    for (let i = 0; i < count; i++) {
      const o = STRIDE * i, near = Math.hypot(D[o] - eye.x, D[o + 1] - eye.y, D[o + 2] - eye.z) < CAR_NEAR;
      D[o + 4] = near ? 0 : 1;
      if (!near) continue;
      const n = this.nearCars[[0, 1, 0, 2, 1, 0, 1, 0, 2, 0, 1][i % 11]];
      n.data.set(D.subarray(o, o + STRIDE), n.count++ * STRIDE);
    }
    vb.copyFromArrayView(D);
    if (this.crowd) {
      const { data: P, count: people, vb: pvb } = this.sets.person, cycle = this.crowd.cycle * .8;      // .8 m legs
      this.crowd.begin();
      for (let i = 0; i < people; i++) {
        const o = STRIDE * i, near = Math.hypot(P[o] - eye.x, P[o + 1] - eye.y, P[o + 2] - eye.z) < PERSON_NEAR, walking = P[o + 6] > .1;
        const drawn = near && this.crowd.add(i * 5 + (i >> 3), P, o, .985 + .05 * ((i * 37 % 19) / 19), walking ? P[o + 5] / 4.35 / cycle : P[o + 5] / 6 + this.clock / 5, walking);
        P[o + 4] = drawn ? 0 : this.scales[i];
      }
      this.crowd.end();
      pvb.copyFromArrayView(P);
    }
    for (const n of this.nearCars) if (n.count) n.ivb.copyFromArrayView(n.data.subarray(0, n.count * STRIDE));
  }

  update(frame) {
    if (!this.show || !frame.passes.render) return;
    if (!this.ready) this._init(frame.context);
    const eye = Cesium.Matrix4.multiplyByPoint(this.inv, frame.camera.positionWC, new Cesium.Cartesian3());
    let d = Infinity;
    for (const kind of ["person", "bus"]) { const D = this.sets[kind].data; for (const m of this.movers[kind]) { const o = STRIDE * m.i; d = Math.min(d, Math.hypot(D[o] - eye.x, D[o + 1] - eye.y, D[o + 2] - eye.z)); } }
    this.near = d < NEAR;
    const now = performance.now(), dt = Math.min(.1, (now - this.last) / 1000);
    if (this.moving && this.near && dt > .012) {
      this.place(dt);
      for (const k of ["person", "car", "bus"]) this.sets[k].vb.copyFromArrayView(this.sets[k].data);
      this.last = now; this.clock += dt;
    }
    if (dt > .012 && this.last === now || !this.seen || Cesium.Cartesian3.distance(this.seen, eye) > 4) { this.seen = Cesium.Cartesian3.clone(eye, this.seen); this.detail(eye); }
    Cesium.Matrix3.multiplyByVector(this.toLocal ??= Cesium.Matrix4.getMatrix3(this.inv, new Cesium.Matrix3()), frame.context.uniformState.sunDirectionWC, this.sun);
    for (const n of this.nearCars) if (n.count) { n.command.instanceCount = n.count; frame.commandList.push(n.command); }
    if (d < 130 && !this.asked && this.base) {
      this.asked = true;
      Crowd.load(`${this.base}/actors`).then((c) => { c.build(this.context, { owner: this, M: this.M, sphere: this.sphere, sun: () => this.sun }); this.crowd = c; this.seen = null; this.scene.requestRender(); }).catch((e) => console.warn("detailed people unavailable", e));
    }
    this.crowd?.draw(frame.commandList);
    if (d < 1100) frame.commandList.push(this.commands.person);            // a person is less than a pixel tall beyond that
    frame.commandList.push(this.commands.car, this.commands.bus);
  }

  isDestroyed() { return false; }
  destroy() {
    clearInterval(this.timer);
    for (const c of [...Object.values(this.commands ?? {}), ...(this.nearCars ?? []).map((n) => n.command)]) c.vertexArray.destroy();
    this.texture?.destroy(); this.program?.destroy(); this.carProgram?.destroy(); this.crowd?.destroy();
    return Cesium.destroyObject(this);
  }
}
