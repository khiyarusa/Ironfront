#!/usr/bin/env python3
"""Colour-grade Natural Earth I HR into the deep natural atlas master.

The committed tiles were built from a graded 10800x5400 master. The channel curves in
raster_grade_luts.json reproduce that deep natural palette (warm terrain, cool deep water)
from the public-domain Natural Earth I GeoTIFF so the raster pipeline is reproducible.

Usage:
  python3 pipeline/grade_raster.py \
    --raw /tmp/ne-raster/NE1_HR_LC_SR_W_DR.tif \
    --out /tmp/ne-raster/graded-master.png
"""
import argparse
import json
import os
from PIL import Image, ImageChops

Image.MAX_IMAGE_PIXELS = None


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser()
    ap.add_argument('--raw', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--luts', default=os.path.join(here, 'raster_grade_luts.json'))
    ap.add_argument('--width', type=int, default=10800)
    ap.add_argument('--height', type=int, default=5400)
    args = ap.parse_args()
    luts = json.load(open(args.luts))
    raw = Image.open(args.raw).convert('RGB').resize((args.width, args.height), Image.Resampling.LANCZOS)
    r, g, b = raw.split()
    # Water pixels (ocean, lakes, rivers) are blue-dominant in the Natural Earth I raster.
    water_mask = ImageChops.multiply(
        ImageChops.subtract(b, r).point(lambda v: 255 if v > 18 else 0),
        ImageChops.subtract(b, g).point(lambda v: 255 if v > 6 else 0),
    )
    land = luts['land']
    water = luts['water']
    land_img = Image.merge('RGB', (r.point(land[0]), g.point(land[1]), b.point(land[2])))
    water_img = Image.merge('RGB', (r.point(water[0]), g.point(water[1]), b.point(water[2])))
    out = Image.composite(water_img, land_img, water_mask)
    out.save(args.out, 'PNG', optimize=False)
    print(f'wrote {args.out} {out.size[0]}x{out.size[1]}')


if __name__ == '__main__':
    main()
