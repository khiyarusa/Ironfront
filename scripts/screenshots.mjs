// Captures desktop + mobile, fa + en evidence screenshots for stages 00-03.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const shotRoot = path.join(root, 'screenshots');
for (const s of ['stage-00', 'stage-01', 'stage-02', 'stage-03']) fs.mkdirSync(path.join(shotRoot, s), { recursive: true });

async function api(p, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(BASE + p, { method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  return res.json();
}

const tag = Math.random().toString(36).slice(2, 7);
const meta = await (await fetch(BASE + '/world/meta.json')).json();
const iran = meta.countries.findIndex((c) => c.id === 'IRN');
const usa = meta.countries.findIndex((c) => c.id === 'USA');

// Seed a finished game (archive) and a running game (2 live players + AI) + a lobby.
const host = await api('/api/auth/guest', { body: { name: 'Amin' } });
const rival = await api('/api/auth/guest', { body: { name: 'Rival' } });
const doneRoom = (await api('/api/rooms', { token: host.token, body: { name: `Season ${tag} Archive`, kind: 'quick', speed: 2, max_players: 4 } })).room;
await api('/api/rooms/join', { token: rival.token, body: { code: doneRoom.code } });
await api(`/api/rooms/${doneRoom.id}/pick`, { token: host.token, body: { cid: iran } });
await api(`/api/rooms/${doneRoom.id}/pick`, { token: rival.token, body: { cid: usa } });
await api(`/api/rooms/${doneRoom.id}/start`, { token: host.token, body: {} });
await new Promise((r) => setTimeout(r, 800));
await api(`/api/rooms/${doneRoom.id}/end`, { token: host.token, body: {} });

const liveRoom = (await api('/api/rooms', { token: host.token, body: { name: `Global WW3 ${tag}`, kind: 'season', speed: 2, max_players: 12 } })).room;
await api('/api/rooms/join', { token: rival.token, body: { code: liveRoom.code } });
await api(`/api/rooms/${liveRoom.id}/pick`, { token: host.token, body: { cid: iran } });
await api(`/api/rooms/${liveRoom.id}/pick`, { token: rival.token, body: { cid: usa } });
await api(`/api/rooms/${liveRoom.id}/start`, { token: host.token, body: {} });

const lobbyRoom = (await api('/api/rooms', { token: host.token, body: { name: `Quick Room ${tag}`, kind: 'quick', speed: 1, max_players: 8 } })).room;
await api('/api/rooms/join', { token: rival.token, body: { code: lobbyRoom.code } });

const browser = await chromium.launch({ headless: true });
const errors = [];

async function makePage(kind, lang, token) {
  const mobile = kind === 'mobile';
  const ctx = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1,
  });
  await ctx.addInitScript(({ tok }) => {
    if (tok) localStorage.setItem('ironfront_token_v1', tok);
    else localStorage.removeItem('ironfront_token_v1');
  }, { tok: token || null });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('.loading-overlay', { state: 'detached', timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(900);
  if (lang === 'en') {
    await page.click('[data-testid=lang-toggle]');
    await page.waitForTimeout(500);
  }
  return { page, ctx };
}
async function shoot(page, rel) {
  const file = path.join(shotRoot, rel);
  await page.screenshot({ path: file });
  console.log('shot', rel, fs.statSync(file).size);
}

// ---- Stage 00: full-world map renderer ----
for (const kind of ['desktop', 'mobile']) {
  for (const lang of ['fa', 'en']) {
    const { page, ctx } = await makePage(kind, lang);
    await shoot(page, `stage-00/${kind}-${lang}.png`);
    await ctx.close();
  }
}

// ---- Stage 01: labels/search/status on the full map ----
for (const kind of ['desktop', 'mobile']) {
  for (const lang of ['fa', 'en']) {
    const { page, ctx } = await makePage(kind, lang);
    await page.fill('[data-testid=search-input]', lang === 'fa' ? 'ایران' : 'Iran');
    await page.waitForTimeout(500);
    if (await page.locator('.search-item').count()) {
      await page.locator('.search-item').first().click();
      await page.waitForTimeout(700);
    }
    await shoot(page, `stage-01/${kind}-${lang}.png`);
    await ctx.close();
  }
}

// ---- Stage 02: running game, army movement, orders, diplomacy ----
for (const kind of ['desktop', 'mobile']) {
  for (const lang of ['fa', 'en']) {
    const { page, ctx } = await makePage(kind, lang, host.token);
    await page.waitForTimeout(500);
    await page.click('[data-testid=rooms-toggle]');
    await page.waitForSelector('[data-testid=rooms-panel]', { timeout: 8000 });
    await page.fill('[data-testid=join-code-input]', liveRoom.code);
    await page.click('[data-testid=join-code-btn]');
    await page.waitForSelector('[data-testid=resources]', { timeout: 12000 });
    await page.waitForTimeout(1200);
    await page.fill('[data-testid=search-input]', lang === 'fa' ? 'ایران' : 'Iran');
    await page.waitForTimeout(500);
    if (await page.locator('.search-item').count()) {
      await page.locator('.search-item').first().click();
      await page.waitForTimeout(700);
    }
    const box = await page.locator('canvas').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await page.waitForSelector('[data-testid=province-card]', { timeout: 6000 });
    await page.locator('[data-testid=province-card] .tab-row button').nth(1).click();
    await page.waitForTimeout(400);
    const chips = page.locator('[data-testid=unit-chip]');
    if (await chips.count()) {
      await chips.first().click();
      await page.waitForTimeout(400);
    }
    // target a friendly neighbouring province to show pending movement arrow
    await page.evaluate(() => {
      const map = window.__ironfrontMap;
      map.flyTo(51.4, 32.65, 16);
    });
    await page.waitForTimeout(500);
    await page.mouse.click(cx, cy);
    await page.waitForTimeout(600);
    await page.locator('[data-testid=province-card] .tab-row button').nth(1).click();
    await page.waitForTimeout(350);
    if (kind === 'desktop') {
      await page.click('[data-testid=diplomacy-toggle]');
      await page.waitForTimeout(500);
    }
    await shoot(page, `stage-02/${kind}-${lang}.png`);
    await ctx.close();
  }
}

// ---- Stage 03: accounts, rooms, seasonal servers and archive ----
for (const kind of ['desktop', 'mobile']) {
  for (const lang of ['fa', 'en']) {
    const { page, ctx } = await makePage(kind, lang, host.token);
    await page.click('[data-testid=rooms-toggle]');
    await page.waitForSelector('[data-testid=rooms-panel]', { timeout: 8000 });
    await page.waitForTimeout(700);
    await shoot(page, `stage-03/${kind}-${lang}.png`);
    await ctx.close();
  }
}
for (const kind of ['desktop', 'mobile']) {
  for (const lang of ['fa', 'en']) {
    const { page, ctx } = await makePage(kind, lang);
    await page.click('[data-testid=auth-open]');
    await page.waitForSelector('.auth-modal', { timeout: 5000 });
    await page.waitForTimeout(400);
    await shoot(page, `stage-03/auth-${kind}-${lang}.png`);
    await ctx.close();
  }
}

await browser.close();
if (errors.length) { console.error('PAGE_ERRORS', errors.slice(0, 5)); process.exit(1); }
console.log('SCREENSHOTS_OK');
