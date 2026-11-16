import { describe, expect, it, vi } from 'vitest';
import { bootApi } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

type J = Record<string, any>;
const json = async (r: Response) => (await r.json()) as J;

describe('PATCH /api/workspace/features', () => {
  it('lets an owner or admin switch modules on and off, keeping the flags they did not mention', async () => {
    const { actor } = await bootApi();
    const admin = await actor('admin');
    const before = (await json(await admin.call('PATCH', '/workspace/features', {}))).featureFlags;
    const res = await admin.call('PATCH', '/workspace/features', { agents: false, webhooks: false });
    expect(res.status).toBe(200);
    const flags = (await json(res)).featureFlags;
    expect(flags).toMatchObject({ agents: false, webhooks: false });
    expect(flags.insights).toBe(before.insights);
  });

  it('refuses members and guests', async () => {
    const { actor } = await bootApi();
    expect((await (await actor('member')).call('PATCH', '/workspace/features', { agents: false })).status).toBe(403);
    expect((await (await actor('guest')).call('PATCH', '/workspace/features', { agents: false })).status).toBe(403);
  });

  it('rejects unknown flags, non-boolean values and non-object bodies', async () => {
    const { actor } = await bootApi();
    const admin = await actor('admin');
    expect((await json(await admin.call('PATCH', '/workspace/features', { teleport: true }))).error).toMatch(/Unknown feature "teleport"/);
    expect((await json(await admin.call('PATCH', '/workspace/features', { agents: 'yes' }))).error).toMatch(/must be true or false/);
    expect((await admin.call('PATCH', '/workspace/features', [true])).status).toBe(400);
    const notJson = await admin.call('PATCH', '/workspace/features', undefined);
    expect(notJson.status).toBe(400);
  });
});

describe('members and roles', () => {
  it('lists the workspace members', async () => {
    const { actor } = await bootApi();
    const owner = await actor('owner');
    await actor('member');
    const members = (await json(await owner.call('GET', '/workspace-members'))) as unknown as J[];
    expect(members).toHaveLength(2);
  });

  it('lets an admin change a role, but only to a valid one', async () => {
    const { actor } = await bootApi();
    const admin = await actor('admin');
    const member = await actor('member');
    expect((await json(await admin.call('PATCH', `/workspace-members/${member.user.id}`, { role: 'guest' }))).role).toBe('guest');
    expect((await admin.call('PATCH', `/workspace-members/${member.user.id}`, { role: 'emperor' })).status).toBe(400);
    expect((await admin.call('PATCH', '/workspace-members/nobody', { role: 'guest' })).status).toBe(404);
  });

  it('refuses role changes from plain members', async () => {
    const { actor } = await bootApi();
    const member = await actor('member');
    const other = await actor('member');
    expect((await member.call('PATCH', `/workspace-members/${other.user.id}`, { role: 'admin' })).status).toBe(403);
  });

  it('only lets an owner grant ownership, so an admin cannot promote themselves', async () => {
    const { actor } = await bootApi();
    const owner = await actor('owner');
    const admin = await actor('admin');
    const escalate = await admin.call('PATCH', `/workspace-members/${admin.user.id}`, { role: 'owner' });
    expect(escalate.status).toBe(403);
    expect((await json(escalate)).error).toMatch(/Only an owner/);
    expect((await owner.call('PATCH', `/workspace-members/${admin.user.id}`, { role: 'owner' })).status).toBe(200);
  });

  it('never leaves the workspace without an owner', async () => {
    const { actor } = await bootApi();
    const owner = await actor('owner');
    const demote = await owner.call('PATCH', `/workspace-members/${owner.user.id}`, { role: 'member' });
    expect(demote.status).toBe(400);
    expect((await json(demote)).error).toMatch(/last owner/);

    // With a second owner, the first can step down.
    const second = await actor('owner');
    expect((await owner.call('PATCH', `/workspace-members/${owner.user.id}`, { role: 'admin' })).status).toBe(200);
    // ...and now the remaining one cannot.
    expect((await second.call('PATCH', `/workspace-members/${second.user.id}`, { role: 'member' })).status).toBe(400);
  });

  it('removes a member, but not yourself and not the last owner', async () => {
    const { actor } = await bootApi();
    const owner = await actor('owner');
    const member = await actor('member');
    expect((await owner.call('DELETE', `/workspace-members/${owner.user.id}`)).status).toBe(400); // yourself
    expect((await owner.call('DELETE', `/workspace-members/${member.user.id}`)).status).toBe(200);
    expect((await owner.call('DELETE', `/workspace-members/${member.user.id}`)).status).toBe(404);
    expect(((await json(await owner.call('GET', '/workspace-members'))) as unknown as J[]).map((m) => m.userId)).toEqual([owner.user.id]);
  });

  it('refuses to remove the last owner even when an admin asks', async () => {
    const { actor } = await bootApi();
    const owner = await actor('owner');
    const admin = await actor('admin');
    const res = await admin.call('DELETE', `/workspace-members/${owner.user.id}`);
    expect(res.status).toBe(400);
    expect((await json(res)).error).toMatch(/last owner/);
  });

  it('refuses removals from non-admins', async () => {
    const { actor } = await bootApi();
    const member = await actor('member');
    const other = await actor('member');
    expect((await member.call('DELETE', `/workspace-members/${other.user.id}`)).status).toBe(403);
  });
});

describe('invites', () => {
  it('lets an admin pre-approve an email, normalised, and list and revoke it', async () => {
    const { actor } = await bootApi();
    const admin = await actor('admin');
    const res = await admin.call('POST', '/workspace-invites', { email: '  New.Person@Example.COM ', role: 'member' });
    expect(res.status).toBe(201);
    const invite = await json(res);
    expect(invite).toMatchObject({ email: 'new.person@example.com', role: 'member', invitedBy: admin.user.id });

    expect(((await json(await admin.call('GET', '/workspace-invites'))) as unknown as J[]).map((i) => i.id)).toEqual([invite.id]);
    expect((await admin.call('DELETE', `/workspace-invites/${invite.id}`)).status).toBe(200);
    expect(((await json(await admin.call('GET', '/workspace-invites'))) as unknown as J[])).toHaveLength(0);
  });

  it('validates the email and role', async () => {
    const { actor } = await bootApi();
    const admin = await actor('admin');
    expect((await admin.call('POST', '/workspace-invites', { email: 'nope', role: 'member' })).status).toBe(400);
    expect((await admin.call('POST', '/workspace-invites', { role: 'member' })).status).toBe(400);
    expect((await admin.call('POST', '/workspace-invites', { email: 'a@b.co', role: 'emperor' })).status).toBe(400);
    expect((await admin.call('POST', '/workspace-invites', { email: 'a@b.co' })).status).toBe(400);
  });

  it('refuses duplicates and emails that already have an account', async () => {
    const { actor } = await bootApi();
    const admin = await actor('admin');
    const member = await actor('member');
    await admin.call('POST', '/workspace-invites', { email: 'x@example.com', role: 'member' });
    expect((await admin.call('POST', '/workspace-invites', { email: 'X@example.com', role: 'guest' })).status).toBe(409);
    const existing = await admin.call('POST', '/workspace-invites', { email: member.user.email, role: 'member' });
    expect(existing.status).toBe(409);
    expect((await json(existing)).error).toMatch(/already has an account/);
  });

  it('only lets an owner invite another owner', async () => {
    const { actor } = await bootApi();
    const owner = await actor('owner');
    const admin = await actor('admin');
    expect((await admin.call('POST', '/workspace-invites', { email: 'o@example.com', role: 'owner' })).status).toBe(403);
    expect((await owner.call('POST', '/workspace-invites', { email: 'o@example.com', role: 'owner' })).status).toBe(201);
  });

  it('keeps invites away from non-admins', async () => {
    const { actor } = await bootApi();
    const member = await actor('member');
    expect((await member.call('GET', '/workspace-invites')).status).toBe(403);
    expect((await member.call('POST', '/workspace-invites', { email: 'a@b.co', role: 'member' })).status).toBe(403);
    expect((await member.call('DELETE', '/workspace-invites/x')).status).toBe(403);
  });
});
