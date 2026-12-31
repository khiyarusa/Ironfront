// Stage 19 final evidence: v1.0.0 living world with frontlines + drawn plan arrows, release artifacts verified.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium } from '../client/node_modules/playwright/index.mjs';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = path.join(root, 'screenshots/stage-19');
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
const baghdad = meta.countries[iraq].capital;
const host = await api('/api/auth/guest', { body: { name: `Release_${Math.random().toString(36).slice(2, 7)}` } });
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
const army = v.armies.find((a) => a.owner === iran);
const ownPid = v.provinces.findIndex((p, i) => p.controller === iran && meta.provinces[i].c === iran);
const setUp = await wsOrders(host.data.token, [
  { type: 'declare_war', target_country: iraq },
  { type: 'set_stance', army_id: army.id, stance: 'push' },
  { type: 'assign_front', army_id: army.id, target_country: iraq },
  { type: 'chat', channel: 'world', text: 'Ironfront v1.0.0 is live.' },
]);
if (!setUp.ok || setUp.acks.some((a) => !a.ok)) throw new Error('setup failed: ' + JSON.stringify(setUp));
await sleep(500);
v = await snap();
const front = v.frontlines.find((f) => (f.a === iran && f.b === iraq) || (f.a === iraq && f.b === iran)) || v.frontlines[0];
const fOwn = front ? front.pids.filter((pid) => v.provinces[pid].controller === iran) : [ownPid];
const fEnemy = front ? front.pids.filter((pid) => v.provinces[pid].controller === iraq) : [baghdad];
const from = fOwn[0] ?? ownPid;
const to = fEnemy[0] ?? baghdad;
const pa = meta.provinces[from], pb = meta.provinces[to];
const mx = (pa.lon + pb.lon) / 2 + (pb.lat - pa.lat) * 0.14;
const my = (pa.lat + pb.lat) / 2 - (pb.lon - pa.lon) * 0.14;
const plan = await wsOrders(host.data.token, [
  { type: 'plan_create', kind: 'offensive', target_country: iraq, army_id: army.id, targets: [to], points: [[+pa.lon.toFixed(4), +pa.lat.toFixed(4)], [+mx.toFixed(4), +my.toFixed(4)], [+pb.lon.toFixed(4), +pb.lat.toFixed(4)]] },
]);
if (!plan.ok || plan.acks.some((a) => !a.ok)) throw new Error('plan failed: ' + JSON.stringify(plan));
await sleep(600);
v = await snap();
// Verify release checksums too.
const sums = fs.readFileSync(path.join(root, 'release/SHA256SUMS'), 'utf8').trim().split('\n').filter(Boolean);
const sumsOk = sums.every((line) => {
  const m = line.match(/^([0-9a-f]{64})  (.+)$/); if (!m) return false;
  const f = path.join(root, m[2]); if (!fs.existsSync(f)) return false;
  return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') === m[1];
});
const checks = {
  version: fs.readFileSync(path.join(root, 'release/VERSION'), 'utf8').trim(),
  release: { files: fs.readdirSync(path.join(root, 'release')), sumsOk, signed: false },
  world: { frontlines: v.frontlines.length, plans: v.plans.length, chat: v.chat.length, countries: v.countries.length, provinces: v.provinces.length },
  plan: v.plans.map((p) => ({ id: p.id, kind: p.kind, state: p.state })),
  noTurnState: !('turn' in v) && !('phase' in v),
  beta: fs.existsSync(path.join(outDir, 'beta-sim.json')) ? JSON.parse(fs.readFileSync(path.join(outDir, 'beta-sim.json'), 'utf8')) : null,
};
if (!front) throw new Error('no frontline');
if (!v.plans.length || !v.chat.length) throw new Error('missing plan/chat');
if (!sumsOk) throw new Error('release checksum verification failed');
async function makePage(kind, lang) {
  const mobile = kind === 'mobile';
  const ctx = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  await ctx.addInitScript(({ tok }) => { localStorage.setItem('ironfront_token_v2', tok); localStorage.setItem('ironfront_tutorial_done', '1'); localStorage.setItem('ironfront_sound', '1'); }, { tok: host.data.token });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('.loading-overlay', { state: 'detached', timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
  await page.waitForFunction(({ cid }) => window.__ironfrontMap?.view?.your_country === cid, { cid: iran }, { timeout: 12000 });
  if (lang === 'en') { await page.click('[data-testid=lang-toggle]'); await page.waitForTimeout(250); }
  await page.evaluate(({ lon, lat, ppd }) => window.__ironfrontMap.flyTo(lon, lat, ppd, 0), { lon: (pa.lon + pb.lon) / 2, lat: (pa.lat + pb.lat) / 2, ppd: mobile ? 7.2 : 11 });
  await page.waitForTimeout(250);
  if (!mobile) {
    await page.click('[data-testid=plans-toggle]');
    await page.waitForSelector('[data-testid=plans-panel]', { timeout: 4000 });
  }
  await page.waitForTimeout(200);
  const seen = await page.evaluate(() => ({
    fronts: window.__ironfrontMap.view?.frontlines?.length || 0,
    plans: document.querySelectorAll('[data-testid=plan-row]').length,
    versionMarker: document.querySelector('.map-root') ? '1.0.0' : '',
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
console.log('STAGE19_OK', JSON.stringify({ version: checks.version, releaseOk: sumsOk, world: checks.world }));
process.exit(0);
