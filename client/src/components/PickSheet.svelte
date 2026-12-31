<script lang="ts">
  import { t, fmtNum, countryName } from '../lib/i18n';
  import type { Lang } from '../lib/types';
  import { iconSvg } from '../lib/icons';

  export let lang: Lang;
  export let pickedCountry: any;
  export let pickedTaken = false;
  export let pickError = '';
  export let picking = false;
  export let freeSuggestions: any[] = [];
  export let pickCid: number | null = null;
  export let onPick: () => void;
  export let onClose: () => void;
  export let onSuggestion: (cid: number) => void;
  const tr = (k: string) => t(lang, k);
</script>

<aside class="sheet pick-sheet live-sheet" data-testid="pick-sheet">
  <div class="pick-aurora" aria-hidden="true"></div>
  <div class="sheet-head pick-head">
    <span class="pick-crest">{@html iconSvg('fortification')}</span>
    <div class="grow">
      <b class="sheet-title">{countryName(pickedCountry, lang)}</b>
      <small class="sheet-sub">{pickedCountry.id} · {fmtNum(pickedCountry.provinceCount, lang)} {tr('provinces')} · {tr('military')} {fmtNum(pickedCountry.military, lang)}</small>
    </div>
    <button class="close-btn" on:click={onClose} aria-label={tr('close')} data-testid="close-sheet">×</button>
  </div>
  <div class="sheet-body pick-body">
    <div class="pick-status" class:taken={pickedTaken} class:free={!pickedTaken}>
      <span class="status-orb"></span>
      <div><b>{pickedTaken ? tr('pickTaken') : tr('pickAvailable')}</b>{#if pickedTaken}<small>{tr('pickTakenSolution')}</small>{/if}</div>
    </div>
    {#if pickedTaken}
      <div class="pick-taken-note" role="alert">{tr('pickTakenSolution')}</div>
    {:else}
      <div class="pick-stats pick-stats-rich">
        <div><small>{tr('provinces')}</small><b>{fmtNum(pickedCountry.provinceCount, lang)}</b></div>
        <div><small>{tr('military')}</small><b>{fmtNum(pickedCountry.military, lang)}</b></div>
        <div><small>{tr('population')}</small><b>{fmtNum(pickedCountry.pop, lang)}</b></div>
        <div><small>{tr('score')}</small><b>{fmtNum(pickedCountry.gdp, lang)}</b></div>
      </div>
    {/if}
    {#if pickError}<div class="form-error pick-error" role="alert" data-testid="pick-error">{pickError}</div>{/if}
    <button class="primary big-btn live-pick-btn" on:click={onPick} disabled={picking || pickedTaken} data-testid="pick-country-btn">
      <span>{picking ? tr('picking') : tr('pickThisCountry')}</span>
      {#if !pickedTaken && !picking}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>{/if}
    </button>
    {#if freeSuggestions.length}
      <div class="pick-suggest">
        <div class="mini-title">{tr('pickSuggested')}</div>
        <div class="suggest-row">
          {#each freeSuggestions as s}
            <button class="suggest-chip" class:active={pickCid === s.i} on:click={() => onSuggestion(s.i)}>
              <b>{lang === 'fa' ? s.c.fa : s.c.name}</b>
              <small>{fmtNum(s.c.provinceCount, lang)} {tr('provinces')}</small>
            </button>
          {/each}
        </div>
      </div>
    {/if}
  </div>
</aside>
