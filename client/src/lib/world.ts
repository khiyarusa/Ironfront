import type { WorldData, WorldMeta, GraphFile, PointsFile, SeaZone, LineFeature, LakeFeature, Rings } from './types';

async function fetchJSON<T>(url: string, attempts = 3): Promise<T> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 20000) : null;
    try {
      const res = await fetch(url, ctrl ? { signal: ctrl.signal, cache: 'no-store' } : undefined);
      if (!res.ok) throw new Error(`${url}: ${res.status}`);
      return (await res.json()) as T;
    } catch (err) {
      lastError = err;
      if (attempt + 1 < attempts) await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`${url}: failed`);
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
    lakes: [],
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
  // ONE parallel wave for every detail chunk: no sequential round-trip waves, so the
  // full real map is ready quickly even on slow links / busy shared hosts. Optional
  // layers degrade safely instead of blocking the whole world.
  onProgress?.(46, 'loadingDetail');
  const emptyPoints: PointsFile = { cities: [], ports: [], airports: [], curated: [] };
  const [meta, lod1, graph, lod2, seas, points, roads, rails, rivers, lakes] = await Promise.all([
    fetchJSON<WorldMeta>('/world/meta.json'),
    fetchJSON<Rings>('/world/lod1.json'),
    fetchJSON<GraphFile>('/world/graph.json'),
    fetchJSON<Rings>('/world/lod2.json'),
    fetchJSON<SeaZone[]>('/world/seas.json').catch(() => [] as SeaZone[]),
    fetchJSON<PointsFile>('/world/points.json').catch(() => emptyPoints),
    fetchJSON<LineFeature[]>('/world/roadslines.json').catch(() => [] as LineFeature[]),
    fetchJSON<LineFeature[]>('/world/raillines.json').catch(() => [] as LineFeature[]),
    fetchJSON<LineFeature[]>('/world/rivers.json').catch(() => [] as LineFeature[]),
    fetchJSON<LakeFeature[]>('/world/lakes.json').catch(() => [] as LakeFeature[]),
  ]);
  onProgress?.(78, 'loadingDetail');
  world.meta = meta;
  world.lod1 = lod1;
  world.lod2 = lod2;
  world.graph = graph;
  world.seas = seas;
  world.points = points;
  world.roads = roads;
  world.rails = rails;
  world.rivers = rivers;
  world.lakes = lakes;
  world.provinceBBox = bboxesFor(world.lod2.length === world.meta.provinces.length ? world.lod2 : lod1);
  world.loaded.detail = true;
  world.loaded.roads = true;
  onProgress?.(100, 'ready');
}
