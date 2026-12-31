<script lang="ts">
  import { onMount, onDestroy } from 'svelte';

  type Lang = 'fa' | 'en';
  let lang: Lang = 'fa';
  let now = Date.now();
  let clockTimer: any = null;
  let pollTimer: any = null;
  let ready = false;

  const dict: Record<Lang, Record<string, string>> = {
    fa: {
      panel: 'پنل فرماندهی', login: 'ورود مدیران', loginSub: 'دسترسی جدا از بازی، با نقش و لاگ کامل', username: 'نام کاربری', password: 'گذرواژه', enter: 'ورود به مرکز فرمان', badCred: 'نام یا گذرواژه مدیر درست نیست.', locked: 'چند تلاش ناموفق؛ چند دقیقه صبر کن.', loggingIn: 'در حال بررسی…',
      economy: 'اقتصاد و رویداد', season: 'فصل و سرور', anticheat: 'ضدتقلب', admins: 'مدیران و بکاپ', users: 'کاربران', oneWorld: 'یک جهان مشترک', on: 'روشن', off: 'خاموش', province: 'استان', realtime: 'ریل‌تایم',
      dashboard: 'داشبورد زنده', players: 'بازیکنان', orders: 'لاگ دستورها', audit: 'لاگ ممیزی', world: 'جهان و کشورها',
      live: 'زنده', online: 'بازیکن فعال', sessions: 'سشن باز', ws: 'اتصال زنده', countriesAlive: 'کشور زنده', wars: 'جنگ فعال', bans: 'مسدودی فعال', ordersToday: 'دستور ۲۴ ساعت', tick: 'تیک', speed: 'سرعت', db: 'دیتابیس', dbOk: 'سالم', dbErr: 'قطع', tickMs: 'زمان تیک', persistMs: 'ذخیره جهان', memory: 'حافظه', uptime: 'مدت اجرا', errorCount: 'خطا', alerts: 'هشدارها', healthy: 'همه سامانه‌ها سالم‌اند', recentErrors: 'خطاهای تازه', economyNow: 'نبض اقتصاد جهان', money: 'پول', oil: 'نفت', food: 'غذا', manpower: 'نیرو', oilPrice: 'قیمت نفت', foodPrice: 'قیمت غذا', goodsPrice: 'قیمت کالا', tension: 'تنش جهان', seasonNow: 'فصل جاری', map: 'نقشه', refresh: 'به‌روزرسانی', auto: 'به‌روزرسانی خودکار هر ۳ ثانیه',
      search: 'جست‌وجو…', noData: 'چیزی نیست.', all: 'همه', okOnly: 'موفق', failOnly: 'ناموفق', type: 'نوع', time: 'زمان', target: 'هدف', role: 'نقش', action: 'اکشن', reason: 'دلیل', before: 'قبل', after: 'بعد', result: 'نتیجه', ip: 'آی‌پی', user: 'کاربر', country: 'کشور', score: 'امتیاز', provinces: 'استان', controlled: 'تحت کنترل', moneyShort: 'پول', oilShort: 'نفت', foodShort: 'غذا', mpShort: 'نیرو',
      playerDetail: 'پرونده بازیکن', sessionsList: 'نشست‌ها', bansList: 'مسدودی‌ها', ordersList: 'دستورها', chatsList: 'چت‌ها', activeBan: 'مسدود', activeMute: 'ساکت', guest: 'حساب قدیمی', registered: 'ثبت‌نام‌شده', lastSeen: 'آخرین حضور', created: 'ثبت‌شده', noCountry: 'کشور ندارد',
      ban: 'مسدود', mute: 'ساکت', unban: 'رفع مسدودی', unmute: 'رفع سکوت', kick: 'خروج از همه دستگاه‌ها', warn: 'هشدار', dm: 'پیام مستقیم', compensate: 'جبران خسارت', release: 'آزادسازی کشور', refreshPlayer: 'بازخوانی', durationH: 'مدت (ساعت، خالی = دائمی)', textFa: 'متن فارسی', textEn: 'متن انگلیسی', send: 'ثبت', close: 'بستن', confirmTitle: 'تأیید دوباره', confirmSub: 'این اکشن حساس است؛ دلیل را بنویس و صریحاً تأیید کن.', confirmBtn: 'تأیید و اجرا', cancel: 'لغو', needReason: 'نوشتن دلیل الزامی است.', working: 'در حال اجرا…', done: 'انجام شد', failed: 'انجام نشد', reasonPh: 'چرا این کار را می‌کنی؟',
      editCountry: 'ویرایش کشور', editEconomy: 'ویرایش اقتصاد', triggerEvent: 'رویداد زمان‌دار', stopWar: 'آتش‌بس اجباری', returnProvince: 'برگرداندن استان', releaseCountry: 'آزادسازی کشور', broadcast: 'پیام همگانی', backupNow: 'بکاپ تازه', restore: 'بازیابی بکاپ', speedSet: 'تغییر سرعت', maintenance: 'حالت تعمیر', seasonEnd: 'پایان فصل', seasonStart: 'شروع فصل تازه', createAdmin: 'ساخت مدیر', changeRole: 'تغییر نقش', disableAdmin: 'غیرفعال کردن مدیر', newAdmin: 'مدیر تازه', passwordNew: 'گذرواژه (حداقل ۸ حرف)', roleOwner: 'مالک', roleAdmin: 'مدیر', roleMod: 'ناظر',
      warsList: 'جنگ‌های فعال', alliancesList: 'اتحادها', provincesSearch: 'جست‌وجوی استان یا کشور برای دیدن جزئیات', backupsList: 'بکاپ‌های استاندارد MySQL', eventsList: 'رویدادهای جهان', anomalies: 'ناهنجاری‌ها', multiIp: 'آی‌پی‌های چندحسابی', failedOrders: 'دستورهای ناموفق', reports: 'گزارش‌های چت', activeBans: 'مسدودی‌های فعال', adminsList: 'مدیران', restoreCheck: 'برای بازیابی، نام فایل بکاپ را دوباره تایپ کن:', confirmWord: 'نام فایل را دقیقاً تایپ کن', events: 'رویدادها', metrics: 'متریک‌ها', errorFeed: 'جریان خطا', noAlerts: 'هشداری نیست', logout: 'خروج', language: 'EN', roles: 'نقش', liveDot: 'اتصال زنده', since: 'از', health: 'سلامت سرور', disk: 'دیتابیس', engine: 'موتور', mysql: 'MySQL/MariaDB', apiError: 'خطای ارتباط با سرور؛ اتصال را بررسی کن.', forbidden: 'نقش تو اجازه این کار را ندارد.', notFound: 'پیدا نشد.', invalid: 'ورودی درست نیست.', noToken: 'نشست مدیر منقضی شد؛ دوباره وارد شو.', radius: 'مرکز فرمان', menu: 'منو', closeMenu: 'بستن منو', statusOk: 'سالم', statusWarn: 'نیاز به توجه', worldSummary: 'خلاصه جهان', countrySearchPh: 'نام کشور، کد یا استان', provinceSearchPh: 'استان / کشور', apply: 'اعمال', eventKind: 'نوع رویداد', severity: 'شدت ۱ تا ۵', pid: 'شناسه استان (اختیاری)', dimensions: 'ابعاد', theWorld: 'جهان مشترک', worldOne: 'یک جهان، یک سرور، ریل‌تایم', noBackups: 'هنوز بکاپی نیست.', sha: 'چک‌سام', bytes: 'حجم', file: 'فایل', newest: 'تازه‌ترین', roleLocked: 'فقط مالک', sensitiveTag: 'حساس', refreshNow: 'تازه‌سازی', page: 'صفحه', loading: 'در حال بارگذاری…',
    },
    en: {
      panel: 'Command Panel', login: 'Admin Sign In', loginSub: 'Separate from the game, with roles and full audit', username: 'Username', password: 'Password', enter: 'Enter command center', badCred: 'Wrong admin username or password.', locked: 'Too many failed tries; wait a few minutes.', loggingIn: 'Checking…',
      economy: 'Economy & Events', season: 'Season & Server', anticheat: 'Anti-cheat', admins: 'Admins & Backups', users: 'Users', oneWorld: 'One shared world', on: 'On', off: 'Off', province: 'Province', realtime: 'Realtime',
      dashboard: 'Live Dashboard', players: 'Players', orders: 'Orders Log', audit: 'Audit Log', world: 'World & Countries',
      live: 'Live', online: 'Active players', sessions: 'Open sessions', ws: 'Live sockets', countriesAlive: 'Countries alive', wars: 'Active wars', bans: 'Active bans', ordersToday: 'Orders 24h', tick: 'Tick', speed: 'Speed', db: 'Database', dbOk: 'Healthy', dbErr: 'Down', tickMs: 'Tick time', persistMs: 'World save', memory: 'Memory', uptime: 'Uptime', errorCount: 'Errors', alerts: 'Alerts', healthy: 'All systems healthy', recentErrors: 'Recent errors', economyNow: 'World economy pulse', money: 'Money', oil: 'Oil', food: 'Food', manpower: 'Manpower', oilPrice: 'Oil price', foodPrice: 'Food price', goodsPrice: 'Goods price', tension: 'World tension', seasonNow: 'Current season', map: 'Map', refresh: 'Refresh', auto: 'Auto refresh every 3s',
      search: 'Search…', noData: 'Nothing here.', all: 'All', okOnly: 'OK', failOnly: 'Failed', type: 'Type', time: 'Time', target: 'Target', role: 'Role', action: 'Action', reason: 'Reason', before: 'Before', after: 'After', result: 'Result', ip: 'IP', user: 'User', country: 'Country', score: 'Score', provinces: 'Provinces', controlled: 'Controlled', moneyShort: 'Money', oilShort: 'Oil', foodShort: 'Food', mpShort: 'Manpower',
      playerDetail: 'Player file', sessionsList: 'Sessions', bansList: 'Bans', ordersList: 'Orders', chatsList: 'Chats', activeBan: 'Banned', activeMute: 'Muted', guest: 'Legacy account', registered: 'Registered', lastSeen: 'Last seen', created: 'Created', noCountry: 'No country',
      ban: 'Ban', mute: 'Mute', unban: 'Unban', unmute: 'Unmute', kick: 'Sign out all devices', warn: 'Warn', dm: 'Direct message', compensate: 'Compensation', release: 'Release country', refreshPlayer: 'Reload', durationH: 'Duration (hours, empty = permanent)', textFa: 'Persian text', textEn: 'English text', send: 'Submit', close: 'Close', confirmTitle: 'Confirm again', confirmSub: 'This sensitive action needs a reason and explicit confirmation.', confirmBtn: 'Confirm & run', cancel: 'Cancel', needReason: 'A reason is required.', working: 'Running…', done: 'Done', failed: 'Failed', reasonPh: 'Why are you doing this?',
      editCountry: 'Edit country', editEconomy: 'Edit economy', triggerEvent: 'Timed event', stopWar: 'Force ceasefire', returnProvince: 'Return province', releaseCountry: 'Release country', broadcast: 'Broadcast', backupNow: 'New backup', restore: 'Restore backup', speedSet: 'Change speed', maintenance: 'Maintenance mode', seasonEnd: 'End season', seasonStart: 'Start new season', createAdmin: 'Create admin', changeRole: 'Change role', disableAdmin: 'Disable admin', newAdmin: 'New admin', passwordNew: 'Password (min 8 chars)', roleOwner: 'Owner', roleAdmin: 'Admin', roleMod: 'Moderator',
      warsList: 'Active wars', alliancesList: 'Alliances', provincesSearch: 'Search a province or country for details', backupsList: 'Standard MySQL backups', eventsList: 'World events', anomalies: 'Anomalies', multiIp: 'Multi-account IPs', failedOrders: 'Failed orders', reports: 'Chat reports', activeBans: 'Active bans', adminsList: 'Admins', restoreCheck: 'Type the backup filename again to restore:', confirmWord: 'Type the exact filename', events: 'Events', metrics: 'Metrics', errorFeed: 'Error stream', noAlerts: 'No alerts', logout: 'Log out', language: 'فا', roles: 'Roles', liveDot: 'Live link', since: 'since', health: 'Server health', disk: 'Database', engine: 'Engine', mysql: 'MySQL/MariaDB', apiError: 'Server link error; check the connection.', forbidden: 'Your role cannot do this.', notFound: 'Not found.', invalid: 'Invalid input.', noToken: 'Admin session expired; sign in again.', radius: 'Command center', menu: 'Menu', closeMenu: 'Close menu', statusOk: 'OK', statusWarn: 'Needs attention', worldSummary: 'World summary', countrySearchPh: 'Country name, code or province', provinceSearchPh: 'Province / country', apply: 'Apply', eventKind: 'Event kind', severity: 'Severity 1–5', pid: 'Province id (optional)', dimensions: 'Dimensions', theWorld: 'Shared world', worldOne: 'One world, one server, realtime', noBackups: 'No backups yet.', sha: 'Checksum', bytes: 'Size', file: 'File', newest: 'Newest', roleLocked: 'Owner only', sensitiveTag: 'Sensitive', refreshNow: 'Refresh', page: 'Page', loading: 'Loading…',
    }
  };
  function T(k: string): string { return dict[lang][k] ?? dict.fa[k] ?? k; }

  let token = '';
  try { token = localStorage.getItem('ironfront_admin_token') || ''; } catch { token = ''; }
  let admin: any = null;
  let loginUser = '';
  let loginPass = '';
  let loginError = '';
  let loginBusy = false;
  let tab = 'dashboard';

  let dash: any = null;
  let metrics: any = null;
  let playersData: any = { players: [], total: 0 };
  let playersQuery = '';
  let detail: any = null;
  let detailId = '';
  let ordersData: any = { orders: [] };
  let ordersQuery = '';
  let ordersType = '';
  let ordersOk = '';
  let auditData: any = { audit: [] };
  let auditQuery = '';
  let worldData: any = null;
  let worldQuery = '';
  let weatherData: any = null;
  let anticheatData: any = null;
  let eventsData: any = { events: [] };
  let backupsData: any = { backups: [] };
  let toast = '';
  let toastKind = 'ok';
  let toastTimer: any = null;
  let loading = false;

  let modal: any = null;
  let modalReason = '';
  let modalValues: Record<string, any> = {};
  let modalBusy = false;
  let modalError = '';
  let modalConfirmText = '';

  const tabs = [
    { key: 'dashboard', icon: 'pulse' },
    { key: 'players', icon: 'users' },
    { key: 'orders', icon: 'list' },
    { key: 'audit', icon: 'shield' },
    { key: 'world', icon: 'globe' },
    { key: 'economy', icon: 'coins' },
    { key: 'season', icon: 'clock' },
    { key: 'anticheat', icon: 'radar' },
    { key: 'admins', icon: 'key' },
  ];

  function iconSvg(name: string, cls = ''): string {
    const paths: Record<string, string> = {
      pulse: '<path d="M2 12h4l2-7 4 14 2-7h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
      users: '<circle cx="9" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M3 19c.6-3.4 2.8-5 6-5s5.4 1.6 6 5M16 6a3 3 0 010 5M17.5 19c-.2-2-1-3.5-2.5-4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
      list: '<path d="M8 6h11M8 12h11M8 18h11M4 6h.1M4 12h.1M4 18h.1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
      shield: '<path d="M12 3l8 3v6c0 5-3.4 8.6-8 10.5C7.4 20.6 4 17 4 12V6l8-3z" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M8.5 12l2.4 2.4 4.6-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
      globe: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 12h17M12 3.5c3 2.4 4.5 5.3 4.5 8.5s-1.5 6.1-4.5 8.5c-3-2.4-4.5-5.3-4.5-8.5S9 5.9 12 3.5z" fill="none" stroke="currentColor" stroke-width="1.4"/>',
      coins: '<ellipse cx="12" cy="6.5" rx="7" ry="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M5 6.5v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5M5 11.5v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5" fill="none" stroke="currentColor" stroke-width="1.6"/>',
      clock: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 7v5l3.5 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
      radar: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M12 12l6-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/>',
      key: '<circle cx="8" cy="15" r="3.4" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M10.5 12.5L19 4M15 5l3 3M12.7 7.3l2.2 2.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
      alert: '<path d="M12 3l9 16H3l9-16zM12 9v5M12 17v.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
      refresh: '<path d="M4 12a8 8 0 0113.7-5.6M20 12a8 8 0 01-13.7 5.6M18 4v4h-4M6 20v-4h4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
      search: '<circle cx="10.5" cy="10.5" r="6" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M15 15l5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
      close: '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
      chevron: '<path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
      logout: '<path d="M9 4H5v16h4M15 8l4 4-4 4M19 12H9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    };
    return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.pulse}</svg>`;
  }

  function brandSvg(): string {
    return `<svg viewBox="0 0 64 64" aria-hidden="true">
      <defs><linearGradient id="ag" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ffe9b0"/><stop offset="0.55" stop-color="#e9a84a"/><stop offset="1" stop-color="#9b5d1c"/></linearGradient></defs>
      <path d="M32 4l22 8v18c0 15-9.4 25.7-22 30C19.4 55.7 10 45 10 30V12l22-8z" fill="url(#ag)" opacity=".96"/>
      <path d="M32 12l16 6v13c0 10.8-6.6 18.8-16 22.2C22.6 49.8 16 41.8 16 31V18l16-6z" fill="#08111b" opacity=".72"/>
      <path d="M21 39l11-19 11 19h-6l-5-9-5 9z" fill="#ffd98d"/>
      <path d="M32 20v19" stroke="#ffd98d" stroke-width="2.4" stroke-linecap="round"/>
    </svg>`;
  }

  async function api(path: string, opts: any = {}): Promise<any> {
    const headers: Record<string, string> = {};
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    let res: Response;
    try {
      res = await fetch(path, {
        method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
    } catch {
      throw new Error('apiError');
    }
    let data: any = null;
    try { data = await res.json(); } catch { data = null; }
    if (res.status === 401 || res.status === 403) {
      if (path !== '/api/admin/auth/login') {
        if (res.status === 401) { logoutLocal(); throw new Error('noToken'); }
        throw new Error(data?.error || 'forbidden');
      }
    }
    if (!res.ok) throw new Error(data?.error || `http_${res.status}`);
    return data;
  }

  function errText(code: string): string {
    const map: Record<string, string> = {
      bad_credentials: 'badCred', login_locked: 'locked', too_many_requests: 'locked',
      admin_forbidden: 'forbidden', noToken: 'noToken', confirm_required: 'needReason',
      reason_required: 'needReason', apiError: 'apiError', requires_owner: 'forbidden',
      requires_admin: 'forbidden', player_not_found: 'notFound', country_not_found: 'notFound',
      backup_not_found: 'notFound', invalid_action: 'invalid', username_required: 'invalid',
      text_required: 'invalid', file_required: 'invalid', cid_required: 'invalid',
    };
    if (map[code]) return T(map[code]);
    return code ? `${T('failed')}: ${code}` : T('failed');
  }

  function showToast(msg: string, kind = 'ok') {
    toast = msg; toastKind = kind;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast = ''; }, 3600);
  }
  function logoutLocal() {
    token = ''; admin = null; detail = null; dash = null;
    try { localStorage.removeItem('ironfront_admin_token'); } catch { /* ignore */ }
  }
  async function logout() {
    try { if (token) await fetch('/api/admin/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }); } catch { /* ignore */ }
    logoutLocal();
  }
  async function submitLogin() {
    loginError = ''; loginBusy = true;
    try {
      const r = await fetch('/api/admin/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: loginUser.trim(), password: loginPass }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok) throw new Error(data?.error || 'badCred');
      token = data.token; admin = data.admin;
      try { localStorage.setItem('ironfront_admin_token', token); } catch { /* ignore */ }
      loginPass = '';
      await loadAll();
    } catch (e: any) {
      loginError = errText(e?.message || 'badCred');
    } finally { loginBusy = false; }
  }

  async function loadAll() {
    if (!token) return;
    try {
      const me = await api('/api/admin/me');
      admin = me.admin;
    } catch (e: any) {
      if (e.message === 'noToken' || e.message === 'admin_forbidden') return;
    }
    await loadTab(tab);
    ready = true;
  }
  async function loadTab(t: string) {
    if (!token) return;
    loading = true;
    try {
      if (t === 'dashboard') {
        dash = await api('/api/admin/dashboard');
        metrics = await api('/api/admin/metrics');
      } else if (t === 'players') {
        playersData = await api('/api/admin/players?q=' + encodeURIComponent(playersQuery.trim()));
        if (detailId) detail = await api('/api/admin/player/' + encodeURIComponent(detailId));
      } else if (t === 'orders') {
        const qs = new URLSearchParams();
        if (ordersQuery.trim()) qs.set('q', ordersQuery.trim());
        if (ordersType) qs.set('type', ordersType);
        if (ordersOk) qs.set('ok', ordersOk);
        ordersData = await api('/api/admin/orders?' + qs.toString());
      } else if (t === 'audit') {
        auditData = await api('/api/admin/audit?q=' + encodeURIComponent(auditQuery.trim()));
      } else if (t === 'world') {
        worldData = await api('/api/admin/world?q=' + encodeURIComponent(worldQuery.trim()));
      } else if (t === 'economy') {
        worldData = await api('/api/admin/world?q=');
        eventsData = await api('/api/admin/events');
        dash = await api('/api/admin/dashboard');
      } else if (t === 'season') {
        dash = await api('/api/admin/dashboard');
        metrics = await api('/api/admin/metrics');
        backupsData = await api('/api/admin/backups');
      } else if (t === 'anticheat') {
        anticheatData = await api('/api/admin/anticheat');
      } else if (t === 'admins') {
        dash = await api('/api/admin/dashboard');
        backupsData = await api('/api/admin/backups');
      }
    } catch (e: any) {
      if (e.message !== 'noToken') showToast(errText(e.message), 'err');
    } finally { loading = false; }
  }
  function switchTab(t: string) {
    tab = t;
    loadTab(t);
  }
  async function refresh() {
    if (tab === 'dashboard') { dash = await api('/api/admin/dashboard'); metrics = await api('/api/admin/metrics'); }
    else await loadTab(tab);
  }

  function openConfirm(opts: any) {
    modal = opts;
    modalReason = opts.defaultReason || '';
    modalValues = {};
    modalError = '';
    modalConfirmText = '';
    modalBusy = false;
    for (const f of opts.fields || []) modalValues[f.key] = f.value !== undefined ? f.value : (f.default !== undefined ? f.default : '');
  }
  function closeModal() { if (!modalBusy) modal = null; }
  async function runModal() {
    if (!modal) return;
    if (modal.reasonRequired !== false && !modalReason.trim()) { modalError = T('needReason'); return; }
    if (modal.typedCheck && modalConfirmText.trim() !== modal.typedCheck) { modalError = T('confirmWord'); return; }
    modalBusy = true; modalError = '';
    const params: any = {};
    for (const f of modal.fields || []) {
      let v = modalValues[f.key];
      if (f.type === 'number') {
        if (v === '' || v === null || v === undefined) continue;
        v = Number(v);
        if (Number.isNaN(v)) { modalError = `${f.label}: ${T('invalid')}`; modalBusy = false; return; }
      } else if (f.type === 'checkbox') v = !!v;
      else if (f.type === 'select') {
        if (v === '' && f.optional !== false) continue;
      } else if (typeof v === 'string') { v = v.trim(); if (v === '' && f.optional !== false) continue; }
      params[f.key] = v;
    }
    try {
      await api('/api/admin/action', {
        body: { action: modal.action, target: modal.target || '', reason: modalReason.trim() || modal.action, confirm: true, params },
      });
      showToast(T('done') + ' · ' + modal.title);
      modal = null;
      await loadTab(tab);
    } catch (e: any) {
      modalError = errText(e.message);
    } finally { modalBusy = false; }
  }

  function openPlayerAction(action: string, username: string) {
    const titles: Record<string, string> = { ban: 'ban', mute: 'mute', unban: 'unban', unmute: 'unmute', kick_sessions: 'kick', warn: 'warn', dm: 'dm', release_country: 'release' };
    const fields: any[] = [];
    if (action === 'ban' || action === 'mute') fields.push({ key: 'duration_hours', label: T('durationH'), type: 'number', optional: true, default: action === 'ban' ? 24 : 6 });
    if (action === 'warn' || action === 'dm') {
      fields.push({ key: 'text_fa', label: T('textFa'), type: 'text', default: '' });
      fields.push({ key: 'text_en', label: T('textEn'), type: 'text', default: '' });
    }
    openConfirm({ action, target: username, title: T(titles[action] || action), fields, reasonRequired: ['warn', 'dm', 'kick_sessions'].includes(action) ? false : true, defaultReason: '' });
  }
  function openCompensate(username: string) {
    openConfirm({
      action: 'compensate', target: username, title: T('compensate'), reasonRequired: true,
      fields: [
        { key: 'money', label: T('money'), type: 'number', default: 0 },
        { key: 'oil', label: T('oil'), type: 'number', default: 0 },
        { key: 'food', label: T('food'), type: 'number', default: 0 },
        { key: 'manpower', label: T('manpower'), type: 'number', default: 0 },
      ],
    });
  }
  function openEditCountry(c: any) {
    openConfirm({
      action: 'country_edit', target: String(c.cid), title: T('editCountry') + ' · ' + (lang === 'fa' ? c.fa : c.name), reasonRequired: true,
      fields: [
        { key: 'cid', label: 'CID', type: 'number', value: c.cid },
        { key: 'money', label: T('money'), type: 'number', value: Math.round(c.money) },
        { key: 'oil', label: T('oil'), type: 'number', value: Math.round(c.oil) },
        { key: 'food', label: T('food'), type: 'number', value: Math.round(c.food) },
        { key: 'manpower', label: T('manpower'), type: 'number', value: Math.round(c.manpower) },
        { key: 'score', label: T('score'), type: 'number', value: Math.round(c.score) },
        { key: 'tech_industry', label: 'Tech industry', type: 'number', value: c.tech?.[0] ?? 0 },
        { key: 'tech_arms', label: 'Tech arms', type: 'number', value: c.tech?.[1] ?? 0 },
        { key: 'tech_logistics', label: 'Tech logistics', type: 'number', value: c.tech?.[2] ?? 0 },
        { key: 'alive', label: 'Alive', type: 'checkbox', value: !!c.alive },
      ],
    });
  }
  function openWorldAction(act: string, title: string, target: string, fields: any[]) {
    openConfirm({ action: act, target, title: T(title), fields, reasonRequired: true });
  }
  function openEconomyEdit() {
    const e = worldData?.economy || {};
    openConfirm({
      action: 'economy_edit', target: 'world', title: T('editEconomy'), reasonRequired: true,
      fields: [
        { key: 'oil_price', label: T('oilPrice'), type: 'number', value: e.oil_price ?? 60 },
        { key: 'food_price', label: T('foodPrice'), type: 'number', value: e.food_price ?? 30 },
        { key: 'goods_price', label: T('goodsPrice'), type: 'number', value: e.goods_price ?? 40 },
        { key: 'world_tension', label: T('tension'), type: 'number', value: Math.round(e.world_tension ?? 0) },
      ],
    });
  }
  function openEventTrigger() {
    openConfirm({
      action: 'event_trigger', target: 'world', title: T('triggerEvent'), reasonRequired: true,
      fields: [
        { key: 'kind', label: T('eventKind'), type: 'text', default: 'admin_event' },
        { key: 'title_fa', label: T('textFa'), type: 'text', default: '' },
        { key: 'title_en', label: T('textEn'), type: 'text', default: '' },
        { key: 'pid', label: T('pid'), type: 'number', optional: true },
        { key: 'severity', label: T('severity'), type: 'number', default: 2 },
      ],
    });
  }
  function openBroadcast() {
    openConfirm({
      action: 'broadcast', target: 'all', title: T('broadcast'), reasonRequired: true,
      fields: [
        { key: 'text', label: T('textFa'), type: 'text', default: '' },
        { key: 'text_en', label: T('textEn'), type: 'text', default: '' },
      ],
    });
  }
  function openSpeed() {
    openConfirm({
      action: 'server_speed', target: 'server', title: T('speedSet'), reasonRequired: true,
      fields: [{ key: 'speed', label: T('speed') + ' (0.25–8)', type: 'number', value: dash?.speed ?? 1 }],
    });
  }
  function openMaintenance(on: boolean) {
    openConfirm({
      action: 'maintenance', target: 'server', title: T('maintenance'), reasonRequired: true,
      fields: [{ key: 'on', label: T('maintenance'), type: 'checkbox', value: on }],
    });
  }
  function openSeasonEnd() { openConfirm({ action: 'season_end', target: 'season', title: T('seasonEnd'), reasonRequired: true, fields: [] }); }
  function openSeasonStart() { openConfirm({ action: 'season_start', target: 'season', title: T('seasonStart'), reasonRequired: true, fields: [] }); }
  function openCreateAdmin() {
    openConfirm({
      action: 'admin_create', target: 'admin', title: T('createAdmin'), reasonRequired: true,
      fields: [
        { key: 'username', label: T('username'), type: 'text', default: '' },
        { key: 'password', label: T('passwordNew'), type: 'text', default: '' },
        { key: 'role', label: T('role'), type: 'select', default: 'moderator', options: ['moderator', 'admin', 'owner'] },
      ],
    });
  }
  function openAdminRole(a: any) {
    openConfirm({
      action: 'admin_role', target: a.username, title: T('changeRole') + ' · ' + a.username, reasonRequired: true,
      fields: [{ key: 'role', label: T('role'), type: 'select', value: a.role, options: ['moderator', 'admin', 'owner'] }],
    });
  }
  function openDisableAdmin(a: any) {
    openConfirm({ action: 'admin_disable', target: a.username, title: T('disableAdmin') + ' · ' + a.username, reasonRequired: true, fields: [] });
  }
  function openRestore(file: string) {
    openConfirm({
      action: 'restore', target: file, title: T('restore') + ' · ' + file, reasonRequired: true,
      typedCheck: file,
      fields: [{ key: 'file', label: T('file'), type: 'text', value: file }],
    });
  }
  function openBackup() {
    openConfirm({ action: 'backup', target: 'db', title: T('backupNow'), reasonRequired: true, defaultReason: 'manual backup', fields: [] });
  }
  function openWarn(username: string) { openPlayerAction('warn', username); }
  function openDm(username: string) { openPlayerAction('dm', username); }
  function openRelease(username: string) { openPlayerAction('release_country', username); }

  function fmtTime(ts: number): string {
    if (!ts) return '—';
    try { return new Date(ts * 1000).toLocaleString(lang === 'fa' ? 'fa-IR' : 'en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }
    catch { return String(ts); }
  }
  function fmtUptime(s: number): string {
    if (!s) return '—';
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m ${Math.floor(s % 60)}s`;
  }
  function fmtBytes(n: number): string {
    if (!n) return '0';
    return n > 1048576 ? (n / 1048576).toFixed(2) + ' MB' : (n / 1024).toFixed(0) + ' KB';
  }
  function num(v: any): string { return Number(v || 0).toLocaleString(lang === 'fa' ? 'fa-IR' : 'en-US'); }
  function shortJson(v: any): string { if (!v) return '—'; const s = typeof v === 'string' ? v : JSON.stringify(v); return s.length > 160 ? s.slice(0, 160) + '…' : s; }
  function sparkPath(points: any[], key: string, w = 560, h = 110): string {
    if (!points || points.length < 2) return '';
    const vals = points.map((p) => Number(p[key] || 0));
    const max = Math.max(...vals, 1e-9), min = Math.min(...vals, 0);
    const span = max - min || 1;
    return vals.map((v, i) => `${i === 0 ? 'M' : 'L'}${(i / (vals.length - 1) * w).toFixed(1)},${(h - ((v - min) / span) * (h - 12) - 6).toFixed(1)}`).join(' ');
  }
  function sparkVals(points: any[], key: string): string { return points && points.length ? num(points[points.length - 1][key]) : '—'; }
  function roleLabel(r: string): string { return r === 'owner' ? T('roleOwner') : r === 'admin' ? T('roleAdmin') : T('roleMod'); }
  function warnCount(): number { return dash?.alerts?.filter((a: any) => a.level !== 'ok').length || 0; }
  function statusOf(code: string): string { return code === 'ok' ? 'ok' : code === 'warn' ? 'warn' : 'bad'; }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && modal) closeModal();
  }

  onMount(async () => {
    clockTimer = setInterval(() => { now = Date.now(); }, 1000);
    window.addEventListener('keydown', onKey);
    try { lang = (localStorage.getItem('ironfront_admin_lang') as Lang) || 'fa'; } catch { /* ignore */ }
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
    if (token) await loadAll();
    else ready = true;
    pollTimer = setInterval(async () => {
      if (!token || !admin || modal || document.hidden) return;
      try {
        if (tab === 'dashboard') {
          dash = await api('/api/admin/dashboard');
          metrics = await api('/api/admin/metrics');
        } else if (tab === 'season' || tab === 'admins') {
          dash = await api('/api/admin/dashboard');
        }
      } catch { /* keep last data; poll errors do not spam */ }
    }, 3000);
  });
  onDestroy(() => {
    clearInterval(clockTimer); clearInterval(pollTimer); clearTimeout(toastTimer);
    window.removeEventListener('keydown', onKey);
  });

  function toggleLang() {
    lang = lang === 'fa' ? 'en' : 'fa';
    try { localStorage.setItem('ironfront_admin_lang', lang); } catch { /* ignore */ }
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
  }
</script>

<svelte:head><title>{T('panel')} · آیرون‌فرانت</title></svelte:head>

<div class="admin-shell" dir={lang === 'fa' ? 'rtl' : 'ltr'} lang={lang}>
  <div class="aurora" aria-hidden="true">
    <div class="orb orb-a"></div><div class="orb orb-b"></div><div class="orb orb-c"></div>
    <div class="grid-layer"></div><div class="scan-line"></div>
  </div>

  {#if !admin}
    <div class="login-wrap">
      <div class="login-card">
        <div class="login-emblem">{@html brandSvg()}</div>
        <div class="eyebrow"><span class="live-dot"></span>{T('worldOne')}</div>
        <h1>{T('panel')}</h1>
        <p class="sub">{T('loginSub')}</p>
        {#if loginError}<div class="form-error" role="alert">{loginError}</div>{/if}
        <label class="field">
          <span>{T('username')}</span>
          <input type="text" bind:value={loginUser} autocomplete="username" placeholder={T('username')} on:keydown={(e) => { if (e.key === 'Enter') submitLogin(); }} />
        </label>
        <label class="field">
          <span>{T('password')}</span>
          <input type="password" bind:value={loginPass} autocomplete="current-password" placeholder={T('password')} on:keydown={(e) => { if (e.key === 'Enter') submitLogin(); }} />
        </label>
        <button class="primary-btn" on:click={submitLogin} disabled={loginBusy || !loginUser.trim() || !loginPass}>
          {loginBusy ? T('loggingIn') : T('enter')}
          <span class="btn-arrow">{@html iconSvg('chevron')}</span>
        </button>
        <div class="login-foot">
          <button class="ghost-btn" on:click={toggleLang}>{T('language')}</button>
          <span class="muted small">{T('mysql')} · {T('realtime') || T('live')}</span>
        </div>
      </div>
      <div class="login-art" aria-hidden="true">
        <div class="radar"><span class="radar-sweep"></span><span class="radar-blip b1"></span><span class="radar-blip b2"></span><span class="radar-blip b3"></span></div>
      </div>
    </div>
  {:else}
    <aside class="sidebar">
      <div class="side-brand">
        <div class="brand-emblem">{@html brandSvg()}</div>
        <div><b>{T('panel')}</b><small>{T('radius')}</small></div>
      </div>
      <nav class="side-nav" aria-label={T('menu')}>
        {#each tabs as t}
          <button class="nav-item" class:active={tab === t.key} on:click={() => switchTab(t.key)}>
            <span class="nav-ico">{@html iconSvg(t.icon)}</span>
            <span class="nav-label">{T(t.key === 'economy' ? 'economy' : t.key)}</span>
            {#if t.key === 'dashboard' && warnCount() > 0}<span class="nav-badge">{warnCount()}</span>{/if}
          </button>
        {/each}
      </nav>
      <div class="side-foot">
        <div class="who">
          <span class="avatar">{(admin.username || '?').slice(0, 2).toUpperCase()}</span>
          <div><b>{admin.username}</b><small>{roleLabel(admin.role)}</small></div>
        </div>
        <div class="side-actions">
          <button class="ghost-btn" on:click={toggleLang}>{T('language')}</button>
          <button class="ghost-btn danger" on:click={logout}>{@html iconSvg('logout')}<span>{T('logout')}</span></button>
        </div>
      </div>
    </aside>

    <main class="main">
      <header class="topbar">
        <div class="top-left">
          <h1>{T(tab === 'economy' ? 'economy' : tab)}</h1>
          <div class="live-meta"><span class="live-dot"></span>{T('liveDot')} · {T('tick')} {num(dash?.tick)} · {new Date(now).toLocaleTimeString(lang === 'fa' ? 'fa-IR' : 'en-US')}</div>
        </div>
        <div class="top-right">
          {#if dash?.server}
            <span class="status-pill" class:ok={dash.server.db_ok} class:bad={!dash.server.db_ok}><span class="dot"></span>{T('db')} {dash.server.db_ok ? T('dbOk') : T('dbErr')}</span>
            <span class="top-chip">{T('memory')} {num(dash.server.memory_mb)}MB</span>
          {/if}
          <button class="icon-btn" class:spinning={loading} on:click={refresh} title={T('refresh')} aria-label={T('refresh')}>{@html iconSvg('refresh')}</button>
        </div>
      </header>

      {#if toast}
        <div class="toast" class:err={toastKind === 'err'} role="status">{toast}</div>
      {/if}

      <div class="content">
        {#if tab === 'dashboard'}
          {#if dash}
            <section class="alert-row">
              {#each dash.alerts as a}
                <div class="alert-card {statusOf(a.level)}">
                  <span class="alert-ico">{@html iconSvg(a.level === 'ok' ? 'shield' : 'alert')}</span>
                  <span>{lang === 'fa' ? a.fa : a.en}</span>
                </div>
              {/each}
            </section>
            <section class="stat-grid">
              <div class="stat-card">
                <div class="stat-ico">{@html iconSvg('users')}</div>
                <div class="stat-body"><small>{T('online')}</small><b>{num(dash.players)}</b><span class="stat-sub">{T('users') || T('players')} {num(dash.users)}</span></div>
                <div class="stat-glow"></div>
              </div>
              <div class="stat-card">
                <div class="stat-ico">{@html iconSvg('pulse')}</div>
                <div class="stat-body"><small>{T('ws')}</small><b>{num(dash.ws_connections)}</b><span class="stat-sub">{T('sessions')} {num(dash.sessions)}</span></div>
                <div class="stat-glow"></div>
              </div>
              <div class="stat-card">
                <div class="stat-ico">{@html iconSvg('shield')}</div>
                <div class="stat-body"><small>{T('countriesAlive')}</small><b>{num(dash.countries_alive)}</b><span class="stat-sub">{T('bans')} {num(dash.active_bans)}</span></div>
                <div class="stat-glow"></div>
              </div>
              <div class="stat-card">
                <div class="stat-ico">{@html iconSvg('radar')}</div>
                <div class="stat-body"><small>{T('wars')}</small><b>{num(dash.war_count)}</b><span class="stat-sub">{T('ordersToday')} {num(dash.orders_today)}</span></div>
                <div class="stat-glow"></div>
              </div>
              <div class="stat-card">
                <div class="stat-ico">{@html iconSvg('clock')}</div>
                <div class="stat-body"><small>{T('tickMs')}</small><b>{num(dash.server.tick_ms)}<em>ms</em></b><span class="stat-sub">{T('persistMs')} {num(dash.server.persist_ms)}ms</span></div>
                <div class="stat-glow"></div>
              </div>
              <div class="stat-card">
                <div class="stat-ico">{@html iconSvg('globe')}</div>
                <div class="stat-body"><small>{T('uptime')}</small><b>{fmtUptime(dash.server.uptime_sec)}</b><span class="stat-sub">{T('errorCount')} {num(dash.server.error_count)}</span></div>
                <div class="stat-glow"></div>
              </div>
            </section>

            <div class="dash-grid">
              <section class="panel wide">
                <div class="panel-head">
                  <div><h2>{T('metrics')}</h2><small>{T('auto')}</small></div>
                  <div class="legend"><span class="lg tick"></span>{T('tickMs')}<span class="lg db"></span>DB<small>ms</small></div>
                </div>
                {#if metrics?.metrics?.length > 1}
                  <svg class="spark" viewBox="0 0 560 120" preserveAspectRatio="none" role="img" aria-label={T('metrics')}>
                    <defs>
                      <linearGradient id="mg1" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#ffd27d" stop-opacity=".34"/><stop offset="1" stop-color="#ffd27d" stop-opacity="0"/></linearGradient>
                    </defs>
                    <path d="M0 112H560M0 62H560M0 12H560" stroke="rgba(150,190,230,.12)" stroke-width="1" />
                    <path d={sparkPath(metrics.metrics, 'tick_ms')} fill="none" stroke="#ffd27d" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
                    <path d={sparkPath(metrics.metrics, 'db_ms')} fill="none" stroke="#67d7c0" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
                  </svg>
                  <div class="metric-feet">
                    <span>{T('tickMs')} <b>{sparkVals(metrics.metrics, 'tick_ms')}</b> ms</span>
                    <span>DB <b>{sparkVals(metrics.metrics, 'db_ms')}</b> ms</span>
                    <span>{T('memory')} <b>{sparkVals(metrics.metrics, 'memory_mb')}</b> MB</span>
                    <span>{T('ws')} <b>{sparkVals(metrics.metrics, 'ws')}</b></span>
                  </div>
                {:else}
                  <div class="empty">{T('noData')}</div>
                {/if}
              </section>

              <section class="panel">
                <div class="panel-head"><div><h2>{T('economyNow')}</h2><small>{T('theWorld')}</small></div></div>
                <div class="econ-grid">
                  <div><small>{T('money')}</small><b>{num(dash.economy.money)}</b></div>
                  <div><small>{T('oil')}</small><b>{num(dash.economy.oil)}</b></div>
                  <div><small>{T('food')}</small><b>{num(dash.economy.food)}</b></div>
                  <div><small>{T('manpower')}</small><b>{num(dash.economy.manpower)}</b></div>
                  <div class="price"><small>{T('oilPrice')}</small><b>${num(dash.economy.oil_price)}</b></div>
                  <div class="price"><small>{T('foodPrice')}</small><b>${num(dash.economy.food_price)}</b></div>
                  <div class="price"><small>{T('goodsPrice')}</small><b>${num(dash.economy.goods_price)}</b></div>
                  <div class="price"><small>{T('tension')}</small><b>{num(dash.economy.world_tension)}%</b></div>
                </div>
              </section>

              <section class="panel">
                <div class="panel-head"><div><h2>{T('seasonNow')}</h2><small>{T('oneWorld') || T('theWorld')}</small></div></div>
                {#if dash.season}
                  <div class="season-card">
                    <div class="season-name">{dash.season.name}</div>
                    <div class="kv"><span>{T('tick')}</span><b>{num(dash.tick)}</b></div>
                    <div class="kv"><span>{T('speed')}</span><b>×{num(dash.speed)}</b></div>
                    <div class="kv"><span>{T('live')}</span><b>{dash.season.state}</b></div>
                  </div>
                {:else}<div class="empty">{T('noData')}</div>{/if}
              </section>

              <section class="panel wide">
                <div class="panel-head"><div><h2>{T('warsList')}</h2><small>{T('theWorld')}</small></div></div>
                {#if dash.wars?.length}
                  <div class="chip-list">
                    {#each dash.wars.slice(0, 12) as w}
                      <button class="chip danger" on:click={() => openWorldAction('ceasefire', 'stopWar', `${w.a}:${w.b}`, [{ key: 'a', label: 'A', type: 'number', value: w.a }, { key: 'b', label: 'B', type: 'number', value: w.b }])}>
                        <span>{lang === 'fa' ? (w.a_name || w.a) : (w.a_name || w.a)} × {w.b_name || w.b}</span>
                        <small>{T('stopWar')}</small>
                      </button>
                    {/each}
                  </div>
                {:else}<div class="empty">{T('noData')}</div>{/if}
              </section>

              <section class="panel wide">
                <div class="panel-head"><div><h2>{T('recentErrors')}</h2><small>{T('errorFeed')}</small></div></div>
                {#if dash.errors?.length}
                  <div class="log-feed">
                    {#each dash.errors as e}
                      <div class="log-row"><span class="sev {e.level}">{e.level}</span><b>{e.source}</b><span class="grow">{e.message}</span><time>{fmtTime(e.ts)}</time></div>
                    {/each}
                  </div>
                {:else}<div class="empty">{T('noData')}</div>{/if}
              </section>
            </div>
          {:else}
            <div class="empty">{T('loading')}</div>
          {/if}

        {:else if tab === 'players'}
          <section class="panel">
            <div class="toolbar">
              <div class="search-wrap"><span class="search-ico">{@html iconSvg('search')}</span><input type="text" bind:value={playersQuery} placeholder={T('search')} on:keydown={(e) => { if (e.key === 'Enter') loadTab('players'); }} /></div>
              <button class="ghost-btn" on:click={() => loadTab('players')}>{T('refreshNow')}</button>
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>{T('user')}</th><th>{T('country')}</th><th>{T('score')}</th><th>{T('sessions')}</th><th>{T('lastSeen')}</th><th></th></tr></thead>
                <tbody>
                  {#each playersData.players as p}
                    <tr class:selected={detailId === p.id} on:click={() => { detailId = p.id; loadTab('players'); }}>
                      <td><b>{p.username}</b><div class="tags">{#if p.guest}<span class="tag">{T('guest')}</span>{/if}{#each p.bans as b}<span class="tag bad">{b.kind}</span>{/each}</div></td>
                      <td>{#if p.country}{lang === 'fa' ? (p.country.fa || p.country.name) : p.country.name}<small> #{p.country.cid}</small>{:else}<span class="muted">{T('noCountry')}</span>{/if}</td>
                      <td>{num(p.country?.score || 0)}</td>
                      <td>{num(p.active_sessions)}</td>
                      <td>{fmtTime(p.last_seen_at)}</td>
                      <td class="row-actions"><button class="tiny" on:click|stopPropagation={() => { detailId = p.id; loadTab('players'); }}>{T('playerDetail')}</button></td>
                    </tr>
                  {:else}<tr><td colspan="6" class="empty">{T('noData')}</td></tr>{/each}
                </tbody>
              </table>
            </div>
            {#if detail}
              <div class="detail-panel">
                <div class="detail-head">
                  <div><h2>{detail.username}</h2><small>{detail.user_id || detail.id} · {detail.guest ? T('guest') : T('registered')} · {T('created')} {fmtTime(detail.created_at)}</small></div>
                  <button class="icon-btn" on:click={() => { detail = null; detailId = ''; }} aria-label={T('close')}>{@html iconSvg('close')}</button>
                </div>
                {#if detail.country}
                  <div class="country-strip">
                    <b>{lang === 'fa' ? (detail.country.fa || detail.country.name) : detail.country.name}</b>
                    <span>{T('moneyShort')} {num(detail.country.money)}</span><span>{T('oilShort')} {num(detail.country.oil)}</span><span>{T('foodShort')} {num(detail.country.food)}</span><span>{T('mpShort')} {num(detail.country.manpower)}</span>
                  </div>
                {/if}
                <div class="action-row">
                  <button class="danger-btn" on:click={() => openPlayerAction('ban', detail.username)}>{T('ban')}</button>
                  <button class="ghost-btn" on:click={() => openPlayerAction('mute', detail.username)}>{T('mute')}</button>
                  <button class="ghost-btn" on:click={() => openPlayerAction('unban', detail.username)}>{T('unban')}</button>
                  <button class="ghost-btn" on:click={() => openPlayerAction('unmute', detail.username)}>{T('unmute')}</button>
                  <button class="ghost-btn" on:click={() => openPlayerAction('kick_sessions', detail.username)}>{T('kick')}</button>
                  <button class="ghost-btn" on:click={() => openWarn(detail.username)}>{T('warn')}</button>
                  <button class="ghost-btn" on:click={() => openDm(detail.username)}>{T('dm')}</button>
                  <button class="ghost-btn" on:click={() => openCompensate(detail.username)}>{T('compensate')}</button>
                  <button class="ghost-btn danger" on:click={() => openRelease(detail.username)}>{T('release')}</button>
                </div>
                <div class="mini-grid">
                  <div>
                    <h3>{T('bansList')}</h3>
                    {#each detail.bans as b}
                      <div class="mini-row"><span class="tag" class:bad={b.active}>{b.kind}</span><span class="grow">{b.reason}</span><small>{fmtTime(b.created_at)}{#if b.expires_at} → {fmtTime(b.expires_at)}{/if}</small></div>
                    {:else}<div class="empty small">{T('noData')}</div>{/each}
                  </div>
                  <div>
                    <h3>{T('sessionsList')}</h3>
                    {#each detail.sessions.slice(0, 8) as s}
                      <div class="mini-row"><span class="tag">{s.ip}</span><span class="grow">{s.user_agent || '—'}</span><small>{fmtTime(s.created_at)}</small></div>
                    {:else}<div class="empty small">{T('noData')}</div>{/each}
                  </div>
                  <div>
                    <h3>{T('ordersList')}</h3>
                    {#each detail.orders.slice(0, 8) as o}
                      <div class="mini-row"><span class={`tag ${o.ok ? 'ok' : 'bad'}`}>{o.order_type}</span><span class="grow">{shortJson(o.order_json)}</span><small>{fmtTime(o.ts)}</small></div>
                    {:else}<div class="empty small">{T('noData')}</div>{/each}
                  </div>
                  <div>
                    <h3>{T('chatsList')}</h3>
                    {#each detail.chats.slice(0, 8) as c}
                      <div class="mini-row"><span class="tag">{c.channel}</span><span class="grow">{c.text}</span></div>
                    {:else}<div class="empty small">{T('noData')}</div>{/each}
                  </div>
                </div>
              </div>
            {/if}
          </section>

        {:else if tab === 'orders'}
          <section class="panel">
            <div class="toolbar">
              <div class="search-wrap"><span class="search-ico">{@html iconSvg('search')}</span><input type="text" bind:value={ordersQuery} placeholder={T('search')} on:keydown={(e) => { if (e.key === 'Enter') loadTab('orders'); }} /></div>
              <input class="compact" type="text" bind:value={ordersType} placeholder={T('type')} />
              <select class="compact" bind:value={ordersOk}><option value="">{T('all')}</option><option value="1">{T('okOnly')}</option><option value="0">{T('failOnly')}</option></select>
              <button class="ghost-btn" on:click={() => loadTab('orders')}>{T('refreshNow')}</button>
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>{T('time')}</th><th>{T('user')}</th><th>{T('type')}</th><th>{T('result')}</th><th>{T('ip')}</th><th>{T('action')}</th></tr></thead>
                <tbody>
                  {#each ordersData.orders as o}
                    <tr>
                      <td>{fmtTime(o.ts)}<small>tick {num(o.tick)}</small></td>
                      <td>{o.username}<small>#{o.cid ?? '—'}</small></td>
                      <td><span class="tag">{o.order_type}</span></td>
                      <td><span class={`tag ${o.ok ? 'ok' : 'bad'}`}>{o.ok ? T('okOnly') : (o.error || T('failOnly'))}</span></td>
                      <td>{o.ip}</td>
                      <td class="json-cell">{shortJson(o.order_json)}</td>
                    </tr>
                  {:else}<tr><td colspan="6" class="empty">{T('noData')}</td></tr>{/each}
                </tbody>
              </table>
            </div>
          </section>

        {:else if tab === 'audit'}
          <section class="panel">
            <div class="toolbar">
              <div class="search-wrap"><span class="search-ico">{@html iconSvg('search')}</span><input type="text" bind:value={auditQuery} placeholder={T('search')} on:keydown={(e) => { if (e.key === 'Enter') loadTab('audit'); }} /></div>
              <button class="ghost-btn" on:click={() => loadTab('audit')}>{T('refreshNow')}</button>
            </div>
            <div class="audit-list">
              {#each auditData.audit as a}
                <div class="audit-card">
                  <div class="audit-head">
                    <span class={`tag ${a.ok ? 'ok' : 'bad'}`}>{a.action}</span>
                    <b>{a.admin_username}</b><span class="role-chip">{roleLabel(a.role)}</span>
                    <span class="grow">{a.target}</span><time>{fmtTime(a.ts)}</time>
                  </div>
                  <div class="audit-reason">{a.reason || '—'}</div>
                  {#if a.before_json || a.after_json}
                    <div class="audit-diff">
                      <div><small>{T('before')}</small><code>{shortJson(a.before_json)}</code></div>
                      <div><small>{T('after')}</small><code>{shortJson(a.after_json)}</code></div>
                    </div>
                  {/if}
                  {#if a.error}<div class="audit-err">{a.error}</div>{/if}
                </div>
              {:else}<div class="empty">{T('noData')}</div>{/each}
            </div>
          </section>

        {:else if tab === 'world'}
          <section class="panel">
            <div class="toolbar">
              <div class="search-wrap"><span class="search-ico">{@html iconSvg('search')}</span><input type="text" bind:value={worldQuery} placeholder={T('countrySearchPh')} on:keydown={(e) => { if (e.key === 'Enter') loadTab('world'); }} /></div>
              <button class="ghost-btn" on:click={() => loadTab('world')}>{T('refreshNow')}</button>
            </div>
            {#if worldData}
              <div class="world-strip">
                <div><small>{T('tick')}</small><b>{num(worldData.tick)}</b></div>
                <div><small>{T('wars')}</small><b>{num(worldData.wars?.length || 0)}</b></div>
                <div><small>{T('alliancesList')}</small><b>{num(worldData.alliances?.length || 0)}</b></div>
                <div><small>{T('tension')}</small><b>{num(worldData.economy?.world_tension)}%</b></div>
                <div><small>{T('speed')}</small><b>×{num(worldData.economy?.speed)}</b></div>
              </div>
              {#if worldData.wars?.length}
                <div class="sub-head">{T('warsList')}</div>
                <div class="chip-list">
                  {#each worldData.wars as w}
                    <button class="chip danger" on:click={() => openWorldAction('ceasefire', 'stopWar', `${w.a}:${w.b}`, [{ key: 'a', label: 'A', type: 'number', value: w.a }, { key: 'b', label: 'B', type: 'number', value: w.b }])}>
                      <span>{w.a_fa || w.a_name} × {w.b_fa || w.b_name}</span><small>{T('stopWar')}</small>
                    </button>
                  {/each}
                </div>
              {/if}
              {#if worldData.provinces?.length}
                <div class="sub-head">Provinces · {worldData.provinces.length}</div>
                <div class="table-wrap short">
                  <table><thead><tr><th>PID</th><th>{T('province')}</th><th>{T('country')}</th><th>Owner / Ctrl</th><th></th></tr></thead>
                    <tbody>{#each worldData.provinces.slice(0, 40) as p}
                      <tr><td>{p.pid}</td><td>{lang === 'fa' ? p.fa : p.name}</td><td>{p.cid}</td><td>{p.owner} / {p.controller}</td>
                        <td><button class="tiny" on:click={() => openWorldAction('return_province', 'returnProvince', String(p.pid), [{ key: 'pid', label: 'PID', type: 'number', value: p.pid }])}>{T('returnProvince')}</button></td>
                      </tr>{/each}</tbody>
                  </table>
                </div>
              {/if}
              <div class="table-wrap">
                <table>
                  <thead><tr><th>#</th><th>{T('country')}</th><th>{T('user')}</th><th>{T('provinces')}</th><th>{T('moneyShort')}</th><th>{T('score')}</th><th></th></tr></thead>
                  <tbody>
                    {#each worldData.countries.slice(0, 120) as c}
                      <tr class:dead={!c.alive}>
                        <td>{c.cid}</td>
                        <td><b>{lang === 'fa' ? c.fa : c.name}</b><small> {c.id}</small></td>
                        <td>{#if c.username}{c.username}{:else}<span class="muted">AI · {c.personality}</span>{/if}</td>
                        <td>{num(c.owned)} / {num(c.controlled)}</td>
                        <td>{num(c.money)}</td>
                        <td>{num(c.score)}</td>
                        <td class="row-actions">
                          <button class="tiny" on:click={() => openEditCountry(c)}>{T('editCountry')}</button>
                          {#if c.username}<button class="tiny danger" on:click={() => openRelease(c.username)}>{T('release')}</button>{/if}
                        </td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            {:else}<div class="empty">{T('loading')}</div>{/if}
          </section>

        {:else if tab === 'economy'}
          <div class="two-col">
            <section class="panel">
              <div class="panel-head"><div><h2>{T('economyNow')}</h2><small>{T('oneWorld') || T('theWorld')}</small></div>
                <button class="ghost-btn" on:click={openEconomyEdit}>{T('editEconomy')}</button>
              </div>
              {#if worldData?.economy}
                <div class="econ-grid wide">
                  <div class="price"><small>{T('oilPrice')}</small><b>${num(worldData.economy.oil_price)}</b></div>
                  <div class="price"><small>{T('foodPrice')}</small><b>${num(worldData.economy.food_price)}</b></div>
                  <div class="price"><small>{T('goodsPrice')}</small><b>${num(worldData.economy.goods_price)}</b></div>
                  <div class="price"><small>{T('tension')}</small><b>{num(worldData.economy.world_tension)}%</b></div>
                </div>
                <div class="action-row">
                  <button class="primary-outline" on:click={openEventTrigger}>{T('triggerEvent')}</button>
                  <button class="ghost-btn" on:click={openBroadcast}>{T('broadcast')}</button>
                </div>
              {:else}<div class="empty">{T('loading')}</div>{/if}
            </section>
            <section class="panel">
              <div class="panel-head"><div><h2>{T('eventsList')}</h2><small>Live</small></div></div>
              <div class="log-feed scroll">
                {#each eventsData.events.slice(0, 40) as ev}
                  <div class="log-row"><span class="tag">{ev.kind}</span><span class="grow">{lang === 'fa' ? ev.text_fa : ev.text_en}</span><time>tick {num(ev.tick)}</time></div>
                {:else}<div class="empty">{T('noData')}</div>{/each}
              </div>
            </section>
          </div>

        {:else if tab === 'season'}
          <div class="two-col">
            <section class="panel">
              <div class="panel-head"><div><h2>{T('seasonNow')}</h2><small>{T('theWorld')}</small></div></div>
              {#if dash?.season}
                <div class="season-card big">
                  <div class="season-name">{dash.season.name}</div>
                  <div class="kv"><span>ID</span><b>#{dash.season.id}</b></div>
                  <div class="kv"><span>{T('tick')}</span><b>{num(dash.tick)}</b></div>
                  <div class="kv"><span>{T('speed')}</span><b>×{num(dash.speed)}</b></div>
                  <div class="kv"><span>{T('live')}</span><b>{dash.season.state}</b></div>
                </div>
              {:else}<div class="empty">{T('noData')}</div>{/if}
              <div class="action-row">
                <button class="ghost-btn" on:click={openSpeed}>{T('speedSet')}</button>
                <button class="ghost-btn" class:active={dash?.server?.maintenance} on:click={() => openMaintenance(!dash?.server?.maintenance)}>{T('maintenance')}: {dash?.server?.maintenance ? T('on') || 'ON' : 'OFF'}</button>
                <button class="danger-btn" on:click={openSeasonEnd}>{T('seasonEnd')}</button>
                <button class="primary-outline" on:click={openSeasonStart}>{T('seasonStart')}</button>
              </div>
              {#if dash?.season_history?.length}
                <div class="sub-head">History</div>
                {#each dash.season_history as s}
                  <div class="mini-row"><span>{s.name}</span><span class="grow">{s.state}</span><b>{num(s.top_score)}</b></div>
                {/each}
              {/if}
            </section>
            <section class="panel">
              <div class="panel-head"><div><h2>{T('health')}</h2><small>{T('db')}: {dash?.server?.db_host}</small></div></div>
              {#if dash?.server}
                <div class="health-grid">
                  <div><small>{T('db')}</small><b class:good={dash.server.db_ok} class:bad={!dash.server.db_ok}>{dash.server.db_ok ? T('dbOk') : T('dbErr')}</b></div>
                  <div><small>{T('tickMs')}</small><b>{num(dash.server.tick_ms)} ms</b></div>
                  <div><small>{T('persistMs')}</small><b>{num(dash.server.persist_ms)} ms</b></div>
                  <div><small>{T('memory')}</small><b>{num(dash.server.memory_mb)} MB</b></div>
                  <div><small>{T('uptime')}</small><b>{fmtUptime(dash.server.uptime_sec)}</b></div>
                  <div><small>{T('errorCount')}</small><b>{num(dash.server.error_count)}</b></div>
                </div>
              {/if}
              {#if metrics?.errors?.length}
                <div class="log-feed scroll short">
                  {#each metrics.errors.slice(0, 20) as e}
                    <div class="log-row"><span class="sev {e.level}">{e.level}</span><b>{e.source}</b><span class="grow">{e.message}</span></div>
                  {/each}
                </div>
              {/if}
            </section>
          </div>

        {:else if tab === 'anticheat'}
          <div class="two-col">
            <section class="panel">
              <div class="panel-head"><div><h2>{T('anomalies')}</h2><small>{T('anticheat')}</small></div><button class="ghost-btn" on:click={() => loadTab('anticheat')}>{T('refreshNow')}</button></div>
              <div class="log-feed scroll">
                {#each anticheatData?.anomalies || [] as a}
                  <div class="log-row"><span class="tag bad">{a.kind || 'anomaly'}</span><span class="grow">{shortJson(a)}</span></div>
                {:else}<div class="empty">{T('noData')}</div>{/each}
              </div>
            </section>
            <section class="panel">
              <div class="panel-head"><div><h2>{T('multiIp')}</h2></div></div>
              {#each anticheatData?.multi_account_ips || [] as ip}
                <div class="mini-row"><b>{ip.ip}</b><span class="grow">{num(ip.accounts)} accounts</span></div>
              {:else}<div class="empty">{T('noData')}</div>{/each}
              <div class="sub-head">{T('failedOrders')}</div>
              {#each anticheatData?.failed_orders?.slice(0, 16) || [] as f}
                <div class="mini-row"><span class="tag bad">{f.order_type}</span><span>{f.username}</span><span class="grow">{f.error}</span></div>
              {:else}<div class="empty small">{T('noData')}</div>{/each}
            </section>
            <section class="panel">
              <div class="panel-head"><div><h2>{T('activeBans')}</h2></div></div>
              {#each anticheatData?.bans || [] as b}
                <div class="mini-row"><span class="tag bad">{b.kind}</span><b>{b.username}</b><span class="grow">{b.reason}</span>
                  <button class="tiny" on:click={() => openPlayerAction(b.kind === 'ban' ? 'unban' : 'unmute', b.username)}>{b.kind === 'ban' ? T('unban') : T('unmute')}</button>
                </div>
              {:else}<div class="empty">{T('noData')}</div>{/each}
            </section>
            <section class="panel">
              <div class="panel-head"><div><h2>{T('reports')}</h2></div></div>
              {#each anticheatData?.reports || [] as r}
                <div class="mini-row"><span class="tag">{r.status}</span><span class="grow">{r.reason}</span><small>{fmtTime(r.ts)}</small></div>
              {:else}<div class="empty">{T('noData')}</div>{/each}
            </section>
          </div>

        {:else if tab === 'admins'}
          <div class="two-col">
            <section class="panel">
              <div class="panel-head"><div><h2>{T('adminsList')}</h2><small>{T('roles')}</small></div><button class="primary-outline" on:click={openCreateAdmin}>{T('createAdmin')}</button></div>
              {#each dash?.admins || [] as a}
                <div class="admin-row">
                  <div class="who"><span class="avatar">{(a.username || '?').slice(0, 2).toUpperCase()}</span><div><b>{a.username}</b><small>{roleLabel(a.role)} · {a.active ? T('statusOk') : 'OFF'} · {T('lastSeen')} {fmtTime(a.last_login_at)}</small></div></div>
                  <div class="row-actions">
                    <button class="tiny" on:click={() => openAdminRole(a)}>{T('changeRole')}</button>
                    {#if a.username !== admin.username}<button class="tiny danger" on:click={() => openDisableAdmin(a)}>{T('disableAdmin')}</button>{/if}
                  </div>
                </div>
              {:else}<div class="empty">{T('noData')}</div>{/each}
            </section>
            <section class="panel">
              <div class="panel-head"><div><h2>{T('backupsList')}</h2><small>{T('mysql')}</small></div><button class="primary-outline" on:click={openBackup}>{T('backupNow')}</button></div>
              {#each backupsData.backups || [] as b}
                <div class="backup-row">
                  <div><b>{b.file}</b><small>{fmtBytes(b.bytes)} · SHA {String(b.sha256 || '').slice(0, 12)}…</small></div>
                  <button class="tiny danger" on:click={() => openRestore(b.file)}>{T('restore')}</button>
                </div>
              {:else}<div class="empty">{T('noBackups')}</div>{/each}
            </section>
          </div>
        {/if}
      </div>

      <nav class="mobile-nav" aria-label={T('menu')}>
        {#each tabs as t}
          <button class:active={tab === t.key} on:click={() => switchTab(t.key)}>{@html iconSvg(t.icon)}<span>{T(t.key === 'economy' ? 'economy' : t.key)}</span></button>
        {/each}
      </nav>
    </main>
  {/if}

  {#if modal}
    <div class="modal-backdrop" role="presentation" on:click|self={closeModal}>
      <div class="modal-card" role="dialog" aria-modal="true" aria-label={modal.title}>
        <div class="modal-head">
          <div><span class="tag bad">{T('sensitiveTag')}</span><h2>{modal.title}</h2></div>
          <button class="icon-btn" on:click={closeModal} aria-label={T('close')}>{@html iconSvg('close')}</button>
        </div>
        <p class="modal-sub">{modal.confirmSub || T('confirmSub')}</p>
        <div class="modal-target"><small>{T('target')}</small><b>{modal.target || '—'}</b></div>
        {#if modalError}<div class="form-error" role="alert">{modalError}</div>{/if}
        <div class="modal-fields">
          {#each modal.fields || [] as f}
            <label class="field">
              <span>{f.label}</span>
              {#if f.type === 'select'}
                <select bind:value={modalValues[f.key]}>{#each f.options as o}<option value={o}>{o}</option>{/each}</select>
              {:else if f.type === 'checkbox'}
                <input class="check" type="checkbox" bind:checked={modalValues[f.key]} />
              {:else if f.type === 'number'}
                <input type="number" bind:value={modalValues[f.key]} step="any" />
              {:else}
                <input type="text" bind:value={modalValues[f.key]} />
              {/if}
            </label>
          {/each}
          <label class="field">
            <span>{T('reason')} {#if modal.reasonRequired !== false}<em>*</em>{/if}</span>
            <textarea rows="2" bind:value={modalReason} placeholder={T('reasonPh')}></textarea>
          </label>
          {#if modal.typedCheck}
            <label class="field">
              <span>{T('restoreCheck')}</span>
              <input type="text" bind:value={modalConfirmText} placeholder={modal.typedCheck} />
            </label>
          {/if}
        </div>
        <div class="modal-actions">
          <button class="ghost-btn" on:click={closeModal} disabled={modalBusy}>{T('cancel')}</button>
          <button class="danger-btn" on:click={runModal} disabled={modalBusy}>{modalBusy ? T('working') : T('confirmBtn')}</button>
        </div>
      </div>
    </div>
  {/if}
</div>
