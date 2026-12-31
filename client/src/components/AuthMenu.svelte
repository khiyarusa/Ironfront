<script lang="ts">
  import { fade } from 'svelte/transition';
  import { errorText } from '../lib/i18n';
  import type { Lang, WorldData, PlayerView } from '../lib/types';

  export let lang: Lang;
  export let world: WorldData | null = null;
  export let view: PlayerView | null = null;
  export let onLogin: (mode: 'login' | 'register', username: string, password: string) => Promise<void>;
  export let onGuest: (name: string) => Promise<void>;
  export let onClose: () => void;
  export let initialMode: 'login' | 'register' = 'login';

  let mode: 'login' | 'register' = initialMode;
  let name = '';
  let pass = '';
  let guestName = '';
  let busy = false;
  let error = '';

  function tr(k: string): string {
    const d: Record<string, Record<string, string>> = {
      fa: {
        menu: 'ورود به میدان', sub: 'یک جهان مشترک، یک حساب، یک کشور. مهمان فوری وارد شو یا حساب دائمی بساز.',
        login: 'ورود', register: 'ثبت‌نام', guest: 'ورود مهمان', guestHint: 'بدون حساب، همین حالا وارد جهان شو', guestName: 'نام نمایشی (اختیاری)',
        namePh: 'نام کاربری', passPh: 'گذرواژه', submit: 'بفرست', busy: 'در حال اتصال…', close: 'بستن',
        liveWorld: 'جهان زنده', online: 'بازیکن آنلاین', countries: 'کشور', provinces: 'استان واقعی', tick: 'روز جهان',
        quick: 'شروع سریع', feature1: 'نقشه زنده و خط مقدم', feature2: 'کشور واقعی با استان‌های واقعی', feature3: 'بازی ریل‌تایم روی گوشی',
        or: 'یا', loginTab: 'ورود', registerTab: 'ثبت‌نام', accountHint: 'حساب دائمی بساز تا بعد از ری‌استارت هم بمانی.',
        err_invalid_username: 'نام کاربری باید ۲ تا ۲۴ حرف باشد.', err_weak_password: 'گذرواژه حداقل ۴ حرف باشد.',
        err_username_taken: 'این نام گرفته شده؛ نام دیگری بزن یا وارد شو.', err_bad_credentials: 'نام یا گذرواژه درست نیست.',
        err_too_many_requests: 'درخواست‌ها زیاد شد؛ یک دقیقه صبر کن.', err_login_locked: 'چند تلاش ناموفق بود؛ چند دقیقه صبر کن.',
        err_db: 'ارتباط با دیتابیس برقرار نشد؛ چند لحظه بعد دوباره بزن.', err_session_store_failed: 'ذخیره نشست ممکن نشد؛ دوباره امتحان کن.',
        err_generic: 'ارتباط با سرور برقرار نشد؛ اتصال را بررسی کن و دوباره بزن.',
      },
      en: {
        menu: 'Enter the field', sub: 'One shared world, one account, one country. Jump in as a guest or make a permanent account.',
        login: 'Sign in', register: 'Register', guest: 'Guest entry', guestHint: 'No account — enter the world right now', guestName: 'Display name (optional)',
        namePh: 'Username', passPh: 'Password', submit: 'Continue', busy: 'Connecting…', close: 'Close',
        liveWorld: 'Living world', online: 'Players online', countries: 'Countries', provinces: 'Real provinces', tick: 'World day',
        quick: 'Quick start', feature1: 'Living map and frontline', feature2: 'Real countries with real provinces', feature3: 'Realtime play on mobile',
        or: 'or', loginTab: 'Sign in', registerTab: 'Register', accountHint: 'Make a permanent account to stay signed in after restarts.',
        err_invalid_username: 'Username must be 2–24 characters.', err_weak_password: 'Password must be at least 4 characters.',
        err_username_taken: 'That name is taken; choose another or sign in.', err_bad_credentials: 'Wrong username or password.',
        err_too_many_requests: 'Too many requests; wait a minute.', err_login_locked: 'Too many failed tries; wait a few minutes.',
        err_db: 'Database is unreachable; try again in a moment.', err_session_store_failed: 'Could not store your session; try again.',
        err_generic: 'Cannot reach the server; check your connection and try again.',
      },
    };
    return d[lang][k] ?? d.fa[k] ?? k;
  }
  function msg(code: string): string {
    const key = 'err_' + (code || 'generic');
    const fromMain = errorText(lang, code || 'generic');
    const d: any = {
      fa: { err_country_taken: 'این کشور گرفته شده است؛ یک کشور آزاد انتخاب کن.' },
      en: { err_country_taken: 'Country taken; pick a free one.' },
    };
    return d[lang]?.[key] || fromMain;
  }
  function crest(): string {
    return `<svg viewBox="0 0 80 80" aria-hidden="true">
      <defs>
        <linearGradient id="crestGold" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff0c2"/><stop offset=".5" stop-color="#e6ad52"/><stop offset="1" stop-color="#8e5416"/></linearGradient>
        <linearGradient id="crestBlue" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#6fc8ff"/><stop offset="1" stop-color="#1c5f96"/></linearGradient>
      </defs>
      <circle cx="40" cy="40" r="36" fill="none" stroke="rgba(150,200,245,.22)" stroke-width="1"/>
      <circle cx="40" cy="40" r="30" fill="none" stroke="rgba(150,200,245,.12)" stroke-width="1" stroke-dasharray="3 5"/>
      <path d="M40 8l23 8v19c0 16-10 27-23 32C27 62 17 51 17 35V16l23-8z" fill="url(#crestGold)"/>
      <path d="M40 15l17 6v14c0 11.8-7.3 20.2-17 24.2C30.3 55.2 23 46.8 23 35V21l17-6z" fill="#07111c" opacity=".82"/>
      <path d="M28 47L40 24l12 23h-6.2L40 36.5 34.2 47z" fill="url(#crestBlue)"/>
      <path d="M40 25v21" stroke="#ffe7af" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M40 6l3 5h-6z" fill="#ffe7af"/>
    </svg>`;
  }
  const faDigits = (n: number) => lang === 'fa' ? String(n).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[+d]) : String(n);

  async function submit() {
    if (busy) return;
    error = '';
    if (mode === 'register' && name.trim().length < 2) { error = tr('err_invalid_username'); return; }
    if (mode === 'login' && !name.trim()) { error = tr('err_invalid_username'); return; }
    if (pass.length < (mode === 'register' ? 4 : 1)) { error = tr('err_weak_password'); return; }
    busy = true;
    try { await onLogin(mode, name.trim(), pass); pass = ''; }
    catch (e: any) { error = msg(e?.message || e?.code || 'generic'); }
    finally { busy = false; }
  }
  async function guest() {
    if (busy) return;
    error = ''; busy = true;
    try { await onGuest(guestName.trim()); guestName = ''; }
    catch (e: any) { error = msg(e?.message || e?.code || 'generic'); }
    finally { busy = false; }
  }
  function switchMode(m: 'login' | 'register') { mode = m; error = ''; }
  const livePlayers = () => { const c = view?.countries?.filter((x) => !x.is_ai && x.username) || []; return c.length; };
</script>

<div class="menu-backdrop" role="presentation" on:click|self={onClose} transition:fade={{ duration: 160 }}>
  <div class="live-backdrop" aria-hidden="true">
    <div class="lb-orb a"></div><div class="lb-orb b"></div><div class="lb-orb c"></div>
    <svg class="lb-map" viewBox="0 0 900 600" preserveAspectRatio="xMidYMid slice">
      <defs>
        <path id="pathA" d="M-40 420 C160 300 240 470 420 350 S690 220 960 340" />
        <path id="pathB" d="M-30 140 C180 220 300 80 470 160 S740 260 930 120" />
        <path id="pathC" d="M-20 520 C210 560 360 420 560 470 S800 520 940 470" />
      </defs>
      <g fill="none" stroke="rgba(130,196,250,.16)" stroke-width="1.2">
        <use href="#pathA" /><use href="#pathB" /><use href="#pathC" />
      </g>
      <g fill="none" stroke="rgba(255,206,120,.35)" stroke-width="1.5" stroke-dasharray="7 10">
        <animate attributeName="stroke-dashoffset" from="0" to="-170" dur="5s" repeatCount="indefinite" />
        <use href="#pathA" />
      </g>
      <g fill="rgba(120,210,190,.75)">
        <circle r="2.5"><animateMotion dur="9s" repeatCount="indefinite"><mpath href="#pathA" /></animateMotion></circle>
        <circle r="2"><animateMotion dur="12s" repeatCount="indefinite" begin="-4s"><mpath href="#pathB" /></animateMotion></circle>
        <circle r="2.2" fill="rgba(255,210,130,.85)"><animateMotion dur="14s" repeatCount="indefinite" begin="-7s"><mpath href="#pathC" /></animateMotion></circle>
      </g>
    </svg>
    <div class="lb-scan"></div>
  </div>

  <div class="menu-shell auth-modal" role="dialog" aria-modal="true" aria-label={tr('menu')}>
    <section class="menu-showcase">
      <div class="showcase-crest" class:danger-float={busy}>{@html crest()}</div>
      <div class="showcase-eyebrow"><span class="live-dot"></span>{tr('liveWorld')}</div>
      <h2>{tr('menu')}</h2>
      <p class="showcase-sub">{tr('sub')}</p>
      <div class="pulse-stats">
        <div class="pulse-card"><small>{tr('online')}</small><b>{faDigits(livePlayers())}</b><span class="pulse-bar"><i style="width:{Math.min(100, 18 + livePlayers() * 16)}%"></i></span></div>
        <div class="pulse-card"><small>{tr('countries')}</small><b>{faDigits(world?.meta.countries.length || 258)}</b><span class="pulse-bar"><i style="width:86%"></i></span></div>
        <div class="pulse-card"><small>{tr('provinces')}</small><b>{faDigits(world?.meta.provinces.length || 4596)}</b><span class="pulse-bar"><i style="width:72%"></i></span></div>
        <div class="pulse-card"><small>{tr('tick')}</small><b>{faDigits(view?.tick || 0)}</b><span class="pulse-bar"><i style="width:{Math.min(100, 8 + ((view?.tick || 0) % 100))}%"></i></span></div>
      </div>
      <ul class="showcase-features">
        <li><span class="f-ico">{@html '<svg viewBox="0 0 24 24"><path d="M3 17l6-6 4 3 7-8M14 6h6v6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'}</span>{tr('feature1')}</li>
        <li><span class="f-ico">{@html '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3.5 12h17M12 3.5c3 2.4 4.5 5.3 4.5 8.5s-1.5 6.1-4.5 8.5c-3-2.4-4.5-5.3-4.5-8.5S9 5.9 12 3.5z" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>'}</span>{tr('feature2')}</li>
        <li><span class="f-ico">{@html '<svg viewBox="0 0 24 24"><rect x="7" y="2.5" width="10" height="19" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M11 18.4h2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'}</span>{tr('feature3')}</li>
      </ul>
      <div class="showcase-radar" aria-hidden="true"><span></span><span></span><span></span></div>
    </section>

    <section class="menu-form-panel">
      <button class="menu-close" on:click={onClose} aria-label={tr('close')} data-testid="auth-close">
        {@html '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'}
      </button>
      <div class="form-head">
        <h1>{tr('menu')}</h1>
        <p>{tr('accountHint')}</p>
      </div>
      <div class="auth-tabs" data-mode={mode}>
        <span class="tab-glider" class:right={mode === 'register'}></span>
        <button class:active={mode === 'login'} on:click={() => switchMode('login')} data-testid="auth-tab-login">{tr('loginTab')}</button>
        <button class:active={mode === 'register'} on:click={() => switchMode('register')} data-testid="auth-tab-register">{tr('registerTab')}</button>
      </div>
      {#if error}<div class="form-error" role="alert" data-testid="auth-error">{error}</div>{/if}
      <div class="auth-fields">
        <label class="live-field">
          <span>{tr('namePh')}</span>
          <input type="text" bind:value={name} placeholder={tr('namePh')} autocomplete="username" data-testid="auth-name" on:keydown={(e) => { if (e.key === 'Enter') submit(); }} />
        </label>
        <label class="live-field">
          <span>{tr('passPh')}</span>
          <input type="password" bind:value={pass} placeholder={tr('passPh')} autocomplete={mode === 'register' ? 'new-password' : 'current-password'} data-testid="auth-pass" on:keydown={(e) => { if (e.key === 'Enter') submit(); }} />
        </label>
        <button class="live-primary" on:click={submit} disabled={busy} data-testid="auth-submit">
          <span>{busy ? tr('busy') : (mode === 'register' ? tr('register') : tr('login'))}</span>
          {@html '<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'}
        </button>
      </div>
      <div class="or-divider"><span>{tr('or')}</span></div>
      <div class="guest-box">
        <div class="guest-copy"><b>{tr('guest')}</b><small>{tr('guestHint')}</small></div>
        <div class="guest-row">
          <input type="text" bind:value={guestName} placeholder={tr('guestName')} maxlength="20" data-testid="auth-guest-name" on:keydown={(e) => { if (e.key === 'Enter') guest(); }} />
          <button class="live-guest" on:click={guest} disabled={busy} data-testid="auth-guest">
            <span>{tr('guest')}</span>
            {@html '<svg viewBox="0 0 24 24"><path d="M13 2L5 13h6l-1 9 8-12h-6l1-8z" fill="currentColor"/></svg>'}
          </button>
        </div>
      </div>
    </section>
  </div>
</div>

<style>
  .menu-backdrop { position: fixed; inset: 0; z-index: 70; display: grid; place-items: center; padding: 18px; background: rgba(2, 7, 13, .70); backdrop-filter: blur(7px); overflow: auto; }
  .live-backdrop { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
  .lb-orb { position: absolute; border-radius: 50%; filter: blur(70px); opacity: .55; animation: drift 16s ease-in-out infinite alternate; }
  .lb-orb.a { width: 50vw; height: 50vw; background: radial-gradient(circle, rgba(52, 130, 184, .55), transparent 65%); top: -18%; inset-inline-start: 6%; }
  .lb-orb.b { width: 36vw; height: 36vw; background: radial-gradient(circle, rgba(224, 156, 62, .38), transparent 64%); bottom: -15%; inset-inline-end: 4%; animation-duration: 22s; animation-delay: -6s; }
  .lb-orb.c { width: 26vw; height: 26vw; background: radial-gradient(circle, rgba(103, 215, 192, .26), transparent 64%); top: 36%; inset-inline-start: 44%; animation-duration: 26s; animation-delay: -11s; }
  .lb-map { position: absolute; inset: 0; width: 100%; height: 100%; opacity: .9; }
  .lb-scan { position: absolute; inset-inline: 0; height: 200px; top: -200px; background: linear-gradient(180deg, transparent, rgba(140, 205, 255, .06) 60%, rgba(140, 205, 255, .14)); animation: scan 8s linear infinite; }
  @keyframes drift { from { transform: translate3d(-2%, -2%, 0) scale(1); } to { transform: translate3d(7%, 5%, 0) scale(1.1); } }
  @keyframes scan { to { transform: translateY(120vh); } }

  .menu-shell { position: relative; z-index: 1; width: min(980px, 100%); max-height: calc(100vh - 36px); overflow: auto; display: grid; grid-template-columns: minmax(0, 1.02fr) minmax(0, .98fr); border-radius: 28px; background: linear-gradient(150deg, rgba(17, 34, 53, .90), rgba(6, 14, 24, .93)); border: 1px solid rgba(176, 214, 250, .24); box-shadow: 0 34px 100px rgba(0, 0, 0, .66), 0 1px 0 rgba(255, 255, 255, .07) inset; backdrop-filter: blur(18px); animation: shellIn .62s cubic-bezier(.18, 1.18, .32, 1) both; }
  @keyframes shellIn { from { opacity: 0; transform: translateY(30px) scale(.94); } to { opacity: 1; transform: none; } }
  .live-primary:active, .live-guest:active, .auth-tabs button:active, .menu-close:active, .pulse-card:active { transform: scale(.96); }
  .pulse-card { position: relative; overflow: hidden; }
  .pulse-card::after { content: ''; position: absolute; inset: 0; background: linear-gradient(110deg, transparent 30%, rgba(255,255,255,.08) 50%, transparent 70%); transform: translateX(-130%); transition: transform .6s; pointer-events: none; }
  .pulse-card:hover::after { transform: translateX(130%); }
  .menu-showcase { position: relative; padding: 34px 30px 26px; background: linear-gradient(165deg, rgba(33, 62, 91, .40), rgba(8, 19, 31, .15)); border-inline-end: 1px solid rgba(148, 190, 228, .12); overflow: hidden; }
  .showcase-crest { width: 96px; height: 96px; margin-bottom: 14px; filter: drop-shadow(0 14px 30px rgba(228, 168, 68, .30)); animation: crestFloat 5s ease-in-out infinite; }
  .showcase-crest :global(svg) { width: 100%; height: 100%; display: block; }
  .danger-float { animation-duration: 2.2s; }
  @keyframes crestFloat { 0%, 100% { transform: translateY(0) rotate(-1.5deg); } 50% { transform: translateY(-8px) rotate(1.5deg); } }
  .showcase-eyebrow { display: inline-flex; align-items: center; gap: 7px; color: #f3c56f; font-size: 11px; font-weight: 700; letter-spacing: .03em; margin-bottom: 6px; }
  .showcase-eyebrow .live-dot { width: 7px; height: 7px; border-radius: 50%; background: #70dda6; box-shadow: 0 0 10px #70dda6; display: inline-block; animation: breathe 2s infinite; }
  @keyframes breathe { 0%, 100% { opacity: 1; } 50% { opacity: .4; } }
  .menu-showcase h2 { margin: 0 0 8px; font-size: clamp(24px, 3vw, 34px); font-weight: 800; line-height: 1.2; background: linear-gradient(100deg, #fff6df, #f1c877 58%, #d59a42); -webkit-background-clip: text; background-clip: text; color: transparent; }
  .showcase-sub { margin: 0 0 18px; color: #9db3c8; font-size: 12.5px; line-height: 1.9; max-width: 36em; }
  .pulse-stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 16px; }
  .pulse-card { padding: 10px 11px; border-radius: 13px; background: rgba(255, 255, 255, .035); border: 1px solid rgba(148, 190, 228, .11); backdrop-filter: blur(8px); transition: transform .2s, border-color .2s; }
  .pulse-card:hover { transform: translateY(-2px); border-color: rgba(243, 197, 111, .34); }
  .pulse-card small { display: block; color: #8fa8c0; font-size: 10px; }
  .pulse-card b { display: block; font-size: 20px; line-height: 1.3; font-variant-numeric: tabular-nums; color: #eef6ff; }
  .pulse-bar { display: block; height: 3px; margin-top: 5px; border-radius: 3px; background: rgba(255, 255, 255, .07); overflow: hidden; }
  .pulse-bar i { display: block; height: 100%; border-radius: 3px; background: linear-gradient(90deg, #d89635, #ffe2a2); transition: width .6s cubic-bezier(.2, .8, .2, 1); }
  .showcase-features { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 7px; }
  .showcase-features li { display: flex; align-items: center; gap: 9px; font-size: 11.5px; color: #c9dbeb; }
  .f-ico { width: 24px; height: 24px; border-radius: 8px; display: grid; place-items: center; background: rgba(115, 184, 255, .12); border: 1px solid rgba(148, 200, 245, .18); color: #bfe3ff; flex: 0 0 auto; }
  .f-ico :global(svg) { width: 14px; height: 14px; }
  .showcase-radar { position: absolute; inset-inline-end: -90px; bottom: -90px; width: 240px; height: 240px; border-radius: 50%; border: 1px solid rgba(148, 200, 245, .12); pointer-events: none; }
  .showcase-radar span { position: absolute; inset: 18%; border-radius: 50%; border: 1px solid rgba(148, 200, 245, .09); animation: radarPulse 4s ease-out infinite; }
  .showcase-radar span:nth-child(2) { animation-delay: 1.3s; }
  .showcase-radar span:nth-child(3) { animation-delay: 2.6s; }
  @keyframes radarPulse { 0% { transform: scale(.5); opacity: .8; } 100% { transform: scale(1.25); opacity: 0; } }

  .menu-form-panel { position: relative; padding: 30px 28px 26px; display: flex; flex-direction: column; justify-content: center; }
  .menu-close { position: absolute; top: 14px; inset-inline-end: 14px; width: 34px; height: 34px; padding: 0; display: grid; place-items: center; border-radius: 11px; background: rgba(255, 255, 255, .045); border-color: rgba(148, 190, 228, .14); color: #a9bfd4; }
  .menu-close :global(svg) { width: 16px; height: 16px; }
  .form-head h1 { margin: 0 0 4px; font-size: 20px; }
  .form-head p { margin: 0 0 16px; color: #8fa8c0; font-size: 11.5px; line-height: 1.75; }
  .auth-tabs { position: relative; display: grid; grid-template-columns: 1fr 1fr; padding: 4px; margin-bottom: 14px; border-radius: 14px; background: rgba(4, 12, 22, .62); border: 1px solid rgba(148, 190, 228, .12); }
  .tab-glider { position: absolute; top: 4px; bottom: 4px; width: calc(50% - 4px); inset-inline-start: 4px; border-radius: 11px; background: linear-gradient(140deg, rgba(243, 197, 111, .92), rgba(190, 132, 47, .92)); box-shadow: 0 6px 18px rgba(192, 132, 45, .32); transition: transform .32s cubic-bezier(.2, .85, .25, 1); }
  .tab-glider.right { transform: translateX(100%); }
  :global([dir='rtl']) .tab-glider.right { transform: translateX(-100%); }
  .auth-tabs button { position: relative; z-index: 1; border: none; background: transparent; padding: 8px; font-size: 12px; font-weight: 700; color: #a9bfd4; border-radius: 11px; box-shadow: none; }
  .auth-tabs button:hover { transform: none; }
  .auth-tabs button.active { color: #1c1305; }
  .auth-fields { display: flex; flex-direction: column; gap: 4px; }
  .live-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 7px; }
  .live-field span { font-size: 10.5px; color: #8fa8c0; font-weight: 600; }
  .live-field input, .guest-row input { background: rgba(4, 12, 22, .68); border: 1px solid rgba(148, 190, 228, .15); border-radius: 12px; padding: 10px 12px; outline: none; width: 100%; color: #eef6ff; transition: border-color .18s, box-shadow .18s, background .18s; }
  .live-field input:focus, .guest-row input:focus { border-color: rgba(243, 197, 111, .62); box-shadow: 0 0 0 3px rgba(243, 197, 111, .12); background: rgba(7, 17, 28, .9); }
  .live-primary { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; margin-top: 6px; padding: 11px 16px; border-radius: 13px; border: 1px solid #f7dda4; background: linear-gradient(140deg, #ffe2a3, #e6a84e 55%, #b87827); color: #1b1204; font-weight: 800; font-size: 13.5px; box-shadow: 0 12px 28px rgba(200, 140, 45, .28); position: relative; overflow: hidden; }
  .live-primary :global(svg) { width: 17px; height: 17px; transition: transform .2s; }
  .live-primary:hover :global(svg) { transform: translateX(3px); }
  :global([dir='rtl']) .live-primary :global(svg) { transform: scaleX(-1); }
  :global([dir='rtl']) .live-primary:hover :global(svg) { transform: scaleX(-1) translateX(3px); }
  .live-primary::after { content: ''; position: absolute; inset: 0; background: linear-gradient(100deg, transparent 30%, rgba(255, 255, 255, .5) 50%, transparent 70%); transform: translateX(-130%); transition: transform .6s; }
  .live-primary:hover::after { transform: translateX(130%); }
  .or-divider { display: flex; align-items: center; gap: 10px; margin: 12px 0 10px; color: #7f97ae; font-size: 10px; }
  .or-divider::before, .or-divider::after { content: ''; flex: 1; height: 1px; background: linear-gradient(90deg, transparent, rgba(148, 190, 228, .2)); }
  .or-divider::after { background: linear-gradient(90deg, rgba(148, 190, 228, .2), transparent); }
  .guest-box { padding: 11px 12px; border-radius: 14px; background: linear-gradient(150deg, rgba(103, 215, 192, .08), rgba(115, 184, 255, .04)); border: 1px solid rgba(103, 215, 192, .20); }
  .guest-copy b { display: block; font-size: 12.5px; }
  .guest-copy small { display: block; color: #8fa8c0; font-size: 10.5px; margin-bottom: 8px; }
  .guest-row { display: flex; gap: 7px; }
  .guest-row input { flex: 1; min-width: 0; padding: 8px 10px; font-size: 12px; }
  .live-guest { display: inline-flex; align-items: center; gap: 6px; padding: 8px 12px; border-radius: 11px; border: 1px solid rgba(103, 215, 192, .42); background: linear-gradient(160deg, rgba(34, 101, 91, .62), rgba(15, 42, 44, .66)); color: #d4fff2; font-weight: 700; font-size: 11.5px; white-space: nowrap; }
  .live-guest :global(svg) { width: 14px; height: 14px; }
  .form-error { color: #ffd1ca; background: rgba(104, 29, 23, .55); border: 1px solid rgba(255, 125, 112, .36); border-radius: 11px; padding: 8px 11px; font-size: 11.5px; line-height: 1.7; margin-bottom: 10px; animation: shake .3s; }
  @keyframes shake { 25% { transform: translateX(4px); } 75% { transform: translateX(-4px); } }
  :global(.menu-backdrop) { font-family: 'Vazirmatn', system-ui, sans-serif; color: #eef6ff; }

  @media (max-width: 760px) {
    .menu-backdrop { padding: 10px; align-items: end; }
    .menu-shell { grid-template-columns: 1fr; max-height: calc(100vh - 20px); border-radius: 24px; }
    .menu-showcase { padding: 20px 18px 16px; border-inline-end: none; border-bottom: 1px solid rgba(148, 190, 228, .12); }
    .showcase-crest { width: 60px; height: 60px; margin-bottom: 8px; }
    .menu-showcase h2 { font-size: 22px; margin-bottom: 4px; }
    .showcase-sub { font-size: 11.5px; margin-bottom: 12px; }
    .pulse-stats { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 5px; margin-bottom: 10px; }
    .pulse-card { padding: 7px 7px; border-radius: 10px; }
    .pulse-card small { font-size: 8.5px; }
    .pulse-card b { font-size: 14px; }
    .showcase-features { display: none; }
    .menu-form-panel { padding: 18px 16px 20px; }
    .form-head p { margin-bottom: 10px; }
    .menu-showcase .showcase-radar { width: 150px; height: 150px; inset-inline-end: -50px; bottom: -50px; }
  }
  @media (max-width: 380px) {
    .pulse-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @media (prefers-reduced-motion: reduce) {
    .menu-shell, .showcase-crest, .lb-orb, .lb-scan, .showcase-radar span { animation: none !important; }
  }
</style>
