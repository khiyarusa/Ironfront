#!/usr/bin/env bash
# Fetch pinned public-domain sources for the offline world + map pipeline.
# Raw files are NOT committed; see data/PROVENANCE.md.
set -euo pipefail
REV="ca96624a56bd078437bca8184e78163e5039ad19"
DIR="${NE_DIR:-/tmp/opencode/ne}"
RASTER_DIR="${NE_RASTER_DIR:-/tmp/ne-raster}"
ETOPO_DIR="${ETOPO_DIR:-/tmp/etopo}"
mkdir -p "$DIR" "$RASTER_DIR" "$ETOPO_DIR"
FILES=(
  ne_10m_admin_0_countries
  ne_10m_admin_1_states_provinces
  ne_10m_populated_places
  ne_10m_ports
  ne_10m_airports
  ne_10m_roads
  ne_10m_railroads
  ne_10m_geography_marine_polys
  ne_10m_geography_regions_polys
  ne_10m_rivers_lake_centerlines
  ne_10m_lakes
  ne_10m_lakes_europe
)
for f in "${FILES[@]}"; do
  if [ ! -s "$DIR/$f.geojson" ]; then
    echo "fetching $f"
    curl -fsSL "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${REV}/geojson/${f}.geojson" -o "$DIR/$f.geojson"
  fi
done
if [ ! -s "$RASTER_DIR/NE1_HR_LC_SR_W_DR.tif" ]; then
  echo "fetching Natural Earth I HR raster (v2.0.0, public domain)"
  curl -fsSL "https://naciscdn.org/naturalearth/10m/raster/NE1_HR_LC_SR_W_DR.zip" -o "$RASTER_DIR/NE1_HR_LC_SR_W_DR.zip"
  (cd "$RASTER_DIR" && unzip -o -q NE1_HR_LC_SR_W_DR.zip)
fi
if [ ! -s "$ETOPO_DIR/ETOPO5.DAT" ]; then
  echo "fetching NOAA ETOPO5 5-minute relief (public domain)"
  curl -fsSL "https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO5/TOPO/ETOPO5/ETOPO5.DAT" -o "$ETOPO_DIR/ETOPO5.DAT"
fi
cat <<'EOF'
Pinned public-domain sources ready.
Next steps:
  1) python3 pipeline/build_hydro.py --rivers "$NE_DIR/ne_10m_rivers_lake_centerlines.geojson" \
       --lakes "$NE_DIR/ne_10m_lakes.geojson" --lakes-extra "$NE_DIR/ne_10m_lakes_europe.geojson" \
       --etopo "$ETOPO_DIR/ETOPO5.DAT" --out client/static/world
  2) python3 pipeline/grade_raster.py --raw "$NE_RASTER_DIR/NE1_HR_LC_SR_W_DR.tif" --out /tmp/ne-raster/graded-master.png
  3) python3 pipeline/build_map_tiles.py --master /tmp/ne-raster/graded-master.png --out client/static/world/tiles
EOF
