// Stage 18 evidence: data refresh/provenance report, health, SQLite backup/checksum, deploy files, runbook.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from '../client/node_modules/playwright/index.mjs';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const ADMIN = process.env.IRONFRONT_ADMIN_TOKEN || 'stage18-admin';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = path.join(root, 'screenshots/stage-18');
fs.mkdirSync(outDir, { recursive: true });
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
const host = await api('/api/auth/guest', { body: { name: `Stage18_${Math.random().toString(36).slice(2, 7)}` } });
if ((await api('/api/world/pick', { token: host.data.token, body: { cid: iran } })).status !== 200) throw new Error('fresh DB required');
const refreshRaw = execFileSync('node', [path.join(root, 'scripts/refresh-world.mjs'), '--out', path.join(outDir, 'data-report.json')], { encoding: 'utf8' });
const dataReport = JSON.parse(fs.readFileSync(path.join(outDir, 'data-report.json'), 'utf8'));
const health = (await api('/api/health')).data;
const backupNo = await api('/api/admin/moderate', { body: { action: 'backup' } });
const backup = await api('/api/admin/moderate', { headers: { 'x-admin-token': ADMIN }, body: { action: 'backup' } });
const backupExists = backup.status === 200 && fs.existsSync(backup.data?.path || '');
const deployFiles = ['deploy/ironfront.service', 'deploy/ironfront.env.example', 'deploy/logrotate-ironfront', 'scripts/healthcheck.sh', 'scripts/backup.sh', 'docs/18-beta-runbook.md', 'data/PROVENANCE.md', 'data/BORDERS.md'];
const checks = {
  iran,
  health,
  backup: { forbiddenWithoutToken: backupNo.status, status: backup.status, path: backup.data?.path, bytes: backup.data?.bytes, sha256: backup.data?.sha256, fileExists: backupExists },
  dataReport: dataReport.checks,
  deployFiles: Object.fromEntries(deployFiles.map((f) => [f, fs.existsSync(path.join(root, f))])),
  noTurnState: !('turn' in health),
};
if (health.status !== 'ok' || health.db !== 'ok') throw new Error('health not ok: ' + JSON.stringify(health));
if (backup.status !== 200 || !backupExists || backup.data.bytes <= 0 || backup.data.sha256.length !== 64) throw new Error('backup failed: ' + JSON.stringify(checks.backup));
if (!Object.values(checks.deployFiles).every(Boolean)) throw new Error('deploy file missing');
if (!dataReport.checks.checksumsOk || dataReport.checks.countries !== 258 || dataReport.checks.provinces !== 4596) throw new Error('data report failed');
const browser = await chromium.launch({ headless: true });
const errors = [];
async function makePage(kind, lang) {
  const mobile = kind === 'mobile';
  const ctx = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  await ctx.addInitScript(({ tok }) => { localStorage.setItem('ironfront_token_v2', tok); localStorage.setItem('ironfront_tutorial_done', '1'); }, { tok: host.data.token });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('.loading-overlay', { state: 'detached', timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => window.__ironfrontWorld?.loaded?.detail === true, null, { timeout: 45000 });
  await page.waitForFunction(({ cid }) => window.__ironfrontMap?.view?.your_country === cid, { cid: iran }, { timeout: 12000 });
  if (lang === 'en') { await page.click('[data-testid=lang-toggle]'); await page.waitForTimeout(250); }
  if (!mobile) {
    await page.click('.about-btn');
    await page.waitForSelector('.about-stats', { timeout: 4000 });
  } else {
    await page.evaluate(() => window.__ironfrontMap.fitWorld(false));
  }
  await page.waitForTimeout(200);
  const seen = await page.evaluate(() => ({
    aboutStats: document.querySelectorAll('.about-stats span').length,
    attribution: (document.querySelector('.modal')?.textContent || '').includes('Natural Earth'),
    lang: document.documentElement.lang,
    mapVisible: !!document.querySelector('canvas'),
    countries: document.querySelector('.about-stats')?.textContent?.includes('258') || window.__ironfrontWorld?.meta?.countries?.length,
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
console.log('STAGE18_OK', JSON.stringify({ health, backup: { bytes: checks.backup.bytes, sha: checks.backup.sha256.slice(0, 12), exists: backupExists }, data: dataReport.checks }));
process.exit(0);
