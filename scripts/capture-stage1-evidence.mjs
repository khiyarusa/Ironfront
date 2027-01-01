// Stage 1 visual evidence from the real HEAD build: live fa/en menus, fresh map
// (world/country/province), panels, separate admin panel, on mobile + desktop,
// plus short motion videos of the menus and the living map.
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

// Real permanent account with a clean human display name (guest entry was removed)
// owning a free country. Re-runs pick the next clean name if one already exists.
const CLEAN_NAMES = [
  'Arman', 'Sara', 'Navid', 'Laleh', 'Kaveh', 'Mina', 'Reza', 'Parisa', 'Arya', 'Nika',
  'Omid', 'Shirin', 'Pouya', 'Tara', 'Behnam', 'Mahsa', 'Sohrab', 'Leila', 'Farid', 'Neda',
  'Darius', 'Yasmin', 'Bardia', 'Roxana', 'Kian', 'Ava', 'Hamed', 'Sepideh', 'Arash', 'Mitra',
  'Babak', 'Elham', 'Sina', 'Hasti', 'Kamran', 'Setareh', 'Mehdi', 'Bahar', 'Amir', 'Golnaz',
  'Aria', 'Darya', 'Nima', 'Sahar', 'Ehsan', 'Ramin', 'Kiana', 'Sepehr', 'Anahita', 'Pouria',
  'Mani', 'Yalda', 'Danial', 'Negin', 'Hooman', 'Roya', 'Keyvan', 'Peyman', 'Shadi', 'Vahid',
  'Maryam', 'Iman', 'Tanaz', 'Kourosh', 'Azita', 'Behzad', 'Sima', 'Yasna', 'Gelareh', 'Shahab',
];
let token = null;
let snap = null;
let evidenceName = null;
for (const name of CLEAN_NAMES) {
  const reg = await api('/api/auth/register', { body: { username: name, password: 'secret123' } });
  if (reg.status === 200 && reg.data?.token) {
    token = reg.data.token;
    snap = await api('/api/world/snapshot', { token });
    if (snap.data?.view?.your_country === null) { evidenceName = name; break; }
    token = null; snap = null;
  }
}
if (!token) throw new Error('register failed for clean evidence account');
if (!evidenceName) evidenceName = CLEAN_NAMES.find((n) => true) || 'Arman';
const meta = await (await fetch(BASE + '/world/meta.json')).json();
const free = snap.data.view.countries.map((c, i) => ({ ...c, i })).filter((c) => c.is_ai && !c.username);
const preferred = ['IRN', 'TUR', 'EGY', 'MAR', 'ESP', 'BRA', 'JPN', 'ITA', 'POL', 'UKR'];
let choice = null;
for (const id of preferred) {
  const idx = meta.countries.findIndex((m) => m.id === id);
  const hit = free.find((c) => c.i === idx);
  if (hit && meta.countries[idx].provinceCount >= 12 && meta.countries[idx].provinceCount <= 60) { choice = { c: hit, m: meta.countries[idx] }; break; }
}
if (!choice) {
  choice = free.map((c) => ({ c, m: meta.countries[c.i] })).filter((x) => x.m && x.m.provinceCount >= 18 && x.m.provinceCount <= 40)[0]
    || free.map((c) => ({ c, m: meta.countries[c.i] }))[0];
}
if (!choice) throw new Error('no free country for evidence account');
const pick = await api('/api/world/pick', { token, body: { cid: choice.c.i } });
if (pick.status !== 200) throw new Error('pick failed for evidence account');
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
const settleMap = async (page) => {
  await page.waitForFunction(() => {
    const m = window.__ironfrontMap;
    if (!m) return false;
    const s = m.getRenderStats();
    return s.rasterBase === true && s.rasterTiles >= 1 && s.rasterPending === 0 && s.rasterQueued === 0 && !m.staticDirty;
  }, null, { polling: 200, timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(420);
};

for (const device of devices) {
  for (const lang of langs) {
    // ---------- auth live menu (logged out) ----------
    const authCtx = await browser.newContext({ viewport: device.viewport, isMobile: device.isMobile, hasTouch: device.isMobile, deviceScaleFactor: device.dpr });
    const authPage = await authCtx.newPage();
    await authPage.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await authPage.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { polling: 250, timeout: 90000 });
    if (lang === 'en') await authPage.click('[data-testid=lang-toggle]');
    await authPage.click('[data-testid=auth-open]');
    await authPage.waitForSelector('.auth-modal', { timeout: 5000 });
    await authPage.waitForTimeout(850);
    await saveShot(authPage, `menu-auth-${device.name}-${lang}`);
    await authCtx.close();

    // ---------- map + panels + hub (real registered player owning a country) ----------
    const ctx = await browser.newContext({ viewport: device.viewport, isMobile: device.isMobile, hasTouch: device.isMobile, deviceScaleFactor: device.dpr });
    await ctx.addInitScript(({ t }) => { try { localStorage.setItem('ironfront_token_v2', t); localStorage.setItem('ironfront_tutorial_done', '1'); } catch {} }, { t: token });
    const page = await ctx.newPage();
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { polling: 250, timeout: 90000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => window.__ironfrontMap?.view?.your_country !== null, null, { polling: 250, timeout: 15000 }).catch(() => {});
    if (lang === 'en') await page.click('[data-testid=lang-toggle]');
    await page.waitForTimeout(500);
    await page.evaluate(() => { const m = window.__ironfrontMap; m.setAutoReduced(false); m.fitWorld(false); });
    await settleMap(page);
    await saveShot(page, `map-world-${device.name}-${lang}`);
    await page.evaluate(({ lon, lat }) => { const m = window.__ironfrontMap; m.setAutoReduced(false); m.flyTo(lon, lat, 9, 0); }, { lon: ownProv.lon, lat: ownProv.lat });
    await settleMap(page);
    await saveShot(page, `map-continent-${device.name}-${lang}`);
    await page.evaluate(({ lon, lat }) => { const m = window.__ironfrontMap; m.setAutoReduced(false); m.flyTo(lon, lat, 13.5, 0); }, { lon: ownProv.lon, lat: ownProv.lat });
    await settleMap(page);
    await saveShot(page, `map-country-${device.name}-${lang}`);
    await page.evaluate(({ lon, lat }) => { const m = window.__ironfrontMap; m.setAutoReduced(false); m.flyTo(lon, lat, 32, 0); }, { lon: ownProv.lon, lat: ownProv.lat });
    await settleMap(page);
    await saveShot(page, `map-province-${device.name}-${lang}`);
    // Province sheet on own capital
    const cbox = await page.locator('canvas').boundingBox();
    await page.mouse.click(cbox.x + cbox.width / 2, cbox.y + cbox.height / 2);
    await page.waitForSelector('[data-testid=province-card]', { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(500);
    await saveShot(page, `panel-province-${device.name}-${lang}`);
    await page.evaluate(() => document.querySelector('[data-testid=close-sheet]')?.click());
    await page.waitForTimeout(140);
    // Live command hub + panels
    await page.click('[data-testid=menu-open]');
    await page.waitForSelector('.hub-panel', { timeout: 5000 });
    await page.waitForTimeout(750);
    await saveShot(page, `menu-hub-${device.name}-${lang}`);
    for (const [testid, sel, close] of [
      ['q-diplomacy', '[data-testid=diplomacy-panel]', '[data-testid=close-diplomacy]'],
      ['q-layers', '[data-testid=layers-panel]', null],
    ]) {
      await page.evaluate(() => document.querySelector('.hub-close')?.click());
      await page.waitForTimeout(160);
      await page.click('[data-testid=menu-open]');
      await page.waitForSelector('.hub-panel', { timeout: 5000 });
      await page.waitForTimeout(200);
      await page.click(`[data-testid=${testid}]`);
      await page.waitForSelector(sel, { timeout: 5000 });
      await page.waitForTimeout(500);
      await saveShot(page, `panel-${testid.replace('q-', '')}-${device.name}-${lang}`);
      if (close) await page.locator(close).first().click({ timeout: 1500 }).catch(() => {});
      else await page.evaluate(() => document.querySelector('[data-testid=layers-toggle]')?.click());
      await page.waitForTimeout(160);
    }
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
    await page.waitForSelector('.search-wrap input', { timeout: 6000 }).catch(() => {});
    const psearch = page.locator('.search-wrap input').first();
    if (await psearch.count()) {
      await psearch.fill(evidenceName);
      await psearch.press('Enter');
      await page.waitForTimeout(650);
    }
    const firstPlayer = page.locator('tbody tr').first();
    if (await firstPlayer.count()) { await firstPlayer.click(); await page.waitForTimeout(400); }
    await saveShot(page, `admin-players-${device.name}-${lang}`);
    await nav.nth(3).click();
    await page.waitForTimeout(400);
    await saveShot(page, `admin-audit-${device.name}-${lang}`);
    await ctx.close();
  }
}

// ---------- short motion videos of live menus + living map ----------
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
    await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { polling: 250, timeout: 90000 });
    if (lang === 'en') await page.click('[data-testid=lang-toggle]');
    // Auth live menu motion: open, tab glide, hover/focus, register tab, back, close.
    await page.click('[data-testid=auth-open]');
    await page.waitForSelector('.auth-modal', { timeout: 5000 });
    await page.waitForTimeout(900);
    const authBox = await page.locator('.auth-modal').boundingBox();
    if (authBox) await page.mouse.move(authBox.x + authBox.width * 0.72, authBox.y + authBox.height * 0.38);
    await page.hover('[data-testid=auth-tab-register]');
    await page.waitForTimeout(260);
    await page.click('[data-testid=auth-tab-register]');
    await page.waitForTimeout(650);
    await page.fill('[data-testid=auth-name]', 'Nika');
    await page.hover('[data-testid=auth-submit]');
    await page.waitForTimeout(600);
    await page.click('[data-testid=auth-tab-login]');
    await page.waitForTimeout(550);
    await page.click('[data-testid=auth-close]');
    await page.waitForTimeout(400);
    // Map motion + hub motion as authenticated player.
    await page.evaluate((t) => { try { localStorage.setItem('ironfront_token_v2', t); } catch {} }, token);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { polling: 250, timeout: 90000 });
    await page.waitForFunction(() => window.__ironfrontMap?.view?.your_country !== null, null, { polling: 250, timeout: 15000 }).catch(() => {});
    if (lang === 'en') await page.click('[data-testid=lang-toggle]');
    await page.waitForTimeout(500);
    await page.evaluate(({ lon, lat }) => { const m = window.__ironfrontMap; m.setAutoReduced(false); m.flyTo(lon, lat, 16, 0); }, { lon: ownProv.lon, lat: ownProv.lat });
    await page.waitForTimeout(700);
    // Smooth continuous pan/zoom on the real map.
    await page.evaluate(async () => {
      const m = window.__ironfrontMap;
      for (let i = 0; i < 26; i++) {
        m.zoomBy(i % 7 === 0 ? 1.04 : i % 5 === 0 ? 1 / 1.04 : 1.0);
        m.panBy(i % 2 === 0 ? 12 : -12, i % 3 === 0 ? 6 : -5);
        await new Promise((r) => setTimeout(r, 70));
      }
    });
    await page.waitForTimeout(350);
    // Tap a real province so the recording shows selection pulse + province sheet.
    const mbox = await page.locator('canvas').boundingBox();
    await page.mouse.click(mbox.x + mbox.width / 2, mbox.y + mbox.height / 2);
    await page.waitForSelector('[data-testid=province-card]', { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(850);
    await page.evaluate(() => document.querySelector('[data-testid=close-sheet]')?.click());
    await page.waitForTimeout(280);
    await page.click('[data-testid=menu-open]');
    await page.waitForSelector('.hub-panel', { timeout: 5000 });
    await page.waitForTimeout(800);
    const cards = page.locator('.q-card');
    const n = await cards.count();
    for (let i = 0; i < Math.min(4, n); i++) { await cards.nth(i).hover(); await page.waitForTimeout(320); }
    const toggles = page.locator('.t-row');
    if (await toggles.count()) { await toggles.first().click(); await page.waitForTimeout(450); }
    await page.waitForTimeout(600);
    const video = page.video();
    await ctx.close();
    const target = path.join(OUT, `menu-motion-${device.name}-${lang}.webm`);
    if (video) { await video.saveAs(target); console.log('video', path.basename(target)); }
    fs.rmSync(videoDir, { recursive: true, force: true });
  }
}

// ---------- dedicated map motion clips: world -> continent -> country -> province,
// continuous zoom/pan and real province selection ----------
for (const device of devices) {
  for (const lang of langs) {
    const videoDir = path.join(OUT, `_mapvideo_${device.name}_${lang}`);
    fs.rmSync(videoDir, { recursive: true, force: true });
    const ctx = await browser.newContext({
      viewport: device.viewport, isMobile: device.isMobile, hasTouch: device.isMobile, deviceScaleFactor: 1,
      recordVideo: { dir: videoDir, size: device.video },
    });
    await ctx.addInitScript(({ t }) => { try { localStorage.setItem('ironfront_token_v2', t); localStorage.setItem('ironfront_tutorial_done', '1'); } catch {} }, { t: token });
    const page = await ctx.newPage();
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { polling: 250, timeout: 90000 });
    await page.waitForFunction(() => window.__ironfrontMap?.view?.your_country !== null, null, { polling: 250, timeout: 20000 }).catch(() => {});
    if (lang === 'en') await page.click('[data-testid=lang-toggle]');
    await page.evaluate(() => { const m = window.__ironfrontMap; m.setAutoReduced(false); m.fitWorld(false); });
    await page.waitForTimeout(1200);
    await page.evaluate(({ lon, lat }) => window.__ironfrontMap.flyTo(lon, lat, 9, 1500), { lon: ownProv.lon, lat: ownProv.lat });
    await page.waitForTimeout(2300);
    await page.evaluate(({ lon, lat }) => window.__ironfrontMap.flyTo(lon, lat, 14, 1300), { lon: ownProv.lon, lat: ownProv.lat });
    await page.waitForTimeout(2000);
    await page.evaluate(({ lon, lat }) => window.__ironfrontMap.flyTo(lon, lat, 32, 1300), { lon: ownProv.lon, lat: ownProv.lat });
    await page.waitForTimeout(2000);
    await page.evaluate(async () => {
      const m = window.__ironfrontMap;
      for (let i = 0; i < 24; i++) {
        m.zoomBy(i % 6 === 0 ? 1.035 : i % 4 === 0 ? 1 / 1.035 : 1.0);
        m.panBy(i % 2 === 0 ? 10 : -10, i % 3 === 0 ? 5 : -4);
        await new Promise((r) => setTimeout(r, 65));
      }
    });
    await page.evaluate(({ lon, lat }) => window.__ironfrontMap.flyTo(lon, lat, 28, 0), { lon: ownProv.lon, lat: ownProv.lat });
    await page.waitForTimeout(650);
    const mbox = await page.locator('canvas').boundingBox();
    await page.mouse.click(mbox.x + mbox.width / 2, mbox.y + mbox.height / 2);
    await page.waitForSelector('[data-testid=province-card]', { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(1100);
    const video = page.video();
    await ctx.close();
    const target = path.join(OUT, `map-motion-${device.name}-${lang}.webm`);
    if (video) { await video.saveAs(target); console.log('video', path.basename(target)); }
    fs.rmSync(videoDir, { recursive: true, force: true });
  }
}

await browser.close();
console.log('STAGE1_VISUAL_OK');
process.exit(0);
