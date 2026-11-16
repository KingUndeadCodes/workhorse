import { describe, expect, it, vi } from 'vitest';
import { bootApi } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

type J = Record<string, any>;
const json = async (r: Response) => (await r.json()) as J;

describe('creating webhooks', () => {
  it('stores a subscription, returns its secret once, and never lists the secret again', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const res = await me.call('POST', '/webhooks', { targetUrl: ' https://hooks.example.com/in ', eventFilter: '*' });
    expect(res.status).toBe(201);
    const created = await json(res);
    expect(created).toMatchObject({ targetUrl: 'https://hooks.example.com/in', enabled: true, eventFilter: '*', createdBy: me.user.id });
    expect(created.secret).toMatch(/^[0-9a-f]{48}$/);

    const list = (await json(await me.call('GET', '/webhooks'))) as unknown as J[];
    expect(list).toHaveLength(1);
    expect(list[0].secret).toBeUndefined();
  });

  it('needs a target, refuses guests, and refuses unsafe targets with a reason', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const guest = await actor('guest');
    expect((await me.call('POST', '/webhooks', { targetUrl: '  ', eventFilter: '*' })).status).toBe(400);
    expect((await guest.call('POST', '/webhooks', { targetUrl: 'https://a.example.com', eventFilter: '*' })).status).toBe(403);

    for (const [url, why] of [
      ['not a url', /valid URL/],
      ['http://example.com/x', /https/],
      ['https://user:pw@example.com/x', /credentials/],
      ['https://localhost/x', /local or internal/],
      ['https://10.0.0.5/x', /private or internal/],
      ['https://169.254.169.254/latest', /private or internal/],
    ] as const) {
      const res = await me.call('POST', '/webhooks', { targetUrl: url, eventFilter: '*' });
      expect(res.status, url).toBe(400);
      expect((await json(res)).error).toMatch(why);
    }
  });
});

describe('editing and deleting webhooks', () => {
  async function one() {
    const api = await bootApi();
    const me = await api.actor();
    const hook = await json(await me.call('POST', '/webhooks', { targetUrl: 'https://hooks.example.com/in', eventFilter: ['issue.created'] }));
    return { ...api, me, hook };
  }

  it('toggles and retargets a hook, without exposing the secret', async () => {
    const { me, hook } = await one();
    const res = await me.call('PATCH', `/webhooks/${hook.id}`, { enabled: false, targetUrl: 'https://other.example.com/x' });
    const body = await json(res);
    expect(body).toMatchObject({ enabled: false, targetUrl: 'https://other.example.com/x' });
    expect(body.secret).toBeUndefined();
  });

  it('validates a new target, 404s for an unknown hook, and refuses guests', async () => {
    const { me, hook, actor } = await one();
    const guest = await actor('guest');
    expect((await me.call('PATCH', `/webhooks/${hook.id}`, { targetUrl: 'http://insecure.example.com' })).status).toBe(400);
    expect((await me.call('PATCH', '/webhooks/nope', { enabled: false })).status).toBe(404);
    expect((await guest.call('PATCH', `/webhooks/${hook.id}`, { enabled: false })).status).toBe(403);
    expect((await guest.call('DELETE', `/webhooks/${hook.id}`)).status).toBe(403);
  });

  it('deletes a hook along with its delivery history', async () => {
    const { me, hook, container, workspaceId } = await one();
    await container.webhookDeliveryRepo.create({ id: 'd1', webhookId: hook.id, eventId: 'e1', eventType: 'issue.created', status: 'success', statusCode: 200, createdAt: new Date().toISOString() });
    expect((await me.call('DELETE', `/webhooks/${hook.id}`)).status).toBe(200);
    expect(((await json(await me.call('GET', '/webhooks'))) as unknown as J[])).toHaveLength(0);
    expect((await json(await me.call('GET', `/webhooks/${hook.id}/deliveries`))).deliveries).toEqual([]);
    void workspaceId;
  });
});

describe('delivery history', () => {
  it('pages through attempts, most recent first, with clamped parameters', async () => {
    const { actor, container } = await bootApi();
    const me = await actor();
    const hook = await json(await me.call('POST', '/webhooks', { targetUrl: 'https://hooks.example.com/in', eventFilter: '*' }));
    for (let i = 0; i < 5; i++) {
      await container.webhookDeliveryRepo.create({
        id: `d${i}`, webhookId: hook.id, eventId: `e${i}`, eventType: 'issue.created', status: i % 2 ? 'failure' : 'success',
        statusCode: i % 2 ? 500 : 200, error: i % 2 ? 'boom' : undefined, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
      });
    }
    const first = await json(await me.call('GET', `/webhooks/${hook.id}/deliveries?limit=2`));
    expect(first.deliveries.map((d: J) => d.id)).toEqual(['d4', 'd3']);
    expect(first.hasMore).toBe(true);
    const last = await json(await me.call('GET', `/webhooks/${hook.id}/deliveries?limit=2&offset=4`));
    expect(last.deliveries.map((d: J) => d.id)).toEqual(['d0']);
    expect(last.hasMore).toBe(false);
    expect((await json(await me.call('GET', `/webhooks/${hook.id}/deliveries?limit=abc&offset=-3`))).deliveries).toHaveLength(5);
    expect((await json(await me.call('GET', `/webhooks/${hook.id}/deliveries?limit=0`))).deliveries).toHaveLength(1);
  });
});
