// Recomputes every province label/unit center as a point strictly inside its own
// real Natural Earth admin-1 polygon (lod2). This fixes published centroids that
// fall in a neighbouring country, lake or sea for concave/split polygons.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const WORLD = path.join(ROOT, 'client/static/world');
const metaPath = path.join(WORLD, 'meta.json');
const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
const lod2 = JSON.parse(fs.readFileSync(path.join(WORLD, 'lod2.json'), 'utf8'));

function pointInRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1];
    if (((yi > lat) !== (yj > lat)) && (lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi)) inside = !inside;
  }
  return inside;
}
function uniqueRings(rings) {
  const seen = new Set();
  return (rings || []).filter((r) => {
    const key = r.join(',');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
function pointInRings(lon, lat, rings) {
  let inside = false;
  for (const r of rings) if (pointInRing(lon, lat, r)) inside = !inside;
  return inside;
}
function ringArea(ring) {
  let s = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) s += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
  return Math.abs(s) / 2;
}
function ringCentroid(ring) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const f = ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
    a += f; cx += (ring[j] + ring[i]) * f; cy += (ring[j + 1] + ring[i + 1]) * f;
  }
  if (Math.abs(a) < 1e-14) return [ring[0], ring[1]];
  return [cx / (3 * a), cy / (3 * a)];
}
function distToRing(x, y, ring) {
  let best = Infinity;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const ax = ring[j], ay = ring[j + 1], bx = ring[i], by = ring[i + 1];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy + 1e-18)));
    const px = ax + t * dx, py = ay + t * dy;
    const d = Math.hypot(x - px, y - py);
    if (d < best) best = d;
  }
  return best;
}
function interiorPoint(rings) {
  if (!rings || !rings.length) return null;
  let best = null, bestClear = -1;
  const consider = (x, y) => {
    if (!pointInRings(x, y, rings)) return;
    let d = Infinity;
    for (const r of rings) d = Math.min(d, distToRing(x, y, r));
    if (d > bestClear) { bestClear = d; best = [x, y]; }
  };
  for (const ring of rings) {
    if (!ring || ring.length < 6) continue;
    const [cx, cy] = ringCentroid(ring);
    consider(cx, cy);
    let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
    for (let k = 0; k + 1 < ring.length; k += 2) {
      const lon = ring[k], lat = ring[k + 1];
      if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
    }
    // Horizontal scanlines: every interior interval midpoint is guaranteed inside the ring.
    for (const f of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      const y = minLat + (maxLat - minLat) * f;
      const xs = [];
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        const y1 = ring[j + 1], y2 = ring[i + 1];
        if ((y1 > y) !== (y2 > y)) {
          const x1 = ring[j], x2 = ring[i];
          xs.push(x1 + ((x2 - x1) * (y - y1)) / (y2 - y1));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        consider((xs[k] + xs[k + 1]) / 2, y);
      }
    }
    // Unknown orientation / holes: a tiny grid over this ring's bbox as a final fallback.
    if (!best) {
      const N = 12;
      for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
        consider(minLon + ((maxLon - minLon) * (i + 0.5)) / (N + 1), minLat + ((maxLat - minLat) * (j + 0.5)) / (N + 1));
      }
    }
  }
  if (best) return best;
  let bestRing = rings[0], bestArea = 0;
  for (const r of rings) { const a = ringArea(r); if (a > bestArea) { bestArea = a; bestRing = r; } }
  return ringCentroid(bestRing);
}

let changed = 0;
for (let pid = 0; pid < meta.provinces.length; pid++) {
  const p = meta.provinces[pid];
  const rings = uniqueRings(lod2[pid]);
  const readableArea = rings.reduce((sum, r) => sum + ringArea(r), 0);
  if (!rings || !rings.length || readableArea < 1e-10) {
    if (!Number.isFinite(p.lon) || !Number.isFinite(p.lat)) throw new Error(`province ${pid} ${p.name} has no polygon and no center`);
    continue; // tiny micro-territories whose simplified geometry is empty/degenerate; keep published NE point
  }
  const [lon, lat] = interiorPoint(rings);
  let rlon = Math.round(lon * 100000) / 100000;
  let rlat = Math.round(lat * 100000) / 100000;
  if (!pointInRings(rlon, rlat, rings)) {
    rlon = Math.round(lon * 1000000) / 1000000;
    rlat = Math.round(lat * 1000000) / 1000000;
  }
  if (!pointInRings(rlon, rlat, rings)) { rlon = lon; rlat = lat; }
  if (!pointInRings(rlon, rlat, rings)) throw new Error(`failed to place province ${pid} ${p.name}`);
  if (p.lon !== rlon || p.lat !== rlat) { p.lon = rlon; p.lat = rlat; changed++; }
}
fs.writeFileSync(metaPath, JSON.stringify(meta));

// Keep the checksum manifest truthful after the center fix.
const manifestPath = path.join(WORLD, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
for (const f of manifest.files) {
  const p = path.join(WORLD, f.file);
  const buf = fs.readFileSync(p);
  f.bytes = buf.length;
  f.gzip = zlib.gzipSync(buf, { level: 9 }).length;
  f.sha256 = crypto.createHash('sha256').update(buf).digest('hex');
}
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
console.log(JSON.stringify({ ok: true, provinces: meta.provinces.length, centers_fixed: changed }));
