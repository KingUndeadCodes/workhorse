import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventEnvelope, EventPayload, Issue } from '$domain';

vi.mock('../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/api')>()),
  fetchWsTicket: vi.fn(async () => ({ ticket: 'tick et' })),
}));
vi.mock('../src/lib/stores/notifications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/stores/notifications')>()),
  initNotifications: vi.fn(),
  receiveLiveNotification: vi.fn(),
}));
vi.mock('../src/lib/stores/workspace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/stores/workspace')>()),
  initWorkspace: vi.fn(),
  refreshTeams: vi.fn(),
}));

import * as api from '../src/lib/api';
import { authToken } from '../src/lib/stores/auth';
import * as notif from '../src/lib/stores/notifications';
import * as ws from '../src/lib/stores/workspace';
import { connectWebSocket, disconnectWebSocket } from '../src/lib/ws';

type Listener = (e?: any) => void;
class FakeSocket {
  static instances: FakeSocket[] = [];
  static CONNECTING = 0;
  static OPEN = 1;
  readyState = 0;
  listeners: Record<string, Listener[]> = {};
  closed = false;
  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }
  addEventListener(type: string, fn: Listener) {
    (this.listeners[type] ??= []).push(fn);
  }
  close() {
    this.closed = true;
    this.readyState = 3;
    this.emit('close');
  }
  emit(type: string, e?: unknown) {
    (this.listeners[type] ?? []).forEach((fn) => fn(e));
  }
  receive(data: unknown) {
    this.emit('message', { data: typeof data === 'string' ? data : JSON.stringify(data) });
  }
}

const issue = (id: string, extra: Partial<Issue> = {}): Issue =>
  ({ id, key: `K-${id}`, projectId: 'p1', issueTypeId: 't', statusId: 's1', title: id, priority: 'medium', assigneeIds: [], labelIds: [], loggedSeconds: 0, fieldValues: [], createdAt: '', updatedAt: '', ...extra }) as Issue;
const envelope = (payload: EventPayload): { kind: 'event'; event: EventEnvelope } => ({
  kind: 'event',
  event: { id: 'e', workspaceId: 'w', sequence: 1, occurredAt: '2026-01-01T00:00:00.000Z', actor: { kind: 'user', userId: 'u1' }, subject: { type: 'issue', id: 'x' }, payload } as EventEnvelope,
});

async function connected() {
  await connectWebSocket();
  const socket = FakeSocket.instances.at(-1)!;
  socket.readyState = 1;
  return socket;
}

beforeEach(async () => {
  vi.useFakeTimers();
  FakeSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  authToken.set('jwt');
  // ws.ts keeps its reconnect counter at module level; one clean open puts it back to zero for each test.
  await connectWebSocket();
  FakeSocket.instances.at(-1)!.emit('open');
  authToken.set(null);
  disconnectWebSocket();
  authToken.set('jwt');
  FakeSocket.instances = [];
  ws.issuesStore.set([issue('a'), issue('b')]);
  ws.comments.set([]);
  ws.worklogs.set([]);
  ws.attachments.set([]);
  ws.issueLinks.set([]);
  ws.sprints.set([]);
  ws.currentProjectId.set('p1');
  vi.mocked(ws.initWorkspace).mockClear();
  vi.mocked(notif.initNotifications).mockClear();
  vi.mocked(notif.receiveLiveNotification).mockClear();
  vi.mocked(api.fetchWsTicket).mockClear();
});
afterEach(() => {
  authToken.set(null);
  disconnectWebSocket();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('connecting', () => {
  it('trades the login token for a ticket and puts only the (encoded) ticket in the URL', async () => {
    await connectWebSocket();
    expect(FakeSocket.instances).toHaveLength(1);
    expect(FakeSocket.instances[0].url).toMatch(/^wss?:\/\/.+\/ws\?ticket=tick%20et$/);
    expect(FakeSocket.instances[0].url).not.toContain('jwt');
  });

  it('does nothing when logged out, and does not open a second socket while one is live', async () => {
    authToken.set(null);
    await connectWebSocket();
    expect(FakeSocket.instances).toHaveLength(0);
    authToken.set('jwt');
    await connected();
    await connectWebSocket();
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('retries with backoff when the ticket request fails', async () => {
    vi.mocked(api.fetchWsTicket).mockRejectedValueOnce(new Error('down'));
    await connectWebSocket();
    expect(FakeSocket.instances).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.fetchWsTicket).toHaveBeenCalledTimes(2);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('abandons a connection if the user logged out while the ticket was in flight', async () => {
    vi.mocked(api.fetchWsTicket).mockImplementationOnce(async () => {
      authToken.set(null);
      return { ticket: 't' };
    });
    await connectWebSocket();
    expect(FakeSocket.instances).toHaveLength(0);
  });

  it('reconnects after a drop with a growing delay, and refetches everything once it is back', async () => {
    const socket = await connected();
    socket.close(); // attempt 1 -> 1s
    await vi.advanceTimersByTimeAsync(999);
    expect(FakeSocket.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(FakeSocket.instances).toHaveLength(2);

    const second = FakeSocket.instances[1];
    second.emit('open');
    expect(ws.initWorkspace).toHaveBeenCalledTimes(1);
    expect(notif.initNotifications).toHaveBeenCalledTimes(1);

    // The very first connection's open does not refetch (nothing was missed).
    vi.mocked(ws.initWorkspace).mockClear();
    second.readyState = 1;
    second.emit('open');
    expect(ws.initWorkspace).not.toHaveBeenCalled();
  });

  it('does not reconnect once logged out, and disconnecting closes the socket', async () => {
    const socket = await connected();
    authToken.set(null);
    socket.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.instances).toHaveLength(1);

    authToken.set('jwt');
    const next = await connected();
    disconnectWebSocket();
    expect(next.closed).toBe(true);
  });

  it('closes the socket on an error so the normal reconnect path takes over', async () => {
    const socket = await connected();
    socket.emit('error');
    expect(socket.closed).toBe(true);
  });
});

describe('live messages', () => {
  it('hands notification messages to the notifications store', async () => {
    const socket = await connected();
    const notification = { id: 'n1' };
    socket.receive({ kind: 'notification', notification });
    expect(notif.receiveLiveNotification).toHaveBeenCalledWith(notification);
  });

  it('fetches the teams again for a team notification, and only for those', async () => {
    const socket = await connected();
    vi.mocked(ws.refreshTeams).mockClear();
    socket.receive({ kind: 'notification', notification: { id: 'n1', issueId: 'i1' } });
    expect(ws.refreshTeams).not.toHaveBeenCalled();
    socket.receive({ kind: 'notification', notification: { id: 'n2', team: { id: 't1' } } });
    expect(ws.refreshTeams).toHaveBeenCalledTimes(1);
  });

  it('survives a malformed message', async () => {
    const socket = await connected();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    socket.receive('not json');
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('adds a created issue for the open project only, and never twice', async () => {
    const socket = await connected();
    socket.receive(envelope({ type: 'issue.created', issueId: 'c', issue: issue('c') }));
    socket.receive(envelope({ type: 'issue.created', issueId: 'c', issue: issue('c') }));
    socket.receive(envelope({ type: 'issue.created', issueId: 'd', issue: issue('d', { projectId: 'other' }) }));
    expect(get(ws.issuesStore).map((i) => i.id)).toEqual(['a', 'b', 'c']);
  });

  it('patches the fields each change event carries', async () => {
    const socket = await connected();
    socket.receive(envelope({ type: 'issue.statusChanged', issueId: 'a', fromStatusId: 's1', toStatusId: 's2' }));
    socket.receive(envelope({ type: 'issue.assigneesChanged', issueId: 'a', fromUserIds: [], toUserIds: ['u'] }));
    socket.receive(envelope({ type: 'issue.sprintChanged', issueId: 'a', toSprintId: 'sp' }));
    socket.receive(envelope({ type: 'issue.priorityChanged', issueId: 'a', fromPriority: 'medium', toPriority: 'high' }));
    socket.receive(envelope({ type: 'issue.labelsChanged', issueId: 'a', fromLabelIds: [], toLabelIds: ['l'] }));
    socket.receive(envelope({ type: 'issue.dueDateChanged', issueId: 'a', toDueDate: '2026-02-02' }));
    socket.receive(envelope({ type: 'issue.updated', issueId: 'a', changes: { title: 'New' } }));
    expect(get(ws.issuesStore).find((i) => i.id === 'a')).toMatchObject({
      statusId: 's2', assigneeIds: ['u'], sprintId: 'sp', priority: 'high', labelIds: ['l'], dueDate: '2026-02-02', title: 'New',
    });
    expect(get(ws.issuesStore).find((i) => i.id === 'b')?.statusId).toBe('s1'); // other issues untouched
  });

  it('replaces a custom field value rather than duplicating it', async () => {
    const socket = await connected();
    socket.receive(envelope({ type: 'issue.fieldChanged', issueId: 'a', fieldId: 'f', fromValue: null, toValue: 'x' }));
    socket.receive(envelope({ type: 'issue.fieldChanged', issueId: 'a', fieldId: 'f', fromValue: 'x', toValue: 'y' }));
    expect(get(ws.issuesStore).find((i) => i.id === 'a')?.fieldValues).toEqual([{ fieldId: 'f', value: 'y' }]);
  });

  it('removes a deleted issue', async () => {
    const socket = await connected();
    socket.receive(envelope({ type: 'issue.deleted', issueId: 'a' }));
    expect(get(ws.issuesStore).map((i) => i.id)).toEqual(['b']);
  });

  it('keeps comments in step: add (once), edit, and delete with replies', async () => {
    const socket = await connected();
    const created = (id: string, parent?: string) => envelope({ type: 'comment.created', commentId: id, issueId: 'a', authorId: 'u', body: id, parentCommentId: parent });
    socket.receive(created('c1'));
    socket.receive(created('c1'));
    socket.receive(created('c2', 'c1'));
    socket.receive(envelope({ type: 'comment.created', commentId: 'x', issueId: 'not-loaded', authorId: 'u', body: 'x' }));
    expect(get(ws.comments).map((c) => c.id)).toEqual(['c1', 'c2']);

    socket.receive(envelope({ type: 'comment.edited', commentId: 'c1', issueId: 'a', body: 'edited' }));
    const edited = get(ws.comments).find((c) => c.id === 'c1')!;
    expect(edited.body.plainText).toBe('edited');
    expect(edited.editedAt).toBeTruthy();

    socket.receive(envelope({ type: 'comment.deleted', commentId: 'c1', issueId: 'a' }));
    expect(get(ws.comments)).toEqual([]);
  });

  it('adds worklogs, attachments and links once, only for loaded issues, and drops an unlinked link', async () => {
    const socket = await connected();
    const worklog = envelope({ type: 'issue.worklogAdded', issueId: 'a', worklogId: 'w1', authorId: 'u', timeSpentSeconds: 60 });
    socket.receive(worklog);
    socket.receive(worklog);
    socket.receive(envelope({ type: 'issue.worklogAdded', issueId: 'zzz', worklogId: 'w2', authorId: 'u', timeSpentSeconds: 60 }));
    expect(get(ws.worklogs).map((w) => w.id)).toEqual(['w1']);

    const attach = envelope({ type: 'issue.attachmentAdded', issueId: 'a', attachmentId: 'at1', uploadedBy: 'u', fileName: 'f', url: '/f', mimeType: 'text/plain', sizeBytes: 1 });
    socket.receive(attach);
    socket.receive(attach);
    expect(get(ws.attachments).map((x) => x.id)).toEqual(['at1']);

    const link = envelope({ type: 'issue.linked', issueId: 'a', linkId: 'l1', linkedIssueId: 'b', linkType: 'blocks' });
    socket.receive(link);
    socket.receive(link);
    expect(get(ws.issueLinks)).toEqual([expect.objectContaining({ id: 'l1', sourceIssueId: 'a', targetIssueId: 'b', createdBy: 'u1' })]);
    socket.receive(envelope({ type: 'issue.unlinked', issueId: 'a', linkId: 'l1' }));
    expect(get(ws.issueLinks)).toEqual([]);
  });

  it('records a link made by the system without a user author', async () => {
    const socket = await connected();
    const message = envelope({ type: 'issue.linked', issueId: 'a', linkId: 'l9', linkedIssueId: 'b', linkType: 'relatesTo' });
    message.event.actor = { kind: 'system' };
    socket.receive(message);
    expect(get(ws.issueLinks)[0].createdBy).toBe('system');
  });

  it('follows sprint start and completion', async () => {
    ws.sprints.set([{ id: 's', name: 'S', state: 'future', projectId: 'p1' } as never]);
    const socket = await connected();
    socket.receive(envelope({ type: 'sprint.started', sprintId: 's' }));
    expect(get(ws.sprints)[0].state).toBe('active');
    socket.receive(envelope({ type: 'sprint.completed', sprintId: 's' }));
    expect(get(ws.sprints)[0]).toMatchObject({ state: 'closed', completedAt: '2026-01-01T00:00:00.000Z' });
  });

  it('does not refetch for notification-only events', async () => {
    const socket = await connected();
    socket.receive(envelope({ type: 'comment.mentioned', commentId: 'c', issueId: 'a', authorId: 'u', mentionedUserId: 'u2', body: 'x' }));
    socket.receive(envelope({ type: 'issue.resolved', issueId: 'a', statusId: 's' }));
    socket.receive(envelope({ type: 'issue.reopened', issueId: 'a', statusId: 's' }));
    expect(ws.initWorkspace).not.toHaveBeenCalled();
  });

  it('refetches everything for a new project, and for other changes only when they concern the open project', async () => {
    const socket = await connected();
    socket.receive(envelope({ type: 'project.created', projectId: 'pX' }));
    expect(ws.initWorkspace).toHaveBeenCalledTimes(1);

    socket.receive(envelope({ type: 'project.updated', projectId: 'other', changes: {} }));
    expect(ws.initWorkspace).toHaveBeenCalledTimes(1); // some other project

    socket.receive(envelope({ type: 'project.updated', projectId: 'p1', changes: {} }));
    expect(ws.initWorkspace).toHaveBeenCalledTimes(2);

    socket.receive(envelope({ type: 'agent.manuallyTriggered', agentUserId: 'a', triggeredBy: 'u' }));
    expect(ws.initWorkspace).toHaveBeenCalledTimes(3); // no project on the payload: refetch to be safe
  });
});
