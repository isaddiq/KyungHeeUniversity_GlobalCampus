// Granite kerbs, raised footpaths and edging stones (scripts/build_curbs.py), drawn in the tiles of the painted ground.
// The slabs show the same picture as the ground around them; only tiles near the camera are built and drawn.
import { fetchGz } from "./terrain.js";

const Cesium = window.Cesium;
const { Cartesian3, Matrix4 } = Cesium;
const FAR = 380, CELL = 2.5;

const SLAB_VS = `in vec3 position; in vec2 st; out vec2 v_st; void main() { v_st = st; gl_Position = czm_modelViewProjection * vec4(position, 1.0); }`;
const SLAB_FS = `uniform sampler2D u_ground; uniform float u_ready; in vec2 v_st; void main() { if (u_ready < .5) discard; out_FragColor = vec4(texture(u_ground, v_st).rgb, 1.0); }`;
const STONE_VS = `in vec3 position; in vec3 normal; in vec3 run; out vec3 v_n; out vec3 v_run; out vec3 v_p;
void main() { v_n = normal; v_run = run; v_p = position; gl_Position = czm_modelViewProjection * vec4(position, 1.0); }`;
const STONE_FS = `uniform vec3 u_sun; in vec3 v_n; in vec3 v_run; in vec3 v_p;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  float len = v_run.z < .5 ? 1.0 : .6, s = v_run.x / len, px = fwidth(s), id = floor(s), f = abs(fract(s) - .5);
  vec3 col = vec3(.735, .722, .69) * (.94 + .10 * hash(vec2(id, 3.)));
  col *= 1. + (hash(floor(vec2(v_run.x, v_p.z + v_p.x + v_p.y) * 90.)) - .5) * .13 * smoothstep(.02, .004, fwidth(v_run.x));      // speckle of the granite
  col *= 1. - .42 * smoothstep(.5 - .010 / len - px, .5 - .004 / len, f) * smoothstep(.5, .1, px);                                   // joints
  float light = v_n.z > .5 ? .72 + .34 * max(u_sun.z, 0.) : .60 + .36 * max(dot(v_n, u_sun), 0.);
  light *= mix(.72, 1., smoothstep(0., .14, v_run.y));                                                                          // dirt line at the foot
  out_FragColor = vec4(min(col * light, 1.), 1.);
}`;

/** Ground a person stands on: the slab of a footpath where there is one, otherwise the terrain (ellipsoidal height). */
export function footing(dem, lon, lat) {
  const g = dem.heightEllipsoid(lon, lat), t = dem.curbs?.top(lon, lat);
  const s = dem.stands?.(lon, lat);                                // the stadium steps (ground_objects.js)
  const w = dem.walk?.top(lon, lat);                               // stairs, landings and decks of the models (walk.js)
  return Math.max(g, t ?? g, s ?? g, w ?? g);
}

export class CurbLayer {
  static async load(viewer, dem, base) {
    const [buf, ground] = await Promise.all([fetchGz(`${base}/curbs.bin.gz`), fetch(`${base}/ground/tiles.json`).then((r) => r.json())]);
    return new CurbLayer(viewer, dem, base, buf, ground);
  }

  constructor(viewer, dem, base, buf, ground) {
    const n = new DataView(buf).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
    const data = new Int16Array(buf, 4 + n);
    Object.assign(this, { show: true, slabs: true, scene: viewer.scene, dem, head, url: (x, y) => `${base}/ground/${ground.levels - 1}/${x}_${y}.webp?v=${ground.version}`, sun: new Cartesian3(0, 0, 1), tiles: new Map() });
    let at = 0;
    const deltas = (count, step) => { const o = new Int32Array(count * step); for (let c = 0; c < step; c++) for (let k = 0, v = 0; k < count; k++) o[k * step + c] = v += data[at++]; return o; };
    const [tw, th] = head.tile_m, [w, nn] = head.corner;
    for (const t of head.tiles) {
      const [x, y] = t.t, tile = { x, y, z: t.z, ox: w + x * tw, oy: nn - (y + 1) * th };
      tile.v = deltas(t.v, 3);
      tile.i = t.i ? Uint16Array.from(deltas(t.i, 1)) : null;
      tile.runs = t.l.map((l) => ({ kind: l & 1, p: deltas(l >> 1, 4) }));
      const lonlat = (e, nn2) => [head.origin[0] + (tile.ox + e) / head.m_per_deg[0], head.origin[1] + (tile.oy + nn2) / head.m_per_deg[1]];
      const [lo, la] = lonlat(0, 0), N = dem.geoidN(lo, la);
      tile.N = N;
      tile.M = Cesium.Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(lo, la, t.z + N));
      const c = Cartesian3.fromDegrees(...lonlat(tw, th), t.z + N), q = Matrix4.multiplyByPoint(Matrix4.inverseTransformation(tile.M, new Matrix4()), c, new Cartesian3());
      tile.sx = q.x / tw / 100; tile.sy = q.y / th / 100;                     // file units (cm) to metres of this frame
      tile.centre = Cartesian3.fromDegrees(...lonlat(tw / 2, th / 2), t.z + N + 4);
      tile.sphere = new Cesium.BoundingSphere(tile.centre, Math.hypot(tw, th) / 2 + 14);
      this.tiles.set(x * 256 + y, tile);
    }
  }

  /** Height of the slab at a place, or undefined. */
  top(lon, lat) {
    const { head } = this, x = (lon - head.origin[0]) * head.m_per_deg[0], y = (lat - head.origin[1]) * head.m_per_deg[1];
    const i = Math.floor((x - head.corner[0]) / head.tile_m[0]), j = Math.floor((head.corner[1] - y) / head.tile_m[1]);
    let best;
    for (const [di, dj] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {        // a triangle belongs to the tile of its middle
      const t = this.tiles.get((i + di) * 256 + j + dj);
      if (!t?.i) continue;
      t.grid ??= this._grid(t);
      for (const k of t.grid.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? []) {
        const v = t.v, a = 3 * t.i[k], b = 3 * t.i[k + 1], c = 3 * t.i[k + 2], px = (x - t.ox) * 100, py = (y - t.oy) * 100;
        const d = (v[b] - v[a]) * (v[c + 1] - v[a + 1]) - (v[c] - v[a]) * (v[b + 1] - v[a + 1]);
        const u = ((px - v[a]) * (v[c + 1] - v[a + 1]) - (v[c] - v[a]) * (py - v[a + 1])) / d, w = ((v[b] - v[a]) * (py - v[a + 1]) - (px - v[a]) * (v[b + 1] - v[a + 1])) / d;
        if (u >= -.01 && w >= -.01 && u + w <= 1.01) { const z = t.z + t.N + (v[a + 2] + u * (v[b + 2] - v[a + 2]) + w * (v[c + 2] - v[a + 2])) / 100; if (best === undefined || z > best) best = z; }
      }
      if (best !== undefined) return best;
    }
    return best;
  }

  _grid(t) {
    const g = new Map(), v = t.v;
    for (let k = 0; k < t.i.length; k += 3) {
      let x = 0, y = 0;
      for (let q = 0; q < 3; q++) { x += v[3 * t.i[k + q]] / 300; y += v[3 * t.i[k + q] + 1] / 300; }
      const key = `${Math.floor((x + t.ox) / CELL)},${Math.floor((y + t.oy) / CELL)}`;
      if (!g.has(key)) g.set(key, []);
      g.get(key).push(k);
    }
    return g;
  }

  _program(context, name, vs, fs, attributeLocations) {
    return this[name] ??= Cesium.ShaderProgram.fromCache({ context, vertexShaderSource: new Cesium.ShaderSource({ sources: [vs] }), fragmentShaderSource: new Cesium.ShaderSource({ sources: [fs] }), attributeLocations });
  }

  _build(t, context) {
    const B = Cesium.Buffer, S = Cesium.BufferUsage.STATIC_DRAW, F = Cesium.ComponentDatatype.FLOAT, [tw, th] = this.head.tile_m;
    this.state ??= Cesium.RenderState.fromCache({ depthTest: { enabled: true }, depthMask: true, cull: { enabled: false } });
    const make = (verts, sizes, index, program, uniformMap, shadows) => {
      const vb = B.createVertexBuffer({ context, typedArray: verts, usage: S }), stride = sizes.reduce((a, b) => a + b) * 4;
      let off = 0;
      const attributes = sizes.map((n, k) => { const a = { index: k, vertexBuffer: vb, componentsPerAttribute: n, componentDatatype: F, offsetInBytes: off, strideInBytes: stride }; off += n * 4; return a; });
      const wide = verts.length / (stride / 4) > 65535;
      return new Cesium.DrawCommand({ owner: this, modelMatrix: t.M, boundingVolume: t.sphere, primitiveType: Cesium.PrimitiveType.TRIANGLES, count: index.length, shaderProgram: program, renderState: this.state, uniformMap,
        vertexArray: new Cesium.VertexArray({ context, attributes, indexBuffer: B.createIndexBuffer({ context, typedArray: wide ? Uint32Array.from(index) : Uint16Array.from(index), usage: S, indexDatatype: wide ? Cesium.IndexDatatype.UNSIGNED_INT : Cesium.IndexDatatype.UNSIGNED_SHORT }) }),
        pass: Cesium.Pass.OPAQUE, castShadows: false, receiveShadows: shadows, cull: true });
    };
    if (t.i) {
      const n = t.v.length / 3, V = new Float32Array(n * 5);
      for (let k = 0; k < n; k++) V.set([t.v[3 * k] * t.sx, t.v[3 * k + 1] * t.sy, t.v[3 * k + 2] / 100, t.v[3 * k] / 100 / tw, t.v[3 * k + 1] / 100 / th], 5 * k);
      const blank = context.defaultTexture;
      t.slab = make(V, [3, 2], t.i, this._program(context, "slabProgram", SLAB_VS, SLAB_FS, { position: 0, st: 1 }), { u_ground: () => t.texture ?? blank, u_ready: () => (t.texture ? 1 : 0) }, true);
      Cesium.Resource.fetchImage({ url: this.url(t.x, t.y), preferImageBitmap: true, flipY: true }).then((image) => {
        t.texture = new Cesium.Texture({ context, source: image, flipY: !(image instanceof ImageBitmap), sampler: new Cesium.Sampler({
          minificationFilter: Cesium.TextureMinificationFilter.LINEAR_MIPMAP_LINEAR, magnificationFilter: Cesium.TextureMagnificationFilter.LINEAR, maximumAnisotropy: 8 }) });
        t.texture.generateMipmap();
        this.scene.requestRender();
      }).catch((e) => console.warn("footpath picture unavailable", e));
    }
    const V = [], I = [];
    for (const { kind, p } of t.runs) {
      const n = p.length / 4, half = this.head.width[kind] / 2;
      let s = 0;
      const base = V.length / 9;
      for (let k = 0; k < n; k++) {
        const a = 4 * Math.max(0, k - 1), b = 4 * Math.min(n - 1, k + 1), x = p[4 * k] * t.sx, y = p[4 * k + 1] * t.sy, z = p[4 * k + 2] / 100, d = p[4 * k + 3] / 100;
        let ex = p[b] - p[a], ey = p[b + 1] - p[a + 1]; const l = Math.hypot(ex, ey) || 1; ex /= l; ey /= l;
        if (k) s += Math.hypot(p[4 * k] - p[4 * k - 4], p[4 * k + 1] - p[4 * k - 3]) / 100;
        const bx = x - ey * half, by = y + ex * half, cx = x + ey * half, cy = y - ex * half;      // left (road) and right edge
        V.push(bx, by, z - d, -ey, ex, 0, s, 0, kind, bx, by, z, -ey, ex, 0, s, d, kind, bx, by, z, 0, 0, 1, s, 1, kind,
          cx, cy, z, 0, 0, 1, s, 1, kind, cx, cy, z, ey, -ex, 0, s, d, kind, cx, cy, z - d, ey, -ex, 0, s, 0, kind);
        if (k) for (const q of [0, 2, 4]) { const o = base + 6 * k + q; I.push(o - 6, o, o - 5, o - 5, o, o + 1); }
      }
    }
    if (I.length) t.stone = make(new Float32Array(V), [3, 3, 3], I, this._program(context, "stoneProgram", STONE_VS, STONE_FS, { position: 0, normal: 1, run: 2 }), { u_sun: () => this.sun }, true);
    t.built = true;
  }

  update(frame) {
    if (!this.show || !this.slabs || !frame.passes.render && !frame.passes.shadow) return;
    const eye = frame.camera.positionWC;
    if (frame.passes.render) {
      const s = Cesium.Matrix3.transpose(Matrix4.getMatrix3(this.tiles.values().next().value.M, new Cesium.Matrix3()), new Cesium.Matrix3());
      Cesium.Matrix3.multiplyByVector(s, frame.context.uniformState.sunDirectionWC, this.sun);
    }
    let made = 0;
    for (const t of this.tiles.values()) {
      if (Cartesian3.distance(eye, t.centre) > FAR + t.sphere.radius) continue;
      if (!t.built) { if (made++ > 2) { this.scene.requestRender(); continue; } this._build(t, frame.context); }
      if (t.slab) frame.commandList.push(t.slab);
      if (t.stone) frame.commandList.push(t.stone);
    }
  }

  isDestroyed() { return false; }
  destroy() {
    for (const t of this.tiles.values()) { t.slab?.vertexArray.destroy(); t.stone?.vertexArray.destroy(); t.texture?.destroy(); }
    this.slabProgram?.destroy(); this.stoneProgram?.destroy();
    return Cesium.destroyObject(this);
  }
}
