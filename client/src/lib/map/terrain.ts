// Realistic raster basemap layer: public-domain Natural Earth I relief/water/drainages,
// colour-graded into a deep natural theme and loaded as seamless lazy tiles. The vector
// ownership wash, lakes, rivers and borders are drawn over this continuous surface.

import { RasterTiles } from './tiles';

export function drawRasterBase(self: any, ctx: CanvasRenderingContext2D) {
  const tiles: RasterTiles | undefined = self.tiles;
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  const dpr = self.dpr;
  const ppd = self.ppd;
  const worldW = 360 * ppd * dpr;
  const worldH = 180 * ppd * dpr;
  const originX = (self.width / 2 + (-180 - self.centerLon) * ppd) * dpr;
  const originY = (self.height / 2 + (self.centerLat - 90) * ppd) * dpr;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  try { (ctx as any).imageSmoothingQuality = 'high'; } catch { /* ignore */ }
  // Fallback deep-water colour while the base texture is in flight.
  ctx.fillStyle = '#082c44';
  ctx.fillRect(0, 0, W, H);
  if (!tiles) { ctx.restore(); return; }

  // First-paint base texture (1024x512) covers the whole world with seamless wrap.
  if (tiles.baseReady && tiles.base) {
    for (let k = -1; k <= 1; k++) {
      const ox = originX + k * worldW;
      if (ox > W || ox + worldW < 0) continue;
      ctx.drawImage(tiles.base, ox, originY, worldW, worldH);
    }
  }

  if (!tiles.enabled) { ctx.restore(); return; }

  const level = tiles.levelFor(ppd, dpr, tiles.maxLevel);
  const cols = 2 ** (level + 1);
  const rows = 2 ** level;
  const tileW = worldW / cols;
  const tileH = worldH / rows;

  // Ask only for the tiles visible in the current viewport (plus a one-tile margin),
  // centre-first so the area under the player's eyes sharpens first.
  const halfLon = self.width / (2 * ppd);
  const halfLat = self.height / (2 * ppd);
  const minLon = self.centerLon - halfLon;
  const maxLon = self.centerLon + halfLon;
  const minLat = Math.max(-90, self.centerLat - halfLat);
  const maxLat = Math.min(90, self.centerLat + halfLat);
  const xStart = Math.floor(((minLon + 180) / 360) * cols) - 1;
  const xEnd = Math.ceil(((maxLon + 180) / 360) * cols) + 1;
  const yStart = Math.max(0, Math.floor(((90 - maxLat) / 180) * rows) - 1);
  const yEnd = Math.min(rows - 1, Math.ceil(((90 - minLat) / 180) * rows) + 1);
  const cells: Array<[number, number, number]> = [];
  for (let tx = xStart; tx <= xEnd; tx++) {
    for (let ty = yStart; ty <= yEnd; ty++) {
      const lon = ((tx + 0.5) / cols) * 360 - 180;
      const lat = 90 - ((ty + 0.5) / rows) * 180;
      const dLon = Math.abs(((lon - self.centerLon + 540) % 360) - 180);
      cells.push([tx, ty, dLon + Math.abs(lat - self.centerLat)]);
    }
  }
  tiles.ensure(level, cells);

  // Draw each visible tile at integer device-pixel bounds. Adjacent tiles share the
  // exact boundary so no hairline seam can appear at any zoom or DPR.
  const yMinPx = Math.max(0, Math.floor((originY + yStart * tileH)));
  const yMaxPx = Math.min(H, Math.ceil(originY + (yEnd + 1) * tileH));
  if (yMaxPx <= 0 || yMinPx >= H) { ctx.restore(); return; }
  for (let k = -1; k <= 1; k++) {
    const ox = originX + k * worldW;
    if (ox > W || ox + worldW < 0) continue;
    for (let tx = 0; tx < cols; tx++) {
      const dx0 = Math.round(ox + tx * tileW);
      const dx1 = Math.round(ox + (tx + 1) * tileW);
      if (dx1 <= 0 || dx0 >= W) continue;
      for (let ty = 0; ty < rows; ty++) {
        const dy0 = Math.round(originY + ty * tileH);
        const dy1 = Math.round(originY + (ty + 1) * tileH);
        if (dy1 <= 0 || dy0 >= H) continue;
        let l = level, ax = tx, ay = ty;
        let img: HTMLImageElement | null = null;
        let depth = 0;
        while (l >= 1) {
          img = tiles.get(l, ax, ay);
          if (img) break;
          ax >>= 1; ay >>= 1; l--; depth++;
        }
        if (!img) continue;
        const scale = 1 << depth;
        const sw = img.naturalWidth / scale;
        const sh = img.naturalHeight / scale;
        const subX = (tx - (ax << depth)) * sw;
        const subY = (ty - (ay << depth)) * sh;
        ctx.drawImage(img, subX, subY, sw, sh, dx0, dy0, dx1 - dx0, dy1 - dy0);
      }
    }
  }
  ctx.restore();
}

export function terrainTextureStats(self: any) {
  const tiles: RasterTiles | undefined = self.tiles;
  const stats = tiles ? tiles.stats() : { enabled: false, baseReady: false, targetLevel: 0, loaded: 0, pending: 0, queued: 0, maxLevel: 0 };
  return {
    rasterBase: !!(tiles && tiles.baseReady),
    rasterTiles: stats.loaded,
    rasterPending: stats.pending,
    rasterQueued: stats.queued,
    rasterTargetLevel: stats.targetLevel,
    rasterMaxLevel: stats.maxLevel,
    tileStats: stats,
  };
}
