// Stage 14 evidence: special forces/covert ops, amphibious landing route, SEAD/strategic air strikes.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = path.join(root, 'screenshots/stage-14');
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
const baghdad = meta.countries[iraq].capital;
const bagProv = meta.provinces[baghdad];
const tag = Math.random().toString(36).slice(2, 7);
const host = await api('/api/auth/guest', { body: { name: `Stage14_${tag}` } });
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
      const timer = setTimeout(() => finish({ ok: false, reason: 'timeout', acks }), 12000);
      const sendNext = () => { if (idx < orders.length) ws.send(JSON.stringify({ type: 'order', order: orders[idx++] })); else setTimeout(() => { clearTimeout(timer); finish({ ok: true, acks }); }, 150); };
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
const sf = v.units.find((u) => u.owner === iran && u.kind === 'special');
const air = v.units.find((u) => u.owner === iran && u.kind === 'air');
const ground = v.units.filter((u) => u.owner === iran && ['infantry', 'armor', 'artillery'].includes(u.kind)).sort((a, b) => a.id - b.id)[0];
// Coastal Iranian port closest to this ground unit.
const ownCoasts = [];
for (let i = 0; i < v.provinces.length; i++) {
  if (v.provinces[i].controller === iran) {
    const pz = (graph.portZones || []).filter(([pid]) => pid === i).map(([, z]) => z);
    if (pz.length) ownCoasts.push({ pid: i, zones: pz });
  }
}
ownCoasts.sort((a, b) => Math.hypot(meta.provinces[a.pid].lon - meta.provinces[ground.location].lon, meta.provinces[a.pid].lat - meta.provinces[ground.location].lat) - Math.hypot(meta.provinces[b.pid].lon - meta.provinces[ground.location].lon, meta.provinces[b.pid].lat - meta.provinces[ground.location].lat));
const coast = ownCoasts[0];
// Sea reachability BFS from this port's zones to pick a far enemy coast.
const seaAdj = new Map();
for (const e of (graph.seaEdges || [])) {
  const a = e[0] | 0, b = e[1] | 0;
  if (!seaAdj.has(a)) seaAdj.set(a, []); if (!seaAdj.has(b)) seaAdj.set(b, []);
  seaAdj.get(a).push(b); seaAdj.get(b).push(a);
}
const seenZ = new Set(coast.zones); const qz = [...coast.zones];
while (qz.length) { const z = qz.shift(); for (const nz of seaAdj.get(z) || []) if (!seenZ.has(nz)) { seenZ.add(nz); qz.push(nz); } }
const portZonesByProv = new Map();
for (const [pid, z] of (graph.portZones || [])) { if (!portZonesByProv.has(pid)) portZonesByProv.set(pid, []); portZonesByProv.get(pid).push(z); }
const fromP = meta.provinces[coast.pid];
let farTarget = -1, farCountry = -1, farDist = 0;
for (const [pid, zs] of portZonesByProv) {
  const pp = meta.provinces[pid];
  if (!pp || pp.c === iran || v.provinces[pid].controller !== pp.c) continue;
  if (!zs.some((z) => seenZ.has(z))) continue;
  const d = Math.hypot((pp.lon - fromP.lon) * 90, (pp.lat - fromP.lat) * 111);
  if (d > 1800 && d > farDist) { farDist = d; farTarget = pid; farCountry = pp.c; }
}
if (farTarget < 0) throw new Error('no far enemy coast');
// 1) Declare war on Iraq + move ground unit to coast.
const premove = await wsOrders(host.data.token, [
  { type: 'declare_war', target_country: iraq },
  { type: 'move', unit_id: ground.id, target: coast.pid },
]);
if (!premove.ok || premove.acks.some((a) => !a.ok)) throw new Error('premove failed: ' + JSON.stringify(premove));
let arrived = false;
for (let i = 0; i < 80; i++) { v = await snap(); const g = v.units.find((u) => u.id === ground.id); if (g && g.location === coast.pid) { arrived = true; break; } await sleep(300); }
if (!arrived) throw new Error('ground unit did not reach coast');
// 2) Covert sabotage + strategic air strike + amphibious landing just before screenshots.
const move2 = await wsOrders(host.data.token, [
  { type: 'covert_op', unit_id: sf.id, target: baghdad, mission: 'sabotage' },
  { type: 'air_mission', unit_id: air.id, target: baghdad, kind: 'strategic' },
  { type: 'declare_war', target_country: farCountry },
  { type: 'amphibious_assault', unit_id: ground.id, target: farTarget },
]);
if (!move2.ok || move2.acks.some((a) => !a.ok)) throw new Error('ops failed: ' + JSON.stringify(move2));
for (let i = 0; i < 40; i++) {
  v = await snap();
  if (v.strikes.some((s) => s.kind === 'sabotage') && v.strikes.some((s) => s.kind === 'strategic')) break;
  await sleep(300);
}
v = await snap();
const amph = v.units.find((u) => u.id === ground.id);
const checks = {
  iran, iraq, baghdad, coast: coast.pid, farTarget, farCountry, farDist: Math.round(farDist),
  special: v.units.find((u) => u.id === sf.id) ? { xp: v.units.find((u) => u.id === sf.id).xp, kind: 'special' } : null,
  air: v.units.find((u) => u.id === air.id) ? { kind: 'air', mission: v.units.find((u) => u.id === air.id).mission } : null,
  amphibious: amph ? { mission: amph.mission, state: amph.state, routeLen: (amph.route || []).length, target: amph.target } : null,
  strikes: v.strikes.map((s) => ({ kind: s.kind, pid: s.pid })),
  intel: v.intel_reports.map((r) => ({ mission: r.mission })),
  noTurnState: !('turn' in v) && !('phase' in v),
};
if (!checks.amphibious || checks.amphibious.mission !== 'amphibious') throw new Error('amphibious not active: ' + JSON.stringify(checks));
if (!v.strikes.some((s) => s.kind === 'strategic')) throw new Error('strategic strike missing: ' + JSON.stringify(checks));
if (!v.strikes.some((s) => s.kind === 'sabotage')) throw new Error('covert sabotage missing');
async function makePage(kind, lang) {
  const mobile = kind === 'mobile';
  const ctx = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  await ctx.addInitScript(({ tok }) => { localStorage.setItem('ironfront_token_v2', tok); localStorage.setItem('ironfront_tutorial_done', '1'); }, { tok: host.data.token });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('.loading-overlay', { state: 'detached', timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
  await page.waitForFunction(({ cid }) => window.__ironfrontMap?.view?.your_country === cid, { cid: iran }, { timeout: 12000 });
  if (lang === 'en') { await page.click('[data-testid=lang-toggle]'); await page.waitForTimeout(250); }
  const tProv = meta.provinces[farTarget];
  const cLon = (fromP.lon + tProv.lon + bagProv.lon) / 3;
  const cLat = (fromP.lat + tProv.lat + bagProv.lat) / 3;
  await page.evaluate(({ lon, lat, ppd }) => window.__ironfrontMap.flyTo(lon, lat, ppd, 0), { lon: cLon, lat: cLat, ppd: mobile ? 6.2 : 9.5 });
  await page.waitForTimeout(250);
  if (!mobile) {
    await page.click('[data-testid=profile-toggle]');
    await page.waitForSelector('[data-testid=intel-list]', { timeout: 5000 });
    await page.waitForTimeout(150);
  }
  const seen = await page.evaluate(() => {
    const vv = window.__ironfrontMap.view;
    return {
      specialUnits: vv.units.filter((u) => u.kind === 'special').length,
      amphibious: vv.units.filter((u) => u.mission === 'amphibious').length,
      specialIntel: vv.intel_reports.filter((r) => String(r.mission).startsWith('special_')).length,
      strikes: vv.strikes.length,
    };
  });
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
console.log('STAGE14_OK', JSON.stringify({ amphibious: checks.amphibious, strikes: checks.strikes, intel: checks.intel }));
process.exit(0);
