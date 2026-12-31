// Player-facing text audit: no development/test/internal/guest text anywhere visible,
// errors are human and actionable, and guest auth is absent from UI + API.
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond, detail });
  if (!cond) console.log(`FAIL ${name} ${detail}`); else console.log(`PASS ${name}`);
};
async function api(pathname, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const r = await fetch(BASE + pathname, { method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
const banned = [
  /\bstage\s*\d*\b/i, /\bCI\b/, /\bagent\b/i, /\bdebug\b/i, /\btestid\b/i, /\bshot_[a-z0-9_]*\b/i,
  /\bv?2\.0\.0\b/i, /\bPWA\b/, /\bguest\b/i, /مهمان/, /دیتابیس/, /دیباگ/, /آزمون/, /تست\b/,
  /نسخه\s*داخلی/, /خطا\.\s*دوباره\s*بزن/, /Error\.\s*Try again/i, /localhost/, /127\.0\.0\.1/,
];
const bannedHits = (text) => banned.filter((r) => r.test(text)).map((r) => String(r));
const tag = Math.random().toString(36).slice(2, 7);
const meta = await (await fetch(BASE + '/world/meta.json')).json();
const guestRoute = await api('/api/auth/guest', { body: { name: `nope_${tag}` } });
ok('guest API endpoint is absent (404)', guestRoute.status === 404, `status=${guestRoute.status}`);
const reg = await api('/api/auth/register', { body: { username: `text_${tag}`, password: 'secret123' } });
const token = reg.data?.token;
const snap = token ? await api('/api/world/snapshot', { token }) : { data: null };
const free = (snap.data?.view?.countries || []).map((c, i) => ({ ...c, i })).filter((c) => c.is_ai && !c.username && meta.countries[c.i]);
const choice = free.find((c) => meta.countries[c.i].provinceCount >= 12 && meta.countries[c.i].provinceCount <= 45) || free[0];
if (choice) await api('/api/world/pick', { token, body: { cid: choice.i } });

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
      const texts = [];
      const collect = async (label) => {
        const t = await page.evaluate(() => {
          const chat = document.querySelector('.chat-messages');
          const prev = chat ? chat.textContent : null;
          if (chat) chat.textContent = '';
          const out = document.body.innerText || '';
          if (chat && prev !== null) chat.textContent = prev;
          return out;
        });
        texts.push({ label, text: t });
      };
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 50000 });
      if (lang === 'en') await page.click('[data-testid=lang-toggle]');
      const prefix = `${device.name}/${lang}`;
      await collect('map');
      // Auth menu (logged out + logged in after clearing token).
      await page.evaluate(() => { try { localStorage.removeItem('ironfront_token_v2'); } catch {} });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 50000 });
      if (lang === 'en') await page.click('[data-testid=lang-toggle]');
      await page.click('[data-testid=auth-open]');
      await page.waitForSelector('.auth-modal', { timeout: 5000 });
      await collect('auth');
      const guestUi = await page.evaluate(() => ({
        controls: document.querySelectorAll('[data-testid=auth-guest], [data-testid=auth-guest-name], .guest-box, .live-guest').length,
        guestText: /مهمان|\bguest\b/i.test(document.querySelector('.auth-modal')?.textContent || ''),
      }));
      ok(`${prefix}: no guest UI in auth`, guestUi.controls === 0 && !guestUi.guestText, JSON.stringify(guestUi));
      // Bad login error is human + actionable.
      await page.fill('[data-testid=auth-name]', `nouser_${tag}`);
      await page.fill('[data-testid=auth-pass]', 'wrong');
      await page.click('[data-testid=auth-submit]');
      await page.waitForSelector('[data-testid=auth-error]', { timeout: 5000 });
      const errText = await page.locator('[data-testid=auth-error]').innerText();
      await collect('auth-error');
      ok(`${prefix}: auth error is specific and actionable`, errText.length > 8 && /درست نیست|Wrong/.test(errText), errText);
      await page.click('[data-testid=auth-close]');
      // Logged-out hub.
      await page.click('[data-testid=menu-open]');
      await page.waitForSelector('.hub-panel', { timeout: 5000 });
      await collect('hub-logged-out');
      await page.click('.hub-close');
      // Logged-in map + panels.
      await page.evaluate((t) => { try { localStorage.setItem('ironfront_token_v2', t); localStorage.setItem('ironfront_tutorial_done', '1'); } catch {} }, token);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 50000 });
      await page.waitForFunction(() => window.__ironfrontMap?.view?.your_country !== null, null, { timeout: 15000 });
      if (lang === 'en') await page.click('[data-testid=lang-toggle]');
      await collect('game-map');
      await page.click('[data-testid=menu-open]');
      await page.waitForSelector('.hub-panel', { timeout: 5000 });
      await collect('hub');
      for (const [testid, sel] of [
        ['q-about', '.modal'], ['q-layers', '[data-testid=layers-panel]'], ['q-search', '[data-testid=search-panel]'],
        ['q-diplomacy', '[data-testid=diplomacy-panel]'], ['q-tech', '[data-testid=tech-panel]'], ['q-plans', '[data-testid=plans-panel]'],
        ['q-chat', '[data-testid=chat-panel]'], ['q-profile', '[data-testid=profile-panel]'], ['q-replay', '[data-testid=replay-panel]'],
      ]) {
        await page.evaluate(() => { document.querySelector('.hub-close')?.click(); });
        await page.waitForTimeout(130);
        await page.evaluate(() => { const el = document.querySelector('[data-testid=menu-open]'); if (el) el.click(); });
        await page.waitForSelector('.hub-panel', { timeout: 5000 });
        await page.waitForTimeout(80);
        await page.evaluate((id) => { const el = document.querySelector(`[data-testid=${id}]`); if (el) el.click(); }, testid);
        await page.waitForSelector(sel, { timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(160);
        await collect(testid);
        // close anything still open
        await page.evaluate(() => {
          for (const q of ['[data-testid=close-diplomacy]', '.modal-close', '[data-testid=province-card] .close-btn', '.search-wrap .x-btn']) {
            document.querySelector(q)?.click();
          }
          const lp = document.querySelector('[data-testid=layers-panel]');
          if (lp) document.querySelector('[data-testid=layers-toggle]')?.click();
          for (const q of ['[data-testid=tech-panel] .x-btn', '[data-testid=plans-panel] .x-btn', '[data-testid=chat-panel] .x-btn', '[data-testid=profile-panel] .x-btn', '[data-testid=replay-panel] .x-btn']) document.querySelector(q)?.click();
        });
        await page.waitForTimeout(120);
      }
      const allText = texts.map((t) => t.text).join('\n');
      const hits = bannedHits(allText);
      ok(`${prefix}: visible player text has no internal/dev/test/guest wording`, hits.length === 0, hits.join(', ') + ' :: ' + texts.filter((t) => bannedHits(t.text).length).map((t) => t.label + ':' + bannedHits(t.text).join(',')).slice(0, 5).join(' | '));
      // Emoji in menus check (designed SVG marks only).
      const emojiInMenu = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(allText);
      ok(`${prefix}: player text/menus use designed marks not emoji`, !emojiInMenu, emojiInMenu ? 'emoji found' : '');
      await ctx.close();
    }
  }
} catch (e) {
  ok('text audit completed', false, e?.stack || String(e));
}
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} text audit checks passed`);
if (failed.length) process.exit(1);
console.log('TEXT_AUDIT_OK');
process.exit(0);
