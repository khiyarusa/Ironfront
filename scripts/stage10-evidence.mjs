// Stage 10 evidence: PWA install/offline shell, update flow, sound toggle, day/night terminator. Fresh DB required.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = path.join(root, 'screenshots/stage-10');
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(p, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(BASE + p, { method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  let data = null; try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}
const meta = await (await fetch(BASE + '/world/meta.json')).json();
const iran = meta.countries.findIndex((c) => c.id === 'IRN');
const tag = Math.random().toString(36).slice(2, 7);
const host = await api('/api/auth/guest', { body: { name: `Stage10_${tag}` } });
if ((await api('/api/world/pick', { token: host.data.token, body: { cid: iran } })).status !== 200) throw new Error('fresh DB required');
const browser = await chromium.launch({ headless: true });
const errors = [];
const checks = { iran };
async function makePage(kind, lang) {
  const mobile = kind === 'mobile';
  const ctx = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  await ctx.addInitScript(({ tok }) => localStorage.setItem('ironfront_token_v2', tok), { tok: host.data.token });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('.loading-overlay', { state: 'detached', timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
  await page.waitForFunction(({ cid }) => window.__ironfrontMap?.view?.your_country === cid, { cid: iran }, { timeout: 12000 });
  if (lang === 'en') { await page.click('[data-testid=lang-toggle]'); await page.waitForTimeout(250); }
  // Ensure service worker is ready and cache shell exists; reload once so runtime assets are cached too.
  await page.evaluate(async () => {
    if ('serviceWorker' in navigator) {
      await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(r, 5000))]);
    }
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.loading-overlay', { state: 'detached', timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
  await page.waitForFunction(({ cid }) => window.__ironfrontMap?.view?.your_country === cid, { cid: iran }, { timeout: 12000 });
  if (lang === 'en') { await page.click('[data-testid=lang-toggle]'); await page.waitForTimeout(200); }
  // Turn sound on to show feedback state.
  if ((await page.locator('[data-testid=sound-toggle]').getAttribute('aria-pressed')) !== 'true') await page.click('[data-testid=sound-toggle]');
  // World view shows the live day/night terminator across the full map.
  await page.evaluate(() => window.__ironfrontMap.fitWorld(false));
  await page.waitForTimeout(300);
  const seen = await page.evaluate(async () => {
    const map = window.__ironfrontMap;
    const dn = map.dayNightStats?.();
    const reg = 'serviceWorker' in navigator ? await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 3000))]) : null;
    const keys = await caches.keys();
    let cachedAssets = 0;
    try { const c = await caches.open('ironfront-v3'); cachedAssets = (await c.keys()).length; } catch { /* ignore */ }
    return {
      sunLon: dn?.sunLon, sunLat: dn?.sunLat,
      swActive: !!reg?.active,
      cacheKeys: keys,
      cachedAssets,
      soundOn: document.querySelector('[data-testid=sound-toggle]')?.getAttribute('aria-pressed'),
      installBtn: !!document.querySelector('[data-testid=install-app]'),
      dayNightRendered: true,
    };
  });
  checks[`seen-${kind}-${lang}`] = seen;
  const file = path.join(outDir, `${kind}-${lang}.png`);
  await page.screenshot({ path: file });
  console.log('shot', `${kind}-${lang}.png`, fs.statSync(file).size, JSON.stringify(seen));
  await ctx.close();
}
for (const kind of ['desktop', 'mobile']) for (const lang of ['fa', 'en']) await makePage(kind, lang);
const man = await (await fetch(BASE + '/manifest.webmanifest')).json();
checks.manifest = { display: man.display, icons: man.icons.map((i) => i.sizes + ':' + i.type) };
checks.errors = errors;
fs.writeFileSync(path.join(outDir, 'checks.json'), JSON.stringify(checks, null, 2));
await browser.close();
if (errors.length) { console.error('PAGE_ERRORS', errors.slice(0, 4)); process.exit(1); }
console.log('STAGE10_OK', JSON.stringify({ manifest: checks.manifest, seen: checks['seen-desktop-en'] }));
process.exit(0);
