// Moving water: rippling pool surfaces and fountain jets (forms and heights from the campus photographs).
// Two draw calls. Drops fly on the GPU, so a frame costs nothing on the CPU, and frames are only asked for while a
// fountain is close to the camera.
import { NOZZLE_RING } from "./ground_objects.js";

const Cesium = window.Cesium;
const G = 9.81, NEAR = 170, FAR = 900, FRAME_MS = 33;

const SURFACE_VS = `
in vec3 position; in vec4 pool;                    // pool: centre x, y, radius of the splash ring, kind (0 pool, 1 pond)
out vec2 v_xy; out vec3 v_ec; flat out vec4 v_pool;
void main() { v_xy = position.xy; v_pool = pool; v_ec = (czm_modelView * vec4(position, 1.0)).xyz; gl_Position = czm_modelViewProjection * vec4(position, 1.0); }`;
const SURFACE_FS = `
uniform float u_t;
in vec2 v_xy; in vec3 v_ec; flat in vec4 v_pool;
float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y); }
float waves(vec2 p) {
  float r = length(p - v_pool.xy), calm = v_pool.w > 0.5 ? 0.45 : 1.0;
  float ring = sin(r * 7.0 - u_t * 6.0) * exp(-abs(r - v_pool.z) * 0.35) * 0.5;
  return calm * (noise(p * 1.7 + u_t * vec2(0.55, 0.35)) + 0.6 * noise(p * 3.9 - u_t * vec2(0.5, 0.8)) + 0.3 * noise(p * 8.0 + u_t * 1.3) + ring);
}
void main() {
  float e = 0.06, dist = length(v_ec), flatten = 1.0 / (1.0 + dist * 0.012);
  float h = waves(v_xy);
  vec3 n = normalize(vec3((h - waves(v_xy + vec2(e, 0.0))) * 1.5 * flatten, (h - waves(v_xy + vec2(0.0, e))) * 1.5 * flatten, 1.0));
  vec3 nec = normalize(czm_normal * n), v = -v_ec / dist;
  float fresnel = 0.04 + 0.96 * pow(1.0 - clamp(dot(nec, v), 0.0, 1.0), 5.0);
  vec2 q = v_xy + n.xy * 0.45;                                     // tiles seen through the moving surface
  vec2 g = abs(fract(q / 0.4) - 0.5); float px = fwidth(v_xy.x) + fwidth(v_xy.y);
  float grid = smoothstep(0.44, 0.49, max(g.x, g.y)) * clamp(1.0 - px * 6.0, 0.0, 1.0);
  float caustic = pow(1.0 - abs(noise(q * 2.3 + u_t * 0.4) * 2.0 - 1.0), 7.0);
  vec3 deep = v_pool.w > 0.5 ? vec3(0.17, 0.27, 0.22) : vec3(0.20, 0.60, 0.80);
  vec3 col = deep * (0.88 + 0.16 * h) + (v_pool.w > 0.5 ? vec3(0.03) : vec3(0.22, 0.26, 0.24)) * caustic;
  if (v_pool.w < 0.5) col = mix(col, vec3(0.72, 0.90, 0.95), grid * 0.35);
  col = mix(col, vec3(0.72, 0.83, 0.93), clamp(fresnel, 0.0, 0.85));
  float glint = pow(max(dot(reflect(-czm_lightDirectionEC, nec), v), 0.0), 140.0);
  float r = length(v_xy - v_pool.xy), foam = smoothstep(0.55, 0.9, noise(v_xy * 6.0 + u_t * 2.0)) * exp(-pow((r - v_pool.z) / 0.8, 2.0));
  col += glint * 0.9;
  col = mix(col, vec3(0.95, 0.98, 1.0), clamp(foam, 0.0, 0.8));
  out_FragColor = vec4(col, v_pool.w > 0.5 ? 0.9 : 0.82);
}`;

const JET_VS = `
uniform float u_t;
in vec2 corner; in vec4 from; in vec4 speed;       // from: x, y, z, phase; speed: x, y, z, width
out vec2 v_q; out float v_a;
void main() {
  float vz = speed.z, T = 2.0 * vz / ${G};                          // from the nozzle back to the same level
  float age = fract(u_t / T + from.w) * T, wild = fract(from.w * 57.31);
  vec3 vel = vec3(speed.xy, vz - ${G} * age);
  vec3 p = from.xyz + vec3(speed.xy * age, vz * age - 0.5 * ${G} * age * age);
  p.xy += (vec2(fract(from.w * 91.7), wild) - 0.5) * speed.w * 5.0 * age;      // the stream breaks up as it flies
  vec3 ec = (czm_modelView * vec4(p, 1.0)).xyz, dir = (czm_modelView * vec4(vel, 0.0)).xyz;
  float d = length(ec), l = 0.045 * length(dir) + 0.05;
  vec3 side = normalize(cross(dir, ec));
  float least = d * 0.0007, w = speed.w * (0.7 + 1.1 * age / T) * (0.7 + 0.6 * wild);
  v_a = clamp(w / least, 0.25, 1.0) * mix(0.75, 0.45, age / T);
  ec += normalize(dir) * corner.y * l + side * corner.x * max(w, least);
  v_q = corner;
  gl_Position = czm_projection * vec4(ec, 1.0);
}`;
const JET_FS = `
in vec2 v_q; in float v_a;
void main() {
  float a = (1.0 - v_q.x * v_q.x) * (1.0 - v_q.y * v_q.y) * v_a;
  if (a < 0.02) discard;
  out_FragColor = vec4(vec3(0.94, 0.975, 1.0), a);
}`;

/** Pools and jets of the campus fountains: { pools: [{ ring, z, splash, pond }], jets: [{ p, v, n, w }] }, heights ellipsoidal. */
function features(dem, details, objects) {
  const pools = [], jets = [];
  const mLat = 110950;
  const centre = (ring) => {                                         // area centroid
    const [x0, y0] = ring[0]; let a = 0, x = 0, y = 0;
    for (let k = 0; k < ring.length - 1; k++) {
      const [ax, ay] = [ring[k][0] - x0, ring[k][1] - y0], [bx, by] = [ring[k + 1][0] - x0, ring[k + 1][1] - y0], c = ax * by - bx * ay;
      a += c; x += (ax + bx) * c; y += (ay + by) * c;
    }
    return { lon: x0 + x / (3 * a), lat: y0 + y / (3 * a), area: Math.abs(a / 2) * mLat * mLat * Math.cos(y0 * Math.PI / 180) };
  };
  const rise = (h) => Math.sqrt(2 * G * h);
  const add = (c, dx, dy, z, v, n, w) => jets.push({ p: [c.lon + dx / (111320 * Math.cos(c.lat * Math.PI / 180)), c.lat + dy / mLat, z], v, n, w });

  for (const o of objects ?? []) if (o.k === "fountain") {           // Renaissance Park: a dome of thin jets over the obelisk
    const c = centre(o.c), R = Math.sqrt(c.area / Math.PI), r = R * NOZZLE_RING;
    const z = Math.max(...o.c.map((q) => dem.heightEllipsoid(...q)), dem.heightEllipsoid(c.lon, c.lat)) + o.water;
    pools.push({ ring: o.c, z: z + 0.01, c, splash: 1.3, pond: 0 });
    if (o.jets_ring) for (let k = 0; k < 36; k++) {
      const a = k / 36 * 2 * Math.PI, vz = rise(2.7 + 0.25 * Math.sin(k * 2.4)), T = 2 * vz / G, vr = -(r - 1.0) / T;
      add(c, Math.cos(a) * r, Math.sin(a) * r, z + 0.3, [Math.cos(a) * vr, Math.sin(a) * vr, vz], 20, 0.02);
    }
  }
  for (const p of details?.plaza?.fountains ?? []) {                 // library pool: three tall jets over the stone basins
    const c = centre(p.coords), z = p.ground_mean_m + 0.34 + dem.geoidN(c.lon, c.lat);
    pools.push({ ring: p.coords, z: z + 0.01, c, splash: 3.6, pond: 0 });
    const basins = (objects ?? []).find((o) => o.k === "pool_basins");
    if (!basins) continue;
    const b = { lon: basins.p[0], lat: basins.p[1] }, [ax, ay] = basins.axis;
    const tall = (s, t, z0, h, spill, r) => {
      const at = [ax * s - ay * t, ay * s + ax * t];
      add(b, ...at, z + z0, [0.12, 0.05, rise(h)], 130, 0.05);
      for (let k = 0; k < 16; k++) { const a = k / 16 * 2 * Math.PI; add(b, at[0] + Math.cos(a) * .15, at[1] + Math.sin(a) * .15, z + z0, [Math.cos(a) * .35, Math.sin(a) * .35, rise(h * .45)], 8, 0.03); }
      for (let k = 0; k < spill; k++) { const a = k / spill * 2 * Math.PI; add(b, at[0] + Math.cos(a) * r, at[1] + Math.sin(a) * r, z + z0 - 1.4, [Math.cos(a) * .7, Math.sin(a) * .7, 1.2], 5, 0.03); }
    };
    tall(0, 0, 3.0, 7.0, 40, 3.0);
    tall(-11.5, -8.2, 1.2, 8.0, 0, 0); tall(-11.5, 8.2, 1.2, 8.0, 0, 0);
  }
  const pond = details?.theatre?.pond;
  if (pond?.coords?.length) {
    const c = centre(pond.coords), z = pond.ground_mean_m + 0.45 + dem.geoidN(c.lon, c.lat);
    pools.push({ ring: pond.coords, z: z + 0.01, c, splash: 1.5, pond: 1 });
    for (const [x, y, h] of [[0, 0, 4.5], [9, 6, 2.2], [-9, -6, 2.2], [7, -8, 1.8], [-7, 8, 1.8]])
      for (let k = 0; k < 8; k++) { const a = k / 8 * 2 * Math.PI; add(c, x, y, z, [Math.cos(a) * .55, Math.sin(a) * .55, rise(h)], 14, 0.035); }
  }
  return { pools, jets };
}

/** A Cesium scene primitive: `show`, `moving`. */
export class WaterLayer {
  constructor(viewer, dem, details, objects) {
    Object.assign(this, { show: true, moving: true, ready: false, scene: viewer.scene, near: false, time: 40, last: 0 });
    const { pools, jets } = features(dem, details, objects);
    this.empty = !pools.length;
    if (this.empty) return;
    const o = pools[0].c;
    this.M = Cesium.Transforms.eastNorthUpToFixedFrame(Cesium.Cartesian3.fromDegrees(o.lon, o.lat, pools[0].z));
    const inv = this.inv = Cesium.Matrix4.inverseTransformation(this.M, new Cesium.Matrix4());
    const at = (lon, lat, h) => { const q = Cesium.Matrix4.multiplyByPoint(inv, Cesium.Cartesian3.fromDegrees(lon, lat, h), new Cesium.Cartesian3()); return [q.x, q.y, q.z]; };
    const v = [], idx = [];
    this.spots = pools.map((p) => {
      const c = at(p.c.lon, p.c.lat, p.z), ring = p.ring.slice(0, -1).map(([x, y]) => at(x, y, p.z)), base = v.length / 7;
      for (const q of ring) v.push(...q, c[0], c[1], p.splash, p.pond);
      for (const k of Cesium.PolygonPipeline.triangulate(ring.map((q) => new Cesium.Cartesian2(q[0], q[1])), [])) idx.push(base + k);
      return { c, r: Math.max(...ring.map((q) => Math.hypot(q[0] - c[0], q[1] - c[1]))) };
    });
    const drops = [];
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const j of jets) { const p = at(...j.p); for (let k = 0; k < j.n; k++) drops.push(...p, (k + rnd() * .6) / j.n, ...j.v, j.w); }
    this.surface = { v: new Float32Array(v), i: new Uint16Array(idx) };
    this.drops = new Float32Array(drops);
    // one bounding sphere round everything: two draw calls are cheaper than culling five fountains apart
    const R = Math.max(...this.spots.map((s) => Math.hypot(...s.c) + s.r)) + 12;
    this.sphere = new Cesium.BoundingSphere(Cesium.Matrix4.multiplyByPoint(this.M, Cesium.Cartesian3.ZERO, new Cesium.Cartesian3()), R);
    this.timer = setInterval(() => { if (this.show && this.moving && this.near && !document.hidden) this.scene.requestRender(); }, FRAME_MS);
  }

  _init(context) {
    const B = Cesium.Buffer, S = Cesium.BufferUsage.STATIC_DRAW, F = Cesium.ComponentDatatype.FLOAT;
    const buffer = (typedArray) => B.createVertexBuffer({ context, typedArray, usage: S });
    const indices = (typedArray) => B.createIndexBuffer({ context, typedArray, usage: S, indexDatatype: Cesium.IndexDatatype.UNSIGNED_SHORT });
    const renderState = Cesium.RenderState.fromCache({ depthTest: { enabled: true }, depthMask: false, cull: { enabled: false }, blending: Cesium.BlendingState.ALPHA_BLEND });
    const command = (vs, fs, attributeLocations, attributes, index, instanceCount) => new Cesium.DrawCommand({
      owner: this, modelMatrix: this.M, boundingVolume: this.sphere, primitiveType: Cesium.PrimitiveType.TRIANGLES,
      vertexArray: new Cesium.VertexArray({ context, attributes, indexBuffer: indices(index) }), count: index.length, instanceCount,
      shaderProgram: Cesium.ShaderProgram.fromCache({ context, vertexShaderSource: new Cesium.ShaderSource({ sources: [vs] }), fragmentShaderSource: new Cesium.ShaderSource({ sources: [fs] }), attributeLocations }),
      renderState, uniformMap: { u_t: () => this.time }, pass: Cesium.Pass.TRANSLUCENT, cull: true,
    });
    const sv = buffer(this.surface.v), quad = buffer(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1])), dv = buffer(this.drops);
    const a = (index, vertexBuffer, n, off, stride, instanceDivisor = 0) => ({ index, vertexBuffer, componentsPerAttribute: n, componentDatatype: F, offsetInBytes: off, strideInBytes: stride, instanceDivisor });
    this.commands = [
      command(SURFACE_VS, SURFACE_FS, { position: 0, pool: 1 }, [a(0, sv, 3, 0, 28), a(1, sv, 4, 12, 28)], this.surface.i),
      command(JET_VS, JET_FS, { corner: 0, from: 1, speed: 2 }, [a(0, quad, 2, 0, 8), a(1, dv, 4, 0, 32, 1), a(2, dv, 4, 16, 32, 1)], new Uint16Array([0, 1, 2, 0, 2, 3]), this.drops.length / 8),
    ];
    this.ready = true;
  }

  update(frame) {
    if (this.empty || !this.show || !frame.passes.render) return;
    if (!this.ready) this._init(frame.context);
    const e = Cesium.Matrix4.multiplyByPoint(this.inv, frame.camera.positionWC, new Cesium.Cartesian3());
    const d = Math.min(...this.spots.map((s) => Math.hypot(e.x - s.c[0], e.y - s.c[1], e.z - s.c[2]) - s.r));
    this.near = d < NEAR;
    const now = performance.now();
    if (this.moving && this.near) this.time = (this.time + Math.min(0.1, (now - this.last) / 1000)) % 3600;
    this.last = now;
    frame.commandList.push(this.commands[0]);
    if (d < FAR) frame.commandList.push(this.commands[1]);
  }

  isDestroyed() { return false; }
  destroy() {
    clearInterval(this.timer);
    for (const c of this.commands ?? []) { c.vertexArray.destroy(); c.shaderProgram.destroy(); }
    return Cesium.destroyObject(this);
  }
}
