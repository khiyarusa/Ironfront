// Stage 09 evidence: scheduled/offline orders on map + diplomacy list, audit summary. Fresh DB required.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = path.join(root, 'screenshots/stage-09');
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
const host = await api('/api/auth/guest', { body: { name: `Stage09_${tag}` } });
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
const unit = v.units.filter((u) => u.owner === iran && ['infantry', 'armor', 'artillery'].includes(u.kind)).sort((a, b) => a.id - b.id)[0];
// Choose two own provinces reachable by road from this unit.
const ownProvs = [];
for (let i = 0; i < v.provinces.length && ownProvs.length < 2; i++) {
  if (v.provinces[i].controller === iran && i !== unit.location) {
    // keep near the unit (within ~12 degrees) for a tight screenshot
    const p = meta.provinces[i];
    if (Math.abs(p.lon - meta.provinces[unit.location].lon) < 12 && Math.abs(p.lat - meta.provinces[unit.location].lat) < 8) ownProvs.push(i);
  }
}
if (ownProvs.length < 2) throw new Error('not enough own provinces');
const orders = [];
for (const [i, pid] of ownProvs.entries()) {
  orders.push({ type: 'schedule', delay_ticks: 55 + i * 10, order: { type: 'move', unit_id: unit.id, target: pid } });
}
const res = await wsOrders(host.data.token, orders);
if (!res.ok || res.acks.some((a) => !a.ok)) throw new Error('schedule failed: ' + JSON.stringify(res));
// Also send a burst of invalid orders to exercise audit anomaly trail.
await wsOrders(host.data.token, Array.from({ length: 6 }, () => ({ type: 'move', unit_id: 999999, target: 999999 })));
v = await snap();
const audit = (await api('/api/world/audit')).data;
const checks = {
  iran, unit: unit.id, targets: ownProvs,
  pending: v.pending_orders.map((p) => ({ id: p.id, target: p.order?.target, execute_tick: p.execute_tick })),
  audit: { anomaly_count: audit.anomaly_count, anomalies: audit.anomalies.slice(-5), multi_account_ip_count: audit.multi_account_ip_count, pending_orders: audit.pending_orders },
  noTurnState: !('turn' in v) && !('phase' in v),
};
if (checks.pending.length < 2) throw new Error('pending orders missing');
const midLon = (meta.provinces[ownProvs[0]].lon + meta.provinces[ownProvs[1]].lon) / 2;
const midLat = (meta.provinces[ownProvs[0]].lat + meta.provinces[ownProvs[1]].lat) / 2;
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
  await page.evaluate(({ lon, lat, ppd }) => window.__ironfrontMap.flyTo(lon, lat, ppd, 0), { lon: midLon, lat: midLat, ppd: mobile ? 9 : 13 });
  await page.waitForTimeout(250);
  if (!mobile) {
    await page.click('[data-testid=diplomacy-toggle]');
    await page.waitForSelector('[data-testid=pending-orders]', { timeout: 5000 });
  }
  await page.waitForTimeout(200);
  const seen = await page.evaluate(() => {
    const vv = window.__ironfrontMap.view;
    return { pending: vv.pending_orders?.length || 0, diplo: !!document.querySelector('[data-testid=diplomacy-panel]'), pendingUi: document.querySelectorAll('[data-testid=pending-orders] .mini-row').length };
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
fs.writeFileSync(path.join(outDir, 'audit.json'), JSON.stringify(audit, null, 2));
await browser.close();
if (errors.length) { console.error('PAGE_ERRORS', errors.slice(0, 4)); process.exit(1); }
console.log('STAGE09_OK', JSON.stringify({ pending: checks.pending, anomalies: checks.audit.anomaly_count }));
process.exit(0);
