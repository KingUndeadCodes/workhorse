<!-- The store replaces only the issue that changed and hands every other card the very same object, so comparing props by reference
     lets all the unchanged cards skip re-rendering when one issue is edited (otherwise a live update re-rendered every card on the board). -->
<svelte:options immutable />

<script lang="ts">
  import type { Issue } from '$domain';
  import Icon from './Icon.svelte';
  import Avatar from './Avatar.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import { draggedIssueId, issueTypes, users, labels, featureFlags as currentFlags, openBlockers, projects, workflow, workspaceFeatures } from '../stores/workspace';
  import { displayName, labelChipStyle, legalColumnTarget, storyPointColor, typeIcon, shortDate } from '../util';
  import PriorityIcon from './PriorityIcon.svelte';
  import { locale, t } from '../i18n';

  export let issue: Issue;
  export let selected = false;
  /** Called with the issue's id when the card is clicked. */
  export let onSelect: (id: string) => void;
  /** Status ids whose category is 'done' — used so overdue styling doesn't apply to finished work. */
  export let doneStatusIds: Set<string> = new Set();
  /**
   * The board's columns, for the tap-to-move control — only rendered (via CSS, see
   * `.move-trigger`'s media query) below the same width Board.svelte's own drag-and-drop
   * columns collapse into a single stack. Native HTML5 drag-and-drop (this card's `draggable`
   * below) never fires from a touch gesture on any mobile browser, so past that width dragging
   * a card between statuses is simply impossible — this is the replacement interaction, not a
   * bonus one.
   */
  export let columns: { id: string; name: string; statusIds: string[] }[] = [];
  export let onMove: ((issueId: string, statusIds: string[]) => void) | undefined = undefined;
  /**
   * `'dropdown'` (default, Board.svelte's usage): the trigger and its popover only appear via
   * CSS below 640px, matching Board.svelte's own swimlane-collapse breakpoint — unchanged
   * desktop behavior. `'sheet'` (MobileBoard.svelte/Backlog.svelte's mobile usage): the trigger
   * always renders and its column list opens in a BottomSheet instead of the absolutely-
   * positioned popover — used by callers that already know, via `$isMobile`, that they only
   * ever mount below the app's mobile breakpoint, so there's no CSS-visibility gap to bridge.
   */
  export let moveMenuMode: 'dropdown' | 'sheet' = 'dropdown';
  /** True while this card is the one picked up by the keyboard-accessible move gesture (Board.svelte/Backlog.svelte) — purely visual. */
  export let held = false;
  /** `'row'` (Backlog, desktop): one compact line per issue for scanning a long list. Phones always get the card. */
  /** A list can hold issues from several projects (My Issues), so what to show follows the issue's own project. */
  $: flags = $projects.find((p) => p.id === issue.projectId)?.featureFlags ?? $currentFlags;
  export let variant: 'card' | 'row' = 'card';
  /** For a list that mixes projects: the project's name, shown on the card. */
  export let projectName = '';
  /** Show the due date itself, not only an "overdue" or "due soon" mark. */
  export let showDueDate = false;
  /**
   * When provided (Board.svelte/Backlog.svelte), Space picks the card up instead of opening it —
   * the standard accessible drag-and-drop pattern (focus, Space to grab, arrow keys to move,
   * Space to drop). Enter always opens the issue regardless. Callers that don't support picking
   * a card up (MobileBoard.svelte, which has its own tap-to-move sheet) leave this unset, so
   * Space falls back to opening, same as it always has there.
   */
  export let onGrab: ((issueId: string) => void) | undefined = undefined;

  let showMoveMenu = false;

  // Keys of unfinished issues blocking this one — a finished issue isn't "blocked" any more, whatever its links say.
  $: blockers = doneStatusIds.has(issue.statusId) ? [] : ($openBlockers.get(issue.id) ?? []);

  const DAY_MS = 24 * 60 * 60 * 1000;

  $: issueType = $issueTypes.find((t) => t.id === issue.issueTypeId);
  $: assignees = issue.assigneeIds.map((id) => $users.find((u) => u.id === id)).filter((u): u is (typeof $users)[number] => !!u);
  $: attachedAgents = ($workspaceFeatures.agents ? (issue.agentAssignments ?? []) : [])
    .map((id) => $users.find((u) => u.id === id))
    .filter((u): u is (typeof $users)[number] => !!u);
  // Due dates have no time of day, so "due" means by the end of that day — gives real
  // sub-day precision for "due soon" instead of just comparing whole-date strings.
  $: dueTimestamp = issue.dueDate ? new Date(`${issue.dueDate}T23:59:59`).getTime() : null;
  $: isOverdue = dueTimestamp !== null && dueTimestamp < Date.now() && !doneStatusIds.has(issue.statusId);
  $: isDueSoon = !isOverdue && dueTimestamp !== null && dueTimestamp - Date.now() < DAY_MS && !doneStatusIds.has(issue.statusId);

  /** Stashes the issue id in the drag payload so the drop target (Board.svelte) can read it. */
  function handleDragStart(e: DragEvent) {
    e.dataTransfer?.setData('text/issue-id', issue.id);
    $draggedIssueId = issue.id;
  }
  function handleDragEnd() {
    $draggedIssueId = null;
  }

  /** The columns this issue can actually be moved to — other than the one it's in, only those holding a status its workflow allows it to move to. The menus offer nothing the server would refuse. */
  $: moveTargets = columns.filter((col) => !col.statusIds.includes(issue.statusId) && legalColumnTarget($workflow, col.statusIds, issue.statusId) !== undefined);

  function toggleMoveMenu(e: MouseEvent) {
    e.stopPropagation();
    showMoveMenu = !showMoveMenu;
  }
  function moveTo(statusIds: string[]) {
    showMoveMenu = false;
    onMove?.(issue.id, statusIds);
  }
  /** Svelte action: closes the move popover on any click outside it. */
  function closeOnClickOutside(node: HTMLElement) {
    function handleClick(event: MouseEvent) {
      if (!node.contains(event.target as Node)) showMoveMenu = false;
    }
    document.addEventListener('click', handleClick, true);
    return { destroy: () => document.removeEventListener('click', handleClick, true) };
  }
</script>

<div
  id="issue-card-{issue.id}"
  class="card"
  class:row={variant === 'row'}
  class:selected
  class:held
  role="button"
  tabindex="0"
  draggable="true"
  on:dragstart={handleDragStart}
  on:dragend={handleDragEnd}
  on:click={() => onSelect(issue.id)}
  on:keydown={(e) => {
    if (e.key === 'Enter') onSelect(issue.id);
    else if (e.key === ' ') (onGrab ?? onSelect)(issue.id);
  }}
>
  <div class="top">
    <div class="key-type">
      <span class="type-icon" class:bug={issueType?.name === 'Bug'} class:task={issueType?.name === 'Task'}>
        <Icon name={typeIcon(issueType?.name ?? 'Story')} size={9} />
      </span>
      <span class="key mono">{issue.key}</span>
      {#if held}<span class="held-badge">{$t('issueCard.pickedUpLabel')}</span>{/if}
    </div>
    <div class="top-right">
      <!-- A backlog row keeps the slot when there is no mark, so points and avatars line up from row to row. -->
      {#if flags.priority && (variant === 'row' || issue.priority !== 'medium')}
        <span class="priority-slot">
          {#if issue.priority !== 'medium'}<PriorityIcon priority={issue.priority} size={11} />{/if}
        </span>
      {/if}
      {#if onMove && moveTargets.length > 0}
        {#if moveMenuMode === 'sheet'}
          <button class="move-trigger sheet-trigger" title={$t('issueCard.moveToTitle')} aria-label={$t('issueCard.moveToTitle')} on:click|stopPropagation={toggleMoveMenu}><Icon name="chevron" size={10} /></button>
          <BottomSheet open={showMoveMenu} title={$t('issueCard.moveToTitle')} onClose={() => (showMoveMenu = false)}>
            <div class="move-sheet-list">
              {#each moveTargets as col (col.id)}
                <button type="button" class="move-sheet-item" on:click|stopPropagation={() => moveTo(col.statusIds)}>{col.name}</button>
              {/each}
            </div>
          </BottomSheet>
        {:else}
          <div class="move-wrap" use:closeOnClickOutside>
            <button class="move-trigger" title={$t('issueCard.moveToTitle')} aria-label={$t('issueCard.moveToTitle')} on:click={toggleMoveMenu}><Icon name="chevron" size={10} /></button>
            {#if showMoveMenu}
              <div class="move-menu">
                {#each moveTargets as col (col.id)}
                  <button class="move-menu-item" on:click|stopPropagation={() => moveTo(col.statusIds)}>{col.name}</button>
                {/each}
              </div>
            {/if}
          </div>
        {/if}
      {/if}
    </div>
  </div>

  <div class="title">{issue.title}</div>

  {#if flags.labels && issue.labelIds.length}
    <div class="labels">
      {#each issue.labelIds as lid (lid)}
        {@const l = $labels.find((lb) => lb.id === lid)}
        {#if l}
          <span class="label-pill" style={labelChipStyle(l.color)}><span class="ldot"></span>{l.name}</span>
        {/if}
      {/each}
    </div>
  {/if}

  <div class="bottom">
    <div class="bottom-left">
      {#if projectName}<span class="project-chip" title={projectName}>{projectName}</span>{/if}
      {#if blockers.length}
        <span class="due-chip blocked mono" title={$t('linkedIssues.blockedByTitle', { keys: blockers.join(', ') })}>{$t('linkedIssues.blockedBadge')}</span>
      {/if}
      {#if flags.dueDates && isOverdue}
        <span class="due-chip overdue mono">{$t('issueCard.overdueLabel')}</span>
      {:else if flags.dueDates && isDueSoon}
        <span class="due-chip due-soon mono">{$t('issueCard.dueSoonLabel')}</span>
      {/if}
      {#if showDueDate && flags.dueDates}
        <span class="due-date">{issue.dueDate ? shortDate(issue.dueDate, $locale) : ''}</span>
      {/if}
    </div>
    <div class="bottom-right">
      {#if flags.storyPoints && issue.storyPoints}
        <span class="points-badge mono" style="background:{storyPointColor(issue.storyPoints).bg};color:{storyPointColor(issue.storyPoints).text}">{issue.storyPoints}</span>
      {/if}
      {#if attachedAgents.length}
        <div class="assignee-stack agent-stack">
          {#each attachedAgents as a (a.id)}
            <Avatar named userId={a.id} name={displayName(a)} kind={a.kind} size={17} />
          {/each}
        </div>
      {/if}
      {#if assignees.length}
        <div class="assignee-stack">
          {#each assignees as a (a.id)}
            <Avatar named userId={a.id} name={displayName(a)} avatarUrl={a.avatarUrl} kind={a.kind} size={19} />
          {/each}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .card {
    background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); padding: 10px 11px 9px;
    cursor: pointer; text-align: left; width: 100%; display: flex; flex-direction: column; gap: 7px;
    transition: box-shadow var(--dur-1) ease, border-color var(--dur-1) ease, transform var(--dur-1) ease;
  }
  .card:hover { box-shadow: var(--shadow); border-color: var(--border-strong); }
  /* Same treatment for real keyboard focus (Tab, or arrow-key navigation) as a mouse hover
     gets, plus an accent ring and tint so it's unmistakable which card you're on. */
  .card:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--accent), var(--shadow); border-color: var(--accent); background: var(--accent-soft); }
  .card.selected { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft), var(--shadow); }
  /* This card is currently picked up by the keyboard move gesture — arrow keys now choose where
     it lands instead of just moving focus. A stronger, unmistakable treatment on purpose: a
     border alone was too easy to miss, and pressing Space again with nothing visibly different
     reads as "did that do anything?" */
  .card.held { border-color: var(--accent); border-style: dashed; background: var(--accent-soft); box-shadow: 0 0 0 2px var(--accent-soft); }
  .held-badge {
    font-size: var(--fs-xs); font-weight: 700; letter-spacing: .03em; text-transform: uppercase;
    color: var(--accent); background: var(--accent-soft); padding: 1px 6px; border-radius: var(--r-pill);
  }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .top-right { display: flex; align-items: center; gap: 4px; }
  .priority-slot { display: flex; flex: 0 0 11px; width: 11px; }
  /* Tap-to-move menu — the mobile replacement for drag-and-drop (native HTML5 DnD, used by the
     column drop targets in Board.svelte, never fires from touch). Hidden by default so it
     doesn't clutter the card anywhere drag-and-drop already works; shown only at the same width
     Board.svelte's own columns stop being side-by-side and drag becomes the only way to move a
     card — right when that stops being viable on a touchscreen. */
  .move-wrap { position: relative; display: none; }
  .move-trigger { color: var(--text-3); padding: 3px; border-radius: var(--r-sm); transform: rotate(90deg); }
  .move-trigger:hover { background: var(--surface-2); color: var(--text-2); }
  .move-menu {
    position: absolute; top: calc(100% + 4px); right: 0; z-index: 10; min-width: 130px;
    background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); box-shadow: var(--shadow-lg);
    padding: 4px; display: flex; flex-direction: column; gap: 1px;
  }
  .move-menu-item { padding: 6px 8px; border-radius: var(--r-sm); font-size: var(--fs-sm); color: var(--text-2); text-align: left; }
  .move-menu-item:hover { background: var(--surface-2); color: var(--text); }
  /* Sheet mode's trigger isn't gated by the dropdown mode's `display:none`/media-query pair
     above — callers passing `moveMenuMode="sheet"` already only ever mount below the app's
     mobile breakpoint (see the `moveMenuMode` prop doc comment), so the trigger should just
     always be a real tap target here, sized the same as the dropdown mode's mobile CSS below. */
  .sheet-trigger { padding: 8px; margin: -8px -6px -8px 0; }
  .move-sheet-list { display: flex; flex-direction: column; gap: 2px; }
  .move-sheet-item {
    padding: 13px 10px; border-radius: var(--r-md); font-size: var(--fs-lg); font-weight: 500; color: var(--text);
    text-align: left; width: 100%;
  }
  .move-sheet-item:active { background: var(--surface-sunken); }
  @media (max-width: 640px) {
    .move-wrap { display: block; }
    /* The move-trigger is a real tap target here (drag-and-drop doesn't work below this width
       at all — see the doc comment on `columns`/`onMove` above), so it gets a proper ~36px hit
       area instead of the icon-sized hover target that was fine for a mouse. */
    .move-trigger { padding: 8px; margin: -8px -6px -8px 0; }
    .card { padding: 13px 13px 12px; gap: 9px; }
    .title { font-size: var(--fs-md); }
    .key { font-size: var(--fs-xs); }
  }
  .key-type { display: flex; align-items: center; gap: 6px; }
  .type-icon { width: 14px; height: 14px; flex: 0 0 14px; border-radius: var(--r-sm); display: flex; align-items: center; justify-content: center; background: var(--success-soft); color: var(--success); }
  .type-icon.bug { background: var(--critical-soft); color: var(--critical); }
  .type-icon.task { background: var(--info-soft); color: var(--info); }
  .key { font-size: var(--fs-xs); color: var(--text-3); font-weight: 500; }
  .title { font-size: var(--fs-sm); font-weight: 500; color: var(--text); line-height: 1.4; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
  .labels { display: flex; gap: 5px; flex-wrap: wrap; }
  .label-pill { display: inline-flex; align-items: center; gap: 4px; font-size: var(--fs-xs); font-weight: 600; padding: 2px 6px; border-radius: var(--r-sm); color: var(--text); background: color-mix(in srgb, var(--label) 16%, var(--surface)); border: 1px solid color-mix(in srgb, var(--label) 42%, var(--border)); }
  .ldot { width: 6px; height: 6px; border-radius: var(--r-sm); background: var(--label); }
  .bottom { display: flex; align-items: center; justify-content: space-between; margin-top: 2px; }
  .bottom-left { display: flex; align-items: center; gap: 9px; color: var(--text-3); }
  .bottom-right { display: flex; align-items: center; gap: 6px; }
  /* A rounded square, unlike the round avatars beside it, so it doesn't read as one more person. */
  .points-badge {
    width: 20px; height: 18px; border-radius: var(--r-sm);
    display: flex; align-items: center; justify-content: center; font-size: var(--fs-xs); font-weight: 700;
  }
  .project-chip { max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-xs); color: var(--text-2); background: var(--surface-2); padding: 2px 6px; border-radius: var(--r-sm); }
  /* A fixed width, filled or not, so what follows it lines up down a list. */
  .due-date { white-space: nowrap; font-size: var(--fs-xs); color: var(--text-2); }
  @media (min-width: 768px) { .card.row .due-date { min-width: 52px; text-align: right; } }
  .due-chip { font-size: var(--fs-xs); font-weight: 700; padding: 2px 6px; border-radius: var(--r-sm); }
  .due-chip.overdue { background: var(--critical-soft); color: var(--critical-text); }
  .due-chip.due-soon { background: var(--warning-soft); color: var(--warning-text); }
  .due-chip.blocked { background: var(--critical-soft); color: var(--critical-text); }
  .assignee-stack { display: flex; }
  .assignee-stack :global(> *) { margin-left: -3px; border-radius: 50%; box-shadow: 0 0 0 2px var(--surface); }
  .assignee-stack :global(> *:first-child) { margin-left: 0; }
  .agent-stack { margin-right: 2px; }

  /* Row variant: the same elements, laid out on one line. .top and .bottom dissolve so their children line up as
     siblings: key, title (takes the slack), labels, chips, points/avatars, then the priority flag. */
  @media (min-width: 768px) {
    .card.row { flex-direction: row; align-items: center; gap: 12px; padding: 4px 12px; min-height: 40px; border: none; border-radius: 0; background: transparent; }
    .card.row:not(:first-child) { border-top: 1px solid var(--border); }
    .card.row:hover { box-shadow: none; background: var(--surface-sunken); }
    .card.row.selected { box-shadow: none; background: var(--accent-soft); }
    .card.row .top, .card.row .bottom { display: contents; }
    .card.row .key-type { order: 0; flex: 0 0 auto; min-width: 84px; }
    .card.row .title { order: 1; flex: 0 1 auto; min-width: 0; -webkit-line-clamp: 1; line-clamp: 1; }
    /* The title takes its own width and labels get what is left, so a title is only cut when it doesn't fit on its own.
       A label that no longer fits wraps onto a line that is cut off, so it goes whole instead of being sliced. */
    .card.row .labels { order: 2; flex: 1 1 0; min-width: 0; justify-content: flex-end; max-height: 22px; row-gap: 12px; overflow: hidden; }
    .card.row .bottom-left { order: 3; margin-left: auto; } /* keeps the right side in place when a row has no labels */
    .card.row .bottom-right { order: 4; }
    .card.row .top-right { order: 5; }
    .card.row .bottom { margin-top: 0; }
  }
</style>
