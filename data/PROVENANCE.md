# Data Provenance

Every dataset used by Ironfront is recorded here. No dataset without a row.

| Dataset | Source | Licence | Version / date | Transformations | Attribution shown in-app |
|---|---|---|---|---|---|
| Country borders, names (fa/en), population, GDP | Natural Earth 10m Admin 0 – Countries (`ne_10m_admin_0_countries`) | Public domain | Natural Earth vector commit `ca96624a56bd078437bca8184e78163e5039ad19` (2022-06-02), Natural Earth 5.1.x data | Simplified per LOD (Douglas–Peucker), quantised, compact JSON tiles; countries indexed 0..257 | "Map data: Natural Earth (public domain)" |
| Provinces / states, names (fa/en) | Natural Earth 10m Admin 1 – States, Provinces (`ne_10m_admin_1_states_provinces`) | Public domain | Same commit | Simplified per LOD (tolerance 0.35°, 0.08°, 0.02°), real first-level names kept, center moved strictly inside each admin-1 polygon (interior point) so no center floats in water; 7 unnamed NE tiny island/Antarctic features labeled from known geography and 25 micro atolls/city-states keep published NE points and are reported by `check_province_centers.mjs`, indexed pids | "Map data: Natural Earth (public domain)" |
| Cities and capitals | Natural Earth 10m Populated Places (`ne_10m_populated_places`) | Public domain | Same commit | Names fa/en, population, coordinates; city→province assignment by point-in-polygon/nearest centroid | "Natural Earth (public domain)" |
| Ports | Natural Earth 10m Ports (`ne_10m_ports`) | Public domain | Same commit | Point layer; assigned to province and nearest sea zone | "Natural Earth (public domain)" |
| Airports | Natural Earth 10m Airports (`ne_10m_airports`) | Public domain | Same commit | Point layer with IATA/gps codes and fa/en names | "Natural Earth (public domain)" |
| Roads (strategic network + display lines) | Natural Earth 10m Roads (`ne_10m_roads`) | Public domain | Same commit | Simplified display polylines; province road graph built as strategic spanning network over province capitals + land adjacency (documented transformation) | "Roads: Natural Earth (public domain)" |
| Rail lines + rail graph | Natural Earth 10m Railroads (`ne_10m_railroads`) | Public domain | Same commit | Simplified display lines; province rail graph as deterministic subset of strategic road graph connecting high-population provinces | "Rail: Natural Earth (public domain)" |
| Sea zones and marine labels | Natural Earth 10m Geography Marine Polygons (`ne_10m_geography_marine_polys`) | Public domain | Same commit | Simplified polygons; ocean/sea classes kept; fa/en names | "Seas: Natural Earth (public domain)" |
| Terrain regions (mountains, deserts, plains, tundra, plateau, wetlands) | Natural Earth 10m Geography Regions Polygons (`ne_10m_geography_regions_polys`) | Public domain | Same commit | Province terrain assigned by centroid-in-region with real region classes; fallback `plains` | "Terrain: Natural Earth (public domain)" |
| Rivers | Natural Earth 10m Rivers + Lake Centerlines (`ne_10m_rivers_lake_centerlines`) | Public domain | Same commit | Simplified polylines, River class only | "Rivers: Natural Earth (public domain)" |
| Straits / chokepoints (17) | Curated public geographic facts (Hormuz, Suez, Malacca, Bosphorus, Panama, Gibraltar, Bab el-Mandeb, Danish, Taiwan, English Channel, Korea, Luzon, Mozambique, Cape of Good Hope, Magellan, Bering, Turkish Straits) | Project data (facts) | 2026-12-30 | Coordinates and fa/en names authored in `data/straits.json` | "Chokepoints: curated public geography" |
| Strategic point POIs (military/naval bases, nuclear sites, oil/gas fields, mines, dams, spaceports, industrial centres) | Curated public-estimate coordinates (`data/curated_points.json`), approximate public knowledge | Project data (public estimates) | 2026-12-30 | Placed on map, assigned to nearest province; fa/en labels | "Strategic points: curated public estimates" |
| Country military strength / province resource & industry splits | Derived from Natural Earth population/GDP plus documented deterministic formulas (reasonable public-scale estimates, not operational data) | Derived from public domain NE | 2026-12-30 | Pop split by city pop + area; GDP split by population/city weight; military tier from GDP/pop formula; resources seeded by real resource provinces/curated fields | "Country status: public estimates derived from Natural Earth" |
| City / province projection data | Natural Earth (public domain) + Natural Earth populated places | Public domain | Same commit | Equirectangular projection lon [-180,180], lat [-85,85]; compact binary/JSON tile payloads | "Natural Earth (public domain)" |

Raw source files are not committed (size); `pipeline/fetch_world_data.sh` pins the exact commit and
`server/src/bin/worldgen.rs` regenerates `client/static/world/*`. Generated files are versioned and
checksummed in `client/static/world/manifest.json`.

OpenStreetMap (ODbL) was evaluated for roads/rail/ports/airports; the 10m Natural Earth strategic
network was chosen for the first slice because it is public domain, globally complete and keeps the
initial map payload under the 6 MB weak-phone gate. An OSM ODbL enhancement pass is a documented
post-slice option with in-app ODbL attribution.
