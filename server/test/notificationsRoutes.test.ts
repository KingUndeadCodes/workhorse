import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Notification } from '../src/domain';
import { bootApi, seedIssue } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

type J = Record<string, any>;
const json = async (r: Response) => (await r.json()) as J;

async function boot() {
  const api = await bootApi();
  const me = await api.actor();
  const other = await api.actor();
  let tick = 0;
  /** A stored notification for `userId`; created_at counts up so "most recent first" is deterministic. */
  const notify = async (userId: string, overrides: Partial<Notification> = {}) => {
    const n: Notification = {
      id: `n_${randomUUID()}`,
      workspaceId: api.workspaceId,
      recipientUserId: userId,
      eventId: 'evt_gone',
      issueId: 'issue_gone',
      kind: 'commented',
      read: false,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, ++tick)).toISOString(),
      ...overrides,
    };
    return api.container.notificationRepo.create(n);
  };
  return { ...api, me, other, notify };
}

describe('GET /api/notifications', () => {
  it('returns the caller\'s own notifications, most recent first, and never anyone else\'s', async () => {
    const { me, other, notify } = await boot();
    const first = await notify(me.user.id);
    const second = await notify(me.user.id);
    await notify(other.user.id);
    const body = await json(await me.call('GET', '/notifications'));
    expect(body.notifications.map((n: J) => n.id)).toEqual([second.id, first.id]);
    expect(body.hasMore).toBe(false);
  });

  it('pages with limit and offset and says when more remain', async () => {
    const { me, notify } = await boot();
    for (let i = 0; i < 5; i++) await notify(me.user.id);
    const page1 = await json(await me.call('GET', '/notifications?limit=2'));
    expect(page1.notifications).toHaveLength(2);
    expect(page1.hasMore).toBe(true);
    const last = await json(await me.call('GET', '/notifications?limit=2&offset=4'));
    expect(last.notifications).toHaveLength(1);
    expect(last.hasMore).toBe(false);
  });

  it('clamps nonsense limits and offsets instead of failing', async () => {
    const { me, notify } = await boot();
    for (let i = 0; i < 3; i++) await notify(me.user.id);
    expect((await json(await me.call('GET', '/notifications?limit=0'))).notifications).toHaveLength(1); // min 1
    expect((await json(await me.call('GET', '/notifications?limit=abc&offset=-5'))).notifications).toHaveLength(3); // defaults
    expect((await json(await me.call('GET', '/notifications?limit=100000'))).notifications).toHaveLength(3); // capped, still fine
  });

  it('still lists a notification whose issue and event have since been deleted', async () => {
    const { me, notify } = await boot();
    const n = await notify(me.user.id, { issueId: 'issue_deleted', eventId: 'evt_deleted' });
    const body = await json(await me.call('GET', '/notifications'));
    expect(body.notifications).toHaveLength(1);
    expect(body.notifications[0].id).toBe(n.id);
  });

  it('adds context for a notification whose issue still exists', async () => {
    const { me, notify, container } = await boot();
    const issue = await seedIssue(container.issueRepo, { reporterId: me.user.id, title: 'Crash on save' });
    await notify(me.user.id, { issueId: issue.id });
    const body = await json(await me.call('GET', '/notifications'));
    expect(body.notifications[0]).toMatchObject({ issueId: issue.id, issueKey: issue.key, issueTitle: 'Crash on save' });
  });

  it('requires authentication', async () => {
    const { app } = await boot();
    expect((await app.request('/api/notifications')).status).toBe(401);
  });
});

describe('unread count and marking read', () => {
  it('counts only the caller\'s unread notifications', async () => {
    const { me, other, notify } = await boot();
    await notify(me.user.id);
    await notify(me.user.id, { read: true });
    await notify(other.user.id);
    expect(await json(await me.call('GET', '/notifications/unread-count'))).toEqual({ count: 1 });
  });

  it('marks one read, stamps readAt, and drops it from the count', async () => {
    const { me, notify } = await boot();
    const n = await notify(me.user.id);
    const res = await me.call('POST', `/notifications/${n.id}/read`);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.read).toBe(true);
    expect(body.readAt).toBeTruthy();
    expect((await json(await me.call('GET', '/notifications/unread-count'))).count).toBe(0);
  });

  it('marking an already-read notification read again keeps its original timestamp', async () => {
    const { me, notify } = await boot();
    const n = await notify(me.user.id);
    const once = await json(await me.call('POST', `/notifications/${n.id}/read`));
    const twice = await json(await me.call('POST', `/notifications/${n.id}/read`));
    expect(twice.readAt).toBe(once.readAt);
  });

  it('answers 404, not 403, for someone else\'s notification or an unknown id, and leaves it unread', async () => {
    const { me, other, notify } = await boot();
    const theirs = await notify(other.user.id);
    expect((await me.call('POST', `/notifications/${theirs.id}/read`)).status).toBe(404);
    expect((await me.call('POST', '/notifications/nope/read')).status).toBe(404);
    expect((await json(await other.call('GET', '/notifications/unread-count'))).count).toBe(1);
  });

  it('marks everything read in one call, for the caller only', async () => {
    const { me, other, notify } = await boot();
    await notify(me.user.id);
    await notify(me.user.id);
    await notify(other.user.id);
    expect((await me.call('POST', '/notifications/read-all')).status).toBe(200);
    expect((await json(await me.call('GET', '/notifications/unread-count'))).count).toBe(0);
    expect((await json(await other.call('GET', '/notifications/unread-count'))).count).toBe(1);
  });
});
