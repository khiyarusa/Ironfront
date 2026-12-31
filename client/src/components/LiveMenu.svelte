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
      arrow: '<path d="M4 10h12M11 5l5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
      pulse: '<path d="M2 10h3l2-5 3 10 2-5h6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
      crown: '<path d="M3 15l2-8 5 4 5-4 2 8H3z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M4 17h12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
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
  const quickCards = [
    { panel: 'diplomacy', icon: 'handshake', key: 'diplomacy', needs: true },
    { panel: 'plans', icon: 'plan', key: 'plans', needs: true },
    { panel: 'tech', icon: 'tech', key: 'tech', needs: true },
    { panel: 'chat', icon: 'chat', key: 'chat', needs: true },
    { panel: 'profile', icon: 'profile', key: 'profile', needs: true },
    { panel: 'replay', icon: 'replay', key: 'replay', needs: false },
    { panel: 'layers', icon: 'layers', key: 'layers', needs: false },
    { panel: 'search', icon: 'search', key: 'search', needs: false },
    { panel: 'about', icon: 'about', key: 'about', needs: false },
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
    <svg class="hub-map" viewBox="0 0 420 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <path id="hmA" d="M-20 210 C90 140 170 270 270 190 S390 100 450 180" />
        <path id="hmB" d="M-20 540 C100 620 190 480 290 550 S410 640 450 580" />
        <path id="hmC" d="M-10 760 C120 700 220 820 330 740 S430 760 450 790" />
        <linearGradient id="hmGrad" x1="0" y1="0" x2="1" y2="0"><stop stop-color="rgba(120,190,240,0)"/><stop offset=".5" stop-color="rgba(150,220,255,.34)"/><stop offset="1" stop-color="rgba(120,190,240,0)"/></linearGradient>
      </defs>
      <g fill="none" stroke="rgba(120,186,236,.10)" stroke-width="1">
        <use href="#hmA" /><use href="#hmB" /><use href="#hmC" />
      </g>
      <g fill="none" stroke="url(#hmGrad)" stroke-width="1.2">
        <use href="#hmA" /><use href="#hmB" />
      </g>
      <path id="hmFront" d="M-10 610 C80 560 160 680 250 600 S380 520 440 590" fill="none" stroke="rgba(243,197,111,.36)" stroke-width="1.6" stroke-dasharray="6 8">
        <animate attributeName="stroke-dashoffset" from="0" to="-112" dur="6s" repeatCount="indefinite" />
      </path>
      <circle r="2.6" fill="rgba(255,222,150,.85)"><animateMotion dur="11s" repeatCount="indefinite"><mpath href="#hmA" /></animateMotion></circle>
      <circle r="2.1" fill="rgba(120,220,200,.78)"><animateMotion dur="14s" begin="-5s" repeatCount="indefinite"><mpath href="#hmB" /></animateMotion></circle>
      <circle r="2.3" fill="rgba(130,195,255,.78)"><animateMotion dur="16s" begin="-9s" repeatCount="indefinite"><mpath href="#hmC" /></animateMotion></circle>
      <circle r="2" fill="rgba(255,170,120,.8)"><animateMotion dur="13s" begin="-3s" repeatCount="indefinite"><mpath href="#hmFront" /></animateMotion></circle>
    </svg>
    <div class="hub-scan" aria-hidden="true"></div>
    <header class="hub-head">
      <div class="hub-brand">
        <div class="hub-crest">{@html '<svg viewBox="0 0 48 48"><defs><linearGradient id="hg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ffeec2"/><stop offset=".55" stop-color="#e7ae52"/><stop offset="1" stop-color="#9a601d"/></linearGradient><linearGradient id="hb" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#a6e4ff"/><stop offset="1" stop-color="#21669c"/></linearGradient></defs><path d="M24 3l17 6v14c0 12-7.2 20-17 23.5C14.2 43 7 35 7 23V9l17-6z" fill="url(#hg)"/><path d="M24 9l11 4v10c0 8.4-4.7 14.3-11 17C17.7 37.3 13 31.4 13 23V13l11-4z" fill="#08121d" opacity=".84"/><path d="M16 31l8-14 8 14h-4.2L24 24l-3.8 7z" fill="url(#hb)"/><path d="M24 19v11" stroke="#ffe8b2" stroke-width="1.7" stroke-linecap="round"/></svg>'}</div>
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
              <path d="M0 26 C26 22 40 10 64 16 S104 28 132 18 176 6 206 14 258 28 288 16 316 12 320 18" fill="none" stroke="rgba(243,197,111,.52)" stroke-width="1.4"/>
              <path class="cc-wave-fill" d="M0 26 C26 22 40 10 64 16 S104 28 132 18 176 6 206 14 258 28 288 16 316 12 320 18" fill="none" stroke="rgba(130,215,190,.62)" stroke-width="1.2" stroke-dasharray="80 240"/>
            </svg>
          {/if}
        </section>
      {:else if user}
        <section class="country-card empty-country">
          <div class="ec-mark">{@html iconSvg('flag')}</div>
          <div><b>{user.username}</b><small>{tr('noCountry')}</small></div>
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
            <button class="q-card {cardTone(c)}" class:locked={isLocked(c.panel)} style="--i:{i}" on:click={() => open(c.panel)} data-testid="q-{c.panel}">
              <span class="q-shine" aria-hidden="true"></span>
              <span class="q-ico">{#if isLocked(c.panel)}{@html iconSvg('lock')}{:else}{@html iconSvg(c.icon)}{/if}</span>
              <b>{tr(c.key)}</b>
              <small>{cardSub(c)}</small>
              <span class="q-arrow" aria-hidden="true">{@html iconSvg('arrow')}</span>
            </button>
          {/each}
          <button class="q-card cool" style="--i:9" on:click={() => { onClose(); onShare(); }} data-testid="q-share">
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
  .hub-backdrop { position: fixed; inset: 0; z-index: 65; background: rgba(2, 7, 13, .58); backdrop-filter: blur(5px); display: flex; justify-content: flex-start; }
  .hub-panel { position: relative; width: min(408px, 94vw); height: 100%; overflow: hidden; display: flex; flex-direction: column; background: linear-gradient(165deg, rgba(19, 38, 59, .97), rgba(5, 12, 21, .985)); border-inline: 1px solid rgba(176, 214, 250, .22); box-shadow: 0 34px 100px rgba(0, 0, 0, .66), 0 1px 0 rgba(255,255,255,.07) inset; color: #eef6ff; font-family: 'Vazirmatn', system-ui, sans-serif; }
  .hub-panel::before { content: ''; position: absolute; inset: 0; pointer-events: none; z-index: 0; background: radial-gradient(220px 220px at var(--spotx, 50%) var(--spoty, 30%), rgba(243,197,111,.10), transparent 72%); transition: background .18s ease-out; }
  .hub-glow { position: absolute; width: 290px; height: 290px; border-radius: 50%; background: radial-gradient(circle, rgba(243, 197, 111, .18), transparent 68%); top: -130px; inset-inline-end: -90px; pointer-events: none; animation: drift 14s ease-in-out infinite alternate; z-index: 0; }
  .hub-map { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; opacity: .82; z-index: 0; }
  .hub-scan { position: absolute; inset-inline: 0; height: 180px; top: -180px; pointer-events: none; background: linear-gradient(180deg, transparent, rgba(140,205,255,.055) 62%, rgba(140,205,255,.11)); animation: hubScan 8.5s linear infinite; z-index: 0; }
  .hub-hint { margin: -3px 0 8px; font-size: 9.5px; color: #7f98ae; line-height: 1.65; }
  @keyframes drift { from { transform: translate3d(0, 0, 0); } to { transform: translate3d(-18px, 16px, 0) scale(1.08); } }
  @keyframes hubScan { to { transform: translateY(105vh); } }
  .hub-head { position: relative; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 16px 16px 12px; border-bottom: 1px solid rgba(148, 190, 228, .12); backdrop-filter: blur(8px); }
  .hub-brand { display: flex; align-items: center; gap: 10px; }
  .hub-crest { width: 42px; height: 42px; filter: drop-shadow(0 8px 18px rgba(230, 170, 70, .28)); animation: float 5s ease-in-out infinite; }
  .hub-crest :global(svg) { width: 100%; height: 100%; display: block; }
  @keyframes float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
  .hub-brand b { display: block; font-size: 15px; }
  .hub-brand small { display: flex; align-items: center; gap: 5px; font-size: 10px; color: #8fa8c0; }
  .live-dot { width: 6px; height: 6px; border-radius: 50%; background: #70dda6; box-shadow: 0 0 8px #70dda6; display: inline-block; animation: pulse 2s infinite; flex: 0 0 auto; }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
  .hub-close { width: 34px; height: 34px; padding: 0; display: grid; place-items: center; border-radius: 11px; background: rgba(255, 255, 255, .045); border-color: rgba(148, 190, 228, .14); color: #a9bfd4; }
  .hub-close :global(svg) { width: 16px; height: 16px; }
  .hub-scroll { position: relative; z-index: 1; flex: 1; overflow-y: auto; padding: 14px 14px calc(24px + env(safe-area-inset-bottom, 0px)); display: flex; flex-direction: column; gap: 14px; scrollbar-width: thin; scrollbar-color: rgba(148,190,228,.25) transparent; }
  .hub-scroll > * { flex-shrink: 0; }
  .country-card { position: relative; overflow: hidden; padding: 13px; border-radius: 17px; background: linear-gradient(155deg, rgba(38, 66, 94, .60), rgba(8, 19, 31, .70)); border: 1px solid rgba(148, 190, 228, .16); box-shadow: 0 14px 32px rgba(0,0,0,.18), 0 1px 0 rgba(255,255,255,.05) inset; }
  .cc-top { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
  .cc-flag { width: 48px; height: 48px; border-radius: 14px; display: grid; place-items: center; background: linear-gradient(145deg, rgba(243, 197, 111, .28), rgba(103, 215, 192, .12)); border: 1px solid rgba(243, 197, 111, .34); color: #ffe4ae; font-weight: 800; font-size: 15px; flex: 0 0 auto; box-shadow: 0 8px 18px rgba(0,0,0,.18); }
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
  .cc-wave { display: block; width: 100%; height: 26px; margin-top: 7px; opacity: .9; }
  .cc-wave-fill { animation: waveDash 2.8s linear infinite; }
  @keyframes waveDash { to { stroke-dashoffset: -160; } }
  .empty-country { display: flex; align-items: center; gap: 10px; text-align: start; }
  .empty-country b { display: block; font-size: 14px; }
  .empty-country small { color: #8fa8c0; font-size: 10.5px; }
  .ec-mark { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; background: rgba(243,197,111,.12); color: #ffd992; border: 1px solid rgba(243,197,111,.25); }
  .ec-mark :global(svg) { width: 21px; height: 21px; }
  .auth-cta { padding: 13px; border-radius: 15px; background: linear-gradient(150deg, rgba(243,197,111,.08), rgba(255,255,255,.025)); border: 1px solid rgba(243, 197, 111, .20); }
  .auth-cta p { margin: 0 0 10px; font-size: 11.5px; color: #b5c9dc; line-height: 1.8; }
  .cta-row { display: flex; gap: 7px; }
  .hub-primary { flex: 1; padding: 10px 12px; border-radius: 11px; border: 1px solid #f7dda4; background: linear-gradient(140deg, #ffe7ae, #e6a84e 55%, #b87827); color: #1b1204; font-weight: 800; font-size: 12px; box-shadow: 0 8px 20px rgba(200,140,45,.24); }
  .hub-ghost { flex: 1; padding: 10px 12px; border-radius: 11px; background: rgba(255, 255, 255, .045); font-size: 12px; }
  .pulse-feed { padding: 10px 12px; border-radius: 14px; background: rgba(6, 15, 25, .55); border: 1px solid rgba(148, 190, 228, .10); }
  .pf-title { display: flex; align-items: center; gap: 6px; font-size: 10px; color: #f3c56f; font-weight: 700; margin-bottom: 6px; }
  .pf-row { display: flex; align-items: flex-start; gap: 6px; font-size: 10.8px; color: #d5e4f2; padding: 3px 0; line-height: 1.65; }
  .pf-dot { width: 5px; height: 5px; margin-top: 6px; border-radius: 50%; background: #73b8ff; flex: 0 0 auto; }
  .pf-dot.sev-2, .pf-dot.sev-3 { background: #ffb454; } .pf-dot.sev-4, .pf-dot.sev-5 { background: #ff7d70; }
  .sec-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 5px; }
  .hub-section h3 { margin: 0 0 8px; font-size: 10.5px; color: #f3c56f; font-weight: 700; letter-spacing: .02em; }
  .sec-head h3 { margin: 0; }
  .sec-head small { font-size: 9px; color: #738ca3; }
  .quick-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; }
  .q-card { position: relative; overflow: hidden; display: flex; flex-direction: column; align-items: flex-start; gap: 3px; padding: 10px 10px 11px; border-radius: 14px; background: linear-gradient(150deg, rgba(27, 49, 72, .64), rgba(8, 18, 30, .66)); border: 1px solid rgba(148, 190, 228, .12); text-align: start; min-height: 82px; transition: transform .18s cubic-bezier(.2, .8, .2, 1), border-color .18s, background .18s, box-shadow .18s; will-change: transform; animation: cardIn .4s cubic-bezier(.2,.85,.25,1) both; animation-delay: calc(var(--i, 0) * 32ms); }
  @keyframes cardIn { from { opacity: 0; transform: translateY(8px) scale(.98); } to { opacity: 1; transform: none; } }
  .q-card::after { content: ''; position: absolute; inset: 0; background: linear-gradient(115deg, transparent 28%, rgba(255, 255, 255, .09) 48%, transparent 66%); transform: translateX(-130%); transition: transform .65s ease; pointer-events: none; }
  .q-shine { position: absolute; inset: 0; pointer-events: none; background: radial-gradient(130px 80px at var(--spotx, 50%) var(--spoty, 30%), rgba(255,236,190,.12), transparent 72%); opacity: 0; transition: opacity .25s; }
  .q-card:hover .q-shine { opacity: 1; }
  .q-card:hover { transform: translateY(-3px); border-color: rgba(243, 197, 111, .36); background: linear-gradient(150deg, rgba(35, 60, 86, .74), rgba(11, 24, 39, .74)); box-shadow: 0 12px 24px rgba(0, 0, 0, .24), 0 1px 0 rgba(255,255,255,.06) inset; }
  .q-card:hover::after { transform: translateX(130%); }
  .q-card:active { transform: translateY(0) scale(.965); box-shadow: 0 2px 8px rgba(0, 0, 0, .28) inset; }
  .q-card.locked { opacity: .62; border-style: dashed; }
  .q-card.locked .q-ico { background: rgba(148, 190, 228, .07); color: #93abc0; }
  .q-card.locked small { color: #e9c685; }
  .q-card.hot { border-color: rgba(255, 176, 98, .18); }
  .q-ico { width: 27px; height: 27px; border-radius: 9px; display: grid; place-items: center; background: rgba(115, 184, 255, .12); border: 1px solid rgba(148, 200, 245, .16); color: #c4e4ff; margin-bottom: 2px; }
  .q-ico :global(svg) { width: 15px; height: 15px; }
  .q-card b { font-size: 11.5px; font-weight: 650; line-height: 1.5; }
  .q-card small { font-size: 9.5px; color: #8fa8c0; }
  .q-arrow { position: absolute; inset-inline-end: 8px; top: 10px; width: 13px; height: 13px; color: #8fa8c0; opacity: .55; transition: transform .18s, opacity .18s; }
  .q-arrow :global(svg) { width: 100%; height: 100%; }
  :global([dir='rtl']) .q-arrow { transform: scaleX(-1); }
  .q-card:hover .q-arrow { opacity: 1; transform: translateX(2px); }
  :global([dir='rtl']) .q-card:hover .q-arrow { transform: scaleX(-1) translateX(2px); }
  .pulse-panel { padding: 11px 12px; border-radius: 15px; background: linear-gradient(155deg, rgba(8, 21, 35, .70), rgba(4, 12, 20, .76)); border: 1px solid rgba(148, 190, 228, .12); }
  .pp-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
  .pp-title { font-size: 10.5px; color: #f3c56f; font-weight: 700; }
  .pp-sub { font-size: 9px; color: #7f98ae; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pulse-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-bottom: 8px; }
  .pulse-grid > div { padding: 7px 6px; border-radius: 10px; background: rgba(4, 12, 21, .4); border: 1px solid rgba(148, 190, 228, .08); text-align: center; }
  .pulse-grid small { display: block; font-size: 8.5px; color: #8fa8c0; }
  .pulse-grid b { font-size: 13px; font-variant-numeric: tabular-nums; }
  .wave { display: flex; align-items: center; gap: 3px; height: 22px; padding: 0 2px; opacity: .75; }
  .wave span { flex: 1; height: 5px; border-radius: 3px; background: linear-gradient(90deg, rgba(103, 215, 192, .24), rgba(243, 197, 111, .55), rgba(115, 184, 255, .24)); animation: wave 2.6s ease-in-out infinite; }
  .wave span:nth-child(2n) { animation-delay: .35s; } .wave span:nth-child(3n) { animation-delay: .7s; }
  @keyframes wave { 0%, 100% { transform: scaleY(.5); } 50% { transform: scaleY(1.7); } }
  .toggle-list { display: flex; flex-direction: column; gap: 5px; }
  .t-row { display: flex; align-items: center; gap: 9px; padding: 8px 10px; border-radius: 11px; background: rgba(255, 255, 255, .03); border: 1px solid rgba(148, 190, 228, .09); text-align: start; font-size: 11.5px; transition: transform .16s, border-color .16s, background .16s; }
  .t-row:hover { transform: translateX(2px); box-shadow: none; border-color: rgba(148, 190, 228, .22); background: rgba(255,255,255,.05); }
  .t-row:active { transform: scale(.98); }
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
    .hub-crest, .hub-glow, .cc-pulse i, .wave span, .hub-map *, .hub-scan, .q-card, .cc-wave-fill { animation: none !important; }
  }
</style>
