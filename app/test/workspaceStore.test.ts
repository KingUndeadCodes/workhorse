import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Issue } from '$domain';

vi.mock('../src/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/api')>();
  const fns = [
    'fetchBootstrap', 'getGitRepoLink', 'createProject', 'updateProject', 'createIssue', 'updateIssue', 'assignAgentToIssue', 'unassignAgentFromIssue',
    'setIssueField', 'postComment', 'updateComment', 'addWorklog', 'addAttachment', 'removeAttachment', 'createSprint', 'startSprint', 'completeSprint',
    'updateWorkspaceFeatures', 'updateWorkspaceMemberRole', 'removeWorkspaceMember', 'listWorkspaceInvites', 'createWorkspaceInvite', 'revokeWorkspaceInvite',
  ];
  return { ...actual, ...Object.fromEntries(fns.map((f) => [f, vi.fn()])) };
});

import * as api from '../src/lib/api';
import { authToken, currentUser } from '../src/lib/stores/auth';
import * as ws from '../src/lib/stores/workspace';

const issue = (id: string, extra: Partial<Issue> = {}) => ({ id, key: `K-${id}`, statusId: 'st_todo', title: id, projectId: 'p1', priority: 'medium', assigneeIds: [], labelIds: [], loggedSeconds: 0, fieldValues: [], ...extra }) as Issue;

function bootstrap(over: Record<string, unknown> = {}) {
  return {
    workspace: { id: 'w', name: 'W', featureFlags: { agents: true, automations: true, webhooks: true, insights: true, git: false } },
    users: [{ id: 'u1', displayName: 'Me', kind: 'human' }],
    workspaceMembers: [{ userId: 'u1', role: 'admin' }],
    agents: [], agentRuns: [],
    statusCategories: [{ id: 'cat_todo', type: 'todo' }, { id: 'cat_done', type: 'done' }],
    workflow: { id: 'wf', statuses: [{ id: 'st_todo', categoryId: 'cat_todo' }, { id: 'st_done', categoryId: 'cat_done' }], transitions: [] },
    projects: [{ id: 'p1', name: 'One', featureFlags: { labels: true } }, { id: 'p2', name: 'Two' }],
    currentProjectId: 'p1', issueTypes: [], labels: [], fieldDefinitions: [], automationRules: [], webhookSubscriptions: [],
    sprints: [], board: null, savedViews: [], issues: [issue('a')], issueLinks: [], comments: [], worklogs: [], attachments: [],
    ...over,
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  ws.loaded.set(false);
  ws.loadError.set(null);
  ws.workspace.set(null);
  ws.projects.set([]);
  ws.currentProjectId.set(null);
  ws.selectedIssueId.set(null);
  ws.issuesStore.set([]);
  ws.sprints.set([]);
  ws.workspaceMembers.set([]);
  ws.workspaceInvites.set([]);
  currentUser.set(null);
  vi.mocked(api.getGitRepoLink).mockResolvedValue(null);
});

describe('loading the workspace', () => {
  it('fills every store from the bootstrap and marks the app loaded', async () => {
    vi.mocked(api.fetchBootstrap).mockResolvedValueOnce(bootstrap());
    await ws.initWorkspace();
    expect(get(ws.loaded)).toBe(true);
    expect(get(ws.users).map((u) => u.id)).toEqual(['u1']);
    expect(get(ws.projects)).toHaveLength(2);
    expect(get(ws.currentProjectId)).toBe('p1');
    expect(get(ws.issuesStore).map((i) => i.id)).toEqual(['a']);
    expect(get(ws.currentProject)?.name).toBe('One');
    expect(localStorage.getItem('workhorse-current-project')).toBe('p1');
  });

  it('asks for the project it remembers, including one saved under the old key', async () => {
    localStorage.setItem('anvil.currentProjectId', 'p2');
    vi.mocked(api.fetchBootstrap).mockResolvedValueOnce(bootstrap());
    await ws.initWorkspace();
    expect(api.fetchBootstrap).toHaveBeenCalledWith('p2');
  });

  it('refreshes the signed-in user from the freshly loaded list', async () => {
    authToken.set('tok'); // the user snapshot is only refreshed for a signed-in session
    currentUser.set({ id: 'u1', displayName: 'Old name' } as never);
    vi.mocked(api.fetchBootstrap).mockResolvedValueOnce(bootstrap({ users: [{ id: 'u1', displayName: 'New name', kind: 'human' }] }));
    await ws.initWorkspace();
    expect(get(currentUser)?.displayName).toBe('New name');
    authToken.set(null);
  });

  it('reports a load failure instead of throwing', async () => {
    vi.mocked(api.fetchBootstrap).mockRejectedValueOnce(new Error('API down'));
    await ws.initWorkspace();
    expect(get(ws.loadError)).toBe('API down');
    expect(get(ws.loaded)).toBe(false);
  });

  it('only closes the open issue when the reload landed on a different project', async () => {
    ws.currentProjectId.set('p1');
    ws.selectedIssueId.set('a');
    vi.mocked(api.fetchBootstrap).mockResolvedValueOnce(bootstrap());
    await ws.initWorkspace();
    expect(get(ws.selectedIssueId)).toBe('a');

    vi.mocked(api.fetchBootstrap).mockResolvedValueOnce(bootstrap({ currentProjectId: 'p2' }));
    await ws.initWorkspace();
    expect(get(ws.selectedIssueId)).toBeNull();
  });

  it('loads the git repo link only when the git module is on', async () => {
    vi.mocked(api.fetchBootstrap).mockResolvedValueOnce(bootstrap());
    await ws.initWorkspace();
    expect(api.getGitRepoLink).not.toHaveBeenCalled();

    const link = { id: 'gl' } as never;
    vi.mocked(api.getGitRepoLink).mockResolvedValueOnce(link);
    vi.mocked(api.fetchBootstrap).mockResolvedValueOnce(bootstrap({ workspace: { id: 'w', featureFlags: { git: true } } }));
    await ws.initWorkspace();
    expect(get(ws.gitRepoLink)).toBe(link);
  });

  it('lets only the most recent of two overlapping loads apply its data', async () => {
    let releaseFirst!: (v: unknown) => void;
    vi.mocked(api.fetchBootstrap)
      .mockImplementationOnce(() => new Promise((r) => (releaseFirst = r)) as never)
      .mockResolvedValueOnce(bootstrap({ issues: [issue('fresh')] }));
    const first = ws.initWorkspace();
    await ws.initWorkspace();
    releaseFirst(bootstrap({ issues: [issue('stale')] }));
    await first;
    expect(get(ws.issuesStore).map((i) => i.id)).toEqual(['fresh']);
  });
});

describe('projects', () => {
  it('switches projects: loads that project\'s slice, remembers it and closes the open issue', async () => {
    ws.selectedIssueId.set('a');
    vi.mocked(api.fetchBootstrap).mockResolvedValueOnce(bootstrap({ issues: [issue('b')] }));
    await ws.switchProject('p2');
    expect(api.fetchBootstrap).toHaveBeenCalledWith('p2');
    expect(get(ws.currentProjectId)).toBe('p2');
    expect(localStorage.getItem('workhorse-current-project')).toBe('p2');
    expect(get(ws.issuesStore).map((i) => i.id)).toEqual(['b']);
    expect(get(ws.selectedIssueId)).toBeNull();
  });

  it('ignores a switch that a newer one overtook', async () => {
    let releaseFirst!: (v: unknown) => void;
    vi.mocked(api.fetchBootstrap)
      .mockImplementationOnce(() => new Promise((r) => (releaseFirst = r)) as never)
      .mockResolvedValueOnce(bootstrap({ issues: [issue('second')] }));
    const first = ws.switchProject('p1');
    await ws.switchProject('p2');
    releaseFirst(bootstrap({ issues: [issue('first')] }));
    await first;
    expect(get(ws.currentProjectId)).toBe('p2');
    expect(get(ws.issuesStore).map((i) => i.id)).toEqual(['second']);
  });

  it('creates a project, lists it and switches to it', async () => {
    ws.projects.set([{ id: 'p1' } as never]);
    vi.mocked(api.createProject).mockResolvedValueOnce({ project: { id: 'p3', name: 'Three' }, board: {} } as never);
    vi.mocked(api.fetchBootstrap).mockResolvedValueOnce(bootstrap({ currentProjectId: 'p3' }));
    await ws.createNewProject('Three', 'THR');
    expect(api.createProject).toHaveBeenCalledWith({ name: 'Three', key: 'THR', leadId: undefined });
    expect(get(ws.currentProjectId)).toBe('p3');
  });

  it('updates the current project, and flips one feature flag while keeping the others', async () => {
    ws.projects.set([{ id: 'p1', name: 'One', featureFlags: { labels: true, sprints: true } } as never]);
    ws.currentProjectId.set('p1');
    vi.mocked(api.updateProject).mockImplementationOnce(async (_id, changes) => ({ id: 'p1', name: 'One', ...changes }) as never);
    await ws.setFeatureFlag('sprints', false);
    expect(api.updateProject).toHaveBeenCalledWith('p1', { featureFlags: expect.objectContaining({ labels: true, sprints: false }) });
    expect(get(ws.featureFlags).sprints).toBe(false);
  });

  it('does nothing without a current project', async () => {
    await ws.updateCurrentProject({ name: 'x' });
    expect(api.updateProject).not.toHaveBeenCalled();
  });
});

describe('issues', () => {
  it('creates an issue in the active project unless told otherwise', async () => {
    ws.currentProjectId.set('p1');
    vi.mocked(api.createIssue).mockResolvedValueOnce({ issue: issue('n'), event: {} } as never);
    const created = await ws.createIssue({ title: 'T', issueTypeId: 't' });
    expect(api.createIssue).toHaveBeenCalledWith({ projectId: 'p1', title: 'T', issueTypeId: 't' });
    expect(created.id).toBe('n');
    expect(get(ws.issuesStore).map((i) => i.id)).toEqual(['n']);
  });

  it('does not list a new issue twice when the live event already added it before the response arrived', async () => {
    ws.currentProjectId.set('p1');
    ws.issuesStore.set([issue('n')]); // what the `issue.created` event did
    vi.mocked(api.createIssue).mockResolvedValueOnce({ issue: issue('n'), event: {} } as never);
    await ws.createIssue({ title: 'T', issueTypeId: 't' });
    expect(get(ws.issuesStore).map((i) => i.id)).toEqual(['n']);
  });

  it('replaces an issue with the server\'s version after an edit, an agent change or a field change', async () => {
    ws.issuesStore.set([issue('a'), issue('b')]);
    vi.mocked(api.updateIssue).mockResolvedValueOnce({ issue: issue('a', { title: 'Renamed' }) } as never);
    await ws.updateIssue('a', { title: 'Renamed' });
    vi.mocked(api.assignAgentToIssue).mockResolvedValueOnce({ issue: issue('a', { agentAssignments: ['ag'] }) } as never);
    await ws.assignAgent('a', 'ag');
    expect(get(ws.issuesStore)[0]).toMatchObject({ agentAssignments: ['ag'] });
    vi.mocked(api.unassignAgentFromIssue).mockResolvedValueOnce({ issue: issue('a', { agentAssignments: [] }) } as never);
    await ws.unassignAgent('a', 'ag');
    expect(get(ws.issuesStore)[0].agentAssignments).toEqual([]);
    vi.mocked(api.setIssueField).mockResolvedValueOnce({ issue: issue('a', { fieldValues: [{ fieldId: 'f', value: 1 }] }) } as never);
    await ws.setIssueField('a', 'f', 1);
    expect(get(ws.issuesStore)[0].fieldValues).toEqual([{ fieldId: 'f', value: 1 }]);
    expect(get(ws.issuesStore)[1].id).toBe('b');
  });

  it('adds a comment once, even if the live update already delivered it', async () => {
    ws.comments.set([{ id: 'c1' } as never]);
    vi.mocked(api.postComment).mockResolvedValueOnce({ comment: { id: 'c1' } } as never);
    await ws.addComment('a', 'hi');
    expect(get(ws.comments)).toHaveLength(1);
    vi.mocked(api.postComment).mockResolvedValueOnce({ comment: { id: 'c2' } } as never);
    await ws.addComment('a', 'again', 'c1');
    expect(api.postComment).toHaveBeenLastCalledWith('a', 'again', 'c1');
    expect(get(ws.comments).map((c) => c.id)).toEqual(['c1', 'c2']);
  });

  it('edits a comment in place', async () => {
    ws.comments.set([{ id: 'c1', body: 'old' } as never, { id: 'c2' } as never]);
    vi.mocked(api.updateComment).mockResolvedValueOnce({ comment: { id: 'c1', body: 'new' } } as never);
    await ws.editComment('a', 'c1', 'new');
    expect(get(ws.comments)[0]).toEqual({ id: 'c1', body: 'new' });
  });

  it('logs work onto the issue and the worklog list', async () => {
    ws.issuesStore.set([issue('a')]);
    vi.mocked(api.addWorklog).mockResolvedValueOnce({ worklog: { id: 'w1' }, issue: issue('a', { loggedSeconds: 60 }) } as never);
    await ws.logWork('a', 60, 'note');
    expect(api.addWorklog).toHaveBeenCalledWith('a', 60, 'note');
    expect(get(ws.worklogs).map((w) => w.id)).toEqual(['w1']);
    expect(get(ws.issuesStore)[0].loggedSeconds).toBe(60);
  });

  it('adds and removes attachments', async () => {
    vi.mocked(api.addAttachment).mockResolvedValueOnce({ attachment: { id: 'at1' } } as never);
    await ws.addAttachment('a', 'f', '/f');
    expect(get(ws.attachments).map((x) => x.id)).toEqual(['at1']);
    vi.mocked(api.removeAttachment).mockResolvedValueOnce({ ok: true } as never);
    await ws.removeAttachment('at1');
    expect(get(ws.attachments)).toEqual([]);
  });
});

describe('sprints', () => {
  it('creates a sprint for the active project only', async () => {
    await ws.createSprint('S');
    expect(api.createSprint).not.toHaveBeenCalled();
    ws.currentProjectId.set('p1');
    vi.mocked(api.createSprint).mockResolvedValueOnce({ id: 's1', state: 'future' } as never);
    await ws.createSprint('S', 'goal', '2026-01-01', '2026-01-14');
    expect(api.createSprint).toHaveBeenCalledWith('p1', 'S', 'goal', '2026-01-01', '2026-01-14');
    expect(get(ws.sprints).map((s) => s.id)).toEqual(['s1']);
  });

  it('applies the server\'s sprint after starting and completing', async () => {
    ws.sprints.set([{ id: 's1', state: 'future' } as never]);
    vi.mocked(api.startSprint).mockResolvedValueOnce({ sprint: { id: 's1', state: 'active' } } as never);
    await ws.startSprint('s1');
    expect(get(ws.sprints)[0].state).toBe('active');
    vi.mocked(api.completeSprint).mockResolvedValueOnce({ sprint: { id: 's1', state: 'closed' } } as never);
    await ws.completeSprint('s1');
    expect(get(ws.sprints)[0].state).toBe('closed');
  });
});

describe('members and invites', () => {
  it('knows whether the signed-in user is an admin', () => {
    currentUser.set({ id: 'u1' } as never);
    ws.workspaceMembers.set([{ userId: 'u1', role: 'member' } as never]);
    expect(get(ws.isWorkspaceAdmin)).toBe(false);
    ws.workspaceMembers.set([{ userId: 'u1', role: 'owner' } as never]);
    expect(get(ws.isWorkspaceAdmin)).toBe(true);
    ws.workspaceMembers.set([{ userId: 'u1', role: 'admin' } as never]);
    expect(get(ws.isWorkspaceAdmin)).toBe(true);
    ws.workspaceMembers.set([]);
    expect(get(ws.isWorkspaceAdmin)).toBe(false);
  });

  it('shows every module as on until the workspace has loaded', () => {
    expect(get(ws.workspaceFeatures).agents).toBe(true);
    ws.workspace.set({ featureFlags: { agents: false } } as never);
    expect(get(ws.workspaceFeatures).agents).toBe(false);
  });

  it('switches a workspace module and applies the returned workspace', async () => {
    vi.mocked(api.updateWorkspaceFeatures).mockResolvedValueOnce({ id: 'w', featureFlags: { agents: false } } as never);
    await ws.setWorkspaceFeature('agents', false);
    expect(api.updateWorkspaceFeatures).toHaveBeenCalledWith({ agents: false });
    expect(get(ws.workspaceFeatures).agents).toBe(false);
  });

  it('changes and removes members', async () => {
    ws.workspaceMembers.set([{ userId: 'u1', role: 'member' } as never, { userId: 'u2', role: 'member' } as never]);
    vi.mocked(api.updateWorkspaceMemberRole).mockResolvedValueOnce({ userId: 'u1', role: 'admin' } as never);
    await ws.updateWorkspaceMemberRole('u1', 'admin');
    expect(get(ws.workspaceMembers)[0].role).toBe('admin');
    vi.mocked(api.removeWorkspaceMember).mockResolvedValueOnce({ ok: true } as never);
    await ws.removeWorkspaceMember('u2');
    expect(get(ws.workspaceMembers).map((m) => m.userId)).toEqual(['u1']);
  });

  it('loads, adds and revokes invites', async () => {
    vi.mocked(api.listWorkspaceInvites).mockResolvedValueOnce([{ id: 'i1' }] as never);
    await ws.fetchWorkspaceInvites();
    vi.mocked(api.createWorkspaceInvite).mockResolvedValueOnce({ id: 'i2' } as never);
    await ws.createWorkspaceInvite('a@b.co', 'member');
    expect(get(ws.workspaceInvites).map((i) => i.id)).toEqual(['i1', 'i2']);
    vi.mocked(api.revokeWorkspaceInvite).mockResolvedValueOnce({ ok: true } as never);
    await ws.revokeWorkspaceInvite('i1');
    expect(get(ws.workspaceInvites).map((i) => i.id)).toEqual(['i2']);
  });
});

describe('derived views of the workflow', () => {
  it('knows which statuses count as done', async () => {
    vi.mocked(api.fetchBootstrap).mockResolvedValueOnce(bootstrap());
    await ws.initWorkspace();
    expect([...get(ws.doneStatusIds)]).toEqual(['st_done']);
  });

  it('lists the unfinished issues blocking each issue, and drops a blocker once it is done', async () => {
    vi.mocked(api.fetchBootstrap).mockResolvedValueOnce(bootstrap());
    await ws.initWorkspace();
    ws.issuesStore.set([issue('a'), issue('b')]);
    ws.issueLinks.set([{ id: 'l', type: 'blocks', sourceIssueId: 'b', targetIssueId: 'a' } as never]);
    expect(get(ws.openBlockers).get('a')).toEqual(['K-b']);
    ws.issuesStore.set([issue('a'), issue('b', { statusId: 'st_done' })]);
    expect(get(ws.openBlockers).get('a')).toBeUndefined();
  });
});
