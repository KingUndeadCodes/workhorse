import { describe, expect, it, vi } from 'vitest';
import { bootApi, seedIssue } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

type J = Record<string, any>;
const json = async (r: Response) => (await r.json()) as J;

describe('labels', () => {
  it('creates, lists and deletes labels, and needs a name', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    expect((await me.call('POST', '/labels', { name: '  ' })).status).toBe(400);
    const res = await me.call('POST', '/labels', { name: ' bug ', color: '#f00' });
    expect(res.status).toBe(201);
    const label = await json(res);
    expect(label).toMatchObject({ name: 'bug', color: '#f00' });
    expect(((await json(await me.call('GET', '/labels'))) as unknown as J[]).map((l) => l.name)).toEqual(['bug']);
    expect((await me.call('DELETE', `/labels/${label.id}`)).status).toBe(200);
    expect(((await json(await me.call('GET', '/labels'))) as unknown as J[])).toHaveLength(0);
  });

  it('removes a deleted label from every issue that carried it, and leaves the others', async () => {
    const { actor, container } = await bootApi();
    const me = await actor();
    const keep = await container.catalogRepo.createLabel('keep');
    const drop = await container.catalogRepo.createLabel('drop');
    const issue = await seedIssue(container.issueRepo, { reporterId: me.user.id, labelIds: [keep.id, drop.id] });
    const untouched = await seedIssue(container.issueRepo, { reporterId: me.user.id, labelIds: [keep.id] });

    await me.call('DELETE', `/labels/${drop.id}`);
    expect((await container.issueRepo.get(issue.id))?.labelIds).toEqual([keep.id]);
    expect((await container.issueRepo.get(untouched.id))?.labelIds).toEqual([keep.id]);
  });
});

describe('custom fields', () => {
  const body = (overrides: J = {}) => ({ key: 'severity', name: 'Severity', type: 'select', options: [{ id: 'low', label: 'Low' }], scope: {}, isRequired: false, ...overrides });

  it('creates a field with a server-chosen id and workspace', async () => {
    const { actor, workspaceId } = await bootApi();
    const me = await actor();
    const res = await me.call('POST', '/fields', body({ id: 'hijack', workspaceId: 'ws_other' }));
    expect(res.status).toBe(201);
    const field = await json(res);
    expect(field.id).toMatch(/^field_/);
    expect(field.workspaceId).toBe(workspaceId);
    expect(field).toMatchObject({ key: 'severity', name: 'Severity', type: 'select' });
  });

  it('needs a key and a name', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    expect((await me.call('POST', '/fields', body({ key: ' ' }))).status).toBe(400);
    expect((await me.call('POST', '/fields', body({ name: '' }))).status).toBe(400);
  });

  it('lists, edits and deletes fields, never letting an edit change the id or workspace', async () => {
    const { actor, workspaceId } = await bootApi();
    const me = await actor();
    const field = await json(await me.call('POST', '/fields', body()));
    expect(((await json(await me.call('GET', '/fields'))) as unknown as J[]).map((f) => f.id)).toEqual([field.id]);

    const updated = await json(await me.call('PATCH', `/fields/${field.id}`, { name: 'Impact', isRequired: true, id: 'x', workspaceId: 'ws_other', options: [{ id: 'hi', label: 'High' }] }));
    expect(updated).toMatchObject({ id: field.id, workspaceId, name: 'Impact', isRequired: true, options: [{ id: 'hi', label: 'High' }] });
    expect((await me.call('PATCH', '/fields/nope', { name: 'x' })).status).toBe(404);

    expect((await me.call('DELETE', `/fields/${field.id}`)).status).toBe(200);
    expect(((await json(await me.call('GET', '/fields'))) as unknown as J[])).toHaveLength(0);
  });
});
