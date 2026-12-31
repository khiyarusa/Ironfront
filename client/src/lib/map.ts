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
import * as TerrainMap from './map/terrain';
export { defaultLayers };
export type { Layers, MapCallbacks };

interface RingMeta { minLon: number; maxLon: number; minLat: number; maxLat: number; }
const ringMetaCache = new WeakMap<number[], RingMeta>();
function ringMeta(ring: number[]): RingMeta {
  let m = ringMetaCache.get(ring);
  if (m) return m;
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (let i = 0; i + 1 < ring.length; i += 2) {
    const lon = ring[i], lat = ring[i + 1];
    if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
  }
  m = { minLon, maxLon, minLat, maxLat };
  ringMetaCache.set(ring, m);
  return m;
}

// World framing: exclude the empty polar ocean/Antarctica band and frame the
// inhabited land belt so land fills the screen sensibly on mobile and desktop.
const WORLD_MIN_LAT = -57;
const WORLD_MAX_LAT = 83;
const WORLD_LAT_SPAN = WORLD_MAX_LAT - WORLD_MIN_LAT;
const WORLD_CENTER_LAT = (WORLD_MIN_LAT + WORLD_MAX_LAT) / 2;
const WORLD_CENTER_LON = 20;

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const lig = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lig - c / 2;
  let r = 0, g = 0, b = 0;
  if (hue < 60) { r = c; g = x; }
  else if (hue < 120) { r = x; g = c; }
  else if (hue < 180) { g = c; b = x; }
  else if (hue < 240) { g = x; b = c; }
  else if (hue < 300) { r = x; b = c; }
  else { r = c; b = x; }
  const hex = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export class MapRenderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  staticCanvas: HTMLCanvasElement;
  staticCtx: CanvasRenderingContext2D;
  envCanvas: HTMLCanvasElement;
  envCtx: CanvasRenderingContext2D;
  baseCanvas: HTMLCanvasElement;
  baseCtx: CanvasRenderingContext2D;
  baseDirty = true;
  envReady = false;
  envKey = '';
  envAt = 0;
  world: WorldData | null = null;
  view: PlayerView | null = null;
  lang: Lang = 'fa';
  layers: Layers = { ...defaultLayers };
  showLabels = true;
  reducedMotion = false;
  colorBlindMode = false;

  centerLon = WORLD_CENTER_LON;
  centerLat = WORLD_CENTER_LAT;
  ppd = 4;
  minPpd = 1;
  maxPpd = 130;
  width = 800;
  height = 600;
  dpr = 1;
  envScale = 0.5;
  screenCssW = 800;
  screenCssH = 600;
  qualityTier: 'high' | 'medium' | 'low' = 'low';
  qualityLevel = 1;
  lowPower = true;
  envFrameInterval = 125;
  maxLabels = 26;
  private viewMinLat = -90;
  private viewMaxLat = 90;
  private viewHalfLon = 180;
  private frameEma = 16.7;
  private slowFrames = 0;
  private fastFrames = 0;
  private autoReduced = false;
  renderFrames = 0;
  lastFrameMs = 16.7;
  staticMsEma = 0;
  liveMsEma = 0;
  envMsEma = 0;
  drawMsEma = 0;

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
  private colorTint: string[] = [];
  private colorLow: string[] = [];
  private colorLine: string[] = [];
  private colorHi: string[] = [];
  private landPattern: CanvasPattern | null = null;
  terrainCanvas: HTMLCanvasElement | null = null;
  oceanCanvas: HTMLCanvasElement | null = null;
  terrainKey = '';
  private lastProvSig = '';
  private lastCountrySig = '';
  private pulses = new Map<number, number>();
  lastLabelStats = { total: 0, owned: 0, unclaimed: 0, ppd: 0 };
  lastLabelBoxes: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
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
  private eventTarget: HTMLElement;
  private rootEl: HTMLElement | null;
  private interimActive = false;
  private lastLiveDraw = 0;
  private forceLive = false;
  private lastTransformKey = '';
  callbacks: MapCallbacks;

  constructor(canvas: HTMLCanvasElement, callbacks: MapCallbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.staticCanvas = document.createElement('canvas');
    this.staticCtx = this.staticCanvas.getContext('2d', { alpha: false })!;
    this.envCanvas = document.createElement('canvas');
    this.envCtx = this.envCanvas.getContext('2d')!;
    this.baseCanvas = document.createElement('canvas');
    this.baseCtx = this.baseCanvas.getContext('2d', { alpha: false })!;
    this.callbacks = callbacks;
    this.landPattern = this.makeLandPattern();
    this.eventTarget = canvas.parentElement || canvas;
    this.rootEl = canvas.closest('.map-root') as HTMLElement | null;
    try { this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { this.reducedMotion = false; }
    this.detectCapability();
    this.resize();
    this.attachEvents();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas.parentElement || canvas);
  }

  private makeLandPattern(): CanvasPattern | null {
    try {
      const c = document.createElement('canvas');
      c.width = 72; c.height = 72;
      const p = c.getContext('2d');
      if (!p) return null;
      let seed = 20261231;
      const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
      // Subtle grain + soft relief strokes give every country a printed-map texture
      // instead of a flat fill. The tile is tiny and generated once at startup.
      for (let i = 0; i < 230; i++) {
        const x = rnd() * 72, y = rnd() * 72, r = 0.35 + rnd() * 0.95;
        const light = rnd() > 0.46;
        p.fillStyle = light ? `rgba(255,255,255,${(0.07 + rnd() * 0.09).toFixed(3)})` : `rgba(4,18,34,${(0.06 + rnd() * 0.09).toFixed(3)})`;
        p.beginPath(); p.arc(x, y, r, 0, Math.PI * 2); p.fill();
      }
      p.lineWidth = 0.6;
      for (let i = 0; i < 26; i++) {
        const x = rnd() * 72, y = rnd() * 72, len = 5 + rnd() * 12;
        p.strokeStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.055)' : 'rgba(5,20,36,0.065)';
        p.beginPath(); p.moveTo(x, y); p.lineTo(x + len * 0.55, y - len); p.stroke();
      }
      return this.staticCtx.createPattern(c, 'repeat');
    } catch { return null; }
  }

  detectCapability() {
    const cores = (navigator as any).hardwareConcurrency || 4;
    const mem = (navigator as any).deviceMemory || 4;
    const small = Math.min(window.innerWidth || 800, window.innerHeight || 600) < 720;
    this.lowPower = small || cores <= 4 || mem <= 4;
    this.qualityTier = this.lowPower ? 'low' : 'high';
    this.qualityLevel = this.lowPower ? 1 : 2;
    this.maxLabels = this.lowPower ? 24 : 64;
    this.envFrameInterval = this.lowPower ? 420 : 120;
  }

  setAutoReduced(v: boolean) {
    this.autoReduced = v;
    this.qualityLevel = v ? 0 : (this.lowPower ? 1 : 2);
    if (this.envCtx) {
      this.envKey = '';
      this.dirtyStatic();
    }
  }

  getRenderStats() {
    return {
      qualityTier: this.qualityTier,
      qualityLevel: this.qualityLevel,
      lowPower: this.lowPower,
      autoReduced: this.autoReduced,
      dpr: this.dpr,
      width: this.width, height: this.height,
      ppd: +this.ppd.toFixed(3),
      centerLon: +this.centerLon.toFixed(3), centerLat: +this.centerLat.toFixed(3),
      minPpd: +this.minPpd.toFixed(3),
      worldHeightPx: Math.round(WORLD_LAT_SPAN * this.ppd),
      worldWidthPx: Math.round(360 * this.ppd),
      fillsViewport: WORLD_LAT_SPAN * this.ppd >= this.height - 1 && (360 * this.ppd >= this.width - 1),
      antarcticaVisible: this.viewMinLat <= -60,
      worldMinLat: +this.viewMinLat.toFixed(2),
      worldMaxLat: +this.viewMaxLat.toFixed(2),
      worldCenterLat: +this.centerLat.toFixed(2),
      worldFrameSpan: WORLD_LAT_SPAN,
      labels: { ...this.lastLabelStats },
      frameEmaMs: +this.frameEma.toFixed(2),
      renderFrames: this.renderFrames,
      staticMs: +this.staticMsEma.toFixed(2),
      liveMs: +this.liveMsEma.toFixed(2),
      envMs: +this.envMsEma.toFixed(2),
      drawMs: +this.drawMsEma.toFixed(2),
      ...TerrainMap.terrainTextureStats(this),
    };
  }

  private adaptQuality(frameMs: number) {
    if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 500) return;
    this.lastFrameMs = frameMs;
    this.frameEma = this.frameEma * 0.9 + frameMs * 0.1;
    if (this.frameEma > 20.5) {
      this.slowFrames++; this.fastFrames = 0;
      if (this.slowFrames >= 18 && this.qualityLevel > 0 && !this.autoReduced) {
        this.qualityLevel = Math.max(0, this.qualityLevel - 1);
        if (this.qualityLevel === 0) { this.envFrameInterval = 280; this.maxLabels = 18; }
        this.slowFrames = 0;
        this.envKey = '';
      }
    } else if (this.frameEma < 13.5) {
      this.fastFrames++; this.slowFrames = 0;
      if (this.fastFrames >= 120 && this.qualityLevel < (this.lowPower ? 1 : 2) && !this.autoReduced) {
        this.qualityLevel = Math.min(this.lowPower ? 1 : 2, this.qualityLevel + 1);
        this.fastFrames = 0;
        this.envKey = '';
      }
    } else { this.slowFrames = 0; this.fastFrames = 0; }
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
    this.colorTint = new Array(n);
    this.colorLow = new Array(n);
    this.colorLine = new Array(n);
    this.colorHi = new Array(n);
    // Rich, varied political palette: each country gets its own stable hue from a golden-angle
    // spread + saturation/lightness jitter, so the 258 countries never collapse to a small
    // repeated swatch set and no fill is flat.
    const CB = ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9', '#D55E00', '#F0E442', '#8C8C8C'];
    for (let i = 0; i < n; i++) {
      const metaC = w.meta.countries[i] as any;
      let c: string;
      if (this.colorBlindMode) {
        c = CB[i % CB.length];
      } else if (metaC.id === 'ATA' || metaC.iso2 === 'AQ') {
        // Antarctica stays a muted icy slate if a player pans far south; the default
        // world frame keeps it out of view, so no pale band sits under the map.
        c = '#7fa3b5';
      } else {
        const key = `${metaC.id || ''}|${metaC.iso2 || ''}|${metaC.name || i}`;
        let h = 2166136261 >>> 0;
        for (let k = 0; k < key.length; k++) { h ^= key.charCodeAt(k); h = Math.imul(h, 16777619) >>> 0; }
        // Golden-angle spread keeps neighbours distinct; hash adds stable per-country variation.
        const hue = (i * 137.508 + (h % 29) - 14 + 360) % 360;
        const sat = 50 + ((h >>> 7) % 21);
        const lig = 45 + ((h >>> 15) % 17);
        c = hslToHex(hue, sat, lig);
      }
      this.colorHex[i] = c;
      this.colorFill[i] = hexToRgba(c, 0.95);
      // Translucent political wash drawn over the biome/relief texture: ownership colors
      // stay distinct while the terrain underneath remains visible.
      this.colorTint[i] = hexToRgba(c, 0.58);
      this.colorLow[i] = hexToRgba(c, 0.32);
      this.colorLine[i] = shadeHex(c, 0.54);
      this.colorHi[i] = hexToRgba(shadeHex(c, 1.26), 0.74);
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
      this.forceLive = true;
      this.dirtyStatic();
    }
  }
  setHover(pid: number | null) { if (this.hoverPid !== pid) { this.hoverPid = pid; this.dirtyStatic(); } }
  setDraftPlan(d: { kind: string; from: number | null; to: number | null } | null) { this.draftPlan = d; this.forceLive = true; }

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
    this.forceLive = true;
    if (changed) this.dirtyStatic();
  }

  pulseProvince(pid: number) {
    this.pulses.set(pid, performance.now());
    this.forceLive = true;
  }

  getLabelStats() {
    return { ...this.lastLabelStats };
  }

  dirtyStatic() {
    // Data/view changes mark the static layer dirty but never cancel an in-flight camera
    // gesture; the next settled frame picks them up without stuttering a drag/pinch.
    this.staticDirty = true;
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
    }, 220);
  }

  resize() {
    const parent = this.canvas.parentElement;
    const w = Math.max(1, parent ? parent.clientWidth : window.innerWidth);
    const h = Math.max(1, parent ? parent.clientHeight : window.innerHeight);
    const first = this.width === 800 && this.height === 600;
    this.detectCapability();
    // Weak phones render at a 0.75x backing store (CSS stays full-size, canvas cost drops
    // ~44% and frame pacing holds 50+ fps); stronger screens get a crisp 1.35x cap.
    const dprCap = this.qualityTier === 'low' ? 0.75 : 1.35;
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    this.width = w; this.height = h; this.dpr = dpr;
    this.screenCssW = w; this.screenCssH = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.staticCanvas.width = this.canvas.width;
    this.staticCanvas.height = this.canvas.height;
    // Environment/weather layer is cached at reduced resolution on weak phones.
    this.envScale = this.qualityTier === 'low' ? 0.5 : 0.75;
    this.envCanvas.width = Math.max(1, Math.round(this.canvas.width * this.envScale));
    this.envCanvas.height = Math.max(1, Math.round(this.canvas.height * this.envScale));
    this.baseCanvas.width = this.canvas.width;
    this.baseCanvas.height = this.canvas.height;
    this.baseDirty = true;
    this.envReady = false;
    this.envKey = '';
    this.clearInterimTransform();
    this.hasRendered = false;
    // Cover fit over the inhabited land belt (no Antarctica band / polar ocean waste):
    // the map always fills the whole viewport, latitude is clamped to the land frame,
    // and longitude wraps seamlessly on narrow portrait screens.
    const cover = Math.max(w / 360, h / WORLD_LAT_SPAN);
    this.minPpd = cover;
    this.maxPpd = Math.max(120, cover * 46);
    if (first || this.ppd < this.minPpd || this.ppd > this.maxPpd || !Number.isFinite(this.ppd)) {
      this.ppd = cover;
      this.centerLon = WORLD_CENTER_LON;
      this.centerLat = WORLD_CENTER_LAT;
    }
    this.clampCamera();
    this.dirtyStatic();
  }

  fitWorld(animated = true) {
    // Frame the land belt edge-to-edge: full width cover, latitude cropped above
    // Antarctica and below the high Arctic, with seamless longitude wrap.
    const target = Math.max(this.width / 360, this.height / WORLD_LAT_SPAN);
    if (animated && !this.reducedMotion) {
      this.flyTo(WORLD_CENTER_LON, WORLD_CENTER_LAT, target, 520);
    } else {
      this.anim = null;
      this.inertia.active = false;
      this.interacting = false;
      if (this.settleTimer) { clearTimeout(this.settleTimer); this.settleTimer = null; }
      this.centerLon = WORLD_CENTER_LON;
      this.centerLat = WORLD_CENTER_LAT;
      this.ppd = target;
      this.clampCamera();
      this.clearInterimTransform();
      this.dirtyStatic();
    }
  }

  flyTo(lon: number, lat: number, targetPpd?: number, duration = 520) {
    const ppd = targetPpd ? Math.max(this.minPpd, Math.min(this.maxPpd, targetPpd)) : this.ppd;
    if (this.reducedMotion || duration <= 0) {
      this.anim = null;
      this.inertia.active = false;
      this.interacting = false;
      if (this.settleTimer) { clearTimeout(this.settleTimer); this.settleTimer = null; }
      this.centerLon = lon;
      this.centerLat = lat;
      this.ppd = ppd;
      this.clampCamera();
      this.clearInterimTransform();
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
    this.ppd = Math.max(this.minPpd, Math.min(this.maxPpd, this.ppd));
    // Bounded pan: the viewport stays inside the framed land belt (no polar emptiness).
    const halfLat = this.height / (2 * this.ppd);
    const minCenter = WORLD_MIN_LAT + halfLat;
    const maxCenter = WORLD_MAX_LAT - halfLat;
    if (minCenter <= maxCenter) this.centerLat = Math.max(minCenter, Math.min(maxCenter, this.centerLat));
    else this.centerLat = WORLD_CENTER_LAT;
    // Longitude wraps seamlessly; normalizing the center keeps numbers stable.
    this.centerLon = ((this.centerLon + 180) % 360 + 360) % 360 - 180;
    this.updateViewBounds();
  }

  // Used by the audit to prove land fills the framed world view on every device.
  worldLandCoverage(samplesX = 16, samplesY = 22): number {
    const w = this.world;
    if (!w || !w.lod0 || !w.lod0.length) return 0;
    let land = 0, total = 0;
    for (let iy = 0; iy < samplesY; iy++) {
      for (let ix = 0; ix < samplesX; ix++) {
        const x = ((ix + 0.5) / samplesX) * this.width;
        const y = ((iy + 0.5) / samplesY) * this.height;
        const { lon, lat } = this.screenToLonLat(x, y);
        let inside = false;
        for (let cid = 0; cid < w.meta.countries.length && cid < w.lod0.length; cid++) {
          const b = w.countryBBox;
          if (lon < b[cid * 4] - 0.1 || lon > b[cid * 4 + 2] + 0.1 || lat < b[cid * 4 + 1] - 0.1 || lat > b[cid * 4 + 3] + 0.1) continue;
          if (w.lod0[cid] && pointInRings(lon, lat, w.lod0[cid])) { inside = true; break; }
        }
        if (inside) land++;
        total++;
      }
    }
    return +(land / Math.max(1, total)).toFixed(3);
  }

  private updateViewBounds() {
    const halfLon = this.width / (2 * this.ppd);
    const halfLat = this.height / (2 * this.ppd);
    this.viewHalfLon = halfLon;
    this.viewMinLat = this.centerLat - halfLat;
    this.viewMaxLat = this.centerLat + halfLat;
  }

  toScreen(lon: number, lat: number): [number, number] {
    let d = lon - this.centerLon;
    d -= 360 * Math.round(d / 360);
    return [d * this.ppd + this.width / 2, (this.centerLat - lat) * this.ppd + this.height / 2];
  }

  lonDelta(a: number, b: number): number {
    let d = a - b;
    d -= 360 * Math.round(d / 360);
    return d;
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
      this.eventTarget.addEventListener(name, fn, opts);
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
      const rect = this.eventTarget.getBoundingClientRect();
      const f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
      this.zoomBy(f, e.clientX - rect.left, e.clientY - rect.top);
    }, { passive: false });
    add('contextmenu', (ev) => ev.preventDefault());
  }

  private canvasPos(ev: PointerEvent | MouseEvent): { x: number; y: number } {
    const r = this.eventTarget.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  private onPointerDown(ev: PointerEvent) {
    const p = this.canvasPos(ev);
    this.anim = null;
    this.inertia.active = false;
    try { this.eventTarget.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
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
    try { this.eventTarget.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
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
    const raw = this.screenToLonLat(x, y);
    const lat = raw.lat;
    const lon = ((raw.lon + 180) % 360 + 360) % 360 - 180;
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
      const d = this.lonDelta(p.lon, lon) ** 2 + (p.lat - lat) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  // ---------- Render loop ----------
  start() {
    let prev = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      const frameDelta = now - prev;
      prev = now;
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
      const moving = !!(this.anim || this.inertia.active || this.interacting);
      // On weaker devices idle live animation settles at ~25fps while camera motion stays smooth.
      // Pending static/data redraws always run on the very next frame (no skipped input/state tick).
      const forceDraw = this.staticDirty || this.forceLive || this.pendingOrder !== null;
      const liveInterval = this.reducedMotion ? 500 : (this.qualityLevel === 0 && !moving && !forceDraw ? 40 : 16);
      if (now - this.lastFrame < liveInterval) return;
      this.lastFrame = now;
      const t0 = performance.now();
      this.draw(now);
      const cost = performance.now() - t0;
      if (frameDelta < 120) this.adaptQuality(Math.max(cost, frameDelta > 0 ? Math.min(frameDelta, 60) : cost));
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

  private applyInterimTransform(): boolean {
    if (!this.hasRendered || this.reducedMotion) return false;
    const old = this.lastRender;
    if (!old || old.width !== this.width || old.height !== this.height) return false;
    const s = this.ppd / old.ppd;
    if (!Number.isFinite(s) || s <= 0) return false;
    const tx = (old.centerLon - this.centerLon) * this.ppd + (this.width / 2) * (1 - s);
    const ty = (old.centerLat - this.centerLat) * this.ppd + (this.height / 2) * (1 - s);
    const key = `${tx.toFixed(2)}|${ty.toFixed(2)}|${s.toFixed(5)}|${this.width}|${this.height}`;
    if (key !== this.lastTransformKey) {
      this.lastTransformKey = key;
      this.canvas.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${s.toFixed(5)})`;
    }
    this.interimActive = true;
    this.rootEl?.classList.add('map-moving');
    return true;
  }

  private clearInterimTransform() {
    if (this.interimActive || this.canvas.style.transform) {
      this.canvas.style.transform = '';
      this.lastTransformKey = '';
      this.interimActive = false;
      this.rootEl?.classList.remove('map-moving');
    }
  }

  private hasDynamicLive(v: PlayerView | null): boolean {
    if (!v) return false;
    if (this.pulses.size || this.pendingOrder || this.draftPlan) return true;
    if (v.units && v.units.length && this.ppd >= 4.6) return true;
    if (v.battles && v.battles.length && this.ppd >= 4.5) return true;
    if (v.strikes && v.strikes.length) return true;
    if (v.plans && v.plans.length) return true;
    if (v.pending_orders && v.pending_orders.length) return true;
    if (v.world_events && v.world_events.length) return true;
    if (v.coalitions && v.coalitions.some((c: any) => c.active)) return true;
    if (v.trade_routes && v.trade_routes.some((r: any) => r.active)) return true;
    if (v.frontlines && v.frontlines.length) return true;
    if (v.straits && v.straits.some((s: any) => s.closed || (s.blocked_by !== null && s.blocked_by !== undefined))) return true;
    if (v.pockets && v.pockets.length) return true;
    return false;
  }

  draw(now: number) {
    const ctx = this.ctx;
    const dpr = this.dpr;
    this.updateViewBounds();
    this.renderFrames++;
    if (this.staticDirty) {
      // During camera motion, transform the already-rendered bitmap on the compositor
      // instead of repainting the whole canvas every frame (smooth on weak phones). The
      // crisp new camera frame is rendered once motion settles.
      if ((this.interacting || this.anim) && this.hasRendered && this.lastRender) {
        if (this.applyInterimTransform()) return;
      }
      this.clearInterimTransform();
      const rs = performance.now();
      this.renderStatic();
      this.baseDirty = true;
      const rms = performance.now() - rs;
      this.staticMsEma = this.staticMsEma ? this.staticMsEma * 0.7 + rms * 0.3 : rms;
      this.lastRender = { centerLon: this.centerLon, centerLat: this.centerLat, ppd: this.ppd, width: this.width, height: this.height };
      this.hasRendered = true;
      this.staticDirty = false;
    }
    if (this.interacting) return;
    const liveOn = !!(this.view && this.layers.live);
    const envChanged = liveOn ? this.updateEnvironment(now, this.view!) : false;
    const dynamic = liveOn && this.hasDynamicLive(this.view);
    // Auto-reduced weak profile: only repaint live actors when needed; ambient motion is
    // carried by the compositor CSS sheen + cached weather layer so rAF pacing stays smooth.
    const v = this.view;
    const activeActors = !!v && (
      this.pulses.size > 0 || !!this.pendingOrder || !!this.draftPlan ||
      (v.units && v.units.some((u: UnitView) => u.owner === v.your_country)) ||
      (v.strikes && v.strikes.length > 0)
    );
    // On the auto-reduced weak profile, own/active actors animate at ~24fps while ambient
    // world overlays update ~9fps; the compositor sheen + weather keep the map alive at 60fps.
    const liveEvery = this.qualityLevel === 0 ? (activeActors ? 42 : 110) : 16;
    const needLive = (dynamic && now - this.lastLiveDraw >= liveEvery) || this.forceLive;
    const needComposite = this.baseDirty || envChanged || (!this.envReady && liveOn) || needLive || !!this.pendingOrder;
    if (!needComposite) return;
    if (this.baseDirty || envChanged || (!this.envReady && liveOn)) {
      this.baseCtx.setTransform(1, 0, 0, 1, 0, 0);
      this.baseCtx.drawImage(this.staticCanvas, 0, 0);
      if (liveOn) {
        this.baseCtx.drawImage(this.envCanvas, 0, 0, this.canvas.width, this.canvas.height);
        this.envReady = true;
      }
      this.baseDirty = false;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.baseCanvas, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const ls = performance.now();
    if (liveOn) this.renderLive(ctx, now, this.view!);
    else if (this.pendingOrder) this.renderPending(ctx, now);
    this.lastLiveDraw = now;
    this.forceLive = false;
    const lms = performance.now() - ls;
    this.liveMsEma = this.liveMsEma ? this.liveMsEma * 0.9 + lms * 0.1 : lms;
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
    if (maxLat < this.viewMinLat - 1 || minLat > this.viewMaxLat + 1) return false;
    if (maxLon - minLon >= 349) return true; // world-spanning ring (Antarctica)
    const mid = (minLon + maxLon) / 2;
    const half = (maxLon - minLon) / 2;
    return Math.abs(this.lonDelta(mid, this.centerLon)) <= this.viewHalfLon + half + 1.5;
  }

  private traceRings(ctx: CanvasRenderingContext2D, rings: number[][]) {
    ctx.beginPath();
    const add = (p: Path2D | CanvasRenderingContext2D) => {
      const margin = 1.5;
      for (const ring of rings) {
        if (ring.length < 6) continue;
        const m = ringMeta(ring);
        if (m.maxLat < this.viewMinLat - margin || m.minLat > this.viewMaxLat + margin) continue;
        const wide = (m.maxLon - m.minLon) >= 349;
        const mid = (m.minLon + m.maxLon) / 2;
        const shifts = wide ? [-360, 0, 360] : [360 * Math.round((mid - this.centerLon) / 360)];
        for (const sh of shifts) {
          const testMin = m.minLon + sh, testMax = m.maxLon + sh;
          const testMid = (testMin + testMax) / 2;
          if (Math.abs(testMid - this.centerLon) > this.viewHalfLon + (testMax - testMin) / 2 + margin) continue;
          for (let i = 0; i + 1 < ring.length; i += 2) {
            const x = (ring[i] + sh - this.centerLon) * this.ppd + this.width / 2;
            const y = (this.centerLat - ring[i + 1]) * this.ppd + this.height / 2;
            if (i === 0) p.moveTo(x, y); else p.lineTo(x, y);
          }
          p.closePath();
        }
      }
    };
    add(ctx);
  }

  // Builds a clipped-to-view Path2D for many rings; used to mask the terrain/biome
  // texture to land with a single clip + one blit instead of per-country clipping.
  buildRingsPath(ringsList: number[][][]): Path2D {
    const path = new Path2D();
    const margin = 1.5;
    for (const rings of ringsList) {
      if (!rings || !rings.length) continue;
      for (const ring of rings) {
        if (ring.length < 6) continue;
        const m = ringMeta(ring);
        if (m.maxLat < this.viewMinLat - margin || m.minLat > this.viewMaxLat + margin) continue;
        const wide = (m.maxLon - m.minLon) >= 349;
        const mid = (m.minLon + m.maxLon) / 2;
        const shifts = wide ? [-360, 0, 360] : [360 * Math.round((mid - this.centerLon) / 360)];
        for (const sh of shifts) {
          const testMin = m.minLon + sh, testMax = m.maxLon + sh;
          const testMid = (testMin + testMax) / 2;
          if (Math.abs(testMid - this.centerLon) > this.viewHalfLon + (testMax - testMin) / 2 + margin) continue;
          for (let i = 0; i + 1 < ring.length; i += 2) {
            const x = (ring[i] + sh - this.centerLon) * this.ppd + this.width / 2;
            const y = (this.centerLat - ring[i + 1]) * this.ppd + this.height / 2;
            if (i === 0) path.moveTo(x, y); else path.lineTo(x, y);
          }
          path.closePath();
        }
      }
    }
    return path;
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
  private drawOceanDepth(ctx: CanvasRenderingContext2D) { TerrainMap.drawOceanDepth(this, ctx); }
  private drawTerrainDepth(ctx: CanvasRenderingContext2D, landPath: Path2D | null) { TerrainMap.drawTerrainDepth(this, ctx, landPath); }
  private drawLandLighting(ctx: CanvasRenderingContext2D, landPath: Path2D | null) { TerrainMap.drawLandLighting(this, ctx, landPath); }
  private drawSeas(ctx: CanvasRenderingContext2D) { StaticMap.drawSeas(this, ctx); }
  private drawLand(ctx: CanvasRenderingContext2D) { StaticMap.drawLand(this, ctx); }
  private drawGraphRoads(ctx: CanvasRenderingContext2D) { StaticMap.drawGraphRoads(this, ctx); }
  private drawStraits(ctx: CanvasRenderingContext2D) { StaticMap.drawStraits(this, ctx); }
  private drawPoints(ctx: CanvasRenderingContext2D) { StaticMap.drawPoints(this, ctx); }
  private drawLabels(ctx: CanvasRenderingContext2D) { StaticMap.drawLabels(this, ctx); }
  private renderLive(ctx: CanvasRenderingContext2D, now: number, v: PlayerView) { LiveMap.renderLive(this, ctx, now, v); }
  private updateEnvironment(now: number, v: PlayerView): boolean { return EnvMap.updateEnvironment(this, now, v); }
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
    for (const [name, fn] of this.boundHandlers) this.eventTarget.removeEventListener(name, fn);
    this.boundHandlers = [];
  }
}

export type { Battle, ProvinceState };
