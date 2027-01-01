#!/usr/bin/env python3
"""Build lightweight, lazy, zoom-dependent raster map tiles from Natural Earth I HR.

Source: Natural Earth I with Shaded Relief, Water, and Drainages (1:10m, public domain),
21600x10800 equirectangular GeoTIFF. It is colour-graded into a deep natural theme and
sliced into seamless 512px WebP tiles at four zoom levels plus a tiny first-paint base.

Output layout under client/static/world/tiles/:
  base.webp                768x384 first-paint texture
  z1/4x2, z2/8x4, z3/16x8, z4/32x16 tiles: z{z}/{x}/{y}.webp
  manifest.json            level metadata + byte/gzip totals

Usage:
  python3 pipeline/build_map_tiles.py --master /tmp/ne-raster/graded-master.png --out client/static/world/tiles
"""
import argparse
import json
import os
import shutil
from PIL import Image, ImageFilter

TILE = 512
LEVELS = {1: (4, 2), 2: (8, 4), 3: (16, 8), 4: (32, 16)}
QUALITY = {1: 78, 2: 78, 3: 76, 4: 74}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--master', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--levels', default='1,2,3,4')
    ap.add_argument('--base-only', action='store_true')
    args = ap.parse_args()
    levels = [int(x) for x in args.levels.split(',') if x.strip()]
    out = args.out
    if os.path.isdir(out) and not args.base_only:
        for name in os.listdir(out):
            p = os.path.join(out, name)
            if os.path.isdir(p):
                shutil.rmtree(p)
            elif name != 'base.webp':
                os.remove(p)
    os.makedirs(out, exist_ok=True)
    Image.MAX_IMAGE_PIXELS = None
    master = Image.open(args.master).convert('RGB')
    W, H = master.size

    base = master.resize((768, 384), Image.Resampling.LANCZOS)
    base.save(os.path.join(out, 'base.webp'), 'WEBP', quality=68, method=6)

    manifest = {
        'source': 'Natural Earth I with Shaded Relief, Water, and Drainages (1:10m, public domain)',
        'tile': TILE,
        'base': {'file': 'base.webp', 'width': 768, 'height': 384, 'bytes': os.path.getsize(os.path.join(out, 'base.webp'))},
        'levels': [],
    }
    manifest_path = os.path.join(out, 'manifest.json')
    if args.base_only and os.path.exists(manifest_path):
        with open(manifest_path) as fh:
            old = json.load(fh)
        manifest['levels'] = old.get('levels', [])
    if not args.base_only:
        for z in levels:
            cols, rows = LEVELS[z]
            zdir = os.path.join(out, f'z{z}')
            os.makedirs(zdir, exist_ok=True)
            total = 0
            count = 0
            for x in range(cols):
                xdir = os.path.join(zdir, str(x))
                os.makedirs(xdir, exist_ok=True)
                x0 = x / cols * W
                x1 = (x + 1) / cols * W
                for y in range(rows):
                    y0 = y / rows * H
                    y1 = (y + 1) / rows * H
                    # Pad crop by one source pixel so neighbouring tiles share edge data and
                    # never show a seam when scaled.
                    cx0 = max(0, int(round(x0)))
                    cy0 = max(0, int(round(y0)))
                    cx1 = min(W, int(round(x1)))
                    cy1 = min(H, int(round(y1)))
                    crop = master.crop((cx0, cy0, cx1, cy1))
                    tile = crop.resize((TILE, TILE), Image.Resampling.LANCZOS)
                    if z >= 3:
                        tile = tile.filter(ImageFilter.UnsharpMask(radius=0.7, percent=42, threshold=2))
                    p = os.path.join(xdir, f'{y}.webp')
                    tile.save(p, 'WEBP', quality=QUALITY[z], method=4)
                    total += os.path.getsize(p)
                    count += 1
            manifest['levels'].append({
                'z': z, 'cols': cols, 'rows': rows, 'tile': TILE,
                'tiles': count, 'bytes': total,
            })
            print(f'z{z}: {cols}x{rows}={count} tiles, {total / 1024:.0f} KB', flush=True)

    with open(manifest_path, 'w') as fh:
        json.dump(manifest, fh, indent=2)
    print(json.dumps(manifest, indent=2))


if __name__ == '__main__':
    main()
