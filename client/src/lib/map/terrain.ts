// Procedural terrain / biome / bathymetry textures.
// The world is rendered from real first-level province polygons (Natural Earth) into a
// small equirectangular texture once, then reused for every static redraw. Relief is a
// deterministic fractal height field with a real mountain/plateau mask, so mountains and
// plateaus get visible hillshade and biomes tint the land under country ownership.
// No network assets and no extra first-load bytes: everything is generated on-device and
// cached, sized by device capability.

const TERRAIN_RGB: Record<string, [number, number, number]> = {
  desert: [228, 190, 116],
  plains: [124, 184, 88],
  jungle: [40, 142, 78],
  mountain: [172, 150, 122],
  plateau: [202, 170, 104],
  tundra: [190, 214, 220],
  marsh: [86, 162, 146],
  basin: [194, 172, 108],
};

function hash2(ix: number, iy: number, seed = 1337): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t: number): number { return t * t * (3 - 2 * t); }

function valueNoise(x: number, y: number, seed = 1337): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = smooth(x - ix), fy = smooth(y - iy);
  const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function fbm(x: number, y: number, oct = 4, seed = 1337): number {
  let amp = 0.5, freq = 1, sum = 0, norm = 0;
  for (let o = 0; o < oct; o++) {
    sum += valueNoise(x * freq, y * freq, seed + o * 97) * amp;
    norm += amp;
    amp *= 0.5; freq *= 2.03;
  }
  return sum / norm;
}

function clamp255(v: number): number { return v < 0 ? 0 : v > 255 ? 255 : v | 0; }

function ensureTerrain(self: any) {
  const w = self.world;
  if (!w) return;
  const detail = !!(w.loaded?.detail && w.lod1 && w.lod1.length === w.meta.provinces.length);
  const tier = self.qualityTier || 'low';
  const key = `${detail ? 'd' : 'b'}|${tier}|${w.meta.provinces.length}`;
  if (self.terrainKey === key && self.terrainCanvas && self.oceanCanvas) return;
  // First paint (before real provinces arrive) uses a compact texture so the loading
  // overlay clears fast on weak phones; the full-detail texture is generated once after.
  const W = detail ? (tier === 'low' ? 640 : 896) : (tier === 'low' ? 320 : 384);
  const H = W >> 1;

  // ---------- ocean bathymetry ----------
  const oc = document.createElement('canvas');
  oc.width = W; oc.height = H;
  const octx = oc.getContext('2d')!;
  const oimg = octx.createImageData(W, H);
  const od = oimg.data;
  for (let y = 0; y < H; y++) {
    const v = y / H;
    const latAbs = Math.abs(90 - v * 180);
    for (let x = 0; x < W; x++) {
      const u = x / W;
      // Continental-scale basins + mid-ocean ridges + fine currents.
      const basin = fbm(u * 9 + 4.1, v * 4.5 + 2.3, detail ? 4 : 2, 211);
      const ridge = 1 - Math.abs(fbm(u * 17 + 1.7, v * 8.5 + 5.2, detail ? 3 : 2, 503) * 2 - 1);
      const depth = Math.max(0, Math.min(1, basin * 0.70 + ridge * 0.30));
      const deepR = 4, deepG = 38, deepB = 68;
      const midR = 15, midG = 104, midB = 150;
      const shallowR = 58, shallowG = 168, shallowB = 198;
      let r: number, g: number, b: number;
      if (depth < 0.55) {
        const t = depth / 0.55;
        r = deepR + (midR - deepR) * t;
        g = deepG + (midG - deepG) * t;
        b = deepB + (midB - deepB) * t;
      } else {
        const t = (depth - 0.55) / 0.45;
        r = midR + (shallowR - midR) * t;
        g = midG + (shallowG - midG) * t;
        b = midB + (shallowB - midB) * t;
      }
      // Polar water is darker/colder, tropics brighter.
      const polar = Math.max(0, (latAbs - 48) / 42) * 0.24;
      const shade = 0.90 + (valueNoise(u * 74, v * 37, 911) - 0.5) * 0.18;
      const i = (y * W + x) * 4;
      od[i] = clamp255(r * shade * (1 - polar * 0.5));
      od[i + 1] = clamp255(g * shade * (1 - polar * 0.35));
      od[i + 2] = clamp255(b * shade * (1 - polar * 0.2));
      od[i + 3] = 255;
    }
  }
  octx.putImageData(oimg, 0, 0);

  // ---------- biome base ----------
  const tc = document.createElement('canvas');
  tc.width = W; tc.height = H;
  const tctx = tc.getContext('2d')!;
  const mc = document.createElement('canvas');
  mc.width = W; mc.height = H;
  const mctx = mc.getContext('2d')!;
  mctx.fillStyle = '#000';
  mctx.fillRect(0, 0, W, H);
  tctx.fillStyle = '#7fa85e';
  tctx.fillRect(0, 0, W, H);

  const useProvinces = detail && w.lod1 && w.lod1.length === w.meta.provinces.length;
  const iceCids = new Set<number>();
  for (let cid = 0; cid < w.meta.countries.length; cid++) {
    const cm = w.meta.countries[cid];
    if (cm && (cm.id === 'ATA' || cm.iso2 === 'AQ')) iceCids.add(cid);
  }
  if (useProvinces) {
    const provinces = w.meta.provinces;
    for (let pid = 0; pid < provinces.length; pid++) {
      const p = provinces[pid];
      const rings = w.lod1[pid];
      if (!rings || !rings.length) continue;
      const rgb = iceCids.has(p.c) ? [226, 238, 244] as [number, number, number] : (TERRAIN_RGB[p.terrain] || TERRAIN_RGB.plains);
      const vary = 0.86 + (((pid * 2654435761) >>> 0) % 1000) / 1000 * 0.28;
      const cr = clamp255(rgb[0] * vary), cg = clamp255(rgb[1] * vary), cb = clamp255(rgb[2] * vary);
      const col = `rgb(${cr},${cg},${cb})`;
      const drawRings = (ctx: CanvasRenderingContext2D) => {
        ctx.beginPath();
        for (const ring of rings) {
          if (ring.length < 6) continue;
          for (let i = 0; i + 1 < ring.length; i += 2) {
            const x = ((ring[i] + 180) / 360) * W;
            const y = ((90 - ring[i + 1]) / 180) * H;
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.closePath();
        }
      };
      drawRings(tctx);
      tctx.fillStyle = col;
      tctx.fill('evenodd');
      tctx.strokeStyle = col;
      tctx.lineWidth = 0.7;
      tctx.stroke();
      if (!iceCids.has(p.c) && (p.terrain === 'mountain' || p.terrain === 'plateau')) {
        drawRings(mctx);
        mctx.fillStyle = p.terrain === 'mountain' ? 'rgba(255,255,255,0.96)' : 'rgba(158,158,158,0.88)';
        mctx.fill('evenodd');
        mctx.strokeStyle = mctx.fillStyle;
        mctx.lineWidth = 0.8;
        mctx.stroke();
      }
    }
  } else {
    // First paint before detail arrives: latitude-driven biome hint bands + noise.
    const bimg = tctx.getImageData(0, 0, W, H);
    const bd = bimg.data;
    for (let y = 0; y < H; y++) {
      const lat = 90 - (y / H) * 180;
      const a = Math.abs(lat);
      for (let x = 0; x < W; x++) {
        const u = x / W, v = y / H;
        const n = fbm(u * 12 + 2.3, v * 6 + 1.7, 3, 331);
        let rgb: [number, number, number];
        if (a < 12) rgb = n > 0.5 ? [44, 132, 78] : [62, 148, 82];
        else if (a < 24) rgb = n > 0.42 ? [208, 176, 110] : [134, 170, 92];
        else if (a < 35) rgb = n > 0.5 ? [206, 169, 104] : [150, 166, 98];
        else if (a < 52) rgb = n > 0.55 ? [72, 138, 76] : [122, 168, 92];
        else if (a < 64) rgb = [74, 122, 82];
        else if (a < 72) rgb = [156, 178, 176];
        else rgb = [226, 236, 240];
        const vary = 0.9 + (n - 0.5) * 0.2;
        const i = (y * W + x) * 4;
        bd[i] = clamp255(rgb[0] * vary);
        bd[i + 1] = clamp255(rgb[1] * vary);
        bd[i + 2] = clamp255(rgb[2] * vary);
        bd[i + 3] = 255;
      }
    }
    tctx.putImageData(bimg, 0, 0);
    // Mountain hint bands for the relief mask before detail arrives.
    for (let y = 0; y < H; y++) {
      const lat = 90 - (y / H) * 180;
      for (let x = 0; x < W; x++) {
        const u = x / W, v = y / H;
        const ridge = 1 - Math.abs(fbm(u * 15 + 0.7, v * 8 + 3.1, 3, 421) * 2 - 1);
        if (ridge > 0.72 && Math.abs(lat) > 8) {
          mctx.fillStyle = `rgba(255,255,255,${Math.min(0.9, (ridge - 0.72) * 5).toFixed(2)})`;
          mctx.fillRect(x, y, 1, 1);
        }
      }
    }
  }

  // ---------- hillshade + snow relief ----------
  const timg = tctx.getImageData(0, 0, W, H);
  const td = timg.data;
  const mimg = mctx.getImageData(0, 0, W, H);
  const md = mimg.data;
  const heightAt = (u: number, v: number, seed: number) => {
    const base = fbm(u * 11 + 1.3, v * 5.8 + 2.7, detail ? 4 : 2, seed);
    const ridge = 1 - Math.abs(fbm(u * 26 + 4.2, v * 13 + 0.8, detail ? 3 : 2, seed + 59) * 2 - 1);
    return base * 0.62 + ridge * ridge * 0.38;
  };
  for (let y = 0; y < H; y++) {
    const lat = 90 - (y / H) * 180;
    const absLat = Math.abs(lat);
    for (let x = 0; x < W; x++) {
      const u = x / W, v = y / H;
      const i = (y * W + x) * 4;
      const mask = md[i] / 255;
      const h = heightAt(u, v, 613);
      const hR = heightAt(u + 1 / W * 1.15, v, 613);
      const hD = heightAt(u, v + 1 / H * 1.15, 613);
      // Light from the north-west: slopes facing it brighten, lee slopes darken.
      const slope = (h - hR) * 4.1 + (h - hD) * 3.8;
      const relief = 0.58 + mask * 2.15;
      const shade = Math.max(0.50, Math.min(1.52, 1 + slope * relief));
      const grain = (valueNoise(u * 220, v * 110, 733) - 0.5) * (0.05 + mask * 0.06);
      let r = td[i] * (shade + grain);
      let g = td[i + 1] * (shade + grain);
      let b = td[i + 2] * (shade + grain);
      // Natural biome variation under ownership: forest patches in humid temperate zones,
      // dry steppe at continental margins, bare rock on high mountains.
      if (detail && mask < 0.4 && absLat > 6 && absLat < 66) {
        const moist = fbm(u * 17 + 3.2, v * 9 + 1.4, 3, 829);
        const dry = fbm(u * 13 + 5.1, v * 7 + 2.9, 3, 431);
        if (moist > 0.58) {
          const t = Math.min(0.62, (moist - 0.58) * 2.6) * (0.55 + (valueNoise(u * 150, v * 75, 277) - 0.5) * 0.5);
          r += (40 - r) * t; g += (118 - g) * t; b += (62 - b) * t;
        } else if (dry > 0.60 && absLat > 16 && absLat < 52) {
          const t = Math.min(0.45, (dry - 0.60) * 1.9);
          r += (204 - r) * t; g += (180 - g) * t; b += (118 - b) * t;
        }
      }
      if (mask > 0.28) {
        const rock = Math.min(0.72, mask * 0.9);
        r += (148 - r) * rock * 0.52;
        g += (134 - g) * rock * 0.52;
        b += (122 - b) * rock * 0.52;
      }
      // Snow caps on high mountains and polar tundra.
      if (mask > 0.5) {
        const snowLine = absLat > 58 ? 0.16 : absLat > 46 ? 0.30 : 0.44;
        const snow = Math.min(1, Math.max(0, (h * 0.62 + mask * 0.58 - snowLine) * 2.6)) * 0.84;
        r += (238 - r) * snow; g += (245 - g) * snow; b += (250 - b) * snow;
      } else if (absLat > 64) {
        const t = Math.min(1, (absLat - 64) / 14) * 0.82;
        r += (226 - r) * t; g += (237 - g) * t; b += (243 - b) * t;
      }
      td[i] = clamp255(r);
      td[i + 1] = clamp255(g);
      td[i + 2] = clamp255(b);
    }
  }
  tctx.putImageData(timg, 0, 0);

  self.terrainCanvas = tc;
  self.oceanCanvas = oc;
  self.terrainKey = key;
}

function drawWorldTexture(self: any, ctx: CanvasRenderingContext2D, tex: HTMLCanvasElement, alpha: number, offsetX = 0, offsetY = 0) {
  const wpx = 360 * self.ppd;
  const hpx = 180 * self.ppd;
  const y = self.height / 2 + (self.centerLat - 90) * self.ppd + offsetY;
  if (y > self.height + 4 || y + hpx < -4) return;
  const tileOriginLon = -180 + 360 * Math.round((self.centerLon + 180) / 360);
  const xBase = self.width / 2 + (tileOriginLon - self.centerLon) * self.ppd + offsetX;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.imageSmoothingEnabled = true;
  for (let k = -1; k <= 1; k++) {
    const x = xBase + k * wpx;
    if (x > self.width + 4 || x + wpx < -4) continue;
    ctx.drawImage(tex, x, y, wpx, hpx);
  }
  ctx.restore();
}

export function drawOceanDepth(self: any, ctx: CanvasRenderingContext2D) {
  ensureTerrain(self);
  if (self.oceanCanvas) {
    drawWorldTexture(self, ctx, self.oceanCanvas, 0.88);
  }
}

export function drawTerrainDepth(self: any, ctx: CanvasRenderingContext2D, landPath: Path2D | null) {
  if (!self.layers?.terrain) return;
  ensureTerrain(self);
  if (!self.terrainCanvas || !landPath) return;
  ctx.save();
  ctx.clip(landPath, 'evenodd');
  drawWorldTexture(self, ctx, self.terrainCanvas, 0.98);
  // Warm sunlit north-west falling into cooler south-east shadow: gives land depth
  // while ownership colors stay readable as a translucent political wash.
  const light = ctx.createLinearGradient(0, 0, self.width, self.height);
  light.addColorStop(0, 'rgba(255,249,224,0.24)');
  light.addColorStop(0.45, 'rgba(255,255,255,0)');
  light.addColorStop(1, 'rgba(4,20,36,0.26)');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, self.width, self.height);
  if (self.landPattern && self.qualityLevel > 0) {
    ctx.fillStyle = self.landPattern;
    ctx.fillRect(0, 0, self.width, self.height);
  }
  ctx.restore();
}

// Soft directional light + hill depth over the finished ownership wash so large
// countries never read as flat fills and relief stays visible through the tint.
export function drawLandLighting(self: any, ctx: CanvasRenderingContext2D, landPath: Path2D | null) {
  if (!landPath || !self.layers?.terrain) return;
  ctx.save();
  ctx.clip(landPath, 'evenodd');
  ctx.globalCompositeOperation = 'soft-light';
  const g = ctx.createLinearGradient(0, 0, self.width, self.height);
  g.addColorStop(0, 'rgba(255,248,220,0.50)');
  g.addColorStop(0.48, 'rgba(255,255,255,0.06)');
  g.addColorStop(1, 'rgba(4,18,34,0.62)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, self.width, self.height);
  const rg = ctx.createRadialGradient(self.width * 0.28, self.height * 0.18, 6, self.width * 0.28, self.height * 0.18, Math.max(self.width, self.height) * 0.9);
  rg.addColorStop(0, 'rgba(255,236,190,0.34)');
  rg.addColorStop(0.55, 'rgba(255,255,255,0)');
  rg.addColorStop(1, 'rgba(0,14,30,0.36)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, self.width, self.height);
  ctx.restore();
}

export function terrainTextureStats(self: any) {
  ensureTerrain(self);
  return {
    biome: self.terrainKey || '',
    terrainTexture: !!self.terrainCanvas,
    oceanTexture: !!self.oceanCanvas,
    terrainSize: self.terrainCanvas ? [self.terrainCanvas.width, self.terrainCanvas.height] : null,
  };
}
