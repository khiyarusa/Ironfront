// Stage 07 evidence: oil market price, sanctions, world events on map,
// occupation governance (resistance/collaboration bars + govern buttons). Fresh DB required.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = path.join(root, 'screenshots/stage-07');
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
const graph = await (await fetch(BASE + '/world/graph.json')).json();
const iran = meta.countries.findIndex((c) => c.id === 'IRN');
const host = await api('/api/auth/guest', { body: { name: `Stage07_${Math.random().toString(36).slice(2, 7)}` } });
if ((await api('/api/world/pick', { token: host.data.token, body: { cid: iran } })).status !== 200) throw new Error('fresh DB required');
const browser = await chromium.launch({ headless: true });
const errors = [];
async function wsOrders(token, orders) {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 600 } });
  const p = await ctx.newPage();
  await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  const res = await p.evaluate(async ({ token, orders }) => {
    return await new Promise((resolve) => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?token=${token}`);
      let started = false, idx = 0; const acks = [];
      const finish = (v) => { try { ws.close(); } catch {} resolve(v); };
      const timer = setTimeout(() => finish({ ok: false, reason: 'timeout', acks }), 15000);
      const sendNext = () => { if (idx < orders.length) ws.send(JSON.stringify({ type: 'order', order: orders[idx++] })); else setTimeout(() => { clearTimeout(timer); finish({ ok: true, acks }); }, 180); };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'hello' && !started) { started = true; sendNext(); }
        else if (msg.type === 'ack') { acks.push({ ok: msg.ok, error: msg.error || null, result: msg.result || null }); sendNext(); }
      };
      ws.onerror = () => finish({ ok: false, reason: 'ws_error', acks });
    });
  }, { token, orders });
  await ctx.close();
  return res;
}
const snap = async () => (await api('/api/world/snapshot', { token: host.data.token })).data.view;
let v = await snap();
const adj = new Map();
for (const e of graph.road) {
  const a = e[0], b = e[1];
  if (!adj.has(a)) adj.set(a, []); if (!adj.has(b)) adj.set(b, []);
  adj.get(a).push(b); adj.get(b).push(a);
}
const occupied = new Set(v.units.filter((u) => u.owner !== iran).map((u) => u.location));
let target = -1, unit = -1;
for (const u of v.units.filter((u) => u.owner === iran && ['infantry', 'armor', 'artillery'].includes(u.kind)).sort((a, b) => a.id - b.id)) {
  for (const nb of adj.get(u.location) || []) {
    if (meta.provinces[nb] && meta.provinces[nb].c !== iran && !occupied.has(nb)) { target = nb; unit = u.id; break; }
  }
  if (target >= 0) break;
}
if (target < 0) throw new Error('no target');
const targetCountry = meta.provinces[target].c;
const targetProv = meta.provinces[target];
const setup = await wsOrders(host.data.token, [
  { type: 'declare_war', target_country: targetCountry },
  { type: 'attack', unit_id: unit, target },
]);
if (!setup.ok || setup.acks.some((a) => !a.ok)) throw new Error('setup failed: ' + JSON.stringify(setup));
let captured = false;
for (let i = 0; i < 70; i++) { v = await snap(); if (v.provinces[target].controller === iran) { captured = true; break; } await sleep(300); }
if (!captured) throw new Error('not captured');
// Occupation governance: collaborate lowers resistance, raises collaboration.
const resistBefore = v.provinces[target].resistance;
const gov = await wsOrders(host.data.token, [{ type: 'govern', province: target, policy: 'collaborate' }]);
if (!gov.ok || gov.acks.some((a) => !a.ok)) throw new Error('govern failed: ' + JSON.stringify(gov));
// Wait for a live world event with a map marker.
let event = null;
for (let i = 0; i < 120; i++) {
  v = await snap();
  event = (v.world_events || []).find((e) => e.pid !== null && e.pid !== undefined) || null;
  if (event) break;
  await sleep(250);
}
if (!event) throw new Error('no active world event with pid');
v = await snap();
const checks = {
  iran, target, targetName: targetProv.name,
  occupied: { owner: v.provinces[target].owner, controller: v.provinces[target].controller, resistance: v.provinces[target].resistance, collaboration: v.provinces[target].collaboration, resistBefore },
  oil_price: v.oil_price, world_tension: v.world_tension,
  worldEvent: event,
  closedStraits: v.straits.filter((s) => s.closed).map((s) => s.id),
  noTurnState: !('turn' in v) && !('phase' in v),
};
if (checks.occupied.collaboration < 20) throw new Error('collaboration did not rise');
if (!(v.oil_price >= 20 && v.oil_price <= 220)) throw new Error('oil price out of bounds');
if (!(event.pid !== null && event.pid !== undefined)) throw new Error('event missing pid');
const evProv = meta.provinces[event.pid];
const centerLon = (targetProv.lon + evProv.lon) / 2;
const centerLat = (targetProv.lat + evProv.lat) / 2;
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
  // Select occupied province to open the governance card, then frame it with the active world event marker.
  await page.evaluate(({ lon, lat }) => window.__ironfrontMap.flyTo(lon, lat, 24, 0), { lon: targetProv.lon, lat: targetProv.lat });
  await page.waitForTimeout(250);
  const box = await page.locator('canvas').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForSelector('[data-testid=province-card]', { timeout: 5000 });
  await page.evaluate(({ lon, lat, ppd }) => window.__ironfrontMap.flyTo(lon, lat, ppd, 0), { lon: centerLon, lat: centerLat, ppd: mobile ? 5.5 : 8.5 });
  await page.waitForTimeout(300);
  const seen = await page.evaluate(({ pid }) => {
    const map = window.__ironfrontMap; const vv = map.view;
    return { oil: vv.oil_price, events: vv.world_events.length, occupied: vv.provinces[pid].owner !== vv.provinces[pid].controller, collaboration: vv.provinces[pid].collaboration, governBtns: document.querySelectorAll('[data-testid=govern-collaborate]').length };
  }, { pid: target });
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
console.log('STAGE07_OK', JSON.stringify({ occupied: checks.occupied, oil: checks.oil_price, event: event.kind }));
process.exit(0);
