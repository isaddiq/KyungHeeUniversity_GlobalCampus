// The car you can call while walking (key E): one of the detailed bodies of vehicles.js on simple car physics.
// It follows the ground with all four wheels, stops at buildings, trees and parked cars, and drives far faster than
// anybody walks, so the whole campus is a two-minute trip.
import { footing } from "./curbs.js";
import { CAR_FS, CAR_TYPES, CAR_VS, carBody } from "./vehicles.js";

const Cesium = window.Cesium;
const { Cartesian3, Matrix4 } = Cesium;
const M_LAT = 1 / 110950, M_LON = 1 / 88620;
const TOP = 22, BOOST = 34, REVERSE = 7, AXLE = 1.37, TRACK = .78, STRIDE = 12;      // metres and seconds
const LOCK = .68, GRIP = 9.5, SLIDE = 17;         // front wheels at full lock (radians); sideways grip in a bend, and with the handbrake (m/s2)
const STEP = 1 / 40;                               // the physics never takes a longer step than this, however slow the pictures come
const PAINTS = [0x8f1d2c, 0xf2f3f2, 0x1d4f8c, 0x17191c, 0xd9a62b, 0x9aa1a7];
const PROBES = [[-.86, 2.25], [0, 2.35], [.86, 2.25], [-.9, .8], [.9, .8], [-.9, -.8], [.9, -.8], [-.86, -2.2], [0, -2.3], [.86, -2.2]];
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Positions in degrees, heading in radians clockwise from north. `hit(lon, lat)` tells whether something solid stands there. */
export class Car {
  constructor(viewer, dem, { hit, clamp }) {
    Object.assign(this, { viewer, scene: viewer.scene, dem, hit, clamp, show: false, style: 0, lon: 0, lat: 0, h: 0, v: 0, steer: 0, swing: 0, z: 0, vz: 0, pitch: 0, roll: 0, turned: 0, M: new Matrix4(), sun: new Cartesian3(0, 0, 1) });
    this.sphere = new Cesium.BoundingSphere(new Cartesian3(), 4);
    this.data = new Float32Array(STRIDE);
    this.scene.primitives.add(this);
  }

  /** Point `x` metres to the right and `y` ahead of a car standing at lon, lat, heading h. */
  static at(lon, lat, h, x, y) {
    const s = Math.sin(h), c = Math.cos(h);
    return [lon + (x * c + y * s) * M_LON, lat + (y * c - x * s) * M_LAT];
  }

  blocked(lon, lat, h) { return PROBES.some(([x, y]) => this.hit(...Car.at(lon, lat, h, x, y))); }

  /** Heights under the four wheels -> level, pitch (nose up) and roll (right side down) of the body. */
  stance(lon, lat, h) {
    const [fl, fr, rl, rr] = [[-TRACK, AXLE], [TRACK, AXLE], [-TRACK, -AXLE], [TRACK, -AXLE]].map(([x, y]) => footing(this.dem, ...Car.at(lon, lat, h, x, y)));
    return { z: (fl + fr + rl + rr) / 4, pitch: Math.atan2((fl + fr - rl - rr) / 2, 2 * AXLE), roll: Math.atan2((fl + rl - fr - rr) / 2, 2 * TRACK) };
  }

  /** Puts the car beside a person; false when there is no room. */
  spawn(lon, lat, h) {
    for (const [x, y] of [[0, 4.2], [2.6, 1], [-2.6, 1], [0, 7.5], [4, 4], [-4, 4], [0, -5]]) for (const turn of [0, Math.PI / 2]) {
      const p = Car.at(lon, lat, h, x, y), s = this.stance(...p, h + turn);
      if (this.blocked(...p, h + turn) || Math.abs(s.pitch) > .3 || Math.abs(s.roll) > .25 || Math.abs(s.z - footing(this.dem, lon, lat)) > 1.5) continue;
      Object.assign(this, { lon: p[0], lat: p[1], h: h + turn, v: 0, steer: 0, swing: 0, vz: 0, show: true, ...s });
      this.settled();
      this.sync();
      return true;
    }
    return false;
  }

  /** Next body and colour. */
  restyle() { this.style = (this.style + 1) % (CAR_TYPES.length * PAINTS.length); this.sync(); this.scene.requestRender(); }

  distance(lon, lat) { return this.show ? Math.hypot((lon - this.lon) / M_LON, (lat - this.lat) / M_LAT) : Infinity; }

  get kmh() { return Math.round(Math.abs(this.v) * 3.6); }

  /** The camera's own heading and height: they trail the car a little, so bumps and quick steering do not shake the picture. */
  settled() { this.viewH = this.h; this.viewZ = this.z; }

  drive(dt, keys) {
    const n = Math.max(1, Math.ceil(dt / STEP - .01));
    for (let k = 0; k < n; k++) this.step(dt / n, keys);
    this.viewH += wrap(this.h - this.viewH) * ease(4.5, dt);                                  // the car turns first, then the view
    this.viewZ += (this.z - this.viewZ) * ease(9, dt);
    this.sync();
  }

  step(dt, { throttle = 0, steer = 0, boost = false, brake = false }) {
    let v = this.v;
    const top = boost ? BOOST : TOP;
    if (brake) v -= Math.sign(v) * Math.min(Math.abs(v), 13 * dt);
    else if (throttle > 0) v += (v < 0 ? 14 : (boost ? 9 : 6.5) * Math.max(0, 1 - v / top)) * throttle * dt;
    else if (throttle < 0) v += (v > 0 ? 14 : 4.5 * Math.max(0, 1 + v / REVERSE)) * throttle * dt;
    if (!throttle) v -= Math.sign(v) * Math.min(Math.abs(v), (1.1 + .012 * v * v) * dt);
    if (v > top) v = Math.max(top, v - 5 * dt);
    // the wheel is turned and let go like a sprung one: no jerk at either end
    const w = steer ? 10 : 12;
    this.swing += ((steer - this.steer) * w * w - 2 * w * this.swing) * dt; this.steer += this.swing * dt;
    const angle = this.angle = this.steer * Math.min(LOCK, Math.atan((brake ? SLIDE : GRIP) * 2 * AXLE / Math.max(1, v * v)));
    // the back wheels only roll forward and the front ones lead them round the bend: the middle of the car swings with the nose
    const bend = v * Math.tan(angle) / (2 * AXLE) * dt, h = this.h + bend;
    const rear = Car.at(...Car.at(this.lon, this.lat, this.h, 0, -AXLE), this.h + bend / 2, 0, v * dt);
    let [lon, lat] = this.clamp(...Car.at(...rear, h, 0, AXLE));
    const s = this.stance(lon, lat, h), step = Math.abs(v * dt);
    if (Math.abs(v) > .01) {
      const wall = s.pitch * Math.sign(v) > .52 || s.z - this.z > .35 + step;                 // a retaining wall or steps ahead
      if (wall || (this.blocked(lon, lat, h) && !this.blocked(this.lon, this.lat, this.h))) {
        this.v = Math.abs(v) > 3 ? -v * .22 : 0;                                               // bump back a little
        this.settle(this.stance(this.lon, this.lat, this.h), dt);
        return;
      }
    }
    this.turned += v * dt / .33;
    Object.assign(this, { lon, lat, h, v });
    this.settle(s, dt);
  }

  /** Wheels keep to the ground; over a crest or an edge the car falls for a moment. */
  settle(s, dt) {
    const fall = this.z + (this.vz - 11 * dt) * dt;
    if (fall > s.z + .02) { this.vz -= 11 * dt; this.z = fall; } else {
      this.vz = Math.max(-9, Math.min(5, this.v * Math.tan(this.pitch)));      // from the slope, so that a kerb does not throw it up
      this.z += (s.z - this.z) * ease(16, dt);
    }
    const k = ease(9, dt);                                      // in a bend the body leans to the outside
    this.pitch += (s.pitch - this.pitch) * k; this.roll += (s.roll - .0016 * this.v * Math.abs(this.v) * (this.angle ?? 0) - this.roll) * k;
  }

  sync() {
    const p = Cartesian3.fromDegrees(this.lon, this.lat, this.z + .015);
    Cesium.Transforms.eastNorthUpToFixedFrame(p, Cesium.Ellipsoid.WGS84, this.M);
    Cartesian3.clone(p, this.sphere.center);
    this.data.set([0, 0, 0, this.h, 1, this.turned, this.pitch, this.roll, PAINTS[this.style % PAINTS.length], this.angle ?? 0, 0, 0]);
    this.fresh = false;
  }

  _init(context) {
    const B = Cesium.Buffer, S = Cesium.BufferUsage.STATIC_DRAW, F = Cesium.ComponentDatatype.FLOAT;
    this.ivb = B.createVertexBuffer({ context, typedArray: this.data, usage: Cesium.BufferUsage.DYNAMIC_DRAW });
    this.program = Cesium.ShaderProgram.fromCache({ context, vertexShaderSource: new Cesium.ShaderSource({ sources: [CAR_VS] }), fragmentShaderSource: new Cesium.ShaderSource({ sources: [CAR_FS] }),
      attributeLocations: { position: 0, normal: 1, part: 2, place: 3, look: 4, tint: 5 } });
    const renderState = Cesium.RenderState.fromCache({ depthTest: { enabled: true }, depthMask: true, cull: { enabled: false }, blending: Cesium.BlendingState.ALPHA_BLEND });
    this.commands = CAR_TYPES.map((type) => {
      const mesh = carBody(type), vb = B.createVertexBuffer({ context, typedArray: mesh.vertices, usage: S });
      const v = (index, n, off) => ({ index, vertexBuffer: vb, componentsPerAttribute: n, componentDatatype: F, offsetInBytes: off, strideInBytes: 40 });
      const p = (index, off) => ({ index, vertexBuffer: this.ivb, componentsPerAttribute: 4, componentDatatype: F, offsetInBytes: off, strideInBytes: 4 * STRIDE, instanceDivisor: 1 });
      const uniforms = Object.fromEntries(Object.entries(mesh.info).map(([k, a]) => { const q = new Cesium.Cartesian4(...a); return [k, () => q]; }));
      return new Cesium.DrawCommand({ owner: this, modelMatrix: this.M, boundingVolume: this.sphere, primitiveType: Cesium.PrimitiveType.TRIANGLES,
        vertexArray: new Cesium.VertexArray({ context, indexBuffer: B.createIndexBuffer({ context, typedArray: mesh.indices, usage: S, indexDatatype: Cesium.IndexDatatype.UNSIGNED_SHORT }),
          attributes: [v(0, 3, 0), v(1, 3, 12), v(2, 4, 24), p(3, 0), p(4, 16), p(5, 32)] }),
        count: mesh.indices.length, instanceCount: 1, shaderProgram: this.program, renderState, uniformMap: { u_sun: () => this.sun, ...uniforms }, pass: Cesium.Pass.OPAQUE, castShadows: false, receiveShadows: false, cull: true });
    });
  }

  update(frame) {
    if (!this.show || !frame.passes.render) return;
    if (!this.commands) this._init(frame.context);
    if (!this.fresh) { this.ivb.copyFromArrayView(this.data); this.fresh = true; }
    const R = Matrix4.getMatrix3(this.M, new Cesium.Matrix3());
    Cesium.Matrix3.multiplyByVector(Cesium.Matrix3.transpose(R, R), frame.context.uniformState.sunDirectionWC, this.sun);
    frame.commandList.push(this.commands[this.style % CAR_TYPES.length]);
  }

  isDestroyed() { return false; }
  destroy() { for (const c of this.commands ?? []) c.vertexArray.destroy(); this.program?.destroy(); return Cesium.destroyObject(this); }

  /** Camera behind the car, or on the bonnet. `yaw`, `pitch` = where the driver looks, relative to the car. */
  camera(yaw, pitch, dist, inside, blocked) {
    if (inside) {
      const h = this.h + yaw;
      const [lon, lat] = Car.at(this.lon, this.lat, this.h, 0, 1.32);
      this.viewer.camera.setView({ destination: Cartesian3.fromDegrees(lon, lat, this.z + 1.34 + 1.32 * Math.sin(this.pitch)), orientation: { heading: h, pitch: pitch + .10 + this.pitch * Math.cos(yaw), roll: this.roll * Math.cos(yaw) } });
      return;
    }
    const h = this.viewH + yaw, cp = Math.cos(pitch), up = 1.55, now = performance.now(), dt = Math.min(.1, (now - (this.seen ?? now)) / 1000);
    this.seen = now;
    let d = dist;
    for (let k = 1; k <= 8; k++) if (blocked(...Car.at(this.lon, this.lat, h, 0, -cp * dist * k / 8))) { d = Math.max(2.6, dist * (k - 1) / 8); break; }
    this.boom ??= d; this.boom += (d - this.boom) * ease(d < this.boom ? 14 : 2.5, dt);
    const [lon, lat] = Car.at(this.lon, this.lat, h, 0, -cp * this.boom), z = Math.max(this.viewZ + up - Math.sin(pitch) * this.boom, footing(this.dem, lon, lat) + .5);
    this.viewer.camera.setView({ destination: Cartesian3.fromDegrees(lon, lat, z), orientation: { heading: h, pitch, roll: 0 } });
  }
}
export { wrap };
