<script lang="ts">
  import { fly, fade } from 'svelte/transition';
  import { fmtNum, countryName, t, cleanDisplayName } from '../lib/i18n';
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
  export let onApplyUpdate: () => void;

  let spotX = 50;
  let spotY = 30;

  function tr(k: string): string {
    const d: Record<string, Record<string, string>> = {
      fa: {
        title: 'مرکز فرمان', sub: 'همه‌چیز در یک نگاه؛ جهان هر لحظه عوض می‌شود.', close: 'بستن',
        login: 'ورود', register: 'ثبت‌نام', logout: 'خروج', online: 'آنلاین',
        country: 'کشور من', noCountry: 'هنوز کشور انتخاب نکرده‌ای', rank: 'رتبه', score: 'امتیاز',
        diplomacy: 'سیاست و دیپلماسی', plans: 'طرح‌های نبرد', tech: 'فناوری و بازار', chat: 'چت جهان',
        profile: 'پروفایل و مدال', replay: 'ری‌پلی جهان', layers: 'لایه‌های نقشه', search: 'جست‌وجوی کشور و شهر',
        about: 'درباره و تنظیمات', sound: 'صدا', cb: 'رنگ‌کوری', rm: 'کاهش انیمیشن', lang: 'زبان', install: 'نصب برنامه',
        share: 'ذخیره نقشه', update: 'نسخه تازه', events: 'خبرهای زنده', tick: 'روز', provinces: 'استان',
        players: 'بازیکن', countries: 'کشور', money: 'پول', oil: 'نفت', food: 'غذا', manpower: 'نیرو',
        worldPulse: 'نبض جهان', viewMap: 'بازگشت به نقشه', needAccount: 'برای مدیریت کشور اول وارد حساب خودت شو.',
        quick: 'اتاق فرمان', settings: 'تنظیمات', badge: 'زنده',
        lockAuth: 'اول وارد شو', lockPick: 'اول کشور انتخاب کن', prerequisites: 'پیش‌نیازها',
        hubHint: 'کارت‌های قفل‌شده دلیل قفل را نشان می‌دهند؛ با یک لمس راه باز می‌شود.',
        d_needsAuth: 'نیاز به ورود', d_needsPick: 'نیاز به کشور', d_open: 'آماده', d_live: 'زنده',
        pulse_hint: 'خط مقدم، بازار و بازیکنان در حال تغییرند',
      },
      en: {
        title: 'Command Hub', sub: 'Everything in one place; the world changes every moment.', close: 'Close',
        login: 'Sign in', register: 'Register', logout: 'Log out', online: 'online',
        country: 'My country', noCountry: 'No country picked yet', rank: 'Rank', score: 'Score',
        diplomacy: 'Diplomacy', plans: 'Battle plans', tech: 'Tech & market', chat: 'World chat',
        profile: 'Profile & medals', replay: 'World replay', layers: 'Map layers', search: 'Search countries & cities',
        about: 'About & settings', sound: 'Sound', cb: 'Color-blind', rm: 'Reduce motion', lang: 'Language', install: 'Install app',
        share: 'Save map', update: 'New version', events: 'Live news', tick: 'Day', provinces: 'Provinces',
        players: 'players', countries: 'countries', money: 'Money', oil: 'Oil', food: 'Food', manpower: 'Manpower',
        worldPulse: 'World pulse', viewMap: 'Back to map', needAccount: 'Sign in to your account first to manage a country.',
        quick: 'War room', settings: 'Settings', badge: 'LIVE',
        lockAuth: 'Sign in first', lockPick: 'Pick a country first', prerequisites: 'Prerequisites',
        hubHint: 'Locked cards show why; one tap opens the unlock step.',
        d_needsAuth: 'Sign-in needed', d_needsPick: 'Country needed', d_open: 'Ready', d_live: 'Live',
        pulse_hint: 'Frontlines, markets and players are moving',
      },
    };
    return d[lang][k] ?? d.fa[k] ?? k;
  }
  function iconSvg(name: string): string {
    const p: Record<string, string> = {
      flag: '<path d="M6 21V4M6 5h11l-2 4 2 4H6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M6 20h5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
      handshake: '<path d="M2.8 11.6l4.2-4.1 4 3.1 3-3 4.2 4 3-2v6.2l-4.2 3-3.8-2-4 2-4.2-3v-4.8z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 8.4l3 2.5M12.6 10.8l2.2 1.7" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" opacity=".7"/>',
      plan: '<path d="M3.4 17.4c5-1 6-8.8 11-9.8 2.1-.4 4 0 5 1M16.8 5.4l3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 19.5h12" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity=".45"/><circle cx="4.2" cy="17.4" r="2" fill="currentColor"/>',
      tech: '<path d="M7.8 2.8h4.4M8.6 2.8v4.1l-4 7.2a2.2 2.2 0 001.9 3.2h6.8a2.2 2.2 0 001.9-3.2l-4-7.2V2.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.4 12.8h5.2M8.5 15h3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
      chat: '<path d="M3.3 4.8h13.4v9.4H8.1l-4.8 3.2v-3.2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M6.6 7.8h6.8M6.6 10.4h4.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="14.6" cy="14.4" r="2.2" fill="currentColor" opacity=".22"/>',
      profile: '<circle cx="10" cy="6.7" r="3.3" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M3.7 17.3c.7-3.5 3.1-5.1 6.3-5.1s5.6 1.6 6.3 5.1" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M15.4 4.4l.8 1.6 1.8.2-1.3 1.2.4 1.8-1.7-.9-1.7.9.4-1.8-1.3-1.2 1.8-.2.8-1.6z" fill="currentColor" opacity=".55"/>',
      replay: '<path d="M4 10a6 6 0 106-6H6M6 2L4 4l2 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 7.5l4 2.5-4 2.5z" fill="currentColor"/>',
      layers: '<path d="M10 2.8l7 3.8-7 3.8-7-3.8 7-3.8zM3 9.8l7 3.8 7-3.8M3 12.8l7 3.8 7-3.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>',
      search: '<circle cx="8.6" cy="8.6" r="5.6" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12.8 12.8l4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M6.4 8.6h4.4M8.6 6.4v4.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity=".5"/>',
      about: '<circle cx="10" cy="10" r="7.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 9v5M10 6.2v.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
      sound: '<path d="M4 8h3l4-3v10l-4-3H4z" fill="currentColor"/><path d="M14 7c1.3 1.6 1.3 4.4 0 6M16.2 5c2.4 2.8 2.4 7.2 0 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
      eye: '<path d="M2.5 10s2.8-4.5 7.5-4.5S17.5 10 17.5 10s-2.8 4.5-7.5 4.5S2.5 10 2.5 10z" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="10" cy="10" r="2.1" fill="currentColor"/><path d="M4.2 10h11.6" stroke="currentColor" stroke-width="1" opacity=".35"/>',
      motion: '<path d="M3 12h3l2-6 4 12 2-6h3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="16.6" cy="12" r="1.4" fill="currentColor"/>',
      install: '<path d="M10 3v9M6.5 8.5L10 12l3.5-3.5M4 16h12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
      share: '<path d="M10 13V3M6.5 6.5L10 3l3.5 3.5M4 11v5h12v-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
      close: '<path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
      lock: '<rect x="5" y="9" width="10" height="8" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M7 9V6.8a3 3 0 016 0V9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="10" cy="13" r="1.1" fill="currentColor"/>',
      globe: '<circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3 10h14M10 3c2.5 2 3.7 4.4 3.7 7s-1.2 5-3.7 7c-2.5-2-3.7-4.4-3.7-7S7.5 5 10 3z" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M4.2 6.6c3.6 1.1 8 1.1 11.6 0M4.2 13.4c3.6-1.1 8-1.1 11.6 0" fill="none" stroke="currentColor" stroke-width="1" opacity=".55"/>',
      arrow: '<path d="M4 10h12M11 5l5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
      pulse: '<path d="M2 10h3l2-5 3 10 2-5h6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
      crown: '<path d="M3 15l2-8 5 4 5-4 2 8H3z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M4 17h12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="5" cy="7" r="1" fill="currentColor"/><circle cx="10" cy="5.4" r="1" fill="currentColor"/><circle cx="15" cy="7" r="1" fill="currentColor"/>',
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
  const displayName = () => cleanDisplayName(user?.username, myCountry ? label(myCountry) : null, lang);
  const myRank = () => { const r = view?.ranking?.findIndex((x) => x.cid === me()); return r !== undefined && r >= 0 ? r + 1 : 0; };
  const latestEvents = () => (view?.events || []).slice(-3).reverse();
  const eventTxt = (e: any) => lang === 'fa' ? e.text_fa : e.text_en;
  function open(panel: string) { onClose(); onOpen(panel); }
  const quickCards = [
    { panel: 'diplomacy', icon: 'handshake', key: 'diplomacy', needs: true, accent: '#2f9c9a' },
    { panel: 'plans', icon: 'plan', key: 'plans', needs: true, accent: '#ee7a45' },
    { panel: 'tech', icon: 'tech', key: 'tech', needs: true, accent: '#5b6ee0' },
    { panel: 'chat', icon: 'chat', key: 'chat', needs: true, accent: '#c25a94' },
    { panel: 'profile', icon: 'profile', key: 'profile', needs: true, accent: '#d59a2f' },
    { panel: 'replay', icon: 'replay', key: 'replay', needs: false, accent: '#3389c9' },
    { panel: 'layers', icon: 'layers', key: 'layers', needs: false, accent: '#2f9e78' },
    { panel: 'search', icon: 'search', key: 'search', needs: false, accent: '#5a79c9' },
    { panel: 'about', icon: 'about', key: 'about', needs: false, accent: '#8b6bc7' },
  ];
  function cardSub(c: { panel: string; needs: boolean }): string {
    if (isLocked(c.panel)) return lockReason(c.panel);
    return c.needs ? tr('d_open') : tr('d_live');
  }
  function cardTone(c: { panel: string }): string {
    if (isLocked(c.panel)) return 'locked';
    if (c.panel === 'diplomacy' || c.panel === 'plans') return 'hot';
    return 'cool';
  }
  function trackSpot(e: PointerEvent) {
    if (e.pointerType !== 'mouse') return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    spotX = ((e.clientX - r.left) / r.width) * 100;
    spotY = ((e.clientY - r.top) / r.height) * 100;
  }
</script>

<div class="hub-backdrop" role="presentation" on:click|self={onClose} transition:fade={{ duration: 160 }}>
  <aside class="hub-panel" role="dialog" aria-modal="true" aria-label={tr('title')} transition:fly={{ x: lang === 'fa' ? -46 : 46, duration: 340, opacity: 0.15 }}
    style="--spotx:{spotX}%; --spoty:{spotY}%;" on:pointermove={trackSpot}>
    <div class="hub-glow" aria-hidden="true"></div>
    <div class="hub-sun" aria-hidden="true"></div>
    <svg class="hub-map" viewBox="0 0 420 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="hmLandA" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#3fa890"/><stop offset="1" stop-color="#176a78"/></linearGradient>
        <linearGradient id="hmLandB" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#d8ae6a"/><stop offset="1" stop-color="#8d5c34"/></linearGradient>
        <linearGradient id="hmLandC" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#6d99b8"/><stop offset="1" stop-color="#2d526d"/></linearGradient>
        <path id="hmA" d="M-20 210 C90 140 170 270 270 190 S390 100 450 180" />
        <path id="hmB" d="M-20 540 C100 620 190 480 290 550 S410 640 450 580" />
        <path id="hmC" d="M-10 760 C120 700 220 820 330 740 S430 760 450 790" />
        <linearGradient id="hmGrad" x1="0" y1="0" x2="1" y2="0"><stop stop-color="rgba(236,192,106,0)"/><stop offset=".5" stop-color="rgba(236,192,106,.62)"/><stop offset="1" stop-color="rgba(236,192,106,0)"/></linearGradient>
      </defs>
      <g class="hm-continents">
        <path d="M40 190c38-36 104-32 128-4 18 18 8 42-14 52-16 8-20 34-38 40-28 8-60-2-76-26-16-20-22-44 0-62z" fill="url(#hmLandA)" opacity=".40"/>
        <path d="M220 270c32-26 90-20 112 8 18 22 8 50-12 72-16 18-20 50-44 60-26 10-58-4-70-32-14-32-18-82 14-108z" fill="url(#hmLandC)" opacity=".38"/>
        <path d="M270 570c40-18 92-10 102 18 10 28-26 50-58 62-30 12-66 22-80 0-14-24 8-60 36-80z" fill="url(#hmLandB)" opacity=".36"/>
        <path d="M84 600c28-14 62-8 72 16 10 24-14 42-38 48-24 6-52-4-56-24-4-20 6-30 22-40z" fill="url(#hmLandB)" opacity=".36"/>
      </g>
      <g fill="none" stroke="rgba(190,225,225,.16)" stroke-width="1.1" stroke-dasharray="3 7">
        <use href="#hmA" /><use href="#hmB" /><use href="#hmC" />
      </g>
      <g fill="none" stroke="url(#hmGrad)" stroke-width="1.7">
        <use href="#hmA" /><use href="#hmB" />
      </g>
      <path id="hmFront" d="M-10 610 C80 560 160 680 250 600 S380 520 440 590" fill="none" stroke="rgba(236,192,106,.72)" stroke-width="1.8" stroke-dasharray="6 8">
        <animate attributeName="stroke-dashoffset" from="0" to="-112" dur="6s" repeatCount="indefinite" />
      </path>
      <circle r="3.2" fill="#3fc7a8" stroke="#fff" stroke-width="1.6"><animateMotion dur="11s" repeatCount="indefinite"><mpath href="#hmA" /></animateMotion></circle>
      <circle r="2.8" fill="#6d99b8" stroke="#fff" stroke-width="1.6"><animateMotion dur="14s" begin="-5s" repeatCount="indefinite"><mpath href="#hmB" /></animateMotion></circle>
      <circle r="2.8" fill="#e8b76a" stroke="#fff" stroke-width="1.6"><animateMotion dur="16s" begin="-9s" repeatCount="indefinite"><mpath href="#hmC" /></animateMotion></circle>
      <circle r="2.5" fill="#d98a6a" stroke="#fff" stroke-width="1.6"><animateMotion dur="13s" begin="-3s" repeatCount="indefinite"><mpath href="#hmFront" /></animateMotion></circle>
    </svg>
    <div class="hub-scan" aria-hidden="true"></div>
    <header class="hub-head">
      <div class="hub-brand">
        <div class="hub-crest">{@html '<svg viewBox="0 0 48 48"><defs><linearGradient id="hg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff6dc"/><stop offset=".5" stop-color="#ffb84d"/><stop offset="1" stop-color="#e4672d"/></linearGradient><linearGradient id="hb" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#8be8ff"/><stop offset="1" stop-color="#2d75e0"/></linearGradient></defs><path d="M24 3l17 6v14c0 12-7.2 20-17 23.5C14.2 43 7 35 7 23V9l17-6z" fill="url(#hg)"/><path d="M24 9l11 4v10c0 8.4-4.7 14.3-11 17C17.7 37.3 13 31.4 13 23V13l11-4z" fill="#123551"/><path d="M16 31l8-14 8 14h-4.2L24 24l-3.8 7z" fill="url(#hb)"/><path d="M24 19v11" stroke="#fff2c9" stroke-width="1.7" stroke-linecap="round"/><circle cx="38" cy="12" r="3" fill="#23b39a" stroke="#fff" stroke-width="1.5"/></svg>'}</div>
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
            <svg class="cc-wave" viewBox="0 0 320 34" preserveAspectRatio="none" aria-hidden="true">
              <path d="M0 26 C26 22 40 10 64 16 S104 28 132 18 176 6 206 14 258 28 288 16 316 12 320 18" fill="none" stroke="rgba(232,126,66,.58)" stroke-width="1.4"/>
              <path class="cc-wave-fill" d="M0 26 C26 22 40 10 64 16 S104 28 132 18 176 6 206 14 258 28 288 16 316 12 320 18" fill="none" stroke="rgba(38,178,158,.68)" stroke-width="1.3" stroke-dasharray="80 240"/>
            </svg>
          {/if}
        </section>
      {:else if user}
        <section class="country-card empty-country">
          <div class="ec-mark">{@html iconSvg('flag')}</div>
          <div><b>{displayName()}</b><small>{tr('noCountry')}</small></div>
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
        <section class="pulse-feed">
          <div class="pf-title"><span class="live-dot"></span>{tr('worldPulse')}</div>
          {#each latestEvents() as ev}
            <div class="pf-row"><span class="pf-dot sev-{ev.severity}"></span><span>{eventTxt(ev)}</span></div>
          {/each}
        </section>
      {/if}

      <section class="hub-section">
        <div class="sec-head"><h3>{tr('quick')}</h3><small>{tr('prerequisites')}</small></div>
        <p class="hub-hint">{tr('hubHint')}</p>
        <div class="quick-grid">
          {#each quickCards as c, i}
            <button class="q-card {cardTone(c)}" class:locked={isLocked(c.panel)} style="--i:{i}; --accent:{c.accent};" on:click={() => open(c.panel)} data-testid="q-{c.panel}">
              <span class="q-shine" aria-hidden="true"></span>
              <span class="q-ico">{#if isLocked(c.panel)}{@html iconSvg('lock')}{:else}{@html iconSvg(c.icon)}{/if}</span>
              <b>{tr(c.key)}</b>
              <small>{cardSub(c)}</small>
              <span class="q-arrow" aria-hidden="true">{@html iconSvg('arrow')}</span>
            </button>
          {/each}
          <button class="q-card cool" style="--i:9; --accent:#2b9aa8;" on:click={() => { onClose(); onShare(); }} data-testid="q-share">
            <span class="q-shine" aria-hidden="true"></span>
            <span class="q-ico">{@html iconSvg('share')}</span>
            <b>{tr('share')}</b>
            <small>{tr('d_live')}</small>
            <span class="q-arrow" aria-hidden="true">{@html iconSvg('arrow')}</span>
          </button>
        </div>
      </section>

      <section class="pulse-panel">
        <div class="pp-head"><span class="pp-title">{tr('worldPulse')}</span><span class="pp-sub">{tr('pulse_hint')}</span></div>
        <div class="pulse-grid">
          <div><small>{tr('players')}</small><b>{fmtNum((view?.countries || []).filter((x) => !x.is_ai && x.username).length, lang)}</b></div>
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
          {#if canInstall}<button class="t-row" on:click={() => { onClose(); onInstall(); }}><span class="t-ico">{@html iconSvg('install')}</span><span class="grow">{tr('install')}</span><span class="t-val">{lang === 'fa' ? 'نصب' : 'Install'}</span></button>{/if}
          {#if updateReady}<button class="t-row highlight" on:click={() => { onClose(); onApplyUpdate(); }}><span class="t-ico">{@html iconSvg('replay')}</span><span class="grow">{tr('update')}</span><span class="t-val">{lang === 'fa' ? 'تازه' : 'New'}</span></button>{/if}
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
  .hub-backdrop { position: fixed; inset: 0; z-index: 65; background: linear-gradient(140deg, rgba(210,238,250,.52), rgba(255,247,230,.50)); backdrop-filter: blur(6px); display: flex; justify-content: flex-start; }
  .hub-panel { position: relative; width: min(420px, 95vw); height: 100%; overflow: hidden; display: flex; flex-direction: column; background: linear-gradient(168deg, #ffffff 0%, #f1faff 48%, #fff8ec 100%); border-inline: 1px solid #ffffff; box-shadow: 0 24px 70px rgba(24,82,122,.28), 0 10px 26px rgba(24,82,122,.12), 0 1px 0 #fff inset; color: #15324d; font-family: 'Vazirmatn', system-ui, sans-serif; }
  .hub-panel::before { content: ''; position: absolute; inset: 0; pointer-events: none; z-index: 0; background: radial-gradient(230px 230px at var(--spotx, 50%) var(--spoty, 30%), rgba(255,174,94,.15), transparent 72%); transition: background .18s ease-out; }
  .hub-glow { position: absolute; width: 320px; height: 320px; border-radius: 50%; background: radial-gradient(circle, rgba(78,196,228,.28), transparent 68%); top: -150px; inset-inline-end: -100px; pointer-events: none; animation: drift 14s ease-in-out infinite alternate; z-index: 0; }
  .hub-sun { position: absolute; width: 230px; height: 230px; border-radius: 50%; background: radial-gradient(circle, rgba(255,214,128,.46), transparent 68%); bottom: -110px; inset-inline-start: -70px; pointer-events: none; animation: sunPulse 11s ease-in-out infinite alternate; z-index: 0; }
  .hub-map { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; opacity: .92; z-index: 0; }
  .hub-scan { position: absolute; inset-inline: 0; height: 180px; top: -180px; pointer-events: none; background: linear-gradient(180deg, transparent, rgba(255,255,255,.32) 62%, rgba(255,255,255,.48)); animation: hubScan 8.5s linear infinite; z-index: 0; mix-blend-mode: soft-light; }
  .hub-hint { margin: -3px 0 8px; font-size: 9.6px; color: #66829a; line-height: 1.65; }
  @keyframes drift { from { transform: translate3d(0, 0, 0); } to { transform: translate3d(-18px, 16px, 0) scale(1.08); } }
  @keyframes sunPulse { from { transform: scale(.94); opacity: .72; } to { transform: scale(1.08); opacity: 1; } }
  @keyframes hubScan { to { transform: translateY(105vh); } }
  .hub-head { position: relative; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 15px 16px 12px; border-bottom: 1px solid rgba(40,110,150,.10); background: rgba(255,255,255,.56); backdrop-filter: blur(8px); }
  .hub-brand { display: flex; align-items: center; gap: 10px; }
  .hub-crest { width: 44px; height: 44px; filter: drop-shadow(0 8px 16px rgba(232,134,62,.26)); animation: float 5s ease-in-out infinite; }
  .hub-crest :global(svg) { width: 100%; height: 100%; display: block; }
  @keyframes float { 0%, 100% { transform: translateY(0) rotate(-1deg); } 50% { transform: translateY(-4px) rotate(1deg); } }
  .hub-brand b { display: block; font-size: 15.5px; color: #10314e; font-weight: 900; }
  .hub-brand small { display: flex; align-items: center; gap: 5px; font-size: 10px; color: #5c7890; font-weight: 600; }
  .live-dot { width: 7px; height: 7px; border-radius: 50%; background: #1bb88a; box-shadow: 0 0 0 3px rgba(27,184,138,.16); display: inline-block; animation: pulse 2s infinite; flex: 0 0 auto; }
  @keyframes pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: .5; transform: scale(.82); } }
  .hub-close { width: 36px; height: 36px; padding: 0; display: grid; place-items: center; border-radius: 12px; background: #ffffff; border: 1px solid #d9eaf5; color: #4d6d86; box-shadow: 0 6px 16px rgba(34,104,146,.12); }
  .hub-close:hover { color: #d45f3c; border-color: #ffd1bd; }
  .hub-close :global(svg) { width: 16px; height: 16px; }
  .hub-scroll { position: relative; z-index: 1; flex: 1; overflow-y: auto; padding: 14px 14px calc(24px + env(safe-area-inset-bottom, 0px)); display: flex; flex-direction: column; gap: 13px; scrollbar-width: thin; scrollbar-color: rgba(40,116,156,.24) transparent; }
  .hub-scroll > * { flex-shrink: 0; }
  .country-card { position: relative; overflow: hidden; padding: 13px; border-radius: 19px; background: linear-gradient(150deg, rgba(255,255,255,.96), rgba(228,246,255,.88)); border: 1px solid #ffffff; box-shadow: 0 14px 30px rgba(34,106,148,.14), 0 1px 0 #fff inset; }
  .country-card::before { content: ''; position: absolute; inset: 0; background: radial-gradient(160px 90px at 90% 0%, rgba(255,176,92,.22), transparent 72%), radial-gradient(150px 100px at 0% 100%, rgba(48,190,205,.15), transparent 72%); pointer-events: none; }
  .cc-top { position: relative; display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
  .cc-flag { width: 50px; height: 50px; border-radius: 15px; display: grid; place-items: center; background: linear-gradient(145deg, #ffc66d, #ff8b5b 55%, #e65c6c); border: 1px solid rgba(255,255,255,.8); color: #ffffff; font-weight: 900; font-size: 15px; flex: 0 0 auto; box-shadow: 0 10px 20px rgba(232,120,72,.26), 0 1px 0 rgba(255,255,255,.55) inset; }
  .cc-name { flex: 1; min-width: 0; }
  .cc-name small { display: block; font-size: 9.5px; color: #5f7b93; font-weight: 600; }
  .cc-name b { display: block; font-size: 14.5px; color: #11314e; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cc-name span { font-size: 10px; color: #5d7a92; }
  .cc-pulse { display: flex; align-items: flex-end; gap: 2px; height: 26px; }
  .cc-pulse i { width: 3px; border-radius: 3px; background: linear-gradient(180deg, #ffb35c, #ee6e4c); animation: bar 1.6s ease-in-out infinite; }
  .cc-pulse i:nth-child(1) { height: 40%; animation-delay: 0s; } .cc-pulse i:nth-child(2) { height: 75%; animation-delay: .18s; } .cc-pulse i:nth-child(3) { height: 55%; animation-delay: .36s; } .cc-pulse i:nth-child(4) { height: 90%; animation-delay: .54s; } .cc-pulse i:nth-child(5) { height: 60%; animation-delay: .72s; }
  @keyframes bar { 0%, 100% { transform: scaleY(.45); opacity: .5; } 50% { transform: scaleY(1); opacity: 1; } }
  .cc-res { position: relative; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 5px; }
  .cc-res span { padding: 6px 6px; border-radius: 10px; background: rgba(255,255,255,.78); border: 1px solid #e2f0f8; box-shadow: 0 4px 10px rgba(34,106,148,.06); }
  .cc-res small { display: block; font-size: 8.5px; color: #668199; }
  .cc-res b { font-size: 11.5px; color: #173a58; font-variant-numeric: tabular-nums; }
  .cc-wave { position: relative; display: block; width: 100%; height: 26px; margin-top: 6px; opacity: .92; }
  .cc-wave-fill { animation: waveDash 2.8s linear infinite; }
  @keyframes waveDash { to { stroke-dashoffset: -160; } }
  .empty-country { display: flex; align-items: center; gap: 10px; text-align: start; }
  .empty-country b { display: block; font-size: 14px; }
  .empty-country small { color: #5e7a92; font-size: 10.5px; }
  .ec-mark { width: 42px; height: 42px; border-radius: 13px; display: grid; place-items: center; background: linear-gradient(145deg, #fff1d8, #ffe2bd); color: #d8752d; border: 1px solid #fff; box-shadow: 0 8px 16px rgba(220,130,60,.16); }
  .ec-mark :global(svg) { width: 21px; height: 21px; }
  .auth-cta { padding: 13px; border-radius: 17px; background: linear-gradient(145deg, rgba(255,255,255,.94), rgba(255,240,216,.82)); border: 1px solid #fff; box-shadow: 0 12px 26px rgba(196,126,56,.13); }
  .auth-cta p { margin: 0 0 10px; font-size: 11.5px; color: #48657f; line-height: 1.8; }
  .cta-row { display: flex; gap: 7px; }
  .hub-primary { flex: 1; padding: 10px 12px; border-radius: 12px; border: 1px solid rgba(255,255,255,.55); background: linear-gradient(135deg, #ff9552, #ef5d65 65%, #e2477e); color: #fff; font-weight: 900; font-size: 12px; box-shadow: 0 10px 20px rgba(228,92,92,.26), 0 1px 0 rgba(255,255,255,.4) inset; }
  .hub-ghost { flex: 1; padding: 10px 12px; border-radius: 12px; background: #ffffff; border: 1px solid #d5e8f4; color: #2a5877; font-size: 12px; font-weight: 700; box-shadow: 0 6px 14px rgba(34,104,146,.10); }
  .pulse-feed { padding: 10px 12px; border-radius: 15px; background: rgba(255,255,255,.78); border: 1px solid #fff; box-shadow: 0 8px 18px rgba(34,104,146,.09); }
  .pf-title { display: flex; align-items: center; gap: 6px; font-size: 10px; color: #d06a28; font-weight: 800; margin-bottom: 6px; }
  .pf-row { display: flex; align-items: flex-start; gap: 6px; font-size: 10.8px; color: #35546e; padding: 3px 0; line-height: 1.65; }
  .pf-dot { width: 6px; height: 6px; margin-top: 6px; border-radius: 50%; background: #3a8ed6; flex: 0 0 auto; }
  .pf-dot.sev-2, .pf-dot.sev-3 { background: #f2a13a; } .pf-dot.sev-4, .pf-dot.sev-5 { background: #e45c55; }
  .sec-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 5px; }
  .hub-section h3 { margin: 0 0 8px; font-size: 10.5px; color: #cf6a27; font-weight: 800; letter-spacing: .02em; }
  .sec-head h3 { margin: 0; }
  .sec-head small { font-size: 9px; color: #7b95aa; font-weight: 600; }
  .quick-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .q-card { position: relative; overflow: hidden; display: flex; flex-direction: column; align-items: flex-start; gap: 3px; padding: 10px 10px 11px; border-radius: 16px; background: linear-gradient(150deg, rgba(255,255,255,.97), rgba(239,249,255,.92)); border: 1px solid #ffffff; text-align: start; min-height: 84px; color: #173651; box-shadow: 0 9px 20px rgba(32,102,144,.11), 0 1px 0 #fff inset; transition: transform .18s cubic-bezier(.2, .8, .2, 1), border-color .18s, background .18s, box-shadow .18s; will-change: transform; animation: cardIn .4s cubic-bezier(.2,.85,.25,1) both; animation-delay: calc(var(--i, 0) * 32ms); }
  .q-card::before { content: ''; position: absolute; inset-inline-start: 0; top: 12px; bottom: 12px; width: 3px; border-radius: 0 3px 3px 0; background: linear-gradient(180deg, var(--accent, #2f9c9a), transparent); opacity: .8; }
  [dir='ltr'] .q-card::before { inset-inline-start: auto; inset-inline-end: 0; border-radius: 3px 0 0 3px; }
  @keyframes cardIn { from { opacity: 0; transform: translateY(8px) scale(.98); } to { opacity: 1; transform: none; } }
  .q-card::after { content: ''; position: absolute; inset: 0; background: linear-gradient(115deg, transparent 28%, rgba(255, 255, 255, .58) 48%, transparent 66%); transform: translateX(-130%); transition: transform .65s ease; pointer-events: none; }
  .q-shine { position: absolute; inset: 0; pointer-events: none; background: radial-gradient(130px 80px at var(--spotx, 50%) var(--spoty, 30%), rgba(255,255,255,.68), transparent 72%); opacity: 0; transition: opacity .25s; }
  .q-card:hover .q-shine { opacity: 1; }
  .q-card:hover { transform: translateY(-3px); border-color: #ffffff; background: linear-gradient(150deg, #ffffff, #eaf7ff); box-shadow: 0 14px 26px rgba(32,102,144,.16), 0 1px 0 #fff inset; }
  .q-card:hover::after { transform: translateX(130%); }
  .q-card:active { transform: translateY(0) scale(.965); box-shadow: 0 3px 8px rgba(32,102,144,.14) inset; }
  .q-card.locked { opacity: .82; border-style: dashed; border-color: #caddea; background: linear-gradient(150deg, rgba(255,255,255,.86), rgba(238,245,250,.84)); }
  .q-card.locked .q-ico { background: #edf4f9; color: #7b93a8; box-shadow: none; }
  .q-card.locked small { color: #c06a2e; }
  .q-card.hot { background: linear-gradient(150deg, rgba(255,255,255,.97), rgba(255,245,234,.92)); }
  .q-ico { width: 30px; height: 30px; border-radius: 10px; display: grid; place-items: center; background: linear-gradient(145deg, #ffffff, #e9f6fd); border: 1px solid #d8ecf7; color: var(--accent, #2f9c9a); margin-bottom: 2px; box-shadow: 0 5px 12px rgba(32,102,144,.10); }
  .q-ico :global(svg) { width: 16px; height: 16px; }
  .q-card b { font-size: 11.5px; font-weight: 800; line-height: 1.5; color: #173651; }
  .q-card small { font-size: 9.5px; color: #617e96; }
  .q-arrow { position: absolute; inset-inline-end: 8px; top: 10px; width: 13px; height: 13px; color: #8aa3b7; opacity: .6; transition: transform .18s, opacity .18s; }
  .q-arrow :global(svg) { width: 100%; height: 100%; }
  :global([dir='rtl']) .q-arrow { transform: scaleX(-1); }
  .q-card:hover .q-arrow { opacity: 1; transform: translateX(2px); }
  :global([dir='rtl']) .q-card:hover .q-arrow { transform: scaleX(-1) translateX(2px); }
  .pulse-panel { padding: 11px 12px; border-radius: 17px; background: linear-gradient(150deg, rgba(255,255,255,.92), rgba(232,247,255,.86)); border: 1px solid #fff; box-shadow: 0 10px 22px rgba(32,102,144,.10); }
  .pp-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
  .pp-title { font-size: 10.5px; color: #cf6a27; font-weight: 800; }
  .pp-sub { font-size: 9px; color: #7590a7; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pulse-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-bottom: 8px; }
  .pulse-grid > div { padding: 7px 6px; border-radius: 11px; background: #ffffff; border: 1px solid #e1eff8; box-shadow: 0 4px 10px rgba(32,102,144,.06); text-align: center; }
  .pulse-grid small { display: block; font-size: 8.5px; color: #658199; }
  .pulse-grid b { font-size: 13px; color: #143755; font-variant-numeric: tabular-nums; }
  .wave { display: flex; align-items: center; gap: 3px; height: 22px; padding: 0 2px; opacity: .82; }
  .wave span { flex: 1; height: 5px; border-radius: 3px; background: linear-gradient(90deg, rgba(48,190,200,.30), rgba(255,152,88,.62), rgba(92,120,232,.30)); animation: wave 2.6s ease-in-out infinite; }
  .wave span:nth-child(2n) { animation-delay: .35s; } .wave span:nth-child(3n) { animation-delay: .7s; }
  @keyframes wave { 0%, 100% { transform: scaleY(.5); } 50% { transform: scaleY(1.7); } }
  .toggle-list { display: flex; flex-direction: column; gap: 5px; }
  .t-row { display: flex; align-items: center; gap: 9px; padding: 8px 10px; border-radius: 12px; background: rgba(255,255,255,.86); border: 1px solid #e5f0f7; text-align: start; font-size: 11.5px; color: #214560; box-shadow: 0 4px 10px rgba(32,102,144,.06); transition: transform .16s, border-color .16s, background .16s; }
  .t-row:hover { transform: translateX(2px); box-shadow: 0 7px 14px rgba(32,102,144,.10); border-color: #cfe6f4; background: #ffffff; }
  .t-row:active { transform: scale(.98); }
  .t-ico { width: 18px; height: 18px; display: grid; place-items: center; color: #2f8bb0; }
  .t-ico :global(svg) { width: 100%; height: 100%; }
  .t-switch { width: 36px; height: 20px; border-radius: 20px; background: #dbe9f2; position: relative; transition: background .2s; flex: 0 0 auto; box-shadow: inset 0 1px 3px rgba(30,80,110,.12); }
  .t-switch i { position: absolute; top: 2.5px; inset-inline-start: 3px; width: 15px; height: 15px; border-radius: 50%; background: #ffffff; box-shadow: 0 2px 5px rgba(30,80,110,.22); transition: transform .24s cubic-bezier(.2, .85, .25, 1), background .2s; }
  .t-row.on .t-switch { background: linear-gradient(135deg, #24b5d1, #4f70e4); }
  .t-row.on .t-switch i { background: #fff; transform: translateX(15px); }
  [dir='rtl'] .t-row.on .t-switch i { transform: translateX(-15px); }
  .t-val { font-size: 10px; color: #cf6a27; font-weight: 800; }
  .t-row.highlight { border-color: #ffd5b5; background: #fff5ea; }
  .hub-logout { margin-top: 2px; padding: 9px; border-radius: 12px; border: 1px solid #ffd6cf; background: #fff2f0; color: #b3403a; font-size: 11.5px; font-weight: 700; }
  .hub-back { padding: 11px; border-radius: 13px; background: linear-gradient(135deg, #2cb3d0, #4f6fe6); border: 1px solid rgba(255,255,255,.55); color: #ffffff; font-weight: 800; font-size: 12px; box-shadow: 0 12px 22px rgba(48,116,200,.24), 0 1px 0 rgba(255,255,255,.35) inset; }
  @media (max-width: 520px) {
    .hub-panel { width: 100%; border-inline: none; }
  }
  @media (prefers-reduced-motion: reduce) {
    .hub-crest, .hub-glow, .hub-sun, .cc-pulse i, .wave span, .hub-map *, .hub-scan, .q-card, .cc-wave-fill { animation: none !important; }
  }

  /* Fix round 4 — deep natural emerald/gold glass theme */
  .hub-backdrop { background: radial-gradient(1000px 700px at 15% 20%, rgba(12,52,48,.55), rgba(2,8,13,.78) 72%); backdrop-filter: blur(10px) saturate(1.05); }
  .hub-panel { background: linear-gradient(168deg, #0a2027 0%, #06161d 48%, #030c12 100%); border-inline: 1px solid rgba(236,192,106,.18); box-shadow: 0 30px 90px rgba(0,0,0,.62), 0 1px 0 rgba(255,255,255,.05) inset; color: #eef5f2; }
  .hub-panel::before { background: radial-gradient(260px 260px at var(--spotx, 50%) var(--spoty, 30%), rgba(236,192,106,.12), transparent 72%); }
  .hub-glow { background: radial-gradient(circle, rgba(44,178,154,.22), transparent 68%); }
  .hub-sun { background: radial-gradient(circle, rgba(236,192,106,.20), transparent 68%); }
  .hub-map { opacity: .78; }
  .hub-scan { background: linear-gradient(180deg, transparent, rgba(236,192,106,.08) 62%, rgba(236,192,106,.14)); mix-blend-mode: screen; }
  .hub-head { border-bottom: 1px solid rgba(190,225,225,.10); background: rgba(7,21,27,.62); backdrop-filter: blur(10px); }
  .hub-crest { filter: drop-shadow(0 8px 16px rgba(0,0,0,.4)); }
  .hub-brand b { color: #f7faf5; }
  .hub-brand small { color: #9bb4b5; }
  .live-dot { background: #3fc7a8; box-shadow: 0 0 0 3px rgba(63,199,168,.16); }
  .hub-close { background: rgba(255,255,255,.05); border: 1px solid rgba(190,225,225,.14); color: #d0e0de; box-shadow: none; }
  .hub-close:hover { color: #ffd78c; border-color: rgba(236,192,106,.46); background: rgba(236,192,106,.08); }
  .hub-scroll { scrollbar-color: rgba(236,192,106,.24) transparent; }
  .hub-hint { color: #8fa8a9; }
  .country-card { background: linear-gradient(150deg, rgba(17,44,48,.92), rgba(7,22,29,.9)); border: 1px solid rgba(190,225,225,.12); box-shadow: 0 14px 30px rgba(0,0,0,.28), 0 1px 0 rgba(255,255,255,.04) inset; }
  .country-card::before { background: radial-gradient(160px 90px at 90% 0%, rgba(236,192,106,.16), transparent 72%), radial-gradient(150px 100px at 0% 100%, rgba(48,188,160,.12), transparent 72%); }
  .cc-flag { background: linear-gradient(145deg, #d8ae6a, #a8763c 55%, #7d5a32); border-color: rgba(255,238,200,.28); color: #fff9ec; box-shadow: 0 10px 20px rgba(0,0,0,.26), 0 1px 0 rgba(255,255,255,.2) inset; }
  .cc-name small { color: #9bb4b5; }
  .cc-name b { color: #f4f8f3; }
  .cc-name span { color: #9bb4b5; }
  .cc-pulse i { background: linear-gradient(180deg, #f0c878, #b47a32); }
  .cc-res span { background: rgba(4,14,20,.55); border: 1px solid rgba(190,225,225,.10); box-shadow: none; }
  .cc-res small { color: #93acad; }
  .cc-res b { color: #f1f7f2; }
  .cc-wave path { stroke: rgba(236,192,106,.62) !important; }
  .cc-wave-fill { stroke: rgba(111,224,196,.7) !important; }
  .empty-country b { color: #f4f8f3; }
  .empty-country small { color: #9bb4b5; }
  .ec-mark { background: linear-gradient(145deg, rgba(236,192,106,.18), rgba(48,188,160,.10)); color: #f0c878; border: 1px solid rgba(236,192,106,.24); box-shadow: none; }
  .auth-cta { background: linear-gradient(145deg, rgba(18,44,48,.9), rgba(8,22,29,.88)); border: 1px solid rgba(236,192,106,.16); box-shadow: 0 12px 26px rgba(0,0,0,.24); }
  .auth-cta p { color: #b6cccb; }
  .hub-primary { background: linear-gradient(135deg, #f0c878, #cf9441 65%, #a06d2c); color: #151006; border-color: rgba(255,240,200,.36); box-shadow: 0 10px 20px rgba(200,140,60,.22), 0 1px 0 rgba(255,255,255,.26) inset; }
  .hub-ghost { background: rgba(255,255,255,.05); border: 1px solid rgba(190,225,225,.16); color: #e3efec; box-shadow: none; }
  .hub-ghost:hover { background: rgba(255,255,255,.09); border-color: rgba(236,192,106,.34); }
  .pulse-feed { background: rgba(8,24,31,.72); border: 1px solid rgba(190,225,225,.10); box-shadow: none; }
  .pf-title { color: #f0c878; }
  .pf-row { color: #c2d5d4; }
  .pf-dot { background: #5fb8d8; }
  .pf-dot.sev-2, .pf-dot.sev-3 { background: #e8b76a; }
  .pf-dot.sev-4, .pf-dot.sev-5 { background: #e38b74; }
  .hub-section h3 { color: #f0c878; }
  .sec-head small { color: #8fa8a9; }
  .q-card { background: linear-gradient(150deg, rgba(17,44,48,.9), rgba(8,22,29,.88)); border: 1px solid rgba(190,225,225,.11); color: #eef5f2; box-shadow: 0 9px 20px rgba(0,0,0,.24), 0 1px 0 rgba(255,255,255,.04) inset; }
  .q-card::before { background: linear-gradient(180deg, var(--accent, #2f9c9a), transparent); opacity: .7; }
  .q-card::after { background: linear-gradient(115deg, transparent 28%, rgba(255,235,190,.12) 48%, transparent 66%); }
  .q-card:hover { border-color: rgba(236,192,106,.32); background: linear-gradient(150deg, rgba(23,54,58,.95), rgba(11,28,35,.92)); box-shadow: 0 14px 26px rgba(0,0,0,.32), 0 1px 0 rgba(255,255,255,.06) inset; }
  .q-card.locked { opacity: .82; border-style: dashed; border-color: rgba(190,225,225,.16); background: linear-gradient(150deg, rgba(14,36,40,.78), rgba(7,20,26,.82)); }
  .q-card.locked .q-ico { background: rgba(255,255,255,.04); color: #8fa8a9; box-shadow: none; }
  .q-card.locked small { color: #d9a860; }
  .q-card.hot { background: linear-gradient(150deg, rgba(24,52,52,.92), rgba(15,32,30,.9)); }
  .q-ico { background: linear-gradient(145deg, rgba(32,68,68,.9), rgba(13,34,40,.9)); border: 1px solid rgba(190,225,225,.12); color: var(--accent, #7fe0c4); box-shadow: none; }
  .q-card b { color: #f2f7f3; }
  .q-card small { color: #9bb4b5; }
  .q-arrow { color: #8fa8a9; }
  .pulse-panel { background: linear-gradient(150deg, rgba(16,42,46,.88), rgba(7,21,28,.86)); border: 1px solid rgba(190,225,225,.10); box-shadow: none; }
  .pp-title { color: #f0c878; }
  .pp-sub { color: #8fa8a9; }
  .pulse-grid > div { background: rgba(4,14,20,.55); border: 1px solid rgba(190,225,225,.09); box-shadow: none; }
  .pulse-grid small { color: #93acad; }
  .pulse-grid b { color: #f1f7f2; }
  .wave span { background: linear-gradient(90deg, rgba(63,199,168,.28), rgba(236,192,106,.56), rgba(100,150,200,.28)); }
  .t-row { background: rgba(8,24,31,.7); border: 1px solid rgba(190,225,225,.10); color: #dce9e6; box-shadow: none; }
  .t-row:hover { background: rgba(14,38,42,.86); border-color: rgba(236,192,106,.26); box-shadow: none; }
  .t-ico { color: #7fe0c4; }
  .t-switch { background: rgba(255,255,255,.12); box-shadow: inset 0 1px 3px rgba(0,0,0,.3); }
  .t-switch i { background: #f4f8f3; box-shadow: 0 2px 5px rgba(0,0,0,.35); }
  .t-row.on .t-switch { background: linear-gradient(135deg, #2aa892, #e0a94e); }
  .t-val { color: #f0c878; }
  .t-row.highlight { border-color: rgba(236,192,106,.38); background: rgba(70,52,24,.46); }
  .hub-logout { border: 1px solid rgba(255,140,120,.26); background: rgba(90,30,26,.36); color: #ffd1c8; }
  .hub-back { background: linear-gradient(135deg, #f0c878, #cf9441 65%, #a06d2c); border-color: rgba(255,240,200,.36); color: #151006; box-shadow: 0 12px 22px rgba(200,140,60,.24), 0 1px 0 rgba(255,255,255,.26) inset; }
  @media (prefers-reduced-motion: reduce) { .hub-map *, .hub-scan, .q-card { animation: none !important; } }
</style>
