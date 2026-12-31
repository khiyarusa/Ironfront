// Verifies the committed full-world dataset: counts, checksums and weak-phone payload budget.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const worldDir = path.join(root, 'client/static/world');
const manifest = JSON.parse(fs.readFileSync(path.join(worldDir, 'manifest.json'), 'utf8'));
const meta = JSON.parse(fs.readFileSync(path.join(worldDir, 'meta.json'), 'utf8'));
const graph = JSON.parse(fs.readFileSync(path.join(worldDir, 'graph.json'), 'utf8'));
const points = JSON.parse(fs.readFileSync(path.join(worldDir, 'points.json'), 'utf8'));
const lod1 = JSON.parse(fs.readFileSync(path.join(worldDir, 'lod1.json'), 'utf8'));
const lod2 = JSON.parse(fs.readFileSync(path.join(worldDir, 'lod2.json'), 'utf8'));
const strains = JSON.parse(fs.readFileSync(path.join(root, 'data/straits.json'), 'utf8'));

let totalGzip = 0;
let totalBytes = 0;
for (const f of manifest.files) {
  const p = path.join(worldDir, f.file);
  if (!fs.existsSync(p)) throw new Error(`missing ${f.file}`);
  const buf = fs.readFileSync(p);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  if (sha !== f.sha256) throw new Error(`checksum mismatch ${f.file}`);
  if (buf.length !== f.bytes) throw new Error(`byte size mismatch ${f.file}`);
  const gz = zlib.gzipSync(buf, { level: 9 }).length;
  totalBytes += buf.length;
  totalGzip += gz;
}
const failures = [];
const check = (cond, msg) => { if (!cond) failures.push(msg); };
check(meta.countries.length === 258, `expected 258 countries, got ${meta.countries.length}`);
check(meta.provinces.length === 4596, `expected 4596 provinces, got ${meta.provinces.length}`);
check(points.cities.length === 7325, `expected 7325 cities, got ${points.cities.length}`);
check(meta.provinces.every((p) => p.c >= 0 && p.c < meta.countries.length), 'province country index out of range');
check(graph.straits.length >= 17, `expected >= 17 straits, got ${graph.straits.length}`);
check(graph.road.length > 5000 && graph.rail.length > 1000 && graph.land.length > 5000, 'graph edge counts too low for full world');
check(graph.seaEdges.length > 100, 'sea graph too small');
check(strains.length >= 17, 'curated strait list incomplete');
check(points.ports.length >= 500 && points.airports.length >= 500, 'ports/airports incomplete');
check(points.curated.length >= 100, 'curated strategic points incomplete');
check(meta.provinces.filter((p) => p.cap).length >= 180, 'capitals missing');
check(meta.provinces.every((p) => p.name && p.fa && p.c >= 0 && p.c < meta.countries.length), 'province name/country missing');
check(lod1.length === meta.provinces.length && lod2.length === meta.provinces.length, 'province geometry count mismatch');
const pointInFlatRing = (lon, lat, ring) => {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i * 2], yi = ring[i * 2 + 1];
    const xj = ring[j * 2], yj = ring[j * 2 + 1];
    if (((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / (yj - yi + 1e-15) + xi)) inside = !inside;
  }
  return inside;
};
const pointInRings = (lon, lat, rings) => rings.some((ring) => pointInFlatRing(lon, lat, ring));
const floating = [];
const emptyRing = [];
for (let i = 0; i < meta.provinces.length; i++) {
  const p = meta.provinces[i];
  if (!lod1[i] || !lod1[i].length || !lod2[i] || !lod2[i].length) { emptyRing.push(i); continue; }
  if (!pointInRings(p.lon, p.lat, lod1[i]) || !pointInRings(p.lon, p.lat, lod2[i])) floating.push(`${i}:${p.name}`);
}
check(emptyRing.length === 0, `provinces with no land polygon: ${emptyRing.slice(0, 5).join(',')}`);
check(floating.length === 0, `province centers outside own land polygon: ${floating.slice(0, 8).join(',')}`);
check(totalGzip < 6 * 1024 * 1024, `map payload gzip ${totalGzip} exceeds 6MB gate`);
for (const doc of ['data/PROVENANCE.md', 'data/BORDERS.md', 'data/straits.json', 'data/curated_points.json']) {
  check(fs.existsSync(path.join(root, doc)), `missing provenance/data file ${doc}`);
}
console.log(JSON.stringify({
  countries: meta.countries.length,
  provinces: meta.provinces.length,
  cities: points.cities.length,
  ports: points.ports.length,
  airports: points.airports.length,
  curatedPoints: points.curated.length,
  straits: graph.straits.length,
  landEdges: graph.land.length,
  roadEdges: graph.road.length,
  railEdges: graph.rail.length,
  airEdges: graph.air.length,
  seaEdges: graph.seaEdges.length,
  totalBytes,
  totalGzip,
  totalGzipKb: +(totalGzip / 1024).toFixed(1),
}, null, 2));
if (failures.length) {
  console.error('FAILED:\n' + failures.join('\n'));
  process.exit(1);
}
console.log('WORLD_DATA_OK');
