// Automated land/province-center contract: every first-level province center must
// lie inside its own real Natural Earth admin-1 polygon and inside the land of
// the same country (union of that country's province polygons).
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const WORLD = path.join(ROOT, 'client/static/world');
const meta = JSON.parse(fs.readFileSync(path.join(WORLD, 'meta.json'), 'utf8'));
const rawLod2 = JSON.parse(fs.readFileSync(path.join(WORLD, 'lod2.json'), 'utf8'));
function uniqueRings(rings) {
  const seen = new Set();
  return (rings || []).filter((r) => {
    const key = r.join(',');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
const lod2 = rawLod2.map(uniqueRings);

function pointInRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1];
    if (((yi > lat) !== (yj > lat)) && (lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi)) inside = !inside;
  }
  return inside;
}
function pointInRings(lon, lat, rings) {
  let inside = false;
  for (const r of rings) if (pointInRing(lon, lat, r)) inside = !inside;
  return inside;
}
let badOwn = 0, badCountry = 0, badCoord = 0, emptyGeometry = 0;
const samples = [];
const lod0 = JSON.parse(fs.readFileSync(path.join(WORLD, 'lod0.json'), 'utf8'));
const byCountry = new Map();
function ringsArea(rings) {
  let area = 0;
  for (const r of rings || []) {
    let s = 0;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) s += r[j] * r[i + 1] - r[i] * r[j + 1];
    area += Math.abs(s) / 2;
  }
  return area;
}
for (let pid = 0; pid < meta.provinces.length; pid++) {
  const p = meta.provinces[pid];
  if (!Number.isFinite(p.lon) || !Number.isFinite(p.lat)) { badCoord++; continue; }
  if (p.c === undefined || p.c === null || p.c < 0 || p.c >= meta.countries.length) { badCountry++; continue; }
  const rings = lod2[pid];
  if (!rings || !rings.length || ringsArea(rings) < 1e-10) {
    // Tiny micro-territories (Vatican, atolls, coral islands) have no simplified
    // polygon in lod2/lod1; they keep their published Natural Earth point and are
    // reported separately instead of being silently treated as sea.
    emptyGeometry++;
    continue;
  }
  if (!pointInRings(p.lon, p.lat, rings)) {
    badOwn++;
    if (samples.length < 8) samples.push({ pid, name: p.name, reason: 'outside_own_province' });
  }
  if (!byCountry.has(p.c)) byCountry.set(p.c, []);
  byCountry.get(p.c).push(pid);
}
function inRings(lon, lat, rings) {
  let inside = false;
  for (const r of rings) if (pointInRing(lon, lat, r)) inside = !inside;
  return inside;
}
for (let pid = 0; pid < meta.provinces.length; pid++) {
  const p = meta.provinces[pid];
  if (!Number.isFinite(p.lon) || !Number.isFinite(p.lat)) continue;
  const own = lod2[pid];
  if (!own || !own.length || ringsArea(own) < 1e-10) continue;
  if (pointInRings(p.lon, p.lat, own)) continue;
  const countryProvinces = byCountry.get(p.c) || [];
  const inCountry = countryProvinces.some((other) => pointInRings(p.lon, p.lat, lod2[other] || []));
  if (!inCountry) {
    badCountry++;
    if (samples.length < 8) samples.push({ pid, name: p.name, reason: 'outside_country_land' });
  }
}
const report = {
  provinces: meta.provinces.length,
  countries: meta.countries.length,
  empty_geometry_micro_territories: emptyGeometry,
  first_level_name_samples: meta.provinces.slice(0, 3).map((p) => ({ name: p.name, fa: p.fa, c: p.c })),
  bad_own_polygon: badOwn,
  bad_country_land: badCountry,
  bad_coordinates: badCoord,
  samples,
};
console.log(JSON.stringify(report, null, 2));
if (badOwn || badCountry || badCoord || meta.provinces.length < 4000) {
  console.error('PROVINCE_CENTERS_FAIL');
  process.exit(1);
}
console.log('PROVINCE_CENTERS_OK');
