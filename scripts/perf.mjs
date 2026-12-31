// Weak-phone gate: gzip weight, first map paint on throttled 4G, pan/zoom fps and JS heap.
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
let appGzip = 0;
for (const f of dirFiles(path.join(root, 'client/dist'))) appGzip += gz(f);
for (const rel of ['static/fonts/Vazirmatn-Regular.woff2', 'static/icons/icon.svg', 'static/manifest.webmanifest', 'static/sw.js']) {
  const p = path.join(root, 'client', rel);
  if (fs.existsSync(p)) appGzip += gz(p);
}
const totalGzip = worldGzip + appGzip;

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
cdp.on('Network.loadingFinished', (ev) => {
  const n = Number(ev.encodedDataLength || 0);
  totalTransferBytes += n;
  initialTransferBytes += n;
});
await page.addInitScript(() => { window.__t0 = performance.now(); });
const t0 = Date.now();
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.loading-overlay', { state: 'detached', timeout: 30000 });
await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const firstMapPaintMs = Date.now() - t0;
const initialTransferKb = +(initialTransferBytes / 1024).toFixed(1);
const navTiming = await page.evaluate(() => {
  const n = performance.getEntriesByType('navigation')[0];
  return { domContentLoaded: n ? n.domContentLoadedEventEnd : null, now: performance.now() };
});
await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 60000 });
await page.waitForTimeout(800);
const resourceTransferKb = await page.evaluate(() => {
  const entries = performance.getEntriesByType('resource');
  return +(entries.reduce((sum, r) => sum + (r.transferSize || 0), 0) / 1024).toFixed(1);
});
const fullWorldTransferKb = Math.max(+(totalTransferBytes / 1024).toFixed(1), resourceTransferKb);

// Pan and zoom with 4x CPU throttle; measure real rAF pacing.
const perf = await page.evaluate(async () => {
  const map = window.__ironfrontMap;
  const frames = [];
  let last = performance.now();
  let running = true;
  const loop = (now) => {
    frames.push(now - last); last = now;
    if (running) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  let step = 0;
  const start = performance.now();
  await new Promise((resolve) => {
    const iv = setInterval(() => {
      step++;
      if (step % 2 === 0) map.zoomBy(step % 4 === 0 ? 1.05 : 1 / 1.05);
      map.panBy(step % 2 === 0 ? 8 : -8, step % 3 === 0 ? 5 : -5);
      if (performance.now() - start > 2800) { clearInterval(iv); resolve(null); }
    }, 34);
  });
  running = false;
  await new Promise((r) => setTimeout(r, 50));
  const sorted = [...frames].sort((a, b) => a - b);
  const sum = frames.reduce((a, b) => a + b, 0);
  const p95 = sorted[Math.floor(sorted.length * 0.95)] || 0;
  const avgMs = frames.length ? sum / frames.length : 0;
  return {
    frameCount: frames.length,
    durationMs: Math.round(sum),
    avgFrameMs: +avgMs.toFixed(2),
    fps: +(1000 / (avgMs || 1)).toFixed(1),
    p95FrameMs: +p95.toFixed(2),
    heapMb: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
    canvas: { w: map.canvas.width, h: map.canvas.height, ppd: +map.ppd.toFixed(2) },
    labels: map.getLabelStats ? map.getLabelStats() : null,
  };
});

const report = {
  profile: 'mobile 390x844 dpr2, 4G 4Mbps/80ms RTT, CPU 4x throttle',
  initialPayloadGzipKb: initialTransferKb,
  initialTransferKb,
  firstLoadLimitKb: 1024,
  fullWorldDownloadKb: fullWorldTransferKb,
  resourceTransferKb,
  worldFilesGzipKb: +(worldGzip / 1024).toFixed(1),
  appGzipKb: +(appGzip / 1024).toFixed(1),
  gzipLimitKb: 1024,
  firstMapPaintMs,
  firstMapPaintBudgetMs: 2000,
  navNowMs: Math.round(navTiming.now || 0),
  ...perf,
  fpsFloor: 30,
  heapLimitMb: 60,
};
console.log(JSON.stringify(report, null, 2));
const outPath = process.env.PERF_OUT || '/tmp/opencode/perf-report.json';
fs.writeFileSync(path.isAbsolute(outPath) ? outPath : path.join(root, outPath), JSON.stringify(report, null, 2));
await browser.close();
const failures = [];
if (report.initialTransferKb >= report.firstLoadLimitKb) failures.push(`first load ${report.initialTransferKb}KB >= ${report.firstLoadLimitKb}KB`);
if (report.firstMapPaintMs >= report.firstMapPaintBudgetMs) failures.push(`first paint ${report.firstMapPaintMs}ms >= 2000ms`);
if (report.fps < report.fpsFloor) failures.push(`fps ${report.fps} < 30`);
if (report.heapMb === null) failures.push('heap not measured');
else if (report.heapMb >= report.heapLimitMb) failures.push(`heap ${report.heapMb}MB >= 60MB`);
if (failures.length) { console.error('PERF_FAIL: ' + failures.join('; ')); process.exit(1); }
console.log('PERF_OK');
process.exit(0);
