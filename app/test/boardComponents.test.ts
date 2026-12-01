import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Issue } from '$domain';

vi.mock('../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/api')>()),
  patchIssueStatus: vi.fn(),
}));

import * as api from '../src/lib/api';
import Board from '../src/lib/components/Board.svelte';
import IssueCard from '../src/lib/components/IssueCard.svelte';
import { boardScope, issueFiltersStore } from '../src/lib/stores/issueFilters';
import * as ws from '../src/lib/stores/workspace';
import { render } from './componentHelpers';

const DAY = 24 * 60 * 60 * 1000;
/** A local calendar date (what the card compares against), `offsetDays` from today. */
const ymd = (offsetDays: number) => {
  const d = new Date(Date.now() + offsetDays * DAY);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const issue = (id: string, extra: Partial<Issue> = {}) =>
  ({ id, key: `PRJ-${id}`, projectId: 'p1', issueTypeId: 'type_story', statusId: 'st_todo', title: `Title ${id}`, priority: 'medium', assigneeIds: [], labelIds: [], loggedSeconds: 0, fieldValues: [], createdAt: '', updatedAt: '', ...extra }) as Issue;

function seedWorkflow() {
  ws.statusCategories.set([
    { id: 'cat_todo', workspaceId: 'w', name: 'To Do', type: 'todo', order: 0 },
    { id: 'cat_prog', workspaceId: 'w', name: 'In Progress', type: 'inProgress', order: 1 },
    { id: 'cat_done', workspaceId: 'w', name: 'Done', type: 'done', order: 2 },
  ]);
  ws.workflow.set({
    id: 'wf', name: 'wf', initialStatusId: 'st_todo',
    statuses: [
      { id: 'st_todo', name: 'To Do', categoryId: 'cat_todo' },
      { id: 'st_prog', name: 'In Progress', categoryId: 'cat_prog' },
      { id: 'st_done', name: 'Done', categoryId: 'cat_done' },
    ],
    transitions: [
      { id: 't1', name: 'Start', fromStatusId: 'st_todo', toStatusId: 'st_prog' },
      { id: 't2', name: 'Finish', fromStatusId: 'st_prog', toStatusId: 'st_done' },
    ],
  } as never);
  ws.board.set({
    id: 'b', projectId: 'p1', name: 'Board', type: 'scrum',
    columns: [
      { id: 'col_todo', name: 'To Do', statusIds: ['st_todo'] },
      { id: 'col_prog', name: 'In Progress', statusIds: ['st_prog'] },
      { id: 'col_done', name: 'Done', statusIds: ['st_done'] },
    ],
  } as never);
  ws.issueTypes.set([{ id: 'type_story', name: 'Story' }, { id: 'type_epic', name: 'Epic' }] as never);
}

beforeEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
  seedWorkflow();
  ws.issuesStore.set([]);
  ws.issueLinks.set([]);
  ws.users.set([]);
  ws.labels.set([]);
  ws.agents.set([]);
  ws.projects.set([{ id: 'p1', name: 'One' } as never]);
  ws.currentProjectId.set('p1');
  ws.selectedIssueId.set(null);
  ws.draggedIssueId.set(null);
  issueFiltersStore.set({ query: '', assigneeIds: [], labelIds: [], priorities: [], issueTypeIds: [], statusIds: [] });
  boardScope.set('sprint');
  ws.sprints.set([]);
});

describe('IssueCard', () => {
  const mountCard = (i: Issue, props: Record<string, unknown> = {}) => {
    const onSelect = vi.fn();
    const view = render(IssueCard as never, { issue: i, onSelect, doneStatusIds: new Set(['st_done']), ...props } as never);
    return { view, onSelect };
  };

  it('shows the key and title, and opens on click or Enter', () => {
    const { view, onSelect } = mountCard(issue('1'));
    expect(view.q('.key')?.textContent).toBe('PRJ-1');
    expect(view.q('.title')?.textContent).toBe('Title 1');
    view.q('.card')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onSelect).toHaveBeenCalledWith('1');
    view.q('.card')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onSelect).toHaveBeenCalledTimes(2);
    view.destroy();
  });

  it('opens on Space too, unless the board has taken Space for picking the card up', () => {
    const plain = mountCard(issue('1'));
    plain.view.q('.card')!.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(plain.onSelect).toHaveBeenCalledWith('1');
    plain.view.destroy();

    const onGrab = vi.fn();
    const grabbing = mountCard(issue('2'), { onGrab });
    grabbing.view.q('.card')!.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(onGrab).toHaveBeenCalled();
    expect(grabbing.onSelect).not.toHaveBeenCalled();
    grabbing.view.destroy();
  });

  it('marks the selected and held states', () => {
    const { view } = mountCard(issue('1'), { selected: true, held: true });
    expect(view.q('.card')!.classList.contains('selected')).toBe(true);
    expect(view.q('.card')!.classList.contains('held')).toBe(true);
    expect(view.q('.held-badge')).not.toBeNull();
    view.destroy();
  });

  it('flags overdue and due-soon issues, but not finished ones', () => {
    const overdue = mountCard(issue('1', { dueDate: ymd(-2) }));
    expect(overdue.view.q('.due-chip.overdue')).not.toBeNull();
    overdue.view.destroy();
    const soon = mountCard(issue('2', { dueDate: ymd(0) }));
    expect(soon.view.q('.due-chip.due-soon')).not.toBeNull();
    soon.view.destroy();
    const later = mountCard(issue('3', { dueDate: ymd(10) }));
    expect(later.view.q('.due-chip')).toBeNull();
    later.view.destroy();
    const finished = mountCard(issue('4', { dueDate: ymd(-2), statusId: 'st_done' }));
    expect(finished.view.q('.due-chip')).toBeNull();
    finished.view.destroy();
  });

  it('shows Blocked while an unfinished issue blocks it, with the blocker in the tooltip', () => {
    ws.issuesStore.set([issue('1'), issue('2')]);
    ws.issueLinks.set([{ id: 'l', type: 'blocks', sourceIssueId: '2', targetIssueId: '1' } as never]);
    const blocked = mountCard(issue('1'));
    expect(blocked.view.q('.due-chip.blocked')?.getAttribute('title')).toContain('PRJ-2');
    blocked.view.destroy();

    const done = mountCard(issue('1', { statusId: 'st_done' })); // a finished issue is not "blocked" any more
    expect(done.view.q('.due-chip.blocked')).toBeNull();
    done.view.destroy();
  });

  it('keeps an empty priority slot in a backlog row so the columns line up, but not on a board card', () => {
    const row = mountCard(issue('1'), { variant: 'row' });
    expect(row.view.q('.priority-slot')).not.toBeNull();
    expect(row.view.q('.priority-flag')).toBeNull(); // the default priority still shows no mark
    row.view.destroy();

    const card = mountCard(issue('2'));
    expect(card.view.q('.priority-slot')).toBeNull();
    card.view.destroy();
  });

  it('shows priority (except the default), story points, labels and who it is assigned to', () => {
    ws.labels.set([{ id: 'l1', name: 'bug', color: '#f00' }] as never);
    ws.users.set([{ id: 'u1', displayName: 'Ada', kind: 'human' }, { id: 'a1', displayName: 'Bot', kind: 'agent' }] as never);
    const full = mountCard(issue('1', { priority: 'high', storyPoints: 5, labelIds: ['l1'], assigneeIds: ['u1'], agentAssignments: ['a1'] }));
    expect(full.view.q('.priority-flag.high')).not.toBeNull();
    expect(full.view.q('.points-badge')?.textContent).toBe('5');
    expect(full.view.q('.label-pill')?.textContent).toContain('bug');
    expect(full.view.q<HTMLElement>('.label-pill')!.style.getPropertyValue('--label').trim()).toBe('#f00');
    expect(full.view.qa('.assignee-stack .avatar, .assignee-stack img').length).toBeGreaterThanOrEqual(2);
    full.view.destroy();

    const plain = mountCard(issue('2'));
    expect(plain.view.q('.priority-flag')).toBeNull();
    expect(plain.view.q('.points-badge')).toBeNull();
    expect(plain.view.q('.label-pill')).toBeNull();
    plain.view.destroy();
  });

  it('puts the issue id in the drag payload and tracks what is being dragged', () => {
    const { view } = mountCard(issue('1'));
    const data = new Map<string, string>();
    const event = new Event('dragstart', { bubbles: true }) as Event & { dataTransfer: unknown };
    event.dataTransfer = { setData: (k: string, v: string) => data.set(k, v) };
    view.q('.card')!.dispatchEvent(event);
    expect(data.get('text/issue-id')).toBe('1');
    expect(get(ws.draggedIssueId)).toBe('1');
    view.q('.card')!.dispatchEvent(new Event('dragend', { bubbles: true }));
    expect(get(ws.draggedIssueId)).toBeNull();
    view.destroy();
  });

  it('offers a move only to columns its workflow allows, and reports the choice', async () => {
    const onMove = vi.fn();
    const columns = get(ws.board)!.columns;
    const { view } = mountCard(issue('1'), { columns, onMove, moveMenuMode: 'dropdown' });
    view.q<HTMLButtonElement>('.move-trigger')!.click();
    await view.settle();
    // From To Do the workflow only allows In Progress (not straight to Done), and not staying put.
    expect(view.qa('.move-menu-item').map((b) => b.textContent?.trim())).toEqual(['In Progress']);
    view.q<HTMLButtonElement>('.move-menu-item')!.click();
    expect(onMove).toHaveBeenCalledWith('1', ['st_prog']);
    view.destroy();
  });
});

describe('Board with one status in two columns', () => {
  it('shows each card once, in the column that lists only that status', async () => {
    // "In Review" was added to the catch-all In Progress column as well as having its own column.
    ws.workflow.update((w) => ({ ...w!, statuses: [...w!.statuses, { id: 'st_rev', name: 'In Review', categoryId: 'cat_prog' }], transitions: [...w!.transitions, { id: 't3', name: 'Review', fromStatusId: 'st_prog', toStatusId: 'st_rev' }] }) as never);
    ws.board.set({
      id: 'b', projectId: 'p1', name: 'Board', type: 'scrum',
      columns: [
        { id: 'c1', name: 'To Do', statusIds: ['st_todo'] },
        { id: 'c2', name: 'In Progress', statusIds: ['st_prog', 'st_rev'] },
        { id: 'c3', name: 'Done', statusIds: ['st_done'] },
        { id: 'c4', name: 'In Review', statusIds: ['st_rev'] },
      ],
    } as never);
    ws.issuesStore.set([issue('1', { statusId: 'st_rev' }), issue('2', { statusId: 'st_prog' })]);
    const view = render(Board as never);
    await view.settle();
    const ids = view.qa('.card').map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length); // no duplicate element ids
    expect(view.qa('.col-count').map((n) => n.textContent)).toEqual(['0', '1', '0', '1']);
    view.destroy();
  });
});

describe('Board sprint scope', () => {
  const sprintOne = { id: 's1', projectId: 'p1', name: 'Sprint 1', state: 'active' } as never;

  it('shows only the running sprint\'s issues, and lets you switch to everything and back', async () => {
    ws.sprints.set([sprintOne]);
    ws.issuesStore.set([issue('1', { sprintId: 's1' }), issue('2'), issue('3', { sprintId: 's2' })]);
    const view = render(Board as never);
    await view.settle();
    expect(view.qa('.card')).toHaveLength(1);
    expect(view.q('.scope-text')!.textContent).toContain('Sprint 1');

    view.q<HTMLButtonElement>('.scope-toggle')!.click();
    await view.settle();
    expect(view.qa('.card')).toHaveLength(3);

    view.q<HTMLButtonElement>('.scope-toggle')!.click();
    await view.settle();
    expect(view.qa('.card')).toHaveLength(1);
    view.destroy();
  });

  it('shows all work, with no switch, while no sprint is running', async () => {
    ws.issuesStore.set([issue('1', { sprintId: 's1' }), issue('2')]);
    const view = render(Board as never);
    await view.settle();
    expect(view.qa('.card')).toHaveLength(2);
    expect(view.q('.scope-bar')).toBeNull();
    view.destroy();
  });

  it('shows empty columns, not the "empty project" invitation, when the running sprint has no issues yet', async () => {
    ws.sprints.set([sprintOne]);
    ws.issuesStore.set([issue('2')]);
    const view = render(Board as never);
    await view.settle();
    expect(view.qa('.card')).toHaveLength(0);
    expect(view.q('.empty')).toBeNull();
    expect(view.qa('.col-name')).toHaveLength(3);
    view.destroy();
  });
});

describe('Board', () => {
  it('lays out a column per board column with its card count', async () => {
    ws.issuesStore.set([issue('1'), issue('2'), issue('3', { statusId: 'st_prog' })]);
    const view = render(Board as never);
    await view.settle();
    expect(view.qa('.col-name').map((n) => n.textContent)).toEqual(['To Do', 'In Progress', 'Done']);
    expect(view.qa('.col-count').map((n) => n.textContent)).toEqual(['2', '1', '0']);
    expect(view.qa('.card')).toHaveLength(3);
    view.destroy();
  });

  it('colours each column dot by the kind of step it is', async () => {
    ws.issuesStore.set([issue('1')]);
    const view = render(Board as never);
    await view.settle();
    const dots = view.qa('.col-dot');
    expect(dots[0].classList.contains('inProgress') || dots[0].classList.contains('done')).toBe(false);
    expect(dots[1].classList.contains('inProgress')).toBe(true);
    expect(dots[2].classList.contains('done')).toBe(true);
    view.destroy();
  });

  it('groups issues under their epic, and lists the rest under "No epic"', async () => {
    ws.issuesStore.set([
      issue('e1', { issueTypeId: 'type_epic', title: 'Checkout' }),
      issue('1', { parentId: 'e1' }),
      issue('2'),
    ]);
    const view = render(Board as never);
    await view.settle();
    expect(view.qa('.epic-name').map((n) => n.textContent)).toEqual(['No Epic', 'Checkout']);
    view.destroy();
  });

  it('does not count epics as work', async () => {
    ws.issuesStore.set([issue('e1', { issueTypeId: 'type_epic' }), issue('1')]);
    const view = render(Board as never);
    await view.settle();
    expect(view.qa('.col-count').map((n) => n.textContent)).toEqual(['1', '0', '0']);
    view.destroy();
  });

  it('invites the first issue when the project is empty, and explains a search that hides everything', async () => {
    const view = render(Board as never);
    await view.settle();
    expect(view.q('.empty h2')?.textContent).toBe('One has no issues yet');
    expect(view.q('.swimlane')).toBeNull();

    ws.issuesStore.set([issue('1', { title: 'findable' })]);
    issueFiltersStore.set({ query: 'zzz', assigneeIds: [], labelIds: [], priorities: [], issueTypeIds: [], statusIds: [] });
    await view.settle();
    expect(view.q('.empty h2')?.textContent).toMatch(/No issues match/);
    view.destroy();
  });

  it('opens an issue when its card is clicked', async () => {
    ws.issuesStore.set([issue('1')]);
    const view = render(Board as never);
    await view.settle();
    view.q('.card')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(get(ws.selectedIssueId)).toBe('1');
    view.destroy();
  });

  it('moves a dropped card to the column it lands on, when the workflow allows it', async () => {
    vi.mocked(api.patchIssueStatus).mockResolvedValue({ issue: issue('1', { statusId: 'st_prog' }), event: null } as never);
    ws.issuesStore.set([issue('1')]);
    const view = render(Board as never);
    await view.settle();
    const cells = view.qa('.cell');
    const drop = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer: unknown };
    drop.dataTransfer = { getData: () => '1' };
    cells[1].dispatchEvent(drop);
    await vi.waitFor(() => expect(api.patchIssueStatus).toHaveBeenCalledWith('1', 'st_prog'));
    view.destroy();
  });

  it('refuses a drop on a column the workflow does not allow, and says why', async () => {
    ws.issuesStore.set([issue('1')]);
    const view = render(Board as never);
    await view.settle();
    const drop = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer: unknown };
    drop.dataTransfer = { getData: () => '1' };
    view.qa('.cell')[2].dispatchEvent(drop); // To Do -> Done is not a legal move
    await view.settle();
    expect(api.patchIssueStatus).not.toHaveBeenCalled();
    view.destroy();
  });

  it('dims columns that cannot take what is being dragged, and only accepts a drag over the ones that can', async () => {
    ws.issuesStore.set([issue('1')]);
    const view = render(Board as never);
    await view.settle();
    ws.draggedIssueId.set('1');
    await view.settle();
    const cells = view.qa('.cell');
    expect(cells[0].classList.contains('drop-blocked')).toBe(false); // where it already is
    expect(cells[1].classList.contains('drop-blocked')).toBe(false); // legal
    expect(cells[2].classList.contains('drop-blocked')).toBe(true); // not legal

    const overLegal = new Event('dragover', { bubbles: true, cancelable: true });
    cells[1].dispatchEvent(overLegal);
    expect(overLegal.defaultPrevented).toBe(true);
    const overIllegal = new Event('dragover', { bubbles: true, cancelable: true });
    cells[2].dispatchEvent(overIllegal);
    expect(overIllegal.defaultPrevented).toBe(false);
    view.destroy();
  });

  it('moves a card from the keyboard: Space picks it up, arrows choose a column, Space drops it', async () => {
    vi.mocked(api.patchIssueStatus).mockResolvedValue({ issue: issue('1', { statusId: 'st_prog' }), event: null } as never);
    ws.issuesStore.set([issue('1')]);
    const view = render(Board as never);
    await view.settle();
    const card = view.q<HTMLElement>('.card')!;
    card.focus();
    card.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    await view.settle();
    expect(view.q('.card')!.classList.contains('held')).toBe(true);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    await view.settle();
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(api.patchIssueStatus).toHaveBeenCalledWith('1', 'st_prog'));
    view.destroy();
  });

  it('dims the columns a held card cannot enter, and says so when the arrow keys reach one', async () => {
    // Done to To Do is not a move this workflow has, so a held Done card is blocked from To Do and In Progress.
    ws.issuesStore.set([issue('1', { statusId: 'st_done' })]);
    const view = render(Board as never);
    await view.settle();
    const card = view.q<HTMLElement>('.card')!;
    card.focus();
    card.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    await view.settle();
    expect(get(ws.draggedIssueId)).toBe('1');
    expect(view.qa('.drop-blocked').length).toBeGreaterThan(0);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    await view.settle();
    await vi.waitFor(() => expect(view.q('[aria-live]')?.textContent).toContain("isn't allowed"));

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await view.settle();
    expect(get(ws.draggedIssueId)).toBeNull();
    expect(view.qa('.drop-blocked')).toHaveLength(0);
    view.destroy();
  });

  it('treats putting a held card back where it started as a drop, not a refused move', async () => {
    ws.issuesStore.set([issue('1')]);
    const view = render(Board as never);
    await view.settle();
    const card = view.q<HTMLElement>('.card')!;
    card.focus();
    card.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    await view.settle();
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    await view.settle();
    expect(view.q('[aria-live]')?.textContent).not.toContain("isn't allowed");
    expect(api.patchIssueStatus).not.toHaveBeenCalled();
    expect(get(ws.draggedIssueId)).toBeNull();
    view.destroy();
  });

  it('cancels a pick-up with Escape', async () => {
    ws.issuesStore.set([issue('1')]);
    const view = render(Board as never);
    await view.settle();
    const card = view.q<HTMLElement>('.card')!;
    card.focus();
    card.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    await view.settle();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await view.settle();
    expect(view.q('.card')!.classList.contains('held')).toBe(false);
    expect(api.patchIssueStatus).not.toHaveBeenCalled();
    view.destroy();
  });

  it('leaves typing in the search box alone', async () => {
    ws.issuesStore.set([issue('1')]);
    const view = render(Board as never);
    await view.settle();
    const input = document.createElement('input');
    document.body.appendChild(input);
    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    view.destroy();
  });
});
