<script lang="ts">
  import Icon from './Icon.svelte';
  import Avatar from './Avatar.svelte';
  import AgentForm from './AgentForm.svelte';
  import CollapsibleHint from './CollapsibleHint.svelte';
  import { agentRuns, agents, fieldDefinitions, issuesStore, users, workflow } from '../stores/workspace';
  import * as api from '../api';
  import { agentRunStatusLabel, describeAutomationAction, formatRelativeDate, formatTokenCount, recentRunsForAgent, totalTokensForAgent } from '../util';
  import { locale, t, tn } from '../i18n';
  import type { Agent, AgentRun, AutomationAction, EventType } from '$domain';

  $: pendingRuns = $agentRuns.filter((r) => r.status === 'awaitingApproval');

  let availableRuntimes: string[] = [];
  api.listAgentRuntimes().then((r) => {
    availableRuntimes = r;
    refreshRuntimeHealth();
  });

  type RuntimeHealth = { ok: boolean; detail?: string } | 'loading';
  let runtimeHealth: Record<string, RuntimeHealth> = {};

  function refreshRuntimeHealth() {
    for (const id of availableRuntimes) {
      runtimeHealth[id] = 'loading';
      api
        .checkAgentRuntimeHealth(id)
        .then((result) => (runtimeHealth = { ...runtimeHealth, [id]: result }))
        .catch((err) => (runtimeHealth = { ...runtimeHealth, [id]: { ok: false, detail: err instanceof Error ? err.message : String(err) } }));
    }
  }

  let expandedAgentId: string | null = null;
  function toggleExpanded(userId: string) {
    expandedAgentId = expandedAgentId === userId ? null : userId;
  }

  // Collapsed by default — most visits to this tab are to check on or edit an existing agent,
  // not to create one, so the long create form shouldn't be the first thing taking up space.
  let showNewAgentForm = false;

  async function toggleAgent(userId: string, enabled: boolean) {
    const agent = await api.updateAgent(userId, { enabled });
    agents.update((l) => l.map((a) => (a.userId === userId ? agent : a)));
  }

  async function createAgent(values: Omit<Agent, 'userId' | 'workspaceId' | 'projectId' | 'enabled' | 'createdAt'>) {
    const { agent, user } = await api.createAgent(values);
    agents.update((l) => [...l, agent]);
    // Without this, the new agent is invisible to assignee pickers and @mention autocomplete
    // (both read `users`, not `agents`) until the next full reload.
    users.update((l) => [...l, user]);
    showNewAgentForm = false;
  }

  async function saveAgent(userId: string, values: Omit<Agent, 'userId' | 'workspaceId' | 'projectId' | 'enabled' | 'createdAt'>) {
    const agent = await api.updateAgent(userId, values);
    agents.update((l) => l.map((a) => (a.userId === userId ? agent : a)));
    // PATCH /agents/:userId keeps User.displayName in sync with Agent.name server-side, but that
    // updated User row isn't part of this response — mirror the rename here too, or every other
    // surface reading `users` (chips, comment authors, @mentions) stays stale until next reload.
    users.update((l) => l.map((u) => (u.id === userId ? { ...u, displayName: agent.name } : u)));
    expandedAgentId = null;
  }

  async function approveRun(id: string) {
    const { run } = await api.approveAgentRun(id);
    agentRuns.update((l) => l.map((r) => (r.id === id ? run : r)));
  }
  async function rejectRun(id: string) {
    const { run } = await api.rejectAgentRun(id);
    agentRuns.update((l) => l.map((r) => (r.id === id ? run : r)));
  }

  function recentRunsFor(agentUserId: string): AgentRun[] {
    return recentRunsForAgent(agentUserId, $agentRuns);
  }

  function totalTokensFor(agentUserId: string): number {
    return totalTokensForAgent(agentUserId, $agentRuns);
  }

  $: statusLabel = (status: AgentRun['status']) => agentRunStatusLabel(status, $t);

  const emptyDraft = () => ({
    name: '',
    description: '',
    runtime: 'ollama',
    model: 'llama3.1',
    contextScope: 'ticket' as Agent['contextScope'],
    eventFilter: ['issue.created'] as EventType[],
    allowedActionTypes: ['addComment'] as AutomationAction['type'][],
    approvalPolicy: { mode: 'autoApplyAll' as const },
    budget: {},
    ignoreSelfTriggeredEvents: true,
  });
</script>

{#if availableRuntimes.length}
  <div class="subsection-label">
    {$t('agentsSettings.runtimeStatusLabel')}
    <button type="button" class="refresh-btn" on:click={refreshRuntimeHealth}>{$t('agentsSettings.refreshRuntimeStatus')}</button>
  </div>
  <div class="runtime-status-list">
    {#each availableRuntimes as id}
      {@const health = runtimeHealth[id]}
      <div class="runtime-status-row">
        <span class="status-dot" class:ok={health !== 'loading' && health?.ok} class:bad={health !== 'loading' && health && !health.ok}></span>
        <span class="runtime-id mono">{id}</span>
        <span class="runtime-detail">
          {#if health === 'loading' || health === undefined}
            {$t('agentsSettings.checkingRuntimeStatus')}
          {:else if health.ok}
            {$t('agentsSettings.runtimeHealthy')}
          {:else}
            {$t('agentsSettings.runtimeUnreachable', { detail: health.detail ?? '' })}
          {/if}
        </span>
      </div>
    {/each}
  </div>
{/if}

{#if pendingRuns.length}
  <div class="subsection-label">{$t('agentsSettings.awaitingApproval')}</div>
  <div class="pending-list">
    {#each pendingRuns as run (run.id)}
      {@const agent = $agents.find((a) => a.userId === run.agentUserId)}
      {@const runIssue = $issuesStore.find((i) => i.id === run.issueId)}
      <div class="pending-card">
        <div class="pending-head">
          <Avatar userId={run.agentUserId} name={agent?.name ?? run.agentUserId} kind="agent" size={20} />
          <span class="agent-name">{agent?.name ?? run.agentUserId}<span class="ai-badge">{$t('agentsSettings.aiBadge')}</span></span>
          {#if runIssue}<span class="issue-key mono">{runIssue.key}</span>{/if}
          <span class="run-time">{formatRelativeDate(run.startedAt, $t, $tn, $locale)}</span>
        </div>
        {#if run.rationale}<p class="rationale">{run.rationale}</p>{/if}
        {#if run.proposedActions.length}
          <ul class="proposed-actions">
            {#each run.proposedActions as action}
              <li>{describeAutomationAction(action, { workflow: $workflow, users: $users, fieldDefinitions: $fieldDefinitions }, $t)}</li>
            {/each}
          </ul>
        {/if}
        <div class="pending-actions">
          <button class="text-btn" on:click={() => approveRun(run.id)}>{$t('agentsSettings.approveButton')}</button>
          <button class="text-btn danger" on:click={() => rejectRun(run.id)}>{$t('agentsSettings.rejectButton')}</button>
        </div>
      </div>
    {/each}
  </div>
{/if}

<div class="subsection-label">{$t('agentsSettings.agentsLabel')}</div>
<CollapsibleHint storageKey="agents" text={$t('agentsSettings.hint')} />

{#if $agents.length === 0}
  <div class="empty-state">
    <Icon name="robot" size={28} />
    <p>{$t('agentsSettings.noAgentsYet')}</p>
  </div>
{:else}
  <div class="agent-list">
    {#each $agents as agent (agent.userId)}
      <div class="agent-card">
        <div
          class="agent-card-head"
          role="button"
          tabindex="0"
          on:click={() => toggleExpanded(agent.userId)}
          on:keydown={(e) => e.key === 'Enter' && toggleExpanded(agent.userId)}
        >
          <span class="avatar-ring"><Avatar userId={agent.userId} name={agent.name} kind="agent" size={30} /></span>
          <div class="agent-info">
            <span class="agent-name">{agent.name}<span class="ai-badge">{$t('agentsSettings.aiBadge')}</span><span class="status-dot" class:enabled={agent.enabled}></span></span>
            <span class="agent-instructions">{agent.description ?? ''}</span>
          </div>
          <span class="model-chip mono" title={agent.model}>{agent.model}</span>
          {#if totalTokensFor(agent.userId) > 0}
            <span class="model-chip mono" title={$t('agentsSettings.totalTokensTitle')}>{formatTokenCount(totalTokensFor(agent.userId))} tok</span>
          {/if}
          <span class="head-controls">
            <label class="toggle">
              <input
                type="checkbox"
                checked={agent.enabled}
                on:click|stopPropagation
                on:change={(e) => toggleAgent(agent.userId, (e.target as HTMLInputElement).checked)}
              />{$t('settings.enabledLabel')}
            </label>
            <Icon name={expandedAgentId === agent.userId ? 'chevup' : 'chevdown'} size={12} />
          </span>
        </div>

        {#if expandedAgentId === agent.userId}
          {@const recent = recentRunsFor(agent.userId)}
          <div class="agent-card-body">
            <AgentForm
              {availableRuntimes}
              initial={{
                name: agent.name,
                description: agent.description ?? '',
                runtime: agent.runtime,
                model: agent.model,
                contextScope: agent.contextScope,
                eventFilter: Array.isArray(agent.eventFilter) ? agent.eventFilter : [],
                allowedActionTypes: agent.allowedActionTypes,
                approvalPolicy: agent.approvalPolicy,
                budget: agent.budget,
                ignoreSelfTriggeredEvents: agent.ignoreSelfTriggeredEvents,
              }}
              submitLabel={$t('agentsSettings.saveButton')}
              onSubmit={(values) => saveAgent(agent.userId, values)}
              onCancel={() => (expandedAgentId = null)}
            />

            {#if recent.length}
              <div class="subsection-label">{$t('agentsSettings.recentActivity')}</div>
              <div class="run-list">
                {#each recent as run (run.id)}
                  <div class="run-row">
                    <span class="run-status status-{run.status}">{statusLabel(run.status)}</span>
                    <span class="run-summary">
                      {run.proposedActions.length ? run.proposedActions.map((a) => describeAutomationAction(a, { workflow: $workflow, users: $users, fieldDefinitions: $fieldDefinitions }, $t)).join('; ') : '—'}
                    </span>
                    {#if run.tokenUsage}<span class="run-tokens mono">{formatTokenCount(run.tokenUsage)} tok</span>{/if}
                    <span class="run-time">{formatRelativeDate(run.startedAt, $t, $tn, $locale)}</span>
                  </div>
                  {#if run.failureReason}<p class="failure-reason">{run.failureReason}</p>{/if}
                {/each}
              </div>
            {/if}
          </div>
        {/if}
      </div>
    {/each}
  </div>
{/if}

<div class="subsection-label">{$t('agentsSettings.newAgentSectionLabel')}</div>
<div class="new-agent-panel">
  <div
    class="new-agent-head"
    role="button"
    tabindex="0"
    on:click={() => (showNewAgentForm = !showNewAgentForm)}
    on:keydown={(e) => e.key === 'Enter' && (showNewAgentForm = !showNewAgentForm)}
  >
    <span class="new-agent-icon"><Icon name="plus" size={14} /></span>
    <div class="new-agent-info">
      <div class="new-agent-title">{$t('agentsSettings.addAgentLabel')}</div>
      <p class="new-agent-hint">{$t('agentsSettings.newAgentHint')}</p>
    </div>
    <Icon name={showNewAgentForm ? 'chevup' : 'chevdown'} size={12} />
  </div>
  {#if showNewAgentForm}
    <div class="new-agent-body">
      <AgentForm {availableRuntimes} initial={emptyDraft()} submitLabel={$t('agentsSettings.addAgentButton')} onSubmit={createAgent} onCancel={() => (showNewAgentForm = false)} />
    </div>
  {/if}
</div>

<style>
  .subsection-label { font-size: var(--fs-xs); font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--text-2); margin: 18px 0 8px; }
  .subsection-label:first-child { margin-top: 0; }

  .ai-badge {
    display: inline-flex; align-items: center; font-size: var(--fs-xs); font-weight: 700; letter-spacing: .03em;
    color: var(--agent-text); background: var(--agent-accent-soft); border-radius: var(--r-sm); padding: 1px 5px; margin-left: 6px;
  }

  .empty-state {
    display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; color: var(--text-3);
    border: 1px dashed var(--border); border-radius: var(--r-md); padding: 28px 16px; margin-bottom: 16px;
  }
  .empty-state p { margin: 0; font-size: var(--fs-sm); max-width: 280px; }

  .agent-list { display: flex; flex-direction: column; gap: 8px; margin-bottom: 20px; }

  /* Same card language as .agent-card below — reads as "one more of these," just the create
     form instead of an existing agent — rather than the form floating loose under a label.
     Collapsed by default (see showNewAgentForm), same click-to-expand head as an agent card. */
  .new-agent-panel { background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--r-md); overflow: hidden; }
  .new-agent-head { display: flex; align-items: center; gap: 10px; padding: 12px 14px; cursor: pointer; }
  .new-agent-head:hover { background: var(--surface-sunken); }
  .new-agent-info { flex: 1; min-width: 0; }
  .new-agent-icon {
    display: flex; align-items: center; justify-content: center; flex: 0 0 auto; width: 26px; height: 26px;
    border-radius: 50%; background: var(--accent-soft); color: var(--accent-strong);
  }
  .new-agent-title { font-size: var(--fs-md); font-weight: 600; color: var(--text); }
  .new-agent-hint { font-size: var(--fs-xs); color: var(--text-3); margin: 2px 0 0; }
  .new-agent-body { padding: 4px 14px 16px; border-top: 1px solid var(--border); }
  .new-agent-body :global(.agent-form) { margin-top: 12px; }
  .agent-card { background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--r-md); overflow: hidden; }
  /* The row wraps when it is tight: the model and token chips drop to a line of their own instead of squeezing the name into a sliver and drawing over it. */
  .agent-card-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; width: 100%; text-align: left; padding: 10px 12px; cursor: pointer; }
  .agent-card-head:hover { background: var(--surface-sunken); }
  .avatar-ring { display: flex; padding: 3px; border-radius: 50%; background: var(--agent-accent-soft); flex: 0 0 auto; }
  /* The enabled switch and the chevron move as one, so a wrapped row never leaves the chevron on a line by itself. */
  .head-controls { display: flex; align-items: center; gap: 12px; flex: 0 0 auto; margin-left: auto; }
  .agent-info { flex: 1 1 120px; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .agent-name { display: flex; align-items: center; font-size: var(--fs-sm); font-weight: 600; color: var(--text); }
  .agent-instructions { font-size: var(--fs-xs); color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .status-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--text-3); margin-left: 8px; flex: 0 0 auto; }
  .status-dot.enabled, .status-dot.ok { background: var(--success); }
  .status-dot.bad { background: var(--critical); }
  .runtime-status-list { display: flex; flex-direction: column; gap: 4px; margin-bottom: 4px; }
  .runtime-status-row { display: flex; align-items: center; gap: 8px; font-size: var(--fs-sm); padding: 2px 0; }
  .runtime-status-row .status-dot { margin-left: 0; }
  .runtime-id { color: var(--text); font-weight: 600; }
  .runtime-detail { color: var(--text-3); }
  .refresh-btn { font-size: var(--fs-xs); font-weight: 600; color: var(--text-3); text-transform: none; letter-spacing: normal; margin-left: 8px; }
  .refresh-btn:hover { color: var(--text); }
  .model-chip { font-size: var(--fs-xs); color: var(--text-2); background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-pill); padding: 3px 9px; flex: 0 1 auto; min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .toggle { display: flex; align-items: center; gap: 5px; font-size: var(--fs-xs); color: var(--text-3); white-space: nowrap; flex: 0 0 auto; }
  .agent-card-body { padding: 4px 14px 16px; border-top: 1px solid var(--border); }
  .agent-card-body :global(.agent-form) { margin-top: 12px; }

  .pending-list { display: flex; flex-direction: column; gap: 8px; margin-bottom: 20px; }
  .pending-card { background: var(--warning-soft); border: 1px solid var(--border); border-radius: var(--r-md); padding: 10px 12px; }
  .pending-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .issue-key { font-size: var(--fs-xs); color: var(--text-2); background: var(--surface); border-radius: var(--r-sm); padding: 1px 6px; }
  .run-tokens { font-size: var(--fs-xs); color: var(--text-3); white-space: nowrap; flex: 0 0 auto; }
  .run-time { font-size: var(--fs-xs); color: var(--text-3); margin-left: auto; white-space: nowrap; }
  .rationale { font-size: var(--fs-sm); color: var(--text-2); margin: 6px 0 0; }
  .proposed-actions { margin: 6px 0 0; padding-left: 18px; font-size: var(--fs-sm); color: var(--text-2); }
  .pending-actions { display: flex; gap: 12px; margin-top: 8px; }
  .text-btn { font-size: var(--fs-sm); font-weight: 600; color: var(--accent-strong); }
  .text-btn.danger { color: var(--critical-text); }

  .run-list { display: flex; flex-direction: column; gap: 4px; }
  .run-row { display: flex; align-items: center; gap: 10px; font-size: var(--fs-sm); padding: 5px 0; }
  .run-status { font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: .03em; border-radius: var(--r-sm); padding: 2px 7px; flex: 0 0 auto; }
  .run-status.status-applied { color: var(--success); background: var(--success-soft); }
  .run-status.status-rejected { color: var(--text-3); background: var(--surface); }
  .run-status.status-failed { color: var(--critical); background: var(--critical-soft); }
  .run-status.status-pending, .run-status.status-awaitingApproval { color: var(--warning); background: var(--warning-soft); }
  .run-summary { color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
  .failure-reason { font-size: var(--fs-xs); color: var(--critical); margin: 0 0 4px; }

  @media (max-width: 767px) {
    /* .agent-card-head packs avatar/name/model-chip/token-chip/toggle/chevron into one row —
       fine with a mouse's precision and a wide desktop panel, but too many small tap targets
       crammed together on a phone. Wrapping instead of truncating harder keeps every control
       reachable rather than hiding the ones that lose the squeeze. */
    .agent-card-head { flex-wrap: wrap; padding: 13px 12px; gap: 8px 10px; }
    .agent-name { font-size: var(--fs-md); }
    /* .agent-info still shares its wrap "line" with the avatar unless forced to the full row
       width — otherwise it flex-shrinks to a sliver next to the avatar and its now-`normal`
       white-space wraps the description one character per line. */
    .agent-info { flex-basis: 100%; }
    .agent-instructions { white-space: normal; }
    .model-chip { font-size: var(--fs-xs); padding: 4px 10px; }
    .toggle { font-size: var(--fs-sm); }
    .toggle input[type="checkbox"] { width: 18px; height: 18px; }
    .pending-card { padding: 12px; }
    .pending-actions { gap: 18px; }
    .text-btn { padding: 6px 2px; font-size: var(--fs-md); }
    .run-row { flex-wrap: wrap; }
    .run-time { margin-left: 0; }
  }
</style>
