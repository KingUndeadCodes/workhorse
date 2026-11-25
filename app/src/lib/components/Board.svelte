<script lang="ts">
  import { afterUpdate, tick } from 'svelte';
  import { dedupeBoardColumns, type Issue } from '$domain';
  import IssueCard from './IssueCard.svelte';
  import SearchFilterBar from './SearchFilterBar.svelte';
  import BoardScope from './BoardScope.svelte';
  import KeyboardNavHint from './KeyboardNavHint.svelte';
  import EmptyBoard from './EmptyBoard.svelte';
  import { columnKind, legalColumnTarget } from '../util';
  import { board, draggedIssueId, issueTypes, issuesStore, moveIssueToColumn, selectedIssueId, sprints, statusCategories, workflow } from '../stores/workspace';
  import { boardScope, effectiveFilters, issueMatchesFilters, scopeIssues } from '../stores/issueFilters';
  import { t } from '../i18n';

  /** Cell key currently under the drag cursor, for the drop-target highlight. */
  let dragOverCell: string | null = null;

  // ---- Keyboard navigation: always on, not an opt-in mode ----
  // This is the standard accessible drag-and-drop pattern (the same one Trello and the WAI-ARIA
  // Authoring Practices use), not a custom scheme: focus a card, Space picks it up, arrow keys
  // move it, Space drops it, Escape cancels. Arrow keys because that's how every other widget on
  // the OS already navigates (comboboxes, radio groups) — no new mental model to learn. Enter
  // opens the card's full details, exactly like a click.
  interface NavCell { statusIds: string[]; issues: Issue[] }
  interface NavSwimlane { cells: NavCell[] }

  let navSwimlaneIndex = 0;
  let navColumnIndex = 0;
  let navCardIndex = 0;
  /** Id of the card currently picked up — Space again drops it into the focused column. */
  let heldIssueId: string | null = null;
  /** Announced via aria-live so screen-reader users hear pick-up/drop/cancel outcomes. */
  let announcement = '';

  function announce(message: string) {
    announcement = '';
    tick().then(() => (announcement = message));
  }

  /** Finds an issue's (swimlane, column, card) position in the current `navSwimlanes` grid. */
  function findNavPosition(issueId: string): [number, number, number] | null {
    for (let si = 0; si < navSwimlanes.length; si++) {
      for (let ci = 0; ci < navSwimlanes[si].cells.length; ci++) {
        const ii = navSwimlanes[si].cells[ci].issues.findIndex((i) => i.id === issueId);
        if (ii !== -1) return [si, ci, ii];
      }
    }
    return null;
  }

  /** Moves nav focus to a cell and puts real DOM focus on whatever's there (card or empty-cell placeholder). */
  function focusNavCell(si: number, ci: number, ii: number) {
    navSwimlaneIndex = si;
    navColumnIndex = ci;
    navCardIndex = ii;
    tick().then(() => {
      const issue = navSwimlanes[si]?.cells[ci]?.issues[ii];
      const el = document.getElementById(issue ? `issue-card-${issue.id}` : `nav-cell-${si}-${ci}`);
      el?.focus();
    });
  }

  /** Up/Down within a column — rolls over into the next/previous swimlane's *same* column the
   *  moment it runs out of cards in the current one, instead of needing a separate "switch
   *  swimlane" key. An empty cell still counts as one stop (its placeholder), so a held card can
   *  always be walked into a column with nothing in it yet. */
  function moveVertical(delta: number) {
    const ci = navColumnIndex;
    const ri = navCardIndex + delta;
    const slots = Math.max(navSwimlanes[navSwimlaneIndex]?.cells[ci]?.issues.length ?? 0, 1);
    if (ri >= 0 && ri < slots) {
      focusNavCell(navSwimlaneIndex, ci, ri);
      return;
    }
    const nextSi = navSwimlaneIndex + (delta > 0 ? 1 : -1);
    if (nextSi < 0 || nextSi >= navSwimlanes.length) return; // already at the first/last swimlane
    const nextSlots = Math.max(navSwimlanes[nextSi]?.cells[ci]?.issues.length ?? 0, 1);
    focusNavCell(nextSi, ci, delta > 0 ? 0 : nextSlots - 1);
  }
  /** Left/Right between the (fixed, small) set of columns — clamped, not rolling; there's nothing
   *  beyond the first/last column to roll into. */
  function moveHorizontal(delta: number) {
    const swimlane = navSwimlanes[navSwimlaneIndex];
    if (!swimlane) return;
    const previousCol = navColumnIndex;
    const nextCol = Math.min(Math.max(navColumnIndex + delta, 0), swimlane.cells.length - 1);
    const nextIssues = swimlane.cells[nextCol]?.issues ?? [];
    focusNavCell(navSwimlaneIndex, nextCol, Math.min(navCardIndex, Math.max(0, nextIssues.length - 1)));
    // While carrying a card, say so when stepping onto a column its workflow won't let it enter (the same ones dimmed for a drag).
    if (heldIssueId && nextCol !== previousCol && !acceptsDrop(swimlane.cells[nextCol]?.statusIds ?? [])) announce($t('board.moveNotAllowed'));
  }

  function toggleHold() {
    if (heldIssueId) {
      const cell = navSwimlanes[navSwimlaneIndex]?.cells[navColumnIndex];
      const heldIssue = allIssues.find((i) => i.id === heldIssueId);
      const droppedId = heldIssueId;
      heldIssueId = null;
      $draggedIssueId = null;
      if (cell && heldIssue) {
        const column = columns[navColumnIndex]?.name ?? '';
        // Putting it back where it started is a fine "drop", not a refused move.
        if (cell.statusIds.includes(heldIssue.statusId)) announce($t('board.keyboardNav.dropped', { title: heldIssue.title, column }));
        else moveIssueToColumn(droppedId, cell.statusIds).then((moved) => announce(moved ? $t('board.keyboardNav.dropped', { title: heldIssue.title, column }) : $t('board.moveNotAllowed')));
      }
    } else {
      const issue = navSwimlanes[navSwimlaneIndex]?.cells[navColumnIndex]?.issues[navCardIndex];
      if (!issue) return;
      heldIssueId = issue.id;
      // The same signal a mouse drag sends, so columns the workflow won't allow are dimmed for keyboard users too.
      $draggedIssueId = issue.id;
      announce($t('board.keyboardNav.pickedUp', { title: issue.title }));
    }
  }
  function cancelHold() {
    heldIssueId = null;
    $draggedIssueId = null;
    announce($t('board.keyboardNav.cancelled'));
  }

  /** Space on a card, wired via IssueCard's `onGrab` prop: this fires during the DOM target
   *  phase, before the ancestor keydown handler below even runs, so it has to sync nav position
   *  itself first (it may have gotten focus via a plain Tab, not our own arrow-key movement). */
  function handleCardGrab(issueId: string) {
    const pos = findNavPosition(issueId);
    if (pos) [navSwimlaneIndex, navColumnIndex, navCardIndex] = pos;
    toggleHold();
  }

  /** Syncs nav position from whichever board element actually has focus — it may have gotten
   *  there via a plain Tab or a mouse click rather than our own arrow-key movement. Returns false
   *  (and does nothing else) when focus isn't on a card or empty-cell placeholder at all. */
  function resyncNavPosition(target: HTMLElement): boolean {
    const isCard = target.classList?.contains('card');
    const isNavCell = target.classList?.contains('nav-cell');
    if (!isCard && !isNavCell) return false;
    if (isCard) {
      const pos = findNavPosition(target.id.replace('issue-card-', ''));
      if (pos) [navSwimlaneIndex, navColumnIndex, navCardIndex] = pos;
    } else {
      const [si, ci] = target.id.replace('nav-cell-', '').split('-').map(Number);
      navSwimlaneIndex = si;
      navColumnIndex = ci;
      navCardIndex = 0;
    }
    return true;
  }

  /** Single keydown listener on the board — only acts when focus is actually on a card or an
   *  empty-cell placeholder, so typing elsewhere on the page (search box, sidebar) is untouched.
   *  Listens on the window, not just this view's own wrapper: nothing is focused by default when
   *  the page loads (or after a plain click on empty space), and a listener scoped to the board
   *  would never see a keydown that fires on some ancestor like <main> instead — arrow keys would
   *  silently do nothing until the user happened to Tab all the way to a card first. Resyncing
   *  from whatever's actually focused (if it's a card/cell) still works the same as before; when
   *  nothing relevant is focused, movement just starts from wherever nav position already was
   *  (the first cell, initially), so arrows always do *something* the first time they're pressed. */
  function handleBoardKeydown(e: KeyboardEvent) {
    const target = e.target as HTMLElement;
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable) return;
    resyncNavPosition(target);
    switch (e.key) {
      case 'ArrowUp': e.preventDefault(); moveVertical(-1); break;
      case 'ArrowDown': e.preventDefault(); moveVertical(1); break;
      case 'ArrowLeft': e.preventDefault(); moveHorizontal(-1); break;
      case 'ArrowRight': e.preventDefault(); moveHorizontal(1); break;
      case 'Escape': if (heldIssueId) { e.preventDefault(); cancelHold(); } break;
      // Cards handle Space themselves via the `onGrab` prop below (so IssueCard's own handler
      // and this one don't both fire for the same press); only the empty-cell placeholder needs
      // it handled here, since it has no card-level handler at all.
      case ' ':
        if (!(e.target as HTMLElement).classList.contains('card')) { e.preventDefault(); toggleHold(); }
        break;
    }
  }

  /** Display-only grouping color, not domain data — falls back to the accent for any epic beyond the ones we have a curated color for. */
  const EPIC_PALETTE = ['var(--epic-a)', 'var(--epic-b)', 'var(--epic-c)', 'var(--info)', 'var(--success)', 'var(--warning)'];
  function colorForEpic(epicId: string): string {
    // A stable pick per epic id, so any epic gets a color and it doesn't change between renders.
    let hash = 0;
    for (let i = 0; i < epicId.length; i++) hash = (hash * 31 + epicId.charCodeAt(i)) >>> 0;
    return EPIC_PALETTE[hash % EPIC_PALETTE.length];
  }

  /**
   * Issues whose `parentId` is the given epic. Derives from the live store on every call
   * rather than being precomputed, so it can't go stale the moment an issue's `parentId`
   * or `statusId` changes at runtime.
   */
  function issuesForEpic(all: Issue[], epicId: string): Issue[] {
    return all.filter((i) => i.parentId === epicId);
  }

  /** Issues whose `statusId` falls within a board column's `statusIds`. */
  function issuesInColumn(all: Issue[], statusIds: string[]): Issue[] {
    return all.filter((i) => statusIds.includes(i.statusId));
  }

  /** Unique key for one epic/column intersection, used to key the drag-over highlight. */
  function cellKey(epicId: string, columnId: string): string {
    return `${epicId}:${columnId}`;
  }

  /** Reads the dragged issue's id off the drop event and moves it into this column's first status. */
  function handleDrop(e: DragEvent, statusIds: string[]) {
    e.preventDefault();
    dragOverCell = null;
    const issueId = e.dataTransfer?.getData('text/issue-id');
    if (issueId) moveIssueToColumn(issueId, statusIds);
  }

  /** Whether the issue being dragged may be dropped on a column — only columns holding a status its workflow lets it move to (or the column it is already in) accept the drop. */
  function acceptsDrop(statusIds: string[]): boolean {
    const dragged = $draggedIssueId ? $issuesStore.find((i) => i.id === $draggedIssueId) : undefined;
    if (!dragged) return true;
    return statusIds.includes(dragged.statusId) || legalColumnTarget($workflow, statusIds, dragged.statusId) !== undefined;
  }

  function selectIssue(id: string) {
    $selectedIssueId = id;
  }

  $: allIssues = $issuesStore;
  $: epicTypeId = $issueTypes.find((t) => t.name === 'Epic')?.id;
  $: epics = allIssues.filter((i) => i.issueTypeId === epicTypeId);
  $: epicIds = new Set(epics.map((e) => e.id));
  // Epics carry a statusId too (so they render sensibly if ever shown as a card elsewhere),
  // but they aren't real work moving through the board — excluded here so WIP/column
  // counts reflect only the issues that actually sit in a column.
  // A running sprint scopes the board to its own issues (unless switched to "all"); epics stay visible as lanes either way.
  $: activeSprint = $sprints.find((s) => s.state === 'active');
  $: scopedIssues = scopeIssues(allIssues, activeSprint, $boardScope).filter((i) => i.issueTypeId !== epicTypeId);
  $: trackedIssues = scopedIssues.filter((i) => issueMatchesFilters(i, $effectiveFilters));
  // Issues with no epic (or one that's since been deleted) have nowhere to render in the
  // swimlane-per-epic layout below otherwise — on a brand-new project with zero epics yet,
  // every issue would silently vanish from the board despite existing.
  $: ungroupedIssues = trackedIssues.filter((i) => !i.parentId || !epicIds.has(i.parentId));
  // Nothing to lay out: say why instead of drawing empty lanes. No issues at all (epics aside) is a new project; issues
  // that exist but are all filtered out is a different message with a way back.
  $: hasWork = allIssues.some((i) => i.issueTypeId !== epicTypeId);
  $: emptyMode = !hasWork && epics.length === 0 ? ('project' as const) : scopedIssues.length > 0 && trackedIssues.length === 0 ? ('filtered' as const) : null;
  // A status listed in two columns would draw its cards twice (same element id); show each in just one.
  $: columns = dedupeBoardColumns($board?.columns ?? []);
  $: columnCounts = columns.map((col) => issuesInColumn(trackedIssues, col.statusIds).length);
  $: doneStatusIds = new Set(
    ($workflow?.statuses ?? [])
      .filter((s) => $statusCategories.find((c) => c.id === s.categoryId)?.type === 'done')
      .map((s) => s.id),
  );
  // Same swimlane order/gating as the markup below — one source of truth so the nav grid never
  // drifts from what's actually rendered.
  $: navSwimlanes = [
    ...(ungroupedIssues.length > 0 || epics.length === 0
      ? [{ cells: columns.map((col) => ({ statusIds: col.statusIds, issues: issuesInColumn(ungroupedIssues, col.statusIds) })) }]
      : []),
    ...epics.map((epic) => ({
      cells: columns.map((col) => ({ statusIds: col.statusIds, issues: issuesInColumn(issuesForEpic(trackedIssues, epic.id), col.statusIds) })),
    })),
  ] satisfies NavSwimlane[];
  $: noEpicLaneOffset = ungroupedIssues.length > 0 || epics.length === 0 ? 1 : 0;

  // The column headers sit outside the scrolling area (see .board-frame in the styles) and follow its horizontal scroll;
  // a scrollbar that takes up width (not an overlay one) is allowed for so the columns line up.
  let scroller: HTMLElement;
  let headClip: HTMLElement;
  let scrollbarWidth = 0;
  function syncHeader() {
    if (!scroller || !headClip) return;
    headClip.scrollLeft = scroller.scrollLeft;
    scrollbarWidth = scroller.offsetWidth - scroller.clientWidth;
  }
  afterUpdate(syncHeader);
</script>

<svelte:window on:keydown={handleBoardKeydown} on:resize={syncHeader} />

<SearchFilterBar />
<BoardScope />
<div class="board-frame">
  <KeyboardNavHint message={$t('board.keyboardNav.hint')} {announcement} />
  <!-- With nothing to show (an empty project, or a search and filters that match no issue) the columns have nothing to head: the message below stands alone. -->
  {#if !emptyMode}
  <div class="board-head-clip" bind:this={headClip} style="--cols:{Math.max(columns.length, 1)}; padding-right: {20 + scrollbarWidth}px">
    <div class="board-head">
      {#each columns as col, i}
        <div class="col-head">
          <div class="col-head-title">
            <span class="col-dot" class:inProgress={columnKind(col.statusIds, $workflow, $statusCategories) === 'inProgress'} class:done={columnKind(col.statusIds, $workflow, $statusCategories) === 'done'}></span>
            <span class="col-name">{col.name}</span>
            {#if !col.wipLimit}<span class="col-count">{columnCounts[i]}</span>{/if}
          </div>
          {#if col.wipLimit}
            <span class="wip-badge mono" class:at-limit={columnCounts[i] >= col.wipLimit}>{columnCounts[i]}·{col.wipLimit}</span>
          {/if}
        </div>
      {/each}
    </div>
  </div>
  {/if}

  <div class="board-wrap" bind:this={scroller} on:scroll={syncHeader}>
  <div class="board-inner" style="--cols:{Math.max(columns.length, 1)}">

    {#if emptyMode}
      <EmptyBoard mode={emptyMode} />
    {:else}
    <!-- Also shown when there are no epics at all (even with zero ungrouped issues) — without
         that, a project with no epics and no issues yet rendered a totally blank board: column
         headers with nothing underneath, no "No issues" placeholder, nothing to click into. -->
    {#if ungroupedIssues.length > 0 || epics.length === 0}
      <div class="swimlane">
        <div class="swimlane-head">
          <span class="epic-dot" style="background:var(--text-3)"></span>
          <span class="epic-name">{$t('board.noEpic')}</span>
        </div>
        <div class="swimlane-body">
          {#each columns as col, ci}
            {@const cellIssues = issuesInColumn(ungroupedIssues, col.statusIds)}
            {@const key = cellKey('no-epic', col.id)}
            <!-- svelte-ignore a11y_no_noninteractive_tabindex: tabindex is only ever -1 (never in the Tab order): it makes an empty cell a target the arrow-key navigation can move a held card into. -->
            <div
              id="nav-cell-0-{ci}"
              role="group"
              aria-label={col.name}
              class="cell"
              class:drag-over={dragOverCell === key}
              class:drop-blocked={$draggedIssueId && !acceptsDrop(col.statusIds)}
              class:dragging={!!$draggedIssueId}
              class:nav-cell={cellIssues.length === 0}
              tabindex={cellIssues.length === 0 ? -1 : undefined}
              on:dragover={(e) => { if (acceptsDrop(col.statusIds)) { e.preventDefault(); dragOverCell = key; } }}
              on:dragleave={() => (dragOverCell = null)}
              on:drop={(e) => handleDrop(e, col.statusIds)}
            >
              <span class="cell-label">{col.name}</span>
              {#if cellIssues.length === 0}
                <div class="cell-empty"><span>{$t('board.noIssues')}</span></div>
              {:else}
                <div class="cell-list" role="list" aria-label="{col.name} — {$t('board.noEpic')}">
                  {#each cellIssues as issue (issue.id)}
                    <div role="listitem">
                      <IssueCard
                        {issue}
                        selected={issue.id === $selectedIssueId}
                        onSelect={selectIssue}
                        {doneStatusIds}
                        {columns}
                        onMove={moveIssueToColumn}
                        held={heldIssueId === issue.id}
                        onGrab={handleCardGrab}
                      />
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          {/each}
        </div>
      </div>
    {/if}

    {#each epics as epic, epicIdx}
      {@const si = noEpicLaneOffset + epicIdx}
      {@const epicIssues = issuesForEpic(allIssues, epic.id)}
      {@const doneCount = epicIssues.filter((i) => doneStatusIds.has(i.statusId)).length}
      {@const total = epicIssues.length}
      {@const epicTrackedIssues = issuesForEpic(trackedIssues, epic.id)}
      <div class="swimlane">
        <div class="swimlane-head">
          <span class="epic-dot" style="background:{colorForEpic(epic.id)}"></span>
          <span class="epic-name">{epic.title}</span>
          <div class="epic-bar"><span style="width:{total ? (doneCount / total) * 100 : 0}%;background:{colorForEpic(epic.id)}"></span></div>
          <span class="epic-progress mono">{doneCount}/{total}</span>
        </div>
        <div class="swimlane-body">
          {#each columns as col, ci}
            {@const cellIssues = issuesInColumn(epicTrackedIssues, col.statusIds)}
            {@const key = cellKey(epic.id, col.id)}
            <!-- svelte-ignore a11y_no_noninteractive_tabindex: tabindex is only ever -1 (never in the Tab order): it makes an empty cell a target the arrow-key navigation can move a held card into. -->
            <div
              id="nav-cell-{si}-{ci}"
              role="group"
              aria-label={col.name}
              class="cell"
              class:drag-over={dragOverCell === key}
              class:drop-blocked={$draggedIssueId && !acceptsDrop(col.statusIds)}
              class:dragging={!!$draggedIssueId}
              class:nav-cell={cellIssues.length === 0}
              tabindex={cellIssues.length === 0 ? -1 : undefined}
              on:dragover={(e) => { if (acceptsDrop(col.statusIds)) { e.preventDefault(); dragOverCell = key; } }}
              on:dragleave={() => (dragOverCell = null)}
              on:drop={(e) => handleDrop(e, col.statusIds)}
            >
              <span class="cell-label">{col.name}</span>
              {#if cellIssues.length === 0}
                <div class="cell-empty"><span>{$t('board.noIssues')}</span></div>
              {:else}
                <div class="cell-list" role="list" aria-label="{col.name} — {epic.title}">
                  {#each cellIssues as issue (issue.id)}
                    <div role="listitem">
                      <IssueCard
                        {issue}
                        selected={issue.id === $selectedIssueId}
                        onSelect={selectIssue}
                        {doneStatusIds}
                        {columns}
                        onMove={moveIssueToColumn}
                        held={heldIssueId === issue.id}
                        onGrab={handleCardGrab}
                      />
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          {/each}
        </div>
      </div>
    {/each}
    {/if}
  </div>
  </div>
</div>

<style>
  /* The column headers are not sticky inside the scrolling area: Safari painted a strip of the scrolled cards above a stuck
     header. Instead the board is a frame: the header row on top (clipped, and following the scroller's sideways scroll
     from the script), the scroller below, so nothing can scroll under the header. */
  .board-frame { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
  .board-frame > :global(.keyboard-nav-hint) { margin: 16px 20px 0; flex: none; }
  .board-head-clip { flex: none; overflow: hidden; padding: 0 20px; background: var(--bg); }
  /* A column so the board can stretch to the area's height: the empty-board message uses that to fill the screen. */
  .board-wrap { flex: 1; overflow: auto; padding: 0 20px 28px; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
  /* --cols is set inline from the board's real column count; the grids below size to it so a 3-column board
     fills the width and a 6-column one stays on a single row instead of wrapping under the header. */
  .board-inner, .board-head { min-width: calc(var(--cols, 4) * 200px + (var(--cols, 4) - 1) * 14px); }
  .board-inner { flex: 1 0 auto; display: flex; flex-direction: column; }
  .board-inner > :global(.swimlane) { flex: none; }
  .board-head {
    display: grid; grid-template-columns: repeat(var(--cols, 4), minmax(200px, 1fr)); gap: 14px;
    padding: 12px 0 10px;
  }
  .col-head { display: flex; align-items: center; justify-content: space-between; padding: 2px 6px; }
  .col-head-title { display: flex; align-items: center; gap: 7px; }
  .col-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--text-3); }
  .col-dot.inProgress { background: var(--info); }
  .col-dot.done { background: var(--success); }
  .col-name { font-size: var(--fs-xs); font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--text-2); }
  .col-count { font-size: var(--fs-xs); color: var(--text-3); }
  .wip-badge { font-size: var(--fs-xs); font-weight: 600; padding: 1px 7px; border-radius: var(--r-pill); background: var(--success-soft); color: var(--success); }
  .wip-badge.at-limit { background: var(--warning-soft); color: var(--warning); }

  .swimlane { margin-bottom: 6px; }
  .swimlane-head { display: flex; align-items: center; gap: 10px; padding: 12px 6px 8px; margin-top: 8px; }
  .epic-dot { width: 9px; height: 9px; border-radius: var(--r-sm); flex: 0 0 9px; }
  .epic-name { font-size: var(--fs-sm); font-weight: 700; color: var(--text); }
  .epic-progress { font-size: var(--fs-xs); color: var(--text-3); }
  .epic-bar { width: 64px; height: 4px; border-radius: var(--r-pill); background: var(--surface-sunken); overflow: hidden; }
  .epic-bar > span { display: block; height: 100%; border-radius: var(--r-pill); }
  .swimlane-body { display: grid; grid-template-columns: repeat(var(--cols, 4), minmax(200px, 1fr)); gap: 14px; }
  /* No panel behind the cards: the column header already says where you are, and a box around boxes made every board
     look busy. The cell is just a drop zone; it only draws itself while something is dragged over it. */
  .cell {
    border-radius: var(--r-md); padding: 0; min-height: 56px;
    display: flex; flex-direction: column; gap: 8px; transition: background var(--dur-1) ease;
  }
  .cell-list { display: flex; flex-direction: column; gap: 8px; }
  .cell.drop-blocked { opacity: .45; }
  .cell.drag-over { background: var(--accent-soft); outline: 2px dashed var(--accent); outline-offset: -2px; }
  /* Empty cells are always focusable (tabindex="-1") so a held card can be walked into a column
     with nothing in it yet. */
  .cell.nav-cell:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; background: var(--accent-soft); }
  .cell-empty { display: flex; align-items: center; justify-content: center; color: var(--text-3); font-size: var(--fs-xs); min-height: 40px; border-radius: var(--r-md); }
  /* An empty cell is plain space until a card is being dragged, then it shows where it can land. */
  .cell-empty > span { opacity: 0; transition: opacity var(--dur-1) ease; }
  .cell.dragging .cell-empty { border: 1px dashed var(--border); }
  .cell.dragging .cell-empty > span { opacity: 1; }
  .cell-label { display: none; }

  /* Below this width, four side-by-side 200px-min columns simply can't fit — a horizontal-
     scrolling kanban left you looking at slivers of two columns at once with the header
     misaligned from what was actually on screen. Instead each swimlane becomes a single
     vertical stack of columns, each labeled since the shared sticky header is gone. */
  @media (max-width: 640px) {
    .board-wrap { padding: 12px 10px 20px; }
    .board-inner { min-width: 0; }
    .board-head-clip { display: none; }
    .swimlane-body { grid-template-columns: 1fr; gap: 12px; }
    .cell-label { display: block; font-size: var(--fs-sm); font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--text-3); margin-bottom: 2px; }
    .cell { padding: 0; gap: 10px; }
    .swimlane-head { padding: 14px 4px 10px; gap: 12px; }
    .epic-name { font-size: var(--fs-md); }
    .epic-progress { font-size: var(--fs-sm); }
  }
</style>
