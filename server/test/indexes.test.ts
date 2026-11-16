import { describe, expect, it } from 'vitest';
import { seedIssue, seedWorkspace, createTestEngine } from './helpers';

/**
 * The lookups below happen on every request or on every audit/stats run. Without an index each one scans its whole table, so
 * the cost of a single request would grow with the size of the workspace. These guard the indexes (and the queries that rely
 * on them) rather than any timing.
 */
describe('database indexes', () => {
  async function indexed(table: string, db: 'state' | 'events'): Promise<string[]> {
    const core = await import('../src/db/core');
    const database = db === 'state' ? core.stateDb : core.eventsDb;
    const names = core.all<{ name: string }>(database, `PRAGMA index_list('${table}')`).map((r) => r.name);
    const columns: string[] = [];
    for (const name of names) columns.push(core.all<{ name: string }>(database, `PRAGMA index_info('${name}')`).map((c) => c.name).join(','));
    return columns;
  }

  it.each([
    ['issues', 'state', ['project_id', 'status_id', 'parent_id']],
    ['issue_links', 'state', ['source_issue_id', 'target_issue_id']],
    ['comments', 'state', ['issue_id', 'parent_comment_id']],
    ['worklogs', 'state', ['issue_id']],
    ['attachments', 'state', ['issue_id']],
    ['branches', 'state', ['issue_id']],
    ['agent_runs', 'state', ['issue_id']],
    ['events', 'events', ['issue_id,sequence', 'workspace_id,occurred_at', 'workspace_id,sequence']],
  ] as const)('%s is indexed for the lookups made on it', async (table, db, columns) => {
    const found = await indexed(table, db);
    for (const column of columns) expect(found, `${table}(${column})`).toContain(column);
  });
});

describe('queries that depend on those indexes and on batching', () => {
  it('reads only the worklogs that started since a time', async () => {
    const { db } = await import('../src/db/core');
    await seedWorkspace(db);
    const { issueRepo } = createTestEngine(db);
    const issue = await seedIssue(issueRepo, { reporterId: 'u' });
    for (const [id, startedAt] of [['old', '2026-01-01T00:00:00.000Z'], ['edge', '2026-02-01T00:00:00.000Z'], ['new', '2026-03-01T00:00:00.000Z']]) {
      await issueRepo.insertWorklog({ id, issueId: issue.id, authorId: 'u', timeSpentSeconds: 60, startedAt }, startedAt);
    }
    expect((await issueRepo.listWorklogsSince('2026-02-01T00:00:00.000Z')).map((w) => w.id)).toEqual(['edge', 'new']);
  });

  it('fetches several issues by id, ignoring ids that do not exist, and nothing for an empty list', async () => {
    const { db } = await import('../src/db/core');
    await seedWorkspace(db);
    const { issueRepo } = createTestEngine(db);
    const a = await seedIssue(issueRepo, { reporterId: 'u' });
    const b = await seedIssue(issueRepo, { reporterId: 'u' });
    await seedIssue(issueRepo, { reporterId: 'u' });
    expect((await issueRepo.getMany([a.id, b.id, 'nope'])).map((i) => i.id).sort()).toEqual([a.id, b.id].sort());
    expect(await issueRepo.getMany([])).toEqual([]);
  });

  it('finds a person\'s open issues without being fooled by look-alike ids, ordered newest update first', async () => {
    const { db } = await import('../src/db/core');
    await seedWorkspace(db);
    const { issueRepo } = createTestEngine(db);
    const older = await seedIssue(issueRepo, { reporterId: 'u', assigneeIds: ['u_ab'], updatedAt: '2026-01-01T00:00:00.000Z', statusId: 'st_todo' });
    const newer = await seedIssue(issueRepo, { reporterId: 'u', assigneeIds: ['u_x', 'u_ab'], updatedAt: '2026-02-01T00:00:00.000Z', statusId: 'st_todo' });
    await seedIssue(issueRepo, { reporterId: 'u', assigneeIds: ['u_abc'], statusId: 'st_todo' }); // contains "u_ab" as text, but is someone else
    await seedIssue(issueRepo, { reporterId: 'u', assigneeIds: ['u_axb'], statusId: 'st_todo' }); // "_" must not act as a wildcard
    await seedIssue(issueRepo, { reporterId: 'u', assigneeIds: ['u_ab'], statusId: 'st_done' }); // finished
    expect((await issueRepo.listAssignedTo('u_ab', ['st_done'])).map((i) => i.id)).toEqual([newer.id, older.id]);
    expect((await issueRepo.listAssignedTo('u_ab', [])).length).toBe(3);
    // An issue with no status still counts as open.
    await db.updateTable('issues').set({ status_id: null }).where('id', '=', older.id).execute();
    expect((await issueRepo.listAssignedTo('u_ab', ['st_done'])).map((i) => i.id)).toContain(older.id);
  });

  it('returns every link, comment, attachment and branch in one go', async () => {
    const { db } = await import('../src/db/core');
    await seedWorkspace(db);
    const { issueRepo } = createTestEngine(db);
    const a = await seedIssue(issueRepo, { reporterId: 'u' });
    const b = await seedIssue(issueRepo, { reporterId: 'u' });
    await issueRepo.insertLink(issueRepo.buildLink('l1', a.id, b.id, 'blocks', '', 'u'));
    await issueRepo.insertComment({ id: 'c1', issueId: a.id, authorId: 'u', body: { format: 'richtext-v1', content: null, plainText: 'x' }, createdAt: '' });
    await issueRepo.insertAttachment({ id: 'at1', issueId: b.id, uploadedBy: 'u', fileName: 'f', mimeType: 'text/plain', sizeBytes: 1, url: '/f', createdAt: '' });
    await issueRepo.insertBranch({ id: 'br1', issueId: a.id, gitRepoLinkId: 'g', name: 'n', url: 'u', createdAt: '', createdBy: 'u' });
    expect((await issueRepo.listAllLinks()).map((l) => l.id)).toEqual(['l1']);
    expect((await issueRepo.listAllComments()).map((c) => c.id)).toEqual(['c1']);
    expect((await issueRepo.listAllAttachments()).map((x) => x.id)).toEqual(['at1']);
    expect((await issueRepo.listAllBranches()).map((x) => x.issueId)).toEqual([a.id]);
  });
});
