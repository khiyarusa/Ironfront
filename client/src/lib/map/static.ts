import type { WorldData, Lang, PlayerView, Battle, ProvinceState, UnitView, LineFeature } from '../types';
import { countryName } from '../i18n';
import { TERRAIN_COLORS, hexToRgba, pointInFlatPoly, pointInRings, type LabelCandidate } from './geometry';

export function drawOcean(self: any, ctx: CanvasRenderingContext2D) {
  const { width: w, height: h } = self;
  const g = ctx.createLinearGradient(0, 0, w * 0.32, h);
  g.addColorStop(0, '#08243d');
  g.addColorStop(0.34, '#0b3150');
  g.addColorStop(0.68, '#071f36');
  g.addColorStop(1, '#03111f');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // Soft theatrical glow over the center of the viewport and a darker deep-sea rim.
  const glow = ctx.createRadialGradient(w * 0.48, h * 0.40, 8, w * 0.48, h * 0.40, Math.max(w, h) * 0.78);
  glow.addColorStop(0, 'rgba(42,132,194,0.30)');
  glow.addColorStop(0.46, 'rgba(18,72,116,0.16)');
  glow.addColorStop(0.82, 'rgba(4,20,36,0.10)');
  glow.addColorStop(1, 'rgba(2,8,15,0.30)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  // Deep basin veil at the bottom rim gives the ocean depth without adding grid lines.
  const depth = ctx.createLinearGradient(0, h * 0.55, 0, h);
  depth.addColorStop(0, 'rgba(2,10,18,0)');
  depth.addColorStop(1, 'rgba(2,8,14,0.34)');
  ctx.fillStyle = depth;
  ctx.fillRect(0, 0, w, h);
}

export function drawSeas(self: any, ctx: CanvasRenderingContext2D) {
  const w = self.world!;
  if (!w.seas || !w.seas.length) return;
  ctx.save();
  for (const sea of w.seas) {
    if (!self.inViewBBox(sea.lon - 60, sea.lat - 45, sea.lon + 60, sea.lat + 45)) continue;
    ctx.beginPath();
    for (const ring of sea.polys) {
      if (ring.length < 6) continue;
      for (let i = 0; i + 1 < ring.length; i += 2) {
        const [x, y] = self.toScreen(ring[i], ring[i + 1]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }
    // Soft sea tone only — no permanent grid/line overlays on the water.
    ctx.fillStyle = sea.class === 'ocean' ? 'rgba(24,104,160,0.12)' : 'rgba(30,120,172,0.10)';
    ctx.fill('evenodd');
  }
  ctx.restore();
}

export function drawLand(self: any, ctx: CanvasRenderingContext2D) {
  const w = self.world!;
  const v = self.view;
  const ppd = self.ppd;
  const provinces = w.meta.provinces;
  const n = provinces.length;
  const detailLoaded = w.loaded.detail && w.lod1.length === n;
  if (!detailLoaded) {
    // Fast first paint before province geometry arrives.
    for (let cid = 0; cid < w.meta.countries.length; cid++) {
      const b = w.countryBBox;
      if (!self.inViewBBox(b[cid * 4], b[cid * 4 + 1], b[cid * 4 + 2], b[cid * 4 + 3])) continue;
      const rings = w.lod0[cid];
      if (!rings || !rings.length) continue;
      self.traceRings(ctx, rings);
      ctx.fillStyle = self.colorFill[cid] || 'rgba(90,130,180,0.82)';
      ctx.fill('evenodd');
      ctx.strokeStyle = 'rgba(4,11,20,0.72)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }
    return;
  }
  const useLod2 = ppd >= 16 && w.lod2.length === n;
  const lod = useLod2 ? w.lod2 : w.lod1;
  // Province lines are deliberately faint and fade in only when zoomed in; small/dense provinces get fainter still.
  const showProvinceBorders = self.layers.provinces && ppd >= 6.6;
  const provFade = showProvinceBorders ? Math.min(1, (ppd - 6.6) / 12) : 0;
  const provAlpha = 0.14 * provFade;
  // Fast world view: at low zoom province borders are hidden anyway, so draw visible country
  // outlines once and only overlay provinces whose controller/owner changed (war/occupation).
  // This cuts weak-phone world redraws from ~1000 province paths to a few dozen country paths.
  const fastWorld = ppd < 6.5 && w.lod0.length >= w.meta.countries.length;
  if (fastWorld) {
    ctx.save();
    ctx.lineJoin = 'round';
    for (let cid = 0; cid < w.meta.countries.length; cid++) {
      const b = w.countryBBox;
      if (!self.inViewBBox(b[cid * 4], b[cid * 4 + 1], b[cid * 4 + 2], b[cid * 4 + 3])) continue;
      const rings = w.lod0[cid];
      if (!rings || !rings.length) continue;
      self.traceRings(ctx, rings);
      ctx.strokeStyle = 'rgba(104,198,236,0.12)';
      ctx.lineWidth = 5.5;
      ctx.stroke();
      ctx.fillStyle = self.colorFill[cid] || 'rgba(90,130,180,0.82)';
      ctx.fill('evenodd');
      ctx.strokeStyle = self.colorFill[cid] || 'rgba(90,130,180,0.82)';
      ctx.lineWidth = 0.45;
      ctx.stroke();
    }
    ctx.restore();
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
        ctx.fillStyle = self.colorFill[controller] || 'rgba(70,120,170,0.82)';
        ctx.fill('evenodd');
        if (owner !== controller) {
          ctx.save();
          ctx.clip('evenodd');
          const x0 = self.toScreen(pbb[pid * 4], pbb[pid * 4 + 3])[0];
          const y0 = self.toScreen(pbb[pid * 4], pbb[pid * 4 + 3])[1];
          const x1 = self.toScreen(pbb[pid * 4 + 2], pbb[pid * 4 + 1])[0];
          const y1 = self.toScreen(pbb[pid * 4 + 2], pbb[pid * 4 + 1])[1];
          ctx.strokeStyle = hexToRgba(self.colorHex[owner] || '#ffffff', 0.6);
          ctx.lineWidth = Math.max(1.2, Math.min(2.8, ppd / 12));
          ctx.beginPath();
          for (let d = x0 - (y1 - y0); d < x1 + 30; d += 5) { ctx.moveTo(d, y1); ctx.lineTo(d + (y1 - y0), y0); }
          ctx.stroke();
          ctx.restore();
        }
        self.traceRings(ctx, rings);
        ctx.strokeStyle = hexToRgba(self.colorHex[controller] || '#ffffff', 0.88);
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
  } else {
    // Shallow coastal water glow: two soft strokes behind the land fill (cheap, no shadows).
    if (w.lod0.length >= w.meta.countries.length) {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      for (let cid = 0; cid < w.meta.countries.length; cid++) {
        const b = w.countryBBox;
        if (!self.inViewBBox(b[cid * 4], b[cid * 4 + 1], b[cid * 4 + 2], b[cid * 4 + 3])) continue;
        const rings = w.lod0[cid];
        if (!rings || !rings.length) continue;
        self.traceRings(ctx, rings);
        ctx.strokeStyle = 'rgba(92,190,232,0.075)';
        ctx.lineWidth = 9;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(128,216,246,0.10)';
        ctx.lineWidth = 4;
        ctx.stroke();
      }
      ctx.restore();
    }
    let front: Uint8Array | null = null;
    if (v && ppd >= 4.5 && v.provinces.length === n) {
      const ctrl = new Uint8Array(n);
      for (let pid = 0; pid < n; pid++) ctrl[pid] = Math.min(v.provinces[pid].controller, w.meta.countries.length - 1);
      const warKeys = new Set<number>();
      for (const [a, b] of v.wars) warKeys.add(Math.min(a, b) * 65536 + Math.max(a, b));
      const mark = new Uint8Array(n);
      let any = false;
      for (const e of w.graph.land) {
        const a = e[0] | 0, b = e[1] | 0;
        if (a >= n || b >= n) continue;
        const ca = ctrl[a], cb = ctrl[b];
        if (ca === cb) continue;
        const key = Math.min(ca, cb) * 65536 + Math.max(ca, cb);
        if (warKeys.has(key)) { mark[a] = 1; mark[b] = 1; any = true; }
      }
      for (let pid = 0; pid < n; pid++) {
        if (v.provinces[pid].owner !== v.provinces[pid].controller) { mark[pid] = 1; any = true; }
      }
      if (any) front = mark;
    }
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
      ctx.fillStyle = self.colorFill[controller] || 'rgba(70,120,170,0.82)';
      ctx.fill('evenodd');
      if (self.qualityLevel > 0) {
        const tone = ((pid * 2654435761) >>> 0) % 1000;
        ctx.fillStyle = tone > 520 ? 'rgba(255,246,226,0.032)' : 'rgba(3,10,20,0.045)';
        ctx.fill('evenodd');
      }
      if (!showProvinceBorders) {
        ctx.strokeStyle = ctx.fillStyle;
        ctx.lineWidth = 0.55;
        ctx.stroke();
      }
      if (ps && owner !== controller) {
        ctx.save();
        self.traceRings(ctx, rings);
        ctx.clip('evenodd');
        const x0 = self.toScreen(b[pid * 4], b[pid * 4 + 3])[0];
        const y0 = self.toScreen(b[pid * 4], b[pid * 4 + 3])[1];
        const x1 = self.toScreen(b[pid * 4 + 2], b[pid * 4 + 1])[0];
        const y1 = self.toScreen(b[pid * 4 + 2], b[pid * 4 + 1])[1];
        ctx.strokeStyle = hexToRgba(self.colorHex[owner] || '#ffffff', 0.62);
        ctx.lineWidth = Math.max(1.4, Math.min(3.2, ppd / 14));
        const gap = ppd > 12 ? 7 : 5;
        ctx.beginPath();
        for (let d = x0 - (y1 - y0); d < x1 + 30; d += gap) {
          ctx.moveTo(d, y1); ctx.lineTo(d + (y1 - y0), y0);
        }
        ctx.stroke();
        ctx.restore();
      }
      if (self.layers.terrain && ppd >= 2.6) {
        const tc = TERRAIN_COLORS[m.terrain] || 'rgba(110,160,80,0.14)';
        self.traceRings(ctx, rings);
        ctx.fillStyle = tc;
        ctx.fill('evenodd');
      }
      if (showProvinceBorders) {
        const area = Math.max(0.02, m.area || 0.5);
        const smallFaint = Math.max(0.28, Math.min(1, Math.pow(area / 2.2, 0.34)));
        const alpha = provAlpha * smallFaint;
        if (alpha > 0.008) {
          self.traceRings(ctx, rings);
          ctx.strokeStyle = `rgba(6,15,26,${alpha.toFixed(3)})`;
          ctx.lineWidth = 0.35 + Math.min(0.28, ppd / 120);
          ctx.stroke();
        }
      }
      if (ps && ps.controller !== m.c) {
        const c = Math.min(ps.controller, w.meta.countries.length - 1);
        self.traceRings(ctx, rings);
        ctx.strokeStyle = hexToRgba(self.colorHex[c] || '#ffffff', 0.92);
        ctx.lineWidth = ppd >= 12 ? 2.1 : 1.5;
        ctx.stroke();
      }
      if (front && front[pid]) {
        const occupied = !!ps && ps.owner !== ps.controller;
        self.traceRings(ctx, rings);
        ctx.strokeStyle = occupied ? 'rgba(255,206,120,0.52)' : 'rgba(255,120,78,0.55)';
        ctx.lineWidth = ppd >= 12 ? 1.9 : 1.2;
        ctx.stroke();
      }
    }
  }
  // Clear, zoom-adaptive country borders (dynamic: changed provinces above carry the new controller outline).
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
    const ownCid = v ? v.your_country : null;
    ctx.save();
    ctx.lineJoin = 'round';
    for (let cid = 0; cid < w.meta.countries.length; cid++) {
      if (!controlled[cid]) continue;
      const b = w.countryBBox;
      if (!self.inViewBBox(b[cid * 4], b[cid * 4 + 1], b[cid * 4 + 2], b[cid * 4 + 3])) continue;
      const rings = w.lod0[cid];
      if (!rings || !rings.length) continue;
      self.traceRings(ctx, rings);
      if (ownCid === cid) {
        ctx.strokeStyle = 'rgba(255,238,190,0.88)';
        ctx.lineWidth = Math.max(1.1, Math.min(2.2, 0.8 + ppd * 0.06));
        ctx.shadowColor = 'rgba(255,205,105,0.45)';
        ctx.shadowBlur = ppd >= 6 ? 5 : 0;
      } else {
        ctx.strokeStyle = 'rgba(4,11,20,0.72)';
        ctx.lineWidth = Math.max(0.75, Math.min(1.9, 0.6 + ppd * 0.055));
        ctx.shadowBlur = 0;
      }
      ctx.stroke();
    }
    ctx.restore();
  }
  // Selected / hovered province highlight.
  if (self.selectedPid !== null && w.lod1[self.selectedPid]) {
    self.traceProvince(ctx, self.selectedPid);
    ctx.strokeStyle = 'rgba(255,226,140,0.98)';
    ctx.lineWidth = ppd < 6 ? 1.8 : 2.6;
    ctx.shadowColor = 'rgba(255,200,80,0.9)';
    ctx.shadowBlur = 10;
    ctx.stroke();
    ctx.shadowBlur = 0;
  }
  if (self.hoverPid !== null && self.hoverPid !== self.selectedPid && w.lod1[self.hoverPid]) {
    self.traceProvince(ctx, self.hoverPid);
    ctx.strokeStyle = 'rgba(255,255,255,0.42)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
}

export function drawGraphRoads(self: any, ctx: CanvasRenderingContext2D) {
  const w = self.world!;
  const ppd = self.ppd;
  // No permanent straight-line triangle graph: only real Natural Earth road/rail/river
  // polylines appear, and only at useful zoom levels.
  if (!w.loaded.detail || ppd < 6.5) return;
  const drawLines = (features: LineFeature[], width: number, color: string, dash: number[] = []) => {
    if (!features || !features.length) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    for (const r of features) {
      for (const l of r.l) {
        if (l.length < 4) continue;
        const p0 = self.toScreen(l[0], l[1]);
        const p1 = self.toScreen(l[l.length - 2], l[l.length - 1]);
        if (!self.pointNearView(p0[0], p0[1]) && !self.pointNearView(p1[0], p1[1])) continue;
        for (let i = 0; i + 1 < l.length; i += 2) {
          const [x, y] = self.toScreen(l[i], l[i + 1]);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
      }
    }
    ctx.stroke();
    ctx.setLineDash([]);
  };
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (ppd >= 8.5) drawLines(w.roads, ppd > 20 ? 1.05 : 0.55, `rgba(250,214,142,${ppd > 18 ? 0.34 : 0.20})`);
  if (ppd >= 11) drawLines(w.rails, ppd > 20 ? 0.85 : 0.5, `rgba(150,210,245,${ppd > 20 ? 0.26 : 0.15})`, ppd > 18 ? [4, 3] : []);
  if (ppd >= 12 && w.rivers.length) drawLines(w.rivers, ppd > 20 ? 0.9 : 0.55, 'rgba(88,168,225,0.30)');
  ctx.restore();
}

export function drawStraits(self: any, ctx: CanvasRenderingContext2D) {
  const w = self.world!;
  if (!w.graph.straits.length || self.ppd < 9) return;
  ctx.save();
  for (const s of w.graph.straits) {
    if (!self.inViewBBox(s.lon - 2, s.lat - 2, s.lon + 2, s.lat + 2)) continue;
    const [x, y] = self.toScreen(s.lon, s.lat);
    if (!self.pointNearView(x, y)) continue;
    const r = self.ppd > 14 ? 3.2 : 2.1;
    ctx.fillStyle = 'rgba(255,188,96,0.62)';
    ctx.strokeStyle = 'rgba(18,28,42,0.6)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
    ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}

export function drawPoints(self: any, ctx: CanvasRenderingContext2D) {
  const w = self.world!;
  // Layer is off by default; when explicitly enabled it only draws at close zoom
  // and uses meaningful shapes instead of a field of permanent tiny dots.
  if (!self.layers.points || !w.loaded.detail || !w.points || self.ppd < 12) return;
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
  if (ppd >= 14) {
    const catColors: Record<string, string> = {
      oil: '#f0b44c', gas: '#7ed6ff', mine: '#d79a67', nuclear: '#ff6b6b',
      base: '#b8c4d4', naval: '#5b9fff', space: '#c58aff', dam: '#7fe0c0', industrial: '#ffd166',
    };
    for (const c of w.points.curated) {
      const col = catColors[c.cat] || '#ffd166';
      const shape = c.cat === 'oil' || c.cat === 'gas' ? 'diamond' : c.cat === 'nuclear' ? 'star' : c.cat === 'mine' ? 'square' : 'triangle';
      drawSymbol(c.lon, c.lat, col, shape, ppd > 24 ? 3.4 : 2.6);
    }
  }
  if (ppd >= 16) {
    for (const p of w.points.ports.slice(0, 400)) drawSymbol(p.lon, p.lat, 'rgba(95,208,255,0.72)', 'diamond', ppd > 24 ? 2.5 : 1.8);
  }
  ctx.restore();
}

export function drawLabels(self: any, ctx: CanvasRenderingContext2D) {
  const w = self.world!;
  if (!w) return;
  const v = self.view;
  const ppd = self.ppd;
  // Zoomed out: no country or place labels. Only the clean living map.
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
  // Measure local density so Europe's labels stay small.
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
    const weight = c.owned ? 700 : 500;
    const fontKey = `${weight} ${size.toFixed(1)}`;
    const twKey = `${self.lang}|${fontKey}|${c.text}`;
    let tw = self.labelWidthCache.get(twKey);
    if (tw === undefined) {
      ctx.font = `${fontKey}px Vazirmatn, system-ui, sans-serif`;
      tw = ctx.measureText(c.text).width + 6;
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
      ctx.lineWidth = Math.max(2.4, size * 0.24);
      ctx.strokeStyle = 'rgba(3,10,20,0.92)';
      ctx.strokeText(c.text, pt.x, pt.y);
      ctx.fillStyle = 'rgba(255,248,226,0.98)';
      ctx.fillText(c.text, pt.x, pt.y);
    } else {
      unclaimedDrawn++;
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = 'rgba(4,12,22,0.34)';
      ctx.strokeText(c.text, pt.x, pt.y);
      ctx.fillStyle = 'rgba(190,203,216,0.50)';
      ctx.fillText(c.text, pt.x, pt.y);
    }
    ctx.restore();
  }

  // City / capital labels only at closer zoom.
  if (w.loaded.detail && ppd >= 10 && w.points) {
    const cities = [...w.points.cities]
      .filter((c) => {
        if (!self.inViewBBox(c.lon - 2, c.lat - 2, c.lon + 2, c.lat + 2)) return false;
        return c.cap || (ppd >= 18 && c.pop > 1500000) || (ppd >= 30 && c.pop > 400000);
      })
      .sort((a, b) => (Number(b.cap) - Number(a.cap)) * 1e9 + b.pop - a.pop)
      .slice(0, ppd > 22 ? 38 : 18);
    let cityCount = 0;
    const cityCap = self.qualityTier === 'low' ? 10 : 18;
    for (const c of cities) {
      if (cityCount >= cityCap) break;
      const [x, y] = self.toScreen(c.lon, c.lat);
      if (!self.pointNearView(x, y)) continue;
      const size = ppd >= 22 ? 9.5 : 8.5;
      const text = self.lang === 'fa' ? (c.fa || c.n) : c.n;
      ctx.font = `500 ${size}px Vazirmatn, system-ui, sans-serif`;
      const tw = ctx.measureText(text).width + 10;
      const th = size + 6;
      if (!fits(x, y - 11, tw, th, 2)) continue;
      boxes.push({ x0: x - tw / 2, y0: y - 11 - th / 2, x1: x + tw / 2, y1: y - 11 + th / 2 });
      self.drawPill(ctx, x, y - 11, text, c.cap ? '#ffe2a4' : 'rgba(232,241,250,0.92)', size, c.cap ? 'rgba(255,205,105,0.48)' : 'rgba(130,180,225,0.18)');
      cityCount++;
    }
  }

  // Province labels only close in.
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
      const tw = ctx.measureText(text).width + 8;
      const th = size + 5;
      if (!fits(x, y + 13, tw, th, 2)) continue;
      boxes.push({ x0: x - tw / 2, y0: y + 13 - th / 2, x1: x + tw / 2, y1: y + 13 + th / 2 });
      self.drawPill(ctx, x, y + 13, text, 'rgba(196,216,236,0.84)', size, 'rgba(130,180,225,0.15)');
      pc++;
    }
  }

  // Sea / strait names after zooming in.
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
      ctx.font = `500 ${size}px Vazirmatn, system-ui, sans-serif`;
      const tw = ctx.measureText(text).width + 6;
      const th = size + 4;
      if (!fits(x, y, tw, th, 2)) continue;
      boxes.push({ x0: x - tw / 2, y0: y - th / 2, x1: x + tw / 2, y1: y + th / 2 });
      ctx.save();
      ctx.direction = self.lang === 'fa' ? 'rtl' : 'ltr';
      ctx.font = `italic 500 ${size}px Vazirmatn, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(120,186,232,0.58)';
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
      const tw = ctx.measureText(text).width + 8;
      const th = size + 5;
      if (!fits(x, y + 14, tw, th, 2)) continue;
      boxes.push({ x0: x - tw / 2, y0: y + 14 - th / 2, x1: x + tw / 2, y1: y + 14 + th / 2 });
      self.drawPill(ctx, x, y + 14, text, 'rgba(255,204,126,0.88)', size, 'rgba(255,180,90,0.30)');
    }
  }
  self.lastLabelStats = { total: ownedDrawn + unclaimedDrawn, owned: ownedDrawn, unclaimed: unclaimedDrawn, ppd: +ppd.toFixed(2) };
  self.lastLabelBoxes = boxes;
}
