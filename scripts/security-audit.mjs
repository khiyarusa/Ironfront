// Security audit: headers, auth validation, rate limiting, malformed payloads, dependency inventory.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outPath = process.argv[2] || path.join(root, 'screenshots/stage-17/security.json');
async function req(p, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.raw !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(BASE + p, { method: opts.method || (opts.body !== undefined || opts.raw !== undefined ? 'POST' : 'GET'), headers, body: opts.raw !== undefined ? opts.raw : opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  let data = null; try { data = await res.json(); } catch { data = null; }
  return { status: res.status, headers: res.headers, data };
}
const tag = Math.random().toString(36).slice(2, 7);
const xff = `10.${Math.floor(Math.random() * 200) + 1}.${Math.floor(Math.random() * 200) + 1}.${Math.floor(Math.random() * 200) + 1}`;
const checks = {};
const health = await req('/api/health');
checks.headers = {
  nosniff: health.headers.get('x-content-type-options') === 'nosniff',
  frame: health.headers.get('x-frame-options') === 'DENY',
  referrer: !!health.headers.get('referrer-policy'),
  permissions: !!health.headers.get('permissions-policy'),
  sharedMarker: health.headers.get('x-ironfront-world') === 'shared',
};
checks.adminForbidden = (await req('/api/admin/overview')).status === 403;
checks.weakPasswordRejected = (await req('/api/auth/register', { headers: { 'x-forwarded-for': xff }, body: { username: `sec_${tag}`, password: '1' } })).status === 400;
const user = `sec_${tag}_u`;
const reg = await req('/api/auth/register', { headers: { 'x-forwarded-for': xff }, body: { username: user, password: 'secret123' } });
checks.registerOk = reg.status === 200 && !!reg.data.token;
checks.duplicateRejected = (await req('/api/auth/register', { headers: { 'x-forwarded-for': xff }, body: { username: user, password: 'secret123' } })).status === 409;
checks.badLoginRejected = (await req('/api/auth/login', { headers: { 'x-forwarded-for': xff }, body: { username: user, password: 'wrongpass' } })).status === 401;
const malformed = await req('/api/auth/register', { headers: { 'x-forwarded-for': xff }, raw: '{bad json' });
checks.malformedJsonRejected = malformed.status >= 400 && malformed.status < 500;
let limited = 0;
for (let i = 0; i < 35; i++) {
  const r = await req('/api/auth/login', { headers: { 'x-forwarded-for': xff }, body: { username: `nobody_${tag}_${i}`, password: 'wrongpass' } });
  if (r.status === 429) limited++;
}
checks.rateLimit = { limitedResponses: limited, ok: limited >= 1 };
let npmAudit = null;
try {
  const raw = execFileSync('npm', ['audit', '--json', '--prefix', path.join(root, 'client')], { encoding: 'utf8', timeout: 15000 });
  npmAudit = JSON.parse(raw);
} catch (e) {
  try { npmAudit = JSON.parse(e.stdout || '{}'); } catch { npmAudit = { error: 'audit unavailable' }; }
}
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'client/package.json'), 'utf8'));
const cargo = fs.readFileSync(path.join(root, 'server/Cargo.toml'), 'utf8');
const deps = [...cargo.matchAll(/^([a-z0-9_-]+)\s*=\s*\{?\s*"([^"]+)"/gm)].map((m) => `${m[1]} ${m[2]}`);
const report = {
  checks,
  dependencies: {
    client: Object.fromEntries(Object.entries(pkg.devDependencies || {})),
    server: deps,
    npmAudit: npmAudit?.metadata?.vulnerabilities || npmAudit || null,
  },
};
const ok = checks.headers.nosniff && checks.headers.frame && checks.headers.referrer && checks.adminForbidden && checks.weakPasswordRejected && checks.registerOk && checks.duplicateRejected && checks.badLoginRejected && checks.malformedJsonRejected && checks.rateLimit.ok;
report.ok = ok;
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (!ok) { console.error('SECURITY_FAIL'); process.exit(1); }
console.log('SECURITY_OK');
process.exit(0);
