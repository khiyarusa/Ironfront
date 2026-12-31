// Real-browser entry contract (mobile-first): guest entry, register, login, pick a free
// country, reach the map, perform a simple build order over the live WebSocket, and verify
// the socket count. Errors must be actionable, never the old vague "try again" loop.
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
async function pickByMap(prefix, choice, meta) {
  const capProv = choice.m.capital !== null && choice.m.capital !== undefined ? meta.provinces[choice.m.capital] : null;
  const lon = capProv ? capProv.lon : choice.m.lon;
  const lat = capProv ? capProv.lat : choice.m.lat;
  await page.evaluate(({ lon, lat }) => window.__ironfrontMap.flyTo(lon, lat, 18, 0), { lon, lat });
  await page.waitForTimeout(260);
  const box = await page.locator('canvas').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForSelector('[data-testid=pick-sheet]', { timeout: 6000 });
  await page.click('[data-testid=pick-country-btn]');
  await page.waitForSelector('[data-testid=resources]', { timeout: 12000 });
  await page.waitForTimeout(350);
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
  await page.waitForTimeout(350);
  const own = await page.evaluate(() => window.__ironfrontMap?.view?.your_country ?? null);
  ok(`${prefix}: search picked ${name} and reached the game HUD`, own !== null, `own=${own}`);
  return own;
}
async function guessFree(meta, view) {
  const free = view.countries.map((c, i) => ({ ...c, i })).filter((c) => c.is_ai && !c.username);
  return free.map((c) => ({ c, m: meta.countries[c.i] })).filter((x) => x.m && x.m.provinceCount >= 12 && x.m.provinceCount <= 45)[0]
    || free.map((c) => ({ c, m: meta.countries[c.i] }))[0];
}
async function pickFreeCountry(prefix) {
  const view = await snapshot();
  if (!view) throw new Error('no snapshot');
  const meta = await (await fetch(BASE + '/world/meta.json')).json();
  const choice = await guessFree(meta, view);
  if (!choice) throw new Error('no free country');
  await pickBySearch(prefix, choice.m.name);
  const own = await page.evaluate(() => window.__ironfrontMap?.view?.your_country ?? null);
  ok(`${prefix}: picked free country ${choice.m.name} reaches map`, own === choice.c.i, `own=${own} expected=${choice.c.i}`);
  return choice.c.i;
}
try {
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await waitMapDetail();

  // 0) Live menu + prerequisite system: locked country menus explain why and route to sign-in.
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

  // 1) Guest entry through the live menu.
  await page.click('[data-testid=auth-open]');
  await page.waitForSelector('.auth-modal', { timeout: 5000 });
  await page.fill('[data-testid=auth-guest-name]', `entry_${tag}`);
  await page.click('[data-testid=auth-guest]');
  await page.waitForSelector('[data-testid=pick-hint]', { timeout: 10000 });
  ok('guest entry opens country picking', await page.locator('[data-testid=pick-hint]').isVisible());
  const pickMeta = await (await fetch(BASE + '/world/meta.json')).json();
  const pickView = await snapshot();
  const guestChoice = await guessFree(pickMeta, pickView);
  if (!guestChoice) throw new Error('no free country');
  const guestCid = await pickByMap('guest', guestChoice, pickMeta);

  // 2) A second guest trying the same held country gets a clear reason + solution in the UI.
  const rivalCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const rivalPage = await rivalCtx.newPage();
  await rivalPage.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await rivalPage.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
  await rivalPage.click('[data-testid=auth-open]');
  await rivalPage.waitForSelector('.auth-modal', { timeout: 5000 });
  await rivalPage.click('[data-testid=auth-guest]');
  await rivalPage.waitForSelector('[data-testid=pick-hint]', { timeout: 10000 });
  await rivalPage.click('[data-testid=search-toggle]');
  await rivalPage.fill('[data-testid=search-input]', guestChoice.m.name);
  await rivalPage.waitForSelector('.search-item', { timeout: 5000 });
  await rivalPage.locator('.search-item').first().click();
  await rivalPage.waitForSelector('[data-testid=pick-sheet]', { timeout: 6000 });
  const rivalSheetText = await rivalPage.locator('[data-testid=pick-sheet]').innerText();
  const rivalDisabled = await rivalPage.locator('[data-testid=pick-country-btn]').isDisabled();
  ok('taken country explains real reason + next step (no vague try-again)', rivalDisabled && /گرفته شده|Taken/i.test(rivalSheetText) && (rivalSheetText.includes('کشور آزاد') || /free country/i.test(rivalSheetText)) && !/خطا\. دوباره بزن|Error\. Try again/.test(rivalSheetText), rivalSheetText.slice(0, 90).replace(/\n/g, ' '));
  await rivalCtx.close();

  // 3) Guest logout releases the country immediately so the next guest can pick it.
  await page.click('[data-testid=logout-btn]');
  const afterLeave = await snapshot();
  const released = afterLeave ? afterLeave.countries[guestCid] : null;
  ok('guest logout releases country back to free/AI', !!released && released.is_ai === true && !released.username, JSON.stringify(released));

  await page.click('[data-testid=auth-open]');
  await page.waitForSelector('.auth-modal', { timeout: 5000 });
  await page.fill('[data-testid=auth-guest-name]', `entry2_${tag}`);
  await page.click('[data-testid=auth-guest]');
  await page.waitForSelector('[data-testid=pick-hint]', { timeout: 10000 });
  const repicked = await pickBySearch('guest re-pick after logout', guestChoice.m.name);
  ok('released country can be picked by the next guest', repicked === guestCid, `own=${repicked} expected=${guestCid}`);

  // 2) Simple order via the live game UI (build in own capital, WS ack + toast).
  await page.evaluate(() => {
    const map = window.__ironfrontMap;
    const view = map.view;
    const meta = window.__ironfrontWorld.meta;
    const cap = meta.countries[view.your_country].capital;
    const p = meta.provinces[cap];
    map.flyTo(p.lon, p.lat, 22, 0);
  });
  await page.waitForTimeout(250);
  const box = await page.locator('canvas').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForSelector('[data-testid=province-card]', { timeout: 6000 });
  await page.click('[data-testid=action-build]');
  await page.waitForSelector('[data-testid=build-btn]', { timeout: 3000 });
  const lastToast = await page.locator('[data-testid=toast]').count();
  await page.locator('[data-testid=build-btn]').first().click();
  await page.waitForSelector('[data-testid=toast]', { timeout: 5000 });
  const toastText = await page.locator('[data-testid=toast]').innerText();
  const health = await api('/api/health');
  ok('live WebSocket connected while playing', health.data?.ws_connections >= 1, `ws=${health.data?.ws_connections}`);
  ok('simple build order accepted with human toast', toastText.length > 0 && !/خطا|Error/i.test(toastText), toastText.slice(0, 60));
  await page.click('[data-testid=close-sheet]').catch(() => {});

  // 3) Register a permanent account via the menu, then pick a free country.
  await page.click('[data-testid=logout-btn]');
  await page.click('[data-testid=auth-open]');
  await page.waitForSelector('.auth-modal', { timeout: 5000 });
  await page.locator('.auth-tabs button').nth(1).click();
  const regName = `reg_${tag}`;
  await page.fill('[data-testid=auth-name]', regName);
  await page.fill('[data-testid=auth-pass]', 'secret123');
  await page.click('[data-testid=auth-submit]');
  await page.waitForSelector('[data-testid=pick-hint]', { timeout: 10000 });
  await pickFreeCountry('register');

  // 4) Log out and log back in with the permanent account; country must be restored.
  await page.click('[data-testid=logout-btn]');
  await page.click('[data-testid=auth-open]');
  await page.waitForSelector('.auth-modal', { timeout: 5000 });
  await page.locator('.auth-tabs button').nth(0).click();
  await page.fill('[data-testid=auth-name]', regName);
  await page.fill('[data-testid=auth-pass]', 'secret123');
  await page.click('[data-testid=auth-submit]');
  await page.waitForSelector('[data-testid=resources]', { timeout: 12000 });
  ok('login restores owned country and map HUD', (await page.locator('[data-testid=resources]').innerText()).length > 4);

  // 5) Bad login error must be specific and actionable (not generic placeholder).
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

  // 6) Free Bhutan/Nepal (reported broken by player test) pick cleanly via API,
  //    and a taken country returns the specific country_taken reason (never generic).
  const freeSmall = [];
  const viewNow = await snapshot();
  for (const code of ['BTN', 'NPL', 'IRN']) {
    const cid = pickMeta.countries.findIndex((c) => c.id === code);
    if (cid >= 0 && viewNow?.countries?.[cid]?.is_ai && !viewNow.countries[cid].username) freeSmall.push({ code, cid });
  }
  const smallGuest = await api('/api/auth/guest', { body: { name: `small_${tag}` } });
  ok('fresh guest for small-country pick test', smallGuest.status === 200 && !!smallGuest.data?.token);
  let pickedSmall = 0;
  for (const item of freeSmall) {
    const g = await api('/api/auth/guest', { body: { name: `pick_${item.code}_${tag}` } });
    const pr = await api('/api/world/pick', { token: g.data?.token, body: { cid: item.cid } });
    ok(`free ${item.code} picks without generic error`, pr.status === 200 && pr.data?.ok === true, JSON.stringify(pr.data));
    if (pr.status === 200) pickedSmall++;
    if (g.data?.token) await api('/api/auth/logout', { token: g.data.token, body: {} });
  }
  ok('at least one of freed/small countries (BTN/NPL/IRN) is pickable when free', pickedSmall >= 1, `free=${freeSmall.map((x) => x.code).join(',')}`);
  const takenGuest = await api('/api/auth/guest', { body: { name: `taken_${tag}` } });
  const heldByOther = viewNow?.countries?.findIndex((c) => !c.is_ai && c.username, 0);
  if (takenGuest.data?.token && heldByOther !== undefined && heldByOther >= 0) {
    const tr = await api('/api/world/pick', { token: takenGuest.data.token, body: { cid: heldByOther } });
    ok('taking an occupied country returns specific country_taken (not generic)', tr.status === 409 && tr.data?.error === 'country_taken', JSON.stringify(tr.data));
    await api('/api/auth/logout', { token: takenGuest.data.token, body: {} });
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
