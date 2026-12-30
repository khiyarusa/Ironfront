// Stage 08 evidence: terrain/weather overlay + weather chip, chat panel with moderation,
// ranking list and map share. Fresh DB required.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = path.join(root, 'screenshots/stage-08');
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
const can = meta.countries.findIndex((c) => c.id === 'CAN');
const tag = Math.random().toString(36).slice(2, 7);
const host = await api('/api/auth/guest', { body: { name: `Stage08_${tag}` } });
const guest2 = await api('/api/auth/guest', { body: { name: `Stage08b_${tag}` } });
if ((await api('/api/world/pick', { token: host.data.token, body: { cid: iran } })).status !== 200) throw new Error('fresh DB required');
await api('/api/world/pick', { token: guest2.data.token, body: { cid: can } });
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
const c1 = await wsOrders(host.data.token, [
  { type: 'chat', channel: 'world', text: `سلام از ایران ${tag}` },
  { type: 'chat', channel: 'world', text: `Iran ready for season ${tag}` },
]);
const c2 = await wsOrders(guest2.data.token, [
  { type: 'chat', channel: 'world', text: 'Canada checking in.' },
]);
if (!c1.ok || !c2.ok || c1.acks.some((a) => !a.ok) || c2.acks.some((a) => !a.ok)) throw new Error('chat setup failed');
// Wait for weather refresh tick (every 8 ticks) and find a non-clear province with visible neighbours.
let v = await snap();
let weatherPid = -1;
for (let i = 0; i < 60; i++) {
  v = await snap();
  weatherPid = v.provinces.findIndex((p, idx) => p.weather && p.weather !== 'clear' && meta.provinces[idx] && meta.provinces[idx].c === iran);
  if (weatherPid < 0) weatherPid = v.provinces.findIndex((p) => p.weather && p.weather !== 'clear');
  if (weatherPid >= 0 && v.chat.length >= 3) break;
  await sleep(250);
}
if (weatherPid < 0) throw new Error('no non-clear weather found');
const wp = meta.provinces[weatherPid];
const ranking = (await api('/api/world/ranking')).data;
const share = (await api('/api/world/share')).data;
v = await snap();
const checks = {
  iran, can, weatherPid, weatherProv: { name: wp.name, weather: v.provinces[weatherPid].weather, terrain: wp.terrain },
  weatherCounts: v.provinces.reduce((acc, p) => { acc[p.weather] = (acc[p.weather] || 0) + 1; return acc; }, {}),
  chat: v.chat.slice(-5).map((m) => ({ from: m.from, channel: m.channel, text: m.text })),
  rankingTop: ranking.ranking.slice(0, 3).map((r) => ({ cid: r.cid, score: r.score })),
  shareTitle: share.title, shareTop: share.top.length,
  noTurnState: !('turn' in v) && !('phase' in v),
};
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
  const pickPid = await page.evaluate(({ iran }) => {
    const map = window.__ironfrontMap;
    const vv = map.view;
    const w = window.__ironfrontWorld;
    let best = -1;
    for (let i = 0; i < vv.provinces.length; i++) {
      if (vv.provinces[i].weather && vv.provinces[i].weather !== 'clear' && w.meta.provinces[i]) {
        if (best < 0) best = i;
        if (w.meta.provinces[i].c === iran) { best = i; break; }
      }
    }
    return best;
  }, { iran });
  const usePid = pickPid >= 0 ? pickPid : weatherPid;
  const useProv = meta.provinces[usePid];
  await page.evaluate(({ lon, lat, ppd }) => window.__ironfrontMap.flyTo(lon, lat, ppd, 0), { lon: useProv.lon, lat: useProv.lat, ppd: mobile ? 10 : 15 });
  await page.waitForTimeout(250);
  if (!mobile) {
    const box = await page.locator('canvas').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForSelector('[data-testid=province-card]', { timeout: 5000 });
  }
  await page.click('[data-testid=chat-toggle]');
  await page.waitForSelector('[data-testid=chat-panel]', { timeout: 4000 });
  await page.waitForTimeout(250);
  const seen = await page.evaluate(({ pid }) => {
    const vv = window.__ironfrontMap.view;
    return { pid, weather: vv.provinces[pid].weather, chatMsgs: document.querySelectorAll('.chat-msg').length, chatOpen: !!document.querySelector('[data-testid=chat-panel]'), card: !!document.querySelector('[data-testid=province-card]') };
  }, { pid: usePid });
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
console.log('STAGE08_OK', JSON.stringify({ weather: checks.weatherProv, chat: checks.chat.length, ranking: checks.rankingTop[0] }));
process.exit(0);
