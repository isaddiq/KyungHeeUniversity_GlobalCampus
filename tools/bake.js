// Offline geometry bake, run in Chromium by scripts/bake_models.py (served from the repository root).
// It calls the SAME generator code the site uses (web/js/*), so baked and procedural geometry are identical,
// and encodes the result with web/js/baked.js. Nothing here runs on the published site.
import { loadDem } from "../web/js/terrain.js";
import { buildKhuItems, buildingRec } from "../web/js/khu_buildings.js";
import { groundObjectItems } from "../web/js/ground_objects.js";
import { buildWalk } from "../web/js/walk.js";
import { encodeGroup, decodeGroup, itemArrays } from "../web/js/baked.js";

const Cesium = window.Cesium;
const DATA = "/web/data";
// thin or soft things that do not stop anybody; the stadium steps have their own surface (standsTop)
const PASSABLE = new Set(["railing", "hedge", "shrubs", "edging", "net", "bed", "goal", "balustrade", "stands", "guard_rail", "posts", "lamp", "mast"]);
const CLOSED = new Set(["planter", "flower_bowl", "rockery", "rock_steps", "fountain", "thinker", "sign", "globe", "hoop", "arches"]);
const json = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); return r.json(); });

function toBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}


/**
 * Round trip: decode what was encoded and compare with the generator output (positions within the
 * quantisation step, indices exact after removing duplicate vertices). Throws if anything is off.
 */
function verify(items, manifest, bytes) {
  const g = decodeGroup(manifest, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  let maxPos = 0;
  manifest.items.forEach((r, k) => {
    const m = items[k].mesh, d = itemArrays(g, r);
    // every original triangle must map onto decoded vertices at the same place
    for (let t = 0; t < m.i.length; t++) {
      const src = m.i[t], dst = d.idx[t];
      for (let a = 0; a < 3; a++) maxPos = Math.max(maxPos, Math.abs(m.p[3 * src + a] - d.p[3 * dst + a]) / r.q);
    }
  });
  if (!(maxPos <= 0.5001)) throw new Error(`${manifest.group}: decoded positions off by ${maxPos} steps`);
  return maxPos;
}

/** groups: subset of ["buildings", "ground_objects"]. */
export async function bake(groups) {
  const dem = await loadDem(`${DATA}/terrain`);
  const details = await json(`${DATA}/campus_details.json`);
  const ground = await json(`${DATA}/ground.json`);
  const out = {}, walk = groups.includes("walk"), made = {};
  const t0 = performance.now();

  const fc = await json(`${DATA}/buildings_campus.geojson`);
  if (walk || groups.includes("buildings")) {
    const recs = fc.features.filter((f) => f.properties.in_campus).map((f) => buildingRec(f, dem));
    const items = made.buildings = buildKhuItems(dem, recs, details);
    const { manifest, bytes } = encodeGroup("buildings", items);
    verify(items, manifest, bytes);
    out.buildings = { manifest, b64: toBase64(bytes) };
  }

  if (walk || groups.includes("ground_objects")) {
    const items = made.objects = groundObjectItems(dem, ground.objects);
    const { manifest, bytes } = encodeGroup("ground_objects", items);
    verify(items, manifest, bytes);
    out.ground_objects = { manifest, b64: toBase64(bytes) };
  }

  if (walk) {
    const items = [...made.buildings, ...made.objects.filter((it) => !PASSABLE.has(it.kind))];
    const rings = fc.features.filter((f) => f.properties.in_campus && ![details.gate?.id, details.amphitheatre?.id].includes(f.properties.id))        // the same buildings that stop people on the site
      .flatMap((f) => {
        const court = details.photo_buildings?.[f.properties.id]?.open_courtyard;
        return (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).map((q) => (court ? [...q, court] : q));
      }).map((r) => ({ r, x: r[0].map((p) => p[0]), y: r[0].map((p) => p[1]) }))
      .map(({ r, x, y }) => ({ r, w: Math.min(...x), e: Math.max(...x), s: Math.min(...y), n: Math.max(...y) }));
    const inside = (ring, x, y) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if ((ring[i][1] > y) !== (ring[j][1] > y) && x < (ring[j][0] - ring[i][0]) * (y - ring[i][1]) / (ring[j][1] - ring[i][1]) + ring[i][0]) c = !c; return c; };
    const { bytes, ...count } = buildWalk(items.map((it) => Object.assign(it.mesh, { closed: CLOSED.has(it.kind) })), dem, (x, y) => rings.some((b) => x >= b.w && x <= b.e && y >= b.s && y <= b.n && inside(b.r[0], x, y) && !b.r.slice(1).some((h) => inside(h, x, y))));
    out.walk = { ...count, b64: toBase64(bytes) };
  }

  out.ms = Math.round(performance.now() - t0);
  return out;
}
