#!/usr/bin/env python3
"""Build accurate real-world hydrography for Ironfront from public-domain Natural Earth data.

Outputs compact rivers.json + lakes.json (Natural Earth 10m, public domain) with:
- all River + Lake Centerline features up to scalerank 8, simplified at 0.02 deg and
  rounded to 0.01 deg (about 1 km) so rivers stay continuous instead of breaking apart;
- every lake/reservoir/alkaline-lake polygon (outer ring + holes) simplified at 0.02 deg;
- each river line oriented high -> low using the public-domain NOAA ETOPO5 elevation grid,
  and disconnected mouths snapped to nearby ocean water when they stop just short of it.

Usage:
  python3 pipeline/build_hydro.py \
    --rivers /tmp/ne/ne_10m_rivers_lake_centerlines.geojson \
    --lakes /tmp/ne/ne_10m_lakes.geojson \
    --etopo /tmp/etopo/ETOPO5.DAT \
    --out client/static/world
"""
import argparse
import json
import math
import os
import struct
from collections import defaultdict

RIVER_MAX_RANK = 8
SIMPLIFY_TOL = 0.02
ROUND = 2


def dp_simplify(points, tol):
    if len(points) <= 2:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        a, b = stack.pop()
        if b <= a + 1:
            continue
        ax, ay = points[a]
        bx, by = points[b]
        dx, dy = bx - ax, by - ay
        den = dx * dx + dy * dy
        max_d = -1.0
        idx = -1
        for i in range(a + 1, b):
            px, py = points[i]
            if den == 0:
                d = math.hypot(px - ax, py - ay)
            else:
                t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / den))
                d = math.hypot(px - (ax + t * dx), py - (ay + t * dy))
            if d > max_d:
                max_d = d
                idx = i
        if max_d > tol and idx > 0:
            keep[idx] = True
            stack.append((a, idx))
            stack.append((idx, b))
    return [p for p, k in zip(points, keep) if k]


def flat(points):
    out = []
    for x, y in points:
        out.append(round(x, ROUND))
        out.append(round(y, ROUND))
    return out


def dedupe_flat(arr):
    out = []
    for i in range(0, len(arr), 2):
        if out and out[-2] == arr[i] and out[-1] == arr[i + 1]:
            continue
        out.append(arr[i])
        out.append(arr[i + 1])
    return out


def bbox_flat(arr):
    xs = arr[0::2]
    ys = arr[1::2]
    return min(xs), min(ys), max(xs), max(ys)


def pip_pairs(x, y, ring):
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi):
            inside = not inside
        j = i
    return inside


class ETOPO5:
    def __init__(self, path):
        self.data = open(path, 'rb').read()
        if len(self.data) != 2160 * 4320 * 2:
            raise SystemExit(f'unexpected ETOPO5 size: {len(self.data)}')

    def elev(self, lon, lat):
        lat = max(-89.99, min(89.99, lat))
        row = int((90.0 - lat) * 12.0)
        col = int((lon % 360.0) * 12.0)
        row = max(0, min(2159, row))
        col = max(0, min(4319, col))
        off = (row * 4320 + col) * 2
        return struct.unpack('>h', self.data[off:off + 2])[0]

    def nearest_water(self, lon, lat, max_deg=0.55):
        best = None
        best_d = max_deg
        step = 1.0 / 12.0
        r = int(math.ceil(max_deg / step))
        for dy in range(-r, r + 1):
            for dx in range(-r, r + 1):
                d = math.hypot(dx, dy) * step
                if d > best_d:
                    continue
                if self.elev(lon + dx * step, lat + dy * step) <= 0:
                    best_d = d
                    best = (lon + dx * step, lat + dy * step)
        return best


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--rivers', required=True)
    ap.add_argument('--lakes', required=True)
    ap.add_argument('--etopo', default='')
    ap.add_argument('--out', required=True)
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    etopo = ETOPO5(args.etopo) if args.etopo and os.path.exists(args.etopo) else None

    lakes_src = json.load(open(args.lakes))['features']
    lake_out = []
    lake_polys = []  # (rings, bbox) for containment tests
    for f in lakes_src:
        p = f['properties']
        g = f['geometry']
        if not g:
            continue
        polys = [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']
        out_polys = []
        for poly in polys:
            rings = []
            for ring in poly:
                if len(ring) < 4:
                    continue
                simp = dp_simplify(ring, SIMPLIFY_TOL)
                arr = dedupe_flat(flat(simp))
                if len(arr) >= 8:
                    rings.append(arr)
            if rings:
                out_polys.append(rings)
                lake_polys.append((rings, bbox_flat(rings[0])))
        if not out_polys:
            continue
        lake_out.append({
            'n': p.get('name') or p.get('name_en') or '',
            'fa': p.get('name_fa') or '',
            'r': int(p.get('scalerank') or 9),
            'l': out_polys,
        })
    # Spatial grid for lake containment (2-degree cells)
    lake_grid = defaultdict(list)
    for idx, (rings, b) in enumerate(lake_polys):
        for gx in range(int(math.floor(b[0] / 2)), int(math.floor(b[2] / 2)) + 1):
            for gy in range(int(math.floor(b[1] / 2)), int(math.floor(b[3] / 2)) + 1):
                lake_grid[(gx, gy)].append(idx)

    def lake_at(x, y, pad=0.0):
        for idx in lake_grid.get((int(math.floor(x / 2)), int(math.floor(y / 2))), []):
            rings, b = lake_polys[idx]
            if x < b[0] - pad or x > b[2] + pad or y < b[1] - pad or y > b[3] + pad:
                continue
            for k, arr in enumerate(rings):
                pairs = [(arr[i], arr[i + 1]) for i in range(0, len(arr) - 1, 2)]
                if pip_pairs(x, y, pairs):
                    return True if k == 0 else False
        return False

    rivers_src = json.load(open(args.rivers))['features']
    raw_lines = []
    for f in rivers_src:
        p = f['properties']
        rank = int(p.get('scalerank') or 9)
        fc = p.get('featurecla') or ''
        if rank > RIVER_MAX_RANK or fc not in ('River', 'Lake Centerline'):
            continue
        g = f['geometry']
        if not g:
            continue
        lines = [g['coordinates']] if g['type'] == 'LineString' else g['coordinates']
        for line in lines:
            if len(line) < 2:
                continue
            simp = dp_simplify(line, SIMPLIFY_TOL)
            if len(simp) < 2:
                continue
            # ETOPO5 orientation: first point is the higher (source) end.
            if etopo:
                e0 = etopo.elev(simp[0][0], simp[0][1])
                e1 = etopo.elev(simp[-1][0], simp[-1][1])
                if e1 > e0 + 5:
                    simp = list(reversed(simp))
            arr = dedupe_flat(flat(simp))
            if len(arr) >= 4:
                raw_lines.append({'a': arr, 'r': rank, 'fc': fc})

    # Endpoint grid for connectivity tests (0.25-degree cells)
    end_grid = defaultdict(list)
    line_grid = defaultdict(list)
    for i, rec in enumerate(raw_lines):
        a = rec['a']
        end_grid[(int(math.floor(a[0] / 0.25)), int(math.floor(a[1] / 0.25)))].append((i, 0))
        end_grid[(int(math.floor(a[-2] / 0.25)), int(math.floor(a[-1] / 0.25)))].append((i, 1))
        xs = a[0::2]
        ys = a[1::2]
        for gx in range(int(math.floor(min(xs))), int(math.floor(max(xs))) + 1):
            for gy in range(int(math.floor(min(ys))), int(math.floor(max(ys))) + 1):
                line_grid[(gx, gy)].append(i)

    def near_other_endpoint(i, x, y, tol=0.18):
        gx = int(math.floor(x / 0.25))
        gy = int(math.floor(y / 0.25))
        for ix in range(gx - 1, gx + 2):
            for iy in range(gy - 1, gy + 2):
                for j, which in end_grid.get((ix, iy), []):
                    if j == i:
                        continue
                    a = raw_lines[j]['a']
                    sx, sy = (a[0], a[1]) if which == 0 else (a[-2], a[-1])
                    if math.hypot(sx - x, sy - y) <= tol:
                        return True
        return False

    def dist_pt_seg(px, py, ax, ay, bx, by):
        dx, dy = bx - ax, by - ay
        den = dx * dx + dy * dy
        if den == 0:
            return math.hypot(px - ax, py - ay)
        t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / den))
        return math.hypot(px - (ax + t * dx), py - (ay + t * dy))

    def near_other_line(i, x, y, tol=0.08):
        for j in line_grid.get((int(math.floor(x)), int(math.floor(y))), []):
            if j == i:
                continue
            a = raw_lines[j]['a']
            for k in range(0, len(a) - 3, 2):
                ax, ay, bx, by = a[k], a[k + 1], a[k + 2], a[k + 3]
                if min(ax, bx) - tol <= x <= max(ax, bx) + tol and min(ay, by) - tol <= y <= max(ay, by) + tol:
                    if dist_pt_seg(x, y, ax, ay, bx, by) <= tol:
                        return True
        return False

    stats = defaultdict(int)
    snapped = 0
    for i, rec in enumerate(raw_lines):
        a = rec['a']
        # Only repair the lower (mouth) endpoint when it is disconnected and stops short of water.
        e_start = etopo.elev(a[0], a[1]) if etopo else 1
        e_end = etopo.elev(a[-2], a[-1]) if etopo else 0
        mouth_at_start = e_start < e_end
        mx, my = (a[0], a[1]) if mouth_at_start else (a[-2], a[-1])
        if lake_at(mx, my, 0.03):
            stats['mouth_lake'] += 1
            continue
        if etopo and etopo.elev(mx, my) <= 0:
            stats['mouth_sea'] += 1
            continue
        if near_other_endpoint(i, mx, my, 0.18):
            stats['mouth_junction'] += 1
            continue
        if near_other_line(i, mx, my, 0.08):
            stats['mouth_on_line'] += 1
            continue
        if etopo:
            water = etopo.nearest_water(mx, my, 0.55)
            if water:
                wx, wy = round(water[0], ROUND), round(water[1], ROUND)
                if mouth_at_start:
                    a[0], a[1] = wx, wy
                else:
                    a[-2], a[-1] = wx, wy
                snapped += 1
                stats['mouth_snapped_sea'] += 1
                continue
        stats['mouth_inland_sink'] += 1

    # Final validation stats after snapping.
    for i, rec in enumerate(raw_lines):
        a = rec['a']
        if lake_at(a[-2], a[-1], 0.03):
            stats['final_lake'] += 1
        elif etopo and etopo.elev(a[-2], a[-1]) <= 0:
            stats['final_sea'] += 1
        elif near_other_endpoint(i, a[-2], a[-1], 0.18) or near_other_line(i, a[-2], a[-1], 0.08):
            stats['final_junction'] += 1
        else:
            stats['final_inland_sink'] += 1
        if etopo:
            es = etopo.elev(a[0], a[1])
            em = etopo.elev(a[-2], a[-1])
            if es > em:
                stats['source_higher'] += 1
            else:
                stats['source_not_higher'] += 1
            # Count large uphill steps along the oriented line (allow 5 m ETOPO noise).
            for k in range(0, len(a) - 3, 2):
                if etopo.elev(a[k + 2], a[k + 3]) - etopo.elev(a[k], a[k + 1]) > 5:
                    stats['uphill_steps'] += 1
                    break

    rivers_out = [{'l': [rec['a']], 'r': rec['r'], 'k': 1 if rec['fc'] == 'Lake Centerline' else 0} for rec in raw_lines]
    with open(os.path.join(args.out, 'rivers.json'), 'w') as fh:
        json.dump(rivers_out, fh, separators=(',', ':'))
    with open(os.path.join(args.out, 'lakes.json'), 'w') as fh:
        json.dump(lake_out, fh, separators=(',', ':'))
    report = {
        'source': 'Natural Earth 10m rivers/lakes public domain; NOAA ETOPO5 public domain',
        'river_max_rank': RIVER_MAX_RANK,
        'simplify_deg': SIMPLIFY_TOL,
        'rivers': len(rivers_out),
        'river_points': sum(len(r['l'][0]) // 2 for r in rivers_out),
        'lakes': len(lake_out),
        'lake_polygons': len(lake_polys),
        'snapped_mouths': snapped,
        'stats': dict(stats),
    }
    with open(os.path.join(args.out, 'hydro-report.json'), 'w') as fh:
        json.dump(report, fh, indent=2)
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
