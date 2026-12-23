// Geographic feature layers built from the preprocessed GeoJSON (OSM-derived) and DEM.
import { buildKhuPrimitives, buildingRec } from "./khu_buildings.js";
import { LifeLayer } from "./life.js";
import { CurbLayer } from "./curbs.js";
import { WaterLayer } from "./water.js";
import { ActorLayer } from "./actors.js";
import { TreeLayer, loadTreeData, KINDS } from "./trees.js";
import { loadBakedGroup } from "./baked.js";
import { buildGroundObjects, standsTop } from "./ground_objects.js";
import { WalkSurface } from "./walk.js";
import { fetchGz } from "./terrain.js";
const Cesium = window.Cesium;

export async function loadJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

const C = (css, a = 1) => Cesium.Color.fromCssColorString(css).withAlpha(a);

export const BUILDING_STYLES = {
  realistic: (p) => p.in_campus ? C("#ece6da") : (p.building_type === "apartments" ? C("#d9dcdf") : C("#cfcac2")),
  status: (p) => ({ documented: C("#2fa36b"), derived: C("#3b7fd1"), estimated: C("#e08a2c") }[p.height_status] || C("#999")),
  height: (p) => {
    const t = Math.min(1, p.height_m / 80);
    return Cesium.Color.lerp(C("#fde9a9"), C("#b4235a"), t, new Cesium.Color());
  },
};
const HIGHLIGHT = C("#ffc933");

function ringsOf(geom) {
  if (geom.type === "Polygon") return [geom.coordinates];
  if (geom.type === "MultiPolygon") return geom.coordinates;
  return [];
}

function hierarchy(poly) {
  const toPos = (ring) => Cesium.Cartesian3.fromDegreesArray(ring.slice(0, -1).flat());
  return new Cesium.PolygonHierarchy(toPos(poly[0]), poly.slice(1).map((h) => new Cesium.PolygonHierarchy(toPos(h))));
}


export const GROUND_FILL = { grass: "#6e9a4c", garden: "#7cab55", plaza: "#dcd7cb", paving: "#d4cec1", dirt: "#c6a57b", turf: "#3d9140",
    court_surround: "#4d7f69", court_out: "#3f7a5c", court_in: "#3a6d9c", tennis_runoff: "#65806a", tennis_hard: "#455b54",
    court_bb: "#c4703e", parking: "#56595d", forest: "#4b5e35", water: "#4f8fb8",
    turf2: "#4aa047", court_bbg: "#3fae7c", court_key: "#c9654b", brick: "#c48c78",
    asphalt: "#4a4d51", concrete: "#afa89a", gravel: "#bba98a", path: "#b99c76", steps: "#d2ccbf", asphalt_red: "#a85a4a", tread: "#8a857b",
    line_white: "#f4f4f4", line_yellow: "#f2c230", line_dark: "#262626", sidewalk: "#9b625b", kerb: "#d3cfc6",
    terrace: "#a9a8a1", sand: "#d3b98e", field: "#6a9a46" };

export class CampusLayers {
  /** baked: top-level manifest of web/data/baked (bake_models.py) or null (models generated in the browser). */
  constructor(viewer, dem, { mobile, details = null, baked = null }) {
    this.viewer = viewer;
    this.dem = dem;
    this.mobile = mobile;
    this.details = details;
    this.baked = baked;
    this.buildings = new Map(); // id -> {props, feature, parts: [idObj], sphere}
    this.selected = null;
    this.colorMode = "realistic";
    this.footprintIndex = [];
    this.groundObjectPrimitives = [];
    this.exportGeoms = [];      // small Cesium-geometry parts (water, dome) for the GLB export
    this.groups = {};           // decoded baked groups, kept for the GLB export
  }

  /** Baked group (decoded, cached). Null when there is no baked data or the request failed. */
  bakedGroup(name) {
    if (!this.baked?.groups?.[name]) return Promise.resolve(null);
    return this.groups[name] ??= loadBakedGroup(`${this.base}/baked`, this.baked.groups[name])
      .catch((e) => { console.warn(`baked ${name} unavailable, generating in the browser`, e); return null; });
  }

  async load(base, onProgress = () => {}) {
    this.base = base;
    let [boundary, buildings, pois, details, modelGroup, objectGroup] = await Promise.all([
      loadJSON(`${base}/boundary.geojson`), loadJSON(`${base}/buildings_campus.geojson`), loadJSON(`${base}/pois.geojson`),
      this.details ? this.details : loadJSON(`${base}/campus_details.json`).catch(() => null),
      this.bakedGroup("buildings"), this.bakedGroup("ground_objects"),
    ]);
    // the full files are needed only for whatever was not baked; the painted ground replaces the surface polygons
    const objects = objectGroup && this.baked.fountains ? this.baked.fountains : (await this.loadGround()).objects;
    if (!modelGroup && details?.slim) details = await loadJSON(`${base}/campus_details.json`);
    this.details = details;
    // crop: keep only the university (campus boundary + 30 m)
    const clipRings = details?.clip?.rings ?? null;
    this.inClip = (lon, lat) => !clipRings || clipRings.some((r) => pointInRing(lon, lat, r));
    buildings = { ...buildings, features: buildings.features.filter((f) => f.properties.in_campus) };
    pois = { ...pois, features: pois.features.filter((f) => this.inClip(...f.geometry.coordinates)) };
    this.boundaryFC = boundary;
    onProgress("Placing plazas, fountains and terraces…");
    const o = buildGroundObjects(this.viewer, this.dem, objects, this.mobile,
      { baked: objectGroup ? { group: objectGroup, recs: objectGroup.manifest.items } : null });
    this.groundObjectPrimitives = o.prims;
    // rippling pools and fountain jets
    this.fountainObjects = objects;
    this.water = this.viewer.scene.primitives.add(new WaterLayer(this.viewer, this.dem, details, objects));
    this.water.moving = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.exportGeoms.push(...o.exportGeoms);
    this.addBoundary(boundary);
    onProgress("Extruding building footprints…");
    this.addBuildings(buildings, modelGroup);
    this.addLabels();
    this.addPois(pois);
    return { boundary, buildings };
  }

  /** Adds the vegetation (one instanced primitive, trees.js) once the campus is on screen. */
  loadTrees({ full = false } = {}) {
    return this.treesReady ??= (async () => {
      const data = await loadTreeData(this.base);
      this.trees = this.viewer.scene.primitives.add(new TreeLayer(this.dem, data, this.inClip,
        { thin: this.mobile ? 2 : 1, castShadows: full && !this.mobile, detail: this.mobile ? 0.5 : full ? 1.6 : 1 }));
      this.treeCount = this.trees.count;
      this.viewer.scene.requestRender();
      return data;
    })();
  }

  /** Woodland and shrubs, or the cherry trees, on or off. */
  showTrees(cherry, on) {
    this.treesReady?.then(() => {
      KINDS.forEach((k, i) => { if ((k === "cherry") === cherry) this.trees.showKind[i] = on; });
      this.viewer.scene.requestRender();
    });
  }

  /** Kerbs and raised footpaths (curbs.js). */
  loadCurbs() {
    const walk = this.baked?.walk && fetchGz(`${this.base}/baked/${this.baked.walk}`).then((b) => { this.dem.walk = new WalkSurface(b); }).catch((e) => console.warn("stairs are not solid", e));
    return this.curbsReady ??= Promise.all([CurbLayer.load(this.viewer, this.dem, this.base), walk]).then(([c]) => {
      loadJSON(`${this.base}/steps.json`).then((o) => { this.dem.stands = standsTop(o); }).catch(() => {});
      this.dem.curbs = c;                                      // what people stand on: footing() in curbs.js
      this.viewer.scene.requestRender();
      return this.curbs = this.viewer.scene.primitives.add(c);
    }).catch((e) => { console.warn("kerbs unavailable", e); return null; });
  }

  /** People, buses and cars (life.js); a missing file only means an empty campus. */
  loadLife() {
    return this.lifeReady ??= Promise.all([loadJSON(`${this.base}/life.json`), this.loadCurbs()]).then(([data]) => {
      this.life = this.viewer.scene.primitives.add(new LifeLayer(this.viewer, this.dem, data, { share: this.mobile ? 0.5 : 1, base: this.base }));
      this.life.moving = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      this.viewer.scene.requestRender();
      return this.life;
    }).catch((e) => { console.warn("people and buses unavailable", e); return null; });
  }

  /** The dancers inside the main gate and the four animals (actors.js); their models load when the camera comes near. */
  addActors() {
    this.actors = new ActorLayer(this.viewer, this.dem, `${this.base}/actors`, this.details, { insideBuilding: (lon, lat) => this.insideBuilding(lon, lat) });
    this.actors.moving = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    return this.actors;
  }

  /** The surface polygons (what the painted ground is made from): click information and the GLB export only. */
  loadGround() {
    return this.groundReady ??= loadJSON(`${this.base}/ground.json`).then((g) => (this.ground = g));
  }

  /** Topmost mapped surface at a point, or null. */
  async surfaceAt(lon, lat) {
    const g = await this.loadGround().catch(() => null);
    const skip = /^(line_|kerb|tread|forest)/;
    for (let i = (g?.fills.length ?? 0) - 1; i >= 0; i--) {
      const f = g.fills[i];
      if (!skip.test(f.k) && pointInRing(lon, lat, f.c[0]) && !f.c.slice(1).some((h) => pointInRing(lon, lat, h))) return { kind: f.k, id: f.src };
    }
    return null;
  }

  // ---------------------------------------------------------------- buildings
  addBuildings(fc, modelGroup = null) {
    const instances = [];
    const campusRecs = [];
    const noCollide = new Set([this.details?.gate?.id, this.details?.amphitheatre?.id].filter(Boolean));
    for (const f of fc.features) {
      const p = f.properties;
      const rec = buildingRec(f, this.dem);
      const { base, top } = rec;
      const courtyard = this.details?.photo_buildings?.[p.id]?.open_courtyard;
      ringsOf(f.geometry).forEach((poly, k) => {
        const id = { bid: p.id, part: k, kind: "building" };
        rec.parts.push(id);
        const h = hierarchy(poly);
        rec.positions.push(...h.positions);
        if (!noCollide.has(p.id)) {
          const holes = poly.slice(1);
          if (courtyard) holes.push(courtyard);
          this.footprintIndex.push({ id: p.id, ring: poly[0], holes, bbox: bboxOf(poly[0]) });
        }
        if (rec.detailed) return; // campus buildings get the enhanced facade model
        instances.push(new Cesium.GeometryInstance({
          id,
          geometry: new Cesium.PolygonGeometry({
            polygonHierarchy: h, height: base, extrudedHeight: top,
            vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
          }),
          attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(BUILDING_STYLES[this.colorMode](p)) },
        }));
      });
      const s = Cesium.BoundingSphere.fromPoints(rec.positions);
      const mid = Cesium.Cartographic.fromCartesian(s.center);
      rec.sphere = new Cesium.BoundingSphere(
        Cesium.Cartesian3.fromRadians(mid.longitude, mid.latitude, (base + top) / 2),
        Math.max(s.radius, (top - base) / 2) + 5);
      this.buildings.set(p.id, rec);
      if (rec.detailed) campusRecs.push(rec);
    }
    this.buildingPrimitive = instances.length === 0 ? null : this.viewer.scene.primitives.add(new Cesium.Primitive({
      geometryInstances: instances,
      appearance: new Cesium.PerInstanceColorAppearance({ translucent: false, closed: true }),
      shadows: this.mobile ? Cesium.ShadowMode.DISABLED : Cesium.ShadowMode.ENABLED,
      releaseGeometryInstances: true,
      asynchronous: true,
    }));
    for (const rec of this.buildings.values()) if (!rec.detailed) rec.primitive = this.buildingPrimitive;
    this.campusRecs = campusRecs;
    const { prims, exportGeoms } = buildKhuPrimitives(this.viewer, this.dem, campusRecs, this.details, this.mobile, modelGroup);
    this.khuPrimitives = prims;
    this.exportGeoms.push(...exportGeoms);
    this.buildingPrimitives = [this.buildingPrimitive, ...this.khuPrimitives].filter(Boolean);
  }

  get buildingsReady() { return this.buildingPrimitives.every((p) => p.ready); }

  colorFor(rec, selected) {
    if (rec.detailed) {
      if (selected) return HIGHLIGHT.withAlpha(0.38);
      if (this.colorMode === "realistic") return null;
      return BUILDING_STYLES[this.colorMode](rec.props).withAlpha(0.82);
    }
    return selected ? HIGHLIGHT : BUILDING_STYLES[this.colorMode](rec.props);
  }

  setBuildingColorMode(mode) {
    this.colorMode = mode;
    if (!this.buildingsReady) return;
    for (const rec of this.buildings.values()) this._paint(rec, this.colorFor(rec, this.selected === rec.props.id));
  }

  _paint(rec, color) {
    const prim = rec.primitive;
    if (!prim?.ready) return;
    rec.parts.forEach((id, k) => {
      const a = prim.getGeometryInstanceAttributes(id);
      if (!a) return;
      if (rec.tintMode === "replace") {
        rec.partColors ??= rec.parts.map(() => null);
        rec.partColors[k] ??= Cesium.Color.fromBytes(a.color[0], a.color[1], a.color[2], a.color[3]);
      }
      let c = color;
      if (!c) c = rec.partColors ? rec.partColors[k] : new Cesium.Color(1, 1, 1, 0);
      else if (rec.tintMode === "replace") c = Cesium.Color.lerp(rec.partColors[k], c.withAlpha(1), 0.55, new Cesium.Color());
      a.color = Cesium.ColorGeometryInstanceAttribute.toValue(c, a.color);
    });
  }

  highlight(id) {
    if (!this.buildingsReady) return;
    if (this.selected && this.buildings.has(this.selected)) {
      const prev = this.buildings.get(this.selected);
      this._paint(prev, this.colorFor(prev, false));
    }
    this.selected = id;
    if (id && this.buildings.has(id)) { const r = this.buildings.get(id); this._paint(r, this.colorFor(r, true)); }
  }

  /** true when lon/lat is inside any building footprint (used for walk-mode collision) */
  insideBuilding(lon, lat) {
    for (const f of this.footprintIndex) {
      const b = f.bbox;
      if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue;
      if (pointInRing(lon, lat, f.ring) && !f.holes.some((hole) => pointInRing(lon, lat, hole))) return f.id;
    }
    return null;
  }

  // ---------------------------------------------------------------- labels
  addLabels() {
    this.labels = this.viewer.scene.primitives.add(new Cesium.LabelCollection());
    for (const rec of this.buildings.values()) this.labelRec(rec);
  }

  /** Korean name label, plus the English line once a name is known (some come with the models). */
  labelRec(rec) {
    {
      const p = rec.props;
      if (!p.in_campus || !(p.official_name_ko || p.name_ko)) return;
      const [lon, lat] = p.centroid;
      rec.labels ??= [];
      if (!rec.labelKo) rec.labels.push(rec.labelKo = this.labels.add({
        position: Cesium.Cartesian3.fromDegrees(lon, lat, rec.top + 4),
        text: (p.official_no ? `${p.official_no}  ` : "") + (p.name_ko || p.official_name_ko).replace("경희대학교 국제캠퍼스 ", ""),
        font: "600 13px 'Noto Sans KR', 'Malgun Gothic', sans-serif",
        fillColor: Cesium.Color.WHITE,
        outlineColor: Cesium.Color.fromCssColorString("#111"),
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 4200),
        scaleByDistance: new Cesium.NearFarScalar(250, 1.05, 4000, 0.62),
        disableDepthTestDistance: 0, // labels are hidden behind structures and terrain
        id: { bid: p.id, kind: "building" },
      }));
      if (p.name_en && !rec.labelEn) rec.labels.push(rec.labelEn = this.labels.add({      // English name: second, smaller line, only when close enough to read
        position: Cesium.Cartesian3.fromDegrees(lon, lat, rec.top + 4),
        text: p.name_en,
        font: "500 11.5px 'IBM Plex Sans KR', 'Noto Sans KR', sans-serif",
        fillColor: Cesium.Color.fromCssColorString("#f3f3f0"),
        outlineColor: Cesium.Color.fromCssColorString("#111"),
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: Cesium.VerticalOrigin.TOP,
        pixelOffset: new Cesium.Cartesian2(0, 2),
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 900),
        scaleByDistance: new Cesium.NearFarScalar(250, 1.0, 900, 0.8),
        disableDepthTestDistance: 0,
        id: { bid: p.id, kind: "building" },
      }));
    }
  }

  // ---------------------------------------------------------------- boundary
  addBoundary(fc) {
    const inst = [];
    for (const f of fc.features) {
      for (const poly of ringsOf(f.geometry)) {
        inst.push(new Cesium.GeometryInstance({
          id: { kind: "boundary", props: f.properties },
          geometry: new Cesium.GroundPolylineGeometry({
            positions: Cesium.Cartesian3.fromDegreesArray(poly[0].flat()), width: 4.5, loop: false,
          }),
          attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(C("#ff6a3d", 0.95)) },
        }));
      }
    }
    this.boundaryPrimitive = this.viewer.scene.primitives.add(new Cesium.GroundPolylinePrimitive({
      geometryInstances: inst, classificationType: Cesium.ClassificationType.TERRAIN,
      appearance: new Cesium.PolylineColorAppearance({ translucent: true }),
    }));
  }

  // ---------------------------------------------------------------- POIs
  addPois(fc) {
    this.pois = this.viewer.scene.primitives.add(new Cesium.PointPrimitiveCollection());
    const col = { entrance: "#ff4d4d", bus_stop: "#3fa9ff", peak: "#ffffff", tree: "#58d36b" };
    for (const f of fc.features) {
      const p = f.properties;
      const [lon, lat] = f.geometry.coordinates;
      const h = this.dem.heightEllipsoid(lon, lat) + (p.kind === "tree" ? 2 : 1.5);
      this.pois.add({
        position: Cesium.Cartesian3.fromDegrees(lon, lat, h),
        color: C(col[p.kind] || "#fff"), pixelSize: p.kind === "peak" ? 9 : 7,
        outlineColor: Cesium.Color.BLACK, outlineWidth: 1.5,
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 3000),
        disableDepthTestDistance: 1200,
        id: { kind: "poi", props: p },
      });
    }
  }

}

function bboxOf(ring) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, y] of ring) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
  return [a, b, c, d];
}

function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
