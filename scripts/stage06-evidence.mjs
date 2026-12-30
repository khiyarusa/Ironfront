// Stage 06 evidence: tech tree panel, deep building queue, war weariness/refugees HUD
// and occupation resistance markers on the map. Fresh DB required.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = path.join(root, 'screenshots/stage-06');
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
const tag = Math.random().toString(36).slice(2, 7);
const host = await api('/api/auth/guest', { body: { name: `Stage06_${tag}` } });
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
      const sendNext = () => { if (idx < orders.length) ws.send(JSON.stringify({ type: 'order', order: orders[idx++] })); else setTimeout(() => { clearTimeout(timer); finish({ ok: true, acks }); }, 200); };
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
// Pick an undefended enemy neighbour reachable by road from an Iranian ground unit.
const adj = new Map();
for (const e of graph.road) {
  const a = e[0], b = e[1];
  if (!adj.has(a)) adj.set(a, []); if (!adj.has(b)) adj.set(b, []);
  adj.get(a).push(b); adj.get(b).push(a);
}
const occupied = new Set(v.units.filter((u) => u.owner !== iran).map((u) => u.location));
let target = -1, unit = -1;
const ownGround = v.units.filter((u) => u.owner === iran && ['infantry', 'armor', 'artillery'].includes(u.kind)).sort((a, b) => a.id - b.id);
for (const u of ownGround) {
  for (const nb of adj.get(u.location) || []) {
    const p = meta.provinces[nb];
    if (!p || p.c === iran || occupied.has(nb)) continue;
    target = nb; unit = u.id; break;
  }
  if (target >= 0) break;
}
if (target < 0) throw new Error('no undefended neighbour target');
const targetCountry = meta.provinces[target].c;
const targetProv = meta.provinces[target];
const ownPort = meta.provinces.find((p, i) => p.c === iran && p.port > 0 && v.provinces[i].controller === iran);
const setup = await wsOrders(host.data.token, [
  { type: 'declare_war', target_country: targetCountry },
  { type: 'attack', unit_id: unit, target },
  { type: 'research', branch: 'industry' },
  ...(ownPort ? [{ type: 'build', province: v.provinces.findIndex((p, i) => meta.provinces[i] === ownPort), building: 'refinery' }] : []),
]);
if (!setup.ok || setup.acks.some((a) => !a.ok)) throw new Error('stage06 setup failed: ' + JSON.stringify(setup));
let captured = false;
for (let i = 0; i < 70; i++) {
  v = await snap();
  if (v.provinces[target].controller === iran) { captured = true; break; }
  await sleep(350);
}
if (!captured) throw new Error('province not captured in time');
// Let resistance build and research finish.
for (let i = 0; i < 40; i++) {
  v = await snap();
  if (v.countries[iran].tech_industry >= 1 && v.provinces[target].resistance >= 25) break;
  await sleep(350);
}
v = await snap();
const checks = {
  iran,
  target, targetName: targetProv.name,
  occupied: { owner: v.provinces[target].owner, controller: v.provinces[target].controller, resistance: v.provinces[target].resistance },
  country: { tech_industry: v.countries[iran].tech_industry, tech_arms: v.countries[iran].tech_arms, tech_logistics: v.countries[iran].tech_logistics, war_weariness: v.countries[iran].war_weariness, refugees: v.countries[iran].refugees },
  queues: v.queues.map((q) => ({ kind: q.kind, ticks_left: q.ticks_left })),
  noTurnState: !('turn' in v) && !('phase' in v),
};
if (checks.occupied.controller !== iran || checks.occupied.owner === iran) throw new Error('occupation state wrong');
if (checks.occupied.resistance < 25) throw new Error('resistance did not grow: ' + JSON.stringify(checks));
if (checks.country.tech_industry < 1) throw new Error('research did not finish: ' + JSON.stringify(checks));
if (checks.country.war_weariness <= 0) throw new Error('war weariness should grow');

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
  if (!mobile) {
    await page.click('[data-testid=tech-toggle]');
    await page.waitForSelector('[data-testid=tech-panel]', { timeout: 4000 });
  }
  const ppd = mobile ? 11 : 16;
  await page.evaluate(({ lon, lat, ppd }) => window.__ironfrontMap.flyTo(lon, lat, ppd, 0), { lon: targetProv.lon, lat: targetProv.lat, ppd });
  await page.waitForTimeout(300);
  if (!mobile) await page.evaluate(() => window.__ironfrontMap.panBy(130, 0));
  await page.waitForTimeout(200);
  const seen = await page.evaluate(({ target }) => {
    const vv = window.__ironfrontMap.view;
    const ps = vv.provinces[target];
    return { loaded: true, resistance: ps.resistance, occupied: ps.owner !== ps.controller, weariness: vv.countries[vv.your_country]?.war_weariness, tech: vv.countries[vv.your_country]?.tech_industry };
  }, { target });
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
console.log('STAGE06_OK', JSON.stringify(checks.country));
process.exit(0);
