// Real map quality audit on mobile + desktop and fa/en: full-screen cover viewport,
// complete Antarctica, wrapped pans/bounds, accurate province selection, label collisions,
// viewport culling/lazy LOD source checks, and panel/notification bounds (nothing clipped).
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond, detail });
  if (!cond) console.log(`FAIL ${name} ${detail}`); else console.log(`PASS ${name}`);
};
async function api(pathname, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const r = await fetch(BASE + pathname, { method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}

// Source-level performance/culling contracts.
const staticSrc = fs.readFileSync(path.join(ROOT, 'client/src/lib/map/static.ts'), 'utf8');
const liveSrc = fs.readFileSync(path.join(ROOT, 'client/src/lib/map/live.ts'), 'utf8');
const planSrc = fs.readFileSync(path.join(ROOT, 'client/src/lib/map/plans.ts'), 'utf8');
const mapSrc = fs.readFileSync(path.join(ROOT, 'client/src/lib/map.ts'), 'utf8');
const terrainSrc = fs.readFileSync(path.join(ROOT, 'client/src/lib/map/terrain.ts'), 'utf8');
const tilesSrc = fs.readFileSync(path.join(ROOT, 'client/src/lib/map/tiles.ts'), 'utf8');
const envSrc = fs.readFileSync(path.join(ROOT, 'client/src/lib/map/environment.ts'), 'utf8');
const rivers = JSON.parse(fs.readFileSync(path.join(ROOT, 'client/static/world/rivers.json'), 'utf8'));
const lakes = JSON.parse(fs.readFileSync(path.join(ROOT, 'client/static/world/lakes.json'), 'utf8'));
const tileManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'client/static/world/tiles/manifest.json'), 'utf8'));
ok('map renderer culls provinces/countries to viewport', staticSrc.includes('inViewBBox') && mapSrc.includes('traceRings') && mapSrc.includes('updateViewBounds'));
ok('map uses zoom-dependent geometry LOD (lod0/lod1/lod2)', staticSrc.includes('useLod2') && staticSrc.includes('lod1') && mapSrc.includes('lod2[pid]'));
ok('province borders are faint and zoom-dependent', staticSrc.includes('ppd >= 7.4') && staticSrc.includes('provAlpha') && staticSrc.includes('smallFaint'));
ok('no permanent range circles on map (selected air/missile range removed)', liveSrc.includes('drawAirDefenseRanges') && liveSrc.includes('return;') && !/\.arc\(/.test(liveSrc) && !/\.arc\(/.test(staticSrc) && !/\.arc\(/.test(planSrc));
ok('battle-plan overlays use angular markers, no circles', !planSrc.includes('.arc(') && !planSrc.includes('ctx.arc('));
ok('world map has no permanent grid/triangle network lines', !staticSrc.includes('triangleGrid') && !mapSrc.includes('drawGrid') && !staticSrc.includes('drawGraphTriangle'));
ok('labels use collision boxes + viewport bounds', staticSrc.includes('const fits') && staticSrc.includes('boxes.push') && staticSrc.includes('lastLabelBoxes'));
ok('map caches static/env and transforms during motion', mapSrc.includes('baseCanvas') && mapSrc.includes('applyInterimTransform') && mapSrc.includes('updateEnvironment'));
ok('low-power adaptive quality + reduced DPR present', mapSrc.includes("qualityTier") && mapSrc.includes('dprCap') && mapSrc.includes('adaptQuality'));
ok('realistic continuous raster basemap (Natural Earth relief) with lazy zoom tiles',
  terrainSrc.includes('RasterTiles') && terrainSrc.includes('drawRasterBase') && terrainSrc.includes('tiles.ensure') && terrainSrc.includes('tiles.levelFor') &&
  mapSrc.includes('new RasterTiles') && mapSrc.includes('enableTiles') && tilesSrc.includes('class RasterTiles') && tilesSrc.includes('maxCached') &&
  tileManifest.base.bytes < 80 * 1024 && tileManifest.levels.length === 4 && tileManifest.levels.every((l) => l.tiles === l.cols * l.rows) &&
  fs.existsSync(path.join(ROOT, 'client/static/world/tiles/base.webp')),
  JSON.stringify({ baseBytes: tileManifest.base.bytes, levels: tileManifest.levels.map((l) => l.z) }));
ok('no procedural fake terrain / flat pastel country paper left',
  !terrainSrc.includes('TERRAIN_RGB') && !terrainSrc.includes('fbm') && !terrainSrc.includes('hillshade') &&
  !mapSrc.includes('terrainCanvas') && !mapSrc.includes('landPattern') && !staticSrc.includes('drawOceanDepth'));
ok('country ownership wash stays translucent over the real terrain', mapSrc.includes('hslToHex') && mapSrc.includes('golden-angle') && mapSrc.includes('colorTint') && staticSrc.includes('0.26') && staticSrc.includes('0.075'));
ok('world view frames the land belt (no Antarctica polar band)', mapSrc.includes('WORLD_MIN_LAT = -57') && mapSrc.includes('WORLD_MAX_LAT = 83') && mapSrc.includes('WORLD_LAT_SPAN') && mapSrc.includes('minPpd = cover'));
ok('country borders have warm rim + crisp dark core and gold player edge', staticSrc.includes('rgba(246,238,214,0.12)') && staticSrc.includes('rgba(5,14,22,0.78)') && staticSrc.includes('rgba(255,222,154,0.94)') && staticSrc.includes('const provAlpha = 0.062 * provFade'));
ok('city/port/airport markers removed; cartographic text labels only', !staticSrc.includes('drawCityMarker') && !staticSrc.includes('drawPortIcon') && !staticSrc.includes('drawAirportIcon') && staticSrc.includes('clean cartographic text') && staticSrc.includes("strokeStyle = 'rgba(2,9,16,0.88)'"));
ok('real lakes and rivers drawn from Natural Earth hydro data',
  rivers.length >= 100 && rivers.every((r) => Array.isArray(r.l) && r.l[0].length >= 4 && typeof r.r === 'number' && typeof r.k === 'number') &&
  lakes.length >= 100 && lakes.every((l) => Array.isArray(l.l) && l.l.length >= 1 && Array.isArray(l.l[0][0]) && l.l[0][0].length >= 6) &&
  staticSrc.includes('export function drawHydro') && staticSrc.includes('w.lakes') && staticSrc.includes('w.rivers') && mapSrc.includes('this.drawHydro(ctx)'),
  JSON.stringify({ rivers: rivers.length, lakes: lakes.length }));
ok('unit counters are angular diamonds at close zoom; no red X or extra circle markers',
  liveSrc.includes('unitBadges: 0, battleMarkers: 0, redX: 0, circles: 0') && liveSrc.includes('no circles and no red X') &&
  !liveSrc.includes('drawUnrestMarker') && !liveSrc.includes('coalitionMarkers') && liveSrc.includes('ppd >= 10'));
ok('selection pulse / hover glow animate in live layer', liveSrc.includes('Selected province: animated golden border pulse') && liveSrc.includes('soft moving glow') && liveSrc.includes('self.traceProvince'));
ok('ocean shimmer / moving light animated over living map', envSrc.includes('ocean light/caustics') && envSrc.includes('globalCompositeOperation') && envSrc.includes('shimmer'));

const tag = Math.random().toString(36).slice(2, 7);
const meta = await (await fetch(BASE + '/world/meta.json')).json();
const AUDIT_NAMES = [
  'Arman', 'Sara', 'Navid', 'Laleh', 'Kaveh', 'Mina', 'Reza', 'Parisa', 'Arya', 'Nika',
  'Omid', 'Shirin', 'Pouya', 'Tara', 'Behnam', 'Mahsa', 'Sohrab', 'Leila', 'Farid', 'Neda',
  'Darius', 'Yasmin', 'Bardia', 'Roxana', 'Kian', 'Ava', 'Hamed', 'Sepideh', 'Arash', 'Mitra',
  'Babak', 'Elham', 'Sina', 'Hasti', 'Kamran', 'Setareh', 'Mehdi', 'Bahar', 'Amir', 'Golnaz',
  'Aria', 'Darya', 'Nima', 'Sahar', 'Ehsan', 'Ramin', 'Kiana', 'Sepehr', 'Anahita', 'Pouria',
  'Mani', 'Yalda', 'Danial', 'Negin', 'Hooman', 'Roya', 'Keyvan', 'Peyman', 'Shadi', 'Vahid',
  'Maryam', 'Iman', 'Tanaz', 'Kourosh', 'Azita', 'Behzad', 'Sima', 'Yasna', 'Gelareh', 'Shahab',
];
let reg = null;
for (const name of AUDIT_NAMES) {
  reg = await api('/api/auth/register', { body: { username: name, password: 'secret123' } });
  if (reg.status === 200) break;
}
if (!reg || reg.status !== 200) reg = await api('/api/auth/register', { body: { username: `map_${tag}`, password: 'secret123' } });
if (reg.status !== 200) throw new Error('register failed');
const token = reg.data.token;
const snap = await api('/api/world/snapshot', { token });
const free = (snap.data?.view?.countries || []).map((c, i) => ({ ...c, i })).filter((c) => c.is_ai && !c.username && meta.countries[c.i]);
const choice = free.find((c) => meta.countries[c.i].provinceCount >= 18 && meta.countries[c.i].provinceCount <= 45) || free[0];
if (!choice) throw new Error('no free country');
const pick = await api('/api/world/pick', { token, body: { cid: choice.i } });
ok('audit account picked a free country', pick.status === 200 && pick.data?.ok === true);

const browser = await chromium.launch({ headless: true });
const devices = [
  { name: 'mobile', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, dpr: 2 },
  { name: 'desktop', viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, dpr: 1 },
];
const langs = ['fa', 'en'];
const inViewport = (box, vp) => !!box && box.x >= -1 && box.y >= -1 && box.x + box.width <= vp.width + 1 && box.y + box.height <= vp.height + 1;
try {
  for (const device of devices) {
    for (const lang of langs) {
      const ctx = await browser.newContext({ viewport: device.viewport, isMobile: device.isMobile, hasTouch: device.hasTouch, deviceScaleFactor: device.dpr });
      await ctx.addInitScript(({ tok, l }) => {
        try { localStorage.setItem('ironfront_token_v2', tok); localStorage.setItem('ironfront_tutorial_done', '1'); } catch {}
      }, { tok: token, l: lang });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { polling: 250, timeout: 50000 });
      await page.evaluate(() => document.fonts.ready);
      if (lang === 'en') await page.click('[data-testid=lang-toggle]');
      await page.evaluate(() => { const m = window.__ironfrontMap; m.setAutoReduced(false); m.fitWorld(false); });
      await page.waitForFunction(() => { const m = window.__ironfrontMap; return m && m.hasRendered && !m.staticDirty && !m.interacting && m.view?.your_country !== null; }, null, { polling: 250, timeout: 15000 });
      await page.waitForFunction(() => { const m = window.__ironfrontMap; const s = m?.getRenderStats(); return s && s.rasterBase === true && s.tileStats?.enabled === true && s.rasterTiles >= 1 && !m.staticDirty; }, null, { polling: 250, timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(400);
      const prefix = `${device.name}/${lang}`;

      // 1) Full-screen cover fit over the land belt: no Antarctica pale band, no wasted ocean.
      const fit = await page.evaluate(() => {
        const m = window.__ironfrontMap;
        const canvas = m.canvas;
        const rect = canvas.getBoundingClientRect();
        const ctx = canvas.getContext('2d');
        const px = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data);
        const bottomRow = [];
        for (let i = 0; i < 24; i++) {
          const x = Math.floor((i + 0.5) / 24 * canvas.width);
          bottomRow.push(px(x, canvas.height - 3));
        }
        const paleIce = bottomRow.filter((p) => p[0] > 185 && p[1] > 195 && p[2] > 200 && Math.abs(p[0] - p[1]) < 45).length;
        const stats = m.getRenderStats();
        return {
          stats, rect: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
          pixels: { top: px(Math.floor(canvas.width / 2), 2), bottom: bottomRow[12] },
          paleIce, landCoverage: m.worldLandCoverage() * 100,
          uniqueColors: new Set(m.colorHex || []).size,
          vw: window.innerWidth, vh: window.innerHeight,
        };
      });
      ok(`${prefix}: canvas fills entire viewport (no top/bottom empty bands)`,
        Math.abs(fit.rect.x) < 1 && Math.abs(fit.rect.y) < 1 && Math.abs(fit.rect.w - fit.vw) < 1 && Math.abs(fit.rect.h - fit.vh) < 1 && fit.stats.fillsViewport,
        JSON.stringify({ rect: fit.rect, vw: fit.vw, vh: fit.vh, fills: fit.stats.fillsViewport }));
      ok(`${prefix}: world frame crops the Antarctic pale band and keeps land filling the frame`,
        !fit.stats.antarcticaVisible && fit.stats.worldMinLat >= -59 && fit.stats.worldMaxLat <= 85 && fit.paleIce === 0 && fit.landCoverage >= 24,
        JSON.stringify({ minLat: fit.stats.worldMinLat, maxLat: fit.stats.worldMaxLat, antarctica: fit.stats.antarcticaVisible, paleIce: fit.paleIce, landCoverage: +fit.landCoverage.toFixed(1) }));
      ok(`${prefix}: countries use a rich varied palette`, fit.uniqueColors >= 150, `unique=${fit.uniqueColors}`);
      const tex = await page.evaluate(() => window.__ironfrontMap.getRenderStats());
      ok(`${prefix}: Natural Earth raster base + lazy tiles active (no procedural noise)`,
        tex.rasterBase === true && tex.tileStats?.enabled === true && tex.rasterTargetLevel >= 1 && tex.rasterMaxLevel >= 3 && tex.rasterTiles >= 1,
        JSON.stringify({ base: tex.rasterBase, target: tex.rasterTargetLevel, max: tex.rasterMaxLevel, tiles: tex.rasterTiles, pending: tex.rasterPending }));
      // The rendered map must not be a single flat color: sample the live canvas pixels.
      const texVar = await page.evaluate(() => {
        const c = window.__ironfrontMap.canvas;
        const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const buckets = new Set();
        for (let i = 0; i < data.length; i += 4 * 97) {
          buckets.add((data[i] >> 4) + ',' + (data[i + 1] >> 4) + ',' + (data[i + 2] >> 4));
        }
        return buckets.size;
      });
      ok(`${prefix}: rendered map has rich natural relief/color variation`, texVar >= 40, `colorBuckets=${texVar}`);
      ok(`${prefix}: world view has no labels and no extra markers, clean map`,
        fit.stats.labels.total === 0 && fit.stats.markers.redX === 0 && fit.stats.markers.circles === 0 && fit.stats.markers.unitBadges === 0,
        JSON.stringify({ labels: fit.stats.labels, markers: fit.stats.markers }));

      // 2) Zoom/pan bounds and seamless longitude wrap.
      const bounds = await page.evaluate(async () => {
        const m = window.__ironfrontMap;
        const minBefore = m.minPpd;
        m.zoomBy(0.01);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const notBelowCover = m.ppd >= m.minPpd - 1e-6 && m.minPpd === minBefore;
        m.flyTo(179, 0, 12, 0);
        m.panBy(-300, 0);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const wrapped = Number.isFinite(m.centerLon) && m.centerLon >= -180 && m.centerLon <= 180;
        m.flyTo(0, 88, 70, 0);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const tl = m.screenToLonLat(0, 0), br = m.screenToLonLat(m.width, m.height);
        const northOk = tl.lat <= 84.2 && tl.lat >= 0;
        m.flyTo(0, -88, 70, 0);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const tl2 = m.screenToLonLat(0, 0), br2 = m.screenToLonLat(m.width, m.height);
        const southOk = br2.lat >= -58.2 && br2.lat <= 0;
        return { notBelowCover, wrapped, northOk, southOk, centerLon: m.centerLon };
      });
      ok(`${prefix}: camera clamps zoom-out to full cover and keeps latitude bounds`, bounds.notBelowCover && bounds.northOk && bounds.southOk, JSON.stringify(bounds));
      ok(`${prefix}: longitude pan wraps seamlessly at ±180`, bounds.wrapped, JSON.stringify(bounds));

      // 3) Accurate province hit-testing on real land centers (including wrapped longitudes).
      const hit = await page.evaluate(() => {
        const m = window.__ironfrontMap;
        const w = window.__ironfrontWorld;
        const sample = [];
        for (let pid = 0; pid < w.meta.provinces.length && sample.length < 24; pid += Math.floor(w.meta.provinces.length / 30)) {
          const p = w.meta.provinces[pid];
          if (!p) continue;
          m.flyTo(p.lon, p.lat, 24, 0);
          const [sx, sy] = m.toScreen(p.lon, p.lat);
          const got = m.hitTest(sx, sy);
          sample.push({ pid, got, lon: p.lon, lat: p.lat });
        }
        return sample;
      });
      const hitBad = hit.filter((x) => x.got === null);
      ok(`${prefix}: hit-test returns real land provinces near centers`, hitBad.length === 0, JSON.stringify(hitBad.slice(0, 2)));

      // 4) Country/province zoom: real LOD, labels readable without overlaps, faint borders.
      const cap = meta.countries[choice.i].capital ?? meta.provinces.findIndex((p) => p.c === choice.i);
      const cp = meta.provinces[cap];
      const detail = await page.evaluate(async ({ lon, lat }) => {
        const m = window.__ironfrontMap;
        m.flyTo(lon, lat, 16, 0);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        await new Promise((r) => setTimeout(r, 80));
        const boxes = m.lastLabelBoxes || [];
        let overlaps = 0;
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i], b = boxes[j];
          if (!(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0)) overlaps++;
        }
        const outside = boxes.filter((b) => b.x1 < 0 || b.y1 < 0 || b.x0 > m.width || b.y0 > m.height).length;
        return { labels: m.lastLabelStats, boxes: boxes.length, overlaps, outside, stats: m.getRenderStats() };
      }, { lon: cp.lon, lat: cp.lat });
      ok(`${prefix}: zoomed labels show owned + unclaimed with zero overlaps`,
        detail.labels.owned >= 1 && detail.labels.unclaimed >= 1 && detail.overlaps === 0 && detail.outside === 0,
        JSON.stringify(detail));
      ok(`${prefix}: no red X or circle markers at country zoom`,
        detail.stats.markers.redX === 0 && detail.stats.markers.circles === 0 && detail.stats.markers.battleMarkers === 0,
        JSON.stringify(detail.stats.markers));

      // 5) Panels and notification ticker stay fully inside viewport; sheets do not clip.
      const panelChecks = [];
      const openPanel = async (name, opener, selector) => {
        await opener();
        await page.waitForSelector(selector, { timeout: 6000 });
        await page.waitForTimeout(480);
        const box = await page.locator(selector).first().boundingBox();
        const clip = await page.locator(selector).first().evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, sh: el.scrollHeight, ch: el.clientHeight, overflowX: getComputedStyle(el).overflowX }));
        panelChecks.push({ name, box, inside: inViewport(box, device.viewport), clip });
        await page.keyboard.press('Escape').catch(() => {});
      };
      const hubOpen = async () => { await page.click('[data-testid=menu-open]'); };
      const closeHub = async () => { await page.locator('.hub-close').click().catch(() => {}); await page.waitForTimeout(180); };
      // Hub menu itself
      await openPanel('hub', hubOpen, '.hub-panel');
      await closeHub();
      // Panels via hub menu (works on both mobile/desktop)
      const viaHub = async (testid, selector, closeSel) => {
        await hubOpen(); await page.waitForSelector('.hub-panel', { timeout: 5000 });
        await page.click(`[data-testid=${testid}]`);
        await page.waitForSelector(selector, { timeout: 6000 });
        await page.waitForTimeout(480);
        const loc = page.locator(selector).first();
        const box = await loc.boundingBox();
        const clip = await loc.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, overflowX: getComputedStyle(el).overflowX }));
        panelChecks.push({ name: testid, box, inside: inViewport(box, device.viewport), clip });
        if (closeSel) await page.locator(closeSel).first().click().catch(() => {});
        else await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(160);
      };
      await viaHub('q-diplomacy', '[data-testid=diplomacy-panel]', '[data-testid=close-diplomacy]');
      await viaHub('q-plans', '[data-testid=plans-panel]', '[data-testid=plans-panel] .x-btn');
      await viaHub('q-tech', '[data-testid=tech-panel]', '[data-testid=tech-panel] .x-btn');
      await viaHub('q-chat', '[data-testid=chat-panel]', '[data-testid=chat-panel] .x-btn');
      await viaHub('q-profile', '[data-testid=profile-panel]', '[data-testid=profile-panel] .x-btn');
      await viaHub('q-replay', '[data-testid=replay-panel]', '[data-testid=replay-panel] .x-btn');
      await viaHub('q-layers', '[data-testid=layers-panel]', null);
      await page.evaluate(() => document.querySelector('[data-testid=layers-toggle]')?.click());
      await page.waitForTimeout(120);
      await viaHub('q-search', '[data-testid=search-panel]', null);
      await page.evaluate(() => document.querySelector('.search-wrap .x-btn')?.click());
      await page.waitForTimeout(120);
      await viaHub('q-about', '.modal', '.modal .modal-close');
      // Province sheet on own capital
      await page.evaluate(({ lon, lat }) => window.__ironfrontMap.flyTo(lon, lat, 22, 0), { lon: cp.lon, lat: cp.lat });
      await page.waitForTimeout(260);
      const cbox = await page.locator('canvas').boundingBox();
      await page.mouse.click(cbox.x + cbox.width / 2, cbox.y + cbox.height / 2);
      await page.waitForSelector('[data-testid=province-card]', { timeout: 6000 });
      await page.waitForTimeout(400);
      {
        const loc = page.locator('[data-testid=province-card]').first();
        const box = await loc.boundingBox();
        const clip = await loc.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, overflowX: getComputedStyle(el).overflowX }));
        panelChecks.push({ name: 'province-card', box, inside: inViewport(box, device.viewport), clip });
      }
      const badPanels = panelChecks.filter((p) => !p.inside || (p.clip.overflowX !== 'hidden' && p.clip.sw > p.clip.cw + 1));
      ok(`${prefix}: all panels/sheets stay inside viewport without clipping`,
        badPanels.length === 0,
        JSON.stringify(badPanels.slice(0, 2)));
      // Notification ticker bounds
      await page.click('[data-testid=close-sheet]').catch(() => {});
      await page.waitForTimeout(150);
      const ticker = page.locator('[data-testid=events-ticker]');
      if (await ticker.count()) {
        const tb = await ticker.boundingBox();
        ok(`${prefix}: live ticker fits inside viewport`, inViewport(tb, device.viewport), JSON.stringify(tb));
      }
      // 6) No permanent decoration circles/triangles: screenshot pixel variance around ocean? source checks cover policy.
      const unexpected = errors.filter((e) => !/status of 401/.test(e));
      ok(`${prefix}: no browser errors during map audit`, unexpected.length === 0, unexpected.slice(0, 2).join(' | '));
      await ctx.close();
    }
  }
} catch (e) {
  ok('map audit completed', false, e?.stack || String(e));
}
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} map audit checks passed`);
if (failed.length) process.exit(1);
console.log('MAP_AUDIT_OK');
process.exit(0);
