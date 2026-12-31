// Data refresh + provenance audit pipeline.
// Default: verifies checksums/provenance pins and writes a report. With --rebuild and cached raw data it runs worldgen.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const worldDir = path.join(root, 'client/static/world');
const outArgIdx = process.argv.indexOf('--out');
const outPath = outArgIdx >= 0 ? process.argv[outArgIdx + 1] : path.join(root, 'screenshots/stage-18/data-report.json');
const manifest = JSON.parse(fs.readFileSync(path.join(worldDir, 'manifest.json'), 'utf8'));
const meta = JSON.parse(fs.readFileSync(path.join(worldDir, 'meta.json'), 'utf8'));
const provenance = fs.readFileSync(path.join(root, 'data/PROVENANCE.md'), 'utf8');
const borders = fs.readFileSync(path.join(root, 'data/BORDERS.md'), 'utf8');
const fetchScript = fs.readFileSync(path.join(root, 'pipeline/fetch_world_data.sh'), 'utf8');
const rawDir = path.join(root, 'pipeline/raw');
const rawCached = fs.existsSync(rawDir) && fs.readdirSync(rawDir).length > 0;
let rebuilt = false;
if (process.argv.includes('--rebuild')) {
  if (!rawCached) {
    console.error('No cached raw Natural Earth files in pipeline/raw; run pipeline/fetch_world_data.sh first.');
    process.exit(2);
  }
  execFileSync('cargo', ['run', '--manifest-path', path.join(root, 'server/Cargo.toml'), '--release', '--bin', 'worldgen'], { stdio: 'inherit' });
  rebuilt = true;
}
let totalGzip = 0;
const files = [];
for (const f of manifest.files || []) {
  const p = path.join(worldDir, f.file);
  if (!fs.existsSync(p)) throw new Error('missing ' + f.file);
  const buf = fs.readFileSync(p);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  if (sha !== f.sha256) throw new Error('checksum mismatch ' + f.file);
  const gz = zlib.gzipSync(buf, { level: 9 }).length;
  totalGzip += gz;
  files.push({ file: f.file, bytes: buf.length, gzipBytes: gz, sha256: sha });
}
const checks = {
  checksumsOk: true,
  provenanceRowCount: (provenance.match(/^\|/gm) || []).length - 2,
  bordersNeutralDoc: borders.includes('disputed') && borders.includes('Natural Earth'),
  sourcePinned: fetchScript.includes('ca96624a56bd078437bca8184e78163e5039ad19'),
  countries: meta.countries.length,
  provinces: meta.provinces.length,
  totalGzipKb: +(totalGzip / 1024).toFixed(1),
  rawCached,
  rebuilt,
};
const report = { version: manifest.version, generated: manifest.generated, checkedAt: new Date().toISOString(), checks, files };
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ...checks, version: manifest.version, files: files.length }, null, 2));
if (!checks.checksumsOk || !checks.provenanceRowCount || !checks.bordersNeutralDoc || !checks.sourcePinned || checks.countries !== 258 || checks.provinces !== 4596) {
  console.error('WORLD_REFRESH_FAIL');
  process.exit(1);
}
console.log('WORLD_REFRESH_OK');
