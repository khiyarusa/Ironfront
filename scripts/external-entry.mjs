// Real-browser external entry proof against a public HTTPS URL (tunnel + WSS).
// Covers real registration only (no guest UI or API), free-country pick, shared map,
// one build order over live WebSocket, logout/login restore, player text cleanliness,
// and admin reachability. Savesscreenshots + a JSON report for the gate.
// Usage: BASE_URL=https://<public-url> node scripts/external-entry.mjs
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || '';
const OUT = process.env.EXT_OUT || path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'screenshots/update-v2-stage1');
const REPORT = process.env.EXT_REPORT || path.join(OUT, 'external-entry-report.json');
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
const guestRoute = await api('/api/auth/guest', { body: { name: 'no_guest' } });
ok('guest auth endpoint is removed over the public URL', guestRoute.status === 404, `status=${guestRoute.status}`);
const tag = '';
const usedExternalNames = new Set();
const banned = [
  /\bstage\s*\d*\b/i, /\bCI\b/, /\bagent\b/i, /\bdebug\b/i, /\btestid\b/i, /\bshot_[a-z0-9_]*\b/i,
  /\bv?2\.0\.0\b/i, /\bPWA\b/, /\bguest\b/i, /مهمان/, /دیتابیس/, /دیباگ/, /آزمون/, /تست\b/,
  /نسخه\s*داخلی/, /خطا\.\s*دوباره\s*بزن/, /Error\.\s*Try again/i, /localhost/, /127\.0\.0\.1/,
];
const browser = await chromium.launch({ headless: true });
const devices = [
  { name: 'mobile', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, dpr: 2 },
  { name: 'desktop', viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, dpr: 1 },
];
const shot = async (page, name) => { await page.screenshot({ path: path.join(OUT, name + '.png') }); console.log('shot', name); };
const visibleText = async (page) => page.evaluate(() => {
  const chat = document.querySelector('.chat-messages');
  const prev = chat ? chat.textContent : null;
  if (chat) chat.textContent = '';
  const out = document.body.innerText || '';
  if (chat && prev !== null) chat.textContent = prev;
  return out;
});
async function handlePortalGate(page) {
  const enter = page.locator('button:has-text("Enter site")');
  if (await enter.count()) {
    await enter.first().click();
    await page.waitForFunction(() => !/pinggy\.io/i.test(document.title), null, { polling: 250, timeout: 30000 });
  }
}
async function pickSearch(page, name) {
  await page.click('[data-testid=search-toggle]');
  await page.fill('[data-testid=search-input]', name);
  await page.waitForSelector('.search-item', { timeout: 6000 });
  await page.locator('.search-item').first().click();
  await page.waitForSelector('[data-testid=pick-sheet]', { timeout: 6000 });
}
try {
  for (const device of devices) {
    for (const lang of ['fa', 'en']) {
      const ctx = await browser.newContext({ viewport: device.viewport, isMobile: device.isMobile, hasTouch: device.hasTouch, deviceScaleFactor: device.dpr });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 90000 });
      await handlePortalGate(page);
      await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { polling: 250, timeout: 60000 });
      if (lang === 'en') await page.click('[data-testid=lang-toggle]');
      const prefix = `${device.name}-${lang}`;

      // Auth menu: screenshot + no guest controls/API.
      await page.click('[data-testid=auth-open]');
      await page.waitForSelector('.auth-modal', { timeout: 6000 });
      await page.waitForTimeout(700);
      await shot(page, `external-auth-${prefix}`);
      const guestUi = await page.evaluate(() => {
        const root = document.querySelector('.auth-modal');
        return { controls: root?.querySelectorAll('[data-testid=auth-guest], [data-testid=auth-guest-name], .guest-box, .live-guest').length || 0, text: /مهمان|\bguest\b/i.test(root?.textContent || '') };
      });
      ok(`${prefix}: no guest entry in auth UI or API`, guestRoute.status === 404 && guestUi.controls === 0 && !guestUi.text, JSON.stringify(guestUi));

      // Real registration through the UI with a clean human name (no random/demo ids).
      await page.locator('.auth-tabs button').nth(1).click();
      const cleanNames = [
        'Arman', 'Sara', 'Navid', 'Laleh', 'Kaveh', 'Mina', 'Reza', 'Parisa', 'Arya', 'Nika',
        'Omid', 'Shirin', 'Pouya', 'Tara', 'Behnam', 'Mahsa', 'Sohrab', 'Leila', 'Farid', 'Neda',
        'Darius', 'Yasmin', 'Bardia', 'Roxana', 'Kian', 'Ava', 'Hamed', 'Sepideh', 'Arash', 'Mitra',
        'Babak', 'Elham', 'Sina', 'Hasti', 'Kamran', 'Setareh', 'Mehdi', 'Bahar', 'Amir', 'Golnaz',
        'Aria', 'Darya', 'Nima', 'Sahar', 'Ehsan', 'Ramin', 'Kiana', 'Sepehr', 'Anahita', 'Pouria',
        'Mani', 'Yalda', 'Danial', 'Negin', 'Hooman', 'Roya', 'Keyvan', 'Peyman', 'Shadi', 'Vahid',
        'Maryam', 'Iman', 'Tanaz', 'Kourosh', 'Azita', 'Behzad', 'Sima', 'Yasna', 'Gelareh', 'Shahab',
      ];
      let uname = null;
      for (const candidate of cleanNames) {
        if (usedExternalNames.has(candidate)) continue;
        await page.fill('[data-testid=auth-name]', candidate);
        await page.fill('[data-testid=auth-pass]', 'secret123');
        await page.click('[data-testid=auth-submit]');
        await page.waitForFunction(() => !!document.querySelector('[data-testid=pick-hint]') || !!document.querySelector('[data-testid=auth-error]'), null, { polling: 250, timeout: 10000 }).catch(() => {});
        if (await page.locator('[data-testid=pick-hint]').count()) {
          uname = candidate;
          usedExternalNames.add(candidate);
          break;
        }
      }
      if (!uname) throw new Error('no clean name available for external evidence registration');
      ok(`${prefix}: real registration works externally`, await page.locator('[data-testid=pick-hint]').isVisible());
      const token = await page.evaluate(() => localStorage.getItem('ironfront_token_v2'));
      const snap = await api('/api/world/snapshot', { token });
      const free = (snap.data?.view?.countries || []).map((c, i) => ({ ...c, i, m: meta.countries[i] })).filter((c) => c.is_ai && !c.username && c.alive && c.m && !c.at_war && c.controlled >= c.provinces);
      const richFree = free.filter((c) => c.m.provinceCount >= 12 && c.m.provinceCount <= 60 && c.m.gdp > 120000);
      richFree.sort((a, b) => b.m.gdp - a.m.gdp);
      const choice = richFree[0] || free.find((c) => c.m.provinceCount >= 8) || free[0];
      if (!choice) throw new Error('no free country');
      await pickSearch(page, choice.m.name);
      await shot(page, `external-pick-${prefix}`);
      await page.click('[data-testid=pick-country-btn]');
      await page.waitForSelector('[data-testid=resources]', { timeout: 15000 });
      await page.waitForTimeout(450);
      const own = await page.evaluate(() => window.__ironfrontMap?.view?.your_country ?? null);
      ok(`${prefix}: picked free ${choice.m.name} and entered shared map`, own === choice.i, `own=${own} expected=${choice.i}`);
      // Tap the capital, open province sheet, send a build order over live WSS.
      const capPid = choice.m.capital ?? meta.provinces.findIndex((p) => p.c === choice.i);
      const cap = meta.provinces[capPid];
      await page.evaluate(({ lon, lat }) => window.__ironfrontMap.flyTo(lon, lat, 22, 0), { lon: cap.lon, lat: cap.lat });
      await page.waitForTimeout(350);
      await shot(page, `external-map-${prefix}`);
      const box = await page.locator('canvas').boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForSelector('[data-testid=province-card]', { timeout: 6000 });
      await page.waitForFunction(() => window.__ironfrontSocketStatus === 'open', null, { polling: 250, timeout: 15000 });
      await page.click('[data-testid=action-build]');
      await page.waitForSelector('[data-testid=build-btn]', { timeout: 4000 });
      const ownMoney = await page.evaluate(() => window.__ironfrontMap?.view?.resources?.money ?? 0);
      const buildCount = await page.locator('[data-testid=build-btn]').count();
      const buildIdx = ownMoney >= 480 || buildCount <= 1 ? 0 : buildCount - 1;
      await page.locator('[data-testid=build-btn]').nth(buildIdx).click();
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-testid=toast]');
        return !!el && /فرمان رفت|Order sent/.test(el.textContent || '');
      }, null, { polling: 250, timeout: 8000 });
      const toast = await page.locator('[data-testid=toast]').innerText();
      const health = await api('/api/health');
      ok(`${prefix}: live WebSocket order accepted through public WSS`, /فرمان رفت|Order sent/.test(toast), toast);
      ok(`${prefix}: shared server reports live socket`, (health.data?.ws_connections || 0) >= 1, `ws=${health.data?.ws_connections}`);
      await shot(page, `external-order-${prefix}`);
      await page.click('[data-testid=close-sheet]').catch(() => {});
      await page.click('[data-testid=logout-btn]');
      await page.waitForTimeout(350);
      // Log in again; owned country must be restored.
      await page.click('[data-testid=auth-open]');
      await page.waitForSelector('.auth-modal', { timeout: 6000 });
      await page.locator('.auth-tabs button').nth(0).click();
      await page.fill('[data-testid=auth-name]', uname);
      await page.fill('[data-testid=auth-pass]', 'secret123');
      await page.click('[data-testid=auth-submit]');
      await page.waitForSelector('.auth-modal', { state: 'detached', timeout: 20000 }).catch(() => {});
      await page.waitForSelector('[data-testid=resources]', { timeout: 15000 });
      await page.waitForFunction((cid) => window.__ironfrontMap?.view?.your_country === cid, choice.i, { polling: 250, timeout: 15000 }).catch(() => {});
      const own2 = await page.evaluate(() => window.__ironfrontMap?.view?.your_country ?? null);
      ok(`${prefix}: login restores permanent country externally`, own2 === choice.i, `own=${own2} expected=${choice.i}`);
      // Visible player text must be free of guest/dev/test/internal wording.
      await page.click('[data-testid=menu-open]');
      await page.waitForSelector('.hub-panel', { timeout: 6000 });
      await page.waitForTimeout(450);
      await shot(page, `external-hub-${prefix}`);
      const text = await visibleText(page);
      const hits = banned.filter((r) => r.test(text)).map((r) => String(r));
      ok(`${prefix}: visible player text is clean externally`, hits.length === 0, hits.join(', '));
      const unexpected = errors.filter((e) => !/status of 401/.test(e) && !/status of 409/.test(e));
      ok(`${prefix}: no browser errors on external flow`, unexpected.length === 0, unexpected.slice(0, 2).join(' | '));
      await ctx.close();
    }
  }
  // Admin panel reachable externally on mobile.
  const actx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const apage = await actx.newPage();
  const ares = await apage.goto(BASE + '/admin', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await handlePortalGate(apage);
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
