// End-to-end contracts: full-world API/WS, 2 live players + AI countries, fog, orders, UI fa/en.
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
ok('health ok', health.status === 200 && health.data.status === 'ok');
const stats = await api('/api/world/stats');
ok('world full-world counts', stats.data.fullWorld === true && stats.data.countries === 258 && stats.data.provinces === 4596, JSON.stringify(stats.data));
ok('world layers present', stats.data.straits >= 17 && stats.data.cities === 7325 && stats.data.ports >= 500 && stats.data.airports >= 500 && stats.data.curatedPoints >= 100);

const tag = Math.random().toString(36).slice(2, 8);
const rA = await api('/api/auth/register', { body: { username: `e2e_${tag}_a`, password: 'secret123' } });
ok('register account', rA.status === 200 && !!rA.data.token);
const rLogin = await api('/api/auth/login', { body: { username: `e2e_${tag}_a`, password: 'secret123' } });
ok('login account', rLogin.status === 200 && !!rLogin.data.token);
const gA = await api('/api/auth/guest', { body: { name: `guestA_${tag}` } });
const gB = await api('/api/auth/guest', { body: { name: `guestB_${tag}` } });
ok('guest sessions', !!gA.data.token && !!gB.data.token);
const me = await api('/api/me', { token: gA.data.token });
ok('me endpoint', me.status === 200 && me.data.user.username === `guestA_${tag}`);

const created = await api('/api/rooms', { token: gA.data.token, body: { name: `E2E Quick ${tag}`, kind: 'quick', speed: 2, max_players: 4 } });
ok('create quick room', created.status === 200 && created.data.room.kind === 'quick');
const room = created.data.room;
const joined = await api('/api/rooms/join', { token: gB.data.token, body: { code: room.code } });
ok('join by private code', joined.status === 200 && joined.data.room.players.length === 2);

const meta = await (await fetch(BASE + '/world/meta.json')).json();
const iran = meta.countries.findIndex((c) => c.id === 'IRN');
const usa = meta.countries.findIndex((c) => c.id === 'USA');
const pickA = await api(`/api/rooms/${room.id}/pick`, { token: gA.data.token, body: { cid: iran } });
const pickB = await api(`/api/rooms/${room.id}/pick`, { token: gB.data.token, body: { cid: usa } });
ok('two players pick real countries', pickA.data?.room?.players.filter((p) => p.cid !== null).length === 1 && pickB.status === 200);
const dup = await api(`/api/rooms/${room.id}/pick`, { token: gB.data.token, body: { cid: iran } });
ok('country cannot be double-picked', dup.status === 409);

const started = await api(`/api/rooms/${room.id}/start`, { token: gA.data.token, body: {} });
ok('start room', started.status === 200 && started.data.room.status === 'running');
ok('start needs host only', (await api(`/api/rooms/${room.id}/end`, { token: gB.data.token, body: {} })).status === 403);

const snapA = await api(`/api/rooms/${room.id}/snapshot`, { token: gA.data.token });
const snapB = await api(`/api/rooms/${room.id}/snapshot`, { token: gB.data.token });
ok('snapshot full-world state', snapA.data.view.provinces.length === 4596 && snapA.data.view.countries.length === 258);
ok('resources per player', snapA.data.view.resources && snapB.data.view.resources && snapA.data.view.resources.money !== snapB.data.view.resources.money);
const usaUnitsInA = snapA.data.view.units.filter((u) => u.owner === usa).length;
const usaUnitsInB = snapB.data.view.units.filter((u) => u.owner === usa).length;
ok('fog hides distant enemy stacks', usaUnitsInA === 0 && usaUnitsInB > 0, `A=${usaUnitsInA} B=${usaUnitsInB}`);
ok('AI countries alive', snapA.data.view.countries.filter((c) => c.is_ai && c.alive).length > 200);

// WS order + delta + ack via browser page
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
const wsRes = await page.evaluate(async ({ roomId, token }) => {
  return await new Promise((resolve) => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws/${roomId}?token=${token}`);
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
}, { roomId: room.id, token: gA.data.token });
ok('websocket hello + order ack + delta', wsRes.ok && wsRes.ack?.ok === true && wsRes.delta === true, JSON.stringify({ reason: wsRes.reason, ack: wsRes.ack }).slice(0, 200));

// ---- UI fa/en flow ----
await page.goto(BASE + '/', { waitUntil: 'networkidle' });
await page.waitForSelector('.loading-overlay', { state: 'detached', timeout: 30000 }).catch(() => {});
await page.waitForTimeout(1200);
ok('fa RTL shell', (await page.evaluate(() => document.documentElement.dir)) === 'rtl');
ok('world stats full', (await page.locator('.top-stats').innerText()).includes('۴,۵۹۶') || (await page.locator('.top-stats').innerText()).includes('4596'));
await page.click('[data-testid=guest-open]');
await page.fill('[data-testid=guest-name]', `ui_${tag}`);
await page.click('[data-testid=auth-submit]');
await page.waitForSelector('[data-testid=rooms-panel]', { timeout: 8000 });
ok('guest auth opens rooms panel', await page.locator('[data-testid=rooms-panel]').isVisible());
await page.selectOption('[data-testid=create-kind]', 'season');
await page.locator('[data-testid=rooms-panel] input[type=text]').first().fill(`UI Season ${tag}`);
await page.click('[data-testid=create-room-btn]');
await page.waitForSelector('[data-testid=lobby-panel]', { timeout: 8000 });
ok('season lobby opened', await page.locator('[data-testid=lobby-panel]').isVisible());
await page.fill('[data-testid=search-input]', 'Iran');
await page.waitForTimeout(500);
ok('search returns results', (await page.locator('.search-item').count()) > 0);
await page.locator('.search-item').first().click();
await page.waitForTimeout(400);
await page.mouse.click(640, 420);
await page.waitForTimeout(400);
await page.click('[data-testid=pick-country-btn]');
await page.waitForTimeout(500);
await page.click('[data-testid=start-room-btn]');
await page.waitForSelector('[data-testid=resources]', { timeout: 10000 });
await page.waitForTimeout(1200);
ok('game resources HUD', (await page.locator('[data-testid=resources]').innerText()).length > 4);
await page.fill('[data-testid=search-input]', 'Iran');
await page.waitForTimeout(500);
await page.locator('.search-item').first().click();
await page.waitForSelector('[data-testid=province-card]', { timeout: 5000 });
ok('province card map-first', await page.locator('[data-testid=province-card]').isVisible());
await page.locator('[data-testid=province-card] .tab-row button').nth(1).click();
await page.waitForTimeout(300);
const unitChips = page.locator('[data-testid=unit-chip]');
ok('own units visible on province card', (await unitChips.count()) > 0);
await unitChips.first().click();
await page.waitForTimeout(200);
ok('unit selected + defend/retreat', (await page.locator('[data-testid=province-card] button', { hasText: 'دفاع' }).count()) + (await page.locator('[data-testid=province-card] button', { hasText: 'Defend' }).count()) > 0);
await page.locator('[data-testid=recruit-btn]').first().click();
await page.waitForTimeout(500);
ok('recruit order toast', (await page.locator('[data-testid=toast]').count()) > 0);
await page.locator('[data-testid=province-card] .tab-row button').nth(2).click();
await page.waitForTimeout(300);
await page.click('[data-testid=diplomacy-toggle]');
await page.waitForSelector('[data-testid=diplomacy-panel]', { timeout: 5000 });
ok('diplomacy + ranking panel', (await page.locator('[data-testid=diplomacy-panel]').innerText()).includes('ایران') || (await page.locator('[data-testid=diplomacy-panel]').innerText()).includes('Iran'));
await page.click('[data-testid=lang-toggle]');
await page.waitForTimeout(400);
ok('en LTR toggle', (await page.evaluate(() => document.documentElement.dir)) === 'ltr' && (await page.evaluate(() => document.documentElement.lang)) === 'en');
await page.click('[data-testid=end-season-btn]');
await page.waitForTimeout(900);
ok('end season final modal/archive', (await page.locator('[data-testid=final-modal]').count()) > 0 || (await page.locator('[data-testid=room-status]').innerText()).toUpperCase().includes('FINISHED'));
await page.locator('[data-testid=final-modal] button').first().click({ timeout: 1500 }).catch(() => {});
const archiveRes = await api('/api/archive');
ok('archive persisted', archiveRes.status === 200 && archiveRes.data.archives.some((a) => a.name.includes(tag)));

// mobile layout smoke
const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const mp = await mob.newPage();
await mp.goto(BASE + '/', { waitUntil: 'networkidle' });
await mp.waitForSelector('.loading-overlay', { state: 'detached', timeout: 30000 }).catch(() => {});
await mp.waitForTimeout(1000);
ok('mobile canvas fits viewport', (await mp.locator('canvas').boundingBox())?.width === 390);
ok('no page errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exit(1);
console.log('E2E_OK');
