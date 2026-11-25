<script lang="ts">
  import Icon from './Icon.svelte';
  import Button from './ui/Button.svelte';
  import NewIssueModal from './NewIssueModal.svelte';
  import { resetFilters } from '../stores/issueFilters';
  import { currentProject } from '../stores/workspace';
  import { t } from '../i18n';

  /**
   * What the board shows in place of its lanes when there is nothing to put in them. `project` = this project has no
   * issues at all (invite the first one); `filtered` = it has issues, but the search or filters hide every one of them.
   */
  export let mode: 'project' | 'filtered';

  let creating = false;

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
    <Button on:click={resetFilters}>{$t('board.noMatches.cta')}</Button>
  {/if}
</div>

{#if creating}<NewIssueModal onClose={() => (creating = false)} />{/if}

<style>
  /* Fills what the board has left (both boards are a column with room to spare) and centres its content, so an empty board reads as
     one deliberate screen instead of a small card lost in the top corner. The min-height keeps it a card on a short window. */
  .empty {
    display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 8px;
    flex: 1 1 auto; min-height: 260px; margin: 16px 0 0; padding: 40px 24px; box-sizing: border-box;
    border: 1px dashed var(--border); border-radius: var(--r-lg);
  }
  .mark { display: flex; align-items: center; justify-content: center; width: 48px; height: 48px; border-radius: 50%; background: var(--surface-sunken); color: var(--text-2); margin-bottom: 4px; }
  h2 { margin: 0; font-size: var(--fs-lg); font-weight: 700; color: var(--text); overflow-wrap: anywhere; }
  p { margin: 0 0 10px; max-width: 420px; font-size: var(--fs-sm); line-height: 1.55; color: var(--text-2); }
  @media (max-width: 768px) { .empty { margin-top: 12px; } }
</style>
