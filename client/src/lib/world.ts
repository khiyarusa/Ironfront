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
  const [meta, lod0] = await Promise.all([
    fetchJSON<WorldMeta>('/world/meta-base.json'),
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
  const keys = ['meta', 'lod1', 'lod2', 'graph', 'seas', 'points', 'roads'];
  let done = 0;
  const step = () => { done++; onProgress?.(40 + Math.round((done / keys.length) * 55), 'loadingDetail'); };
  const [meta, lod1, lod2, graph, seas, points, roads, rails, rivers] = await Promise.all([
    fetchJSON<WorldMeta>('/world/meta.json').then((r) => { step(); return r; }),
    fetchJSON<Rings>('/world/lod1.json').then((r) => { step(); return r; }),
    fetchJSON<Rings>('/world/lod2.json').then((r) => { step(); return r; }),
    fetchJSON<GraphFile>('/world/graph.json').then((r) => { step(); return r; }),
    fetchJSON<SeaZone[]>('/world/seas.json').then((r) => { step(); return r; }),
    fetchJSON<PointsFile>('/world/points.json').then((r) => { step(); return r; }),
    fetchJSON<LineFeature[]>('/world/roadslines.json').then((r) => { step(); return r; }),
    fetchJSON<LineFeature[]>('/world/raillines.json').catch(() => [] as LineFeature[]),
    fetchJSON<LineFeature[]>('/world/rivers.json').catch(() => [] as LineFeature[]),
  ]);
  world.meta = meta;
  world.lod1 = lod1;
  world.lod2 = lod2;
  world.graph = graph;
  world.seas = seas;
  world.points = points;
  world.roads = roads;
  world.rails = rails;
  world.rivers = rivers;
  world.provinceBBox = bboxesFor(lod2.length === world.meta.provinces.length ? lod2 : lod1);
  world.loaded.detail = true;
  world.loaded.roads = true;
  onProgress?.(100, 'ready');
}
