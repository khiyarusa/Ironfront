// Stage 17 evidence: color-blind palette + reduced motion UI, keyboard map control, security/load reports.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = path.join(root, 'screenshots/stage-17');
fs.mkdirSync(outDir, { recursive: true });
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
const host = await api('/api/auth/guest', { body: { name: `Stage17_${Math.random().toString(36).slice(2, 7)}` } });
if ((await api('/api/world/pick', { token: host.data.token, body: { cid: iran } })).status !== 200) throw new Error('fresh DB required');
const loadReport = fs.existsSync(path.join(outDir, 'load.json')) ? JSON.parse(fs.readFileSync(path.join(outDir, 'load.json'), 'utf8')) : null;
const secReport = fs.existsSync(path.join(outDir, 'security.json')) ? JSON.parse(fs.readFileSync(path.join(outDir, 'security.json'), 'utf8')) : null;
const browser = await chromium.launch({ headless: true });
const errors = [];
const checks = { iran, load: loadReport, security: secReport ? { ok: secReport.ok, headers: secReport.checks.headers, rateLimit: secReport.checks.rateLimit } : null };
async function makePage(kind, lang) {
  const mobile = kind === 'mobile';
  const ctx = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  await ctx.addInitScript(({ tok }) => {
    localStorage.setItem('ironfront_token_v2', tok);
    localStorage.setItem('ironfront_tutorial_done', '1');
    localStorage.setItem('ironfront_cb', '1');
    localStorage.setItem('ironfront_rm', '1');
  }, { tok: host.data.token });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('.loading-overlay', { state: 'detached', timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
  await page.waitForFunction(({ cid }) => window.__ironfrontMap?.view?.your_country === cid, { cid: iran }, { timeout: 12000 });
  if (lang === 'en') { await page.click('[data-testid=lang-toggle]'); await page.waitForTimeout(250); }
  // Keyboard pan/zoom check.
  const before = await page.evaluate(async () => { const m = window.__ironfrontMap; m.flyTo(48, 30, 6, 0); await new Promise((r) => setTimeout(r, 60)); return { lon: m.centerLon, ppd: m.ppd }; });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('+');
  await page.waitForTimeout(80);
  const after = await page.evaluate(() => ({ lon: window.__ironfrontMap.centerLon, ppd: window.__ironfrontMap.ppd }));
  const seen = await page.evaluate(() => {
    const map = window.__ironfrontMap;
    const rootEl = document.querySelector('.map-root');
    return {
      colorBlind: map.colorBlindMode,
      reducedMotion: map.reducedMotion,
      cbClass: !!rootEl?.classList.contains('cb-mode'),
      rmClass: !!rootEl?.classList.contains('reduce-motion'),
      palette0: map.colorHex?.[0] || null,
      footer: document.querySelector('.top-resources')?.textContent?.trim().slice(0, 30) || '',
    };
  });
  seen.keyboard = { moved: after.lon !== before.lon, zoomed: after.ppd > before.ppd };
  checks[`seen-${kind}-${lang}`] = seen;
  const file = path.join(outDir, `${kind}-${lang}.png`);
  await page.screenshot({ path: file });
  console.log('shot', `${kind}-${lang}.png`, fs.statSync(file).size, JSON.stringify(seen));
  await ctx.close();
}
for (const kind of ['desktop', 'mobile']) for (const lang of ['fa', 'en']) await makePage(kind, lang);
checks.errors = errors;
fs.writeFileSync(path.join(outDir, 'checks.json'), JSON.stringify(checks, null, 2));
await browser.close();
if (errors.length) { console.error('PAGE_ERRORS', errors.slice(0, 4)); process.exit(1); }
console.log('STAGE17_OK', JSON.stringify({ seen: checks['seen-desktop-en'], load: loadReport?.ws, security: secReport?.ok }));
process.exit(0);
