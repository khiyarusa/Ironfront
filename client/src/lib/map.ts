import type {
  WorldData, Lang, PlayerView, ProvinceState, Battle, UnitView, RoomInfo,
} from './types';
import { countryName, t, fmtNum } from './i18n';

export interface Layers {
  ownership: boolean;
  provinces: boolean;
  roads: boolean;
  seas: boolean;
  points: boolean;
  terrain: boolean;
  live: boolean;
}

export const defaultLayers: Layers = {
  ownership: true, provinces: true, roads: true, seas: true, points: true, terrain: false, live: true,
};

export interface MapCallbacks {
  onTap?: (pid: number | null, lon: number, lat: number) => void;
  onCamera?: () => void;
}

interface LabelCandidate {
  lon: number; lat: number; text: string; priority: number; kind: string; color?: string; sub?: string;
}

const TERRAIN_COLORS: Record<string, string> = {
  mountain: 'rgba(150,120,95,0.42)',
  plateau: 'rgba(180,150,100,0.34)',
  desert: 'rgba(225,195,120,0.42)',
  jungle: 'rgba(40,130,60,0.42)',
  forest: 'rgba(35,105,55,0.35)',
  plains: 'rgba(110,160,80,0.20)',
  tundra: 'rgba(190,210,220,0.38)',
  marsh: 'rgba(60,140,140,0.38)',
  basin: 'rgba(170,160,90,0.28)',
  delta: 'rgba(60,150,100,0.32)',
};

function hexToRgba(hex: string, alpha: number): string {
  if (!hex || hex[0] !== '#' || hex.length < 7) return `rgba(120,140,160,${alpha})`;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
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

export class MapRenderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  staticCanvas: HTMLCanvasElement;
  staticCtx: CanvasRenderingContext2D;
  world: WorldData | null = null;
  view: PlayerView | null = null;
  room: RoomInfo | null = null;
  lang: Lang = 'fa';
  layers: Layers = { ...defaultLayers };
  showLabels = false;
  reducedMotion = false;

  centerLon = 10;
  centerLat = 22;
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

  private staticDirty = true;
  private raf = 0;
  private lastFrame = 0;
  private lastInteraction = 0;
  private interacting = false;
  private settleTimer: any = null;
  private hasRendered = false;
  private lastRender = { centerLon: 10, centerLat: 22, ppd: 4, width: 800, height: 600 };
  private labelWidthCache = new Map<string, number>();
  private colorCache: string[] = [];
  private colorCacheAlpha: string[] = [];
  private provinceFill: string[] = [];
  private countryMajority: number[] = [];
  private labelsFrame = 0;
  private pointers = new Map<number, { x: number; y: number }>();
  private dragMoved = 0;
  private lastTap = { t: 0, x: 0, y: 0 };
  private pinchStart: { dist: number; cx: number; cy: number; ppd: number } | null = null;
  private panLast: { x: number; y: number } | null = null;
  private boundHandlers: Array<[string, EventListenerOrEventListenerObject]> = [];
  callbacks: MapCallbacks;

  constructor(canvas: HTMLCanvasElement, callbacks: MapCallbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.staticCanvas = document.createElement('canvas');
    this.staticCtx = this.staticCanvas.getContext('2d', { alpha: false })!;
    this.callbacks = callbacks;
    try {
      this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch { this.reducedMotion = false; }
    this.resize();
    this.attachEvents();
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(canvas.parentElement || canvas);
  }

  setWorld(world: WorldData) {
    this.world = world;
    const n = world.meta.countries.length;
    this.colorCache = new Array(n);
    this.colorCacheAlpha = new Array(n);
    for (let i = 0; i < n; i++) {
      const c = world.meta.countries[i].color || '#5b8dd6';
      this.colorCache[i] = c;
      this.colorCacheAlpha[i] = hexToRgba(c, 0.72);
    }
    this.provinceFill = new Array(world.meta.provinces.length);
    this.countryMajority = new Array(n);
    this.dirtyStatic();
    if (!this.world.loaded.detail && world.lod1.length) this.dirtyStatic();
  }

  refreshWorldData() {
    if (this.world) {
      const n = this.world.meta.countries.length;
      for (let i = 0; i < n; i++) {
        const c = this.world.meta.countries[i].color || '#5b8dd6';
        this.colorCache[i] = c;
        this.colorCacheAlpha[i] = hexToRgba(c, 0.72);
      }
      this.provinceFill = new Array(this.world.meta.provinces.length);
    }
    this.dirtyStatic();
  }

  setLang(lang: Lang) { if (this.lang !== lang) { this.lang = lang; this.dirtyStatic(); } }
  setLayers(layers: Layers) { this.layers = layers; this.dirtyStatic(); }
  setShowLabels(v: boolean) { this.showLabels = v; this.dirtyStatic(); }
  setRoom(room: RoomInfo | null) { this.room = room; }
  setSelection(pid: number | null, unitId: number | null, pending: { from: number; to: number; kind: 'move' | 'attack' } | null) {
    if (this.selectedPid !== pid || this.selectedUnitId !== unitId || JSON.stringify(this.pendingOrder) !== JSON.stringify(pending)) {
      this.selectedPid = pid;
      this.selectedUnitId = unitId;
      this.pendingOrder = pending;
      this.dirtyStatic();
    }
  }
  setHover(pid: number | null) {
    if (this.hoverPid !== pid) { this.hoverPid = pid; this.dirtyStatic(); }
  }

  setView(view: PlayerView | null) {
    this.view = view;
    this.rebuildViewColors();
    this.dirtyStatic();
  }

  private rebuildViewColors() {
    const w = this.world;
    if (!w) return;
    const v = this.view;
    if (!v) {
      for (let i = 0; i < this.provinceFill.length; i++) this.provinceFill[i] = '';
      return;
    }
    const nCountry = w.meta.countries.length;
    const counts = new Array(nCountry).fill(0);
    for (let i = 0; i < v.provinces.length; i++) {
      const p = v.provinces[i];
      const c = p.controller < nCountry ? p.controller : 0;
      counts[c]++;
      const own = p.owner < nCountry ? p.owner : 0;
      const ctrl = p.controller < nCountry ? p.controller : 0;
      this.provinceFill[i] = this.colorCacheAlpha[own] + '|' + this.colorCacheAlpha[ctrl] + '|' + (own !== ctrl ? '1' : '0');
    }
    for (let c = 0; c < nCountry; c++) {
      this.countryMajority[c] = c;
      if (counts[c] === 0 && w.meta.provinces.length) {
        // leave base color for countries with no controller province
      }
    }
    // majority controller per original owner country
    const byOwner = new Map<number, Map<number, number>>();
    for (let i = 0; i < v.provinces.length; i++) {
      const p = v.provinces[i];
      let m = byOwner.get(p.owner);
      if (!m) { m = new Map(); byOwner.set(p.owner, m); }
      m.set(p.controller, (m.get(p.controller) || 0) + 1);
    }
    byOwner.forEach((m, owner) => {
      let best = owner, bestN = -1;
      m.forEach((cnt, ctrl) => { if (cnt > bestN) { bestN = cnt; best = ctrl; } });
      this.countryMajority[owner] = best;
    });
  }

  dirtyStatic() {
    this.staticDirty = true;
    this.lastInteraction = 0;
    this.interacting = false;
    if (this.settleTimer) { clearTimeout(this.settleTimer); this.settleTimer = null; }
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
    }, 170);
  }

  resize() {
    const parent = this.canvas.parentElement;
    const w = Math.max(1, parent ? parent.clientWidth : window.innerWidth);
    const h = Math.max(1, parent ? parent.clientHeight : window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, w < 720 ? 1.25 : 1.5);
    this.width = w; this.height = h; this.dpr = dpr;
    this.screenCssW = w; this.screenCssH = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.staticCanvas.width = this.canvas.width;
    this.staticCanvas.height = this.canvas.height;
    const fit = Math.min(w / 360, h / 172);
    this.minPpd = fit * 0.8;
    if (this.ppd < this.minPpd || !Number.isFinite(this.ppd)) this.ppd = fit * 0.94;
    this.maxPpd = Math.max(90, fit * 90);
    this.dirtyStatic();
  }

  fitWorld() {
    this.centerLon = 8;
    this.centerLat = 18;
    this.ppd = Math.min(this.width / 360, this.height / 172) * 0.94;
    if (this.ppd < this.minPpd) this.ppd = this.minPpd;
    this.dirtyStatic();
  }

  flyTo(lon: number, lat: number, targetPpd?: number) {
    this.centerLon = lon;
    this.centerLat = lat;
    if (targetPpd) this.ppd = Math.max(this.minPpd, Math.min(this.maxPpd, targetPpd));
    this.clampCamera();
    this.markCamera();
  }

  zoomBy(factor: number, anchorX = this.width / 2, anchorY = this.height / 2) {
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
    try { this.canvas.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
    this.pointers.set(ev.pointerId, p);
    this.dragMoved = 0;
    if (this.pointers.size === 1) {
      this.panLast = { ...p };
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
          // Zoom around moving center as well.
          this.pinchStart.cx = cx; this.pinchStart.cy = cy;
          this.pinchStart.dist = dist;
          this.pinchStart.ppd = this.ppd;
        }
        this.dragMoved += 10;
      } else if (this.panLast) {
        const dx = p.x - this.panLast.x;
        const dy = p.y - this.panLast.y;
        this.dragMoved += Math.abs(dx) + Math.abs(dy);
        if (this.dragMoved > 4) this.panBy(dx, dy);
        this.panLast = { ...p };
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
    const rings = w.loaded.detail ? w.lod2 : w.lod0;
    const n = w.meta.provinces.length;
    if (w.loaded.detail && w.lod2.length === n) {
      let best: number | null = null;
      let bestArea = Infinity;
      for (let i = 0; i < n; i++) {
        const b = w.provinceBBox;
        if (lon < b[i * 4] || lon > b[i * 4 + 2] || lat < b[i * 4 + 1] || lat > b[i * 4 + 3]) continue;
        const rs = w.lod2[i];
        if (rs && pointInRings(lon, lat, rs)) {
          const area = w.meta.provinces[i].area || 1;
          if (area < bestArea) { bestArea = area; best = i; }
        }
      }
      if (best !== null) return best;
      // fallback nearest centroid in screen space
      let nearest: number | null = null;
      let nd = 28;
      for (let i = 0; i < n; i++) {
        const p = w.meta.provinces[i];
        const [sx, sy] = this.toScreen(p.lon, p.lat);
        const d = Math.hypot(sx - x, sy - y);
        if (d < nd) { nd = d; nearest = i; }
      }
      return nearest;
    }
    // World zoom: find country via lod0 and pick a province of that country near tap.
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
      const interval = this.reducedMotion ? 1000 : 16;
      if (now - this.lastFrame < interval) return;
      this.lastFrame = now;
      this.draw(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() { cancelAnimationFrame(this.raf); }

  draw(now: number) {
    const ctx = this.ctx;
    const dpr = this.dpr;
    const interacting = this.interacting;
    let interim = false;
    if (this.staticDirty) {
      if (interacting && this.hasRendered) {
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
    if (this.view && this.layers.live) {
      this.renderLive(ctx, now, this.view);
    }
  }

  /** Cheap cached-frame transform while panning/zooming; full vector redraw settles after 150ms idle. */
  private drawInterim(ctx: CanvasRenderingContext2D) {
    const old = this.lastRender;
    const s = this.ppd / old.ppd;
    const tx = (old.centerLon - this.centerLon) * this.ppd + (this.width / 2) * (1 - s);
    const ty = (this.centerLat - old.centerLat) * this.ppd + (this.height / 2) * (1 - s);
    const dpr = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#07111f';
    ctx.fillRect(0, 0, this.staticCanvas.width, this.staticCanvas.height);
    ctx.imageSmoothingEnabled = false;
    if (Math.abs(s - 1) < 0.0001) {
      ctx.setTransform(1, 0, 0, 1, Math.round(tx * dpr), Math.round(ty * dpr));
    } else {
      ctx.setTransform(s, 0, 0, s, tx * dpr, ty * dpr);
    }
    ctx.drawImage(this.staticCanvas, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private renderStatic() {
    const ctx = this.staticCtx;
    const dpr = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#07111f';
    ctx.fillRect(0, 0, this.staticCanvas.width, this.staticCanvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawOcean(ctx);
    if (!this.world || !this.world.loaded.base) return;
    if (this.layers.seas) this.drawSeas(ctx);
    this.drawLand(ctx);
    if (this.layers.roads) this.drawGraphRoads(ctx);
    if (this.layers.seas) this.drawStraits(ctx);
    if (this.layers.points) this.drawPoints(ctx);
    if (this.layers.live && this.view) this.drawOccupationsAndBattlesStatic(ctx);
    if (this.showLabels) this.drawLabels(ctx);
  }

  private drawOcean(ctx: CanvasRenderingContext2D) {
    const { width: w, height: h } = this;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#071a2e');
    g.addColorStop(0.5, '#0a1e33');
    g.addColorStop(1, '#061424');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // subtle latitude/longitude graticule
    if (this.ppd > 2) {
      ctx.strokeStyle = 'rgba(90,150,210,0.08)';
      ctx.lineWidth = 1;
      const step = this.ppd > 18 ? 5 : 15;
      const tl = this.screenToLonLat(0, 0), br = this.screenToLonLat(w, h);
      const lon0 = Math.floor(tl.lon / step) * step;
      ctx.beginPath();
      for (let lon = lon0; lon <= br.lon + step; lon += step) {
        const x = this.toScreen(lon, 0)[0];
        ctx.moveTo(x, 0); ctx.lineTo(x, h);
      }
      const lat0 = Math.floor(br.lat / step) * step;
      for (let lat = lat0; lat <= tl.lat + step; lat += step) {
        if (Math.abs(lat) > 85) continue;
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
    ctx.fillStyle = 'rgba(22,92,150,0.22)';
    ctx.strokeStyle = 'rgba(90,175,235,0.2)';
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

  private drawLand(ctx: CanvasRenderingContext2D) {
    const w = this.world!;
    const v = this.view;
    const ppd = this.ppd;
    const useLod0 = ppd < 5.2 || !w.loaded.detail || !w.lod1.length;
    ctx.save();
    if (useLod0) {
      for (let cid = 0; cid < w.meta.countries.length; cid++) {
        const b = w.countryBBox;
        if (!this.inViewBBox(b[cid * 4], b[cid * 4 + 1], b[cid * 4 + 2], b[cid * 4 + 3])) continue;
        const rings = w.lod0[cid];
        if (!rings || !rings.length) continue;
        const ctrl = v ? this.countryMajority[cid] ?? cid : cid;
        const base = this.colorCache[cid] || '#5b8dd6';
        const fill = v ? hexToRgba(this.colorCache[ctrl] || base, 0.78) : hexToRgba(base, 0.78);
        this.traceRings(ctx, rings);
        ctx.fillStyle = fill;
        ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(7,17,31,0.85)';
        ctx.lineWidth = ppd < 2 ? 0.7 : 1.1;
        ctx.stroke();
        if (w.meta.countries[cid].disputed) {
          ctx.strokeStyle = 'rgba(230,180,90,0.65)';
          ctx.lineWidth = 0.9;
          ctx.setLineDash([3, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    } else {
      const lod = ppd >= 26 && w.lod2.length === w.meta.provinces.length ? w.lod2 : w.lod1;
      const detail = ppd >= 26;
      const n = w.meta.provinces.length;
      for (let pid = 0; pid < n; pid++) {
        const b = w.provinceBBox;
        if (!this.inViewBBox(b[pid * 4], b[pid * 4 + 1], b[pid * 4 + 2], b[pid * 4 + 3])) continue;
        const rings = lod[pid];
        if (!rings || !rings.length) continue;
        const m = w.meta.provinces[pid];
        let fill: string;
        let ownerColor = this.colorCache[m.c] || '#5b8dd6';
        if (v && v.provinces[pid]) {
          const ps = v.provinces[pid];
          const occ = ps.owner !== ps.controller;
          ownerColor = this.colorCache[ps.owner] || ownerColor;
          fill = hexToRgba(ownerColor, occ ? 0.72 : 0.76);
        } else {
          fill = hexToRgba(ownerColor, 0.76);
        }
        this.traceRings(ctx, rings);
        ctx.fillStyle = fill;
        ctx.fill('evenodd');
        if (v && v.provinces[pid] && v.provinces[pid].owner !== v.provinces[pid].controller) {
          const ps = v.provinces[pid];
          const ctrl = this.colorCache[ps.controller] || '#ffffff';
          ctx.save();
          this.traceRings(ctx, rings);
          ctx.clip('evenodd');
          const x0 = this.toScreen(b[pid * 4], b[pid * 4 + 3])[0];
          const y0 = this.toScreen(b[pid * 4], b[pid * 4 + 3])[1];
          const x1 = this.toScreen(b[pid * 4 + 2], b[pid * 4 + 1])[0];
          const y1 = this.toScreen(b[pid * 4 + 2], b[pid * 4 + 1])[1];
          ctx.strokeStyle = hexToRgba(ctrl, 0.72);
          ctx.lineWidth = Math.max(2, Math.min(4, ppd / 12));
          ctx.beginPath();
          const gap = 7;
          for (let d = x0 - (y1 - y0); d < x1 + 20; d += gap) {
            ctx.moveTo(d, y1); ctx.lineTo(d + (y1 - y0), y0);
          }
          ctx.stroke();
          ctx.restore();
        }
        if (this.layers.terrain) {
          const tc = TERRAIN_COLORS[m.terrain] || 'rgba(110,160,80,0.18)';
          this.traceRings(ctx, rings);
          ctx.fillStyle = tc;
          ctx.fill('evenodd');
        }
        this.traceRings(ctx, rings);
        ctx.strokeStyle = detail ? 'rgba(8,16,28,0.72)' : 'rgba(8,16,28,0.55)';
        ctx.lineWidth = detail ? Math.min(1.1, 0.35 + ppd / 70) : 0.5;
        ctx.stroke();
        if (m.disputed) {
          ctx.strokeStyle = 'rgba(235,185,95,0.75)';
          ctx.lineWidth = 0.9;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }
    // selection highlight
    if (this.selectedPid !== null && this.layers.provinces) {
      const pid = this.selectedPid;
      const lod = w.loaded.detail && w.lod1[pid] ? (this.ppd >= 26 && w.lod2[pid] ? w.lod2[pid] : w.lod1[pid]) : null;
      if (lod) {
        this.traceRings(ctx, lod);
        ctx.strokeStyle = 'rgba(255,221,120,0.95)';
        ctx.lineWidth = 3;
        ctx.shadowColor = 'rgba(255,205,90,0.9)';
        ctx.shadowBlur = 12;
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    if (this.hoverPid !== null && this.hoverPid !== this.selectedPid && w.loaded.detail && w.lod1[this.hoverPid]) {
      this.traceRings(ctx, w.lod1[this.hoverPid]);
      ctx.strokeStyle = 'rgba(255,255,255,0.38)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawGraphRoads(ctx: CanvasRenderingContext2D) {
    const w = this.world!;
    if (this.ppd < 4.5 || !w.graph.road.length) return;
    const pm = w.meta.provinces;
    const map = (pid: number) => this.toScreen(pm[pid].lon, pm[pid].lat);
    ctx.save();
    const roadAlpha = this.ppd > 12 ? 0.5 : 0.28;
    ctx.strokeStyle = `rgba(233,181,96,${roadAlpha})`;
    ctx.lineWidth = this.ppd > 12 ? 1.1 : 0.65;
    ctx.beginPath();
    for (const e of w.graph.road) {
      const a = pm[e[0]], b = pm[e[1]];
      if (!a || !b) continue;
      if (!this.inViewBBox(Math.min(a.lon, b.lon), Math.min(a.lat, b.lat), Math.max(a.lon, b.lon), Math.max(a.lat, b.lat))) continue;
      const [x1, y1] = map(e[0]); const [x2, y2] = map(e[1]);
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    }
    ctx.stroke();
    if (this.ppd >= 8) {
      ctx.strokeStyle = `rgba(110,190,235,${this.ppd > 16 ? 0.5 : 0.3})`;
      ctx.lineWidth = this.ppd > 16 ? 0.9 : 0.55;
      ctx.setLineDash(this.ppd > 16 ? [4, 3] : []);
      ctx.beginPath();
      for (const e of w.graph.rail) {
        const a = pm[e[0]], b = pm[e[1]];
        if (!a || !b) continue;
        if (!this.inViewBBox(Math.min(a.lon, b.lon), Math.min(a.lat, b.lat), Math.max(a.lon, b.lon), Math.max(a.lat, b.lat))) continue;
        const [x1, y1] = map(e[0]); const [x2, y2] = map(e[1]);
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (this.ppd >= 12 && w.rivers.length) {
      ctx.strokeStyle = 'rgba(70,150,210,0.34)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      for (const r of w.rivers) {
        for (const line of r.l) {
          if (line.length < 4) continue;
          const first = this.toScreen(line[0], line[1]);
          const last = this.toScreen(line[line.length - 2], line[line.length - 1]);
          if (!this.pointNearView(first[0], first[1]) && !this.pointNearView(last[0], last[1])) continue;
          for (let i = 0; i + 1 < line.length; i += 2) {
            const [x, y] = this.toScreen(line[i], line[i + 1]);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
        }
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  private pointNearView(x: number, y: number): boolean {
    return x > -200 && x < this.width + 200 && y > -200 && y < this.height + 200;
  }

  private drawStraits(ctx: CanvasRenderingContext2D) {
    const w = this.world!;
    if (!w.graph.straits.length) return;
    ctx.save();
    for (const s of w.graph.straits) {
      if (!this.inViewBBox(s.lon - 2, s.lat - 2, s.lon + 2, s.lat + 2)) continue;
      const [x, y] = this.toScreen(s.lon, s.lat);
      if (!this.pointNearView(x, y)) continue;
      ctx.fillStyle = 'rgba(255,176,80,0.92)';
      ctx.strokeStyle = 'rgba(20,30,45,0.9)';
      ctx.lineWidth = 1;
      const r = this.ppd > 12 ? 5 : 3.5;
      ctx.beginPath();
      ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
      ctx.fill(); ctx.stroke();
      if (this.showLabels && this.ppd >= 3) {
        this.drawPill(ctx, x, y - 10, this.lang === 'fa' ? s.fa : s.name, 'rgba(255,190,100,0.95)', 9.5, true);
      }
    }
    ctx.restore();
  }

  private drawPoints(ctx: CanvasRenderingContext2D) {
    const w = this.world!;
    if (!w.loaded.detail || !w.points) return;
    ctx.save();
    const ppd = this.ppd;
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
      ctx.strokeStyle = 'rgba(6,14,24,0.85)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
    };
    if (ppd >= 5) {
      for (const p of w.points.ports) {
        drawSymbol(p.lon, p.lat, '#5fd0ff', 'diamond', ppd > 14 ? 3.4 : 2.3);
      }
    }
    if (ppd >= 10) {
      for (const a of w.points.airports) drawSymbol(a.lon, a.lat, '#d9e6f2', 'circle', ppd > 20 ? 2.5 : 1.8);
    }
    if (ppd >= 9) {
      const catColors: Record<string, string> = {
        oil: '#f0b44c', gas: '#7ed6ff', mine: '#d79a67', nuclear: '#ff6b6b',
        base: '#b8c4d4', naval: '#5b9fff', space: '#c58aff', dam: '#7fe0c0', industrial: '#ffd166',
      };
      for (const c of w.points.curated) {
        const col = catColors[c.cat] || '#ffd166';
        const shape = c.cat === 'oil' || c.cat === 'gas' ? 'diamond' : c.cat === 'nuclear' ? 'star' : c.cat === 'mine' ? 'square' : 'triangle';
        drawSymbol(c.lon, c.lat, col, shape, ppd > 18 ? 4.2 : 3);
      }
    }
    // capitals always visible as gold stars
    for (let cid = 0; cid < w.meta.countries.length; cid++) {
      const c = w.meta.countries[cid];
      const cap = c.capital !== null && c.capital !== undefined ? w.meta.provinces[c.capital] : null;
      const lon = cap ? cap.lon : c.lon, lat = cap ? cap.lat : c.lat;
      if (ppd < 3 && c.tier > 2) continue;
      drawSymbol(lon, lat, '#ffd166', 'star', ppd >= 12 ? 4.6 : 3.2);
    }
    ctx.restore();
  }

  private drawOccupationsAndBattlesStatic(ctx: CanvasRenderingContext2D) {
    // Reserved for static front glow; live overlay draws animated battle rings.
  }

  // ---------- Labels ----------
  private drawPill(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, color: string, size: number, center = false) {
    ctx.save();
    ctx.font = `600 ${size}px Vazirmatn, system-ui, sans-serif`;
    ctx.direction = this.lang === 'fa' ? 'rtl' : 'ltr';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width + 12;
    const h = size + 7;
    const x0 = center ? x - w / 2 : x;
    const y0 = y - h / 2;
    ctx.fillStyle = 'rgba(5,14,25,0.72)';
    this.roundRect(ctx, x0, y0, w, h, 4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(120,170,220,0.22)';
    ctx.lineWidth = 0.7;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillText(text, x0 + w / 2, y + 0.5);
    ctx.restore();
  }

  private roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  private drawLabels(ctx: CanvasRenderingContext2D) {
    const w = this.world!;
    if (!w) return;
    const v = this.view;
    const ppd = this.ppd;
    const area = this.width * this.height;
    const maxLabels = this.width < 600 ? Math.min(24, Math.max(10, Math.floor(area / 13000))) : Math.min(70, Math.max(22, Math.floor(area / 17000)));
    const boxes: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
    const fits = (cx: number, cy: number, tw: number, th: number): boolean => {
      const x0 = cx - tw / 2, y0 = cy - th / 2, x1 = cx + tw / 2, y1 = cy + th / 2;
      if (x1 < 0 || y1 < 0 || x0 > this.width || y0 > this.height) return false;
      for (const b of boxes) {
        if (!(x1 + 3 < b.x0 || x0 - 3 > b.x1 || y1 + 2 < b.y0 || y0 - 2 > b.y1)) return false;
      }
      return true;
    };
    const add = (c: LabelCandidate) => {
      if (boxes.length >= maxLabels) return;
      const [x, y] = this.toScreen(c.lon, c.lat);
      const size = c.kind === 'country' ? (ppd < 2.5 ? 10 : 11.5) : c.kind === 'capital' ? 11 : c.kind === 'sea' ? 10 : 10;
      const fontKey = `${c.kind === 'country' ? '700' : c.kind === 'capital' ? '700' : '500'} ${size}`;
      const twKey = `${this.lang}|${fontKey}|${c.text}`;
      let tw = this.labelWidthCache.get(twKey);
      if (tw === undefined) {
        ctx.font = `${fontKey}px Vazirmatn, system-ui, sans-serif`;
        tw = ctx.measureText(c.text).width + (c.kind === 'country' ? 8 : 10);
        if (this.labelWidthCache.size > 4000) this.labelWidthCache.clear();
        this.labelWidthCache.set(twKey, tw);
      }
      const th = size + 7;
      if (!fits(x, y, tw, th)) return;
      boxes.push({ x0: x - tw / 2, y0: y - th / 2, x1: x + tw / 2, y1: y + th / 2 });
      ctx.save();
      ctx.direction = this.lang === 'fa' ? 'rtl' : 'ltr';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (c.kind === 'country') {
        ctx.font = `700 ${size}px Vazirmatn, system-ui, sans-serif`;
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(4,12,22,0.85)';
        ctx.strokeText(c.text, x, y);
        ctx.fillStyle = 'rgba(245,250,255,0.95)';
        ctx.fillText(c.text, x, y);
      } else {
        ctx.fillStyle = c.kind === 'sea' ? 'rgba(5,14,25,0.5)' : 'rgba(5,14,25,0.66)';
        this.roundRect(ctx, x - tw / 2, y - th / 2, tw, th, 4);
        ctx.fill();
        if (c.kind === 'capital') {
          ctx.strokeStyle = 'rgba(255,209,102,0.55)';
          ctx.lineWidth = 0.7;
          ctx.stroke();
        }
        ctx.fillStyle = c.color || (c.kind === 'sea' ? 'rgba(140,200,240,0.75)' : 'rgba(235,244,252,0.92)');
        ctx.fillText(c.text, x, y + 0.5);
      }
      ctx.restore();
    };

    // 1) Sea names at wide zoom.
    if (ppd < 9 && w.seas && w.seas.length) {
      const seas = [...w.seas]
        .filter((s) => s.class === 'ocean' || s.class === 'sea' || s.class === 'gulf' || s.class === 'bay')
        .sort((a, b) => (b.polys?.length || 0) - (a.polys?.length || 0))
        .slice(0, 24);
      for (const s of seas) add({ lon: s.lon, lat: s.lat, text: this.lang === 'fa' ? s.fa : s.name, priority: 1, kind: 'sea', color: 'rgba(130,195,235,0.7)' });
    }
    // 2) Country names.
    const countryCands: LabelCandidate[] = [];
    for (let cid = 0; cid < w.meta.countries.length; cid++) {
      const c = w.meta.countries[cid];
      if (!w.meta.countries[cid].provinceCount && !w.countryBBox.length) continue;
      if (ppd >= 12) continue;
      const cap = c.capital !== null && c.capital !== undefined ? w.meta.provinces[c.capital] : null;
      const lon = cap ? cap.lon : c.lon, lat = cap ? cap.lat : c.lat;
      const priority = (c.tier <= 2 ? 100000 : c.tier === 3 ? 40000 : 12000) + Math.log10(Math.max(1, c.pop)) * 2000 + (c.capital !== null ? 5000 : 0);
      countryCands.push({ lon, lat, text: countryName(c, this.lang), priority, kind: 'country' });
    }
    countryCands.sort((a, b) => b.priority - a.priority);
    for (const c of countryCands) add(c);

    // 3) Capitals/cities.
    if (ppd >= 5 && w.loaded.detail && w.points) {
      const cities = [...w.points.cities]
        .filter((c) => {
          if (!this.inViewBBox(c.lon - 2, c.lat - 2, c.lon + 2, c.lat + 2)) return false;
          return c.cap || (ppd >= 11 && c.pop > 300000) || (ppd >= 22 && c.pop > 50000);
        })
        .sort((a, b) => (Number(b.cap) - Number(a.cap)) * 1e9 + b.pop - a.pop)
        .slice(0, ppd > 20 ? 70 : 30);
      for (const c of cities) {
        add({
          lon: c.lon, lat: c.lat, text: this.lang === 'fa' ? (c.fa || c.n) : c.n,
          priority: c.cap ? 1e8 : c.pop, kind: c.cap ? 'capital' : 'city',
          color: c.cap ? '#ffe0a0' : 'rgba(228,238,248,0.92)',
        });
      }
    }
    // 4) Province names at region zoom.
    if (ppd >= 8) {
      const provs = [...w.meta.provinces]
        .filter((p) => this.inViewBBox(p.lon - 1, p.lat - 1, p.lon + 1, p.lat + 1))
        .sort((a, b) => b.pop - a.pop)
        .slice(0, ppd > 25 ? 60 : 26);
      for (const p of provs) {
        add({ lon: p.lon, lat: p.lat, text: this.lang === 'fa' ? p.fa : p.name, priority: p.pop, kind: 'province', color: 'rgba(205,222,238,0.82)' });
      }
    }
    // 5) Curated point labels at close zoom.
    if (ppd >= 14 && w.loaded.detail && w.points) {
      for (const c of w.points.curated) {
        if (!this.inViewBBox(c.lon - 1, c.lat - 1, c.lon + 1, c.lat + 1)) continue;
        add({ lon: c.lon, lat: c.lat, text: this.lang === 'fa' ? c.fa : c.name, priority: 10, kind: 'city', color: '#ffd88a' });
      }
    }
    // 6) Player country / selected province label accent.
    if (v && v.your_country !== null && ppd < 10) {
      const c = w.meta.countries[v.your_country];
      if (c) {
        const text = this.lang === 'fa' ? `★ ${c.fa}` : `★ ${c.name}`;
        add({ lon: c.lon, lat: c.lat, text, priority: 2e9, kind: 'capital', color: '#ffe3a3' });
      }
    }
  }

  // ---------- Live layer ----------
  private provincePos(pid: number): [number, number] {
    const p = this.world!.meta.provinces[pid];
    return this.toScreen(p.lon, p.lat);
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
    // trade routes
    for (const tr of v.trade_routes) {
      if (!tr.active) continue;
      const a = w.meta.provinces[tr.from], b = w.meta.provinces[tr.to];
      if (!a || !b) continue;
      if (!this.inViewBBox(Math.min(a.lon, b.lon), Math.min(a.lat, b.lat), Math.max(a.lon, b.lon), Math.max(a.lat, b.lat))) continue;
      const [x1, y1] = this.toScreen(a.lon, a.lat);
      const [x2, y2] = this.toScreen(b.lon, b.lat);
      if (!this.pointNearView(x1, y1) && !this.pointNearView(x2, y2)) continue;
      ctx.save();
      ctx.strokeStyle = 'rgba(100,225,185,0.42)';
      ctx.lineWidth = this.ppd > 8 ? 1.4 : 0.9;
      ctx.setLineDash([6, 8]);
      ctx.lineDashOffset = -((tSec * 18) % 14);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      const mx = (x1 + x2) / 2 + (y2 - y1) * 0.12;
      const my = (y1 + y2) / 2 - (x2 - x1) * 0.12;
      ctx.quadraticCurveTo(mx, my, x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
    // battles
    for (const b of v.battles) {
      const [x, y] = this.provincePos(b.pid);
      if (!this.pointNearView(x, y)) continue;
      const pulse = this.reducedMotion ? 1 : 1 + 0.18 * Math.sin(tSec * 5 + b.pid);
      const col = this.colorCache[b.attacker] || '#ff7b5a';
      ctx.save();
      ctx.strokeStyle = 'rgba(255,120,70,0.35)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, 18 * pulse, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(35,10,10,0.72)';
      ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.fill();
      // progress ring (battle.control) or occupation bar when defenders==0
      ctx.strokeStyle = '#ffb054';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, 12, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, Math.max(0, b.control / 100)));
      ctx.stroke();
      // crossed swords marker
      ctx.strokeStyle = '#ffe1c2';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(x - 4, y - 4); ctx.lineTo(x + 4, y + 4);
      ctx.moveTo(x + 4, y - 4); ctx.lineTo(x - 4, y + 4);
      ctx.stroke();
      if (this.ppd >= 4) {
        ctx.font = '700 10px Vazirmatn, system-ui, sans-serif';
        ctx.direction = this.lang === 'fa' ? 'rtl' : 'ltr';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffd6ad';
        const label = `${Math.round(b.control)}%`;
        ctx.fillText(label, x, y + 25);
      }
      ctx.restore();
    }
    // units
    const ownerMap = v.countries;
    for (const u of v.units) {
      const [x, y] = this.unitPos(u);
      if (!this.pointNearView(x, y)) continue;
      const own = v.your_country !== null && u.owner === v.your_country;
      const allied = v.your_country !== null && v.alliances.some(([a, b]) => (a === v.your_country && b === u.owner) || (b === v.your_country && a === u.owner));
      const col = this.colorCache[u.owner] || '#ccd6e4';
      const radius = own ? 8.5 : 7;
      ctx.save();
      if (u.id === this.selectedUnitId) {
        const pulse = this.reducedMotion ? 1 : 1 + 0.2 * Math.sin(tSec * 6);
        ctx.strokeStyle = 'rgba(255,225,130,0.9)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, (radius + 5) * pulse, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = 'rgba(4,10,18,0.85)';
      ctx.beginPath(); ctx.arc(x, y, radius + 1.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = hexToRgba(col, own || allied ? 0.95 : 0.85);
      ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = own ? '#fff1c2' : allied ? '#a7ffd8' : '#ff8a7a';
      ctx.lineWidth = own ? 1.8 : 1.2;
      ctx.stroke();
      // kind glyph
      ctx.fillStyle = '#06101c';
      ctx.strokeStyle = '#06101c';
      ctx.lineWidth = 1.6;
      if (u.kind === 'armor') {
        ctx.fillRect(x - 3.2, y - 3.2, 6.4, 6.4);
      } else if (u.kind === 'infantry') {
        ctx.beginPath(); ctx.arc(x, y, 2.2, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.moveTo(x, y + 2); ctx.lineTo(x, y + 4.5); ctx.stroke();
      } else if (u.kind === 'artillery') {
        ctx.beginPath(); ctx.moveTo(x, y - 4); ctx.lineTo(x + 4, y + 3); ctx.lineTo(x - 4, y + 3); ctx.closePath(); ctx.fill();
      } else {
        ctx.beginPath(); ctx.moveTo(x, y - 4.5); ctx.lineTo(x + 4, y + 3.5); ctx.lineTo(x, y + 1.5); ctx.lineTo(x - 4, y + 3.5); ctx.closePath(); ctx.fill();
      }
      // strength bar
      ctx.fillStyle = 'rgba(6,12,20,0.75)';
      ctx.fillRect(x - 7, y + radius + 2, 14, 2.4);
      ctx.fillStyle = u.strength > 60 ? '#7ee08a' : u.strength > 30 ? '#ffd166' : '#ff6b6b';
      ctx.fillRect(x - 7, y + radius + 2, 14 * Math.max(0, Math.min(1, u.strength / 100)), 2.4);
      if (u.state === 'moving' || u.state === 'attacking' || u.state === 'retreating') {
        if (u.route && u.route.length >= 2) {
          const [tx, ty] = this.provincePos(u.route[Math.min(u.route.length - 1, u.route_idx + 1)]);
          ctx.strokeStyle = 'rgba(255,220,140,0.65)';
          ctx.lineWidth = 1.3;
          ctx.setLineDash([4, 4]);
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      ctx.restore();
    }
    // pending order arrow
    if (this.pendingOrder) {
      const fromPid = this.pendingOrder.from;
      const toPid = this.pendingOrder.to;
      const a = w.meta.provinces[fromPid], b = w.meta.provinces[toPid];
      if (a && b) {
        const [x1, y1] = this.toScreen(a.lon, a.lat);
        const [x2, y2] = this.toScreen(b.lon, b.lat);
        const isAttack = this.pendingOrder.kind === 'attack';
        ctx.save();
        ctx.strokeStyle = isAttack ? 'rgba(255,110,90,0.95)' : 'rgba(255,220,120,0.95)';
        ctx.fillStyle = ctx.strokeStyle;
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 6]);
        ctx.lineDashOffset = -((tSec * 28) % 14);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        const mx = (x1 + x2) / 2 + (y2 - y1) * 0.18;
        const my = (y1 + y2) / 2 - (x2 - x1) * 0.18;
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
    }
  }

  dispose() {
    this.stop();
    if (this.settleTimer) clearTimeout(this.settleTimer);
    for (const [name, fn] of this.boundHandlers) this.canvas.removeEventListener(name, fn);
    this.boundHandlers = [];
  }
}

export type { Battle, ProvinceState };
