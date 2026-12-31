<script lang="ts">
  import { t, fmtNum } from '../lib/i18n';
  import type { Lang } from '../lib/types';
  export let lang: Lang;
  export let data: any = null;
  export let loading = false;
  export let eventText: (e: any) => string;
  export let onClose: () => void;
  export let onVerify: () => void;
  const tr = (k: string) => t(lang, k);
</script>

<div class="replay-panel" data-testid="replay-panel">
  <div class="plans-panel-head">
    <span class="mini-title">{tr('replay')}</span>
    <button class="x-btn" on:click={onClose} aria-label={tr('close')}>×</button>
  </div>
  {#if loading}
    <div class="empty-note">{tr('loadingWorld')}</div>
  {:else if data}
    <div class="replay-summary">
      <span>{tr('tick')} <b>{fmtNum(data.tick, lang)}</b></span>
      <span>{tr('replayOrders')} <b>{fmtNum(data.orders_count, lang)}</b></span>
    </div>
    {#if data.matches_current !== undefined}
      <div class="replay-status" class:ok={data.matches_current} data-testid="replay-status">
        {data.matches_current ? tr('replayMatch') : tr('replayMismatch')}
      </div>
    {/if}
    <button class="small-btn" on:click={onVerify} data-testid="replay-verify">{tr('verifyReplay')}</button>
    <div class="mini-title">{tr('replayEvents')}</div>
    <div class="replay-list" data-testid="replay-list">
      {#each (data.events || []).slice(-12).reverse() as ev}
        <div class="mini-row"><span>{eventText(ev)}</span><b>{fmtNum(ev.tick, lang)}</b></div>
      {/each}
    </div>
  {:else}
    <div class="empty-note">{tr('none')}</div>
  {/if}
</div>
