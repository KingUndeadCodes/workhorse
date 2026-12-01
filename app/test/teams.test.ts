import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { flattenTeamTree, teamPeopleIds, type Team } from '$domain';
import TeamsSettings from '../src/lib/components/TeamsSettings.svelte';
import * as api from '../src/lib/api';
import { currentUser } from '../src/lib/stores/auth';
import { activeFilterCount, clearFilters, issueFiltersStore, issueMatchesFilters, mergeSearch } from '../src/lib/stores/issueFilters';
import { resolveQuery, suggest, type SearchCatalog } from '../src/lib/searchQuery';
import * as ws from '../src/lib/stores/workspace';
import { render } from './componentHelpers';

const team = (id: string, name: string, memberIds: string[] = [], parentId?: string): Team => ({ id, workspaceId: 'w', name, memberIds, parentId, createdAt: '' });
const person = (id: string, name: string) => ({ id, kind: 'human', displayName: name, email: `${id}@x.com`, createdAt: '' }) as never;
const tree = [team('t2', 'Platform', ['u2', 'u1'], 't1'), team('t1', 'Engineering', ['u1']), team('t3', 'Design', [])];

describe('the team tree', () => {
  it('lists each team before its sub-teams, siblings by name, with levels', () => {
    expect(flattenTeamTree(tree).map((r) => [r.team.name, r.depth])).toEqual([['Design', 1], ['Engineering', 1], ['Platform', 2]]);
  });

  it('counts people in sub-teams once each, and survives a loop in bad data', () => {
    expect(teamPeopleIds(tree, 't1').sort()).toEqual(['u1', 'u2']);
    expect(teamPeopleIds([team('a', 'A', ['u1'], 'b'), team('b', 'B', ['u2'], 'a')], 'a').sort()).toEqual(['u1', 'u2']);
  });
});

describe('searching by team', () => {
  const catalog: SearchCatalog = {
    users: [{ id: 'u1', name: 'Ada' }, { id: 'u2', name: 'Grace' }],
    labels: [], types: [], statuses: [],
    teams: [{ id: 't1', name: 'Engineering', memberIds: ['u1', 'u2'] }, { id: 't4', name: 'Core Design', memberIds: [] }],
  };
  const issue = (...assigneeIds: string[]) => ({ title: 'x', key: 'X-1', assigneeIds, labelIds: [], priority: 'low', issueTypeId: 'a', statusId: 's' }) as never;
  const filtered = (query: string) => mergeSearch({ query, assigneeIds: [], labelIds: [], priorities: [], issueTypeIds: [], statusIds: [] }, catalog);

  it('matches issues assigned to anyone in the team', () => {
    expect(issueMatchesFilters(issue('u2'), filtered('team:eng'))).toBe(true);
    expect(issueMatchesFilters(issue('u9'), filtered('team:eng'))).toBe(false);
    expect(issueMatchesFilters(issue(), filtered('team:eng'))).toBe(false);
  });

  it('narrows an assignee filter rather than adding to it', () => {
    expect(issueMatchesFilters(issue('u1'), filtered('team:engineering assignee:ada'))).toBe(true);
    expect(issueMatchesFilters(issue('u2'), filtered('team:engineering assignee:ada'))).toBe(false);
  });

  it('counts a typed team among the applied filters, but not one that matched nothing', () => {
    ws.teams.set(tree);
    issueFiltersStore.set({ query: 'team:platform', assigneeIds: [], labelIds: [], priorities: [], issueTypeIds: [], statusIds: [] });
    expect(get(activeFilterCount)).toBe(1);
    clearFilters();
    expect(get(activeFilterCount)).toBe(0);
    issueFiltersStore.update((f) => ({ ...f, query: 'team:marketing' }));
    expect(get(activeFilterCount)).toBe(0);
    issueFiltersStore.update((f) => ({ ...f, query: '' }));
  });

  it('shows nothing for an empty or unknown team, and says the unknown one matched nothing', () => {
    expect(issueMatchesFilters(issue('u1'), filtered('team:"core design"'))).toBe(false);
    expect(issueMatchesFilters(issue('u1'), filtered('team:marketing'))).toBe(false);
    expect(resolveQuery('team:marketing', catalog).invalid).toEqual(['team:marketing']);
  });

  it('suggests team names, quoted when needed and not once already applied; no team: key without teams', () => {
    expect(suggest('team:', 5, catalog).map((s) => s.insert)).toEqual(['team:Engineering', 'team:"Core Design"']);
    const text = 'team:Engineering team:';
    expect(suggest(text, text.length, catalog).map((s) => s.label)).toEqual(['Core Design']);
    expect(suggest('', 0, { ...catalog, teams: [] }).map((s) => s.insert)).not.toContain('team:');
  });
});

describe('Teams settings', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    currentUser.set(person('u1', 'Ada'));
    ws.users.set([person('u1', 'Ada'), person('u2', 'Grace')]);
    ws.teams.set(tree);
  });

  async function mount(role: 'owner' | 'admin') {
    ws.workspaceMembers.set([{ workspaceId: 'w', userId: 'u1', role, joinedAt: '' }]);
    const view = render(TeamsSettings as never, {});
    await view.settle();
    const open = async (name: string) => {
      view.qa<HTMLButtonElement>('.team-head').find((b) => b.querySelector('.team-name')!.textContent === name)!.click();
      await view.settle();
    };
    return { view, open };
  }

  it('shows the tree with how many people each team holds', async () => {
    const { view } = await mount('owner');
    expect(view.qa('.team').map((li) => [li.querySelector('.team-name')!.textContent, li.getAttribute('data-depth'), li.querySelector('.team-count')!.textContent])).toEqual([
      ['Design', '1', '0 people'], ['Engineering', '1', '2 people'], ['Platform', '2', '2 people'],
    ]);
    view.destroy();
  });

  it('lets only the owner edit; others, admins included, can just look', async () => {
    const { view, open } = await mount('admin');
    await open('Engineering');
    expect(view.q('input')).toBeNull();
    expect(view.q('.assignee-add')).toBeNull();
    expect(view.q('.people')!.textContent).toContain('Ada');
    expect(view.q('.owner-note')!.textContent).toBe('Only the workspace owner can change teams.');
    view.destroy();
  });

  it('opens the team a notification asked for, including while already showing', async () => {
    ws.teamToOpen.set('t3');
    const { view } = await mount('admin');
    const opened = () => view.qa('.team-head[aria-expanded="true"] .team-name').map((e) => e.textContent);
    expect(opened()).toEqual(['Design']);
    ws.teamToOpen.set('t2');
    await view.settle();
    expect(opened()).toEqual(['Platform']);
    expect(get(ws.teamToOpen)).toBeNull();
    view.destroy();
  });

  const chips = (view: ReturnType<typeof render>, selector = '.team-body .person') =>
    view.qa(selector).map((e) => [...e.childNodes].map((n) => n.textContent!.trim()).filter(Boolean).join(' | '));

  it('lists people from sub-teams under the team above, saying which sub-team, once each', async () => {
    ws.users.set([person('u1', 'Ada'), person('u2', 'Grace'), person('u3', 'Linus')]);
    // Ada is in Engineering itself and in Platform; Grace is only below; Linus is two levels down and in two places.
    ws.teams.set([team('t1', 'Engineering', ['u1']), team('t2', 'Platform', ['u1', 'u2', 'u3'], 't1'), team('t5', 'Database', ['u3'], 't2')]);
    const { view, open } = await mount('admin');
    await open('Engineering');
    expect(chips(view)).toEqual(['Ada', 'Grace | Platform', 'Linus | Database, Platform']);
    expect(view.q('.team-body .none')).toBeNull();
    view.destroy();
  });

  it('shows them to the owner apart from the members that can be edited here', async () => {
    ws.teams.set([team('t1', 'Engineering', []), team('t2', 'Platform', ['u2'], 't1')]);
    const { view, open } = await mount('owner');
    await open('Engineering');
    expect(view.qa('.team-body .assignee-chip')).toHaveLength(0);
    expect(chips(view, '.inherited-field .person')).toEqual(['Grace | Platform']);
    view.destroy();
  });

  it('adds a team and opens it', async () => {
    const create = vi.spyOn(api, 'createTeam').mockResolvedValue(team('t9', 'Sales'));
    const { view } = await mount('owner');
    const input = view.q<HTMLInputElement>('.new-team-name')!;
    input.value = '  Sales ';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await view.settle();
    view.q('form.add')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(get(ws.teams).some((x) => x.id === 't9')).toBe(true));
    await view.settle();
    expect(create).toHaveBeenCalledWith({ name: 'Sales' });
    expect(view.qa('.team-head[aria-expanded="true"] .team-name').map((e) => e.textContent)).toEqual(['Sales']);
    view.destroy();
  });

  it('puts the old name back when the server refuses a rename', async () => {
    vi.spyOn(api, 'updateTeam').mockRejectedValue(new Error('Another team already has that name'));
    const { view, open } = await mount('owner');
    await open('Design');
    const input = view.q<HTMLInputElement>('.team-name-input')!;
    input.value = 'Engineering';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(input.value).toBe('Design'));
    view.destroy();
  });

  it('deletes only after the owner confirms', async () => {
    const del = vi.spyOn(api, 'deleteTeam').mockResolvedValue([tree[1]]);
    const answer = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const { view, open } = await mount('owner');
    await open('Design');
    const button = () => view.q<HTMLButtonElement>('.team-actions button')!;
    button().click();
    expect(del).not.toHaveBeenCalled();
    button().click();
    await vi.waitFor(() => expect(get(ws.teams)).toHaveLength(1));
    expect(answer).toHaveBeenCalledTimes(2);
    expect(del).toHaveBeenCalledWith('t3');
    view.destroy();
  });
});
