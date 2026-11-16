<script lang="ts">
  // One line above the board saying which issues it shows, with a switch between the active sprint and everything. Renders
  // nothing when no sprint is running (the board then shows all work and there is nothing to choose between).
  import { boardScope } from '../stores/issueFilters';
  import { sprints } from '../stores/workspace';
  import { t } from '../i18n';

  $: active = $sprints.find((s) => s.state === 'active');
</script>

{#if active}
  <div class="scope-bar">
    <span class="scope-text">{$boardScope === 'sprint' ? $t('board.showingSprint', { name: active.name }) : $t('board.showingAll')}</span>
    <button type="button" class="scope-toggle" on:click={() => boardScope.update((v) => (v === 'sprint' ? 'all' : 'sprint'))}>
      {$boardScope === 'sprint' ? $t('board.showAllIssues') : $t('board.showSprintOnly')}
    </button>
  </div>
{/if}

<style>
  .scope-bar { display: flex; align-items: center; gap: 10px; padding: 8px 20px 0; font-size: var(--fs-sm); color: var(--text-3); }
  .scope-toggle { font: inherit; font-size: var(--fs-sm); font-weight: 600; color: var(--accent-strong); background: none; border: none; padding: 2px 4px; cursor: pointer; }
  .scope-toggle:hover { text-decoration: underline; }
  @media (max-width: 767px) { .scope-bar { padding: 8px 12px 0; } .scope-toggle { padding: 8px 4px; } }
</style>
