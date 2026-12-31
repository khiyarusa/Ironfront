import type { WorldData, Lang, PlayerView, Battle, ProvinceState, UnitView, LineFeature } from '../types';
import { countryName } from '../i18n';
import { hexToRgba, pointInFlatPoly, pointInRings, type LabelCandidate } from './geometry';

export function drawOcean(self: any, ctx: CanvasRenderingContext2D) {
  const { width: w, height: h } = self;
  // Rich layered ocean: sunlit turquoise shelf fading into deep navy basins.
  const g = ctx.createLinearGradient(0, 0, w * 0.42, h);
  g.addColorStop(0, '#187aa5');
  g.addColorStop(0.28, '#126890');
  g.addColorStop(0.6, '#0d5379');
  g.addColorStop(0.86, '#093f61');
  g.addColorStop(1, '#062d48');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // Real bathymetry texture: basins, mid-ocean ridges and shelf gradients under the
  // moving light layer (no flat solid sea).
  self.drawOceanDepth(ctx);
  const glow = ctx.createRadialGradient(w * 0.42, h * 0.30, 8, w * 0.42, h * 0.30, Math.max(w, h) * 0.82);
  glow.addColorStop(0, 'rgba(126,226,255,0.34)');
  glow.addColorStop(0.4, 'rgba(52,164,215,0.17)');
  glow.addColorStop(0.78, 'rgba(10,58,94,0.06)');
  glow.addColorStop(1, 'rgba(3,22,40,0.26)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  // Warm tropical sun band near the equator (soft, no lines or circles).
  const band = ctx.createLinearGradient(0, h * 0.28, 0, h * 0.78);
  band.addColorStop(0, 'rgba(88,210,230,0)');
  band.addColorStop(0.45, 'rgba(88,210,230,0.10)');
  band.addColorStop(1, 'rgba(6,40,66,0.02)');
  ctx.fillStyle = band;
  ctx.fillRect(0, 0, w, h);
  const depth = ctx.createLinearGradient(0, h * 0.56, 0, h);
  depth.addColorStop(0, 'rgba(4,24,42,0)');
  depth.addColorStop(1, 'rgba(3,20,36,0.30)');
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
    ctx.fillStyle = sea.class === 'ocean' ? 'rgba(44,148,198,0.14)' : 'rgba(56,166,208,0.11)';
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
  let landLightPath: Path2D | null = null;
  if (!detailLoaded) {
    // Fast first paint before province geometry arrives — still textured, never flat.
    const landPath = self.buildRingsPath(w.lod0);
    landLightPath = landPath;
    for (let cid = 0; cid < w.meta.countries.length; cid++) {
      const b = w.countryBBox;
      if (!self.inViewBBox(b[cid * 4], b[cid * 4 + 1], b[cid * 4 + 2], b[cid * 4 + 3])) continue;
      const rings = w.lod0[cid];
      if (!rings || !rings.length) continue;
      self.traceRings(ctx, rings);
      ctx.strokeStyle = 'rgba(130,232,252,0.16)';
      ctx.lineWidth = 7;
      ctx.stroke();
    }
    self.drawTerrainDepth(ctx, landPath);
    for (let cid = 0; cid < w.meta.countries.length; cid++) {
      const b = w.countryBBox;
      if (!self.inViewBBox(b[cid * 4], b[cid * 4 + 1], b[cid * 4 + 2], b[cid * 4 + 3])) continue;
      const rings = w.lod0[cid];
      if (!rings || !rings.length) continue;
      self.traceRings(ctx, rings);
      ctx.fillStyle = (self.layers.terrain ? self.colorTint[cid] : self.colorFill[cid]) || 'rgba(90,130,180,0.82)';
      ctx.fill('evenodd');
      ctx.strokeStyle = 'rgba(7,20,36,0.82)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }
    return;
  }
  const useLod2 = ppd >= 16 && w.lod2.length === n;
  const lod = useLod2 ? w.lod2 : w.lod1;
  // Province lines stay much fainter and thinner than country borders, fading in with zoom.
  const showProvinceBorders = self.layers.provinces && ppd >= 6.6;
  const provFade = showProvinceBorders ? Math.min(1, (ppd - 6.6) / 12) : 0;
  const provAlpha = 0.095 * provFade;
  // Fast world view: country outlines once; only changed/occupied provinces are overlaid.
  const fastWorld = ppd < 6.5 && w.lod0.length >= w.meta.countries.length;
  if (fastWorld) {
    ctx.save();
    ctx.lineJoin = 'round';
    // Soft sunlit coastal shelf behind land.
    for (let cid = 0; cid < w.meta.countries.length; cid++) {
      const b = w.countryBBox;
      if (!self.inViewBBox(b[cid * 4], b[cid * 4 + 1], b[cid * 4 + 2], b[cid * 4 + 3])) continue;
      const rings = w.lod0[cid];
      if (!rings || !rings.length) continue;
      self.traceRings(ctx, rings);
      ctx.strokeStyle = 'rgba(122,228,250,0.15)';
      ctx.lineWidth = 8.5;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(176,240,255,0.22)';
      ctx.lineWidth = 3.4;
      ctx.stroke();
    }
    const landPath = self.buildRingsPath(w.lod0);
    landLightPath = landPath;
    self.drawTerrainDepth(ctx, landPath);
    const tint = self.layers.terrain ? self.colorTint : self.colorFill;
    for (let cid = 0; cid < w.meta.countries.length; cid++) {
      const b = w.countryBBox;
      if (!self.inViewBBox(b[cid * 4], b[cid * 4 + 1], b[cid * 4 + 2], b[cid * 4 + 3])) continue;
      const rings = w.lod0[cid];
      if (!rings || !rings.length) continue;
      self.traceRings(ctx, rings);
      ctx.fillStyle = tint[cid] || 'rgba(90,130,180,0.82)';
      ctx.fill('evenodd');
      // Soft inner rim light adds slight depth inside the strong dark border.
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 0.55;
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
        ctx.fillStyle = tint[controller] || 'rgba(70,120,170,0.82)';
        ctx.fill('evenodd');
        if (owner !== controller) {
          ctx.save();
          ctx.clip('evenodd');
          const x0 = self.toScreen(pbb[pid * 4], pbb[pid * 4 + 3])[0];
          const y0 = self.toScreen(pbb[pid * 4], pbb[pid * 4 + 3])[1];
          const x1 = self.toScreen(pbb[pid * 4 + 2], pbb[pid * 4 + 1])[0];
          const y1 = self.toScreen(pbb[pid * 4 + 2], pbb[pid * 4 + 1])[1];
          ctx.strokeStyle = hexToRgba(self.colorHex[owner] || '#ffffff', 0.64);
          ctx.lineWidth = Math.max(1.2, Math.min(2.8, ppd / 12));
          ctx.beginPath();
          for (let d = x0 - (y1 - y0); d < x1 + 30; d += 5) { ctx.moveTo(d, y1); ctx.lineTo(d + (y1 - y0), y0); }
          ctx.stroke();
          ctx.restore();
        }
        self.traceRings(ctx, rings);
        ctx.strokeStyle = hexToRgba(self.colorHex[controller] || '#ffffff', 0.9);
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }
    }
  } else {
    // Shallow coastal water glow behind the land fill (cheap layered strokes, no shadows).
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
        ctx.strokeStyle = 'rgba(106,226,248,0.11)';
        ctx.lineWidth = 10;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(166,240,255,0.16)';
        ctx.lineWidth = 4.5;
        ctx.stroke();
      }
      ctx.restore();
    }
    // Draw the biome/relief texture once clipped to all visible provinces, then wash
    // each province with its owner/controller color so relief stays visible underneath.
    const visibleRings: number[][][] = [];
    for (let pid = 0; pid < n; pid++) {
      const b = w.provinceBBox;
      if (!self.inViewBBox(b[pid * 4], b[pid * 4 + 1], b[pid * 4 + 2], b[pid * 4 + 3])) continue;
      const rings = lod[pid];
      if (rings && rings.length) visibleRings.push(rings);
    }
    const visibleLandPath = self.buildRingsPath(visibleRings);
    landLightPath = visibleLandPath;
    self.drawTerrainDepth(ctx, visibleLandPath);
    const tint = self.layers.terrain ? self.colorTint : self.colorFill;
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
      ctx.fillStyle = tint[controller] || 'rgba(70,120,170,0.84)';
      ctx.fill('evenodd');
      if (self.qualityLevel > 0) {
        const tone = ((pid * 2654435761) >>> 0) % 1000;
        ctx.fillStyle = tone > 520 ? 'rgba(255,246,226,0.045)' : 'rgba(3,10,20,0.05)';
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
        ctx.strokeStyle = hexToRgba(self.colorHex[owner] || '#ffffff', 0.64);
        ctx.lineWidth = Math.max(1.4, Math.min(3.2, ppd / 14));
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
        const smallFaint = Math.max(0.28, Math.min(1, Math.pow(area / 2.2, 0.34)));
        const alpha = provAlpha * smallFaint;
        if (alpha > 0.006) {
          self.traceRings(ctx, rings);
          ctx.strokeStyle = `rgba(6,15,26,${alpha.toFixed(3)})`;
          ctx.lineWidth = 0.28 + Math.min(0.22, ppd / 160);
          ctx.stroke();
        }
      }
      if (ps && ps.controller !== m.c) {
        const c = Math.min(ps.controller, w.meta.countries.length - 1);
        self.traceRings(ctx, rings);
        ctx.strokeStyle = hexToRgba(self.colorHex[c] || '#ffffff', 0.94);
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
  // Directional sun/shadow wash over the ownership colors (soft-light, clipped to land)
  // keeps the political map rich and dimensional instead of flat fills.
  self.drawLandLighting(ctx, landLightPath);
  // Crisp, strong country borders over the soft terrain (dynamic: changed provinces above
  // carry their new controller outline; province borders remain much fainter).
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
        ctx.strokeStyle = 'rgba(255,198,84,0.28)';
        ctx.lineWidth = Math.max(2.6, Math.min(4.4, 2.0 + ppd * 0.08));
        ctx.shadowColor = 'rgba(255,198,84,0.55)';
        ctx.shadowBlur = ppd >= 6 ? 7 : 2;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,246,206,0.98)';
        ctx.lineWidth = Math.max(1.25, Math.min(2.3, 0.9 + ppd * 0.065));
        ctx.shadowBlur = 0;
        ctx.stroke();
      } else {
        // Slight depth: a wider soft dark halo under the crisp country border.
        const baseW = Math.max(0.95, Math.min(2.35, 0.82 + ppd * 0.065));
        ctx.strokeStyle = 'rgba(2,12,24,0.28)';
        ctx.lineWidth = baseW + 1.7;
        ctx.shadowBlur = 0;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(5,18,34,0.92)';
        ctx.lineWidth = baseW;
        ctx.stroke();
      }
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
  if (ppd >= 9 && w.rivers.length) drawLines(w.rivers, ppd > 20 ? 1.25 : 0.85, 'rgba(96,182,238,0.46)');
  ctx.restore();
}

function drawCityMarker(ctx: CanvasRenderingContext2D, x: number, y: number, capital: boolean, quality: number) {
  ctx.save();
  const s = capital ? (quality > 0 ? 1.05 : 0.95) : (quality > 0 ? 0.82 : 0.72);
  // Soft drop shadow under the marker so it lifts off the relief.
  ctx.fillStyle = 'rgba(3,12,24,0.34)';
  ctx.beginPath();
  ctx.moveTo(x + 0.6, y - 8.4 * s); ctx.lineTo(x + 6.4 * s + 0.6, y + 0.6); ctx.lineTo(x + 0.6, y + 6.2 * s); ctx.lineTo(x - 5.2 * s + 0.6, y + 0.6); ctx.closePath();
  ctx.fill();
  if (capital) {
    // Four-point command star with beveled facets (designed icon, not a dot).
    const R = 7.4 * s, r = 2.5 * s;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI) / 4;
      const rad = i % 2 === 0 ? R : r;
      const px = x + Math.cos(ang) * rad, py = y + Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    const g = ctx.createLinearGradient(x - R, y - R, x + R, y + R);
    g.addColorStop(0, '#fff8d8'); g.addColorStop(0.5, '#ffd37c'); g.addColorStop(1, '#e98d3a');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(54,28,6,0.9)';
    ctx.lineWidth = 1.15;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, y - R * 0.7); ctx.lineTo(x, y + R * 0.6);
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.lineWidth = 0.85;
    ctx.stroke();
  } else {
    // City crest: faceted diamond with light top facet.
    const R = 5.4 * s;
    ctx.beginPath();
    ctx.moveTo(x, y - R); ctx.lineTo(x + R * 0.82, y); ctx.lineTo(x, y + R); ctx.lineTo(x - R * 0.82, y); ctx.closePath();
    ctx.fillStyle = '#e9f6ff';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x, y - R); ctx.lineTo(x + R * 0.82, y); ctx.lineTo(x, y); ctx.closePath();
    ctx.fillStyle = 'rgba(105,190,238,0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(15,58,92,0.9)';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(x, y - R); ctx.lineTo(x + R * 0.82, y); ctx.lineTo(x, y + R); ctx.lineTo(x - R * 0.82, y); ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}

function drawPortIcon(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.save();
  ctx.fillStyle = 'rgba(4,20,34,0.72)';
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(x - 6, y + 3); ctx.lineTo(x + 6, y + 3); ctx.lineTo(x + 4, y + 6.5); ctx.lineTo(x - 4, y + 6.5); ctx.closePath();
  ctx.stroke();
  ctx.fillStyle = '#8fe6ff';
  ctx.fill();
  ctx.strokeStyle = 'rgba(10,40,62,0.9)';
  ctx.lineWidth = 0.9;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x, y + 2); ctx.lineTo(x, y - 4.5);
  ctx.moveTo(x, y - 4.5); ctx.lineTo(x + 3.4, y - 2.2); ctx.lineTo(x, y - 1);
  ctx.strokeStyle = '#d9f6ff';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();
}

function drawAirportIcon(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.save();
  ctx.fillStyle = 'rgba(4,20,34,0.72)';
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 2.6;
  // Angular delta-wing aircraft glyph.
  ctx.beginPath();
  ctx.moveTo(x, y - 6.5); ctx.lineTo(x + 1.7, y - 1.2); ctx.lineTo(x + 6.2, y + 2.2);
  ctx.lineTo(x + 1.6, y + 2.4); ctx.lineTo(x, y + 6); ctx.lineTo(x - 1.6, y + 2.4);
  ctx.lineTo(x - 6.2, y + 2.2); ctx.lineTo(x - 1.7, y - 1.2); ctx.closePath();
  ctx.stroke();
  ctx.fillStyle = '#fff0bf';
  ctx.fill();
  ctx.strokeStyle = 'rgba(62,40,10,0.9)';
  ctx.lineWidth = 0.85;
  ctx.stroke();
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
      drawCityMarker(ctx, x, y, c.cap, self.qualityLevel);
      self.drawPill(ctx, x, y - 11, text, c.cap ? '#ffe2a4' : 'rgba(232,241,250,0.92)', size, c.cap ? 'rgba(255,205,105,0.48)' : 'rgba(130,180,225,0.18)');
      cityCount++;
    }
    // Ports and airports as designed glyphs only at close zoom, decluttered by
    // facility weight and label collision boxes.
    if (ppd >= 18 && (w.points.ports.length || w.points.airports.length)) {
      const iconCap = self.qualityTier === 'low' ? 6 : 12;
      const drawFacility = (list: Array<{ lat: number; lon: number; p?: number }>, kind: 'port' | 'air'): void => {
        let drawn = 0;
        const sorted = list
          .filter((f) => self.inViewBBox(f.lon - 0.5, f.lat - 0.5, f.lon + 0.5, f.lat + 0.5))
          .sort((a, b) => (b.p || 0) - (a.p || 0));
        for (const f of sorted) {
          if (drawn >= iconCap) break;
          const [ix, iy] = self.toScreen(f.lon, f.lat);
          if (!self.pointNearView(ix, iy)) continue;
          if (!fits(ix, iy, 14, 14, 1)) continue;
          boxes.push({ x0: ix - 7, y0: iy - 7, x1: ix + 7, y1: iy + 7 });
          if (kind === 'port') drawPortIcon(ctx, ix, iy); else drawAirportIcon(ctx, ix, iy);
          drawn++;
        }
      };
      drawFacility(w.points.ports, 'port');
      drawFacility(w.points.airports, 'air');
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
