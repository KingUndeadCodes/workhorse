<script lang="ts">
  import Icon from './Icon.svelte';
  import Button from './ui/Button.svelte';
  import NewIssueModal from './NewIssueModal.svelte';
  import { issueFiltersStore } from '../stores/issueFilters';
  import { currentProject } from '../stores/workspace';
  import { t } from '../i18n';

  /**
   * What the board shows in place of its lanes when there is nothing to put in them. `project` = this project has no
   * issues at all (invite the first one); `filtered` = it has issues, but the search or filters hide every one of them.
   */
  export let mode: 'project' | 'filtered';

  let creating = false;

  function clearAll() {
    issueFiltersStore.set({ query: '', assigneeIds: [], labelIds: [], priorities: [], issueTypeIds: [], statusIds: [] });
  }
</script>

<div class="empty" role="status">
  <div class="mark"><Icon name={mode === 'project' ? 'columns' : 'search'} size={22} /></div>
  {#if mode === 'project'}
    <h2>{$t('board.emptyProject.title', { name: $currentProject?.name ?? '' })}</h2>
    <p>{$t('board.emptyProject.body')}</p>
    <Button variant="primary" on:click={() => (creating = true)}><Icon name="plus" size={13} />{$t('board.emptyProject.cta')}</Button>
  {:else}
    <h2>{$t('board.noMatches.title')}</h2>
    <p>{$t('board.noMatches.body')}</p>
    <Button on:click={clearAll}>{$t('board.noMatches.cta')}</Button>
  {/if}
</div>

{#if creating}<NewIssueModal onClose={() => (creating = false)} />{/if}

<style>
  .empty {
    display: flex; flex-direction: column; align-items: center; text-align: center; gap: 8px;
    margin: 56px auto 0; padding: 40px 24px; max-width: 460px; border: 1px dashed var(--border); border-radius: var(--r-lg);
  }
  .mark { display: flex; align-items: center; justify-content: center; width: 48px; height: 48px; border-radius: 50%; background: var(--surface-sunken); color: var(--text-2); margin-bottom: 4px; }
  h2 { margin: 0; font-size: var(--fs-lg); font-weight: 700; color: var(--text); overflow-wrap: anywhere; }
  p { margin: 0 0 10px; font-size: var(--fs-sm); line-height: 1.55; color: var(--text-2); }
  @media (max-width: 768px) { .empty { margin: 32px 12px 0; } }
</style>
