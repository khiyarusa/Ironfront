// Stage 11 evidence: guided map-first tutorial, profile/medals/season history panel.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = path.join(root, 'screenshots/stage-11');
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
const cap = meta.countries[iran].capital;
const capProv = meta.provinces[cap];
const tag = Math.random().toString(36).slice(2, 7);
const host = await api('/api/auth/guest', { body: { name: `Stage11_${tag}` } });
if ((await api('/api/world/pick', { token: host.data.token, body: { cid: iran } })).status !== 200) throw new Error('fresh DB required');
const prof = (await api('/api/world/profile', { token: host.data.token })).data;
const browser = await chromium.launch({ headless: true });
const errors = [];
const checks = { iran, profile: { username: prof.username, rank: prof.rank, score: prof.score, medals: prof.medals, season_history: prof.season_history, coalition: prof.coalition } };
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
  await page.waitForSelector('[data-testid=tutorial-hint]', { timeout: 5000 });
  await page.evaluate(({ lon, lat, ppd }) => window.__ironfrontMap.flyTo(lon, lat, ppd, 0), { lon: capProv.lon, lat: capProv.lat, ppd: mobile ? 9 : 12 });
  await page.waitForTimeout(250);
  if (!mobile) {
    await page.click('[data-testid=profile-toggle]');
    await page.waitForSelector('[data-testid=profile-panel]', { timeout: 5000 });
    await page.waitForFunction(() => !!document.querySelector('[data-testid=medals-list]'), null, { timeout: 5000 }).catch(() => {});
  }
  await page.waitForTimeout(200);
  const seen = await page.evaluate(() => ({
    tutorial: !!document.querySelector('[data-testid=tutorial-hint]'),
    tutorialText: document.querySelector('[data-testid=tutorial-hint] .tutorial-text')?.textContent || '',
    profilePanel: !!document.querySelector('[data-testid=profile-panel]'),
    medalsList: !!document.querySelector('[data-testid=medals-list]'),
  }));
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
console.log('STAGE11_OK', JSON.stringify({ profile: checks.profile, seen: checks['seen-desktop-en'] }));
process.exit(0);
