// Real-browser entry contract (mobile-first): real registration only, free-country pick,
// entering the shared map, one live WebSocket order, logout/login restore, and explicit
// proof that guest entry is gone from both the UI and the API. Errors must be actionable.
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond, detail });
  if (!cond) console.log(`FAIL ${name} ${detail}`); else console.log(`PASS ${name}`);
};
async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const r = await fetch(BASE + path, { method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
const tag = Math.random().toString(36).slice(2, 7);
const meta = await (await fetch(BASE + '/world/meta.json')).json();
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
async function waitMapDetail() {
  await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
}
async function snapshot() {
  const token = await page.evaluate(() => localStorage.getItem('ironfront_token_v2'));
  const r = await api('/api/world/snapshot', { token });
  return r.data?.view || null;
}
async function guessFree(view, min = 12, max = 45) {
  const free = view.countries.map((c, i) => ({ ...c, i })).filter((c) => c.is_ai && !c.username);
  return free.map((c) => ({ c, m: meta.countries[c.i] })).filter((x) => x.m && x.m.provinceCount >= min && x.m.provinceCount <= max)[0]
    || free.map((c) => ({ c, m: meta.countries[c.i] })).filter((x) => x.m)[0];
}
async function pickByMap(prefix, choice) {
  const capProv = choice.m.capital !== null && choice.m.capital !== undefined ? meta.provinces[choice.m.capital] : null;
  const lon = capProv ? capProv.lon : choice.m.lon;
  const lat = capProv ? capProv.lat : choice.m.lat;
  await page.evaluate(({ lon, lat }) => window.__ironfrontMap.flyTo(lon, lat, 18, 0), { lon, lat });
  await page.waitForTimeout(300);
  const box = await page.locator('canvas').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForSelector('[data-testid=pick-sheet]', { timeout: 6000 });
  await page.click('[data-testid=pick-country-btn]');
  await page.waitForSelector('[data-testid=resources]', { timeout: 12000 });
  await page.waitForTimeout(400);
  const own = await page.evaluate(() => window.__ironfrontMap?.view?.your_country ?? null);
  ok(`${prefix}: map tap picked ${choice.m.name} and reached the game HUD`, own === choice.c.i, `own=${own} expected=${choice.c.i}`);
  return choice.c.i;
}
async function pickBySearch(prefix, name) {
  await page.click('[data-testid=search-toggle]');
  await page.fill('[data-testid=search-input]', name);
  await page.waitForSelector('.search-item', { timeout: 5000 });
  const item = page.locator('.search-item').filter({ hasText: name }).first();
  await (await item.count() ? item : page.locator('.search-item').first()).click();
  await page.waitForSelector('[data-testid=pick-sheet]', { timeout: 6000 });
  await page.click('[data-testid=pick-country-btn]');
  await page.waitForSelector('[data-testid=resources]', { timeout: 12000 });
  await page.waitForTimeout(400);
  const own = await page.evaluate(() => window.__ironfrontMap?.view?.your_country ?? null);
  ok(`${prefix}: search picked ${name} and reached the game HUD`, own !== null, `own=${own}`);
  return own;
}
try {
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await waitMapDetail();

  // 0) Guest auth is completely gone from API and UI.
  const guestRoute = await api('/api/auth/guest', { body: { name: `entry_${tag}` } });
  ok('guest auth API endpoint is gone', guestRoute.status === 404, `status=${guestRoute.status}`);

  await page.click('[data-testid=auth-open]');
  await page.waitForSelector('.auth-modal', { timeout: 5000 });
  const authState = await page.evaluate(() => {
    const root = document.querySelector('.auth-modal');
    const text = root?.textContent || '';
    return {
      guestControls: root?.querySelectorAll('[data-testid=auth-guest], [data-testid=auth-guest-name], .live-guest, .guest-box').length || 0,
      guestWords: /مهمان|\bguest\b/i.test(text),
      tabs: root?.querySelectorAll('.auth-tabs button').length || 0,
    };
  });
  ok('no guest button/tab/field in the sign-in menu', authState.guestControls === 0 && !authState.guestWords && authState.tabs === 2, JSON.stringify(authState));
  await page.click('[data-testid=auth-close]');
  await page.waitForTimeout(200);

  // 1) Live menu + prerequisite system: locked country menus explain why and route to sign-in.
  await page.click('[data-testid=menu-open]');
  await page.waitForSelector('.hub-panel', { timeout: 5000 });
  await page.waitForTimeout(350);
  const hubLocked = await page.locator('[data-testid=q-diplomacy]').evaluate((el) => el.classList.contains('locked'));
  const hubLockedText = await page.locator('[data-testid=q-diplomacy]').innerText();
  const hubMotion = await page.evaluate(() => document.getAnimations().length);
  ok('hub menu is live/animated and shows prerequisite reason on locked cards', hubLocked && /اول وارد شو|Sign in first/i.test(hubLockedText) && hubMotion >= 2, `locked=${hubLocked} anim=${hubMotion}`);
  await page.click('[data-testid=q-diplomacy]');
  await page.waitForSelector('.auth-modal', { timeout: 5000 });
  ok('tapping a locked menu card opens the sign-in prerequisite', await page.locator('.auth-modal').isVisible());
  await page.click('[data-testid=auth-close]');
  await page.waitForTimeout(200);

  // 2) Register a real account through the live menu, pick a free country by map tap.
  const regName = `entry_${tag}`;
  await page.click('[data-testid=auth-open]');
  await page.waitForSelector('.auth-modal', { timeout: 5000 });
  await page.locator('.auth-tabs button').nth(1).click();
  await page.fill('[data-testid=auth-name]', regName);
  await page.fill('[data-testid=auth-pass]', 'secret123');
  await page.click('[data-testid=auth-submit]');
  await page.waitForSelector('[data-testid=pick-hint]', { timeout: 10000 });
  ok('registration opens country picking', await page.locator('[data-testid=pick-hint]').isVisible());
  const pickView = await snapshot();
  const choice = await guessFree(pickView);
  if (!choice) throw new Error('no free country');
  const ownedCid = await pickByMap('register', choice);

  // 3) A second real player trying the same held country gets a clear reason + solution.
  const rivalCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const rivalPage = await rivalCtx.newPage();
  await rivalPage.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await rivalPage.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
  await rivalPage.click('[data-testid=auth-open]');
  await rivalPage.waitForSelector('.auth-modal', { timeout: 5000 });
  await rivalPage.locator('.auth-tabs button').nth(1).click();
  await rivalPage.fill('[data-testid=auth-name]', `rival_${tag}`);
  await rivalPage.fill('[data-testid=auth-pass]', 'secret123');
  await rivalPage.click('[data-testid=auth-submit]');
  await rivalPage.waitForSelector('[data-testid=pick-hint]', { timeout: 10000 });
  await rivalPage.click('[data-testid=search-toggle]');
  await rivalPage.fill('[data-testid=search-input]', choice.m.name);
  await rivalPage.waitForSelector('.search-item', { timeout: 5000 });
  await rivalPage.locator('.search-item').first().click();
  await rivalPage.waitForSelector('[data-testid=pick-sheet]', { timeout: 6000 });
  const rivalSheetText = await rivalPage.locator('[data-testid=pick-sheet]').innerText();
  const rivalDisabled = await rivalPage.locator('[data-testid=pick-country-btn]').isDisabled();
  ok('taken country explains real reason + next step (no vague try-again)', rivalDisabled && /گرفته شده|Taken/i.test(rivalSheetText) && (rivalSheetText.includes('کشور آزاد') || /free country/i.test(rivalSheetText)) && !/خطا\. دوباره بزن|Error\. Try again/.test(rivalSheetText), rivalSheetText.slice(0, 90).replace(/\n/g, ' '));
  await rivalCtx.close();

  // 4) Simple order via the live game UI (build in own capital, WS ack + toast).
  await page.evaluate(() => {
    const map = window.__ironfrontMap;
    const view = map.view;
    const m = window.__ironfrontWorld.meta;
    const cap = m.countries[view.your_country].capital;
    const p = m.provinces[cap];
    map.flyTo(p.lon, p.lat, 22, 0);
  });
  await page.waitForTimeout(300);
  const box = await page.locator('canvas').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForSelector('[data-testid=province-card]', { timeout: 6000 });
  await page.click('[data-testid=action-build]');
  await page.waitForSelector('[data-testid=build-btn]', { timeout: 3000 });
  await page.locator('[data-testid=build-btn]').first().click();
  await page.waitForSelector('[data-testid=toast]', { timeout: 5000 });
  const toastText = await page.locator('[data-testid=toast]').innerText();
  const health = await api('/api/health');
  ok('live WebSocket connected while playing', health.data?.ws_connections >= 1, `ws=${health.data?.ws_connections}`);
  ok('simple build order accepted with human toast', toastText.length > 0 && !/خطا|Error/i.test(toastText), toastText.slice(0, 60));
  await page.click('[data-testid=close-sheet]').catch(() => {});

  // 5) Log out and log back in; the registered player's country must be restored.
  await page.click('[data-testid=logout-btn]');
  await page.click('[data-testid=auth-open]');
  await page.waitForSelector('.auth-modal', { timeout: 5000 });
  await page.locator('.auth-tabs button').nth(0).click();
  await page.fill('[data-testid=auth-name]', regName);
  await page.fill('[data-testid=auth-pass]', 'secret123');
  await page.click('[data-testid=auth-submit]');
  await page.waitForSelector('[data-testid=resources]', { timeout: 12000 });
  const restored = await page.evaluate(() => window.__ironfrontMap?.view?.your_country ?? null);
  ok('login restores owned country and map HUD', restored === ownedCid && (await page.locator('[data-testid=resources]').innerText()).length > 4, `own=${restored} expected=${ownedCid}`);

  // 6) Bad login error must be specific and actionable (not generic placeholder).
  await page.click('[data-testid=logout-btn]');
  await page.click('[data-testid=auth-open]');
  await page.waitForSelector('.auth-modal', { timeout: 5000 });
  await page.locator('.auth-tabs button').nth(0).click();
  await page.fill('[data-testid=auth-name]', regName);
  await page.fill('[data-testid=auth-pass]', 'wrong-pass');
  await page.click('[data-testid=auth-submit]');
  await page.waitForSelector('[data-testid=auth-error]', { timeout: 5000 });
  const err = await page.locator('[data-testid=auth-error]').innerText();
  ok('bad login shows real cause (not vague try-again)', err.length > 8 && !/خطا\. دوباره بزن|Error\. Try again/.test(err), err);
  await page.click('[data-testid=auth-close]');

  // 7) Register + login + search/pick free country with API accounts, including small
  //    countries reported broken by the player (Bhutan / Nepal / Iran when free).
  const small = [];
  const viewNow = (await api('/api/world/snapshot')).data?.view;
  for (const code of ['BTN', 'NPL', 'IRN']) {
    const cid = meta.countries.findIndex((c) => c.id === code);
    if (cid >= 0 && viewNow?.countries?.[cid]?.is_ai && !viewNow.countries[cid].username) small.push({ code, cid });
  }
  let pickedSmall = 0;
  for (const item of small) {
    const uname = `pick_${item.code.toLowerCase()}_${tag}`;
    const reg = await api('/api/auth/register', { body: { username: uname, password: 'secret123' } });
    const login = await api('/api/auth/login', { body: { username: uname, password: 'secret123' } });
    const pr = await api('/api/world/pick', { token: login.data?.token, body: { cid: item.cid } });
    ok(`free ${item.code} registers, logs in and picks cleanly`, reg.status === 200 && login.status === 200 && pr.status === 200 && pr.data?.ok === true, JSON.stringify(pr.data));
    if (pr.status === 200) pickedSmall++;
  }
  ok('at least one of freed/small countries (BTN/NPL/IRN) is pickable when free', pickedSmall >= 1, `free=${small.map((x) => x.code).join(',')}`);
  const taken = await api('/api/auth/register', { body: { username: `taken_${tag}`, password: 'secret123' } });
  const heldByOther = viewNow?.countries?.findIndex((c) => !c.is_ai && c.username, 0);
  if (taken.data?.token && heldByOther !== undefined && heldByOther >= 0) {
    const tr = await api('/api/world/pick', { token: taken.data.token, body: { cid: heldByOther } });
    ok('taking an occupied country returns specific country_taken (not generic)', tr.status === 409 && tr.data?.error === 'country_taken', JSON.stringify(tr.data));
  }

  const unexpected = errors.filter((e) => !/status of 401/.test(e));
  ok('no page errors during entry flow', unexpected.length === 0, unexpected.slice(0, 2).join(' | '));
} catch (e) {
  ok('entry flow completed', false, e?.message || String(e));
}
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} entry checks passed`);
if (failed.length) process.exit(1);
console.log('ENTRY_FLOW_OK');
process.exit(0);
