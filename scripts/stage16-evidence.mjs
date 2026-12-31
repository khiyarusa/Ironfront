// Stage 16 evidence: spectator/replay timeline, admin audit view, fa/en locale completeness.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from '../client/node_modules/playwright/index.mjs';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const ADMIN = process.env.IRONFRONT_ADMIN_TOKEN || 'stage16-admin';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = path.join(root, 'screenshots/stage-16');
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
const host = await api('/api/auth/guest', { body: { name: `Stage16_${Math.random().toString(36).slice(2, 7)}` } });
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
const cap = meta.countries[iran].capital;
const setup = await wsOrders(host.data.token, [
  { type: 'chat', channel: 'world', text: 'Spectator replay check.' },
  { type: 'build', province: cap, building: 'highway' },
  { type: 'sanction', target_country: 9 },
]);
if (!setup.ok || setup.acks.some((a) => !a.ok)) throw new Error('setup failed: ' + JSON.stringify(setup));
await sleep(900);
v = await snap();
const rep = (await api('/api/world/replay?verify=1')).data;
const spec = (await api('/api/world/snapshot')).data.view;
const admin = await api('/api/admin/overview', { headers: { 'x-admin-token': ADMIN } });
const adminDenied = await api('/api/admin/overview');
let i18n = { ok: false };
try {
  const raw = execFileSync('node', [path.join(root, 'scripts/check_i18n.mjs')], { encoding: 'utf8' });
  const start = raw.indexOf('{'); const end = raw.lastIndexOf('}');
  i18n = JSON.parse(raw.slice(start, end + 1)); i18n.ok = true;
} catch { /* handled */ }
const checks = {
  iran, tick: v.tick,
  replay: { matches_current: rep.matches_current, orders_count: rep.orders_count, reproduced_hash: rep.reproduced_hash, current_hash: rep.current_hash },
  spectator: { spectator: spec.spectator, units: spec.units.length, resources: spec.resources, battles: spec.battles.length, chats: spec.chat.length },
  admin: { denied_without_token: adminDenied.status, status_with_token: admin.status, players_online: admin.data?.players_online, anomaly_count: admin.data?.anomaly_count, order_log: admin.data?.order_log?.length },
  i18n,
  noTurnState: !('turn' in v) && !('phase' in v),
};
if (rep.matches_current !== true) throw new Error('replay does not match current state: ' + JSON.stringify(checks.replay));
if (!spec.spectator || spec.units.length || spec.resources || spec.battles.length) throw new Error('spectator leaked hidden truth');
if (admin.status !== 200 || adminDenied.status !== 403) throw new Error('admin guard failed');
if (!i18n.ok) throw new Error('i18n parity failed');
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
  await page.evaluate(({ lon, lat, ppd }) => window.__ironfrontMap.flyTo(lon, lat, ppd, 0), { lon: meta.provinces[cap].lon, lat: meta.provinces[cap].lat, ppd: mobile ? 8 : 11 });
  await page.click('[data-testid=replay-toggle]');
  await page.waitForSelector('[data-testid=replay-panel]', { timeout: 5000 });
  await page.click('[data-testid=replay-verify]');
  await page.waitForFunction(() => document.querySelector('[data-testid=replay-status]')?.classList.contains('ok'), null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(200);
  const seen = await page.evaluate(() => ({
    replayPanel: !!document.querySelector('[data-testid=replay-panel]'),
    statusOk: !!document.querySelector('[data-testid=replay-status].ok'),
    events: document.querySelectorAll('[data-testid=replay-list] .mini-row').length,
    lang: document.documentElement.lang,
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
fs.writeFileSync(path.join(outDir, 'i18n.json'), JSON.stringify(i18n, null, 2));
await browser.close();
if (errors.length) { console.error('PAGE_ERRORS', errors.slice(0, 4)); process.exit(1); }
console.log('STAGE16_OK', JSON.stringify({ replay: checks.replay.matches_current, orders: checks.replay.orders_count, spectator: checks.spectator, admin: checks.admin.status_with_token, i18n: [i18n.faKeys, i18n.enKeys] }));
process.exit(0);
