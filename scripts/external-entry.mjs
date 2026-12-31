// Real-browser external entry proof against a public HTTPS URL (tunnel + WSS).
// Covers guest, free-country pick, map, one build order over WebSocket, register, logout/login.
// Usage: BASE_URL=https://<public-url> node scripts/external-entry.mjs
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || '';
const OUT = process.env.EXT_OUT || path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'screenshots/update-v2-stage1');
const REPORT = process.env.EXT_REPORT || '/tmp/opencode/external-entry-report.json';
if (!BASE.startsWith('https://')) {
  console.error('BASE_URL must be a public https:// URL');
  process.exit(2);
}
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name} ${cond ? '' : detail}`);
};
async function api(pathname, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const r = await fetch(BASE + pathname, { method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
const meta = await (await fetch(BASE + '/world/meta.json')).json();
const health0 = await api('/api/health');
ok('public tunnel reaches healthy v2 server over HTTPS', health0.status === 200 && health0.data.status === 'ok' && health0.data.engine === 'mysql' && health0.data.world === 'shared');
const tag = Math.random().toString(36).slice(2, 7);
const browser = await chromium.launch({ headless: true });
const devices = [
  { name: 'mobile', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, dpr: 2 },
  { name: 'desktop', viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, dpr: 1 },
];
const shot = async (page, name) => { await page.screenshot({ path: path.join(OUT, name + '.png') }); console.log('shot', name); };
try {
  for (const device of devices) {
    for (const lang of ['fa', 'en']) {
      const ctx = await browser.newContext({ viewport: device.viewport, isMobile: device.isMobile, hasTouch: device.hasTouch, deviceScaleFactor: device.dpr });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 90000 });
      // Free quick tunnels (Pinggy) show a one-time trust screen to real browsers; a real
      // player clicks Enter site once, then the cookie keeps it away.
      const enter = page.locator('button:has-text("Enter site")');
      if (await enter.count()) {
        await enter.first().click();
        await page.waitForFunction(() => !/pinggy\.io/i.test(document.title), null, { timeout: 30000 });
      }
      await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 60000 });
      if (lang === 'en') { await page.click('[data-testid=lang-toggle]'); }
      const prefix = `${device.name}-${lang}`;
      // Guest entry through live menu.
      await page.click('[data-testid=auth-open]');
      await page.waitForSelector('.auth-modal', { timeout: 6000 });
      await shot(page, `external-auth-${prefix}`);
      const guestName = `ext_${tag}_${prefix.replace(/-/g, '')}`;
      await page.fill('[data-testid=auth-guest-name]', guestName);
      await page.click('[data-testid=auth-guest]');
      await page.waitForSelector('[data-testid=pick-hint]', { timeout: 12000 });
      ok(`${prefix}: external guest entry opens picking`, await page.locator('[data-testid=pick-hint]').isVisible());
      // Pick a free, reasonably sized country via live search + map sheet.
      const token = await page.evaluate(() => localStorage.getItem('ironfront_token_v2'));
      const snap = await api('/api/world/snapshot', { token });
      const free = (snap.data?.view?.countries || []).map((c, i) => ({ ...c, i, m: meta.countries[i] })).filter((c) => c.is_ai && !c.username && c.m);
      const choice = free.find((c) => c.m.provinceCount >= 12 && c.m.provinceCount <= 60 && c.m.gdp > 120000) || free.find((c) => c.m.provinceCount >= 8) || free[0];
      if (!choice) throw new Error('no free country');
      await page.click('[data-testid=search-toggle]');
      await page.fill('[data-testid=search-input]', choice.m.name);
      await page.waitForSelector('.search-item', { timeout: 6000 });
      await page.locator('.search-item').first().click();
      await page.waitForSelector('[data-testid=pick-sheet]', { timeout: 6000 });
      await shot(page, `external-pick-${prefix}`);
      await page.click('[data-testid=pick-country-btn]');
      await page.waitForSelector('[data-testid=resources]', { timeout: 15000 });
      await page.waitForTimeout(450);
      const own = await page.evaluate(() => window.__ironfrontMap?.view?.your_country ?? null);
      ok(`${prefix}: picked free ${choice.m.name} and entered shared map`, own === choice.i, `own=${own} expected=${choice.i}`);
      // Map view + real tap + build order over WSS.
      const capPid = choice.m.capital ?? meta.provinces.findIndex((p) => p.c === choice.i);
      const cap = meta.provinces[capPid];
      await page.evaluate(({ lon, lat }) => window.__ironfrontMap.flyTo(lon, lat, 22, 0), { lon: cap.lon, lat: cap.lat });
      await page.waitForTimeout(300);
      await shot(page, `external-map-${prefix}`);
      const box = await page.locator('canvas').boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForSelector('[data-testid=province-card]', { timeout: 6000 });
      await page.waitForFunction(() => window.__ironfrontSocketStatus === 'open', null, { timeout: 15000 });
      await page.click('[data-testid=action-build]');
      await page.waitForSelector('[data-testid=build-btn]', { timeout: 4000 });
      await page.locator('[data-testid=build-btn]').first().click();
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-testid=toast]');
        return !!el && /فرمان رفت|Order sent/.test(el.textContent || '');
      }, null, { timeout: 8000 });
      const toast = await page.locator('[data-testid=toast]').innerText();
      const health = await api('/api/health');
      ok(`${prefix}: live WebSocket order accepted through public WSS`, /فرمان رفت|Order sent/.test(toast), toast);
      ok(`${prefix}: shared server reports live socket`, (health.data?.ws_connections || 0) >= 1, `ws=${health.data?.ws_connections}`);
      await shot(page, `external-order-${prefix}`);
      await page.click('[data-testid=close-sheet]').catch(() => {});
      await page.click('[data-testid=logout-btn]');
      await page.waitForTimeout(350);
      // Permanent register -> logout -> login restores country.
      await page.click('[data-testid=auth-open]');
      await page.waitForSelector('.auth-modal', { timeout: 6000 });
      await page.locator('.auth-tabs button').nth(1).click();
      const regName = `extreg_${tag}_${prefix.replace(/-/g, '')}`;
      await page.fill('[data-testid=auth-name]', regName);
      await page.fill('[data-testid=auth-pass]', 'secret123');
      await page.click('[data-testid=auth-submit]');
      await page.waitForSelector('[data-testid=pick-hint]', { timeout: 12000 });
      ok(`${prefix}: register works externally`, await page.locator('[data-testid=pick-hint]').isVisible());
      const snap2 = await api('/api/world/snapshot', { token: await page.evaluate(() => localStorage.getItem('ironfront_token_v2')) });
      const free2 = (snap2.data?.view?.countries || []).map((c, i) => ({ ...c, i, m: meta.countries[i] })).filter((c) => c.is_ai && !c.username && c.m);
      const choice2 = free2.find((c) => c.m.provinceCount >= 8) || free2[0];
      if (!choice2) throw new Error('no second free country');
      await page.click('[data-testid=search-toggle]');
      await page.fill('[data-testid=search-input]', choice2.m.name);
      await page.waitForSelector('.search-item', { timeout: 6000 });
      await page.locator('.search-item').first().click();
      await page.waitForSelector('[data-testid=pick-sheet]', { timeout: 6000 });
      await page.click('[data-testid=pick-country-btn]');
      await page.waitForSelector('[data-testid=resources]', { timeout: 15000 });
      await page.click('[data-testid=logout-btn]');
      await page.waitForTimeout(300);
      await page.click('[data-testid=auth-open]');
      await page.waitForSelector('.auth-modal', { timeout: 6000 });
      await page.locator('.auth-tabs button').nth(0).click();
      await page.fill('[data-testid=auth-name]', regName);
      await page.fill('[data-testid=auth-pass]', 'secret123');
      await page.click('[data-testid=auth-submit]');
      await page.waitForSelector('[data-testid=resources]', { timeout: 15000 });
      const own2 = await page.evaluate(() => window.__ironfrontMap?.view?.your_country ?? null);
      ok(`${prefix}: login restores permanent country externally`, own2 === choice2.i, `own=${own2} expected=${choice2.i}`);
      const unexpected = errors.filter((e) => !/status of 401/.test(e));
      ok(`${prefix}: no browser errors on external flow`, unexpected.length === 0, unexpected.slice(0, 2).join(' | '));
      await ctx.close();
    }
  }
  // Admin panel reachable externally too.
  const actx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const apage = await actx.newPage();
  const ares = await apage.goto(BASE + '/admin', { waitUntil: 'domcontentloaded', timeout: 90000 });
  const aenter = apage.locator('button:has-text("Enter site")');
  if (await aenter.count()) {
    await aenter.first().click();
    await apage.waitForLoadState('domcontentloaded');
  }
  await apage.waitForSelector('.login-card', { timeout: 30000 }).catch(() => {});
  ok('admin panel reachable over public HTTPS tunnel', ares.status() === 200 && await apage.locator('.login-card').isVisible());
  await shot(apage, 'external-admin-login-mobile-fa');
  await actx.close();
} catch (e) {
  ok('external entry flow completed', false, e?.stack || String(e));
}
await browser.close();
const failed = results.filter((r) => !r.ok);
const report = { url: BASE, at: new Date().toISOString(), total: results.length, passed: results.length - failed.length, failed: failed.length, results };
fs.writeFileSync(REPORT, JSON.stringify(report, null, 2));
console.log(`\n${report.passed}/${report.total} external checks passed`);
if (failed.length) process.exit(1);
console.log('EXTERNAL_ENTRY_OK');
process.exit(0);
