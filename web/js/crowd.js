// People seen from nearby: twelve skinned models (scripts/build_crowd.py) drawn with GPU instancing. Walking and standing are
// motion capture clips (actors.json); every pose is computed once into a texture of bone matrices that the vertex shader reads.
import { loadClips } from "./actors.js";
import { fetchGz } from "./terrain.js";

const Cesium = window.Cesium;
const PARENT = [-1, 0, 1, 2, 3, 4, 3, 6, 7, 8, 3, 10, 11, 12, 0, 14, 15, 16, 0, 18, 19, 20], FEET = [16, 17, 20, 21];
const STAND = 40;                                              // poses kept of the standing clip
const qmul = ([ax, ay, az, aw], [bx, by, bz, bw]) => [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
const matrix = ([x, y, z, w]) => [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
const turn = (m, v) => [0, 3, 6].map((r) => m[r] * v[0] + m[r + 1] * v[1] + m[r + 2] * v[2]);

const VS = `
in vec3 position; in vec3 normal; in vec2 st; in vec3 skin;    // bone, bone, weight of the first
in vec4 place; in vec4 look;                                   // look: scale, pose (0..1 through the clip), walking, shade
uniform highp sampler2D u_poses; uniform vec4 u_rows;          // first row, walking poses, standing poses
out vec2 v_st; out vec3 v_n; out float v_shade; out vec2 v_blob;
mat4 bone(float b, int row) { int c = int(b) * 3; vec4 x = texelFetch(u_poses, ivec2(c, row), 0), y = texelFetch(u_poses, ivec2(c + 1, row), 0), z = texelFetch(u_poses, ivec2(c + 2, row), 0); return transpose(mat4(x, y, z, vec4(0., 0., 0., 1.))); }
void main() {
  float count = look.z > .5 ? u_rows.y : u_rows.z, base = u_rows.x + (look.z > .5 ? 0. : u_rows.y), f = fract(look.y) * count, i = floor(f), t = f - i;
  int r0 = int(base + i), r1 = int(base + mod(i + 1., count));
  mat4 m = (bone(skin.x, r0) * (1. - t) + bone(skin.x, r1) * t) * skin.z;
  if (skin.z < .995) m += (bone(skin.y, r0) * (1. - t) + bone(skin.y, r1) * t) * (1. - skin.z);
  vec3 p = (m * vec4(position, 1.)).xyz, n = mat3(m) * normal;
  p = vec3(-p.x, p.z, p.y); n = vec3(-n.x, n.z, n.y);
  v_blob = vec2(9.);
  if (dot(normal, normal) < .1) { p = vec3(position.xy, .02); v_blob = position.xy / .42; n = vec3(0., 0., 1.); }
  float c = cos(place.w), s = sin(place.w); mat2 r = mat2(c, -s, s, c);
  v_n = vec3(r * n.xy, n.z); v_st = st; v_shade = look.w;
  gl_Position = czm_modelViewProjection * vec4(vec3(r * p.xy, p.z) * look.x + place.xyz, 1.);
}`;
const FS = `
uniform sampler2D u_atlas; uniform vec3 u_sun;
in vec2 v_st; in vec3 v_n; in float v_shade; in vec2 v_blob;
void main() {
  if (v_blob.x < 5.) { out_FragColor = vec4(vec3(.02), .5 * smoothstep(1., .1, length(v_blob))); return; }
  vec4 t = texture(u_atlas, v_st); if (t.a < .42) discard;
  vec3 n = normalize(v_n);
  float wrap = clamp(.40 + .60 * dot(n, u_sun), 0., 1.);
  vec3 light = vec3(.60, .625, .66) * (.80 + .28 * n.z) + vec3(.70, .66, .58) * wrap;
  out_FragColor = vec4(min(t.rgb * light * v_shade, 1.), 1.);
}`;

export class Crowd {
  static async load(base) {
    const [buf, clips, image] = await Promise.all([fetchGz(`${base}/crowd.bin.gz`), loadClips(base), Cesium.Resource.fetchImage({ url: `${base}/crowd.webp`, preferImageBitmap: true, flipY: false })]);
    return new Crowd(buf, clips, image);
  }

  constructor(buf, clips, image) {
    const n = new DataView(buf).getUint32(0, true), { people } = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))), data = new Int16Array(buf, 4 + n);
    const walk = clips.clips.walk, walkPoses = walk.n, pose = new Float32Array(clips.stride);
    Object.assign(this, { image, people, walkPoses, cycle: walk.speed * clips.length("walk") });          // metres per walking cycle, in leg lengths
    this.width = 66; this.height = people.length * (walkPoses + STAND);
    const T = this.table = new Float32Array(this.width * this.height * 4);
    let at = 0, row = 0;
    for (const p of people) {
      const cols = Array.from({ length: 10 }, () => { const o = new Int32Array(p.v); for (let k = 0, v = 0; k < p.v; k++) o[k] = v += data[at++]; return o; });
      const idx = new Uint16Array(p.i + 6); for (let k = 0, v = 0; k < p.i; k++) idx[k + 6] = v = (v + data[at++]) & 65535;
      const V = new Float32Array((p.v + 4) * 11);
      for (let k = 0; k < p.v; k++) V.set([cols[0][k] / 1000, cols[1][k] / 1000, cols[2][k] / 1000, cols[3][k] / 100, cols[4][k] / 100, cols[5][k] / 100, cols[6][k] / 32000, cols[7][k] / 32000, cols[8][k] % 22, Math.floor(cols[8][k] / 22), cols[9][k] / 250], 11 * k);
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([x, y], k) => V.set([x * .42, y * .42, 0, 0, 0, 0, 0, 0, 0, 0, 1], 11 * (p.v + k)));      // soft shadow, drawn first
      idx.set([0, 1, 2, 0, 2, 3].map((k) => k + p.v));
      Object.assign(p, { vertices: V, indices: idx, row });
      for (const [clip, count] of [["walk", walkPoses], ["idle", STAND]]) for (let k = 0; k < count; k++, row++) {
        clips.sample(clip, k / count * clips.length(clip), pose);
        const R = [], P = [];
        for (let b = 0; b < 22; b++) {
          R[b] = matrix(qmul(pose.subarray(4 * b, 4 * b + 4), p.fix[b]));
          const a = PARENT[b];
          if (a < 0) P[b] = [p.heads[0][0], 0, p.heads[0][2]]; else { const o = turn(R[a], [0, 1, 2].map((q) => p.heads[b][q] - p.heads[a][q])); P[b] = [P[a][0] + o[0], P[a][1] + o[1], P[a][2] + o[2]]; }
        }
        const lift = pose[91] * p.leg - Math.min(...FEET.map((b) => P[b][1] - p.heads[b][1]));
        for (let b = 0; b < 22; b++) {
          const m = R[b], o = turn(m, p.heads[b]), t = [P[b][0] - o[0], P[b][1] + lift - o[1], P[b][2] - o[2]];
          for (let q = 0; q < 3; q++) T.set([m[3 * q], m[3 * q + 1], m[3 * q + 2], t[q]], (row * this.width + 3 * b + q) * 4);
        }
      }
    }
  }

  /** Draw commands, one per model; `max` people at once. */
  build(context, { owner, M, sphere, sun, max = 90 }) {
    const B = Cesium.Buffer, S = Cesium.BufferUsage.STATIC_DRAW, F = Cesium.ComponentDatatype.FLOAT, nearest = new Cesium.Sampler({ minificationFilter: Cesium.TextureMinificationFilter.NEAREST, magnificationFilter: Cesium.TextureMagnificationFilter.NEAREST });
    this.poses = new Cesium.Texture({ context, width: this.width, height: this.height, pixelFormat: Cesium.PixelFormat.RGBA, pixelDatatype: Cesium.PixelDatatype.FLOAT, source: { width: this.width, height: this.height, arrayBufferView: this.table }, flipY: false, sampler: nearest });
    this.atlas = new Cesium.Texture({ context, source: this.image, flipY: false, sampler: new Cesium.Sampler({ minificationFilter: Cesium.TextureMinificationFilter.LINEAR_MIPMAP_LINEAR, magnificationFilter: Cesium.TextureMagnificationFilter.LINEAR, maximumAnisotropy: 4 }) });
    this.atlas.generateMipmap();
    this.program = Cesium.ShaderProgram.fromCache({ context, vertexShaderSource: new Cesium.ShaderSource({ sources: [VS] }), fragmentShaderSource: new Cesium.ShaderSource({ sources: [FS] }),
      attributeLocations: { position: 0, normal: 1, st: 2, skin: 3, place: 4, look: 5 } });
    const renderState = Cesium.RenderState.fromCache({ depthTest: { enabled: true }, depthMask: true, cull: { enabled: false }, blending: Cesium.BlendingState.ALPHA_BLEND });
    for (const p of this.people) {
      const mvb = B.createVertexBuffer({ context, typedArray: p.vertices, usage: S }), rows = new Cesium.Cartesian4(p.row, this.walkPoses, STAND, 0);
      p.data = new Float32Array(max * 8); p.count = 0;
      p.ivb = B.createVertexBuffer({ context, typedArray: p.data, usage: Cesium.BufferUsage.DYNAMIC_DRAW });
      const v = (index, n, off) => ({ index, vertexBuffer: mvb, componentsPerAttribute: n, componentDatatype: F, offsetInBytes: off, strideInBytes: 44 });
      const i = (index, off) => ({ index, vertexBuffer: p.ivb, componentsPerAttribute: 4, componentDatatype: F, offsetInBytes: off, strideInBytes: 32, instanceDivisor: 1 });
      p.command = new Cesium.DrawCommand({ owner, modelMatrix: M, boundingVolume: sphere, primitiveType: Cesium.PrimitiveType.TRIANGLES, count: p.indices.length, instanceCount: 0, shaderProgram: this.program, renderState,
        vertexArray: new Cesium.VertexArray({ context, indexBuffer: B.createIndexBuffer({ context, typedArray: p.indices, usage: S, indexDatatype: Cesium.IndexDatatype.UNSIGNED_SHORT }),
          attributes: [v(0, 3, 0), v(1, 3, 12), v(2, 2, 24), v(3, 3, 32), i(4, 0), i(5, 16)] }),
        uniformMap: { u_poses: () => this.poses, u_atlas: () => this.atlas, u_rows: () => rows, u_sun: sun }, pass: Cesium.Pass.OPAQUE, castShadows: false, receiveShadows: false, cull: true });
      p.vertices = null;
    }
    this.image = this.table = null;
    this.max = max;
  }

  begin() { for (const p of this.people) p.count = 0; }

  /** One person: position + heading from D[o], pose 0..1. */
  add(k, D, o, scale, pose, walking) {
    const p = this.people[k % this.people.length];
    if (p.count >= this.max) return false;
    const at = 8 * p.count++;
    p.data[at] = D[o]; p.data[at + 1] = D[o + 1]; p.data[at + 2] = D[o + 2]; p.data[at + 3] = D[o + 3];
    p.data[at + 4] = scale; p.data[at + 5] = pose; p.data[at + 6] = walking ? 1 : 0; p.data[at + 7] = .93 + .14 * ((k * 7919 % 97) / 97);
    return true;
  }

  end() { for (const p of this.people) if (p.count) p.ivb.copyFromArrayView(p.data.subarray(0, 8 * p.count)); }

  draw(list) { for (const p of this.people) if (p.count) { p.command.instanceCount = p.count; list.push(p.command); } }

  destroy() { for (const p of this.people) p.command?.vertexArray.destroy(); this.poses?.destroy(); this.atlas?.destroy(); this.program?.destroy(); }
}
