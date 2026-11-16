import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { EventPayload, Issue } from '../src/domain';
import { createTestEngine, seedIssue, seedWorkspace } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

/**
 * AuditService replays the event log and compares it with the operational tables. These tests build both sides by
 * hand: `world.*` helpers change the table AND append the matching event (a consistent system), while the tamper
 * tests change only one side, which is exactly the drift the audit exists to catch.
 */
async function boot() {
  const { db, run, eventsDb } = await import('../src/db/core');
  const workspaceId = await seedWorkspace(db);
  const t = createTestEngine(db);
  const { AuditService } = await import('../src/services/AuditService');
  const { appendEvent } = await import('../src/eventLog');
  const audit = new AuditService(t.workspaceRepo, t.issueRepo);
  const repo = t.issueRepo;
  const at = () => new Date().toISOString();

  const log = (payload: EventPayload) => {
    const id = 'issueId' in payload ? (payload.issueId as string) : 'x';
    return appendEvent({ actor: { kind: 'system' }, subject: { type: 'issue', id }, payload }, `evt_${randomUUID()}`, workspaceId);
  };

  /** An issue that exists in the table and has its `issue.created` event. */
  async function createIssue(overrides: Partial<Issue> = {}): Promise<Issue> {
    const issue = await seedIssue(repo, { reporterId: 'u_reporter', ...overrides });
    log({ type: 'issue.created', issueId: issue.id, issue });
    return issue;
  }

  const world = {
    async setStatus(issue: Issue, to: string) {
      await repo.updateStatus(issue.id, to, at());
      log({ type: 'issue.statusChanged', issueId: issue.id, fromStatusId: issue.statusId, toStatusId: to });
    },
    async setAssignees(issue: Issue, to: string[]) {
      await repo.updateAssignees(issue.id, to, at());
      log({ type: 'issue.assigneesChanged', issueId: issue.id, fromUserIds: issue.assigneeIds, toUserIds: to });
    },
    async attachAgent(issue: Issue, agentUserId: string) {
      await repo.assignAgent(issue.id, agentUserId, at());
      log({ type: 'issue.agentAssigned', issueId: issue.id, agentUserId });
    },
    async detachAgent(issue: Issue, agentUserId: string) {
      await repo.unassignAgent(issue.id, agentUserId, at());
      log({ type: 'issue.agentUnassigned', issueId: issue.id, agentUserId });
    },
    async setSprint(issue: Issue, to: string | undefined) {
      await repo.updateSprint(issue.id, to, at());
      log({ type: 'issue.sprintChanged', issueId: issue.id, toSprintId: to });
    },
    async setPriority(issue: Issue, to: Issue['priority']) {
      await repo.updateFields(issue.id, { priority: to }, at());
      log({ type: 'issue.priorityChanged', issueId: issue.id, fromPriority: issue.priority, toPriority: to });
    },
    async setLabels(issue: Issue, to: string[]) {
      await repo.updateFields(issue.id, { labelIds: to }, at());
      log({ type: 'issue.labelsChanged', issueId: issue.id, fromLabelIds: issue.labelIds, toLabelIds: to });
    },
    async setDueDate(issue: Issue, to: string | undefined) {
      await repo.updateFields(issue.id, { dueDate: to ?? null }, at());
      log({ type: 'issue.dueDateChanged', issueId: issue.id, toDueDate: to });
    },
    async logWork(issue: Issue, seconds: number) {
      const id = `wl_${randomUUID()}`;
      await repo.insertWorklog({ id, issueId: issue.id, authorId: 'u_reporter', timeSpentSeconds: seconds, startedAt: at() }, at());
      log({ type: 'issue.worklogAdded', issueId: issue.id, worklogId: id, authorId: 'u_reporter', timeSpentSeconds: seconds });
    },
    async link(from: Issue, to: Issue, type: 'blocks' | 'relatesTo' = 'blocks') {
      const id = `link_${randomUUID()}`;
      await repo.insertLink(repo.buildLink(id, from.id, to.id, type, at(), 'u_reporter'));
      log({ type: 'issue.linked', issueId: from.id, linkId: id, linkedIssueId: to.id, linkType: type });
      return id;
    },
    async unlink(from: Issue, linkId: string) {
      await repo.deleteLink(linkId);
      log({ type: 'issue.unlinked', issueId: from.id, linkId });
    },
    async comment(issue: Issue, parentCommentId?: string) {
      const id = `c_${randomUUID()}`;
      const body = { format: 'richtext-v1' as const, content: null, plainText: 'hi' };
      await repo.insertComment({ id, issueId: issue.id, authorId: 'u_reporter', body, createdAt: at(), parentCommentId });
      log({ type: 'comment.created', commentId: id, issueId: issue.id, authorId: 'u_reporter', body: 'hi', parentCommentId });
      return id;
    },
    async deleteComment(issue: Issue, commentId: string) {
      await repo.deleteComment(commentId);
      log({ type: 'comment.deleted', commentId, issueId: issue.id });
    },
    async attach(issue: Issue) {
      const id = `att_${randomUUID()}`;
      await repo.insertAttachment({ id, issueId: issue.id, uploadedBy: 'u_reporter', fileName: 'a.png', mimeType: 'image/png', sizeBytes: 1, url: '/a.png', createdAt: at() });
      log({ type: 'issue.attachmentAdded', issueId: issue.id, attachmentId: id, uploadedBy: 'u_reporter', fileName: 'a.png', url: '/a.png', mimeType: 'image/png', sizeBytes: 1 });
      return id;
    },
    async detach(issue: Issue, attachmentId: string) {
      await repo.deleteAttachment(attachmentId);
      log({ type: 'issue.attachmentRemoved', issueId: issue.id, attachmentId });
    },
    async createBranch(issue: Issue) {
      const id = `br_${randomUUID()}`;
      await repo.insertBranch({ id, issueId: issue.id, gitRepoLinkId: 'repo_1', name: 'feature/x', url: 'fake://x', createdAt: at(), createdBy: 'u_reporter' });
      log({ type: 'issue.branchCreated', issueId: issue.id, branchId: id, gitRepoLinkId: 'repo_1', name: 'feature/x', url: 'fake://x' });
      return id;
    },
    async deleteBranch(issue: Issue, branchId: string) {
      await repo.deleteBranchFor(issue.id);
      log({ type: 'issue.branchDeleted', issueId: issue.id, branchId });
    },
    async deleteIssue(issue: Issue) {
      await repo.deleteCascade(issue.id);
      log({ type: 'issue.deleted', issueId: issue.id });
    },
  };

  return { audit, repo, log, createIssue, world, run, eventsDb, at, workspaceId };
}

const fields = (report: { findings: { field: string }[] }) => report.findings.map((f) => f.field);

describe('AuditService: a consistent system', () => {
  it('reports ok for an empty log', async () => {
    const { audit } = await boot();
    const report = await audit.run();
    expect(report).toMatchObject({ ok: true, eventsChecked: 0, issuesChecked: 0, sequenceGaps: [], findings: [] });
    expect(new Date(report.ranAt).toString()).not.toBe('Invalid Date');
  });

  it('counts the events and issues it replayed', async () => {
    const { audit, createIssue, world } = await boot();
    const a = await createIssue();
    await createIssue();
    await world.setStatus(a, 'st_done');
    const report = await audit.run();
    expect(report).toMatchObject({ ok: true, eventsChecked: 3, issuesChecked: 2 });
  });

  it('agrees with every tracked field after a long run of ordinary edits', async () => {
    const { audit, createIssue, world } = await boot();
    const issue = await createIssue();
    const other = await createIssue();

    await world.setStatus(issue, 'st_done');
    await world.setAssignees(issue, ['u_a', 'u_b']);
    await world.attachAgent(issue, 'agent_1');
    await world.attachAgent(issue, 'agent_1'); // attaching twice is a no-op on both sides
    await world.attachAgent(issue, 'agent_2');
    await world.detachAgent(issue, 'agent_1');
    await world.setSprint(issue, 'sprint_1');
    await world.setPriority(issue, 'highest');
    await world.setLabels(issue, ['l_1', 'l_2']);
    await world.setDueDate(issue, '2026-12-01');
    await world.logWork(issue, 600);
    await world.logWork(issue, 900);
    const att = await world.attach(issue);
    await world.attach(issue);
    await world.detach(issue, att);
    const branch = await world.createBranch(issue);
    await world.createBranch(other);
    await world.deleteBranch(other, 'whatever');
    void branch;
    await world.link(issue, other);

    const report = await audit.run();
    expect(report.findings).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('treats a cleared sprint and a cleared due date as "none", not as a mismatch', async () => {
    const { audit, createIssue, world } = await boot();
    const issue = await createIssue();
    await world.setSprint(issue, 'sprint_1');
    await world.setSprint(issue, undefined);
    await world.setDueDate(issue, '2026-12-01');
    await world.setDueDate(issue, undefined);
    expect((await audit.run()).findings).toEqual([]);
  });

  it('replays set-style fields with order-insensitive comparison', async () => {
    const { audit, createIssue, repo, log, at } = await boot();
    const issue = await createIssue();
    // Same members, different order, on each side.
    await repo.updateAssignees(issue.id, ['u_b', 'u_a'], at());
    log({ type: 'issue.assigneesChanged', issueId: issue.id, fromUserIds: [], toUserIds: ['u_a', 'u_b'] });
    await repo.updateFields(issue.id, { labelIds: ['l_2', 'l_1'] }, at());
    log({ type: 'issue.labelsChanged', issueId: issue.id, fromLabelIds: [], toLabelIds: ['l_1', 'l_2'] });
    expect((await audit.run()).ok).toBe(true);
  });

  it('seeds the expected state from the created event, so later events layer on top of it', async () => {
    const { audit, createIssue, world } = await boot();
    const issue = await createIssue({ assigneeIds: ['u_a'], sprintId: 'sprint_0', agentAssignments: ['agent_0'] });
    expect((await audit.run()).ok).toBe(true);
    await world.setSprint(issue, 'sprint_1');
    expect((await audit.run()).ok).toBe(true);
  });

  it('ignores issues that were loaded without events, such as seed data', async () => {
    const { audit, repo } = await boot();
    await seedIssue(repo, { reporterId: 'u_seed' });
    const report = await audit.run();
    expect(report).toMatchObject({ ok: true, issuesChecked: 0, eventsChecked: 0 });
  });
});

describe('AuditService: comments, links and deletion replay', () => {
  it('replays a reply-subtree cascade when a root comment is deleted', async () => {
    const { audit, createIssue, world, repo } = await boot();
    const issue = await createIssue();
    const root = await world.comment(issue);
    const reply = await world.comment(issue, root);
    await world.comment(issue, reply); // nested two deep
    const keeper = await world.comment(issue);
    await world.deleteComment(issue, root);

    expect((await repo.listCommentsFor(issue.id)).map((c) => c.id)).toEqual([keeper]);
    expect((await audit.run()).findings).toEqual([]);
  });

  it('drops a link from both sides once it is unlinked', async () => {
    const { audit, createIssue, world } = await boot();
    const a = await createIssue();
    const b = await createIssue();
    const link = await world.link(a, b);
    expect((await audit.run()).ok).toBe(true);
    await world.unlink(b, link); // the unlink event names only one side, the same link has to leave both
    expect((await audit.run()).ok).toBe(true);
  });

  it('expects a deleted issue to be gone, and the links that touched it to vanish from the other side too', async () => {
    const { audit, createIssue, world } = await boot();
    const a = await createIssue();
    const b = await createIssue();
    await world.link(a, b);
    await world.deleteIssue(a);
    // No `issue.unlinked` was emitted: the cascade removed the row, and the audit mirrors that for b.
    expect((await audit.run()).findings).toEqual([]);
  });
});

describe('AuditService: drift is reported', () => {
  /** Each case changes only the table (no event), so the log and the table now disagree. */
  const tampers: [string, string, (c: Awaited<ReturnType<typeof boot>>, issue: Issue) => Promise<void>][] = [
    ['statusId', 'status', async (c, i) => c.repo.updateStatus(i.id, 'st_done', c.at())],
    ['assigneeIds', 'assignees', async (c, i) => c.repo.updateAssignees(i.id, ['u_x'], c.at())],
    ['agentAssignments', 'agent attachments', async (c, i) => c.repo.assignAgent(i.id, 'agent_x', c.at())],
    ['sprintId', 'sprint', async (c, i) => c.repo.updateSprint(i.id, 'sprint_x', c.at())],
    ['loggedSeconds', 'logged time', async (c, i) => c.repo.insertWorklog({ id: 'wl_x', issueId: i.id, authorId: 'u', timeSpentSeconds: 60, startedAt: c.at() }, c.at())],
    ['priority', 'priority', async (c, i) => c.repo.updateFields(i.id, { priority: 'lowest' }, c.at())],
    ['labelIds', 'labels', async (c, i) => c.repo.updateFields(i.id, { labelIds: ['l_x'] }, c.at())],
    ['dueDate', 'due date', async (c, i) => c.repo.updateFields(i.id, { dueDate: '2030-01-01' }, c.at())],
    ['attachments', 'attachments', async (c, i) => c.repo.insertAttachment({ id: 'att_x', issueId: i.id, uploadedBy: 'u', fileName: 'f', mimeType: 'text/plain', sizeBytes: 1, url: '/f', createdAt: c.at() })],
    ['comments', 'comments', async (c, i) => c.repo.insertComment({ id: 'c_x', issueId: i.id, authorId: 'u', body: { format: 'richtext-v1', content: null, plainText: 'x' }, createdAt: c.at() })],
    ['links', 'links', async (c, i) => c.repo.insertLink(c.repo.buildLink('link_x', i.id, 'issue_elsewhere', 'blocks', c.at(), 'u'))],
  ];

  it.each(tampers)('flags a %s change that has no event (%s)', async (field, _label, tamper) => {
    const c = await boot();
    const issue = await c.createIssue();
    // Fields that are only compared when the log said something about them need that something first.
    if (field === 'priority') await c.world.setPriority(issue, 'medium');
    if (field === 'labelIds') await c.world.setLabels(issue, []);
    if (field === 'dueDate') await c.world.setDueDate(issue, '2026-01-01');

    await tamper(c, issue);

    const report = await c.audit.run();
    expect(report.ok).toBe(false);
    expect(fields(report)).toContain(field);
    expect(report.findings.every((f) => f.issueId === issue.id)).toBe(true);
  });

  it('flags a branch the log never created', async () => {
    const c = await boot();
    const issue = await c.createIssue();
    await c.repo.insertBranch({ id: 'br_x', issueId: issue.id, gitRepoLinkId: 'repo_1', name: 'n', url: 'u', createdAt: c.at(), createdBy: 'u' });
    // Nothing in the log mentions a branch, so there is nothing to compare against.
    expect(fields(await c.audit.run())).not.toContain('branch');

    // Once the log has spoken about branches (created, then deleted), a leftover row is drift.
    const other = await c.createIssue();
    await c.world.createBranch(other);
    await c.world.deleteBranch(other, 'br');
    await c.repo.insertBranch({ id: 'br_y', issueId: other.id, gitRepoLinkId: 'repo_1', name: 'n', url: 'u', createdAt: c.at(), createdBy: 'u' });
    const report = await c.audit.run();
    expect(report.findings.filter((f) => f.field === 'branch').map((f) => f.issueId)).toEqual([other.id]);
  });

  it('flags a branch the log created that has gone missing', async () => {
    const c = await boot();
    const issue = await c.createIssue();
    await c.world.createBranch(issue);
    await c.repo.deleteBranchFor(issue.id);
    expect(fields(await c.audit.run())).toContain('branch');
  });

  it('reports what was expected and what was found', async () => {
    const c = await boot();
    const issue = await c.createIssue({ statusId: 'st_todo' });
    await c.repo.updateStatus(issue.id, 'st_done', c.at());
    const report = await c.audit.run();
    expect(report.findings).toEqual([{ issueId: issue.id, field: 'statusId', expected: 'st_todo', actual: 'st_done' }]);
  });

  it('flags an issue the log says exists but the table has lost', async () => {
    const c = await boot();
    const issue = await c.createIssue();
    await c.repo.deleteCascade(issue.id); // removed outside the event path
    const report = await c.audit.run();
    expect(report.findings).toEqual([{ issueId: issue.id, field: 'existence', expected: 'present', actual: 'missing' }]);
    expect(report.ok).toBe(false);
  });

  it('flags an issue the log says was deleted but the table still has', async () => {
    const c = await boot();
    const issue = await c.createIssue();
    c.log({ type: 'issue.deleted', issueId: issue.id });
    const report = await c.audit.run();
    expect(report.findings).toEqual([{ issueId: issue.id, field: 'existence', expected: 'deleted', actual: 'present' }]);
  });

  it('reports several problems on one issue together', async () => {
    const c = await boot();
    const issue = await c.createIssue();
    await c.repo.updateStatus(issue.id, 'st_done', c.at());
    await c.repo.updateSprint(issue.id, 'sprint_x', c.at());
    const report = await c.audit.run();
    expect(fields(report).sort()).toEqual(['sprintId', 'statusId']);
  });

  it('checks every issue the log describes, not just the first', async () => {
    const c = await boot();
    const fine = await c.createIssue();
    const broken = await c.createIssue();
    await c.repo.updateStatus(broken.id, 'st_done', c.at());
    const report = await c.audit.run();
    expect(report.issuesChecked).toBe(2);
    expect(report.findings.map((f) => f.issueId)).toEqual([broken.id]);
    expect(report.findings.some((f) => f.issueId === fine.id)).toBe(false);
  });
});

describe('AuditService: sequence integrity', () => {
  it('reports the sequence numbers that skip ahead', async () => {
    const c = await boot();
    await c.createIssue();
    await c.createIssue();
    await c.createIssue();
    // Punch a hole: events were 1,2,3 and become 1,2,9, so 9 is where the +1 rule broke.
    c.run(c.eventsDb, `UPDATE events SET sequence = 9 WHERE sequence = 3`);
    const report = await c.audit.run();
    expect(report.sequenceGaps).toEqual([9]);
    expect(report.ok).toBe(false);
  });

  it('is ok with contiguous sequences even when they do not start at 1', async () => {
    const c = await boot();
    await c.createIssue();
    await c.createIssue();
    c.run(c.eventsDb, `UPDATE events SET sequence = sequence + 100`);
    expect((await c.audit.run()).sequenceGaps).toEqual([]);
  });

  it('fails an otherwise matching system when only the sequence is broken', async () => {
    const c = await boot();
    await c.createIssue();
    await c.createIssue();
    c.run(c.eventsDb, `UPDATE events SET sequence = 5 WHERE sequence = 2`);
    const report = await c.audit.run();
    expect(report.findings).toEqual([]);
    expect(report.ok).toBe(false);
  });
});
