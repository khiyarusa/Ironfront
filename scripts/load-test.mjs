// Load test: many shared-world WebSocket players, tick scaling, snapshot latency.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outPath = process.argv[2] || path.join(root, 'screenshots/stage-17/load.json');
async function api(p, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(BASE + p, { method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  let data = null; try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}
const tag = Math.random().toString(36).slice(2, 7);
const xff = `10.${Math.floor(Math.random() * 200) + 1}.${Math.floor(Math.random() * 200) + 1}.${Math.floor(Math.random() * 200) + 1}`;
const meta = await (await fetch(BASE + '/world/meta.json')).json();
const snap0 = (await api('/api/world/snapshot')).data.view;
const free = [];
for (let i = meta.countries.length - 1; i >= 0 && free.length < 8; i--) {
  if (snap0.countries[i].is_ai && snap0.countries[i].alive && meta.countries[i].id !== 'IRN') free.push(i);
}
const tokens = [];
for (let i = 0; i < 8; i++) {
  const g = await api('/api/auth/guest', { headers: { 'x-forwarded-for': xff }, body: { name: `load_${tag}_${i}` } });
  if (g.status !== 200) continue;
  const p = await api('/api/world/pick', { headers: { 'x-forwarded-for': xff }, token: g.data.token, body: { cid: free[i] } });
  if (p.status === 200) tokens.push(g.data.token);
}
const h0 = (await api('/api/health')).data;
const start = Date.now();
const browser = await chromium.launch({ headless: true });
const page = await pageSetup(browser);
async function pageSetup(b) {
  const ctx = await b.newContext({ viewport: { width: 640, height: 480 } });
  const p = await ctx.newPage();
  await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  return p;
}
const wsResult = await page.evaluate(async (tokens) => {
  return await new Promise((resolve) => {
    const sockets = [];
    let hello = 0, deltas = 0, errors = 0, pongs = 0;
    const finish = () => { for (const ws of sockets) { try { ws.close(); } catch {} } resolve({ opened: sockets.length, hello, deltas, errors, pongs }); };
    for (const tok of tokens) {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?token=${tok}`);
      sockets.push(ws);
      ws.onmessage = (ev) => {
        try { const m = JSON.parse(ev.data); if (m.type === 'hello') { hello++; ws.send(JSON.stringify({ type: 'ping' })); } else if (m.type === 'delta') deltas++; else if (m.type === 'pong') pongs++; } catch { /* ignore */ }
      };
      ws.onerror = () => { errors++; };
    }
    setTimeout(finish, 3500);
  });
}, tokens);
await page.context().close();
// Snapshot latency sample.
const lat = [];
for (let i = 0; i < 10; i++) {
  const t = Date.now();
  await api('/api/world/snapshot');
  lat.push(Date.now() - t);
}
const h1 = (await api('/api/health')).data;
await browser.close();
const report = {
  players: tokens.length,
  ws: wsResult,
  durationMs: Date.now() - start,
  tickBefore: h0.tick,
  tickAfter: h1.tick,
  ticksAdvanced: h1.tick - h0.tick,
  snapshotMs: { avg: +(lat.reduce((a, b) => a + b, 0) / lat.length).toFixed(1), max: Math.max(...lat) },
  limits: { maxSnapshotMs: 800, minPlayers: 4 },
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
const fail = wsResult.opened < report.limits.minPlayers || wsResult.errors > 0 || report.snapshotMs.max > report.limits.maxSnapshotMs;
if (fail) { console.error('LOAD_FAIL'); process.exit(1); }
console.log('LOAD_OK');
process.exit(0);
