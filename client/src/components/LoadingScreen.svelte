<script lang="ts">
  import { t, fmtNum } from '../lib/i18n';
  import type { Lang } from '../lib/types';
  export let lang: Lang;
  export let progress = 0;
  export let progressKey = 'loadingWorld';
  export let world: any = null;
  const tr = (k: string) => t(lang, k);
  function crest(): string {
    return `<svg viewBox="0 0 96 96" aria-hidden="true">
      <defs>
        <linearGradient id="lgCrest" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff2ca"/><stop offset=".5" stop-color="#e8b055"/><stop offset="1" stop-color="#955b18"/></linearGradient>
        <linearGradient id="lgBlue" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#8ad8ff"/><stop offset="1" stop-color="#1f669d"/></linearGradient>
      </defs>
      <circle cx="48" cy="48" r="44" fill="none" stroke="rgba(150,200,245,.18)" stroke-width="1"/>
      <circle cx="48" cy="48" r="36" fill="none" stroke="rgba(150,200,245,.10)" stroke-width="1" stroke-dasharray="3 6"/>
      <path d="M48 8l27 10v22c0 19-11.6 32-27 38C32.6 72 21 59 21 40V18l27-10z" fill="url(#lgCrest)"/>
      <path d="M48 16l20 7.5v17c0 14-8.6 24-20 28.6C36.6 64.6 28 54.6 28 40.5v-17L48 16z" fill="#07111d" opacity=".84"/>
      <path d="M34 56l14-26 14 26h-7.2L48 44l-6.8 12z" fill="url(#lgBlue)"/>
      <path d="M48 30v25" stroke="#ffe8b4" stroke-width="2.6" stroke-linecap="round"/>
    </svg>`;
  }
</script>

<div class="loading-overlay">
  <div class="load-aurora" aria-hidden="true"><span class="lo a"></span><span class="lo b"></span><span class="lo c"></span></div>
  <div class="load-stage">
    <div class="load-radar" aria-hidden="true">
      <span class="lr-ring r1"></span><span class="lr-ring r2"></span><span class="lr-ring r3"></span>
      <span class="lr-sweep"></span>
      <span class="lr-blip p1"></span><span class="lr-blip p2"></span><span class="lr-blip p3"></span>
      <span class="lr-cross"></span>
    </div>
    <div class="load-crest">{@html crest()}</div>
    <div class="load-eyebrow"><span class="live-dot"></span>{lang === 'fa' ? 'جهان مشترک در حال بیدار شدن' : 'The shared world is waking up'}</div>
    <h1>{tr('appTitle')}</h1>
    <p class="load-status">{tr(progressKey)}</p>
    <div class="load-track"><div class="load-fill" style="width: {Math.max(6, Math.min(100, progress))}%"><span></span></div></div>
    <div class="load-meta">
      <span>{fmtNum(world?.meta.countries.length || 258, lang)} {tr('countries')}</span>
      <i></i>
      <span>{fmtNum(world?.meta.provinces.length || 4596, lang)} {tr('provinces')}</span>
      <i></i>
      <span>{fmtNum(Math.round(progress), lang)}%</span>
    </div>
    <div class="load-ticker" aria-hidden="true">
      <span>{lang === 'fa' ? 'جهان زنده و پیوسته' : 'A living, shared world'} · {fmtNum(world?.meta.provinces.length || 4596, lang)} {tr('provinces')} · {fmtNum(world?.meta.countries.length || 258, lang)} {tr('countries')} ·</span>
    </div>
  </div>
</div>

<style>
  .loading-overlay { position: absolute; inset: 0; z-index: 90; display: grid; place-items: center; overflow: hidden; background: linear-gradient(155deg, #dff5ff 0%, #eefbff 42%, #fff7e4 100%); color: #12324d; font-family: 'Vazirmatn', system-ui, sans-serif; }
  .load-aurora { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
  .lo { position: absolute; border-radius: 50%; filter: blur(64px); opacity: .55; animation: drift 14s ease-in-out infinite alternate; }
  .lo.a { width: 46vw; height: 46vw; background: radial-gradient(circle, rgba(58,190,218, .48), transparent 66%); top: -16%; inset-inline-start: 8%; }
  .lo.b { width: 36vw; height: 36vw; background: radial-gradient(circle, rgba(255,158,104, .44), transparent 64%); bottom: -12%; inset-inline-end: 6%; animation-duration: 20s; animation-delay: -5s; }
  .lo.c { width: 26vw; height: 26vw; background: radial-gradient(circle, rgba(118,138,246, .30), transparent 64%); top: 30%; inset-inline-start: 56%; animation-duration: 24s; animation-delay: -11s; }
  @keyframes drift { from { transform: translate3d(-2%, -2%, 0) scale(1); } to { transform: translate3d(6%, 5%, 0) scale(1.12); } }
  .load-stage { position: relative; z-index: 1; width: min(420px, 88vw); text-align: center; padding: 20px 10px; }
  .load-radar { position: absolute; top: 50%; left: 50%; width: min(86vw, 420px); aspect-ratio: 1; transform: translate(-50%, -58%); border-radius: 50%; border: 1.5px solid rgba(24,126,176,.18); background: radial-gradient(circle, rgba(255,255,255,.34), rgba(255,255,255,.06) 64%, transparent 70%); pointer-events: none; animation: appear 1.4s ease-out both; }
  .lr-ring { position: absolute; border-radius: 50%; border: 1.5px solid rgba(24,126,176,.15); }
  .lr-ring.r1 { inset: 14%; } .lr-ring.r2 { inset: 30%; animation: ringPulse 3.2s ease-out infinite; } .lr-ring.r3 { inset: 42%; border-color: rgba(238,126,66,.30); }
  .lr-sweep { position: absolute; inset: 0; border-radius: 50%; background: conic-gradient(from 0deg, rgba(40,190,178, .32), rgba(40,190,178, .05) 22%, transparent 42%, transparent); animation: spin 6s linear infinite; }
  .lr-cross { position: absolute; inset: 0; background: linear-gradient(transparent 49.7%, rgba(24,126,176,.14) 50%, transparent 50.3%), linear-gradient(90deg, transparent 49.7%, rgba(24,126,176,.14) 50%, transparent 50.3%); }
  .lr-blip { position: absolute; width: 8px; height: 8px; border-radius: 50%; background: #ff9a4a; box-shadow: 0 0 12px rgba(255,154,74,.75); animation: blip 2.8s ease-in-out infinite; }
  .lr-blip.p1 { top: 30%; inset-inline-start: 62%; } .lr-blip.p2 { top: 64%; inset-inline-start: 36%; animation-delay: .9s; background: #22b7c7; box-shadow: 0 0 12px rgba(34,183,199,.7); } .lr-blip.p3 { top: 46%; inset-inline-start: 70%; animation-delay: 1.7s; background: #ee5c66; box-shadow: 0 0 12px rgba(238,92,102,.7); }
  @keyframes ringPulse { 0% { transform: scale(.8); opacity: .8; } 100% { transform: scale(1.25); opacity: 0; } }
  @keyframes blip { 0%, 100% { opacity: .25; transform: scale(.7); } 50% { opacity: 1; transform: scale(1.15); } }
  @keyframes spin { to { transform: rotate(360deg); } }
  @keyframes appear { from { opacity: 0; transform: translate(-50%, -58%) scale(.9); } to { opacity: 1; transform: translate(-50%, -58%) scale(1); } }
  .load-crest { width: 88px; height: 88px; margin: 0 auto 10px; filter: drop-shadow(0 16px 30px rgba(32,122,165,.24)); animation: crestFloat 4.6s ease-in-out infinite; position: relative; z-index: 1; }
  .load-crest :global(svg) { width: 100%; height: 100%; display: block; }
  @keyframes crestFloat { 0%, 100% { transform: translateY(0) rotate(-1deg); } 50% { transform: translateY(-7px) rotate(1deg); } }
  .load-eyebrow { display: inline-flex; align-items: center; gap: 7px; color: #0e7e78; font-size: 10.8px; font-weight: 800; margin-bottom: 4px; position: relative; z-index: 1; }
  .live-dot { width: 7px; height: 7px; border-radius: 50%; background: #1db88a; box-shadow: 0 0 0 3px rgba(27,184,138,.18); display: inline-block; animation: pulse 2s infinite; }
  @keyframes pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: .5; transform: scale(.82); } }
  .load-stage h1 { margin: 0 0 4px; font-size: clamp(28px, 5vw, 40px); font-weight: 900; background: linear-gradient(100deg, #0b3b66, #1180af 52%, #e37a35); -webkit-background-clip: text; background-clip: text; color: transparent; position: relative; z-index: 1; }
  .load-status { margin: 4px 0 16px; font-size: 12.2px; color: #50708a; font-weight: 600; position: relative; z-index: 1; }
  .load-track { height: 8px; border-radius: 7px; background: rgba(255,255,255,.72); overflow: hidden; border: 1px solid #cfe7f4; box-shadow: inset 0 1px 3px rgba(24,82,122,.08); position: relative; z-index: 1; }
  .load-fill { height: 100%; border-radius: 7px; background: linear-gradient(90deg, #ff9552, #ee5c66 55%, #5a76e8); box-shadow: 0 0 14px rgba(238,110,94,.32); transition: width .35s cubic-bezier(.2, .8, .2, 1); position: relative; overflow: hidden; }
  .load-fill span { position: absolute; inset: 0; background: linear-gradient(100deg, transparent 30%, rgba(255, 255, 255, .68) 50%, transparent 70%); animation: shimmer 1.5s linear infinite; }
  @keyframes shimmer { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
  .load-meta { display: flex; align-items: center; justify-content: center; gap: 8px; margin-top: 10px; font-size: 10.5px; color: #5d7a92; position: relative; z-index: 1; font-weight: 600; }
  .load-meta i { width: 4px; height: 4px; border-radius: 50%; background: #a5c0d3; }
  .load-ticker { margin-top: 18px; overflow: hidden; white-space: nowrap; mask-image: linear-gradient(90deg, transparent, black 15%, black 85%, transparent); opacity: .62; }
  .load-ticker span { display: inline-block; font-size: 9px; letter-spacing: .14em; color: #4f708a; animation: ticker 16s linear infinite; }
  @keyframes ticker { from { transform: translateX(30%); } to { transform: translateX(-100%); } }
  @media (prefers-reduced-motion: reduce) { .lo, .lr-sweep, .lr-blip, .load-crest, .load-fill span, .load-ticker span, .lr-ring.r2 { animation: none !important; } }

  /* Fix round 4 — deep natural emerald/gold loading stage */
  .loading-overlay { background: radial-gradient(1100px 760px at 22% 18%, #0d3a38 0%, #061a24 48%, #020a10 100%); color: #eef5f2; }
  .lo.a { background: radial-gradient(circle, rgba(42,176,152,.34), transparent 66%); }
  .lo.b { background: radial-gradient(circle, rgba(214,150,72,.28), transparent 64%); }
  .lo.c { background: radial-gradient(circle, rgba(64,118,172,.24), transparent 64%); }
  .load-radar { border-color: rgba(236,192,106,.18); background: radial-gradient(circle, rgba(236,192,106,.08), rgba(48,188,160,.04) 64%, transparent 70%); }
  .lr-ring { border-color: rgba(236,192,106,.16); }
  .lr-ring.r3 { border-color: rgba(111,224,196,.28); }
  .lr-sweep { background: conic-gradient(from 0deg, rgba(63,199,168,.34), rgba(63,199,168,.06) 22%, transparent 42%, transparent); }
  .lr-cross { background: linear-gradient(transparent 49.7%, rgba(236,192,106,.12) 50%, transparent 50.3%), linear-gradient(90deg, transparent 49.7%, rgba(236,192,106,.12) 50%, transparent 50.3%); }
  .lr-blip { background: #f0c878; box-shadow: 0 0 12px rgba(240,200,120,.75); }
  .lr-blip.p2 { background: #3fc7a8; box-shadow: 0 0 12px rgba(63,199,168,.7); }
  .lr-blip.p3 { background: #d98a6a; box-shadow: 0 0 12px rgba(217,138,106,.7); }
  .load-crest { filter: drop-shadow(0 16px 30px rgba(0,0,0,.42)); }
  .load-eyebrow { color: #7fe0c4; }
  .live-dot { background: #3fc7a8; box-shadow: 0 0 0 3px rgba(63,199,168,.18); }
  .load-stage h1 { background: linear-gradient(100deg, #fff7e2, #f0cf8e 52%, #74e0c2); -webkit-background-clip: text; background-clip: text; color: transparent; }
  .load-status { color: #b6cccb; }
  .load-track { background: rgba(255,255,255,.07); border: 1px solid rgba(190,225,225,.12); box-shadow: inset 0 1px 3px rgba(0,0,0,.28); }
  .load-fill { background: linear-gradient(90deg, #2aa892, #e0a94e 70%, #f0d08c); box-shadow: 0 0 14px rgba(236,192,106,.26); }
  .load-meta { color: #9bb4b5; }
  .load-meta i { background: #5b7375; }
  .load-ticker span { color: #8fa8a9; }
</style>
