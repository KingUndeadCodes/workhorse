import { describe, expect, it, vi } from 'vitest';
import { bootApi, seedAgent } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

type J = Record<string, any>;
const json = async (r: Response) => (await r.json()) as J;

async function boot() {
  const api = await bootApi();
  const me = await api.actor('member');
  const create = async (overrides: J = {}) => {
    const res = await me.call('POST', '/issues', { title: 'An issue', issueTypeId: 'type_test', projectId: 'proj_test', ...overrides });
    return { res, ...(await json(res)) } as J;
  };
  /** The event types logged for one issue, oldest first. */
  const eventTypes = async (issueId: string) => ((await json(await me.call('GET', `/issues/${issueId}/events`))).events as J[]).map((e) => e.type);
  const audit = async () => {
    const { AuditService } = await import('../src/services/AuditService');
    return new AuditService(api.container.workspaceRepo, api.container.issueRepo).run();
  };
  return { ...api, me, create, eventTypes, audit };
}

describe('creating issues', () => {
  it('creates an issue in the workflow\'s first status, as the caller, with a project key', async () => {
    const { create, me } = await boot();
    const { res, issue, event } = await create({ title: '  Fix login  ', priority: 'high' });
    expect(res.status).toBe(201);
    expect(issue).toMatchObject({ title: 'Fix login', priority: 'high', statusId: 'st_todo', reporterId: me.user.id, projectId: 'proj_test' });
    expect(issue.key).toMatch(/^TEST-\d+$/);
    expect(event.payload.type).toBe('issue.created');
  });

  it('hands out consecutive keys', async () => {
    const { create } = await boot();
    const a = await create();
    const b = await create();
    const n = (k: string) => Number(k.split('-')[1]);
    expect(n(b.issue.key)).toBe(n(a.issue.key) + 1);
  });

  it('requires a title, a type and a project', async () => {
    const { me } = await boot();
    for (const body of [{ issueTypeId: 't', projectId: 'proj_test' }, { title: 'x', projectId: 'proj_test' }, { title: 'x', issueTypeId: 't' }]) {
      expect((await me.call('POST', '/issues', body)).status).toBe(400);
    }
    expect((await me.call('POST', '/issues', { title: 'x', issueTypeId: 't', projectId: 'proj_nope' })).status).toBe(400);
  });

  it('refuses agents as assignees and bad story points', async () => {
    const { me, container } = await boot();
    const agent = await seedAgent(container.userRepo, container.agentRepo);
    const asAssignee = await me.call('POST', '/issues', { title: 'x', issueTypeId: 't', projectId: 'proj_test', assigneeIds: [agent.userId] });
    expect(asAssignee.status).toBe(400);
    expect((await json(asAssignee)).error).toMatch(/Agents can't be assignees/);
    expect((await me.call('POST', '/issues', { title: 'x', issueTypeId: 't', projectId: 'proj_test', storyPoints: 4 })).status).toBe(400);
  });
});

describe('editing issues', () => {
  it('404s for an unknown issue', async () => {
    const { me } = await boot();
    expect((await me.call('PATCH', '/issues/nope', { title: 'x' })).status).toBe(404);
  });

  it('emits one specific event per kind of change, and a single updated event for the generic fields', async () => {
    const { me, create, eventTypes, container } = await boot();
    const label = await container.catalogRepo.createLabel('bug');
    const sprint = await container.planningRepo.createSprint('proj_test', 'S1');
    const { issue } = await create();

    const res = await me.call('PATCH', `/issues/${issue.id}`, {
      statusId: 'st_done', assigneeIds: [me.user.id], sprintId: sprint.id, priority: 'highest', labelIds: [label.id], dueDate: '2026-12-31',
      title: 'Renamed', storyPoints: 5, originalEstimateSeconds: 3600,
    });
    expect(res.status).toBe(200);
    expect((await json(res)).issue).toMatchObject({ statusId: 'st_done', title: 'Renamed', priority: 'highest', storyPoints: 5, dueDate: '2026-12-31', sprintId: sprint.id });

    const types = await eventTypes(issue.id);
    expect(types).toEqual(expect.arrayContaining([
      'issue.created', 'issue.statusChanged', 'issue.resolved', 'issue.assigneesChanged', 'issue.sprintChanged',
      'issue.priorityChanged', 'issue.labelsChanged', 'issue.dueDateChanged', 'issue.updated',
    ]));
    expect(types.filter((t) => t === 'issue.updated')).toHaveLength(1);
  });

  it('emits nothing for a patch that changes nothing', async () => {
    const { me, create, eventTypes } = await boot();
    const { issue } = await create({ priority: 'low' });
    await me.call('PATCH', `/issues/${issue.id}`, { priority: 'low', title: issue.title, assigneeIds: [], labelIds: [] });
    expect(await eventTypes(issue.id)).toEqual(['issue.created']);
  });

  it('marks a reopen when the status leaves Done', async () => {
    const { me, create, eventTypes } = await boot();
    const { issue } = await create();
    await me.call('PATCH', `/issues/${issue.id}`, { statusId: 'st_done' });
    await me.call('PATCH', `/issues/${issue.id}`, { statusId: 'st_todo' });
    expect(await eventTypes(issue.id)).toEqual(['issue.created', 'issue.statusChanged', 'issue.resolved', 'issue.statusChanged', 'issue.reopened']);
  });

  it('rejects a status the workflow does not allow, without partially applying other changes', async () => {
    const { me, create, eventTypes, db } = await boot();
    const { issue } = await create();
    await db.deleteFrom('workflow_transitions').where('id', '=', 'tr_finish').execute();
    const res = await me.call('PATCH', `/issues/${issue.id}`, { statusId: 'st_done', title: 'Should not stick' });
    expect(res.status).toBe(400);
    expect(await eventTypes(issue.id)).toEqual(['issue.created']);
  });

  it('sets a custom field value, and 404s for an unknown field', async () => {
    const { me, create, container, workspaceId } = await boot();
    const { issue } = await create();
    await container.catalogRepo.createField({ id: 'field_sev', workspaceId, key: 'severity', name: 'Severity', type: 'select', options: [{ id: 'high', label: 'High' }], scope: {}, isRequired: false });
    const res = await me.call('PATCH', `/issues/${issue.id}/fields/field_sev`, { value: 'high' });
    expect(res.status).toBe(200);
    expect((await json(res)).issue.fieldValues).toEqual([{ fieldId: 'field_sev', value: 'high' }]);
    expect((await me.call('PATCH', `/issues/${issue.id}/fields/nope`, { value: 'x' })).status).toBe(404);
    expect((await me.call('PATCH', '/issues/nope/fields/field_sev', { value: 'x' })).status).toBe(404);
  });
});

describe('an issue\'s parent (its epic)', () => {
  it('sets, changes and clears the parent, logging one issue.updated for each real change', async () => {
    const { create, me, eventTypes } = await boot();
    const epic = (await create({ title: 'Epic' })).issue;
    const other = (await create({ title: 'Other epic' })).issue;
    const child = (await create({ title: 'Child' })).issue;

    let res = await me.call('PATCH', `/issues/${child.id}`, { parentId: epic.id });
    expect(res.status).toBe(200);
    expect(((await json(res)).issue as J).parentId).toBe(epic.id);

    res = await me.call('PATCH', `/issues/${child.id}`, { parentId: other.id });
    expect(((await json(res)).issue as J).parentId).toBe(other.id);

    res = await me.call('PATCH', `/issues/${child.id}`, { parentId: null });
    expect(((await json(res)).issue as J).parentId ?? null).toBeNull();

    const before = (await eventTypes(child.id)).length;
    await me.call('PATCH', `/issues/${child.id}`, { parentId: null }); // already clear: nothing changed
    expect((await eventTypes(child.id)).length).toBe(before);
    expect((await eventTypes(child.id)).filter((t) => t === 'issue.updated').length).toBe(3);
  });

  it('refuses a parent that does not exist, the issue itself, or one that would make a loop', async () => {
    const { create, me } = await boot();
    const a = (await create({ title: 'A' })).issue;
    const b = (await create({ title: 'B' })).issue;
    expect((await me.call('PATCH', `/issues/${a.id}`, { parentId: 'nope' })).status).toBe(400);
    expect((await me.call('PATCH', `/issues/${a.id}`, { parentId: a.id })).status).toBe(400);
    expect((await me.call('PATCH', `/issues/${b.id}`, { parentId: a.id })).status).toBe(200);
    const loop = await me.call('PATCH', `/issues/${a.id}`, { parentId: b.id });
    expect(loop.status).toBe(400);
    expect(((await json(loop)).error as string)).toMatch(/ancestor/);
  });

  it('keeps the audit happy after parent changes', async () => {
    const { create, me, audit } = await boot();
    const epic = (await create({ title: 'Epic' })).issue;
    const child = (await create({ title: 'Child' })).issue;
    await me.call('PATCH', `/issues/${child.id}`, { parentId: epic.id });
    expect((await audit()).findings).toEqual([]);
  });
});

describe('deleting issues', () => {
  it('deletes an issue and its related rows, and keeps guests out', async () => {
    const { me, create, container, actor } = await boot();
    const { issue } = await create();
    await me.call('POST', `/issues/${issue.id}/comments`, { body: 'hi' });
    const guest = await actor('guest');
    expect((await guest.call('DELETE', `/issues/${issue.id}`)).status).toBe(403);
    expect((await me.call('DELETE', '/issues/nope')).status).toBe(404);

    expect((await me.call('DELETE', `/issues/${issue.id}`)).status).toBe(200);
    expect(await container.issueRepo.get(issue.id)).toBeUndefined();
    expect(await container.issueRepo.listCommentsFor(issue.id)).toEqual([]);
  });
});

describe('assigned to me', () => {
  it('lists my open issues, newest update first, and leaves out done and other people\'s', async () => {
    const { me, create, actor } = await boot();
    const other = await actor('member');
    const mine1 = await create({ title: 'first', assigneeIds: [me.user.id] });
    await new Promise((r) => setTimeout(r, 5));
    const mine2 = await create({ title: 'second', assigneeIds: [me.user.id] });
    const finished = await create({ title: 'done', assigneeIds: [me.user.id] });
    await me.call('PATCH', `/issues/${finished.issue.id}`, { statusId: 'st_done' });
    await create({ title: 'theirs', assigneeIds: [other.user.id] });

    const list = (await json(await me.call('GET', '/issues/assigned-to-me'))) as unknown as J[];
    expect(list.map((i) => i.id)).toEqual([mine2.issue.id, mine1.issue.id]);
  });
});

describe('comments', () => {
  it('adds, replies, edits and deletes a comment thread', async () => {
    const { me, create, container, eventTypes } = await boot();
    const { issue } = await create();
    const root = await json(await me.call('POST', `/issues/${issue.id}/comments`, { body: ' first ' }));
    expect(root.comment).toMatchObject({ issueId: issue.id, authorId: me.user.id });
    const reply = await json(await me.call('POST', `/issues/${issue.id}/comments`, { body: 'reply', parentCommentId: root.comment.id }));
    expect(reply.comment.parentCommentId).toBe(root.comment.id);

    const edited = await me.call('PATCH', `/issues/${issue.id}/comments/${root.comment.id}`, { body: 'first (edited)' });
    expect((await json(edited)).comment.body.plainText).toBe('first (edited)');

    expect((await me.call('DELETE', `/issues/${issue.id}/comments/${root.comment.id}`)).status).toBe(200);
    expect(await container.issueRepo.listCommentsFor(issue.id)).toEqual([]); // the reply went with its parent
    expect(await eventTypes(issue.id)).toEqual(['issue.created', 'comment.created', 'comment.created', 'comment.edited', 'comment.deleted']);
  });

  it('validates the body, the issue and the parent', async () => {
    const { me, create } = await boot();
    const { issue } = await create();
    expect((await me.call('POST', '/issues/nope/comments', { body: 'x' })).status).toBe(404);
    expect((await me.call('POST', `/issues/${issue.id}/comments`, { body: '   ' })).status).toBe(400);
    expect((await me.call('POST', `/issues/${issue.id}/comments`, { body: 'x', parentCommentId: 'nope' })).status).toBe(404);
  });

  it('lets only the author edit or delete, and treats a comment of another issue as missing', async () => {
    const { me, create, actor } = await boot();
    const other = await actor('member');
    const { issue } = await create();
    const { issue: elsewhere } = await create();
    const { comment } = await json(await me.call('POST', `/issues/${issue.id}/comments`, { body: 'mine' }));

    expect((await other.call('PATCH', `/issues/${issue.id}/comments/${comment.id}`, { body: 'hijack' })).status).toBe(403);
    expect((await other.call('DELETE', `/issues/${issue.id}/comments/${comment.id}`)).status).toBe(403);
    expect((await me.call('PATCH', `/issues/${elsewhere.id}/comments/${comment.id}`, { body: 'x' })).status).toBe(404);
    expect((await me.call('PATCH', `/issues/${issue.id}/comments/${comment.id}`, { body: ' ' })).status).toBe(400);
    expect((await me.call('DELETE', `/issues/${issue.id}/comments/nope`)).status).toBe(404);
  });

  it('notifies people mentioned by name, once, and not on an unrelated edit', async () => {
    const { me, create, actor, eventTypes } = await boot();
    const other = await actor('member'); // display name "member2"
    const { issue } = await create();
    const { comment } = await json(await me.call('POST', `/issues/${issue.id}/comments`, { body: `Hi @${other.user.displayName}, look` }));
    expect((await eventTypes(issue.id)).filter((t) => t === 'comment.mentioned')).toHaveLength(1);

    // Mentioning yourself does nothing; re-saving with the same mention does not notify again.
    await me.call('PATCH', `/issues/${issue.id}/comments/${comment.id}`, { body: `Hi @${other.user.displayName}, look again @${me.user.displayName}` });
    expect((await eventTypes(issue.id)).filter((t) => t === 'comment.mentioned')).toHaveLength(1);
  });

  it('notifies someone newly mentioned in an edit', async () => {
    const { me, create, actor, eventTypes } = await boot();
    const other = await actor('member');
    const { issue } = await create();
    const { comment } = await json(await me.call('POST', `/issues/${issue.id}/comments`, { body: 'no mentions yet' }));
    await me.call('PATCH', `/issues/${issue.id}/comments/${comment.id}`, { body: `now @${other.user.displayName}` });
    expect((await eventTypes(issue.id)).filter((t) => t === 'comment.mentioned')).toHaveLength(1);
  });
});

describe('worklogs, attachments and agents', () => {
  it('logs work and adds up the total', async () => {
    const { me, create } = await boot();
    const { issue } = await create();
    expect((await me.call('POST', `/issues/${issue.id}/worklogs`, { timeSpentSeconds: 0 })).status).toBe(400);
    expect((await me.call('POST', `/issues/${issue.id}/worklogs`, { timeSpentSeconds: -5 })).status).toBe(400);
    expect((await me.call('POST', '/issues/nope/worklogs', { timeSpentSeconds: 60 })).status).toBe(404);
    await me.call('POST', `/issues/${issue.id}/worklogs`, { timeSpentSeconds: 600, note: 'a' });
    const res = await json(await me.call('POST', `/issues/${issue.id}/worklogs`, { timeSpentSeconds: 900 }));
    expect(res.worklog.timeSpentSeconds).toBe(900);
    expect(res.issue.loggedSeconds).toBe(1500);
  });

  it('attaches a file by URL with defaults, and only the uploader can remove it', async () => {
    const { me, create, actor, container } = await boot();
    const other = await actor('member');
    const { issue } = await create();
    expect((await me.call('POST', `/issues/${issue.id}/attachments`, { fileName: ' ', url: 'x' })).status).toBe(400);
    expect((await me.call('POST', '/issues/nope/attachments', { fileName: 'a', url: 'x' })).status).toBe(404);

    const { attachment } = await json(await me.call('POST', `/issues/${issue.id}/attachments`, { fileName: ' a.txt ', url: ' /a.txt ' }));
    expect(attachment).toMatchObject({ fileName: 'a.txt', url: '/a.txt', mimeType: 'application/octet-stream', sizeBytes: 0, uploadedBy: me.user.id });

    expect((await other.call('DELETE', `/attachments/${attachment.id}`)).status).toBe(403);
    expect((await me.call('DELETE', '/attachments/nope')).status).toBe(404);
    expect((await me.call('DELETE', `/attachments/${attachment.id}`)).status).toBe(200);
    expect(await container.issueRepo.listAttachmentsFor(issue.id)).toEqual([]);
  });

  it('attaches and detaches an agent, refusing duplicates, strangers and guests', async () => {
    const { me, create, container, actor } = await boot();
    const agent = await seedAgent(container.userRepo, container.agentRepo);
    const guest = await actor('guest');
    const { issue } = await create();

    expect((await me.call('POST', '/issues/nope/agents', { agentUserId: agent.userId })).status).toBe(404);
    expect((await me.call('POST', `/issues/${issue.id}/agents`, { agentUserId: 'u_nobody' })).status).toBe(400);
    const attached = await me.call('POST', `/issues/${issue.id}/agents`, { agentUserId: agent.userId });
    expect(attached.status).toBe(201);
    expect((await json(attached)).issue.agentAssignments).toEqual([agent.userId]);
    expect((await me.call('POST', `/issues/${issue.id}/agents`, { agentUserId: agent.userId })).status).toBe(400);

    expect((await guest.call('DELETE', `/issues/${issue.id}/agents/${agent.userId}`)).status).toBe(403);
    expect((await me.call('DELETE', `/issues/${issue.id}/agents/u_other`)).status).toBe(404);
    expect((await me.call('DELETE', '/issues/nope/agents/x')).status).toBe(404);
    const detached = await json(await me.call('DELETE', `/issues/${issue.id}/agents/${agent.userId}`));
    expect(detached.issue.agentAssignments).toEqual([]);
  });
});

describe('the activity feed', () => {
  it('lists an issue\'s events oldest first in a light shape', async () => {
    const { me, create } = await boot();
    const { issue } = await create();
    await me.call('PATCH', `/issues/${issue.id}`, { priority: 'low' });
    const { events } = await json(await me.call('GET', `/issues/${issue.id}/events`));
    expect(events.map((e: J) => e.type)).toEqual(['issue.created', 'issue.priorityChanged']);
    expect(Object.keys(events[0]).sort()).toEqual(['actor', 'id', 'occurredAt', 'type']);
  });

  it('is empty for an issue with no history', async () => {
    const { me } = await boot();
    expect((await json(await me.call('GET', '/issues/nope/events'))).events).toEqual([]);
  });
});

describe('the whole API against the audit', () => {
  it('leaves the read model and the event log in agreement after a busy session', async () => {
    const { me, create, container, actor, audit } = await boot();
    const other = await actor('member');
    const agent = await seedAgent(container.userRepo, container.agentRepo);
    const label = await container.catalogRepo.createLabel('l');
    const sprint = await container.planningRepo.createSprint('proj_test', 'S');

    const a = (await create({ title: 'a' })).issue;
    const b = (await create({ title: 'b' })).issue;
    const c = (await create({ title: 'c' })).issue;
    await me.call('PATCH', `/issues/${a.id}`, { statusId: 'st_done', assigneeIds: [me.user.id, other.user.id], labelIds: [label.id], sprintId: sprint.id, priority: 'lowest', dueDate: '2026-06-01' });
    await me.call('PATCH', `/issues/${a.id}`, { dueDate: null, sprintId: null, assigneeIds: [other.user.id] });
    await me.call('POST', `/issues/${a.id}/agents`, { agentUserId: agent.userId });
    await me.call('POST', `/issues/${a.id}/worklogs`, { timeSpentSeconds: 120 });
    const att = (await json(await me.call('POST', `/issues/${a.id}/attachments`, { fileName: 'f', url: '/f' }))).attachment;
    await me.call('DELETE', `/attachments/${att.id}`);
    const root = (await json(await me.call('POST', `/issues/${a.id}/comments`, { body: 'root' }))).comment;
    await me.call('POST', `/issues/${a.id}/comments`, { body: 'reply', parentCommentId: root.id });
    await me.call('DELETE', `/issues/${a.id}/comments/${root.id}`);
    const link = (await json(await me.call('POST', `/issues/${a.id}/links`, { type: 'blocks', targetIssueId: b.id }))).link;
    await me.call('POST', `/issues/${b.id}/links`, { type: 'relatesTo', targetIssueId: c.id });
    await me.call('DELETE', `/issues/${a.id}/links/${link.id}`);
    await me.call('DELETE', `/issues/${c.id}`);

    const report = await audit();
    expect(report.findings).toEqual([]);
    expect(report.sequenceGaps).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.issuesChecked).toBe(3);
  });
});
