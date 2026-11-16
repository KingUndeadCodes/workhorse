import { describe, expect, it, vi } from 'vitest';
import { bootApi, seedIssue } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

async function boot() {
  const api = await bootApi();
  const me = await api.actor('member');
  const link = (fromId: string, type: string, toId: string) => me.call('POST', `/issues/${fromId}/links`, { type, targetIssueId: toId });
  const a = await seedIssue(api.container.issueRepo, { reporterId: me.user.id });
  const b = await seedIssue(api.container.issueRepo, { reporterId: me.user.id });
  return { link, a, b, container: api.container };
}

describe('POST /api/issues/:id/links', () => {
  it('creates a link, and refuses the identical one again with a 409 instead of a second row', async () => {
    const { link, a, b, container } = await boot();
    expect((await link(a.id, 'blocks', b.id)).status).toBe(201);
    const again = await link(a.id, 'blocks', b.id);
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: string }).error).toMatch(/already linked/);
    expect(await container.issueRepo.listLinksFor(a.id)).toHaveLength(1);
  });

  it('treats the reverse of a directional link as a different fact (A blocks B, B blocks A)', async () => {
    const { link, a, b } = await boot();
    expect((await link(a.id, 'blocks', b.id)).status).toBe(201);
    expect((await link(b.id, 'blocks', a.id)).status).toBe(201);
  });

  it('allows the same pair with a different type', async () => {
    const { link, a, b } = await boot();
    expect((await link(a.id, 'blocks', b.id)).status).toBe(201);
    expect((await link(a.id, 'relatesTo', b.id)).status).toBe(201);
  });

  it('treats "relates to" as having no direction, so the reverse pairing is a duplicate', async () => {
    const { link, a, b } = await boot();
    expect((await link(a.id, 'relatesTo', b.id)).status).toBe(201);
    expect((await link(b.id, 'relatesTo', a.id)).status).toBe(409);
  });

  it('rejects an unknown link type and a self-link', async () => {
    const { link, a, b } = await boot();
    expect((await link(a.id, 'nonsense', b.id)).status).toBe(400);
    expect((await link(a.id, 'blocks', a.id)).status).toBe(400);
  });
});
