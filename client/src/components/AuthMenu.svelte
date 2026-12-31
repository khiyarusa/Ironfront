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
    return `<svg viewBox="0 0 96 96" aria-hidden="true">
      <defs>
        <linearGradient id="crestGold" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff4cf"/><stop offset=".48" stop-color="#eab455"/><stop offset="1" stop-color="#8a4f12"/></linearGradient>
        <linearGradient id="crestSteel" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#9fe4ff"/><stop offset="1" stop-color="#1d5e94"/></linearGradient>
        <linearGradient id="crestCore" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#0b1a2a"/><stop offset="1" stop-color="#040b13"/></linearGradient>
      </defs>
      <circle cx="48" cy="48" r="44" fill="none" stroke="rgba(150,205,245,.16)" stroke-width="1"/>
      <circle cx="48" cy="48" r="37" fill="none" stroke="rgba(243,197,111,.24)" stroke-width="1" stroke-dasharray="2 5"/>
      <path d="M48 6l26 9v24c0 20-11.5 34-26 41C33.5 73 22 59 22 39V15l26-9z" fill="url(#crestGold)"/>
      <path d="M48 14l19 6.5v18c0 15.4-8.6 26.3-19 31.8C37.6 64.8 29 53.9 29 38.5v-18L48 14z" fill="url(#crestCore)"/>
      <path d="M48 25l11 20h-5.4L48 34.5 42.4 45H37l11-20z" fill="url(#crestSteel)"/>
      <path d="M48 29v22" stroke="#ffe9b8" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M48 4l3.4 5.4h-6.8L48 4z" fill="#ffe7af"/>
      <path d="M22 39l-6 3M74 39l6 3" stroke="rgba(243,197,111,.55)" stroke-width="1.4" stroke-linecap="round"/>
    </svg>`;
  }
  function icon(name: string): string {
    const p: Record<string, string> = {
      user: '<circle cx="12" cy="8" r="3.6" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M5 20c.7-4 3.6-5.8 7-5.8s6.3 1.8 7 5.8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
      lock: '<rect x="5.5" y="10" width="13" height="9.5" rx="2.4" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M8.4 10V7.6a3.6 3.6 0 017.2 0V10" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
      arrow: '<path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
      close: '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
      pulse: '<path d="M2.5 12h3.4l2-5.4 3.6 10.8 2.4-6.2h7.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
      shield: '<path d="M12 3l7 2.8v5.4c0 4.6-2.9 8-7 9.8-4.1-1.8-7-5.2-7-9.8V5.8L12 3z" fill="none" stroke="currentColor" stroke-width="1.6"/>',
      globe: '<circle cx="12" cy="12" r="8.4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3.6 12h16.8M12 3.6c3 2.4 4.5 5.3 4.5 8.4s-1.5 6-4.5 8.4c-3-2.4-4.5-5.3-4.5-8.4S9 6 12 3.6z" fill="none" stroke="currentColor" stroke-width="1.1"/>',
      phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M11 18.4h2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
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
    <div class="lb-orb a"></div><div class="lb-orb b"></div><div class="lb-orb c"></div>
    <svg class="lb-map" viewBox="0 0 900 600" preserveAspectRatio="xMidYMid slice">
      <defs>
        <path id="pathA" d="M-40 420 C160 300 240 470 420 350 S690 220 960 340" />
        <path id="pathB" d="M-30 140 C180 220 300 80 470 160 S740 260 930 120" />
        <path id="pathC" d="M-20 520 C210 560 360 420 560 470 S800 520 940 470" />
        <path id="pathFront" d="M-30 300 C130 250 230 320 360 280 S620 230 920 290" />
        <linearGradient id="routeGrad" x1="0" y1="0" x2="1" y2="0"><stop stop-color="rgba(130,205,255,0)"/><stop offset=".5" stop-color="rgba(160,225,255,.42)"/><stop offset="1" stop-color="rgba(130,205,255,0)"/></linearGradient>
      </defs>
      <g fill="none" stroke="rgba(130,196,250,.13)" stroke-width="1.1">
        <use href="#pathA" /><use href="#pathB" /><use href="#pathC" />
      </g>
      <g fill="none" stroke="url(#routeGrad)" stroke-width="1.7">
        <use href="#pathA" /><use href="#pathB" />
      </g>
      <g fill="none" stroke="rgba(255,198,112,.54)" stroke-width="1.7" stroke-dasharray="9 9">
        <animate attributeName="stroke-dashoffset" from="0" to="-180" dur="5s" repeatCount="indefinite" />
        <use href="#pathFront" />
      </g>
      <g fill="rgba(120,215,190,.85)">
        <circle r="2.8"><animateMotion dur="9s" repeatCount="indefinite"><mpath href="#pathA" /></animateMotion></circle>
        <circle r="2.2"><animateMotion dur="12s" repeatCount="indefinite" begin="-4s"><mpath href="#pathB" /></animateMotion></circle>
        <circle r="2.4" fill="rgba(255,214,136,.92)"><animateMotion dur="14s" repeatCount="indefinite" begin="-7s"><mpath href="#pathC" /></animateMotion></circle>
        <circle r="2.1" fill="rgba(255,160,120,.86)"><animateMotion dur="16s" repeatCount="indefinite" begin="-2s"><mpath href="#pathFront" /></animateMotion></circle>
      </g>
      <g stroke="rgba(255,215,150,.42)" fill="none">
        <path d="M74 92l18 0M83 83l0 18" stroke-width="1.2"/>
        <path d="M786 482l22 0M797 471l0 22" stroke-width="1.2"/>
      </g>
    </svg>
    <div class="lb-scan"></div>
    <div class="lb-compass"><span></span><i></i></div>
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
        <div class="pulse-card"><small>{tr('online')}</small><b>{faDigits(livePlayers())}</b><span class="pulse-bar"><i style="width:{Math.min(100, 18 + livePlayers() * 16)}%"></i></span></div>
        <div class="pulse-card"><small>{tr('countries')}</small><b>{faDigits(world?.meta.countries.length || 258)}</b><span class="pulse-bar"><i style="width:86%"></i></span></div>
        <div class="pulse-card"><small>{tr('provinces')}</small><b>{faDigits(world?.meta.provinces.length || 4596)}</b><span class="pulse-bar"><i style="width:72%"></i></span></div>
        <div class="pulse-card"><small>{tr('tick')}</small><b>{faDigits(view?.tick || 0)}</b><span class="pulse-bar"><i style="width:{Math.min(100, 8 + ((view?.tick || 0) % 100))}%"></i></span></div>
      </div>
      <ul class="showcase-features">
        <li><span class="f-ico">{@html icon('pulse')}</span>{tr('feature1')}</li>
        <li><span class="f-ico">{@html icon('globe')}</span>{tr('feature2')}</li>
        <li><span class="f-ico">{@html icon('phone')}</span>{tr('feature3')}</li>
      </ul>
      <div class="showcase-brief"><span class="brief-line"></span>{#key briefIdx}<span class="brief-text">{briefs()[briefIdx]}</span>{/key}</div>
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
  .menu-backdrop { position: fixed; inset: 0; z-index: 70; display: grid; place-items: center; padding: 18px; background: radial-gradient(ellipse at 50% 45%, rgba(10,34,56,.48), rgba(1,5,10,.78)); backdrop-filter: blur(6px); overflow: auto; perspective: 1400px; }
  .live-backdrop { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
  .lb-orb { position: absolute; border-radius: 50%; filter: blur(74px); opacity: .58; animation: drift 16s ease-in-out infinite alternate; }
  .lb-orb.a { width: 52vw; height: 52vw; background: radial-gradient(circle, rgba(46,132,188, .52), transparent 66%); top: -20%; inset-inline-start: 4%; }
  .lb-orb.b { width: 38vw; height: 38vw; background: radial-gradient(circle, rgba(224, 156, 62, .34), transparent 64%); bottom: -16%; inset-inline-end: 3%; animation-duration: 22s; animation-delay: -6s; }
  .lb-orb.c { width: 28vw; height: 28vw; background: radial-gradient(circle, rgba(85, 212, 190, .22), transparent 64%); top: 34%; inset-inline-start: 44%; animation-duration: 26s; animation-delay: -11s; }
  .lb-map { position: absolute; inset: -4%; width: 108%; height: 108%; opacity: .92; animation: mapDrift 24s ease-in-out infinite alternate; }
  .lb-scan { position: absolute; inset-inline: 0; height: 220px; top: -220px; background: linear-gradient(180deg, transparent, rgba(140, 205, 255, .055) 60%, rgba(140, 205, 255, .12)); animation: scan 9s linear infinite; }
  .lb-compass { position: absolute; inset-inline-end: 6%; top: 8%; width: 74px; height: 74px; border: 1px solid rgba(160,205,245,.16); border-radius: 50%; opacity: .7; animation: compassDrift 18s ease-in-out infinite alternate; }
  .lb-compass span { position: absolute; inset: 8px; border: 1px dashed rgba(243,197,111,.22); border-radius: 50%; }
  .lb-compass i { position: absolute; left: 50%; top: 50%; width: 2px; height: 28px; margin: -28px 0 0 -1px; background: linear-gradient(180deg, #ffd992, rgba(243,197,111,0)); transform-origin: 50% 100%; animation: needle 7s ease-in-out infinite alternate; }
  @keyframes drift { from { transform: translate3d(-2%, -2%, 0) scale(1); } to { transform: translate3d(7%, 5%, 0) scale(1.1); } }
  @keyframes scan { to { transform: translateY(130vh); } }
  @keyframes mapDrift { from { transform: translate3d(-1.5%, -1%, 0) scale(1.02); } to { transform: translate3d(1.5%, 1%, 0) scale(1.05); } }
  @keyframes compassDrift { from { transform: translateY(-4px) rotate(-4deg); } to { transform: translateY(5px) rotate(4deg); } }
  @keyframes needle { from { transform: rotate(-18deg); } to { transform: rotate(22deg); } }

  .menu-shell { position: relative; z-index: 1; width: min(980px, 100%); max-height: calc(100vh - 36px); overflow: auto; display: grid; grid-template-columns: minmax(0, 1.02fr) minmax(0, .98fr); border-radius: 30px; background: linear-gradient(148deg, rgba(18, 38, 60, .93), rgba(5, 12, 21, .96)); border: 1px solid rgba(184, 220, 252, .24); box-shadow: 0 40px 120px rgba(0, 0, 0, .68), 0 1px 0 rgba(255, 255, 255, .09) inset, 0 0 0 1px rgba(243,197,111,.07) inset; backdrop-filter: blur(20px); animation: shellIn .68s cubic-bezier(.18, 1.18, .32, 1) both; transform: rotateX(var(--tiltx, 0deg)) rotateY(var(--tilty, 0deg)); transition: transform .18s ease-out; }
  .menu-shell::before { content: ''; position: absolute; inset: 0; border-radius: inherit; pointer-events: none; background: radial-gradient(55% 45% at 18% 12%, rgba(120,200,255,.12), transparent 64%), radial-gradient(42% 38% at 88% 88%, rgba(243,197,111,.10), transparent 68%); z-index: 0; }
  @keyframes shellIn { from { opacity: 0; transform: translateY(34px) scale(.94) rotateX(3deg); } to { opacity: 1; transform: translateY(0) scale(1) rotateX(0); } }
  .live-primary:active, .auth-tabs button:active, .menu-close:active, .pulse-card:active { transform: scale(.96); }
  .pulse-card { position: relative; overflow: hidden; }
  .pulse-card::after { content: ''; position: absolute; inset: 0; background: linear-gradient(110deg, transparent 30%, rgba(255,255,255,.09) 50%, transparent 70%); transform: translateX(-130%); transition: transform .6s; pointer-events: none; }
  .pulse-card:hover::after { transform: translateX(130%); }

  .menu-showcase { position: relative; padding: 28px 30px 26px; background: linear-gradient(165deg, rgba(32, 64, 94, .38), rgba(8, 19, 31, .12)); border-inline-end: 1px solid rgba(148, 190, 228, .12); overflow: hidden; z-index: 1; }
  .showcase-topline { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 14px; }
  .showcase-eyebrow { display: inline-flex; align-items: center; gap: 7px; color: #f3c56f; font-size: 11px; font-weight: 700; letter-spacing: .02em; }
  .showcase-day { font-size: 10px; color: #91aec8; padding: 3px 8px; border-radius: 999px; border: 1px solid rgba(148,190,228,.14); background: rgba(4,12,22,.36); }
  .showcase-crest { width: 92px; height: 92px; margin-bottom: 10px; filter: drop-shadow(0 16px 34px rgba(228, 168, 68, .34)); animation: crestFloat 5.2s ease-in-out infinite; }
  .showcase-crest :global(svg) { width: 100%; height: 100%; display: block; }
  .danger-float { animation-duration: 2.2s; }
  @keyframes crestFloat { 0%, 100% { transform: translateY(0) rotate(-1.5deg); } 50% { transform: translateY(-8px) rotate(1.5deg); } }
  .showcase-eyebrow .live-dot { width: 7px; height: 7px; border-radius: 50%; background: #70dda6; box-shadow: 0 0 10px #70dda6; display: inline-block; animation: breathe 2s infinite; }
  @keyframes breathe { 0%, 100% { opacity: 1; } 50% { opacity: .4; } }
  .menu-showcase h2 { margin: 0 0 8px; font-size: clamp(26px, 3.1vw, 36px); font-weight: 800; line-height: 1.2; background: linear-gradient(100deg, #fff8e6, #f4cc7a 56%, #cf933a); -webkit-background-clip: text; background-clip: text; color: transparent; }
  .showcase-sub { margin: 0 0 16px; color: #a4bacf; font-size: 12.5px; line-height: 1.9; max-width: 36em; }
  .pulse-stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 14px; }
  .pulse-card { padding: 10px 11px; border-radius: 13px; background: linear-gradient(155deg, rgba(255, 255, 255, .055), rgba(255,255,255,.018)); border: 1px solid rgba(148, 190, 228, .12); box-shadow: 0 8px 18px rgba(0,0,0,.12), 0 1px 0 rgba(255,255,255,.05) inset; transition: transform .2s, border-color .2s, box-shadow .2s; }
  .pulse-card:hover { transform: translateY(-2px); border-color: rgba(243, 197, 111, .38); box-shadow: 0 12px 24px rgba(0,0,0,.18); }
  .pulse-card small { display: block; color: #8fa8c0; font-size: 10px; }
  .pulse-card b { display: block; font-size: 20px; line-height: 1.3; font-variant-numeric: tabular-nums; color: #f2f8ff; }
  .pulse-bar { display: block; height: 3px; margin-top: 5px; border-radius: 3px; background: rgba(255, 255, 255, .07); overflow: hidden; }
  .pulse-bar i { display: block; height: 100%; border-radius: 3px; background: linear-gradient(90deg, #cf8d32, #ffe6ad); transition: width .7s cubic-bezier(.2, .8, .2, 1); position: relative; overflow: hidden; }
  .pulse-bar i::after { content: ''; position: absolute; inset: 0; background: linear-gradient(90deg, transparent, rgba(255,255,255,.55), transparent); animation: barShimmer 2.6s linear infinite; }
  @keyframes barShimmer { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
  .showcase-features { list-style: none; margin: 0 0 14px; padding: 0; display: flex; flex-direction: column; gap: 7px; }
  .showcase-features li { display: flex; align-items: center; gap: 9px; font-size: 11.5px; color: #cbddeb; }
  .f-ico { width: 25px; height: 25px; border-radius: 8px; display: grid; place-items: center; background: rgba(115, 184, 255, .11); border: 1px solid rgba(148, 200, 245, .18); color: #bfe3ff; flex: 0 0 auto; }
  .f-ico :global(svg) { width: 14px; height: 14px; }
  .showcase-brief { display: flex; align-items: center; gap: 9px; padding: 9px 11px; border-radius: 12px; background: rgba(4,12,22,.36); border: 1px solid rgba(148,190,228,.10); font-size: 10.5px; color: #b9cfe2; min-height: 36px; overflow: hidden; }
  .brief-line { width: 18px; height: 1px; background: linear-gradient(90deg, #f3c56f, transparent); flex: 0 0 auto; }
  .brief-text { animation: briefIn .55s cubic-bezier(.2,.85,.25,1) both; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  @keyframes briefIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
  .showcase-radar { position: absolute; inset-inline-end: -90px; bottom: -90px; width: 240px; height: 240px; border-radius: 50%; border: 1px solid rgba(148, 200, 245, .12); pointer-events: none; }
  .showcase-radar span { position: absolute; inset: 18%; border-radius: 50%; border: 1px solid rgba(148, 200, 245, .09); animation: radarPulse 4.2s ease-out infinite; }
  .showcase-radar span:nth-child(2) { animation-delay: 1.3s; }
  .showcase-radar span:nth-child(3) { animation-delay: 2.6s; }
  @keyframes radarPulse { 0% { transform: scale(.5); opacity: .8; } 100% { transform: scale(1.25); opacity: 0; } }

  .menu-form-panel { position: relative; padding: 30px 28px 26px; display: flex; flex-direction: column; justify-content: center; z-index: 1; }
  .menu-close { position: absolute; top: 14px; inset-inline-end: 14px; width: 34px; height: 34px; padding: 0; display: grid; place-items: center; border-radius: 11px; background: rgba(255, 255, 255, .045); border-color: rgba(148, 190, 228, .14); color: #a9bfd4; }
  .menu-close :global(svg) { width: 16px; height: 16px; }
  .form-kicker { display: flex; align-items: center; gap: 7px; font-size: 9.5px; color: #f3c56f; font-weight: 700; margin-bottom: 6px; }
  .k-line { width: 20px; height: 1px; background: linear-gradient(90deg, #f3c56f, transparent); }
  .form-head h1 { margin: 0 0 4px; font-size: 21px; }
  .form-head p { margin: 0 0 16px; color: #8fa8c0; font-size: 11.5px; line-height: 1.75; }
  .auth-tabs { position: relative; display: grid; grid-template-columns: 1fr 1fr; padding: 4px; margin-bottom: 14px; border-radius: 14px; background: rgba(4, 12, 22, .62); border: 1px solid rgba(148, 190, 228, .12); }
  .tab-glider { position: absolute; top: 4px; bottom: 4px; width: calc(50% - 4px); inset-inline-start: 4px; border-radius: 11px; background: linear-gradient(140deg, #ffe7b0, #e2a64c 58%, #b77928); box-shadow: 0 8px 20px rgba(192, 132, 45, .34), 0 1px 0 rgba(255,255,255,.28) inset; transition: transform .34s cubic-bezier(.2, .85, .25, 1); }
  .tab-glider.right { transform: translateX(100%); }
  :global([dir='rtl']) .tab-glider.right { transform: translateX(-100%); }
  .auth-tabs button { position: relative; z-index: 1; border: none; background: transparent; padding: 8px; font-size: 12px; font-weight: 700; color: #a9bfd4; border-radius: 11px; box-shadow: none; }
  .auth-tabs button:hover { transform: none; }
  .auth-tabs button.active { color: #1c1305; }
  .auth-fields { display: flex; flex-direction: column; gap: 4px; }
  .live-field { display: flex; flex-direction: column; gap: 5px; margin-bottom: 7px; }
  .live-field > span { font-size: 10.5px; color: #8fa8c0; font-weight: 600; }
  .field-shell { position: relative; display: flex; align-items: center; }
  .field-ico { position: absolute; inset-inline-start: 11px; width: 17px; height: 17px; color: #86a6c2; pointer-events: none; display: grid; place-items: center; transition: color .2s; }
  .field-ico :global(svg) { width: 100%; height: 100%; }
  .field-shell:focus-within .field-ico { color: #ffd992; }
  .live-field input { background: rgba(4, 12, 22, .68); border: 1px solid rgba(148, 190, 228, .15); border-radius: 12px; padding: 11px 12px; padding-inline-start: 38px; outline: none; width: 100%; color: #eef6ff; transition: border-color .18s, box-shadow .18s, background .18s; }
  .live-field input:focus { border-color: rgba(243, 197, 111, .62); box-shadow: 0 0 0 3px rgba(243, 197, 111, .12), 0 10px 24px rgba(0,0,0,.16); background: rgba(7, 17, 28, .92); }
  .live-primary { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; margin-top: 6px; padding: 12px 16px; border-radius: 13px; border: 1px solid #f7dda4; background: linear-gradient(140deg, #ffe7ae, #e6a84e 55%, #b87827); color: #1b1204; font-weight: 800; font-size: 13.5px; box-shadow: 0 14px 30px rgba(200, 140, 45, .30), 0 1px 0 rgba(255,255,255,.35) inset; position: relative; overflow: hidden; transition: transform .18s cubic-bezier(.2,.8,.2,1), box-shadow .2s, filter .2s; }
  .live-primary:hover { transform: translateY(-2px); box-shadow: 0 18px 34px rgba(200, 140, 45, .38); filter: brightness(1.03); }
  .live-primary:disabled { filter: saturate(.75); }
  .pulse-dot { width: 6px; height: 6px; border-radius: 50%; background: #5b3909; box-shadow: 0 0 0 0 rgba(91,57,9,.4); animation: dotPulse 1.8s infinite; }
  @keyframes dotPulse { 0% { box-shadow: 0 0 0 0 rgba(91,57,9,.35); } 70% { box-shadow: 0 0 0 6px rgba(91,57,9,0); } 100% { box-shadow: 0 0 0 0 rgba(91,57,9,0); } }
  .live-primary :global(svg) { width: 17px; height: 17px; transition: transform .2s; }
  .live-primary:hover :global(svg) { transform: translateX(3px); }
  :global([dir='rtl']) .live-primary :global(svg) { transform: scaleX(-1); }
  :global([dir='rtl']) .live-primary:hover :global(svg) { transform: scaleX(-1) translateX(3px); }
  .live-primary::after { content: ''; position: absolute; inset: 0; background: linear-gradient(100deg, transparent 30%, rgba(255, 255, 255, .5) 50%, transparent 70%); transform: translateX(-130%); transition: transform .6s; }
  .live-primary:hover::after { transform: translateX(130%); }
  .form-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 14px; padding-top: 11px; border-top: 1px solid rgba(148,190,228,.10); color: #7f98ae; font-size: 10px; line-height: 1.6; }
  .foot-badge { width: 22px; height: 22px; color: #d7b16a; opacity: .8; flex: 0 0 auto; }
  .foot-badge :global(svg) { width: 100%; height: 100%; }
  .form-error { color: #ffd1ca; background: rgba(104, 29, 23, .55); border: 1px solid rgba(255, 125, 112, .36); border-radius: 11px; padding: 8px 11px; font-size: 11.5px; line-height: 1.7; margin-bottom: 10px; animation: shake .34s; }
  @keyframes shake { 25% { transform: translateX(4px); } 50% { transform: translateX(-4px); } 75% { transform: translateX(3px); } }
  :global(.menu-backdrop) { font-family: 'Vazirmatn', system-ui, sans-serif; color: #eef6ff; }

  @media (max-width: 760px) {
    .menu-backdrop { padding: 10px; align-items: end; }
    .menu-shell { grid-template-columns: 1fr; max-height: calc(100vh - 20px); border-radius: 24px; }
    .menu-showcase { padding: 18px 18px 14px; border-inline-end: none; border-bottom: 1px solid rgba(148, 190, 228, .12); }
    .showcase-topline { margin-bottom: 8px; }
    .showcase-crest { width: 58px; height: 58px; margin-bottom: 6px; }
    .menu-showcase h2 { font-size: 22px; margin-bottom: 4px; }
    .showcase-sub { font-size: 11.5px; margin-bottom: 10px; }
    .pulse-stats { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 5px; margin-bottom: 10px; }
    .pulse-card { padding: 7px 7px; border-radius: 10px; }
    .pulse-card small { font-size: 8.5px; }
    .pulse-card b { font-size: 14px; }
    .showcase-features { display: none; }
    .showcase-brief { padding: 7px 9px; font-size: 9.8px; min-height: 30px; margin-bottom: 0; }
    .menu-form-panel { padding: 16px 16px 18px; }
    .form-head p { margin-bottom: 10px; }
    .form-foot { margin-top: 10px; padding-top: 8px; }
    .menu-showcase .showcase-radar { width: 150px; height: 150px; inset-inline-end: -50px; bottom: -50px; }
  }
  @media (max-width: 380px) {
    .pulse-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @media (prefers-reduced-motion: reduce) {
    .menu-shell, .showcase-crest, .lb-orb, .lb-scan, .showcase-radar span, .lb-map, .lb-compass i, .brief-text, .pulse-bar i::after { animation: none !important; }
  }
</style>
