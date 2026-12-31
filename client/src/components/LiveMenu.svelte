<script lang="ts">
  import { fly, fade } from 'svelte/transition';
  import { fmtNum, countryName, t } from '../lib/i18n';
  import type { Lang, WorldData, PlayerView, User } from '../lib/types';

  export let lang: Lang;
  export let user: User | null = null;
  export let view: PlayerView | null = null;
  export let world: WorldData | null = null;
  export let myCountry: any = null;
  export let myCountryPub: any = null;
  export let soundOn = false;
  export let colorBlind = false;
  export let reduceMotionUI = false;
  export let canInstall = false;
  export let updateReady = false;
  export let onClose: () => void;
  export let onAuth: (mode: 'login' | 'register') => void;
  export let onLogout: () => void;
  export let onOpen: (panel: string) => void;
  export let onToggleLang: () => void;
  export let onToggleSound: () => void;
  export let onToggleColorBlind: () => void;
  export let onToggleReducedMotion: () => void;
  export let onInstall: () => void;
  export let onShare: () => void;
  export let onAbout: () => void;
  export let onApplyUpdate: () => void;

  function tr(k: string): string {
    const d: Record<string, Record<string, string>> = {
      fa: {
        title: 'مرکز فرمان', sub: 'همه‌چیز در یک نگاه؛ جهان هر لحظه عوض می‌شود.', close: 'بستن',
        login: 'ورود', register: 'ثبت‌نام', logout: 'خروج', guest: 'مهمان', online: 'آنلاین',
        country: 'کشور من', noCountry: 'هنوز کشور انتخاب نکرده‌ای', rank: 'رتبه', score: 'امتیاز',
        diplomacy: 'سیاست و دیپلماسی', plans: 'طرح‌های نبرد', tech: 'فناوری و بازار', chat: 'چت جهان',
        profile: 'پروفایل و مدال', replay: 'ری‌پلی جهان', layers: 'لایه‌های نقشه', search: 'جست‌وجوی کشور و شهر',
        about: 'درباره و تنظیمات', sound: 'صدا', cb: 'رنگ‌کوری', rm: 'کاهش انیمیشن', lang: 'زبان', install: 'نصب برنامه',
        share: 'ذخیره نقشه', update: 'نسخه تازه', events: 'خبرهای زنده', tick: 'روز', provinces: 'استان',
        players: 'بازیکن', countries: 'کشور', money: 'پول', oil: 'نفت', food: 'غذا', manpower: 'نیرو',
        worldPulse: 'نبض جهان', viewMap: 'بازگشت به نقشه', needAccount: 'برای مدیریت کشور وارد شو یا مهمان شو.',
        quick: 'دسترسی سریع', settings: 'تنظیمات', closed: 'بسته', open: 'باز', badge: 'زنده',
        lockAuth: 'اول وارد شو', lockPick: 'اول کشور انتخاب کن', prerequisites: 'پیش‌نیازها',
        hubHint: 'کارت‌های قفل‌شده دلیل قفل را نشان می‌دهند؛ با یک لمس راه باز می‌شود.',
      },
      en: {
        title: 'Command Hub', sub: 'Everything in one place; the world changes every moment.', close: 'Close',
        login: 'Sign in', register: 'Register', logout: 'Log out', guest: 'Guest', online: 'online',
        country: 'My country', noCountry: 'No country picked yet', rank: 'Rank', score: 'Score',
        diplomacy: 'Diplomacy', plans: 'Battle plans', tech: 'Tech & market', chat: 'World chat',
        profile: 'Profile & medals', replay: 'World replay', layers: 'Map layers', search: 'Search countries & cities',
        about: 'About & settings', sound: 'Sound', cb: 'Color-blind', rm: 'Reduce motion', lang: 'Language', install: 'Install app',
        share: 'Save map', update: 'New version', events: 'Live news', tick: 'Day', provinces: 'Provinces',
        players: 'players', countries: 'countries', money: 'Money', oil: 'Oil', food: 'Food', manpower: 'Manpower',
        worldPulse: 'World pulse', viewMap: 'Back to map', needAccount: 'Sign in or enter as guest to manage a country.',
        quick: 'Quick access', settings: 'Settings', closed: 'Off', open: 'On', badge: 'LIVE',
        lockAuth: 'Sign in first', lockPick: 'Pick a country first', prerequisites: 'Prerequisites',
        hubHint: 'Locked cards show why; one tap opens the unlock step.',
      },
    };
    return d[lang][k] ?? d.fa[k] ?? k;
  }
  function iconSvg(name: string): string {
    const p: Record<string, string> = {
      flag: '<path d="M6 21V4M6 5h11l-2 4 2 4H6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
      handshake: '<path d="M3 12l4-4 4 3 3-3 4 4 3-2v6l-4 3-4-2-4 2-4-3v-5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
      plan: '<path d="M4 18c5-1 6-9 11-10 2-.4 4 0 5 1M17 6l3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="4.5" cy="18" r="1.8" fill="currentColor"/>',
      tech: '<path d="M8 3h4M9 3v4l-4 7a2 2 0 001.8 3h6.4A2 2 0 0015 14l-4-7V3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
      chat: '<path d="M3.5 5h13v9H8l-4.5 3v-3z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M7 8h6M7 10.5h4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
      profile: '<circle cx="10" cy="7" r="3.2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M4 17c.6-3.4 3-5 6-5s5.4 1.6 6 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
      replay: '<path d="M4 10a6 6 0 106-6H6M6 2L4 4l2 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 7.5l4 2.5-4 2.5z" fill="currentColor"/>',
      layers: '<path d="M10 3l7 4-7 4-7-4 7-4zM3 10l7 4 7-4M3 13l7 4 7-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>',
      search: '<circle cx="8.6" cy="8.6" r="5.6" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12.8 12.8l4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
      about: '<circle cx="10" cy="10" r="7.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 9v5M10 6.2v.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
      sound: '<path d="M4 8h3l4-3v10l-4-3H4z" fill="currentColor"/><path d="M14 7c1.3 1.6 1.3 4.4 0 6M16.2 5c2.4 2.8 2.4 7.2 0 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
      eye: '<path d="M2.5 10s2.8-4.5 7.5-4.5S17.5 10 17.5 10s-2.8 4.5-7.5 4.5S2.5 10 2.5 10z" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="10" cy="10" r="2.1" fill="currentColor"/>',
      motion: '<path d="M3 12h3l2-6 4 12 2-6h3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
      install: '<path d="M10 3v9M6.5 8.5L10 12l3.5-3.5M4 16h12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
      share: '<path d="M10 13V3M6.5 6.5L10 3l3.5 3.5M4 11v5h12v-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
      close: '<path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
      lock: '<rect x="5" y="9" width="10" height="8" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M7 9V6.8a3 3 0 016 0V9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
      globe: '<circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3 10h14M10 3c2.5 2 3.7 4.4 3.7 7s-1.2 5-3.7 7c-2.5-2-3.7-4.4-3.7-7S7.5 5 10 3z" fill="none" stroke="currentColor" stroke-width="1.2"/>',
    };
    return `<svg viewBox="0 0 20 20" aria-hidden="true">${p[name] || p.globe}</svg>`;
  }
  const panelsNeedingCountry: Record<string, boolean> = { diplomacy: true, plans: true, tech: true, chat: true, profile: true };
  function lockReason(panel: string): string {
    if (!panelsNeedingCountry[panel]) return '';
    if (!user) return tr('lockAuth');
    if (!view || view.your_country === null || view.your_country === undefined) return tr('lockPick');
    return '';
  }
  function isLocked(panel: string): boolean { return !!lockReason(panel); }
  const me = () => view?.your_country ?? null;
  const label = (c: any) => c ? countryName(c, lang) : '';
  const myRank = () => { const r = view?.ranking?.findIndex((x) => x.cid === me()); return r !== undefined && r >= 0 ? r + 1 : 0; };
  const latestEvents = () => (view?.events || []).slice(-3).reverse();
  const eventTxt = (e: any) => lang === 'fa' ? e.text_fa : e.text_en;
  function open(panel: string) { onClose(); onOpen(panel); }
</script>

<div class="hub-backdrop" role="presentation" on:click|self={onClose} transition:fade={{ duration: 150 }}>
  <aside class="hub-panel" role="dialog" aria-modal="true" aria-label={tr('title')} transition:fly={{ x: lang === 'fa' ? -40 : 40, duration: 300, opacity: 0.2 }}>
    <div class="hub-glow" aria-hidden="true"></div>
    <svg class="hub-map" viewBox="0 0 420 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <path id="hmA" d="M-20 210 C90 140 170 270 270 190 S390 100 450 180" />
        <path id="hmB" d="M-20 540 C100 620 190 480 290 550 S410 640 450 580" />
        <path id="hmC" d="M-10 760 C120 700 220 820 330 740 S430 760 450 790" />
      </defs>
      <g fill="none" stroke="rgba(120,186,236,.10)" stroke-width="1">
        <use href="#hmA" /><use href="#hmB" /><use href="#hmC" />
      </g>
      <path id="hmFront" d="M-10 610 C80 560 160 680 250 600 S380 520 440 590" fill="none" stroke="rgba(243,197,111,.28)" stroke-width="1.4" stroke-dasharray="6 8">
        <animate attributeName="stroke-dashoffset" from="0" to="-112" dur="6s" repeatCount="indefinite" />
      </path>
      <circle r="2.4" fill="rgba(255,222,150,.75)"><animateMotion dur="11s" repeatCount="indefinite"><mpath href="#hmA" /></animateMotion></circle>
      <circle r="2" fill="rgba(120,220,200,.7)"><animateMotion dur="14s" begin="-5s" repeatCount="indefinite"><mpath href="#hmB" /></animateMotion></circle>
      <circle r="2.2" fill="rgba(130,195,255,.7)"><animateMotion dur="16s" begin="-9s" repeatCount="indefinite"><mpath href="#hmC" /></animateMotion></circle>
    </svg>
    <header class="hub-head">
      <div class="hub-brand">
        <div class="hub-crest">{@html '<svg viewBox="0 0 48 48"><defs><linearGradient id="hg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ffe9b8"/><stop offset=".55" stop-color="#e7ae52"/><stop offset="1" stop-color="#9a601d"/></linearGradient></defs><path d="M24 3l17 6v14c0 12-7.2 20-17 23.5C14.2 43 7 35 7 23V9l17-6z" fill="url(#hg)"/><path d="M24 9l11 4v10c0 8.4-4.7 14.3-11 17C17.7 37.3 13 31.4 13 23V13l11-4z" fill="#08121d" opacity=".8"/><path d="M16 31l8-14 8 14h-4.2L24 24l-3.8 7z" fill="#ffd98d"/></svg>'}</div>
        <div><b>{tr('title')}</b><small><span class="live-dot"></span>{tr('badge')} · {tr('tick')} {fmtNum(view?.tick || 0, lang)}</small></div>
      </div>
      <button class="hub-close" on:click={onClose} aria-label={tr('close')}>{@html iconSvg('close')}</button>
    </header>

    <div class="hub-scroll">
      {#if myCountry && myCountryPub}
        <section class="country-card">
          <div class="cc-top">
            <div class="cc-flag">{label(myCountry).slice(0, 2)}</div>
            <div class="cc-name"><small>{tr('country')}</small><b>{label(myCountry)}</b><span>{tr('rank')} {fmtNum(myRank(), lang)} · {tr('score')} {fmtNum(myCountryPub.score, lang)}</span></div>
            <div class="cc-pulse" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
          </div>
          {#if view?.resources}
            <div class="cc-res">
              <span><small>{tr('money')}</small><b>{fmtNum(view.resources.money, lang)}</b></span>
              <span><small>{tr('oil')}</small><b>{fmtNum(view.resources.oil, lang)}</b></span>
              <span><small>{tr('food')}</small><b>{fmtNum(view.resources.food, lang)}</b></span>
              <span><small>{tr('manpower')}</small><b>{fmtNum(view.resources.manpower, lang)}</b></span>
            </div>
          {/if}
        </section>
      {:else if user}
        <section class="country-card empty-country">
          <b>{user.username}</b><small>{tr('noCountry')}</small>
        </section>
      {:else}
        <section class="auth-cta">
          <p>{tr('needAccount')}</p>
          <div class="cta-row">
            <button class="hub-primary" on:click={() => { onClose(); onAuth('login'); }}>{tr('login')}</button>
            <button class="hub-ghost" on:click={() => { onClose(); onAuth('register'); }}>{tr('register')}</button>
          </div>
        </section>
      {/if}

      {#if latestEvents().length}
        <section class="pulse-feed" aria-label={tr('events')}>
          <div class="pf-title"><span class="live-dot"></span>{tr('events')}</div>
          {#each latestEvents() as ev}
            <div class="pf-row"><span class="pf-dot sev-{ev.severity}"></span><span>{eventTxt(ev)}</span></div>
          {/each}
        </section>
      {/if}

      <section class="hub-section">
        <h3>{tr('quick')}</h3>
        <p class="hub-hint">{tr('hubHint')}</p>
        <div class="quick-grid">
          <button class="q-card" class:locked={isLocked('diplomacy')} on:click={() => open('diplomacy')} data-testid="q-diplomacy">
            <span class="q-ico">{@html iconSvg(isLocked('diplomacy') ? 'lock' : 'handshake')}</span>
            <b>{tr('diplomacy')}</b>
            <small>{lockReason('diplomacy') || fmtNum(view?.wars.length || 0, lang)}</small>
          </button>
          <button class="q-card" class:locked={isLocked('plans')} on:click={() => open('plans')} data-testid="q-plans">
            <span class="q-ico">{@html iconSvg(isLocked('plans') ? 'lock' : 'plan')}</span>
            <b>{tr('plans')}</b>
            <small>{lockReason('plans') || fmtNum(view?.plans?.length || 0, lang)}</small>
          </button>
          <button class="q-card" class:locked={isLocked('tech')} on:click={() => open('tech')} data-testid="q-tech">
            <span class="q-ico">{@html iconSvg(isLocked('tech') ? 'lock' : 'tech')}</span>
            <b>{tr('tech')}</b>
            <small>{lockReason('tech') || 'LV ' + fmtNum(myCountryPub?.tech_industry || 0, lang)}</small>
          </button>
          <button class="q-card" class:locked={isLocked('chat')} on:click={() => open('chat')} data-testid="q-chat">
            <span class="q-ico">{@html iconSvg(isLocked('chat') ? 'lock' : 'chat')}</span>
            <b>{tr('chat')}</b>
            <small>{lockReason('chat') || fmtNum(view?.chat?.length || 0, lang)}</small>
          </button>
          <button class="q-card" class:locked={isLocked('profile')} on:click={() => open('profile')} data-testid="q-profile">
            <span class="q-ico">{@html iconSvg(isLocked('profile') ? 'lock' : 'profile')}</span>
            <b>{tr('profile')}</b>
            <small>{lockReason('profile') || '★ ' + fmtNum(myCountryPub?.medals?.length || 0, lang)}</small>
          </button>
          <button class="q-card" on:click={() => open('replay')} data-testid="q-replay">
            <span class="q-ico">{@html iconSvg('replay')}</span>
            <b>{tr('replay')}</b>
            <small>{tr('badge')}</small>
          </button>
          <button class="q-card" on:click={() => open('layers')} data-testid="q-layers">
            <span class="q-ico">{@html iconSvg('layers')}</span>
            <b>{tr('layers')}</b>
            <small>9</small>
          </button>
          <button class="q-card" on:click={() => open('search')} data-testid="q-search">
            <span class="q-ico">{@html iconSvg('search')}</span>
            <b>{tr('search')}</b>
            <small>{fmtNum(world?.meta.provinces.length || 0, lang)}</small>
          </button>
          <button class="q-card" on:click={() => { onClose(); onShare(); }} data-testid="q-share">
            <span class="q-ico">{@html iconSvg('share')}</span>
            <b>{tr('share')}</b>
            <small>PNG</small>
          </button>
          <button class="q-card" on:click={() => { onClose(); onAbout(); }} data-testid="q-about">
            <span class="q-ico">{@html iconSvg('about')}</span>
            <b>{tr('about')}</b>
            <small>v2</small>
          </button>
        </div>
      </section>

      <section class="hub-section">
        <h3>{tr('worldPulse')}</h3>
        <div class="pulse-grid">
          <div><small>{tr('players')}</small><b>{fmtNum(view?.countries?.filter((c) => !c.is_ai && c.username).length || 0, lang)}</b></div>
          <div><small>{tr('countries')}</small><b>{fmtNum(world?.meta.countries.length || 0, lang)}</b></div>
          <div><small>{tr('provinces')}</small><b>{fmtNum(world?.meta.provinces.length || 0, lang)}</b></div>
          <div><small>{tr('tick')}</small><b>{fmtNum(view?.tick || 0, lang)}</b></div>
        </div>
        <div class="wave" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span></div>
      </section>

      <section class="hub-section">
        <h3>{tr('settings')}</h3>
        <div class="toggle-list">
          <button class="t-row" class:on={soundOn} on:click={onToggleSound}><span class="t-ico">{@html iconSvg('sound')}</span><span class="grow">{tr('sound')}</span><span class="t-switch"><i></i></span></button>
          <button class="t-row" class:on={colorBlind} on:click={onToggleColorBlind}><span class="t-ico">{@html iconSvg('eye')}</span><span class="grow">{tr('cb')}</span><span class="t-switch"><i></i></span></button>
          <button class="t-row" class:on={reduceMotionUI} on:click={onToggleReducedMotion}><span class="t-ico">{@html iconSvg('motion')}</span><span class="grow">{tr('rm')}</span><span class="t-switch"><i></i></span></button>
          <button class="t-row" on:click={onToggleLang}><span class="t-ico">{@html iconSvg('globe')}</span><span class="grow">{tr('lang')}</span><span class="t-val">{lang === 'fa' ? 'EN' : 'فا'}</span></button>
          {#if canInstall}<button class="t-row" on:click={() => { onClose(); onInstall(); }}><span class="t-ico">{@html iconSvg('install')}</span><span class="grow">{tr('install')}</span><span class="t-val">PWA</span></button>{/if}
          {#if updateReady}<button class="t-row highlight" on:click={() => { onClose(); onApplyUpdate(); }}><span class="t-ico">{@html iconSvg('replay')}</span><span class="grow">{tr('update')}</span><span class="t-val">NEW</span></button>{/if}
        </div>
      </section>

      {#if user}
        <button class="hub-logout" on:click={() => { onClose(); onLogout(); }}>{tr('logout')}</button>
      {/if}
      <button class="hub-back" on:click={onClose}>{tr('viewMap')}</button>
    </div>
  </aside>
</div>

<style>
  .hub-backdrop { position: fixed; inset: 0; z-index: 65; background: rgba(2, 7, 13, .55); backdrop-filter: blur(5px); display: flex; justify-content: flex-start; }
  .hub-panel { position: relative; width: min(400px, 92vw); height: 100%; overflow: hidden; display: flex; flex-direction: column; background: linear-gradient(165deg, rgba(17, 34, 53, .97), rgba(6, 14, 24, .98)); border-inline: 1px solid rgba(176, 214, 250, .22); box-shadow: 0 30px 90px rgba(0, 0, 0, .62); color: #eef6ff; font-family: 'Vazirmatn', system-ui, sans-serif; }
  .hub-glow { position: absolute; width: 260px; height: 260px; border-radius: 50%; background: radial-gradient(circle, rgba(243, 197, 111, .18), transparent 68%); top: -120px; inset-inline-end: -80px; pointer-events: none; animation: drift 14s ease-in-out infinite alternate; }
  .hub-map { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; opacity: .8; }
  .hub-hint { margin: -3px 0 7px; font-size: 9.5px; color: #7f98ae; line-height: 1.6; }
  @keyframes drift { from { transform: translate3d(0, 0, 0); } to { transform: translate3d(-18px, 16px, 0); } }
  .hub-head { position: relative; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 16px 16px 12px; border-bottom: 1px solid rgba(148, 190, 228, .12); }
  .hub-brand { display: flex; align-items: center; gap: 10px; }
  .hub-crest { width: 40px; height: 40px; filter: drop-shadow(0 8px 18px rgba(230, 170, 70, .26)); animation: float 5s ease-in-out infinite; }
  .hub-crest :global(svg) { width: 100%; height: 100%; display: block; }
  @keyframes float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
  .hub-brand b { display: block; font-size: 15px; }
  .hub-brand small { display: flex; align-items: center; gap: 5px; font-size: 10px; color: #8fa8c0; }
  .live-dot { width: 6px; height: 6px; border-radius: 50%; background: #70dda6; box-shadow: 0 0 8px #70dda6; display: inline-block; animation: pulse 2s infinite; }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
  .hub-close { width: 34px; height: 34px; padding: 0; display: grid; place-items: center; border-radius: 11px; background: rgba(255, 255, 255, .045); border-color: rgba(148, 190, 228, .14); color: #a9bfd4; }
  .hub-close :global(svg) { width: 16px; height: 16px; }
  .hub-scroll { position: relative; z-index: 1; flex: 1; overflow-y: auto; padding: 14px 14px 24px; display: flex; flex-direction: column; gap: 14px; }
  .hub-scroll > * { flex-shrink: 0; }
  .country-card { position: relative; overflow: hidden; padding: 13px; border-radius: 16px; background: linear-gradient(155deg, rgba(36, 62, 88, .62), rgba(9, 21, 34, .68)); border: 1px solid rgba(148, 190, 228, .16); }
  .cc-top { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
  .cc-flag { width: 46px; height: 46px; border-radius: 13px; display: grid; place-items: center; background: linear-gradient(145deg, rgba(243, 197, 111, .28), rgba(103, 215, 192, .12)); border: 1px solid rgba(243, 197, 111, .34); color: #ffe4ae; font-weight: 800; font-size: 15px; flex: 0 0 auto; }
  .cc-name { flex: 1; min-width: 0; }
  .cc-name small { display: block; font-size: 9.5px; color: #8fa8c0; }
  .cc-name b { display: block; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cc-name span { font-size: 10px; color: #8fa8c0; }
  .cc-pulse { display: flex; align-items: flex-end; gap: 2px; height: 26px; }
  .cc-pulse i { width: 3px; border-radius: 3px; background: linear-gradient(180deg, #ffe2a2, #d99a3e); animation: bar 1.6s ease-in-out infinite; }
  .cc-pulse i:nth-child(1) { height: 40%; animation-delay: 0s; } .cc-pulse i:nth-child(2) { height: 75%; animation-delay: .18s; } .cc-pulse i:nth-child(3) { height: 55%; animation-delay: .36s; } .cc-pulse i:nth-child(4) { height: 90%; animation-delay: .54s; } .cc-pulse i:nth-child(5) { height: 60%; animation-delay: .72s; }
  @keyframes bar { 0%, 100% { transform: scaleY(.45); opacity: .5; } 50% { transform: scaleY(1); opacity: 1; } }
  .cc-res { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 5px; }
  .cc-res span { padding: 6px 6px; border-radius: 9px; background: rgba(4, 12, 21, .42); border: 1px solid rgba(148, 190, 228, .08); }
  .cc-res small { display: block; font-size: 8.5px; color: #8fa8c0; }
  .cc-res b { font-size: 11.5px; font-variant-numeric: tabular-nums; }
  .empty-country { text-align: center; }
  .empty-country b { display: block; font-size: 14px; }
  .auth-cta { padding: 13px; border-radius: 15px; background: rgba(255, 255, 255, .032); border: 1px solid rgba(148, 190, 228, .14); }
  .auth-cta p { margin: 0 0 10px; font-size: 11.5px; color: #9db3c8; line-height: 1.8; }
  .cta-row { display: flex; gap: 7px; }
  .hub-primary { flex: 1; padding: 9px 12px; border-radius: 11px; border: 1px solid #f7dda4; background: linear-gradient(140deg, #ffe2a3, #e6a84e 55%, #b87827); color: #1b1204; font-weight: 800; font-size: 12px; }
  .hub-ghost { flex: 1; padding: 9px 12px; border-radius: 11px; background: rgba(255, 255, 255, .04); font-size: 12px; }
  .pulse-feed { padding: 10px 12px; border-radius: 14px; background: rgba(6, 15, 25, .55); border: 1px solid rgba(148, 190, 228, .10); }
  .pf-title { display: flex; align-items: center; gap: 6px; font-size: 10px; color: #f3c56f; font-weight: 700; margin-bottom: 6px; }
  .pf-row { display: flex; align-items: flex-start; gap: 6px; font-size: 10.8px; color: #d5e4f2; padding: 3px 0; line-height: 1.65; }
  .pf-dot { width: 5px; height: 5px; margin-top: 6px; border-radius: 50%; background: #73b8ff; flex: 0 0 auto; }
  .pf-dot.sev-2, .pf-dot.sev-3 { background: #ffb454; } .pf-dot.sev-4, .pf-dot.sev-5 { background: #ff7d70; }
  .hub-section h3 { margin: 0 0 8px; font-size: 10.5px; color: #f3c56f; font-weight: 700; letter-spacing: .02em; }
  .quick-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; }
  .q-card { position: relative; overflow: hidden; display: flex; flex-direction: column; align-items: flex-start; gap: 3px; padding: 10px 10px; border-radius: 13px; background: linear-gradient(150deg, rgba(26, 46, 68, .62), rgba(9, 20, 33, .62)); border: 1px solid rgba(148, 190, 228, .11); text-align: start; min-height: 74px; transition: transform .18s cubic-bezier(.2, .8, .2, 1), border-color .18s, background .18s, box-shadow .18s; will-change: transform; }
  .q-card::after { content: ''; position: absolute; inset: 0; background: linear-gradient(115deg, transparent 28%, rgba(255, 255, 255, .09) 48%, transparent 66%); transform: translateX(-130%); transition: transform .65s ease; pointer-events: none; }
  .q-card:hover { transform: translateY(-3px); border-color: rgba(243, 197, 111, .36); background: linear-gradient(150deg, rgba(34, 58, 82, .72), rgba(12, 25, 40, .72)); box-shadow: 0 10px 22px rgba(0, 0, 0, .24); }
  .q-card:hover::after { transform: translateX(130%); }
  .q-card:active { transform: translateY(0) scale(.965); box-shadow: 0 2px 8px rgba(0, 0, 0, .28) inset; }
  .q-card.locked { opacity: .58; border-style: dashed; }
  .q-card.locked .q-ico { background: rgba(148, 190, 228, .07); color: #93abc0; }
  .q-card.locked small { color: #e9c685; }
  .q-ico { width: 26px; height: 26px; border-radius: 8px; display: grid; place-items: center; background: rgba(115, 184, 255, .12); border: 1px solid rgba(148, 200, 245, .16); color: #c4e4ff; margin-bottom: 2px; }
  .q-ico :global(svg) { width: 15px; height: 15px; }
  .q-card b { font-size: 11.5px; font-weight: 650; line-height: 1.5; }
  .q-card small { font-size: 9.5px; color: #8fa8c0; }
  .pulse-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-bottom: 8px; }
  .pulse-grid > div { padding: 7px 6px; border-radius: 10px; background: rgba(4, 12, 21, .4); border: 1px solid rgba(148, 190, 228, .08); text-align: center; }
  .pulse-grid small { display: block; font-size: 8.5px; color: #8fa8c0; }
  .pulse-grid b { font-size: 13px; font-variant-numeric: tabular-nums; }
  .wave { display: flex; align-items: center; gap: 3px; height: 22px; padding: 0 2px; opacity: .75; }
  .wave span { flex: 1; height: 5px; border-radius: 3px; background: linear-gradient(90deg, rgba(103, 215, 192, .24), rgba(243, 197, 111, .55), rgba(115, 184, 255, .24)); animation: wave 2.6s ease-in-out infinite; }
  .wave span:nth-child(2n) { animation-delay: .35s; } .wave span:nth-child(3n) { animation-delay: .7s; }
  @keyframes wave { 0%, 100% { transform: scaleY(.5); } 50% { transform: scaleY(1.7); } }
  .toggle-list { display: flex; flex-direction: column; gap: 5px; }
  .t-row { display: flex; align-items: center; gap: 9px; padding: 8px 10px; border-radius: 11px; background: rgba(255, 255, 255, .03); border: 1px solid rgba(148, 190, 228, .09); text-align: start; font-size: 11.5px; }
  .t-row:hover { transform: none; box-shadow: none; border-color: rgba(148, 190, 228, .22); }
  .t-ico { width: 18px; height: 18px; display: grid; place-items: center; color: #9ec4e6; }
  .t-ico :global(svg) { width: 100%; height: 100%; }
  .t-switch { width: 34px; height: 19px; border-radius: 20px; background: rgba(255, 255, 255, .09); position: relative; transition: background .2s; flex: 0 0 auto; }
  .t-switch i { position: absolute; top: 2.5px; inset-inline-start: 3px; width: 14px; height: 14px; border-radius: 50%; background: #9db3c8; transition: transform .24s cubic-bezier(.2, .85, .25, 1), background .2s; }
  .t-row.on .t-switch { background: rgba(243, 197, 111, .45); }
  .t-row.on .t-switch i { background: #fff0c8; transform: translateX(14px); }
  [dir='rtl'] .t-row.on .t-switch i { transform: translateX(-14px); }
  .t-val { font-size: 10px; color: #f3c56f; font-weight: 700; }
  .t-row.highlight { border-color: rgba(243, 197, 111, .34); }
  .hub-logout { margin-top: 2px; padding: 9px; border-radius: 11px; border-color: rgba(255, 125, 112, .3); background: rgba(82, 26, 22, .38); color: #ffd1ca; font-size: 11.5px; }
  .hub-back { padding: 10px; border-radius: 12px; background: linear-gradient(140deg, rgba(243, 197, 111, .16), rgba(115, 184, 255, .08)); border-color: rgba(243, 197, 111, .28); color: #ffe6b6; font-weight: 700; font-size: 12px; }
  @media (max-width: 520px) {
    .hub-panel { width: 100%; border-inline: none; }
  }
  @media (prefers-reduced-motion: reduce) {
    .hub-crest, .hub-glow, .cc-pulse i, .wave span, .hub-map * { animation: none !important; }
  }
</style>
