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
