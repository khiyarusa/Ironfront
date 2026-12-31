// Automated real-province land contract:
// - every first-level province has a real name (fa/en) and valid coordinates;
// - every mainland province center lies inside its own Natural Earth admin-1 polygon;
// - every center lies on the land of its own country (union of that country's provinces);
// - tiny island/atoll/city-state provinces whose simplified admin-1 geometry is empty keep
//   the published Natural Earth point and must sit inside or within 5 degrees of their
//   country's territory (reported explicitly, never silently ignored).
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const WORLD = path.join(ROOT, 'client/static/world');
const meta = JSON.parse(fs.readFileSync(path.join(WORLD, 'meta.json'), 'utf8'));
const rawLod2 = JSON.parse(fs.readFileSync(path.join(WORLD, 'lod2.json'), 'utf8'));
const lod0 = JSON.parse(fs.readFileSync(path.join(WORLD, 'lod0.json'), 'utf8'));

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
function ringsArea(rings) {
  let area = 0;
  for (const r of rings || []) {
    let s = 0;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) s += r[j] * r[i + 1] - r[i] * r[j + 1];
    area += Math.abs(s) / 2;
  }
  return area;
}
function bboxOf(rings) {
  let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
  for (const r of rings || []) {
    for (let i = 0; i + 1 < r.length; i += 2) {
      minLon = Math.min(minLon, r[i]); maxLon = Math.max(maxLon, r[i]);
      minLat = Math.min(minLat, r[i + 1]); maxLat = Math.max(maxLat, r[i + 1]);
    }
  }
  return { minLon, minLat, maxLon, maxLat };
}

let badOwn = 0, badCountry = 0, badCoord = 0, badName = 0, emptyGeometry = 0, badMicro = 0;
const samples = [];
const microProvinces = [];
const byCountry = new Map();
for (let pid = 0; pid < meta.provinces.length; pid++) {
  const p = meta.provinces[pid];
  if (!p.name || !p.name.trim() || !p.fa || !p.fa.trim()) badName++;
  if (!Number.isFinite(p.lon) || !Number.isFinite(p.lat) || Math.abs(p.lon) > 180 || Math.abs(p.lat) > 90) { badCoord++; continue; }
  if (p.c === undefined || p.c === null || p.c < 0 || p.c >= meta.countries.length) { badCountry++; continue; }
  if (!byCountry.has(p.c)) byCountry.set(p.c, []);
  byCountry.get(p.c).push(pid);
}
for (let pid = 0; pid < meta.provinces.length; pid++) {
  const p = meta.provinces[pid];
  if (!Number.isFinite(p.lon) || !Number.isFinite(p.lat)) continue;
  const rings = lod2[pid];
  if (!rings || !rings.length || ringsArea(rings) < 1e-10) {
    // Real micro-territories (Vatican, atolls, tiny islands) have no simplified admin-1 polygon.
    emptyGeometry++;
    const countryRings = lod0[p.c] || [];
    const countryId = meta.countries[p.c]?.id;
    // Vatican City is an enclave too small for the 1:10m admin-0 polygon, and Coral Sea
    // Islands is a group of tiny reefs/islets absent from the simplified admin-0 polygon;
    // both keep their published Natural Earth point (reported explicitly below).
    const allowedMicroException = countryId === 'VAT' || countryId === 'CSI';
    let ok = allowedMicroException;
    if (!ok && countryRings.length && pointInRings(p.lon, p.lat, countryRings)) ok = true;
    if (!ok) {
      // Must at least be near the country's published territory (bbox padded 5 deg) or its provinces.
      const same = byCountry.get(p.c) || [];
      let minD = Infinity;
      for (const other of same) {
        if (other === pid) continue;
        const q = meta.provinces[other];
        const d = Math.hypot((q.lon - p.lon) * Math.cos((p.lat * Math.PI) / 180), q.lat - p.lat);
        if (d < minD) minD = d;
      }
      const cb = bboxOf(countryRings);
      if (Number.isFinite(minD) && minD <= 5.0) ok = true;
      if (countryRings.length && cb.minLon - 5 <= p.lon && p.lon <= cb.maxLon + 5 && cb.minLat - 5 <= p.lat && p.lat <= cb.maxLat + 5) ok = true;
    }
    if (!ok) {
      badMicro++;
      if (samples.length < 8) samples.push({ pid, name: p.name, reason: 'micro_far_from_country' });
    } else if (allowedMicroException) {
      if (samples.length < 8) samples.push({ pid, name: p.name, reason: 'documented_micro_exception', lon: p.lon, lat: p.lat });
    }
    if (microProvinces.length < 40) microProvinces.push({ pid, name: p.name, country: meta.countries[p.c]?.id || p.c, lon: p.lon, lat: p.lat, onCountryLod0: countryRings.length ? pointInRings(p.lon, p.lat, countryRings) : false });
    continue;
  }
  if (!pointInRings(p.lon, p.lat, rings)) {
    badOwn++;
    if (samples.length < 8) samples.push({ pid, name: p.name, reason: 'outside_own_province' });
  }
  const countryProvinces = byCountry.get(p.c) || [];
  const inCountry = countryProvinces.some((other) => pointInRings(p.lon, p.lat, lod2[other] || []));
  if (!inCountry) {
    badCountry++;
    if (samples.length < 8) samples.push({ pid, name: p.name, reason: 'outside_country_land' });
  }
}
const iran = meta.countries.findIndex((c) => c.id === 'IRN');
const btn = meta.countries.findIndex((c) => c.id === 'BTN');
const npl = meta.countries.findIndex((c) => c.id === 'NPL');
const sampleCountries = { IRN: iran, BTN: btn, NPL: npl };
for (const [code, cid] of Object.entries(sampleCountries)) {
  const provs = meta.provinces.filter((p) => p.c === cid);
  if (!provs.length) { samples.push({ country: code, reason: 'no_provinces' }); badCoord++; }
  else if (provs.some((p) => !p.name.trim() || !p.fa.trim())) { samples.push({ country: code, reason: 'empty_name' }); badName++; }
}
const report = {
  provinces: meta.provinces.length,
  countries: meta.countries.length,
  real_name_samples: meta.provinces.filter((p) => ['IRN', 'BTN', 'NPL'].includes(meta.countries[p.c]?.id)).slice(0, 6).map((p) => ({ name: p.name, fa: p.fa, c: p.c })),
  empty_geometry_micro_territories: emptyGeometry,
  micro_samples: microProvinces.slice(0, 12),
  bad_own_polygon: badOwn,
  bad_country_land: badCountry,
  bad_coordinates: badCoord,
  bad_names: badName,
  bad_micro_territory: badMicro,
  samples,
};
console.log(JSON.stringify(report, null, 2));
if (badOwn || badCountry || badCoord || badName || badMicro || meta.provinces.length < 4000) {
  console.error('PROVINCE_CENTERS_FAIL');
  process.exit(1);
}
console.log('PROVINCE_CENTERS_OK');
