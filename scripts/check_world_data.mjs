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
const strains = JSON.parse(fs.readFileSync(path.join(root, 'data/straits.json'), 'utf8'));
const rivers = JSON.parse(fs.readFileSync(path.join(worldDir, 'rivers.json'), 'utf8'));
const lakes = JSON.parse(fs.readFileSync(path.join(worldDir, 'lakes.json'), 'utf8'));
const hydroReport = JSON.parse(fs.readFileSync(path.join(worldDir, 'hydro-report.json'), 'utf8'));
const tileManifest = JSON.parse(fs.readFileSync(path.join(worldDir, 'tiles/manifest.json'), 'utf8'));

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
check(meta.provinces.every((p) => typeof p.name === 'string' && p.name.trim().length > 0 && typeof p.fa === 'string' && p.fa.trim().length > 0), 'province with empty real name/fa');
check(meta.provinces.every((p) => Number.isFinite(p.lon) && Number.isFinite(p.lat) && Math.abs(p.lon) <= 180 && Math.abs(p.lat) <= 90), 'province center out of bounds');
check(meta.provinces.every((p) => typeof p.cap === 'boolean'), 'province cap flag missing');
const metaBase = JSON.parse(fs.readFileSync(path.join(worldDir, 'meta-base.json'), 'utf8'));
check(metaBase.countries.length === meta.countries.length && JSON.stringify(metaBase.countries) === JSON.stringify(meta.countries), 'meta-base countries differ from full meta');
check(metaBase.provinces.length === meta.provinces.length && metaBase.provinces.every((p, i) => p.c === meta.provinces[i].c && Math.abs(p.lon - meta.provinces[i].lon) < 0.005 && Math.abs(p.lat - meta.provinces[i].lat) < 0.005 && p.cap === meta.provinces[i].cap), 'meta-base province centers differ from full meta');
check(graph.straits.length >= 17, `expected >= 17 straits, got ${graph.straits.length}`);
check(graph.road.length > 5000 && graph.rail.length > 1000 && graph.land.length > 5000, 'graph edge counts too low for full world');
check(graph.seaEdges.length > 100, 'sea graph too small');
check(strains.length >= 17, 'curated strait list incomplete');
check(points.ports.length >= 500 && points.airports.length >= 500, 'ports/airports incomplete');
check(points.curated.length >= 100, 'curated strategic points incomplete');
check(meta.provinces.filter((p) => p.cap).length >= 180, 'capitals missing');
check(totalGzip < 6 * 1024 * 1024, `map payload gzip ${totalGzip} exceeds 6MB gate`);
// Real hydrography (Natural Earth 10m) and lazy raster tiles (Natural Earth I HR).
check(manifest.files.some((f) => f.file === 'rivers.json') && manifest.files.some((f) => f.file === 'lakes.json'), 'hydro files missing from manifest');
check(rivers.length >= 100 && rivers.every((r) => Array.isArray(r.l) && r.l.length >= 1 && r.l[0].length >= 4), 'rivers.json malformed');
check(rivers.some((r) => r.r === 1) && rivers.some((r) => r.k === 1), 'rivers need ranked rivers and lake centerlines');
check(lakes.length >= 100 && lakes.every((l) => Array.isArray(l.l) && l.l.length >= 1 && Array.isArray(l.l[0][0]) && l.l[0][0].length >= 6), 'lakes.json malformed');
check(hydroReport.rivers === rivers.length && hydroReport.lakes === lakes.length && hydroReport.river_points === rivers.reduce((n, r) => n + r.l.reduce((m, l) => m + l.length / 2, 0), 0), 'hydro-report counts differ from data');
check(tileManifest.base && tileManifest.base.width === 768 && tileManifest.base.height === 384 && tileManifest.base.bytes < 40 * 1024, 'base tile missing/too large');
let tileBytes = 0;
for (const lvl of tileManifest.levels) {
  check(lvl.tiles === lvl.cols * lvl.rows, `tile level z${lvl.z} count mismatch`);
  for (let x = 0; x < lvl.cols; x++) for (let y = 0; y < lvl.rows; y++) {
    const p = path.join(worldDir, 'tiles', `z${lvl.z}`, String(x), `${y}.webp`);
    if (!fs.existsSync(p)) { check(false, `missing tile z${lvl.z}/${x}/${y}`); continue; }
    tileBytes += fs.statSync(p).size;
  }
}
check(tileManifest.levels.length === 4 && tileManifest.levels.map((l) => l.z).join(',') === '1,2,3,4', 'tile levels incomplete');
check(tileBytes > 10 * 1024 * 1024 && tileBytes < 16 * 1024 * 1024, `lazy tile total unexpected: ${tileBytes}`);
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
  rivers: rivers.length,
  riverPoints: rivers.reduce((n, r) => n + r.l.reduce((m, l) => m + l.length / 2, 0), 0),
  lakes: lakes.length,
  lakePolygons: lakes.reduce((n, l) => n + l.l.length, 0),
  hydroReport: { rivers: hydroReport.rivers, lakes: hydroReport.lakes, snappedMouths: hydroReport.snapped_mouths, stats: hydroReport.stats },
  tileLevels: tileManifest.levels.map((l) => ({ z: l.z, tiles: l.tiles, kb: Math.round(l.bytes / 1024) })),
  baseTileKb: +(tileManifest.base.bytes / 1024).toFixed(1),
  tileTotalKb: Math.round(tileBytes / 1024),
  totalBytes,
  totalGzip,
  totalGzipKb: +(totalGzip / 1024).toFixed(1),
}, null, 2));
if (failures.length) {
  console.error('FAILED:\n' + failures.join('\n'));
  process.exit(1);
}
console.log('WORLD_DATA_OK');
