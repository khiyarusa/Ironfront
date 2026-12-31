# استقرار Ironfront v2 — راهنمای کوتاه مرحله ۱ / Stage 1 deployment

> این راهنما برای راه‌اندازی نسخه v2 در کنار نسخه v1 ران‌شده است. در مرحله ۱ هیچ سرویس/تونل v1 ری‌استارت نشد.

## ۱) دیتابیس MySQL/MariaDB
- متغیر محیطی اتصال: `IRONFRONT_DB_URL=mysql://user:pass@127.0.0.1:3306/ironfront` (فقط محیطی، در کد نیست).
- مایگریشن نسخه‌دار خودکار روی استارت (`server/migrations/001_core.sql`, `002_monitoring.sql`) یا فایل‌محور.
- جدول‌ها: `users, sessions, countries, provinces, units, wars, orders_log, chat, events, alliances, seasons, admin_audit, bans, notifications` + `admins, admin_sessions, world_state, chat_reports, error_log, system_metrics, schema_migrations`.
- مهاجرت از SQLite v1 (فقط‌خواندنی):
  ```bash
  export IRONFRONT_DB_URL='mysql://user:pass@host:3306/ironfront'
  scripts/migrate-sqlite-to-mysql.sh --sqlite /path/to/ironfront.db --dry-run
  scripts/migrate-sqlite-to-mysql.sh --sqlite /path/to/ironfront.db
  # برگشت امن در صورت خطا/نیاز:
  scripts/migrate-sqlite-to-mysql.sh --rollback /path/to/ironfront-pre-migration.sql
  ```
  کاربران و سشن‌های فعال v1 منتقل می‌شوند تا کسی با مهاجرت بیرون نیفتد. اگر مقصد داده دارد، اول دامپ می‌گیرد و با `--force` بازنویسی کنترل‌شده می‌کند و در خطا خودکار rollback می‌زند.
- تست واقعی انتقال روی نمونه دوم: `scripts/db-ops-test.mjs` (مهاجرت، ری‌استارت با حفظ سشن/کشور/بن، بکاپ خودکار و دستی، دامپ/ریستور استاندارد، انتقال به دیتابیس دوم و بوت سرور روی آن، rollback).

## ۲) بکاپ و بازیابی
- بکاپ خودکار روزانه (`IRONFRONT_BACKUP_INTERVAL_SECS=86400`, اولین بکاپ `IRONFRONT_BACKUP_FIRST_SECS=120`) با `mysqldump --single-transaction` و sha256 در `IRONFRONT_BACKUP_DIR`.
- از پنل ادمین: «بکاپ تازه» و «بازیابی» با تأیید دوباره + تایپ نام فایل + ثبت لاگ ممیزی.
- بازیابی دستی: `mysql ... db < dump.sql`.
- مانیتورینگ: `GET /api/health` و داشبورد ادمین (دیتابیس، تیک، ذخیره، حافظه، خطاها و هشدارها) + `error_log` و `system_metrics` در MySQL.

## ۳) پنل ادمین
- آدرس جدا: `/admin` (همان سرور، مستقل از UI بازی).
- نقش‌ها: مالک (`owner`) / مدیر (`admin`) / ناظر (`moderator`). Bootstrap مالک از `IRONFRONT_ADMIN_USER` و `IRONFRONT_ADMIN_PASSWORD` فقط وقتی جدول ادمین خالی است.
- همه اکشن‌های حساس: دلیل الزامی + تأیید دوباره + قبل/بعد + IP/زمان در `admin_audit`.

## ۴) تونل پایدار (دو حالت)
1. **توصیه‌شده — تونل نام‌دار با دامنه ثابت:**
   ```bash
   export CLOUDFLARE_TUNNEL_TOKEN='...'
   export IRONFRONT_PUBLIC_URL='https://game.example.com'
   export IRONFRONT_URL_FILE=/root/ironfront-v2-url.txt
   deploy/tunnel-supervisor.sh
   ```
   لینک هرگز عوض نمی‌شود؛ سوپروایزر اگر پروسه بمیرد بالا می‌آورد و سلامت عمومی را چک می‌کند.
2. **جایگزین — تونل سریع با سوپروایزر تشخیص مرگ:**
   ```bash
   IRONFRONT_PORT=8080 IRONFRONT_URL_FILE=/root/ironfront-v2-url.txt deploy/tunnel-supervisor.sh
   ```
   سوپروایزر هر ۱۵ ثانیه `https://.../api/health` و یک ارتقای واقعی WebSocket (`101 Switching Protocols` روی `/ws`) را از بیرون چک می‌کند؛ روی 530/قطع، تونل را دوباره می‌سازد و فقط بعد از تأیید سلامت و WSS از بیرون، آدرس تازه را اتمیک در فایل URL می‌نویسد. ترتیب پیش‌فرض: Cloudflare quick (در صورت 429/none)، سپس Pinggy (HTTPS سریع و WSS؛ هر ۶۰ دقیقه خودکار تازه می‌شود) و در آخر localhost.run. سوپروایزر هم سلامت و هم WSS را از بیرون تأیید می‌کند؛ روی قطعی/انقضای تونل، لینک مرده فوراً حذف و تونل تازه ساخته و تأیید می‌شود. تونل‌های فقط-HTTP که WebSocket را می‌شکنند هرگز منتشر نمی‌شوند. روی قطعی/تعویض، فایل وضعیت `degraded` می‌شود و لینک مرده فوراً از فایل URL حذف می‌شود تا هرگز به بازیکن نرسد.
   - اگر می‌خواهید فقط Cloudflare باشد: `IRONFRONT_TUNNEL_PROVIDERS=cloudflare`. برای تست محلی/موازی با v1، فایل URL را جدا بگذارید: `IRONFRONT_URL_FILE=/root/ironfront-v2-url.txt`.

## ۵) سرویس v2 (بدون دست‌زدن به v1)
```bash
sudo cp deploy/ironfront-v2.service /etc/systemd/system/
sudo cp deploy/ironfront.env.example /etc/ironfront-v2.env && sudo chmod 600 /etc/ironfront-v2.env
# مقادیر واقعی MySQL/پسورد ادمین/لینک ثابت را در env بگذارید
sudo systemctl daemon-reload && sudo systemctl enable --now ironfront-v2
```
منظور از «هیچ دست‌زدنی به v1»: مسیر `/root/Ironfront`، باینری/کلاینت v1، پورت 8080 فعلی v1، دیتابیس `/root/ironfront-data` (فقط کپی/خواندن برای مهاجرت) و تونل ران‌شده v1 دست‌نخورده می‌مانند. v2 برای تست/استقرار روی پورت جدا (مثلاً `PORT=8081`) و دیتابیس جدا اجرا می‌شود.
