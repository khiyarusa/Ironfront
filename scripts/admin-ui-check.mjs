// Admin panel browser contract on desktop + mobile and fa/en.
import { chromium } from '../client/node_modules/playwright/index.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const ADMIN_USER = process.env.IRONFRONT_ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.IRONFRONT_ADMIN_PASSWORD || 'ci-admin-password-123';
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond, detail });
  if (!cond) console.log(`FAIL ${name} ${detail}`); else console.log(`PASS ${name}`);
};
const browser = await chromium.launch({ headless: true });
try {
  for (const device of [
    { name: 'desktop', viewport: { width: 1366, height: 900 }, isMobile: false },
    { name: 'mobile', viewport: { width: 390, height: 844 }, isMobile: true },
  ]) {
    for (const lang of ['fa', 'en']) {
      const ctx = await browser.newContext({ viewport: device.viewport, isMobile: device.isMobile, hasTouch: device.isMobile, deviceScaleFactor: device.isMobile ? 2 : 1 });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await page.addInitScript((l) => { try { localStorage.setItem('ironfront_admin_lang', l); } catch {} }, lang);
      const res = await page.goto(BASE + '/admin', { waitUntil: 'networkidle' });
      ok(`${device.name}/${lang}: admin page served`, res.status() === 200 && await page.locator('.login-card').isVisible());
      ok(`${device.name}/${lang}: direction/language applied`, (await page.evaluate(() => document.documentElement.lang)) === lang && (await page.evaluate(() => document.documentElement.dir)) === (lang === 'fa' ? 'rtl' : 'ltr'));
      await page.fill('.login-card input[type=text]', ADMIN_USER);
      await page.fill('.login-card input[type=password]', ADMIN_PASS);
      await page.click('.login-card .primary-btn');
      await page.waitForSelector('.topbar', { timeout: 15000 });
      await page.waitForTimeout(700);
      ok(`${device.name}/${lang}: live dashboard loads`, (await page.locator('.stat-grid .stat-card').count()) >= 6 && await page.locator('.topbar .status-pill').count() === 1);
      ok(`${device.name}/${lang}: metrics chart rendered`, await page.locator('svg.spark').count() === 1);
      const nav = device.isMobile ? page.locator('.mobile-nav button') : page.locator('.side-nav .nav-item');
      const navCount = await nav.count();
      ok(`${device.name}/${lang}: full 9-section navigation`, navCount === 9, `count=${navCount}`);
      // Walk every section and ensure it renders real content without errors.
      let tabsOk = true;
      const checks = [];
      for (let i = 1; i < navCount; i++) {
        await nav.nth(i).click();
        await page.waitForTimeout(260);
        const textLen = (await page.locator('.content').innerText()).trim().length;
        if (textLen < 20) { tabsOk = false; checks.push(i); }
      }
      ok(`${device.name}/${lang}: all management sections render`, tabsOk, `empty=${checks.join(',')}`);
      // Audit tab (index 3) shows real audit entries.
      await nav.nth(3).click();
      await page.waitForTimeout(300);
      ok(`${device.name}/${lang}: audit log visible`, (await page.locator('.audit-card').count()) >= 1);
      // Players tab: search + sensitive-action confirm modal validation.
      await nav.nth(1).click();
      await page.waitForTimeout(300);
      const firstPlayer = page.locator('tbody tr').first();
      if (await firstPlayer.count()) {
        await firstPlayer.click();
        await page.waitForTimeout(400);
        ok(`${device.name}/${lang}: player detail drawer opens`, await page.locator('.detail-panel').count() === 1);
        await page.locator('.detail-panel .action-row button').first().click();
        await page.waitForSelector('.modal-card', { timeout: 4000 });
        ok(`${device.name}/${lang}: sensitive action asks reason + confirm`, await page.locator('.modal-card').isVisible() && await page.locator('.modal-card textarea').count() === 1);
        await page.locator('.modal-actions .danger-btn').click();
        await page.waitForTimeout(200);
        ok(`${device.name}/${lang}: empty reason blocked with clear message`, await page.locator('.modal-card .form-error').count() === 1);
        await page.locator('.modal-card .modal-head .icon-btn').click();
        await page.waitForTimeout(150);
      }
      // Language toggle works live.
      const langBtn = device.isMobile ? page.locator('.topbar .icon-btn') : page.locator('.side-actions .ghost-btn').first();
      // open settings language from mobile menu not present in topbar; use existing side foot hidden on mobile -> use direct method: reload with storage is enough; skip toggle on mobile.
      if (!device.isMobile) {
        await langBtn.click();
        await page.waitForTimeout(250);
        const newLang = await page.evaluate(() => document.documentElement.lang);
        ok(`${device.name}/${lang}: live language toggle`, newLang !== lang, `new=${newLang}`);
      }
      ok(`${device.name}/${lang}: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
      await ctx.close();
    }
  }
} catch (e) {
  ok('admin UI checks completed', false, e?.message || String(e));
}
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} admin UI checks passed`);
if (failed.length) process.exit(1);
console.log('ADMIN_UI_OK');
process.exit(0);
