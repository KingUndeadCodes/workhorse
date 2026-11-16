import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { EventPayload, Issue } from '../src/domain';
import { createTestEngine, seedIssue, seedWorkspace } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

async function boot() {
  const { db, run, eventsDb } = await import('../src/db/core');
  const workspaceId = await seedWorkspace(db);
  const t = createTestEngine(db);
  const { StatsService } = await import('../src/services/StatsService');
  const { appendEvent } = await import('../src/eventLog');
  const stats = new StatsService(t.workspaceRepo, t.issueRepo);

  /** Appends an event and back-dates it, so a test can place it at any point in the past. */
  const logAt = (msAgo: number, payload: EventPayload, subject = 'issue') => {
    const event = appendEvent({ actor: { kind: 'system' }, subject: { type: subject as 'issue', id: 'issueId' in payload ? (payload.issueId as string) : 'x' }, payload }, `evt_${randomUUID()}`, workspaceId);
    run(eventsDb, `UPDATE events SET occurred_at = ? WHERE id = ?`, [new Date(Date.now() - msAgo).toISOString(), event.id]);
  };
  const issue = (overrides: Partial<Issue> = {}) => seedIssue(t.issueRepo, { reporterId: 'u', ...overrides });
  const worklog = (issueId: string, msAgo: number, seconds: number) =>
    t.issueRepo.insertWorklog({ id: `wl_${randomUUID()}`, issueId, authorId: 'u', timeSpentSeconds: seconds, startedAt: new Date(Date.now() - msAgo).toISOString() }, new Date().toISOString());
  return { stats, logAt, issue, worklog };
}

describe('StatsService', () => {
  it('returns three windows with their full run of empty buckets when nothing has happened', async () => {
    const { stats } = await boot();
    const report = await stats.run();
    expect(new Date(report.computedAt).toString()).not.toBe('Invalid Date');
    expect(report.windows['24h'].timeSpentBuckets).toHaveLength(24);
    expect(report.windows['1w'].timeSpentBuckets).toHaveLength(7);
    expect(report.windows['30d'].timeSpentBuckets).toHaveLength(30);
    for (const w of ['24h', '1w', '30d'] as const) {
      expect(report.windows[w].mostActiveTickets).toEqual([]);
      expect(report.windows[w].totalSecondsLogged).toBe(0);
      expect(report.windows[w].timeSpentBuckets.every((b) => b.totalSeconds === 0)).toBe(true);
    }
  });

  it('lists buckets oldest first, ending with the current one, evenly spaced', async () => {
    const { stats } = await boot();
    const { windows } = await stats.run();
    const starts = windows['24h'].timeSpentBuckets.map((b) => new Date(b.bucketStart).getTime());
    expect(starts.every((s, i) => i === 0 || s - starts[i - 1] === HOUR)).toBe(true);
    expect(Date.now() - starts[starts.length - 1]).toBeLessThan(HOUR);
    const daily = windows['30d'].timeSpentBuckets.map((b) => new Date(b.bucketStart).getTime());
    expect(daily[1] - daily[0]).toBe(DAY);
  });

  it('counts logged time inside each window only, and adds it up', async () => {
    const { stats, issue, worklog } = await boot();
    const i = await issue();
    await worklog(i.id, 2 * HOUR, 600); // in every window
    await worklog(i.id, 3 * DAY, 900); // in 1w and 30d
    await worklog(i.id, 20 * DAY, 1200); // in 30d only
    await worklog(i.id, 40 * DAY, 99999); // in none
    const { windows } = await stats.run();
    expect(windows['24h'].totalSecondsLogged).toBe(600);
    expect(windows['1w'].totalSecondsLogged).toBe(1500);
    expect(windows['30d'].totalSecondsLogged).toBe(2700);
    expect(windows['30d'].timeSpentBuckets.reduce((n, b) => n + b.totalSeconds, 0)).toBe(2700);
  });

  it('puts time from the same hour in one bucket', async () => {
    const { stats, issue, worklog } = await boot();
    const i = await issue();
    await worklog(i.id, 90 * 1000, 100);
    await worklog(i.id, 60 * 1000, 200);
    const { windows } = await stats.run();
    const filled = windows['24h'].timeSpentBuckets.filter((b) => b.totalSeconds > 0);
    expect(filled.length).toBeGreaterThan(0);
    expect(filled.reduce((n, b) => n + b.totalSeconds, 0)).toBe(300);
  });

  it('ranks the most active tickets by events in the window, with their details', async () => {
    const { stats, issue, logAt } = await boot();
    const busy = await issue({ title: 'Busy' });
    const quiet = await issue({ title: 'Quiet' });
    for (let n = 0; n < 3; n++) logAt(HOUR, { type: 'issue.priorityChanged', issueId: busy.id, fromPriority: 'low', toPriority: 'high' });
    logAt(HOUR, { type: 'issue.priorityChanged', issueId: quiet.id, fromPriority: 'low', toPriority: 'high' });
    const { windows } = await stats.run();
    expect(windows['24h'].mostActiveTickets).toEqual([
      { issueId: busy.id, issueKey: busy.key, issueTitle: 'Busy', projectId: busy.projectId, eventCount: 3 },
      { issueId: quiet.id, issueKey: quiet.key, issueTitle: 'Quiet', projectId: quiet.projectId, eventCount: 1 },
    ]);
  });

  it('only counts an event in the windows that reach back to it', async () => {
    const { stats, issue, logAt } = await boot();
    const i = await issue();
    logAt(3 * DAY, { type: 'issue.priorityChanged', issueId: i.id, fromPriority: 'low', toPriority: 'high' });
    const { windows } = await stats.run();
    expect(windows['24h'].mostActiveTickets).toEqual([]);
    expect(windows['1w'].mostActiveTickets.map((t) => t.eventCount)).toEqual([1]);
    expect(windows['30d'].mostActiveTickets.map((t) => t.eventCount)).toEqual([1]);
  });

  it('counts a comment once, not once more per person mentioned in it', async () => {
    const { stats, issue, logAt } = await boot();
    const i = await issue();
    logAt(HOUR, { type: 'comment.created', commentId: 'c1', issueId: i.id, authorId: 'u', body: 'hi @a @b' }, 'comment');
    logAt(HOUR, { type: 'comment.mentioned', commentId: 'c1', issueId: i.id, authorId: 'u', mentionedUserId: 'a', body: 'hi' }, 'comment');
    logAt(HOUR, { type: 'comment.mentioned', commentId: 'c1', issueId: i.id, authorId: 'u', mentionedUserId: 'b', body: 'hi' }, 'comment');
    const { windows } = await stats.run();
    expect(windows['24h'].mostActiveTickets.map((t) => t.eventCount)).toEqual([1]);
  });

  it('ignores events that are not about an issue, and tickets that no longer exist', async () => {
    const { stats, issue, logAt } = await boot();
    const kept = await issue();
    logAt(HOUR, { type: 'issue.priorityChanged', issueId: kept.id, fromPriority: 'low', toPriority: 'high' });
    logAt(HOUR, { type: 'sprint.started', sprintId: 'sprint_1' }, 'sprint');
    logAt(HOUR, { type: 'issue.priorityChanged', issueId: 'issue_deleted', fromPriority: 'low', toPriority: 'high' });
    const { windows } = await stats.run();
    expect(windows['24h'].mostActiveTickets.map((t) => t.issueId)).toEqual([kept.id]);
  });

  it('keeps only the ten most active tickets', async () => {
    const { stats, issue, logAt } = await boot();
    for (let n = 0; n < 12; n++) {
      const i = await issue();
      for (let k = 0; k <= n; k++) logAt(HOUR, { type: 'issue.priorityChanged', issueId: i.id, fromPriority: 'low', toPriority: 'high' });
    }
    const { windows } = await stats.run();
    const counts = windows['24h'].mostActiveTickets.map((t) => t.eventCount);
    expect(counts).toHaveLength(10);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
    expect(counts[0]).toBe(12);
  });
});
