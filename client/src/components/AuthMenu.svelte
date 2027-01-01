<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { fade } from 'svelte/transition';
  import { errorText } from '../lib/i18n';
  import type { Lang, WorldData, PlayerView } from '../lib/types';

  export let lang: Lang;
  export let world: WorldData | null = null;
  export let view: PlayerView | null = null;
  export let onLogin: (mode: 'login' | 'register', username: string, password: string) => Promise<void>;
  export let onClose: () => void;
  export let initialMode: 'login' | 'register' = 'login';

  let mode: 'login' | 'register' = initialMode;
  let name = '';
  let pass = '';
  let busy = false;
  let error = '';
  let briefIdx = 0;
  let tiltX = 0;
  let tiltY = 0;
  let briefTimer: any = null;

  const copy: Record<string, Record<string, string>> = {
    fa: {
      menu: 'ورود به میدان', sub: 'یک جهان مشترک، یک حساب، یک کشور. حساب بساز یا وارد شو و فرمان کشورت را بگیر.',
      login: 'ورود', register: 'ثبت‌نام', namePh: 'نام کاربری', passPh: 'گذرواژه', submit: 'ادامه', busy: 'در حال اتصال…', close: 'بستن',
      liveWorld: 'جهان زنده', online: 'بازیکن آنلاین', countries: 'کشور', provinces: 'استان واقعی', tick: 'روز جهان',
      loginTab: 'ورود', registerTab: 'ثبت‌نام', accountHint: 'حساب بساز تا کشورت همیشه مال خودت بماند.',
      feature1: 'نقشه زنده و خط مقدم', feature2: 'کشور واقعی با استان‌های واقعی', feature3: 'بازی ریل‌تایم روی گوشی',
      nameLabel: 'نام فرمانده', passLabel: 'رمز ورود',
      fieldUser: 'نام کاربری‌ات را بنویس', fieldPass: 'رمزت را وارد کن',
      err_invalid_username: 'نام کاربری باید ۲ تا ۲۴ حرف باشد.', err_weak_password: 'گذرواژه حداقل ۴ حرف باشد.',
      err_username_taken: 'این نام گرفته شده؛ نام دیگری بزن یا وارد شو.', err_bad_credentials: 'نام یا گذرواژه درست نیست؛ دوباره بررسی کن.',
      err_too_many_requests: 'درخواست‌ها زیاد شد؛ یک دقیقه صبر کن.', err_login_locked: 'چند تلاش ناموفق بود؛ چند دقیقه صبر کن.',
      err_db: 'ارتباط با سامانه بازی برقرار نشد؛ چند لحظه صبر کن و دوباره بزن.', err_session_store_failed: 'ورودت ثبت نشد؛ دوباره وارد شو.',
      err_generic: 'ارتباط با سرور برقرار نشد؛ اتصال را بررسی کن و دوباره بزن.',
      brief1: 'خط مقدم در چند جبهه در حرکت است', brief2: 'بازیکنان تازه وارد جهان می‌شوند', brief3: 'قیمت نفت و تدارکات هر لحظه عوض می‌شود',
      brief4: 'هر کشور یک فرمانده دارد؛ کشور تو کدام است؟',
      step1: 'نام فرمانده را بنویس', step2: 'رمز را انتخاب کن', step3: 'وارد نقشه شو',
    },
    en: {
      menu: 'Enter the field', sub: 'One shared world, one account, one country. Create an account or sign in and take command.',
      login: 'Sign in', register: 'Register', namePh: 'Username', passPh: 'Password', submit: 'Continue', busy: 'Connecting…', close: 'Close',
      liveWorld: 'Living world', online: 'Players online', countries: 'Countries', provinces: 'Real provinces', tick: 'World day',
      loginTab: 'Sign in', registerTab: 'Register', accountHint: 'Create an account so your country always stays yours.',
      feature1: 'Living map and frontline', feature2: 'Real countries with real provinces', feature3: 'Realtime play on mobile',
      nameLabel: 'Commander name', passLabel: 'Password',
      fieldUser: 'Type your username', fieldPass: 'Enter your password',
      err_invalid_username: 'Username must be 2–24 characters.', err_weak_password: 'Password must be at least 4 characters.',
      err_username_taken: 'That name is taken; choose another or sign in.', err_bad_credentials: 'Wrong username or password.',
      err_too_many_requests: 'Too many requests; wait a minute.', err_login_locked: 'Too many failed tries; wait a few minutes.',
      err_db: 'The game service is not answering; wait a moment and try again.', err_session_store_failed: 'Your sign-in was not saved; try again.',
      err_generic: 'Cannot reach the server; check your connection and try again.',
      brief1: 'Frontlines are moving on several fronts', brief2: 'New commanders are joining the world', brief3: 'Oil and supply prices shift every moment',
      brief4: 'Every country has one commander — which one is yours?',
      step1: 'Choose a commander name', step2: 'Pick a password', step3: 'Step onto the map',
    },
  };
  const tr = (k: string) => copy[lang][k] ?? copy.fa[k] ?? k;
  const briefs = () => [tr('brief1'), tr('brief2'), tr('brief3'), tr('brief4')];
  const faDigits = (n: number) => lang === 'fa' ? String(n).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[+d]) : String(n);
  function msg(code: string): string {
    const key = 'err_' + (code || 'generic');
    return copy[lang]?.[key] || errorText(lang, code || 'generic');
  }
  function crest(): string {
    return `<svg viewBox="0 0 112 112" aria-hidden="true">
      <defs>
        <linearGradient id="crestGold" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff7dd"/><stop offset=".48" stop-color="#ffb84d"/><stop offset="1" stop-color="#e46f2c"/></linearGradient>
        <linearGradient id="crestSky" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#7fe4ff"/><stop offset="1" stop-color="#2b7ee8"/></linearGradient>
        <linearGradient id="crestCore" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#17527c"/><stop offset="1" stop-color="#0a2742"/></linearGradient>
        <filter id="crestShadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="8" stdDeviation="7" flood-color="#1d5d8f" flood-opacity=".30"/></filter>
      </defs>
      <g filter="url(#crestShadow)">
        <circle cx="56" cy="56" r="50" fill="#ffffff" opacity=".42"/>
        <circle cx="56" cy="56" r="45" fill="none" stroke="#2d8ec9" stroke-opacity=".24" stroke-width="1.2" stroke-dasharray="3 6"/>
        <path d="M56 9l30 10.5v27c0 22-13 37.5-30 45C39 84 26 69 26 46.5v-27L56 9z" fill="url(#crestGold)"/>
        <path d="M56 18l21 7.5v20c0 16.6-9.2 28.4-21 34.3C44.2 73.9 35 62.1 35 45.5v-20L56 18z" fill="url(#crestCore)"/>
        <path d="M56 30l12.5 22h-6.2L56 40.4 49.7 52H43.5L56 30z" fill="url(#crestSky)"/>
        <path d="M56 34v25" stroke="#fff0c0" stroke-width="2.7" stroke-linecap="round"/>
        <path d="M56 5l4 6.2h-8L56 5z" fill="#ffd27a"/>
        <path d="M26 45l-7 4M86 45l7 4" stroke="#ffb347" stroke-width="1.7" stroke-linecap="round"/>
        <circle cx="88" cy="26" r="4.2" fill="#42c8a4"/>
        <circle cx="88" cy="26" r="8" fill="none" stroke="#42c8a4" stroke-opacity=".35" stroke-width="1.4"/>
      </g>
    </svg>`;
  }
  function icon(name: string): string {
    const p: Record<string, string> = {
      user: '<circle cx="12" cy="8" r="3.7" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M4.8 20c.8-4 3.7-5.9 7.2-5.9s6.4 1.9 7.2 5.9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
      lock: '<rect x="5.2" y="10" width="13.6" height="9.8" rx="2.6" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8.3 10V7.5a3.7 3.7 0 017.4 0V10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="14.7" r="1.4" fill="currentColor"/>',
      arrow: '<path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
      close: '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
      pulse: '<path d="M2.5 12h3.4l2-5.4 3.6 10.8 2.4-6.2h7.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><circle cx="18.5" cy="11.2" r="1.6" fill="currentColor"/>',
      shield: '<path d="M12 3l7 2.8v5.4c0 4.6-2.9 8-7 9.8-4.1-1.8-7-5.2-7-9.8V5.8L12 3z" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M8.8 12.1l2.2 2.2 4.2-4.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
      globe: '<circle cx="12" cy="12" r="8.4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.6 12h16.8M12 3.6c3 2.4 4.5 5.3 4.5 8.4s-1.5 6-4.5 8.4c-3-2.4-4.5-5.3-4.5-8.4S9 6 12 3.6z" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M5 7.1c4.3 1.5 9.7 1.5 14 0M5 16.9c4.3-1.5 9.7-1.5 14 0" fill="none" stroke="currentColor" stroke-width="1.1"/>',
      phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.8" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M10.5 18.4h3M9.4 6h5.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
      map: '<path d="M3 6.2l6-2.4 6 2.4 6-2.4v14l-6 2.4-6-2.4-6 2.4v-14z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 3.8v14M15 6.2v14" stroke="currentColor" stroke-width="1.3"/>',
      flag: '<path d="M6 21V4M6 5h11l-2 4 2 4H6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    };
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${p[name] || p.shield}</svg>`;
  }
  const livePlayers = () => { const c = view?.countries?.filter((x) => !x.is_ai && x.username) || []; return c.length; };

  function submit() {
    if (busy) return;
    error = '';
    if (mode === 'register' && name.trim().length < 2) { error = tr('err_invalid_username'); return; }
    if (mode === 'login' && !name.trim()) { error = tr('err_invalid_username'); return; }
    if (pass.length < (mode === 'register' ? 4 : 1)) { error = tr('err_weak_password'); return; }
    busy = true;
    onLogin(mode, name.trim(), pass)
      .then(() => { pass = ''; })
      .catch((e: any) => { error = msg(e?.message || e?.code || 'generic'); })
      .finally(() => { busy = false; });
  }
  function switchMode(m: 'login' | 'register') { mode = m; error = ''; }
  function onPointerMove(e: PointerEvent) {
    if (e.pointerType !== 'mouse') return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    tiltY = ((e.clientX - r.left) / r.width - 0.5) * 7;
    tiltX = -((e.clientY - r.top) / r.height - 0.5) * 5;
  }
  function resetTilt() { tiltX = 0; tiltY = 0; }
  onMount(() => { briefTimer = setInterval(() => { briefIdx = (briefIdx + 1) % 4; }, 3400); });
  onDestroy(() => { if (briefTimer) clearInterval(briefTimer); });
</script>

<div class="menu-backdrop" role="presentation" on:click|self={onClose} on:pointermove={onPointerMove} on:pointerleave={resetTilt} transition:fade={{ duration: 180 }}>
  <div class="live-backdrop" aria-hidden="true">
    <div class="lb-sun"></div>
    <div class="lb-orb a"></div><div class="lb-orb b"></div><div class="lb-orb c"></div>
    <div class="lb-clouds"><span class="cl c1"></span><span class="cl c2"></span><span class="cl c3"></span><span class="cl c4"></span></div>
    <svg class="lb-map" viewBox="0 0 1000 640" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="landA" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#3fa890"/><stop offset="1" stop-color="#176a78"/></linearGradient>
        <linearGradient id="landB" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#d8ae6a"/><stop offset="1" stop-color="#8d5c34"/></linearGradient>
        <linearGradient id="landC" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#6d99b8"/><stop offset="1" stop-color="#2d526d"/></linearGradient>
        <linearGradient id="routeGrad" x1="0" y1="0" x2="1" y2="0"><stop stop-color="rgba(236,192,106,0)"/><stop offset=".5" stop-color="rgba(236,192,106,.62)"/><stop offset="1" stop-color="rgba(236,192,106,0)"/></linearGradient>
        <path id="pathA" d="M-40 430 C150 310 250 480 430 360 S700 230 1040 350" />
        <path id="pathB" d="M-30 150 C180 230 310 90 480 170 S760 270 960 125" />
        <path id="pathC" d="M-20 540 C220 580 370 440 580 490 S820 540 980 485" />
        <path id="pathFront" d="M-30 320 C140 265 235 338 370 292 S650 235 960 302" />
      </defs>
      <g class="lb-continents">
        <path d="M105 150c55-46 140-38 175-6 22 20 10 47-18 60-20 10-24 43-48 50-34 10-76-4-98-32-20-25-31-54-11-72z" fill="url(#landA)" opacity=".36"/>
        <path d="M490 190c42-34 118-27 148 6 25 28 11 64-15 92-22 24-26 68-58 82-34 15-77-3-94-39-20-41-23-107 19-141z" fill="url(#landC)" opacity=".44"/>
        <path d="M690 118c74-24 160-4 180 30 15 25-22 45-60 47-46 2-94 23-126 2-28-18-32-61 6-79z" fill="url(#landB)" opacity=".42"/>
        <path d="M738 372c52-28 122-15 134 22 11 34-37 62-83 77-36 12-75 28-94 2-20-28 4-75 43-101z" fill="url(#landA)" opacity=".40"/>
        <path d="M270 428c42-20 92-11 105 20 13 31-20 62-54 70-35 8-74-6-80-34-6-27 5-44 29-56z" fill="url(#landB)" opacity=".36"/>
      </g>
      <g fill="none" stroke="rgba(190,225,225,.18)" stroke-width="1.2" stroke-dasharray="3 7">
        <use href="#pathA" /><use href="#pathB" /><use href="#pathC" />
      </g>
      <g fill="none" stroke="url(#routeGrad)" stroke-width="2.2" stroke-linecap="round">
        <use href="#pathA" /><use href="#pathB" />
      </g>
      <g fill="none" stroke="rgba(236,192,106,.82)" stroke-width="2.4" stroke-dasharray="10 10" stroke-linecap="round">
        <animate attributeName="stroke-dashoffset" from="0" to="-200" dur="5s" repeatCount="indefinite" />
        <use href="#pathFront" />
      </g>
      <g>
        <circle r="4" fill="#3fc7a8" stroke="#fff" stroke-width="2"><animateMotion dur="9s" repeatCount="indefinite"><mpath href="#pathA" /></animateMotion></circle>
        <circle r="3.4" fill="#6d99b8" stroke="#fff" stroke-width="2"><animateMotion dur="12s" repeatCount="indefinite" begin="-4s"><mpath href="#pathB" /></animateMotion></circle>
        <circle r="3.6" fill="#e8b76a" stroke="#fff" stroke-width="2"><animateMotion dur="14s" repeatCount="indefinite" begin="-7s"><mpath href="#pathC" /></animateMotion></circle>
        <circle r="3.2" fill="#d98a6a" stroke="#fff" stroke-width="2"><animateMotion dur="16s" repeatCount="indefinite" begin="-2s"><mpath href="#pathFront" /></animateMotion></circle>
      </g>
      <g>
        <circle cx="168" cy="168" r="6" fill="#fff" stroke="#3fc7a8" stroke-width="2"/>
        <circle cx="168" cy="168" r="13" fill="none" stroke="#3fc7a8" stroke-opacity=".35" stroke-width="1.4"><animate attributeName="r" values="9;22" dur="2.6s" repeatCount="indefinite"/><animate attributeName="opacity" values=".75;0" dur="2.6s" repeatCount="indefinite"/></circle>
        <circle cx="586" cy="252" r="5" fill="#fff" stroke="#d98a6a" stroke-width="2"/>
        <circle cx="812" cy="164" r="5" fill="#fff" stroke="#6d99b8" stroke-width="2"/>
      </g>
    </svg>
    <div class="lb-scan"></div>
    <div class="lb-compass"><span></span><i></i><b>N</b></div>
  </div>

  <div class="menu-shell auth-modal" role="dialog" aria-modal="true" aria-label={tr('menu')} style="--tiltx:{tiltX}deg; --tilty:{tiltY}deg">
    <section class="menu-showcase">
      <div class="showcase-topline">
        <span class="showcase-eyebrow"><span class="live-dot"></span>{tr('liveWorld')}</span>
        <span class="showcase-day">{tr('tick')} {faDigits(view?.tick || 0)}</span>
      </div>
      <div class="showcase-crest" class:danger-float={busy}>{@html crest()}</div>
      <h2>{tr('menu')}</h2>
      <p class="showcase-sub">{tr('sub')}</p>
      <div class="pulse-stats">
        <div class="pulse-card p1"><span class="pc-ico">{@html icon('pulse')}</span><small>{tr('online')}</small><b>{faDigits(livePlayers())}</b><span class="pulse-bar"><i style="width:{Math.min(100, 18 + livePlayers() * 16)}%"></i></span></div>
        <div class="pulse-card p2"><span class="pc-ico">{@html icon('globe')}</span><small>{tr('countries')}</small><b>{faDigits(world?.meta.countries.length || 258)}</b><span class="pulse-bar"><i style="width:86%"></i></span></div>
        <div class="pulse-card p3"><span class="pc-ico">{@html icon('map')}</span><small>{tr('provinces')}</small><b>{faDigits(world?.meta.provinces.length || 4596)}</b><span class="pulse-bar"><i style="width:72%"></i></span></div>
        <div class="pulse-card p4"><span class="pc-ico">{@html icon('shield')}</span><small>{tr('tick')}</small><b>{faDigits(view?.tick || 0)}</b><span class="pulse-bar"><i style="width:{Math.min(100, 8 + ((view?.tick || 0) % 100))}%"></i></span></div>
      </div>
      <ul class="showcase-features">
        <li><span class="f-ico">{@html icon('pulse')}</span>{tr('feature1')}</li>
        <li><span class="f-ico">{@html icon('globe')}</span>{tr('feature2')}</li>
        <li><span class="f-ico">{@html icon('phone')}</span>{tr('feature3')}</li>
      </ul>
      <div class="showcase-brief"><span class="brief-line"></span>{#key briefIdx}<span class="brief-text">{briefs()[briefIdx]}</span>{/key}</div>
      <div class="showcase-steps">
        <span><i>1</i>{tr('step1')}</span><span><i>2</i>{tr('step2')}</span><span><i>3</i>{tr('step3')}</span>
      </div>
      <div class="showcase-radar" aria-hidden="true"><span></span><span></span><span></span></div>
    </section>

    <section class="menu-form-panel">
      <button class="menu-close" on:click={onClose} aria-label={tr('close')} data-testid="auth-close">
        {@html icon('close')}
      </button>
      <div class="form-head">
        <div class="form-kicker"><span class="k-line"></span><span>{tr('liveWorld')}</span></div>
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
          <span>{tr('nameLabel')}</span>
          <div class="field-shell">
            <span class="field-ico">{@html icon('user')}</span>
            <input type="text" bind:value={name} placeholder={tr('fieldUser')} autocomplete="username" data-testid="auth-name" on:keydown={(e) => { if (e.key === 'Enter') submit(); }} />
          </div>
        </label>
        <label class="live-field">
          <span>{tr('passLabel')}</span>
          <div class="field-shell">
            <span class="field-ico">{@html icon('lock')}</span>
            <input type="password" bind:value={pass} placeholder={tr('fieldPass')} autocomplete={mode === 'register' ? 'new-password' : 'current-password'} data-testid="auth-pass" on:keydown={(e) => { if (e.key === 'Enter') submit(); }} />
          </div>
        </label>
        <button class="live-primary" on:click={submit} disabled={busy} data-testid="auth-submit">
          <span class="pulse-dot"></span>
          <span>{busy ? tr('busy') : (mode === 'register' ? tr('register') : tr('login'))}</span>
          {@html icon('arrow')}
        </button>
      </div>
      <div class="form-foot">
        <span>{tr('accountHint')}</span>
        <span class="foot-badge">{@html icon('shield')}</span>
      </div>
    </section>
  </div>
</div>

<style>
  .menu-backdrop { position: fixed; inset: 0; z-index: 70; display: grid; place-items: center; padding: 18px; background: linear-gradient(155deg, rgba(232,248,255,.88), rgba(255,250,239,.90)); backdrop-filter: blur(7px); overflow: auto; perspective: 1500px; }
  .live-backdrop { position: absolute; inset: 0; overflow: hidden; pointer-events: none; background: linear-gradient(155deg, #dff5ff 0%, #eefbff 42%, #fff7e4 100%); }
  .lb-sun { position: absolute; width: 56vw; height: 56vw; max-width: 760px; max-height: 760px; right: -10%; top: -22%; border-radius: 50%; background: radial-gradient(circle, rgba(255,226,140,.82), rgba(255,240,195,.30) 42%, transparent 70%); filter: blur(8px); animation: sunBreathe 9s ease-in-out infinite alternate; }
  .lb-orb { position: absolute; border-radius: 50%; filter: blur(64px); opacity: .58; animation: drift 16s ease-in-out infinite alternate; }
  .lb-orb.a { width: 44vw; height: 44vw; background: radial-gradient(circle, rgba(62,196,220, .45), transparent 66%); top: -16%; left: 2%; }
  .lb-orb.b { width: 36vw; height: 36vw; background: radial-gradient(circle, rgba(255,154,110, .40), transparent 64%); bottom: -14%; right: 2%; animation-duration: 21s; animation-delay: -6s; }
  .lb-orb.c { width: 28vw; height: 28vw; background: radial-gradient(circle, rgba(116,140,248, .30), transparent 64%); top: 38%; left: 48%; animation-duration: 25s; animation-delay: -11s; }
  .lb-map { position: absolute; inset: -4%; width: 108%; height: 108%; opacity: .96; animation: mapDrift 24s ease-in-out infinite alternate; }
  .lb-clouds .cl { position: absolute; border-radius: 999px; background: rgba(255,255,255,.78); filter: blur(1px); box-shadow: 0 10px 30px rgba(90,160,200,.12); animation: cloudDrift 26s linear infinite; }
  .cl.c1 { width: 170px; height: 34px; top: 12%; left: -22%; animation-duration: 32s; }
  .cl.c2 { width: 120px; height: 26px; top: 30%; left: -18%; animation-duration: 42s; animation-delay: -12s; opacity: .72; }
  .cl.c3 { width: 210px; height: 40px; top: 74%; left: -26%; animation-duration: 38s; animation-delay: -20s; opacity: .62; }
  .cl.c4 { width: 140px; height: 30px; top: 52%; left: -18%; animation-duration: 48s; animation-delay: -30s; opacity: .55; }
  .lb-scan { position: absolute; inset-inline: 0; height: 220px; top: -220px; background: linear-gradient(180deg, transparent, rgba(255,255,255,.34) 60%, rgba(255,255,255,.52)); animation: scan 9s linear infinite; mix-blend-mode: soft-light; }
  .lb-compass { position: absolute; inset-inline-end: 6%; top: 8%; width: 78px; height: 78px; border: 1.5px solid rgba(24,112,168,.22); border-radius: 50%; background: rgba(255,255,255,.46); box-shadow: 0 12px 30px rgba(30,110,160,.14), inset 0 1px 0 #fff; opacity: .86; animation: compassDrift 18s ease-in-out infinite alternate; }
  .lb-compass span { position: absolute; inset: 9px; border: 1px dashed rgba(236,138,54,.42); border-radius: 50%; }
  .lb-compass i { position: absolute; left: 50%; top: 50%; width: 2.5px; height: 29px; margin: -29px 0 0 -1.25px; background: linear-gradient(180deg, #ff7a59, rgba(255,122,89,0)); transform-origin: 50% 100%; animation: needle 7s ease-in-out infinite alternate; }
  .lb-compass b { position: absolute; left: 50%; top: 6px; transform: translateX(-50%); font-size: 9px; color: #1c79ab; }
  @keyframes drift { from { transform: translate3d(-2%, -2%, 0) scale(1); } to { transform: translate3d(7%, 5%, 0) scale(1.1); } }
  @keyframes sunBreathe { from { transform: scale(.95); opacity: .78; } to { transform: scale(1.08); opacity: 1; } }
  @keyframes scan { to { transform: translateY(130vh); } }
  @keyframes mapDrift { from { transform: translate3d(-1.5%, -1%, 0) scale(1.02); } to { transform: translate3d(1.5%, 1%, 0) scale(1.05); } }
  @keyframes cloudDrift { from { transform: translateX(0); } to { transform: translateX(150vw); } }
  @keyframes compassDrift { from { transform: translateY(-4px) rotate(-4deg); } to { transform: translateY(5px) rotate(4deg); } }
  @keyframes needle { from { transform: rotate(-18deg); } to { transform: rotate(22deg); } }

  .menu-shell { position: relative; z-index: 1; width: min(1000px, 100%); max-height: calc(100vh - 36px); overflow: auto; display: grid; grid-template-columns: minmax(0, 1.04fr) minmax(0, .96fr); border-radius: 32px; background: linear-gradient(150deg, rgba(255,255,255,.97), rgba(240,250,255,.95)); border: 1px solid #ffffff; box-shadow: 0 34px 90px rgba(26,88,132,.24), 0 8px 24px rgba(26,88,132,.10), 0 1px 0 #ffffff inset; backdrop-filter: blur(20px); animation: shellIn .68s cubic-bezier(.18, 1.18, .32, 1) both; transform: rotateX(var(--tiltx, 0deg)) rotateY(var(--tilty, 0deg)); transition: transform .18s ease-out; }
  .menu-shell::before { content: ''; position: absolute; inset: 0; border-radius: inherit; pointer-events: none; background: radial-gradient(45% 40% at 12% 8%, rgba(88,208,236,.16), transparent 64%), radial-gradient(36% 34% at 92% 92%, rgba(255,178,112,.16), transparent 68%); z-index: 0; }
  @keyframes shellIn { from { opacity: 0; transform: translateY(34px) scale(.94) rotateX(3deg); } to { opacity: 1; transform: translateY(0) scale(1) rotateX(0); } }
  .live-primary:active, .auth-tabs button:active, .menu-close:active, .pulse-card:active { transform: scale(.96); }
  .pulse-card { position: relative; overflow: hidden; }
  .pulse-card::after { content: ''; position: absolute; inset: 0; background: linear-gradient(110deg, transparent 30%, rgba(255,255,255,.55) 50%, transparent 70%); transform: translateX(-130%); transition: transform .6s; pointer-events: none; }
  .pulse-card:hover::after { transform: translateX(130%); }

  .menu-showcase { position: relative; padding: 28px 30px 26px; background: linear-gradient(158deg, rgba(255,255,255,.72) 0%, rgba(214,244,255,.66) 48%, rgba(255,244,220,.72) 100%); border-inline-end: 1px solid rgba(92,158,196,.16); overflow: hidden; z-index: 1; }
  .showcase-topline { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 14px; }
  .showcase-eyebrow { display: inline-flex; align-items: center; gap: 7px; color: #0d7d78; font-size: 11.5px; font-weight: 800; letter-spacing: .02em; }
  .showcase-day { font-size: 10.5px; color: #2f6b8d; padding: 4px 9px; border-radius: 999px; border: 1px solid rgba(57,142,182,.20); background: rgba(255,255,255,.72); box-shadow: 0 4px 12px rgba(40,120,160,.08); font-weight: 600; }
  .showcase-crest { width: 96px; height: 96px; margin-bottom: 8px; filter: drop-shadow(0 16px 28px rgba(32,122,165,.22)); animation: crestFloat 5.2s ease-in-out infinite; }
  .showcase-crest :global(svg) { width: 100%; height: 100%; display: block; }
  .danger-float { animation-duration: 2.2s; }
  @keyframes crestFloat { 0%, 100% { transform: translateY(0) rotate(-1.5deg); } 50% { transform: translateY(-8px) rotate(1.5deg); } }
  .showcase-eyebrow .live-dot { width: 8px; height: 8px; border-radius: 50%; background: #1db88a; box-shadow: 0 0 0 4px rgba(29,184,138,.16), 0 0 10px rgba(29,184,138,.7); display: inline-block; animation: breathe 2s infinite; }
  @keyframes breathe { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: .55; transform: scale(.82); } }
  .menu-showcase h2 { margin: 0 0 8px; font-size: clamp(28px, 3.1vw, 38px); font-weight: 900; line-height: 1.18; letter-spacing: -.01em; background: linear-gradient(100deg, #0b3b66, #117fae 48%, #e37a35); -webkit-background-clip: text; background-clip: text; color: transparent; }
  .showcase-sub { margin: 0 0 15px; color: #466480; font-size: 12.5px; line-height: 1.9; max-width: 36em; }
  .pulse-stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 13px; }
  .pulse-card { padding: 10px 11px 9px; border-radius: 15px; background: linear-gradient(155deg, rgba(255,255,255,.94), rgba(244,251,255,.80)); border: 1px solid rgba(255,255,255,.95); box-shadow: 0 10px 22px rgba(36,108,148,.12), 0 1px 0 #fff inset; transition: transform .22s cubic-bezier(.2,.8,.2,1), box-shadow .22s; }
  .pulse-card:hover { transform: translateY(-3px); box-shadow: 0 16px 30px rgba(36,108,148,.17), 0 1px 0 #fff inset; }
  .pulse-card .pc-ico { position: absolute; inset-inline-end: 9px; top: 8px; width: 22px; height: 22px; border-radius: 8px; display: grid; place-items: center; color: #0f7898; background: linear-gradient(145deg, rgba(86,204,232,.22), rgba(86,204,232,.06)); }
  .pulse-card .pc-ico :global(svg) { width: 13px; height: 13px; }
  .pulse-card.p2 .pc-ico { color: #d0602a; background: linear-gradient(145deg, rgba(255,166,94,.24), rgba(255,166,94,.07)); }
  .pulse-card.p3 .pc-ico { color: #4a58c8; background: linear-gradient(145deg, rgba(120,140,248,.22), rgba(120,140,248,.06)); }
  .pulse-card.p4 .pc-ico { color: #188b70; background: linear-gradient(145deg, rgba(70,200,168,.22), rgba(70,200,168,.06)); }
  .pulse-card small { display: block; color: #5c7891; font-size: 10px; font-weight: 600; }
  .pulse-card b { display: block; font-size: 21px; line-height: 1.3; font-variant-numeric: tabular-nums; color: #12324f; }
  .pulse-bar { display: block; height: 4px; margin-top: 5px; border-radius: 4px; background: rgba(34,96,132,.10); overflow: hidden; }
  .pulse-bar i { display: block; height: 100%; border-radius: 4px; background: linear-gradient(90deg, #19a7c9, #6be0d2); transition: width .7s cubic-bezier(.2, .8, .2, 1); position: relative; overflow: hidden; }
  .pulse-card.p2 .pulse-bar i { background: linear-gradient(90deg, #f08a3c, #ffd17e); }
  .pulse-card.p3 .pulse-bar i { background: linear-gradient(90deg, #5867d8, #9fb1ff); }
  .pulse-card.p4 .pulse-bar i { background: linear-gradient(90deg, #1e9e7e, #8ce4c8); }
  .pulse-bar i::after { content: ''; position: absolute; inset: 0; background: linear-gradient(90deg, transparent, rgba(255,255,255,.65), transparent); animation: barShimmer 2.6s linear infinite; }
  @keyframes barShimmer { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
  .showcase-features { list-style: none; margin: 0 0 12px; padding: 0; display: flex; flex-direction: column; gap: 7px; }
  .showcase-features li { display: flex; align-items: center; gap: 9px; font-size: 11.8px; color: #294b68; font-weight: 600; }
  .f-ico { width: 27px; height: 27px; border-radius: 9px; display: grid; place-items: center; background: linear-gradient(145deg, #ffffff, #e7f7ff); border: 1px solid #d3eefb; color: #1482ae; box-shadow: 0 5px 12px rgba(34,118,160,.13); flex: 0 0 auto; }
  .showcase-features li:nth-child(2) .f-ico { color: #e2732f; background: linear-gradient(145deg, #ffffff, #fff0df); border-color: #ffe0bd; }
  .showcase-features li:nth-child(3) .f-ico { color: #5661cc; background: linear-gradient(145deg, #ffffff, #edf0ff); border-color: #d9dfff; }
  .f-ico :global(svg) { width: 15px; height: 15px; }
  .showcase-brief { display: flex; align-items: center; gap: 9px; padding: 9px 11px; border-radius: 13px; background: linear-gradient(135deg, rgba(255,255,255,.86), rgba(235,248,255,.74)); border: 1px solid rgba(255,255,255,.92); box-shadow: 0 8px 18px rgba(34,108,148,.09); font-size: 10.8px; color: #355a78; min-height: 36px; overflow: hidden; }
  .brief-line { width: 18px; height: 2px; border-radius: 2px; background: linear-gradient(90deg, #ff8a4c, transparent); flex: 0 0 auto; }
  .brief-text { animation: briefIn .55s cubic-bezier(.2,.85,.25,1) both; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  @keyframes briefIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
  .showcase-steps { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .showcase-steps span { display: inline-flex; align-items: center; gap: 5px; font-size: 9.8px; color: #4a6c86; padding: 4px 8px 4px 5px; border-radius: 999px; background: rgba(255,255,255,.66); border: 1px solid rgba(255,255,255,.9); box-shadow: 0 4px 10px rgba(40,110,150,.07); }
  .showcase-steps i { font-style: normal; width: 16px; height: 16px; border-radius: 50%; display: grid; place-items: center; font-size: 9px; font-weight: 800; color: #fff; background: linear-gradient(145deg, #22a9cc, #4a6ce6); }
  .showcase-radar { position: absolute; inset-inline-end: -90px; bottom: -90px; width: 240px; height: 240px; border-radius: 50%; border: 1px solid rgba(28,126,176,.16); pointer-events: none; }
  .showcase-radar span { position: absolute; inset: 18%; border-radius: 50%; border: 1px solid rgba(28,126,176,.14); animation: radarPulse 4.2s ease-out infinite; }
  .showcase-radar span:nth-child(2) { animation-delay: 1.3s; }
  .showcase-radar span:nth-child(3) { animation-delay: 2.6s; }
  @keyframes radarPulse { 0% { transform: scale(.5); opacity: .8; } 100% { transform: scale(1.25); opacity: 0; } }

  .menu-form-panel { position: relative; padding: 30px 28px 26px; display: flex; flex-direction: column; justify-content: center; z-index: 1; background: linear-gradient(170deg, rgba(255,255,255,.82), rgba(248,252,255,.68)); }
  .menu-close { position: absolute; top: 14px; inset-inline-end: 14px; width: 36px; height: 36px; padding: 0; display: grid; place-items: center; border-radius: 12px; background: #ffffff; border: 1px solid #dcecf7; color: #4b6c86; box-shadow: 0 6px 16px rgba(34,106,148,.12); }
  .menu-close:hover { color: #d55f3a; border-color: #ffd2bd; transform: rotate(4deg) scale(1.04); }
  .menu-close :global(svg) { width: 16px; height: 16px; }
  .form-kicker { display: flex; align-items: center; gap: 7px; font-size: 10px; color: #d06b28; font-weight: 800; margin-bottom: 6px; }
  .k-line { width: 22px; height: 2px; border-radius: 2px; background: linear-gradient(90deg, #ff8a4c, transparent); }
  .form-head h1 { margin: 0 0 4px; font-size: 23px; color: #10324f; font-weight: 900; }
  .form-head p { margin: 0 0 16px; color: #58748d; font-size: 11.8px; line-height: 1.8; }
  .auth-tabs { position: relative; display: grid; grid-template-columns: 1fr 1fr; padding: 4px; margin-bottom: 14px; border-radius: 15px; background: #eaf5fc; border: 1px solid #d8ecf8; box-shadow: inset 0 2px 5px rgba(34,104,144,.08); }
  .tab-glider { position: absolute; top: 4px; bottom: 4px; width: calc(50% - 4px); inset-inline-start: 4px; border-radius: 12px; background: linear-gradient(140deg, #27b4d4, #4d6dea 72%); box-shadow: 0 8px 18px rgba(45,112,196,.28), 0 1px 0 rgba(255,255,255,.36) inset; transition: transform .36s cubic-bezier(.2,.85,.25,1); }
  .tab-glider.right { transform: translateX(100%); }
  :global([dir='rtl']) .tab-glider.right { transform: translateX(-100%); }
  .auth-tabs button { position: relative; z-index: 1; border: none; background: transparent; padding: 9px 8px; font-size: 12.5px; font-weight: 800; color: #53748f; border-radius: 12px; box-shadow: none; }
  .auth-tabs button:hover { transform: none; box-shadow: none; }
  .auth-tabs button.active { color: #ffffff; }
  .auth-fields { display: flex; flex-direction: column; gap: 4px; }
  .live-field { display: flex; flex-direction: column; gap: 5px; margin-bottom: 7px; }
  .live-field > span { font-size: 10.8px; color: #3c617e; font-weight: 700; }
  .field-shell { position: relative; display: flex; align-items: center; }
  .field-ico { position: absolute; inset-inline-start: 12px; width: 18px; height: 18px; color: #6f93ad; pointer-events: none; display: grid; place-items: center; transition: color .2s; }
  .field-ico :global(svg) { width: 100%; height: 100%; }
  .field-shell:focus-within .field-ico { color: #1287b8; }
  .live-field input { background: #ffffff; border: 1.5px solid #cfe4f2; border-radius: 13px; padding: 12px 13px; padding-inline-start: 40px; outline: none; width: 100%; color: #12324d; box-shadow: 0 4px 12px rgba(34,102,142,.06), inset 0 1px 2px rgba(20,70,100,.03); transition: border-color .18s, box-shadow .18s, background .18s; }
  .live-field input::placeholder { color: #8aa7bc; }
  .live-field input:focus { border-color: #2aa9d0; box-shadow: 0 0 0 4px rgba(42,169,208,.14), 0 10px 22px rgba(34,102,142,.10); background: #ffffff; }
  .live-primary { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; margin-top: 6px; padding: 13px 16px; border-radius: 14px; border: 1px solid rgba(255,255,255,.60); background: linear-gradient(135deg, #ff9652, #f25c62 62%, #e0447e); color: #ffffff; font-weight: 900; font-size: 14px; box-shadow: 0 14px 28px rgba(232,92,88,.30), 0 1px 0 rgba(255,255,255,.42) inset; position: relative; overflow: hidden; transition: transform .18s cubic-bezier(.2,.8,.2,1), box-shadow .2s, filter .2s; }
  .live-primary:hover { transform: translateY(-2px); box-shadow: 0 19px 34px rgba(232,92,88,.38), 0 1px 0 rgba(255,255,255,.42) inset; filter: brightness(1.03); }
  .live-primary:disabled { filter: saturate(.75); }
  .pulse-dot { width: 7px; height: 7px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 0 rgba(255,255,255,.55); animation: dotPulse 1.8s infinite; }
  @keyframes dotPulse { 0% { box-shadow: 0 0 0 0 rgba(255,255,255,.45); } 70% { box-shadow: 0 0 0 7px rgba(255,255,255,0); } 100% { box-shadow: 0 0 0 0 rgba(255,255,255,0); } }
  .live-primary :global(svg) { width: 18px; height: 18px; transition: transform .2s; }
  .live-primary:hover :global(svg) { transform: translateX(3px); }
  :global([dir='rtl']) .live-primary :global(svg) { transform: scaleX(-1); }
  :global([dir='rtl']) .live-primary:hover :global(svg) { transform: scaleX(-1) translateX(3px); }
  .live-primary::after { content: ''; position: absolute; inset: 0; background: linear-gradient(100deg, transparent 30%, rgba(255, 255, 255, .42) 50%, transparent 70%); transform: translateX(-130%); transition: transform .6s; }
  .live-primary:hover::after { transform: translateX(130%); }
  .form-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 14px; padding-top: 11px; border-top: 1px solid rgba(34,96,132,.12); color: #6a859c; font-size: 10px; line-height: 1.6; }
  .foot-badge { width: 24px; height: 24px; color: #1f9c84; opacity: .9; flex: 0 0 auto; }
  .foot-badge :global(svg) { width: 100%; height: 100%; }
  .form-error { color: #a52f2f; background: #fff0ee; border: 1px solid #ffc9c2; border-radius: 12px; padding: 9px 11px; font-size: 11.5px; line-height: 1.7; margin-bottom: 10px; animation: shake .34s; box-shadow: 0 6px 14px rgba(180,60,60,.08); }
  @keyframes shake { 25% { transform: translateX(4px); } 50% { transform: translateX(-4px); } 75% { transform: translateX(3px); } }
  :global(.menu-backdrop) { font-family: 'Vazirmatn', system-ui, sans-serif; color: #12324d; }

  @media (max-width: 760px) {
    .menu-backdrop { padding: 10px; align-items: end; }
    .menu-shell { grid-template-columns: 1fr; max-height: calc(100vh - 20px); border-radius: 26px; }
    .menu-showcase { padding: 16px 17px 12px; border-inline-end: none; border-bottom: 1px solid rgba(92,158,196,.14); }
    .showcase-topline { margin-bottom: 5px; }
    .showcase-crest { width: 54px; height: 54px; margin-bottom: 3px; }
    .menu-showcase h2 { font-size: 22px; margin-bottom: 3px; }
    .showcase-sub { font-size: 11.2px; margin-bottom: 9px; line-height: 1.7; }
    .pulse-stats { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 5px; margin-bottom: 8px; }
    .pulse-card { padding: 7px 6px; border-radius: 11px; }
    .pulse-card .pc-ico { display: none; }
    .pulse-card small { font-size: 8.2px; }
    .pulse-card b { font-size: 13.5px; }
    .pulse-bar { height: 3px; margin-top: 3px; }
    .showcase-features { display: none; }
    .showcase-brief { padding: 6px 8px; font-size: 9.5px; min-height: 28px; margin-bottom: 0; }
    .showcase-steps { display: none; }
    .menu-form-panel { padding: 14px 16px 16px; }
    .form-head h1 { font-size: 19px; }
    .form-head p { margin-bottom: 9px; font-size: 10.8px; }
    .form-foot { margin-top: 9px; padding-top: 7px; }
    .menu-showcase .showcase-radar { width: 150px; height: 150px; inset-inline-end: -50px; bottom: -50px; }
    .live-field input { padding: 10px 11px; padding-inline-start: 37px; }
    .live-primary { padding: 11px 14px; }
  }
  @media (max-width: 380px) {
    .pulse-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @media (prefers-reduced-motion: reduce) {
    .menu-shell, .showcase-crest, .lb-orb, .lb-scan, .showcase-radar span, .lb-map, .lb-compass i, .brief-text, .pulse-bar i::after, .lb-sun, .lb-clouds .cl { animation: none !important; }
  }

  /* Fix round 4 — deep natural emerald/gold glass theme (Amin: Telegram/Pulp-like, not AI pastel) */
  .menu-backdrop { background: radial-gradient(1100px 700px at 20% 18%, rgba(12,52,48,.62), rgba(2,8,13,.84) 70%); backdrop-filter: blur(10px) saturate(1.05); }
  .live-backdrop { background: radial-gradient(1200px 800px at 16% 14%, #0d3a38 0%, #071d26 46%, #020a10 100%); }
  .lb-sun { background: radial-gradient(circle, rgba(236,192,106,.22), rgba(236,192,106,.05) 42%, transparent 70%); filter: blur(10px); }
  .lb-orb.a { background: radial-gradient(circle, rgba(42,176,152,.30), transparent 66%); }
  .lb-orb.b { background: radial-gradient(circle, rgba(214,150,72,.24), transparent 64%); }
  .lb-orb.c { background: radial-gradient(circle, rgba(64,118,172,.24), transparent 64%); }
  .lb-clouds .cl { background: rgba(190,222,224,.12); box-shadow: none; }
  .lb-scan { background: linear-gradient(180deg, transparent, rgba(236,192,106,.10) 60%, rgba(236,192,106,.18)); mix-blend-mode: screen; }
  .lb-compass { background: rgba(6,20,27,.58); border-color: rgba(236,192,106,.24); box-shadow: 0 12px 30px rgba(0,0,0,.32), inset 0 1px 0 rgba(255,255,255,.06); }
  .lb-compass span { border-color: rgba(236,192,106,.34); }
  .lb-compass i { background: linear-gradient(180deg, #f0c878, rgba(240,200,120,0)); }
  .lb-compass b { color: #f0cf92; }
  .menu-shell { background: linear-gradient(150deg, rgba(8,25,31,.94), rgba(4,14,20,.96)); border: 1px solid rgba(236,192,106,.22); box-shadow: 0 40px 110px rgba(0,0,0,.62), 0 1px 0 rgba(255,255,255,.06) inset; color: #eef5f2; }
  .menu-shell::before { background: radial-gradient(45% 40% at 12% 8%, rgba(48,188,160,.14), transparent 64%), radial-gradient(36% 34% at 92% 92%, rgba(236,192,106,.14), transparent 68%); }
  .menu-showcase { background: linear-gradient(160deg, rgba(11,40,39,.84), rgba(5,19,26,.82)); border-inline-end: 1px solid rgba(236,192,106,.14); }
  .showcase-eyebrow { color: #7fe0c4; }
  .showcase-day { color: #ecd7a8; border-color: rgba(236,192,106,.24); background: rgba(236,192,106,.08); box-shadow: none; }
  .showcase-crest { filter: drop-shadow(0 16px 30px rgba(0,0,0,.42)); }
  .menu-showcase h2 { background: linear-gradient(100deg, #fff7e2, #f0cf8e 48%, #74e0c2); -webkit-background-clip: text; background-clip: text; color: transparent; }
  .showcase-sub { color: #b6cccb; }
  .pulse-card { background: linear-gradient(155deg, rgba(18,44,48,.88), rgba(8,22,29,.86)); border: 1px solid rgba(190,225,225,.11); box-shadow: 0 10px 22px rgba(0,0,0,.24), 0 1px 0 rgba(255,255,255,.04) inset; }
  .pulse-card:hover { box-shadow: 0 16px 30px rgba(0,0,0,.32), 0 1px 0 rgba(255,255,255,.06) inset; border-color: rgba(236,192,106,.26); }
  .pulse-card::after { background: linear-gradient(110deg, transparent 30%, rgba(255,235,190,.14) 50%, transparent 70%); }
  .pulse-card .pc-ico { color: #7fe0c4; background: rgba(62,184,160,.12); }
  .pulse-card.p2 .pc-ico { color: #f0c878; background: rgba(236,192,106,.12); }
  .pulse-card.p3 .pc-ico { color: #9cc7e8; background: rgba(110,170,220,.12); }
  .pulse-card.p4 .pc-ico { color: #e8b76a; background: rgba(232,183,106,.12); }
  .pulse-card small { color: #9bb4b5; }
  .pulse-card b { color: #f4f8f3; }
  .pulse-bar { background: rgba(255,255,255,.08); }
  .pulse-bar i { background: linear-gradient(90deg, #2aa892, #7fe0c4); }
  .pulse-card.p2 .pulse-bar i { background: linear-gradient(90deg, #c98c3c, #f0d08c); }
  .pulse-card.p3 .pulse-bar i { background: linear-gradient(90deg, #3d789c, #9cc7e8); }
  .pulse-card.p4 .pulse-bar i { background: linear-gradient(90deg, #a87936, #e8c98c); }
  .showcase-features li { color: #c5d7d5; }
  .f-ico { background: linear-gradient(145deg, rgba(28,64,64,.9), rgba(12,32,38,.9)); border-color: rgba(190,225,225,.12); color: #7fe0c4; box-shadow: none; }
  .showcase-features li:nth-child(2) .f-ico { color: #f0c878; background: linear-gradient(145deg, rgba(70,54,30,.85), rgba(30,24,14,.9)); border-color: rgba(236,192,106,.16); }
  .showcase-features li:nth-child(3) .f-ico { color: #9cc7e8; background: linear-gradient(145deg, rgba(30,52,70,.85), rgba(14,26,38,.9)); border-color: rgba(120,170,220,.16); }
  .showcase-brief { background: rgba(7,22,29,.72); border: 1px solid rgba(190,225,225,.10); color: #c6d9d7; box-shadow: none; }
  .brief-line { background: linear-gradient(90deg, #e8b76a, transparent); }
  .showcase-steps span { background: rgba(7,22,29,.64); border-color: rgba(190,225,225,.10); color: #b3c9c8; box-shadow: none; }
  .showcase-steps i { background: linear-gradient(145deg, #2aa892, #1d7480); }
  .showcase-radar { border-color: rgba(111,224,196,.14); }
  .showcase-radar span { border-color: rgba(236,192,106,.14); }
  .menu-form-panel { background: linear-gradient(170deg, rgba(7,21,28,.88), rgba(3,12,18,.92)); }
  .menu-close { background: rgba(255,255,255,.05); border: 1px solid rgba(190,225,225,.14); color: #d0e0de; box-shadow: none; }
  .menu-close:hover { color: #ffd78c; border-color: rgba(236,192,106,.46); background: rgba(236,192,106,.08); }
  .form-kicker { color: #e8b76a; }
  .k-line { background: linear-gradient(90deg, #e8b76a, transparent); }
  .form-head h1 { color: #f7faf5; }
  .form-head p { color: #9eb7b8; }
  .auth-tabs { background: rgba(255,255,255,.05); border: 1px solid rgba(190,225,225,.10); box-shadow: inset 0 2px 5px rgba(0,0,0,.28); }
  .tab-glider { background: linear-gradient(140deg, #2bb39a, #1d7d86); box-shadow: 0 8px 18px rgba(0,0,0,.32), 0 1px 0 rgba(255,255,255,.16) inset; }
  .auth-tabs button { color: #9eb6b8; }
  .auth-tabs button.active { color: #ffffff; }
  .live-field > span { color: #b9cfd0; }
  .field-ico { color: #7f9ea0; }
  .field-shell:focus-within .field-ico { color: #f0c878; }
  .live-field input { background: rgba(2,11,17,.74); border: 1.5px solid rgba(190,225,225,.14); color: #f2f7f3; box-shadow: inset 0 1px 2px rgba(0,0,0,.28); }
  .live-field input::placeholder { color: #6f8a8d; }
  .live-field input:focus { border-color: #e8b76a; box-shadow: 0 0 0 4px rgba(236,192,106,.12), 0 10px 22px rgba(0,0,0,.28); background: rgba(4,15,22,.92); }
  .live-primary { background: linear-gradient(135deg, #f0c878, #cf9441 62%, #a06d2c); color: #151006; border-color: rgba(255,240,200,.38); box-shadow: 0 14px 28px rgba(200,140,60,.24), 0 1px 0 rgba(255,255,255,.3) inset; }
  .live-primary:hover { box-shadow: 0 19px 34px rgba(200,140,60,.32), 0 1px 0 rgba(255,255,255,.3) inset; filter: brightness(1.04); }
  .live-primary::after { background: linear-gradient(100deg, transparent 30%, rgba(255,255,255,.34) 50%, transparent 70%); }
  .form-foot { border-top-color: rgba(190,225,225,.10); color: #819b9e; }
  .foot-badge { color: #7fe0c4; }
  .form-error { color: #ffd7d0; background: rgba(116,38,32,.44); border-color: rgba(255,140,120,.34); box-shadow: none; }
  :global(.menu-backdrop) { color: #eef5f2; }
  @media (max-width: 760px) {
    .menu-shell { border-radius: 28px; background: linear-gradient(170deg, rgba(8,25,31,.97), rgba(3,12,18,.98)); }
    .menu-showcase { background: linear-gradient(170deg, rgba(11,40,39,.9), rgba(5,19,26,.9)); padding-top: 12px; }
    .menu-showcase h2, .showcase-sub { display: none; }
    .showcase-crest { width: 46px; height: 46px; }
  }
</style>
