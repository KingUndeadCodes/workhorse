<script lang="ts">
  import { fade, fly } from 'svelte/transition';
  import LabelPicker from './LabelPicker.svelte';
  import PriorityIcon from './PriorityIcon.svelte';
  import Select from './ui/Select.svelte';
  import { dur } from '../motion';
  import { createIssue, currentView, issueTypes, issuesStore, sprints, users, featureFlags } from '../stores/workspace';
  import { boardScope } from '../stores/issueFilters';
  import { epicsAmong, splitHumansAndAgents } from '../util';
  import { t } from '../i18n';

  export let onClose: () => void;

  let title = '';
  let issueTypeId = '';
  let priority: 'highest' | 'high' | 'medium' | 'low' | 'lowest' = 'medium';
  let assigneeIds: string[] = [];
  let labelIds: string[] = [];
  /** The epic the new issue is filed under, or '' for none. */
  let parentId = '';
  let submitting = false;
  let error = '';

  $: if (!issueTypeId && $issueTypes.length) issueTypeId = $issueTypes.find((t) => t.name === 'Story')?.id ?? $issueTypes[0].id;
  // An epic groups other issues, so it is not itself assigned, sprinted or filed under an epic; anything else can be filed under one.
  $: isEpic = $issueTypes.find((it) => it.id === issueTypeId)?.name === 'Epic';
  $: epics = epicsAmong($issuesStore, $issueTypes);
  $: if (isEpic) {
    parentId = '';
    assigneeIds = [];
  }
  // Agents can't be assignees — see IssueDrawer's "AI Agents" section, added after creation.
  $: ({ humans: humanUsers } = splitHumansAndAgents($users));

  function toggleAssignee(userId: string) {
    assigneeIds = assigneeIds.includes(userId) ? assigneeIds.filter((id) => id !== userId) : [...assigneeIds, userId];
  }

  async function submit() {
    if (!title.trim() || !issueTypeId || submitting) return;
    submitting = true;
    error = '';
    try {
      // From a board scoped to the running sprint, a new issue joins that sprint: with no sprint it would be filtered out of
      // the very board it was created from, and look as if creating it had failed.
      const activeSprint = !isEpic && $currentView === 'board' && $boardScope === 'sprint' ? $sprints.find((s) => s.state === 'active') : undefined;
      await createIssue({ title: title.trim(), issueTypeId, priority, assigneeIds, labelIds, ...(parentId ? { parentId } : {}), ...(activeSprint ? { sprintId: activeSprint.id } : {}) });
      onClose();
    } catch (err) {
      error = err instanceof Error ? err.message : $t('newIssueModal.failedCreate');
    } finally {
      submitting = false;
    }
  }
</script>

<div
  class="backdrop"
  transition:fade|global={{ duration: dur(150) }}
  role="button"
  tabindex="0"
  on:click={onClose}
  on:keydown={(e) => e.key === 'Escape' && onClose()}
>
  <div class="modal" transition:fly|global={{ y: 12, duration: dur(180) }} on:click|stopPropagation on:keydown|stopPropagation role="dialog" aria-modal="true" aria-label={$t('newIssueModal.title')} tabindex="-1">
    <h2 class="modal-title">{$t('newIssueModal.title')}</h2>
    <form on:submit|preventDefault={submit}>
      <label class="field">
        <span>{$t('newIssueModal.titleFieldLabel')}</span>
        <input type="text" bind:value={title} placeholder={$t('newIssueModal.titlePlaceholder')} />
      </label>
      <div class="row">
        <label class="field">
          <span>{$t('newIssueModal.typeLabel')}</span>
          <select bind:value={issueTypeId}>
            {#each $issueTypes as issueType (issueType.id)}<option value={issueType.id}>{issueType.name}</option>{/each}
          </select>
        </label>
        {#if $featureFlags.priority}
          <div class="field">
            <span>{$t('newIssueModal.priorityLabel')}</span>
            <Select
              ariaLabel={$t('newIssueModal.priorityLabel')}
              value={priority}
              options={['highest', 'high', 'medium', 'low', 'lowest'].map((p) => ({ value: p, label: $t(`common.priority.${p}`) }))}
              onChange={(v) => (priority = v as typeof priority)}
              tone="height:38px;background:var(--surface-2);border-color:var(--border);padding:0 10px;font-size:var(--fs-md);font-weight:400"
            >
              <svelte:fragment slot="icon" let:option><PriorityIcon priority={option.value} /></svelte:fragment>
            </Select>
          </div>
        {/if}
      </div>
      {#if !isEpic && epics.length}
        <label class="field">
          <span>{$t('issueDrawer.epicLabel')}</span>
          <select bind:value={parentId}>
            <option value="">{$t('issueDrawer.noEpic')}</option>
            {#each epics as epic (epic.id)}<option value={epic.id}>{epic.title}</option>{/each}
          </select>
        </label>
      {/if}
      {#if !isEpic}
      <label class="field">
        <span>{$t('newIssueModal.assigneesLabel')}</span>
        <div class="assignee-checks">
          {#each humanUsers as u (u.id)}
            <label class="assignee-check">
              <input type="checkbox" checked={assigneeIds.includes(u.id)} on:change={() => toggleAssignee(u.id)} />
              {u.displayName}
            </label>
          {/each}
        </div>
      </label>
      {/if}
      {#if $featureFlags.labels}
        <div class="field">
          <span>{$t('issueDrawer.labelsLabel')}</span>
          <LabelPicker selectedIds={labelIds} onChange={(ids) => (labelIds = ids)} onManage={onClose} />
        </div>
      {/if}
      {#if error}<p class="error">{error}</p>{/if}
      <div class="actions">
        <button type="button" class="btn ghost" on:click={onClose}>{$t('common.cancel')}</button>
        <button type="submit" class="btn primary" disabled={!title.trim() || submitting}>{submitting ? $t('newIssueModal.creatingButton') : $t('newIssueModal.createButton')}</button>
      </div>
    </form>
  </div>
</div>

<style>
  .backdrop { position: fixed; inset: 0; background: var(--backdrop); display: flex; align-items: center; justify-content: center; z-index: 50; }
  .modal { width: min(420px, calc(100vw - 32px)); max-height: calc(100vh - 32px); overflow-y: auto; overscroll-behavior: contain; background: var(--surface); border-radius: var(--r-lg); box-shadow: var(--shadow-lg); padding: 20px; }
  .modal-title { font-size: var(--fs-lg); font-weight: 700; color: var(--text); margin: 0 0 14px; }
  form { display: flex; flex-direction: column; gap: 12px; }
  .row { display: flex; gap: 12px; }
  .row .field { flex: 1; }
  .field { display: flex; flex-direction: column; gap: 5px; font-size: var(--fs-xs); font-weight: 600; color: var(--text-3); text-transform: uppercase; letter-spacing: .04em; }
  .field input, .field select {
    font: inherit; font-size: var(--fs-md); text-transform: none; font-weight: 400; color: var(--text);
    background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--r-md); padding: 8px 10px;
  }
  .error { color: var(--critical); font-size: var(--fs-sm); margin: 0; }
  .assignee-checks { display: flex; flex-wrap: wrap; gap: 8px; max-height: 100px; overflow-y: auto; }
  .assignee-check { display: flex; align-items: center; gap: 5px; font-size: var(--fs-sm); font-weight: 400; text-transform: none; color: var(--text); }
  .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }

  @media (max-width: 640px) {
    /* Anchored to the bottom instead of centered — leaves room above for the on-screen
       keyboard and reads as a native mobile sheet rather than a shrunk desktop dialog. */
    .backdrop { align-items: flex-end; }
    .modal { width: 100%; max-height: calc(100vh - 60px); border-radius: var(--r-lg) var(--r-lg) 0 0; padding: 18px 16px calc(18px + env(safe-area-inset-bottom)); }
    .modal-title { font-size: var(--fs-lg); }
    .row { flex-direction: column; gap: 12px; }
    .field input, .field select { padding: 10px 12px; }
    .assignee-check { font-size: var(--fs-md); padding: 2px 0; }
  }
</style>
