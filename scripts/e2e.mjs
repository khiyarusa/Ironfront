// End-to-end contracts for the single shared world: API, WS, fog, UI fa/en, mobile sheet.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const pathResolveRoot = () => path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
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
const guestRoute = await api('/api/auth/guest', { body: { name: `no_guest_${tag}` } });
ok('guest auth endpoint is removed', guestRoute.status === 404, `status=${guestRoute.status}`);
const gA = await api('/api/auth/register', { body: { username: `playerA_${tag}`, password: 'secret123' } });
const gB = await api('/api/auth/register', { body: { username: `playerB_${tag}`, password: 'secret123' } });
const gC = await api('/api/auth/register', { body: { username: `playerC_${tag}`, password: 'secret123' } });
ok('registered player sessions', !!gA.data.token && !!gB.data.token && !!gC.data.token);
const me = await api('/api/me', { token: gA.data.token });
ok('me endpoint', me.status === 200 && me.data.user.username === `playerA_${tag}` && !('guest' in me.data.user));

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

// ---- Realtime frontline / battle-plan core (no turn state) ----
{
  const wsCore = await page.evaluate(async ({ token, iran, iraq, targetPid }) => {
    return await new Promise((resolve) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws?token=${token}`);
      let view = null; const acks = []; let sawTurn = false; let planId = 1;
      const finish = (reason) => { try { ws.close(); } catch {} resolve({ reason, view, acks, sawTurn }); };
      const timer = setTimeout(() => finish('timeout'), 15000);
      const sendOrder = (order) => ws.send(JSON.stringify({ type: 'order', order }));
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.view && Object.keys(msg.view).some((k) => k === 'turn' || k === 'phase' || k === 'end_turn')) sawTurn = true;
        if (msg.type === 'hello' && !view) {
          view = msg.view;
          const atWar = view.wars.some(([a, b]) => (a === iran && b === iraq) || (b === iran && a === iraq));
          if (atWar) {
            sendOrder({ type: 'plan_create', kind: 'offensive', target_country: iraq, targets: [targetPid], points: [[46.0, 33.0], [45.5, 33.2], [45.0, 33.3]] });
          } else {
            sendOrder({ type: 'declare_war', target_country: iraq });
          }
        } else if (msg.type === 'ack') {
          acks.push(msg);
          if (acks.length === 1) {
            if (msg.ok) {
              sendOrder({ type: 'plan_create', kind: 'offensive', target_country: iraq, targets: [targetPid], points: [[46.0, 33.0], [45.5, 33.2], [45.0, 33.3]] });
            } else { clearTimeout(timer); finish('declare_failed'); }
          } else if (acks.length === 2 && msg.ok) {
            const m = String(msg.result || '').match(/plan:(\d+)/);
            if (m) planId = +m[1];
            sendOrder({ type: 'plan_control', plan_id: planId, action: 'execute' });
          } else if (acks.length === 3 && msg.ok) {
            sendOrder({ type: 'plan_control', plan_id: planId, action: 'pause' });
          } else if (acks.length >= 4) {
            clearTimeout(timer); setTimeout(() => finish('done'), 300);
          }
        }
      };
      ws.onerror = () => finish('ws_error');
    });
  }, { token: gA.data.token, iran, iraq: meta.countries.findIndex((c) => c.id === 'IRQ'), targetPid: meta.provinces.findIndex((p) => p.c === meta.countries.findIndex((c) => c.id === 'IRQ')) });
  ok('ws declares war and accepts battle plan orders', wsCore.ok !== false && wsCore.acks.length === 4 && wsCore.acks.every((a) => a.ok), JSON.stringify({ reason: wsCore.reason, acks: wsCore.acks.map((a) => [a.ok, a.error, a.result]) }).slice(0, 240));
  ok('protocol has no turn state', wsCore.sawTurn === false);
  const coreSnap = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  ok('snapshot has no turn/phase state', !('turn' in coreSnap) && !('phase' in coreSnap) && !('end_turn' in coreSnap));
  ok('armies and plans on wire', Array.isArray(coreSnap.armies) && coreSnap.armies.length > 0 && Array.isArray(coreSnap.plans) && coreSnap.plans.length > 0);
  ok('war frontline drawn on wire', Array.isArray(coreSnap.frontlines) && coreSnap.frontlines.length > 0);
  ok('plan paused live', coreSnap.plans.some((p) => p.state === 'paused' || p.state === 'executing'), JSON.stringify(coreSnap.plans.map((p) => p.state)).slice(0, 80));
  ok('army stances exist', Array.isArray(coreSnap.armies) && coreSnap.armies.every((a) => typeof a.stance === 'string'));
}
// UI plans panel: pick army -> draw arrow -> execute/pause/edit live, layers panel works.
await page.click('[data-testid=lang-toggle]');
await page.waitForTimeout(250);
await page.evaluate(() => {
  const map = window.__ironfrontMap;
  const w = window.__ironfrontWorld;
  const own = map.view?.your_country;
  const provs = w.meta.provinces.map((p, i) => [p, i]).filter(([p, i]) => map.view?.provinces?.[i]?.controller === own);
  if (provs.length >= 2) map.flyTo(provs[0][0].lon, provs[0][0].lat, 20, 0);
});
await page.waitForTimeout(200);
await page.click('[data-testid=plans-toggle]');
await page.waitForSelector('[data-testid=plans-panel]', { timeout: 5000 });
ok('plans panel opens with army + stance + 6 plan kinds', (await page.locator('[data-testid=plans-panel] [data-testid=army-chip]').count()) > 0 && (await page.locator('[data-testid=plans-panel] [data-testid^=stance-]').count()) === 5 && (await page.locator('[data-testid=plans-panel] [data-testid^=plan-kind-]').count()) === 6);
await page.click('[data-testid=plan-kind-fallback]');
await page.waitForSelector('[data-testid=plan-hint]', { timeout: 2000 });
const uiBox = await page.locator('canvas').boundingBox();
await page.mouse.click(uiBox.x + uiBox.width / 2, uiBox.y + uiBox.height / 2);
await page.waitForTimeout(150);
const secondProv = await page.evaluate(() => {
  const map = window.__ironfrontMap;
  const w = window.__ironfrontWorld;
  const own = map.view?.your_country;
  const start = map.draftPlan?.from;
  for (let i = 0; i < w.meta.provinces.length; i++) {
    if (i !== start && map.view?.provinces?.[i]?.controller === own) {
      const p = w.meta.provinces[i];
      map.flyTo(p.lon, p.lat, 20, 0);
      return i;
    }
  }
  return -1;
});
await page.waitForTimeout(150);
await page.mouse.click(uiBox.x + uiBox.width / 2, uiBox.y + uiBox.height / 2);
await page.waitForSelector('[data-testid=plan-row]', { timeout: 5000 });
ok('drawn plan appears in panel', (await page.locator('[data-testid=plan-row]').count()) > 0);
await page.locator('[data-testid=plan-cancel]').last().click();
await page.waitForTimeout(250);
await page.click('[data-testid=plans-toggle]');
await page.click('[data-testid=layers-toggle]');
await page.waitForSelector('[data-testid=layers-panel]', { timeout: 3000 });
ok('layers panel toggles supply/fog layers', (await page.locator('[data-testid=layer-supply]').count()) === 1 && (await page.locator('[data-testid=layer-fog]').count()) === 1);
await page.click('[data-testid=layers-toggle]');

// ---- Stage 05: navy/straits, air missions, missiles, air defense ----
{
  const s5 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  const graph5 = await (await fetch(BASE + '/world/graph.json')).json();
  const iran5 = meta.countries.findIndex((c) => c.id === 'IRN');
  const iraq5 = meta.countries.findIndex((c) => c.id === 'IRQ');
  const navy5 = s5.units.find((u) => u.owner === iran5 && u.kind === 'navy');
  const air5 = s5.units.find((u) => u.owner === iran5 && u.kind === 'air');
  const missile5 = s5.units.find((u) => u.owner === iran5 && u.kind === 'missile');
  ok('starting navy/air/missile units exist for major power', !!navy5 && !!air5 && !!missile5);
  const airAdj5 = new Map();
  for (const e of graph5.air) {
    const a = e[0], b = e[1];
    if (!airAdj5.has(a)) airAdj5.set(a, []);
    if (!airAdj5.has(b)) airAdj5.set(b, []);
    airAdj5.get(a).push(b); airAdj5.get(b).push(a);
  }
  const reach5 = new Set([air5.location]);
  const q5 = [air5.location];
  while (q5.length) { const u = q5.shift(); for (const v of airAdj5.get(u) || []) if (!reach5.has(v)) { reach5.add(v); q5.push(v); } }
  let target5 = -1;
  for (let i = 0; i < s5.provinces.length; i++) {
    if (s5.provinces[i].controller === iraq5 && reach5.has(i)) { target5 = i; break; }
  }
  if (target5 < 0) target5 = s5.provinces.findIndex((p) => p.controller === iraq5);
  ok('reachable air/missile target selected', target5 >= 0);
  const orders5 = [
    { type: 'launch_missile', unit_id: missile5.id, target: target5 },
    { type: 'air_mission', unit_id: air5.id, target: target5, kind: 'bombing' },
    { type: 'naval_mission', unit_id: navy5.id, target: navy5.location, kind: 'patrol' },
  ];
  const ws5 = await page.evaluate(async ({ token, orders }) => {
    return await new Promise((resolve) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws?token=${token}`);
      let started = false; let idx = 0; const acks = [];
      const finish = (reason) => { try { ws.close(); } catch {} resolve({ reason, acks }); };
      const timer = setTimeout(() => finish('timeout'), 12000);
      const sendNext = () => { if (idx < orders.length) ws.send(JSON.stringify({ type: 'order', order: orders[idx++] })); else { clearTimeout(timer); setTimeout(() => finish('done'), 200); } };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'hello' && !started) { started = true; sendNext(); }
        else if (msg.type === 'ack') { acks.push({ ok: msg.ok, error: msg.error || null, result: msg.result || null }); sendNext(); }
      };
      ws.onerror = () => finish('ws_error');
    });
  }, { token: gA.data.token, orders: orders5 });
  ok('WS accepts missile, air mission and naval mission', ws5.acks.length === 3 && ws5.acks.every((a) => a.ok), JSON.stringify(ws5).slice(0, 240));
  const snap5 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  ok('strait status list on wire (17 straits)', Array.isArray(snap5.straits) && snap5.straits.length >= 17);
  ok('strikes recorded on wire after missile launch', Array.isArray(snap5.strikes) && snap5.strikes.some((s) => s.kind === 'missile'), JSON.stringify(snap5.strikes).slice(0, 160));
  ok('air defense coverage data present on provinces', snap5.provinces.some((p) => p.airdefense > 0) && snap5.provinces.some((p) => p.airbase > 0));
  const missionAir = snap5.units.find((u) => u.id === air5.id);
  ok('air wing has mission or route on wire', !!missionAir && (!!missionAir.mission || (missionAir.route && missionAir.route.length > 0)));
  const navyMission = snap5.units.find((u) => u.id === navy5.id);
  ok('navy mission visible on wire', !!navyMission && (navyMission.mission === 'patrol' || navyMission.mission === 'blockade'));
}

// ---- Stage 06: tech tree, deep industry, war weariness/refugees ----
{
  const s6 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  const iran6 = meta.countries.findIndex((c) => c.id === 'IRN');
  const cp6 = s6.countries[iran6];
  ok('tech/weariness/refugee fields on countries', typeof cp6.tech_industry === 'number' && typeof cp6.tech_arms === 'number' && typeof cp6.tech_logistics === 'number' && typeof cp6.war_weariness === 'number' && typeof cp6.refugees === 'number');
  const ws6 = await page.evaluate(async ({ token }) => {
    return await new Promise((resolve) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws?token=${token}`);
      let started = false; const acks = [];
      const finish = (reason) => { try { ws.close(); } catch {} resolve({ reason, acks }); };
      const timer = setTimeout(() => finish('timeout'), 10000);
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'hello' && !started) {
          started = true;
          ws.send(JSON.stringify({ type: 'order', order: { type: 'research', branch: 'industry' } }));
        } else if (msg.type === 'ack') {
          acks.push({ ok: msg.ok, error: msg.error || null, result: msg.result || null });
          clearTimeout(timer); setTimeout(() => finish('done'), 150);
        }
      };
      ws.onerror = () => finish('ws_error');
    });
  }, { token: gA.data.token });
  ok('WS accepts tech research order', ws6.acks.length === 1 && ws6.acks[0].ok, JSON.stringify(ws6).slice(0, 200));
  const after6 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  ok('research queued or completed', after6.queues.some((q) => q.kind === 'research_industry') || after6.countries[iran6].tech_industry >= 1);
  await page.click('[data-testid=tech-toggle]');
  await page.waitForSelector('[data-testid=tech-panel]', { timeout: 4000 });
  ok('tech panel shows 3 branches + weariness/refugees', (await page.locator('[data-testid=tech-panel] .tech-btn').count()) === 3 && (await page.locator('[data-testid=tech-panel] .tech-stats').count()) === 1);
  await page.click('[data-testid=tech-toggle]');
}

// ---- Stage 07: oil market, sanctions, world events, occupation governance ----
{
  const s7 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  ok('market + world events on wire', typeof s7.oil_price === 'number' && s7.oil_price >= 20 && s7.oil_price <= 220 && typeof s7.world_tension === 'number' && Array.isArray(s7.world_events));
  ok('strait closure field present', s7.straits.every((s) => typeof s.closed === 'boolean'));
  ok('occupation collaboration field present', s7.provinces.every((p) => typeof p.collaboration === 'number'));
  const iran7 = meta.countries.findIndex((c) => c.id === 'IRN');
  const iranOwn7 = s7.provinces.findIndex((p) => p.controller === iran7 && p.owner === iran7);
  const jp7 = meta.countries.findIndex((c) => c.id === 'JPN');
  const ws7 = await page.evaluate(async ({ token, jp, ownPid }) => {
    return await new Promise((resolve) => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?token=${token}`);
      const orders = [
        { type: 'sanction', target_country: jp },
        { type: 'govern', province: ownPid, policy: 'collaborate' },
      ];
      let started = false, idx = 0; const acks = [];
      const finish = (reason) => { try { ws.close(); } catch {} resolve({ reason, acks }); };
      const timer = setTimeout(() => finish('timeout'), 10000);
      const sendNext = () => { if (idx < orders.length) ws.send(JSON.stringify({ type: 'order', order: orders[idx++] })); else { clearTimeout(timer); setTimeout(() => finish('done'), 150); } };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'hello' && !started) { started = true; sendNext(); }
        else if (msg.type === 'ack') { acks.push({ ok: msg.ok, error: msg.error || null, result: msg.result || null }); sendNext(); }
      };
      ws.onerror = () => finish('ws_error');
    });
  }, { token: gA.data.token, jp: jp7, ownPid: iranOwn7 });
  ok('WS sanction accepted', ws7.acks.length === 2 && ws7.acks[0].ok, JSON.stringify(ws7).slice(0, 200));
  ok('govern rejects unoccupied own province', ws7.acks.length === 2 && ws7.acks[1].ok === false && ws7.acks[1].error === 'not_occupied', JSON.stringify(ws7.acks[1]));
  const after7 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  ok('sanction appears in diplomacy wire', after7.sanctions.some(([a, b]) => (a === iran7 && b === jp7) || (b === iran7 && a === jp7)));
  ok('UI shows live oil price', (await page.locator('[data-testid=oil-price]').count()) === 1);
}

// ---- Stage 08: weather, chat, rankings, map share ----
{
  const rk = await api('/api/world/ranking');
  ok('ranking API returns full sorted table', rk.status === 200 && Array.isArray(rk.data.ranking) && rk.data.ranking.length === meta.countries.length && rk.data.ranking.every((r, i, a) => i === 0 || a[i - 1].score >= r.score));
  const sh = await api('/api/world/share');
  ok('share summary API', sh.status === 200 && sh.data.title === 'Ironfront' && Array.isArray(sh.data.top) && sh.data.top.length > 0 && typeof sh.data.tick === 'number');
  const s8 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  ok('weather + chat fields on wire', s8.provinces.every((p) => typeof p.weather === 'string' && p.weather.length > 0) && Array.isArray(s8.chat));
  const chatText8 = `hello stage8 ${tag}`;
  const iran8 = meta.countries.findIndex((c) => c.id === 'IRN');
  const ws8 = await page.evaluate(async ({ token, chatText }) => {
    return await new Promise((resolve) => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?token=${token}`);
      const orders = [
        { type: 'chat', channel: 'world', text: chatText },
        { type: 'chat', channel: 'world', text: 'badword test' },
      ];
      let started = false, idx = 0; const acks = [];
      const finish = (reason) => { try { ws.close(); } catch {} resolve({ reason, acks }); };
      const timer = setTimeout(() => finish('timeout'), 10000);
      const sendNext = () => { if (idx < orders.length) ws.send(JSON.stringify({ type: 'order', order: orders[idx++] })); else { clearTimeout(timer); setTimeout(() => finish('done'), 150); } };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'hello' && !started) { started = true; sendNext(); }
        else if (msg.type === 'ack') { acks.push({ ok: msg.ok, error: msg.error || null, result: msg.result || null }); sendNext(); }
      };
      ws.onerror = () => finish('ws_error');
    });
  }, { token: gA.data.token, chatText: chatText8 });
  ok('WS chat world accepted', ws8.acks.length === 2 && ws8.acks[0].ok);
  ok('WS chat moderation blocks banned text', ws8.acks.length === 2 && ws8.acks[1].ok === false && ws8.acks[1].error === 'chat_blocked');
  const after8 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  ok('chat appears in snapshot', after8.chat.some((m) => m.text === chatText8 && m.from === iran8));
  await page.click('[data-testid=chat-toggle]');
  await page.waitForSelector('[data-testid=chat-panel]', { timeout: 4000 });
  const uiMsg8 = `ui chat ${tag}`;
  await page.fill('[data-testid=chat-input]', uiMsg8);
  await page.click('[data-testid=chat-send]');
  await page.waitForFunction((txt) => document.querySelector('[data-testid=chat-messages]')?.textContent?.includes(txt), uiMsg8, { timeout: 6000 }).catch(() => {});
  ok('UI chat sends and shows message', (await page.locator('[data-testid=chat-messages]').innerText()).includes(uiMsg8));
  await page.click('[data-testid=chat-toggle]');
  await page.click('[data-testid=diplomacy-toggle]');
  await page.waitForSelector('[data-testid=diplomacy-panel]', { timeout: 4000 });
  ok('diplomacy panel shows ranking list', (await page.locator('[data-testid=ranking-list] .mini-row').count()) >= 3);
  await page.click('[data-testid=close-diplomacy]');
  await page.click('.about-btn');
  await page.waitForSelector('[data-testid=share-map]', { timeout: 3000 });
  ok('about modal has map share/download', (await page.locator('[data-testid=share-map]').count()) === 1);
  await page.locator('.modal-close').click();
}

// ---- Stage 09: offline scheduled orders, caretaker, anti-cheat audit ----
{
  const s9 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  ok('pending_orders field on wire', Array.isArray(s9.pending_orders));
  const iran9 = meta.countries.findIndex((c) => c.id === 'IRN');
  const g9 = s9.units.find((u) => u.owner === iran9 && ['infantry', 'armor', 'artillery'].includes(u.kind));
  const ws9 = await page.evaluate(async ({ token, uid }) => {
    return await new Promise((resolve) => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?token=${token}`);
      const orders = [
        { type: 'schedule', delay_ticks: 5, order: { type: 'defend', unit_id: uid } },
        { type: 'schedule', delay_ticks: 0, order: { type: 'defend', unit_id: uid } },
      ];
      let started = false, idx = 0; const acks = [];
      const finish = (reason) => { try { ws.close(); } catch {} resolve({ reason, acks }); };
      const timer = setTimeout(() => finish('timeout'), 10000);
      const sendNext = () => { if (idx < orders.length) ws.send(JSON.stringify({ type: 'order', order: orders[idx++] })); else { clearTimeout(timer); setTimeout(() => finish('done'), 150); } };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'hello' && !started) { started = true; sendNext(); }
        else if (msg.type === 'ack') { acks.push({ ok: msg.ok, error: msg.error || null, result: msg.result || null }); sendNext(); }
      };
      ws.onerror = () => finish('ws_error');
    });
  }, { token: gA.data.token, uid: g9.id });
  ok('WS schedules offline order', ws9.acks.length === 2 && ws9.acks[0].ok && String(ws9.acks[0].result).startsWith('scheduled:'), JSON.stringify(ws9).slice(0, 180));
  ok('WS rejects bad schedule delay', ws9.acks.length === 2 && ws9.acks[1].ok === false && ws9.acks[1].error === 'invalid_delay');
  const after9 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  ok('own scheduled order visible in snapshot', after9.pending_orders.length >= 1 && after9.pending_orders.some((p) => p.execute_tick >= after9.tick));
  const other9 = (await api('/api/world/snapshot', { token: gB.data.token })).data.view;
  ok('other player cannot see pending order', other9.pending_orders.every((p) => p.actor !== iran9));
  const audit = await api('/api/world/audit');
  ok('audit endpoint reports anomalies + multi-account review', audit.status === 200 && Array.isArray(audit.data.anomalies) && typeof audit.data.anomaly_count === 'number' && Array.isArray(audit.data.multi_account_ips) && typeof audit.data.pending_orders === 'number');
}

// ---- Stage 10: PWA install/offline shell, update flow, sound, day/night ----
{
  const man = await (await fetch(BASE + '/manifest.webmanifest')).json();
  ok('PWA manifest installable icons + standalone', man.display === 'standalone' && man.start_url === '/' && man.icons.some((i) => i.sizes === '192x192' && i.type === 'image/png') && man.icons.some((i) => i.sizes === '512x512' && i.type === 'image/png'));
  const icon192 = await fetch(BASE + '/icons/icon-192.png');
  const icon512 = await fetch(BASE + '/icons/icon-512.png');
  ok('PWA PNG icons served', icon192.status === 200 && (icon192.headers.get('content-type') || '').includes('png') && icon512.status === 200);
  const swInfo = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return { supported: false };
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 6000))]);
    const keys = await caches.keys();
    let cachedHome = false, cachedMeta = false;
    try {
      const c = await caches.open('ironfront-v3');
      cachedHome = !!(await c.match('/'));
      cachedMeta = !!(await c.match('/world/meta-base.json'));
    } catch { /* ignore */ }
    return { supported: true, active: !!reg?.active, script: reg?.active?.scriptURL || '', keys, cachedHome, cachedMeta };
  });
  ok('service worker active and offline shell cached', swInfo.supported && swInfo.active === true && swInfo.script.endsWith('/sw.js') && swInfo.keys.includes('ironfront-v3') && swInfo.cachedHome === true, JSON.stringify(swInfo).slice(0, 220));
  const soundBefore = await page.locator('[data-testid=sound-toggle]').getAttribute('aria-pressed');
  await page.click('[data-testid=sound-toggle]');
  const soundAfter = await page.locator('[data-testid=sound-toggle]').getAttribute('aria-pressed');
  ok('sound toggle switches state', soundBefore !== soundAfter && (soundAfter === 'true' || soundAfter === 'false'), `${soundBefore}->${soundAfter}`);
  const dn = await page.evaluate(() => {
    const s = window.__ironfrontMap?.dayNightStats?.();
    return s && Number.isFinite(s.sunLon) && Number.isFinite(s.sunLat) ? s : null;
  });
  ok('day/night terminator sun position', !!dn && dn.sunLon >= -180 && dn.sunLon <= 180 && dn.sunLat >= -24 && dn.sunLat <= 24, JSON.stringify(dn));
  await page.click('.about-btn');
  await page.waitForSelector('[data-testid=install-app]', { timeout: 3000 });
  ok('about modal exposes PWA install button', (await page.locator('[data-testid=install-app]').count()) === 1);
  await page.locator('.modal-close').click();
}

// ---- Stage 11: tutorial, profile/medals/history, coalitions ----
{
  const prof = await api('/api/world/profile', { token: gA.data.token });
  ok('profile API returns stats/medals/history', prof.status === 200 && typeof prof.data.username === 'string' && Array.isArray(prof.data.medals) && Array.isArray(prof.data.season_history) && typeof prof.data.rank === 'number' && 'coalition' in prof.data);
  ok('coalitions field on wire', Array.isArray((await api('/api/world/snapshot', { token: gA.data.token })).data.view.coalitions));
  const tutVisible = await page.locator('[data-testid=tutorial-hint]').isVisible().catch(() => false);
  const hadTut = await page.evaluate(() => localStorage.getItem('ironfront_tutorial_done'));
  if (tutVisible) {
    const t0 = await page.locator('[data-testid=tutorial-hint]').innerText();
    await page.click('[data-testid=tutorial-next]');
    await page.waitForTimeout(150);
    const t1 = await page.locator('[data-testid=tutorial-hint]').innerText();
    ok('tutorial advances step', t0 !== t1);
    await page.click('[data-testid=tutorial-skip]');
    await page.waitForTimeout(150);
    ok('tutorial skips and hides', (await page.locator('[data-testid=tutorial-hint]').count()) === 0);
  } else {
    ok('tutorial was already dismissed in this context', hadTut === '1');
    ok('tutorial dismiss stored', hadTut === '1');
  }
  await page.click('[data-testid=profile-toggle]');
  await page.waitForSelector('[data-testid=profile-panel]', { timeout: 5000 });
  await page.waitForFunction(() => !!document.querySelector('[data-testid=medals-list]'), null, { timeout: 5000 }).catch(() => {});
  ok('profile panel shows stats/medals/history sections', (await page.locator('[data-testid=profile-panel] .profile-stats').count()) === 1 && (await page.locator('[data-testid=medals-list]').count()) === 1);
  await page.click('[data-testid=profile-toggle]');
}

// ---- Stage 12: deep treaties, espionage/intel, nuclear late game ----
{
  const s12 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  ok('nuclear/war-damage/intel fields on wire', s12.countries.every((c) => typeof c.nukes === 'number') && s12.provinces.every((p) => typeof p.demilitarized === 'boolean' && typeof p.devastated === 'boolean') && Array.isArray(s12.intel_reports));
  const usa12 = meta.countries.findIndex((c) => c.id === 'USA');
  const ws12 = await page.evaluate(async ({ token, usa }) => {
    return await new Promise((resolve) => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?token=${token}`);
      let started = false; const acks = [];
      const finish = (reason) => { try { ws.close(); } catch {} resolve({ reason, acks }); };
      const timer = setTimeout(() => finish('timeout'), 10000);
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'hello' && !started) {
          started = true;
          ws.send(JSON.stringify({ type: 'order', order: { type: 'spy', target_country: usa, mission: 'recon' } }));
        } else if (msg.type === 'ack') {
          acks.push({ ok: msg.ok, error: msg.error || null, result: msg.result || null });
          clearTimeout(timer); setTimeout(() => finish('done'), 150);
        }
      };
      ws.onerror = () => finish('ws_error');
    });
  }, { token: gA.data.token, usa: usa12 });
  ok('WS spy recon accepted', ws12.acks.length === 1 && ws12.acks[0].ok && ws12.acks[0].result === 'spy:recon', JSON.stringify(ws12).slice(0, 180));
  const after12 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  const iran12 = meta.countries.findIndex((c) => c.id === 'IRN');
  ok('intel report appears for owner only', after12.intel_reports.some((r) => r.owner === iran12 && r.target === usa12 && r.mission === 'recon'));
  const other12 = (await api('/api/world/snapshot', { token: gB.data.token })).data.view;
  ok('other player cannot read intel reports', other12.intel_reports.every((r) => r.owner !== iran12));
  const prof12 = await api('/api/world/profile', { token: gA.data.token });
  ok('profile API includes intel reports + nukes', prof12.status === 200 && Array.isArray(prof12.data.intel_reports) && prof12.data.intel_reports.length >= 1 && typeof prof12.data.nukes === 'number');
  await page.click('[data-testid=profile-toggle]');
  await page.waitForSelector('[data-testid=intel-list]', { timeout: 5000 });
  ok('profile panel shows intel reports', (await page.locator('[data-testid=intel-list]').count()) === 1);
  await page.click('[data-testid=profile-toggle]');
  await page.click('[data-testid=tech-toggle]');
  await page.waitForSelector('[data-testid=tech-panel]', { timeout: 4000 });
  ok('tech panel exposes nuclear controls', (await page.locator('[data-testid=nuclear-develop]').count()) === 1 && (await page.locator('[data-testid=nuclear-launch]').count()) === 1);
  await page.click('[data-testid=tech-toggle]');
}

// ---- Stage 13: climate, deep market/war economy, generals + veterancy ----
{
  const s13 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  const iran13 = meta.countries.findIndex((c) => c.id === 'IRN');
  ok('market prices + war economy + veterancy fields on wire', typeof s13.food_price === 'number' && typeof s13.goods_price === 'number' && typeof s13.countries[iran13].war_economy === 'boolean' && s13.units.every((u) => typeof u.xp === 'number' && typeof u.general === 'string'));
  const army13 = s13.armies.find((a) => a.owner === iran13);
  const ws13 = await page.evaluate(async ({ token, armyId }) => {
    return await new Promise((resolve) => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?token=${token}`);
      const orders = [
        { type: 'set_war_economy', enabled: true },
        { type: 'assign_general', army_id: armyId, name: 'Gen E2E' },
        { type: 'assign_general', army_id: armyId, name: '' },
      ];
      let started = false, idx = 0; const acks = [];
      const finish = (reason) => { try { ws.close(); } catch {} resolve({ reason, acks }); };
      const timer = setTimeout(() => finish('timeout'), 10000);
      const sendNext = () => { if (idx < orders.length) ws.send(JSON.stringify({ type: 'order', order: orders[idx++] })); else { clearTimeout(timer); setTimeout(() => finish('done'), 150); } };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'hello' && !started) { started = true; sendNext(); }
        else if (msg.type === 'ack') { acks.push({ ok: msg.ok, error: msg.error || null, result: msg.result || null }); sendNext(); }
      };
      ws.onerror = () => finish('ws_error');
    });
  }, { token: gA.data.token, armyId: army13.id });
  ok('WS war economy toggles', ws13.acks.length === 3 && ws13.acks[0].ok);
  ok('WS assigns general and rejects bad name', ws13.acks.length === 3 && ws13.acks[1].ok && ws13.acks[2].ok === false && ws13.acks[2].error === 'invalid_general');
  const after13 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  ok('war economy state on country', after13.countries[iran13].war_economy === true);
  ok('general on army/units', after13.armies.some((a) => a.owner === iran13 && a.general === 'Gen E2E') && after13.units.some((u) => u.owner === iran13 && u.general === 'Gen E2E'));
  await page.click('[data-testid=tech-toggle]');
  await page.waitForSelector('[data-testid=tech-panel]', { timeout: 4000 });
  ok('tech panel shows market prices + war economy button', (await page.locator('[data-testid=tech-panel] .market-row').count()) === 1 && (await page.locator('[data-testid=war-economy-btn]').count()) === 1);
  await page.click('[data-testid=tech-toggle]');
  await page.click('[data-testid=plans-toggle]');
  await page.waitForSelector('[data-testid=plans-panel]', { timeout: 4000 });
  ok('plans panel has assign general control', (await page.locator('[data-testid=assign-general]').count()) === 1);
  await page.click('[data-testid=plans-toggle]');
}

// ---- Stage 14: special forces/covert ops, amphibious, deep air war ----
{
  const s14 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  const iran14 = meta.countries.findIndex((c) => c.id === 'IRN');
  const sf14 = s14.units.find((u) => u.owner === iran14 && u.kind === 'special');
  ok('special forces unit on wire', !!sf14);
  const iraq14 = meta.countries.findIndex((c) => c.id === 'IRQ');
  const target14 = s14.provinces.findIndex((p, i) => p.controller === iraq14 && i < 4596);
  const ws14 = await page.evaluate(async ({ token, uid, target }) => {
    return await new Promise((resolve) => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?token=${token}`);
      const orders = [
        { type: 'covert_op', unit_id: uid, target, mission: 'recon' },
        { type: 'covert_op', unit_id: uid, target, mission: 'sabotage' },
        { type: 'covert_op', unit_id: uid, target, mission: 'nope' },
      ];
      let started = false, idx = 0; const acks = [];
      const finish = (reason) => { try { ws.close(); } catch {} resolve({ reason, acks }); };
      const timer = setTimeout(() => finish('timeout'), 12000);
      const sendNext = () => { if (idx < orders.length) ws.send(JSON.stringify({ type: 'order', order: orders[idx++] })); else { clearTimeout(timer); setTimeout(() => finish('done'), 150); } };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'hello' && !started) { started = true; sendNext(); }
        else if (msg.type === 'ack') { acks.push({ ok: msg.ok, error: msg.error || null, result: msg.result || null }); sendNext(); }
      };
      ws.onerror = () => finish('ws_error');
    });
  }, { token: gA.data.token, uid: sf14.id, target: target14 });
  ok('WS covert ops accepted and bad mission rejected', ws14.acks.length === 3 && ws14.acks[0].ok && ws14.acks[1].ok && ws14.acks[2].ok === false, JSON.stringify(ws14).slice(0, 220));
  const after14 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  ok('special intel reports + sabotage strike recorded', after14.intel_reports.some((r) => r.mission === 'special_recon') && after14.intel_reports.some((r) => r.mission === 'special_sabotage') && after14.strikes.some((s) => s.kind === 'sabotage'));
  // Deep air war: SEAD + strategic mission orders accepted against a reachable at-war province.
  const graph14 = await (await fetch(BASE + '/world/graph.json')).json();
  const air14 = after14.units.find((u) => u.owner === iran14 && u.kind === 'air');
  const airAdj14 = new Map();
  for (const e of graph14.air) { const a = e[0], b = e[1]; if (!airAdj14.has(a)) airAdj14.set(a, []); if (!airAdj14.has(b)) airAdj14.set(b, []); airAdj14.get(a).push(b); airAdj14.get(b).push(a); }
  const reach14 = new Set([air14.location]); const q14 = [air14.location];
  while (q14.length) { const u = q14.shift(); for (const v of airAdj14.get(u) || []) if (!reach14.has(v)) { reach14.add(v); q14.push(v); } }
  let airTarget14 = -1;
  for (let i = 0; i < after14.provinces.length; i++) {
    const ctrl = after14.provinces[i].controller;
    if (ctrl !== iran14 && reach14.has(i) && after14.wars.some(([a, b]) => (a === iran14 && b === ctrl) || (b === iran14 && a === ctrl))) { airTarget14 = i; break; }
  }
  if (airTarget14 >= 0) {
    const wsAir14 = await page.evaluate(async ({ token, uid, target }) => {
      return await new Promise((resolve) => {
        const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?token=${token}`);
        const orders = [
          { type: 'air_mission', unit_id: uid, target, kind: 'sead' },
          { type: 'air_mission', unit_id: uid, target, kind: 'strategic' },
        ];
        let started = false, idx = 0; const acks = [];
        const finish = (reason) => { try { ws.close(); } catch {} resolve({ reason, acks }); };
        const timer = setTimeout(() => finish('timeout'), 10000);
        const sendNext = () => { if (idx < orders.length) ws.send(JSON.stringify({ type: 'order', order: orders[idx++] })); else { clearTimeout(timer); setTimeout(() => finish('done'), 150); } };
        ws.onmessage = (ev) => {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'hello' && !started) { started = true; sendNext(); }
          else if (msg.type === 'ack') { acks.push({ ok: msg.ok, error: msg.error || null }); sendNext(); }
        };
        ws.onerror = () => finish('ws_error');
      });
    }, { token: gA.data.token, uid: air14.id, target: airTarget14 });
    ok('WS accepts SEAD and strategic air missions', wsAir14.acks.length === 2 && wsAir14.acks.every((a) => a.ok), JSON.stringify(wsAir14).slice(0, 180));
  } else {
    ok('WS accepts SEAD and strategic air missions', false, 'no reachable at-war target');
  }
}

// ---- Stage 15: infrastructure, shipyards/naval production, AI diplomacy/betrayal ----
{
  const s15 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  const iran15 = meta.countries.findIndex((c) => c.id === 'IRN');
  ok('infrastructure fields on provinces + grudges on countries', s15.provinces.every((p) => typeof p.highway === 'number' && typeof p.railway === 'number' && typeof p.bridge === 'number' && typeof p.canal === 'number' && typeof p.shipyard === 'number') && Array.isArray(s15.countries[iran15].grudges));
  const coast15 = meta.provinces.findIndex((p, i) => p.c === iran15 && p.port > 0 && s15.provinces[i].controller === iran15);
  const prof15 = await api('/api/world/profile', { token: gA.data.token });
  ok('profile includes betrayal memory list', prof15.status === 200 && Array.isArray(prof15.data.grudges));
  const ws15 = await page.evaluate(async ({ token, coast }) => {
    return await new Promise((resolve) => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?token=${token}`);
      const orders = [
        { type: 'build', province: coast, building: 'shipyard' },
        { type: 'break_alliance', target_country: 0 },
      ];
      let started = false, idx = 0; const acks = [];
      const finish = (reason) => { try { ws.close(); } catch {} resolve({ reason, acks }); };
      const timer = setTimeout(() => finish('timeout'), 10000);
      const sendNext = () => { if (idx < orders.length) ws.send(JSON.stringify({ type: 'order', order: orders[idx++] })); else { clearTimeout(timer); setTimeout(() => finish('done'), 150); } };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'hello' && !started) { started = true; sendNext(); }
        else if (msg.type === 'ack') { acks.push({ ok: msg.ok, error: msg.error || null, result: msg.result || null }); sendNext(); }
      };
      ws.onerror = () => finish('ws_error');
    });
  }, { token: gA.data.token, coast: coast15 });
  ok('WS queues shipyard build', ws15.acks.length === 2 && ws15.acks[0].ok && ws15.acks[0].result === 'build:shipyard', JSON.stringify(ws15.acks[0]));
  ok('breaking a non-alliance rejected', ws15.acks.length === 2 && ws15.acks[1].ok === false, JSON.stringify(ws15.acks[1]));
  const after15 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  ok('shipyard build queued or completed', after15.queues.some((q) => q.kind === 'shipyard') || after15.provinces[coast15].shipyard >= 1);
}

// ---- Stage 16: spectator/replay, admin/moderation, fa/en locale completeness ----
{
  const rep = await api('/api/world/replay?verify=1');
  ok('order-log replay endpoint reproduces current state', rep.status === 200 && rep.data.matches_current === true && rep.data.orders_count >= 1 && rep.data.reproduced_hash === rep.data.current_hash, JSON.stringify({ matched: rep.data.matches_current, orders: rep.data.orders_count }).slice(0, 160));
  const spec = await api('/api/world/snapshot');
  ok('spectator snapshot hides stacks/resources/battles', spec.status === 200 && spec.data.view.spectator === true && spec.data.view.units.length === 0 && spec.data.view.resources === null && spec.data.view.battles.length === 0 && spec.data.view.contacts.length === 0);
  const adm0 = await api('/api/admin/overview');
  ok('admin audit requires token', adm0.status === 403);
  const adm1 = await api('/api/admin/overview', { headers: { 'x-admin-token': 'ci-admin-token' } });
  ok('admin overview returns audit data with token', adm1.status === 200 && typeof adm1.data.tick === 'number' && Array.isArray(adm1.data.order_log) && Array.isArray(adm1.data.multi_account_ips) && typeof adm1.data.anomaly_count === 'number');
  const mod1 = await api('/api/admin/moderate', { headers: { 'x-admin-token': 'ci-admin-token' }, body: { action: 'broadcast', text: 'Admin check' } });
  ok('admin broadcast moderation action', mod1.status === 200 && mod1.data.ok === true);
  const rep2 = (await api('/api/world/snapshot', { token: gA.data.token })).data.view;
  ok('admin broadcast shows in world events', rep2.events.some((e) => e.kind === 'admin_broadcast'));
  await page.click('[data-testid=replay-toggle]');
  await page.waitForSelector('[data-testid=replay-panel]', { timeout: 5000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=replay-list] .mini-row').length >= 1, null, { timeout: 6000 }).catch(() => {});
  ok('replay panel shows timeline/events', (await page.locator('[data-testid=replay-list] .mini-row').count()) >= 1);
  await page.click('[data-testid=replay-verify]');
  await page.waitForFunction(() => document.querySelector('[data-testid=replay-status]')?.classList.contains('ok'), null, { timeout: 8000 }).catch(() => {});
  ok('replay panel verify shows match', (await page.locator('[data-testid=replay-status]').count()) === 1 && (await page.locator('[data-testid=replay-status].ok').count()) === 1);
  await page.click('[data-testid=replay-toggle]');
}

// ---- Stage 17: accessibility, protocol fuzzing, security headers ----
{
  const h17 = await fetch(BASE + '/api/health');
  ok('security headers on responses', h17.headers.get('x-content-type-options') === 'nosniff' && h17.headers.get('x-frame-options') === 'DENY' && !!h17.headers.get('referrer-policy') && h17.headers.get('x-ironfront-world') === 'shared');
  const wsFuzz = await page.evaluate(async () => {
    return await new Promise((resolve) => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      let opened = false, pong = false, msgs = 0;
      const finish = () => { try { ws.close(); } catch {} resolve({ opened, pong, msgs }); };
      const timer = setTimeout(finish, 1800);
      ws.onopen = () => {
        opened = true;
        ws.send('not json');
        ws.send('[1,2,');
        ws.send(JSON.stringify({ type: 'unknown_type' }));
        ws.send(JSON.stringify({ type: 'order', order: { type: 'bogus', x: 1 } }));
        ws.send(JSON.stringify({ type: 'order', order: { type: 'move', unit_id: 'x', target: null } }));
        ws.send(JSON.stringify({ type: 'ping' }));
      };
      ws.onmessage = (ev) => {
        msgs++;
        try { const m = JSON.parse(ev.data); if (m.type === 'pong') pong = true; } catch { /* ignore */ }
        if (pong) { clearTimeout(timer); setTimeout(finish, 120); }
      };
      ws.onerror = () => finish();
    });
  });
  ok('protocol fuzz keeps server alive and answers ping', wsFuzz.opened && wsFuzz.pong && wsFuzz.msgs >= 1, JSON.stringify(wsFuzz));
  ok('server healthy after fuzz', (await api('/api/health')).status === 200);
  await page.click('.about-btn');
  await page.waitForSelector('[data-testid=colorblind-toggle]', { timeout: 3000 });
  await page.click('[data-testid=colorblind-toggle]');
  ok('color-blind palette toggles map', await page.evaluate(() => window.__ironfrontMap?.colorBlindMode === true && document.querySelector('.map-root')?.classList.contains('cb-mode')));
  await page.click('[data-testid=reduced-motion-toggle]');
  ok('reduced motion toggles map + UI', await page.evaluate(() => window.__ironfrontMap?.reducedMotion === true && document.querySelector('.map-root')?.classList.contains('reduce-motion')));
  await page.locator('.modal-close').click();
  const kb = await page.evaluate(async () => {
    const m = window.__ironfrontMap;
    m.flyTo(10, 20, 5, 0);
    await new Promise((r) => setTimeout(r, 60));
    return { lon: m.centerLon, ppd: m.ppd };
  });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('+');
  await page.waitForTimeout(80);
  const kb2 = await page.evaluate(() => ({ lon: window.__ironfrontMap.centerLon, ppd: window.__ironfrontMap.ppd }));
  ok('keyboard pan + zoom controls work', kb2.lon !== kb.lon && kb2.ppd > kb.ppd, JSON.stringify({ kb, kb2 }));
  // restore accessibility defaults for following runs
  await page.click('.about-btn');
  await page.waitForSelector('[data-testid=colorblind-toggle]', { timeout: 3000 });
  await page.click('[data-testid=colorblind-toggle]');
  await page.click('[data-testid=reduced-motion-toggle]');
  await page.locator('.modal-close').click();
}

// ---- Stage 18: data pipeline/provenance, deployment files, health, backup ----
{
  const h18 = await api('/api/health');
  ok('health reports db + players + shared world', h18.status === 200 && h18.data.status === 'ok' && h18.data.db === 'ok' && h18.data.world === 'shared' && typeof h18.data.players === 'number' && h18.data.tick > 0);
  const bakNo = await api('/api/admin/moderate', { body: { action: 'backup' } });
  ok('backup endpoint forbidden without admin token', bakNo.status === 403);
  const bak = await api('/api/admin/moderate', { headers: { 'x-admin-token': 'ci-admin-token' }, body: { action: 'backup' } });
  ok('admin backup creates SQLite snapshot + checksum', bak.status === 200 && bak.data.ok === true && bak.data.bytes > 0 && typeof bak.data.sha256 === 'string' && bak.data.sha256.length === 64 && fs.existsSync(bak.data.path), JSON.stringify({ status: bak.status, bytes: bak.data?.bytes, sha: bak.data?.sha256?.slice(0, 12) }));
  const root18 = pathResolveRoot();
  ok('deployment files present (service, env example, logrotate, healthcheck, backup)', ['deploy/ironfront.service', 'deploy/ironfront.env.example', 'deploy/logrotate-ironfront', 'scripts/healthcheck.sh', 'scripts/backup.sh'].every((f) => fs.existsSync(root18 + '/' + f)));
  ok('beta runbook + provenance docs present', fs.existsSync(root18 + '/docs/18-beta-runbook.md') && fs.existsSync(root18 + '/data/PROVENANCE.md') && fs.existsSync(root18 + '/data/BORDERS.md'));
}

// Tunnel supervisor contract: fixed named mode + quick fallback with dead-link withdrawal,
// verified publish, backoff and 429 handling.
const tun = fs.readFileSync(pathResolveRoot() + '/deploy/tunnel-supervisor.sh', 'utf8');
ok('tunnel supervisor supports named fixed URL', tun.includes('CLOUDFLARE_TUNNEL_TOKEN') && tun.includes('IRONFRONT_PUBLIC_URL') && tun.includes('cloudflared tunnel run'));
ok('tunnel supervisor detects dead link, withdraws it, verifies external health before publish', tun.includes('health_once') && tun.includes('withdraw_url') && tun.includes('verify_public') && tun.includes('/api/health') && tun.includes('rm -f "$URL_FILE"'));
ok('tunnel supervisor backs off on provisioning failure/429 and writes status + URL atomically', tun.includes('BACKOFF') && tun.includes('rate-limited') && tun.includes('status_write') && tun.includes('mv -f'));
ok('tunnel supervisor verifies public WebSocket upgrade before publishing (rejects HTTP-only tunnels)', tun.includes('ws_once') && tun.includes('/ws') && tun.includes('101') && tun.includes('pinggy') && tun.includes('localhostrun') && !tun.includes('PROVIDERS="${IRONFRONT_TUNNEL_PROVIDERS:-cloudflare,tunnelmole'));
ok('stage 1 screenshots and menu motion videos present', ['menu-hub-mobile-fa.png', 'menu-hub-desktop-en.png', 'menu-auth-mobile-en.png', 'map-country-desktop-fa.png', 'admin-dashboard-mobile-en.png', 'menu-motion-mobile-fa.webm', 'menu-motion-desktop-en.webm'].every((f) => fs.existsSync(pathResolveRoot() + '/screenshots/update-v2-stage1/' + f)));
ok('stage 1 progress ledger updated with numbers', fs.existsSync(pathResolveRoot() + '/docs/update-v2/PROGRESS-V2.md'));

// ---- Stage 19: v1.0.0 release packaging, checksums, version, unsigned honesty ----
{
  const root19 = pathResolveRoot();
  const reqFiles = ['release/VERSION', 'release/RELEASE-NOTES.md', 'release/UNSIGNED.md', 'release/SHA256SUMS', 'release/ironfront-server-v1.0.0-linux-x64', 'release/ironfront-client-v1.0.0.tar.gz', 'docs/19-beta-feedback.md'];
  ok('release artifacts + beta feedback present', reqFiles.every((f) => fs.existsSync(root19 + '/' + f)));
  ok('release version is 1.0.0', fs.readFileSync(root19 + '/release/VERSION', 'utf8').trim() === '1.0.0');
  const sums = fs.readFileSync(root19 + '/release/SHA256SUMS', 'utf8').trim().split('\n').filter(Boolean);
  const sumsOk = sums.length >= 4 && sums.every((line) => {
    const m = line.match(/^([0-9a-f]{64})  (.+)$/);
    if (!m) return false;
    const f = root19 + '/' + m[2];
    if (!fs.existsSync(f)) return false;
    return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') === m[1];
  });
  ok('SHA256SUMS verify release artifacts', sumsOk, `lines=${sums.length}`);
  const unsigned = fs.readFileSync(root19 + '/release/UNSIGNED.md', 'utf8');
  ok('unsigned honesty documented', /not code-signed/i.test(unsigned) && /sha256/i.test(unsigned));
  await page.click('.about-btn');
  await page.waitForSelector('.about-stats', { timeout: 3000 });
  const aboutText = await page.locator('.modal').innerText();
  ok('about modal is player-facing with no internal build/stage text', aboutText.length > 10 && !/stage|2\.0\.0|v2\.0|CI|agent|debug/i.test(aboutText), aboutText.slice(0, 80).replace(/\n/g, ' '));
  await page.locator('.modal-close').click();
}

ok('no page errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exit(1);
console.log('E2E_OK');
process.exit(0);
