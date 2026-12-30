// Stage 04 evidence: realtime frontline, drawn offensive arrows, fallback line and encirclement pocket,
// captured from real server state in fa/en desktop+mobile. Run against a fresh world DB.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = path.join(root, 'screenshots/stage-04');
fs.mkdirSync(outDir, { recursive: true });

async function api(p, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(BASE + p, { method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  let data = null; try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const meta = await (await fetch(BASE + '/world/meta.json')).json();
const graph = await (await fetch(BASE + '/world/graph.json')).json();
const iran = meta.countries.findIndex((c) => c.id === 'IRN');
const aze = meta.countries.findIndex((c) => c.id === 'AZE');
const tag = Math.random().toString(36).slice(2, 7);
const host = await api('/api/auth/guest', { body: { name: `Stage04_${tag}` } });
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

// 1. Declare war on Azerbaijan (has a real cut-off pocket on the border).
if (!(await snap()).wars.some(([a, b]) => (a === iran && b === aze) || (b === iran && a === aze))) {
  const r = await wsOrders(host.data.token, [{ type: 'declare_war', target_country: aze }]);
  if (!r.acks[0]?.ok) throw new Error('declare war failed: ' + JSON.stringify(r));
}
let v = await snap();
const front = v.frontlines.find((f) => (f.a === iran && f.b === aze) || (f.a === aze && f.b === iran)) || v.frontlines[0];
if (!front) throw new Error('no frontline after war declaration');
const ownFrontPids = front.pids.filter((pid) => v.provinces[pid].controller === iran);
const enemyFrontPids = front.pids.filter((pid) => v.provinces[pid].controller === aze);
if (!ownFrontPids.length || !enemyFrontPids.length) throw new Error('frontline missing both sides');
const startPid = ownFrontPids[0];
const startPid2 = ownFrontPids[ownFrontPids.length - 1] || startPid;
const targetPid = enemyFrontPids[0];
const fallbackPid = meta.countries[iran].capital !== null && meta.countries[iran].capital !== startPid
  ? (ownFrontPids.find((pid) => pid !== startPid) || meta.countries[iran].capital)
  : ownFrontPids[1 % ownFrontPids.length];
let pocket = v.pockets.find((p) => p.cid === aze) || v.pockets[0] || null;
let pocketPid = pocket ? pocket.pids[Math.floor(pocket.pids.length / 2)] : targetPid;
if (pocketPid === startPid) pocketPid = targetPid;
const prov = (pid) => meta.provinces[pid];
const ptsArrow = (from, to, bend = 0.14, sign = 1) => {
  const a = prov(from), b = prov(to);
  const mx = (a.lon + b.lon) / 2 + (b.lat - a.lat) * bend * sign;
  const my = (a.lat + b.lat) / 2 - (b.lon - a.lon) * bend * sign;
  return [[+a.lon.toFixed(4), +a.lat.toFixed(4)], [+mx.toFixed(4), +my.toFixed(4)], [+b.lon.toFixed(4), +b.lat.toFixed(4)]];
};
const army = v.armies.find((a) => a.owner === iran);
const baseOrders = [
  { type: 'set_stance', army_id: army.id, stance: 'push' },
  { type: 'assign_front', army_id: army.id, target_country: aze },
  { type: 'plan_create', kind: 'offensive', target_country: aze, army_id: army.id, targets: [targetPid], points: ptsArrow(startPid, targetPid, 0.12, 1) },
  { type: 'plan_create', kind: 'fallback', target_country: aze, army_id: army.id, targets: [fallbackPid], points: ptsArrow(startPid, fallbackPid, 0.10, -1) },
  { type: 'plan_create', kind: 'encircle', target_country: aze, army_id: army.id, targets: [pocketPid], points: ptsArrow(startPid, pocketPid, 0.24, 1) },
  { type: 'plan_create', kind: 'encircle', target_country: aze, army_id: army.id, targets: [pocketPid], points: ptsArrow(startPid2, pocketPid, 0.24, -1) },
];
const setup = await wsOrders(host.data.token, baseOrders);
if (!setup.ok || setup.acks.some((a) => !a.ok)) throw new Error('plan setup failed: ' + JSON.stringify(setup));
const planIds = setup.acks.filter((a) => String(a.result || '').startsWith('plan:')).map((a) => +String(a.result).split(':')[1]);
if (planIds.length < 4) throw new Error('missing plan ids: ' + JSON.stringify(setup.acks));
// Execute one offensive plan? Keep arrows in planning/executing mix: execute fallback live.
await wsOrders(host.data.token, [{ type: 'plan_control', plan_id: planIds[1], action: 'execute' }]);
// Let planning bonus fill the arrows for a few ticks, keeping pocket ring open.
for (let i = 0; i < 30; i++) {
  v = await snap();
  const off = v.plans.find((p) => p.id === planIds[0]);
  const pk = v.pockets.find((p) => p.cid === aze);
  if (off && off.planning >= 10 && pk) break;
  await sleep(350);
}
v = await snap();
const checks = {
  iran, aze,
  front: { a: front.a, b: front.b, pids: front.pids.length, edges: front.edges.length, pushing: front.pushing, gaps: front.gaps },
  plans: v.plans.map((p) => ({ id: p.id, kind: p.kind, state: p.state, planning: +p.planning.toFixed(1), progress: +p.progress.toFixed(1), targets: p.targets })),
  pocket: v.pockets.find((p) => p.cid === aze) || null,
  armies: v.armies.map((a) => ({ id: a.id, stance: a.stance, front: a.front_country })),
  noTurnState: !('turn' in v) && !('phase' in v),
  targetProv: { pid: targetPid, name: prov(targetPid).name, lon: prov(targetPid).lon, lat: prov(targetPid).lat },
  startProv: { pid: startPid, name: prov(startPid).name, lon: prov(startPid).lon, lat: prov(startPid).lat },
  pocketProv: { pid: pocketPid, name: prov(pocketPid).name, lon: prov(pocketPid).lon, lat: prov(pocketPid).lat },
};
if (!v.frontlines.length || !v.plans.length || !v.pockets.length) throw new Error('missing realtime features: ' + JSON.stringify(checks));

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
  return { page, ctx };
}
async function fly(page, lon, lat, ppd, shiftX = 0) {
  await page.evaluate(({ lon, lat, ppd }) => { const m = window.__ironfrontMap; m.flyTo(lon, lat, ppd, 0); }, { lon, lat, ppd });
  await page.waitForTimeout(220);
  if (shiftX) { await page.evaluate((dx) => window.__ironfrontMap.panBy(dx, 0), shiftX); await page.waitForTimeout(140); }
}
async function shoot(page, name) {
  const file = path.join(outDir, name);
  await page.screenshot({ path: file });
  console.log('shot', name, fs.statSync(file).size);
}
const P = (pid) => prov(pid);
const mid = (pidA, pidB) => ({ lon: (P(pidA).lon + P(pidB).lon) / 2, lat: (P(pidA).lat + P(pidB).lat) / 2 });
const scenes = [
  { name: 'frontline', ...mid(startPid, targetPid), ppdD: 18, ppdM: 12, panel: false },
  { name: 'arrows', ...mid(startPid, targetPid), ppdD: 19, ppdM: 13, panel: true },
  { name: 'fallback', ...mid(startPid, fallbackPid), ppdD: 18, ppdM: 12, panel: false },
  { name: 'encircle', lon: (P(pocketPid).lon + P(startPid).lon) / 2, lat: (P(pocketPid).lat + P(startPid).lat) / 2, ppdD: 16, ppdM: 11, panel: false },
];
for (const kind of ['desktop', 'mobile']) {
  for (const lang of ['fa', 'en']) {
    const { page, ctx } = await makePage(kind, lang);
    // Combined stage shot showing living front + arrows + fallback + pocket ring.
    await fly(page, (P(targetPid).lon + P(startPid).lon + P(pocketPid).lon) / 3, (P(targetPid).lat + P(startPid).lat + P(pocketPid).lat) / 3, kind === 'desktop' ? 13.5 : 8.8);
    await shoot(page, `${kind}-${lang}.png`);
    for (const sc of scenes) {
      if (sc.panel && kind === 'desktop') {
        if (!(await page.locator('[data-testid=plans-panel]').count())) await page.click('[data-testid=plans-toggle]');
        await page.waitForSelector('[data-testid=plans-panel]', { timeout: 4000 });
        await fly(page, sc.lon, sc.lat, sc.ppdD, 120);
      } else {
        if (await page.locator('[data-testid=plans-panel]').count()) await page.click('[data-testid=plans-toggle]');
        await fly(page, sc.lon, sc.lat, kind === 'desktop' ? sc.ppdD : sc.ppdM);
      }
      if (sc.name === 'encircle') {
        // pan slightly so the pocket ring sits clearly in view
        await page.evaluate(() => window.__ironfrontMap.panBy(-30, 25));
        await page.waitForTimeout(140);
      }
      await shoot(page, `${sc.name}-${kind}-${lang}.png`);
    }
    await ctx.close();
  }
}
checks.errors = errors;
await api('/api/world/snapshot', { token: host.data.token });
fs.writeFileSync(path.join(outDir, 'checks.json'), JSON.stringify(checks, null, 2));
await browser.close();
if (errors.length) { console.error('PAGE_ERRORS', errors.slice(0, 5)); process.exit(1); }
console.log('STAGE04_OK', JSON.stringify({ front: checks.front, plans: checks.plans, pocket: checks.pocket ? { cid: checks.pocket.cid, ring: checks.pocket.ring, pids: checks.pocket.pids.length } : null }));
process.exit(0);
