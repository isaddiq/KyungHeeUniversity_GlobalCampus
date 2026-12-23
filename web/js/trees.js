// Vegetation: ~14,000 trees and shrubs drawn with GPU instancing (positions: scripts/build_trees.py).
// Each kind (broadleaf, pine, cherry, shrub) has one small mesh per level of detail: a trunk plus leaf cards cut out
// of an atlas that is painted here on a canvas. Trees are grouped in ~80 m cells; a cell is culled, or drawn with the
// detail its distance needs, by one or two draw calls. Nothing is generated per tree, so building the whole wood
// takes milliseconds and about 0.3 MB of GPU memory.
import { fetchGz } from "./terrain.js";
const Cesium = window.Cesium;

export const KINDS = ["broadleaf", "pine", "cherry", "shrub"];
const CELL = 80;                                       // metres
const LOD_DISTANCE = [70, 230];                        // near | middle | far, metres from the cell
const CARDS = { broadleaf: [150, 52, 18], pine: [96, 36, 13], cherry: [380, 104, 28], shrub: [34, 14, 7] };
const CARD_SIZE = [1, 1.55, 2.4];                      // fewer cards are larger, so the crown keeps its fullness

/** Planar binary written by build_trees.py -> { count, lon, lat, height, kind }. */
export async function loadTreeData(base) {
  const meta = await (await fetch(`${base}/trees.json`)).json();
  const buf = await fetchGz(`${base}/trees.bin.gz`);
  const n = meta.count, [w, s] = meta.origin, [mx, my] = meta.metres_per_degree;
  const x = new Uint16Array(buf, 0, n), y = new Uint16Array(buf, 2 * n, n);
  const h = new Uint8Array(buf, 4 * n, n), k = new Uint8Array(buf, 5 * n, n);
  const lon = new Float64Array(n), lat = new Float64Array(n), height = new Float32Array(n);
  for (let i = 0; i < n; i++) { lon[i] = w + x[i] * meta.step_m / mx; lat[i] = s + y[i] * meta.step_m / my; height[i] = h[i] / 10; }
  return { count: n, meta, lon, lat, height, kind: k };
}

function random(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

// ------------------------------------------------------------------ atlas (2 x 2 cells: leaves, needles, blossom, bark)
const AT = 384;

function paintAtlas() {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 2 * AT;
  const g = cv.getContext("2d", { willReadFrequently: true }), rnd = random(7);
  const cell = (cx, cy, draw) => { g.save(); g.beginPath(); g.rect(cx * AT, cy * AT, AT, AT); g.clip(); g.translate((cx + .5) * AT, (cy + .5) * AT); draw(); g.restore(); };
  const inDisc = (r) => { const a = rnd() * 6.283, q = r * Math.sqrt(rnd()); return [Math.cos(a) * q, Math.sin(a) * q]; };
  // sprigs with gaps between them, so a card never reads as a round disc
  const sprigs = (n, reach, r) => Array.from({ length: n }, (_, i) => { const a = i * 2.4 + rnd(), q = i ? reach * (.45 + .55 * rnd()) : 0; return [Math.cos(a) * q, Math.sin(a) * q, r * (.65 + .5 * rnd()), a]; });
  const scaled = (draw) => () => { g.scale(AT / 256, AT / 256); draw(); };      // painted in 256 px units
  const near = ([x, y, r]) => { const [a, b] = inDisc(r); return [x + a, y + b]; };
  const rgb = (a, b, t, l = 1) => `rgb(${a.map((v, i) => Math.round((v + (b[i] - v) * t) * l)).join(",")})`;

  cell(0, 0, scaled(() => {                                    // broadleaf sprays: back leaves dark, front leaves light
    const S = sprigs(11, 82, 33);
    g.strokeStyle = "rgb(84,74,52)"; g.lineWidth = 2.5;
    for (const [x, y] of S) { g.beginPath(); g.moveTo(0, 0); g.lineTo(x, y); g.stroke(); }
    for (let i = 0; i < 400; i++) {
      const [x, y] = near(S[i % S.length]), t = i / 400;
      g.save(); g.translate(x, y); g.rotate(rnd() * 6.283);
      g.fillStyle = rgb([50, 74, 36], [132, 158, 82], 0.6 * t + 0.4 * rnd());
      g.beginPath(); g.ellipse(0, 0, 8 + 5 * rnd(), 3.6 + 2.6 * rnd(), 0, 0, 6.283); g.fill();
      g.restore();
    }
  }));
  cell(1, 0, scaled(() => {                                    // red-pine needle tufts
    g.lineCap = "round";
    for (let i = 0; i < 95; i++) {
      const [x, y] = inDisc(88), t = i / 95;
      g.strokeStyle = rgb([28, 52, 34], [92, 122, 66], 0.7 * t + 0.3 * rnd()); g.lineWidth = 2.6;
      const a0 = Math.atan2(y, x);
      for (let k = 0; k < 22; k++) {
        const a = a0 + (rnd() - .5) * 3.4, l = 17 + 15 * rnd();
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
      }
    }
  }));
  cell(0, 1, () => {                                    // Yoshino cherry: near-white flowers in clumps along dark twigs
    const K = AT / 256, twigs = [], branch = (x, y, a, l, w) => {
      const n = 5;
      for (let k = 0; k < n; k++) {
        const nx = x + Math.cos(a) * l / n, ny = y + Math.sin(a) * l / n;
        g.strokeStyle = "rgb(62,48,46)"; g.lineWidth = w * (1 - .13 * k); g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
        if (Math.hypot(nx, ny) < 106 * K) twigs.push([nx, ny]);
        x = nx; y = ny; a += (rnd() - .5) * .55;
        if (w > 2 * K && k > 0) branch(x, y, a + (k % 2 ? 1 : -1) * (.6 + .5 * rnd()), l * .42, w * .55);
      }
    };
    g.lineCap = "round";
    for (const [a, l] of [[-1.55, 104], [-.3, 92], [.75, 96], [1.9, 98], [2.95, 94]]) branch(0, 0, a, l * K, 4.4 * K);
    // each clump: shaded flowers at the back, sunlit ones in front
    const clumps = twigs.filter(() => rnd() < .80).map(([x, y]) => [x + (rnd() - .5) * 8 * K, y + (rnd() - .5) * 8 * K, (6 + 6.5 * rnd()) * K]);
    for (let layer = 0; layer < 4; layer++) for (const [cx, cy, q] of clumps) for (let i = 0; i < 3; i++) {
      const [dx, dy] = inDisc(q), x = cx + dx, y = cy + dy, r = (2.7 + 1.5 * rnd()) * K, a0 = rnd() * 6.283;
      g.fillStyle = rgb([205, 184, 192], [255, 249, 249], Math.min(1, layer * .27 + .28 * rnd()));
      for (let p = 0; p < 5; p++) {
        const a = a0 + p * 1.2566;
        g.beginPath(); g.ellipse(x + Math.cos(a) * r * .78, y + Math.sin(a) * r * .78, r * .72, r * .5, a, 0, 6.283); g.fill();
      }
      if (layer === 3) { g.fillStyle = "rgb(236,196,204)"; g.beginPath(); g.arc(x, y, r * .17, 0, 6.283); g.fill(); }
    }
  });
  cell(1, 1, () => {                                    // bark: vertical furrows (tinted per kind in the shader)
    g.fillStyle = "rgb(150,140,130)"; g.fillRect(-AT / 2, -AT / 2, AT, AT);
    for (let i = 0; i < 260; i++) {
      const x = (rnd() - .5) * AT, y = (rnd() - .5) * AT, d = rnd() < .6;
      g.strokeStyle = d ? "rgba(70,60,54,.5)" : "rgba(205,195,182,.35)"; g.lineWidth = 2 + 4 * rnd();
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - .5) * 10, y + 24 + 50 * rnd()); g.stroke();
    }
  });
  const img = g.getImageData(0, 0, cv.width, cv.height), d = img.data;
  // transparent pixels take the mean leaf colour, so mipmaps do not get dark or white fringes
  for (let cy = 0; cy < 2; cy++) for (let cx = 0; cx < 2; cx++) {
    const m = [0, 0, 0]; let n = 0;
    const each = (f) => { for (let y = cy * AT; y < (cy + 1) * AT; y++) for (let x = cx * AT; x < (cx + 1) * AT; x++) f(4 * (y * cv.width + x)); };
    each((i) => { if (d[i + 3] > 200) { for (let c = 0; c < 3; c++) m[c] += d[i + c]; n++; } });
    each((i) => { if (d[i + 3] < 200) for (let c = 0; c < 3; c++) d[i + c] = m[c] / n; });
  }
  return { width: cv.width, height: cv.height, arrayBufferView: new Uint8Array(d.buffer) };
}

// ------------------------------------------------------------------ one unit tree per kind and level of detail
// Unit space: height 1, horizontal distances in tree heights. Vertex: position 3, normal 3, uv 2, (ambient, bark) 2.
class Part {
  constructor() { this.v = []; this.i = []; }
  vertex(p, n, u, v, ao, bark) { this.v.push(...p, ...n, u, v, ao, bark); return this.v.length / 10 - 1; }
  stem(a, b, ra, rb, seg) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d) || 1;
    const w = d.map((q) => q / l), ref = Math.abs(w[2]) < .9 ? [0, 0, 1] : [1, 0, 0];
    let e = [w[1] * ref[2] - w[2] * ref[1], w[2] * ref[0] - w[0] * ref[2], w[0] * ref[1] - w[1] * ref[0]];
    const el = Math.hypot(...e); e = e.map((q) => q / el);
    const f = [w[1] * e[2] - w[2] * e[1], w[2] * e[0] - w[0] * e[2], w[0] * e[1] - w[1] * e[0]];
    const ids = [];
    for (let k = 0; k <= seg; k++) {
      const c = Math.cos(k / seg * 6.2832), s = Math.sin(k / seg * 6.2832), n = e.map((q, j) => q * c + f[j] * s);
      const u = .52 + .46 * Math.abs(2 * k / seg - 1);
      ids.push([this.vertex(a.map((q, j) => q + n[j] * ra), n, u, .52, .75, 1), this.vertex(b.map((q, j) => q + n[j] * rb), n, u, .98, .6, 1)]);
    }
    for (let k = 0; k < seg; k++) this.i.push(ids[k][0], ids[k + 1][0], ids[k + 1][1], ids[k][0], ids[k + 1][1], ids[k][1]);
  }
  /** A square leaf card centred at p, facing roughly along o; n = shading normal. */
  card(p, o, n, size, roll, cell, ao) {
    const l = Math.hypot(...o) || 1, w = o.map((q) => q / l), ref = Math.abs(w[2]) < .8 ? [0, 0, 1] : [1, 0, 0];
    let e = [ref[1] * w[2] - ref[2] * w[1], ref[2] * w[0] - ref[0] * w[2], ref[0] * w[1] - ref[1] * w[0]];
    const el = Math.hypot(...e); e = e.map((q) => q / el);
    const f = [w[1] * e[2] - w[2] * e[1], w[2] * e[0] - w[0] * e[2], w[0] * e[1] - w[1] * e[0]];
    const c = Math.cos(roll) * size / 2, s = Math.sin(roll) * size / 2, [cu, cv] = cell;
    const at = (a, b) => p.map((q, j) => q + e[j] * (a * c - b * s) + f[j] * (a * s + b * c));
    // normals fan out over the card, so it is shaded like a clump of leaves instead of a flat sheet
    const bend = (q) => { const m = n.map((c, j) => c + (q[j] - p[j]) / size * 1.1), ml = Math.hypot(...m); return m.map((c) => c / ml); };
    const ids = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) =>
      this.vertex(at(a, b), bend(at(a, b)), (cu + .5 + a * .485) / 2, (cv + .5 + b * .485) / 2, ao, 0));
    this.i.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
  }
}

/** Crown lobes [x, y, z, horizontal radius, vertical radius] and the wood that carries them. */
function skeleton(kind, part, lod, rnd) {
  const seg = [7, 4, 3][lod], lobes = [];
  if (kind === "shrub") return [[0, 0, .38, .62, .5]];
  if (kind === "pine") {                                // leaning red pine: bare stem, flat needle pads near the top
    const at = (t) => [.10 * t * t, -.05 * t * t, t * .9];
    part.stem([0, 0, -.06], at(.5), .021, .016, seg);
    if (lod < 2) part.stem(at(.5), at(1), .016, .007, seg);
    const pads = 6;
    for (let k = 0; k < pads; k++) {
      const t = .50 + .46 * k / (pads - 1), a = k * 2.4 + .3, b = at(t), reach = .19 * (1.12 - .75 * k / pads);
      const tip = [b[0] + Math.cos(a) * reach, b[1] + Math.sin(a) * reach, b[2] + .025];
      if (lod === 0) part.stem(b, tip, .007, .003, 4);
      lobes.push([...tip, .185 - .06 * k / pads, .065]);
    }
    return lobes;
  }
  if (kind === "cherry") {                              // low fork, long crooked limbs, flat tiers of blossom from ~2 m up
    const r0 = .030, fork = .19;
    part.stem([0, 0, -.06], [.015, .01, fork], r0, r0 * .82, seg);
    for (let k = 0; k < 7; k++) {
      const a = k * 6.2832 / 7 + (rnd() - .5) * .5, high = k % 3 === 2, r = (high ? .25 : .44) * (.86 + .28 * rnd());
      const at = (q, z, da = 0) => [Math.cos(a + da) * r * q, Math.sin(a + da) * r * q, z], tipz = high ? .80 : .46 + .14 * rnd();
      const m1 = at(.36, fork + (tipz - fork) * .55, .12), m2 = at(.72, fork + (tipz - fork) * .88, -.08), tip = at(1, tipz);
      if (lod < 2) {
        part.stem([.015, .01, fork], m1, r0 * .58, r0 * .42, Math.max(3, seg - 2)); part.stem(m1, m2, r0 * .42, r0 * .26, Math.max(3, seg - 3)); part.stem(m2, tip, r0 * .26, r0 * .08, 3);
        for (const q of lod ? [] : [-.5, .5]) part.stem(m2, at(.98, tipz + .07, q), r0 * .2, r0 * .06, 3);
      }
      lobes.push([...tip, .19, .085], [...m2.map((q, j) => j < 2 ? q * .92 : q + .11), .18, .085]);
    }
    lobes.push([0, 0, .86, .20, .10], [.06, -.05, .70, .24, .09]);
    return lobes;
  }
  const fork = .32, limbs = 5, reach = .25, r0 = .024;    // broadleaf: vase and dome
  part.stem([0, 0, -.06], [.01, .01, fork], r0, r0 * .8, seg);
  for (let k = 0; k < limbs; k++) {
    const a = k * 6.2832 / limbs + (rnd() - .5) * .5, r = reach * (.8 + .35 * rnd());
    const tip = [Math.cos(a) * r, Math.sin(a) * r, .60 + .12 * rnd()];
    const mid = [tip[0] * .45, tip[1] * .45, fork + (tip[2] - fork) * .62];
    if (lod < 2) { part.stem([.01, .01, fork], mid, r0 * .55, r0 * .36, Math.max(3, seg - 2)); part.stem(mid, tip, r0 * .36, r0 * .12, 3); }
    lobes.push([...tip, .20, .19]);
  }
  lobes.push([0, 0, .80, .22, .19], [.05, -.04, .56, .24, .16]);
  return lobes;
}

function unitTree(kind, lod) {
  const part = new Part(), rnd = random(31 + KINDS.indexOf(kind) * 7);
  const lobes = skeleton(kind, part, lod, rnd);
  const cell = { broadleaf: [0, 0], pine: [1, 0], cherry: [0, 1], shrub: [0, 0] }[kind];
  const size = { broadleaf: .185, pine: .165, cherry: lod ? .152 : .122, shrub: .46 }[kind] * CARD_SIZE[lod];
  const area = lobes.map(([, , , r, q]) => r * (r + q)), sum = area.reduce((a, b) => a + b, 0);
  const cz = lobes.reduce((a, l) => a + l[2], 0) / lobes.length;
  const zs = lobes.flatMap((l) => [l[2] - l[4], l[2] + l[4]]), z0 = Math.min(...zs), z1 = Math.max(...zs);
  const N = CARDS[kind][lod];
  let acc = 0, li = 0;
  for (let k = 0; k < N; k++) {
    while (li < lobes.length - 1 && k + .5 > (acc + area[li]) / sum * N) acc += area[li++];
    const [x, y, z, r, q] = lobes[li];
    const up = 1 - 2 * ((k * .6180339 + .5 * rnd() * .3) % 1), a = k * 2.399963 + rnd() * .6;     // spread over the lobe
    const uz = kind === "pine" ? Math.abs(up) * .9 : up > -.45 ? up : -up * .6, s = Math.sqrt(1 - uz * uz);
    const d = [Math.cos(a) * s, Math.sin(a) * s, uz], depth = .72 + .28 * rnd();
    const p = [x + d[0] * r * depth, y + d[1] * r * depth, z + d[2] * q * depth];
    const o = [d[0] + (rnd() - .5) * .9, d[1] + (rnd() - .5) * .9, d[2] + (kind === "pine" ? .9 : kind === "cherry" ? .55 : .25) + (rnd() - .5) * .5];
    // normals point away from the whole crown as well as from the lobe: soft, rounded light instead of flat cards
    const n = [d[0] * .55 + p[0] * 1.1, d[1] * .55 + p[1] * 1.1, d[2] * .55 + (p[2] - cz) * 1.4 + .35], nl = Math.hypot(...n);
    const ao = .56 + .44 * Math.min(1, Math.max(0, (p[2] - z0) / (z1 - z0))) - .10 * (1 - depth) / .28 * .8;
    part.card(p, o, n.map((c) => c / nl), size * (.85 + .35 * rnd()), rnd() * 6.283, cell, ao);
  }
  return { vertices: new Float32Array(part.v), indices: new Uint16Array(part.i) };
}

// ------------------------------------------------------------------ shaders
const VS = `
in vec3 position; in vec3 normal; in vec2 st; in vec2 shade;
in vec4 place;      // east, north, up (m, in the cell frame), height (m)
in vec4 look;       // rotation, width factor, tint 0-1, kind
out vec3 v_positionEC; out vec3 v_normalEC; out vec2 v_st; out vec4 v_look; out float v_ao;
void main() {
  float c = cos(look.x), s = sin(look.x);
  mat2 r = mat2(c, s, -s, c);
  vec3 p = vec3(r * position.xy * look.y, position.z) * place.w + place.xyz;
  v_positionEC = (czm_modelView * vec4(p, 1.0)).xyz;
  v_normalEC = czm_normal * vec3(r * normal.xy, normal.z);
  v_st = st; v_look = vec4(look.zw, shade.y, fract(look.x * 7.31)); v_ao = shade.x;
  gl_Position = czm_modelViewProjection * vec4(p, 1.0);
}`;

const FS = `
uniform sampler2D u_atlas;
in vec3 v_positionEC; in vec3 v_normalEC; in vec2 v_st; in vec4 v_look; in float v_ao;
void main() {
  vec2 px = v_st * 768.0;
  float mip = max(0.0, 0.5 * log2(max(dot(dFdx(px), dFdx(px)), dot(dFdy(px), dFdy(px)))));
  vec4 t = texture(u_atlas, v_st);
  if (t.a * (1.0 + 0.30 * mip) < 0.5) discard;                 // coverage-preserving cut-out: far crowns stay full
  float tint = v_look.x, kind = v_look.y;
  vec3 col = t.rgb;
  if (v_look.z > 0.5) {
    col *= kind < 0.5 ? vec3(0.78, 0.76, 0.72) : kind < 1.5 ? mix(vec3(0.62, 0.52, 0.46), vec3(0.98, 0.62, 0.42), smoothstep(0.62, 0.74, v_ao)) : vec3(0.42, 0.36, 0.35);
  } else if (kind < 0.5) {                                     // spring wood: fresh yellow-green to darker oak green
    col *= mix(vec3(0.74, 0.86, 0.70), vec3(1.14, 1.10, 0.84), tint);
  } else if (kind < 1.5) {
    col *= mix(vec3(0.80, 0.92, 0.84), vec3(1.10, 1.08, 0.86), tint);
  } else if (kind < 2.5) {
    col *= mix(vec3(0.97, 0.915, 0.935), vec3(1.03, 1.01, 1.01), tint);
  } else {
    col *= mix(vec3(0.62, 0.78, 0.52), vec3(0.92, 0.98, 0.66), tint);
  }
  vec3 n = normalize(v_normalEC);
  float d = dot(n, czm_lightDirectionEC);
  float wrap = clamp(0.42 + 0.58 * d, 0.0, 1.0);
  float through = v_look.z > 0.5 ? 0.0 : pow(clamp(dot(normalize(v_positionEC), czm_lightDirectionEC), 0.0, 1.0), 3.0) * 0.22;
  bool blossom = kind > 1.5 && kind < 2.5 && v_look.z < 0.5;      // petals are thin: the shaded side stays light
  if (blossom) { wrap = 0.52 + 0.48 * wrap; through *= 1.6; }
  float shade = blossom ? mix(v_ao, 1.0, 0.45) : v_ao;
  float bright = kind > 1.5 && kind < 2.5 && v_look.z < 0.5 ? 1.08 : 1.0;
  vec3 light = vec3(0.40, 0.43, 0.48) + vec3(0.80, 0.76, 0.68) * wrap + through;
  out_FragColor = vec4(min(col * light * shade * bright, 1.0), 1.0);
}`;

const ATTR = { position: 0, normal: 1, st: 2, shade: 3, place: 4, look: 5 };

/** A Cesium scene primitive: `show`, `showKind[k]`, `ready`, `update(frameState)`. */
export class TreeLayer {
  /** options: thin (keep 1 of n woodland trees), castShadows, detail (scales the LOD distances). */
  constructor(dem, data, clip, { thin = 1, castShadows = false, detail = 1 } = {}) {
    this.show = true; this.ready = false;
    this.showKind = [true, true, true, true];
    this.castShadows = castShadows; this.detail = detail;
    this.count = 0;
    this.trunks = new Map();                             // 2 m squares -> x, y, kind of the trees in them
    this.cells = this._cells(dem, data, clip, thin);
  }

  /** Is there a trunk within 0.4 m of this place? */
  trunkAt(lon, lat) {
    if (!this.show) return false;
    const x = lon * 88620, y = lat * 110950, i = Math.floor(x / 2), j = Math.floor(y / 2);
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) {
      const t = this.trunks.get((i + a) * 1e8 + j + b);
      if (t) for (let k = 0; k < t.length; k += 3) if (this.showKind[t[k + 2]] && Math.hypot(t[k] - x, t[k + 1] - y) < .4) return true;
    }
    return false;
  }

  _cells(dem, T, clip, thin) {
    const mx = 88620, my = 110950, map = new Map();
    for (let i = 0; i < T.count; i++) {
      const planted = T.kind[i] >= 2;
      if (thin > 1 && !planted && i % thin) continue;
      if (clip && !clip(T.lon[i], T.lat[i])) continue;
      const key = `${Math.floor(T.lon[i] * mx / CELL)},${Math.floor(T.lat[i] * my / CELL)}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(i);
      if (KINDS[T.kind[i]] !== "shrub") {
        const x = T.lon[i] * mx, y = T.lat[i] * my, q = Math.floor(x / 2) * 1e8 + Math.floor(y / 2);
        if (!this.trunks.has(q)) this.trunks.set(q, []);
        this.trunks.get(q).push(x, y, T.kind[i]);
      }
    }
    return [...map.values()].map((ids) => {
      ids.sort((a, b) => T.kind[a] - T.kind[b] || a - b);
      const lon0 = T.lon[ids[0]], lat0 = T.lat[ids[0]], h0 = dem.heightEllipsoid(lon0, lat0);
      const origin = Cesium.Cartesian3.fromDegrees(lon0, lat0, h0);
      const inst = new Float32Array(ids.length * 8), ranges = [];
      const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
      ids.forEach((i, k) => {
        const rnd = random(i * 7919 + 13); rnd();
        const H = T.height[i], p = [(T.lon[i] - lon0) * mx, (T.lat[i] - lat0) * my, dem.heightEllipsoid(T.lon[i], T.lat[i]) - h0];
        const grown = thin > 1 && T.kind[i] < 2 ? 1.18 : 1;
        inst.set([...p, H, rnd() * 6.283, (.88 + .28 * rnd()) * grown, rnd(), T.kind[i]], 8 * k);
        for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[a] - (a < 2 ? H * .6 : 1)); hi[a] = Math.max(hi[a], p[a] + (a < 2 ? H * .6 : H)); }
        const last = ranges.at(-1);
        if (last?.kind === T.kind[i]) last.count++; else ranges.push({ kind: T.kind[i], first: k, count: 1, commands: [] });
      });
      this.count += ids.length;
      const M = Cesium.Transforms.eastNorthUpToFixedFrame(origin);
      const mid = Cesium.Matrix4.multiplyByPoint(M, new Cesium.Cartesian3((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2), new Cesium.Cartesian3());
      return { M, inst, ranges, sphere: new Cesium.BoundingSphere(mid, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2) };
    });
  }

  _init(context) {
    const B = Cesium.Buffer, U = Cesium.BufferUsage.STATIC_DRAW;
    this.meshes = KINDS.map((k) => [0, 1, 2].map((lod) => {
      const m = unitTree(k, lod);
      return { vb: B.createVertexBuffer({ context, typedArray: m.vertices, usage: U }), count: m.indices.length,
        ib: B.createIndexBuffer({ context, typedArray: m.indices, usage: U, indexDatatype: Cesium.IndexDatatype.UNSIGNED_SHORT }) };
    }));
    for (const m of this.meshes.flat()) { m.vb.vertexArrayDestroyable = false; m.ib.vertexArrayDestroyable = false; }
    for (const c of this.cells) { c.vb = B.createVertexBuffer({ context, typedArray: c.inst, usage: U }); c.vb.vertexArrayDestroyable = false; c.inst = null; }
    this.texture = new Cesium.Texture({ context, source: paintAtlas(), flipY: false,
      sampler: new Cesium.Sampler({ wrapS: Cesium.TextureWrap.CLAMP_TO_EDGE, wrapT: Cesium.TextureWrap.CLAMP_TO_EDGE,
        minificationFilter: Cesium.TextureMinificationFilter.LINEAR_MIPMAP_LINEAR, magnificationFilter: Cesium.TextureMagnificationFilter.LINEAR, maximumAnisotropy: 4 }) });
    this.texture.generateMipmap(Cesium.MipmapHint.NICEST);
    this.program = Cesium.ShaderProgram.fromCache({ context, vertexShaderSource: new Cesium.ShaderSource({ sources: [VS] }),
      fragmentShaderSource: new Cesium.ShaderSource({ sources: [FS] }), attributeLocations: ATTR });
    this.renderState = Cesium.RenderState.fromCache({ depthTest: { enabled: true }, depthMask: true, cull: { enabled: false } });
    this.uniforms = { u_atlas: () => this.texture };
    this.context = context;
    this.ready = true;
  }

  _command(cell, range, lod) {
    if (range.commands[lod]) return range.commands[lod];
    const F = Cesium.ComponentDatatype.FLOAT, m = this.meshes[range.kind][lod], S = 40;
    const v = (index, n, off) => ({ index, vertexBuffer: m.vb, componentsPerAttribute: n, componentDatatype: F, offsetInBytes: off, strideInBytes: S });
    const p = (index, off) => ({ index, vertexBuffer: cell.vb, componentsPerAttribute: 4, componentDatatype: F, offsetInBytes: range.first * 32 + off, strideInBytes: 32, instanceDivisor: 1 });
    return range.commands[lod] = new Cesium.DrawCommand({
      owner: this, modelMatrix: cell.M, boundingVolume: cell.sphere, primitiveType: Cesium.PrimitiveType.TRIANGLES,
      vertexArray: new Cesium.VertexArray({ context: this.context, indexBuffer: m.ib,
        attributes: [v(0, 3, 0), v(1, 3, 12), v(2, 2, 24), v(3, 2, 32), p(4, 0), p(5, 16)] }),
      count: m.count, instanceCount: range.count, shaderProgram: this.program, renderState: this.renderState, uniformMap: this.uniforms,
      pass: Cesium.Pass.OPAQUE, castShadows: this.castShadows, receiveShadows: false, cull: true,
    });
  }

  update(frame) {
    if (!this.show || !frame.passes.render) return;       // not pickable: clicks go through to buildings and ground
    if (!this.ready) this._init(frame.context);
    const eye = frame.camera.positionWC;
    // nearest first: what stands behind a crown is then rejected before its pixels are worked out
    for (const c of this.cells) c.away = Cesium.Cartesian3.distance(eye, c.sphere.center) - c.sphere.radius;
    this.cells.sort((a, b) => a.away - b.away);
    for (const c of this.cells) {
      const d = c.away;
      const lod = d < LOD_DISTANCE[0] * this.detail ? 0 : d < LOD_DISTANCE[1] * this.detail ? 1 : 2;
      for (const r of c.ranges) if (this.showKind[r.kind]) frame.commandList.push(this._command(c, r, lod));
    }
  }

  isDestroyed() { return false; }
  destroy() {
    for (const c of this.cells) for (const r of c.ranges) for (const q of r.commands) q?.vertexArray.destroy();
    for (const m of this.meshes?.flat() ?? []) { m.vb.destroy(); m.ib.destroy(); }
    for (const c of this.cells) c.vb?.destroy();
    this.texture?.destroy(); this.program?.destroy();
    return Cesium.destroyObject(this);
  }
}

/** The far-detail unit trees with plain colours, for the GLB export (one shared mesh per kind). */
export function exportTreeMeshes() {
  const leaf = [[118, 140, 66], [52, 84, 48], [250, 238, 240], [92, 118, 54]], bark = [[104, 96, 88], [150, 98, 68], [78, 64, 60], [90, 80, 70]];
  return KINDS.map((k, ki) => {
    const m = unitTree(k, 1), n = m.vertices.length / 10;
    const positions = new Float32Array(3 * n), normals = new Float32Array(3 * n), srgb = new Uint8Array(3 * n);
    for (let i = 0; i < n; i++) {
      const v = m.vertices.subarray(10 * i, 10 * i + 10);
      positions.set([v[0], v[2], -v[1]], 3 * i); normals.set([v[3], v[5], -v[4]], 3 * i);
      srgb.set((v[9] > .5 ? bark : leaf)[ki].map((c) => c * v[8]), 3 * i);
    }
    return { kind: k, positions, normals, srgb, indices: m.indices };
  });
}
