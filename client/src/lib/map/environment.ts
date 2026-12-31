import type { WorldData, Lang, PlayerView, Battle, ProvinceState, UnitView, LineFeature } from '../types';
import { hexToRgba } from './geometry';

export function renderEnvironment(self: any, ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
  const w = self.world;
  if (!w || !w.loaded.base) return;
  // Day/night, clouds, weather particles and ocean shimmer are cached on an offscreen
  // canvas and refreshed at ~8 fps. During pan/zoom the cached static map is shown alone
  // so weak phones keep smooth frames; the living layer snaps back on settle.
  if (self.interacting) return;
  const key = `${self.centerLon.toFixed(3)}|${self.centerLat.toFixed(3)}|${self.ppd.toFixed(3)}|${self.width}|${self.height}|${self.dpr}`;
  const interval = self.reducedMotion ? 600 : 125;
  if (key !== self.envKey || now - self.envAt > interval) {
    const ec = self.envCtx;
    ec.setTransform(1, 0, 0, 1, 0, 0);
    ec.clearRect(0, 0, self.envCanvas.width, self.envCanvas.height);
    ec.setTransform(self.dpr, 0, 0, self.dpr, 0, 0);
    self.drawWeatherOverlay(ec, v);
    self.drawDayNight(ec);
    self.drawWarDamage(ec, v);
    self.envKey = key;
    self.envAt = now;
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(self.envCanvas, 0, 0);
  ctx.restore();
}

export function drawWorldEvents(self: any, ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
  if (!v.world_events || !v.world_events.length) return;
  const tSec = now / 1000;
  ctx.save();
  for (const ev of v.world_events) {
    if (ev.pid === null || ev.pid === undefined) continue;
    const [x, y] = self.provincePos(ev.pid);
    if (!self.pointNearView(x, y)) continue;
    const col = ev.kind === 'oil_shock' ? '255,190,90' : ev.kind === 'disaster' || ev.kind === 'climate_quake' ? '255,110,84'
      : ev.kind === 'climate_flood' ? '90,170,255' : ev.kind === 'climate_drought' ? '214,164,96' : ev.kind === 'climate_heat' ? '255,146,74'
      : ev.kind === 'chokepoint_closure' ? '255,150,70' : '210,150,255';
    const pulse = self.reducedMotion ? 1 : 1 + 0.2 * Math.sin(tSec * 4.2 + ev.id);
    ctx.fillStyle = `rgba(${col},0.20)`;
    ctx.strokeStyle = `rgba(${col},0.82)`;
    ctx.lineWidth = 1.6;
    if (self.ppd >= 5) {
      ctx.beginPath(); ctx.arc(x, y, 9 * pulse, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(x, y - 6); ctx.lineTo(x + 5, y); ctx.lineTo(x, y + 6); ctx.lineTo(x - 5, y); ctx.closePath();
    ctx.fillStyle = `rgba(${col},0.92)`;
    ctx.fill();
    if (self.ppd >= 5) {
      ctx.font = '700 9px Vazirmatn, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255,236,206,0.92)';
      const label = (self.lang === 'fa' ? ev.title_fa : ev.title_en || '').slice(0, 22);
      ctx.fillText(label, x, y - 16);
    }
  }
  ctx.restore();
}

export function dayNightStats(self: any) {
  const now = new Date();
  const utcH = now.getUTCHours() + now.getUTCMinutes() / 60;
  const sunLon = ((12 - utcH) * 15 + 540) % 360 - 180;
  const start = Date.UTC(now.getUTCFullYear(), 0, 0);
  const day = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - start) / 86400000);
  const sunLat = -23.44 * Math.cos((2 * Math.PI * (day + 10)) / 365.25);
  return { sunLon, sunLat, utcH };
}

export function drawDayNight(self: any, ctx: CanvasRenderingContext2D) {
  const now = new Date();
  const utcH = now.getUTCHours() + now.getUTCMinutes() / 60;
  const sunLon = ((12 - utcH) * 15 + 540) % 360 - 180;
  const start = Date.UTC(now.getUTCFullYear(), 0, 0);
  const day = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - start) / 86400000);
  const dec = (-23.44 * Math.cos((2 * Math.PI * (day + 10)) / 365.25)) * Math.PI / 180;
  const tanDec = Math.tan(dec);
  const tl = self.screenToLonLat(0, 0), br = self.screenToLonLat(self.width, self.height);
  const steps = 26;
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const lon = tl.lon + ((br.lon - tl.lon) * i) / steps;
    const dlon = ((lon - sunLon) * Math.PI) / 180;
    let lat: number;
    if (Math.abs(tanDec) < 0.035) {
      lat = Math.cos(dlon) * Math.sign(dec || 1) < 0 ? 90 : -90;
    } else {
      const t = -Math.cos(dlon) / tanDec;
      lat = Math.atan(t) * 180 / Math.PI;
    }
    const [x, y] = self.toScreen(lon, lat);
    pts.push([x, y]);
  }
  ctx.save();
  ctx.beginPath();
  if (dec >= 0) {
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.lineTo(self.width, self.height); ctx.lineTo(0, self.height);
  } else {
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.lineTo(self.width, 0); ctx.lineTo(0, 0);
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(3, 10, 26, 0.30)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(150, 196, 255, 0.12)';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
  // Living sun glow on the day side; moves with real UTC time.
  const sunLat = (dec * 180) / Math.PI;
  const [sx, sy] = self.toScreen(sunLon, sunLat);
  if (sx > -self.width && sx < self.width * 2 && sy > -self.height && sy < self.height * 2) {
    const pulse = self.reducedMotion ? 0 : Math.sin(performance.now() / 4200) * 0.025;
    const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, Math.max(self.width, self.height) * 0.65);
    g.addColorStop(0, `rgba(255, 220, 150, ${(0.13 + pulse).toFixed(3)})`);
    g.addColorStop(0.45, 'rgba(255, 190, 110, 0.055)');
    g.addColorStop(1, 'rgba(255, 190, 110, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, self.width, self.height);
  }
  // Subtle twinkling night-side stars (only a handful, cheap, no dots on land).
  if (!self.reducedMotion) {
    const nowMs = performance.now();
    for (let i = 0; i < 22; i++) {
      const px = ((i * 137.5 + nowMs * 0.004 * (1 + (i % 3))) % (self.width + 40)) - 20;
      const py = ((i * 71.3) % (self.height * 0.55));
      // only draw in polar night-ish band; keep very faint
      ctx.fillStyle = `rgba(200, 225, 255, ${(0.10 + 0.12 * Math.sin(nowMs / 900 + i)).toFixed(3)})`;
      ctx.fillRect(px, py, 1.4, 1.4);
    }
  }
  ctx.restore();
}

export function drawWeatherOverlay(self: any, ctx: CanvasRenderingContext2D, v: PlayerView) {
  const w = self.world;
  if (!w || !w.loaded.detail || !v.provinces || !v.provinces.length) return;
  const tSec = performance.now() / 1000;
  const ppd = self.ppd;
  ctx.save();
  // Drifting soft cloud shadows at every zoom (living weather, cheap).
  for (let i = 0; i < 5; i++) {
    const speed = 5 + i * 1.7;
    const span = self.width + 420;
    const cx = ((i * 263 + tSec * speed) % span) - 210;
    const cy = ((i * 197 + 90) % Math.max(220, self.height * 0.9)) + 20;
    const rx = 150 + (i % 3) * 60;
    const ry = 52 + (i % 2) * 30;
    const g = ctx.createRadialGradient(cx, cy, 8, cx, cy, rx);
    g.addColorStop(0, 'rgba(205, 228, 250, 0.075)');
    g.addColorStop(0.6, 'rgba(180, 214, 244, 0.030)');
    g.addColorStop(1, 'rgba(180, 214, 244, 0)');
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    ctx.translate(-cx, -cy);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, rx, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  if (ppd < 4.2) { ctx.restore(); return; }
  for (let pid = 0; pid < v.provinces.length; pid++) {
    const ps = v.provinces[pid];
    if (!ps || !ps.weather || ps.weather === 'clear') continue;
    const b = w.provinceBBox;
    if (!self.inViewBBox(b[pid * 4], b[pid * 4 + 1], b[pid * 4 + 2], b[pid * 4 + 3])) continue;
    const col = ps.weather === 'rain' ? 'rgba(64,128,205,0.13)'
      : ps.weather === 'snow' ? 'rgba(224,240,255,0.16)'
      : ps.weather === 'storm' ? 'rgba(74,74,130,0.15)'
      : ps.weather === 'sandstorm' ? 'rgba(224,170,76,0.16)'
      : ps.weather === 'heat' ? 'rgba(255,140,70,0.09)'
      : 'rgba(120,88,58,0.12)';
    if (ppd >= 5) {
      self.traceProvince(ctx, pid);
      ctx.fillStyle = col;
      ctx.fill();
    }
    if (ppd < 7.5) continue;
    const prov = w.meta.provinces[pid];
    if (!prov) continue;
    const [cx, cy] = self.toScreen(prov.lon, prov.lat);
    if (!self.pointNearView(cx, cy)) continue;
    const spread = Math.min(60, 6 + ppd * 1.3);
    ctx.save();
    if (ps.weather === 'rain' || ps.weather === 'storm') {
      ctx.strokeStyle = ps.weather === 'storm' ? 'rgba(170,205,255,0.34)' : 'rgba(150,200,250,0.26)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const n = ps.weather === 'storm' ? 9 : 6;
      for (let i = 0; i < n; i++) {
        const seed = Math.sin((pid + 1) * 91.7 + i * 13.3) * 0.5 + 0.5;
        const seed2 = Math.sin((pid + 2) * 57.1 + i * 7.9) * 0.5 + 0.5;
        const x = cx + (seed - 0.5) * spread * 2;
        const drift = ((tSec * (ps.weather === 'storm' ? 120 : 85) + i * 17) % (spread * 1.6));
        const y = cy + (seed2 - 0.5) * spread * 1.4 + drift * 0.35;
        ctx.moveTo(x, y); ctx.lineTo(x - 4, y + 9);
      }
      ctx.stroke();
      if (ps.weather === 'storm' && !self.reducedMotion) {
        const flash = Math.sin(tSec * 2.3 + pid) > 0.96 ? 0.22 : 0;
        if (flash > 0) { ctx.fillStyle = `rgba(200,225,255,${flash})`; ctx.beginPath(); ctx.arc(cx, cy, spread * 0.55, 0, Math.PI * 2); ctx.fill(); }
      }
    } else if (ps.weather === 'snow') {
      ctx.fillStyle = 'rgba(235,246,255,0.62)';
      for (let i = 0; i < 8; i++) {
        const seed = Math.sin((pid + 1) * 37.3 + i * 5.1) * 0.5 + 0.5;
        const seed2 = Math.sin((pid + 3) * 61.7 + i * 9.3) * 0.5 + 0.5;
        const x = cx + (seed - 0.5) * spread * 1.8 + Math.sin(tSec * 1.3 + i) * 4;
        const y = cy + ((seed2 * spread * 1.4 + tSec * 16 + i * 8) % (spread * 1.4)) - spread * 0.7;
        ctx.beginPath(); ctx.arc(x, y, 1.25, 0, Math.PI * 2); ctx.fill();
      }
    } else if (ps.weather === 'sandstorm') {
      ctx.strokeStyle = 'rgba(238,196,120,0.28)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const y = cy + (i - 3) * 6;
        const offset = ((tSec * 95 + i * 23) % 40) - 20;
        ctx.moveTo(cx + offset - 16, y); ctx.lineTo(cx + offset + 16, y);
      }
      ctx.stroke();
    } else if (ps.weather === 'heat') {
      ctx.strokeStyle = 'rgba(255,180,110,0.20)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const y = cy + (i - 1.5) * 7 + Math.sin(tSec * 2 + i) * 2;
        ctx.moveTo(cx - 18, y);
        ctx.quadraticCurveTo(cx, y + Math.sin(tSec * 3 + i) * 4, cx + 18, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
  // Live ocean shimmer: thin moving highlights, clipped to screen with very low alpha.
  if (ppd >= 1.2) {
    ctx.save();
    ctx.strokeStyle = 'rgba(160,215,255,0.075)';
    ctx.lineWidth = 1;
    const gap = ppd > 12 ? 46 : 78;
    const offset = (tSec * 12) % gap;
    ctx.beginPath();
    for (let y = -gap + offset; y < self.height + gap; y += gap) {
      for (let x = -gap; x < self.width + gap; x += gap * 2) {
        const wob = Math.sin((x + y) * 0.02 + tSec * 0.8) * 3;
        ctx.moveTo(x + ((y / gap) % 2 ? gap : 0), y + wob);
        ctx.quadraticCurveTo(x + gap * 0.5 + ((y / gap) % 2 ? gap : 0), y + wob - 3, x + gap + ((y / gap) % 2 ? gap : 0), y + wob);
      }
    }
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

export function drawWarDamage(self: any, ctx: CanvasRenderingContext2D, v: PlayerView) {
  const w = self.world;
  if (!w || !w.loaded.detail || !v.provinces || !v.provinces.length || self.ppd < 3.6) return;
  const tSec = performance.now() / 1000;
  ctx.save();
  for (let pid = 0; pid < v.provinces.length; pid++) {
    const ps = v.provinces[pid];
    if (!ps || (!ps.devastated && !ps.demilitarized)) continue;
    const b = w.provinceBBox;
    if (!self.inViewBBox(b[pid * 4], b[pid * 4 + 1], b[pid * 4 + 2], b[pid * 4 + 3])) continue;
    self.traceProvince(ctx, pid);
    if (ps.devastated) {
      ctx.fillStyle = 'rgba(28, 24, 20, 0.58)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 150, 84, 0.55)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      if (self.ppd >= 5.5) {
        const [x, y] = self.provincePos(pid);
        const pulse = self.reducedMotion ? 1 : 1 + 0.12 * Math.sin(tSec * 3.4 + pid);
        ctx.strokeStyle = 'rgba(255, 200, 100, 0.9)';
        ctx.fillStyle = 'rgba(255, 170, 70, 0.25)';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(x, y, 9 * pulse, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = 'rgba(255, 230, 170, 0.95)';
        ctx.font = '700 9px Vazirmatn, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('☢', x, y + 3);
      }
    } else {
      ctx.strokeStyle = 'rgba(150, 210, 235, 0.55)';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  ctx.restore();
}

