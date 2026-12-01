import { get } from 'svelte/store';
import { DEFAULT_FEATURE_FLAGS } from '$domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Issue } from '$domain';

vi.mock('../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/api')>()),
  createSprint: vi.fn(),
  startSprint: vi.fn(),
  completeSprint: vi.fn(),
  updateIssue: vi.fn(),
}));

import * as api from '../src/lib/api';
import Backlog from '../src/lib/components/Backlog.svelte';
import { issueFiltersStore } from '../src/lib/stores/issueFilters';
import * as ws from '../src/lib/stores/workspace';
import { render } from './componentHelpers';

const issue = (id: string, extra: Partial<Issue> = {}) =>
  ({ id, key: `PRJ-${id}`, projectId: 'p1', issueTypeId: 'type_story', statusId: 'st_todo', title: `Title ${id}`, priority: 'medium', assigneeIds: [], labelIds: [], loggedSeconds: 0, fieldValues: [], createdAt: '', updatedAt: '', ...extra }) as Issue;
const sprint = (id: string, state: 'future' | 'active' | 'closed', name = `Sprint ${id}`, goal?: string) => ({ id, name, state, projectId: 'p1', goal }) as never;

beforeEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
  ws.statusCategories.set([{ id: 'cat_todo', type: 'todo' }, { id: 'cat_done', type: 'done' }] as never);
  ws.workflow.set({ id: 'wf', initialStatusId: 'st_todo', statuses: [{ id: 'st_todo', name: 'To Do', categoryId: 'cat_todo' }, { id: 'st_done', name: 'Done', categoryId: 'cat_done' }], transitions: [] } as never);
  ws.issueTypes.set([{ id: 'type_story', name: 'Story' }, { id: 'type_epic', name: 'Epic' }] as never);
  ws.board.set(null);
  ws.users.set([]);
  ws.labels.set([]);
  ws.agents.set([]);
  ws.issuesStore.set([]);
  ws.issueLinks.set([]);
  ws.sprints.set([]);
  ws.selectedIssueId.set(null);
  ws.projects.set([{ id: 'p1', name: 'One', featureFlags: DEFAULT_FEATURE_FLAGS } as never]);
  ws.currentProjectId.set('p1');
  issueFiltersStore.set({ query: '', assigneeIds: [], labelIds: [], priorities: [], issueTypeIds: [], statusIds: [] });
});

const names = (view: ReturnType<typeof render>) => view.qa('.sprint-name').map((n) => n.textContent);
const cardIds = (section: Element) => [...section.querySelectorAll('.card')].map((c) => c.id.replace('issue-card-', ''));
const press = (target: Element | Window, k: string) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  target.dispatchEvent(e);
  return e;
};

describe('sections', () => {
  it('lists the active sprint first, then the others in their order, then the backlog', async () => {
    ws.sprints.set([sprint('s1', 'future'), sprint('s2', 'active'), sprint('s3', 'closed')]);
    const view = render(Backlog as never);
    await view.settle();
    expect(names(view)).toEqual(['Sprint s2', 'Sprint s1', 'Sprint s3', 'Backlog']);
    expect(view.qa('.sprint-state').map((s) => s.textContent)).toEqual(['active', 'future', 'closed']);
    view.destroy();
  });

  it('puts each issue under its sprint, and the rest under Backlog with a count', async () => {
    ws.sprints.set([sprint('s1', 'active')]);
    ws.issuesStore.set([issue('1', { sprintId: 's1' }), issue('2', { sprintId: 's1' }), issue('3'), issue('4')]);
    const view = render(Backlog as never);
    await view.settle();
    const sections = view.qa('.sprint-block');
    expect(cardIds(sections[0])).toEqual(['1', '2']);
    expect(cardIds(sections[1])).toEqual(['3', '4']);
    expect(sections[1].querySelector('.sprint-points')!.textContent).toBe('2 issues');
    view.destroy();
  });

  it('shows a sprint\'s goal and its points done out of total', async () => {
    ws.sprints.set([sprint('s1', 'active', 'Sprint 1', 'Ship checkout')]);
    ws.issuesStore.set([issue('1', { sprintId: 's1', storyPoints: 5, statusId: 'st_done' }), issue('2', { sprintId: 's1', storyPoints: 3 }), issue('3', { sprintId: 's1' })]);
    const view = render(Backlog as never);
    await view.settle();
    expect(view.q('.sprint-goal')!.textContent).toBe('Ship checkout');
    expect(view.q('.sprint-block .sprint-points')!.textContent).toBe('5/8 pts');
    view.destroy();
  });

  it('hides the points when story points are switched off', async () => {
    ws.projects.set([{ id: 'p1', featureFlags: { ...DEFAULT_FEATURE_FLAGS, storyPoints: false } } as never]);
    ws.sprints.set([sprint('s1', 'active')]);
    const view = render(Backlog as never);
    await view.settle();
    expect(view.qa('.sprint-block')[0].querySelector('.sprint-points')).toBeNull(); // the backlog's own issue count is not points
    view.destroy();
  });

  it('says so when a sprint or the backlog is empty', async () => {
    ws.sprints.set([sprint('s1', 'future')]);
    const view = render(Backlog as never);
    await view.settle();
    const empties = view.qa('.empty').map((e) => e.textContent);
    expect(empties[0]).toBe('No issues in this sprint yet.');
    expect(empties[1]).toContain('Nothing unscheduled');
    view.destroy();
  });

  it('does not list epics, and applies the search and filters', async () => {
    ws.issuesStore.set([issue('1', { title: 'login bug' }), issue('2', { title: 'search page' }), issue('e', { issueTypeId: 'type_epic', title: 'login epic' })]);
    const view = render(Backlog as never);
    await view.settle();
    expect(view.qa('.card')).toHaveLength(2);
    issueFiltersStore.update((f) => ({ ...f, query: 'login' }));
    await view.settle();
    expect(cardIds(view.q('.sprint-block')!)).toEqual(['1']);
    view.destroy();
  });

  it('opens an issue when its row is clicked', async () => {
    ws.issuesStore.set([issue('1')]);
    const view = render(Backlog as never);
    await view.settle();
    view.q('.card')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(get(ws.selectedIssueId)).toBe('1');
    view.destroy();
  });
});

describe('starting and completing sprints', () => {
  it('offers Start on a future sprint, Complete on an active one, and nothing on a closed one', async () => {
    ws.sprints.set([sprint('s1', 'future'), sprint('s2', 'active'), sprint('s3', 'closed')]);
    const view = render(Backlog as never);
    await view.settle();
    const heads = view.qa('.sprint-head');
    expect(heads.map((h) => h.querySelector('.btn')?.textContent?.trim() ?? null)).toEqual(['Complete sprint', 'Start sprint', null, null]);
    view.destroy();
  });

  it('starts a sprint and shows it as active', async () => {
    ws.sprints.set([sprint('s1', 'future')]);
    vi.mocked(api.startSprint).mockResolvedValueOnce({ sprint: sprint('s1', 'active'), event: {} } as never);
    const view = render(Backlog as never);
    await view.settle();
    view.q<HTMLButtonElement>('.sprint-head .btn')!.click();
    await vi.waitFor(() => expect(api.startSprint).toHaveBeenCalledWith('s1'));
    await view.settle();
    expect(view.q('.sprint-state')!.textContent).toBe('active');
    view.destroy();
  });

  const dialog = (view: ReturnType<typeof render>) => view.q('[role="dialog"][aria-labelledby="complete-sprint-title"]');
  const inDialog = (view: ReturnType<typeof render>, text: string) => [...dialog(view)!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;

  it('asks before completing, then shows the sprint as closed', async () => {
    ws.sprints.set([sprint('s1', 'active')]);
    vi.mocked(api.completeSprint).mockResolvedValueOnce({ sprint: sprint('s1', 'closed'), event: {} } as never);
    const view = render(Backlog as never);
    await view.settle();
    view.q<HTMLButtonElement>('.sprint-head .btn')!.click();
    await view.settle();
    expect(api.completeSprint).not.toHaveBeenCalled();
    expect(dialog(view)!.textContent).toContain('Everything in this sprint is done.');
    inDialog(view, 'Complete sprint').click();
    await vi.waitFor(() => expect(api.completeSprint).toHaveBeenCalledWith('s1', null));
    await vi.waitFor(() => expect(view.q('.sprint-state')!.textContent).toBe('closed'));
    view.destroy();
  });

  it('counts unfinished work even when it is filtered out, moves it where chosen, and changes nothing on Cancel', async () => {
    ws.sprints.set([sprint('s1', 'active'), sprint('s2', 'future'), sprint('s0', 'closed')]);
    ws.issuesStore.set([issue('1', { sprintId: 's1' }), issue('2', { sprintId: 's1' }), issue('3', { sprintId: 's1', statusId: 'st_done' })]);
    issueFiltersStore.update((f) => ({ ...f, query: 'nothing matches this' }));
    vi.mocked(api.completeSprint).mockResolvedValueOnce({ sprint: sprint('s1', 'closed'), event: {}, movedIssueIds: ['1', '2'] } as never);
    const view = render(Backlog as never);
    await view.settle();
    const complete = () => view.qa<HTMLButtonElement>('.sprint-head .btn').find((b) => b.textContent?.trim() === 'Complete sprint')!;
    complete().click();
    await view.settle();
    expect(dialog(view)!.textContent).toContain('2 issues in this sprint aren’t done.');
    expect([...dialog(view)!.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Backlog', 'Sprint s2']);
    inDialog(view, 'Cancel').click();
    await view.settle();
    expect(dialog(view)).toBeNull();
    expect(api.completeSprint).not.toHaveBeenCalled();
    complete().click();
    await view.settle();
    const select = dialog(view)!.querySelector('select')!;
    select.value = 's2';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await view.settle();
    inDialog(view, 'Complete sprint').click();
    await vi.waitFor(() => expect(api.completeSprint).toHaveBeenCalledWith('s1', 's2'));
    await vi.waitFor(() => expect(get(ws.issuesStore).map((i) => i.sprintId)).toEqual(['s2', 's2', 's1']));
    view.destroy();
  });

  it('switches Start off while another sprint is active, and says why', async () => {
    ws.sprints.set([sprint('s1', 'active', 'Now'), sprint('s2', 'future')]);
    const view = render(Backlog as never);
    await view.settle();
    const start = view.qa<HTMLButtonElement>('.sprint-head .btn').find((b) => b.textContent?.trim() === 'Start sprint')!;
    expect(start.disabled).toBe(true);
    expect(view.q(`#${start.getAttribute('aria-describedby')}`)!.textContent).toBe('Complete Now first');
    view.destroy();
  });
});

describe('creating a sprint', () => {
  const form = (view: ReturnType<typeof render>) => ({
    input: view.q<HTMLInputElement>('.new-sprint input')!,
    submit: view.q<HTMLButtonElement>('.new-sprint button')!,
    form: view.q<HTMLFormElement>('form.new-sprint')!,
  });
  const type = async (view: ReturnType<typeof render>, text: string) => {
    const { input } = form(view);
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await view.settle();
  };

  it('keeps Create disabled until a name is typed', async () => {
    const view = render(Backlog as never);
    await view.settle();
    expect(form(view).submit.disabled).toBe(true);
    await type(view, '   ');
    expect(form(view).submit.disabled).toBe(true); // spaces alone are not a name
    await type(view, 'Sprint 2');
    expect(form(view).submit.disabled).toBe(false);
    await type(view, '');
    expect(form(view).submit.disabled).toBe(true);
    view.destroy();
  });

  it('creates a sprint with the trimmed name, adds it to the list and clears the field', async () => {
    vi.mocked(api.createSprint).mockResolvedValueOnce(sprint('new', 'future', 'Sprint 9'));
    const view = render(Backlog as never);
    await view.settle();
    await type(view, '  Sprint 9  ');
    form(view).form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(api.createSprint).toHaveBeenCalledWith('p1', 'Sprint 9', undefined, undefined, undefined));
    await view.settle();
    expect(names(view)).toContain('Sprint 9');
    expect(form(view).input.value).toBe('');
    view.destroy();
  });

  it('ignores a blank name and a second submit while one is in flight', async () => {
    let finish!: (s: unknown) => void;
    vi.mocked(api.createSprint).mockImplementationOnce(() => new Promise((r) => (finish = r)) as never);
    const view = render(Backlog as never);
    await view.settle();
    await type(view, '   ');
    form(view).form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(api.createSprint).not.toHaveBeenCalled();

    await type(view, 'Once');
    form(view).form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    form(view).form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(api.createSprint).toHaveBeenCalledTimes(1);
    finish(sprint('n', 'future', 'Once'));
    await view.settle();
    view.destroy();
  });
});

describe('moving issues between sprints with the keyboard', () => {
  async function setup() {
    ws.sprints.set([sprint('s1', 'active'), sprint('s2', 'future')]);
    ws.issuesStore.set([issue('a', { sprintId: 's1' }), issue('b', { sprintId: 's1' }), issue('c', { sprintId: 's2' }), issue('d')]);
    vi.mocked(api.updateIssue).mockImplementation(async (id, changes) => ({ issue: { ...ws.issuesStore && get(ws.issuesStore).find((i) => i.id === id)!, ...changes } }) as never);
    const view = render(Backlog as never);
    await view.settle();
    const card = (id: string) => document.getElementById(`issue-card-${id}`)!;
    return { view, card };
  }

  it('moves focus down through the cards and rolls over into the next section', async () => {
    const { view, card } = await setup();
    card('a').focus();
    press(card('a'), 'ArrowDown');
    await view.settle();
    expect(document.activeElement).toBe(card('b'));
    press(card('b'), 'ArrowDown'); // off the end of Sprint 1, onto the first card of Sprint 2
    await view.settle();
    expect(document.activeElement).toBe(card('c'));
    press(card('c'), 'ArrowDown');
    await view.settle();
    expect(document.activeElement).toBe(card('d')); // the backlog
    press(card('d'), 'ArrowDown'); // already last: stays
    await view.settle();
    expect(document.activeElement).toBe(card('d'));
    view.destroy();
  });

  it('goes back up, landing on the last card of the section above, and treats Left and Right like Up and Down', async () => {
    const { view, card } = await setup();
    card('c').focus();
    press(card('c'), 'ArrowUp');
    await view.settle();
    expect(document.activeElement).toBe(card('b'));
    press(card('b'), 'ArrowLeft');
    await view.settle();
    expect(document.activeElement).toBe(card('a'));
    press(card('a'), 'ArrowUp'); // already first: stays
    await view.settle();
    expect(document.activeElement).toBe(card('a'));
    press(card('a'), 'ArrowRight');
    await view.settle();
    expect(document.activeElement).toBe(card('b'));
    view.destroy();
  });

  it('picks a card up with Space, announces it, and drops it into the section it is moved to', async () => {
    const { view, card } = await setup();
    card('a').focus();
    press(card('a'), ' ');
    await view.settle();
    expect(card('a').classList.contains('held')).toBe(true);
    expect(view.q('[aria-live="polite"]')!.textContent).toContain('Picked up Title a');

    press(card('a'), 'ArrowDown'); // b
    press(card('b'), 'ArrowDown'); // c, in Sprint 2
    await view.settle();
    press(card('c'), ' ');
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('a', { sprintId: 's2' }));
    await view.settle();
    expect(view.q('[aria-live="polite"]')!.textContent).toBe('Moved Title a to Sprint s2.');
    view.destroy();
  });

  it('moves an issue back to the backlog by clearing its sprint', async () => {
    const { view, card } = await setup();
    card('c').focus();
    press(card('c'), ' ');
    await view.settle();
    press(card('c'), 'ArrowDown'); // d, in the backlog
    await view.settle();
    press(card('d'), ' ');
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('c', { sprintId: null }));
    view.destroy();
  });

  it('cancels a pick-up with Escape and changes nothing', async () => {
    const { view, card } = await setup();
    card('a').focus();
    press(card('a'), ' ');
    await view.settle();
    const escape = press(card('a'), 'Escape');
    await view.settle();
    expect(escape.defaultPrevented).toBe(true);
    expect(card('a').classList.contains('held')).toBe(false);
    expect(view.q('[aria-live="polite"]')!.textContent).toBe('Move cancelled.');
    expect(api.updateIssue).not.toHaveBeenCalled();
    view.destroy();
  });

  it('leaves Escape alone when nothing is picked up', async () => {
    const { view, card } = await setup();
    card('a').focus();
    expect(press(card('a'), 'Escape').defaultPrevented).toBe(false);
    view.destroy();
  });

  it('leaves typing in a text field alone', async () => {
    const { view } = await setup();
    const event = press(view.q('.new-sprint input')!, 'ArrowDown');
    expect(event.defaultPrevented).toBe(false);
    view.destroy();
  });

  it('can walk onto an empty section and drop a card there', async () => {
    ws.sprints.set([sprint('s1', 'active'), sprint('s2', 'future')]);
    ws.issuesStore.set([issue('a', { sprintId: 's1' })]);
    vi.mocked(api.updateIssue).mockResolvedValue({ issue: issue('a', { sprintId: 's2' }) } as never);
    const view = render(Backlog as never);
    await view.settle();
    const a = document.getElementById('issue-card-a')!;
    a.focus();
    press(a, ' ');
    await view.settle();
    press(a, 'ArrowDown'); // Sprint 2 has no cards: focus lands on its placeholder
    await view.settle();
    const placeholder = document.activeElement as HTMLElement;
    expect(placeholder.id).toBe('backlog-nav-section-1');
    press(placeholder, ' ');
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('a', { sprintId: 's2' }));
    view.destroy();
  });

  it('does nothing when Space is pressed on an empty section with nothing held', async () => {
    ws.sprints.set([sprint('s1', 'active')]);
    const view = render(Backlog as never);
    await view.settle();
    const placeholder = view.q<HTMLElement>('#backlog-nav-section-0')!;
    placeholder.focus();
    press(placeholder, ' ');
    await view.settle();
    expect(api.updateIssue).not.toHaveBeenCalled();
    view.destroy();
  });
});
