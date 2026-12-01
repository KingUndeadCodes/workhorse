import { get } from 'svelte/store';
import { DEFAULT_FEATURE_FLAGS, DEFAULT_WORKSPACE_FEATURE_FLAGS } from '$domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Issue } from '$domain';

vi.mock('../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/api')>()),
  updateIssue: vi.fn(),
  patchIssueStatus: vi.fn(),
  setIssueField: vi.fn(),
  postComment: vi.fn(),
  updateComment: vi.fn(),
  deleteComment: vi.fn(),
  addWorklog: vi.fn(),
  assignAgentToIssue: vi.fn(),
  unassignAgentFromIssue: vi.fn(),
  triggerAgent: vi.fn(),
  fetchIssueEvents: vi.fn(),
  fetchEventDetail: vi.fn(),
  getBranch: vi.fn(),
  createBranch: vi.fn(),
  deleteBranch: vi.fn(),
}));

import * as api from '../src/lib/api';
import IssueDrawer from '../src/lib/components/IssueDrawer.svelte';
import { authToken, currentUser } from '../src/lib/stores/auth';
import * as ws from '../src/lib/stores/workspace';
import { render } from './componentHelpers';

const issue = (extra: Partial<Issue> = {}) =>
  ({
    id: 'i1', key: 'PRJ-1', projectId: 'p1', issueTypeId: 'type_story', statusId: 'st_todo', title: 'Fix login', priority: 'medium', reporterId: 'u1',
    assigneeIds: [], labelIds: [], loggedSeconds: 0, fieldValues: [], createdAt: '', updatedAt: '', ...extra,
  }) as Issue;
const rt = (plainText: string) => ({ format: 'richtext-v1' as const, content: null, plainText });
const person = (id: string, name: string, kind = 'human') => ({ id, kind, displayName: name, email: `${id}@x`, createdAt: '' }) as never;

function seed(over: { issue?: Partial<Issue>; flags?: object; workspaceFlags?: object } = {}) {
  ws.statusCategories.set([
    { id: 'cat_todo', type: 'todo' }, { id: 'cat_prog', type: 'inProgress' }, { id: 'cat_done', type: 'done' },
  ] as never);
  ws.workflow.set({
    id: 'wf', initialStatusId: 'st_todo',
    statuses: [
      { id: 'st_todo', name: 'To Do', categoryId: 'cat_todo' }, { id: 'st_prog', name: 'In Progress', categoryId: 'cat_prog' }, { id: 'st_done', name: 'Done', categoryId: 'cat_done' },
    ],
    transitions: [{ id: 't1', name: 'Start', fromStatusId: 'st_todo', toStatusId: 'st_prog' }, { id: 't2', name: 'Finish', fromStatusId: 'st_prog', toStatusId: 'st_done' }],
  } as never);
  ws.issueTypes.set([{ id: 'type_story', name: 'Story' }, { id: 'type_bug', name: 'Bug' }] as never);
  ws.users.set([person('u1', 'Ada Lovelace'), person('u2', 'Grace Hopper'), person('ag1', 'Triage Bot', 'agent'), person('ag2', 'Review Bot', 'agent')]);
  ws.projects.set([{ id: 'p1', name: 'One', featureFlags: { ...DEFAULT_FEATURE_FLAGS, ...over.flags } } as never]);
  ws.currentProjectId.set('p1');
  ws.workspace.set({ id: 'w', featureFlags: { ...DEFAULT_WORKSPACE_FEATURE_FLAGS, agents: true, git: false, ...over.workspaceFlags } } as never);
  ws.issuesStore.set([issue(over.issue)]);
  ws.selectedIssueId.set('i1');
}

async function open(over: Parameters<typeof seed>[0] = {}) {
  seed(over);
  const view = render(IssueDrawer as never);
  await view.settle();
  return view;
}
const field = (view: ReturnType<typeof render>, label: string) => view.qa('.field').find((f) => f.querySelector('.field-label')?.textContent?.trim().toLowerCase() === label.toLowerCase())!;
const choose = async (view: ReturnType<typeof render>, label: string, option: string) => {
  field(view, label).querySelector<HTMLButtonElement>('.trigger')!.click();
  await view.settle();
  field(view, label).querySelectorAll<HTMLButtonElement>('[role="option"]').forEach((o) => {
    if (o.textContent?.trim().toLowerCase() === option.toLowerCase()) o.click();
  });
  await view.settle();
};
const set = async (view: ReturnType<typeof render>, el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  await view.settle();
};
/** The description editor's textarea (the title and the comment box are textareas too), or null when it is closed. */
const descEditor = (view: ReturnType<typeof render>) => view.qa<HTMLTextAreaElement>('textarea:not(.title-input)').find((t) => !t.closest('.new-comment')) ?? null;
const button = (view: ReturnType<typeof render>, text: RegExp | string) =>
  view.qa<HTMLButtonElement>('button').find((b) => (typeof text === 'string' ? b.textContent?.trim() === text : text.test(b.textContent ?? '')))!;

beforeEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
  authToken.set('tok');
  currentUser.set(person('u1', 'Ada Lovelace'));
  ws.comments.set([]);
  ws.agents.set([]);
  ws.sprints.set([]);
  ws.fieldDefinitions.set([]);
  ws.labels.set([]);
  ws.gitRepoLink.set(null);
  ws.issueLinks.set([]);
  vi.mocked(api.fetchIssueEvents).mockResolvedValue({ events: [] });
  vi.mocked(api.updateIssue).mockImplementation(async (id, changes) => ({ issue: { ...get(ws.issuesStore).find((i) => i.id === id)!, ...changes } }) as never);
  vi.mocked(api.getBranch).mockResolvedValue({ branch: null });
});
afterEach(() => {
  vi.unstubAllGlobals();
  authToken.set(null);
  currentUser.set(null);
});

describe('the header', () => {
  it('renders nothing until an issue is selected', async () => {
    seed();
    ws.selectedIssueId.set(null);
    const view = render(IssueDrawer as never);
    await view.settle();
    expect(view.q('.drawer')).toBeNull();
    view.destroy();
  });

  it('shows the key, status and where it sits (its sprint, or the backlog)', async () => {
    ws.sprints.set([{ id: 's1', name: 'Sprint 1', state: 'active', projectId: 'p1' }] as never);
    const inBacklog = await open();
    expect(inBacklog.q('.key')!.textContent).toBe('PRJ-1');
    expect(inBacklog.q('.status-pill')!.textContent).toContain('To Do');
    expect(inBacklog.q('.crumb')!.textContent?.trim()).toBe('Backlog');
    inBacklog.destroy();

    const inSprint = await open({ issue: { sprintId: 's1' } });
    expect(inSprint.q('.crumb')!.textContent?.trim()).toBe('Sprint 1');
    inSprint.destroy();
  });

  it('marks a bug differently from a story', async () => {
    const view = await open({ issue: { issueTypeId: 'type_bug' } });
    expect(view.q('.type-icon')!.classList.contains('bug')).toBe(true);
    view.destroy();
  });

  it('closes by clearing the selection, handing focus back to the card it came from', async () => {
    const card = document.createElement('div');
    card.id = 'issue-card-i1';
    card.tabIndex = 0;
    document.body.appendChild(card);
    const view = await open();
    view.q<HTMLButtonElement>('.drawer-head .icon-btn')!.click();
    await view.settle();
    expect(get(ws.selectedIssueId)).toBeNull();
    expect(view.q('.drawer')).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(card));
    view.destroy();
  });
});

describe('the title', () => {
  it('saves a changed title when the field loses focus, trimmed', async () => {
    const view = await open();
    const input = view.q<HTMLTextAreaElement>('.title-input')!;
    input.value = '  Fix the login page  ';
    input.dispatchEvent(new Event('blur'));
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('i1', { title: 'Fix the login page' }));
    view.destroy();
  });

  it('does not save an unchanged or blank title', async () => {
    const view = await open();
    const input = view.q<HTMLTextAreaElement>('.title-input')!;
    input.dispatchEvent(new Event('blur'));
    input.value = '   ';
    input.dispatchEvent(new Event('blur'));
    expect(api.updateIssue).not.toHaveBeenCalled();
    view.destroy();
  });

  it('leaves the field on Enter, which is what saves it', async () => {
    const view = await open();
    const input = view.q<HTMLTextAreaElement>('.title-input')!;
    input.focus();
    input.value = 'New';
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    input.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true); // no new line goes into the title
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('i1', { title: 'New' }));
    view.destroy();
  });

  it('stays in the field when Enter is only choosing characters in an input method', async () => {
    const view = await open();
    const input = view.q<HTMLTextAreaElement>('.title-input')!;
    input.focus();
    input.value = 'New';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
    expect(document.activeElement).toBe(input);
    expect(api.updateIssue).not.toHaveBeenCalled();
    view.destroy();
  });

  it('saves pasted line breaks as spaces, and shows what it saved', async () => {
    const view = await open();
    const input = view.q<HTMLTextAreaElement>('.title-input')!;
    input.value = 'Fix the\n\nlogin page\n';
    input.dispatchEvent(new Event('blur'));
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('i1', { title: 'Fix the login page' }));
    expect(input.value).toBe('Fix the login page');
    view.destroy();
  });
});

describe('status', () => {
  it('offers the current status and only the moves the workflow allows', async () => {
    const view = await open();
    expect([...view.q<HTMLSelectElement>('.status-pill-select')!.options].map((o) => o.textContent)).toEqual(['To Do', 'In Progress']);
    view.destroy();
  });

  it('moves the issue when another status is chosen', async () => {
    vi.mocked(api.patchIssueStatus).mockResolvedValueOnce({ issue: issue({ statusId: 'st_prog' }), event: null } as never);
    const view = await open();
    const select = view.q<HTMLSelectElement>('.status-pill-select')!;
    select.value = 'st_prog';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(api.patchIssueStatus).toHaveBeenCalledWith('i1', 'st_prog'));
    await view.settle();
    expect(view.q('.status-pill')!.classList.contains('inprogress')).toBe(true);
    view.destroy();
  });

  it('shows the status it really has when the server refuses the move', async () => {
    vi.mocked(api.patchIssueStatus).mockRejectedValueOnce(new Error('Set Severity first'));
    const view = await open();
    const select = view.q<HTMLSelectElement>('.status-pill-select')!;
    select.value = 'st_prog';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(select.value).toBe('st_todo'));
    view.destroy();
  });

  it('marks a finished issue as done', async () => {
    const view = await open({ issue: { statusId: 'st_done' } });
    expect(view.q('.status-pill')!.classList.contains('done')).toBe(true);
    view.destroy();
  });
});

describe('description', () => {
  it('shows a placeholder when empty, and the rendered markdown when there is text', async () => {
    const empty = await open();
    expect(empty.q('.desc-placeholder')).not.toBeNull();
    empty.destroy();
    const filled = await open({ issue: { description: rt('Some **bold** text') } });
    expect(filled.q('.desc-view .markdown strong')!.textContent).toBe('bold');
    filled.destroy();
  });

  it('opens an editor with the current text, and saves a change as rich text', async () => {
    const view = await open({ issue: { description: rt('old') } });
    view.q<HTMLButtonElement>('.desc-edit')!.click();
    await view.settle();
    const area = descEditor(view)!;
    expect(area.value).toBe('old');
    await set(view, area, 'new text');
    button(view, 'Save').click();
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('i1', { description: { format: 'richtext-v1', content: null, plainText: 'new text' } }));
    await view.settle();
    expect(descEditor(view)).toBeNull(); // closed after saving
    view.destroy();
  });

  it('closes without a request when nothing changed', async () => {
    const view = await open({ issue: { description: rt('same') } });
    view.q<HTMLButtonElement>('.desc-edit')!.click();
    await view.settle();
    button(view, 'Save').click();
    await view.settle();
    expect(api.updateIssue).not.toHaveBeenCalled();
    expect(descEditor(view)).toBeNull();
    view.destroy();
  });

  it('keeps the editor open with the draft and shows the reason when saving fails', async () => {
    vi.mocked(api.updateIssue).mockRejectedValueOnce(new Error('description must be a rich-text object'));
    const view = await open();
    view.q<HTMLButtonElement>('.desc-view')!.click();
    await view.settle();
    await set(view, descEditor(view)!, 'draft');
    button(view, 'Save').click();
    await vi.waitFor(() => expect(view.q('[role="alert"]')?.textContent).toBe('description must be a rich-text object'));
    expect(descEditor(view)!.value).toBe('draft');
    view.destroy();
  });

  it('clears the error when the edit is cancelled', async () => {
    vi.mocked(api.updateIssue).mockRejectedValueOnce(new Error('nope'));
    const view = await open();
    view.q<HTMLButtonElement>('.desc-view')!.click();
    await view.settle();
    await set(view, descEditor(view)!, 'x');
    button(view, 'Save').click();
    await vi.waitFor(() => expect(view.q('[role="alert"]')).not.toBeNull());
    button(view, 'Cancel').click();
    await view.settle();
    expect(descEditor(view)).toBeNull();
    view.q<HTMLButtonElement>('.desc-view')!.click();
    await view.settle();
    expect(view.q('[role="alert"]')).toBeNull();
    view.destroy();
  });

  it('goes back to the read view when the drawer moves to another issue', async () => {
    seed();
    ws.issuesStore.set([issue(), issue({ id: 'i2', key: 'PRJ-2', title: 'Other' })]);
    const view = render(IssueDrawer as never);
    await view.settle();
    view.q<HTMLButtonElement>('.desc-view')!.click();
    await view.settle();
    expect(descEditor(view)).not.toBeNull();
    ws.selectedIssueId.set('i2');
    await view.settle();
    expect(descEditor(view)).toBeNull();
    expect(view.q('.key')!.textContent).toBe('PRJ-2');
    view.destroy();
  });
});

describe('fields', () => {
  it('changes priority', async () => {
    const view = await open();
    await choose(view, 'Priority', 'high');
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('i1', { priority: 'high' }));
    view.destroy();
  });

  it('tints only a chip around the story points, not the whole field', async () => {
    const view = await open({ issue: { storyPoints: 8 } });
    const trigger = field(view, 'Story points').querySelector<HTMLButtonElement>('.trigger')!;
    expect(trigger.getAttribute('style')).toBeNull();
    expect(trigger.querySelector('.val.chip')!.getAttribute('style')).toContain('background');
    view.destroy();

    const none = await open();
    expect(field(none, 'Story points').querySelector('.val.chip')).toBeNull();
    none.destroy();
  });

  it('sets and clears story points', async () => {
    const view = await open();
    await choose(view, 'Story points', '5');
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('i1', { storyPoints: 5 }));
    await choose(view, 'Story points', '—');
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('i1', { storyPoints: null }));
    view.destroy();
  });

  it('moves the issue into a sprint and back out of it', async () => {
    ws.sprints.set([{ id: 's1', name: 'Sprint 1', state: 'active', projectId: 'p1' }] as never);
    const view = await open();
    await choose(view, 'Sprint', 'Sprint 1 (active)');
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('i1', { sprintId: 's1' }));
    await choose(view, 'Sprint', 'No sprint');
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('i1', { sprintId: null }));
    view.destroy();
  });

  it('saves a due date with Enter or Save, not while it is being typed, and can clear it', async () => {
    const view = await open();
    const input = view.q<HTMLInputElement>('input[type="date"]')!;
    const type = async (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await view.settle();
    };
    for (const partial of ['0002-12-01', '0020-12-01', '2026-12-01']) await type(partial);
    expect(api.updateIssue).not.toHaveBeenCalled();
    view.q<HTMLButtonElement>('.due-save')!.click();
    await vi.waitFor(() => expect(vi.mocked(api.updateIssue).mock.calls).toEqual([['i1', { dueDate: '2026-12-01' }]]));
    await view.settle();
    await type('');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenLastCalledWith('i1', { dueDate: null }));
    view.destroy();
  });

  it('shows a custom select field for this project and saves a choice', async () => {
    ws.fieldDefinitions.set([
      { id: 'f1', name: 'Severity', type: 'select', scope: {}, options: [{ id: 'sev_high', label: 'High' }] },
      { id: 'f2', name: 'Elsewhere', type: 'select', scope: { projectIds: ['other'] }, options: [] },
    ] as never);
    vi.mocked(api.setIssueField).mockResolvedValueOnce({ issue: issue({ fieldValues: [{ fieldId: 'f1', value: 'sev_high' }] }), event: {} } as never);
    const view = await open();
    expect(view.qa('.field-label').map((l) => l.textContent?.trim())).toContain('Severity');
    expect(view.qa('.field-label').map((l) => l.textContent?.trim())).not.toContain('Elsewhere');
    await choose(view, 'Severity', 'High');
    await vi.waitFor(() => expect(api.setIssueField).toHaveBeenCalledWith('i1', 'f1', 'sev_high'));
    view.destroy();
  });

  it('shows who reported it, or Unassigned when they are gone', async () => {
    const known = await open();
    expect(field(known, 'Reporter').textContent).toContain('Ada Lovelace');
    known.destroy();
    const gone = await open({ issue: { reporterId: 'nobody' } });
    expect(field(gone, 'Reporter').textContent).toContain('Unassigned');
    gone.destroy();
  });

  it('hides each field when its feature is switched off', async () => {
    const view = await open({ flags: { priority: false, storyPoints: false, sprints: false, dueDates: false, reporters: false, labels: false } });
    const labels = view.qa('.field-label').map((l) => l.textContent?.trim());
    expect(labels).toEqual(['Assignees']);
    view.destroy();
  });

  it('warns when the estimate cannot fit before the due date', async () => {
    const view = await open({ issue: { storyPoints: 13, dueDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) } });
    expect(view.qa('.points-warning').length).toBeGreaterThan(0);
    view.destroy();
  });
});

describe('the epic field', () => {
  const epic = (id: string, title: string) => issue({ id, key: `PRJ-${id}`, title, issueTypeId: 'type_epic' });
  async function openWithEpics(over: Parameters<typeof seed>[0] = {}, epics = [epic('e1', 'Faster checkout'), epic('e2', 'Reliability')]) {
    seed(over);
    ws.issueTypes.set([{ id: 'type_story', name: 'Story' }, { id: 'type_epic', name: 'Epic' }] as never);
    ws.issuesStore.set([issue(over.issue), ...epics]);
    const view = render(IssueDrawer as never);
    await view.settle();
    return view;
  }

  it('files the issue under an epic, and takes it out again', async () => {
    const view = await openWithEpics();
    expect(field(view, 'Epic').textContent).toContain('No epic');
    await choose(view, 'Epic', 'Faster checkout');
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('i1', { parentId: 'e1' }));
    await choose(view, 'Epic', 'No epic');
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('i1', { parentId: null }));
    view.destroy();
  });

  it('lists only the epics, and shows the one the issue is already in', async () => {
    const view = await openWithEpics({ issue: { parentId: 'e2' } });
    expect(field(view, 'Epic').querySelector('.trigger')!.textContent).toContain('Reliability');
    field(view, 'Epic').querySelector<HTMLButtonElement>('.trigger')!.click();
    await view.settle();
    expect(field(view, 'Epic').querySelectorAll('[role="option"]').length).toBe(3); // no epic, plus the two
    view.destroy();
  });

  it('is not offered on an epic itself, nor when the project has no epics', async () => {
    const asEpic = await openWithEpics({ issue: { issueTypeId: 'type_epic' } });
    expect(asEpic.qa('.field-label').map((l) => l.textContent?.trim())).not.toContain('Epic');
    asEpic.destroy();
    const none = await openWithEpics({}, []);
    expect(none.qa('.field-label').map((l) => l.textContent?.trim())).not.toContain('Epic');
    none.destroy();
  });
});

describe('priority icons', () => {
  it('shows the current priority\'s icon in the field and an icon beside each choice in its menu', async () => {
    const view = await open({ issue: { priority: 'highest' } });
    const trigger = view.qa<HTMLButtonElement>('button[aria-haspopup="listbox"]').find((b) => b.getAttribute('aria-label') === 'Priority')!;
    expect(trigger.querySelector('.priority-flag.highest svg')).not.toBeNull();
    trigger.click();
    await vi.waitFor(() => expect(view.qa('[role="option"]').length).toBe(5));
    const options = view.qa<HTMLElement>('[role="option"]');
    expect(options.map((o) => o.querySelector('.priority-flag')?.classList[1])).toEqual(['highest', 'high', 'medium', 'low', 'lowest']);
    view.destroy();
  });
});

describe('labels with none set up', () => {
  it('says so in the menu and offers to create one in Settings, instead of an empty box', async () => {
    const view = await open({ issue: { labelIds: [] } });
    view.q<HTMLButtonElement>('.label-control .add')!.click();
    await vi.waitFor(() => expect(view.q('.label-control .empty')).not.toBeNull());
    expect(view.q('.label-control .empty p')?.textContent).toBe('No labels yet');
    expect(view.qa('.label-control .option')).toHaveLength(0);
    view.q<HTMLButtonElement>('.label-control .manage')!.click();
    expect(get(ws.currentView)).toBe('settings');
    expect(get(ws.settingsJumpTab)).toBe('Labels');
    expect(get(ws.selectedIssueId)).toBeNull(); // so the panel does not reopen on coming back
    view.destroy();
  });
});

describe('labels', () => {
  it('adds a label from the menu', async () => {
    ws.labels.set([{ id: 'l1', name: 'bug', color: '#f00' }]);
    const view = await open({ issue: { labelIds: [] } });
    view.q<HTMLButtonElement>('.label-control .add')!.click();
    await vi.waitFor(() => expect(view.qa('.label-control .option').length).toBeGreaterThan(0));
    view.qa<HTMLInputElement>('.label-control .option input')[0].click();
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('i1', { labelIds: ['l1'] }));
    view.destroy();
  });

  it('removes a label with its x', async () => {
    ws.labels.set([{ id: 'l1', name: 'bug', color: '#f00' }]);
    const view = await open({ issue: { labelIds: ['l1'] } });
    view.q<HTMLButtonElement>('.label-control .chip-remove')!.click();
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('i1', { labelIds: [] }));
    view.destroy();
  });
});

describe('assignees', () => {
  it('shows the people assigned and removes one with its x', async () => {
    const view = await open({ issue: { assigneeIds: ['u1', 'u2'] } });
    expect(view.qa('.assignee-chip').map((c) => c.textContent?.replace(/\s+/g, ' ').trim())).toEqual([expect.stringContaining('Ada Lovelace'), expect.stringContaining('Grace Hopper')]);
    view.qa<HTMLButtonElement>('.assignee-chip .chip-remove')[0].click();
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('i1', { assigneeIds: ['u2'] }));
    view.destroy();
  });

  it('opens a picker of people (not agents), and adds or removes with the checkboxes', async () => {
    const view = await open({ issue: { assigneeIds: ['u1'] } });
    expect(view.q('.picker')).toBeNull();
    view.q<HTMLButtonElement>('.assignee-field .assignee-add')!.click();
    await view.settle();
    const options = view.qa('.assignee-field .picker-row');
    expect(options.map((o) => o.textContent?.trim())).toEqual(['Ada Lovelace', 'Grace Hopper']);
    expect(options[0].getAttribute('aria-selected')).toBe('true');
    options[1].click();
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('i1', { assigneeIds: ['u1', 'u2'] }));
    view.destroy();
  });

  it('closes the picker on a click elsewhere', async () => {
    const view = await open();
    view.q<HTMLButtonElement>('.assignee-field .assignee-add')!.click();
    await view.settle();
    document.body.click();
    await view.settle();
    await vi.waitFor(() => expect(view.q('.assignee-field .picker')).toBeNull());
    view.destroy();
  });
});

describe('AI agents', () => {
  const agentRecord = (userId: string) => ({ userId, name: 'Bot', model: 'm', enabled: true, runtime: 'fake', description: '', eventFilter: '*', allowedActionTypes: [], approvalPolicy: { mode: 'autoApplyAll' }, budget: {} }) as never;

  it('is hidden when the agents module is off', async () => {
    const view = await open({ workspaceFlags: { agents: false } });
    expect(view.q('.agents-section')).toBeNull();
    view.destroy();
  });

  it('explains itself when no agent is attached, and lists the attached ones', async () => {
    const none = await open();
    expect(none.q('.agents-hint')).not.toBeNull();
    none.destroy();
    const some = await open({ issue: { agentAssignments: ['ag1'] } });
    expect(some.q('.agents-hint')).toBeNull();
    expect(some.qa('.agent-chip .chip-name').map((c) => c.textContent?.trim())).toEqual([expect.stringContaining('Triage Bot')]);
    some.destroy();
  });

  it('offers only agents that are not attached yet, and attaches the one ticked', async () => {
    vi.mocked(api.assignAgentToIssue).mockResolvedValueOnce({ issue: issue({ agentAssignments: ['ag2'] }), event: {} } as never);
    const view = await open({ issue: { agentAssignments: ['ag1'] } });
    view.q<HTMLButtonElement>('.agents-section .assignee-add')!.click();
    await view.settle();
    const options = view.qa<HTMLLabelElement>('.agent-picker-option');
    expect(options.map((o) => o.textContent?.trim())).toEqual([expect.stringContaining('Review Bot')]);
    options[0].querySelector('input')!.click();
    await vi.waitFor(() => expect(api.assignAgentToIssue).toHaveBeenCalledWith('i1', 'ag2'));
    view.destroy();
  });

  it('says so when every agent is already attached', async () => {
    const view = await open({ issue: { agentAssignments: ['ag1', 'ag2'] } });
    view.q<HTMLButtonElement>('.agents-section .assignee-add')!.click();
    await view.settle();
    expect(view.q('.agents-empty')!.textContent).toContain('No more agents');
    view.destroy();
  });

  it('unticks the box and tells the user when attaching fails', async () => {
    const alertSpy = vi.fn();
    vi.stubGlobal('alert', alertSpy);
    vi.mocked(api.assignAgentToIssue).mockRejectedValueOnce(new Error('Agent not found'));
    const view = await open();
    view.q<HTMLButtonElement>('.agents-section .assignee-add')!.click();
    await view.settle();
    const box = view.qa<HTMLLabelElement>('.agent-picker-option')[0].querySelector('input')!;
    box.click();
    await vi.waitFor(() => expect(alertSpy).toHaveBeenCalledWith('Agent not found'));
    expect(box.checked).toBe(false);
    view.destroy();
  });

  it('detaches an agent', async () => {
    vi.mocked(api.unassignAgentFromIssue).mockResolvedValueOnce({ issue: issue({ agentAssignments: [] }), event: {} } as never);
    const view = await open({ issue: { agentAssignments: ['ag1'] } });
    view.q<HTMLButtonElement>('.agent-chip .chip-remove')!.click();
    await vi.waitFor(() => expect(api.unassignAgentFromIssue).toHaveBeenCalledWith('i1', 'ag1'));
    view.destroy();
  });

  it('runs an agent now, but only after confirming', async () => {
    vi.mocked(api.triggerAgent).mockResolvedValue({ event: {} } as never);
    const confirmSpy = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', confirmSpy);
    const view = await open({ issue: { agentAssignments: ['ag1'] } });
    view.q<HTMLButtonElement>('.chip-run')!.click();
    await view.settle();
    expect(confirmSpy).toHaveBeenCalledWith('Run "Triage Bot" on this issue now?');
    expect(api.triggerAgent).not.toHaveBeenCalled();
    view.q<HTMLButtonElement>('.chip-run')!.click();
    await vi.waitFor(() => expect(api.triggerAgent).toHaveBeenCalledWith('ag1', 'i1'));
    view.destroy();
  });

  it('opens the agent\'s overview from its chip', async () => {
    ws.agents.set([agentRecord('ag1')]);
    const view = await open({ issue: { agentAssignments: ['ag1'] } });
    view.q<HTMLButtonElement>('.agent-chip .chip-name')!.click();
    await view.settle();
    expect(document.body.querySelector('.modal')).not.toBeNull();
    view.destroy();
  });
});

describe('git branch', () => {
  const link = { id: 'gl', projectId: 'p1', provider: 'github', owner: 'acme', repo: 'widgets', defaultBranch: 'main' } as never;
  const branch = { id: 'br1', issueId: 'i1', name: 'prj-1-fix-login', url: 'https://example.com/br', gitRepoLinkId: 'gl', createdAt: '', createdBy: 'u1' } as never;

  async function openGit() {
    ws.gitRepoLink.set(link);
    return open({ workspaceFlags: { git: true } });
  }

  it('is hidden without a linked repo or with the git module off', async () => {
    const view = await open();
    expect(view.q('.branch-row')).toBeNull();
    expect(view.qa('.section-label').map((l) => l.textContent?.trim())).not.toContain('Branch');
    view.destroy();
  });

  it('shows an existing branch as a link, and removes it', async () => {
    vi.mocked(api.getBranch).mockResolvedValue({ branch });
    vi.mocked(api.deleteBranch).mockResolvedValueOnce({ ok: true });
    const view = await openGit();
    await vi.waitFor(() => expect(view.q('.branch-link')).not.toBeNull());
    expect(view.q('.branch-link')!.textContent).toContain('prj-1-fix-login');
    expect(view.q('.branch-link')!.getAttribute('href')).toBe('https://example.com/br');
    view.q<HTMLButtonElement>('.branch-row .chip-remove')!.click();
    await vi.waitFor(() => expect(api.deleteBranch).toHaveBeenCalledWith('i1'));
    await vi.waitFor(() => expect(view.q('.branch-link')).toBeNull());
    view.destroy();
  });

  it('offers a name made from the key and title, and creates the branch', async () => {
    vi.mocked(api.createBranch).mockResolvedValueOnce({ branch, event: {} } as never);
    const view = await openGit();
    await vi.waitFor(() => expect(api.getBranch).toHaveBeenCalledWith('i1'));
    await view.settle();
    button(view, '+ Create Branch').click();
    await view.settle();
    const input = view.q<HTMLInputElement>('.inline-form input')!;
    expect(input.value).toMatch(/prj-1/i);
    view.q<HTMLFormElement>('.inline-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(api.createBranch).toHaveBeenCalledWith('i1', input.value.trim()));
    await vi.waitFor(() => expect(view.q('.branch-link')).not.toBeNull());
    view.destroy();
  });

  it('shows why creating a branch failed, and keeps the form', async () => {
    vi.mocked(api.createBranch).mockRejectedValueOnce(new Error('Branch already exists'));
    const view = await openGit();
    await vi.waitFor(() => expect(api.getBranch).toHaveBeenCalled());
    await view.settle();
    button(view, '+ Create Branch').click();
    await view.settle();
    view.q<HTMLFormElement>('.inline-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(view.q('.points-warning')?.textContent).toBe('Branch already exists'));
    expect(view.q('.inline-form')).not.toBeNull();
    view.destroy();
  });

  it('says so when the branch could not be loaded', async () => {
    vi.mocked(api.getBranch).mockRejectedValue(new Error('Git is unreachable'));
    const view = await openGit();
    await vi.waitFor(() => expect(view.qa('.points-warning').map((w) => w.textContent)).toContain('Git is unreachable'));
    view.destroy();
  });
});

describe('time tracking', () => {
  async function openAdvanced(issueOver: Partial<Issue> = {}, flags: object = {}) {
    const view = await open({ issue: issueOver, flags });
    button(view, 'Advanced').click();
    await view.settle();
    return view;
  }

  it('is tucked under Advanced, and shows hours logged against the estimate', async () => {
    const view = await open({ issue: { loggedSeconds: 5400, originalEstimateSeconds: 10800 } });
    expect(view.q('.time-track')).toBeNull();
    button(view, 'Advanced').click();
    await view.settle();
    const labels = view.qa('.time-label').map((l) => l.textContent);
    expect(labels).toEqual(['1.5h logged', '3h est.']);
    expect(view.q<HTMLElement>('.time-bar span')!.style.width).toBe('50%');
    view.destroy();
  });

  it('caps the progress bar at full', async () => {
    const view = await openAdvanced({ loggedSeconds: 36000, originalEstimateSeconds: 3600 });
    expect(view.q<HTMLElement>('.time-bar span')!.style.width).toBe('100%');
    view.destroy();
  });

  it('is absent when time tracking is switched off', async () => {
    const view = await openAdvanced({}, { timeTracking: false });
    expect(view.q('.time-track')).toBeNull();
    view.destroy();
  });

  it('logs hours as seconds with a trimmed note, then clears the form', async () => {
    vi.mocked(api.addWorklog).mockResolvedValueOnce({ worklog: { id: 'w1' }, issue: issue({ loggedSeconds: 5400 }), event: {} } as never);
    const view = await openAdvanced();
    const [hours, note] = view.qa<HTMLInputElement>('.inline-form input');
    await set(view, hours, '1.5');
    await set(view, note, '  pairing  ');
    view.q<HTMLFormElement>('.advanced-body .inline-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(api.addWorklog).toHaveBeenCalledWith('i1', 5400, 'pairing'));
    await view.settle();
    expect(hours.value).toBe('');
    expect(note.value).toBe('');
    view.destroy();
  });

  it('ignores empty, zero and negative hours', async () => {
    const view = await openAdvanced();
    const hours = view.q<HTMLInputElement>('.inline-form input')!;
    const form = view.q<HTMLFormElement>('.advanced-body .inline-form')!;
    for (const value of ['', '0', '-2']) {
      await set(view, hours, value);
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    }
    expect(api.addWorklog).not.toHaveBeenCalled();
    view.destroy();
  });
});

describe('comments', () => {
  const comment = (id: string, over: Record<string, unknown> = {}) => ({ id, issueId: 'i1', authorId: 'u1', body: rt(`body ${id}`), createdAt: `2026-01-0${id.slice(-1)}T00:00:00.000Z`, ...over }) as never;

  it('shows the thread oldest first, with replies under their parent', async () => {
    ws.comments.set([comment('c2'), comment('c1'), comment('c3', { parentCommentId: 'c1' }), comment('c9', { issueId: 'other' })]);
    const view = await open();
    expect(view.qa('.comment').length).toBe(3);
    const text = view.target.textContent!;
    expect(text.indexOf('body c1')).toBeLessThan(text.indexOf('body c2'));
    expect(text).not.toContain('body c9');
    view.destroy();
  });

  it('keeps Comment disabled until something is typed, posts it, and clears the box', async () => {
    vi.mocked(api.postComment).mockResolvedValueOnce({ comment: comment('c7'), event: {} } as never);
    const view = await open();
    const submit = button(view, 'Comment');
    expect(submit.disabled).toBe(true);
    const area = view.qa<HTMLTextAreaElement>('.new-comment textarea')[0];
    await set(view, area, '  hello there  ');
    expect(button(view, 'Comment').disabled).toBe(false);
    button(view, 'Comment').click();
    await vi.waitFor(() => expect(api.postComment).toHaveBeenCalledWith('i1', 'hello there', undefined));
    await vi.waitFor(() => expect(area.value).toBe(''));
    view.destroy();
  });

  it('only suggests @mentions for people and the agents attached to this issue', async () => {
    const view = await open({ issue: { agentAssignments: ['ag1'] } });
    const area = view.qa<HTMLTextAreaElement>('.new-comment textarea')[0];
    area.value = 'hey @';
    area.setSelectionRange(5, 5);
    area.dispatchEvent(new Event('input', { bubbles: true }));
    await view.settle();
    const options = view.qa('.mention-option').map((o) => o.textContent?.trim());
    expect(options).toEqual(expect.arrayContaining([expect.stringContaining('Ada Lovelace'), expect.stringContaining('Triage Bot')]));
    expect(options.some((o) => o?.includes('Review Bot'))).toBe(false);
    view.destroy();
  });

  it('starts over with an empty comment box on another issue', async () => {
    seed();
    ws.issuesStore.set([issue(), issue({ id: 'i2', key: 'PRJ-2' })]);
    const view = render(IssueDrawer as never);
    await view.settle();
    const area = view.qa<HTMLTextAreaElement>('.new-comment textarea')[0];
    await set(view, area, 'half written');
    ws.selectedIssueId.set('i2');
    await view.settle();
    expect(view.qa<HTMLTextAreaElement>('.new-comment textarea')[0].value).toBe('');
    view.destroy();
  });
});

describe('activity', () => {
  const ev = (id: string, type: string, actorId: string | null, minutesAgo = 5) => ({
    id, type, occurredAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(), actor: actorId ? { kind: 'user', userId: actorId } : { kind: 'system' },
  });
  const detail = (id: string, payload: object) => ({ event: { id, workspaceId: 'w', sequence: 1, occurredAt: new Date().toISOString(), actor: { kind: 'system' }, subject: { type: 'issue', id: 'i1' }, payload } }) as never;
  const openActivity = async (events: object[]) => {
    vi.mocked(api.fetchIssueEvents).mockResolvedValue({ events } as never);
    const view = await open();
    await vi.waitFor(() => expect(api.fetchIssueEvents).toHaveBeenCalled());
    button(view, 'Activity').click();
    await view.settle();
    return view;
  };

  it('switches between tabs, with Comments first', async () => {
    const view = await open();
    expect(view.q('[role="tab"][aria-selected="true"]')!.textContent?.trim()).toBe('Comments');
    expect(view.q('.new-comment')).not.toBeNull();
    button(view, 'Activity').click();
    await view.settle();
    expect(view.q('.new-comment')).toBeNull();
    expect(view.q('[role="tab"][aria-selected="true"]')!.textContent?.trim()).toBe('Activity');
    view.destroy();
  });

  it('says when nothing has been logged', async () => {
    const view = await openActivity([]);
    expect(view.q('.activity-empty')!.textContent).toBe('Nothing logged yet.');
    view.destroy();
  });

  it('lists events newest first, with who did them and what kind of thing it was', async () => {
    const view = await openActivity([ev('e1', 'issue.created', 'u1', 120), ev('e2', 'issue.priorityChanged', 'u2', 30)]);
    const rows = view.qa('.activity-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('Grace Hopper');
    expect(rows[0].textContent).toContain('changed priority');
    expect(rows[1].textContent).toContain('created this issue');
    view.destroy();
  });

  it('names non-person actors', async () => {
    // The API returns oldest first; the list shows newest first.
    const view = await openActivity([ev('e3', 'issue.created', 'gone', 600), { ...ev('e2', 'issue.created', null, 300), actor: { kind: 'automation', ruleId: 'r' } }, ev('e1', 'issue.created', null)]);
    const actors = view.qa('.activity-actor').map((a) => a.textContent);
    expect(actors).toEqual(['The system', 'An automation rule', 'Someone']);
    view.destroy();
  });

  it('expands a single event to fetch and show what actually changed, once', async () => {
    vi.mocked(api.fetchEventDetail).mockResolvedValue(detail('e1', { type: 'issue.statusChanged', issueId: 'i1', fromStatusId: 'st_todo', toStatusId: 'st_prog' }));
    const view = await openActivity([ev('e1', 'issue.statusChanged', 'u1')]);
    const row = view.q<HTMLButtonElement>('.activity-row')!;
    expect(row.getAttribute('aria-expanded')).toBe('false');
    row.click();
    await vi.waitFor(() => expect(view.q('.activity-detail')?.textContent).toContain('In Progress'));
    expect(row.getAttribute('aria-expanded')).toBe('true');
    row.click(); // collapse
    await view.settle();
    expect(view.q('.activity-detail')).toBeNull();
    row.click(); // expand again: cached, no second request
    await view.settle();
    expect(api.fetchEventDetail).toHaveBeenCalledTimes(1);
    view.destroy();
  });

  it('shows a comment\'s text in its expanded detail', async () => {
    vi.mocked(api.fetchEventDetail).mockResolvedValue(detail('e1', { type: 'comment.created', commentId: 'c', issueId: 'i1', authorId: 'u1', body: 'a **bold** remark' }));
    const view = await openActivity([ev('e1', 'comment.created', 'u1')]);
    view.q<HTMLButtonElement>('.activity-row')!.click();
    await vi.waitFor(() => expect(view.q('.activity-detail-body strong')?.textContent).toBe('bold'));
    view.destroy();
  });

  it('says so when an event\'s details cannot be loaded', async () => {
    vi.mocked(api.fetchEventDetail).mockRejectedValue(new Error('gone'));
    const view = await openActivity([ev('e1', 'issue.created', 'u1')]);
    view.q<HTMLButtonElement>('.activity-row')!.click();
    await vi.waitFor(() => expect(view.q('.activity-detail')?.textContent).toContain("Couldn't load details"));
    view.destroy();
  });

  it('collapses one person\'s run of changes into a single row that opens to list them', async () => {
    vi.mocked(api.fetchEventDetail).mockImplementation(async (id) => detail(id, id === 'e1' ? { type: 'issue.dueDateChanged', issueId: 'i1', toDueDate: '2026-02-02' } : { type: 'issue.resolved', issueId: 'i1', statusId: 'st_done' }));
    // Placed mid-hour on a fixed clock time, so the two always land in the same local hour whenever the test runs.
    const at = (minute: number) => { const d = new Date(); d.setHours(12, minute, 0, 0); return d.toISOString(); };
    const view = await openActivity([{ ...ev('e1', 'issue.dueDateChanged', 'u1'), occurredAt: at(10) }, { ...ev('e2', 'issue.resolved', 'u1'), occurredAt: at(20) }]);
    const rows = view.qa('.activity-row');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('made 2 changes');
    rows[0].click();
    await vi.waitFor(() => expect(view.qa('.activity-child').length).toBe(2));
    expect(api.fetchEventDetail).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(view.target.textContent).toContain('2026-02-02'));
    view.destroy();
  });

  it('keeps different people\'s changes as separate rows', async () => {
    const view = await openActivity([ev('e1', 'issue.priorityChanged', 'u1', 8), ev('e2', 'issue.priorityChanged', 'u2', 5)]);
    expect(view.qa('.activity-row')).toHaveLength(2);
    view.destroy();
  });

  it('survives the activity feed failing to load', async () => {
    vi.mocked(api.fetchIssueEvents).mockRejectedValue(new Error('down'));
    const view = await open();
    await view.settle();
    button(view, 'Activity').click();
    await view.settle();
    expect(view.q('.activity-empty')).not.toBeNull();
    view.destroy();
  });
});

describe('moving between tickets with the panel open', () => {
  it('does not carry an unsubmitted time log over to the next ticket', async () => {
    const view = await open({ flags: { timeTracking: true } });
    ws.issuesStore.set([issue(), issue({ id: 'i2', key: 'PRJ-2' })]);
    const box = (placeholder: 'number' | 'note') => view.q<HTMLInputElement>(placeholder === 'number' ? 'input.inline-input.small[type="number"]' : 'input.inline-input[type="text"]:not(.small)');
    view.qa<HTMLButtonElement>('button').find((b) => /advanced/i.test(b.textContent ?? ''))?.click();
    await view.settle();
    await set(view, box('number')!, '3');
    await set(view, box('note')!, 'half done');
    ws.selectedIssueId.set('i2');
    await view.settle();
    expect(box('number')!.value).toBe('');
    expect(box('note')!.value).toBe('');
    view.destroy();
  });

  it('sends label picks one at a time, each save keeping the ones before', async () => {
    const answers: (() => void)[] = [];
    vi.mocked(api.updateIssue).mockReset().mockImplementation((id, changes) => new Promise((resolve) => answers.push(() => resolve({ issue: issue({ ...changes, id }) } as never))));
    ws.labels.set([{ id: 'l1', name: 'bug' }, { id: 'l2', name: 'ux' }] as never);
    const view = await open({ flags: { labels: true } });
    view.q<HTMLButtonElement>('.label-control .add')!.click();
    await view.settle();
    const boxes = () => view.qa<HTMLInputElement>('.label-control .option input');
    boxes()[0].click();
    await view.settle();
    boxes()[1].click();
    await view.settle();
    expect(boxes().map((b) => b.checked)).toEqual([true, true]);
    expect(vi.mocked(api.updateIssue).mock.calls).toEqual([['i1', { labelIds: ['l1'] }]]);
    answers[0]();
    await vi.waitFor(() => expect(vi.mocked(api.updateIssue).mock.calls[1]).toEqual(['i1', { labelIds: ['l1', 'l2'] }]));
    answers[1]();
    await view.settle();
    view.destroy();
  });
});

describe('refused and read-only edits', () => {
  it('puts the saved title and due date back when saving them is refused', async () => {
    const swallow = (e: PromiseRejectionEvent | Error) => void e;
    process.on('unhandledRejection', swallow); // the refusal is left for the app-wide handler, which tests don't install
    vi.mocked(api.updateIssue).mockReset().mockRejectedValue(new Error('refused'));
    const view = await open({ issue: { dueDate: '2026-12-07' } });
    const title = view.q<HTMLTextAreaElement>('.title-input')!;
    const was = title.value;
    title.value = 'Something else';
    title.dispatchEvent(new FocusEvent('blur'));
    await vi.waitFor(() => expect(title.value).toBe(was));
    const due = view.q<HTMLInputElement>('input[type="date"]')!;
    due.value = '2027-03-03';
    due.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(due.value).toBe('2026-12-07'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.off('unhandledRejection', swallow);
    view.destroy();
  });

  it('leaves a link in the description to be a link: it opens a new tab and not the editor', async () => {
    const view = await open({ issue: { description: rt('See [the page](https://example.com/a)') } });
    const link = view.q<HTMLAnchorElement>('.desc-view a')!;
    expect([link.target, link.rel]).toEqual(['_blank', 'noopener noreferrer']);
    expect(link.closest('button')).toBeNull();
    link.addEventListener('click', (e) => e.preventDefault());
    link.click();
    await view.settle();
    expect(descEditor(view)).toBeNull();
    view.destroy();
  });

  it('names the title and due date boxes', async () => {
    const view = await open();
    expect(view.q('.title-input')!.getAttribute('aria-label')).toBe('Title');
    expect(view.q('input[type="date"]')!.getAttribute('aria-label')).toBe('Due Date');
    view.destroy();
  });
});

