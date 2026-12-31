import type { WorldData, WorldMeta, GraphFile, PointsFile, SeaZone, LineFeature, Rings } from './types';

async function fetchJSON<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return (await res.json()) as T;
}

function bboxesFor(rings: Rings): Float32Array {
  const out = new Float32Array(rings.length * 4);
  for (let i = 0; i < rings.length; i++) {
    let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
    const item = rings[i] || [];
    for (const ring of item) {
      for (let k = 0; k + 1 < ring.length; k += 2) {
        const lon = ring[k], lat = ring[k + 1];
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
    }
    if (!Number.isFinite(minLon)) { minLon = 0; maxLon = 0; minLat = 0; maxLat = 0; }
    out[i * 4] = minLon; out[i * 4 + 1] = minLat; out[i * 4 + 2] = maxLon; out[i * 4 + 3] = maxLat;
  }
  return out;
}

export async function loadWorldBase(onProgress?: (pct: number, key: string) => void): Promise<WorldData> {
  onProgress?.(10, 'loadingWorld');
  // Compact base metadata: countries + province centers only (no names/heavy fields) so the
  // map is tappable to pick a country immediately; full real names/province data load in detail.
  const rawMeta = await fetchJSON<any>('/world/meta-base.json');
  const meta: WorldMeta = {
    ...rawMeta,
    provinces: (rawMeta.provinces || []).map((p: any) => ({ ...p, name: p.name || '', fa: p.fa || '' })),
  };
  const [_, lod0] = await Promise.all([
    Promise.resolve(meta),
    fetchJSON<Rings>('/world/lod0.json'),
  ]);
  onProgress?.(40, 'base');
  const world: WorldData = {
    meta,
    lod0,
    lod1: [],
    lod2: [],
    graph: { land: [], road: [], rail: [], air: [], seaEdges: [], portZones: [], straits: [], hubs: [] },
    seas: [],
    points: { cities: [], ports: [], airports: [], curated: [] },
    roads: [],
    rails: [],
    rivers: [],
    provinceBBox: new Float32Array(meta.provinces.length * 4),
    countryBBox: bboxesFor(lod0),
    loaded: { base: true, detail: false, roads: false },
  };
  for (let i = 0; i < meta.provinces.length; i++) {
    const p = meta.provinces[i];
    world.provinceBBox[i * 4] = p.lon - 0.8;
    world.provinceBBox[i * 4 + 1] = p.lat - 0.8;
    world.provinceBBox[i * 4 + 2] = p.lon + 0.8;
    world.provinceBBox[i * 4 + 3] = p.lat + 0.8;
  }
  return world;
}

export async function loadWorldDetail(world: WorldData, onProgress?: (pct: number, key: string) => void): Promise<void> {
  // Progressive, cacheable chunks: gameplay core first, then heavy geometry/points/lines.
  onProgress?.(46, 'loadingDetail');
  const [meta, lod1, graph] = await Promise.all([
    fetchJSON<WorldMeta>('/world/meta.json'),
    fetchJSON<Rings>('/world/lod1.json'),
    fetchJSON<GraphFile>('/world/graph.json'),
  ]);
  world.meta = meta;
  world.lod1 = lod1;
  world.graph = graph;
  onProgress?.(58, 'loadingDetail');
  world.lod2 = await fetchJSON<Rings>('/world/lod2.json');
  onProgress?.(72, 'loadingDetail');
  const [seas, points] = await Promise.all([
    fetchJSON<SeaZone[]>('/world/seas.json'),
    fetchJSON<PointsFile>('/world/points.json'),
  ]);
  world.seas = seas;
  world.points = points;
  onProgress?.(86, 'loadingDetail');
  const [roads, rails, rivers] = await Promise.all([
    fetchJSON<LineFeature[]>('/world/roadslines.json'),
    fetchJSON<LineFeature[]>('/world/raillines.json').catch(() => [] as LineFeature[]),
    fetchJSON<LineFeature[]>('/world/rivers.json').catch(() => [] as LineFeature[]),
  ]);
  world.roads = roads;
  world.rails = rails;
  world.rivers = rivers;
  world.provinceBBox = bboxesFor(world.lod2.length === world.meta.provinces.length ? world.lod2 : lod1);
  world.loaded.detail = true;
  world.loaded.roads = true;
  onProgress?.(100, 'ready');
}
