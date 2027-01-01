import type { WorldData, Lang, PlayerView, Battle, ProvinceState, UnitView, LineFeature } from '../types';
import { hexToRgba } from './geometry';

export function renderLive(self: any, ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
  const w = self.world!;
  if (!w || !w.loaded.base) return;
  const tSec = now / 1000;
  const ppd = self.ppd;
  // Capture rings: newly taken provinces flash once, then fade.
  if (self.pulses.size) {
    for (const [pid, t0] of [...self.pulses]) {
      const age = now - t0;
      if (age > 1800) { self.pulses.delete(pid); continue; }
      const [px, py] = self.provincePos(pid);
      if (!self.pointNearView(px, py)) continue;
      const k = age / 1800;
      ctx.save();
      if (w.loaded.detail && w.lod1[pid]) {
        self.traceProvince(ctx, pid);
        ctx.strokeStyle = `rgba(255,240,188,${0.72 * (1 - k)})`;
        ctx.lineWidth = 1.4 + 2.0 * (1 - k);
        ctx.stroke();
      }
      ctx.restore();
    }
  }
  // Selected province: animated golden border pulse; hover gets a soft moving glow.
  if (w.loaded.detail && w.lod1) {
    if (self.selectedPid !== null && w.lod1[self.selectedPid]) {
      const pulse = self.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(tSec * 3.4);
      ctx.save();
      self.traceProvince(ctx, self.selectedPid);
      ctx.strokeStyle = `rgba(255,214,112,${(0.5 + pulse * 0.4).toFixed(3)})`;
      ctx.lineWidth = ppd < 8 ? 1.8 : 2.2 + pulse * 1.2;
      ctx.shadowColor = 'rgba(255,196,80,0.85)';
      ctx.shadowBlur = 5 + pulse * 9;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = `rgba(255,248,214,${(0.35 + pulse * 0.35).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
    if (self.hoverPid !== null && self.hoverPid !== self.selectedPid && w.lod1[self.hoverPid]) {
      const pulse = self.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(tSec * 4.2 + 1);
      ctx.save();
      self.traceProvince(ctx, self.hoverPid);
      ctx.strokeStyle = `rgba(255,255,255,${(0.32 + pulse * 0.28).toFixed(3)})`;
      ctx.lineWidth = 1.4;
      ctx.shadowColor = 'rgba(190,240,255,0.75)';
      ctx.shadowBlur = 4 + pulse * 6;
      ctx.stroke();
      ctx.restore();
    }
  }
  // Supply layer: cut-off friendly provinces pulse faint amber; supplied units show a supply bar.
  if (self.layers.supply && v.your_country !== null && w.loaded.detail && ppd >= 4.2) {
    const team = new Set<number>([v.your_country]);
    for (const [a, b] of v.alliances) {
      if (a === v.your_country) team.add(b);
      if (b === v.your_country) team.add(a);
    }
    const b = w.provinceBBox;
    const pulse = self.reducedMotion ? 0.55 : 0.42 + 0.18 * Math.sin(tSec * 2.6);
    for (let pid = 0; pid < v.provinces.length; pid++) {
      const ps = v.provinces[pid];
      if (!team.has(ps.controller) || ps.supply >= 45) continue;
      if (!self.inViewBBox(b[pid * 4], b[pid * 4 + 1], b[pid * 4 + 2], b[pid * 4 + 3])) continue;
      ctx.save();
      self.traceProvince(ctx, pid);
      ctx.strokeStyle = `rgba(255,178,86,${pulse})`;
      ctx.lineWidth = ppd >= 10 ? 1.5 : 1.0;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.restore();
    }
  }
  // Occupation unrest: only when zoomed into a country/province (never clutter the world
  // view), limited to the strongest visible warnings so the map stays readable.
  if (ppd >= 10.5 && v.provinces && v.provinces.length && w.loaded.detail) {
    const pulse = self.reducedMotion ? 0.65 : 0.55 + 0.25 * Math.sin(tSec * 3.8);
    const unrest: Array<{ pid: number; res: number }> = [];
    for (let pid = 0; pid < v.provinces.length; pid++) {
      const ps = v.provinces[pid];
      if (!ps || ps.owner === ps.controller || (ps.resistance || 0) < 25) continue;
      const prov = w.meta.provinces[pid];
      if (!prov) continue;
      const [x, y] = self.toScreen(prov.lon, prov.lat);
      if (!self.pointNearView(x, y)) continue;
      unrest.push({ pid, res: ps.resistance || 0 });
    }
    unrest.sort((a, b) => b.res - a.res);
    const limit = ppd >= 24 ? 12 : 7;
    for (let k = 0; k < Math.min(unrest.length, limit); k++) {
      const { pid, res } = unrest[k];
      const prov = w.meta.provinces[pid];
      const [x, y] = self.toScreen(prov.lon, prov.lat);
      const r = 3.6 + Math.min(2.4, (res / 100) * 2.4);
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = 'rgba(255,116,72,0.85)';
      ctx.strokeStyle = 'rgba(30,8,6,0.85)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y - r * 1.9); ctx.lineTo(x + r, y + r * 0.9); ctx.lineTo(x - r, y + r * 0.9); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }
  // Fog of war: last-known enemy contacts fade with age; hidden stacks are never on the wire.
  if (self.layers.fog && v.contacts && v.contacts.length && ppd >= 4.2) {
    for (const c of v.contacts) {
      const [x, y] = self.provincePos(c.pid);
      if (!self.pointNearView(x, y)) continue;
      const age = Math.max(0, v.tick - c.last_seen_tick);
      const fade = Math.max(0.16, 1 - age / 24);
      const col = self.colorHex[c.owner] || '#ff9a8c';
      const r = self.reducedMotion ? 5.5 : 5.5 + 0.4 * Math.sin(tSec * 2.2 + c.unit_id);
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.fillStyle = 'rgba(10,16,26,0.62)';
      ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = hexToRgba(col, 0.88);
      ctx.lineWidth = 1.3;
      ctx.setLineDash(c.stale ? [2, 2] : [3, 2]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,226,150,0.92)';
      ctx.font = '700 8px Vazirmatn, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', x, y + 0.5);
      ctx.restore();
    }
  }
  // Trade flows.
  for (const tr of v.trade_routes) {
    if (!tr.active) continue;
    const a = w.meta.provinces[tr.from], b = w.meta.provinces[tr.to];
    if (!a || !b) continue;
    if (!self.inViewBBox(Math.min(a.lon, b.lon), Math.min(a.lat, b.lat), Math.max(a.lon, b.lon), Math.max(a.lat, b.lat))) continue;
    const [x1, y1] = self.toScreen(a.lon, a.lat);
    const [x2, y2] = self.toScreen(b.lon, b.lat);
    if (!self.pointNearView(x1, y1) && !self.pointNearView(x2, y2)) continue;
    ctx.save();
    ctx.strokeStyle = 'rgba(96,225,184,0.28)';
    ctx.lineWidth = ppd > 8 ? 1.2 : 0.7;
    ctx.setLineDash([5, 8]);
    ctx.lineDashOffset = -((tSec * 16) % 13);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    const mx = (x1 + x2) / 2 + (y2 - y1) * 0.10;
    const my = (y1 + y2) / 2 - (x2 - x1) * 0.10;
    ctx.quadraticCurveTo(mx, my, x2, y2);
    ctx.stroke();
    ctx.restore();
  }
  self.drawPendingOrders(ctx, now, v);
  self.drawCoalitions(ctx, now, v);
  self.drawAirDefenseRanges(ctx, now, v);
  self.drawWorldEvents(ctx, now, v);
  self.drawStraitBlockades(ctx, now, v);
  self.drawFrontlines(ctx, now, v);
  self.drawPockets(ctx, now, v);
  self.drawPlans(ctx, now, v, tSec);
  self.drawDraftPlan(ctx, now, tSec);
  // Front lines / battles (tactical markers only when zoomed in; world view stays clean).
  for (const b of (ppd >= 4.5 ? v.battles : [])) {
    const [x, y] = self.provincePos(b.pid);
    if (!self.pointNearView(x, y)) continue;
    if (w.loaded.detail && w.lod1[b.pid]) {
      ctx.save();
      self.traceProvince(ctx, b.pid);
      ctx.strokeStyle = `rgba(255,122,72,${0.55 + 0.25 * Math.sin(tSec * 4 + b.pid)})`;
      ctx.lineWidth = ppd > 10 ? 2.4 : 1.6;
      ctx.setLineDash([6, 4]);
      ctx.lineDashOffset = -(tSec * 14) % 10;
      ctx.stroke();
      ctx.restore();
    }
    const pulse = self.reducedMotion ? 1 : 1 + 0.08 * Math.sin(tSec * 5 + b.pid);
    ctx.save();
    const sz = 7.4 * pulse;
    ctx.fillStyle = 'rgba(34,10,10,0.82)';
    ctx.strokeStyle = '#ffb054';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(x, y - sz); ctx.lineTo(x + sz, y); ctx.lineTo(x, y + sz); ctx.lineTo(x - sz, y); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#ffe1c2';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x - 3, y - 3); ctx.lineTo(x + 3, y + 3);
    ctx.moveTo(x + 3, y - 3); ctx.lineTo(x - 3, y + 3);
    ctx.stroke();
    // Tactical control bar (no circle ring): clear friend/enemy progress without clutter.
    const bw = 20;
    ctx.fillStyle = 'rgba(8,12,20,0.78)';
    ctx.fillRect(x - bw / 2, y + 11, bw, 3);
    ctx.fillStyle = '#ffb054';
    ctx.fillRect(x - bw / 2, y + 11, bw * Math.min(1, Math.max(0, b.control / 100)), 3);
    if (ppd >= 4) {
      ctx.font = '700 8.5px Vazirmatn, system-ui, sans-serif';
      ctx.direction = self.lang === 'fa' ? 'rtl' : 'ltr';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffd6ad';
      ctx.fillText(`${Math.round(b.control)}%`, x, y + 23);
    }
    ctx.restore();
  }
  // Army counters with smooth client-side interpolation between authoritative ticks.
  // Layer information only appears at a useful zoom (keeps the world view clean and fast
  // on weak phones; selected units still render their temporary range arc).
  const showUnits = ppd >= 4.6;
  const unitZoom = ppd >= 8.4;
  const unitCap = unitZoom ? 260 : 44;
  let drawnUnits = 0;
  const liveDt = Math.min(120, Math.max(8, now - (self.lastLiveAt || now - 16)));
  self.lastLiveAt = now;
  const liveAlive = new Set<number>();
  for (const u of showUnits ? v.units : []) {
    const own = v.your_country !== null && u.owner === v.your_country;
    const allied = v.your_country !== null && v.alliances.some(([a, b]) => (a === v.your_country && b === u.owner) || (b === v.your_country && a === u.owner));
    // Declutter world/continent views: only the player's own/allied counters and the
    // selected unit are drawn there (full army detail fades in at country/province zoom).
    if (!unitZoom && u.id !== self.selectedUnitId && !own && !allied) continue;
    if (drawnUnits >= unitCap && u.id !== self.selectedUnitId) continue;
    liveAlive.add(u.id);
    const [tx, ty] = self.unitPos(u);
    let sm = self.unitSmooth.get(u.id);
    if (!sm || Math.hypot(tx - sm.x, ty - sm.y) > 180) { sm = { x: tx, y: ty }; }
    else {
      const k = 1 - Math.exp(-liveDt / (u.state === 'moving' || u.state === 'attacking' ? 120 : 190));
      sm.x += (tx - sm.x) * k;
      sm.y += (ty - sm.y) * k;
    }
    self.unitSmooth.set(u.id, sm);
    const x = sm.x, y = sm.y;
    if (!self.pointNearView(x, y)) continue;
    if (drawnUnits >= unitCap && u.id !== self.selectedUnitId) continue;
    drawnUnits++;
    const col = self.colorHex[u.owner] || '#ccd6e4';
    const r = own ? 8.2 : 6.8;
    ctx.save();
    // Moving dust/sea wake trail: subtle, fades behind the counter.
    if ((u.state === 'moving' || u.state === 'attacking') && u.route && u.route.length >= 2) {
      const prev = self.unitSmooth.get(u.id);
      if (prev) {
        const ang = Math.atan2(y - prev.y, x - prev.x);
        if (Number.isFinite(ang)) {
          ctx.strokeStyle = u.kind === 'navy' ? 'rgba(150,215,255,0.20)' : 'rgba(255,224,150,0.16)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(x - Math.cos(ang) * (r + 3), y - Math.sin(ang) * (r + 3));
          ctx.lineTo(x - Math.cos(ang) * (r + 13 + (u.kind === 'navy' ? 8 : 0)), y - Math.sin(ang) * (r + 13));
          ctx.stroke();
        }
      }
    }
    if (u.id === self.selectedUnitId) {
      const pulse = self.reducedMotion ? 1 : 1 + 0.14 * Math.sin(tSec * 6);
      self.roundRect(ctx, x - r - 4.5, y - r - 4.5, (r + 4.5) * 2 * pulse, (r + 4.5) * 2 * pulse, 5);
      ctx.strokeStyle = 'rgba(255,226,132,0.95)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    // counter body: compact rounded-square badge (no permanent circular clutter)
    self.roundRect(ctx, x - r - 2, y - r - 2, (r + 2) * 2, (r + 2) * 2, 4.5);
    ctx.fillStyle = 'rgba(4,10,18,0.88)';
    ctx.fill();
    self.roundRect(ctx, x - r, y - r, r * 2, r * 2, 3.6);
    ctx.fillStyle = hexToRgba(col, own || allied ? 0.96 : 0.86);
    ctx.fill();
    ctx.strokeStyle = own ? '#fff0bd' : allied ? '#9dffd8' : '#ff9a8c';
    ctx.lineWidth = own ? 1.8 : 1.2;
    ctx.stroke();
    // symbol
    ctx.fillStyle = '#06101c';
    ctx.strokeStyle = '#06101c';
    ctx.lineWidth = 1.5;
    if (u.kind === 'armor') {
      ctx.beginPath(); ctx.ellipse(x, y, 3.6, 2.2, 0, 0, Math.PI * 2); ctx.fill();
    } else if (u.kind === 'infantry') {
      ctx.beginPath();
      ctx.moveTo(x - 3.2, y - 3.2); ctx.lineTo(x + 3.2, y + 3.2);
      ctx.moveTo(x + 3.2, y - 3.2); ctx.lineTo(x - 3.2, y + 3.2);
      ctx.stroke();
    } else if (u.kind === 'artillery') {
      ctx.beginPath(); ctx.arc(x, y, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 3.4, y - 3.4); ctx.stroke();
    } else if (u.kind === 'navy') {
      ctx.beginPath();
      ctx.moveTo(x - 4.4, y + 1.4); ctx.lineTo(x + 4.4, y + 1.4); ctx.lineTo(x + 2.6, y + 3.8); ctx.lineTo(x - 2.6, y + 3.8); ctx.closePath(); ctx.fill();
      ctx.fillRect(x - 0.7, y - 3.4, 1.4, 4.6);
    } else if (u.kind === 'missile') {
      ctx.beginPath();
      ctx.moveTo(x, y - 4.8); ctx.lineTo(x + 2.7, y - 0.6); ctx.lineTo(x + 1.7, y + 3.6); ctx.lineTo(x - 1.7, y + 3.6); ctx.lineTo(x - 2.7, y - 0.6); ctx.closePath(); ctx.fill();
    } else if (u.kind === 'special') {
      ctx.beginPath();
      ctx.moveTo(x, y - 4.8); ctx.lineTo(x + 2.2, y - 0.4); ctx.lineTo(x + 0.9, y + 3.8); ctx.lineTo(x - 0.9, y + 3.8); ctx.lineTo(x - 2.2, y - 0.4); ctx.closePath(); ctx.fill();
      ctx.fillRect(x - 4.2, y + 0.2, 2.2, 1.3);
    } else {
      ctx.beginPath(); ctx.moveTo(x, y - 4); ctx.lineTo(x + 3.8, y + 3); ctx.lineTo(x, y + 1.2); ctx.lineTo(x - 3.8, y + 3); ctx.closePath(); ctx.fill();
    }
    // strength bar
    ctx.fillStyle = 'rgba(4,10,18,0.78)';
    ctx.fillRect(x - 7, y + r + 2.2, 14, 2.3);
    ctx.fillStyle = u.strength > 60 ? '#7ee08a' : u.strength > 30 ? '#ffd166' : '#ff6b6b';
    ctx.fillRect(x - 7, y + r + 2.2, 14 * Math.max(0, Math.min(1, u.strength / 100)), 2.3);
    if ((u.xp || 0) >= 8) {
      ctx.fillStyle = (u.xp || 0) >= 30 ? '#fff1a8' : '#ffd166';
      const pips = (u.xp || 0) >= 30 ? 2 : 1;
      for (let pi = 0; pi < pips; pi++) {
        const px = x + (pi === 0 ? -2.6 : 2.6);
        ctx.beginPath();
        ctx.moveTo(px, y - r - 7); ctx.lineTo(px + 2.2, y - r - 4.8); ctx.lineTo(px, y - r - 2.6); ctx.lineTo(px - 2.2, y - r - 4.8); ctx.closePath(); ctx.fill();
      }
    }
    if (self.layers.supply) {
      ctx.fillStyle = 'rgba(4,10,18,0.62)';
      ctx.fillRect(x - 7, y + r + 5.2, 14, 1.7);
      ctx.fillStyle = u.supply > 50 ? '#67b8ff' : u.supply > 25 ? '#ffd166' : '#ff6b6b';
      ctx.fillRect(x - 7, y + r + 5.2, 14 * Math.max(0, Math.min(1, u.supply / 100)), 1.7);
    }
    if (u.mission) {
      const mc = u.mission === 'blockade' ? '#ff7a62' : u.mission === 'bombing' ? '#ffb054' : u.mission === 'superiority' ? '#7fe4ff'
        : u.mission === 'amphibious' ? '#ffd166' : u.mission === 'sead' ? '#7cecda' : u.mission === 'strategic' ? '#ff6a58' : '#6fe3c2';
      ctx.strokeStyle = mc;
      ctx.lineWidth = 1.4;
      const mr = r + 4.2 + (self.reducedMotion ? 0 : 0.4 * Math.sin(tSec * 4 + u.id));
      ctx.beginPath();
      ctx.moveTo(x - mr, y - mr + 4); ctx.lineTo(x - mr, y - mr); ctx.lineTo(x - mr + 4, y - mr);
      ctx.moveTo(x + mr - 4, y - mr); ctx.lineTo(x + mr, y - mr); ctx.lineTo(x + mr, y - mr + 4);
      ctx.moveTo(x + mr, y + mr - 4); ctx.lineTo(x + mr, y + mr); ctx.lineTo(x + mr - 4, y + mr);
      ctx.moveTo(x - mr + 4, y + mr); ctx.lineTo(x - mr, y + mr); ctx.lineTo(x - mr, y + mr - 4);
      ctx.stroke();
      if (u.mission === 'blockade') {
        ctx.beginPath(); ctx.moveTo(x - 3, y + r + 8); ctx.lineTo(x + 3, y + r + 8); ctx.moveTo(x, y + r + 5); ctx.lineTo(x, y + r + 11); ctx.stroke();
      }
    }
    if ((u.state === 'moving' || u.state === 'attacking' || u.state === 'retreating') && u.route && u.route.length >= 2) {
      const nextIdx = Math.min(u.route.length - 1, u.route_idx + 1);
      const [tx, ty] = self.provincePos(u.route[nextIdx]);
      ctx.strokeStyle = u.state === 'attacking' ? 'rgba(255,150,110,0.68)' : 'rgba(255,224,145,0.58)';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }
  self.drawStrikes(ctx, now, v);
  if (self.pendingOrder) self.renderPending(ctx, now);
}

export function drawPendingOrders(self: any, ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
  if (!v.pending_orders || !v.pending_orders.length) return;
  const w = self.world;
  if (!w || !w.meta.provinces.length) return;
  const tSec = now / 1000;
  ctx.save();
  for (const po of v.pending_orders) {
    const target = po.order?.target;
    if (target === null || target === undefined) continue;
    const prov = w.meta.provinces[target];
    if (!prov) continue;
    const [x, y] = self.toScreen(prov.lon, prov.lat);
    if (!self.pointNearView(x, y)) continue;
    const pulse = self.reducedMotion ? 1 : 1 + 0.08 * Math.sin(tSec * 4 + po.id);
    const sz = 6.8 * pulse;
    ctx.strokeStyle = 'rgba(255,214,120,0.88)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([3, 3]);
    ctx.lineDashOffset = self.reducedMotion ? 0 : -((tSec * 12) % 6);
    ctx.beginPath(); ctx.moveTo(x, y - sz); ctx.lineTo(x + sz, y); ctx.lineTo(x, y + sz); ctx.lineTo(x - sz, y); ctx.closePath(); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,220,140,0.92)';
    ctx.beginPath(); ctx.moveTo(x, y - 2.6); ctx.lineTo(x, y + 0.4); ctx.lineTo(x + 2.2, y + 1.4); ctx.strokeStyle = 'rgba(255,220,140,0.92)'; ctx.lineWidth = 1.2; ctx.stroke();
  }
  ctx.restore();
}

export function drawCoalitions(self: any, ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
  if (!v.coalitions || !v.coalitions.length || self.ppd < 4.5) return;
  const w = self.world;
  if (!w || !w.meta.countries.length) return;
  const tSec = now / 1000;
  ctx.save();
  for (const co of v.coalitions) {
    if (!co.active) continue;
    const cap = w.meta.countries[co.hegemon]?.capital;
    if (cap === null || cap === undefined || cap >= w.meta.provinces.length) continue;
    const [x, y] = self.provincePos(cap);
    if (!self.pointNearView(x, y)) continue;
    const pulse = self.reducedMotion ? 1 : 1 + 0.1 * Math.sin(tSec * 4 + co.hegemon);
    const sz = 7.5 * pulse;
    ctx.strokeStyle = 'rgba(255,96,78,0.88)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(x, y - sz * 1.4); ctx.lineTo(x + sz * 1.3, y + sz); ctx.lineTo(x - sz * 1.3, y + sz); ctx.closePath(); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,96,78,0.85)';
    ctx.beginPath(); ctx.moveTo(x, y - 7); ctx.lineTo(x + 5, y + 2.5); ctx.lineTo(x - 5, y + 2.5); ctx.closePath(); ctx.fill();
    if (self.ppd >= 4.5) {
      ctx.font = '700 9px Vazirmatn, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255,196,168,0.92)';
      ctx.fillText(self.lang === 'fa' ? 'ائتلاف' : 'Coalition', x, y - 14);
    }
  }
  ctx.restore();
}

export function drawAirDefenseRanges(self: any, _ctx: CanvasRenderingContext2D, _now: number, _v: PlayerView) {
  // Permanent range circles were removed from the map on purpose. Range/reach is conveyed
  // through the selected unit's corner reticle and the mission panel, never with extra rings.
  return;
}

export function drawStraitBlockades(self: any, ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
  const w = self.world;
  if (!w || !v.straits || !v.straits.length) return;
  const tSec = now / 1000;
  ctx.save();
  for (const st of v.straits) {
    const blocked = st.blocked_by !== null && st.blocked_by !== undefined;
    if (!blocked && !st.closed) continue;
    const [x, y] = self.toScreen(st.lon, st.lat);
    if (!self.pointNearView(x, y)) continue;
    const pulse = self.reducedMotion ? 1 : 1 + 0.08 * Math.sin(tSec * 4 + st.lon);
    const sz = 7 * pulse;
    ctx.strokeStyle = st.closed && !blocked ? 'rgba(255,168,72,0.9)' : 'rgba(255,96,78,0.88)';
    ctx.lineWidth = 1.7;
    ctx.setLineDash([3, 3]);
    ctx.lineDashOffset = self.reducedMotion ? 0 : -((tSec * 16) % 6);
    ctx.beginPath(); ctx.moveTo(x, y - sz); ctx.lineTo(x + sz, y); ctx.lineTo(x, y + sz); ctx.lineTo(x - sz, y); ctx.closePath(); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(255,170,140,0.9)';
    ctx.beginPath(); ctx.moveTo(x - 3.4, y - 3.4); ctx.lineTo(x + 3.4, y + 3.4); ctx.moveTo(x + 3.4, y - 3.4); ctx.lineTo(x - 3.4, y + 3.4); ctx.stroke();
  }
  ctx.restore();
}

export function drawStrikes(self: any, ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
  if (!v.strikes || !v.strikes.length) return;
  ctx.save();
  for (const s of v.strikes) {
    const age = Math.max(0, v.tick - s.tick);
    if (age > 10) continue;
    const [x, y] = self.provincePos(s.pid);
    if (!self.pointNearView(x, y)) continue;
    const k = Math.min(1, age / 10);
    const alpha = 0.85 * (1 - k);
    const rgb = s.kind === 'nuclear' ? '255,236,150' : s.intercepted ? '255,214,120' : s.kind === 'missile' ? '255,104,72'
      : s.kind === 'naval' ? '102,190,255' : s.kind === 'sabotage' ? '198,132,255'
      : s.kind === 'sead' ? '124,236,220' : s.kind === 'strategic' ? '255,96,72' : '255,164,84';
    const r = s.kind === 'nuclear' ? 20 + 64 * k : s.kind === 'strategic' ? 9 + 34 * k : 5 + 22 * k;
    ctx.strokeStyle = `rgba(${rgb},${alpha})`;
    ctx.lineWidth = 2.0 * (1 - k * 0.5);
    // Angular strike burst (short rays + diamond flash), no expanding circles.
    ctx.beginPath();
    for (let a = 0; a < 8; a++) {
      const ang = (a * Math.PI) / 4 + k * 1.5;
      ctx.moveTo(x + Math.cos(ang) * r * 0.35, y + Math.sin(ang) * r * 0.35);
      ctx.lineTo(x + Math.cos(ang) * r, y + Math.sin(ang) * r);
    }
    ctx.stroke();
    const ds = 2.5 + 4 * (1 - k);
    ctx.fillStyle = `rgba(${rgb},${alpha * 0.7})`;
    ctx.beginPath(); ctx.moveTo(x, y - ds); ctx.lineTo(x + ds, y); ctx.lineTo(x, y + ds); ctx.lineTo(x - ds, y); ctx.closePath(); ctx.fill();
    if (s.intercepted || k < 0.35) {
      ctx.strokeStyle = `rgba(${rgb},${alpha})`;
      ctx.lineWidth = 1.5;
      const d = 4 + 7 * k;
      ctx.beginPath();
      ctx.moveTo(x - d, y - d); ctx.lineTo(x + d, y + d);
      ctx.moveTo(x + d, y - d); ctx.lineTo(x - d, y + d);
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function drawFrontlines(self: any, ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
  const w = self.world;
  if (!w || !v.frontlines || !v.frontlines.length || w.loaded.detail !== true) return;
  const tSec = now / 1000;
  const own = v.your_country;
  const allied = (cid: number) => own !== null && (cid === own || v.alliances.some(([a, b]) => (a === own && b === cid) || (b === own && a === cid)));
  const ppd = self.ppd;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const f of v.frontlines) {
    if (!f.edges || !f.edges.length) continue;
    const pushYours = f.pushing !== null && allied(f.pushing);
    const pushEnemy = f.pushing !== null && !allied(f.pushing);
    const pressure = Math.min(1, Math.abs(f.pressure || 0));
    const pulse = self.reducedMotion ? 1 : 1 + 0.18 * Math.sin(tSec * 3.4 + f.a);
    const baseCol = pushYours ? '255,204,104' : pushEnemy ? '255,92,80' : '255,158,92';
    // Wide soft glow (cheap: no canvas shadow) + bright living core.
    ctx.beginPath();
    for (const [pa, pb] of f.edges) {
      const a = w.meta.provinces[pa], b = w.meta.provinces[pb];
      if (!a || !b) continue;
      const [x1, y1] = self.toScreen(a.lon, a.lat);
      const [x2, y2] = self.toScreen(b.lon, b.lat);
      if (!self.pointNearView(x1, y1) && !self.pointNearView(x2, y2)) continue;
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    }
    ctx.strokeStyle = `rgba(${baseCol},${0.16 + pressure * 0.20})`;
    ctx.lineWidth = (ppd < 5 ? 5 : 8) * pulse;
    ctx.stroke();
    ctx.strokeStyle = `rgba(${baseCol},${0.78 + pressure * 0.18})`;
    ctx.lineWidth = ppd < 5 ? 1.5 : 2.2;
    ctx.setLineDash(ppd >= 7 ? [7, 4] : []);
    ctx.lineDashOffset = self.reducedMotion ? 0 : -((tSec * (10 + pressure * 18)) % 11);
    ctx.stroke();
    ctx.setLineDash([]);
    // Direction chevrons where pressure builds; zoomed in draws per border edge.
    if (f.pushing !== null && ppd >= 5.5) {
      const dirSign = f.pushing === f.a ? 1 : -1;
      for (const [pa, pb] of f.edges) {
        const a = w.meta.provinces[pa], b = w.meta.provinces[pb];
        if (!a || !b) continue;
        const [x1, y1] = self.toScreen(a.lon, a.lat);
        const [x2, y2] = self.toScreen(b.lon, b.lat);
        if (!self.pointNearView(x1, y1) && !self.pointNearView(x2, y2)) continue;
        const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
        const ang = Math.atan2(y2 - y1, x2 - x1) + (dirSign > 0 ? 0 : Math.PI);
        const sz = 4.6 + pressure * 2.2;
        ctx.fillStyle = `rgba(${baseCol},0.92)`;
        ctx.beginPath();
        ctx.moveTo(mx + Math.cos(ang) * sz, my + Math.sin(ang) * sz);
        ctx.lineTo(mx + Math.cos(ang + 2.5) * sz, my + Math.sin(ang + 2.5) * sz);
        ctx.lineTo(mx + Math.cos(ang - 2.5) * sz, my + Math.sin(ang - 2.5) * sz);
        ctx.closePath();
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

export function drawPockets(self: any, ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
  const w = self.world;
  if (!w || !w.loaded.detail || !v.pockets || !v.pockets.length || self.ppd < 4.5) return;
  const tSec = now / 1000;
  ctx.save();
  for (const p of v.pockets) {
    if (!p.pids || !p.pids.length) continue;
    let sx = 0, sy = 0, cnt = 0;
    for (const pid of p.pids) {
      const prov = w.meta.provinces[pid];
      if (!prov) continue;
      if (w.lod1[pid]) {
        const b = w.provinceBBox;
        if (!self.inViewBBox(b[pid * 4], b[pid * 4 + 1], b[pid * 4 + 2], b[pid * 4 + 3])) continue;
        self.traceProvince(ctx, pid);
        ctx.fillStyle = 'rgba(255,84,64,0.10)';
        ctx.fill();
      }
      const [x, y] = self.provincePos(pid);
      sx += x; sy += y; cnt++;
    }
    if (!cnt) continue;
    sx /= cnt; sy /= cnt;
    if (!self.pointNearView(sx, sy)) continue;
    const frac = Math.max(0, Math.min(1, (p.ring ?? 0) / 100));
    const radius = 12 + 38 * frac;
    const pulse = self.reducedMotion ? 1 : 1 + 0.05 * Math.sin(tSec * 3.2 + p.id);
    const rr = radius * pulse;
    const c = rr * 0.72;
    ctx.strokeStyle = `rgba(255,104,82,${0.6 + 0.25 * (1 - frac)})`;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([5, 4]);
    ctx.lineDashOffset = self.reducedMotion ? 0 : -((tSec * 12) % 9);
    ctx.beginPath();
    ctx.moveTo(sx - c, sy - c + 6); ctx.lineTo(sx - c, sy - c); ctx.lineTo(sx - c + 6, sy - c);
    ctx.moveTo(sx + c - 6, sy - c); ctx.lineTo(sx + c, sy - c); ctx.lineTo(sx + c, sy - c + 6);
    ctx.moveTo(sx + c, sy + c - 6); ctx.lineTo(sx + c, sy + c); ctx.lineTo(sx + c - 6, sy + c);
    ctx.moveTo(sx - c + 6, sy + c); ctx.lineTo(sx - c, sy + c); ctx.lineTo(sx - c, sy + c - 6);
    ctx.stroke();
    ctx.setLineDash([]);
    const ds = Math.max(5, rr * 0.32);
    ctx.strokeStyle = 'rgba(255,206,112,0.82)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(sx, sy - ds); ctx.lineTo(sx + ds, sy); ctx.lineTo(sx, sy + ds); ctx.lineTo(sx - ds, sy); ctx.closePath(); ctx.stroke();
    if (self.ppd >= 4.5) {
      ctx.font = '700 9px Vazirmatn, system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffe0b8';
      ctx.fillText(`${Math.round(p.ring)}%`, sx, sy);
    }
  }
  ctx.restore();
}

