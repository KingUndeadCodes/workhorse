import { readable } from 'svelte/store';
import { DEFAULT_FEATURE_FLAGS, DEFAULT_WORKSPACE_FEATURE_FLAGS } from '$domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Issue } from '$domain';

vi.mock('../src/lib/stores/viewport', () => ({ MOBILE_BREAKPOINT: 768, isMobile: readable(true) }));
vi.mock('../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/api')>()),
  updateIssue: vi.fn(),
  assignAgentToIssue: vi.fn(),
  fetchIssueEvents: vi.fn(async () => ({ events: [] })),
  getBranch: vi.fn(async () => ({ branch: null })),
}));

import * as api from '../src/lib/api';
import IssueDrawer from '../src/lib/components/IssueDrawer.svelte';
import { get } from 'svelte/store';
import * as ws from '../src/lib/stores/workspace';
import { render } from './componentHelpers';

const issue = (extra: Partial<Issue> = {}) =>
  ({ id: 'i1', key: 'PRJ-1', projectId: 'p1', issueTypeId: 't', statusId: 'st_todo', title: 'Fix', priority: 'medium', reporterId: 'u1', assigneeIds: [], labelIds: [], loggedSeconds: 0, fieldValues: [], createdAt: '', updatedAt: '', ...extra }) as Issue;
const person = (id: string, name: string, kind = 'human') => ({ id, kind, displayName: name, email: `${id}@x`, createdAt: '' }) as never;

beforeEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
  ws.statusCategories.set([{ id: 'c', type: 'todo' }] as never);
  ws.workflow.set({ id: 'wf', statuses: [{ id: 'st_todo', name: 'To Do', categoryId: 'c' }], transitions: [] } as never);
  ws.issueTypes.set([{ id: 't', name: 'Story' }] as never);
  ws.users.set([person('u1', 'Ada Lovelace'), person('u2', 'Grace Hopper'), person('ag1', 'Triage Bot', 'agent')]);
  ws.projects.set([{ id: 'p1', featureFlags: DEFAULT_FEATURE_FLAGS } as never]);
  ws.currentProjectId.set('p1');
  ws.workspace.set({ id: 'w', featureFlags: { ...DEFAULT_WORKSPACE_FEATURE_FLAGS, agents: true, git: false } } as never);
  ws.comments.set([]);
  ws.sprints.set([]);
  ws.fieldDefinitions.set([]);
  ws.agents.set([]);
  ws.issueLinks.set([]);
  ws.issuesStore.set([issue()]);
  ws.selectedIssueId.set('i1');
  vi.mocked(api.updateIssue).mockImplementation(async (id, changes) => ({ issue: { ...get(ws.issuesStore).find((i) => i.id === id)!, ...changes } }) as never);
});

describe('IssueDrawer on a phone', () => {
  it('shows an empty-labels sheet with a way to create one, when no labels exist', async () => {
    ws.labels.set([]);
    const view = render(IssueDrawer as never);
    await view.settle();
    view.q<HTMLButtonElement>('.label-control .add')!.click();
    await view.settle();
    const sheet = document.body.querySelector('[role="dialog"]')!;
    expect(sheet.querySelector('.empty p')?.textContent).toBe('No labels yet');
    sheet.querySelector<HTMLButtonElement>('.manage')!.click();
    expect(get(ws.currentView)).toBe('settings');
    expect(get(ws.settingsJumpTab)).toBe('Labels');
    view.destroy();
  });

  it('picks assignees from a bottom sheet instead of a popover', async () => {
    const view = render(IssueDrawer as never);
    await view.settle();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    view.q<HTMLButtonElement>('.assignee-field .assignee-add')!.click();
    await view.settle();
    const sheet = document.body.querySelector('[role="dialog"]')!;
    expect(sheet.getAttribute('aria-label')).toBe('Assignees');
    expect(view.q('.assignee-popover')).toBeNull();
    const options = [...sheet.querySelectorAll<HTMLLabelElement>('.sheet-picker-option')];
    expect(options.map((o) => o.textContent?.trim())).toEqual(['Ada Lovelace', 'Grace Hopper']);
    options[1].querySelector('input')!.click();
    await vi.waitFor(() => expect(api.updateIssue).toHaveBeenCalledWith('i1', { assigneeIds: ['u2'] }));
    view.destroy();
  });

  it('attaches agents from a bottom sheet', async () => {
    vi.mocked(api.assignAgentToIssue).mockResolvedValueOnce({ issue: issue({ agentAssignments: ['ag1'] }), event: {} } as never);
    const view = render(IssueDrawer as never);
    await view.settle();
    view.q<HTMLButtonElement>('.agents-section .assignee-add')!.click();
    await view.settle();
    const sheet = document.body.querySelector('[role="dialog"]')!;
    expect(sheet.getAttribute('aria-label')).toBe('AI Agents');
    sheet.querySelector<HTMLInputElement>('.sheet-picker-option input')!.click();
    await vi.waitFor(() => expect(api.assignAgentToIssue).toHaveBeenCalledWith('i1', 'ag1'));
    view.destroy();
  });

  it('says there is nothing left to attach in the sheet when every agent is attached', async () => {
    ws.issuesStore.set([issue({ agentAssignments: ['ag1'] })]);
    const view = render(IssueDrawer as never);
    await view.settle();
    view.q<HTMLButtonElement>('.agents-section .assignee-add')!.click();
    await view.settle();
    expect(document.body.querySelector('[role="dialog"] .agents-empty')!.textContent).toContain('No more agents');
    view.destroy();
  });

  it('uses the phone\'s own pickers for the fields', async () => {
    const view = render(IssueDrawer as never);
    await view.settle();
    expect(view.q('.field-grid select.native')).not.toBeNull();
    expect(view.q('.field-grid .trigger')).toBeNull();
    view.destroy();
  });
});
