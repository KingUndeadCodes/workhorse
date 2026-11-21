import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootApi } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

afterEach(() => vi.restoreAllMocks());

describe('errors that escape a route handler', () => {
  it('answers a body that is not valid JSON with a 400 and a JSON error, not a 500', async () => {
    const { app } = await bootApi();
    const res = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad json' });
    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual({ error: 'Request body is not valid JSON' });
  });

  it('answers an unexpected failure with a JSON 500 that does not leak the cause, and logs it', async () => {
    const { actor, container } = await bootApi();
    const me = await actor('member');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(container.webhookRepo, 'list').mockRejectedValue(new Error('disk on fire: /secret/path'));
    const res = await me.call('GET', '/webhooks');
    expect(res.status).toBe(500);
    expect(res.headers.get('content-type')).toContain('application/json');
    const body = (await res.json()) as { error: string };
    expect(body).toEqual({ error: 'Internal server error' });
    expect(log).toHaveBeenCalled();
  });

  it('still reports expected failures with their own status and message', async () => {
    const { actor } = await bootApi();
    const guest = await actor('guest');
    const res = await guest.call('POST', '/webhooks', { targetUrl: 'https://hooks.example.org/x', eventFilter: '*' });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBeTruthy();
  });
});
