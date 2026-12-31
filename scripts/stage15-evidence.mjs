// Stage 15 evidence: highways/rail/bridges/canals/shipyards on province card, naval production.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = path.join(root, 'screenshots/stage-15');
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
const iran = meta.countries.findIndex((c) => c.id === 'IRN');
const host = await api('/api/auth/guest', { body: { name: `Stage15_${Math.random().toString(36).slice(2, 7)}` } });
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
const coast = v.provinces.findIndex((p, i) => p.controller === iran && meta.provinces[i].c === iran && meta.provinces[i].port > 0);
if (coast < 0) throw new Error('no Iranian coastal port');
const prov = meta.provinces[coast];
const before = { infra: v.provinces[coast].infra, defense: v.provinces[coast].defense };
const setup = await wsOrders(host.data.token, [
  { type: 'build', province: coast, building: 'highway' },
  { type: 'build', province: coast, building: 'railway' },
  { type: 'build', province: coast, building: 'bridge' },
  { type: 'build', province: coast, building: 'canal' },
  { type: 'build', province: coast, building: 'shipyard' },
]);
if (!setup.ok || setup.acks.some((a) => !a.ok)) throw new Error('build setup failed: ' + JSON.stringify(setup));
let done = false;
for (let i = 0; i < 60; i++) {
  v = await snap();
  const p = v.provinces[coast];
  if (p.highway >= 1 && p.railway >= 1 && p.bridge >= 1 && p.canal >= 1 && p.shipyard >= 1 && v.queues.length === 0) { done = true; break; }
  await sleep(300);
}
if (!done) throw new Error('builds did not finish');
const p = v.provinces[coast];
const checks = {
  iran, coast, name: prov.name,
  before, after: { highway: p.highway, railway: p.railway, bridge: p.bridge, canal: p.canal, shipyard: p.shipyard, infra: p.infra, defense: p.defense, supply: p.supply },
  noTurnState: !('turn' in v) && !('phase' in v),
};
if (!(p.infra > before.infra && p.defense > before.defense)) throw new Error('infrastructure effects missing');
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
  await page.evaluate(({ lon, lat, ppd }) => window.__ironfrontMap.flyTo(lon, lat, ppd, 0), { lon: prov.lon, lat: prov.lat, ppd: mobile ? 12 : 17 });
  await page.waitForTimeout(250);
  const box = await page.locator('canvas').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForSelector('[data-testid=infra-chips]', { timeout: 5000 });
  if (!mobile) {
    await page.click('[data-testid=diplomacy-toggle]');
    await page.waitForSelector('[data-testid=diplomacy-panel]', { timeout: 4000 });
  }
  await page.waitForTimeout(200);
  const seen = await page.evaluate(() => ({
    infraChips: document.querySelectorAll('[data-testid=infra-chips] span').length,
    card: !!document.querySelector('[data-testid=province-card]'),
    diplo: !!document.querySelector('[data-testid=diplomacy-panel]'),
  }));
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
console.log('STAGE15_OK', JSON.stringify(checks.after));
process.exit(0);
