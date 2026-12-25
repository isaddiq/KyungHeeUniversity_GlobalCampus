// Cars seen from nearby: three generic bodies (sedan, SUV, compact) lofted from side, belt and plan curves; no real make.
// Windows, lights, grille, plates, door gaps and wheel arches are drawn by the shader. Axes: x right, y forward, z up, metres.

const smooth = (pts) => {                                   // monotone cubic through [y, value] points
  const n = pts.length, m = [], d = [];
  for (let k = 0; k < n - 1; k++) d.push((pts[k + 1][1] - pts[k][1]) / (pts[k + 1][0] - pts[k][0]));
  for (let k = 0; k < n; k++) m.push(k === 0 ? d[0] : k === n - 1 ? d[n - 2] : d[k - 1] * d[k] <= 0 ? 0 : 2 * d[k - 1] * d[k] / (d[k - 1] + d[k]));
  return (y) => {
    let k = 0; while (k < n - 2 && y > pts[k + 1][0]) k++;
    const h = pts[k + 1][0] - pts[k][0], t = Math.min(1, Math.max(0, (y - pts[k][0]) / h)), t2 = t * t, t3 = t2 * t;
    return pts[k][1] * (2 * t3 - 3 * t2 + 1) + m[k] * h * (t3 - 2 * t2 + t) + pts[k + 1][1] * (3 * t2 - 2 * t3) + m[k + 1] * h * (t3 - t2);
  };
};

// top = outline over the middle, belt = lower edge of the windows, plan = half width; glass = [rear window, windscreen] y ranges
const BODIES = {
  sedan: { w: .91, wheel: .325, axles: [-1.38, 1.40], pillar: -.22, doors: [.98, -.20, -1.06], rail: .60, dy: 0,
    top: [[-2.34, .60], [-2.31, .86], [-2.22, 1.02], [-2.0, 1.075], [-1.72, 1.09], [-1.58, 1.10], [-.92, 1.385], [-.45, 1.45], [.02, 1.45], [.42, 1.385], [1.20, 1.03], [1.32, .995], [1.85, .90], [2.12, .80], [2.27, .68], [2.33, .56]],
    belt: [[-2.34, .56], [-2.28, .84], [-2.0, .985], [-1.2, 1.00], [0, .955], [1.15, .925], [1.8, .82], [2.15, .70], [2.33, .52]], glass: [[-1.55, -.90], [.44, 1.19]], side: [-1.28, 1.02],
    lamp: [.60, .73], rear: [.80, .95] },
  suv: { w: .93, wheel: .36, axles: [-1.33, 1.36], pillar: -.20, doors: [.96, -.18, -1.04], rail: .66, dy: 0,
    top: [[-2.24, .62], [-2.21, 1.00], [-2.13, 1.16], [-1.86, 1.52], [-1.62, 1.63], [-1.0, 1.68], [-.1, 1.69], [.30, 1.62], [1.05, 1.20], [1.20, 1.14], [1.80, 1.06], [2.08, .97], [2.22, .80], [2.27, .62]],
    belt: [[-2.24, .60], [-2.18, 1.06], [-1.9, 1.16], [-1.0, 1.10], [0, 1.06], [1.05, 1.03], [1.75, .95], [2.10, .84], [2.27, .58]], glass: [[-2.10, -1.70], [.34, 1.06]], side: [-1.78, .90],
    lamp: [.74, .86], rear: [.92, 1.08] },
  compact: { w: .81, wheel: .295, axles: [-1.16, 1.18], pillar: -.16, doors: [.84, -.14, -.92], rail: .58, dy: 0,
    top: [[-1.80, .56], [-1.78, .95], [-1.72, 1.12], [-1.50, 1.42], [-1.28, 1.51], [-.6, 1.56], [.1, 1.555], [.42, 1.49], [1.08, 1.06], [1.18, 1.02], [1.52, .93], [1.70, .80], [1.79, .62], [1.82, .54]],
    belt: [[-1.80, .54], [-1.74, 1.00], [-1.4, 1.06], [0, .98], [1.02, .94], [1.45, .83], [1.68, .72], [1.82, .50]], glass: [[-1.71, -1.36], [.44, 1.08]], side: [-1.40, .92],
    lamp: [.66, .82], rear: [.84, 1.04] },
};
export const CAR_TYPES = Object.keys(BODIES);
const BODY = 0, TYRE = 1, SHADE = 2, MIRROR = 3;

/** { vertices (position 3, normal 3, part, across, above belt, below top), indices, uniforms } */
export function carBody(type) {
  const B = BODIES[type], V = [], I = [], top = smooth(B.top), belt = smooth(B.belt), y0 = B.top[0][0], y1 = B.top.at(-1)[0];
  const plan = smooth([[y0, .80], [y0 + .10, .895], [y0 + .45, .965], [y0 + 1.1, 1], [y1 - 1.2, 1], [y1 - .55, .965], [y1 - .18, .87], [y1 - .05, .76], [y1, .66]]);
  const under = smooth([[y0, .34], [y0 + .12, .25], [y0 + .6, .20], [y1 - .6, .19], [y1 - .1, .22], [y1, .32]]);
  const stations = [];
  for (let k = 0; k <= 46; k++) { const t = k / 46, e = t - Math.sin(2 * Math.PI * t) / (2 * Math.PI) * .62; stations.push(y0 + (y1 - y0) * e); }      // denser at both ends
  const RING = 15, ring = (y) => {
    const T = top(y), b = Math.min(belt(y), T - .015), w = B.w * plan(y), u = under(y), cabin = Math.min(1, Math.max(0, (T - b - .06) / .22)), rail = w * (.86 * (1 - cabin) + B.rail / B.w * cabin);
    const h = b - u, P = [[0, u], [w * .78, u - .005], [w * .93, u + .05], [w * .985, u + .16 * h + .04], [w, u + h * .48], [w * .992, u + h * .74], [w * .968, b - .035], [w * .945, b]];
    for (const s of [.25, .5, .78]) P.push([w * .935 + (rail - w * .935) * Math.pow(s, .92), b + (T - .055 * cabin - .02 - b) * (s + .10 * s * (1 - s))]);
    P.push([rail - .015 - .02 * cabin, T - .042 * cabin - .016], [rail * .82, T - .016 * cabin - .008], [rail * .42, T - .003], [0, T]);
    return { P, T, b };
  };
  const sections = stations.map((y) => ({ y, ...ring(y) }));
  const id = (k, j, q) => k * 2 * RING + (q > 0 ? 0 : RING) + j;
  for (const s of sections) for (const q of [1, -1]) s.P.forEach(([x, z], j) => V.push(x * q, s.y, z, 0, 0, 0, BODY, j, z - s.b, s.T - z));
  const tri = (a, b, c) => I.push(a, b, c);
  for (let k = 1; k < sections.length; k++) for (let j = 1; j < RING; j++) {
    const [a, b, c, d] = [id(k - 1, j - 1, 1), id(k, j - 1, 1), id(k, j, 1), id(k - 1, j, 1)]; tri(a, b, c); tri(a, c, d);
    const [e, f, g, h] = [id(k - 1, j - 1, -1), id(k, j - 1, -1), id(k, j, -1), id(k - 1, j, -1)]; tri(e, g, f); tri(e, h, g);
  }
  for (const [k, dir] of [[0, -1], [sections.length - 1, 1]]) {              // both ends: a slightly domed cap
    const s = sections[k], c = V.length / 10; V.push(0, s.y + dir * .035, (s.T + under(s.y)) / 2, 0, 0, 0, BODY, 4, -.2, .2);
    for (let j = 1; j < RING; j++) { if (dir > 0) { tri(id(k, j - 1, 1), c, id(k, j, 1)); tri(id(k, j, -1), c, id(k, j - 1, -1)); } else { tri(id(k, j, 1), c, id(k, j - 1, 1)); tri(id(k, j - 1, -1), c, id(k, j, -1)); } }
  }
  // smooth normals of the loft
  const n = V.length / 10;
  for (let k = 0; k < I.length; k += 3) {
    const [a, b, c] = [I[k] * 10, I[k + 1] * 10, I[k + 2] * 10], u = [0, 1, 2].map((q) => V[b + q] - V[a + q]), v = [0, 1, 2].map((q) => V[c + q] - V[a + q]);
    const m = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const p of [a, b, c]) for (let q = 0; q < 3; q++) V[p + 3 + q] += m[q];
  }
  for (let k = 0; k < n; k++) {
    if (Math.abs(V[10 * k]) < 1e-6) V[10 * k + 3] = 0;                        // the two halves meet without a seam
    const l = Math.hypot(V[10 * k + 3], V[10 * k + 4], V[10 * k + 5]) || 1; for (let q = 3; q < 6; q++) V[10 * k + q] /= l;
  }
  // door mirrors
  const my = B.side[1] - .10, mz = belt(my) + .075;
  for (const q of [1, -1]) {
    const c = V.length / 10, seg = 8;
    for (let a = 0; a <= 4; a++) for (let b = 0; b < seg; b++) {
      const el = -Math.PI / 2 + Math.PI * a / 4, az = b / seg * 2 * Math.PI, d = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
      V.push(q * (B.w * 1.06 + .085 * d[0]), my + .055 * d[1], mz + .07 * d[2], ...d, MIRROR, 0, 0, 0);
      if (a) { const o = c + (a - 1) * seg + b, r = c + (a - 1) * seg + (b + 1) % seg; I.push(o, r, r + seg, o, r + seg, o + seg); }
    }
  }
  // wheels: tyre with rounded shoulder and a dished rim (spokes: shader)
  const R = B.wheel, SEG = 22;
  for (const q of [1, -1]) for (const cy of B.axles) {
    const out = B.w * .985, prof = [[-.21, R * .80, -1, 0], [-.21, R * .95, -.5, .8], [-.17, R, 0, 1], [-.03, R, 0, 1], [-.004, R * .95, .6, .8], [0, R * .72, 1, 0], [-.012, R * .69, 1, 0], [-.035, R * .30, 1, .15], [-.030, .001, 1, 0]], c = V.length / 10;
    prof.forEach(([dx, r, nx, nr]) => { for (let k = 0; k < SEG; k++) { const a = k / SEG * 2 * Math.PI, l = Math.hypot(nx, nr); V.push(q * (out + dx), cy + Math.cos(a) * r, R + Math.sin(a) * r, q * nx / l, Math.cos(a) * nr / l, Math.sin(a) * nr / l, TYRE, cy, R, r / R); } });
    for (let j = 1; j < prof.length; j++) for (let k = 0; k < SEG; k++) { const a = c + (j - 1) * SEG + k, b = c + (j - 1) * SEG + (k + 1) % SEG; I.push(a, b, b + SEG, a, b + SEG, a + SEG); }
  }
  const c = V.length / 10, sx = B.w + .32;
  const shade = [];                                                             // soft shadow on the road, drawn first
  for (const [x, y] of [[-sx, y0 - .32], [sx, y0 - .32], [sx, y1 + .32], [-sx, y1 + .32]]) V.push(x, y, .035, 0, 0, 1, SHADE, 0, 0, 0);
  shade.push(c, c + 1, c + 2, c, c + 2, c + 3);
  return { vertices: new Float32Array(V), indices: new Uint16Array([...shade, ...I]), info: { u_a: [y0, y1, B.w, B.wheel], u_b: [...B.axles, B.pillar, B.rail], u_c: [...B.glass[0], ...B.glass[1]], u_d: [...B.side, ...B.lamp], u_e: [...B.rear, ...B.doors.slice(0, 2)], u_f: [B.doors[2], type === "suv" ? 1 : 0, 0, 0] } };
}

/** GLSL: what polished surfaces mirror. Needs `uniform vec3 u_sun`. */
export const AROUND = `float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
vec3 around(vec3 d) {                                          // what the paint mirrors: road, trees, pale horizon, sky with clouds
  float a = atan(d.x, d.y), tree = .10 + .10 * noise(vec2(a * 7., 1.)) + .05 * noise(vec2(a * 23., 4.));
  vec3 sky = mix(vec3(.86, .91, .96), vec3(.30, .50, .80), smoothstep(.02, .75, d.z));
  sky = mix(sky, vec3(1.), smoothstep(.52, .78, noise(d.xy / (d.z + .35) * 1.7 + 3.)) * .65);
  vec3 c = mix(mix(vec3(.16, .20, .11), vec3(.40, .36, .33), noise(vec2(a * 11., 9.))), sky, smoothstep(tree - .02, tree + .03, d.z));
  return mix(c, vec3(.24, .235, .23), smoothstep(.015, -.03, d.z)) + vec3(1., .95, .85) * pow(max(dot(d, u_sun), 0.), 700.) * 9.;
}
`;

export const CAR_VS = `
in vec3 position; in vec3 normal; in vec4 part;                // part, across (0 sill - 14 middle of the roof), above belt, below top
in vec4 place; in vec4 look; in vec4 tint;
out vec3 v_p; out vec3 v_n; out vec3 v_eye; out vec4 v_part; flat out vec3 v_paint; flat out vec2 v_seed; out vec3 v_w;
vec3 unpack(float c) { return vec3(floor(c / 65536.0), mod(floor(c / 256.0), 256.0), mod(c, 256.0)) / 255.0; }
void main() {
  vec3 p = position, n = normal;
  if (part.x == 1.0) {                                         // wheels turn
    float a = -look.y, c = cos(a), s = sin(a); vec2 q = p.yz - part.yz; p.yz = part.yz + vec2(q.x * c - q.y * s, q.x * s + q.y * c); n.yz = vec2(n.y * c - n.z * s, n.y * s + n.z * c);
  }
  if (tint.y != 0. && part.x == 1.0 && part.y > 0.) {          // front wheels of the driven car steer
    float c = cos(tint.y), s = sin(tint.y), x0 = sign(p.x) * .82; mat2 t = mat2(c, -s, s, c); p.xy = vec2(x0, part.y) + t * (p.xy - vec2(x0, part.y)); n.xy = t * n.xy;
  }
  if (part.x != 2.0 && look.w != 0.) { float c = cos(look.w), s = sin(look.w); p.xz = vec2(p.x * c + p.z * s, p.z * c - p.x * s); n.xz = vec2(n.x * c + n.z * s, n.z * c - n.x * s); }
  if (look.z != 0.) { float c = cos(look.z), s = sin(look.z); p.yz = vec2(p.y * c - p.z * s, p.y * s + p.z * c); n.yz = vec2(n.y * c - n.z * s, n.y * s + n.z * c); }
  float c = cos(place.w), s = sin(place.w);
  mat2 r = mat2(c, -s, s, c);
  vec3 w = vec3(r * p.xy, p.z) + place.xyz;
  v_p = position; v_n = vec3(r * n.xy, n.z); v_w = w; v_part = part; v_paint = unpack(tint.x); v_seed = vec2(tint.x, place.x);
  v_eye = (czm_inverseModelView * vec4(0., 0., 0., 1.)).xyz - w;
  gl_Position = czm_modelViewProjection * vec4(w, 1.0);
}`;

export const CAR_FS = `
uniform vec3 u_sun; uniform vec4 u_a; uniform vec4 u_b; uniform vec4 u_c; uniform vec4 u_d; uniform vec4 u_e; uniform vec4 u_f;
in vec3 v_p; in vec3 v_n; in vec3 v_eye; in vec4 v_part; flat in vec3 v_paint; flat in vec2 v_seed; in vec3 v_w;
${AROUND}float box(vec2 p, vec2 c, vec2 h) { vec2 q = abs(p - c) - h; return max(q.x, q.y); }
void main() {
  if (abs(v_part.x - 2.) < .5) { vec2 q = vec2(v_p.x / (u_a.z + .32), (v_p.y - (u_a.x + u_a.y) * .5) / ((u_a.y - u_a.x) * .5 + .32)); q *= q; q *= q; out_FragColor = vec4(vec3(0.02), .74 * smoothstep(1.02, .35, q.x + q.y)); return; }
  vec3 n = normalize(v_n), e = normalize(v_eye), p = v_p;
  bool back = dot(n, e) < 0. && abs(v_part.x - 0.) < .5 && !gl_FrontFacing;
  float ax = abs(p.x), aa = length(vec2(fwidth(p.y), fwidth(p.z))) + .0005;
  float sun = max(dot(n, u_sun), 0.), amb = .52 + .20 * n.z, fres = pow(1. - max(dot(n, e), 0.), 5.);
  vec3 r = reflect(-e, n), col; float gloss = 0., mirror = 0.;
  if (abs(v_part.x - 1.) < .5) {
    vec2 q = vec2(p.y, p.z) - v_part.yz; float rad = v_part.w, a = atan(q.y, q.x);
    col = vec3(.030);
    if (rad < .725) { float sp = abs(fract(a / 6.28318 * 5. + .5) - .5) * 2.; float open = smoothstep(.36, .44, sp + rad * .10) * smoothstep(.20, .26, rad) * smoothstep(.70, .67, rad);
      col = mix(vec3(.60, .61, .63), vec3(.035), open); mirror = .18 * (1. - open); if (rad < .10) col = vec3(.20); }
    out_FragColor = vec4(min(col * (amb + .75 * sun) + around(r) * mirror, 1.), 1.); return;
  }
  bool side = v_part.y < 11.2; float under = step(v_part.y, 2.2);
  if (abs(v_part.x - 0.) < .5) {
    for (int k = 0; k < 2; k++) if (ax > u_a.z * .60 && length(p.yz - vec2(k == 0 ? u_b.x : u_b.y, u_a.w)) < u_a.w + .055) discard;
    if (back) { out_FragColor = vec4(vec3(.015), 1.); return; }
  }
  // paint
  col = v_paint; gloss = 1.; mirror = .045 + .55 * fres; float dark = 0.;
  float spark = hash(floor(p.yz * 900.) + floor(p.x * 900.)); float metal = step(.05, max(max(v_paint.r, v_paint.g), v_paint.b) - 0.) ;
  col *= 1. + (spark - .5) * .10 * smoothstep(.004, .001, aa) * metal;
  float glass = 0., trim = 0., line = 0.;
  if (abs(v_part.x - 0.) < .5) {
    if (side && v_part.y > 6.9) {                               // side windows between belt and roof rail
      float in_ = min(min(v_part.z - .022, v_part.w - .085), min(p.y - u_d.x, u_d.y - p.y));
      glass = smoothstep(-aa, aa, in_);
      trim = smoothstep(-.030 - aa, -.030 + aa, in_) - glass;                                                    // black seal round the windows
      trim = max(trim, glass * smoothstep(.038 + aa, .038 - aa, abs(p.y - u_b.z)));                              // middle pillar
      trim = max(trim, glass * smoothstep(.012 + aa, .012 - aa, abs(p.y - u_d.x - .27)));
    }
    if (v_part.y > 9.3) {                                        // windscreen and rear window
      float w = min(min(p.y - u_c.z, u_c.w - p.y), u_b.w + .10 * smoothstep(u_c.z, u_c.w, p.y) - ax + .02), z = min(min(p.y - u_c.x, u_c.y - p.y), u_b.w + .02 - ax);
      float g = max(smoothstep(.02 - aa, .02 + aa, w), smoothstep(.03 - aa, .03 + aa, z));
      trim = max(trim, max(smoothstep(-.02, -.01, w), smoothstep(-.015, -.005, z)) - g); glass = max(glass, g);
      trim = max(trim, smoothstep(.018, .008, abs(p.y - u_c.w + .02)) * step(ax, u_b.w));                         // wipers' tray
    }
    if (side && v_part.y > 1.9 && v_part.y < 7.05) {              // door gaps, handles, sill
      float g = min(min(abs(p.y - u_e.z - .05 * (p.z - .7)), abs(p.y - u_e.w)), abs(p.y - u_f.x - .55 * max(0., .78 - p.z) * max(0., .78 - p.z)));
      line = smoothstep(.0055 + aa, .002, g) * step(.27, p.z) * step(v_part.z, -.005) * step(p.y, u_e.z + .2);
      for (int k = 0; k < 2; k++) { float hy = (k == 0 ? u_e.w : u_f.x) + .15, hd = box(vec2(p.y, v_part.z), vec2(hy, -.115), vec2(.085, .012)); line = max(line, .5 * smoothstep(aa, 0., hd) * step(v_part.z, -.105)); col *= 1. + .25 * smoothstep(aa, 0., hd); }
      trim = max(trim, smoothstep(.275 + .06 * u_f.y, .265 + .06 * u_f.y, p.z));
      if (u_f.y > .5) for (int k = 0; k < 2; k++) trim = max(trim, smoothstep(u_a.w + .115, u_a.w + .105, length(p.yz - vec2(k == 0 ? u_b.x : u_b.y, u_a.w))));
    }
    if (!side && p.y > u_c.w) line = smoothstep(.006 + aa, .002, abs(ax - .735 * u_a.z / .91 + .10 * (p.y - u_c.w))) * step(p.y, u_a.y - .28);      // bonnet gap
    float front = smoothstep(u_a.y - .50, u_a.y - .42, p.y), rear = smoothstep(u_a.x + .30, u_a.x + .24, p.y);
    if (front > 0.) {
      float inner = .40 + .10 * (u_a.y - p.y), slope = .10 * (ax - .6);
      float l = min(min(p.z - u_d.z - slope, u_d.w + slope - p.z), min(ax - inner, .92 * u_a.z - ax)); float on = smoothstep(-aa, aa, l) * front;
      float bulb = max(smoothstep(.055, .03, length(vec2(ax - inner - .13, p.z - (u_d.z + u_d.w) * .5 - slope))), smoothstep(.055, .03, length(vec2(ax - inner - .27, p.z - (u_d.z + u_d.w) * .5 - slope))));
      col = mix(col, mix(vec3(.10, .11, .12), vec3(1., .99, .94), max(bulb, smoothstep(.018, .006, abs(l - .012)) * .8)), on); mirror = mix(mirror, .10 + .6 * fres, on); trim *= 1. - on;
      if (p.y > u_a.y - .24) {
        float g = min(min(p.z - u_d.z + .17, u_d.w - .015 - p.z), .36 + .25 * (p.z - u_d.z) - ax), gr = smoothstep(-aa, aa, g);
        col = mix(col, vec3(.035) + vec3(.38) * smoothstep(.35, .15, abs(fract(p.z * 26.) - .5)) * smoothstep(.02, .006, aa), gr); mirror = mix(mirror, .05, gr); trim *= 1. - gr;
        float low = smoothstep(-aa, aa, min(min(p.z - .27, .385 - p.z), .60 * u_a.z / .91 - ax)); col = mix(col, vec3(.03), low); mirror = mix(mirror, .02, low);
      }
    }
    if (rear > 0.) {
      float l = min(min(p.z - u_e.x, u_e.y - p.z), min(ax - .34, .97 * u_a.z - ax)), on = smoothstep(-aa, aa, l) * rear;
      col = mix(col, mix(vec3(.42, .015, .02), vec3(.95, .10, .08), smoothstep(.030, .012, abs(l - .03))), on); mirror = mix(mirror, .10 + .6 * fres, on); trim *= 1. - on;
      line = max(line, smoothstep(.007 + aa, .002, abs(ax - .60)) * step(u_e.x - .22, p.z) * (1. - on)); 
      float low = smoothstep(.40 + aa, .40 - aa, p.z); col = mix(col, vec3(.045), low); mirror = mix(mirror, .03, low);
    }
    float py = p.y > 0. ? u_d.z - .175 : u_e.x - .17; float pl = box(vec2(ax, p.z), vec2(0., py), vec2(.26, .056));            // number plate, white with dark figures
    if (min(u_a.y - p.y, p.y - u_a.x) < .20 && pl < 0.) { vec2 q = vec2((p.x * sign(p.y) + .26) / .52 * 8., (p.z - py + .056) / .112); float id = floor(q.x);
      float ink = step(.22, q.y) * step(q.y, .80) * step(.16, fract(q.x)) * step(fract(q.x), .84) * step(.42, hash(vec2(id * 3. + floor(fract(q.x) * 3.2), floor(q.y * 5.) + v_seed.y))) * step(id, 7.) * step(.5, abs(id - 3.) + step(id, 2.) * .0 + .4);
      col = mix(vec3(.93), vec3(.06), ink * smoothstep(.012, .004, aa)); mirror = .02; trim = 0.; line = 0.; }
    if (under > 0.) { trim = 1.; }
  }
  col = mix(col, vec3(.022), clamp(trim, 0., 1.)); mirror = mix(mirror, .03 + .2 * fres, clamp(trim, 0., 1.));
  col *= 1. - .85 * line;
  if (glass > 0.) { float g = glass * (1. - clamp(trim, 0., 1.)); vec3 inside = vec3(.025, .032, .036) + vec3(.05) * smoothstep(.0, .3, v_part.z) * noise(vec2(p.y * 5., p.z * 4.)); col = mix(col, inside, g); mirror = mix(mirror, .16 + .80 * fres, g); }
  float ao = mix(.45, 1., smoothstep(.16, .62, p.z));                                                                          // darker towards the road
  vec3 c = col * (vec3(.93, .97, 1.04) * amb * ao + vec3(1., .96, .88) * .66 * sun) + around(r) * mirror * mix(.5, 1., ao);
  c += vec3(1., .96, .88) * pow(max(dot(r, u_sun), 0.), 60.) * .28 * gloss * (1. - trim);
  out_FragColor = vec4(min(c, 1.), 1.);
}`;
