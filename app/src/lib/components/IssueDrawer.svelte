<script lang="ts">
  import { autosize, fitHeight } from '../actions/autosize';
  import Icon from './Icon.svelte';
  import LabelPicker from './LabelPicker.svelte';
  import PriorityIcon from './PriorityIcon.svelte';
  import Avatar from './Avatar.svelte';
  import Select from './ui/Select.svelte';
  import LinkedIssues from './LinkedIssues.svelte';
  import MarkdownEditor from './MarkdownEditor.svelte';
  import CommentThread from './CommentThread.svelte';
  import AssigneePicker from './AssigneePicker.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import AgentOverviewModal from './AgentOverviewModal.svelte';
  import { tick } from 'svelte';
  import { isMobile } from '../stores/viewport';
  import { currentUser } from '../stores/auth';
  import {
    addComment,
    editComment,
    removeComment,
    agents,
    assignAgent,
    comments,
    featureFlags,
    fieldDefinitions,
    gitRepoLink,
    issueTypes,
    issuesStore,
    labels,
    logWork,
    selectedIssueId,
    setIssueField,
    sprints,
    statusCategories,
    unassignAgent,
    tryMoveIssueToStatus,
    updateIssue,
    users,
    workflow,
    workspaceFeatures,
  } from '../stores/workspace';
  import { createBranch as apiCreateBranch, deleteBranch as apiDeleteBranch, fetchEventDetail, fetchIssueEvents, getBranch, triggerAgent, type ActivityEventSummary } from '../api';
  import { describeEvent, describeEventType, displayName, epicsAmong, formatHours, formatRelativeDate, groupActivityEvents, legalTargetStatusIds, splitHumansAndAgents, storyPointColor, storyPointDueDateWarning, typeIcon } from '../util';
  import { lineNumbers } from '../actions/lineNumbers';
  import { profileTrigger } from '../actions/profileTrigger';
  import { renderMarkdown } from '../markdown';
  import { locale, t, tn } from '../i18n';
  import { STORY_POINT_VALUES, slugifyBranchName, type Branch, type EventEnvelope, type Issue } from '$domain';

  let draftComment = '';
  let submittingComment = false;

  let replyingToId: string | null = null;
  let draftReply = '';
  let submittingReply = false;

  let worklogHours = '';
  let worklogNote = '';

  let editingDescription = false;
  let draftDescription = '';
  let showAdvanced = false;

  $: issue = $issuesStore.find((i) => i.id === $selectedIssueId);
  $: issueType = issue ? $issueTypes.find((t) => t.id === issue.issueTypeId) : undefined;
  // An epic groups other issues, so it has no epic of its own; anything else can be filed under one (this project's epics).
  $: isEpic = issueType?.name === 'Epic';
  $: epics = epicsAmong($issuesStore, $issueTypes);
  $: status = issue ? $workflow?.statuses.find((s) => s.id === issue.statusId) : undefined;
  $: category = status ? $statusCategories.find((c) => c.id === status.categoryId) : undefined;
  $: reporter = issue ? $users.find((u) => u.id === issue.reporterId) : undefined;
  $: ({ humans: humanUsers, agents: agentUsers } = splitHumansAndAgents($users));
  $: attachedAgents = issue
    ? (issue.agentAssignments ?? []).map((id) => $users.find((u) => u.id === id)).filter((u): u is (typeof $users)[number] => !!u)
    : [];
  $: unattachedAgents = issue ? agentUsers.filter((a) => !issue!.agentAssignments?.includes(a.id)) : agentUsers;
  // @-mentioning an agent only ever does anything if it's attached to this issue (EventEngine.runAgents
  // gates on issue.agentAssignments) — offering every workspace agent here would let someone mention
  // one that can never react, with no error and no visible reason why. Humans have no such gate.
  $: mentionableUsers = [...humanUsers, ...attachedAgents];
  $: issueComments = issue ? $comments.filter((c) => c.issueId === issue.id) : [];
  // Threading is one level deep (see domain/collaboration.ts) — top-level comments plus,
  // for each, the replies attached to it, both ordered oldest-first.
  $: topLevelComments = [...issueComments].filter((c) => !c.parentCommentId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  $: timePct = issue?.originalEstimateSeconds ? Math.min(100, (issue.loggedSeconds / issue.originalEstimateSeconds) * 100) : 0;
  $: pointsDueDateWarning = issue?.storyPoints ? storyPointDueDateWarning(issue.storyPoints, issue.dueDate, $t, $tn) : null;
  $: applicableFields = $fieldDefinitions.filter((f) => !f.scope.projectIds || (issue && f.scope.projectIds.includes(issue.projectId)));

  // Reset to the read view whenever the drawer switches to a different issue, so the
  // previous issue's edit state doesn't leak onto the next one.
  let lastIssueId: string | undefined;
  $: if (issue && issue.id !== lastIssueId) {
    lastIssueId = issue.id;
    editingDescription = false;
    replyingToId = null;
    activityTab = 'comments';
    draftComment = '';
    // Anything typed but not submitted belongs to the ticket it was typed on.
    worklogHours = '';
    worklogNote = '';
    branchNameDraft = '';
    descriptionError = '';
    dueDraft = null;
  }

  let activityTab: 'comments' | 'activity' = 'comments';

  // The Activity tab is a query over the event log, not a live store — re-fetched whenever the
  // drawer opens a different issue or this issue's own comment count changes (a decent proxy
  // for "something new happened here" without wiring a dedicated live-update path for it). The
  // list itself only carries summaries (see ActivityEventSummary) — a row's full detail is
  // fetched lazily, only once that row is actually expanded, and cached in eventDetails so
  // re-collapsing/re-expanding doesn't re-fetch.
  let activityEvents: ActivityEventSummary[] = [];
  let expandedEventIds = new Set<string>();
  let eventDetails: Record<string, EventEnvelope | 'loading' | 'error'> = {};

  $: if (issue) void loadActivity(issue.id, issueComments.length);
  async function loadActivity(issueId: string, _commentCount: number) {
    try {
      const events = (await fetchIssueEvents(issueId)).events;
      if (issue?.id !== issueId) return; // a newer loadActivity call (for a different issue) superseded this one while we were awaiting
      activityEvents = events;
    } catch {
      // Non-critical — the rest of the drawer still works without an activity feed.
    }
  }

  // Newest first. One actor's consecutive events within an hour collapse into a group (see groupActivityEvents);
  // a lone event is shown as the plain row it always was.
  $: activityGroups = groupActivityEvents(activityEvents).reverse();
  let expandedGroupIds = new Set<string>();
  const clockTime = (iso: string) => new Date(iso).toLocaleTimeString($locale, { timeStyle: 'short' });

  async function ensureDetail(eventId: string) {
    if (eventDetails[eventId]) return; // already fetched (or in flight) — reuse it
    eventDetails[eventId] = 'loading';
    try {
      eventDetails[eventId] = (await fetchEventDetail(eventId)).event;
    } catch {
      eventDetails[eventId] = 'error';
    }
  }

  async function toggleActivityItem(eventId: string) {
    if (expandedEventIds.has(eventId)) {
      expandedEventIds.delete(eventId);
      expandedEventIds = expandedEventIds;
      return;
    }
    expandedEventIds.add(eventId);
    expandedEventIds = expandedEventIds;
    await ensureDetail(eventId);
  }

  /** Opening a group fetches each of its events' detail (in parallel, cached) so every line can say what actually changed, not just "updated this issue". */
  function toggleActivityGroup(group: { id: string; events: { id: string }[] }) {
    if (expandedGroupIds.has(group.id)) expandedGroupIds.delete(group.id);
    else {
      expandedGroupIds.add(group.id);
      group.events.forEach((e) => void ensureDetail(e.id));
    }
    expandedGroupIds = expandedGroupIds;
  }

  function actorLabel(actor: ActivityEventSummary['actor']): string {
    if (actor.kind === 'user') return $users.find((u) => u.id === actor.userId)?.displayName ?? $t('issueDrawer.actorSomeone');
    if (actor.kind === 'automation') return $t('issueDrawer.actorAutomationRule');
    return $t('issueDrawer.actorSystem');
  }

  /** The full `User` behind an event's actor, when it has one — an automation rule or the system has no avatar to show. */
  function actorUser(actor: ActivityEventSummary['actor']) {
    return actor.kind === 'user' ? $users.find((u) => u.id === actor.userId) : undefined;
  }

  /** Closes the drawer by clearing the selection. */
  function close() {
    const id = $selectedIssueId;
    $selectedIssueId = null;
    // Beside the board, closing should leave you where you were: back on the card that was open.
    if (id && !$isMobile) void tick().then(() => document.getElementById(`issue-card-${id}`)?.focus({ preventScroll: true }));
  }

  async function handleStatusChange(e: Event) {
    if (!issue) return;
    const select = e.target as HTMLSelectElement;
    const moved = await tryMoveIssueToStatus(issue.id, select.value);
    if (!moved) select.value = issue.statusId; // the server refused (or the session ended) — show the status it really has
  }

  /** The issue's current status plus only the statuses its workflow lets it move to — the dropdown offers nothing the server would refuse. */
  $: statusOptions = (() => {
    if (!issue) return [];
    const legal = legalTargetStatusIds($workflow, issue.statusId);
    return ($workflow?.statuses ?? []).filter((s) => s.id === issue.statusId || legal.has(s.id));
  })();

  async function submitComment() {
    if (!issue || !draftComment.trim() || submittingComment) return;
    submittingComment = true;
    try {
      await addComment(issue.id, draftComment.trim());
      draftComment = '';
    } finally {
      submittingComment = false;
    }
  }

  function startReply(commentId: string) {
    replyingToId = commentId;
    draftReply = '';
  }

  function cancelReply() {
    replyingToId = null;
    draftReply = '';
  }

  async function submitReply() {
    if (!issue || !replyingToId || !draftReply.trim() || submittingReply) return;
    submittingReply = true;
    try {
      await addComment(issue.id, draftReply.trim(), replyingToId);
      cancelReply();
    } finally {
      submittingReply = false;
    }
  }

  async function handleTitleBlur(e: FocusEvent) {
    if (!issue) return;
    const input = e.target as HTMLTextAreaElement;
    const saved = issue.title;
    // The box wraps, but a title is one line: pasted line breaks become spaces.
    const value = input.value.replace(/\s*[\r\n]+\s*/g, ' ').trim();
    const show = (title: string) => {
      input.value = title;
      fitHeight(input);
    };
    if (!value || value === saved) {
      show(saved);
      return;
    }
    show(value);
    try {
      await updateIssue(issue.id, { title: value });
    } catch (err) {
      show(saved); // what is on screen has to be what is saved
      throw err; // for the app-wide handler to say why
    }
  }

  function handleTitleKeydown(e: KeyboardEvent) {
    if (e.key !== 'Enter' || e.isComposing) return; // isComposing: Enter is still choosing characters
    e.preventDefault();
    (e.target as HTMLTextAreaElement).blur();
  }

  let savingDescription = false;
  /** Why the last save failed, shown under the editor — which stays open with the draft intact, so nothing typed is lost. */
  let descriptionError = '';

  function startEditingDescription() {
    draftDescription = issue?.description?.plainText ?? '';
    descriptionError = '';
    editingDescription = true;
  }

  function cancelEditingDescription() {
    descriptionError = '';
    editingDescription = false;
  }

  async function submitDescription() {
    if (!issue || savingDescription) return;
    if (draftDescription !== (issue.description?.plainText ?? '')) {
      savingDescription = true;
      descriptionError = '';
      try {
        await updateIssue(issue.id, { description: { format: 'richtext-v1', content: null, plainText: draftDescription } });
      } catch (err) {
        // Without this a refused save looked like the Save button doing nothing.
        descriptionError = err instanceof Error ? err.message : String(err);
        return;
      } finally {
        savingDescription = false;
      }
    }
    editingDescription = false;
  }

  function handlePriorityChange(value: string) {
    if (!issue) return;
    return updateIssue(issue.id, { priority: value as typeof issue.priority });
  }

  /** Svelte action: closes a popover on any click outside the node it's attached to. */
  function closeOnClickOutside(node: HTMLElement, close: () => void) {
    function handleClick(event: MouseEvent) {
      if (!node.contains(event.target as Node)) close();
    }
    document.addEventListener('click', handleClick, true);
    return { destroy: () => document.removeEventListener('click', handleClick, true) };
  }

  let showAgentPicker = false;
  let triggeringAgentId: string | null = null;
  let overviewAgentId: string | null = null;
  $: overviewAgent = overviewAgentId ? $agents.find((a) => a.userId === overviewAgentId) : undefined;

  function toggleAgentPicker() {
    showAgentPicker = !showAgentPicker;
  }
  /** Desktop's popover only — on mobile the picker is a BottomSheet, which closes itself via its own backdrop/Escape handling. */
  function closeAgentPickerOutside() {
    if (!$isMobile) showAgentPicker = false;
  }
  async function attachAgentChecked(agentUserId: string, e: Event) {
    const checkbox = e.currentTarget as HTMLInputElement;
    if (!issue) return;
    try {
      await assignAgent(issue.id, agentUserId);
    } catch (err) {
      // Revert the checkbox — without this it stays checked even though the agent never
      // actually got attached, silently disagreeing with attachedAgents.
      checkbox.checked = false;
      alert(err instanceof Error ? err.message : $t('issueDrawer.failedAttachAgent'));
    }
  }
  async function detachAgent(agentUserId: string) {
    if (!issue) return;
    await unassignAgent(issue.id, agentUserId);
  }
  async function runAgentNow(agentUserId: string, agentName: string) {
    if (!issue) return;
    if (!confirm($t('issueDrawer.runAgentConfirm', { name: agentName }))) return;
    triggeringAgentId = agentUserId;
    try {
      await triggerAgent(agentUserId, issue.id);
    } finally {
      triggeringAgentId = null;
    }
  }

  // ---- Branch ----
  let branch: Branch | null = null;
  let branchLoadedForIssueId: string | null = null;
  let showBranchForm = false;
  let branchNameDraft = '';
  let creatingBranch = false;
  let branchError = '';

  // Reloads the issue's branch whenever the drawer switches to a different issue — there's no
  // global branches store (see gitRepoLink's doc comment), so this is fetched per issue-open.
  $: if ($workspaceFeatures.git && issue && issue.id !== branchLoadedForIssueId) {
    branchLoadedForIssueId = issue.id;
    branch = null;
    showBranchForm = false;
    branchError = '';
    const issueId = issue.id;
    getBranch(issueId)
      .then(({ branch: b }) => {
        if (branchLoadedForIssueId === issueId) branch = b;
      })
      .catch((err) => {
        // Left `branch` at `null` on failure too (nothing better to show), but surfaced as an
        // error rather than silently — without this, a failed fetch looked identical to "no
        // branch exists yet", and clicking "+ Create Branch" produced a confusing 400 if one
        // actually did.
        if (branchLoadedForIssueId === issueId) branchError = err instanceof Error ? err.message : $t('issueDrawer.failedLoadBranch');
      });
  }

  function openBranchForm() {
    if (!issue) return;
    branchNameDraft = slugifyBranchName(issue.key, issue.title);
    branchError = '';
    showBranchForm = true;
  }
  async function confirmCreateBranch() {
    if (!issue || !branchNameDraft.trim()) return;
    creatingBranch = true;
    branchError = '';
    try {
      const { branch: created } = await apiCreateBranch(issue.id, branchNameDraft.trim());
      branch = created;
      showBranchForm = false;
    } catch (err) {
      branchError = err instanceof Error ? err.message : $t('issueDrawer.failedCreateBranch');
    } finally {
      creatingBranch = false;
    }
  }
  async function removeBranch() {
    if (!issue) return;
    await apiDeleteBranch(issue.id);
    branch = null;
  }

  // Each bound to its issue when made: a save waiting its turn may be sent after the panel has moved to another.
  const assigneeSaver = (issueId: string) => (assigneeIds: string[]) => updateIssue(issueId, { assigneeIds });
  const labelSaver = (issueId: string) => (labelIds: string[]) => updateIssue(issueId, { labelIds });

  function handleEpicChange(value: string) {
    if (!issue) return;
    return updateIssue(issue.id, { parentId: value || null } as Partial<Issue>);
  }

  function handleSprintChange(value: string) {
    if (!issue) return;
    return updateIssue(issue.id, { sprintId: value || null } as Partial<Issue>);
  }

  function handlePointsChange(value: string) {
    if (!issue) return;
    return updateIssue(issue.id, { storyPoints: value ? Number(value) : null });
  }

  /**
   * A due date changed but not yet saved, or null. Saving waits for the Save button or Enter, since a date being typed
   * passes through other whole dates (and years like 0002) on the way.
   */
  let dueDraft: string | null = null;
  $: dueUnsaved = dueDraft !== null && dueDraft !== (issue?.dueDate ?? '');

  async function saveDueDate(input: HTMLInputElement) {
    if (!issue) return;
    const saved = issue.dueDate ?? '';
    const value = input.value;
    if (value !== saved) {
      try {
        await updateIssue(issue.id, { dueDate: value || null } as Partial<Issue>);
      } catch (err) {
        input.value = saved;
        dueDraft = null;
        throw err;
      }
    }
    dueDraft = null;
  }

  function handleFieldChange(fieldId: string, value: string) {
    if (!issue) return;
    return setIssueField(issue.id, fieldId, value);
  }

  async function submitWorklog() {
    if (!issue) return;
    const hours = Number(worklogHours);
    if (!hours || hours <= 0) return;
    const loggedOn = issue.id;
    await logWork(loggedOn, Math.round(hours * 3600), worklogNote.trim() || undefined);
    if (issue?.id !== loggedOn) return; // moved on while it saved: what is in the boxes now is the new ticket's
    worklogHours = '';
    worklogNote = '';
  }
</script>

{#if issue}
  <div class="drawer">
    <div class="drawer-head">
      <div class="crumb"><b>{$sprints.find((s) => s.id === issue?.sprintId)?.name ?? $t('backlog.backlogLabel')}</b></div>
      <button class="icon-btn" aria-label={$t('common.close')} on:click={close}><Icon name="x" /></button>
    </div>
    <div class="drawer-body">
      <div class="key-row">
        <span class="type-icon" class:bug={issueType?.name === 'Bug'} class:task={issueType?.name === 'Task'}>
          <Icon name={typeIcon(issueType?.name ?? 'Story')} size={11} />
        </span>
        <span class="key mono">{issue.key}</span>
        <!-- The visible pill is a plain span, not the interactive control: app.css forces every
             `select`'s font-size to 16px on mobile (to stop iOS auto-zoom-on-focus), which would
             blow this uppercase badge up far past the size its sibling elements (key, type icon)
             use. The real `<select>` sits invisibly on top, sized to the pill, so it keeps that
             16px/zoom-safe/tappable behavior without it ever being visible. -->
        <span class="status-pill" class:done={category?.type === 'done'} class:inprogress={category?.type === 'inProgress'}>
          {status?.name}
          <select aria-label={$t('issueDrawer.statusLabel')} class="status-pill-select" value={issue.statusId} on:change={handleStatusChange}>
            {#each statusOptions as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
          </select>
        </span>
      </div>

      <!-- Rebuilt per issue: Svelte leaves an unchanged value alone, which would carry unsaved typing over to the next one. -->
      {#key issue.id}
        <textarea class="title-input" rows="1" aria-label={$t('issueDrawer.titleLabel')} value={issue.title} use:autosize={issue.title} on:blur={handleTitleBlur} on:keydown={handleTitleKeydown}></textarea>
      {/key}

      <div class="section">
        <div class="section-head">
          <div class="section-label">{$t('issueDrawer.descriptionLabel')}</div>
          {#if !editingDescription && issue.description?.plainText}
            <button type="button" class="desc-edit" aria-label={$t('issueDrawer.editDescriptionLabel')} on:click={startEditingDescription}>{$t('issueDrawer.editDescription')}</button>
          {/if}
        </div>
        {#if editingDescription}
          <MarkdownEditor
            bind:value={draftDescription}
            rows={5}
            autofocus
            placeholder={$t('issueDrawer.descriptionPlaceholder')}
            submitLabel={$t('common.save')}
            showCancel
            submitting={savingDescription}
            onSubmit={submitDescription}
            onCancel={cancelEditingDescription}
            mentionUsers={$users}
          />
          {#if descriptionError}<p class="points-warning" role="alert">{descriptionError}</p>{/if}
        {:else if issue.description?.plainText}
          <!-- Ordinary content, so its links, checkboxes and mentions work as themselves. The Edit button above opens the editor. -->
          {@const descriptionHtml = renderMarkdown(issue.description.plainText, $users)}
          <div class="desc-view">
            <div class="markdown" use:lineNumbers={descriptionHtml}>{@html descriptionHtml}</div>
          </div>
        {:else}
          <button type="button" class="desc-view empty" on:click={startEditingDescription}>
            <span class="desc-placeholder">{$t('issueDrawer.descriptionPlaceholder')}</span>
          </button>
        {/if}
      </div>

      <div class="field-grid">
        <div class="field assignee-field">
          <span class="field-label">{$t('issueDrawer.assigneesLabel')}</span>
          <!-- Rebuilt per issue, so an open list and its search don't follow along to the next one. -->
          {#key issue.id}
            <AssigneePicker includeTeams saveKey="issue-assignees:{issue.id}" value={issue.assigneeIds} onChange={assigneeSaver(issue.id)} />
          {/key}
        </div>
        {#if $featureFlags.labels}
          <div class="field">
            <span class="field-label">{$t('issueDrawer.labelsLabel')}</span>
            <LabelPicker saveKey="issue-labels:{issue.id}" selectedIds={issue.labelIds} onChange={labelSaver(issue.id)} />
          </div>
        {/if}
        {#if !isEpic && (epics.length || issue.parentId)}
          <div class="field">
            <span class="field-label">{$t('issueDrawer.epicLabel')}</span>
            <Select
              ariaLabel={$t('issueDrawer.epicLabel')}
              value={issue.parentId && epics.some((e) => e.id === issue.parentId) ? issue.parentId : ''}
              options={[{ value: '', label: $t('issueDrawer.noEpic') }, ...epics.map((e) => ({ value: e.id, label: e.title }))]}
              onChange={handleEpicChange}
            />
          </div>
        {/if}
        {#if $featureFlags.reporters}
          <div class="field">
            <span class="field-label">{$t('issueDrawer.reporterLabel')}</span>
            <span class="field-value">
              {#if reporter}
                <span class="profile-link" use:profileTrigger={reporter.id}><Avatar userId={reporter.id} name={displayName(reporter)} avatarUrl={reporter.avatarUrl} kind={reporter.kind} size={19} />{displayName(reporter)}</span>
              {:else}
                {$t('issueDrawer.unassigned')}
              {/if}
            </span>
          </div>
        {/if}
        {#if $featureFlags.priority}
          <div class="field">
            <span class="field-label">{$t('issueDrawer.priorityLabel')}</span>
            <Select
              ariaLabel={$t('issueDrawer.priorityLabel')}
              value={issue.priority}
              options={['highest', 'high', 'medium', 'low', 'lowest'].map((p) => ({ value: p, label: $t(`common.priority.${p}`) }))}
              onChange={handlePriorityChange}
            >
              <svelte:fragment slot="icon" let:option><PriorityIcon priority={option.value} /></svelte:fragment>
            </Select>
          </div>
        {/if}
        {#if $featureFlags.storyPoints}
          <div class="field">
            <span class="field-label">{$t('issueDrawer.storyPointsLabel')}</span>
            <Select
              ariaLabel={$t('issueDrawer.storyPointsLabel')}
              value={issue.storyPoints ? String(issue.storyPoints) : ''}
              options={[{ value: '', label: '—' }, ...STORY_POINT_VALUES.map((p) => ({ value: String(p), label: String(p) }))]}
              tone={issue.storyPoints ? `background:${storyPointColor(issue.storyPoints).bg};color:${storyPointColor(issue.storyPoints).text};font-weight:700` : ''}
              onChange={handlePointsChange}
            />
          </div>
        {/if}
        {#if $featureFlags.sprints}
          <div class="field">
            <span class="field-label">{$t('issueDrawer.sprintLabel')}</span>
            <Select
              ariaLabel={$t('issueDrawer.sprintLabel')}
              value={issue.sprintId ?? ''}
              options={[{ value: '', label: $t('issueDrawer.noSprint') }, ...$sprints.map((sp) => ({ value: sp.id, label: `${sp.name} (${$t(`backlog.sprintStates.${sp.state}`)})` }))]}
              onChange={handleSprintChange}
            />
          </div>
        {/if}
        {#if $featureFlags.dueDates}
          <div class="field">
            <span class="field-label">{$t('issueDrawer.dueDateLabel')}</span>
            <div class="due-edit">
              {#key issue.id}
                <input
                  class="field-input"
                  type="date"
                  aria-label={$t('issueDrawer.dueDateLabel')}
                  value={issue.dueDate ?? ''}
                  on:input={(e) => (dueDraft = e.currentTarget.value)}
                  on:change={(e) => (dueDraft = e.currentTarget.value)}
                  on:keydown={(e) => e.key === 'Enter' && saveDueDate(e.currentTarget)}
                />
              {/key}
              {#if dueUnsaved}
                <button type="button" class="btn primary small due-save" on:click={(e) => saveDueDate(e.currentTarget.parentElement!.querySelector('input')!)}>{$t('common.save')}</button>
              {/if}
            </div>
          </div>
        {/if}
        {#each applicableFields as fd (fd.id)}
          {@const current = issue.fieldValues.find((fv) => fv.fieldId === fd.id)}
          <div class="field">
            <span class="field-label">{fd.name}</span>
            {#if fd.type === 'select'}
              <Select
                ariaLabel={fd.name}
                value={String(current?.value ?? '')}
                options={[{ value: '', label: '—' }, ...(fd.options ?? []).map((opt) => ({ value: opt.id, label: opt.label }))]}
                onChange={(v) => handleFieldChange(fd.id, v)}
              />
            {/if}
          </div>
        {/each}
      </div>

      {#if pointsDueDateWarning && $featureFlags.storyPoints && $featureFlags.dueDates}
        <p class="points-warning"><Icon name="clock" size={13} />{pointsDueDateWarning}</p>
      {/if}

      {#if $workspaceFeatures.agents}
      <div class="section agents-section" use:closeOnClickOutside={closeAgentPickerOutside}>
        <div class="section-label">{$t('issueDrawer.aiAgentsLabel')}</div>
        {#if attachedAgents.length === 0}
          <p class="agents-hint">{$t('issueDrawer.agentsHint')}</p>
        {/if}
        <div class="agent-chips">
          {#each attachedAgents as agent (agent.id)}
            <span class="agent-chip">
              <button type="button" class="chip-name" on:click={() => (overviewAgentId = agent.id)}>
                <Avatar userId={agent.id} name={displayName(agent)} kind={agent.kind} size={16} />
                <Icon name="robot" size={11} />{displayName(agent)}
              </button>
              <button
                type="button"
                class="chip-run"
                title={$t('issueDrawer.runNowTitle')}
                disabled={triggeringAgentId === agent.id}
                on:click={() => runAgentNow(agent.id, displayName(agent))}
              >{triggeringAgentId === agent.id ? $t('issueDrawer.runningButton') : $t('issueDrawer.runNowButton')}</button>
              <button type="button" class="chip-remove" aria-label={$t('common.removeNamed', { name: displayName(agent) })} on:click={() => detachAgent(agent.id)}><Icon name="x" size={10} /></button>
            </span>
          {/each}
          <button type="button" class="assignee-add" on:click={toggleAgentPicker}>{$t('issueDrawer.addChip')}</button>
          {#if !$isMobile && showAgentPicker}
            <div class="assignee-popover">
              {#if unattachedAgents.length === 0}
                <div class="agents-empty">{$t('issueDrawer.noMoreAgents')}</div>
              {:else}
                {#each unattachedAgents as a (a.id)}
                  <label class="assignee-option agent-picker-option">
                    <input type="checkbox" on:change={(e) => attachAgentChecked(a.id, e)} />
                    <Avatar userId={a.id} name={displayName(a)} kind={a.kind} size={16} />
                    <Icon name="robot" size={11} />{displayName(a)}
                  </label>
                {/each}
              {/if}
            </div>
          {/if}
        </div>
      </div>

      <BottomSheet open={$isMobile && showAgentPicker} title={$t('issueDrawer.aiAgentsLabel')} onClose={() => (showAgentPicker = false)}>
        {#if unattachedAgents.length === 0}
          <div class="agents-empty">{$t('issueDrawer.noMoreAgents')}</div>
        {:else}
          <div class="sheet-picker-list">
            {#each unattachedAgents as a (a.id)}
              <label class="sheet-picker-option">
                <input type="checkbox" on:change={(e) => attachAgentChecked(a.id, e)} />
                <Avatar userId={a.id} name={displayName(a)} kind={a.kind} size={20} />
                <Icon name="robot" size={12} />
                <span class="sheet-picker-label">{displayName(a)}</span>
              </label>
            {/each}
          </div>
        {/if}
      </BottomSheet>
      {/if}

      {#if $gitRepoLink && $workspaceFeatures.git}
        <div class="section">
          <div class="section-label">{$t('issueDrawer.branchLabel')}</div>
          {#if branch}
            <span class="branch-row">
              <a class="branch-link" href={branch.url} target="_blank" rel="noopener">
                <Icon name="branch" size={13} />{branch.name}
              </a>
              <button type="button" class="chip-remove" aria-label={$t('issueDrawer.removeBranchLabel', { name: branch.name })} on:click={removeBranch}><Icon name="x" size={10} /></button>
            </span>
          {:else if showBranchForm}
            <form class="inline-form" on:submit|preventDefault={confirmCreateBranch}>
              <input aria-label={$t('issueDrawer.branchNameLabel')} class="inline-input" type="text" bind:value={branchNameDraft} />
              <button class="inline-btn" type="submit" disabled={creatingBranch}>{creatingBranch ? $t('common.creating') : $t('common.create')}</button>
            </form>
          {:else}
            <button type="button" class="assignee-add" on:click={openBranchForm}>{$t('issueDrawer.createBranchButton')}</button>
          {/if}
          {#if branchError}
            <p class="points-warning">{branchError}</p>
          {/if}
        </div>
      {/if}

      <div class="section">
        <LinkedIssues {issue} />
      </div>

      <div class="section">
        <button class="advanced-toggle" on:click={() => (showAdvanced = !showAdvanced)}>
          <Icon name={showAdvanced ? 'chevup' : 'chevdown'} size={11} />{$t('issueDrawer.advancedToggle')}
        </button>
        {#if showAdvanced}
          <div class="advanced-body">
            {#if $featureFlags.timeTracking}
              <div class="subsection">
                <div class="section-label">{$t('issueDrawer.timeTrackingLabel')}</div>
                <div class="time-track">
                  <span class="time-label mono">{$t('issueDrawer.loggedSuffix', { hours: formatHours(issue.loggedSeconds / 3600, $locale) })}</span>
                  {#if issue.originalEstimateSeconds}
                    <div class="time-bar"><span style="width:{timePct}%"></span></div>
                    <span class="time-label mono">{$t('issueDrawer.estimateSuffix', { hours: formatHours(issue.originalEstimateSeconds / 3600, $locale, 0) })}</span>
                  {/if}
                </div>
                <form class="inline-form" on:submit|preventDefault={submitWorklog}>
                  <input aria-label={$t('issueDrawer.hoursPlaceholder')} class="inline-input small" type="number" min="0" step="0.25" placeholder={$t('issueDrawer.hoursPlaceholder')} bind:value={worklogHours} />
                  <input aria-label={$t('issueDrawer.workNotePlaceholder')} class="inline-input" type="text" placeholder={$t('issueDrawer.workNotePlaceholder')} bind:value={worklogNote} />
                  <button class="inline-btn" type="submit">{$t('issueDrawer.logButton')}</button>
                </form>
              </div>
            {/if}
          </div>
        {/if}
      </div>

      <div class="section">
        <div class="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={activityTab === 'comments'} class:active={activityTab === 'comments'} on:click={() => (activityTab = 'comments')}>{$t('issueDrawer.commentsTab')}</button>
          <button type="button" role="tab" aria-selected={activityTab === 'activity'} class:active={activityTab === 'activity'} on:click={() => (activityTab = 'activity')}>{$t('issueDrawer.activityTab')}</button>
        </div>

          {#if activityTab === 'activity'}
            {#if activityEvents.length === 0}
              <div class="activity-empty">{$t('issueDrawer.nothingLoggedYet')}</div>
            {:else}
              <ul class="activity-list">
                {#each activityGroups as group (group.id)}
                  {#if group.events.length === 1}
                    {@const event = group.events[0]}
                    {@const expanded = expandedEventIds.has(event.id)}
                    {@const detail = eventDetails[event.id]}
                    {@const user = actorUser(event.actor)}
                    <li>
                      <button type="button" class="activity-row" aria-expanded={expanded} on:click={() => toggleActivityItem(event.id)}>
                        <Icon name={expanded ? 'chevdown' : 'chevron'} size={10} />
                        {#if user}
                          <Avatar userId={user.id} name={displayName(user)} avatarUrl={user.avatarUrl} kind={user.kind} size={18} />
                        {:else}
                          <div class="activity-system-avatar"><Icon name="gear" size={10} /></div>
                        {/if}
                        <span class="activity-actor">{actorLabel(event.actor)}</span>
                        <span class="activity-desc">{describeEventType(event.type, $t)}</span>
                        <span class="activity-time">{formatRelativeDate(event.occurredAt, $t, $tn, $locale)}</span>
                      </button>
                      {#if expanded}
                        <div class="activity-detail">
                          {#if detail === 'loading' || detail === undefined}
                            {$t('issueDrawer.loadingDetails')}
                          {:else if detail === 'error'}
                            {$t('issueDrawer.couldntLoadDetails')}
                          {:else}
                            <div>{describeEvent(detail, { workflow: $workflow, labels: $labels, users: $users }, $t)}</div>
                            {#if (detail.payload.type === 'comment.created' || detail.payload.type === 'comment.edited') && detail.payload.body}
                              <div class="activity-detail-body markdown">{@html renderMarkdown(detail.payload.body, $users)}</div>
                            {/if}
                          {/if}
                        </div>
                      {/if}
                    </li>
                  {:else}
                    {@const groupOpen = expandedGroupIds.has(group.id)}
                    {@const user = actorUser(group.actor)}
                    <li>
                      <button type="button" class="activity-row" aria-expanded={groupOpen} aria-controls="activity-group-{group.id}" on:click={() => toggleActivityGroup(group)}>
                        <Icon name={groupOpen ? 'chevdown' : 'chevron'} size={10} />
                        {#if user}
                          <Avatar userId={user.id} name={displayName(user)} avatarUrl={user.avatarUrl} kind={user.kind} size={18} />
                        {:else}
                          <div class="activity-system-avatar"><Icon name="gear" size={10} /></div>
                        {/if}
                        <span class="activity-actor">{actorLabel(group.actor)}</span>
                        <span class="activity-desc">{$tn('issueDrawer.activityGroupChanges', group.events.length)}</span>
                        <span class="activity-time">{formatRelativeDate(group.events[group.events.length - 1].occurredAt, $t, $tn, $locale)}</span>
                      </button>
                      {#if groupOpen}
                        <ul class="activity-group-list" id="activity-group-{group.id}">
                          {#each [...group.events].reverse() as event (event.id)}
                            {@const detail = eventDetails[event.id]}
                            {@const isComment = event.type === 'comment.created' || event.type === 'comment.edited'}
                            {@const bodyOpen = expandedEventIds.has(event.id)}
                            {@const line = detail && detail !== 'loading' && detail !== 'error' ? describeEvent(detail, { workflow: $workflow, labels: $labels, users: $users }, $t) : describeEventType(event.type, $t)}
                            <li>
                              {#if isComment}
                                <button type="button" class="activity-child clickable" aria-expanded={bodyOpen} on:click={() => toggleActivityItem(event.id)}>
                                  <time class="activity-child-time" datetime={event.occurredAt} title={new Date(event.occurredAt).toLocaleString($locale, { dateStyle: 'medium', timeStyle: 'short' })}>{clockTime(event.occurredAt)}</time>
                                  <span class="activity-desc">{line}</span>
                                </button>
                              {:else}
                                <div class="activity-child">
                                  <time class="activity-child-time" datetime={event.occurredAt} title={new Date(event.occurredAt).toLocaleString($locale, { dateStyle: 'medium', timeStyle: 'short' })}>{clockTime(event.occurredAt)}</time>
                                  <span class="activity-desc">{line}</span>
                                </div>
                              {/if}
                              {#if isComment && bodyOpen && detail && detail !== 'loading' && detail !== 'error' && (detail.payload.type === 'comment.created' || detail.payload.type === 'comment.edited') && detail.payload.body}
                                <div class="activity-detail"><div class="activity-detail-body markdown">{@html renderMarkdown(detail.payload.body, $users)}</div></div>
                              {/if}
                            </li>
                          {/each}
                        </ul>
                      {/if}
                    </li>
                  {/if}
                {/each}
              </ul>
            {/if}
          {:else}
            {#each topLevelComments as c (c.id)}
              <CommentThread
                comment={c}
                allComments={issueComments}
                users={$users}
                currentUserId={$currentUser?.id}
                {replyingToId}
                bind:draftReply
                {submittingReply}
                onStartReply={startReply}
                onCancelReply={cancelReply}
                onSubmitReply={submitReply}
                onEditComment={async (commentId, body) => { if (issue) await editComment(issue.id, commentId, body); }}
                onDeleteComment={async (commentId) => { if (issue) await removeComment(issue.id, commentId); }}
              />
            {/each}

            <div class="new-comment">
              <MarkdownEditor
                bind:value={draftComment}
                rows={3}
                placeholder={$t('issueDrawer.commentPlaceholder')}
                submitLabel={$t('issueDrawer.commentSubmitLabel')}
                disabled={!draftComment.trim()}
                submitting={submittingComment}
                onSubmit={submitComment}
                mentionUsers={mentionableUsers}
              />
            </div>
          {/if}
      </div>
    </div>
  </div>
{/if}

{#if overviewAgent}
  <AgentOverviewModal agent={overviewAgent} onClose={() => (overviewAgentId = null)} />
{/if}

<style>
  .profile-link { display: inline-flex; align-items: center; gap: inherit; cursor: pointer; border-radius: var(--r-md); }
  .profile-link:hover { text-decoration: underline; text-decoration-color: var(--text-3); text-underline-offset: 3px; }
  .profile-link:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .drawer {
    width: 100%; flex: 1; min-width: 0; background: var(--surface);
    display: flex; flex-direction: column; height: 100%; overflow: hidden;
  }
  /* The left side lines up with .drawer-body's 24px. The right is smaller because the close button pads its own icon. */
  .drawer-head { display: flex; align-items: center; justify-content: space-between; padding: 14px 20px 10px 24px; border-bottom: 1px solid var(--border); flex: 0 0 auto; }
  .crumb { font-size: var(--fs-xs); color: var(--text-3); }
  .crumb b { color: var(--text-2); font-weight: 600; }
  .drawer-body { flex: 1; overflow-y: auto; overscroll-behavior: contain; padding: 20px 24px 32px; }
  .key-row { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
  .type-icon { width: 18px; height: 18px; border-radius: var(--r-sm); display: flex; align-items: center; justify-content: center; background: var(--success-soft); color: var(--success); }
  .type-icon.bug { background: var(--critical-soft); color: var(--critical); }
  .type-icon.task { background: var(--info-soft); color: var(--info); }
  .key { font-size: var(--fs-sm); color: var(--text-2); }
  .status-pill {
    position: relative; display: inline-flex; align-items: center; justify-content: center; white-space: nowrap;
    padding: 5px 10px; border-radius: var(--r-pill);
    font-size: var(--fs-xs); font-weight: 700; letter-spacing: .02em; text-transform: uppercase; background: var(--surface-2); color: var(--text-2);
  }
  .status-pill.inprogress { background: var(--info-soft); color: var(--info); }
  .status-pill.done { background: var(--success-soft); color: var(--success); }
  .status-pill-select { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; border: none; cursor: pointer; appearance: none; }
  .title-input {
    width: 100%; font: inherit; font-size: 16.5px; font-weight: 700; line-height: 1.35; margin: 0 0 16px;
    color: var(--text); background: none; border: 1px solid transparent; border-radius: var(--r-md); padding: 4px 6px; margin-left: -6px;
    display: block; resize: none; overflow: hidden; overflow-wrap: anywhere;
  }
  .title-input:hover, .title-input:focus { border-color: var(--border); background: var(--surface-2); }
  /* Property rows: the label on the left, the value on the right, so a column of fields reads like a list, not a form. */
  .field-grid { display: flex; flex-direction: column; gap: 2px; margin-bottom: 18px; }
  .field { display: grid; grid-template-columns: 104px minmax(0, 1fr); align-items: center; gap: 8px; min-height: 34px; }
  .field-label { font-size: var(--fs-xs); font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: var(--text-3); }
  .field-value { font-size: var(--fs-sm); font-weight: 500; color: var(--text); display: flex; align-items: center; gap: 6px; text-transform: capitalize; }
  .field-input {
    font: inherit; font-size: var(--fs-sm); color: var(--text); background: var(--surface-2); border: 1px solid var(--border);
    border-radius: var(--r-md); padding: 0 6px; text-transform: capitalize;
    box-sizing: border-box; height: 30px; width: 100%; line-height: normal;
  }
  .field-input[type="date"] { text-transform: uppercase; }
  .due-edit { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .due-edit input { flex: 1; min-width: 0; }
  .section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .desc-edit { font-size: var(--fs-sm); font-weight: 600; color: var(--text-2); padding: 3px 8px; min-height: 24px; border-radius: var(--r-md); }
  .desc-edit:hover { background: var(--surface-sunken); color: var(--text); }
  @media (max-width: 767px) { .desc-edit { min-height: 40px; padding: 3px 12px; } }
  .points-warning {
    display: flex; align-items: center; gap: 7px; font-size: var(--fs-sm); color: var(--warning);
    background: var(--warning-soft); border-radius: var(--r-md); padding: 8px 10px; margin: -8px 0 18px;
  }
  .assignee-field { position: relative; }
  /* The dashed "+ Add" pill and the checklist popover of the AI Agents section (and the branch button): the assignee picker has its own copy of the pill. */
  .assignee-add {
    font-size: var(--fs-sm); color: var(--text-3); background: var(--surface-2); border: 1px dashed var(--border);
    border-radius: var(--r-pill); padding: 3px 10px; cursor: pointer;
  }
  .assignee-add:hover { color: var(--text); border-color: var(--text-3); }
  .assignee-popover {
    position: absolute; top: calc(100% + 4px); left: 0; z-index: 10; background: var(--surface); border: 1px solid var(--border);
    border-radius: var(--r-md); padding: 6px; box-shadow: 0 8px 24px rgba(0,0,0,.25); max-height: 220px; overflow-y: auto; min-width: 200px;
  }
  .assignee-option { display: flex; align-items: center; gap: 8px; font-size: var(--fs-sm); color: var(--text); padding: 5px 6px; border-radius: var(--r-sm); cursor: pointer; }
  .assignee-option:hover { background: var(--surface-2); }
  .agents-section { position: relative; }
  /* Mobile equivalent of .assignee-popover/.assignee-option — same checkbox-list content, sized
     for a BottomSheet's touch rows instead of a mouse-hover popover. */
  .sheet-picker-list { display: flex; flex-direction: column; gap: 2px; }
  .sheet-picker-option { display: flex; align-items: center; gap: 10px; padding: 11px 8px; border-radius: var(--r-md); font-size: var(--fs-lg); color: var(--text); }
  .sheet-picker-option:active { background: var(--surface-sunken); }
  .sheet-picker-option input[type="checkbox"] { width: 18px; height: 18px; flex: 0 0 auto; }
  .sheet-picker-label { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .branch-row { display: inline-flex; align-items: center; gap: 6px; }
  .branch-link {
    display: inline-flex; align-items: center; gap: 6px; font-size: var(--fs-sm); font-weight: 600; color: var(--accent-strong);
    background: var(--accent-soft); border-radius: var(--r-md); padding: 5px 10px;
  }
  .branch-link:hover { text-decoration: underline; }
  .agent-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .agent-chip {
    display: inline-flex; align-items: center; gap: 5px; font-size: var(--fs-sm); color: var(--text);
    background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--r-pill); padding: 3px 8px 3px 5px;
  }
  .chip-name { display: inline-flex; align-items: center; gap: 5px; font: inherit; color: inherit; cursor: pointer; }
  .chip-name:hover { color: var(--accent-strong); }
  .chip-run {
    font-size: var(--fs-xs); font-weight: 600; color: var(--text-3); background: none; border: 1px solid var(--border);
    border-radius: var(--r-pill); padding: 1px 7px; cursor: pointer;
  }
  .chip-run:hover:not(:disabled) { color: var(--text); border-color: var(--text-3); }
  .chip-run:disabled { opacity: .5; cursor: default; }
  .agents-empty { font-size: var(--fs-sm); color: var(--text-3); font-style: italic; }
  .agents-hint { font-size: var(--fs-sm); color: var(--text-3); margin: 0 0 8px; }
  .agent-picker-option { gap: 6px; }
  .section-label { font-size: var(--fs-xs); font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--text-2); margin: 0 0 8px; }
  .section { margin-bottom: 20px; }
  .tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--border); margin-bottom: 14px; }
  .tabs button {
    font-size: var(--fs-sm); font-weight: 600; color: var(--text-3); padding: 6px 4px 8px; margin-right: 14px;
    border-bottom: 2px solid transparent; cursor: pointer;
  }
  .tabs button:hover { color: var(--text-2); }
  .tabs button.active { color: var(--text); border-bottom-color: var(--accent); }
  .activity-empty { font-size: var(--fs-sm); color: var(--text-3); }
  .activity-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; max-height: 320px; overflow-y: auto; }
  .activity-list li { font-size: var(--fs-sm); color: var(--text-2); line-height: 1.5; }
  .activity-row {
    display: flex; align-items: center; gap: 6px; width: 100%; text-align: left; font: inherit; color: inherit;
    padding: 4px 2px; border-radius: var(--r-sm); cursor: pointer;
  }
  .activity-row:hover { background: var(--surface-2); }
  .activity-system-avatar {
    width: 18px; height: 18px; border-radius: 50%; background: var(--surface-sunken);
    display: inline-flex; align-items: center; justify-content: center; color: var(--text-3); flex: 0 0 auto;
  }
  .activity-actor { font-weight: 600; color: var(--text); }
  .activity-desc { flex: 1; }
  .activity-time { color: var(--text-3); }
  .activity-detail { margin: 2px 2px 6px 24px; padding: 8px 10px; background: var(--surface-2); border-radius: var(--r-md); font-size: var(--fs-sm); color: var(--text-2); }
  .activity-detail-body { margin-top: 6px; }
  .activity-group-list { list-style: none; margin: 2px 0 6px 24px; padding: 0 0 0 10px; border-left: 2px solid var(--border); display: flex; flex-direction: column; gap: 1px; }
  .activity-child { display: flex; align-items: baseline; gap: 10px; width: 100%; padding: 3px 4px; border-radius: var(--r-sm); text-align: left; font: inherit; color: inherit; }
  .activity-child.clickable { cursor: pointer; }
  .activity-child.clickable:hover { background: var(--surface-2); }
  .activity-child-time { flex: 0 0 auto; min-width: 58px; color: var(--text-3); font-variant-numeric: tabular-nums; }
  .desc-view {
    display: block; width: 100%; text-align: left; font: inherit; background: var(--surface-2); border: 1px solid transparent;
    border-radius: var(--r-md); padding: 8px; cursor: text; min-height: 40px;
  }
  .desc-view:hover { border-color: var(--border); }
  .desc-placeholder { font-size: var(--fs-sm); color: var(--text-3); }
  .advanced-toggle { display: flex; align-items: center; gap: 6px; font-size: var(--fs-xs); font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--text-2); padding: 4px 0; }
  .advanced-toggle:hover { color: var(--text); }
  .advanced-body { margin-top: 14px; display: flex; flex-direction: column; gap: 20px; }
  .subsection { display: flex; flex-direction: column; }
  .time-track { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
  .time-bar { flex: 1; height: 7px; border-radius: var(--r-pill); background: var(--surface-sunken); overflow: hidden; }
  .time-bar > span { display: block; height: 100%; background: var(--accent); border-radius: var(--r-pill); }
  .time-label { font-size: var(--fs-xs); color: var(--text-3); white-space: nowrap; }
  .new-comment { margin-top: 4px; }
  .inline-form { display: flex; gap: 6px; margin-top: 6px; }
  .inline-input {
    font: inherit; font-size: var(--fs-sm); color: var(--text); background: var(--surface-2); border: 1px solid var(--border);
    border-radius: var(--r-md); padding: 5px 7px; flex: 1; min-width: 0;
  }
  .inline-input.small { flex: 0 0 60px; }
  .inline-btn { font-size: var(--fs-sm); font-weight: 600; color: var(--accent-strong); background: var(--accent-soft); border-radius: var(--r-md); padding: 5px 10px; flex: 0 0 auto; }

  @media (max-width: 767px) {
    .drawer-body { padding: 14px 14px 28px; }
    .field-grid { gap: 10px; }
    .field { grid-template-columns: 1fr; gap: 4px; }
    .assignee-field { grid-column: auto; }
    .drawer-head { padding: 12px 14px 10px; }
    .title-input { font-size: var(--fs-xl); }
    /* Selects/inputs go from a cramped 30px desktop row to a real ~40px tap target; app.css
       separately forces their font-size to 16px here to stop iOS auto-zoom-on-focus. */
    .field-input { height: 40px; padding: 0 10px; }
    /* A date value ("MM/DD/YYYY") is short and fixed-width — letting it stretch to the full
       grid column (like Priority/Sprint's longer option text legitimately needs to) just reads
       as an oversized field for what it holds, so it gets its own narrower cap instead. */
    .field-input[type="date"] { max-width: 165px; padding: 0 8px; }
    .field-label { font-size: var(--fs-xs); }
    /* The visible label is a span (see the markup comment), so it's untouched by app.css's
       forced 16px select font-size — free to size for readability/touch instead of inheriting
       the zoom-prevention font size. Nudged up slightly from desktop's 11.5px/5px-10px, in line
       with this drawer's other mobile chips (assignee-chip, due-chip), not blown up like the
       old `<select>`-as-pill was. */
    .status-pill { padding: 7px 13px; font-size: var(--fs-sm); }
    .agent-chip { padding: 5px 10px 5px 6px; font-size: var(--fs-md); }
    .assignee-add { padding: 6px 12px; font-size: var(--fs-md); }
      .chip-remove :global(svg) { width: 13px; height: 13px; }
    .tabs button { padding: 9px 4px 10px; font-size: var(--fs-md); margin-right: 18px; }
    .activity-row { padding: 8px 4px; min-height: 44px; }
    .activity-child { padding: 6px 4px; }
    .desc-view { padding: 11px; }
    .inline-form { flex-wrap: wrap; }
    .inline-input, .inline-btn { padding: 8px 10px; }
    .advanced-toggle { padding: 8px 0; }
  }
</style>
