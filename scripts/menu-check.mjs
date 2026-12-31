// Live menu contract on mobile + desktop and fa/en: real motion, layered living
// background, designed SVG iconography (no emoji template), locked prerequisites that
// explain the reason and route to the unlock step, and unlocked gameplay menus.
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
const guestRoute = await api('/api/auth/guest', { body: { name: `menu_${tag}` } });
const playerReg = await api('/api/auth/register', { body: { username: `menu_${tag}`, password: 'secret123' } });
const token = playerReg.data?.token;
let pickedCid = null;
if (token) {
  const snap = await api('/api/world/snapshot', { token });
  const free = (snap.data?.view?.countries || []).map((c, i) => ({ ...c, i })).filter((c) => c.is_ai && !c.username);
  const choice = free.find((c) => meta.countries[c.i]?.provinceCount >= 12 && meta.countries[c.i]?.provinceCount <= 45) || free[0];
  if (choice) {
    const r = await api('/api/world/pick', { token, body: { cid: choice.i } });
    if (r.status === 200) pickedCid = choice.i;
  }
}
const browser = await chromium.launch({ headless: true });
const devices = [
  { name: 'mobile', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, dpr: 2 },
  { name: 'desktop', viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, dpr: 1 },
];
try {
  for (const device of devices) {
    for (const lang of ['fa', 'en']) {
      const ctx = await browser.newContext({ viewport: device.viewport, isMobile: device.isMobile, hasTouch: device.hasTouch, deviceScaleFactor: device.dpr });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
      if (lang === 'en') { await page.click('[data-testid=lang-toggle]'); }
      // Auth live menu.
      await page.click('[data-testid=auth-open]');
      await page.waitForSelector('.auth-modal', { timeout: 5000 });
      await page.waitForTimeout(300);
      const auth = await page.evaluate(() => {
        const root = document.querySelector('.auth-modal');
        const backdrop = document.querySelector('.live-backdrop');
        const text = root?.textContent || '';
        const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(text);
        const anims = document.getAnimations();
        return {
          svgs: root?.querySelectorAll('svg').length || 0,
          layers: backdrop?.querySelectorAll('.lb-orb, .lb-map, .lb-scan').length || 0,
          animatedEls: anims.filter((a) => a.playState === 'running').length,
          emoji,
          shellAnim: root ? getComputedStyle(root).animationName : '',
          guestControls: root?.querySelectorAll('[data-testid=auth-guest], [data-testid=auth-guest-name]').length || 0,
          guestText: /مهمان|\bguest\b/i.test(text),
        };
      });
      ok(`${device.name}/${lang}: no guest entry in UI`, guestRoute.status === 404 && auth.guestControls === 0 && !auth.guestText, `route=${guestRoute.status} controls=${auth.guestControls}`);
      ok(`${device.name}/${lang}: auth menu has living background + real motion`, auth.layers >= 5 && auth.animatedEls >= 4 && auth.shellAnim !== 'none', JSON.stringify(auth));
      ok(`${device.name}/${lang}: auth menu uses designed SVG marks, no emoji template`, auth.svgs >= 5 && !auth.emoji, `svgs=${auth.svgs} emoji=${auth.emoji}`);
      await page.click('[data-testid=auth-close]');
      await page.waitForTimeout(150);
      // Locked hub prerequisite.
      await page.click('[data-testid=menu-open]');
      await page.waitForSelector('.hub-panel', { timeout: 5000 });
      await page.waitForTimeout(250);
      const hub = await page.evaluate(() => {
        const root = document.querySelector('.hub-panel');
        const text = root?.textContent || '';
        const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(text);
        const cards = [...(root?.querySelectorAll('.q-card') || [])];
        return {
          svgs: root?.querySelectorAll('svg').length || 0,
          animatedEls: document.getAnimations().filter((a) => a.playState === 'running').length,
          locked: cards.filter((c) => c.classList.contains('locked')).length,
          cards: cards.length,
          emoji,
          maps: root?.querySelectorAll('.hub-map use').length || 0,
        };
      });
      ok(`${device.name}/${lang}: hub menu live background/motion + designed marks`, hub.svgs >= 6 && hub.animatedEls >= 3 && hub.maps >= 3 && !hub.emoji, JSON.stringify(hub));
      ok(`${device.name}/${lang}: hub shows all cards with clear locked prerequisites when logged out`, hub.cards >= 10 && hub.locked >= 5, `cards=${hub.cards} locked=${hub.locked}`);
      await page.click('[data-testid=q-diplomacy]');
      await page.waitForSelector('.auth-modal', { timeout: 5000 });
      ok(`${device.name}/${lang}: locked card routes to login prerequisite`, await page.locator('.auth-modal').isVisible());
      await page.click('[data-testid=auth-close]');
      if (token && pickedCid !== null) {
        await page.evaluate((t) => { try { localStorage.setItem('ironfront_token_v2', t); localStorage.setItem('ironfront_tutorial_done', '1'); } catch {} }, token);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
        await page.waitForFunction(() => window.__ironfrontMap?.view?.your_country !== null, null, { timeout: 15000 }).catch(() => {});
        if (lang === 'en') { await page.click('[data-testid=lang-toggle]'); }
        await page.click('[data-testid=menu-open]');
        await page.waitForSelector('.hub-panel', { timeout: 5000 });
        await page.waitForTimeout(250);
        const unlocked = await page.locator('[data-testid=q-diplomacy]').evaluate((el) => !el.classList.contains('locked'));
        ok(`${device.name}/${lang}: owning a country unlocks gameplay menus`, unlocked);
        await page.click('[data-testid=q-diplomacy]');
        await page.waitForSelector('[data-testid=diplomacy-panel]', { timeout: 5000 });
        ok(`${device.name}/${lang}: unlocked menu opens its real panel`, await page.locator('[data-testid=diplomacy-panel]').isVisible());
        await page.click('[data-testid=close-diplomacy]');
      }
      ok(`${device.name}/${lang}: no page errors in menus`, errors.length === 0, errors.slice(0, 2).join(' | '));
      await ctx.close();
    }
  }
} catch (e) {
  ok('menu checks completed', false, e?.message || String(e));
}
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} menu checks passed`);
if (failed.length) process.exit(1);
console.log('MENU_CHECK_OK');
process.exit(0);
