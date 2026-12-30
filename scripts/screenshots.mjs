// Captures correction-pass evidence on the one shared world:
// zoomed-out label-free map, zoomed-in labels, dynamic border after conquest, mobile sheet.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const shotRoot = path.join(root, 'screenshots');
for (const s of ['correction', 'stage-00', 'stage-01', 'stage-02', 'stage-03']) {
  fs.mkdirSync(path.join(shotRoot, s), { recursive: true });
}

async function api(p, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(BASE + p, { method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  return res.json();
}

const tag = Math.random().toString(36).slice(2, 7);
const meta = await (await fetch(BASE + '/world/meta.json')).json();
const graph = await (await fetch(BASE + '/world/graph.json')).json();
const iran = meta.countries.findIndex((c) => c.id === 'IRN');
const host = await api('/api/auth/guest', { body: { name: `Amin_${tag}` } });
const picked = await api('/api/world/pick', { token: host.token, body: { cid: iran } });
if (!picked.ok) throw new Error('could not pick Iran: ' + JSON.stringify(picked));

const checks = { tag, iran, target: null, beforeController: null, afterController: null, labels: {}, sheet: {} };
const browser = await chromium.launch({ headless: true });
const errors = [];

async function makePage(kind, lang, token) {
  const mobile = kind === 'mobile';
  const ctx = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1,
  });
  await ctx.addInitScript(({ tok }) => {
    if (tok) localStorage.setItem('ironfront_token_v2', tok);
    else localStorage.removeItem('ironfront_token_v2');
  }, { tok: token || null });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('.loading-overlay', { state: 'detached', timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
  if (token) await page.waitForFunction(() => window.__ironfrontMap?.view?.your_country !== null, null, { timeout: 10000 }).catch(() => {});
  if (lang === 'en') {
    await page.click('[data-testid=lang-toggle]');
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(300);
  return { page, ctx };
}
async function shoot(page, rel) {
  const file = path.join(shotRoot, rel);
  await page.screenshot({ path: file });
  console.log('shot', rel, fs.statSync(file).size);
}
const fly = async (page, lon, lat, ppd, wait = 180) => {
  await page.evaluate(({ lon, lat, ppd }) => {
    window.__ironfrontMap.flyTo(lon, lat, ppd, 0);
  }, { lon, lat, ppd });
  await page.waitForTimeout(wait);
};

// ---- 1. Zoomed out: clean map, zero labels ----
for (const kind of ['desktop', 'mobile']) {
  for (const lang of ['fa', 'en']) {
    const { page, ctx } = await makePage(kind, lang);
    await page.evaluate(() => window.__ironfrontMap.fitWorld(false));
    await page.waitForTimeout(250);
    const stats = await page.evaluate(() => window.__ironfrontMap.getLabelStats());
    checks.labels[`zoomed-out-${kind}-${lang}`] = stats;
    if (stats.total !== 0) throw new Error(`zoomed-out labels visible: ${JSON.stringify(stats)}`);
    await shoot(page, `correction/zoomed-out-${kind}-${lang}.png`);
    await shoot(page, `stage-00/${kind}-${lang}.png`);
    await ctx.close();
  }
}

// ---- 2. Zoomed in: owned white bold + unclaimed faint gray ----
for (const kind of ['desktop', 'mobile']) {
  for (const lang of ['fa', 'en']) {
    const { page, ctx } = await makePage(kind, lang, host.token);
    const ppd = kind === 'desktop' ? 15 : 11;
    await fly(page, 53.5, 32.5, ppd);
    const stats = await page.evaluate(() => window.__ironfrontMap.getLabelStats());
    checks.labels[`zoomed-in-${kind}-${lang}`] = stats;
    if (stats.owned < 1 || stats.unclaimed < 1) {
      throw new Error(`zoomed-in labels missing: ${JSON.stringify(stats)}`);
    }
    await shoot(page, `correction/zoomed-in-labels-${kind}-${lang}.png`);
    await shoot(page, `stage-01/${kind}-${lang}.png`);
    await ctx.close();
  }
}

// ---- 3. Plan a real conquest with the player's units ----
const snap = (await api('/api/world/snapshot', { token: host.token })).view;
const occupiedByEnemy = new Set(snap.units.filter((u) => u.owner !== iran).map((u) => u.location));
const adj = new Map();
for (const e of graph.road) {
  const a = e[0], b = e[1];
  if (!adj.has(a)) adj.set(a, []);
  if (!adj.has(b)) adj.set(b, []);
  adj.get(a).push(b);
  adj.get(b).push(a);
}
let targetPid = -1;
let unitId = -1;
const ownUnits = snap.units.filter((u) => u.owner === iran);
for (const u of ownUnits) {
  for (const nb of adj.get(u.location) || []) {
    const p = meta.provinces[nb];
    if (!p || p.c === iran) continue;
    if (occupiedByEnemy.has(nb)) continue;
    targetPid = nb;
    unitId = u.id;
    break;
  }
  if (targetPid >= 0) break;
}
if (targetPid < 0) throw new Error('no undefended neighbour target found for conquest');
const targetCountry = meta.provinces[targetPid].c;
checks.target = { pid: targetPid, country: meta.countries[targetCountry].id, name: meta.provinces[targetPid].name, unit: unitId };
const targetProv = meta.provinces[targetPid];

// Capture a "before" frame at the target.
{
  const { page, ctx } = await makePage('desktop', 'en', host.token);
  await fly(page, targetProv.lon, targetProv.lat, 17);
  await shoot(page, 'correction/dynamic-border-before-desktop-en.png');
  await ctx.close();
}
checks.beforeController = (await api('/api/world/snapshot', { token: host.token })).view.provinces[targetPid].controller;

// Send orders through the real WebSocket protocol.
const orderPage = await (await browser.newContext({ viewport: { width: 800, height: 600 } })).newPage();
await orderPage.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
const orders = [
  { type: 'declare_war', target_country: targetCountry },
  { type: 'attack', unit_id: unitId, target: targetPid },
];
const acks = await orderPage.evaluate(async ({ token, orders }) => {
  return await new Promise((resolve) => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws?token=${token}`);
    let started = false; let idx = 0; const acks = [];
    const finish = (v) => { try { ws.close(); } catch {} resolve(v); };
    const timer = setTimeout(() => finish(acks), 12000);
    const sendNext = () => {
      if (idx < orders.length) ws.send(JSON.stringify({ type: 'order', order: orders[idx++] }));
      else setTimeout(() => { clearTimeout(timer); finish(acks); }, 200);
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'hello' && !started) { started = true; sendNext(); }
      else if (msg.type === 'ack') { acks.push(msg); sendNext(); }
    };
    ws.onerror = () => finish(acks);
  });
}, { token: host.token, orders });
checks.orders = acks.map((a) => ({ ok: a.ok, error: a.error || null, result: a.result || null }));
if (!acks.length || acks.some((a) => !a.ok)) throw new Error('conquest order failed: ' + JSON.stringify(checks.orders));
await orderPage.context().close();

let captured = false;
for (let i = 0; i < 160; i++) {
  const v = (await api('/api/world/snapshot', { token: host.token })).view;
  if (v.provinces[targetPid].controller === iran) { captured = true; break; }
  await new Promise((r) => setTimeout(r, 150));
}
if (!captured) throw new Error('province did not change hands in time');
checks.afterController = (await api('/api/world/snapshot', { token: host.token })).view.provinces[targetPid].controller;

// ---- 4. Dynamic border after conquest: fa/en desktop + mobile ----
for (const kind of ['desktop', 'mobile']) {
  for (const lang of ['fa', 'en']) {
    const { page, ctx } = await makePage(kind, lang, host.token);
    await page.waitForFunction(({ pid, cid }) => window.__ironfrontMap?.view?.provinces?.[pid]?.controller === cid, { pid: targetPid, cid: iran }, { timeout: 8000 }).catch(() => {});
    await fly(page, targetProv.lon, targetProv.lat, kind === 'desktop' ? 17 : 13);
    const state = await page.evaluate(({ pid }) => {
      const v = window.__ironfrontMap.view;
      const p = v.provinces[pid];
      return { controller: p.controller, owner: p.owner, labels: window.__ironfrontMap.getLabelStats() };
    }, { pid: targetPid });
    checks.labels[`dynamic-border-${kind}-${lang}`] = state.labels;
    if (state.controller !== iran) throw new Error(`border screenshot did not show conquest: ${JSON.stringify(state)}`);
    await shoot(page, `correction/dynamic-border-after-${kind}-${lang}.png`);
    await shoot(page, `stage-02/${kind}-${lang}.png`);
    await ctx.close();
  }
}

// ---- 5. Mobile bottom sheet: map stays mostly visible, one-tap close ----
for (const lang of ['fa', 'en']) {
  const { page, ctx } = await makePage('mobile', lang, host.token);
  const cap = meta.countries[iran].capital;
  const capProv = meta.provinces[cap];
  await fly(page, capProv.lon, capProv.lat, 20);
  const box = await page.locator('canvas').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForSelector('[data-testid=province-card]', { timeout: 5000 });
  await page.waitForTimeout(250);
  const sheet = await page.locator('[data-testid=province-card]').boundingBox();
  checks.sheet[lang] = sheet;
  if (!sheet || sheet.y < 844 * 0.6 || sheet.height > 844 * 0.34) throw new Error(`mobile sheet covers map: ${JSON.stringify(sheet)}`);
  await shoot(page, `correction/mobile-panel-${lang}.png`);
  await shoot(page, `stage-03/mobile-${lang}.png`);
  await page.locator('[data-testid=close-sheet]').click();
  await page.waitForTimeout(200);
  if (await page.locator('[data-testid=province-card]').count()) throw new Error('mobile sheet did not close');
  await ctx.close();
}

// ---- 6. Desktop stage-03: own country diplomacy card + auth modal ----
for (const lang of ['fa', 'en']) {
  const { page, ctx } = await makePage('desktop', lang, host.token);
  await page.evaluate(() => window.__ironfrontMap.fitWorld(false));
  await page.waitForTimeout(150);
  await page.click('[data-testid=diplomacy-toggle]');
  await page.waitForSelector('[data-testid=diplomacy-panel]', { timeout: 5000 });
  await page.waitForTimeout(250);
  await shoot(page, `stage-03/desktop-${lang}.png`);
  await ctx.close();

  const anon = await makePage('desktop', lang);
  await anon.page.click('[data-testid=auth-open]');
  await anon.page.waitForSelector('.auth-modal', { timeout: 5000 });
  await anon.page.waitForTimeout(200);
  await shoot(anon.page, `stage-03/auth-desktop-${lang}.png`);
  await anon.ctx.close();
  const amob = await makePage('mobile', lang);
  await amob.page.click('[data-testid=auth-open]');
  await amob.page.waitForSelector('.auth-modal', { timeout: 5000 });
  await amob.page.waitForTimeout(200);
  await shoot(amob.page, `stage-03/auth-mobile-${lang}.png`);
  await amob.ctx.close();
}

fs.writeFileSync(path.join(shotRoot, 'correction', 'checks.json'), JSON.stringify(checks, null, 2));
await browser.close();
if (errors.length) { console.error('PAGE_ERRORS', errors.slice(0, 5)); process.exit(1); }
console.log('SCREENSHOTS_OK', JSON.stringify(checks.target));
process.exit(0);
