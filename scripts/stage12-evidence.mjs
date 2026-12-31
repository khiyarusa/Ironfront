// Stage 12 evidence: espionage intel reports, nuclear late-game strike + devastation/fallout on map.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = path.join(root, 'screenshots/stage-12');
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
const iraq = meta.countries.findIndex((c) => c.id === 'IRQ');
const usa = meta.countries.findIndex((c) => c.id === 'USA');
const baghdad = meta.countries[iraq].capital;
const bagProv = meta.provinces[baghdad];
const tag = Math.random().toString(36).slice(2, 7);
const host = await api('/api/auth/guest', { body: { name: `Stage12_${tag}` } });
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
const v0 = await snap();
const setup = await wsOrders(host.data.token, [
  { type: 'declare_war', target_country: iraq },
  { type: 'spy', target_country: usa, mission: 'recon' },
  { type: 'spy', target_country: iraq, mission: 'sabotage' },
  { type: 'nuclear', action: 'develop' },
  { type: 'nuclear', action: 'launch', target: baghdad },
]);
if (!setup.ok || setup.acks.some((a) => !a.ok)) throw new Error('stage12 setup failed: ' + JSON.stringify(setup));
let v = await snap();
const checks = {
  iran, iraq, baghdad,
  target: { name: bagProv.name, owner: v.provinces[baghdad].owner, controller: v.provinces[baghdad].controller, devastated: v.provinces[baghdad].devastated, industry: v.provinces[baghdad].industry, defense: v.provinces[baghdad].defense, supply: v.provinces[baghdad].supply },
  nukes: { before: v0.countries[iran].nukes, after: v.countries[iran].nukes },
  sanctions: v.sanctions.length,
  intel: v.intel_reports.map((r) => ({ mission: r.mission, target: r.target, text: r.text_en })),
  strikes: v.strikes.map((s) => ({ kind: s.kind, pid: s.pid, damage: s.damage })),
  noTurnState: !('turn' in v) && !('phase' in v),
};
if (!checks.target.devastated) throw new Error('nuclear target not devastated: ' + JSON.stringify(checks));
if (!v.strikes.some((s) => s.kind === 'nuclear')) throw new Error('no nuclear strike');
if (v.intel_reports.length < 2) throw new Error('intel reports missing');
const prof = (await api('/api/world/profile', { token: host.data.token })).data;
checks.profile = { nukes: prof.nukes, intel_reports: prof.intel_reports.length, medals: prof.medals };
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
  await page.evaluate(({ lon, lat, ppd }) => window.__ironfrontMap.flyTo(lon, lat, ppd, 0), { lon: bagProv.lon, lat: bagProv.lat, ppd: mobile ? 8 : 12 });
  await page.waitForTimeout(250);
  if (!mobile) {
    await page.click('[data-testid=profile-toggle]');
    await page.waitForSelector('[data-testid=intel-list]', { timeout: 5000 });
    await page.waitForTimeout(150);
  }
  const seen = await page.evaluate(({ pid }) => {
    const vv = window.__ironfrontMap.view;
    return { devastated: !!vv.provinces[pid].devastated, nuclear: vv.strikes.some((s) => s.kind === 'nuclear'), intelRows: document.querySelectorAll('[data-testid=intel-list] .intel-row').length, profile: !!document.querySelector('[data-testid=profile-panel]') };
  }, { pid: baghdad });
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
console.log('STAGE12_OK', JSON.stringify({ target: checks.target, strikes: checks.strikes, intel: checks.intel.length }));
process.exit(0);
