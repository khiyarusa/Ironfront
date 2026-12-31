# Beta live-ops runbook (Moz4)

One shared world, one server. Keep it simple and boring on the box.

## Layout
- Binary: `server/target/release/ironfront-server`
- Static client: `client/dist` + `client/static` (world data, fonts, icons, sw.js)
- Database: `/var/lib/ironfront/ironfront.db` (SQLite WAL)
- Backups: `/var/backups/ironfront/` (daily + before any deploy)
- Logs: `/var/log/ironfront/server.log`, `server.err.log` (logrotate daily, 7 files, 20 MB cap)
- Env: `/etc/ironfront.env` from `deploy/ironfront.env.example` (chmod 600). Keep `IRONFRONT_ADMIN_TOKEN` long and secret.

## Boot / deploy
1. `git pull` and confirm `PROGRESS.md` latest row is green.
2. Build: `cargo build --release --manifest-path server/Cargo.toml --bin ironfront-server && (cd client && npm ci && npm run build)`.
3. Verify data: `node scripts/check_world_data.mjs` (checksums + full-world counts + payload gate).
4. Backup first: `IRONFRONT_ADMIN_TOKEN=... scripts/backup.sh`.
5. Restart: `sudo systemctl restart ironfront` and check `scripts/healthcheck.sh`.
6. Rollback: `git checkout <previous-good-commit>`, rebuild, restore backup only if a migration changed data, restart, healthcheck.

## Health and backups
- Health: `GET /api/health` must show `status:ok`, `db:ok`, rising `tick`, `world:shared`.
- Scheduled backup: cron `17 3 * * * /root/Ironfront/scripts/backup.sh >> /var/log/ironfront/backup.log 2>&1`.
- Restore: stop service, copy chosen `/var/backups/ironfront/ironfront-*.db` over `/var/lib/ironfront/ironfront.db`, remove `-wal`/`-shm`, start service, healthcheck.
- Logs: `logrotate -f /etc/logrotate.d/ironfront` (install `deploy/logrotate-ironfront` there). Keep disk under budget.

## Moderation / admin
- Admin calls require header `x-admin-token` (renderer `403 admin_forbidden` without it).
- `GET /api/admin/overview`: audit view (players, anomalies, order log, multi-account IPs).
- `POST /api/admin/moderate`: `mute`/`unmute`, `ban`/`unban`, `broadcast`, `backup`, `clear_anomalies`, `end_season`.
- Rate limits: auth endpoints 30/min per IP (429 after); orders 12/tick/country; chat length 200 + moderation filter.

## Beta season checklist
- [ ] Fresh DB or admin `end_season` recorded in season history.
- [ ] Health green, tick advancing, backups running.
- [ ] Check `/api/world/audit` and admin overview: anomalies reviewed, multi-account IPs triaged.
- [ ] Client install/manifest + service worker update flow verified on phone.
- [ ] Weak-phone perf gate green (gzip < 1536 KB, first paint < 2 s, >= 30 fps, heap < 60 MB).
- [ ] Incident: if tick stops, check `server.err.log`; restore latest backup if DB corrupt; announce in game via admin broadcast.
- [ ] End of beta: export ranking + replay verification (`/api/world/replay?verify=1`), archive backup and PROGRESS evidence.
