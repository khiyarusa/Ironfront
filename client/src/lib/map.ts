import type { WorldData, Lang, PlayerView, Battle, ProvinceState, UnitView, LineFeature } from './types';
import { countryName } from './i18n';
import {
  TERRAIN_COLORS, hexToRgba, shadeHex, pointInFlatPoly, pointInRings,
  defaultLayers, type Layers, type MapCallbacks, type LabelCandidate,
} from './map/geometry';
import * as StaticMap from './map/static';
import * as LiveMap from './map/live';
import * as EnvMap from './map/environment';
import * as PlanMap from './map/plans';
export { defaultLayers };
export type { Layers, MapCallbacks };

export class MapRenderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  staticCanvas: HTMLCanvasElement;
  staticCtx: CanvasRenderingContext2D;
  envCanvas: HTMLCanvasElement;
  envCtx: CanvasRenderingContext2D;
  envKey = '';
  envAt = 0;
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
  private unitSmooth = new Map<number, { x: number; y: number }>();
  private lastLiveAt = 0;
  private boundHandlers: Array<[string, EventListenerOrEventListenerObject]> = [];
  private ro: ResizeObserver | null = null;
  callbacks: MapCallbacks;

  constructor(canvas: HTMLCanvasElement, callbacks: MapCallbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.staticCanvas = document.createElement('canvas');
    this.staticCtx = this.staticCanvas.getContext('2d', { alpha: false })!;
    this.envCanvas = document.createElement('canvas');
    this.envCtx = this.envCanvas.getContext('2d')!;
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
    // Weak phones: cap backing store at 1x on mobile (CSS remains crisp, GPU/CPU cost drops ~40%).
    const dpr = Math.min(window.devicePixelRatio || 1, w < 720 ? 1.0 : 1.35);
    const first = this.width === 800 && this.height === 600;
    this.width = w; this.height = h; this.dpr = dpr;
    this.screenCssW = w; this.screenCssH = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.staticCanvas.width = this.canvas.width;
    this.staticCanvas.height = this.canvas.height;
    this.envCanvas.width = this.canvas.width;
    this.envCanvas.height = this.canvas.height;
    this.envKey = '';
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
    const fitW = this.width / 360;
    const fitH = this.height / 168;
    let target = Math.max(this.minPpd, Math.min(fitW, fitH) * 0.94);
    // Portrait phones: fill the screen with a readable world instead of a tiny strip.
    if (this.width < 720) target = Math.max(target, fitW * 1.75);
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
    if (this.interacting) return;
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

  private inViewBBox(minLon: number, minLat: number, maxLon: number, maxLat: number): boolean {
    const tl = this.screenToLonLat(0, 0);
    const br = this.screenToLonLat(this.width, this.height);
    return !(maxLon < tl.lon - 1 || minLon > br.lon + 1 || maxLat < br.lat - 1 || minLat > tl.lat + 1);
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

  private pointNearView(x: number, y: number): boolean {
    return x > -220 && x < this.width + 220 && y > -220 && y < this.height + 220;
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


  private drawOcean(ctx: CanvasRenderingContext2D) { StaticMap.drawOcean(this, ctx); }
  private drawSeas(ctx: CanvasRenderingContext2D) { StaticMap.drawSeas(this, ctx); }
  private drawLand(ctx: CanvasRenderingContext2D) { StaticMap.drawLand(this, ctx); }
  private drawGraphRoads(ctx: CanvasRenderingContext2D) { StaticMap.drawGraphRoads(this, ctx); }
  private drawStraits(ctx: CanvasRenderingContext2D) { StaticMap.drawStraits(this, ctx); }
  private drawPoints(ctx: CanvasRenderingContext2D) { StaticMap.drawPoints(this, ctx); }
  private drawLabels(ctx: CanvasRenderingContext2D) { StaticMap.drawLabels(this, ctx); }
  private renderLive(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) { LiveMap.renderLive(this, ctx, now, v); }
  private renderEnvironment(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) { EnvMap.renderEnvironment(this, ctx, now, v); }
  private drawWorldEvents(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) { EnvMap.drawWorldEvents(this, ctx, now, v); }
  dayNightStats() { return EnvMap.dayNightStats(this); }
  private drawDayNight(ctx: CanvasRenderingContext2D) { EnvMap.drawDayNight(this, ctx); }
  private drawWeatherOverlay(ctx: CanvasRenderingContext2D, v: PlayerView) { EnvMap.drawWeatherOverlay(this, ctx, v); }
  private drawWarDamage(ctx: CanvasRenderingContext2D, v: PlayerView) { EnvMap.drawWarDamage(this, ctx, v); }
  private drawPendingOrders(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) { LiveMap.drawPendingOrders(this, ctx, now, v); }
  private drawCoalitions(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) { LiveMap.drawCoalitions(this, ctx, now, v); }
  private drawAirDefenseRanges(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) { LiveMap.drawAirDefenseRanges(this, ctx, now, v); }
  private drawStraitBlockades(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) { LiveMap.drawStraitBlockades(this, ctx, now, v); }
  private drawStrikes(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) { LiveMap.drawStrikes(this, ctx, now, v); }
  private drawFrontlines(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) { LiveMap.drawFrontlines(this, ctx, now, v); }
  private drawPockets(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) { LiveMap.drawPockets(this, ctx, now, v); }
  private planColor(kind: string) { return PlanMap.planColor(this, kind); }
  private truncatePolyline(pts: [number, number][], frac: number) { return PlanMap.truncatePolyline(this, pts, frac); }
  private drawPlans(ctx: CanvasRenderingContext2D, now: number, v: PlayerView, tSec: number) { PlanMap.drawPlans(this, ctx, now, v, tSec); }
  private drawDraftPlan(ctx: CanvasRenderingContext2D, now: number, tSec: number) { PlanMap.drawDraftPlan(this, ctx, now, tSec); }
  private renderPending(ctx: CanvasRenderingContext2D, now: number) { PlanMap.renderPending(this, ctx, now); }
  dispose() {
    this.stop();
    if (this.settleTimer) clearTimeout(this.settleTimer);
    if (this.ro) this.ro.disconnect();
    for (const [name, fn] of this.boundHandlers) this.canvas.removeEventListener(name, fn);
    this.boundHandlers = [];
  }
}

export type { Battle, ProvinceState };
