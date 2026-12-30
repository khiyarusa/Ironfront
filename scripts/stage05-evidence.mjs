// Stage 05 evidence: navy/strait blockade, air mission corridors + range rings,
// missile strike + air-defense coverage on the shared world. Fresh DB required.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = path.join(root, 'screenshots/stage-05');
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
const iraq = meta.countries.findIndex((c) => c.id === 'IRQ');
const tag = Math.random().toString(36).slice(2, 7);
const host = await api('/api/auth/guest', { body: { name: `Stage05_${tag}` } });
const pick = await api('/api/world/pick', { token: host.data.token, body: { cid: iran } });
if (pick.status !== 200) throw new Error('fresh DB required; Iran pick failed: ' + JSON.stringify(pick));

const browser = await chromium.launch({ headless: true });
const errors = [];
async function wsOrders(token, orders) {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 600 } });
  const p = await ctx.newPage();
  await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  const res = await p.evaluate(async ({ token, orders }) => {
    return await new Promise((resolve) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws?token=${token}`);
      let started = false; let idx = 0; const acks = [];
      const finish = (v) => { try { ws.close(); } catch {} resolve(v); };
      const timer = setTimeout(() => finish({ ok: false, reason: 'timeout', acks }), 15000);
      const sendNext = () => { if (idx < orders.length) ws.send(JSON.stringify({ type: 'order', order: orders[idx++] })); else setTimeout(() => { clearTimeout(timer); finish({ ok: true, acks }); }, 250); };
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
const navy = v.units.find((u) => u.owner === iran && u.kind === 'navy');
const air = v.units.find((u) => u.owner === iran && u.kind === 'air');
const missile = v.units.find((u) => u.owner === iran && u.kind === 'missile');
if (!navy || !air || !missile) throw new Error('expected Iranian navy/air/missile starting units');
// Pick a reachable Iraqi target through the air corridor graph.
const airAdj = new Map();
for (const e of graph.air) {
  const a = e[0], b = e[1];
  if (!airAdj.has(a)) airAdj.set(a, []);
  if (!airAdj.has(b)) airAdj.set(b, []);
  airAdj.get(a).push(b); airAdj.get(b).push(a);
}
const reach = new Set([air.location]); const q = [air.location];
while (q.length) { const u = q.shift(); for (const nn of airAdj.get(u) || []) if (!reach.has(nn)) { reach.add(nn); q.push(nn); } }
const capIraq = meta.countries[iraq].capital;
let target = (capIraq !== null && reach.has(capIraq) && v.provinces[capIraq].controller === iraq) ? capIraq : -1;
if (target < 0) {
  for (let i = 0; i < v.provinces.length; i++) {
    if (v.provinces[i].controller === iraq && reach.has(i)) { target = i; break; }
  }
}
if (target < 0) throw new Error('no reachable Iraqi air target');
const setup = await wsOrders(host.data.token, [
  { type: 'declare_war', target_country: iraq },
  { type: 'naval_mission', unit_id: navy.id, target: navy.location, kind: 'blockade' },
  { type: 'air_mission', unit_id: air.id, target, kind: 'bombing' },
]);
if (!setup.ok || setup.acks.some((a) => !a.ok)) throw new Error('stage05 setup failed: ' + JSON.stringify(setup));
// Wait for the air wing to fly its corridor and strike the target.
for (let i = 0; i < 50; i++) {
  v = await snap();
  if (v.strikes.some((s) => s.kind === 'air')) break;
  await sleep(300);
}
// Launch the missile just before screenshots so the strike FX is fresh.
const launch = await wsOrders(host.data.token, [{ type: 'launch_missile', unit_id: missile.id, target }]);
if (!launch.ok || launch.acks.some((a) => !a.ok)) throw new Error('missile launch failed: ' + JSON.stringify(launch));
await sleep(120);
v = await snap();
const blockedStrait = v.straits.find((s) => s.blocked_by !== null) || null;
const checks = {
  iran, iraq, target,
  targetName: meta.provinces[target].name,
  navy: { id: navy.id, location: navy.location, mission: v.units.find((u) => u.id === navy.id)?.mission },
  air: { id: air.id, location: air.location, mission: v.units.find((u) => u.id === air.id)?.mission, at: v.units.find((u) => u.id === air.id)?.location },
  missile: { id: missile.id, supply: v.units.find((u) => u.id === missile.id)?.supply },
  strikes: v.strikes.map((s) => ({ kind: s.kind, pid: s.pid, damage: s.damage, intercepted: s.intercepted, tick: s.tick })),
  blockedStrait,
  straitsCount: v.straits.length,
  airdefenseProvinces: v.provinces.filter((p) => p.airdefense > 0).length,
  airbaseProvinces: v.provinces.filter((p) => p.airbase > 0).length,
  noTurnState: !('turn' in v) && !('phase' in v),
};
if (!checks.blockedStrait) throw new Error('strait blockade not active: ' + JSON.stringify(checks));
if (!v.strikes.some((s) => s.kind === 'air') || !v.strikes.some((s) => s.kind === 'missile')) throw new Error('strikes missing: ' + JSON.stringify(checks));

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
  // Wide view shows Persian Gulf blockade + air/missile strikes + AA/airbase rings together.
  await page.evaluate(({ lon, lat, ppd }) => window.__ironfrontMap.flyTo(lon, lat, ppd, 0), { lon: 51.5, lat: 31.5, ppd: kind === 'desktop' ? 13.5 : 8.2 });
  await page.waitForTimeout(300);
  const seen = await page.evaluate(() => {
    const map = window.__ironfrontMap;
    const vv = map.view;
    return {
      straits: (vv?.straits || []).filter((s) => s.blocked_by !== null).length,
      strikes: (vv?.strikes || []).length,
      navy: (vv?.units || []).filter((u) => u.kind === 'navy' && u.mission).length,
      air: (vv?.units || []).filter((u) => u.kind === 'air').length,
      missile: (vv?.units || []).filter((u) => u.kind === 'missile').length,
      aa: vv?.provinces?.filter((p) => p.airdefense > 0).length || 0,
    };
  });
  const file = path.join(outDir, `${kind}-${lang}.png`);
  await page.screenshot({ path: file });
  console.log('shot', `${kind}-${lang}.png`, fs.statSync(file).size, JSON.stringify(seen));
  await ctx.close();
}
for (const kind of ['desktop', 'mobile']) {
  for (const lang of ['fa', 'en']) await makePage(kind, lang);
}
checks.errors = errors;
fs.writeFileSync(path.join(outDir, 'checks.json'), JSON.stringify(checks, null, 2));
await browser.close();
if (errors.length) { console.error('PAGE_ERRORS', errors.slice(0, 5)); process.exit(1); }
console.log('STAGE05_OK', JSON.stringify({ blockedStrait: checks.blockedStrait, strikes: checks.strikes, aa: checks.airdefenseProvinces }));
process.exit(0);
