<script lang="ts">
  import Avatar from './Avatar.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import Icon from './Icon.svelte';
  import Popover from './ui/Popover.svelte';
  import { teamPeopleIds, type Team, type User } from '$domain';
  import { profileTrigger } from '../actions/profileTrigger';
  import { latestList, pendingLists, saveList } from '../stores/pendingLists';
  import { currentUser } from '../stores/auth';
  import { issuesStore, teams, users } from '../stores/workspace';
  import { isMobile } from '../stores/viewport';
  import { displayName, splitHumansAndAgents } from '../util';
  import { t, tn } from '../i18n';

  /**
   * Who an issue is assigned to: the chosen people as removable chips with their avatars, and a "+ Add" button that opens a
   * searchable list of everyone who can be assigned (a floating panel on a computer, a bottom sheet on a phone). Shared by the
   * issue panel and the New issue dialog so both look and behave the same.
   *
   * In the list: type to filter by name or email; Up and Down move, Enter picks or unpicks, Escape closes. "Assign to me" comes
   * first, then the people who already have the most issues in this project, then the rest alphabetically. Two people with the
   * same name are told apart by their email. Agents can't be assignees; they are attached separately.
   *
   * With `includeTeams`, teams come before the people: picking one adds everyone in it and its sub-teams, and picking it
   * again once they are all chosen takes them out. Teams settings reuses the picker, without that, to choose members.
   */
  /** The ids of the chosen people. */
  export let value: string[];
  /** Saves a new choice. One that takes a while must return its promise, so that saves are sent one at a time. */
  export let onChange: (ids: string[]) => unknown;
  /** Names what is being saved, for choices saved as they are made, so a save under way outlives this picker. See pendingLists. */
  export let saveKey: string | undefined = undefined;
  /** What is being chosen, as the list's accessible name and the phone sheet's title. Assignees unless given. */
  export let label: string | undefined = undefined;
  /** The text of the quick row that picks yourself. */
  export let meLabel: string | undefined = undefined;
  export let includeTeams = false;

  type Row = { key: string; kind: 'me' | 'person'; user: User } | { key: string; kind: 'team'; team: Team; peopleIds: string[] };

  $: title = label ?? $t('issueDrawer.assigneesLabel');

  const ownKey = `picker:${Math.random().toString(36).slice(2, 10)}`;
  $: key = saveKey ?? ownKey;
  $: chosen = $pendingLists[key] ?? value;

  let open = false;
  let query = '';
  let active = 0;
  const listId = `assignee-list-${Math.random().toString(36).slice(2, 8)}`;

  $: people = splitHumansAndAgents($users).humans;

  // People who already carry the most of this project's issues are the likeliest picks, so they lead the list.
  $: load = (() => {
    const counts = new Map<string, number>();
    for (const issue of $issuesStore) for (const id of issue.assigneeIds ?? []) counts.set(id, (counts.get(id) ?? 0) + 1);
    return counts;
  })();
  $: ordered = [...people].sort((a, b) => (load.get(b.id) ?? 0) - (load.get(a.id) ?? 0) || displayName(a).localeCompare(displayName(b)));
  $: sharedNames = (() => {
    const seen = new Set<string>();
    const shared = new Set<string>();
    for (const u of people) {
      const key = displayName(u).trim().toLowerCase();
      if (seen.has(key)) shared.add(key);
      seen.add(key);
    }
    return shared;
  })();

  $: q = query.trim().toLowerCase();
  $: matches = ordered.filter((u) => !q || displayName(u).toLowerCase().includes(q) || (u.email ?? '').toLowerCase().startsWith(q));
  $: me = people.find((u) => u.id === $currentUser?.id);
  // The quick "Assign to me" row, until I am assigned or someone is searching for a name.
  $: showMe = !!me && !q && !chosen.includes(me.id);
  // A team with nobody in it has nothing to assign, so it isn't offered.
  $: teamRows = includeTeams
    ? [...$teams]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((team) => ({ team, peopleIds: teamPeopleIds($teams, team.id).filter((id) => people.some((u) => u.id === id)) }))
        .filter((row) => row.peopleIds.length > 0 && (!q || row.team.name.toLowerCase().includes(q)))
    : [];
  let rows: Row[] = [];
  $: rows = [
    ...(showMe && me ? [{ key: '__me', kind: 'me' as const, user: me }] : []),
    ...teamRows.map((row) => ({ key: `team:${row.team.id}`, kind: 'team' as const, ...row })),
    ...matches.map((user) => ({ key: user.id, kind: 'person' as const, user })),
  ];
  $: if (active >= rows.length) active = Math.max(0, rows.length - 1);
  $: if (!open) {
    query = '';
    active = 0;
  }

  // `onChange` is read as it is now: by the time a waiting save is sent, the prop may be about something else.
  const change = (ids: string[]) => saveList(key, ids, onChange);

  function toggle(userId: string) {
    const current = latestList(key, value);
    change(current.includes(userId) ? current.filter((id) => id !== userId) : [...current, userId]);
  }

  function pick(row: Row) {
    if (row.kind !== 'team') return toggle(row.user.id);
    const current = latestList(key, value);
    const all = row.peopleIds.every((id) => current.includes(id));
    change(all ? current.filter((id) => !row.peopleIds.includes(id)) : [...new Set([...current, ...row.peopleIds])]);
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (rows.length) active = (active + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault(); // not a form submit: Enter here picks the highlighted person
      if (rows[active]) pick(rows[active]);
    }
  }

  /** Puts the cursor in the search box as the list opens (not on a phone, where that would raise the keyboard over the list). */
  function focusOnOpen(node: HTMLInputElement) {
    if (!$isMobile) node.focus();
  }
</script>

{#snippet panel()}
  <div class="picker">
    <input
      class="picker-search"
      type="text"
      role="combobox"
      aria-expanded="true"
      aria-controls={listId}
      aria-activedescendant={rows.length ? `${listId}-${active}` : undefined}
      aria-label={$t('assigneePicker.searchPlaceholder')}
      placeholder={$t('assigneePicker.searchPlaceholder')}
      autocomplete="off"
      spellcheck="false"
      bind:value={query}
      on:keydown={handleKeydown}
      on:input={() => (active = 0)}
      use:focusOnOpen
    />
    <ul class="picker-list" id={listId} role="listbox" aria-multiselectable="true" aria-label={title}>
      {#each rows as row, i (row.key)}
        {@const selected = row.kind === 'team' ? row.peopleIds.every((id) => chosen.includes(id)) : chosen.includes(row.user.id)}
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus -->
        <li
          id="{listId}-{i}"
          role="option"
          aria-selected={selected}
          class="picker-row"
          class:active={i === active}
          class:me={row.kind === 'me'}
          class:team={row.kind === 'team'}
          on:mousedown|preventDefault
          on:mousemove={() => (active = i)}
          on:click={() => pick(row)}
        >
          {#if row.kind === 'team'}
            <span class="picker-team-icon"><Icon name="users" size={13} /></span>
            <span class="picker-name">{row.team.name}</span>
            <span class="picker-detail">{$tn('assigneePicker.teamPeople', row.peopleIds.length)}</span>
          {:else}
            <Avatar userId={row.user.id} name={displayName(row.user)} avatarUrl={row.user.avatarUrl} size={20} />
            <span class="picker-name">{row.kind === 'me' ? (meLabel ?? $t('assigneePicker.assignToMe')) : displayName(row.user)}</span>
            {#if row.kind === 'person' && sharedNames.has(displayName(row.user).trim().toLowerCase())}<span class="picker-detail">{row.user.email}</span>{/if}
          {/if}
          {#if selected && row.kind !== 'me'}<span class="picker-check"><Icon name="check" size={13} /></span>{/if}
        </li>
      {:else}
        <li class="picker-empty">{$t('assigneePicker.noMatches')}</li>
      {/each}
    </ul>
  </div>
{/snippet}

<div class="assignee-picker">
  <div class="assignee-control">
    {#each chosen as uid (uid)}
      {@const u = $users.find((usr) => usr.id === uid)}
      {#if u}
        <span class="assignee-chip">
          <span class="profile-link" use:profileTrigger={u.id}><Avatar userId={u.id} name={displayName(u)} avatarUrl={u.avatarUrl} kind={u.kind} size={16} />
          {displayName(u)}</span>
          <button type="button" class="chip-remove" aria-label={$t('common.removeNamed', { name: displayName(u) })} on:click={() => toggle(u.id)}><Icon name="x" size={10} /></button>
        </span>
      {/if}
    {/each}
    {#if $isMobile}
      <button type="button" class="assignee-add" aria-expanded={open} on:click={() => (open = !open)}>{$t('issueDrawer.addChip')}</button>
    {:else}
      <Popover bind:open fixed label={title}>
        <button slot="trigger" type="button" class="assignee-add" data-popover-trigger aria-expanded={open} on:click={() => (open = !open)}>{$t('issueDrawer.addChip')}</button>
        {@render panel()}
      </Popover>
    {/if}
  </div>

  {#if $isMobile}
    <BottomSheet {open} {title} onClose={() => (open = false)}>
      {@render panel()}
    </BottomSheet>
  {/if}
</div>

<style>
  .assignee-picker { position: relative; }
  .assignee-control { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .assignee-chip {
    display: inline-flex; align-items: center; gap: 5px; font-size: var(--fs-sm); text-transform: none; font-weight: 400; letter-spacing: 0; color: var(--text);
    background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--r-pill); padding: 3px 8px 3px 5px;
  }
  .chip-remove { display: flex; align-items: center; justify-content: center; background: none; border: none; color: var(--text-3); cursor: pointer; padding: 0; }
  .chip-remove:hover { color: var(--text); }
  .assignee-add {
    font-size: var(--fs-sm); text-transform: none; font-weight: 400; letter-spacing: 0; color: var(--text-3); background: var(--surface-2); border: 1px dashed var(--border);
    border-radius: var(--r-pill); padding: 3px 10px; cursor: pointer;
  }
  .assignee-add:hover { color: var(--text); border-color: var(--text-3); }
  .profile-link { display: inline-flex; align-items: center; gap: inherit; cursor: pointer; border-radius: var(--r-md); }
  .profile-link:hover { text-decoration: underline; text-decoration-color: var(--text-3); text-underline-offset: 3px; }
  .profile-link:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

  /* The list. It is also drawn inside a dialog's field (small uppercase labels) and a bottom sheet, so it sets its own type. */
  .picker { display: flex; flex-direction: column; gap: 6px; width: 260px; max-width: 100%; text-transform: none; font-weight: 400; letter-spacing: 0; }
  .picker-search {
    font: inherit; font-size: var(--fs-sm); color: var(--text); background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--r-md);
    padding: 7px 9px; width: 100%; box-sizing: border-box;
  }
  .picker-search:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; border-color: transparent; }
  .picker-list { list-style: none; margin: 0; padding: 0; max-height: 240px; overflow-y: auto; display: flex; flex-direction: column; gap: 1px; }
  .picker-row { display: flex; align-items: center; gap: 8px; font-size: var(--fs-sm); color: var(--text); padding: 6px 8px; border-radius: var(--r-sm); cursor: pointer; }
  .picker-row.active { background: var(--surface-2); }
  .picker-row.me { color: var(--accent-strong); font-weight: 600; border-bottom: 1px solid var(--border); border-radius: var(--r-sm) var(--r-sm) 0 0; margin-bottom: 3px; }
  .picker-name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .picker-detail { flex: 1; min-width: 0; font-size: var(--fs-xs); color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .picker-team-icon { display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; flex: 0 0 20px; border-radius: 50%; background: var(--surface-sunken); color: var(--text-2); }
  .picker-check { margin-left: auto; display: flex; color: var(--accent-strong); }
  .picker-empty { padding: 10px 8px; font-size: var(--fs-sm); color: var(--text-3); }

  @media (max-width: 767px) {
    .assignee-chip { padding: 5px 10px 5px 6px; font-size: var(--fs-md); }
    .assignee-add { padding: 6px 12px; font-size: var(--fs-md); }
    .chip-remove :global(svg) { width: 13px; height: 13px; }
    /* In the bottom sheet: the full width, bigger touch rows, and the list scrolls with the sheet instead of inside a box. */
    .picker { width: 100%; }
    .picker-search { font-size: 16px; padding: 10px 12px; }
    .picker-list { max-height: none; overflow: visible; }
    .picker-row { padding: 11px 8px; font-size: var(--fs-lg); }
    .picker-detail { font-size: var(--fs-sm); }
  }
</style>
