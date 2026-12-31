import type { WorldData, Lang, PlayerView, Battle, ProvinceState, UnitView, LineFeature } from '../types';
import { hexToRgba } from './geometry';

export function planColor(self: any, kind: string) {
  switch (kind) {
    case 'offensive': return '#ff9a52';
    case 'encircle': return '#ff6ad5';
    case 'fallback': return '#52e0c0';
    case 'hold': return '#ffd166';
    case 'invasion': return '#56c8ff';
    case 'air_zone': return '#9ea8ff';
    default: return '#ffb054';
  }
}

export function truncatePolyline(self: any, pts: [number, number][], frac: number) {
  if (pts.length < 2 || frac <= 0) return [];
  if (frac >= 1) return pts;
  const lens: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    lens.push(d); total += d;
  }
  const target = total * frac;
  let acc = 0;
  const out: [number, number][] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const d = lens[i - 1];
    if (acc + d >= target) {
      const t = d > 0 ? (target - acc) / d : 0;
      out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]);
      return out;
    }
    acc += d;
    out.push(pts[i]);
  }
  return out;
}

export function drawPlans(self: any, ctx: CanvasRenderingContext2D, now: number, v: PlayerView, tSec: number) {
  const w = self.world;
  if (!w || !v.plans || !v.plans.length) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const p of v.plans) {
    if (p.state === 'cancelled') continue;
    let raw: [number, number][] = [];
    if (p.points && p.points.length >= 2) {
      raw = p.points.map(([lon, lat]) => self.toScreen(lon, lat));
    } else if (p.targets && p.targets.length) {
      const n = w.meta.provinces[p.targets[0]];
      if (n) raw = [self.toScreen(n.lon, n.lat)];
    }
    if (!raw.length) continue;
    const col = self.planColor(p.kind);
    const colRgb = col === '#ff9a52' ? '255,154,82'
      : col === '#ff6ad5' ? '255,106,213'
      : col === '#52e0c0' ? '82,224,192'
      : col === '#ffd166' ? '255,209,102'
      : col === '#56c8ff' ? '86,200,255' : '158,168,255';
    const stateAlpha = p.state === 'executing' ? 1 : p.state === 'paused' ? 0.55 : p.state === 'done' ? 0.32 : 0.78;
    if (p.kind === 'air_zone') {
      const last = raw[raw.length - 1];
      const r = (self.ppd >= 6 ? 28 : 18) + (p.planning / 100) * 8;
      ctx.fillStyle = `rgba(${colRgb},${0.10 * stateAlpha})`;
      ctx.strokeStyle = `rgba(${colRgb},${0.62 * stateAlpha})`;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 5]);
      ctx.lineDashOffset = self.reducedMotion ? 0 : -((tSec * 10) % 10);
      ctx.beginPath();
      ctx.moveTo(last[0] - r, last[1]); ctx.lineTo(last[0], last[1] - r * 0.72);
      ctx.lineTo(last[0] + r, last[1]); ctx.lineTo(last[0], last[1] + r * 0.72);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.setLineDash([]);
      continue;
    }
    if (raw.length < 2) {
      const [x, y] = raw[0];
      if (!self.pointNearView(x, y)) continue;
      ctx.strokeStyle = `rgba(${colRgb},${0.9 * stateAlpha})`;
      ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(x, y - 6); ctx.lineTo(x + 6, y); ctx.lineTo(x, y + 6); ctx.lineTo(x - 6, y); ctx.closePath(); ctx.stroke();
      continue;
    }
    if (!self.pointNearView(raw[0][0], raw[0][1]) && !self.pointNearView(raw[raw.length - 1][0], raw[raw.length - 1][1])) continue;
    // Glow track.
    ctx.beginPath();
    ctx.moveTo(raw[0][0], raw[0][1]);
    for (let i = 1; i < raw.length; i++) ctx.lineTo(raw[i][0], raw[i][1]);
    ctx.strokeStyle = `rgba(${colRgb},${0.18 * stateAlpha})`;
    ctx.lineWidth = 8;
    if (p.kind === 'fallback' || p.kind === 'hold') ctx.setLineDash(p.kind === 'fallback' ? [8, 6] : [3, 5]);
    else ctx.setLineDash([]);
    ctx.stroke();
    // Planning/execution fill grows along the arrow.
    const fillFrac = Math.max(0, Math.min(1, (p.state === 'planning' ? p.planning : Math.max(p.planning * 0.65, p.progress)) / 100));
    const filled = self.truncatePolyline(raw, fillFrac);
    if (filled.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(filled[0][0], filled[0][1]);
      for (let i = 1; i < filled.length; i++) ctx.lineTo(filled[i][0], filled[i][1]);
      ctx.strokeStyle = `rgba(${colRgb},${0.92 * stateAlpha})`;
      ctx.lineWidth = p.kind === 'fallback' || p.kind === 'hold' ? 2.2 : 3.2;
      ctx.setLineDash(p.kind === 'fallback' ? [8, 6] : p.kind === 'hold' ? [3, 5] : p.state === 'executing' && !self.reducedMotion ? [9, 5] : []);
      ctx.lineDashOffset = self.reducedMotion ? 0 : (p.state === 'executing' ? -((tSec * 22) % 14) : 0);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Arrowhead at target end.
    const a = raw[raw.length - 2], b = raw[raw.length - 1];
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const hs = p.kind === 'fallback' || p.kind === 'hold' ? 7 : 11;
    ctx.fillStyle = `rgba(${colRgb},${0.95 * stateAlpha})`;
    ctx.beginPath();
    ctx.moveTo(b[0] + Math.cos(ang) * hs * 0.25, b[1] + Math.sin(ang) * hs * 0.25);
    ctx.lineTo(b[0] - Math.cos(ang - 0.48) * hs, b[1] - Math.sin(ang - 0.48) * hs);
    ctx.lineTo(b[0] - Math.cos(ang + 0.48) * hs, b[1] - Math.sin(ang + 0.48) * hs);
    ctx.closePath();
    ctx.fill();
    // Small kind badge at start (shape, not text) + planning ring.
    const [sx, sy] = raw[0];
    const ringR = (p.kind === 'fallback' || p.kind === 'hold' ? 5.5 : 7) + Math.max(0, p.planning / 100) * 1.8;
    ctx.fillStyle = 'rgba(6,15,26,0.80)';
    ctx.beginPath(); ctx.moveTo(sx, sy - ringR); ctx.lineTo(sx + ringR, sy); ctx.lineTo(sx, sy + ringR); ctx.lineTo(sx - ringR, sy); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = `rgba(${colRgb},${0.95 * stateAlpha})`;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    if (p.kind === 'encircle') {
      const pulse = self.reducedMotion ? 1 : 1 + 0.09 * Math.sin(tSec * 4 + p.id);
      const d = 8 * pulse;
      ctx.strokeStyle = `rgba(${colRgb},0.55)`;
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(b[0] - d, b[1] - d); ctx.lineTo(b[0] + d, b[1] - d); ctx.lineTo(b[0] + d, b[1] + d); ctx.lineTo(b[0] - d, b[1] + d); ctx.closePath(); ctx.stroke();
    }
  }
  ctx.restore();
}

export function drawDraftPlan(self: any, ctx: CanvasRenderingContext2D, now: number, tSec: number) {
  const d = self.draftPlan;
  if (!d || d.from === null || !self.world) return;
  const w = self.world;
  const p = w.meta.provinces[d.from];
  if (!p) return;
  const [x, y] = self.toScreen(p.lon, p.lat);
  const col = self.planColor(d.kind);
  const pulse = self.reducedMotion ? 1 : 1 + 0.1 * Math.sin(tSec * 5);
  ctx.save();
  ctx.strokeStyle = col;
  ctx.lineWidth = 1.8;
  const ds = 7.5 * pulse;
  ctx.beginPath(); ctx.moveTo(x, y - ds); ctx.lineTo(x + ds, y); ctx.lineTo(x, y + ds); ctx.lineTo(x - ds, y); ctx.closePath(); ctx.stroke();
  if (d.to !== null && w.meta.provinces[d.to]) {
    const q = w.meta.provinces[d.to];
    const [x2, y2] = self.toScreen(q.lon, q.lat);
    ctx.setLineDash([6, 5]);
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

export function renderPending(self: any, ctx: CanvasRenderingContext2D, now: number) {
  const w = self.world;
  if (!w || !self.pendingOrder) return;
  const p = self.pendingOrder;
  const a = w.meta.provinces[p.from], b = w.meta.provinces[p.to];
  if (!a || !b) return;
  const tSec = now / 1000;
  const [x1, y1] = self.toScreen(a.lon, a.lat);
  const [x2, y2] = self.toScreen(b.lon, b.lat);
  const isAttack = p.kind === 'attack';
  ctx.save();
  ctx.strokeStyle = isAttack ? 'rgba(255,112,92,0.96)' : 'rgba(255,222,126,0.96)';
  ctx.fillStyle = ctx.strokeStyle;
  ctx.lineWidth = 3;
  ctx.setLineDash([8, 6]);
  ctx.lineDashOffset = -((tSec * 28) % 14);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  const mx = (x1 + x2) / 2 + (y2 - y1) * 0.16;
  const my = (y1 + y2) / 2 - (x2 - x1) * 0.16;
  ctx.quadraticCurveTo(mx, my, x2, y2);
  ctx.stroke();
  ctx.setLineDash([]);
  const ang = Math.atan2(y2 - my, x2 - mx);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - Math.cos(ang - 0.42) * 14, y2 - Math.sin(ang - 0.42) * 14);
  ctx.lineTo(x2 - Math.cos(ang + 0.42) * 14, y2 - Math.sin(ang + 0.42) * 14);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
