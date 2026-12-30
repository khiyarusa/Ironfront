#!/usr/bin/env bash
# Fetch pinned Natural Earth 10m GeoJSON sources for the offline world pipeline.
# Raw files are NOT committed; see data/PROVENANCE.md.
set -euo pipefail
REV="ca96624a56bd078437bca8184e78163e5039ad19"
DIR="${NE_DIR:-/tmp/opencode/ne}"
mkdir -p "$DIR"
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
)
for f in "${FILES[@]}"; do
  if [ ! -s "$DIR/$f.geojson" ]; then
    echo "fetching $f"
    curl -fsSL "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${REV}/geojson/${f}.geojson" -o "$DIR/$f.geojson"
  fi
done
echo "Natural Earth pinned sources ready in $DIR"
