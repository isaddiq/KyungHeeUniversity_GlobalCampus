// The sky: daylight with sunlit clouds that follow the sun of the chosen date and time.
// The clouds are a picture (scripts/build_sky.py); everything else is one full-screen shader drawn behind the
// scene. Stands in for Cesium's sky box: scene.skyBox = new Sky(...).
const Cesium = window.Cesium;
const { Cartesian3, Matrix3, Matrix4 } = Cesium;

const VS = `in vec2 position; out vec2 v_p; void main() { v_p = position; gl_Position = vec4(position, 1.0, 1.0); }`;
const FS = `
in vec2 v_p;
uniform vec2 u_f; uniform mat3 u_enu; uniform vec3 u_sun; uniform sampler2D u_clouds;
uniform float u_ready; uniform float u_drift;
const float PI = 3.14159265;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec4 clouds(vec3 d, float drift) {
  if (d.z < 0.004) return vec4(0.);
  vec2 u = vec2(fract(atan(d.x, d.y) / (2. * PI) + drift), clamp(sqrt(clamp(d.z, 0., 1.)), .002, .998) * .5);      // upper half: light, lower half: opacity
  vec4 c = vec4(textureLod(u_clouds, u + vec2(0., .5), 0.).rgb, smoothstep(.02, .98, textureLod(u_clouds, u, 0.).r));
  c.a *= u_ready * smoothstep(.01, .08, d.z);
  return c;
}
vec3 daySky(vec3 d) {
  float up = max(d.z, 0.), s = u_sun.z, dusk = 1. - smoothstep(-.02, .32, s), lit = smoothstep(-.16, .12, s);
  vec3 c = mix(vec3(.19, .40, .74), vec3(.40, .63, .88), exp(-up * 3.6));
  c = mix(c, vec3(.80, .88, .94), exp(-up * 11.));
  float mu = max(dot(d, u_sun), 0.);
  c = mix(c, mix(vec3(.24, .27, .46), vec3(.98, .60, .34), pow(mu * .5 + .5, 3.) * exp(-up * 4.)), dusk * .85);
  vec3 warm = mix(vec3(1., .97, .90), vec3(1., .66, .36), dusk);
  c += warm * (pow(mu, 900.) * 3. + pow(mu, 90.) * .22 + pow(mu, 9.) * .10) * lit;
  c *= mix(.16, 1., lit);
  vec4 q = clouds(d, u_drift);
  float l = smoothstep(.16, .86, q.r);
  vec3 cl = mix(mix(vec3(.60, .66, .75), vec3(.42, .38, .48), dusk), mix(vec3(1.03, 1.02, 1.), vec3(1., .72, .52), dusk), l);
  cl += warm * pow(mu, 14.) * .16 * (1. - q.a * .6);
  c = mix(c, mix(cl, vec3(.80, .88, .94), exp(-up * 9.) * .75) * mix(.16, 1., lit), q.a);
  if (d.z < 0.) c = mix(vec3(.80, .87, .93), vec3(.70, .76, .81), smoothstep(0., -.35, d.z)) * mix(.16, 1., lit);
  return c;
}
void main() {
  vec3 d = normalize(u_enu * vec3(v_p * u_f, -1.));
  vec3 c = daySky(d);
  c += (hash(gl_FragCoord.xy) - .5) / 255.;                                    // no banding
  out_FragColor = vec4(min(c, 1.), 1.);
}`;

export class Sky {
  constructor(viewer, base, { lon, lat }) {
    const e = Cesium.Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(lon, lat));
    Object.assign(this, { scene: viewer.scene, base, show: true, moving: true, drift: 0, last: 0 });
    this.toEnu = Matrix3.transpose(Matrix4.getMatrix3(e, new Matrix3()), new Matrix3());
    this.enu = new Matrix3(); this.f = new Cesium.Cartesian2(1, 1); this.sun = new Cartesian3(0, 0, 1);
    this.load();
  }

  async load() {
    try {
      this.image = await Cesium.Resource.fetchImage({ url: `${this.base}/clouds.webp`, preferImageBitmap: true, flipY: true });
      this.scene.requestRender();
    } catch (err) { console.warn("clouds unavailable", err); }
  }

  _texture(context, image, wrapS) {
    return new Cesium.Texture({ context, source: image, flipY: !(image instanceof ImageBitmap),
      sampler: new Cesium.Sampler({ wrapS, wrapT: Cesium.TextureWrap.CLAMP_TO_EDGE, minificationFilter: Cesium.TextureMinificationFilter.LINEAR, magnificationFilter: Cesium.TextureMagnificationFilter.LINEAR }) });
  }

  _build(context) {
    const vb = Cesium.Buffer.createVertexBuffer({ context, typedArray: new Float32Array([-1, -1, 3, -1, -1, 3]), usage: Cesium.BufferUsage.STATIC_DRAW });
    const blank = context.defaultTexture;
    this.command = new Cesium.DrawCommand({
      owner: this, primitiveType: Cesium.PrimitiveType.TRIANGLES, count: 3, pass: Cesium.Pass.ENVIRONMENT, cull: false,
      vertexArray: new Cesium.VertexArray({ context, attributes: [{ index: 0, vertexBuffer: vb, componentsPerAttribute: 2, componentDatatype: Cesium.ComponentDatatype.FLOAT }] }),
      shaderProgram: Cesium.ShaderProgram.fromCache({ context, vertexShaderSource: new Cesium.ShaderSource({ sources: [VS] }), fragmentShaderSource: new Cesium.ShaderSource({ sources: [FS] }), attributeLocations: { position: 0 } }),
      renderState: Cesium.RenderState.fromCache({ depthTest: { enabled: false }, depthMask: false }),
      uniformMap: {
        u_f: () => this.f, u_enu: () => this.enu, u_sun: () => this.sun, u_clouds: () => this.cloudsTex ?? blank,
        u_ready: () => (this.cloudsTex ? 1 : 0), u_drift: () => this.drift,
      },
    });
  }

  /** Called by the scene once per frame; returns the command it draws first. */
  update(frameState) {
    if (!this.show || !frameState.passes.render) return undefined;
    const { context } = frameState, now = performance.now(), dt = Math.min(.1, (now - this.last) / 1000);
    this.last = now;
    if (!this.command) this._build(context);
    if (!this.cloudsTex && this.image) this.cloudsTex = this._texture(context, this.image, Cesium.TextureWrap.REPEAT);
    if (this.moving) this.drift += dt * 1.1e-5;
    const P = frameState.camera.frustum.projectionMatrix;
    this.f.x = 1 / P[0]; this.f.y = 1 / P[5];
    Matrix3.multiply(this.toEnu, Matrix4.getMatrix3(frameState.camera.inverseViewMatrix, new Matrix3()), this.enu);
    const s = Cesium.Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(frameState.time, new Cartesian3());
    const icrf = Cesium.Transforms.computeTemeToPseudoFixedMatrix(frameState.time);
    if (icrf) Matrix3.multiplyByVector(icrf, s, s);
    Matrix3.multiplyByVector(this.toEnu, Cartesian3.normalize(s, s), this.sun);
    return this.command;
  }

  isDestroyed() { return false; }
  destroy() { this.cloudsTex?.destroy(); }
}
