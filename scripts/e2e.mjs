// End-to-end contracts for the single shared world: API, WS, fog, UI fa/en, mobile sheet.
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond, detail });
  if (!cond) console.log(`FAIL ${name} ${detail}`);
  else console.log(`PASS ${name}`);
};
async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(BASE + path, {
    method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}

// ---- API contracts ----
const health = await api('/api/health');
ok('health ok', health.status === 200 && health.data.status === 'ok' && health.data.world === 'shared');
const stats = await api('/api/world/stats');
ok('world full-world counts', stats.data.fullWorld === true && stats.data.countries === 258 && stats.data.provinces === 4596, JSON.stringify(stats.data));
ok('world layers present', stats.data.straits >= 17 && stats.data.cities === 7325 && stats.data.ports >= 500 && stats.data.airports >= 500 && stats.data.curatedPoints >= 100);
ok('rooms API removed', (await api('/api/rooms', { body: { name: 'x' } })).status === 404);

const tag = Math.random().toString(36).slice(2, 8);
const rA = await api('/api/auth/register', { body: { username: `e2e_${tag}_a`, password: 'secret123' } });
ok('register account', rA.status === 200 && !!rA.data.token);
const rLogin = await api('/api/auth/login', { body: { username: `e2e_${tag}_a`, password: 'secret123' } });
ok('login account', rLogin.status === 200 && !!rLogin.data.token);
const gA = await api('/api/auth/guest', { body: { name: `guestA_${tag}` } });
const gB = await api('/api/auth/guest', { body: { name: `guestB_${tag}` } });
const gC = await api('/api/auth/guest', { body: { name: `guestC_${tag}` } });
ok('guest sessions', !!gA.data.token && !!gB.data.token && !!gC.data.token);
const me = await api('/api/me', { token: gA.data.token });
ok('me endpoint', me.status === 200 && me.data.user.username === `guestA_${tag}`);

const meta = await (await fetch(BASE + '/world/meta.json')).json();
const iran = meta.countries.findIndex((c) => c.id === 'IRN');
const usa = meta.countries.findIndex((c) => c.id === 'USA');
const pickA = await api('/api/world/pick', { token: gA.data.token, body: { cid: iran } });
ok('player picks country on shared world', pickA.status === 200 && pickA.data.ok === true);
const dup = await api('/api/world/pick', { token: gB.data.token, body: { cid: iran } });
ok('country cannot be double-picked', dup.status === 409);
const pickB = await api('/api/world/pick', { token: gB.data.token, body: { cid: usa } });
ok('second player picks another country', pickB.status === 200);

const snapA = await api('/api/world/snapshot', { token: gA.data.token });
const snapB = await api('/api/world/snapshot', { token: gB.data.token });
ok('snapshot full-world state', snapA.data.view.provinces.length === 4596 && snapA.data.view.countries.length === 258);
ok('snapshot has no room kind', !('room_kind' in snapA.data.view));
ok('resources per player', snapA.data.view.resources && snapB.data.view.resources && snapA.data.view.resources.money !== snapB.data.view.resources.money);
const usaUnitsInA = snapA.data.view.units.filter((u) => u.owner === usa).length;
const usaUnitsInB = snapB.data.view.units.filter((u) => u.owner === usa).length;
ok('fog hides distant enemy stacks', usaUnitsInA === 0 && usaUnitsInB > 0, `A=${usaUnitsInA} B=${usaUnitsInB}`);
ok('AI countries alive', snapA.data.view.countries.filter((c) => c.is_ai && c.alive).length > 200);
const stats2 = await api('/api/world/stats');
ok('shared world shows players', stats2.data.players >= 2, `players=${stats2.data.players}`);

// ---- assets served by the server ----
for (const asset of ['/manifest.webmanifest', '/sw.js', '/fonts/Vazirmatn-Regular.woff2', '/icons/icon.svg']) {
  const res = await fetch(BASE + asset);
  const ct = res.headers.get('content-type') || '';
  ok(`asset ${asset}`, res.status === 200 && !ct.includes('text/html'), `status=${res.status} ct=${ct}`);
}

// ---- WS order + delta + ack via browser page ----
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
const wsRes = await page.evaluate(async ({ token }) => {
  return await new Promise((resolve) => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws?token=${token}`);
    let view = null; let ack = null; let delta = false;
    const finish = (reason) => { try { ws.close(); } catch {} resolve({ ok: reason === 'done', reason, view, ack, delta }); };
    const timer = setTimeout(() => finish('timeout'), 12000);
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'hello') {
        view = msg.view;
        const unit = msg.view.units.find((u) => u.owner === msg.view.your_country);
        ws.send(JSON.stringify({ type: 'order', order: { type: 'recruit', province: unit.location, kind: 'infantry' } }));
      } else if (msg.type === 'ack' && !ack) {
        ack = msg;
        setTimeout(() => { if (!delta) finish('await_delta'); else { clearTimeout(timer); finish('done'); } }, 1800);
      } else if (msg.type === 'delta') {
        delta = true;
      }
    };
    ws.onerror = () => finish('ws_error');
  });
}, { token: gA.data.token });
ok('websocket hello + order ack + delta', wsRes.ok && wsRes.ack?.ok === true && wsRes.delta === true, JSON.stringify({ reason: wsRes.reason, ack: wsRes.ack }).slice(0, 200));

// ---- UI fa/en flow on one shared world ----
await page.goto(BASE + '/', { waitUntil: 'networkidle' });
await page.waitForSelector('.loading-overlay', { state: 'detached', timeout: 30000 }).catch(() => {});
await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 }).catch(() => {});
await page.waitForTimeout(700);
ok('fa RTL shell', (await page.evaluate(() => document.documentElement.dir)) === 'rtl');
ok('no rooms UI', (await page.locator('[data-testid=rooms-toggle], [data-testid=rooms-panel], [data-testid=create-room-btn], [data-testid=start-room-btn]').count()) === 0);
ok('world stats full', (await page.locator('.top-stats').innerText()).includes('۴,۵۹۶') || (await page.locator('.top-stats').innerText()).includes('4596'));
const zoomedOutLabels = await page.evaluate(async () => {
  const map = window.__ironfrontMap;
  map.fitWorld(false);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return map.getLabelStats();
});
ok('zoomed-out map has no labels', zoomedOutLabels.total === 0, JSON.stringify(zoomedOutLabels));

await page.click('[data-testid=auth-open]');
await page.waitForSelector('.auth-modal', { timeout: 5000 });
await page.locator('.auth-tabs button').nth(1).click();
await page.fill('[data-testid=auth-name]', `ui_${tag}`);
await page.fill('[data-testid=auth-pass]', 'secret123');
await page.click('[data-testid=auth-submit]');
await page.waitForSelector('[data-testid=pick-hint]', { timeout: 8000 });
ok('signup opens country picking on the map', await page.locator('[data-testid=pick-hint]').isVisible());
await page.click('[data-testid=search-toggle]');
await page.fill('[data-testid=search-input]', 'Egypt');
await page.waitForTimeout(500);
ok('search returns results', (await page.locator('.search-item').count()) > 0);
await page.locator('.search-item').first().click();
await page.waitForTimeout(800);
const canvasBox = await page.locator('canvas').boundingBox();
await page.mouse.click(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
await page.waitForSelector('[data-testid=pick-sheet]', { timeout: 6000 });
await page.click('[data-testid=pick-country-btn]');
await page.waitForSelector('[data-testid=resources]', { timeout: 12000 });
await page.waitForTimeout(700);
ok('game resources HUD', (await page.locator('[data-testid=resources]').innerText()).length > 4);

const zoomedInLabels = await page.evaluate(async () => {
  const map = window.__ironfrontMap;
  const w = window.__ironfrontWorld;
  const ownCid = map.view?.your_country;
  const cap = w.meta.countries[ownCid]?.capital;
  const p = w.meta.provinces[cap];
  map.flyTo(p.lon, p.lat, 12, 0);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  await new Promise((r) => setTimeout(r, 120));
  return map.getLabelStats();
});
ok('zoomed-in labels show owned + unclaimed', zoomedInLabels.owned >= 1 && zoomedInLabels.unclaimed >= 1, JSON.stringify(zoomedInLabels));

const borderLive = await page.evaluate(async () => {
  const map = window.__ironfrontMap;
  const base = map.view;
  if (!base) return false;
  const w = map.world;
  const clone = JSON.parse(JSON.stringify(base));
  const target = w.meta.provinces.findIndex((p) => p.c !== clone.your_country);
  if (target < 0) return false;
  clone.provinces[target].controller = clone.your_country;
  map.setView(clone);
  const dirty = map.staticDirty;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const rendered = !map.staticDirty;
  map.setView(base);
  return dirty === true && rendered;
});
ok('province control change redraws borders live', borderLive === true);

// Open an owned province card from the map.
await page.evaluate(() => {
  const map = window.__ironfrontMap;
  const w = window.__ironfrontWorld;
  const ownCid = map.view?.your_country;
  const cap = w.meta.countries[ownCid]?.capital;
  const p = w.meta.provinces[cap];
  map.flyTo(p.lon, p.lat, 22, 0);
});
await page.waitForTimeout(200);
const box2 = await page.locator('canvas').boundingBox();
await page.mouse.click(box2.x + box2.width / 2, box2.y + box2.height / 2);
await page.waitForSelector('[data-testid=province-card]', { timeout: 5000 });
ok('province card map-first', await page.locator('[data-testid=province-card]').isVisible());
const mainChoices = await page.locator('[data-testid=province-card] .action-row .action-btn').count();
ok('card has at most 3 main choices', mainChoices >= 1 && mainChoices <= 3, `count=${mainChoices}`);
await page.click('[data-testid=action-build]');
await page.waitForTimeout(200);
ok('build choices capped at 3', (await page.locator('[data-testid=build-btn]').count()) === 3);
await page.locator('[data-testid=build-btn]').first().click();
await page.waitForTimeout(400);
ok('build order toast', (await page.locator('[data-testid=toast]').count()) > 0);
await page.click('[data-testid=action-recruit]');
await page.waitForTimeout(200);
ok('recruit choices capped at 3', (await page.locator('[data-testid=recruit-btn]').count()) === 3);
await page.click('[data-testid=action-army]');
await page.waitForTimeout(250);
const unitChips = page.locator('[data-testid=unit-chip]');
ok('own units visible on province card', (await unitChips.count()) > 0);
await unitChips.first().click();
await page.waitForTimeout(200);
ok('unit selected with map action', (await page.locator('[data-testid=province-card] .unit-selected').count()) > 0);
await page.click('[data-testid=close-sheet]');
await page.waitForTimeout(200);
ok('province card closes with one tap', (await page.locator('[data-testid=province-card]').count()) === 0);
await page.click('[data-testid=diplomacy-toggle]');
await page.waitForSelector('[data-testid=diplomacy-panel]', { timeout: 5000 });
const diploText = await page.locator('[data-testid=diplomacy-panel]').innerText();
ok('diplomacy panel shows country and wars', diploText.includes('مصر') || diploText.includes('Egypt'), diploText.slice(0, 80));
await page.click('[data-testid=close-diplomacy]');
await page.waitForTimeout(200);
ok('diplomacy panel closes with one tap', (await page.locator('[data-testid=diplomacy-panel]').count()) === 0);
await page.click('[data-testid=lang-toggle]');
await page.waitForTimeout(400);
ok('en LTR toggle', (await page.evaluate(() => document.documentElement.dir)) === 'ltr' && (await page.evaluate(() => document.documentElement.lang)) === 'en');

// Delete the test UI account's pick? Not needed: world persists one shared map.

// ---- mobile sheet + map visibility ----
const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
await mob.addInitScript(({ tok }) => { localStorage.setItem('ironfront_token_v2', tok); }, { tok: gA.data.token });
const mp = await mob.newPage();
mp.on('pageerror', (e) => consoleErrors.push(String(e)));
mp.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
await mp.goto(BASE + '/', { waitUntil: 'networkidle' });
await mp.waitForSelector('.loading-overlay', { state: 'detached', timeout: 30000 }).catch(() => {});
await mp.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 }).catch(() => {});
await mp.waitForSelector('[data-testid=resources]', { timeout: 12000 }).catch(() => {});
await mp.waitForTimeout(500);
ok('mobile canvas fits viewport', (await mp.locator('canvas').boundingBox())?.width === 390);
await mp.evaluate(() => {
  const map = window.__ironfrontMap;
  const w = window.__ironfrontWorld;
  const iranCid = map.view?.your_country ?? map.world.meta.countries.findIndex((c) => c.id === 'IRN');
  const cap = w.meta.countries[iranCid]?.capital;
  const p = w.meta.provinces[cap];
  map.flyTo(p.lon, p.lat, 22, 0);
});
await mp.waitForTimeout(250);
const mobBox = await mp.locator('canvas').boundingBox();
await mp.mouse.click(mobBox.x + mobBox.width / 2, mobBox.y + mobBox.height / 2);
await mp.waitForSelector('[data-testid=province-card]', { timeout: 5000 });
const sheetBox = await mp.locator('[data-testid=province-card]').boundingBox();
ok('mobile sheet stays bottom and leaves most map visible', !!sheetBox && sheetBox.y >= 844 * 0.6 && sheetBox.height <= 844 * 0.34, JSON.stringify(sheetBox));
await mp.locator('[data-testid=close-sheet]').click();
await mp.waitForTimeout(200);
ok('mobile sheet closes with one tap', (await mp.locator('[data-testid=province-card]').count()) === 0);
await mob.close();

ok('no page errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exit(1);
console.log('E2E_OK');
process.exit(0);
