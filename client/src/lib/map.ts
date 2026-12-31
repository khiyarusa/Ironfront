import type { WorldData, Lang, PlayerView, Battle, ProvinceState, UnitView } from './types';
import { countryName } from './i18n';

export interface Layers {
  ownership: boolean;
  provinces: boolean;
  roads: boolean;
  seas: boolean;
  points: boolean;
  terrain: boolean;
  live: boolean;
  supply: boolean;
  fog: boolean;
}

export const defaultLayers: Layers = {
  ownership: true, provinces: true, roads: true, seas: true, points: true, terrain: true, live: true,
  supply: true, fog: true,
};

export interface MapCallbacks {
  onTap?: (pid: number | null, lon: number, lat: number) => void;
  onCamera?: () => void;
}

const TERRAIN_COLORS: Record<string, string> = {
  mountain: 'rgba(170,132,94,0.30)',
  plateau: 'rgba(186,152,98,0.24)',
  desert: 'rgba(232,196,112,0.30)',
  jungle: 'rgba(44,138,76,0.30)',
  forest: 'rgba(40,112,62,0.24)',
  plains: 'rgba(126,168,86,0.10)',
  tundra: 'rgba(196,216,228,0.26)',
  marsh: 'rgba(64,146,146,0.26)',
  basin: 'rgba(178,164,94,0.20)',
  delta: 'rgba(70,156,108,0.24)',
};

function hexToRgba(hex: string, alpha: number): string {
  if (!hex || hex[0] !== '#' || hex.length < 7) return `rgba(120,150,180,${alpha})`;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function shadeHex(hex: string, f: number): string {
  if (!hex || hex[0] !== '#' || hex.length < 7) return hex;
  const r = Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(1, 3), 16) * f)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(3, 5), 16) * f)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(5, 7), 16) * f)));
  return `rgb(${r},${g},${b})`;
}

function pointInFlatPoly(lon: number, lat: number, flat: number[]): boolean {
  let inside = false;
  const n = flat.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = flat[i], yi = flat[i + 1];
    const xj = flat[j], yj = flat[j + 1];
    if (((yi > lat) !== (yj > lat)) && (lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInRings(lon: number, lat: number, rings: number[][]): boolean {
  let inside = false;
  for (const ring of rings) {
    if (pointInFlatPoly(lon, lat, ring)) inside = !inside;
  }
  return inside;
}

interface LabelCandidate {
  lon: number; lat: number; text: string; kind: 'country' | 'city' | 'capital' | 'province' | 'sea' | 'strait';
  owned?: boolean; color?: string; size?: number;
}

export class MapRenderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  staticCanvas: HTMLCanvasElement;
  staticCtx: CanvasRenderingContext2D;
  world: WorldData | null = null;
  view: PlayerView | null = null;
  lang: Lang = 'fa';
  layers: Layers = { ...defaultLayers };
  showLabels = true;
  reducedMotion = false;
  colorBlindMode = false;

  centerLon = 10;
  centerLat = 20;
  ppd = 4;
  minPpd = 1;
  maxPpd = 130;
  width = 800;
  height = 600;
  dpr = 1;
  screenCssW = 800;
  screenCssH = 600;

  selectedPid: number | null = null;
  hoverPid: number | null = null;
  selectedUnitId: number | null = null;
  pendingOrder: { from: number; to: number; kind: 'move' | 'attack' } | null = null;
  draftPlan: { kind: string; from: number | null; to: number | null } | null = null;

  private staticDirty = true;
  private raf = 0;
  private lastFrame = 0;
  private lastInteraction = 0;
  private interacting = false;
  private settleTimer: any = null;
  private hasRendered = false;
  private lastRender = { centerLon: 10, centerLat: 20, ppd: 4, width: 800, height: 600 };
  private labelWidthCache = new Map<string, number>();
  private colorHex: string[] = [];
  private colorFill: string[] = [];
  private colorLow: string[] = [];
  private colorLine: string[] = [];
  private lastProvSig = '';
  private lastCountrySig = '';
  private pulses = new Map<number, number>();
  lastLabelStats = { total: 0, owned: 0, unclaimed: 0, ppd: 0 };
  private pointers = new Map<number, { x: number; y: number }>();
  private dragMoved = 0;
  private lastTap = { t: 0, x: 0, y: 0 };
  private pinchStart: { dist: number; cx: number; cy: number; ppd: number } | null = null;
  private panLast: { x: number; y: number } | null = null;
  private lastMove = { x: 0, y: 0, t: 0 };
  private inertia = { vx: 0, vy: 0, active: false };
  private anim: { t0: number; dur: number; lon: number; lat: number; ppd: number; fLon: number; fLat: number; fPpd: number } | null = null;
  private boundHandlers: Array<[string, EventListenerOrEventListenerObject]> = [];
  private ro: ResizeObserver | null = null;
  callbacks: MapCallbacks;

  constructor(canvas: HTMLCanvasElement, callbacks: MapCallbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.staticCanvas = document.createElement('canvas');
    this.staticCtx = this.staticCanvas.getContext('2d', { alpha: false })!;
    this.callbacks = callbacks;
    try { this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { this.reducedMotion = false; }
    this.resize();
    this.attachEvents();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas.parentElement || canvas);
  }

  setWorld(world: WorldData) {
    this.world = world;
    this.lastProvSig = '';
    this.lastCountrySig = '';
    this.buildColors();
    this.dirtyStatic();
  }

  refreshWorldData() {
    if (!this.world) return;
    this.buildColors();
    this.dirtyStatic();
  }

  private buildColors() {
    const w = this.world;
    if (!w) return;
    const n = w.meta.countries.length;
    this.colorHex = new Array(n);
    this.colorFill = new Array(n);
    this.colorLow = new Array(n);
    this.colorLine = new Array(n);
    const CB = ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9', '#D55E00', '#F0E442', '#8C8C8C'];
    for (let i = 0; i < n; i++) {
      const c = this.colorBlindMode ? CB[i % CB.length] : (w.meta.countries[i].color || '#3f7fbf');
      this.colorHex[i] = c;
      this.colorFill[i] = hexToRgba(c, 0.82);
      this.colorLow[i] = hexToRgba(c, 0.30);
      this.colorLine[i] = shadeHex(c, 0.62);
    }
  }

  setLang(lang: Lang) { if (this.lang !== lang) { this.lang = lang; this.dirtyStatic(); } }
  setLayers(layers: Layers) { this.layers = layers; this.dirtyStatic(); }
  setShowLabels(v: boolean) { this.showLabels = v; this.dirtyStatic(); }
  setColorBlind(v: boolean) { if (this.colorBlindMode !== v) { this.colorBlindMode = v; this.buildColors(); this.dirtyStatic(); } }
  setReducedMotion(v: boolean) { this.reducedMotion = v; }
  setSelection(pid: number | null, unitId: number | null, pending: { from: number; to: number; kind: 'move' | 'attack' } | null) {
    if (this.selectedPid !== pid || this.selectedUnitId !== unitId || JSON.stringify(this.pendingOrder) !== JSON.stringify(pending)) {
      this.selectedPid = pid;
      this.selectedUnitId = unitId;
      this.pendingOrder = pending;
      this.dirtyStatic();
    }
  }
  setHover(pid: number | null) { if (this.hoverPid !== pid) { this.hoverPid = pid; this.dirtyStatic(); } }
  setDraftPlan(d: { kind: string; from: number | null; to: number | null } | null) { this.draftPlan = d; }

  setView(view: PlayerView | null) {
    const w = this.world;
    if (!w) { this.view = view; return; }
    let changed = !this.view !== !view || (this.view && this.view.your_country !== view?.your_country);
    if (view && view.provinces.length === w.meta.provinces.length) {
      let h = 2166136261 >>> 0;
      for (let i = 0; i < view.provinces.length; i++) {
        const p = view.provinces[i];
        h ^= (p.controller * 65537 + p.owner + i) | 0;
        h = Math.imul(h, 16777619) >>> 0;
      }
      const sig = String(h);
      if (sig !== this.lastProvSig) { this.lastProvSig = sig; changed = true; }
    } else if (!view) {
      if (this.lastProvSig !== '') changed = true;
      this.lastProvSig = '';
    }
    if (view && view.countries.length === w.meta.countries.length) {
      let hc = 2166136261 >>> 0;
      for (let i = 0; i < view.countries.length; i++) {
        const c = view.countries[i];
        if (!c.is_ai && c.username) { hc ^= (i + 1) * 7919; hc = Math.imul(hc, 16777619) >>> 0; }
      }
      const cs = String(hc);
      if (cs !== this.lastCountrySig) { this.lastCountrySig = cs; changed = true; }
    } else if (!view) {
      if (this.lastCountrySig !== '') changed = true;
      this.lastCountrySig = '';
    }
    if (view && this.view && view.events.length) {
      const prevMax = this.view.events.length ? this.view.events[this.view.events.length - 1].id : 0;
      for (let i = view.events.length - 1; i >= 0; i--) {
        const ev = view.events[i];
        if (ev.id <= prevMax) break;
        if (ev.kind === 'province_captured' && ev.pid !== null && ev.pid !== undefined) {
          this.pulses.set(ev.pid, performance.now());
        }
      }
    }
    this.view = view;
    if (changed) this.dirtyStatic();
  }

  pulseProvince(pid: number) {
    this.pulses.set(pid, performance.now());
  }

  getLabelStats() {
    return { ...this.lastLabelStats };
  }

  dirtyStatic() {
    this.staticDirty = true;
    if (!this.anim) {
      this.lastInteraction = 0;
      this.interacting = false;
      if (this.settleTimer) { clearTimeout(this.settleTimer); this.settleTimer = null; }
    }
  }

  private markCamera() {
    this.staticDirty = true;
    this.lastInteraction = performance.now();
    this.interacting = true;
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => {
      this.interacting = false;
      this.lastInteraction = 0;
      this.staticDirty = true;
      this.settleTimer = null;
    }, 150);
  }

  resize() {
    const parent = this.canvas.parentElement;
    const w = Math.max(1, parent ? parent.clientWidth : window.innerWidth);
    const h = Math.max(1, parent ? parent.clientHeight : window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, w < 720 ? 1.25 : 1.5);
    const first = this.width === 800 && this.height === 600;
    this.width = w; this.height = h; this.dpr = dpr;
    this.screenCssW = w; this.screenCssH = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.staticCanvas.width = this.canvas.width;
    this.staticCanvas.height = this.canvas.height;
    const fit = Math.min(w / 360, h / 168);
    this.minPpd = fit * 0.78;
    if (first || this.ppd < this.minPpd || !Number.isFinite(this.ppd)) {
      this.ppd = Math.max(this.minPpd, fit * 0.94);
      this.centerLon = 8;
      this.centerLat = 18;
    }
    this.maxPpd = Math.max(96, fit * 95);
    this.dirtyStatic();
  }

  fitWorld(animated = true) {
    const target = Math.max(this.minPpd, Math.min(this.width / 360, this.height / 168) * 0.94);
    if (animated && !this.reducedMotion) {
      this.flyTo(8, 18, target, 520);
    } else {
      this.centerLon = 8;
      this.centerLat = 18;
      this.ppd = target;
      this.dirtyStatic();
    }
  }

  flyTo(lon: number, lat: number, targetPpd?: number, duration = 520) {
    const ppd = targetPpd ? Math.max(this.minPpd, Math.min(this.maxPpd, targetPpd)) : this.ppd;
    if (this.reducedMotion || duration <= 0) {
      this.centerLon = lon;
      this.centerLat = lat;
      this.ppd = ppd;
      this.clampCamera();
      this.dirtyStatic();
      return;
    }
    this.anim = {
      t0: performance.now(), dur: duration,
      fLon: this.centerLon, fLat: this.centerLat, fPpd: this.ppd,
      lon, lat, ppd,
    };
    this.interacting = true;
    this.staticDirty = true;
    if (this.settleTimer) { clearTimeout(this.settleTimer); this.settleTimer = null; }
  }

  zoomBy(factor: number, anchorX = this.width / 2, anchorY = this.height / 2) {
    this.anim = null;
    this.inertia.active = false;
    const before = this.screenToLonLat(anchorX, anchorY);
    const next = Math.max(this.minPpd, Math.min(this.maxPpd, this.ppd * factor));
    if (next === this.ppd) return;
    this.ppd = next;
    const after = this.screenToLonLat(anchorX, anchorY);
    this.centerLon += before.lon - after.lon;
    this.centerLat += before.lat - after.lat;
    this.clampCamera();
    this.markCamera();
    this.callbacks.onCamera?.();
  }

  panBy(dx: number, dy: number) {
    this.centerLon -= dx / this.ppd;
    this.centerLat += dy / this.ppd;
    this.clampCamera();
    this.markCamera();
    this.callbacks.onCamera?.();
  }

  clampCamera() {
    this.centerLat = Math.max(-78, Math.min(78, this.centerLat));
    this.centerLon = Math.max(-180, Math.min(180, this.centerLon));
    this.ppd = Math.max(this.minPpd, Math.min(this.maxPpd, this.ppd));
  }

  toScreen(lon: number, lat: number): [number, number] {
    return [
      (lon - this.centerLon) * this.ppd + this.width / 2,
      (this.centerLat - lat) * this.ppd + this.height / 2,
    ];
  }

  screenToLonLat(x: number, y: number): { lon: number; lat: number } {
    return {
      lon: this.centerLon + (x - this.width / 2) / this.ppd,
      lat: this.centerLat - (y - this.height / 2) / this.ppd,
    };
  }

  // ---------- Input ----------
  private attachEvents() {
    const add = (name: string, fn: EventListenerOrEventListenerObject, opts?: AddEventListenerOptions) => {
      this.canvas.addEventListener(name, fn, opts);
      this.boundHandlers.push([name, fn]);
    };
    add('pointerdown', (ev) => this.onPointerDown(ev as PointerEvent));
    add('pointermove', (ev) => this.onPointerMove(ev as PointerEvent));
    add('pointerup', (ev) => this.onPointerUp(ev as PointerEvent));
    add('pointercancel', (ev) => this.onPointerUp(ev as PointerEvent));
    add('pointerleave', () => { if (!this.pointers.size) this.setHover(null); });
    add('wheel', (ev) => {
      const e = ev as WheelEvent;
      e.preventDefault();
      this.anim = null;
      const rect = this.canvas.getBoundingClientRect();
      const f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
      this.zoomBy(f, e.clientX - rect.left, e.clientY - rect.top);
    }, { passive: false });
    add('contextmenu', (ev) => ev.preventDefault());
  }

  private canvasPos(ev: PointerEvent | MouseEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  private onPointerDown(ev: PointerEvent) {
    const p = this.canvasPos(ev);
    this.anim = null;
    this.inertia.active = false;
    try { this.canvas.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
    this.pointers.set(ev.pointerId, p);
    this.dragMoved = 0;
    if (this.pointers.size === 1) {
      this.panLast = { ...p };
      this.lastMove = { x: p.x, y: p.y, t: performance.now() };
      this.pinchStart = null;
    } else if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinchStart = {
        dist: Math.hypot(a.x - b.x, a.y - b.y),
        cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2,
        ppd: this.ppd,
      };
      this.panLast = null;
    }
  }

  private onPointerMove(ev: PointerEvent) {
    const p = this.canvasPos(ev);
    if (this.pointers.has(ev.pointerId)) {
      this.pointers.set(ev.pointerId, p);
      if (this.pointers.size === 2 && this.pinchStart) {
        const [a, b] = [...this.pointers.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        if (this.pinchStart.dist > 4) {
          const target = this.pinchStart.ppd * (dist / this.pinchStart.dist);
          this.zoomBy(target / this.ppd, this.pinchStart.cx, this.pinchStart.cy);
          this.panBy(cx - this.pinchStart.cx, cy - this.pinchStart.cy);
          this.pinchStart.cx = cx; this.pinchStart.cy = cy;
          this.pinchStart.dist = dist;
          this.pinchStart.ppd = this.ppd;
        }
        this.dragMoved += 10;
      } else if (this.panLast) {
        const now = performance.now();
        const dx = p.x - this.panLast.x;
        const dy = p.y - this.panLast.y;
        const dt = Math.max(1, now - this.lastMove.t);
        this.dragMoved += Math.abs(dx) + Math.abs(dy);
        if (this.dragMoved > 4) {
          this.panBy(dx, dy);
          this.inertia.vx = dx / dt;
          this.inertia.vy = dy / dt;
        }
        this.panLast = { ...p };
        this.lastMove = { x: p.x, y: p.y, t: now };
      }
    } else if (ev.pointerType === 'mouse') {
      this.updateHover(p.x, p.y);
    }
  }

  private onPointerUp(ev: PointerEvent) {
    const p = this.canvasPos(ev);
    const had = this.pointers.delete(ev.pointerId);
    try { this.canvas.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
    if (this.pointers.size === 0) {
      const moved = this.dragMoved;
      const wasTap = had && moved <= 6;
      this.panLast = null;
      this.pinchStart = null;
      if (wasTap) {
        const now = performance.now();
        const isDouble = now - this.lastTap.t < 320 && Math.hypot(p.x - this.lastTap.x, p.y - this.lastTap.y) < 28;
        if (isDouble && ev.pointerType !== 'mouse') {
          this.zoomBy(1.9, p.x, p.y);
        } else {
          this.handleTap(p.x, p.y);
        }
        this.lastTap = { t: now, x: p.x, y: p.y };
      } else if (!this.reducedMotion && (Math.abs(this.inertia.vx) > 0.04 || Math.abs(this.inertia.vy) > 0.04)) {
        this.inertia.active = true;
      }
    } else if (this.pointers.size === 1) {
      const [rest] = [...this.pointers.values()];
      this.panLast = { ...rest };
      this.pinchStart = null;
    }
  }

  private handleTap(x: number, y: number) {
    const pid = this.hitTest(x, y);
    const { lon, lat } = this.screenToLonLat(x, y);
    this.callbacks.onTap?.(pid, lon, lat);
  }

  private updateHover(x: number, y: number) {
    const pid = this.hitTest(x, y);
    this.setHover(pid);
  }

  hitTest(x: number, y: number): number | null {
    const w = this.world;
    if (!w) return null;
    const { lon, lat } = this.screenToLonLat(x, y);
    const n = w.meta.provinces.length;
    if (w.loaded.detail && w.lod2.length === n) {
      let best: number | null = null;
      let bestArea = Infinity;
      for (let i = 0; i < n; i++) {
        const b = w.provinceBBox;
        if (lon < b[i * 4] || lon > b[i * 4 + 2] || lat < b[i * 4 + 1] || lat > b[i * 4 + 3]) continue;
        const rs = w.lod2[i] && w.lod2[i].length ? w.lod2[i] : w.lod1[i];
        if (rs && pointInRings(lon, lat, rs)) {
          const area = w.meta.provinces[i].area || 1;
          if (area < bestArea) { bestArea = area; best = i; }
        }
      }
      if (best !== null) return best;
      let nearest: number | null = null;
      let nd = this.ppd < 4 ? 32 : 22;
      for (let i = 0; i < n; i++) {
        const p = w.meta.provinces[i];
        const [sx, sy] = this.toScreen(p.lon, p.lat);
        const d = Math.hypot(sx - x, sy - y);
        if (d < nd) { nd = d; nearest = i; }
      }
      return nearest;
    }
    if (!w.lod0.length) return null;
    let cid: number | null = null;
    for (let i = 0; i < w.lod0.length && i < w.meta.countries.length; i++) {
      const b = w.countryBBox;
      if (lon < b[i * 4] || lon > b[i * 4 + 2] || lat < b[i * 4 + 1] || lat > b[i * 4 + 3]) continue;
      if (w.lod0[i] && pointInRings(lon, lat, w.lod0[i])) { cid = i; break; }
    }
    if (cid === null) return null;
    let best: number | null = null;
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
      if (w.meta.provinces[i].c !== cid) continue;
      const p = w.meta.provinces[i];
      const d = (p.lon - lon) ** 2 + (p.lat - lat) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  // ---------- Render loop ----------
  start() {
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      if (this.anim) {
        this.stepAnim(now);
      } else if (this.inertia.active) {
        const dt = Math.min(40, now - (this.lastInteraction || now));
        if (dt > 0) {
          this.panBy(this.inertia.vx * dt, this.inertia.vy * dt);
          this.inertia.vx *= 0.9;
          this.inertia.vy *= 0.9;
          if (Math.abs(this.inertia.vx) + Math.abs(this.inertia.vy) < 0.02) this.inertia.active = false;
        }
      }
      const interval = this.reducedMotion ? 500 : 16;
      if (now - this.lastFrame < interval) return;
      this.lastFrame = now;
      this.draw(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private stepAnim(now: number) {
    const a = this.anim;
    if (!a) return;
    const p = Math.max(0, Math.min(1, (now - a.t0) / a.dur));
    const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    this.centerLon = a.fLon + (a.lon - a.fLon) * e;
    this.centerLat = a.fLat + (a.lat - a.fLat) * e;
    this.ppd = a.fPpd + (a.ppd - a.fPpd) * e;
    this.clampCamera();
    this.staticDirty = true;
    this.interacting = true;
    if (p >= 1) {
      this.anim = null;
      this.interacting = false;
      this.staticDirty = true;
      this.callbacks.onCamera?.();
    }
  }

  stop() { cancelAnimationFrame(this.raf); }

  draw(now: number) {
    const ctx = this.ctx;
    const dpr = this.dpr;
    let interim = false;
    if (this.staticDirty) {
      if (this.interacting && this.hasRendered && this.anim === null) {
        this.drawInterim(ctx);
        interim = true;
      } else if (this.interacting && this.hasRendered) {
        this.drawInterim(ctx);
        interim = true;
      } else {
        this.renderStatic();
        this.lastRender = { centerLon: this.centerLon, centerLat: this.centerLat, ppd: this.ppd, width: this.width, height: this.height };
        this.hasRendered = true;
        this.staticDirty = false;
      }
    }
    if (!interim) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.staticCanvas, 0, 0);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.view && this.layers.live) this.renderLive(ctx, now, this.view);
    else if (this.pendingOrder) this.renderPending(ctx, now);
  }

  private drawInterim(ctx: CanvasRenderingContext2D) {
    const old = this.lastRender;
    const s = this.ppd / old.ppd;
    const tx = (old.centerLon - this.centerLon) * this.ppd + (this.width / 2) * (1 - s);
    const ty = (this.centerLat - old.centerLat) * this.ppd + (this.height / 2) * (1 - s);
    const dpr = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#061421';
    ctx.fillRect(0, 0, this.staticCanvas.width, this.staticCanvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.setTransform(s, 0, 0, s, tx * dpr, ty * dpr);
    ctx.drawImage(this.staticCanvas, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private renderStatic() {
    const ctx = this.staticCtx;
    const dpr = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#061421';
    ctx.fillRect(0, 0, this.staticCanvas.width, this.staticCanvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawOcean(ctx);
    if (!this.world || !this.world.loaded.base) return;
    if (this.layers.seas) this.drawSeas(ctx);
    this.drawLand(ctx);
    if (this.layers.roads) this.drawGraphRoads(ctx);
    if (this.layers.seas) this.drawStraits(ctx);
    if (this.layers.points) this.drawPoints(ctx);
    if (this.showLabels) this.drawLabels(ctx);
  }

  private drawOcean(ctx: CanvasRenderingContext2D) {
    const { width: w, height: h } = this;
    const g = ctx.createLinearGradient(0, 0, w * 0.4, h);
    g.addColorStop(0, '#071d33');
    g.addColorStop(0.45, '#0a2842');
    g.addColorStop(1, '#04111e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(w * 0.5, h * 0.42, 10, w * 0.5, h * 0.42, Math.max(w, h) * 0.72);
    glow.addColorStop(0, 'rgba(26,86,132,0.30)');
    glow.addColorStop(0.6, 'rgba(12,44,74,0.12)');
    glow.addColorStop(1, 'rgba(2,8,15,0.0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    if (this.ppd > 1.4) {
      ctx.strokeStyle = 'rgba(110,170,220,0.07)';
      ctx.lineWidth = 1;
      const step = this.ppd > 20 ? 5 : 20;
      const tl = this.screenToLonLat(0, 0), br = this.screenToLonLat(w, h);
      const lon0 = Math.floor(tl.lon / step) * step;
      ctx.beginPath();
      for (let lon = lon0; lon <= br.lon + step; lon += step) {
        const x = this.toScreen(lon, 0)[0];
        ctx.moveTo(x, 0); ctx.lineTo(x, h);
      }
      const lat0 = Math.floor(br.lat / step) * step;
      for (let lat = lat0; lat <= tl.lat + step; lat += step) {
        if (Math.abs(lat) > 82) continue;
        const y = this.toScreen(0, lat)[1];
        ctx.moveTo(0, y); ctx.lineTo(w, y);
      }
      ctx.stroke();
    }
  }

  private inViewBBox(minLon: number, minLat: number, maxLon: number, maxLat: number): boolean {
    const tl = this.screenToLonLat(0, 0);
    const br = this.screenToLonLat(this.width, this.height);
    return !(maxLon < tl.lon - 1 || minLon > br.lon + 1 || maxLat < br.lat - 1 || minLat > tl.lat + 1);
  }

  private drawSeas(ctx: CanvasRenderingContext2D) {
    const w = this.world!;
    if (!w.seas || !w.seas.length) return;
    ctx.save();
    ctx.fillStyle = 'rgba(20,92,148,0.20)';
    ctx.strokeStyle = 'rgba(110,190,240,0.16)';
    ctx.lineWidth = 0.8;
    for (const sea of w.seas) {
      if (!this.inViewBBox(sea.lon - 60, sea.lat - 45, sea.lon + 60, sea.lat + 45)) continue;
      ctx.beginPath();
      for (const ring of sea.polys) {
        if (ring.length < 6) continue;
        for (let i = 0; i + 1 < ring.length; i += 2) {
          const [x, y] = this.toScreen(ring[i], ring[i + 1]);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath();
      }
      ctx.fill('evenodd');
      ctx.stroke();
    }
    ctx.restore();
  }

  private traceRings(ctx: CanvasRenderingContext2D, rings: number[][]) {
    ctx.beginPath();
    for (const ring of rings) {
      if (ring.length < 6) continue;
      for (let i = 0; i + 1 < ring.length; i += 2) {
        const [x, y] = this.toScreen(ring[i], ring[i + 1]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }
  }

  private traceProvince(ctx: CanvasRenderingContext2D, pid: number) {
    const w = this.world!;
    const rings = w.loaded.detail && this.ppd >= 16 && w.lod2[pid] && w.lod2[pid].length ? w.lod2[pid] : w.lod1[pid];
    if (rings && rings.length) this.traceRings(ctx, rings);
  }

  private drawLand(ctx: CanvasRenderingContext2D) {
    const w = this.world!;
    const v = this.view;
    const ppd = this.ppd;
    const provinces = w.meta.provinces;
    const n = provinces.length;
    const detailLoaded = w.loaded.detail && w.lod1.length === n;
    if (!detailLoaded) {
      // Fast first paint before province geometry arrives.
      for (let cid = 0; cid < w.meta.countries.length; cid++) {
        const b = w.countryBBox;
        if (!this.inViewBBox(b[cid * 4], b[cid * 4 + 1], b[cid * 4 + 2], b[cid * 4 + 3])) continue;
        const rings = w.lod0[cid];
        if (!rings || !rings.length) continue;
        this.traceRings(ctx, rings);
        ctx.fillStyle = this.colorFill[cid] || 'rgba(90,130,180,0.82)';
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
    const showProvinceBorders = this.layers.provinces && ppd >= 7.2;
    const provFade = showProvinceBorders ? Math.min(1, (ppd - 7.2) / 10) : 0;
    const provAlpha = 0.14 * provFade;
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
      if (!this.inViewBBox(b[pid * 4], b[pid * 4 + 1], b[pid * 4 + 2], b[pid * 4 + 3])) continue;
      const rings = lod[pid];
      if (!rings || !rings.length) continue;
      const m = provinces[pid];
      const ps = v && v.provinces[pid] ? v.provinces[pid] : null;
      const controller = ps ? Math.min(ps.controller, w.meta.countries.length - 1) : m.c;
      const owner = ps ? Math.min(ps.owner, w.meta.countries.length - 1) : m.c;
      this.traceRings(ctx, rings);
      ctx.fillStyle = this.colorFill[controller] || 'rgba(70,120,170,0.82)';
      ctx.fill('evenodd');
      // Close seams at world zoom without drawing province lines.
      if (!showProvinceBorders) {
        ctx.strokeStyle = ctx.fillStyle;
        ctx.lineWidth = 0.55;
        ctx.stroke();
      }
      // Occupation hatch (owner colour over current controller fill).
      if (ps && owner !== controller) {
        ctx.save();
        this.traceRings(ctx, rings);
        ctx.clip('evenodd');
        const x0 = this.toScreen(b[pid * 4], b[pid * 4 + 3])[0];
        const y0 = this.toScreen(b[pid * 4], b[pid * 4 + 3])[1];
        const x1 = this.toScreen(b[pid * 4 + 2], b[pid * 4 + 1])[0];
        const y1 = this.toScreen(b[pid * 4 + 2], b[pid * 4 + 1])[1];
        ctx.strokeStyle = hexToRgba(this.colorHex[owner] || '#ffffff', 0.62);
        ctx.lineWidth = Math.max(1.4, Math.min(3.2, ppd / 14));
        const gap = ppd > 12 ? 7 : 5;
        ctx.beginPath();
        for (let d = x0 - (y1 - y0); d < x1 + 30; d += gap) {
          ctx.moveTo(d, y1); ctx.lineTo(d + (y1 - y0), y0);
        }
        ctx.stroke();
        ctx.restore();
      }
      if (this.layers.terrain && ppd >= 8) {
        const tc = TERRAIN_COLORS[m.terrain] || 'rgba(110,160,80,0.14)';
        this.traceRings(ctx, rings);
        ctx.fillStyle = tc;
        ctx.fill('evenodd');
      }
      if (showProvinceBorders) {
        const area = Math.max(0.02, m.area || 0.5);
        const smallFaint = Math.max(0.28, Math.min(1, Math.pow(area / 2.2, 0.34)));
        const alpha = provAlpha * smallFaint;
        if (alpha > 0.008) {
          this.traceRings(ctx, rings);
          ctx.strokeStyle = `rgba(6,15,26,${alpha.toFixed(3)})`;
          ctx.lineWidth = 0.35 + Math.min(0.28, ppd / 120);
          ctx.stroke();
        }
      }
      if (ps && ps.controller !== m.c) {
        // Dynamic country border for provinces whose controller changed hands.
        const c = Math.min(ps.controller, w.meta.countries.length - 1);
        this.traceRings(ctx, rings);
        ctx.strokeStyle = hexToRgba(this.colorHex[c] || '#ffffff', 0.92);
        ctx.lineWidth = ppd >= 12 ? 2.1 : 1.5;
        ctx.stroke();
      }
      if (front && front[pid]) {
        const occupied = !!ps && ps.owner !== ps.controller;
        this.traceRings(ctx, rings);
        ctx.strokeStyle = occupied ? 'rgba(255,206,120,0.52)' : 'rgba(255,120,78,0.55)';
        ctx.lineWidth = ppd >= 12 ? 1.9 : 1.2;
        ctx.stroke();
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
        if (!this.inViewBBox(b[cid * 4], b[cid * 4 + 1], b[cid * 4 + 2], b[cid * 4 + 3])) continue;
        const rings = w.lod0[cid];
        if (!rings || !rings.length) continue;
        this.traceRings(ctx, rings);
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
    if (this.selectedPid !== null && w.lod1[this.selectedPid]) {
      this.traceProvince(ctx, this.selectedPid);
      ctx.strokeStyle = 'rgba(255,226,140,0.98)';
      ctx.lineWidth = ppd < 6 ? 1.8 : 2.6;
      ctx.shadowColor = 'rgba(255,200,80,0.9)';
      ctx.shadowBlur = 10;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    if (this.hoverPid !== null && this.hoverPid !== this.selectedPid && w.lod1[this.hoverPid]) {
      this.traceProvince(ctx, this.hoverPid);
      ctx.strokeStyle = 'rgba(255,255,255,0.42)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }

  private drawGraphRoads(ctx: CanvasRenderingContext2D) {
    const w = this.world!;
    if (this.ppd < 4.2 || !w.graph.road.length) return;
    const pm = w.meta.provinces;
    const ppd = this.ppd;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(245,197,110,${ppd > 12 ? 0.34 : 0.18})`;
    ctx.lineWidth = ppd > 12 ? 1.0 : 0.55;
    ctx.beginPath();
    for (const e of w.graph.road) {
      const a = pm[e[0]], b = pm[e[1]];
      if (!a || !b) continue;
      if (!this.inViewBBox(Math.min(a.lon, b.lon), Math.min(a.lat, b.lat), Math.max(a.lon, b.lon), Math.max(a.lat, b.lat))) continue;
      const [x1, y1] = this.toScreen(a.lon, a.lat);
      const [x2, y2] = this.toScreen(b.lon, b.lat);
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    }
    ctx.stroke();
    if (ppd >= 8 && w.graph.rail.length) {
      ctx.strokeStyle = `rgba(120,205,245,${ppd > 16 ? 0.32 : 0.18})`;
      ctx.lineWidth = ppd > 16 ? 0.85 : 0.5;
      ctx.setLineDash(ppd > 16 ? [4, 3] : []);
      ctx.beginPath();
      for (const e of w.graph.rail) {
        const a = pm[e[0]], b = pm[e[1]];
        if (!a || !b) continue;
        if (!this.inViewBBox(Math.min(a.lon, b.lon), Math.min(a.lat, b.lat), Math.max(a.lon, b.lon), Math.max(a.lat, b.lat))) continue;
        const [x1, y1] = this.toScreen(a.lon, a.lat);
        const [x2, y2] = this.toScreen(b.lon, b.lat);
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (ppd >= 11) {
      if (w.roads.length) {
        ctx.strokeStyle = 'rgba(250,214,142,0.30)';
        ctx.lineWidth = ppd > 22 ? 1.15 : 0.7;
        ctx.beginPath();
        for (const r of w.roads) {
          for (const l of r.l) {
            if (l.length < 4) continue;
            const p0 = this.toScreen(l[0], l[1]);
            const p1 = this.toScreen(l[l.length - 2], l[l.length - 1]);
            if (!this.pointNearView(p0[0], p0[1]) && !this.pointNearView(p1[0], p1[1])) continue;
            for (let i = 0; i + 1 < l.length; i += 2) {
              const [x, y] = this.toScreen(l[i], l[i + 1]);
              if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            }
          }
        }
        ctx.stroke();
      }
      if (w.rails.length) {
        ctx.strokeStyle = 'rgba(150,210,245,0.22)';
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        for (const r of w.rails) {
          for (const l of r.l) {
            if (l.length < 4) continue;
            const p0 = this.toScreen(l[0], l[1]);
            const p1 = this.toScreen(l[l.length - 2], l[l.length - 1]);
            if (!this.pointNearView(p0[0], p0[1]) && !this.pointNearView(p1[0], p1[1])) continue;
            for (let i = 0; i + 1 < l.length; i += 2) {
              const [x, y] = this.toScreen(l[i], l[i + 1]);
              if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            }
          }
        }
        ctx.stroke();
      }
      if (w.rivers.length && ppd >= 14) {
        ctx.strokeStyle = 'rgba(88,168,225,0.30)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        for (const r of w.rivers) {
          for (const l of r.l) {
            if (l.length < 4) continue;
            for (let i = 0; i + 1 < l.length; i += 2) {
              const [x, y] = this.toScreen(l[i], l[i + 1]);
              if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            }
          }
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private pointNearView(x: number, y: number): boolean {
    return x > -220 && x < this.width + 220 && y > -220 && y < this.height + 220;
  }

  private drawStraits(ctx: CanvasRenderingContext2D) {
    const w = this.world!;
    if (!w.graph.straits.length || this.ppd < 4) return;
    ctx.save();
    for (const s of w.graph.straits) {
      if (!this.inViewBBox(s.lon - 2, s.lat - 2, s.lon + 2, s.lat + 2)) continue;
      const [x, y] = this.toScreen(s.lon, s.lat);
      if (!this.pointNearView(x, y)) continue;
      const r = this.ppd > 12 ? 4.4 : 3;
      ctx.fillStyle = 'rgba(255,188,96,0.96)';
      ctx.strokeStyle = 'rgba(18,28,42,0.9)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
      ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  private drawPoints(ctx: CanvasRenderingContext2D) {
    const w = this.world!;
    if (!w.loaded.detail || !w.points) return;
    const ppd = this.ppd;
    ctx.save();
    const drawSymbol = (lon: number, lat: number, color: string, shape: string, r: number) => {
      if (!this.inViewBBox(lon - 1, lat - 1, lon + 1, lat + 1)) return;
      const [x, y] = this.toScreen(lon, lat);
      if (!this.pointNearView(x, y)) return;
      ctx.beginPath();
      if (shape === 'circle') ctx.arc(x, y, r, 0, Math.PI * 2);
      else if (shape === 'diamond') { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); }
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
    if (ppd >= 8) {
      for (const p of w.points.ports) drawSymbol(p.lon, p.lat, '#5fd0ff', 'diamond', ppd > 18 ? 3.2 : 2.1);
    }
    if (ppd >= 11) {
      for (const a of w.points.airports) drawSymbol(a.lon, a.lat, '#dbe8f4', 'circle', ppd > 20 ? 2.2 : 1.6);
    }
    if (ppd >= 10) {
      const catColors: Record<string, string> = {
        oil: '#f0b44c', gas: '#7ed6ff', mine: '#d79a67', nuclear: '#ff6b6b',
        base: '#b8c4d4', naval: '#5b9fff', space: '#c58aff', dam: '#7fe0c0', industrial: '#ffd166',
      };
      for (const c of w.points.curated) {
        const col = catColors[c.cat] || '#ffd166';
        const shape = c.cat === 'oil' || c.cat === 'gas' ? 'diamond' : c.cat === 'nuclear' ? 'star' : c.cat === 'mine' ? 'square' : 'triangle';
        drawSymbol(c.lon, c.lat, col, shape, ppd > 18 ? 4.0 : 2.8);
      }
    }
    for (let cid = 0; cid < w.meta.countries.length; cid++) {
      const c = w.meta.countries[cid];
      const cap = c.capital !== null && c.capital !== undefined ? w.meta.provinces[c.capital] : null;
      const lon = cap ? cap.lon : c.lon, lat = cap ? cap.lat : c.lat;
      if (ppd < 3.4 && c.tier > 2) continue;
      drawSymbol(lon, lat, '#ffd166', 'star', ppd >= 12 ? 4.6 : 3.2);
    }
    ctx.restore();
  }

  // ---------- Labels ----------
  private roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  private drawPill(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, color: string, size: number, border = 'rgba(120,170,220,0.20)') {
    ctx.save();
    ctx.font = `600 ${size}px Vazirmatn, system-ui, sans-serif`;
    ctx.direction = this.lang === 'fa' ? 'rtl' : 'ltr';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width + 10;
    const h = size + 6;
    ctx.fillStyle = 'rgba(4,12,22,0.70)';
    this.roundRect(ctx, x - w / 2, y - h / 2, w, h, 4);
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = 0.7;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillText(text, x, y + 0.5);
    ctx.restore();
  }

  private drawLabels(ctx: CanvasRenderingContext2D) {
    const w = this.world!;
    if (!w) return;
    const v = this.view;
    const ppd = this.ppd;
    // Zoomed out: no country or place labels. Only the clean living map.
    if (ppd < 6.4) {
      this.lastLabelStats = { total: 0, owned: 0, unclaimed: 0, ppd: +ppd.toFixed(2) };
      return;
    }
    let ownedDrawn = 0;
    let unclaimedDrawn = 0;
    const boxes: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
    const maxLabels = this.width < 600 ? 26 : 64;
    const fits = (cx: number, cy: number, tw: number, th: number, pad = 3): boolean => {
      const x0 = cx - tw / 2, y0 = cy - th / 2, x1 = cx + tw / 2, y1 = cy + th / 2;
      if (x1 < 0 || y1 < 0 || x0 > this.width || y0 > this.height) return false;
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
          text: countryName(meta, this.lang), kind: 'country', owned, priority,
        } as LabelCandidate & { priority: number });
      }
    } else {
      for (let cid = 0; cid < w.meta.countries.length; cid++) {
        const meta = w.meta.countries[cid];
        const priority = (meta.tier <= 2 ? 3e5 : meta.tier === 3 ? 2e5 : 1e5) + Math.log10(Math.max(1, meta.pop)) * 3000;
        countryCands.push({
          lon: meta.lon, lat: meta.lat, text: countryName(meta, this.lang),
          kind: 'country', owned: false, priority,
        } as LabelCandidate & { priority: number });
      }
    }
    (countryCands as Array<LabelCandidate & { priority: number }>).sort((a, b) => b.priority - a.priority);
    // Measure local density so Europe's labels stay small.
    const screenPts = (countryCands as Array<LabelCandidate & { priority: number }>).map((c) => {
      const [x, y] = this.toScreen(c.lon, c.lat);
      return { x, y, c };
    });
    let used = 0;
    for (const pt of screenPts) {
      if (used >= maxLabels) break;
      if (pt.x < -40 || pt.y < -20 || pt.x > this.width + 40 || pt.y > this.height + 20) continue;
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
      const twKey = `${this.lang}|${fontKey}|${c.text}`;
      let tw = this.labelWidthCache.get(twKey);
      if (tw === undefined) {
        ctx.font = `${fontKey}px Vazirmatn, system-ui, sans-serif`;
        tw = ctx.measureText(c.text).width + 6;
        if (this.labelWidthCache.size > 3000) this.labelWidthCache.clear();
        this.labelWidthCache.set(twKey, tw);
      }
      const th = size + 4;
      if (!fits(pt.x, pt.y, tw, th, 2)) continue;
      boxes.push({ x0: pt.x - tw / 2, y0: pt.y - th / 2, x1: pt.x + tw / 2, y1: pt.y + th / 2 });
      used++;
      ctx.save();
      ctx.direction = this.lang === 'fa' ? 'rtl' : 'ltr';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `${fontKey}px Vazirmatn, system-ui, sans-serif`;
      if (c.owned) {
        ownedDrawn++;
        ctx.lineWidth = Math.max(2.2, size * 0.22);
        ctx.strokeStyle = 'rgba(3,10,20,0.88)';
        ctx.strokeText(c.text, pt.x, pt.y);
        ctx.fillStyle = '#ffffff';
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
          if (!this.inViewBBox(c.lon - 2, c.lat - 2, c.lon + 2, c.lat + 2)) return false;
          return c.cap || (ppd >= 18 && c.pop > 1500000) || (ppd >= 30 && c.pop > 400000);
        })
        .sort((a, b) => (Number(b.cap) - Number(a.cap)) * 1e9 + b.pop - a.pop)
        .slice(0, ppd > 22 ? 38 : 18);
      let cityCount = 0;
      for (const c of cities) {
        if (cityCount >= 18) break;
        const [x, y] = this.toScreen(c.lon, c.lat);
        if (!this.pointNearView(x, y)) continue;
        const size = ppd >= 22 ? 9.5 : 8.5;
        const text = this.lang === 'fa' ? (c.fa || c.n) : c.n;
        ctx.font = `500 ${size}px Vazirmatn, system-ui, sans-serif`;
        const tw = ctx.measureText(text).width + 10;
        const th = size + 6;
        if (!fits(x, y - 11, tw, th, 2)) continue;
        boxes.push({ x0: x - tw / 2, y0: y - 11 - th / 2, x1: x + tw / 2, y1: y - 11 + th / 2 });
        this.drawPill(ctx, x, y - 11, text, c.cap ? '#ffe2a4' : 'rgba(232,241,250,0.92)', size, c.cap ? 'rgba(255,205,105,0.48)' : 'rgba(130,180,225,0.18)');
        cityCount++;
      }
    }

    // Province labels only close in.
    if (ppd >= 15) {
      const provs = [...w.meta.provinces]
        .filter((p) => this.inViewBBox(p.lon - 1, p.lat - 1, p.lon + 1, p.lat + 1))
        .sort((a, b) => b.pop - a.pop)
        .slice(0, ppd > 28 ? 34 : 16);
      let pc = 0;
      for (const p of provs) {
        if (pc >= 14) break;
        const [x, y] = this.toScreen(p.lon, p.lat);
        if (!this.pointNearView(x, y)) continue;
        const size = 8.2;
        const text = this.lang === 'fa' ? p.fa : p.name;
        ctx.font = `500 ${size}px Vazirmatn, system-ui, sans-serif`;
        const tw = ctx.measureText(text).width + 8;
        const th = size + 5;
        if (!fits(x, y + 13, tw, th, 2)) continue;
        boxes.push({ x0: x - tw / 2, y0: y + 13 - th / 2, x1: x + tw / 2, y1: y + 13 + th / 2 });
        this.drawPill(ctx, x, y + 13, text, 'rgba(196,216,236,0.84)', size, 'rgba(130,180,225,0.15)');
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
        const [x, y] = this.toScreen(s.lon, s.lat);
        if (!this.pointNearView(x, y)) continue;
        const text = this.lang === 'fa' ? s.fa : s.name;
        const size = 8.6;
        ctx.font = `500 ${size}px Vazirmatn, system-ui, sans-serif`;
        const tw = ctx.measureText(text).width + 6;
        const th = size + 4;
        if (!fits(x, y, tw, th, 2)) continue;
        boxes.push({ x0: x - tw / 2, y0: y - th / 2, x1: x + tw / 2, y1: y + th / 2 });
        ctx.save();
        ctx.direction = this.lang === 'fa' ? 'rtl' : 'ltr';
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
        const [x, y] = this.toScreen(s.lon, s.lat);
        if (!this.pointNearView(x, y)) continue;
        const text = this.lang === 'fa' ? s.fa : s.name;
        const size = 8.2;
        ctx.font = `600 ${size}px Vazirmatn, system-ui, sans-serif`;
        const tw = ctx.measureText(text).width + 8;
        const th = size + 5;
        if (!fits(x, y + 14, tw, th, 2)) continue;
        boxes.push({ x0: x - tw / 2, y0: y + 14 - th / 2, x1: x + tw / 2, y1: y + 14 + th / 2 });
        this.drawPill(ctx, x, y + 14, text, 'rgba(255,204,126,0.88)', size, 'rgba(255,180,90,0.30)');
      }
    }
    this.lastLabelStats = { total: ownedDrawn + unclaimedDrawn, owned: ownedDrawn, unclaimed: unclaimedDrawn, ppd: +ppd.toFixed(2) };
  }

  // ---------- Live layer ----------
  private provincePos(pid: number): [number, number] {
    const p = this.world!.meta.provinces[pid];
    return p ? this.toScreen(p.lon, p.lat) : [0, 0];
  }

  private unitPos(u: UnitView): [number, number] {
    const w = this.world!;
    if (u.route && u.route.length >= 2 && u.route_idx + 1 < u.route.length) {
      const a = w.meta.provinces[u.route[u.route_idx]];
      const b = w.meta.provinces[u.route[u.route_idx + 1]];
      if (a && b) {
        const t = Math.max(0, Math.min(1, u.progress || 0));
        return this.toScreen(a.lon + (b.lon - a.lon) * t, a.lat + (b.lat - a.lat) * t);
      }
    }
    const p = w.meta.provinces[u.location];
    return p ? this.toScreen(p.lon, p.lat) : [0, 0];
  }

  private renderLive(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
    const w = this.world!;
    if (!w || !w.loaded.base) return;
    const tSec = now / 1000;
    const ppd = this.ppd;
    // Capture rings: newly taken provinces flash once, then fade.
    if (this.pulses.size) {
      for (const [pid, t0] of [...this.pulses]) {
        const age = now - t0;
        if (age > 1800) { this.pulses.delete(pid); continue; }
        const [px, py] = this.provincePos(pid);
        if (!this.pointNearView(px, py)) continue;
        const k = age / 1800;
        ctx.save();
        ctx.strokeStyle = `rgba(255,224,136,${0.78 * (1 - k)})`;
        ctx.lineWidth = 0.6 + 2.2 * (1 - k);
        ctx.beginPath(); ctx.arc(px, py, 10 + 28 * k, 0, Math.PI * 2); ctx.stroke();
        if (w.loaded.detail && w.lod1[pid]) {
          this.traceProvince(ctx, pid);
          ctx.strokeStyle = `rgba(255,240,188,${0.62 * (1 - k)})`;
          ctx.lineWidth = 2.1;
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    // Supply layer: cut-off friendly provinces pulse faint amber; supplied units show a supply bar.
    if (this.layers.supply && v.your_country !== null && w.loaded.detail) {
      const team = new Set<number>([v.your_country]);
      for (const [a, b] of v.alliances) {
        if (a === v.your_country) team.add(b);
        if (b === v.your_country) team.add(a);
      }
      const b = w.provinceBBox;
      const pulse = this.reducedMotion ? 0.55 : 0.42 + 0.18 * Math.sin(tSec * 2.6);
      for (let pid = 0; pid < v.provinces.length; pid++) {
        const ps = v.provinces[pid];
        if (!team.has(ps.controller) || ps.supply >= 45) continue;
        if (!this.inViewBBox(b[pid * 4], b[pid * 4 + 1], b[pid * 4 + 2], b[pid * 4 + 3])) continue;
        ctx.save();
        this.traceProvince(ctx, pid);
        ctx.strokeStyle = `rgba(255,178,86,${pulse})`;
        ctx.lineWidth = ppd >= 10 ? 1.5 : 1.0;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.restore();
      }
    }
    // Occupation unrest: visible occupied provinces with growing resistance pulse a warning marker.
    if (this.ppd >= 5.5 && v.provinces && v.provinces.length && w.loaded.detail) {
      const pulse = this.reducedMotion ? 0.65 : 0.55 + 0.25 * Math.sin(tSec * 3.8);
      for (let pid = 0; pid < v.provinces.length; pid++) {
        const ps = v.provinces[pid];
        if (!ps || ps.owner === ps.controller || (ps.resistance || 0) < 25) continue;
        const prov = w.meta.provinces[pid];
        if (!prov) continue;
        const [x, y] = this.toScreen(prov.lon, prov.lat);
        if (!this.pointNearView(x, y)) continue;
        const r = 4.5 + Math.min(3, (ps.resistance / 100) * 3);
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
    if (this.layers.fog && v.contacts && v.contacts.length) {
      for (const c of v.contacts) {
        const [x, y] = this.provincePos(c.pid);
        if (!this.pointNearView(x, y)) continue;
        const age = Math.max(0, v.tick - c.last_seen_tick);
        const fade = Math.max(0.16, 1 - age / 24);
        const col = this.colorHex[c.owner] || '#ff9a8c';
        const r = this.reducedMotion ? 7 : 7 + 0.5 * Math.sin(tSec * 2.2 + c.unit_id);
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.fillStyle = 'rgba(10,16,26,0.55)';
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = hexToRgba(col, 0.85);
        ctx.lineWidth = 1.4;
        ctx.setLineDash(c.stale ? [2, 3] : [4, 2]);
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(255,226,150,0.9)';
        ctx.font = '700 9px Vazirmatn, system-ui, sans-serif';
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
      if (!this.inViewBBox(Math.min(a.lon, b.lon), Math.min(a.lat, b.lat), Math.max(a.lon, b.lon), Math.max(a.lat, b.lat))) continue;
      const [x1, y1] = this.toScreen(a.lon, a.lat);
      const [x2, y2] = this.toScreen(b.lon, b.lat);
      if (!this.pointNearView(x1, y1) && !this.pointNearView(x2, y2)) continue;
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
    this.drawDayNight(ctx);
    this.drawWeatherOverlay(ctx, v);
    this.drawWarDamage(ctx, v);
    this.drawPendingOrders(ctx, now, v);
    this.drawCoalitions(ctx, now, v);
    this.drawAirDefenseRanges(ctx, now, v);
    this.drawWorldEvents(ctx, now, v);
    this.drawStraitBlockades(ctx, now, v);
    this.drawFrontlines(ctx, now, v);
    this.drawPockets(ctx, now, v);
    this.drawPlans(ctx, now, v, tSec);
    this.drawDraftPlan(ctx, now, tSec);
    // Front lines / battles.
    for (const b of v.battles) {
      const [x, y] = this.provincePos(b.pid);
      if (!this.pointNearView(x, y)) continue;
      if (w.loaded.detail && w.lod1[b.pid]) {
        ctx.save();
        this.traceProvince(ctx, b.pid);
        ctx.strokeStyle = `rgba(255,122,72,${0.55 + 0.25 * Math.sin(tSec * 4 + b.pid)})`;
        ctx.lineWidth = ppd > 10 ? 2.4 : 1.6;
        ctx.setLineDash([6, 4]);
        ctx.lineDashOffset = -(tSec * 14) % 10;
        ctx.stroke();
        ctx.restore();
      }
      const pulse = this.reducedMotion ? 1 : 1 + 0.16 * Math.sin(tSec * 5 + b.pid);
      ctx.save();
      ctx.strokeStyle = 'rgba(255,118,68,0.38)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, 15 * pulse, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(34,10,10,0.76)';
      ctx.beginPath(); ctx.arc(x, y, 10, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#ffb054';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(x, y, 10, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, Math.max(0, b.control / 100)));
      ctx.stroke();
      ctx.strokeStyle = '#ffe1c2';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x - 3.4, y - 3.4); ctx.lineTo(x + 3.4, y + 3.4);
      ctx.moveTo(x + 3.4, y - 3.4); ctx.lineTo(x - 3.4, y + 3.4);
      ctx.stroke();
      if (ppd >= 4) {
        ctx.font = '700 9px Vazirmatn, system-ui, sans-serif';
        ctx.direction = this.lang === 'fa' ? 'rtl' : 'ltr';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffd6ad';
        ctx.fillText(`${Math.round(b.control)}%`, x, y + 21);
      }
      ctx.restore();
    }
    // Army counters.
    for (const u of v.units) {
      const [x, y] = this.unitPos(u);
      if (!this.pointNearView(x, y)) continue;
      const own = v.your_country !== null && u.owner === v.your_country;
      const allied = v.your_country !== null && v.alliances.some(([a, b]) => (a === v.your_country && b === u.owner) || (b === v.your_country && a === u.owner));
      const col = this.colorHex[u.owner] || '#ccd6e4';
      const r = own ? 8.2 : 6.8;
      ctx.save();
      if (u.id === this.selectedUnitId) {
        const pulse = this.reducedMotion ? 1 : 1 + 0.16 * Math.sin(tSec * 6);
        ctx.strokeStyle = 'rgba(255,226,132,0.95)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, (r + 4.5) * pulse, 0, Math.PI * 2); ctx.stroke();
      }
      // counter body
      ctx.fillStyle = 'rgba(4,10,18,0.88)';
      ctx.beginPath(); ctx.arc(x, y, r + 2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = hexToRgba(col, own || allied ? 0.98 : 0.88);
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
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
        ctx.font = '700 9px Vazirmatn, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText((u.xp || 0) >= 30 ? '★★' : '★', x, y - r - 4);
      }
      if (this.layers.supply) {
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
        const mr = r + 4.6 + (this.reducedMotion ? 0 : 0.7 * Math.sin(tSec * 4 + u.id));
        ctx.beginPath(); ctx.arc(x, y, mr, 0, Math.PI * 2); ctx.stroke();
        if (u.mission === 'blockade') {
          ctx.beginPath(); ctx.moveTo(x - 3, y + r + 8); ctx.lineTo(x + 3, y + r + 8); ctx.moveTo(x, y + r + 5); ctx.lineTo(x, y + r + 11); ctx.stroke();
        }
      }
      if ((u.state === 'moving' || u.state === 'attacking' || u.state === 'retreating') && u.route && u.route.length >= 2) {
        const nextIdx = Math.min(u.route.length - 1, u.route_idx + 1);
        const [tx, ty] = this.provincePos(u.route[nextIdx]);
        ctx.strokeStyle = u.state === 'attacking' ? 'rgba(255,150,110,0.68)' : 'rgba(255,224,145,0.58)';
        ctx.lineWidth = 1.3;
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }
    this.drawStrikes(ctx, now, v);
    if (this.pendingOrder) this.renderPending(ctx, now);
  }

  private drawWorldEvents(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
    if (!v.world_events || !v.world_events.length) return;
    const tSec = now / 1000;
    ctx.save();
    for (const ev of v.world_events) {
      if (ev.pid === null || ev.pid === undefined) continue;
      const [x, y] = this.provincePos(ev.pid);
      if (!this.pointNearView(x, y)) continue;
      const col = ev.kind === 'oil_shock' ? '255,190,90' : ev.kind === 'disaster' || ev.kind === 'climate_quake' ? '255,110,84'
        : ev.kind === 'climate_flood' ? '90,170,255' : ev.kind === 'climate_drought' ? '214,164,96' : ev.kind === 'climate_heat' ? '255,146,74'
        : ev.kind === 'chokepoint_closure' ? '255,150,70' : '210,150,255';
      const pulse = this.reducedMotion ? 1 : 1 + 0.2 * Math.sin(tSec * 4.2 + ev.id);
      ctx.strokeStyle = `rgba(${col},0.9)`;
      ctx.fillStyle = `rgba(${col},0.22)`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, 11 * pulse, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, y - 6); ctx.lineTo(x + 5, y); ctx.lineTo(x, y + 6); ctx.lineTo(x - 5, y); ctx.closePath();
      ctx.fillStyle = `rgba(${col},0.92)`;
      ctx.fill();
      if (this.ppd >= 5) {
        ctx.font = '700 9px Vazirmatn, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(255,236,206,0.92)';
        const label = (this.lang === 'fa' ? ev.title_fa : ev.title_en || '').slice(0, 22);
        ctx.fillText(label, x, y - 16);
      }
    }
    ctx.restore();
  }

  dayNightStats() {
    const now = new Date();
    const utcH = now.getUTCHours() + now.getUTCMinutes() / 60;
    const sunLon = ((12 - utcH) * 15 + 540) % 360 - 180;
    const start = Date.UTC(now.getUTCFullYear(), 0, 0);
    const day = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - start) / 86400000);
    const sunLat = -23.44 * Math.cos((2 * Math.PI * (day + 10)) / 365.25);
    return { sunLon, sunLat, utcH };
  }

  private drawDayNight(ctx: CanvasRenderingContext2D) {
    const now = new Date();
    const utcH = now.getUTCHours() + now.getUTCMinutes() / 60;
    const sunLon = ((12 - utcH) * 15 + 540) % 360 - 180;
    const start = Date.UTC(now.getUTCFullYear(), 0, 0);
    const day = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - start) / 86400000);
    const dec = (-23.44 * Math.cos((2 * Math.PI * (day + 10)) / 365.25)) * Math.PI / 180;
    const tanDec = Math.tan(dec);
    const tl = this.screenToLonLat(0, 0), br = this.screenToLonLat(this.width, this.height);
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
      const [x, y] = this.toScreen(lon, lat);
      pts.push([x, y]);
    }
    ctx.save();
    ctx.beginPath();
    if (dec >= 0) {
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.lineTo(this.width, this.height); ctx.lineTo(0, this.height);
    } else {
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.lineTo(this.width, 0); ctx.lineTo(0, 0);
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
    ctx.restore();
  }

  private drawWeatherOverlay(ctx: CanvasRenderingContext2D, v: PlayerView) {
    const w = this.world;
    if (!w || !w.loaded.detail || this.ppd < 7.5 || !v.provinces || !v.provinces.length) return;
    ctx.save();
    for (let pid = 0; pid < v.provinces.length; pid++) {
      const ps = v.provinces[pid];
      if (!ps || !ps.weather || ps.weather === 'clear') continue;
      const b = w.provinceBBox;
      if (!this.inViewBBox(b[pid * 4], b[pid * 4 + 1], b[pid * 4 + 2], b[pid * 4 + 3])) continue;
      const col = ps.weather === 'rain' ? 'rgba(64,128,205,0.13)'
        : ps.weather === 'snow' ? 'rgba(224,240,255,0.16)'
        : ps.weather === 'storm' ? 'rgba(74,74,130,0.15)'
        : ps.weather === 'sandstorm' ? 'rgba(224,170,76,0.16)'
        : ps.weather === 'heat' ? 'rgba(255,140,70,0.09)'
        : 'rgba(120,88,58,0.12)';
      this.traceProvince(ctx, pid);
      ctx.fillStyle = col;
      ctx.fill();
    }
    ctx.restore();
  }

  private drawWarDamage(ctx: CanvasRenderingContext2D, v: PlayerView) {
    const w = this.world;
    if (!w || !w.loaded.detail || !v.provinces || !v.provinces.length) return;
    const tSec = performance.now() / 1000;
    ctx.save();
    for (let pid = 0; pid < v.provinces.length; pid++) {
      const ps = v.provinces[pid];
      if (!ps || (!ps.devastated && !ps.demilitarized)) continue;
      const b = w.provinceBBox;
      if (!this.inViewBBox(b[pid * 4], b[pid * 4 + 1], b[pid * 4 + 2], b[pid * 4 + 3])) continue;
      this.traceProvince(ctx, pid);
      if (ps.devastated) {
        ctx.fillStyle = 'rgba(28, 24, 20, 0.58)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 150, 84, 0.55)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        if (this.ppd >= 5.5) {
          const [x, y] = this.provincePos(pid);
          const pulse = this.reducedMotion ? 1 : 1 + 0.12 * Math.sin(tSec * 3.4 + pid);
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

  private drawPendingOrders(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
    if (!v.pending_orders || !v.pending_orders.length) return;
    const w = this.world;
    if (!w || !w.meta.provinces.length) return;
    const tSec = now / 1000;
    ctx.save();
    for (const po of v.pending_orders) {
      const target = po.order?.target;
      if (target === null || target === undefined) continue;
      const prov = w.meta.provinces[target];
      if (!prov) continue;
      const [x, y] = this.toScreen(prov.lon, prov.lat);
      if (!this.pointNearView(x, y)) continue;
      const pulse = this.reducedMotion ? 1 : 1 + 0.12 * Math.sin(tSec * 4 + po.id);
      ctx.strokeStyle = 'rgba(255,214,120,0.88)';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 4]);
      ctx.lineDashOffset = this.reducedMotion ? 0 : -((tSec * 12) % 8);
      ctx.beginPath(); ctx.arc(x, y, 12 * pulse, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,220,140,0.92)';
      ctx.font = '700 9px Vazirmatn, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('⏱', x, y + 3);
    }
    ctx.restore();
  }

  private drawCoalitions(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
    if (!v.coalitions || !v.coalitions.length) return;
    const w = this.world;
    if (!w || !w.meta.countries.length) return;
    const tSec = now / 1000;
    ctx.save();
    for (const co of v.coalitions) {
      if (!co.active) continue;
      const cap = w.meta.countries[co.hegemon]?.capital;
      if (cap === null || cap === undefined || cap >= w.meta.provinces.length) continue;
      const [x, y] = this.provincePos(cap);
      if (!this.pointNearView(x, y)) continue;
      const pulse = this.reducedMotion ? 1 : 1 + 0.14 * Math.sin(tSec * 4 + co.hegemon);
      ctx.strokeStyle = 'rgba(255,96,78,0.9)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.arc(x, y, 13 * pulse, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,96,78,0.85)';
      ctx.beginPath(); ctx.moveTo(x, y - 8); ctx.lineTo(x + 6, y + 3); ctx.lineTo(x - 6, y + 3); ctx.closePath(); ctx.fill();
      if (this.ppd >= 4.5) {
        ctx.font = '700 9px Vazirmatn, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(255,196,168,0.92)';
        ctx.fillText(this.lang === 'fa' ? 'ائتلاف' : 'Coalition', x, y - 14);
      }
    }
    ctx.restore();
  }

  private drawAirDefenseRanges(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
    const w = this.world;
    if (!w || !w.loaded.detail || this.ppd < 6.2 || !v.provinces || !v.provinces.length) return;
    const own = v.your_country;
    const isAlly = (cid: number) => own !== null && (cid === own || v.alliances.some(([a, b]) => (a === own && b === cid) || (b === own && a === cid)));
    const ppd = this.ppd;
    ctx.save();
    ctx.lineWidth = 1;
    // Airbase range rings + air-defense coverage around visible provinces.
    for (let pid = 0; pid < v.provinces.length; pid++) {
      const ps = v.provinces[pid];
      if (!ps || (!ps.airbase && !ps.airdefense)) continue;
      const prov = w.meta.provinces[pid];
      if (!prov) continue;
      const b = w.provinceBBox;
      if (!this.inViewBBox(b[pid * 4], b[pid * 4 + 1], b[pid * 4 + 2], b[pid * 4 + 3])) continue;
      const [x, y] = this.toScreen(prov.lon, prov.lat);
      const ally = isAlly(ps.controller);
      if (!ally && ps.airdefense < 2) continue;
      if (ps.airdefense > 0) {
        const r = (1.9 + ps.airdefense * 0.85) * ppd;
        if (r > 5 && r < Math.max(this.width, this.height) * 2.2) {
          ctx.strokeStyle = ally ? 'rgba(110,228,200,0.30)' : 'rgba(255,120,96,0.26)';
          ctx.fillStyle = ally ? 'rgba(110,228,200,0.025)' : 'rgba(255,120,96,0.022)';
          ctx.setLineDash([4, 5]);
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }
      }
      if (ally && ps.airbase > 0) {
        const r = (5.5 + ps.airbase * 1.1) * ppd;
        if (r > 12 && r < Math.max(this.width, this.height) * 2.6) {
          ctx.strokeStyle = 'rgba(110,182,255,0.22)';
          ctx.setLineDash([2, 6]);
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        }
      }
    }
    ctx.setLineDash([]);
    // Own/allied air wing and missile battery range rings.
    for (const u of v.units) {
      const ally = own !== null && (u.owner === own || isAlly(u.owner));
      if (!ally) continue;
      if (u.kind === 'missile' && ppd >= 3.6) {
        const [x, y] = this.unitPos(u);
        const r = 23.4 * ppd;
        if (r < Math.max(this.width, this.height) * 4.5) {
          ctx.strokeStyle = 'rgba(255,120,90,0.34)';
          ctx.setLineDash([7, 7]);
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        }
      } else if (u.kind === 'air' && ppd >= 5) {
        const [x, y] = this.unitPos(u);
        const r = 13.0 * ppd;
        if (r < Math.max(this.width, this.height) * 3) {
          ctx.strokeStyle = 'rgba(120,208,255,0.26)';
          ctx.setLineDash([5, 6]);
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        }
      }
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawStraitBlockades(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
    const w = this.world;
    if (!w || !v.straits || !v.straits.length) return;
    const tSec = now / 1000;
    ctx.save();
    for (const st of v.straits) {
      const blocked = st.blocked_by !== null && st.blocked_by !== undefined;
      if (!blocked && !st.closed) continue;
      const [x, y] = this.toScreen(st.lon, st.lat);
      if (!this.pointNearView(x, y)) continue;
      const pulse = this.reducedMotion ? 1 : 1 + 0.14 * Math.sin(tSec * 4 + st.lon);
      ctx.strokeStyle = st.closed && !blocked ? 'rgba(255,168,72,0.9)' : 'rgba(255,96,78,0.88)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.lineDashOffset = this.reducedMotion ? 0 : -((tSec * 16) % 7);
      ctx.beginPath(); ctx.arc(x, y, 9 * pulse, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(255,170,140,0.9)';
      ctx.beginPath(); ctx.moveTo(x - 4, y - 4); ctx.lineTo(x + 4, y + 4); ctx.moveTo(x + 4, y - 4); ctx.lineTo(x - 4, y + 4); ctx.stroke();
    }
    ctx.restore();
  }

  private drawStrikes(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
    if (!v.strikes || !v.strikes.length) return;
    ctx.save();
    for (const s of v.strikes) {
      const age = Math.max(0, v.tick - s.tick);
      if (age > 10) continue;
      const [x, y] = this.provincePos(s.pid);
      if (!this.pointNearView(x, y)) continue;
      const k = Math.min(1, age / 10);
      const alpha = 0.85 * (1 - k);
      const rgb = s.kind === 'nuclear' ? '255,236,150' : s.intercepted ? '255,214,120' : s.kind === 'missile' ? '255,104,72'
        : s.kind === 'naval' ? '102,190,255' : s.kind === 'sabotage' ? '198,132,255'
        : s.kind === 'sead' ? '124,236,220' : s.kind === 'strategic' ? '255,96,72' : '255,164,84';
      const r = s.kind === 'nuclear' ? 24 + 86 * k : s.kind === 'strategic' ? 10 + 48 * k : 6 + 34 * k;
      ctx.strokeStyle = `rgba(${rgb},${alpha})`;
      ctx.lineWidth = 2.2 * (1 - k * 0.5);
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = `rgba(${rgb},${alpha * 0.55})`;
      ctx.beginPath(); ctx.arc(x, y, 2.5 + 5 * (1 - k), 0, Math.PI * 2); ctx.fill();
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

  private drawFrontlines(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
    const w = this.world;
    if (!w || !v.frontlines || !v.frontlines.length || w.loaded.detail !== true) return;
    const tSec = now / 1000;
    const own = v.your_country;
    const allied = (cid: number) => own !== null && (cid === own || v.alliances.some(([a, b]) => (a === own && b === cid) || (b === own && a === cid)));
    const ppd = this.ppd;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const f of v.frontlines) {
      if (!f.edges || !f.edges.length) continue;
      const pushYours = f.pushing !== null && allied(f.pushing);
      const pushEnemy = f.pushing !== null && !allied(f.pushing);
      const pressure = Math.min(1, Math.abs(f.pressure || 0));
      const pulse = this.reducedMotion ? 1 : 1 + 0.18 * Math.sin(tSec * 3.4 + f.a);
      const baseCol = pushYours ? '255,204,104' : pushEnemy ? '255,92,80' : '255,158,92';
      // Wide soft glow (cheap: no canvas shadow) + bright living core.
      ctx.beginPath();
      for (const [pa, pb] of f.edges) {
        const a = w.meta.provinces[pa], b = w.meta.provinces[pb];
        if (!a || !b) continue;
        const [x1, y1] = this.toScreen(a.lon, a.lat);
        const [x2, y2] = this.toScreen(b.lon, b.lat);
        if (!this.pointNearView(x1, y1) && !this.pointNearView(x2, y2)) continue;
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
      }
      ctx.strokeStyle = `rgba(${baseCol},${0.16 + pressure * 0.20})`;
      ctx.lineWidth = (ppd < 5 ? 5 : 8) * pulse;
      ctx.stroke();
      ctx.strokeStyle = `rgba(${baseCol},${0.78 + pressure * 0.18})`;
      ctx.lineWidth = ppd < 5 ? 1.5 : 2.2;
      ctx.setLineDash(ppd >= 7 ? [7, 4] : []);
      ctx.lineDashOffset = this.reducedMotion ? 0 : -((tSec * (10 + pressure * 18)) % 11);
      ctx.stroke();
      ctx.setLineDash([]);
      // Direction chevrons where pressure builds; zoomed in draws per border edge.
      if (f.pushing !== null && ppd >= 5.5) {
        const dirSign = f.pushing === f.a ? 1 : -1;
        for (const [pa, pb] of f.edges) {
          const a = w.meta.provinces[pa], b = w.meta.provinces[pb];
          if (!a || !b) continue;
          const [x1, y1] = this.toScreen(a.lon, a.lat);
          const [x2, y2] = this.toScreen(b.lon, b.lat);
          if (!this.pointNearView(x1, y1) && !this.pointNearView(x2, y2)) continue;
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

  private drawPockets(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) {
    const w = this.world;
    if (!w || !w.loaded.detail || !v.pockets || !v.pockets.length) return;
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
          if (!this.inViewBBox(b[pid * 4], b[pid * 4 + 1], b[pid * 4 + 2], b[pid * 4 + 3])) continue;
          this.traceProvince(ctx, pid);
          ctx.fillStyle = 'rgba(255,84,64,0.10)';
          ctx.fill();
        }
        const [x, y] = this.provincePos(pid);
        sx += x; sy += y; cnt++;
      }
      if (!cnt) continue;
      sx /= cnt; sy /= cnt;
      if (!this.pointNearView(sx, sy)) continue;
      const frac = Math.max(0, Math.min(1, (p.ring ?? 0) / 100));
      const radius = 12 + 46 * frac;
      const pulse = this.reducedMotion ? 1 : 1 + 0.06 * Math.sin(tSec * 3.2 + p.id);
      ctx.fillStyle = 'rgba(255,70,54,0.10)';
      ctx.beginPath(); ctx.arc(sx, sy, radius * pulse, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = `rgba(255,104,82,${0.55 + 0.25 * (1 - frac)})`;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([6, 4]);
      ctx.lineDashOffset = this.reducedMotion ? 0 : -((tSec * 12) % 10);
      ctx.beginPath(); ctx.arc(sx, sy, radius * pulse, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      // Inner shrinking supply ring.
      ctx.strokeStyle = 'rgba(255,206,112,0.85)';
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(sx, sy, Math.max(4, radius * 0.56 * frac + 4), 0, Math.PI * 2); ctx.stroke();
      if (this.ppd >= 4.5) {
        ctx.font = '700 9px Vazirmatn, system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = '#ffe0b8';
        ctx.fillText(`${Math.round(p.ring)}%`, sx, sy);
      }
    }
    ctx.restore();
  }

  private planColor(kind: string): string {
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

  private truncatePolyline(pts: [number, number][], frac: number): [number, number][] {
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

  private drawPlans(ctx: CanvasRenderingContext2D, now: number, v: PlayerView, tSec: number) {
    const w = this.world;
    if (!w || !v.plans || !v.plans.length) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const p of v.plans) {
      if (p.state === 'cancelled') continue;
      let raw: [number, number][] = [];
      if (p.points && p.points.length >= 2) {
        raw = p.points.map(([lon, lat]) => this.toScreen(lon, lat));
      } else if (p.targets && p.targets.length) {
        const n = w.meta.provinces[p.targets[0]];
        if (n) raw = [this.toScreen(n.lon, n.lat)];
      }
      if (!raw.length) continue;
      const col = this.planColor(p.kind);
      const colRgb = col === '#ff9a52' ? '255,154,82'
        : col === '#ff6ad5' ? '255,106,213'
        : col === '#52e0c0' ? '82,224,192'
        : col === '#ffd166' ? '255,209,102'
        : col === '#56c8ff' ? '86,200,255' : '158,168,255';
      const stateAlpha = p.state === 'executing' ? 1 : p.state === 'paused' ? 0.55 : p.state === 'done' ? 0.32 : 0.78;
      if (p.kind === 'air_zone') {
        const last = raw[raw.length - 1];
        const r = (this.ppd >= 6 ? 34 : 22) + (p.planning / 100) * 10;
        ctx.fillStyle = `rgba(${colRgb},${0.10 * stateAlpha})`;
        ctx.strokeStyle = `rgba(${colRgb},${0.62 * stateAlpha})`;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 5]);
        ctx.lineDashOffset = this.reducedMotion ? 0 : -((tSec * 10) % 10);
        ctx.beginPath(); ctx.arc(last[0], last[1], r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.setLineDash([]);
        continue;
      }
      if (raw.length < 2) {
        const [x, y] = raw[0];
        if (!this.pointNearView(x, y)) continue;
        ctx.strokeStyle = `rgba(${colRgb},${0.9 * stateAlpha})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.stroke();
        continue;
      }
      if (!this.pointNearView(raw[0][0], raw[0][1]) && !this.pointNearView(raw[raw.length - 1][0], raw[raw.length - 1][1])) continue;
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
      const filled = this.truncatePolyline(raw, fillFrac);
      if (filled.length >= 2) {
        ctx.beginPath();
        ctx.moveTo(filled[0][0], filled[0][1]);
        for (let i = 1; i < filled.length; i++) ctx.lineTo(filled[i][0], filled[i][1]);
        ctx.strokeStyle = `rgba(${colRgb},${0.92 * stateAlpha})`;
        ctx.lineWidth = p.kind === 'fallback' || p.kind === 'hold' ? 2.2 : 3.2;
        ctx.setLineDash(p.kind === 'fallback' ? [8, 6] : p.kind === 'hold' ? [3, 5] : p.state === 'executing' && !this.reducedMotion ? [9, 5] : []);
        ctx.lineDashOffset = this.reducedMotion ? 0 : (p.state === 'executing' ? -((tSec * 22) % 14) : 0);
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
      const ringR = p.kind === 'fallback' || p.kind === 'hold' ? 6 : 7.5;
      ctx.fillStyle = 'rgba(6,15,26,0.78)';
      ctx.beginPath(); ctx.arc(sx, sy, ringR + 2, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = `rgba(${colRgb},${0.95 * stateAlpha})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(sx, sy, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.05, p.planning / 100)); ctx.stroke();
      if (p.kind === 'encircle') {
        const pulse = this.reducedMotion ? 1 : 1 + 0.14 * Math.sin(tSec * 4 + p.id);
        ctx.strokeStyle = `rgba(${colRgb},0.45)`;
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(b[0], b[1], 9 * pulse, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawDraftPlan(ctx: CanvasRenderingContext2D, now: number, tSec: number) {
    const d = this.draftPlan;
    if (!d || d.from === null || !this.world) return;
    const w = this.world;
    const p = w.meta.provinces[d.from];
    if (!p) return;
    const [x, y] = this.toScreen(p.lon, p.lat);
    const col = this.planColor(d.kind);
    const pulse = this.reducedMotion ? 1 : 1 + 0.2 * Math.sin(tSec * 5);
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 9 * pulse, 0, Math.PI * 2); ctx.stroke();
    if (d.to !== null && w.meta.provinces[d.to]) {
      const q = w.meta.provinces[d.to];
      const [x2, y2] = this.toScreen(q.lon, q.lat);
      ctx.setLineDash([6, 5]);
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  private renderPending(ctx: CanvasRenderingContext2D, now: number) {
    const w = this.world;
    if (!w || !this.pendingOrder) return;
    const p = this.pendingOrder;
    const a = w.meta.provinces[p.from], b = w.meta.provinces[p.to];
    if (!a || !b) return;
    const tSec = now / 1000;
    const [x1, y1] = this.toScreen(a.lon, a.lat);
    const [x2, y2] = this.toScreen(b.lon, b.lat);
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

  dispose() {
    this.stop();
    if (this.settleTimer) clearTimeout(this.settleTimer);
    if (this.ro) this.ro.disconnect();
    for (const [name, fn] of this.boundHandlers) this.canvas.removeEventListener(name, fn);
    this.boundHandlers = [];
  }
}

export type { Battle, ProvinceState };
