// Stage 1 visual evidence: live fa/en menus, fresh map and separate admin panel on
// mobile + desktop screenshots, plus short motion videos of the live menus.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const ADMIN_USER = process.env.IRONFRONT_ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.IRONFRONT_ADMIN_PASSWORD || 'ci-admin-password-123';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = process.env.STAGE1_SHOTS || path.join(ROOT, 'screenshots/update-v2-stage1');
fs.mkdirSync(OUT, { recursive: true });

async function api(pathname, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const r = await fetch(BASE + pathname, { method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}

const tag = Math.random().toString(36).slice(2, 7);
// Prepare one guest account owning a free country for map/hub shots + videos.
const guest = await api('/api/auth/guest', { body: { name: `shot_${tag}` } });
const token = guest.data.token;
const snap = await api('/api/world/snapshot', { token });
const meta = await (await fetch(BASE + '/world/meta.json')).json();
const free = snap.data.view.countries.map((c, i) => ({ ...c, i })).filter((c) => c.is_ai && !c.username);
const choice = free.map((c) => ({ c, m: meta.countries[c.i] })).filter((x) => x.m && x.m.provinceCount >= 18 && x.m.provinceCount <= 40)[0]
  || free.map((c) => ({ c, m: meta.countries[c.i] }))[0];
await api('/api/world/pick', { token, body: { cid: choice.c.i } });
const ownPid = meta.countries[choice.c.i].capital ?? meta.provinces.findIndex((p) => p.c === choice.c.i);
const ownProv = meta.provinces[ownPid];

const browser = await chromium.launch({ headless: true });
const devices = [
  { name: 'mobile', viewport: { width: 390, height: 844 }, isMobile: true, dpr: 2, video: { width: 390, height: 844 } },
  { name: 'desktop', viewport: { width: 1280, height: 800 }, isMobile: false, dpr: 1, video: { width: 1280, height: 800 } },
];
const langs = ['fa', 'en'];
const saveShot = async (page, name) => {
  await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: false });
  console.log('shot', name);
};

for (const device of devices) {
  for (const lang of langs) {
    // ---------- auth menu screenshot (logged out) ----------
    const authCtx = await browser.newContext({ viewport: device.viewport, isMobile: device.isMobile, hasTouch: device.isMobile, deviceScaleFactor: device.dpr });
    const authPage = await authCtx.newPage();
    await authPage.addInitScript((l) => { try { localStorage.setItem('ironfront_shot_lang', l); } catch {} }, lang);
    await authPage.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await authPage.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
    if (lang === 'en') { await authPage.click('[data-testid=lang-toggle]'); }
    await authPage.click('[data-testid=auth-open]');
    await authPage.waitForSelector('.auth-modal', { timeout: 5000 });
    await authPage.waitForTimeout(900);
    await saveShot(authPage, `menu-auth-${device.name}-${lang}`);
    await authCtx.close();

    // ---------- map + hub screenshots (authenticated guest with free country) ----------
    const ctx = await browser.newContext({ viewport: device.viewport, isMobile: device.isMobile, hasTouch: device.isMobile, deviceScaleFactor: device.dpr });
    await ctx.addInitScript((t) => { try { localStorage.setItem('ironfront_token_v2', t); localStorage.setItem('ironfront_tutorial_done', '1'); } catch {} }, token);
    const page = await ctx.newPage();
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
    await page.waitForFunction(() => window.__ironfrontMap?.view?.your_country !== null, null, { timeout: 15000 }).catch(() => {});
    if (lang === 'en') { await page.click('[data-testid=lang-toggle]'); }
    await page.waitForTimeout(900);
    // World view: clean, no permanent circles/triangles/dots.
    await page.evaluate(() => window.__ironfrontMap.fitWorld(false));
    await page.waitForTimeout(650);
    await saveShot(page, `map-world-${device.name}-${lang}`);
    // Zoomed country view: real first-level provinces, faint zoom-dependent borders, labels.
    await page.evaluate(({ lon, lat }) => window.__ironfrontMap.flyTo(lon, lat, 13.5, 0), { lon: ownProv.lon, lat: ownProv.lat });
    await page.waitForTimeout(800);
    await saveShot(page, `map-country-${device.name}-${lang}`);
    // Live command hub menu.
    await page.click('[data-testid=menu-open]');
    await page.waitForSelector('.hub-panel', { timeout: 5000 });
    await page.waitForTimeout(750);
    await saveShot(page, `menu-hub-${device.name}-${lang}`);
    await ctx.close();
  }
}

// ---------- separate admin panel screenshots ----------
for (const device of devices) {
  for (const lang of langs) {
    const ctx = await browser.newContext({ viewport: device.viewport, isMobile: device.isMobile, hasTouch: device.isMobile, deviceScaleFactor: device.dpr });
    const page = await ctx.newPage();
    await page.addInitScript((l) => { try { localStorage.setItem('ironfront_admin_lang', l); } catch {} }, lang);
    await page.goto(BASE + '/admin', { waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    await saveShot(page, `admin-login-${device.name}-${lang}`);
    await page.fill('.login-card input[type=text]', ADMIN_USER);
    await page.fill('.login-card input[type=password]', ADMIN_PASS);
    await page.click('.login-card .primary-btn');
    await page.waitForSelector('.topbar', { timeout: 15000 });
    await page.waitForTimeout(900);
    await saveShot(page, `admin-dashboard-${device.name}-${lang}`);
    const nav = device.isMobile ? page.locator('.mobile-nav button') : page.locator('.side-nav .nav-item');
    await nav.nth(1).click();
    await page.waitForTimeout(450);
    const firstPlayer = page.locator('tbody tr').first();
    if (await firstPlayer.count()) { await firstPlayer.click(); await page.waitForTimeout(400); }
    await saveShot(page, `admin-players-${device.name}-${lang}`);
    await nav.nth(3).click();
    await page.waitForTimeout(400);
    await saveShot(page, `admin-audit-${device.name}-${lang}`);
    await ctx.close();
  }
}

// ---------- short motion videos of live menus (auth + hub) ----------
for (const device of devices) {
  for (const lang of langs) {
    const videoDir = path.join(OUT, `_video_${device.name}_${lang}`);
    fs.rmSync(videoDir, { recursive: true, force: true });
    const ctx = await browser.newContext({
      viewport: device.viewport, isMobile: device.isMobile, hasTouch: device.isMobile, deviceScaleFactor: 1,
      recordVideo: { dir: videoDir, size: device.video },
    });
    const page = await ctx.newPage();
    await page.addInitScript(() => { try { localStorage.setItem('ironfront_tutorial_done', '1'); } catch {} });
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
    if (lang === 'en') { await page.click('[data-testid=lang-toggle]'); }
    // Auth live menu motion: open, tab glide, hover/focus, register tab, back, close.
    await page.click('[data-testid=auth-open]');
    await page.waitForSelector('.auth-modal', { timeout: 5000 });
    await page.waitForTimeout(1100);
    await page.hover('[data-testid=auth-tab-register]');
    await page.click('[data-testid=auth-tab-register]');
    await page.waitForTimeout(700);
    await page.fill('[data-testid=auth-name]', 'motion');
    await page.hover('[data-testid=auth-submit]');
    await page.waitForTimeout(700);
    await page.click('[data-testid=auth-tab-login]');
    await page.waitForTimeout(600);
    await page.click('[data-testid=auth-close]');
    await page.waitForTimeout(500);
    // Hub live menu motion as authenticated player.
    await page.evaluate((t) => { try { localStorage.setItem('ironfront_token_v2', t); } catch {} }, token);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
    await page.waitForFunction(() => window.__ironfrontMap?.view?.your_country !== null, null, { timeout: 15000 }).catch(() => {});
    if (lang === 'en') { await page.click('[data-testid=lang-toggle]'); }
    await page.waitForTimeout(600);
    await page.click('[data-testid=menu-open]');
    await page.waitForSelector('.hub-panel', { timeout: 5000 });
    await page.waitForTimeout(900);
    const cards = page.locator('.q-card');
    const n = await cards.count();
    for (let i = 0; i < Math.min(4, n); i++) { await cards.nth(i).hover(); await page.waitForTimeout(350); }
    const toggles = page.locator('.t-row');
    if (await toggles.count()) { await toggles.first().click(); await page.waitForTimeout(500); }
    await page.waitForTimeout(800);
    const video = page.video();
    await ctx.close();
    const target = path.join(OUT, `menu-motion-${device.name}-${lang}.webm`);
    if (video) { await video.saveAs(target); console.log('video', path.basename(target)); }
    fs.rmSync(videoDir, { recursive: true, force: true });
  }
}

await browser.close();
console.log('STAGE1_VISUAL_OK');
process.exit(0);
