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
  .loading-overlay { position: absolute; inset: 0; z-index: 90; display: grid; place-items: center; overflow: hidden; background: radial-gradient(circle at 50% 42%, rgba(15, 42, 70, .97), rgba(2, 8, 15, .995)); color: #eef6ff; font-family: 'Vazirmatn', system-ui, sans-serif; }
  .load-aurora { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
  .lo { position: absolute; border-radius: 50%; filter: blur(70px); opacity: .5; animation: drift 14s ease-in-out infinite alternate; }
  .lo.a { width: 44vw; height: 44vw; background: radial-gradient(circle, rgba(56, 128, 184, .5), transparent 66%); top: -16%; inset-inline-start: 10%; }
  .lo.b { width: 34vw; height: 34vw; background: radial-gradient(circle, rgba(224, 156, 62, .34), transparent 64%); bottom: -12%; inset-inline-end: 8%; animation-duration: 20s; animation-delay: -5s; }
  .lo.c { width: 24vw; height: 24vw; background: radial-gradient(circle, rgba(103, 215, 192, .22), transparent 64%); top: 30%; inset-inline-start: 56%; animation-duration: 24s; animation-delay: -11s; }
  @keyframes drift { from { transform: translate3d(-2%, -2%, 0) scale(1); } to { transform: translate3d(6%, 5%, 0) scale(1.12); } }
  .load-stage { position: relative; z-index: 1; width: min(420px, 88vw); text-align: center; padding: 20px 10px; }
  .load-radar { position: absolute; top: 50%; left: 50%; width: min(86vw, 420px); aspect-ratio: 1; transform: translate(-50%, -58%); border-radius: 50%; border: 1px solid rgba(140, 196, 245, .14); pointer-events: none; animation: appear 1.4s ease-out both; }
  .lr-ring { position: absolute; border-radius: 50%; border: 1px solid rgba(140, 196, 245, .11); }
  .lr-ring.r1 { inset: 14%; } .lr-ring.r2 { inset: 30%; animation: ringPulse 3.2s ease-out infinite; } .lr-ring.r3 { inset: 42%; border-color: rgba(243, 197, 111, .18); }
  .lr-sweep { position: absolute; inset: 0; border-radius: 50%; background: conic-gradient(from 0deg, rgba(103, 215, 192, .32), rgba(103, 215, 192, .04) 22%, transparent 42%, transparent); animation: spin 6s linear infinite; }
  .lr-cross { position: absolute; inset: 0; background: linear-gradient(transparent 49.7%, rgba(140, 196, 245, .12) 50%, transparent 50.3%), linear-gradient(90deg, transparent 49.7%, rgba(140, 196, 245, .12) 50%, transparent 50.3%); }
  .lr-blip { position: absolute; width: 7px; height: 7px; border-radius: 50%; background: #ffe3a4; box-shadow: 0 0 12px #ffd486; animation: blip 2.8s ease-in-out infinite; }
  .lr-blip.p1 { top: 30%; inset-inline-start: 62%; } .lr-blip.p2 { top: 64%; inset-inline-start: 36%; animation-delay: .9s; background: #7fe4cf; box-shadow: 0 0 12px #7fe4cf; } .lr-blip.p3 { top: 46%; inset-inline-start: 70%; animation-delay: 1.7s; }
  @keyframes ringPulse { 0% { transform: scale(.8); opacity: .8; } 100% { transform: scale(1.25); opacity: 0; } }
  @keyframes blip { 0%, 100% { opacity: .25; transform: scale(.7); } 50% { opacity: 1; transform: scale(1.15); } }
  @keyframes spin { to { transform: rotate(360deg); } }
  @keyframes appear { from { opacity: 0; transform: translate(-50%, -58%) scale(.9); } to { opacity: 1; transform: translate(-50%, -58%) scale(1); } }
  .load-crest { width: 84px; height: 84px; margin: 0 auto 10px; filter: drop-shadow(0 16px 34px rgba(230, 170, 70, .32)); animation: crestFloat 4.6s ease-in-out infinite; position: relative; z-index: 1; }
  .load-crest :global(svg) { width: 100%; height: 100%; display: block; }
  @keyframes crestFloat { 0%, 100% { transform: translateY(0) rotate(-1deg); } 50% { transform: translateY(-7px) rotate(1deg); } }
  .load-eyebrow { display: inline-flex; align-items: center; gap: 7px; color: #f3c56f; font-size: 10.5px; font-weight: 700; margin-bottom: 4px; position: relative; z-index: 1; }
  .live-dot { width: 6px; height: 6px; border-radius: 50%; background: #70dda6; box-shadow: 0 0 8px #70dda6; display: inline-block; animation: pulse 2s infinite; }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
  .load-stage h1 { margin: 0 0 4px; font-size: clamp(26px, 5vw, 38px); font-weight: 800; background: linear-gradient(100deg, #fff7e3, #f1c877 58%, #d59a42); -webkit-background-clip: text; background-clip: text; color: transparent; position: relative; z-index: 1; }
  .load-status { margin: 4px 0 16px; font-size: 12px; color: #9db3c8; position: relative; z-index: 1; }
  .load-track { height: 7px; border-radius: 6px; background: rgba(255, 255, 255, .07); overflow: hidden; border: 1px solid rgba(148, 190, 228, .12); position: relative; z-index: 1; }
  .load-fill { height: 100%; border-radius: 6px; background: linear-gradient(90deg, #b87a2a, #f5d387, #fff0c4); box-shadow: 0 0 16px rgba(243, 197, 111, .42); transition: width .35s cubic-bezier(.2, .8, .2, 1); position: relative; overflow: hidden; }
  .load-fill span { position: absolute; inset: 0; background: linear-gradient(100deg, transparent 30%, rgba(255, 255, 255, .55) 50%, transparent 70%); animation: shimmer 1.5s linear infinite; }
  @keyframes shimmer { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
  .load-meta { display: flex; align-items: center; justify-content: center; gap: 8px; margin-top: 10px; font-size: 10.5px; color: #8fa8c0; position: relative; z-index: 1; }
  .load-meta i { width: 3px; height: 3px; border-radius: 50%; background: #5f7890; }
  .load-ticker { margin-top: 18px; overflow: hidden; white-space: nowrap; mask-image: linear-gradient(90deg, transparent, black 15%, black 85%, transparent); opacity: .5; }
  .load-ticker span { display: inline-block; font-size: 9px; letter-spacing: .16em; color: #a9c0d6; animation: ticker 16s linear infinite; }
  @keyframes ticker { from { transform: translateX(30%); } to { transform: translateX(-100%); } }
  @media (prefers-reduced-motion: reduce) { .lo, .lr-sweep, .lr-blip, .load-crest, .load-fill span, .load-ticker span { animation: none !important; } }
</style>
