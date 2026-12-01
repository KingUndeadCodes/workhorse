import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../src/lib/api';
import { authToken, currentUser } from '../src/lib/stores/auth';

/**
 * One row per endpoint wrapper in api.ts: the call, and the exact request it should send. These are the client half of the
 * client/server contract: if a path, method or body shape changes on either side, the matching row here is what notices.
 */
type Row = [name: string, call: () => Promise<unknown>, method: string, url: string, body?: unknown];

const rows: Row[] = [
  // Reads
  ['fetchBootstrap (default project)', () => api.fetchBootstrap(), 'GET', '/api/bootstrap'],
  ['fetchBootstrap (one project, encoded)', () => api.fetchBootstrap('p 1/x'), 'GET', '/api/bootstrap?projectId=p%201%2Fx'],
  ['fetchIssueEvents', () => api.fetchIssueEvents('i1'), 'GET', '/api/issues/i1/events'],
  ['fetchEventDetail', () => api.fetchEventDetail('e1'), 'GET', '/api/events/e1'],
  ['fetchEventsSince', () => api.fetchEventsSince(42), 'GET', '/api/events?since=42'],
  ['fetchStats', () => api.fetchStats(), 'GET', '/api/stats'],
  ['fetchAssignedToMe', () => api.fetchAssignedToMe(), 'GET', '/api/issues/assigned-to-me'],
  ['fetchWsTicket', () => api.fetchWsTicket(), 'POST', '/api/ws-ticket', {}],
  // Issues
  ['createIssue', () => api.createIssue({ title: 'T', issueTypeId: 't', projectId: 'p1' }), 'POST', '/api/issues', { title: 'T', issueTypeId: 't', projectId: 'p1' }],
  ['updateIssue', () => api.updateIssue('i1', { title: 'New' }), 'PATCH', '/api/issues/i1', { title: 'New' }],
  ['patchIssueStatus', () => api.patchIssueStatus('i1', 'st2'), 'PATCH', '/api/issues/i1', { statusId: 'st2' }],
  ['setIssueField', () => api.setIssueField('i1', 'f1', 'high'), 'PATCH', '/api/issues/i1/fields/f1', { value: 'high' }],
  ['deleteIssue', () => api.deleteIssue('i1'), 'DELETE', '/api/issues/i1'],
  ['postComment (top level; absent parent sent as null)', () => api.postComment('i1', 'hi'), 'POST', '/api/issues/i1/comments', { body: 'hi', parentCommentId: null }],
  ['postComment (reply)', () => api.postComment('i1', 'hi', 'c1'), 'POST', '/api/issues/i1/comments', { body: 'hi', parentCommentId: 'c1' }],
  ['updateComment', () => api.updateComment('i1', 'c1', 'edited'), 'PATCH', '/api/issues/i1/comments/c1', { body: 'edited' }],
  ['deleteComment', () => api.deleteComment('i1', 'c1'), 'DELETE', '/api/issues/i1/comments/c1'],
  ['addIssueLink', () => api.addIssueLink('i1', 'blocks', 'i2'), 'POST', '/api/issues/i1/links', { type: 'blocks', targetIssueId: 'i2' }],
  ['removeIssueLink', () => api.removeIssueLink('i1', 'l1'), 'DELETE', '/api/issues/i1/links/l1'],
  ['assignAgentToIssue', () => api.assignAgentToIssue('i1', 'a1'), 'POST', '/api/issues/i1/agents', { agentUserId: 'a1' }],
  ['unassignAgentFromIssue', () => api.unassignAgentFromIssue('i1', 'a1'), 'DELETE', '/api/issues/i1/agents/a1'],
  ['addWorklog', () => api.addWorklog('i1', 600, 'note'), 'POST', '/api/issues/i1/worklogs', { timeSpentSeconds: 600, note: 'note' }],
  ['addAttachment', () => api.addAttachment('i1', 'f.png', '/f.png'), 'POST', '/api/issues/i1/attachments', { fileName: 'f.png', url: '/f.png' }],
  ['removeAttachment', () => api.removeAttachment('at1'), 'DELETE', '/api/attachments/at1'],
  ['getBranch', () => api.getBranch('i1'), 'GET', '/api/issues/i1/branch'],
  ['createBranch', () => api.createBranch('i1', 'feature/x'), 'POST', '/api/issues/i1/branch', { name: 'feature/x' }],
  ['deleteBranch', () => api.deleteBranch('i1'), 'DELETE', '/api/issues/i1/branch'],
  // Catalog
  ['createLabel', () => api.createLabel('bug', '#f00'), 'POST', '/api/labels', { name: 'bug', color: '#f00' }],
  ['updateLabel', () => api.updateLabel('l1', { color: '#00ff00' }), 'PATCH', '/api/labels/l1', { color: '#00ff00' }],
  ['deleteLabel', () => api.deleteLabel('l1'), 'DELETE', '/api/labels/l1'],
  ['createField', () => api.createField({ key: 'sev', name: 'Severity', type: 'select', scope: {}, isRequired: false } as never), 'POST', '/api/fields', { key: 'sev', name: 'Severity', type: 'select', scope: {}, isRequired: false }],
  ['deleteField', () => api.deleteField('f1'), 'DELETE', '/api/fields/f1'],
  // Planning
  ['createSprint', () => api.createSprint('p1', 'S1', 'goal', '2026-01-01', '2026-01-14'), 'POST', '/api/sprints', { projectId: 'p1', name: 'S1', goal: 'goal', startDate: '2026-01-01', endDate: '2026-01-14' }],
  ['startSprint', () => api.startSprint('s1'), 'POST', '/api/sprints/s1/start', {}],
  ['createSavedView', () => api.createSavedView('Mine', true, { all: [] }), 'POST', '/api/views', { name: 'Mine', isShared: true, query: { all: [] } }],
  ['deleteSavedView', () => api.deleteSavedView('v1'), 'DELETE', '/api/views/v1'],
  ['completeSprint', () => api.completeSprint('s1'), 'POST', '/api/sprints/s1/complete', {}],
  // Workflow
  ['createStatusCategory', () => api.createStatusCategory('Review', 'inProgress', '#abc'), 'POST', '/api/status-categories', { name: 'Review', type: 'inProgress', color: '#abc' }],
  ['deleteStatusCategory', () => api.deleteStatusCategory('c1'), 'DELETE', '/api/status-categories/c1'],
  ['createWorkflowStatus', () => api.createWorkflowStatus('Doing', 'c1', '#123'), 'POST', '/api/workflow/statuses', { name: 'Doing', categoryId: 'c1', color: '#123' }],
  ['updateWorkflowStatus', () => api.updateWorkflowStatus('s1', { name: 'Working' }), 'PATCH', '/api/workflow/statuses/s1', { name: 'Working' }],
  ['deleteWorkflowStatus', () => api.deleteWorkflowStatus('s1'), 'DELETE', '/api/workflow/statuses/s1'],
  ['createWorkflowTransition', () => api.createWorkflowTransition('Start', '*', 's2'), 'POST', '/api/workflow/transitions', { name: 'Start', fromStatusId: '*', toStatusId: 's2' }],
  ['deleteWorkflowTransition', () => api.deleteWorkflowTransition('t1'), 'DELETE', '/api/workflow/transitions/t1'],
  // Automations
  ['createAutomationRule', () => api.createAutomationRule({ name: 'R', projectId: null, enabled: true, eventFilter: ['issue.created'], conditions: [], actions: [] }), 'POST', '/api/automations', { name: 'R', projectId: null, enabled: true, eventFilter: ['issue.created'], conditions: [], actions: [] }],
  ['updateAutomationRule', () => api.updateAutomationRule('r1', { enabled: false }), 'PATCH', '/api/automations/r1', { enabled: false }],
  ['deleteAutomationRule', () => api.deleteAutomationRule('r1'), 'DELETE', '/api/automations/r1'],
  // Agents
  ['createAgent', () => api.createAgent({ name: 'Bot', eventFilter: '*', allowedActionTypes: ['addComment'], approvalPolicy: { mode: 'autoApplyAll' }, budget: {} }), 'POST', '/api/agents', { name: 'Bot', eventFilter: '*', allowedActionTypes: ['addComment'], approvalPolicy: { mode: 'autoApplyAll' }, budget: {} }],
  ['updateAgent', () => api.updateAgent('a1', { enabled: false }), 'PATCH', '/api/agents/a1', { enabled: false }],
  ['triggerAgent (no issue; absent id sent as null)', () => api.triggerAgent('a1'), 'POST', '/api/agents/a1/trigger', { issueId: null }],
  ['triggerAgent (on an issue)', () => api.triggerAgent('a1', 'i1'), 'POST', '/api/agents/a1/trigger', { issueId: 'i1' }],
  ['approveAgentRun', () => api.approveAgentRun('run1'), 'POST', '/api/agent-runs/run1/approve', {}],
  ['rejectAgentRun', () => api.rejectAgentRun('run1'), 'POST', '/api/agent-runs/run1/reject', {}],
  ['listAgentRuntimes', () => api.listAgentRuntimes(), 'GET', '/api/agent-runtimes'],
  ['checkAgentRuntimeHealth', () => api.checkAgentRuntimeHealth('ollama'), 'GET', '/api/agent-runtimes/ollama/health'],
  // Webhooks
  ['createWebhook', () => api.createWebhook('https://x.example.com', '*'), 'POST', '/api/webhooks', { targetUrl: 'https://x.example.com', eventFilter: '*' }],
  ['updateWebhook', () => api.updateWebhook('h1', { enabled: false }), 'PATCH', '/api/webhooks/h1', { enabled: false }],
  ['deleteWebhook', () => api.deleteWebhook('h1'), 'DELETE', '/api/webhooks/h1'],
  ['fetchWebhookDeliveries (defaults)', () => api.fetchWebhookDeliveries('h1'), 'GET', '/api/webhooks/h1/deliveries?limit=20&offset=0'],
  ['fetchWebhookDeliveries (paged)', () => api.fetchWebhookDeliveries('h1', 5, 10), 'GET', '/api/webhooks/h1/deliveries?limit=5&offset=10'],
  // Notifications
  ['fetchNotifications (defaults)', () => api.fetchNotifications(), 'GET', '/api/notifications?limit=20&offset=0'],
  ['fetchNotifications (paged)', () => api.fetchNotifications(10, 30), 'GET', '/api/notifications?limit=10&offset=30'],
  ['fetchUnreadNotificationCount', () => api.fetchUnreadNotificationCount(), 'GET', '/api/notifications/unread-count'],
  ['markNotificationRead', () => api.markNotificationRead('n1'), 'POST', '/api/notifications/n1/read', {}],
  ['markAllNotificationsRead', () => api.markAllNotificationsRead(), 'POST', '/api/notifications/read-all', {}],
  // Projects and git
  ['listProjects', () => api.listProjects(), 'GET', '/api/projects'],
  ['createProject', () => api.createProject({ name: 'P', key: 'PRJ' }), 'POST', '/api/projects', { name: 'P', key: 'PRJ' }],
  ['updateProject', () => api.updateProject('p1', { name: 'Renamed' }), 'PATCH', '/api/projects/p1', { name: 'Renamed' }],
  ['listGitProviders', () => api.listGitProviders(), 'GET', '/api/git-providers'],
  ['getGitRepoLink', () => api.getGitRepoLink('p1'), 'GET', '/api/projects/p1/git-repo-link'],
  ['unlinkGitRepo', () => api.unlinkGitRepo('p1'), 'DELETE', '/api/projects/p1/git-repo-link'],
  // Workspace membership
  ['listWorkspaceMembers', () => api.listWorkspaceMembers(), 'GET', '/api/workspace-members'],
  ['updateWorkspaceFeatures', () => api.updateWorkspaceFeatures({ agents: false }), 'PATCH', '/api/workspace/features', { agents: false }],
  ['updateWorkspaceMemberRole', () => api.updateWorkspaceMemberRole('u1', 'admin'), 'PATCH', '/api/workspace-members/u1', { role: 'admin' }],
  ['removeWorkspaceMember', () => api.removeWorkspaceMember('u1'), 'DELETE', '/api/workspace-members/u1'],
  ['listTeams', () => api.listTeams(), 'GET', '/api/teams'],
  ['lendToTeam', () => api.lendToTeam('t1', 'u1', '2030-01-02T00:00:00.000Z'), 'PUT', '/api/teams/t1/loans/u1', { endsAt: '2030-01-02T00:00:00.000Z' }],
  ['endTeamLoan', () => api.endTeamLoan('t1', 'u1'), 'DELETE', '/api/teams/t1/loans/u1'],
  ['createTeam', () => api.createTeam({ name: 'Design' }), 'POST', '/api/teams', { name: 'Design' }],
  ['updateTeam', () => api.updateTeam('t1', { parentId: null }), 'PATCH', '/api/teams/t1', { parentId: null }],
  ['deleteTeam', () => api.deleteTeam('t1'), 'DELETE', '/api/teams/t1'],
  ['listWorkspaceInvites', () => api.listWorkspaceInvites(), 'GET', '/api/workspace-invites'],
  ['createWorkspaceInvite', () => api.createWorkspaceInvite('a@b.co', 'member'), 'POST', '/api/workspace-invites', { email: 'a@b.co', role: 'member' }],
  ['revokeWorkspaceInvite', () => api.revokeWorkspaceInvite('inv1'), 'DELETE', '/api/workspace-invites/inv1'],
  // Account
  ['updateProfile', () => api.updateProfile({ displayName: 'New', avatarUrl: null }), 'PATCH', '/api/auth/me', { displayName: 'New', avatarUrl: null }],
  ['changePassword', () => api.changePassword('old', 'new-password'), 'POST', '/api/auth/password', { currentPassword: 'old', newPassword: 'new-password' }],
];

let fetchMock: ReturnType<typeof vi.fn>;
const sent = () => {
  const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  return { url, init, method: init?.method ?? 'GET', headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body ? JSON.parse(init.body as string) : undefined };
};

beforeEach(() => {
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  authToken.set('tok');
  currentUser.set(null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  authToken.set(null);
});

describe('every endpoint wrapper sends the request the server expects', () => {
  it.each(rows)('%s', async (_name, call, method, url, body) => {
    await call();
    const request = sent();
    expect(request.method).toBe(method);
    expect(request.url).toBe(url);
    expect(request.headers.authorization).toBe('Bearer tok');
    if (body === undefined) {
      expect(request.init.body).toBeUndefined();
      expect(request.headers['content-type']).toBeUndefined();
    } else {
      expect(request.body).toEqual(body);
      expect(request.headers['content-type']).toBe('application/json');
    }
  });

  it('has a row for each wrapper (so a new endpoint cannot ship untested)', () => {
    const wrappers = Object.entries(api).filter(([, v]) => typeof v === 'function' && !/^[A-Z]/.test(v.name)).map(([k]) => k);
    const covered = new Set(rows.map(([name]) => name.split(' ')[0]));
    // The git connection calls have their own, fuller tests in api.test.ts.
    const elsewhere = new Set(['linkGitRepo', 'listGitConnections', 'listGitRepos', 'completeGitHubConnect', 'connectGitWithToken', 'disconnectGit', 'startGitHubConnect']);
    expect(wrappers.filter((w) => !covered.has(w) && !elsewhere.has(w))).toEqual([]);
  });
});

describe('what comes back', () => {
  it('hands the parsed JSON body to the caller', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ count: 3 }), { status: 200 }));
    expect(await api.fetchUnreadNotificationCount()).toEqual({ count: 3 });
  });

  it('turns a failure into the server\'s message for any wrapper, including deletes and reads', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Cannot delete a status that issues are currently using' }), { status: 400 }));
    await expect(api.deleteWorkflowStatus('s1')).rejects.toThrow('Cannot delete a status that issues are currently using');
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Not found' }), { status: 404 }));
    await expect(api.fetchEventDetail('e1')).rejects.toThrow('Not found');
  });

  it('logs the user out on a 401 from any wrapper', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 401 }));
    await expect(api.fetchStats()).rejects.toBeInstanceOf(api.AuthError);
    expect(authToken && (await import('svelte/store')).get(authToken)).toBeNull();
  });

  it('sends no authorization header when signed out', async () => {
    authToken.set(null);
    await api.fetchStats();
    expect(sent().headers.authorization).toBeUndefined();
  });
});
