import { CONFIG, isMobile } from "./config.js";
import { loadDem, createTerrainProvider, createTerrainMaterial } from "./terrain.js";
import { CampusLayers, loadJSON } from "./layers.js";
import { loadBakedIndex } from "./baked.js";
import { CameraController, MODES } from "./camera.js";
import { Player } from "./actors.js";
import { StageSong } from "./song.js";
import { Sky } from "./sky.js";
import { toEpsg5186, fmtLonLat } from "./geo.js";

const Cesium = window.Cesium;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const setLoading = (t) => { $("#loadingText").textContent = t; };
// stage marks for scripts/bench.py (performance.getEntriesByType("mark"))
const mark = (n) => { try { performance.mark(n); } catch { /* old browsers */ } };
const DATA = "data";
// Light mode (default) opens fast: no shadows or MSAA, coarser terrain tiles, simpler trees at a distance.
// "Full detail" in the toolbar stores the choice and reloads.
const LIGHT = (() => { try { return localStorage.getItem("detail") !== "full"; } catch { return true; } })();

async function main() {
  if (!window.Cesium) throw new Error("CesiumJS failed to load from the CDN.");
  // No Cesium ion assets are used. Terrain and features are served from this repository.
  Cesium.Ion.defaultAccessToken = "";
  mark("khu:start");

  setLoading("Loading the campus ground…");
  // web/data/baked (scripts/bake_models.py): pre-built campus geometry + a slim copy of campus_details.json.
  // Without it (or with ?procedural=1) the models are generated in the browser from the full details.
  const bakedP = loadBakedIndex(`${DATA}/baked`);
  const detailsP = bakedP.then((b) => (b?.details ? loadJSON(`${DATA}/baked/${b.details}`) : Promise.reject()))
    .catch(() => loadJSON(`${DATA}/campus_details.json`));
  const [dem, summary, baked, details] = await Promise.all([loadDem(`${DATA}/terrain`), loadJSON(`${DATA}/summary.json`), bakedP, detailsP]);

  const viewer = new Cesium.Viewer("cesium", {
    terrainProvider: createTerrainProvider(dem, { workers: Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 2)) }),
    baseLayer: false,
    baseLayerPicker: false, geocoder: false, homeButton: false, sceneModePicker: false,
    navigationHelpButton: false, animation: false, timeline: false, fullscreenButton: false,
    infoBox: false, selectionIndicator: false,
    shadows: !isMobile && !LIGHT,
    msaaSamples: isMobile || LIGHT ? 1 : 4,
    useBrowserRecommendedResolution: true,
    contextOptions: { webgl: { alpha: true } },
  });
  window.viewer = viewer; // handy for debugging / automated checks
  mark("khu:viewer");
  { const once = () => { mark("khu:first-frame"); viewer.scene.postRender.removeEventListener(once); }; viewer.scene.postRender.addEventListener(once); }
  const scene = viewer.scene, globe = scene.globe;
  globe.depthTestAgainstTerrain = true;
  globe.baseColor = Cesium.Color.fromCssColorString("#5b6157");
  globe.maximumScreenSpaceError = isMobile ? 2.5 : LIGHT ? 2.0 : 1.4;
  globe.tileCacheSize = isMobile ? 120 : 400;
  globe.preloadSiblings = !isMobile;
  globe.enableLighting = false;
  globe.showGroundAtmosphere = true;
  globe.shadows = Cesium.ShadowMode.RECEIVE_ONLY;
  scene.fog.enabled = true;
  scene.fog.density = 1.2e-4;
  scene.highDynamicRange = false;
  // Request-render mode: frames are drawn only when something changes (camera, tiles, data, UI), not 60x a
  // second while the view is still. Cesium detects camera moves, tile loads and flights itself; the hook
  // below keeps frames coming while anything is still loading, and UI input requests one explicitly.
  scene.requestRenderMode = true;
  scene.maximumRenderTimeChange = Infinity;
  scene.preUpdate.addEventListener(() => {
    const L = window.__layers;
    const loading = !globe.tilesLoaded || document.body.dataset.ready !== "1" ||
      (L && [...(L.buildingPrimitives ?? []), ...L.groundObjectPrimitives].some((p) => p && !p.ready));
    if (loading || window.cam?.isFree?.() || window.cam?.keys?.size) scene.requestRender();
  });
  for (const ev of ["input", "change", "click", "keydown", "pointerdown", "pointerup", "wheel"]) {
    document.addEventListener(ev, () => scene.requestRender(), { capture: true, passive: true });
  }
  addEventListener("resize", () => scene.requestRender());

  // ---------------- crop to the university: terrain clipped to campus boundary + 30 m ----------------
  const cb = details.clip.bbox;
  const fbx = { west: cb[0], south: cb[1], east: cb[2], north: cb[3] };
  globe.cartographicLimitRectangle = Cesium.Rectangle.fromDegrees(cb[0] - 0.0005, cb[1] - 0.0005, cb[2] + 0.0005, cb[3] + 0.0005);
  // Cesium 1.123 recomputes each clipping polygon's rectangle from all of its vertices for every terrain tile
  // on every frame (ClippingPolygonCollection.computeIntersectionWithBoundingVolume): 4.3 s of a 6 s camera
  // flight in the profile. The campus rings never change, so the rectangle is computed once per polygon.
  const cpProto = Cesium.ClippingPolygon.prototype;
  if (!cpProto.__khuCachedRect) {
    const computeRectangle = cpProto.computeRectangle;
    cpProto.computeRectangle = function (result) {
      this.__rect ??= computeRectangle.call(this);
      return Cesium.Rectangle.clone(this.__rect, result);
    };
    cpProto.__khuCachedRect = true;
  }
  globe.clippingPolygons = new Cesium.ClippingPolygonCollection({
    polygons: details.clip.rings.map((r) => new Cesium.ClippingPolygon({ positions: Cesium.Cartesian3.fromDegreesArray(r.slice(0, -1).flat()) })),
    inverse: true,
  });
  clipOnlyAtTheEdge(globe.clippingPolygons, details.clip.rings);
  globe.showSkirts = false;
  // blue sky and clouds (sky.js), drawn in the place of the star box
  const sky = scene.skyBox = new Sky(viewer, `${DATA}/sky`, CONFIG.campusCenter);
  sky.moving = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.sky = sky;
  scene.skyAtmosphere.show = false;
  scene.sun.show = false;
  scene.moon.show = false;
  scene.backgroundColor = Cesium.Color.TRANSPARENT; // the CSS gradient shows until the sky is ready
  addDioramaSides(viewer, dem, details.clip.rings);
  scene.postProcessStages.fxaa.enabled = isMobile;
  if (viewer.shadowMap) {
    viewer.shadowMap.size = isMobile ? 1024 : 2048;
    viewer.shadowMap.softShadows = !isMobile;
    viewer.shadowMap.darkness = 0.45;
    viewer.shadowMap.maximumDistance = 2500;
  }
  viewer.clock.shouldAnimate = false;

  // ---------------- imagery ----------------
  const layersColl = viewer.imageryLayers;
  let imageryLayer = null;
  // the painted campus ground (scripts/build_ground_texture.py): plain image tiles instead of ~1,800 draped polygons
  const gt = await loadJSON(`${DATA}/ground/tiles.json`).catch(() => null);
  const groundLayer = gt && layersColl.addImageryProvider(new Cesium.UrlTemplateImageryProvider({
    url: `${DATA}/ground/{z}/{x}_{y}.webp?v=${gt.version}`, maximumLevel: gt.levels - 1, tileWidth: gt.tile_px, tileHeight: gt.tile_px,
    rectangle: Cesium.Rectangle.fromDegrees(...gt.rectangle_deg), hasAlphaChannel: false,
    tilingScheme: new Cesium.GeographicTilingScheme({ rectangle: Cesium.Rectangle.fromDegrees(...gt.rectangle_deg), numberOfLevelZeroTilesX: 1, numberOfLevelZeroTilesY: 1 }),
    credit: "Ground painted from OpenStreetMap outlines and campus photographs",
  }));
  let vworldKey = CONFIG.vworldKey || safeGet("vworldKey") || "";
  function makeImagery(key) {
    const c = CONFIG.imagery[key];
    if (!c) return null;
    let url = c.url;
    if (key === "vworld") { if (!vworldKey) return null; url = url.replace("{key}", encodeURIComponent(vworldKey)); }
    return new Cesium.UrlTemplateImageryProvider({ url, maximumLevel: c.maximumLevel, credit: c.credit, tilingScheme: new Cesium.WebMercatorTilingScheme() });
  }
  function setImagery(key) {
    if (imageryLayer) { layersColl.remove(imageryLayer, true); imageryLayer = null; }
    const rendered = key === "none";
    globe.baseColor = Cesium.Color.fromCssColorString(rendered ? "#6f7a48" : "#5b6157");
    if (groundLayer) groundLayer.show = rendered;
    window.__layers?.curbsReady?.then((c) => { if (c) c.slabs = rendered; });
    const prov = key === "none" ? null : makeImagery(key);
    if (prov) { imageryLayer = layersColl.addImageryProvider(prov, 0); }
    $("#btnImagery").classList.toggle("on", !!prov);
    $("#vworldRow").classList.toggle("hidden", key !== "vworld");
    state.imagery = key;
  }
  const state = { imagery: "none", lastImagery: "esri", viz: "realistic", terrainOnly: false };
  const sel = $("#imagerySel");
  for (const [k, c] of Object.entries(CONFIG.imagery)) sel.add(new Option(c.label, k));
  sel.add(new Option("Rendered model (no imagery)", "none"));
  sel.value = "none";
  setImagery("none");
  sel.onchange = () => { setImagery(sel.value); if (sel.value !== "none") state.lastImagery = sel.value; };
  $("#vworldApply").onclick = () => { vworldKey = $("#vworldKey").value.trim(); safeSet("vworldKey", vworldKey); setImagery("vworld"); };
  $("#vworldKey").value = vworldKey;

  // Slope and hillshade are calculated on the same local grades as the terrain mesh.
  const ov = dem.meta.overlays;
  const rect = Cesium.Rectangle.fromDegrees(...ov.rectangle_deg);
  // hillshade: already painted into the ground tiles, so the overlay is fetched only when its slider is moved
  let hillLayer = null, hillLoading = null;
  const ensureHill = () => hillLoading ??= Cesium.SingleTileImageryProvider.fromUrl(`${DATA}/terrain/${ov.hillshade}`, { rectangle: rect, credit: "Hillshade of the corrected campus ground" })
    .then((prov) => { hillLayer = layersColl.addImageryProvider(prov); hillLayer.alpha = Number($("#hillshade").value); scene.requestRender(); });
  // the 1.2 MB slope overlay is fetched only when the slope view is first chosen
  let slopeLayer = null, slopeLoading = null;
  const ensureSlope = () => slopeLoading ??= Cesium.SingleTileImageryProvider.fromUrl(`${DATA}/terrain/${ov.slope}`, { rectangle: rect, credit: "Slope of the corrected campus ground" })
    .then((prov) => { slopeLayer = layersColl.addImageryProvider(prov); slopeLayer.alpha = 0.78; slopeLayer.show = state.viz === "slope"; if (hillLayer) layersColl.raiseToTop(hillLayer); });

  // elevation ramp + contours (GPU material on rendered terrain)
  const local = dem.statsInRect(fbx.west, fbx.south, fbx.east, fbx.north);
  const rampMin = Math.floor(local.min / 10) * 10, rampMax = Math.ceil(local.max / 10) * 10;
  const material = createTerrainMaterial({ minH: rampMin, maxH: rampMax, geoidN: dem.geoidN(CONFIG.campusCenter.lon, CONFIG.campusCenter.lat) });

  function applyViz(v) {
    state.viz = v;
    $("#vizSel").value = v;
    if (slopeLayer) slopeLayer.show = v === "slope";
    else if (v === "slope") ensureSlope();
    const u = material.uniforms;
    u.showRamp = (v === "elevation" || v === "elevcontours") ? 1 : 0;
    u.showContours = (v === "contours" || v === "elevcontours") ? 1 : 0;
    u.rampAlpha = v === "elevcontours" ? 0.7 : 0.82;
    u.spacing = Number($("#contourSel").value);
    globe.material = (u.showRamp || u.showContours) ? material : undefined;
    $("#btnElevation").classList.toggle("on", v !== "realistic");
    renderVizLegend(v);
  }
  function renderVizLegend(v) {
    const L = $("#vizLegend");
    if (v === "elevation" || v === "elevcontours") {
      L.innerHTML = `<div class="bar" style="background:linear-gradient(90deg,#1a5c33,#669e45 20%,#d9d675 40%,#db994d 60%,#9e5c38 80%,#f5f0eb)"></div>
        <div class="ticks"><span>${rampMin} m</span><span>${(rampMin + rampMax) / 2} m</span><span>${rampMax} m</span></div>
        <div>Orthometric height (EGM2008), feature area range</div>`;
    } else if (v === "slope") {
      L.innerHTML = `<div class="bar" style="background:linear-gradient(90deg,#1a9850 0%,#91cf60 11%,#d9ef8b 22%,#fee08b 33%,#fc8d59 44%,#d73027 67%,#78003c 100%)"></div>
        <div class="ticks"><span>0°</span><span>10°</span><span>20°</span><span>30°</span><span>45°</span></div><div>Slope of the corrected campus ground (Horn method, 2 m grid).</div>`;
    } else if (v === "contours") {
      L.innerHTML = `<div>Contours every ${$("#contourSel").value} m; every 5th line is thicker. They are computed per pixel on the rendered DTM surface (orthometric).</div>`;
    } else L.innerHTML = "";
  }
  $("#vizSel").onchange = (e) => applyViz(e.target.value);
  $("#contourSel").onchange = () => applyViz(state.viz);
  $("#hillshade").oninput = (e) => { if (hillLayer) hillLayer.alpha = Number(e.target.value); else ensureHill(); };
  $("#wireframe").onchange = (e) => {
    try { globe._surface.tileProvider._debug.wireframe = e.target.checked; } catch { /* private API */ }
  };

  // ---------------- sun / shadows ----------------
  function applySun() {
    const d = $("#sunDate").value || "2026-05-20";
    const t = Number($("#sunTime").value);
    const hh = Math.floor(t), mm = Math.round((t - hh) * 60);
    $("#sunTimeLabel").textContent = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
    const kst = new Date(`${d}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+09:00`);
    viewer.clock.currentTime = Cesium.JulianDate.fromDate(kst);
    scene.requestRender();
  }
  $("#sunDate").onchange = applySun; $("#sunTime").oninput = applySun;
  $("#shadows").checked = !isMobile && !LIGHT;
  $("#shadows").onchange = (e) => { viewer.shadows = e.target.checked; };
  applySun();

  // ---------------- features ----------------
  setLoading("Loading buildings, roads and landcover…");
  const layers = new CampusLayers(viewer, dem, { mobile: isMobile, details, baked });
  const { buildings } = await layers.load(DATA, setLoading);
  mark("khu:layers");
  window.__layers = layers;
  setImagery(state.imagery);

  // ---------------- camera ----------------
  const home = { ...CONFIG.home, ...CONFIG.campusCenter };
  // walking: building footprints stop the walker, the opening of the main gate does not
  const player = new Player(viewer, dem, `${DATA}/actors`, {
    blocked: (lon, lat) => !!layers.insideBuilding(lon, lat) || !!layers.actors?.solid(lon, lat), clamp: (lon, lat) => cam.clampToBounds(lon, lat, -3),
    solid: (lon, lat) => !!dem.walk?.solid(lon, lat),                                                    // walls, parapets and planters of the models
    obstacle: (lon, lat) => !!dem.walk?.solid(lon, lat) || !!layers.life?.hit(lon, lat) || !!layers.trees?.trunkAt(lon, lat),        // what stops the car
    onDrive: (driving) => {
      document.body.classList.toggle("driving", driving);
      $("#driveHud").classList.toggle("hidden", !driving);
      $("#hint").textContent = cam.status();
      if (layers.life) layers.life.driver = driving ? () => { const [x, y] = layers.life.local(player.lon, player.lat); return { x, y, h: player.car.h, v: player.car.v }; } : null;
    } });
  setInterval(() => { if (player.driving) $("#speed").textContent = player.car.kmh; }, 120);
  window.player = player;
  let wasWalking = false, onWalk = null;
  const cam = new CameraController(viewer, dem, layers, home, (mode, hint) => {
    document.querySelectorAll("#modeSeg button").forEach((b) => b.classList.toggle("on", b.dataset.mode === mode));
    $("#hint").textContent = hint;
    $("#touchpad").classList.toggle("hidden", !(isTouch && ["fly", "follow"].includes(mode)));
    const walking = mode === "walk";
    document.body.classList.toggle("walking", walking);
    if (walking !== wasWalking) { wasWalking = walking; onWalk?.(walking); }
    $("#walkhud").classList.toggle("hidden", !walking);
    $("#stick").classList.toggle("hidden", !(walking && isTouch));
  }, { bounds: fbx, walkStart: gateWalkStart(layers.details), player });
  window.cam = cam;
  // on-screen movement pad (touch devices)
  document.querySelectorAll("#touchpad [data-key]").forEach((b) => {
    const k = b.dataset.key;
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); cam.keys.add(k); b.setPointerCapture?.(e.pointerId); });
    for (const ev of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(ev, () => cam.keys.delete(k));
  });
  $("#walkCampus").onclick = $("#btnWalk").onclick = () => cam.setMode("walk");
  // walk HUD: action buttons, view, joystick
  document.querySelectorAll("#walkActions [data-act]").forEach((b) => { b.onclick = () => { player.act(b.dataset.act); b.blur(); }; });
  $("#walkView").onclick = (e) => { cam.walkKey("KeyV"); e.currentTarget.blur(); };
  for (const [id, key] of [["walkCar", "KeyE"], ["driveOut", "KeyE"], ["driveStyle", "KeyC"]]) $(`#${id}`).onclick = (e) => { cam.walkKey(key); e.currentTarget.blur(); };
  for (const [id, key] of [["driveBrake", "Space"], ["driveBoost", "ShiftLeft"]]) {              // held down
    const b = $(`#${id}`);
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); cam.keys.add(key); b.setPointerCapture?.(e.pointerId); });
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(ev, () => cam.keys.delete(key));
  }
  $("#walkExit").onclick = () => cam.setMode("orbit");
  const stick = $("#stick"), knob = stick.firstElementChild;
  const steer = (e) => {
    const r = stick.getBoundingClientRect(), R = r.width / 2 - 14;
    let x = (e.clientX - r.left - r.width / 2) / R, y = -(e.clientY - r.top - r.height / 2) / R;
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    cam.stick = l < 0.12 ? { x: 0, y: 0 } : { x, y };
    knob.style.transform = `translate(${x * R}px, ${-y * R}px)`;
  };
  stick.addEventListener("pointerdown", (e) => { e.preventDefault(); stick.setPointerCapture(e.pointerId); steer(e); });
  stick.addEventListener("pointermove", (e) => { if (stick.hasPointerCapture(e.pointerId)) steer(e); });
  for (const ev of ["pointerup", "pointercancel"]) stick.addEventListener(ev, () => { cam.stick = { x: 0, y: 0 }; knob.style.transform = ""; });
  const seg = $("#modeSeg");
  for (const [k, label] of Object.entries(MODES)) {
    const b = document.createElement("button");
    b.dataset.mode = k; b.textContent = label.replace("Terrain-following", "Follow").replace("Fly-through", "Fly").replace("Pan / zoom", "Pan");
    b.title = label;
    b.onclick = () => cam.setMode(k);
    seg.appendChild(b);
  }
  cam.setMode("orbit");
  const h = CONFIG.home;
  viewer.camera.flyToBoundingSphere(cam.homeSphere, { offset: new Cesium.HeadingPitchRange(Cesium.Math.toRadians(h.heading), Cesium.Math.toRadians(h.pitch), h.range), duration: 0 });
  // default view: the main gate seen from 45° off its axis and from higher up, so the artificial-turf
  // field behind it is in frame too ("Whole campus" in the toolbar still flies to the overview above)
  const g = layers.details?.gate;
  if (g && !location.hash) {
    const [glon, glat] = g.center, [ax, ay] = g.axis_en;
    const mx = 111320 * Math.cos(glat * Math.PI / 180), my = 110950;
    let nx = -ay, ny = ax;                                         // footprint normal; point it away from the campus
    const cc = CONFIG.campusCenter ?? { lon: 127.0818, lat: 37.2427 };
    if (nx * (cc.lon - glon) * mx + ny * (cc.lat - glat) * my > 0) { nx = -nx; ny = -ny; }
    // look direction = inward normal turned 45° towards the turf field (south-east of the gate)
    const turf = { lon: 127.0793, lat: 37.2465 };
    const tE = (turf.lon - glon) * mx, tN = (turf.lat - glat) * my;
    const rot = (a) => [(-nx) * Math.cos(a) - (-ny) * Math.sin(a), (-nx) * Math.sin(a) + (-ny) * Math.cos(a)];
    let [dx, dy] = rot(Math.PI / 4);
    const [ex, ey] = rot(-Math.PI / 4);
    if (ex * tE + ey * tN > dx * tE + dy * tN) [dx, dy] = [ex, ey];
    const back = 105, up = 75;                                     // metres behind the gate along the view line / above ground
    const lon = glon - dx * back / mx, lat = glat - dy * back / my;
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(lon, lat, dem.heightEllipsoid(lon, lat) + up),
      orientation: { heading: Math.atan2(dx, dy), pitch: Cesium.Math.toRadians(-24), roll: 0 },
    });
  }

  // ---------------- layer toggles ----------------
  const layerMap = {
    buildings: () => layers.buildingPrimitives, labels: () => [layers.labels], ground: () => [groundLayer], objects: () => layers.groundObjectPrimitives,
    trees: () => [], cherries: () => [], life: () => [], motion: () => [], actors: () => [],
    boundary: () => [layers.boundaryPrimitive],
    pois: () => [layers.pois],
  };
  function setLayer(name, on) {
    if (name === "trees" || name === "cherries") layers.showTrees(name === "cherries", on);
    if (name === "life" || name === "motion") layers.lifeReady?.then((l) => { if (l) { l[name === "life" ? "show" : "moving"] = on; viewer.scene.requestRender(); } });
    if (name === "motion") { sky.moving = on; if (layers.water) layers.water.moving = on; if (layers.actors) layers.actors.moving = on; }
    if (name === "actors" && layers.actors) { layers.actors.show = on; viewer.scene.requestRender(); }
    for (const p of layerMap[name]()) if (p) p.show = on;
    const cb = document.querySelector(`[data-layer="${name}"]`);
    if (cb) cb.checked = on;
  }
  document.querySelectorAll("[data-layer]").forEach((cb) => { cb.onchange = () => setLayer(cb.dataset.layer, cb.checked); });
  layers.loadTrees({ full: !LIGHT });
  layers.loadLife();
  // start with the 3D only: labels, icons and the boundary line are off until switched on in Layers
  document.querySelectorAll("[data-layer]").forEach((cb) => { if (!cb.checked) setLayer(cb.dataset.layer, false); });
  const qb = $("#btnDetail");
  qb.classList.toggle("on", !LIGHT);
  qb.onclick = () => { safeSet("detail", LIGHT ? "full" : "light"); location.reload(); };
  $("#colorSel").onchange = (e) => { layers.setBuildingColorMode(e.target.value); $("#colorLegend").classList.toggle("hidden", e.target.value !== "status"); };

  // ---------------- bottom bar ----------------
  onWalk = (walking) => {
    layers.lifeReady?.then((l) => { if (!l) return; l.walker = walking ? () => l.local(player.lon, player.lat) : null; if (walking) l.clear(player.lon, player.lat); });
  };
  $("#btnReset").onclick = () => cam.flyHome();
  // Export GLB: every item is its own named node (glb_export.js); the module loads only when used
  $("#btnExportGlb").onclick = async () => {
    const btn = $("#btnExportGlb"), label = btn.querySelector("span");
    if (btn.disabled) return;
    btn.disabled = true;
    const original = label.textContent;
    try {
      const { exportCampusGlb } = await import("./glb_export.js");
      const { blob, items, triangles } = await exportCampusGlb(layers, dem, (f, what) => { label.textContent = `Exporting ${Math.round(f * 100)}% · ${what}`; });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "khu_global_campus.glb";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      label.textContent = `Saved: ${items.toLocaleString()} items, ${(blob.size / 1048576).toFixed(0)} MB`;
      console.info(`GLB export: ${items} items, ${Math.round(triangles).toLocaleString()} triangles, ${(blob.size / 1048576).toFixed(1)} MB`);
      setTimeout(() => { label.textContent = original; }, 4000);
    } catch (e) {
      console.error("GLB export failed", e);
      label.textContent = "Export failed";
      setTimeout(() => { label.textContent = original; }, 4000);
    } finally {
      btn.disabled = false;
    }
  };
  $("#btnImagery").onclick = () => {
    const next = state.imagery === "none" ? state.lastImagery : "none";
    sel.value = next; setImagery(next);
  };
  $("#btnElevation").onclick = () => applyViz(state.viz === "realistic" ? "elevation" : "realistic");
  $("#btnTerrainOnly").onclick = () => {
    state.terrainOnly = !state.terrainOnly;
    for (const n of ["buildings", "labels", "trees", "cherries"]) setLayer(n, !state.terrainOnly);
    $("#btnTerrainOnly").classList.toggle("on", state.terrainOnly);
  };
  $("#btnFullscreen").onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.();
  };
  // the section panel is closed until a section is chosen; choosing the open section closes it again
  const left = $("#left");
  $("#toggleLeft").onclick = () => left.classList.add("collapsed");
  document.querySelectorAll(".tab").forEach((t) => t.onclick = () => {
    if (!left.classList.contains("collapsed") && t.classList.contains("active")) { left.classList.add("collapsed"); return; }
    left.classList.remove("collapsed");
    if (innerWidth <= 760) $("#right").classList.add("hidden");
    document.querySelectorAll(".tab").forEach((x) => { x.classList.toggle("active", x === t); x.setAttribute("aria-selected", x === t); });
    document.querySelectorAll(".tabpane").forEach((p) => p.classList.toggle("active", p.id === `tab-${t.dataset.tab}`));
  });

  // ---------------- overview ----------------
  const cs = summary.campus;
  $("#overviewStats").innerHTML = kv([
    ["Campus", `${esc(cs.name_ko)}<br><span class="dim">${esc(cs.name_en)}</span>`],
    ["Address", esc(cs.address)],
    ["Boundary", `${(cs.area_m2 / 1e4).toFixed(1)} ha · ${(cs.perimeter_m / 1000).toFixed(2)} km perimeter`],
    ["Buildings", `${cs.buildings_in_campus} university buildings`],
    ["Official map", `${cs.official_matched}/${cs.official_building_entries} buildings matched`],
    ["Elevation", `${cs.elevation.min.toFixed(0)}–${cs.elevation.max.toFixed(0)} m (relief ${cs.elevation.relief.toFixed(0)} m)`],
    ["Terrain", `FABDEM V1-2 refitted to a ${dem.meta.spacing_m.x.toFixed(0)} m grid; levels estimated from photos and site knowledge`],
    ["OSM data", esc(summary.osm_timestamp?.slice(0, 10))],
  ], true);

  // ---------------- building list & search ----------------
  const all = [...layers.buildings.values()];
  const label = (p) => (p.name_ko || p.official_name_ko || "Unnamed building").replace("경희대학교 국제캠퍼스 ", "");
  function renderList() {
    const q = $("#search").value.trim().toLowerCase();
    const items = all.filter((r) => {
      const p = r.props;
      if (!p.in_campus) return false;
      if (!q) return true;
      return [p.name_ko, p.name_en, p.official_name_ko, p.id, p.official_no && String(p.official_no), p.building_type]
        .some((s) => s && String(s).toLowerCase().includes(q));
    }).slice(0, 400);
    $("#buildingCount").textContent = `${items.length} building${items.length === 1 ? "" : "s"}${items.length === 400 ? " (first 400)" : ""}`;
    const ul = $("#buildingList");
    ul.innerHTML = items.map((r) => {
      const p = r.props;
      return `<li data-id="${esc(p.id)}" class="${layers.selected === p.id ? "sel" : ""}"><span class="no">${p.official_no ?? ""}</span>
        <span class="nm">${esc(label(p))}${p.name_en ? `<span class="en">${esc(p.name_en)}</span>` : ""}</span>
        <span class="h">${p.height_m.toFixed(0)} m${p.height_status === "estimated" ? "*" : ""}</span></li>`;
    }).join("");
    ul.querySelectorAll("li").forEach((li) => li.onclick = () => selectBuilding(li.dataset.id, true));
  }
  $("#search").oninput = renderList;
  $("#search").onkeydown = (e) => { if (e.key === "Enter") { const f = $("#buildingList li"); if (f) selectBuilding(f.dataset.id, true); } };
  renderList();

  // ---------------- details panel ----------------
  function selectBuilding(id, fly) {
    const rec = layers.buildings.get(id);
    if (!rec) return;
    layers.highlight(id);
    if (fly) cam.focusBuilding(rec);
    showBuilding(rec);
    renderList();
    history.replaceState(null, "", `#b=${encodeURIComponent(id)}`);
  }
  function showBuilding(rec) {
    const p = rec.props;
    const [lon, lat] = p.centroid;
    const tm = toEpsg5186(lon, lat);
    const N = rec.N;
    const conf = { documented: "documented", derived: "derived", estimated: "estimated" }[p.height_status];
    const osmUrl = `https://www.openstreetmap.org/${p.id}`;
    $("#details").innerHTML = `
      <h2>${esc(label(p))}</h2>
      <div class="sub">${p.name_en ? esc(p.name_en) + " · " : ""}${p.in_campus ? "Global Campus" : "Outside campus boundary (context)"}</div>
      ${kv([
        ["Official map no.", p.official_no ? `${p.official_no} · ${esc(p.official_name_ko)}` : "<span class='dim'>not matched</span>"],
        ["Identifier", p.construction ? `${esc(p.id)} <span class="dim">(not in OSM yet)</span>`
          : `<a href="${osmUrl}" target="_blank" rel="noopener">OSM ${esc(p.id)}</a>`],
        ...(p.construction ? [["Status", `${esc(p.construction.status)} <span class="badge estimated">planned</span> · groundbreaking ${esc(p.construction.groundbreaking)}, completion planned ${esc(p.construction.completion_planned)}`],
          ["Sources", p.construction.sources.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener">news ${i + 1}</a>`).join(" · ")]] : []),
        ["Type", esc(p.building_type)],
      ], true)}
      <div class="sec">Geometry</div>
      ${kv([
        ["Centroid (WGS84)", fmtLonLat(lon, lat)],
        ["EPSG:5186", `E ${tm.x.toFixed(2)} · N ${tm.y.toFixed(2)}`],
        ["Footprint area", `${p.footprint_area_m2.toLocaleString(undefined, { maximumFractionDigits: 0 })} m²`],
        ["Height", `${p.height_m.toFixed(1)} m <span class="badge ${conf}">${p.height_status}</span>`],
        ["Floors", p.levels ? (p.levels_status === "counted from photographs" ? `${p.levels} <span class="badge estimated">counted from photos</span>` : `${p.levels} <span class="badge documented">${esc(p.levels_source || "OSM")}</span>`) : "<span class='dim'>unknown</span>"],
        ["Roof", esc(rec.roofShape || p.roof_shape)],
        ...(rec.detailed ? [["Appearance", `${esc(rec.appearance || "stylised facade")} <span class="badge estimated">stylised</span>`]] : []),
        ...(rec.modelHeight ? [["Model height", `${rec.modelHeight.toFixed(1)} m <span class="badge estimated">illustrative</span>`]] : []),
      ], true)}
      <div class="sec">Elevation (orthometric, EGM2008)</div>
      ${kv([
        ["Ground min / max", `${p.ground_min_m.toFixed(1)} / ${p.ground_max_m.toFixed(1)} m`],
        ["Ground slope span", `${(p.ground_max_m - p.ground_min_m).toFixed(1)} m under the building`],
        ["Roof top (est.)", `${(p.ground_min_m + p.height_m).toFixed(1)} m`],
        ["Geoid N", `${N.toFixed(2)} m (ellipsoidal = H + N)`],
      ], true)}
      <div class="sec">Provenance</div>
      ${kv([
        ["Footprint", esc(p.footprint_source)],
        ["Height source", esc(p.height_source)],
        ["Confidence", esc(p.height_confidence)],
        ["Ground", "level platform cut into the corrected ground (estimated)"],
      ], true)}
      <div class="actions">
        <button id="dFocus">Focus</button><button id="dWalk">Walk here</button>
        <button id="dCopy">Copy coordinates</button>
      </div>`;
    $("#right").classList.remove("hidden");
    $("#dFocus").onclick = () => cam.focusBuilding(rec);
    $("#dWalk").onclick = () => {
      const s = Cesium.Cartographic.fromCartesian(rec.sphere.center);
      const off = rec.sphere.radius + 12;
      const lat2 = Cesium.Math.toDegrees(s.latitude) - off / 110950;
      const lon2 = Cesium.Math.toDegrees(s.longitude);
      cam.setMode("walk", { lon: lon2, lat: lat2, heading: 0 });
    };
    $("#dCopy").onclick = () => navigator.clipboard?.writeText(`${lat.toFixed(7)}, ${lon.toFixed(7)}`);
  }
  function showGeneric(title, rows) {
    $("#details").innerHTML = `<h2>${esc(title)}</h2>${kv(rows, true)}`;
    $("#right").classList.remove("hidden");
  }
  function showPoint(cart) {
    const c = Cesium.Cartographic.fromCartesian(cart);
    const lon = Cesium.Math.toDegrees(c.longitude), lat = Cesium.Math.toDegrees(c.latitude);
    const H = dem.heightOrtho(lon, lat), N = dem.geoidN(lon, lat), tm = toEpsg5186(lon, lat);
    const rows = (extra = []) => [...extra,
      ["WGS84", fmtLonLat(lon, lat)], ["EPSG:5186", `E ${tm.x.toFixed(2)} · N ${tm.y.toFixed(2)}`],
      ["Ground height", `${H.toFixed(2)} m (EGM2008)`], ["Ellipsoidal", `${(H + N).toFixed(2)} m (WGS84)`],
      ["Source", "Corrected campus ground: FABDEM V1-2 with building and tree residue removed, levels estimated (typically ±2 m)"],
    ];
    showGeneric("Ground", rows());
    const token = (showPoint.token = {});
    layers.surfaceAt(lon, lat).then((s) => {
      if (!s || showPoint.token !== token || $("#details h2")?.textContent !== "Ground") return;
      const name = { "peace-hall-forecourt": "Peace Hall forecourt", "main-gate-paving": "Main gate paving", "main-gate-street": "Deogyeong-daero", "woojungwon-foreign-languages-walk": "Woojungwon to Foreign Languages walk" }[s.id];
      const osm = /^(way|relation)\/\d+$/.test(s.id ?? "");
      showGeneric(name ?? s.kind.replace(/_/g, " "), rows([["Surface", osm ? `<a href="https://www.openstreetmap.org/${s.id}" target="_blank" rel="noopener">OSM ${s.id}</a>; markings are standard layouts <span class='badge estimated'>illustrative</span>`
        : "estimated outline from campus photographs"]]));
    });
  }
  $("#closeRight").onclick = () => { $("#right").classList.add("hidden"); layers.highlight(null); renderList(); history.replaceState(null, "", location.pathname); };

  // ---------------- picking ----------------
  const handler = new Cesium.ScreenSpaceEventHandler(viewer.canvas);
  handler.setInputAction((e) => {
    if (cam.isFree()) return;
    const picked = scene.pick(e.position);
    const id = picked?.id;
    if (id?.kind === "building" || id?.bid) return selectBuilding(id.bid, false);
    layers.highlight(null);
    if (id?.kind === "landmark") {
      const p = id.props;
      return showGeneric(p.name, [["OSM", `<a href="https://www.openstreetmap.org/${p.id}" target="_blank" rel="noopener">${p.id}</a> (position &amp; outline)`],
        ...(p.height ? [["Height", `${p.height} m <span class="badge documented">documented</span>`], ["Height source", esc(p.source)]] : [["Source", esc(p.source)]]),
        ["Ground (DTM)", `${p.ground.toFixed(1)} m`], ["Form", "modelled from photographs <span class='badge estimated'>illustrative</span>"]]);
    }
    if (id?.kind === "animal") return showGeneric(id.props.name, [["Where", id.props.says], ["Form", "added for fun, not part of the survey <span class='badge estimated'>illustrative</span>"]]);
    if (id?.kind === "poi") {
      const p = id.props;
      return showGeneric(p.name || p.kind.replace("_", " "), [["Kind", p.kind], ["OSM", `<a href="https://www.openstreetmap.org/${p.id}" target="_blank" rel="noopener">${p.id}</a>`],
        ["DTM height", `${p.dtm_m} m`], ...(p.ele_osm ? [["OSM ele tag", `${p.ele_osm} m (Δ ${(p.dtm_m - p.ele_osm).toFixed(1)} m)`]] : [])]);
    }
    if (id?.kind === "boundary") {
      const p = id.props;
      return showGeneric(p.name_ko, [["Area", `${(p.area_m2 / 1e4).toFixed(2)} ha`], ["Perimeter", `${p.perimeter_m} m`], ["Source", esc(p.source)]]);
    }
    const cart = scene.pickPosition(e.position) || viewer.camera.pickEllipsoid(e.position);
    const ray = viewer.camera.getPickRay(e.position);
    const g = ray && globe.pick(ray, scene);
    if (g || cart) showPoint(g || cart);
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

  // cursor readout
  // Updated at most every 100 ms and only when the mouse or the camera moved: it used to run a globe
  // ray pick on every frame forever after the first mouse move.
  let pending = null, mouseMoved = false, lastReadout = 0, readoutTimer = null;
  const lastCam = new Cesium.Cartesian3(), lastDir = new Cesium.Cartesian3();
  handler.setInputAction((e) => { pending = Cesium.Cartesian2.clone(e.endPosition); mouseMoved = true; scene.requestRender(); }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
  scene.postRender.addEventListener(() => {
    const now = performance.now();
    const camMoved = !Cesium.Cartesian3.equalsEpsilon(viewer.camera.positionWC, lastCam, 0, 0.01) ||
      !Cesium.Cartesian3.equalsEpsilon(viewer.camera.directionWC, lastDir, 0, 1e-6);
    if (!(mouseMoved || camMoved)) return;
    if (now - lastReadout < 100) {   // throttled: make sure a frame comes after the window so it is not stale
      readoutTimer ??= setTimeout(() => { readoutTimer = null; scene.requestRender(); }, 110);
      return;
    }
    lastReadout = now; mouseMoved = false;
    Cesium.Cartesian3.clone(viewer.camera.positionWC, lastCam); Cesium.Cartesian3.clone(viewer.camera.directionWC, lastDir);
    const c = viewer.camera.positionCartographic;
    const clon = Cesium.Math.toDegrees(c.longitude), clat = Cesium.Math.toDegrees(c.latitude);
    const agl = c.height - dem.heightEllipsoid(clon, clat);
    let txt = `cam ${agl.toFixed(0)} m AGL · heading ${Cesium.Math.toDegrees(viewer.camera.heading).toFixed(0)}°`;
    if (pending) {
      const ray = viewer.camera.getPickRay(pending);
      const g = ray && globe.pick(ray, scene);
      if (g) {
        const k = Cesium.Cartographic.fromCartesian(g);
        const lon = Cesium.Math.toDegrees(k.longitude), lat = Cesium.Math.toDegrees(k.latitude);
        txt = `${fmtLonLat(lon, lat)} · DTM ${dem.heightOrtho(lon, lat).toFixed(1)} m · ${txt}`;
      }
    }
    $("#cursor").textContent = txt;
  });

  // ---------------- about / provenance ----------------
  $("#openVisitors").onclick = () => $("#visitors").showModal();
  $("#openAbout").onclick = () => { $("#aboutBody").innerHTML = aboutHtml(summary, dem); $("#about").showModal(); };

  applyViz("realistic");
  // deep link #b=<osm id>
  const m = location.hash.match(/b=([^&]+)/);
  const whenReady = () => new Promise((res) => {
    const chk = () => (layers.buildingsReady ? res() : setTimeout(chk, 150));
    chk();
  });
  await whenReady();
  layers.setBuildingColorMode("realistic");
  if (m) selectBuilding(decodeURIComponent(m[1]), true);
  $("#loading").classList.add("done");
  document.body.dataset.ready = "1";
  mark("khu:ready");
  layers.addActors();
  if (!$("[data-layer=actors]").checked) layers.actors.show = false;
  window.song = new StageSong(layers.actors);
}

/** Cesium cuts every ground tile that touches the outline's bounding box, pixel by pixel. Tiles that lie wholly inside the
 *  campus have nothing to cut; leaving them alone looks the same and saves about a fifth of each frame at street level. */
function clipOnlyAtTheEdge(collection, rings) {
  const R = Math.PI / 180, margin = 3e-7, known = new WeakMap(), whole = collection.computeIntersectionWithBoundingVolume;      // margin: 2 m
  const inside = (ring, { west, south, east, north }) => {
    const w = west - margin, s = south - margin, e = east + margin, n = north + margin;
    let odd = false;                                                       // is the south-west corner inside?
    for (let k = 1; k < ring.length; k++) {
      const ax = ring[k - 1][0] * R, ay = ring[k - 1][1] * R, bx = ring[k][0] * R, by = ring[k][1] * R;
      if ((ay > s) !== (by > s) && w < ax + (s - ay) / (by - ay) * (bx - ax)) odd = !odd;
      if (Math.max(ax, bx) < w || Math.min(ax, bx) > e || Math.max(ay, by) < s || Math.min(ay, by) > n) continue;
      const side = [[w, s], [e, s], [e, n], [w, n]].map(([x, y]) => (bx - ax) * (y - ay) - (by - ay) * (x - ax));
      if (Math.min(...side) <= 0 && Math.max(...side) >= 0) return false;      // the outline crosses the tile
    }
    return odd;
  };
  collection.computeIntersectionWithBoundingVolume = function (volume, ellipsoid) {
    const r = volume.rectangle;
    if (!r) return whole.call(this, volume, ellipsoid);
    if (!known.has(r)) known.set(r, rings.some((ring) => inside(ring, r)));
    return known.get(r) ? Cesium.Intersect.OUTSIDE : whole.call(this, volume, ellipsoid);
  };
}

const isTouch = matchMedia("(pointer: coarse)").matches;

/** Start the campus walk just inside the main gate, looking down the boulevard. */
function gateWalkStart(details) {
  const g = details?.gate;
  if (!g) return null;
  const [ax, ay] = g.axis_en;
  const mid = (g.opening_m[0] + g.opening_m[1]) / 2;
  const mx = 111320 * Math.cos(g.center[1] * Math.PI / 180), my = 110950;
  const cE = ax * mid, cN = ay * mid;
  // perpendicular pointing towards the campus centre
  let pE = -ay, pN = ax;
  const toE = (127.0818 - g.center[0]) * mx, toN = (37.2427 - g.center[1]) * my;
  if (pE * toE + pN * toN < 0) { pE = -pE; pN = -pN; }
  const back = -7;
  return { lon: g.center[0] + (cE - pE * back) / mx, lat: g.center[1] + (cN - pN * back) / my, heading: Math.atan2(pE, pN) };
}

/** Earth-coloured side walls along the campus cut so the cropped terrain reads as a solid block. */
function addDioramaSides(viewer, dem, rings) {
  for (const r of rings) addSideWall(viewer, dem, r);
}
function addSideWall(viewer, dem, ring) {
  const pts = [];
  for (let k = 0; k < ring.length - 1; k++) {
    const [a, b] = [ring[k], ring[k + 1]];
    const d = Math.hypot((b[0] - a[0]) * 88600, (b[1] - a[1]) * 110950);
    const n = Math.max(1, Math.ceil(d / 8));
    for (let j = 0; j < n; j++) pts.push([a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n]);
  }
  pts.push(ring[0]);
  const hs = pts.map(([lo, la]) => dem.heightEllipsoid(lo, la));
  const floor = Math.min(...hs) - 35;
  const positions = pts.map(([lo, la], i) => Cesium.Cartesian3.fromDegrees(lo, la, hs[i]));
  const mk = (minH, maxH, css) => new Cesium.GeometryInstance({
    geometry: new Cesium.WallGeometry({ positions, minimumHeights: minH, maximumHeights: maxH, vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT }),
    attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(Cesium.Color.fromCssColorString(css)) },
  });
  viewer.scene.primitives.add(new Cesium.Primitive({
    geometryInstances: [
      mk(hs.map(() => floor), hs.map((h) => h - 2.2), "#6e5640"),
      mk(hs.map((h) => h - 2.2), hs.map((h) => h - 0.3), "#4f5b33"),
    ],
    appearance: new Cesium.PerInstanceColorAppearance({ translucent: false, closed: false, faceForward: true }),
    asynchronous: false,
  }));
}

function kv(rows, raw = false) {
  return `<div class="kv">${rows.map(([k, v]) => `<div class="k">${esc(k)}</div><div class="v">${raw ? v : esc(v)}</div>`).join("")}</div>`;
}

function aboutHtml(s, dem) {
  const ds = s.datasets.map((d) => `<tr><td><b>${esc(d.name)}</b><br><span class="dim">${esc(d.role)}</span></td>
    <td>${esc(d.resolution)}<br><span class="dim">${esc(d.crs)}</span></td><td>${esc(d.date)}</td>
    <td>${esc(d.license)}</td><td>${esc(d.limitations)}</td></tr>`).join("");
  const checks = s.checks.map((c) => `<tr><td>${esc(c.name)}</td><td><span class="badge ${c.status === "pass" ? "verified" : "approx"}">${esc(c.status)}</span></td><td>${esc(c.detail)}</td></tr>`).join("");
  return `<h2>Data sources, accuracy &amp; limitations</h2>
  <p>Geographic correctness comes first. Buildings, roads and land cover come from the datasets listed below. Trees, surface textures, street furniture, kerbs, people, vehicles and animals are illustrations placed from photographs and site knowledge; their exact positions and sizes are estimated. The full machine-readable record for each feature is in <a href="data/accuracy_report.json" target="_blank">accuracy_report.json</a>, and the dataset provenance is in <a href="data/summary.json" target="_blank">summary.json</a>.</p>
  <h3>Datasets</h3><table><tr><th>Dataset</th><th>Resolution / CRS</th><th>Date</th><th>Licence</th><th>Known limitations</th></tr>${ds}</table>
  <h3>Automated validation checks</h3><table><tr><th>Check</th><th>Status</th><th>Result</th></tr>${checks}</table>
  <h3>Coordinate handling</h3>
  <p>Horizontal: WGS84 geographic (EPSG:4326). The EPSG:5186 readouts use a Krüger-series Transverse Mercator implementation that was checked against PROJ to better than 0.01 mm. Vertical: the DEM heights are EGM2008 orthometric heights (EPSG:3855). Cesium needs WGS84 ellipsoidal heights, so the viewer adds the EGM2008 undulation N (${dem.meta.geoid.N_m.flat().reduce((a, b) => Math.min(a, b)).toFixed(2)}–${dem.meta.geoid.N_m.flat().reduce((a, b) => Math.max(a, b)).toFixed(2)} m across the terrain window), bilinearly interpolated from a PROJ-derived grid. Terrain, buildings, roads and imagery all use the same transformations.</p>
  <h3>What this model is not</h3>
  <p>It is not survey-grade. No surveyed campus elevation is openly available. The ground starts from 30 m satellite data (FABDEM), from which building and tree residue was removed; road grades, building platforms, the main-gate slope and the sports fields were then set from photographs and site knowledge, so levels can be off by a few metres. Building masses are LOD1 extrusions with flat roofs. Most campus building heights are <b>estimated</b>, because neither OSM nor the official campus pages publish heights or floor counts for them. Documented values can be added in <code>scripts/height_overrides.json</code>, for example from the 건축물대장 building register, and the pipeline re-run. Imagery is streamed from third-party tile services under their own terms, and it may be misaligned with OSM footprints by a few metres.</p>
  <h3>Characters, motion and music</h3>
  <p>All people are generic figures; none shows a real person. Walker, passers-by, goat and duck: Microsoft Rocketbox avatars, © 2020 Microsoft, MIT licence (<a href="data/actors/LICENSE-rocketbox.txt" target="_blank">text</a>). Dancers: made with MakeHuman (CC0). Cat: “<a href="https://sketchfab.com/3d-models/28d33c1592e14d8b895d36a1e0dfaa5d" target="_blank" rel="noopener">My Cat Modeled</a>” by lilyjoyhanna, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>, textures reduced. The data used in this project was obtained from mocap.cs.cmu.edu; the database was created with funding from NSF EIA-0196217. The dance routine was written for this site and is not the artists’ choreography. The song, “KISS N TELL” by aespa, is not stored here: it plays from the official video (Disney’s channel) in YouTube’s player, as sound only, which loads when you come near the dancers. YouTube then receives your request under its own privacy terms.</p>`;
}

function safeGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function safeSet(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }

main().catch((e) => {
  console.error(e);
  setLoading(`Failed to start: ${e.message}`);
  document.body.dataset.ready = "error";
});
