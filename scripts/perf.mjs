// Weak-phone gate: first-load weight (gzip), time-to-interactive, memory, and real
// world/country/province pan+zoom FPS on a fixed throttled mobile profile.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const gz = (file) => zlib.gzipSync(fs.readFileSync(file), { level: 9 }).length;
function dirFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...dirFiles(p));
    else out.push(p);
  }
  return out;
}
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'client/static/world/manifest.json'), 'utf8'));
let worldGzip = 0;
for (const f of manifest.files) worldGzip += gz(path.join(root, 'client/static/world', f.file));
const distFiles = dirFiles(path.join(root, 'client/dist'));
let appGzip = 0;
for (const f of distFiles) appGzip += gz(f);
for (const rel of ['static/fonts/Vazirmatn-Regular.woff2', 'static/icons/icon.svg', 'static/manifest.webmanifest', 'static/sw.js']) {
  const p = path.join(root, 'client', rel);
  if (fs.existsSync(p)) appGzip += gz(p);
}
// Initial assets that must be requested before the first interactive map (base meta + world outline).
const baseWorldFiles = ['meta-base.json', 'lod0.json', 'tiles/base.webp'];
let initialWorldGzip = 0;
for (const f of baseWorldFiles) initialWorldGzip += gz(path.join(root, 'client/static/world', f));
// Main app chunk only (admin bundle is a separate route, not part of the player first load).
const mainAssets = distFiles.filter((f) => /\/index\.html$|\/assets\/main-.*\.(js|css)$/.test(f) && !/admin-/.test(f));
let initialAppGzip = 0;
for (const f of mainAssets) initialAppGzip += gz(f);
for (const rel of ['static/fonts/Vazirmatn-Regular.woff2', 'static/icons/icon.svg', 'static/manifest.webmanifest', 'static/sw.js']) {
  const p = path.join(root, 'client', rel);
  if (fs.existsSync(p)) initialAppGzip += gz(p);
}
const initialAssetsGzipKb = +((initialAppGzip + initialWorldGzip) / 1024).toFixed(1);

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send('Network.enable');
await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
await cdp.send('Network.emulateNetworkConditions', {
  offline: false, latency: 80,
  downloadThroughput: (4 * 1024 * 1024) / 8,
  uploadThroughput: (1.5 * 1024 * 1024) / 8,
});
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
let initialTransferBytes = 0;
let totalTransferBytes = 0;
let countingInitial = true;
cdp.on('Network.loadingFinished', (ev) => {
  const n = Number(ev.encodedDataLength || 0);
  totalTransferBytes += n;
  if (countingInitial) initialTransferBytes += n;
});
await page.addInitScript(() => { window.__t0 = performance.now(); });
const t0 = Date.now();
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !!window.__ironfrontWorld?.loaded?.base, null, { timeout: 30000 });
await page.waitForSelector('.loading-overlay', { state: 'detached', timeout: 30000 });
await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const firstMapPaintMs = Date.now() - t0;
countingInitial = false;
const initialTransferKb = +(initialTransferBytes / 1024).toFixed(1);
await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 60000 });
await page.evaluate(() => document.fonts.ready);
await page.waitForFunction(() => !!window.__ironfrontMap?.view, null, { timeout: 15000 });
await page.waitForTimeout(1200);
const navTiming = await page.evaluate(() => {
  const n = performance.getEntriesByType('navigation')[0];
  return { domContentLoaded: n ? Math.round(n.domContentLoadedEventEnd) : null, now: Math.round(performance.now()) };
});
const fullWorldDownloadKb = +(totalTransferBytes / 1024).toFixed(1);
const heapInfo = await page.evaluate(() => ({
  heapMb: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
}));
const rasterInfo = await page.evaluate(() => {
  const s = window.__ironfrontMap?.getRenderStats?.() || {};
  return {
    base: s.rasterBase, tiles: s.rasterTiles, pending: s.rasterPending,
    targetLevel: s.rasterTargetLevel, maxLevel: s.rasterMaxLevel,
  };
});

async function settle(setup) {
  await page.evaluate(setup);
  await page.waitForFunction(() => {
    const m = window.__ironfrontMap;
    if (!m || !m.hasRendered || m.staticDirty || m.interacting || m.anim || !m.view) return false;
    const s = m.getRenderStats();
    return s.rasterBase === true && s.rasterTiles >= 1 && s.rasterPending === 0 && s.rasterQueued === 0;
  }, null, { timeout: 15000 });
  await page.waitForTimeout(750);
}

async function measureOnce(name, setup, mode, ms) {
  const settleT0 = performance.now();
  await settle(setup);
  const settleMs = Math.round(performance.now() - settleT0);
  const res = await page.evaluate(async ({ mode, ms }) => {
    const map = window.__ironfrontMap;
    let step = 0;
    let iv = null;
    if (mode === 'panzoom') {
      iv = setInterval(() => {
        step++;
        if (step % 2 === 0) map.zoomBy(step % 4 === 0 ? 1.04 : 1 / 1.04);
        map.panBy(step % 2 === 0 ? 7 : -7, step % 3 === 0 ? 4 : -4);
      }, 34);
    }
    if (mode === 'panzoom') await new Promise((r) => setTimeout(r, 120));
    const frames = [];
    let last = performance.now();
    let running = true;
    const loop = (now) => { frames.push(now - last); last = now; if (running) requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    await new Promise((r) => setTimeout(r, ms));
    running = false;
    if (iv) clearInterval(iv);
    await new Promise((r) => setTimeout(r, 70));
    const sorted = [...frames].sort((a, b) => a - b);
    const sum = frames.reduce((a, b) => a + b, 0);
    const avgMs = sum / frames.length;
    const p99 = sorted[Math.floor(sorted.length * 0.99)] || 0;
    const p95 = sorted[Math.floor(sorted.length * 0.95)] || 0;
    return {
      frames: frames.length,
      fps: +(1000 / (avgMs || 1)).toFixed(1),
      onePercentLowFps: +(1000 / (p99 || 1)).toFixed(1),
      minFps: +(1000 / (sorted[sorted.length - 1] || 1)).toFixed(1),
      avgFrameMs: +avgMs.toFixed(2),
      p95FrameMs: +p95.toFixed(2),
      p99FrameMs: +p99.toFixed(2),
      maxFrameMs: +sorted[sorted.length - 1].toFixed(2),
      heapMb: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
      qualityLevel: map.getRenderStats().qualityLevel,
      labels: map.getRenderStats().labels,
      staticMs: map.getRenderStats().staticMs,
    };
  }, { mode, ms });
  return { name, mode, settleMs, ...res };
}
const median = (arr) => { const a = [...arr].sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
async function measureScenario(name, setup, mode, runs = 1, ms = 2400) {
  const list = [];
  for (let i = 0; i < runs; i++) list.push(await measureOnce(name, setup, mode, ms));
  if (list.length === 1) return list[0];
  const keys = ['fps', 'onePercentLowFps', 'minFps', 'avgFrameMs', 'p95FrameMs', 'p99FrameMs', 'maxFrameMs', 'heapMb', 'staticMs', 'settleMs'];
  const out = { name, mode, runs: list.length, samples: list.map((x) => ({ fps: x.fps, onePercentLowFps: x.onePercentLowFps, p99FrameMs: x.p99FrameMs })) };
  for (const k of keys) out[k] = median(list.map((x) => x[k]));
  out.qualityLevel = list[list.length - 1].qualityLevel;
  out.labels = list[list.length - 1].labels;
  return out;
}

const scenarios = [];
scenarios.push(await measureScenario('world', () => { const m = window.__ironfrontMap; m.setAutoReduced(false); m.fitWorld(false); }, 'panzoom', 3, 2400));
scenarios.push(await measureScenario('continent', () => { const m = window.__ironfrontMap; m.setAutoReduced(false); m.flyTo(51, 35, 9, 0); }, 'panzoom', 3, 2400));
scenarios.push(await measureScenario('country', () => { const m = window.__ironfrontMap; m.setAutoReduced(false); m.flyTo(51, 35, 16, 0); }, 'panzoom', 3, 2400));
scenarios.push(await measureScenario('province', () => { const m = window.__ironfrontMap; m.setAutoReduced(false); m.flyTo(51, 35, 42, 0); }, 'panzoom', 3, 2400));

const report = {
  profile: 'mobile 390x844 dpr2, 4G 4Mbps/80ms RTT, CPU 4x throttle, cache disabled',
  initialPayloadKb: initialTransferKb,
  initialTransferKb,
  initialAssetsGzipKb,
  firstLoadLimitKb: 300,
  fullWorldDownloadKb,
  worldFilesGzipKb: +(worldGzip / 1024).toFixed(1),
  appGzipKb: +(appGzip / 1024).toFixed(1),
  gzipLimitKb: 300,
  firstMapPaintMs,
  timeToInteractiveMs: firstMapPaintMs,
  firstMapPaintBudgetMs: 4000,
  navNowMs: navTiming.now,
  heapMb: heapInfo.heapMb,
  heapLimitMb: 60,
  raster: rasterInfo,
  tileTransferAfterInitialKb: +(totalTransferBytes / 1024 - initialTransferKb).toFixed(1),
  fpsFloor: 50,
  onePercentFloor: 15,
  scenarios,
};
console.log(JSON.stringify(report, null, 2));
const outPath = process.env.PERF_OUT || '/tmp/opencode/perf-report.json';
fs.writeFileSync(path.isAbsolute(outPath) ? outPath : path.join(root, outPath), JSON.stringify(report, null, 2));
await browser.close();
const failures = [];
if (report.initialPayloadKb > report.firstLoadLimitKb) failures.push(`first load ${report.initialPayloadKb}KB > ${report.firstLoadLimitKb}KB gzip`);
if (report.initialAssetsGzipKb > report.firstLoadLimitKb) failures.push(`initial assets ${report.initialAssetsGzipKb}KB > ${report.firstLoadLimitKb}KB gzip`);
if (report.firstMapPaintMs >= report.firstMapPaintBudgetMs) failures.push(`first paint ${report.firstMapPaintMs}ms >= ${report.firstMapPaintBudgetMs}ms`);
if (report.heapMb === null) failures.push('heap not measured');
else if (report.heapMb >= report.heapLimitMb) failures.push(`heap ${report.heapMb}MB >= ${report.heapLimitMb}MB`);
for (const s of scenarios) {
  if (s.fps < report.fpsFloor) failures.push(`${s.name} pan/zoom fps ${s.fps} < ${report.fpsFloor}`);
  if (s.onePercentLowFps < report.onePercentFloor) failures.push(`${s.name} 1% low fps ${s.onePercentLowFps} < ${report.onePercentFloor}`);
}
if (failures.length) { console.error('PERF_FAIL: ' + failures.join('; ')); process.exit(1); }
console.log('PERF_OK');
process.exit(0);
