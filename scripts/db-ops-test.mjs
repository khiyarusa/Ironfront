// Stage 1 DB operations proof: SQLite -> MySQL migration, persistent sessions/bans across
// restart, standard mysqldump backup, restore of that dump, and transfer to a second database.
// Usage: node scripts/db-ops-test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SERVER_BIN = process.env.IRONFRONT_SERVER_BIN || path.join(ROOT, 'server/target/release/ironfront-server');
const MIGRATE_BIN = process.env.IRONFRONT_MIGRATE_BIN || path.join(ROOT, 'server/target/release/migrate-sqlite');
const DB_URL = process.env.IRONFRONT_DB_URL;
const TRANSFER_URL = process.env.IRONFRONT_TRANSFER_DB_URL;
const PORT = Number(process.env.DB_OPS_PORT || 18190);
const TRANSFER_PORT = PORT + 1;
const WORK = process.env.DB_OPS_WORK || '/tmp/opencode/ironfront-db-ops';
const ADMIN_USER = process.env.IRONFRONT_ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.IRONFRONT_ADMIN_PASSWORD || 'admin-password-123';
const ADMIN_TOKEN = process.env.IRONFRONT_ADMIN_TOKEN || 'db-ops-admin-token';

if (!DB_URL || !TRANSFER_URL) {
  console.error('IRONFRONT_DB_URL and IRONFRONT_TRANSFER_DB_URL are required');
  process.exit(2);
}

function parseUrl(u) {
  const m = u.match(/^mysql:\/\/([^:@/]+)(?::([^@/]*))?@([^:/]+)(?::(\d+))?\/(.+)$/);
  if (!m) throw new Error('bad mysql url');
  return { user: m[1], pass: m[2] || '', host: m[3], port: m[4] || '3306', db: m[5] };
}
const src = parseUrl(DB_URL);
const dst = parseUrl(TRANSFER_URL);
const mysqlEnv = (cfg) => ({ ...process.env, MYSQL_PWD: cfg.pass });
function mysql(cfg, args, input) {
  const res = spawnSync('mysql', [
    '--skip-ssl', `--host=${cfg.host}`, `--port=${cfg.port}`, `--user=${cfg.user}`,
    '--default-character-set=utf8mb4', ...args,
  ], { env: mysqlEnv(cfg), input, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`mysql failed: ${res.stderr}`);
  return res.stdout;
}
function resetDb(cfg) {
  mysql(cfg, ['-e', `DROP DATABASE IF EXISTS \`${cfg.db}\`; CREATE DATABASE \`${cfg.db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`]);
}
function run(cmd, args, env = {}) {
  const res = spawnSync(cmd, args, { env: { ...process.env, ...env }, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`${cmd} failed: ${res.stderr}\n${res.stdout}`);
  return res.stdout.trim();
}
const TABLES = ['users', 'sessions', 'countries', 'provinces', 'units', 'wars', 'orders_log', 'chat', 'events', 'alliances', 'seasons', 'admin_audit', 'bans', 'notifications'];
function counts(cfg) {
  const out = {};
  for (const t of TABLES) {
    const v = mysql(cfg, ['-N', '-B', cfg.db, '-e', `SELECT COUNT(*) FROM ${t}`]).trim();
    out[t] = Number(v);
  }
  return out;
}
async function waitHealth(base) {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(base + '/api/health');
      if (r.ok && (await r.json()).db === 'ok') return await (await fetch(base + '/api/health')).json();
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server health timeout ' + base);
}
function startServer(cfg, port, logfile) {
  const out = fs.openSync(logfile, 'w');
  const child = spawn(SERVER_BIN, [], {
    cwd: ROOT,
    env: {
      ...process.env,
      IRONFRONT_DB_URL: `mysql://${cfg.user}${cfg.pass ? ':' + cfg.pass : ''}@${cfg.host}:${cfg.port}/${cfg.db}`,
      PORT: String(port), BIND: '127.0.0.1',
      IRONFRONT_ADMIN_TOKEN: ADMIN_TOKEN,
      IRONFRONT_ADMIN_USER: ADMIN_USER,
      IRONFRONT_ADMIN_PASSWORD: ADMIN_PASS,
      IRONFRONT_BACKUP_DIR: path.join(WORK, 'backups'),
      IRONFRONT_TICK_MS: '120',
      IRONFRONT_BACKUP_FIRST_SECS: '1',
      IRONFRONT_BACKUP_INTERVAL_SECS: '300',
      IRONFRONT_GUEST_RELEASE_HOURS: '0',
    },
    stdio: ['ignore', out, out],
  });
  child.on('exit', () => { try { fs.closeSync(out); } catch {} });
  return child;
}
async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolve(); }, 3000);
    child.once('exit', () => { clearTimeout(t); resolve(); });
  });
}
async function api(base, p, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const r = await fetch(base + p, {
    method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
    headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
function assert(cond, msg) { if (!cond) throw new Error('ASSERT: ' + msg); }
const results = {};
let child = null;
try {
  fs.mkdirSync(WORK, { recursive: true });
  fs.rmSync(path.join(WORK, 'backups'), { recursive: true, force: true });
  const fixture = path.join(WORK, 'v1-fixture.db');
  const dumpFile = path.join(WORK, 'transfer-dump.sql');
  const base = `http://127.0.0.1:${PORT}`;
  const base2 = `http://127.0.0.1:${TRANSFER_PORT}`;

  resetDb(src);
  resetDb(dst);
  run(MIGRATE_BIN, ['--make-fixture', fixture]);
  const dry = JSON.parse(run(MIGRATE_BIN, ['--sqlite', fixture, '--dry-run'], { IRONFRONT_DB_URL: DB_URL }));
  assert(dry.users_to_migrate === 2 && dry.world_snapshot === true, 'fixture dry run');
  const mig = JSON.parse(run(MIGRATE_BIN, ['--sqlite', fixture], { IRONFRONT_DB_URL: DB_URL }));
  assert(mig.migrated === true && mig.users_imported === 2, 'migration imported users');
  assert(mig.sessions_imported === 1, 'migration imported sessions');
  const c1 = counts(src);
  assert(c1.users === 2 && c1.sessions === 1 && c1.countries === 258 && c1.provinces === 4596 && c1.units > 100, 'migrated counts');
  results.migration = { users: c1.users, sessions: c1.sessions, countries: c1.countries, provinces: c1.provinces, units: c1.units };

  child = startServer(src, PORT, path.join(WORK, 'server-a.log'));
  const health1 = await waitHealth(base);
  assert(health1.engine === 'mysql', 'mysql engine in health');
  // Automatic scheduled backup (1s initial delay in this test profile).
  let autoBackupFile = null;
  for (let i = 0; i < 150 && !autoBackupFile; i++) {
    await new Promise((r) => setTimeout(r, 200));
    const dir = path.join(WORK, 'backups');
    if (fs.existsSync(dir)) {
      const f = fs.readdirSync(dir).find((n) => /^ironfront-\d+\.sql$/.test(n));
      if (f) autoBackupFile = path.join(dir, f);
    }
  }
  assert(autoBackupFile && fs.statSync(autoBackupFile).size > 1000, 'automatic backup loop creates sql dump');
  results.automatic_backup = { file: path.basename(autoBackupFile), bytes: fs.statSync(autoBackupFile).size };
  // Migrated v1 session must still authenticate.
  const migratedMe = await api(base, '/api/me', { token: 'fixture_session_token_000000000000000000000000000000000000' });
  assert(migratedMe.status === 200 && migratedMe.data.user.username === 'sara', 'migrated v1 session works');

  const tag = Math.random().toString(36).slice(2, 7);
  const g = await api(base, '/api/auth/guest', { body: { name: `persist_${tag}` } });
  assert(g.status === 200 && g.data.token, 'guest login');
  const meta = await (await fetch(base + '/world/meta.json')).json();
  const freeCid = meta.countries.findIndex((c) => c.id === 'BRA');
  const pick = await api(base, '/api/world/pick', { token: g.data.token, body: { cid: freeCid } });
  assert(pick.status === 200 && pick.data.ok === true, 'pick free country');
  const victim = await api(base, '/api/auth/guest', { body: { name: `ban_${tag}` } });
  assert(victim.status === 200, 'victim guest');
  const adminLogin = await api(base, '/api/admin/auth/login', { body: { username: ADMIN_USER, password: ADMIN_PASS } });
  assert(adminLogin.status === 200 && adminLogin.data.token, 'admin login');
  const adminToken = adminLogin.data.token;
  const ban = await api(base, '/api/admin/action', {
    token: adminToken,
    body: { action: 'ban', target: `ban_${tag}`, reason: 'db-ops persistence test', confirm: true, params: { duration_hours: 2 } },
  });
  assert(ban.status === 200 && ban.data.ok === true, 'admin ban action');
  const tickBefore = await api(base, '/api/world/stats');

  // Restart the server: sessions, picked country, ban and audit must survive.
  await stopServer(child);
  child = startServer(src, PORT, path.join(WORK, 'server-b.log'));
  await waitHealth(base);
  const meAfter = await api(base, '/api/me', { token: g.data.token });
  assert(meAfter.status === 200 && meAfter.data.user.username === `persist_${tag}`, 'session survives restart');
  const snapAfter = await api(base, '/api/world/snapshot', { token: g.data.token });
  assert(snapAfter.status === 200 && snapAfter.data.view.your_country === freeCid, 'country pick survives restart');
  const player = await api(base, `/api/admin/player/ban_${tag}`, { token: adminToken });
  assert(player.status === 200 && player.data.bans.some((b) => b.kind === 'ban' && b.active), 'ban survives restart');
  const audit = await api(base, '/api/admin/audit?q=db-ops', { token: adminToken });
  assert(audit.status === 200 && audit.data.audit.length >= 1 && audit.data.audit[0].ok === true, 'audit log persisted');
  const orders = await api(base, `/api/admin/orders?q=persist_${tag}`, { token: adminToken });
  assert(orders.status === 200 && orders.data.orders.length >= 1, 'order log queryable');
  results.restart = { session: true, country_pick: true, ban: true, audit: true, orders: true, tick: tickBefore.data.tick };

  // Guest logout releases the country immediately; orphaned guest session is released on restart.
  const leaver = await api(base, '/api/auth/guest', { body: { name: `leave_${tag}` } });
  assert(leaver.status === 200 && leaver.data.token, 'leaver guest');
  const mex = meta.countries.findIndex((c) => c.id === 'MEX');
  const leavePick = await api(base, '/api/world/pick', { token: leaver.data.token, body: { cid: mex } });
  assert(leavePick.status === 200 && leavePick.data.ok === true, 'leaver picks MEX');
  const leaveOut = await api(base, '/api/auth/logout', { token: leaver.data.token, body: {} });
  assert(leaveOut.status === 200 && leaveOut.data.ok === true, 'guest logout');
  const nextGuest = await api(base, '/api/auth/guest', { body: { name: `next_${tag}` } });
  const mexAgain = await api(base, '/api/world/pick', { token: nextGuest.data.token, body: { cid: mex } });
  assert(mexAgain.status === 200 && mexAgain.data.ok === true, 'guest logout frees country for next guest');
  // The migrated fixture is an arbitrary v1 snapshot with direct state edits (factory
  // counts, pre-existing players), so it is not meant to be replayed from an empty log;
  // replayability of guest release is covered by the Rust unit test and fresh-DB e2e.
  results.guest_logout_release = { cid: mex, username: `leave_${tag}` };

  const orphan = await api(base, '/api/auth/guest', { body: { name: `orphan_${tag}` } });
  const arg = meta.countries.findIndex((c) => c.id === 'ARG');
  const orphanPick = await api(base, '/api/world/pick', { token: orphan.data.token, body: { cid: arg } });
  assert(orphanPick.status === 200 && orphanPick.data.ok === true, 'orphan guest picks ARG');
  await stopServer(child);
  mysql(src, [src.db, '-e', `DELETE FROM sessions WHERE user_id='${orphan.data.user.id}'`]);
  child = startServer(src, PORT, path.join(WORK, 'server-reconcile.log'));
  await waitHealth(base);
  const afterOrphan = await api(base, '/api/world/snapshot', { token: nextGuest.data.token });
  assert(afterOrphan.status === 200 && afterOrphan.data.view.countries[arg].is_ai === true && !afterOrphan.data.view.countries[arg].username, 'orphaned guest country released on restart');
  results.orphan_guest_reconcile = { cid: arg, released: true };

  // Standard mysqldump backup through the admin API.
  const bak = await api(base, '/api/admin/action', {
    token: adminToken, body: { action: 'backup', confirm: true, reason: 'db-ops backup test', params: {} },
  });
  assert(bak.status === 200 && bak.data.ok === true && bak.data.path && fs.existsSync(bak.data.path), 'backup created');
  assert(bak.data.sha256.length === 64 && bak.data.bytes > 1000, 'backup checksum');
  results.backup = { bytes: bak.data.bytes, sha256: bak.data.sha256.slice(0, 16), file: path.basename(bak.data.path) };

  // Transfer the database to a second instance with standard mysqldump/mysql clients.
  const dumpRes = spawnSync('mysqldump', [
    '--skip-ssl', `--host=${src.host}`, `--port=${src.port}`, `--user=${src.user}`,
    '--single-transaction', '--skip-lock-tables', '--no-tablespaces',
    '--default-character-set=utf8mb4', src.db,
  ], { env: mysqlEnv(src), encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 });
  if (dumpRes.status !== 0) throw new Error('mysqldump failed: ' + dumpRes.stderr);
  fs.writeFileSync(dumpFile, dumpRes.stdout);
  resetDb(dst);
  mysql(dst, [dst.db], dumpRes.stdout);
  const cSrc = counts(src);
  const cDst = counts(dst);
  assert(JSON.stringify(cSrc) === JSON.stringify(cDst), `transfer counts mismatch ${JSON.stringify(cSrc)} vs ${JSON.stringify(cDst)}`);

  await stopServer(child);
  child = startServer(dst, TRANSFER_PORT, path.join(WORK, 'server-transfer.log'));
  const healthT = await waitHealth(base2);
  assert(healthT.engine === 'mysql' && healthT.provinces === 4596, 'server runs on transferred db');
  const meTransfer = await api(base2, '/api/me', { token: g.data.token });
  assert(meTransfer.status === 200, 'session works on transferred db');
  const snapTransfer = await api(base2, '/api/world/snapshot', { token: g.data.token });
  assert(snapTransfer.status === 200 && snapTransfer.data.view.your_country === freeCid, 'world state works on transferred db');
  results.transfer = { counts: cDst, dumpBytes: dumpRes.stdout.length, serverPort: TRANSFER_PORT, session: true };

  // Restore the backup dump into the source database and boot on it again.
  await stopServer(child);
  resetDb(src);
  const restoreInput = fs.readFileSync(bak.data.path, 'utf8');
  mysql(src, [src.db], restoreInput);
  const cRestored = counts(src);
  assert(cRestored.users >= cSrc.users && cRestored.countries === 258 && cRestored.provinces === 4596, 'backup restore counts');
  child = startServer(src, PORT, path.join(WORK, 'server-restored.log'));
  await waitHealth(base);
  const meRestored = await api(base, '/api/me', { token: g.data.token });
  assert(meRestored.status === 200, 'session works after restore');
  results.restore = { users: cRestored.users, countries: cRestored.countries, provinces: cRestored.provinces, session: true };

  // Safe rollback command path: restore a dump through migrate-sqlite --rollback.
  await stopServer(child);
  const rb = JSON.parse(run(MIGRATE_BIN, ['--rollback', bak.data.path], { IRONFRONT_DB_URL: DB_URL }));
  assert(rb.ok === true, 'rollback command');
  results.rollback = true;

  console.log(JSON.stringify({ ok: true, results }, null, 2));
} catch (e) {
  console.error('DB_OPS_FAILED: ' + (e?.stack || e));
  process.exitCode = 1;
} finally {
  await stopServer(child);
}
