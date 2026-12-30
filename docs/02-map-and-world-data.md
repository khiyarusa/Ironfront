# Map and World Data — All Countries, All Provinces, From Day One

## Hard rule
The first slice already contains the FULL real world: every country, its provinces/states,
capitals, major cities, roads, rail, sea zones, straits, ports and strategic points.
A regional or 12-country map is a defect, not a slice. Systems are proven ON the full map.

## Layers (each toggleable, each map-first)
1. **Ownership** — country colour per province, front lines glowing where war is active.
2. **Provinces** — borders by zoom level; province fill shows owner, occupation stripes when occupied.
3. **Roads & rail** — highway network between provinces and capitals; rail lines; bridges/tunnels flagged.
4. **Seas & straits** — named sea zones, straits/chokepoints (Hormuz, Suez, Malacca, Bosphorus,
   Panama, Gibraltar, Bab el-Mandeb, Danish straits, Taiwan Strait, English Channel, Korea Strait,
   Luzon Strait, Mozambique Channel, Cape of Good Hope route, Magellan, Bering, Turkish Straits),
   naval routes between ports, blockade rings.
5. **Points** — capital, major cities, industrial centres, oil/gas fields, mines, military bases,
   air bases, naval bases, nuclear sites, dams, airports, spaceports. Icon + label by zoom.
6. **Terrain** — mountain, desert, jungle, forest, plains, river lines, marsh, tundra; terrain tints
   under ownership at close zoom, with combat/movement effects (doc 05).
7. **Live status** — battles (fire + progress ring), army markers moving along roads/sea/air routes,
   supply lines, trade routes with animated flow, sanctions/blockade shading, event markers.

## Data sources and licence (provenance recorded per dataset in data/PROVENANCE.md)
- Country/province borders: Natural Earth (public domain) admin-0/admin-1, simplified per LOD.
- Roads/rail/ports/airports/cities: OpenStreetMap extracts (ODbL, attribution in-app) reduced to
  strategic network: motorways/trunk roads between province capitals, main rail lines, major ports.
- Population/economy: World Bank / UN public data, year recorded.
- Military strength/resources: public estimates (e.g. published defence spending, reserves) recorded
  as estimates with source and date; game balance numbers are derived, documented, never hidden.
- Sensitive borders: one documented fixed decision per disputed area in data/BORDERS.md, neutral
  presentation, no propaganda; disputed provinces marked disputed in-game.

## Geometry pipeline
- Offline pipeline (Rust) ingests source data, simplifies polygons per LOD (world/region/close),
  builds adjacency graph (land, strait crossing, sea zone, air corridor), road/rail graph between
  province nodes, sea-zone graph, point index (spatial grid), label anchors.
- Output: compact binary/JSON tiles per LOD + graph files, versioned, checksummed, cached by PWA.
- Adjacency is truth for movement/combat; geometry is truth for rendering; both tested (doc 13).

## Rendering and weak-phone performance gate
- Canvas/WebGL vector renderer; only viewport provinces drawn (culling); three LODs; label declutter
  by priority (capital > city > province > point) and zoom; ownership/front as separate cheap layers.
- Budgets: 60fps pan/zoom on a weak 2GB Android phone, first map paint < 2.5s on 4G,
  map data initial download < 6MB compressed, RAM < 250MB in tab. Measured numerically every stage;
  a stage that breaks the budget does not pass, however pretty.
- Animation is cheap: dashed flow lines, pulsing battle markers, moving unit dots along precomputed
  paths; no heavy shaders, no per-frame allocation in the render loop.

## Zoom behaviour
- World: countries coloured, capitals of major powers, sea names, front glow.
- Region: provinces, major cities, highways, ports, straits labelled.
- Close: all points, road/rail detail, terrain tint, army stacks, supply/trade flow.
- Pinch, wheel, double-tap, buttons; inertia; fly-to search (country/city/province) in Persian+English.
