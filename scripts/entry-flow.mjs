// Real-browser entry contract (mobile-first): guest entry, register, login, pick a free
// country, reach the map, perform a simple build order over the live WebSocket, and verify
// the socket count. Errors must be actionable, never the old vague "try again" loop.
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond, detail });
  if (!cond) console.log(`FAIL ${name} ${detail}`); else console.log(`PASS ${name}`);
};
async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const r = await fetch(BASE + path, { method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
const tag = Math.random().toString(36).slice(2, 7);
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
async function waitMapDetail() {
  await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
}
async function pickFreeCountry(prefix) {
  const token = await page.evaluate(() => localStorage.getItem('ironfront_token_v2'));
  const snap = await api('/api/world/snapshot', { token });
  const view = snap.data?.view;
  if (!view) throw new Error('no snapshot');
  const free = view.countries.map((c, i) => ({ ...c, i })).filter((c) => c.is_ai && !c.username);
  const meta = await (await fetch(BASE + '/world/meta.json')).json();
  const choice = free.map((c) => ({ c, m: meta.countries[c.i] })).filter((x) => x.m && x.m.provinceCount >= 12 && x.m.provinceCount <= 45)[0]
    || free.map((c) => ({ c, m: meta.countries[c.i] }))[0];
  if (!choice) throw new Error('no free country');
  const name = choice.m.name;
  await page.click('[data-testid=search-toggle]');
  await page.fill('[data-testid=search-input]', name);
  await page.waitForSelector('.search-item', { timeout: 5000 });
  const item = page.locator('.search-item').filter({ hasText: name }).first();
  await (await item.count() ? item : page.locator('.search-item').first()).click();
  await page.waitForSelector('[data-testid=pick-sheet]', { timeout: 6000 });
  await page.click('[data-testid=pick-country-btn]');
  await page.waitForSelector('[data-testid=resources]', { timeout: 12000 });
  await page.waitForTimeout(500);
  const own = await page.evaluate(() => window.__ironfrontMap?.view?.your_country ?? null);
  const pickIdx = choice.c.i;
  ok(`${prefix}: picked free country ${name} reaches map`, own === pickIdx, `own=${own} expected=${pickIdx}`);
  return pickIdx;
}
try {
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await waitMapDetail();

  // 1) Guest entry through the live menu.
  await page.click('[data-testid=auth-open]');
  await page.waitForSelector('.auth-modal', { timeout: 5000 });
  await page.fill('[data-testid=auth-guest-name]', `entry_${tag}`);
  await page.click('[data-testid=auth-guest]');
  await page.waitForSelector('[data-testid=pick-hint]', { timeout: 10000 });
  ok('guest entry opens country picking', await page.locator('[data-testid=pick-hint]').isVisible());
  const guestCid = await pickFreeCountry('guest');

  // 2) Simple order via the live game UI (build in own capital, WS ack + toast).
  await page.evaluate(() => {
    const map = window.__ironfrontMap;
    const view = map.view;
    const meta = window.__ironfrontWorld.meta;
    const cap = meta.countries[view.your_country].capital;
    const p = meta.provinces[cap];
    map.flyTo(p.lon, p.lat, 22, 0);
  });
  await page.waitForTimeout(250);
  const box = await page.locator('canvas').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForSelector('[data-testid=province-card]', { timeout: 6000 });
  await page.click('[data-testid=action-build]');
  await page.waitForSelector('[data-testid=build-btn]', { timeout: 3000 });
  const lastToast = await page.locator('[data-testid=toast]').count();
  await page.locator('[data-testid=build-btn]').first().click();
  await page.waitForSelector('[data-testid=toast]', { timeout: 5000 });
  const toastText = await page.locator('[data-testid=toast]').innerText();
  const health = await api('/api/health');
  ok('live WebSocket connected while playing', health.data?.ws_connections >= 1, `ws=${health.data?.ws_connections}`);
  ok('simple build order accepted with human toast', toastText.length > 0 && !/خطا|Error/i.test(toastText), toastText.slice(0, 60));
  await page.click('[data-testid=close-sheet]').catch(() => {});

  // 3) Register a permanent account via the menu, then pick a free country.
  await page.click('[data-testid=logout-btn]');
  await page.click('[data-testid=auth-open]');
  await page.waitForSelector('.auth-modal', { timeout: 5000 });
  await page.locator('.auth-tabs button').nth(1).click();
  const regName = `reg_${tag}`;
  await page.fill('[data-testid=auth-name]', regName);
  await page.fill('[data-testid=auth-pass]', 'secret123');
  await page.click('[data-testid=auth-submit]');
  await page.waitForSelector('[data-testid=pick-hint]', { timeout: 10000 });
  await pickFreeCountry('register');

  // 4) Log out and log back in with the permanent account; country must be restored.
  await page.click('[data-testid=logout-btn]');
  await page.click('[data-testid=auth-open]');
  await page.waitForSelector('.auth-modal', { timeout: 5000 });
  await page.locator('.auth-tabs button').nth(0).click();
  await page.fill('[data-testid=auth-name]', regName);
  await page.fill('[data-testid=auth-pass]', 'secret123');
  await page.click('[data-testid=auth-submit]');
  await page.waitForSelector('[data-testid=resources]', { timeout: 12000 });
  ok('login restores owned country and map HUD', (await page.locator('[data-testid=resources]').innerText()).length > 4);

  // 5) Bad login error must be specific and actionable (not generic placeholder).
  await page.click('[data-testid=logout-btn]');
  await page.click('[data-testid=auth-open]');
  await page.waitForSelector('.auth-modal', { timeout: 5000 });
  await page.locator('.auth-tabs button').nth(0).click();
  await page.fill('[data-testid=auth-name]', regName);
  await page.fill('[data-testid=auth-pass]', 'wrong-pass');
  await page.click('[data-testid=auth-submit]');
  await page.waitForSelector('[data-testid=auth-error]', { timeout: 5000 });
  const err = await page.locator('[data-testid=auth-error]').innerText();
  ok('bad login shows real cause (not vague try-again)', err.length > 8 && !/خطا\. دوباره بزن|Error\. Try again/.test(err), err);

  const unexpected = errors.filter((e) => !/status of 401/.test(e));
  ok('no page errors during entry flow', unexpected.length === 0, unexpected.slice(0, 2).join(' | '));
} catch (e) {
  ok('entry flow completed', false, e?.message || String(e));
}
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} entry checks passed`);
if (failed.length) process.exit(1);
console.log('ENTRY_FLOW_OK');
process.exit(0);
