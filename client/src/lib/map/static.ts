import type { WorldData, Lang, PlayerView, LineFeature, LakeFeature } from '../types';
import { countryName } from '../i18n';
import { hexToRgba, type LabelCandidate } from './geometry';

const bboxCache = new WeakMap<object, [number, number, number, number]>();

function ringsBBox(rings: number[][]): [number, number, number, number] {
  let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
  for (const ring of rings) {
    for (let i = 0; i + 1 < ring.length; i += 2) {
      const lon = ring[i], lat = ring[i + 1];
      if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
    }
  }
  return [minLon, minLat, maxLon, maxLat];
}

function lineBBox(f: LineFeature): [number, number, number, number] {
  let b = bboxCache.get(f);
  if (b) return b;
  let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
  for (const l of f.l) {
    for (let i = 0; i + 1 < l.length; i += 2) {
      const lon = l[i], lat = l[i + 1];
      if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
    }
  }
  b = [minLon, minLat, maxLon, maxLat];
  bboxCache.set(f, b);
  return b;
}

function lakeBBox(f: LakeFeature): [number, number, number, number] {
  let b = bboxCache.get(f);
  if (b) return b;
  const all: number[][] = [];
  for (const poly of f.l) for (const ring of poly) all.push(ring);
  b = ringsBBox(all);
  bboxCache.set(f, b);
  return b;
}

export function drawOcean(self: any, ctx: CanvasRenderingContext2D) {
  const { width: w, height: h } = self;
  const g = ctx.createLinearGradient(0, 0, w * 0.35, h);
  g.addColorStop(0, '#0a3550');
  g.addColorStop(0.5, '#072a42');
  g.addColorStop(1, '#041c2e');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  self.drawRasterBase(ctx);
}

export function drawSeas(_self: any, _ctx: CanvasRenderingContext2D) {
  // The continuous relief raster already carries the real ocean surface; no flat sea
  // polygons are painted over it. Sea names are drawn in the label pass.
}

export function drawLand(self: any, ctx: CanvasRenderingContext2D) {
  const w = self.world!;
  const v = self.view;
  const ppd = self.ppd;
  const provinces = w.meta.provinces;
  const n = provinces.length;
  const detailLoaded = w.loaded.detail && w.lod1.length === n;
  const ownCid = v ? v.your_country : null;
  const isOwned = (cid: number): boolean => {
    if (!v || !v.countries || !v.countries[cid]) return false;
    const c = v.countries[cid];
    return !c.is_ai && !!c.username;
  };
  const wash = (cid: number, strong: boolean): string => {
    const col = self.colorHex[cid] || '#7e97a8';
    return hexToRgba(col, strong ? 0.26 : 0.075);
  };
  const useTint = !!self.layers.terrain && !!self.layers.ownership;

  if (!detailLoaded) {
    if (useTint) {
      for (let cid = 0; cid < w.meta.countries.length; cid++) {
        const b = w.countryBBox;
        if (!self.inViewBBox(b[cid * 4], b[cid * 4 + 1], b[cid * 4 + 2], b[cid * 4 + 3])) continue;
        const rings = w.lod0[cid];
        if (!rings || !rings.length) continue;
        self.traceRings(ctx, rings);
        ctx.fillStyle = self.layers.terrain ? wash(cid, isOwned(cid) || cid === ownCid) : (self.colorFill[cid] || 'rgba(90,130,180,0.82)');
        ctx.fill('evenodd');
      }
    }
    return;
  }

  const useLod2 = ppd >= 16 && w.lod2.length === n;
  const lod = useLod2 ? w.lod2 : w.lod1;
  const showProvinceBorders = !!self.layers.provinces && ppd >= 7.4;
  const provFade = showProvinceBorders ? Math.min(1, (ppd - 7.4) / 14) : 0;
  const provAlpha = 0.062 * provFade;
  const fastWorld = ppd < 6.5 && w.lod0.length >= w.meta.countries.length;

  if (fastWorld) {
    if (useTint) {
      for (let cid = 0; cid < w.meta.countries.length; cid++) {
        const b = w.countryBBox;
        if (!self.inViewBBox(b[cid * 4], b[cid * 4 + 1], b[cid * 4 + 2], b[cid * 4 + 3])) continue;
        const rings = w.lod0[cid];
        if (!rings || !rings.length) continue;
        self.traceRings(ctx, rings);
        ctx.fillStyle = self.layers.terrain ? wash(cid, isOwned(cid) || cid === ownCid) : (self.colorFill[cid] || 'rgba(90,130,180,0.82)');
        ctx.fill('evenodd');
      }
    }
    if (v && v.provinces.length === n) {
      const pbb = w.provinceBBox;
      for (let pid = 0; pid < n; pid++) {
        const ps = v.provinces[pid];
        const m = provinces[pid];
        if (!ps || (ps.controller === m.c && ps.owner === m.c)) continue;
        if (!self.inViewBBox(pbb[pid * 4], pbb[pid * 4 + 1], pbb[pid * 4 + 2], pbb[pid * 4 + 3])) continue;
        const rings = w.lod1[pid];
        if (!rings || !rings.length) continue;
        const controller = Math.min(ps.controller, w.meta.countries.length - 1);
        const owner = Math.min(ps.owner, w.meta.countries.length - 1);
        self.traceRings(ctx, rings);
        ctx.fillStyle = wash(controller, true);
        ctx.fill('evenodd');
        if (owner !== controller) {
          ctx.save();
          self.traceRings(ctx, rings);
          ctx.clip('evenodd');
          const x0 = self.toScreen(pbb[pid * 4], pbb[pid * 4 + 3])[0];
          const y0 = self.toScreen(pbb[pid * 4], pbb[pid * 4 + 3])[1];
          const x1 = self.toScreen(pbb[pid * 4 + 2], pbb[pid * 4 + 1])[0];
          const y1 = self.toScreen(pbb[pid * 4 + 2], pbb[pid * 4 + 1])[1];
          ctx.strokeStyle = hexToRgba(self.colorHex[owner] || '#ffffff', 0.52);
          ctx.lineWidth = Math.max(1.0, Math.min(2.2, ppd / 12));
          ctx.beginPath();
          for (let d = x0 - (y1 - y0); d < x1 + 30; d += 5) { ctx.moveTo(d, y1); ctx.lineTo(d + (y1 - y0), y0); }
          ctx.stroke();
          ctx.restore();
        }
        self.traceRings(ctx, rings);
        ctx.strokeStyle = hexToRgba(self.colorHex[controller] || '#ffffff', 0.86);
        ctx.lineWidth = 1.15;
        ctx.stroke();
      }
    }
  } else {
    // Soft coastal shelf: a faint light rim under the land edge keeps coastlines readable
    // against the relief raster without any hard geometric halo.
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (let cid = 0; cid < w.meta.countries.length; cid++) {
      const b = w.countryBBox;
      if (!self.inViewBBox(b[cid * 4], b[cid * 4 + 1], b[cid * 4 + 2], b[cid * 4 + 3])) continue;
      const rings = w.lod0[cid];
      if (!rings || !rings.length) continue;
      self.traceRings(ctx, rings);
      ctx.strokeStyle = 'rgba(132,220,232,0.055)';
      ctx.lineWidth = Math.max(1.6, Math.min(4.2, ppd * 0.16));
      ctx.stroke();
    }
    ctx.restore();

    // Ownership wash: translucent political tint over the continuous natural terrain.
    // Player-owned countries read stronger; AI/unclaimed countries stay subtle so the
    // real land never turns into flat coloured paper.
    if (useTint) {
      for (let pid = 0; pid < n; pid++) {
        const b = w.provinceBBox;
        if (!self.inViewBBox(b[pid * 4], b[pid * 4 + 1], b[pid * 4 + 2], b[pid * 4 + 3])) continue;
        const rings = lod[pid];
        if (!rings || !rings.length) continue;
        const m = provinces[pid];
        const ps = v && v.provinces[pid] ? v.provinces[pid] : null;
        const controller = ps ? Math.min(ps.controller, w.meta.countries.length - 1) : m.c;
        const owner = ps ? Math.min(ps.owner, w.meta.countries.length - 1) : m.c;
        self.traceRings(ctx, rings);
        ctx.fillStyle = self.layers.terrain ? wash(controller, isOwned(controller) || controller === ownCid) : (self.colorFill[controller] || 'rgba(70,120,170,0.84)');
        ctx.fill('evenodd');
        if (ps && owner !== controller) {
          ctx.save();
          self.traceRings(ctx, rings);
          ctx.clip('evenodd');
          const x0 = self.toScreen(b[pid * 4], b[pid * 4 + 3])[0];
          const y0 = self.toScreen(b[pid * 4], b[pid * 4 + 3])[1];
          const x1 = self.toScreen(b[pid * 4 + 2], b[pid * 4 + 1])[0];
          const y1 = self.toScreen(b[pid * 4 + 2], b[pid * 4 + 1])[1];
          ctx.strokeStyle = hexToRgba(self.colorHex[owner] || '#ffffff', 0.52);
          ctx.lineWidth = Math.max(1.2, Math.min(2.6, ppd / 15));
          const gap = ppd > 12 ? 7 : 5;
          ctx.beginPath();
          for (let d = x0 - (y1 - y0); d < x1 + 30; d += gap) {
            ctx.moveTo(d, y1); ctx.lineTo(d + (y1 - y0), y0);
          }
          ctx.stroke();
          ctx.restore();
        }
        if (showProvinceBorders) {
          const area = Math.max(0.02, m.area || 0.5);
          const smallFaint = Math.max(0.3, Math.min(1, Math.pow(area / 2.2, 0.34)));
          const alpha = provAlpha * smallFaint;
          if (alpha > 0.005) {
            self.traceRings(ctx, rings);
            ctx.strokeStyle = `rgba(4,12,20,${alpha.toFixed(3)})`;
            ctx.lineWidth = 0.26 + Math.min(0.2, ppd / 180);
            ctx.stroke();
          }
        }
        if (ps && ps.controller !== m.c) {
          const c = Math.min(ps.controller, w.meta.countries.length - 1);
          self.traceRings(ctx, rings);
          ctx.strokeStyle = hexToRgba(self.colorHex[c] || '#ffffff', 0.9);
          ctx.lineWidth = ppd >= 12 ? 1.8 : 1.25;
          ctx.stroke();
        }
      }
    }
  }

  // Country borders: a thin warm rim + crisp dark core reads cleanly over the natural
  // relief at every zoom; player-owned country gets a warm ivory/gold edge.
  if (ppd >= 0.85) {
    const controlled = new Uint8Array(w.meta.countries.length);
    if (v && v.provinces.length === n) {
      for (let pid = 0; pid < n; pid++) {
        const c = v.provinces[pid].controller;
        if (c < controlled.length) controlled[c] = 1;
      }
    } else {
      controlled.fill(1);
    }
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (let cid = 0; cid < w.meta.countries.length; cid++) {
      if (!controlled[cid]) continue;
      const b = w.countryBBox;
      if (!self.inViewBBox(b[cid * 4], b[cid * 4 + 1], b[cid * 4 + 2], b[cid * 4 + 3])) continue;
      const rings = w.lod0[cid];
      if (!rings || !rings.length) continue;
      self.traceRings(ctx, rings);
      if (ownCid === cid) {
        ctx.strokeStyle = 'rgba(255,196,92,0.18)';
        ctx.lineWidth = Math.max(2.2, Math.min(3.4, 1.6 + ppd * 0.06));
        ctx.shadowColor = 'rgba(255,196,92,0.42)';
        ctx.shadowBlur = ppd >= 6 ? 5 : 1.5;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,222,154,0.94)';
        ctx.lineWidth = Math.max(1.0, Math.min(1.7, 0.7 + ppd * 0.045));
        ctx.shadowBlur = 0;
        ctx.stroke();
      } else {
        const baseW = Math.max(0.7, Math.min(1.5, 0.6 + ppd * 0.045));
        ctx.strokeStyle = 'rgba(246,238,214,0.12)';
        ctx.lineWidth = baseW + 0.8;
        ctx.shadowBlur = 0;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(5,14,22,0.78)';
        ctx.lineWidth = baseW;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Selected / hovered province highlight.
  if (self.selectedPid !== null && w.lod1[self.selectedPid]) {
    self.traceProvince(ctx, self.selectedPid);
    ctx.strokeStyle = 'rgba(255,230,154,0.98)';
    ctx.lineWidth = ppd < 6 ? 1.8 : 2.6;
    ctx.shadowColor = 'rgba(255,200,80,0.85)';
    ctx.shadowBlur = 9;
    ctx.stroke();
    ctx.shadowBlur = 0;
  }
  if (self.hoverPid !== null && self.hoverPid !== self.selectedPid && w.lod1[self.hoverPid]) {
    self.traceProvince(ctx, self.hoverPid);
    ctx.strokeStyle = 'rgba(255,255,255,0.36)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }
}

function tracePolyline(ctx: CanvasRenderingContext2D | Path2D, self: any, line: number[]) {
  let started = false;
  let prevLon = 0;
  for (let i = 0; i + 1 < line.length; i += 2) {
    const lon = line[i], lat = line[i + 1];
    const [x, y] = self.toScreen(lon, lat);
    if (!started || Math.abs(lon - prevLon) > 180) {
      ctx.moveTo(x, y);
      started = true;
    } else {
      ctx.lineTo(x, y);
    }
    prevLon = lon;
  }
}

export function drawHydro(self: any, ctx: CanvasRenderingContext2D) {
  const w = self.world!;
  if (!w.loaded.detail || !self.layers.terrain) return;
  const ppd = self.ppd;

  // Rivers first (real Natural Earth centerlines, high -> low orientation). Grouped by
  // width bucket so even thousands of segments draw in a handful of strokes.
  if (w.rivers && w.rivers.length && ppd >= 4.2) {
    const maxRank = ppd >= 14 ? 8 : ppd >= 10 ? 7 : ppd >= 7 ? 5 : 3;
    const zoomK = Math.max(0.72, Math.min(1.75, ppd / 18));
    const buckets = new Map<string, { bank: Path2D; water: Path2D }>();
    for (const r of w.rivers) {
      const rank = r.r || 9;
      if (rank > maxRank) continue;
      if (r.k === 1 && ppd < 7) continue;
      const b = lineBBox(r);
      if (!self.inViewBBox(b[0] - 1, b[1] - 1, b[2] + 1, b[3] + 1)) continue;
      const baseW = rank <= 1 ? 1.9 : rank <= 2 ? 1.5 : rank <= 3 ? 1.15 : rank <= 5 ? 0.85 : 0.62;
      const width = Math.max(0.4, Math.round(baseW * zoomK * 10) / 10);
      const key = width.toFixed(1);
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { bank: new Path2D(), water: new Path2D() };
        buckets.set(key, bucket);
      }
      for (const line of r.l) {
        if (line.length < 4) continue;
        tracePolyline(bucket.bank, self, line);
        tracePolyline(bucket.water, self, line);
      }
    }
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [key, bucket] of buckets) {
      const width = parseFloat(key);
      ctx.strokeStyle = 'rgba(4,28,42,0.42)';
      ctx.lineWidth = width + 1.5;
      ctx.stroke(bucket.bank);
    }
    for (const [key, bucket] of buckets) {
      const width = parseFloat(key);
      ctx.strokeStyle = 'rgba(116,204,232,0.76)';
      ctx.lineWidth = width;
      ctx.stroke(bucket.water);
    }
    ctx.restore();
  }

  // Real lakes with natural soft shorelines: outer shallow rim + water fill + light edge.
  if (w.lakes && w.lakes.length && ppd >= 3.2) {
    ctx.save();
    ctx.lineJoin = 'round';
    for (const lake of w.lakes) {
      const rank = lake.r || 9;
      const minPpd = rank <= 4 ? 3.2 : rank <= 6 ? 6.2 : rank <= 8 ? 9.5 : 14;
      if (ppd < minPpd) continue;
      const b = lakeBBox(lake);
      if (!self.inViewBBox(b[0] - 0.5, b[1] - 0.5, b[2] + 0.5, b[3] + 0.5)) continue;
      ctx.beginPath();
      for (const poly of lake.l) {
        for (const ring of poly) {
          if (ring.length < 6) continue;
          let started = false;
          let prevLon = 0;
          for (let i = 0; i + 1 < ring.length; i += 2) {
            const lon = ring[i], lat = ring[i + 1];
            const [x, y] = self.toScreen(lon, lat);
            if (!started || Math.abs(lon - prevLon) > 180) { ctx.moveTo(x, y); started = true; }
            else ctx.lineTo(x, y);
            prevLon = lon;
          }
          ctx.closePath();
        }
      }
      ctx.fillStyle = 'rgba(15,82,112,0.42)';
      ctx.fill('evenodd');
      const shoreW = Math.max(0.6, Math.min(1.5, 0.45 + ppd * 0.028));
      ctx.strokeStyle = 'rgba(132,220,236,0.12)';
      ctx.lineWidth = shoreW * 4.2;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(170,232,242,0.34)';
      ctx.lineWidth = shoreW;
      ctx.stroke();
    }
    ctx.restore();
  }
}

export function drawGraphRoads(self: any, ctx: CanvasRenderingContext2D) {
  const w = self.world!;
  const ppd = self.ppd;
  if (!w.loaded.detail || ppd < 9) return;
  const drawLines = (features: LineFeature[], width: number, color: string, dash: number[] = []) => {
    if (!features || !features.length) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    for (const r of features) {
      const b = lineBBox(r);
      if (!self.inViewBBox(b[0] - 1, b[1] - 1, b[2] + 1, b[3] + 1)) continue;
      for (const l of r.l) {
        if (l.length < 4) continue;
        tracePolyline(ctx, self, l);
      }
    }
    ctx.stroke();
    ctx.setLineDash([]);
  };
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (ppd >= 9.5) drawLines(w.roads, ppd > 20 ? 0.8 : 0.45, `rgba(250,220,160,${ppd > 18 ? 0.20 : 0.11})`);
  if (ppd >= 12) drawLines(w.rails, ppd > 20 ? 0.65 : 0.4, `rgba(160,214,245,${ppd > 20 ? 0.16 : 0.09})`, ppd > 18 ? [4, 3] : []);
  ctx.restore();
}

export function drawStraits(_self: any, _ctx: CanvasRenderingContext2D) {
  // No permanent marker clutter on the map; active strait blockades are drawn by the
  // live layer only when relevant, and strait names remain in the label pass.
}

export function drawPoints(self: any, ctx: CanvasRenderingContext2D) {
  const w = self.world!;
  // Strategic points layer is off by default; when enabled it only draws at close zoom
  // with meaningful angular shapes (no permanent dots/circles).
  if (!self.layers.points || !w.loaded.detail || !w.points || self.ppd < 14) return;
  const ppd = self.ppd;
  ctx.save();
  const drawSymbol = (lon: number, lat: number, color: string, shape: string, r: number) => {
    if (!self.inViewBBox(lon - 1, lat - 1, lon + 1, lat + 1)) return;
    const [x, y] = self.toScreen(lon, lat);
    if (!self.pointNearView(x, y)) return;
    ctx.beginPath();
    if (shape === 'diamond') { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); }
    else if (shape === 'square') ctx.rect(x - r, y - r, r * 2, r * 2);
    else if (shape === 'star') {
      for (let i = 0; i < 10; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI) / 5;
        const rr = i % 2 === 0 ? r : r * 0.45;
        const px = x + Math.cos(ang) * rr, py = y + Math.sin(ang) * rr;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
    } else { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y + r); ctx.lineTo(x - r, y + r); ctx.closePath(); }
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = 'rgba(5,12,22,0.85)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  };
  const catColors: Record<string, string> = {
    oil: '#f0b44c', gas: '#7ed6ff', mine: '#d79a67', nuclear: '#ff6b6b',
    base: '#b8c4d4', naval: '#5b9fff', space: '#c58aff', dam: '#7fe0c0', industrial: '#ffd166',
  };
  for (const c of w.points.curated) {
    const col = catColors[c.cat] || '#ffd166';
    const shape = c.cat === 'oil' || c.cat === 'gas' ? 'diamond' : c.cat === 'nuclear' ? 'star' : c.cat === 'mine' ? 'square' : 'triangle';
    drawSymbol(c.lon, c.lat, col, shape, ppd > 24 ? 3.2 : 2.4);
  }
  ctx.restore();
}

export function drawLabels(self: any, ctx: CanvasRenderingContext2D) {
  const w = self.world!;
  if (!w) return;
  const v = self.view;
  const ppd = self.ppd;
  // Zoomed out: clean natural map with no labels.
  if (ppd < 6.2) {
    self.lastLabelStats = { total: 0, owned: 0, unclaimed: 0, ppd: +ppd.toFixed(2) };
    self.lastLabelBoxes = [];
    return;
  }
  let ownedDrawn = 0;
  let unclaimedDrawn = 0;
  const boxes: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
  const maxLabels = self.maxLabels || (self.width < 600 ? 24 : 64);
  const fits = (cx: number, cy: number, tw: number, th: number, pad = 3): boolean => {
    const x0 = cx - tw / 2, y0 = cy - th / 2, x1 = cx + tw / 2, y1 = cy + th / 2;
    if (x1 < 0 || y1 < 0 || x0 > self.width || y0 > self.height) return false;
    for (const b of boxes) {
      if (!(x1 + pad < b.x0 || x0 - pad > b.x1 || y1 + pad < b.y0 || y0 - pad > b.y1)) return false;
    }
    return true;
  };

  const countryCands: LabelCandidate[] = [];
  if (v && v.provinces.length === w.meta.provinces.length) {
    const sumLon = new Float64Array(w.meta.countries.length);
    const sumLat = new Float64Array(w.meta.countries.length);
    const sumW = new Float64Array(w.meta.countries.length);
    const count = new Uint32Array(w.meta.countries.length);
    for (let pid = 0; pid < v.provinces.length; pid++) {
      const c = v.provinces[pid].controller;
      if (c >= w.meta.countries.length) continue;
      const m = w.meta.provinces[pid];
      const weight = Math.max(0.2, Math.sqrt(Math.max(1, m.area)));
      sumLon[c] += m.lon * weight;
      sumLat[c] += m.lat * weight;
      sumW[c] += weight;
      count[c]++;
    }
    for (let cid = 0; cid < w.meta.countries.length; cid++) {
      if (!count[cid] || sumW[cid] <= 0) continue;
      const meta = w.meta.countries[cid];
      const pub = v.countries[cid];
      const owned = !!pub && !pub.is_ai && !!pub.username;
      const priority = (owned ? 1e9 : 0) + (meta.tier <= 2 ? 3e5 : meta.tier === 3 ? 2e5 : 1e5) + Math.log10(Math.max(1, meta.pop)) * 3000;
      countryCands.push({
        lon: sumLon[cid] / sumW[cid], lat: sumLat[cid] / sumW[cid],
        text: countryName(meta, self.lang), kind: 'country', owned, priority,
      } as LabelCandidate & { priority: number });
    }
  } else {
    for (let cid = 0; cid < w.meta.countries.length; cid++) {
      const meta = w.meta.countries[cid];
      const priority = (meta.tier <= 2 ? 3e5 : meta.tier === 3 ? 2e5 : 1e5) + Math.log10(Math.max(1, meta.pop)) * 3000;
      countryCands.push({
        lon: meta.lon, lat: meta.lat, text: countryName(meta, self.lang),
        kind: 'country', owned: false, priority,
      } as LabelCandidate & { priority: number });
    }
  }
  (countryCands as Array<LabelCandidate & { priority: number }>).sort((a, b) => b.priority - a.priority);
  const screenPts = (countryCands as Array<LabelCandidate & { priority: number }>).map((c) => {
    const [x, y] = self.toScreen(c.lon, c.lat);
    return { x, y, c };
  });
  let used = 0;
  for (const pt of screenPts) {
    if (used >= maxLabels) break;
    if (pt.x < -40 || pt.y < -20 || pt.x > self.width + 40 || pt.y > self.height + 20) continue;
    const c = pt.c;
    let near = 0;
    for (const o of screenPts) {
      if (o === pt) continue;
      if (Math.abs(o.x - pt.x) < 46 && Math.abs(o.y - pt.y) < 32) near++;
    }
    let size = Math.max(9.2, Math.min(15, 8.0 + ppd * 0.28));
    if (near >= 3) size = Math.max(8.0, size - 2.0);
    if (near >= 6) size = Math.max(7.6, size - 2.8);
    const weight = c.owned ? 800 : 500;
    const fontKey = `${weight} ${size.toFixed(1)}`;
    const twKey = `${self.lang}|${fontKey}|${c.text}`;
    let tw = self.labelWidthCache.get(twKey);
    if (tw === undefined) {
      ctx.font = `${fontKey}px Vazirmatn, system-ui, sans-serif`;
      tw = ctx.measureText(c.text).width + 8;
      if (self.labelWidthCache.size > 3000) self.labelWidthCache.clear();
      self.labelWidthCache.set(twKey, tw);
    }
    const th = size + 4;
    if (!fits(pt.x, pt.y, tw, th, 2)) continue;
    boxes.push({ x0: pt.x - tw / 2, y0: pt.y - th / 2, x1: pt.x + tw / 2, y1: pt.y + th / 2 });
    used++;
    ctx.save();
    ctx.direction = self.lang === 'fa' ? 'rtl' : 'ltr';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${fontKey}px Vazirmatn, system-ui, sans-serif`;
    if (c.owned) {
      ownedDrawn++;
      ctx.lineWidth = Math.max(2.6, size * 0.26);
      ctx.strokeStyle = 'rgba(3,10,18,0.94)';
      ctx.strokeText(c.text, pt.x, pt.y);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(c.text, pt.x, pt.y);
    } else {
      unclaimedDrawn++;
      ctx.lineWidth = Math.max(1.8, size * 0.18);
      ctx.strokeStyle = 'rgba(3,10,18,0.62)';
      ctx.strokeText(c.text, pt.x, pt.y);
      ctx.fillStyle = 'rgba(208,218,226,0.62)';
      ctx.fillText(c.text, pt.x, pt.y);
    }
    ctx.restore();
  }

  // City labels: clean cartographic text at close zoom, no permanent icons or circles.
  if (w.loaded.detail && ppd >= 11 && w.points) {
    const cities = [...w.points.cities]
      .filter((c) => {
        if (!self.inViewBBox(c.lon - 2, c.lat - 2, c.lon + 2, c.lat + 2)) return false;
        return c.cap || (ppd >= 20 && c.pop > 2000000) || (ppd >= 32 && c.pop > 600000);
      })
      .sort((a, b) => (Number(b.cap) - Number(a.cap)) * 1e9 + b.pop - a.pop)
      .slice(0, ppd > 22 ? 36 : 16);
    let cityCount = 0;
    const cityCap = self.qualityTier === 'low' ? 9 : 16;
    for (const c of cities) {
      if (cityCount >= cityCap) break;
      const [x, y] = self.toScreen(c.lon, c.lat);
      if (!self.pointNearView(x, y)) continue;
      const size = c.cap ? (ppd >= 22 ? 9.8 : 8.8) : (ppd >= 22 ? 9.0 : 8.0);
      const text = self.lang === 'fa' ? (c.fa || c.n) : c.n;
      ctx.font = `${c.cap ? 700 : 500} ${size}px Vazirmatn, system-ui, sans-serif`;
      const tw = ctx.measureText(text).width + 6;
      const th = size + 5;
      if (!fits(x, y, tw, th, 2)) continue;
      boxes.push({ x0: x - tw / 2, y0: y - th / 2, x1: x + tw / 2, y1: y + th / 2 });
      ctx.save();
      ctx.direction = self.lang === 'fa' ? 'rtl' : 'ltr';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = Math.max(2.0, size * 0.24);
      ctx.strokeStyle = 'rgba(2,9,16,0.88)';
      ctx.strokeText(text, x, y);
      ctx.fillStyle = c.cap ? 'rgba(255,230,178,0.94)' : 'rgba(232,242,250,0.86)';
      ctx.fillText(text, x, y);
      ctx.restore();
      cityCount++;
    }
  }

  // Province labels: close zoom only, plain text (no pills/markers).
  if (ppd >= 15) {
    const provs = [...w.meta.provinces]
      .filter((p) => self.inViewBBox(p.lon - 1, p.lat - 1, p.lon + 1, p.lat + 1))
      .sort((a, b) => b.pop - a.pop)
      .slice(0, ppd > 28 ? 34 : 16);
    let pc = 0;
    const provCap = self.qualityTier === 'low' ? 8 : 14;
    for (const p of provs) {
      if (pc >= provCap) break;
      const [x, y] = self.toScreen(p.lon, p.lat);
      if (!self.pointNearView(x, y)) continue;
      const size = self.qualityTier === 'low' ? 7.8 : 8.2;
      const text = self.lang === 'fa' ? p.fa : p.name;
      ctx.font = `500 ${size}px Vazirmatn, system-ui, sans-serif`;
      const tw = ctx.measureText(text).width + 6;
      const th = size + 5;
      if (!fits(x, y + 12, tw, th, 2)) continue;
      boxes.push({ x0: x - tw / 2, y0: y + 12 - th / 2, x1: x + tw / 2, y1: y + 12 + th / 2 });
      ctx.save();
      ctx.direction = self.lang === 'fa' ? 'rtl' : 'ltr';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = 'rgba(2,9,16,0.72)';
      ctx.strokeText(text, x, y + 12);
      ctx.fillStyle = 'rgba(226,236,244,0.74)';
      ctx.fillText(text, x, y + 12);
      ctx.restore();
      pc++;
    }
  }

  // Sea / strait names after zooming in (italic, subtle, no pills).
  if (ppd >= 8 && w.seas && w.seas.length) {
    const seas = [...w.seas]
      .filter((s) => s.class === 'ocean' || s.class === 'sea' || s.class === 'gulf' || s.class === 'bay')
      .sort((a, b) => (b.polys?.length || 0) - (a.polys?.length || 0))
      .slice(0, 20);
    for (const s of seas) {
      const [x, y] = self.toScreen(s.lon, s.lat);
      if (!self.pointNearView(x, y)) continue;
      const text = self.lang === 'fa' ? s.fa : s.name;
      const size = 8.6;
      ctx.font = `italic 500 ${size}px Vazirmatn, system-ui, sans-serif`;
      const tw = ctx.measureText(text).width + 6;
      const th = size + 4;
      if (!fits(x, y, tw, th, 2)) continue;
      boxes.push({ x0: x - tw / 2, y0: y - th / 2, x1: x + tw / 2, y1: y + th / 2 });
      ctx.save();
      ctx.direction = self.lang === 'fa' ? 'rtl' : 'ltr';
      ctx.font = `italic 500 ${size}px Vazirmatn, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = 'rgba(2,14,24,0.55)';
      ctx.strokeText(text, x, y);
      ctx.fillStyle = 'rgba(150,206,230,0.58)';
      ctx.fillText(text, x, y);
      ctx.restore();
    }
  }
  if (ppd >= 9 && w.graph.straits.length) {
    for (const s of w.graph.straits) {
      const [x, y] = self.toScreen(s.lon, s.lat);
      if (!self.pointNearView(x, y)) continue;
      const text = self.lang === 'fa' ? s.fa : s.name;
      const size = 8.2;
      ctx.font = `600 ${size}px Vazirmatn, system-ui, sans-serif`;
      const tw = ctx.measureText(text).width + 6;
      const th = size + 5;
      if (!fits(x, y + 13, tw, th, 2)) continue;
      boxes.push({ x0: x - tw / 2, y0: y + 13 - th / 2, x1: x + tw / 2, y1: y + 13 + th / 2 });
      ctx.save();
      ctx.direction = self.lang === 'fa' ? 'rtl' : 'ltr';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = 'rgba(2,9,16,0.78)';
      ctx.strokeText(text, x, y + 13);
      ctx.fillStyle = 'rgba(255,214,150,0.82)';
      ctx.fillText(text, x, y + 13);
      ctx.restore();
    }
  }
  self.lastLabelStats = { total: ownedDrawn + unclaimedDrawn, owned: ownedDrawn, unclaimed: unclaimedDrawn, ppd: +ppd.toFixed(2) };
  self.lastLabelBoxes = boxes;
}
