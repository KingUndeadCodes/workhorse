<script lang="ts">
  import { slide } from 'svelte/transition';
  import { MAX_TEAM_LOAN_DAYS, MAX_TEAM_NAME_LENGTH, activeLoans, canNestTeam, teamOwnPeopleIds, flattenTeamTree, teamPath, teamPeopleIds, teamSubtreeIds, type Team } from '$domain';
  import AssigneePicker from './AssigneePicker.svelte';
  import Avatar from './Avatar.svelte';
  import Icon from './Icon.svelte';
  import Button from './ui/Button.svelte';
  import Select from './ui/Select.svelte';
  import { profileTrigger } from '../actions/profileTrigger';
  import { createTeam, deleteTeam, endTeamLoan, lendToTeam, isWorkspaceOwner, teamToOpen, teams, updateTeam, users } from '../stores/workspace';
  import { pushToast } from '../stores/toast';
  import type { TeamChanges } from '../api';
  import { dur } from '../motion';
  import { displayName, endOfDayIso, formatDay, toDateInput } from '../util';
  import { locale, t, tn } from '../i18n';

  /**
   * The workspace's organizational structure, shown as a tree of teams. A row opens to its details: the owner edits them
   * there (each change saves as it is made); everyone else sees the same facts read-only.
   *
   * Each top-level team and what is under it share one card, with lines showing what sits under what. Leads and members
   * line up in columns however deep a row is.
   */
  /** How many faces a row shows before counting the rest. */
  const FACES = 4;

  $: rows = flattenTeamTree($teams);
  $: usersById = new Map($users.map((u) => [u.id, u]));
  $: faces = (teamId: string) => {
    const people = teamPeopleIds($teams, teamId).flatMap((id) => usersById.get(id) ?? []);
    return { total: people.length, shown: people.sort((a, b) => displayName(a).localeCompare(displayName(b))).slice(0, FACES) };
  };

  /**
   * Everyone listed when a team is open: its own members, then those who are in it by being in a team under it, each with
   * the name(s) of that team. Being in a sub-team makes someone part of the teams above, as the counts and search have it.
   */
  $: membersOf = (team: Team) => {
    const below = teamSubtreeIds($teams, team.id).slice(1);
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
    const own = team.memberIds.flatMap((id) => usersById.get(id) ?? []);
    const loans = activeLoans(team)
      .flatMap((loan) => {
        const user = usersById.get(loan.userId);
        return user ? [{ user, endsAt: loan.endsAt, name: displayName(user) }] : [];
      })
      .sort((a, b) => a.endsAt.localeCompare(b.endsAt) || byName(a, b));
    const direct = teamOwnPeopleIds(team);
    const inherited = teamPeopleIds($teams, team.id)
      .filter((id) => !direct.includes(id))
      .flatMap((id) => {
        const user = usersById.get(id);
        const via = $teams.filter((x) => below.includes(x.id) && teamOwnPeopleIds(x).includes(id)).map((x) => x.name).sort().join(', ');
        return user ? [{ user, via, name: displayName(user) }] : [];
      })
      .sort(byName);
    return { own, loans, inherited };
  };

  /**
   * The tree lines beside the row at `index`, one per level below the top. `elbow` is the row's own branch; the others are
   * the lines of levels above it passing through. `continues` says a later team still hangs from that line.
   */
  function guidesFor(list: typeof rows, index: number): { level: number; elbow: boolean; continues: boolean }[] {
    const { depth } = list[index];
    const guides = [];
    for (let level = 2; level <= depth; level++) {
      let continues = false;
      for (let i = index + 1; i < list.length && list[i].depth >= level; i++) {
        if (list[i].depth === level) {
          continues = true;
          break;
        }
      }
      if (level === depth || continues) guides.push({ level, elbow: level === depth, continues });
    }
    return guides;
  }

  /** The rows split into one run per top-level team: itself, then everything under it. */
  $: groups = rows.reduce<{ team: Team; depth: number; guides: ReturnType<typeof guidesFor> }[][]>((all, row, index) => {
    if (row.depth === 1) all.push([]);
    all[all.length - 1].push({ ...row, guides: guidesFor(rows, index) });
    return all;
  }, []);
  $: nameOf = (id: string) => {
    const user = usersById.get(id);
    return user ? displayName(user) : '';
  };

  let openId: string | null = null;
  // A clicked notification asks for its team. Reactive, since this tab may already be showing when that happens.
  $: if ($teamToOpen) {
    openId = $teamToOpen;
    teamToOpen.set(null);
  }
  // The lending form of whichever team is open. A fortnight is only a starting point for the date.
  const daysFromNow = (days: number) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return toDateInput(date);
  };
  const firstDay = daysFromNow(0);
  const lastDay = daysFromNow(MAX_TEAM_LOAN_DAYS);
  let lendUserId = '';
  let lendUntil = daysFromNow(14);
  $: openId, (lendUserId = '');

  /** Who can be lent to `team`: people not already in it, as members or on loan. */
  $: lendOptions = (team: Team) => {
    const taken = teamOwnPeopleIds(team);
    return [
      { value: '', label: $t('teams.lendPerson') },
      ...$users.filter((u) => u.kind === 'human' && !taken.includes(u.id)).map((u) => ({ value: u.id, label: displayName(u) })).sort((a, b) => a.label.localeCompare(b.label)),
    ];
  };

  const explain = (err: unknown) => pushToast(err instanceof Error && err.message ? err.message : $t('teams.saveFailed'), 'error');

  /** Lends, or moves the end of a loan. Returns whether it was saved. */
  async function lend(teamId: string, userId: string, day: string): Promise<boolean> {
    const endsAt = endOfDayIso(day);
    if (!userId || !endsAt) return false;
    try {
      await lendToTeam(teamId, userId, endsAt);
      return true;
    } catch (err) {
      explain(err);
      return false;
    }
  }

  async function lendChosen(teamId: string) {
    if (await lend(teamId, lendUserId, lendUntil)) lendUserId = '';
  }

  /**
   * End dates changed but not yet saved, by team and person. Saving waits for the Save button or Enter, since a date being
   * typed passes through other whole dates on the way; the button is what shows the change is still waiting.
   */
  let endDrafts: Record<string, string> = {};
  $: openId, (endDrafts = {}); // closing a team drops what wasn't saved, and its boxes come back showing what is
  const draftKey = (teamId: string, userId: string) => `${teamId}:${userId}`;

  async function moveEnd(teamId: string, userId: string, endsAt: string, input: HTMLInputElement) {
    const saved = toDateInput(new Date(endsAt));
    if (input.value !== saved && !(await lend(teamId, userId, input.value))) input.value = saved; // put back what is really saved
    const { [draftKey(teamId, userId)]: _done, ...rest } = endDrafts;
    endDrafts = rest;
  }

  async function endLoan(teamId: string, userId: string) {
    try {
      await endTeamLoan(teamId, userId);
    } catch (err) {
      explain(err);
    }
  }

  let newName = '';
  let newParentId = '';
  let adding = false;
  let addError = '';

  /** Where a team (or, with no id, a new one) may go: the top level, or under any team that keeps the tree within bounds. */
  $: parentOptions = (teamId: string | undefined) => [
    { value: '', label: $t('teams.topLevel') },
    ...rows.filter((r) => canNestTeam($teams, teamId, r.team.id)).map((r) => ({ value: r.team.id, label: teamPath($teams, r.team.id).join(' / ') })), // the path tells same-looking places apart
  ];

  // The chosen parent can stop being valid (deleted, say) while the form sits there.
  $: if (newParentId && !parentOptions(undefined).some((o) => o.value === newParentId)) newParentId = '';

  async function add() {
    const name = newName.trim();
    if (!name || adding) return;
    adding = true;
    addError = '';
    try {
      const team = await createTeam({ name, ...(newParentId ? { parentId: newParentId } : {}) });
      newName = '';
      openId = team.id; // opened ready for its members
    } catch (err) {
      addError = err instanceof Error && err.message ? err.message : $t('teams.saveFailed');
    } finally {
      adding = false;
    }
  }

  /** Saves a change, and says why if the server refuses it. Returns whether it was saved. */
  async function save(id: string, changes: TeamChanges): Promise<boolean> {
    try {
      await updateTeam(id, changes);
      return true;
    } catch (err) {
      pushToast(err instanceof Error && err.message ? err.message : $t('teams.saveFailed'), 'error');
      return false;
    }
  }

  async function rename(team: Team, input: HTMLInputElement) {
    const name = input.value.trim();
    if (name === team.name) return;
    if (!name || !(await save(team.id, { name }))) input.value = team.name; // put back what is really saved
  }

  async function remove(team: Team) {
    if (!confirm($t('teams.deleteConfirm', { name: team.name }))) return;
    try {
      await deleteTeam(team.id);
    } catch (err) {
      pushToast(err instanceof Error && err.message ? err.message : $t('teams.saveFailed'), 'error');
    }
  }
</script>

{#if rows.length === 0}
  <p class="empty">{$isWorkspaceOwner ? $t('teams.emptyOwner') : $t('teams.empty')}</p>
{:else}
  <div class="columns" aria-hidden="true">
    <span class="col-name">{$t('teams.nameLabel')}</span>
    <span class="col-lead">{$t('teams.leadLabel')}</span>
    <span class="col-people">{$t('teams.membersLabel')}</span>
  </div>
  <ul class="tree">
    {#each groups as group (group[0].team.id)}
      <li class="group">
        <ul>
    {#each group as { team, depth, guides } (team.id)}
      {@const open = openId === team.id}
      {@const people = faces(team.id)}
      {@const lead = team.leadId ? usersById.get(team.leadId) : undefined}
      {@const members = membersOf(team)}
      <li class="team" class:open style="--indent: {depth - 1}" data-depth={depth}>
        {#each guides as guide (guide.level)}
          <span class="guide" class:elbow={guide.elbow} class:continues={guide.continues} style="--level: {guide.level - 2}" aria-hidden="true"></span>
        {/each}
        <button type="button" class="team-head" aria-expanded={open} on:click={() => (openId = open ? null : team.id)}>
          <span class="team-title">
            <span class="chevron" class:open><Icon name="chevron" size={12} /></span>
            <span class="team-name">{team.name}</span>
          </span>
          {#if lead}
            <span class="team-lead">
              <Avatar userId={lead.id} name={displayName(lead)} avatarUrl={lead.avatarUrl} size={22} />
              <!-- The column heading says "Lead"; a phone has no headings, so there the words say it. -->
              <span class="lead-short">{displayName(lead)}</span>
              <span class="lead-long">{$t('teams.leadName', { name: nameOf(lead.id) })}</span>
            </span>
          {:else}
            <span class="no-lead" aria-hidden="true">—</span>
          {/if}
          <span class="team-people">
            <span class="faces" aria-hidden="true">
              {#each people.shown as person (person.id)}
                <span class="face"><Avatar userId={person.id} name={displayName(person)} avatarUrl={person.avatarUrl} size={22} /></span>
              {/each}
              {#if people.total > FACES}<span class="face more">+{people.total - FACES}</span>{/if}
            </span>
            <span class="team-count">{$tn('teams.people', people.total)}</span>
          </span>
        </button>

        {#if open}
          <div class="team-body" transition:slide={{ duration: dur(160) }}>
            {#if $isWorkspaceOwner}
              <label class="field name-field">
                <span>{$t('teams.nameLabel')}</span>
                <input
                  type="text"
                  class="team-name-input"
                  maxlength={MAX_TEAM_NAME_LENGTH}
                  value={team.name}
                  on:change={(e) => rename(team, e.currentTarget)}
                  on:keydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                />
              </label>
              <div class="field">
                <span>{$t('teams.parentLabel')}</span>
                <Select ariaLabel={$t('teams.parentLabel')} value={team.parentId ?? ''} options={parentOptions(team.id)} onChange={(v) => save(team.id, { parentId: v || null })} />
              </div>
              <div class="field">
                <span>{$t('teams.leadLabel')}</span>
                <Select
                  ariaLabel={$t('teams.leadLabel')}
                  value={team.leadId ?? ''}
                  options={[{ value: '', label: $t('teams.noLead') }, ...$users.filter((u) => u.kind === 'human').map((u) => ({ value: u.id, label: displayName(u) })).sort((a, b) => a.label.localeCompare(b.label))]}
                  onChange={(v) => save(team.id, { leadId: v || null })}
                />
              </div>
              <div class="field members-field">
                <span>{$t('teams.membersLabel')}</span>
                <AssigneePicker saveKey="team-members:{team.id}" value={team.memberIds} label={$t('teams.membersLabel')} meLabel={$t('teams.addMe')} onChange={(memberIds) => save(team.id, { memberIds })} />
              </div>
              {#if members.inherited.length}
                <div class="field members-field inherited-field">
                  <span>{$t('teams.fromSubteams')}</span>
                  <ul class="people">
                    {#each members.inherited as { user, via, name } (user.id)}
                      <li><span class="person inherited" use:profileTrigger={user.id}><Avatar userId={user.id} {name} avatarUrl={user.avatarUrl} size={18} />{name}<span class="via">{via}</span></span></li>
                    {/each}
                  </ul>
                </div>
              {/if}
              <div class="field members-field loans-field">
                <span>{$t('teams.onLoan')}</span>
                {#if members.loans.length}
                  <ul class="loans">
                    {#each members.loans as { user, endsAt, name } (user.id)}
                      {@const draft = endDrafts[draftKey(team.id, user.id)]}
                      {@const unsaved = draft !== undefined && draft !== toDateInput(new Date(endsAt))}
                      <li class="loan" class:unsaved>
                        <span class="person" use:profileTrigger={user.id}><Avatar userId={user.id} {name} avatarUrl={user.avatarUrl} size={18} />{name}</span>
                        <input
                          type="date"
                          class="loan-date"
                          aria-label={$t('teams.loanEndsFor', { name })}
                          min={firstDay}
                          max={lastDay}
                          value={toDateInput(new Date(endsAt))}
                          on:input={(e) => (endDrafts = { ...endDrafts, [draftKey(team.id, user.id)]: e.currentTarget.value })}
                          on:change={(e) => (endDrafts = { ...endDrafts, [draftKey(team.id, user.id)]: e.currentTarget.value })}
                          on:keydown={(e) => e.key === 'Enter' && moveEnd(team.id, user.id, endsAt, e.currentTarget)}
                        />
                        {#if unsaved}
                          <span class="loan-save">
                            <Button variant="primary" size="small" on:click={(e) => moveEnd(team.id, user.id, endsAt, (e.currentTarget as HTMLElement).closest('.loan')!.querySelector('.loan-date')!)}>{$t('common.save')}</Button>
                          </span>
                        {/if}
                        <span class="loan-end">
                          <Button variant="ghost" size="small" aria-label={$t('teams.endLoanFor', { name })} on:click={() => endLoan(team.id, user.id)}>{$t('teams.endLoan')}</Button>
                        </span>
                      </li>
                    {/each}
                  </ul>
                {/if}
                <div class="lend">
                  <div class="lend-person">
                    <Select ariaLabel={$t('teams.lendPerson')} value={lendUserId} options={lendOptions(team)} onChange={(v) => (lendUserId = v)} />
                  </div>
                  <label class="lend-until">
                    <span>{$t('teams.loanEndsLabel')}</span>
                    <input type="date" class="lend-date" min={firstDay} max={lastDay} bind:value={lendUntil} />
                  </label>
                  <Button size="small" disabled={!lendUserId || !lendUntil} on:click={() => lendChosen(team.id)}>{$t('teams.lendButton')}</Button>
                </div>
              </div>
              <div class="team-actions">
                <Button variant="danger" size="small" on:click={() => remove(team)}>{$t('teams.deleteButton')}</Button>
              </div>
            {:else}
              <div class="field members-field">
                <span>{$t('teams.membersLabel')}</span>
                {#if members.own.length || members.loans.length || members.inherited.length}
                  <ul class="people">
                    {#each members.own as user (user.id)}
                      <li><span class="person" use:profileTrigger={user.id}><Avatar userId={user.id} name={displayName(user)} avatarUrl={user.avatarUrl} size={18} />{displayName(user)}</span></li>
                    {/each}
                    {#each members.loans as { user, endsAt, name } (user.id)}
                      <li><span class="person on-loan" use:profileTrigger={user.id}><Avatar userId={user.id} {name} avatarUrl={user.avatarUrl} size={18} />{name}<span class="via">{$t('teams.onLoanUntil', { date: formatDay(endsAt, $locale) })}</span></span></li>
                    {/each}
                    {#each members.inherited as { user, via, name } (user.id)}
                      <li><span class="person inherited" use:profileTrigger={user.id}><Avatar userId={user.id} {name} avatarUrl={user.avatarUrl} size={18} />{name}<span class="via">{via}</span></span></li>
                    {/each}
                  </ul>
                {:else}
                  <p class="none">{$t('teams.noMembers')}</p>
                {/if}
              </div>
            {/if}
          </div>
        {/if}
      </li>
    {/each}
        </ul>
      </li>
    {/each}
  </ul>
{/if}

{#if $isWorkspaceOwner}
  <form class="add" on:submit|preventDefault={add}>
    <input type="text" class="new-team-name" maxlength={MAX_TEAM_NAME_LENGTH} aria-label={$t('teams.newPlaceholder')} placeholder={$t('teams.newPlaceholder')} bind:value={newName} on:input={() => (addError = '')} />
    {#if rows.length}
      <div class="add-parent">
        <Select ariaLabel={$t('teams.parentLabel')} value={newParentId} options={parentOptions(undefined)} onChange={(v) => (newParentId = v)} />
      </div>
    {/if}
    <Button type="submit" variant="primary" disabled={adding || !newName.trim()}>{$t('teams.addButton')}</Button>
  </form>
  {#if addError}<p class="error" role="alert">{addError}</p>{/if}
{:else}
  <p class="owner-note">{$t('teams.ownerOnly')}</p>
{/if}

<style>
  .empty, .owner-note, .none { margin: 0; font-size: var(--fs-sm); color: var(--text-3); }
  .empty { margin-bottom: 12px; line-height: 1.5; max-width: 480px; }
  .owner-note { margin-top: 12px; }
  /* The columns shared by the headings and every row, so leads and members line up at any depth. */
  .columns, .team-head { display: grid; grid-template-columns: minmax(0, 1fr) 180px 168px; column-gap: 12px; align-items: center; }
  .columns { padding: 0 13px 6px; font-size: var(--fs-xs); font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--text-3); }
  .col-name { padding-left: 22px; }
  .col-people { text-align: right; }
  .tree, .group ul { list-style: none; margin: 0; padding: 0; }
  .tree { display: flex; flex-direction: column; gap: 10px; margin-bottom: 20px; }
  /* No overflow: hidden here, which would cut off the menus that open from inside a row. */
  .group { background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--r-lg); }
  .team { position: relative; }
  /* The line between rows starts where the lower row's chevron does, leaving the tree lines unbroken. */
  .team + .team::before { content: ''; position: absolute; top: 0; right: 0; left: calc(12px + var(--indent) * var(--step)); border-top: 1px solid var(--border); }
  .group { --step: 24px; }
  .team-head { width: 100%; min-height: 46px; padding: 8px 12px; text-align: left; font-size: var(--fs-sm); }
  .group .team:first-child > .team-head { border-radius: var(--r-lg) var(--r-lg) 0 0; }
  .group .team:last-child > .team-head:not([aria-expanded='true']) { border-bottom-left-radius: var(--r-lg); border-bottom-right-radius: var(--r-lg); }
  .group .team:only-child > .team-head:not([aria-expanded='true']) { border-radius: var(--r-lg); }
  .team-head:hover { background: var(--surface-sunken); }
  .team-head:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .team-title { display: flex; align-items: center; gap: 10px; min-width: 0; padding-left: calc(var(--indent) * var(--step)); }
  .chevron { display: flex; color: var(--text-3); transform: rotate(-90deg); transition: transform var(--dur-1) var(--ease); }
  .chevron.open { transform: rotate(0); }
  .team-name { font-size: var(--fs-md); font-weight: 500; color: var(--text); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  [data-depth='1'] .team-name { font-size: var(--fs-lg); font-weight: 600; }
  /* A line hangs from under the parent's chevron and turns into each child. */
  .guide { position: absolute; top: 0; bottom: 0; left: calc(18px + var(--level) * var(--step)); border-left: 1px solid var(--border-strong); pointer-events: none; z-index: 1; }
  .guide.elbow:not(.continues) { bottom: auto; height: 23px; }
  .guide.elbow::after { content: ''; position: absolute; top: 22px; left: 0; width: 13px; border-top: 1px solid var(--border-strong); }
  .team-lead { display: flex; align-items: center; gap: 8px; min-width: 0; color: var(--text-2); }
  .lead-short, .lead-long { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .lead-long { display: none; }
  .no-lead { color: var(--text-3); }
  .team-people { display: flex; align-items: center; justify-content: flex-end; gap: 10px; }
  .faces { display: flex; }
  .face { display: flex; border-radius: 50%; box-shadow: 0 0 0 2px var(--surface-2); }
  .face + .face { margin-left: -6px; }
  .face.more { position: relative; align-items: center; justify-content: center; min-width: 22px; height: 22px; padding: 0 4px; border-radius: var(--r-pill); background: var(--surface-sunken); color: var(--text-2); font-size: 10px; font-weight: 600; }
  .team-count { flex: 0 0 auto; min-width: 62px; text-align: right; color: var(--text-3); font-size: var(--fs-xs); }
  /* An open team's details sit under its name, the short fields side by side. */
  .team-body {
    display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 16px;
    padding: 14px 12px 14px calc(34px + var(--indent) * var(--step)); border-top: 1px solid var(--border); background: var(--surface);
  }
  .team:last-child > .team-body { border-radius: 0 0 var(--r-lg) var(--r-lg); }
  .name-field, .members-field, .team-actions { grid-column: 1 / -1; }
  .field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .field > span { font-size: var(--fs-xs); font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--text-3); }
  input { font: inherit; font-size: var(--fs-sm); color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); padding: 7px 9px; min-width: 0; }
  .people { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
  .person { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px 3px 5px; font-size: var(--fs-sm); color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-pill); cursor: pointer; }
  /* In this team through the sub-team named after them. */
  .via { font-size: var(--fs-xs); color: var(--text-3); padding-left: 6px; border-left: 1px solid var(--border-strong); }
  /* The loans running now, ruled off from the form for a new one. */
  .loans { list-style: none; margin: 0 0 8px; padding: 0 0 12px; border-bottom: 1px solid var(--border); display: flex; flex-direction: column; gap: 8px; text-transform: none; }
  .loan { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .loan .person { margin-right: auto; }
  .lend { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .lend-person { flex: 1 1 180px; min-width: 0; }
  .lend-person :global(.trigger) { background: var(--surface-2); border-color: var(--border); }
  .field .lend-until { display: flex; align-items: center; gap: 8px; }
  .lend-until > span { font-size: var(--fs-xs); color: var(--text-3); white-space: nowrap; }
  input[type='date'] { color-scheme: light dark; padding-block: 5px; }
  :global([data-theme='dark']) input[type='date'] { color-scheme: dark; }
  :global([data-theme='light']) input[type='date'] { color-scheme: light; }
  .team-actions { display: flex; justify-content: flex-end; }
  .add { display: flex; gap: 8px; align-items: center; }
  .new-team-name { flex: 1; align-self: stretch; }
  .add-parent { flex: 0 1 200px; min-width: 0; }
  .add-parent :global(.trigger) { background: var(--surface-2); border-color: var(--border); height: 32px; }
  .error { margin: 8px 0 0; font-size: var(--fs-sm); color: var(--critical); }

  @media (max-width: 767px) {
    .columns, .faces, .no-lead { display: none; }
    .group { --step: 18px; }
    /* Two columns: the name and the count, with the lead on a line of its own under the name. */
    /* The first line is always centred 26px down, lead or no lead, so the tree line meets the name. */
    .team-head { grid-template-columns: minmax(0, 1fr) auto; grid-auto-rows: minmax(20px, auto); align-content: start; row-gap: 6px; min-height: 52px; padding-top: 16px; padding-bottom: 14px; }
    .team-people { grid-column: 2; grid-row: 1; }
    .team-lead { grid-column: 1 / -1; padding-left: calc(22px + var(--indent) * var(--step)); font-size: var(--fs-xs); }
    .lead-short { display: none; }
    .lead-long { display: block; }
    .guide.elbow:not(.continues) { height: 27px; }
    .guide.elbow::after { top: 26px; width: 7px; }
    .team-body { grid-template-columns: 1fr; padding-left: 12px; }
    /* A loan: who, with the button that ends it beside them, and the date underneath. */
    .loan { display: grid; grid-template-columns: minmax(0, 1fr) auto; }
    .loan .person { justify-self: start; }
    .loan-date { grid-column: 1 / -1; grid-row: 2; }
    .loan.unsaved .loan-date { grid-column: 1; }
    .loan-save { grid-column: 2; grid-row: 2; }
    .loan-end { grid-column: 2; grid-row: 1; }
    input { font-size: 16px; padding: 9px 11px; }
    .add { flex-wrap: wrap; }
    .new-team-name { flex-basis: 100%; }
    .add-parent { flex: 1; }
  }
</style>
