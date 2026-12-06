<script lang="ts">
  // Mounted identically at the top of Board.svelte, MobileBoard.svelte, and Backlog.svelte —
  // no props, reads/writes issueFiltersStore directly so all three share one search/filter
  // state instead of each view starting fresh.
  import Icon from './Icon.svelte';
  import Avatar from './Avatar.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import { issueFiltersStore, activeFilterCount, clearFilters, filtersToQuery, queryToFilters, searchCatalog, effectiveFilters, issueMatchesFilters } from '../stores/issueFilters';
  import { tick } from 'svelte';
  import { applySuggestion, norm, removeFacetValue, resolveQuery, sharedNames, suggest, suggestIssues, tokenAt, type SearchKey, type Suggestion } from '../searchQuery';
  import Popover from './ui/Popover.svelte';
  import PriorityIcon from './PriorityIcon.svelte';
  import { pushToast } from '../stores/toast';
  import { currentUser } from '../stores/auth';
  import { isMobile } from '../stores/viewport';
  import { featureFlags, issuesStore, issueTypes, labels, removeView, saveView, savedViews, selectedIssueId, users, workflow } from '../stores/workspace';
  import { splitHumansAndAgents, displayName } from '../util';
  import { t } from '../i18n';

  let showFilterPanel = false;

  // ---- Predictive search: `key:value` words (see searchQuery.ts) with a dropdown that completes keys and values ----
  /** People who share a display name get their email shown beside it, to tell them apart. */
  $: sharedPeople = sharedNames($searchCatalog);
  const KEY_SECTION: Record<SearchKey, string> = {
    assignee: 'filters.sectionAssignee',
    team: 'filters.sectionTeam',
    label: 'filters.sectionLabel',
    priority: 'filters.sectionPriority',
    type: 'filters.sectionType',
    status: 'filters.sectionStatus',
  };
  /** Finishing a `key:` word lists every match for that key (all the people, say), and the list scrolls; other suggestions stay at 8. */
  const MAX_VALUE_ROWS = 200;
  let inputEl: HTMLInputElement;
  let caret = 0;
  let focused = false;
  let dismissed = false;
  /** Set when Down Arrow or Enter asked for the list in an empty box: nothing is suggested just for focusing it. */
  let onDemand = false;
  /** The row chosen with the arrow keys, or -1 for none. */
  let active = -1;

  $: query = $issueFiltersStore.query;
  $: filterRows = focused && !dismissed && (query.trim() !== '' || onDemand) ? suggest(query, caret, $searchCatalog, 8, { assignee: $issueFiltersStore.assigneeIds, label: $issueFiltersStore.labelIds, priority: $issueFiltersStore.priorities, type: $issueFiltersStore.issueTypeIds, status: $issueFiltersStore.statusIds }, MAX_VALUE_ROWS) : [];
  // Issues that match the free words (and any typed filters), offered after the filter completions: choosing one opens it.
  $: freeText = $effectiveFilters.query.trim();
  $: issueRows =
    focused && !dismissed && freeText.length >= 2 && !tokenAt(query, caret)?.key
      ? suggestIssues($issuesStore.filter((i) => issueMatchesFilters(i, $effectiveFilters)), freeText)
      : [];
  $: suggestions = [...filterRows, ...issueRows] as Suggestion[];
  $: invalidWords = resolveQuery(query, $searchCatalog).invalid;
  // Enter and Tab complete the highlighted row. With nothing chosen by arrow, the first row counts as highlighted only while
  // finishing a `key:` word or a key name, where completing is plainly what is wanted; a plain word like "bug" is left alone.
  $: completing = query.trim() !== '' && suggestions.length > 0 && (suggestions[0].kind === 'key' || !!tokenAt(query, caret)?.key);
  $: highlighted = suggestions.length === 0 ? -1 : active >= 0 && active < suggestions.length ? active : completing ? 0 : -1;

  function syncCaret() {
    caret = inputEl?.selectionStart ?? query.length;
  }
  function handleInput() {
    dismissed = false;
    onDemand = false;
    active = -1;
    syncCaret();
  }
  async function accept(choice: Suggestion) {
    if (choice.kind === 'issue') {
      $selectedIssueId = choice.issueId;
      dismissed = true;
      active = -1;
      return;
    }
    const next = applySuggestion(query, caret, choice);
    issueFiltersStore.update((f) => ({ ...f, query: next.text }));
    await tick();
    inputEl.focus();
    inputEl.setSelectionRange(next.caret, next.caret);
    caret = next.caret;
    dismissed = false;
    onDemand = false;
    active = -1;
  }
  /** The list scrolls once it is taller than its box, so the row the arrow keys just chose has to be brought into view. */
  function showActiveRow() {
    const row = active;
    void tick().then(() => document.getElementById(`search-option-${row}`)?.scrollIntoView?.({ block: 'nearest' }));
  }
  function handleSearchKeydown(e: KeyboardEvent) {
    if (suggestions.length === 0) {
      // Nothing is offered just for focusing an empty box: Down Arrow (or Enter) asks for the list, and Down Arrow also
      // brings it back after Escape.
      const empty = query.trim() === '';
      if ((e.key === 'ArrowDown' && (empty || dismissed)) || (e.key === 'Enter' && empty)) {
        e.preventDefault();
        dismissed = false;
        onDemand = true;
        active = e.key === 'ArrowDown' ? 0 : -1;
      }
      return;
    }
    const n = suggestions.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      active = highlighted < 0 ? 0 : (highlighted + 1) % n;
      showActiveRow();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      active = highlighted <= 0 ? n - 1 : highlighted - 1;
      showActiveRow();
    } else if ((e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) && highlighted >= 0) {
      e.preventDefault();
      void accept(suggestions[highlighted]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      dismissed = true;
      onDemand = false;
    }
  }

  // Saved views: the board's own default view has no owner, so only views people made are listed.
  let viewsOpen = false;
  let viewName = '';
  let viewShared = false;
  let savingView = false;
  $: myViews = $savedViews.filter((v) => v.ownerId && (v.ownerId === $currentUser?.id || v.isShared));
  $: canSave = viewName.trim() !== '' && ($issueFiltersStore.query.trim() !== '' || $activeFilterCount > 0);

  function applyView(id: string) {
    const view = $savedViews.find((v) => v.id === id);
    if (view) issueFiltersStore.set(queryToFilters(view.query));
    viewsOpen = false;
  }
  async function saveCurrent() {
    if (!canSave || savingView) return;
    savingView = true;
    try {
      await saveView(viewName.trim(), viewShared, filtersToQuery($issueFiltersStore));
      viewName = '';
      viewShared = false;
    } catch (err) {
      pushToast(err instanceof Error ? err.message : $t('filters.viewFailed'), 'error');
    } finally {
      savingView = false;
    }
  }
  async function deleteView(id: string) {
    try {
      await removeView(id);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : $t('filters.viewFailed'), 'error');
    }
  }

  $: epicTypeId = $issueTypes.find((it) => it.name === 'Epic')?.id;
  $: filterableTypes = $issueTypes.filter((it) => it.id !== epicTypeId);
  $: ({ humans: assignableUsers } = splitHumansAndAgents($users));

  const PRIORITIES = ['highest', 'high', 'medium', 'low', 'lowest'] as const;

  type Facet = 'assigneeIds' | 'labelIds' | 'priorities' | 'issueTypeIds' | 'statusIds';

  /**
   * Ticks or unticks one choice. A box shows ticked when the choice is applied, whether it was ticked here or typed in the
   * search box (`assignee:"Leon Slavin"`), so unticking a typed one also takes its word out of the box.
   */
  function toggleChoice(facet: Facet, key: SearchKey, id: string) {
    const applied = $effectiveFilters[facet].includes(id);
    issueFiltersStore.update((f) => ({
      ...f,
      [facet]: applied ? f[facet].filter((v) => v !== id) : [...f[facet], id],
      query: applied ? removeFacetValue(f.query, key, id, $searchCatalog) : f.query,
    }));
  }
  const toggleAssignee = (id: string) => toggleChoice('assigneeIds', 'assignee', id);
  const toggleLabel = (id: string) => toggleChoice('labelIds', 'label', id);
  const togglePriority = (p: string) => toggleChoice('priorities', 'priority', p);
  const toggleType = (id: string) => toggleChoice('issueTypeIds', 'type', id);
  const toggleStatus = (id: string) => toggleChoice('statusIds', 'status', id);

  /**
   * Closes the panel on a click outside the whole control. Attached to the wrapper around the Filters button and the panel (not
   * the panel alone): otherwise a click on the button counts as "outside", closes the panel, and then the button's own toggle
   * opens it again, so the button could never close it. The BottomSheet handles its own dismissal on a phone.
   */
  function closeOnClickOutside(node: HTMLElement, close: () => void) {
    function handleClick(event: MouseEvent) {
      if (!node.contains(event.target as Node)) close();
    }
    document.addEventListener('click', handleClick, true);
    return { destroy: () => document.removeEventListener('click', handleClick, true) };
  }
</script>

<div class="search-filter-bar">
  <div class="search-box">
    <div class="search-field">
      <Icon name="search" size={14} />
      <input
        type="text"
        bind:this={inputEl}
        placeholder={$t('filters.searchPlaceholder')}
        aria-label={$t('filters.searchPlaceholder')}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={suggestions.length > 0}
        aria-controls="search-suggestions"
        aria-activedescendant={highlighted >= 0 ? `search-option-${highlighted}` : undefined}
        aria-invalid={invalidWords.length > 0}
        autocomplete="off"
        spellcheck="false"
        bind:value={$issueFiltersStore.query}
        on:input={handleInput}
        on:keydown={handleSearchKeydown}
        on:keyup={syncCaret}
        on:click={syncCaret}
        on:focus={() => { focused = true; dismissed = false; onDemand = false; syncCaret(); }}
        on:blur={() => { focused = false; onDemand = false; }}
      />
    </div>
    {#if suggestions.length > 0}
      <!-- mousedown on the list itself (its scrollbar) is kept from moving focus off the search box: grabbing the scrollbar would otherwise blur it, which closes the list. -->
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <ul class="suggest" id="search-suggestions" role="listbox" aria-label={$t('filters.suggestions')} on:mousedown={(e) => e.target === e.currentTarget && e.preventDefault()}>
        {#each suggestions as choice, i (`${i}:${choice.insert}`)}
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus -->
          <li id="search-option-{i}" role="option" aria-selected={i === highlighted} class="suggest-row" class:active={i === highlighted} class:first-issue={choice.kind === 'issue' && suggestions[i - 1]?.kind !== 'issue' && i > 0} on:mousedown|preventDefault on:click={() => accept(choice)}>
            {#if choice.kind === 'key'}
              <span class="s-key">{choice.label}</span><span class="s-hint">{$t(KEY_SECTION[choice.key])}</span>
            {:else if choice.kind === 'issue'}
              <span class="s-tag">{choice.issueKey}</span><span class="s-value s-title">{choice.label}</span>
            {:else}
              <span class="s-tag">{choice.key}:</span>
              {#if choice.key === 'priority'}<PriorityIcon priority={choice.label} />{/if}
              {#if choice.person}<Avatar userId={choice.person.id} name={choice.person.name} avatarUrl={choice.person.avatarUrl} size={22} />{/if}
              {#if choice.color}<span class="ldot" style="background:{choice.color}"></span>{/if}
              <span class="s-value">{choice.label}</span>{#if choice.detail}<span class="s-hint">{choice.detail}</span>{/if}
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
  <Popover bind:open={viewsOpen} align="end" label={$t('filters.viewsButton')} fixed>
    <button slot="trigger" type="button" class="views-btn" class:active={viewsOpen} aria-label={$t('filters.viewsButton')} data-popover-trigger aria-expanded={viewsOpen} on:click={() => (viewsOpen = !viewsOpen)}>
      <Icon name="bookmark" size={13} />
      <span class="btn-label">{$t('filters.viewsButton')}</span>
    </button>
    <div class="views-panel">
      {#if myViews.length === 0}
        <p class="views-empty">{$t('filters.noViews')}</p>
      {:else}
        {#each myViews as v (v.id)}
          <div class="view-row">
            <button type="button" class="view-apply" on:click={() => applyView(v.id)}>{v.name}</button>
            {#if v.ownerId === $currentUser?.id}
              <button type="button" class="view-delete" aria-label={$t('common.removeNamed', { name: v.name })} on:click={() => deleteView(v.id)}><Icon name="x" size={11} /></button>
            {/if}
          </div>
        {/each}
      {/if}
      <form class="view-save" on:submit|preventDefault={saveCurrent}>
        <div class="filter-section-label">{$t('filters.saveHeading')}</div>
        <input type="text" bind:value={viewName} placeholder={$t('filters.viewNamePlaceholder')} aria-label={$t('filters.viewNamePlaceholder')} maxlength="60" />
        <label class="filter-option"><input type="checkbox" bind:checked={viewShared} />{$t('filters.shareView')}</label>
        <button type="submit" class="btn primary small" disabled={!canSave || savingView}>{$t('filters.saveButton')}</button>
      </form>
    </div>
  </Popover>
  <div class="filter-control" use:closeOnClickOutside={() => (showFilterPanel = false)}>
    <button type="button" class="filter-btn" class:active={$activeFilterCount > 0} aria-label={$t('filters.button')} on:click={() => (showFilterPanel = !showFilterPanel)}>
      <Icon name="lines" size={13} />
      <span class="btn-label">{$t('filters.button')}</span>
      {#if $activeFilterCount > 0}<span class="filter-count">{$activeFilterCount}</span>{/if}
    </button>

    {#if $isMobile}
      <BottomSheet open={showFilterPanel} title={$t('filters.title')} onClose={() => (showFilterPanel = false)}>
        {@render filterSections()}
      </BottomSheet>
    {:else if showFilterPanel}
      <div class="filter-popover">
        {@render filterSections()}
      </div>
    {/if}
  </div>
  {#if invalidWords.length > 0}
    <p class="search-hint" role="status">{$t('filters.tokenNoMatch', { token: invalidWords.join(' ') })}</p>
  {/if}
</div>

{#snippet filterSections()}
  <div class="filter-section">
    <div class="filter-section-label">{$t('filters.sectionAssignee')}</div>
    {#each assignableUsers as u (u.id)}
      <label class="filter-option">
        <input type="checkbox" checked={$effectiveFilters.assigneeIds.includes(u.id)} on:change={() => toggleAssignee(u.id)} />
        <Avatar userId={u.id} name={displayName(u)} avatarUrl={u.avatarUrl} size={22} />
        {displayName(u)}
        {#if sharedPeople.has(norm(displayName(u)))}<span class="opt-detail">{u.email}</span>{/if}
      </label>
    {/each}
  </div>

  {#if $featureFlags.labels && $labels.length}
    <div class="filter-section">
      <div class="filter-section-label">{$t('filters.sectionLabel')}</div>
      {#each $labels as l (l.id)}
        <label class="filter-option">
          <input type="checkbox" checked={$effectiveFilters.labelIds.includes(l.id)} on:change={() => toggleLabel(l.id)} />
          <span class="ldot" style="background:{l.color}"></span>
          {l.name}
        </label>
      {/each}
    </div>
  {/if}

  {#if $featureFlags.priority}
    <div class="filter-section">
      <div class="filter-section-label">{$t('filters.sectionPriority')}</div>
      {#each PRIORITIES as p}
        <label class="filter-option">
          <input type="checkbox" checked={$effectiveFilters.priorities.includes(p)} on:change={() => togglePriority(p)} />
          <PriorityIcon priority={p} />
          {$t(`common.priority.${p}`)}
        </label>
      {/each}
    </div>
  {/if}

  <div class="filter-section">
    <div class="filter-section-label">{$t('filters.sectionType')}</div>
    {#each filterableTypes as it (it.id)}
      <label class="filter-option">
        <input type="checkbox" checked={$effectiveFilters.issueTypeIds.includes(it.id)} on:change={() => toggleType(it.id)} />
        {it.name}
      </label>
    {/each}
  </div>

  <div class="filter-section">
    <div class="filter-section-label">{$t('filters.sectionStatus')}</div>
    {#each $workflow?.statuses ?? [] as s (s.id)}
      <label class="filter-option">
        <input type="checkbox" checked={$effectiveFilters.statusIds.includes(s.id)} on:change={() => toggleStatus(s.id)} />
        {s.name}
      </label>
    {/each}
  </div>

  <button type="button" class="clear-link" on:click={clearFilters}>{$t('filters.clear')}</button>
{/snippet}

<style>
  .search-filter-bar { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px 20px 0; }
  .search-box { flex: 1; min-width: 0; position: relative; }
  .search-field {
    display: flex; align-items: center; gap: 8px; min-width: 0; height: 32px;
    box-sizing: border-box; background: var(--component-control-bg, var(--surface-2)); border: 1px solid var(--border); border-radius: var(--r-md); padding: 0 10px;
    color: var(--text-3);
  }
  .search-field:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: 1px; }
  .suggest {
    position: absolute; top: calc(100% + 4px); left: 0; right: 0; z-index: 30; margin: 0; padding: 4px; list-style: none;
    background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); box-shadow: var(--shadow-lg);
    max-height: 320px; overflow-y: auto;
  }
  .suggest-row { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: var(--r-sm); font-size: var(--fs-sm); color: var(--text); cursor: pointer; }
  .suggest-row.active, .suggest-row:hover { background: var(--surface-2); }
  .suggest-row.first-issue { margin-top: 4px; border-top: 1px solid var(--border); border-top-left-radius: 0; border-top-right-radius: 0; padding-top: 8px; }
  .s-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .s-key { font-family: ui-monospace, Menlo, Consolas, monospace; font-weight: 600; }
  .s-hint { margin-left: auto; color: var(--text-3); font-size: var(--fs-xs); }
  .s-tag { color: var(--text-3); font-family: ui-monospace, Menlo, Consolas, monospace; font-size: var(--fs-xs); }
  .search-hint { flex: 0 0 100%; margin: 0; font-size: var(--fs-sm); color: var(--warning, var(--text-2)); }
  .search-field input {
    flex: 1; min-width: 0; height: 100%; font: inherit; font-size: var(--fs-sm); color: var(--text); background: none;
    border: none; outline: none; padding: 0;
  }
  .search-field input::placeholder { color: var(--text-3); }
  .filter-control { position: relative; }
  .filter-btn, .views-btn {
    display: flex; align-items: center; gap: 6px; font-size: var(--fs-sm); font-weight: 600; box-sizing: border-box;
    color: var(--text-2); background: var(--component-control-bg, var(--surface-2)); border: 1px solid var(--border); border-radius: var(--r-md);
    padding: 0 12px; height: 32px; white-space: nowrap;
  }
  .filter-btn:hover, .filter-btn.active, .views-btn:hover, .views-btn.active { color: var(--text); border-color: var(--border-strong); }
  .filter-count {
    display: inline-flex; align-items: center; justify-content: center; min-width: 16px; height: 16px;
    padding: 0 4px; border-radius: var(--r-pill); font-size: var(--fs-xs); font-weight: 700; color: var(--accent-on); background: var(--accent);
  }
  .filter-popover {
    position: absolute; top: calc(100% + 6px); right: 0; z-index: 20; min-width: 220px; max-width: 260px;
    background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); box-shadow: var(--shadow-lg);
    padding: 10px; max-height: 400px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px;
  }
  .filter-section { display: flex; flex-direction: column; gap: 2px; }
  .filter-section-label { font-size: var(--fs-xs); font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--text-3); margin-bottom: 3px; }
  .filter-option { display: flex; align-items: center; gap: 8px; font-size: var(--fs-sm); color: var(--text); padding: 5px 6px; border-radius: var(--r-sm); cursor: pointer; }
  .filter-option:hover { background: var(--surface-2); }
  .opt-detail { margin-left: auto; font-size: var(--fs-xs); color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .ldot { width: 8px; height: 8px; border-radius: var(--r-sm); flex: 0 0 8px; }
  .views-panel { display: flex; flex-direction: column; gap: 4px; min-width: 240px; max-width: 280px; padding: 6px; }
  .views-empty { margin: 4px 6px; font-size: var(--fs-sm); color: var(--text-3); }
  .view-row { display: flex; align-items: center; gap: 4px; }
  .view-apply { flex: 1; min-width: 0; text-align: left; font: inherit; font-size: var(--fs-sm); color: var(--text); background: none; border: none; padding: 6px; border-radius: var(--r-sm); cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .view-apply:hover { background: var(--surface-2); }
  .view-delete { display: flex; color: var(--text-3); background: none; border: none; padding: 6px; cursor: pointer; border-radius: var(--r-sm); }
  .view-delete:hover { color: var(--text); background: var(--surface-2); }
  .view-save { display: flex; flex-direction: column; gap: 6px; border-top: 1px solid var(--border); margin-top: 4px; padding-top: 8px; }
  .view-save input[type="text"] { font: inherit; font-size: var(--fs-sm); color: var(--text); background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--r-md); padding: 6px 8px; }
  .view-save .btn { align-self: flex-start; }
  .clear-link { align-self: flex-start; font-size: var(--fs-sm); font-weight: 600; color: var(--accent-strong); padding: 4px 6px; }

  @media (max-width: 767px) {
    /* One row: the search field takes what is left, and Views and Filters shrink to icon-only squares so the three fit side by
       side instead of the last one running off the edge. The row still wraps, but only so a notice such as "No match for ..."
       drops onto a line of its own (it is a full-width item) rather than squeezing the search field away. The rule underneath
       separates the bar from the list it filters. */
    .search-filter-bar { padding: 10px 12px; gap: 8px; border-bottom: 1px solid var(--border); }
    .search-field { max-width: none; height: 40px; }
    .btn-label { display: none; }
    .filter-btn, .views-btn { width: 40px; justify-content: center; padding: 0; }
    .filter-btn { position: relative; }
    .filter-count { position: absolute; top: -5px; right: -5px; }
    .suggest-row { padding: 11px 10px; font-size: var(--fs-lg); }
    .search-field input { font-size: var(--fs-lg); }
    .filter-btn, .views-btn { height: 40px; }
    .filter-option { padding: 11px 8px; font-size: var(--fs-lg); }
    .filter-option input[type="checkbox"] { width: 18px; height: 18px; }
    .filter-section-label { font-size: var(--fs-xs); }
    .clear-link { font-size: var(--fs-md); padding: 8px 6px; }
  }
</style>
