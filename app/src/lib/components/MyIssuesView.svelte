<script lang="ts">
  import { onMount } from 'svelte';
  import type { Issue } from '$domain';
  import IssueCard from './IssueCard.svelte';
  import { fetchAssignedToMe } from '../api';
  import { currentProjectId, currentView, projects, selectedIssueId, statusCategories, switchProject, workflow } from '../stores/workspace';
  import { t } from '../i18n';

  let issues: Issue[] = [];
  let loaded = false;

  onMount(async () => {
    issues = await fetchAssignedToMe();
    loaded = true;
  });

  $: doneStatusIds = new Set(
    ($workflow?.statuses ?? [])
      .filter((s) => $statusCategories.find((c) => c.id === s.categoryId)?.type === 'done')
      .map((s) => s.id),
  );

  const RANK = { inProgress: 0, todo: 1, done: 2 };

  // One group per status that has something in it: work under way first, then what hasn't started, each in workflow order.
  $: groups = ($workflow?.statuses ?? [])
    .map((status) => ({ status, type: $statusCategories.find((c) => c.id === status.categoryId)?.type ?? 'todo', issues: issues.filter((i) => i.statusId === status.id) }))
    .filter((group) => group.issues.length > 0)
    .sort((a, b) => RANK[a.type] - RANK[b.type]);
  // An issue whose status isn't in the workflow (not loaded yet, say) is still listed.
  $: ungrouped = issues.filter((i) => !groups.some((g) => g.status.id === i.statusId));
  $: projectNames = new Map($projects.map((p) => [p.id, p.name]));

  /** Same "switch project if needed, then select the issue" logic as NotificationBell.svelte's openNotification — issues here can belong to any project, not just the currently-selected one. */
  async function openIssue(issueId: string) {
    const issue = issues.find((i) => i.id === issueId);
    if (!issue) return;
    if (issue.projectId !== $currentProjectId) await switchProject(issue.projectId);
    $currentView = 'board';
    $selectedIssueId = issue.id;
  }
</script>

<div class="my-issues-view">
  <div class="header">
    <h1>{$t('myIssues.title')}</h1>
  </div>

  {#if !loaded}
    <p class="empty">{$t('myIssues.loading')}</p>
  {:else if issues.length === 0}
    <p class="empty">{$t('myIssues.empty')}</p>
  {:else}
    {#each groups as group (group.status.id)}
      <section class="group">
        <h2><span class="status-dot" class:progress={group.type === 'inProgress'} class:done={group.type === 'done'}></span>{group.status.name}<span class="count">{group.issues.length}</span></h2>
        <div class="list">
          {#each group.issues as issue (issue.id)}
            <IssueCard {issue} variant="row" showDueDate projectName={projectNames.get(issue.projectId) ?? ''} selected={issue.id === $selectedIssueId} onSelect={openIssue} {doneStatusIds} />
          {/each}
        </div>
      </section>
    {/each}
    {#if ungrouped.length}
      <div class="list">
        {#each ungrouped as issue (issue.id)}
          <IssueCard {issue} variant="row" showDueDate projectName={projectNames.get(issue.projectId) ?? ''} selected={issue.id === $selectedIssueId} onSelect={openIssue} {doneStatusIds} />
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .my-issues-view { flex: 1; overflow-y: auto; padding: 28px 32px; width: 100%; max-width: 1160px; box-sizing: border-box; }
  .header { margin-bottom: 22px; }
  h1 { font-size: var(--fs-xl); font-weight: 700; color: var(--text); margin: 0; }
  .group { margin-bottom: 22px; }
  h2 { display: flex; align-items: center; gap: 8px; margin: 0 0 8px; font-size: var(--fs-md); font-weight: 700; color: var(--text); }
  .status-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--text-3); }
  .status-dot.progress { background: var(--info); }
  .status-dot.done { background: var(--success); }
  .count { font-weight: 500; font-size: var(--fs-sm); color: var(--text-3); }
  /* The same bordered list of rows as the backlog. On a phone each row is a card of its own. */
  .list { display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); overflow: hidden; }
  .empty { font-size: var(--fs-sm); color: var(--text-3); margin: 0; }

  @media (max-width: 767px) {
    .my-issues-view { padding: 16px; }
    .list { gap: 8px; background: none; border: none; border-radius: 0; overflow: visible; }
  }
</style>
