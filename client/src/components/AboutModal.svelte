<script lang="ts">
  import { t, fmtNum } from '../lib/i18n';
  import type { Lang, WorldData } from '../lib/types';
  export let lang: Lang;
  export let world: WorldData | null = null;
  export let appVersion: string;
  export let colorBlind = false;
  export let reduceMotionUI = false;
  export let onClose: () => void;
  export let onToggleColorBlind: () => void;
  export let onToggleReducedMotion: () => void;
  export let onInstall: () => void;
  export let onShare: () => void;
  const tr = (k: string) => t(lang, k);
</script>

<div class="modal-backdrop" on:click|self={onClose} role="presentation">
  <div class="modal" role="dialog" aria-label={tr('about')}>
    <button class="close-btn modal-close" on:click={onClose} aria-label={tr('close')}>×</button>
    <h2>{tr('about')}</h2>
    <p>{tr('attribution')}</p>
    <p class="small muted">{tr('creator')} · v{appVersion}</p>
    <div class="a11y-row">
      <button class="small-btn" class:active={colorBlind} on:click={onToggleColorBlind} data-testid="colorblind-toggle">{tr('colorBlind')}: {colorBlind ? tr('on') : tr('off')}</button>
      <button class="small-btn" class:active={reduceMotionUI} on:click={onToggleReducedMotion} data-testid="reduced-motion-toggle">{tr('reducedMotion')}: {reduceMotionUI ? tr('on') : tr('off')}</button>
    </div>
    <p class="small muted">{tr('shortcutsHelp')}</p>
    <button class="small-btn install-btn" on:click={onInstall} data-testid="install-app">{tr('installApp')}</button>
    <button class="primary big-btn" on:click={onShare} data-testid="share-map">{tr('shareMap')}</button>
    {#if world}
      <div class="about-stats">
        <span><b>{fmtNum(world.meta.countries.length, lang)}</b> {tr('countries')}</span>
        <span><b>{fmtNum(world.meta.provinces.length || world.meta.counts.provinces || 0, lang)}</b> {tr('provinces')}</span>
        <span><b>{fmtNum(world.graph.straits.length || world.meta.counts.straits || 0, lang)}</b> {tr('straits')}</span>
      </div>
    {/if}
  </div>
</div>
