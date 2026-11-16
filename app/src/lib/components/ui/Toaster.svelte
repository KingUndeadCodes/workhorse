<script lang="ts">
  import { flip } from 'svelte/animate';
  import { fly } from 'svelte/transition';
  import Icon from '../Icon.svelte';
  import { dismissToast, holdToast, releaseToast, toasts } from '../../stores/toast';
  import { dur } from '../../motion';
  import { t } from '../../i18n';
</script>

<div class="toaster">
  {#each $toasts as toast (toast.id)}
    <div
      class="toast {toast.kind}"
      role={toast.kind === 'error' ? 'alert' : 'status'}
      animate:flip={{ duration: dur(150) }}
      transition:fly={{ y: 16, duration: dur(180) }}
      on:mouseenter={() => holdToast(toast.id)}
      on:mouseleave={() => releaseToast(toast.id, toast.kind)}
    >
      <span class="mark"><Icon name={toast.kind === 'success' ? 'check' : toast.kind === 'error' ? 'x' : 'comment'} size={12} /></span>
      <span class="msg">{toast.message}</span>
      <button type="button" class="dismiss" aria-label={$t('common.close')} on:click={() => dismissToast(toast.id)}><Icon name="x" size={12} /></button>
    </div>
  {/each}
</div>

<style>
  .toaster {
    position: fixed; left: 50%; bottom: calc(20px + env(safe-area-inset-bottom)); transform: translateX(-50%); z-index: 900;
    display: flex; flex-direction: column; gap: 8px; align-items: center; width: max-content; max-width: calc(100vw - 32px);
    pointer-events: none;
  }
  .toast {
    pointer-events: auto; display: flex; align-items: center; gap: 10px; max-width: min(520px, 100%); padding: 10px 10px 10px 12px;
    background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: var(--r-md); box-shadow: var(--shadow-lg);
    font-size: var(--fs-sm); line-height: 1.4;
  }
  .toast.error { border-color: var(--critical); }
  .mark { flex: 0 0 auto; display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 50%; color: var(--text-2); background: var(--surface-sunken); }
  .error .mark { color: var(--critical); background: var(--critical-soft); }
  .success .mark { color: var(--success); background: var(--success-soft); }
  .msg { min-width: 0; overflow-wrap: anywhere; }
  .dismiss { flex: 0 0 auto; display: flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: var(--r-sm); color: var(--text-3); }
  .dismiss:hover { background: var(--surface-sunken); color: var(--text); }
  @media (max-width: 768px) {
    .toaster { bottom: calc(72px + env(safe-area-inset-bottom)); }
    .dismiss { width: 36px; height: 36px; }
  }
</style>
