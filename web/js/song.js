// "KISS N TELL" by aespa for the dancers inside the main gate: sound only. It starts by itself when somebody comes near and
// stops when they leave. The recording is not part of this site: it is streamed by YouTube's player, which stays out of sight
// behind the scene. The dance follows its clock, and it sounds as if it came from the speaker between the four: a YouTube
// player only offers its volume, so there is no left and right. M (or the Sound button) switches it off and on.
import { SONG } from "./actors.js";

const VIDEO = "P7b2BdGBzQs";                       // aespa, "KISS N TELL" (English version), The Wonderful World of Disney: Holiday Spectacular; channel @Disney
const NEAR = 20, FAR = 50;                         // it starts at NEAR and has faded out at FAR (metres)

let api = null;
const youtube = () => api ??= new Promise((done, fail) => {
  if (window.YT?.Player) { done(window.YT); return; }
  const before = window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady = () => { before?.(); done(window.YT); };
  const s = document.createElement("script");
  s.src = "https://www.youtube.com/iframe_api"; s.onerror = () => { api = null; fail(new Error("YouTube is not reachable")); };
  document.head.append(s);
});

export class StageSong {
  constructor(actors) {
    this.actors = actors; this.button = document.getElementById("walkSound"); this.clock = null;
    this.on = false;                               // somebody is near enough
    this.muted = false;                            // switched off by the visitor
    this.failed = false;                           // not playable: silent until they come back
    this.button.addEventListener("click", () => { this.mute(); this.button.blur(); });
    addEventListener("keydown", (e) => { if (e.code === "KeyM" && !e.repeat && document.body.classList.contains("walking")) this.mute(); });
    actors.song = () => this.time();
    this.timer = setInterval(() => this.watch(), 250);
  }

  /** Seconds into the recording while it plays, otherwise null. getCurrentTime() moves in steps, so it is carried on in between. */
  time() {
    if (this.player?.getPlayerState?.() !== 1) { this.clock = null; return null; }
    const t = this.player.getCurrentTime(), now = performance.now() / 1000, c = this.clock;
    if (!c || Math.abs(t - (c.t + now - c.at)) > .3) this.clock = { t, at: now, seen: t };
    else if (t !== c.seen) { c.t += now - c.at; c.at = now; c.t += (t - c.t) * .25; c.seen = t; }
    return this.clock.t + now - this.clock.at;
  }

  async start() {
    this.on = true; this.tried = performance.now();
    if (this.player) { this.player.playVideo?.(); return; }
    if (this.loading) return;
    this.loading = true;
    try {
      const YT = await youtube();
      this.player = new YT.Player("songFrame", { host: "https://www.youtube-nocookie.com", width: 200, height: 200, videoId: VIDEO,
        playerVars: { autoplay: 0, controls: 0, disablekb: 1, playsinline: 1, rel: 0, loop: 1, playlist: VIDEO, origin: location.origin },
        events: {
          onReady: (e) => { e.target.setVolume(this.volume = this.loudness(this.distance())); if (this.on) e.target.playVideo(); },
          onError: () => this.fail("this video cannot be played here") } });
    } catch (e) { this.fail(e.message); }
    this.loading = false;
  }

  stop() { this.on = false; this.player?.pauseVideo?.(); }

  mute() {
    this.muted = !this.muted;
    this.button.classList.toggle("off", this.muted); this.button.setAttribute("aria-pressed", String(!this.muted));
    if (this.muted) this.stop(); else this.watch();
  }

  /** No song: the dancers carry on at the same tempo. */
  fail(why) { console.warn("song unavailable:", why); this.stop(); this.failed = true; }

  distance() { return window.Cesium.Cartesian3.distance(this.actors.viewer.camera.positionWC, this.actors.stage); }

  /** How loud the speaker is where the camera stands (0-100): like a real one it falls off with distance, and is softer behind your back. */
  loudness(d) {
    const { Cartesian3 } = window.Cesium, cam = this.actors.viewer.camera, to = Cartesian3.subtract(this.actors.stage, cam.positionWC, new Cartesian3());
    const facing = Cartesian3.dot(Cartesian3.normalize(to, to), cam.directionWC);
    const fall = d < 5 ? 1 : (5 / d) ** .75, edge = Math.min(1, Math.max(0, (FAR - d) / 20));
    return Math.round(100 * fall * edge * (.86 + .14 * facing));
  }

  watch() {
    const d = this.distance();
    if (d > FAR || !this.actors.show) { this.failed = false; if (this.on) this.stop(); return; }
    if (this.on) {
      const v = this.loudness(d), state = this.player?.getPlayerState?.();
      if (v !== this.volume) this.player?.setVolume?.(this.volume = v);
      // a browser may hold the sound back until the first click or key: ask again
      if (state != null && ![1, 3].includes(state) && performance.now() - this.tried > 2000) { this.tried = performance.now(); this.player.playVideo(); }
    } else if (!this.failed && !this.muted && d < NEAR) this.start();
  }
}
