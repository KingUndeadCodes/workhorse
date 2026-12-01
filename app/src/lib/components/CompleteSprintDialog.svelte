<script lang="ts">
  import type { Sprint } from '$domain';
  import { modalFocus } from '../actions/modalFocus';
  import Button from './ui/Button.svelte';
  import { completeSprint, doneStatusIds, issuesStore, sprints } from '../stores/workspace';
  import { t, tn } from '../i18n';

  /** Asks before a sprint is completed, says how much of it isn't done, and where that work should go. */
  export let sprint: Sprint;
  export let onClose: () => void;

  // Counted from every issue, not the filtered list: a search must not hide work that is about to be left behind.
  $: unfinished = $issuesStore.filter((i) => i.sprintId === sprint.id && !$doneStatusIds.has(i.statusId)).length;
  $: destinations = $sprints.filter((s) => s.id !== sprint.id && s.state !== 'closed');
  /** A sprint id, or '' for the backlog. */
  let moveTo = '';
  let busy = false;
  let error = '';

  async function confirm() {
    if (busy) return;
    busy = true;
    error = '';
    try {
      await completeSprint(sprint.id, moveTo || null);
      onClose();
    } catch (err) {
      error = err instanceof Error ? err.message : $t('errors.generic');
    } finally {
      busy = false;
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" on:click|self={onClose}>
  <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="complete-sprint-title" tabindex="-1" use:modalFocus={onClose} on:keydown|stopPropagation>
    <h2 id="complete-sprint-title">{$t('backlog.completeDialog.title', { name: sprint.name })}</h2>
    {#if unfinished > 0}
      <p>{$tn('backlog.completeDialog.unfinished', unfinished)}</p>
      <label class="field">
        <span>{$t('backlog.completeDialog.moveLabel')}</span>
        <select bind:value={moveTo} data-autofocus>
          <option value="">{$t('backlog.backlogLabel')}</option>
          {#each destinations as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
        </select>
      </label>
    {:else}
      <p>{$t('backlog.completeDialog.allDone')}</p>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <div class="actions">
      <Button variant="ghost" on:click={onClose}>{$t('common.cancel')}</Button>
      <Button variant="primary" disabled={busy} on:click={confirm}>{$t('backlog.completeSprintButton')}</Button>
    </div>
  </div>
</div>

<style>
  .backdrop { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; background: var(--backdrop); }
  .dialog { width: min(420px, calc(100vw - 32px)); max-height: calc(100vh - 32px); overflow-y: auto; display: flex; flex-direction: column; gap: 12px; padding: 20px; background: var(--surface); border-radius: var(--r-lg); box-shadow: var(--shadow-lg); }
  h2 { margin: 0; font-size: var(--fs-lg); font-weight: 700; color: var(--text); overflow-wrap: anywhere; }
  p { margin: 0; font-size: var(--fs-md); color: var(--text-2); line-height: 1.5; }
  .field { display: flex; flex-direction: column; gap: 5px; font-size: var(--fs-sm); color: var(--text-2); }
  select { font: inherit; font-size: var(--fs-md); color: var(--text); background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--r-md); padding: 8px 10px; }
  .error { color: var(--critical-text); font-size: var(--fs-sm); }
  .actions { display: flex; justify-content: flex-end; gap: 8px; }
  @media (max-width: 767px) {
    .backdrop { align-items: flex-end; }
    .dialog { width: 100%; border-radius: var(--r-lg) var(--r-lg) 0 0; padding: 18px 16px calc(18px + env(safe-area-inset-bottom)); }
  }
</style>
