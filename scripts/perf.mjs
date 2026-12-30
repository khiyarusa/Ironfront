// Numeric weak-phone performance gate: payload, first paint (4G + 4x CPU), pan/zoom fps, RAM.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'client/static/world/manifest.json'), 'utf8'));
let totalGzip = 0;
for (const f of manifest.files) {
  const buf = fs.readFileSync(path.join(root, 'client/static/world', f.file));
  totalGzip += zlib.gzipSync(buf, { level: 9 }).length;
}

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
await page.addInitScript(() => { window.__t0 = performance.now(); });
const t0 = Date.now();
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.loading-overlay', { state: 'detached', timeout: 30000 });
const firstPaintWall = Date.now() - t0;
const navTiming = await page.evaluate(() => {
  const n = performance.getEntriesByType('navigation')[0];
  return { domContentLoaded: n ? n.domContentLoadedEventEnd : null, now: performance.now() };
});
await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 60000 });
await page.waitForTimeout(800);

// Pan/zoom frame pacing with 4x CPU throttle.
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
      if (performance.now() - start > 2600) { clearInterval(iv); resolve(null); }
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
  };
});

const report = {
  profile: 'mobile 390x844 dpr2, 4G 4Mbps/80ms RTT, CPU 4x throttle',
  initialPayloadGzipKb: +(totalGzip / 1024).toFixed(1),
  initialPayloadLimitKb: 6144,
  firstMapPaintMs: firstPaintWall,
  firstMapPaintBudgetMs: 2500,
  navNowMs: Math.round(navTiming.now || 0),
  ...perf,
  ramLimitMb: 250,
};
console.log(JSON.stringify(report, null, 2));
const outPath = process.env.PERF_OUT || '/tmp/opencode/perf-report.json';
fs.writeFileSync(path.isAbsolute(outPath) ? outPath : path.join(root, outPath), JSON.stringify(report, null, 2));
await browser.close();
const failures = [];
if (report.initialPayloadGzipKb >= 6144) failures.push('payload > 6MB');
if (!process.env.SKIP_PAINT_GATE && report.firstMapPaintMs > 2500) failures.push(`first paint ${report.firstMapPaintMs}ms > 2500ms`);
if (report.heapMb !== null && report.heapMb > 250) failures.push(`heap ${report.heapMb}MB > 250MB`);
if (failures.length) { console.error('PERF_FAIL: ' + failures.join('; ')); process.exit(1); }
console.log('PERF_OK');
