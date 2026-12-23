// Animated characters: the walker you control, the dancers inside the main gate and four animals.
// People share the motion clips of web/data/actors (scripts/build_actors.py); animals are small models whose parts
// (legs, head, tail) or built-in clips move. Everything loads when it is first needed and only moves near the camera.
import { fetchGz } from "./terrain.js";
import { footing } from "./curbs.js";
import { Car, wrap } from "./drive.js";

const Cesium = window.Cesium;
const { Cartesian3, Matrix4 } = Cesium;
const NEAR = 170, LOAD = 210, FRAME_MS = 33;

const PLAYER = "student", PUMP = new Matrix4();

/** Sun plus an even sky light, so faces turned away from the sun stay readable. */
const soft = (sky) => new Cesium.ImageBasedLighting({ imageBasedLightingFactor: new Cesium.Cartesian2(1, .25),
  sphericalHarmonicCoefficients: [new Cartesian3(sky, sky * 1.01, sky * 1.04), ...Array.from({ length: 8 }, () => new Cartesian3())] });

// ------------------------------------------------------------------ quaternions [x, y, z, w] in flat arrays
const qmul = (o, a, b) => {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  o[0] = aw * bx + ax * bw + ay * bz - az * by; o[1] = aw * by - ax * bz + ay * bw + az * bx;
  o[2] = aw * bz + ax * by - ay * bx + az * bw; o[3] = aw * bw - ax * bx - ay * by - az * bz;
  return o;
};
const conj = (q) => [-q[0], -q[1], -q[2], q[3]];
const rotate = (q, v) => {
  const tx = 2 * (q[1] * v[2] - q[2] * v[1]), ty = 2 * (q[2] * v[0] - q[0] * v[2]), tz = 2 * (q[0] * v[1] - q[1] * v[0]);
  return [v[0] + q[3] * tx + q[1] * tz - q[2] * ty, v[1] + q[3] * ty + q[2] * tx - q[0] * tz, v[2] + q[3] * tz + q[0] * ty - q[1] * tx];
};
const trs = (t, q, out) => Matrix4.fromTranslationQuaternionRotationScale(new Cartesian3(...t), new Cesium.Quaternion(...q), Cartesian3.ONE, out ?? new Matrix4());

/** Motion clips and skeletons: { fps, clips, rigs, sample(name, time, pose) }. */
let clipsReady = null;
export function loadClips(base) {
  return clipsReady ??= (async () => {
    const [meta, buf] = await Promise.all([fetch(`${base}/actors.json`).then((r) => r.json()), fetchGz(`${base}/clips.bin.gz`)]);
    const S = meta.stride, d = new Int16Array(buf);                       // stored as differences between frames
    for (let k = S; k < d.length; k++) d[k] += d[k - S];
    meta.length = (name) => meta.clips[name].n / meta.fps;
    /** pose = Float32Array(stride): 22 rotations away from the T-pose, hips x y z (leg lengths), foot clearance */
    meta.sample = (name, time, pose) => {
      const c = meta.clips[name], f = time * meta.fps;
      let i = Math.floor(f), j = i + 1;
      const u = f - i;
      if (c.loop) { i %= c.n; j %= c.n; } else { i = Math.min(i, c.n - 1); j = Math.min(j, c.n - 1); }
      const a = (c.at + i) * S, b = (c.at + j) * S;
      for (let k = 0; k < 88; k += 4) {
        const s = d[a + k] * d[b + k] + d[a + k + 1] * d[b + k + 1] + d[a + k + 2] * d[b + k + 2] + d[a + k + 3] * d[b + k + 3] < 0 ? -u : u;
        for (let q = 0; q < 4; q++) pose[k + q] = (d[a + k + q] * (1 - u) + d[b + k + q] * s) / 32767;
      }
      for (let k = 88; k < S; k++) pose[k] = (d[a + k] * (1 - u) + d[b + k] * u) / 8000;
      return pose;
    };
    return meta;
  })();
}

/** One person: a glTF model posed from the shared clips. Model axes: y up, z forward. */
export class Person {
  constructor(scene, base, clips, name) {
    Object.assign(this, { scene, clips, name, rig: clips.rigs[name], ready: false, clip: "idle", time: 0, rate: 1, fade: 1, fadeTime: .2, show: true });
    const S = clips.stride;
    this.pose = new Float32Array(S); this.from = new Float32Array(S); this.now = new Float32Array(S);
    this.loading = Cesium.Model.fromGltfAsync({ url: `${base}/${name}.glb`, upAxis: Cesium.Axis.Y, forwardAxis: Cesium.Axis.Z, show: false, shadows: Cesium.ShadowMode.CAST_ONLY,
      imageBasedLighting: soft(.56) }).then((m) => {
      this.model = scene.primitives.add(m);
      return new Promise((res) => { m.readyEvent.addEventListener(() => { this._bind(); res(this); }); scene.requestRender(); });
    });
  }

  _bind() {
    const { rig } = this, get = (n) => this.model.getNode(n);
    this.nodes = rig.bones.map(get);
    this.mats = rig.bones.map(() => new Matrix4());
    this.fingers = Object.entries(rig.fingers).map(([n, q]) => ({ name: n, node: get(n), rest: q, first: /01|1$/.test(n) && !/[_a-z]0[23]/.test(n) })).filter((f) => f.node);
    this.fingerT = this.fingers.map((f) => Matrix4.getTranslation(f.node.originalMatrix, new Cartesian3()));
    this.curl(0.28);
    this.ready = true;
    this.apply();
    this.model.show = this.show;
  }

  /** The dancers' hands: curl of the fingers and of the index finger, left and right. */
  hands(cl, il, cr, ir) {
    this.curled = null;
    this.fingers?.forEach((f, k) => {
      const left = f.name.endsWith("_l"), index = f.name.startsWith("index"), a = (left ? (index ? il : cl) : (index ? ir : cr)) * 1.35;
      const t = this.fingerT[k];
      f.node.matrix = trs([t.x, t.y, t.z], qmul([], f.rest, [Math.sin(a / 2), 0, 0, Math.cos(a / 2)]));
    });
  }

  /** 0 = open hand, 1 = fist. Fingers bend about the axis across the palm. */
  curl(amount) {
    if (this.curled === amount || !this.fingers) return;
    this.curled = amount;
    const ue = this.name !== PLAYER;
    this.fingers.forEach((f, k) => {
      const a = amount * 1.35, s = Math.sin(a / 2), bend = ue ? [s, 0, 0, Math.cos(a / 2)] : [0, 0, s, Math.cos(a / 2)];
      const t = this.fingerT[k];
      f.node.matrix = trs([t.x, t.y, t.z], qmul([], f.rest, bend));
    });
  }

  play(name, { rate = 1, fade = .18, at = 0, restart = true } = {}) {
    if (this.clip === name && !restart) { this.rate = rate; return; }
    this.from.set(this.now); this.fade = 0; this.fadeTime = fade;
    this.clip = name; this.time = at; this.rate = rate;
  }

  get done() { return !this.clips.clips[this.clip].loop && this.time >= this.clips.length(this.clip); }

  step(dt) {
    this.time += dt * this.rate;
    if (this.clips.clips[this.clip].loop) this.time %= this.clips.length(this.clip);
    this.fade = Math.min(1, this.fade + dt / this.fadeTime);
    this.apply();
  }

  apply() {
    if (!this.nodes) return;
    const { rig, pose, now, from } = this;
    this.clips.sample(this.clip, this.time, pose);
    const u = this.fade * this.fade * (3 - 2 * this.fade);
    for (let k = 0; k < 88; k += 4) {
      const s = u < 1 && from[k] * pose[k] + from[k + 1] * pose[k + 1] + from[k + 2] * pose[k + 2] + from[k + 3] * pose[k + 3] < 0 ? -1 : 1;
      let l = 0;
      for (let q = 0; q < 4; q++) { now[k + q] = u < 1 ? from[k + q] * (1 - u) * s + pose[k + q] * u : pose[k + q]; l += now[k + q] ** 2; }
      l = Math.sqrt(l) || 1;
      for (let q = 0; q < 4; q++) now[k + q] /= l;
    }
    for (let k = 88; k < now.length; k++) now[k] = u < 1 ? from[k] * (1 - u) + pose[k] * u : pose[k];
    // world rotation of every bone, then its position along the chain
    const W = [], P = [], [rq, rt] = rig.root;
    const hips = [now[88] * rig.leg, 0, now[90] * rig.leg];
    for (let b = 0; b < 22; b++) {
      W[b] = qmul([], now.subarray(4 * b, 4 * b + 4), rig.base[b]);
      const p = rig.parent[b];
      if (p < 0) P[b] = hips; else { const o = rotate(W[p], rig.offset[b]); P[b] = [P[p][0] + o[0], P[p][1] + o[1], P[p][2] + o[2]]; }
    }
    // hips height: the lowest foot sits where the clip has it
    const low = Math.min(P[16][1] - rig.feet[0], P[17][1] - rig.feet[1], P[20][1] - rig.feet[2], P[21][1] - rig.feet[3]);
    const lift = now[91] * rig.leg - low;
    this.lift = lift;
    for (let b = 0; b < 22; b++) {
      const p = rig.parent[b], q = p < 0 ? qmul([], conj(rq), W[b]) : qmul([], conj(W[p]), W[b]);
      const t = p < 0 ? rotate(conj(rq), [hips[0] - rt[0], lift - rt[1], hips[2] - rt[2]]) : rig.offset[b];
      trs(t, q, this.mats[b]);
      if (this.nodes[b]) this.nodes[b].matrix = this.mats[b];
    }
  }

  /** Stand at lon, lat, ellipsoidal height, facing `heading` (radians clockwise from north). */
  place(lon, lat, h, heading) {
    if (!this.model) return;
    this.model.modelMatrix = standing(lon, lat, h, heading, this.model.modelMatrix);
  }

  set visible(on) { this.show = on; if (this.model && this.ready) this.model.show = on; }
}

/** Model matrix for a y-up, z-forward glTF. Cesium turns glTF axes so that model z (forward) becomes its x axis (east). */
function standing(lon, lat, h, heading, out) {
  const p = Cartesian3.fromDegrees(lon, lat, h);
  return Cesium.Transforms.headingPitchRollToFixedFrame(p, new Cesium.HeadingPitchRoll(heading - Math.PI / 2, 0, 0), Cesium.Ellipsoid.WGS84, Cesium.Transforms.eastNorthUpToFixedFrame, out);
}

// ------------------------------------------------------------------ dancers and animals
const M_LAT = 1 / 110950, M_LON = 1 / 88620;
/** aespa, "KISS N TELL": 126 beats a minute; `first` is the time in the recording where the kick drum starts, on beat one of a bar
 *  (both measured by listening to the video once). The routine begins there. */
export const SONG = { bpm: 126, first: 22.74 };
// 산타 girls: a diamond on the paving just inside the main gate, turned to the people coming in
const DANCERS = [["noelle", 0, 1.2], ["holly", -1.9, 0], ["ruby", 1.9, 0], ["snow", 0, -1.6]];
const STAGE = { lon: 127.07872, lat: 37.24720, heading: -0.35 };
const ANIMALS = {
  cat: { name: "Cat", home: [127.08022, 37.24102], r: 5, speed: .42, says: "by the library steps" },
  rabbit: { name: "Rabbit", home: [127.07838, 37.24668], r: 4.5, speed: 1.1, says: "on the lawn of Renaissance Park" },
  duck: { name: "Duck", water: true, r: 5.5, speed: .33, says: "on the amphitheatre pond" },
  goat: { name: "Goat", home: [127.08035, 37.24312], r: 6, speed: .55, says: "on the grass beside the Peace Hall" },
};

/** Everything alive that is not the player. A scene primitive only in the sense of update(). */
export class ActorLayer {
  constructor(viewer, dem, base, details, { insideBuilding = () => false } = {}) {
    Object.assign(this, { viewer, scene: viewer.scene, dem, base, show: true, moving: true, near: false, girls: [], animals: [], last: 0, inside: insideBuilding });
    this.stage = Cartesian3.fromDegrees(STAGE.lon, STAGE.lat, footing(dem, STAGE.lon, STAGE.lat));
    const pond = details?.theatre?.pond;
    for (const [kind, a] of Object.entries(ANIMALS)) {
      let home = a.home, z = null;
      if (a.water) {
        if (!pond?.coords?.length) continue;
        home = [0, 1].map((k) => pond.coords.slice(0, -1).reduce((s, q) => s + q[k], 0) / (pond.coords.length - 1));
        z = pond.ground_mean_m + 0.45 + dem.geoidN(...home);
      }
      this.animals.push({ kind, ...a, home, z, at: Cartesian3.fromDegrees(...home, z ?? footing(dem, ...home)), lon: home[0], lat: home[1], h: 1, goal: null, wait: 1, t: 0 });
    }
    this.stop = this.scene.preUpdate.addEventListener(() => this.tick());
    this.timer = setInterval(() => { if (this.show && this.moving && this.near && !document.hidden) this.scene.requestRender(); }, FRAME_MS);
  }

  tick() {
    const now = performance.now(), dt = Math.min(.1, (now - this.last) / 1000);
    if (dt < .015) return;
    this.last = now;
    const eye = this.viewer.camera.positionWC, d = Cartesian3.distance(eye, this.stage);
    this.near = this.show && d < NEAR;
    if (this.show && d < LOAD && !this.asked) this.loadGirls();
    // poses cost time (a skeleton of 50 bones each): only while the four are in the picture
    const seen = d < 12 || this.scene.frameState.cullingVolume.computeVisibility(this.around ??= new Cesium.BoundingSphere(this.stage, 6)) !== Cesium.Intersect.OUTSIDE;
    for (const g of this.girls) {
      g.visible = this.show && d < LOAD;
      if (g.ready && this.moving && d < NEAR && seen) this.dance(g, dt);
    }
    if (this.speaker) {
      this.speaker.model.show = this.show && d < LOAD;
      if (this.moving && d < NEAR) this.pump(this.song?.() != null ? 1 : .25);
    }
    for (const a of this.animals) {
      const q = Cartesian3.distance(eye, a.at);
      if (this.show && q < 160 && !a.asked) this.loadAnimal(a);
      if (a.model) a.model.show = this.show && q < 260;
      if (a.model && a.bound && this.show && q < 90) { this.near = true; if (this.moving) this.roam(a, dt); }
    }
  }

  async loadGirls() {
    this.asked = true;
    this.loadSpeaker();
    try {
      const clips = await loadClips(this.base);
      this.girls = DANCERS.map(([n, x, y], k) => {
        const g = new Person(this.scene, this.base, clips, n), c = Math.cos(STAGE.heading), s = Math.sin(STAGE.heading);
        const lon = STAGE.lon + (x * c + y * s) * M_LON, lat = STAGE.lat + (y * c - x * s) * M_LAT;
        g.late = k * .5;
        g.loading.then(() => { g.place(lon, lat, footing(this.dem, lon, lat), STAGE.heading); g.play("kiss", { fade: .01 }); g.step(.02); this.scene.requestRender(); })
          .catch((e) => console.warn("dancer unavailable", n, e));
        return g;
      });
    } catch (e) { console.warn("dancers unavailable", e); }
  }

  /** All four follow one beat: that of the song while it plays (js/song.js), otherwise a clock at the same tempo. */
  dance(g, dt) {
    const { kiss } = g.clips, playing = this.song?.();
    if (g === this.girls.find((q) => q.ready)) {
      const beat = playing != null ? (playing - SONG.first) * SONG.bpm / 60 : null;
      if (beat == null) this.beat = (this.beat ?? 0) + dt * SONG.bpm / 60;
      else {                                                            // follow the player smoothly; jump when somebody seeks
        const d = beat - (this.beat = (this.beat ?? beat) + dt * SONG.bpm / 60);
        this.beat += Math.abs(d) > 1 ? d : d * Math.min(1, dt * 5);
      }
    }
    const at = (((this.beat - g.late * this.canon(this.beat)) % kiss.beats) + kiss.beats) % kiss.beats;
    g.time = at / kiss.beats * g.clips.length("kiss");
    g.fade = 1; g.apply();
    const n = kiss.fingers.length / 4, k = Math.floor(at / kiss.beats * n) % n;
    if (g.shape !== k) { g.shape = k; g.hands(...kiss.fingers.slice(4 * k, 4 * k + 4)); }
  }

  /** The speaker in the middle of the four; the song comes from here (js/song.js). */
  async loadSpeaker() {
    try {
      const { lon, lat, heading } = STAGE, m = await Cesium.Model.fromGltfAsync({ url: `${this.base}/speaker.glb`, upAxis: Cesium.Axis.Y, forwardAxis: Cesium.Axis.Z, show: false,
        shadows: Cesium.ShadowMode.CAST_ONLY, imageBasedLighting: soft(.6), modelMatrix: standing(lon, lat, footing(this.dem, lon, lat), heading) });
      this.scene.primitives.add(m);
      m.readyEvent.addEventListener(() => {
        this.speaker = { model: m, cones: ["cone_low", "cone_high"].map((n) => { const node = m.getNode(n); return { node, rest: Matrix4.clone(node.originalMatrix) }; }), glow: m.getNode("glow") };
        this.scene.requestRender();
      });
      this.scene.requestRender();
    } catch (e) { console.warn("speaker unavailable", e); }
  }

  /** The woofers push out on every beat, a little on the half beats, and the rings light up with them. */
  pump(loud) {
    const s = this.speaker, b = (((this.beat ?? 0) % 1) + 1) % 1, hit = loud * (Math.exp(-b * 6) + .35 * Math.exp(-(((b + .5) % 1)) * 9));
    s.cones.forEach((c, k) => { c.node.matrix = Matrix4.multiply(c.rest, trs([0, 0, (k ? .012 : .02) * hit], [0, 0, 0, 1], PUMP), c.pumped ??= new Matrix4()); });
    s.glow.show = loud < .5 || hit > .16;
  }

  /** People do not walk through the speaker. */
  solid(lon, lat) {
    return !!this.speaker && this.show && Math.hypot((lon - STAGE.lon) / M_LON, (lat - STAGE.lat) / M_LAT) < .55;
  }

  /** In the pointing phrase the four come in one after the other. */
  canon(beat) {
    const b = ((beat % 64) + 64) % 64;
    return Math.max(0, Math.min(1, b - 47, 53 - b));
  }

  async loadAnimal(a) {
    a.asked = true;
    try {
      const m = a.model = this.scene.primitives.add(await Cesium.Model.fromGltfAsync({ url: `${this.base}/${a.kind}.glb`, upAxis: Cesium.Axis.Y, forwardAxis: Cesium.Axis.Z,
        id: { kind: "animal", props: { name: a.name, says: a.says } }, imageBasedLighting: soft(.5) }));
      m.readyEvent.addEventListener(() => {
        m.activeAnimations.animateWhilePaused = true;
        a.parts = {};
        for (const n of ["leg_fl", "leg_fr", "leg_bl", "leg_br", "head", "tail", "body"]) { let q; try { q = m.getNode(n); } catch { /* cat: skinned */ } if (q) a.parts[n] = { node: q, rest: Matrix4.clone(q.originalMatrix) }; }
        a.bound = true;
        this.roam(a, 0);
      });
      this.scene.requestRender();
    } catch (e) { console.warn("animal unavailable", a.kind, e); }
  }

  clip(a, name) {
    if (a.playing === name || a.kind !== "cat") return;
    a.playing = name;
    a.model.activeAnimations.removeAll();
    try { a.model.activeAnimations.add({ name, loop: Cesium.ModelAnimationLoop.REPEAT, animationTime: () => a.t / a.length }); a.length = 1; const q = a.model.activeAnimations.get(0); a.length = q.localStopTime - q.localStartTime || 1; } catch { /* clip missing */ }
  }

  /** Wander to a random spot near home, pause, go on. */
  roam(a, dt) {
    a.t += dt;
    if (a.wait > 0) {
      a.wait -= dt;
      if (a.wait <= 0) {
        for (let k = 0; k < 8 && !a.goal; k++) {
          const q = Math.random() * 6.283, r = a.r * Math.sqrt(Math.random()), g = [a.home[0] + Math.cos(q) * r * M_LON, a.home[1] + Math.sin(q) * r * M_LAT];
          if (!this.inside(...g)) a.goal = g;
        }
      }
    }
    let go = 0;
    if (a.goal) {
      const e = (a.goal[0] - a.lon) / M_LON, n = (a.goal[1] - a.lat) / M_LAT, l = Math.hypot(e, n);
      if (l < .15) { a.goal = null; a.wait = a.water ? 1 + 3 * Math.random() : 3 + 7 * Math.random(); a.mood = Math.random(); } else {
        const want = Math.atan2(e, n), turn = Math.atan2(Math.sin(want - a.h), Math.cos(want - a.h));
        a.h += turn * Math.min(1, dt * 3);
        go = Math.max(0, Math.cos(turn)) * a.speed;
        a.lon += Math.sin(a.h) * go * dt * M_LON; a.lat += Math.cos(a.h) * go * dt * M_LAT;
      }
    }
    const T = a.t, hop = a.kind === "rabbit" && go > .05 ? Math.abs(Math.sin(T * 7)) : 0;
    const z = a.z != null ? a.z - .10 + .015 * Math.sin(T * 1.7) : footing(this.dem, a.lon, a.lat) + .13 * hop;
    a.model.modelMatrix = standing(a.lon, a.lat, z, a.h, a.model.modelMatrix);
    if (a.kind === "cat") return this.clip(a, go > .05 ? "Walk" : a.mood < .3 ? "Lick" : a.mood < .6 ? "Sit" : a.mood < .8 ? "Loaf" : "Idle");
    const swing = (n, x, y = 0) => {
      const p = a.parts[n];
      if (!p) return;
      const r = Matrix4.fromRotation(Cesium.Matrix3.multiply(Cesium.Matrix3.fromRotationY(y), Cesium.Matrix3.fromRotationX(x), new Cesium.Matrix3()));
      p.node.matrix = Matrix4.multiply(p.rest, r, new Matrix4());
    };
    if (a.kind === "goat") {
      const s = go > .05 ? .42 * Math.sin(T * 6.4) : 0;
      swing("leg_fl", s); swing("leg_br", s); swing("leg_fr", -s); swing("leg_bl", -s);
      const graze = !a.goal && a.mood > .35;
      a.nod = (a.nod ?? 0) + ((graze ? .95 + .06 * Math.sin(T * 5) : .06 * Math.sin(T * 1.3)) - (a.nod ?? 0)) * Math.min(1, dt * 2.5);
      swing("head", a.nod, graze ? 0 : .3 * Math.sin(T * .5)); swing("tail", 0, .5 * Math.sin(T * 9) * (Math.sin(T * .7) > .5 ? 1 : 0));
    } else if (a.kind === "rabbit") {
      swing("leg_bl", go > .05 ? .8 * hop - .25 : 0); swing("leg_br", go > .05 ? .8 * hop - .25 : 0); swing("leg_fl", -.7 * hop); swing("leg_fr", -.7 * hop);
      swing("head", !a.goal ? .12 + .05 * Math.sin(T * 9) * (Math.sin(T * .8) > 0 ? 1 : 0) : -.1, !a.goal ? .35 * Math.sin(T * .6) : 0);
    } else {
      swing("head", !a.goal && a.mood > .55 ? .9 + .1 * Math.sin(T * 4) : .06 * Math.sin(T * 2.4), .3 * Math.sin(T * .8)); swing("tail", 0, .3 * Math.sin(T * 7) * (Math.sin(T * .9) > .6 ? 1 : 0));
    }
  }
}

// ------------------------------------------------------------------ the player
const ACTIONS = {
  Space: "jump", KeyJ: "punch", KeyK: "kick", KeyF: "flykick", KeyB: "backflip", KeyG: "wave", KeyH: "bow",
  Digit1: "dance1", Digit2: "dance2", Digit3: "dance3", Digit4: "dance4", Digit5: "dance5",
};
const FISTS = /punch|kick/;

/** Third-person control: call tick(dt, keys, look) every frame while active. Positions in degrees, heading in radians. */
export class Player {
  constructor(viewer, dem, base, { blocked, clamp, solid = () => false, obstacle = () => false, onDrive = () => {} }) {
    Object.assign(this, { viewer, scene: viewer.scene, dem, base, blocked, clamp, stops: (a, b) => blocked(a, b) || solid(a, b), lon: 0, lat: 0, h: 0, yaw: 0, pitch: -.16, dist: 5, speed: 0, person: null, active: false, first: false, queue: 0, driving: false, car: null, onDrive,
      obstacle: (a, b) => blocked(a, b) || obstacle(a, b) });
  }

  async load() {
    const p = new Person(this.scene, this.base, await loadClips(this.base), PLAYER);
    await p.loading;
    this.person = p;
    this.sync();
    this.scene.requestRender();
  }

  start(lon, lat, heading) {
    Object.assign(this, { lon, lat, h: heading, yaw: heading, pitch: -.02, speed: 0, active: true });
    this.z = footing(this.dem, lon, lat);
    if (!this.person && !this.asked) { this.asked = true; this.load().catch((e) => console.warn("player unavailable", e)); }
    this.sync();
  }

  stop() {
    this.active = false;
    if (this.driving) { this.driving = false; this.onDrive(false); }
    if (this.car) this.car.show = false;
    if (this.person) this.person.visible = false;
  }

  /** E: get into the car (it comes to you when it is not beside you) or out of it. Returns false when there is no room. */
  ride() {
    if (!this.active) return true;
    if (this.driving) {
      const c = this.car, spots = [[-1.75, .2], [1.75, .2], [0, -3.4], [0, 3.4]].map(([x, y]) => Car.at(c.lon, c.lat, c.h, x, y));
      [this.lon, this.lat] = spots.find((p) => !this.stops(...p)) ?? spots[0];
      Object.assign(this, { h: c.h, speed: 0, z: footing(this.dem, this.lon, this.lat), driving: false, pitch: -.1 });
      c.v = 0; this.person?.play("idle", { fade: .01 });
    } else {
      const c = this.car ??= new Car(this.viewer, this.dem, { hit: this.obstacle, clamp: this.clamp });
      if (c.distance(this.lon, this.lat) > 6) { c.show = false; if (!c.spawn(this.lon, this.lat, this.yaw)) return false; }
      c.settled();
      Object.assign(this, { driving: true, speed: 0, turn: wrap(this.yaw - c.h), idle: 1, pitch: -.17 });
    }
    this.onDrive(this.driving);
    this.sync();
    return true;
  }

  /** The drive: the view swings back behind the car when the mouse rests. */
  drive(dt, { fwd, side, run, brake, dx, dy }) {
    const c = this.car;
    c.drive(dt, { throttle: fwd, steer: side, boost: run, brake });
    this.idle = dx || dy ? 0 : this.idle + dt;
    this.turn = wrap(this.turn + dx * .0028); this.pitch = Math.min(.5, Math.max(-1.2, this.pitch - dy * .0024));
    if (this.idle > .7) { const k = 1 - Math.exp(-dt * (1 + Math.min(4, Math.abs(c.v) / 4))); this.turn -= this.turn * k; this.pitch += (-.17 - this.pitch) * k * .5; }
    this.lon = c.lon; this.lat = c.lat; this.z = c.z; this.h = c.h; this.yaw = c.viewH + this.turn;
    this.sync();
  }

  /** A key press or on-screen button: "jump", "punch", "dance1" ... */
  act(name) {
    const p = this.person;
    if (!p?.ready || !this.active || this.driving) return;
    const busy = !p.clips.clips[p.clip].loop && !p.done;
    if (name === "punch") {
      if (busy && /punch/.test(p.clip)) { this.queue = 1; return; }                           // keep pressing: a combination
      name = "punch1";
    }
    if (busy) return;
    if (p.clip === name && p.clips.clips[name].loop) { p.play("idle"); return; }              // the same dance key stops it
    p.play(name, { fade: name === "jump" ? .1 : .16 });
    this.root = [0, 0];
  }

  key(code) { if (ACTIONS[code]) { this.act(ACTIONS[code]); return true; } return false; }

  move(de, dn) {
    const step = (lon, lat) => {
      if (this.stops(lon, lat) && !this.stops(this.lon, this.lat)) return false;
      const z = footing(this.dem, lon, lat), run = Math.hypot((lon - this.lon) / M_LON, (lat - this.lat) / M_LAT);
      if (z - this.z > .5 + run * 1.6) return false;                                          // walls and steep cuts
      [this.lon, this.lat] = this.clamp(lon, lat);
      return true;
    };
    return step(this.lon + de * M_LON, this.lat + dn * M_LAT) || step(this.lon + de * M_LON, this.lat) || step(this.lon, this.lat + dn * M_LAT);      // slide along walls
  }

  tick(dt, { fwd = 0, side = 0, run = false, brake = false, dx = 0, dy = 0 }) {
    if (this.driving) { this.drive(dt, { fwd, side, run, brake, dx, dy }); return; }
    this.yaw += dx * .0028; this.pitch = Math.min(.9, Math.max(-1.25, this.pitch - dy * .0024));
    const p = this.person, info = p?.clips.clips[p.clip];
    const acting = p && !info.loop && !p.done, still = acting && p.clip !== "jump";
    const push = Math.min(1, Math.hypot(fwd, side));
    const target = push && !still ? (run ? 6 : 1.8) * push : 0;
    this.speed += (target - this.speed) * Math.min(1, dt * (target > this.speed ? 7 : 10));
    if (push && !still) {
      const want = this.yaw + Math.atan2(side, fwd), turn = Math.atan2(Math.sin(want - this.h), Math.cos(want - this.h));
      this.h += turn * Math.min(1, dt * 10);
    }
    if (this.speed > .02) this.move(Math.sin(this.h) * this.speed * dt, Math.cos(this.h) * this.speed * dt);
    const g = footing(this.dem, this.lon, this.lat);
    this.z += (g - this.z) * Math.min(1, dt * 14);
    if (p?.ready) {
      if (p.done) {
        const next = this.queue && { punch1: "punch2", punch2: "punch3" }[p.clip];
        this.queue = 0;
        this.commit();
        if (next) p.play(next, { fade: .1 }); else p.play("idle", { fade: .22 });
      }
      const free = p.clips.clips[p.clip].loop;
      if (free && this.speed > .25) {
        const kind = this.speed > 2.6 ? "run" : "walk", v = p.clips.clips[kind].speed * p.rig.leg;
        p.play(kind, { rate: Math.min(1.7, Math.max(.6, this.speed / v)), restart: false, fade: .22 });
      } else if (free && (p.clip === "walk" || p.clip === "run")) p.play("idle", { fade: .25 });
      p.curl(FISTS.test(p.clip) ? 1 : .28);
      p.step(dt);
    }
    this.sync();
  }

  /** An action that travelled (flying kick, backflip) leaves the body where it landed. */
  commit() {
    const p = this.person, leg = p.rig.leg, x = p.now[88] * leg, z = p.now[90] * leg;
    if (Math.hypot(x, z) < .08) return;
    this.move(Math.sin(this.h) * z - Math.cos(this.h) * x, Math.cos(this.h) * z + Math.sin(this.h) * x);
    p.now[88] = p.now[90] = 0;
  }

  sync() {
    const p = this.person;
    if (p) { p.visible = this.active && !this.first && !this.driving; p.place(this.lon, this.lat, this.z ?? 0, this.h); }
    if (!this.active) return;
    if (this.driving) { this.car.camera(this.turn, this.pitch, this.dist + 1.6, this.first, this.blocked); return; }
    // camera on a short boom behind the shoulder; it comes closer instead of entering a wall or the ground
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw), cp = Math.cos(this.pitch), eye = this.first ? 1.62 : 1.35;
    let d = this.first ? 0 : this.dist, lon = this.lon, lat = this.lat, h = (this.z ?? 0) + eye;
    const shoulder = this.first ? 0 : .32, bx = this.lon + cy * shoulder * M_LON, by = this.lat - sy * shoulder * M_LAT;
    if (d) {
      for (let k = 1; k <= 8; k++) {
        const q = this.dist * k / 8;
        if (this.blocked(bx - sy * cp * q * M_LON, by - cy * cp * q * M_LAT)) { d = Math.max(.9, q - this.dist / 8 - .1); break; }
      }
      this.boom = Math.min(d, (this.boom ?? d) + .12);                                       // in at once, out smoothly
      lon = bx - sy * cp * this.boom * M_LON; lat = by - cy * cp * this.boom * M_LAT;
      h = Math.max(h + .15 - Math.sin(this.pitch) * this.boom, footing(this.dem, lon, lat) + .35);
    }
    this.viewer.camera.setView({ destination: Cartesian3.fromDegrees(lon, lat, h), orientation: { heading: this.yaw, pitch: this.pitch, roll: 0 } });
  }
}
