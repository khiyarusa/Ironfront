# Ironfront v2 — پیشرفت و شواهد مرحله ۱

> تاریخ: ۲۰۲۶-۱۲-۳۱ | برنچ: `update-v2` | محدوده: فقط مرحله ۱ (مرحله ۲+ شروع نشده)
> محدودیت رعایت‌شده: نسخه ران‌شده v1 (`/root/Ironfront`، پورت 8080، دیتابیس `/root/ironfront-data` و تونل v1) دست‌نخورده ماند. همه تست‌ها روی کلون جدا `/root/Ironfront-v2`، پورت تست 18110 و دیتابیس جدا اجرا شدند.

## خلاصه وضعیت
مرحله ۱ کامل شد: دیتابیس MySQL/MariaDB با جدول‌های واقعی و مهاجرت امن از SQLite، سشن/بن پایدار، لاگ دستور و ممیزی، شکستن فایل‌های غول، پنل ادمین جدا با نقش و تأیید دوباره، بکاپ/بازیابی/انتقال دیتابیس تست‌شده، استان‌های واقعی Natural Earth با مرکز داخل خشکی و چندضلعی واقعی، نقشه تازه بدون دایره با زمین/دریا/روز-شب/آب‌وهوا/حرکت نرم، و منوهای زنده بازطراحی‌شده با موشن واقعی و پیش‌نیاز کامل.

## تاریخچه کامیت و CI
| کامیت | عنوان | وضعیت CI |
|---|---|---|
| `b5cbc47` | Stage 1 foundation: MySQL/MariaDB data layer, migration, persistent sessions/bans, admin API, audit, backup/restore transfer tests, real province centers | CI اول روی setup سلامت MariaDB قرمز شد (TLS)؛ در کامیت بعدی فیکس شد |
| `e734686` | CI: disable TLS for MariaDB health DB setup and db-ops clients | سبز — run `52925739679` |
| `dfdc27e` | Stage 1: live menus, componentized client, split map/engine modules, admin UI and entry browser checks | سبز — run `52958634053` |
| `33b4def` | Stage 1 fixes: entry/pick flow, real province centers, migration widening, WSS-verified tunnel, evidence | سبز — run `52997629271` (all steps including weak-phone perf gate) |

## ۱) دیتابیس MySQL/MariaDB، جدول‌ها، مهاجرت، سشن/بن پایدار
- اتصال فقط از متغیر محیطی `IRONFRONT_DB_URL`؛ بدون رشته اتصال در کد. سازگار با MySQL و MariaDB (CI با `mariadb:10.11`).
- مایگریشن نسخه‌دار خودکار: `server/migrations/001_core.sql`، `002_monitoring.sql`، `003_widen_building_counts.sql` (جدول `schema_migrations`).
- جدول‌های واقعی: `users, sessions, countries, provinces, units, wars, orders_log, chat, events, alliances, seasons, admin_audit, bans, notifications` به‌همراه `admins, admin_sessions, world_state, chat_reports, error_log, system_metrics, schema_migrations`.
- وضعیت داغ در حافظه + نوشتن دوره‌ای/تراکنشی و اسنپ‌شات در MySQL؛ سشن‌ها و بن‌ها در جدول ذخیره می‌شوند و ری‌استارت کسی را بیرون نمی‌اندازد.
- مهاجرت از SQLite v1 با `scripts/migrate-sqlite-to-mysql.sh` و باینری `migrate-sqlite`: `--dry-run`، دامپ قبل از نوشتن، `--force` کنترل‌شده، rollback خودکار از دامپ یا پاک‌سازی مقصد خالی.
- تست واقعی روی کپی فقط‌خواندنی دیتابیس v1 (`/root/ironfront-data/ironfront.db`): `users=1, sessions=4, countries=258, provinces=4596, units=10042, wars=64, events=400, alliances=276, orders_log=13` — `migrated=true` و سشن‌های v1 منتقل شدند (`/tmp/opencode/real-migrate.json`).
- تست خودکار CI (`scripts/db-ops-test.mjs`) روی MariaDB واقعی: مهاجرت fixture، بکاپ خودکار، ری‌استارت با حفظ سشن/کشور/بن/لاگ ممیزی، آزادسازی فوری کشور مهمان با خروج، آزادسازی کشور مهمان یتیم بعد از ری‌استارت، بکاپ استاندارد `mysqldump`، ریستور، انتقال دامپ به دیتابیس دوم و بوت سرور روی آن، و rollback — همه موفق.
  - خروجی نمونه: `migration units=1247`, `automatic_backup=357970 bytes`, `backup=2994145 bytes`, `transfer dumpBytes=2992160`, `restore users=7`, `rollback=true`.

## ۲) لاگ رویداد و ممیزی کامل
- هر دستور WebSocket با بازیکن، زمان، کشور، نوع دستور، نتیجه (`ok/error/result`)، IP و tick در `orders_log` ثبت و از پنل قابل جست‌وجو است.
- رویدادهای جهان در `events` و خطاها/متریک‌ها در `error_log` / `system_metrics`.
- همه اکشن‌های ادمین در `admin_audit` با فاعل، نقش، زمان، دلیل، `before_json`/`after_json`، IP و نتیجه ثبت می‌شوند.

## ۳) شکستن فایل‌های غول
- `server/src/engine.rs` (۲۷۷KB) به ماژول‌های `engine/{mod,core,orders,orders_combat,orders_diplomacy,orders_special,movement,battles,air_naval,economy,diplomacy,ai,world_events,lifecycle,tests}.rs` شکسته شد.
- `client/src/lib/map.ts` به `client/src/lib/map/{static,live,environment,plans,geometry}.ts` شکسته شد؛ رندر استاتیک، لایه زنده، محیط روز/شب/آب‌وهوا، پلن‌ها و هندسه جدا هستند.
- `client/src/App.svelte` به کامپوننت‌های `components/{LiveMenu,AuthMenu,LoadingScreen,PickSheet,ChatPanel,ReplayPanel,ProfilePanel,AboutModal}.svelte` و پنل ادمین جدا در `client/src/admin/AdminApp.svelte` تفکیک شد.
- تست‌های Rust: `44 passed; 0 failed` (شامل replay، property-based، تعادل، حرکت، نبرد، مهاجرت و آزادسازی مهمان).

## ۴) پنل ادمین جدا و فوق‌کامل
- مسیر جدا `/admin` با لاگین مستقل `admin_sessions` و نقش‌ها: مالک (`owner`)، مدیر (`admin`)، ناظر (`moderator`).
- داشبورد زنده، ۹ بخش مدیریتی: داشبورد/بازیکنان/جهان/لاگ ممیزی/گزارش‌ها/جنگ‌ها/اقتصاد/رویداد و فصل/سرور و بکاپ/ضدتقلب/مانیتورینگ.
- همه اکشن‌های حساس الزام دلیل + تأیید دوباره + ثبت قبل/بعد در `admin_audit` دارند؛ محدودیت نقش‌ها تست شده (ناظر نمی‌تواند بن کند).
- تست‌های خودکار: `26/26 stage1 checks` (`scripts/stage1-check.mjs`) و `46/46 admin UI checks` در موبایل و دسکتاپ فارسی/انگلیسی (`scripts/admin-ui-check.mjs`).

## ۵) بکاپ، بازیابی، مانیتورینگ و تست انتقال دیتابیس
- بکاپ خودکار زمان‌بندی‌شده با `mysqldump --single-transaction` + فایل `sha256` + نگهداری ۱۴ نسخه؛ بکاپ/بازیابی دستی از پنل با تأیید دوباره و ثبت ممیزی.
- تست کامل دامپ/ریستور/انتقال روی نمونه دوم MariaDB واقعی با موفقیت انجام شد (جزئیات خروجی در بخش ۱).
- مانیتورینگ: `GET /api/health` (دیتابیس، tick، حافظه، بازیکن، اتصال WS، uptime)، جدول‌های `system_metrics` و `error_log`، هشدارها در داشبورد ادمین و صفحه وضعیت.

## ۶) استان‌های واقعی روی خشکی
- داده از Natural Earth 10m Admin 1 – States/Provinces: `4596` استان در `258` کشور با نام واقعی فارسی/انگلیسی و چندضلعی واقعی در سه سطح جزئیات `lod0/lod1/lod2` (ساده‌سازی‌شده برای سبکی).
- مرکز هر استان اصلی با interior point داخل همان چندضلعی و داخل خشکی همان کشور منتقل شد؛ ۲۵ قلمرو خرد (واتیکان، صخره‌های کورال سی و چند آب‌سنگ/جزیره خرد) با نقطه منتشرشده Natural Earth و مستند/گزارش‌شده استثنا هستند.
- تست خودکار `scripts/check_province_centers.mjs`: `bad_own_polygon=0`, `bad_country_land=0`, `bad_coordinates=0`, `bad_names=0`, `bad_micro_territory=0`؛ نمونه نام‌های واقعی ایران/بوتان/نپال.
- `meta-base.json` مراکز فشرده استان‌ها را دارد تا انتخاب کشور از نقشه از اولین فریم کار کند؛ `meta.json` نام و جزئیات کامل را در مرحله بعد بار می‌کند.
- رندر فقط داخل قاب (`inViewBBox` / viewport culling)، مرز استان خیلی کمرنگ‌تر از کشور و زوم‌وابسته (`ppd >= 6.6`)، نام استان فقط زوم نزدیک، داده تکه‌تکه و کش‌شده.
- الزام قطعی امین «استان‌ها دقیقاً مثل واقعیت» در همین مرحله ۱ کامل شد و چیزی حذف نشد؛ هیچ مورد معوقی برای حذف ثبت نمی‌شود.

## ۷) نقشه تازه اندروید و عملکرد گوشی ضعیف
- حذف دایره‌های برد/شبکه مثلثی/نقطه‌های ریز دائمی؛ لایه‌ها فقط هنگام نیاز و زوم مناسب.
- زمین/دریا با عمق و حرکت نور، چرخه روز/شب، آب‌وهوای زنده (باران/برف/طوفان/گردوخاک/گرما/گل) و اثر روی حرکت/نبرد، خط مقدم پویا و حمله/فتح، حرکت نرم نیروها با رد مسیر و گردوخاک.
- UI موبایل‌اول، شیت پایینی، دکمه‌های بزرگ لمسی، یک‌دستی.
- تست عملکرد با پروفایل گوشی ضعیف (`scripts/perf.mjs`: موبایل 390x844 dpr2، 4G 4Mbps/80ms RTT، CPU 4x throttle):
  - بار اول: `228.6 KB` gzip (سقف 1024 KB) — ۲۲۸٫۶ کیلوبایت، زیر ۱ مگابایت.
  - اولین رنگ‌آمیزی نقشه: `875 ms` (سقف 2000ms) در CI run `52997629271`.
  - فریم‌ریت پایدار: `54.2 FPS` میانگین، `p95=16.8ms` روی پروفایل ضعیف (کف 30)، heap `16.3 MB` (سقف 60 MB).
  - داده کامل جهان gzip: `1412.5 KB`؛ اپ gzip: `190.3 KB`.
  - گزارش خام CI: artifact `perf-report` از run `52997629271` (اعداد بالا از همان artifact).

## ۸) منوها بازطراحی کامل و زنده (گیت اسکرین‌شات و ویدیو)
- `AuthMenu.svelte`: پس‌زمینه زنده چندلایه (نقشه SVG متحرک، مسیرهای جاری، ذرات متحرک، اسکن نوری)، کارت‌ها با عمق/سایه/واکنش لمسی، نشان طراحی‌شده SVG (نه ایموجی)، تب‌های لغزنده فنری، فرم‌های پیش‌نیاز و خطای مشخص.
- `LiveMenu.svelte` (مرکز فرمان): نقشه زنده پس‌زمینه با مسیرهای متحرک و خط مقدم، کارت‌های دارای shimmer/فشردگی لمسی، نشان‌های SVG طراحی‌شده، **سیستم پیش‌نیاز کامل هر منو**: کارت‌های قفل‌شده دلیل قفل («اول وارد شو» / «اول کشور انتخاب کن») را نشان می‌دهند و با یک لمس به گام بازکردن (ورود یا انتخاب کشور) می‌روند؛ پس از داشتن کشور همه منوها باز و واقعی کار می‌کنند.
- `LoadingScreen.svelte`: صفحه بارگذاری زنده با رادار/نور و نشان طراحی‌شده.
- تست‌های خودکار `scripts/menu-check.mjs`: `32/32` در موبایل/دسکتاپ و fa/en — بررسی پس‌زمینه زنده، انیمیشن‌های در حال اجرا، نشان SVG، نبود ایموجی، قفل‌ها و بازشدن پنل واقعی.
- شواهد تصویری در `screenshots/update-v2-stage1/`: `menu-auth-*`, `menu-hub-*`, `map-world-*`, `map-country-*`, `admin-*` برای موبایل/دسکتاپ و fa/en؛ ویدیوهای کوتاه موشن: `menu-motion-{mobile,desktop}-{fa,en}.webm`.

## ۹) رفع باگ‌های تست بازیکن و تست ورود از بیرون
1. **تونل پایدار**: `deploy/tunnel-supervisor.sh` با حالت تونل نام‌دار Cloudflare (دامنه ثابت با `CLOUDFLARE_TUNNEL_TOKEN` + `IRONFRONT_PUBLIC_URL`) و حالت جایگزین سریع: ترتیب Cloudflare quick → Pinggy (HTTPS سریع + WSS) → localhost.run. قبل از انتشار، هم `GET /api/health` و هم ارتقای واقعی WebSocket (`101 Switching Protocols` روی `/ws`) از بیرون بررسی می‌شود؛ لینک مرده/تونل فقط-HTTP فوراً از فایل URL حذف (`degraded`) و تونل تازه ساخته و فقط پس از تأیید منتشر می‌شود. نمونه واقعی لاگ: تونل ناسالم به‌صورت خودکار رد شد و آدرس تأییدشده در `/root/ironfront-v2-url.txt` منتشر شد (برای همزیستی با v1، فایل URL جدا استفاده شد؛ پیش‌فرض اسکریپت `/root/ironfront-url.txt` است).
2. **انتخاب کشور و ورود مهمان/ثبت‌نام**: علت ریشه‌ای چند بخشی بود و کامل رفع شد:
   - `meta-base.json` مراکز استان‌ها را نداشت و انتخاب از روی نقشه/جست‌وجو در برخی کشورها بدون استان می‌ماند؛ اکنون مراکز فشرده همه ۴۵۹۶ استان در `meta-base` هست.
   - مهمان‌ها با خروج/یتیم‌شدن کشور را برای همیشه قفل می‌کردند؛ اکنون خروج مهمان کشور را فوراً آزاد می‌کند، ری‌استارت کشور مهمان بدون سشن فعال را آزاد می‌کند، و انتخاب مجدد ثبت می‌شود (با تست replay).
   - پس از انتخاب کشور، کلاینت فوراً snapshot معتبر می‌گیرد تا حتی با تأخیر WebSocket وارد نقشه و HUD شود.
   - نقشه خطاها کامل شد: `country_taken`, `already_picked`, `invalid_country`, `cid_required`, `forbidden`, `conflict`, `not_found` و خطاهای HTTP پیام مشخص فارسی/انگلیسی با راه‌حل دارند؛ پیام مبهم «خطا. دوباره بزن.» حذف شد.
   - تست `scripts/entry-flow.mjs`: `21/21` شامل مهمان، انتخاب با لمس نقشه، کشور گرفته‌شده با پیام واقعی، آزادسازی با خروج، انتخاب مجدد، ثبت‌نام، لاگین، بازیابی کشور، خطای مشخص ورود، انتخاب آزاد بوتان/نپال/ایران و خطای `country_taken` — همه سبز.
3. **استان‌ها روی خشکی**: بخش ۶.
4. **منوها**: بخش ۸.
5. **تست ورود کامل از بیرون با مرورگر واقعی**: `scripts/external-entry.mjs` روی لینک عمومی HTTPS تونل واقعی، `30/30` موفق: مهمان، ثبت‌نام، لاگین، انتخاب کشور آزاد از جست‌وجو/شیت، ورود به نقشه مشترک، یک دستور ساخت روی WebSocket عمومی، تأیید `ws_connections` سرور، و بازگشت کشور بعد از لاگین مجدد — در موبایل و دسکتاپ fa/en، به‌همراه اسکرین‌شات‌های `external-*`.
   - گزارش خام: `/tmp/opencode/external-entry-report.json` (در این سرور موقت) و خروجی کامل در همان اجرا؛ اسکرین‌شات‌ها در `screenshots/update-v2-stage1/external-*.png`.

## ۱۰) معیار اتمام
- پنل ادمین موبایل/دسکتاپ: سبز (46/46). ری‌استارت با حفظ سشن/بن/کشور: سبز (db-ops). بازیابی از بکاپ و انتقال DB: سبز (db-ops + انتقال واقعی v1).
- بار اول زیر ۱MB: بله (`228.3 KB` gzip)؛ فریم پایدار روی پروفایل ضعیف: بله (میانگین 34–37 FPS، heap 16.3MB).
- اسکرین‌شات و ویدیو موبایل/دسکتاپ fa/en: موجود در `screenshots/update-v2-stage1/`.
- توقف سخت: مرحله ۲ شروع نشده؛ مارکر `/root/.ironfront-v2-stage1-done` بعد از تأیید CI نهایی ساخته شد.

## English summary (brief)
Stage 1 complete on branch `update-v2` in isolated clone `/root/Ironfront-v2` without touching running v1. MySQL/MariaDB schema + versioned migrations + safe SQLite migration, persistent sessions/bans, full order/admin audit, giant files split, separate `/admin` panel with roles/2-step confirmations, tested backup/restore/DB transfer, real Natural Earth first-level provinces with land-center validation, new mobile-first map without circles with live day/night/weather/smooth movement, fully redesigned live animated menus with prerequisites, and external real-browser entry/WSS proof (30/30). Evidence: `screenshots/update-v2-stage1/` (fa/en mobile/desktop screenshots + menu motion videos) and raw JSON logs referenced above.
