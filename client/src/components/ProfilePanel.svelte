<script lang="ts">
  import { t, fmtNum } from '../lib/i18n';
  import type { Lang, PlayerView } from '../lib/types';
  export let lang: Lang;
  export let view: PlayerView;
  export let data: any = null;
  export let loading = false;
  export let myCountryCid: number | null;
  export let myFlag: (cid: number | null) => string;
  export let onClose: () => void;
  const tr = (k: string) => t(lang, k);
</script>

<div class="profile-panel" data-testid="profile-panel">
  <div class="plans-panel-head">
    <span class="mini-title">{tr('profile')}</span>
    <button class="x-btn" on:click={onClose} aria-label={tr('close')}>×</button>
  </div>
  {#if loading}
    <div class="empty-note">{tr('loadingWorld')}</div>
  {:else if data}
    <div class="profile-head">
      <span class="sheet-flag">{myFlag(myCountryCid)}</span>
      <div class="grow"><b>{data.username}</b><small>{tr('rank')} {fmtNum(data.rank, lang)} · {tr('score')} {fmtNum(data.score, lang)}</small></div>
    </div>
    <div class="profile-stats">
      <span>{tr('provinces')} <b>{fmtNum(data.provinces_controlled, lang)}</b></span>
      <span>{tr('capitalsTaken')} <b>{fmtNum(data.capitals_taken, lang)}</b></span>
      <span>{tr('battlesWon')} <b>{fmtNum(data.battles_won, lang)}</b></span>
    </div>
    {#if data.coalition}
      <div class="coalition-chip" data-testid="profile-coalition">
        ⚠ {data.coalition.hegemon === view.your_country ? tr('hegemon') : tr('coalitionVs')}
      </div>
    {/if}
    <div class="mini-title">{tr('medals')}</div>
    <div class="medals-list" data-testid="medals-list">
      {#if !data.medals || data.medals.length === 0}
        <div class="empty-note">{tr('noMedals')}</div>
      {:else}
        {#each data.medals as m}
          <span class="medal-chip">🏅 {tr('medal_' + m)}</span>
        {/each}
      {/if}
    </div>
    <div class="mini-title">{tr('intelReports')}</div>
    <div class="intel-list" data-testid="intel-list">
      {#if !data.intel_reports || data.intel_reports.length === 0}
        <div class="empty-note">{tr('intelEmpty')}</div>
      {:else}
        {#each data.intel_reports.slice(-4) as r}
          <div class="intel-row"><b>{tr(r.mission)}</b><span>{lang === 'fa' ? r.text_fa : r.text_en}</span></div>
        {/each}
      {/if}
    </div>
    <div class="mini-title">{tr('seasonHistory')}</div>
    {#if !data.season_history || data.season_history.length === 0}
      <div class="empty-note">{tr('noHistory')}</div>
    {:else}
      {#each data.season_history as h}
        <div class="mini-row"><span>{tr('tick')} {fmtNum(h.season, lang)}</span><b>{fmtNum(h.top_score, lang)}</b></div>
      {/each}
    {/if}
  {:else}
    <div class="empty-note">{tr('none')}</div>
  {/if}
</div>
