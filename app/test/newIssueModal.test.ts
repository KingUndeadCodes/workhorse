import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FEATURE_FLAGS } from '$domain';

vi.mock('../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/api')>()),
  createIssue: vi.fn(),
}));

import * as api from '../src/lib/api';
import NewIssueModal from '../src/lib/components/NewIssueModal.svelte';
import { boardScope } from '../src/lib/stores/issueFilters';
import * as ws from '../src/lib/stores/workspace';
import { render } from './componentHelpers';

function setup(flags: Partial<typeof DEFAULT_FEATURE_FLAGS> = {}) {
  document.body.innerHTML = '';
  vi.clearAllMocks();
  ws.users.set([{ id: 'u1', kind: 'human', displayName: 'Ada', email: 'a@x' }] as never);
  ws.issueTypes.set([{ id: 'type_story', name: 'Story' }] as never);
  ws.labels.set([{ id: 'l1', name: 'bug', color: '#f00' }, { id: 'l2', name: 'ux', color: '#0f0' }]);
  ws.projects.set([{ id: 'p1', featureFlags: { ...DEFAULT_FEATURE_FLAGS, ...flags } } as never]);
  ws.currentProjectId.set('p1');
}

describe('New Issue modal priority', () => {
  beforeEach(() => setup());

  it('picks a priority from a menu with an icon beside each name, and creates the issue with it', async () => {
    vi.mocked(api.createIssue).mockResolvedValue({ issue: { id: 'i1' } } as never);
    const view = render(NewIssueModal as never, { onClose: vi.fn() });
    await view.settle();
    const trigger = view.qa<HTMLButtonElement>('button[aria-haspopup="listbox"]').find((b) => b.getAttribute('aria-label') === 'Priority')!;
    expect(trigger.querySelector('.priority-flag.medium')).not.toBeNull(); // the current one shows its icon in the pill
    trigger.click();
    await view.settle();
    const options = view.qa<HTMLElement>('[role="option"]');
    expect(options.map((o) => o.querySelector('.opt-label')?.textContent)).toEqual(['highest', 'high', 'medium', 'low', 'lowest']);
    expect(options.every((o) => o.querySelector('.priority-flag svg'))).toBe(true);
    options[0].click();
    await view.settle();

    const title = view.q<HTMLInputElement>('input[type="text"]')!;
    title.value = 'Outage';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    view.q<HTMLFormElement>('form')!.requestSubmit();
    await vi.waitFor(() => expect(api.createIssue).toHaveBeenCalledWith(expect.objectContaining({ title: 'Outage', priority: 'highest' })));
    view.destroy();
  });

  it('has no priority field when priority is switched off', async () => {
    setup({ priority: false });
    const view = render(NewIssueModal as never, { onClose: vi.fn() });
    await view.settle();
    expect(view.qa('button[aria-haspopup="listbox"]').some((b) => b.getAttribute('aria-label') === 'Priority')).toBe(false);
    view.destroy();
  });
});

describe('New Issue modal and the running sprint', () => {
  beforeEach(() => {
    setup();
    ws.sprints.set([{ id: 's1', projectId: 'p1', name: 'Sprint 1', state: 'active' }, { id: 's2', projectId: 'p1', name: 'Sprint 2', state: 'future' }] as never);
    ws.currentView.set('board');
    boardScope.set('sprint');
  });

  async function create() {
    vi.mocked(api.createIssue).mockResolvedValue({ issue: { id: 'i1' } } as never);
    const view = render(NewIssueModal as never, { onClose: vi.fn() });
    await view.settle();
    const title = view.q<HTMLInputElement>('input[type="text"]')!;
    title.value = 'Fix login';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    view.q<HTMLFormElement>('form')!.requestSubmit();
    await vi.waitFor(() => expect(api.createIssue).toHaveBeenCalled());
    view.destroy();
    return vi.mocked(api.createIssue).mock.calls[0][0] as Record<string, unknown>;
  }

  it('puts the new issue in the running sprint when created from the board scoped to it, so it does not vanish', async () => {
    expect((await create()).sprintId).toBe('s1');
  });

  it('leaves it unscheduled from the backlog, when the board shows everything, or with no sprint running', async () => {
    ws.currentView.set('backlog');
    expect('sprintId' in (await create())).toBe(false);
    vi.clearAllMocks();
    ws.currentView.set('board');
    boardScope.set('all');
    expect('sprintId' in (await create())).toBe(false);
    vi.clearAllMocks();
    boardScope.set('sprint');
    ws.sprints.set([{ id: 's2', projectId: 'p1', name: 'Sprint 2', state: 'future' }] as never);
    expect('sprintId' in (await create())).toBe(false);
  });
});

describe('New Issue modal labels', () => {
  beforeEach(() => setup());

  it('creates the issue with the labels chosen from the menu', async () => {
    vi.mocked(api.createIssue).mockResolvedValue({ issue: { id: 'i1' } } as never);
    const onClose = vi.fn();
    const view = render(NewIssueModal as never, { onClose });
    await view.settle();

    const title = view.q<HTMLInputElement>('input[type="text"]')!;
    title.value = 'Crash on launch';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    view.q<HTMLButtonElement>('.label-control .add')!.click();
    await view.settle();
    view.qa<HTMLInputElement>('.label-control .option input')[1].click();
    await view.settle();
    expect(view.qa('.label-control .chip')).toHaveLength(1);

    view.q<HTMLFormElement>('form')!.requestSubmit();
    await vi.waitFor(() => expect(api.createIssue).toHaveBeenCalledWith(expect.objectContaining({ title: 'Crash on launch', labelIds: ['l2'] })));
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    view.destroy();
  });

  it('with no labels yet, offers to create one in Settings and closes itself first', async () => {
    ws.labels.set([]);
    const onClose = vi.fn();
    const view = render(NewIssueModal as never, { onClose });
    await view.settle();
    view.q<HTMLButtonElement>('.label-control .add')!.click();
    await view.settle();
    expect(view.q('.label-control .empty p')?.textContent).toBe('No labels yet');
    view.q<HTMLButtonElement>('.label-control .manage')!.click();
    expect(onClose).toHaveBeenCalled();
    expect(get(ws.settingsJumpTab)).toBe('Labels');
    view.destroy();
  });

  it('has no label field when labels are switched off', async () => {
    setup({ labels: false });
    const view = render(NewIssueModal as never, { onClose: vi.fn() });
    await view.settle();
    expect(view.q('.label-control')).toBeNull();
    view.destroy();
  });
});

describe('New Issue modal and epics', () => {
  const epics = [{ id: 'e1', key: 'PRJ-1', title: 'Faster checkout', issueTypeId: 'type_epic' }, { id: 'e2', key: 'PRJ-2', title: 'Reliability', issueTypeId: 'type_epic' }];
  beforeEach(() => {
    setup();
    ws.issueTypes.set([{ id: 'type_story', name: 'Story' }, { id: 'type_epic', name: 'Epic' }] as never);
    ws.issuesStore.set(epics as never);
    ws.sprints.set([]);
    vi.mocked(api.createIssue).mockResolvedValue({ issue: { id: 'i1' } } as never);
  });
  const typeTitle = async (view: ReturnType<typeof render>, text: string) => {
    const title = view.q<HTMLInputElement>('input[type="text"]')!;
    title.value = text;
    title.dispatchEvent(new Event('input', { bubbles: true }));
    await view.settle();
  };
  const submit = async (view: ReturnType<typeof render>) => {
    view.q<HTMLFormElement>('form')!.requestSubmit();
    await view.settle();
  };
  const pick = async (view: ReturnType<typeof render>, select: HTMLSelectElement, value: string) => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await view.settle();
  };
  const selects = (view: ReturnType<typeof render>) => view.qa<HTMLSelectElement>('select');

  it('offers Epic as a type, and the epics to file a new issue under', async () => {
    const view = render(NewIssueModal as never, { onClose: vi.fn() });
    await view.settle();
    const [type, epic] = selects(view);
    expect([...type.options].map((o) => o.textContent)).toEqual(['Story', 'Epic']);
    expect([...epic.options].map((o) => o.textContent)).toEqual(['No epic', 'Faster checkout', 'Reliability']);
    await typeTitle(view, 'Apple Pay');
    await pick(view, epic, 'e2');
    await submit(view);
    await vi.waitFor(() => expect(api.createIssue).toHaveBeenCalledWith(expect.objectContaining({ title: 'Apple Pay', parentId: 'e2' })));
    view.destroy();
  });

  it('files under no epic by default', async () => {
    const view = render(NewIssueModal as never, { onClose: vi.fn() });
    await view.settle();
    await typeTitle(view, 'Loose');
    await submit(view);
    await vi.waitFor(() => expect(api.createIssue).toHaveBeenCalled());
    expect(vi.mocked(api.createIssue).mock.calls[0][0]).not.toHaveProperty('parentId');
    view.destroy();
  });

  it('creates an epic with no epic picker, no assignees and no sprint', async () => {
    ws.sprints.set([{ id: 's1', name: 'Sprint 1', state: 'active', projectId: 'p1' }] as never);
    ws.currentView.set('board');
    boardScope.set('sprint');
    const view = render(NewIssueModal as never, { onClose: vi.fn() });
    await view.settle();
    const [type, epic] = selects(view);
    await pick(view, epic, 'e1'); // chosen first, then the type is switched to Epic
    await pick(view, type, 'type_epic');
    expect(selects(view).length).toBe(1); // only the type select is left
    expect(view.q('.assignee-picker')).toBeNull();
    await typeTitle(view, 'New epic');
    await submit(view);
    await vi.waitFor(() => expect(api.createIssue).toHaveBeenCalled());
    const body = vi.mocked(api.createIssue).mock.calls[0][0] as Record<string, unknown>;
    expect(body).toMatchObject({ title: 'New epic', issueTypeId: 'type_epic', assigneeIds: [] });
    expect(body).not.toHaveProperty('parentId');
    expect(body).not.toHaveProperty('sprintId');
    view.destroy();
  });

  it('has no epic picker in a project with no epics yet', async () => {
    ws.issuesStore.set([]);
    const view = render(NewIssueModal as never, { onClose: vi.fn() });
    await view.settle();
    expect(selects(view).length).toBe(1);
    view.destroy();
  });
});

describe('New Issue modal assignees', () => {
  beforeEach(() => {
    setup();
    ws.users.set([
      { id: 'u1', kind: 'human', displayName: 'Ada Lovelace', email: 'a@x' },
      { id: 'u2', kind: 'human', displayName: 'Grace Hopper', email: 'g@x' },
      { id: 'ag1', kind: 'agent', displayName: 'Triage Bot', email: 'b@x' },
    ] as never);
    ws.issuesStore.set([]);
    vi.mocked(api.createIssue).mockResolvedValue({ issue: { id: 'i1' } } as never);
  });
  const chips = (view: ReturnType<typeof render>) => view.qa('.assignee-chip').map((c) => c.textContent?.replace(/\s+/g, ' ').trim());

  it('shows the chosen people as chips with their avatars, picked from the same searchable list as the issue panel', async () => {
    const view = render(NewIssueModal as never, { onClose: vi.fn() });
    await view.settle();
    expect(view.q('.assignee-picker')).not.toBeNull();
    expect(chips(view)).toEqual([]);
    view.q<HTMLButtonElement>('.assignee-add')!.click();
    await view.settle();
    const options = view.qa('.picker-row:not(.me)');
    expect(options.map((o) => o.textContent?.trim())).toEqual(['Ada Lovelace', 'Grace Hopper']); // people only: an agent cannot be assigned
    options[1].click();
    await view.settle();
    expect(chips(view)).toEqual(['Grace Hopper']);
    view.destroy();
  });

  it('removes a person with the x on their chip, and creates the issue with whoever is left', async () => {
    const view = render(NewIssueModal as never, { onClose: vi.fn() });
    await view.settle();
    view.q<HTMLButtonElement>('.assignee-add')!.click();
    await view.settle();
    view.qa('.picker-row:not(.me)').forEach((row) => row.click());
    await view.settle();
    expect(chips(view)).toEqual(['Ada Lovelace', 'Grace Hopper']);
    view.qa<HTMLButtonElement>('.chip-remove')[0].click();
    await view.settle();
    expect(chips(view)).toEqual(['Grace Hopper']);
    const title = view.q<HTMLInputElement>('input[type="text"]')!;
    title.value = 'Assigned';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    view.q<HTMLFormElement>('form')!.requestSubmit();
    await vi.waitFor(() => expect(api.createIssue).toHaveBeenCalledWith(expect.objectContaining({ title: 'Assigned', assigneeIds: ['u2'] })));
    view.destroy();
  });
});
