<script lang="ts">
  import { t } from '../lib/i18n';
  import type { Lang, PlayerView } from '../lib/types';
  export let lang: Lang;
  export let view: PlayerView;
  export let chatMessages: any[] = [];
  export let chatChannel: 'world' | 'alliance' = 'world';
  export let countryLabel: (cid: number) => string;
  export let onClose: () => void;
  export let onChannel: (ch: 'world' | 'alliance') => void;
  export let onSend: (text: string) => void;
  const tr = (k: string) => t(lang, k);
  let text = '';
  function send() { const v = text.trim(); if (!v) return; onSend(v); text = ''; }
  function key(e: KeyboardEvent) { if (e.key === 'Enter') send(); }
</script>

<div class="chat-panel" data-testid="chat-panel">
  <div class="plans-panel-head">
    <span class="mini-title">{tr('chat')}</span>
    <button class="x-btn" on:click={onClose} aria-label={tr('close')}>×</button>
  </div>
  <div class="chat-tabs">
    <button class:active={chatChannel === 'world'} on:click={() => onChannel('world')} data-testid="chat-tab-world">{tr('worldChat')}</button>
    <button class:active={chatChannel === 'alliance'} on:click={() => onChannel('alliance')} data-testid="chat-tab-alliance">{tr('allianceChat')}</button>
  </div>
  <div class="chat-messages" data-testid="chat-messages">
    {#if chatMessages.length === 0}
      <div class="empty-note">{tr('chatEmpty')}</div>
    {:else}
      {#each chatMessages.slice(-24) as m}
        <div class="chat-msg" class:mine={m.from === view.your_country}>
          <b>{countryLabel(m.from)}</b>
          <span>{m.text}</span>
        </div>
      {/each}
    {/if}
  </div>
  <div class="chat-input-row">
    <input type="text" maxlength="200" placeholder={tr('chatPlaceholder')} bind:value={text} data-testid="chat-input" on:keydown={key} />
    <button class="primary small-btn" on:click={send} data-testid="chat-send">{tr('send')}</button>
  </div>
</div>
