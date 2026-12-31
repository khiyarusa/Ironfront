// Stage 1 contracts: separate admin panel API, roles, audit trail, logs and monitoring.
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const ADMIN_USER = process.env.IRONFRONT_ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.IRONFRONT_ADMIN_PASSWORD || 'ci-admin-password-123';
const ADMIN_TOKEN = process.env.IRONFRONT_ADMIN_TOKEN || 'ci-admin-token';
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond, detail });
  if (!cond) console.log(`FAIL ${name} ${detail}`); else console.log(`PASS ${name}`);
};
async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const res = await fetch(BASE + path, {
    method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
    headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, data };
}
const tag = Math.random().toString(36).slice(2, 7);

// Admin login + role hierarchy.
const noAuth = await api('/api/admin/dashboard');
ok('admin API rejects anonymous', noAuth.status === 403);
const login = await api('/api/admin/auth/login', { body: { username: ADMIN_USER, password: ADMIN_PASS } });
ok('admin login returns token + role', login.status === 200 && !!login.data?.token && login.data?.admin?.role === 'owner', JSON.stringify(login.data));
const ownerToken = login.data?.token || '';
const me = await api('/api/admin/me', { token: ownerToken });
ok('admin me works', me.status === 200 && me.data?.admin?.username === ADMIN_USER);
const bad = await api('/api/admin/auth/login', { body: { username: ADMIN_USER, password: 'wrong-password' } });
ok('admin wrong password rejected with clear 401', bad.status === 401 && bad.data?.error === 'bad_credentials');

// Create a moderator and verify role restrictions.
const modName = `mod_${tag}`;
const created = await api('/api/admin/action', {
  token: ownerToken,
  body: { action: 'admin_create', target: modName, reason: 'stage1 role test', confirm: true, params: { username: modName, password: 'moderator-pass-123', role: 'moderator' } },
});
ok('owner creates moderator', created.status === 200 && created.data?.ok === true, JSON.stringify(created.data));
const modLogin = await api('/api/admin/auth/login', { body: { username: modName, password: 'moderator-pass-123' } });
ok('moderator can login', modLogin.status === 200 && modLogin.data?.admin?.role === 'moderator');
const modToken = modLogin.data?.token || '';
const modDash = await api('/api/admin/dashboard', { token: modToken });
ok('moderator can read live dashboard', modDash.status === 200 && modDash.data?.live === true && Array.isArray(modDash.data?.alerts));
const modBan = await api('/api/admin/action', {
  token: modToken,
  body: { action: 'ban', target: `victim_${tag}`, reason: 'should fail', confirm: true, params: {} },
});
ok('moderator cannot ban player', modBan.status === 403, JSON.stringify(modBan.data));

// Dashboard / monitoring fields.
ok('dashboard has live server + db metrics', modDash.data?.server?.db_ok === true && typeof modDash.data?.server?.memory_mb === 'number' && typeof modDash.data?.tick === 'number');
const metrics = await api('/api/admin/metrics', { token: ownerToken });
ok('monitoring metrics endpoint', metrics.status === 200 && Array.isArray(metrics.data?.metrics) && Array.isArray(metrics.data?.alerts));
const world = await api('/api/admin/world?q=Iran', { token: ownerToken });
ok('world admin search', world.status === 200 && Array.isArray(world.data?.countries) && world.data.countries.some((c) => c.id === 'IRN' || c.fa.includes('ایران')));
const back = await api('/api/admin/backups', { token: ownerToken });
ok('backups list is mysql', back.status === 200 && back.data?.engine === 'mysql' && Array.isArray(back.data?.backups));
const ac = await api('/api/admin/anticheat', { token: ownerToken });
ok('anti-cheat endpoint', ac.status === 200 && Array.isArray(ac.data?.anomalies) && Array.isArray(ac.data?.bans));

// Sensitive action requires confirm + reason, works with them and is audited.
const pre = await api('/api/admin/action', {
  token: ownerToken,
  body: { action: 'broadcast', target: 'all', reason: '', confirm: false, params: { text: 'x' } },
});
ok('sensitive action needs confirm', pre.status === 400 && pre.data?.error === 'confirm_required');
const noReason = await api('/api/admin/action', {
  token: ownerToken,
  body: { action: 'broadcast', target: 'all', reason: '', confirm: true, params: { text: 'x' } },
});
ok('sensitive action needs reason', noReason.status === 400 && noReason.data?.error === 'reason_required');
const comp = await api('/api/admin/action', {
  token: ownerToken,
  body: { action: 'economy_edit', target: 'world', reason: `stage1 econ ${tag}`, confirm: true, params: { oil_price: 71.5 } },
});
ok('owner economy edit with confirmation', comp.status === 200 && comp.data?.ok === true);
const audit = await api(basePath('/api/admin/audit') + `?q=${encodeURIComponent(tag)}`, { token: ownerToken });
ok('sensitive action audited with before/after', audit.status === 200 && audit.data?.audit?.some((a) => a.action === 'economy_edit' && a.ok && a.before_json && a.after_json));
function basePath(p) { return p; }

// Player search, order log search, ban + notifications.
const guestRoute = await api('/api/auth/guest', { body: { name: `s1_${tag}` } });
ok('guest auth endpoint removed', guestRoute.status === 404, `status=${guestRoute.status}`);
const target = `s1_${tag}`;
const playerReg = await api('/api/auth/register', { body: { username: target, password: 'secret123' } });
ok('registered player for admin test', playerReg.status === 200 && !!playerReg.data?.token && !('guest' in (playerReg.data?.user || {})));
const ban = await api('/api/admin/action', {
  token: ownerToken,
  body: { action: 'ban', target, reason: `stage1 ban ${tag}`, confirm: true, params: { duration_hours: 1 } },
});
ok('owner bans player', ban.status === 200 && ban.data?.ok === true, JSON.stringify(ban.data));
const players = await api(`/api/admin/players?q=${encodeURIComponent(target)}`, { token: ownerToken });
ok('players search finds banned player', players.status === 200 && players.data?.players?.some((p) => p.username === target && p.bans.some((b) => b.kind === 'ban')));
const detail = await api(`/api/admin/player/${encodeURIComponent(target)}`, { token: ownerToken });
ok('player detail has sessions/bans/orders', detail.status === 200 && detail.data?.username === target && Array.isArray(detail.data?.bans) && Array.isArray(detail.data?.sessions));
const unban = await api('/api/admin/action', {
  token: ownerToken,
  body: { action: 'unban', target, reason: `stage1 unban ${tag}`, confirm: true, params: {} },
});
ok('owner unbans player', unban.status === 200 && unban.data?.ok === true);
const orders = await api(`/api/admin/orders?q=${encodeURIComponent(tag)}`, { token: ownerToken });
ok('orders log searchable', orders.status === 200 && Array.isArray(orders.data?.orders));
const events = await api('/api/admin/events', { token: ownerToken });
ok('events log readable', events.status === 200 && Array.isArray(events.data?.events));

// Maintenance toggle owner-only and restored.
const maint = await api('/api/admin/action', {
  token: ownerToken,
  body: { action: 'maintenance', target: 'server', reason: 'stage1 check', confirm: true, params: { on: false } },
});
ok('maintenance action works', maint.status === 200 && maint.data?.ok === true);

// Backup via new admin action and log marker.
const bak = await api('/api/admin/action', {
  token: ownerToken, body: { action: 'backup', target: 'db', reason: 'stage1 check', confirm: true, params: {} },
});
ok('admin backup action creates dump + sha256', bak.status === 200 && bak.data?.ok === true && bak.data?.bytes > 1000 && bak.data?.sha256?.length === 64);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} stage1 checks passed`);
if (failed.length) process.exit(1);
console.log('STAGE1_OK');
