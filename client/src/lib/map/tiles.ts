// Lazy, zoom-dependent raster basemap tiles.
// The Natural Earth relief texture is sliced into seamless 512px WebP tiles; only the
// tiles visible at the current camera level are requested, and lower levels stand in
// until higher-resolution tiles arrive. This keeps the first load tiny and lets weak
// phones sharpen progressively instead of decoding one huge image.

export interface TileLevelSpec { cols: number; rows: number; }

const LEVELS: Record<number, TileLevelSpec> = {
  1: { cols: 4, rows: 2 },
  2: { cols: 8, rows: 4 },
  3: { cols: 16, rows: 8 },
  4: { cols: 32, rows: 16 },
};

// Pixels per degree stored by each level.
const PPD: Record<number, number> = {
  1: 2048 / 360,
  2: 4096 / 360,
  3: 8192 / 360,
  4: 16384 / 360,
};

export class RasterTiles {
  base: HTMLImageElement | null = null;
  baseReady = false;
  enabled = false;
  maxLevel: number;
  maxCached: number;
  maxConcurrent: number;
  onUpdate: () => void;
  targetLevel = 1;
  private images = new Map<string, HTMLImageElement>();
  private lru: string[] = [];
  private pending = new Set<string>();
  private queue: Array<{ z: number; x: number; y: number; key: string; priority: number }> = [];
  private active = 0;
  private baseRequested = false;
  private disposed = false;

  constructor(onUpdate: () => void, opts: { lowPower?: boolean } = {}) {
    this.onUpdate = onUpdate;
    this.maxLevel = opts.lowPower ? 3 : 4;
    this.maxCached = opts.lowPower ? 28 : 72;
    this.maxConcurrent = opts.lowPower ? 3 : 5;
  }

  levelFor(ppd: number, dpr: number, maxLevel = this.maxLevel): number {
    const need = ppd * dpr * 0.86;
    let chosen = 1;
    for (let z = 1; z <= maxLevel; z++) {
      chosen = z;
      if (PPD[z] >= need) break;
    }
    return chosen;
  }

  loadBase(): void {
    if (this.baseRequested || this.disposed) return;
    this.baseRequested = true;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (this.disposed) return;
      this.base = img;
      this.baseReady = true;
      this.onUpdate();
    };
    img.onerror = () => { this.baseRequested = false; };
    img.src = '/world/tiles/base.webp';
  }

  enable(): void {
    if (this.enabled) return;
    this.enabled = true;
    this.loadBase();
    this.onUpdate();
  }

  get(z: number, x: number, y: number): HTMLImageElement | null {
    const key = `${z}/${x}/${y}`;
    const img = this.images.get(key);
    if (img) {
      const idx = this.lru.indexOf(key);
      if (idx >= 0) { this.lru.splice(idx, 1); this.lru.push(key); }
      return img;
    }
    return null;
  }

  // cells: [x, y, priority] for the chosen level. Priorities are lower first.
  ensure(z: number, cells: Array<[number, number, number]>): void {
    if (!this.enabled || this.disposed) return;
    this.targetLevel = z;
    const spec = LEVELS[z];
    if (!spec) return;
    const wanted = new Set<string>();
    for (const [tx, ty, prio] of cells) {
      const x = ((tx % spec.cols) + spec.cols) % spec.cols;
      const y = Math.max(0, Math.min(spec.rows - 1, ty));
      const key = `${z}/${x}/${y}`;
      wanted.add(key);
      if (this.images.has(key) || this.pending.has(key)) continue;
      this.pending.add(key);
      this.queue.push({ z, x, y, key, priority: prio });
    }
    // Drop queued work that scrolled out of view; keep in-flight requests.
    this.queue = this.queue.filter((q) => wanted.has(q.key) && !this.images.has(q.key));
    this.queue.sort((a, b) => a.priority - b.priority);
    this.pump();
  }

  private pump(): void {
    if (this.disposed) return;
    while (this.active < this.maxConcurrent && this.queue.length) {
      const job = this.queue.shift()!;
      if (this.images.has(job.key)) { this.pending.delete(job.key); continue; }
      this.active++;
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        const finish = () => {
          this.active--;
          this.pending.delete(job.key);
          if (this.disposed) return;
          this.images.set(job.key, img);
          this.lru.push(job.key);
          while (this.lru.length > this.maxCached) {
            const evict = this.lru.shift()!;
            if (!this.queue.some((q) => q.key === evict)) this.images.delete(evict);
          }
          this.onUpdate();
          this.pump();
        };
        if (typeof img.decode === 'function') img.decode().then(finish, finish);
        else finish();
      };
      img.onerror = () => {
        this.active--;
        this.pending.delete(job.key);
        if (!this.disposed) this.pump();
      };
      img.src = `/world/tiles/${job.z}/${job.x}/${job.y}.webp`;
    }
  }

  stats() {
    return {
      enabled: this.enabled,
      baseReady: this.baseReady,
      targetLevel: this.targetLevel,
      loaded: this.images.size,
      pending: this.pending.size,
      queued: this.queue.length,
      maxLevel: this.maxLevel,
    };
  }

  dispose(): void {
    this.disposed = true;
    this.queue = [];
    this.pending.clear();
    this.images.clear();
    this.lru = [];
  }
}

export const TILE_LEVELS = LEVELS;
