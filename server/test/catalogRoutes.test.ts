import { describe, expect, it, vi } from 'vitest';
import { bootApi, seedIssue } from './helpers';
import { PROJECT_COLORS } from '../src/domain';
import { backfillLabelColors } from '../src/db/schema';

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
    expect(label).toMatchObject({ name: 'bug', color: '#ff0000' }); // shorthand is stored as six digits, which a colour input can show
    expect(((await json(await me.call('GET', '/labels'))) as unknown as J[]).map((l) => l.name)).toEqual(['bug']);
    expect((await me.call('DELETE', `/labels/${label.id}`)).status).toBe(200);
    expect(((await json(await me.call('GET', '/labels'))) as unknown as J[])).toHaveLength(0);
  });

  it('gives a label with no colour the next palette colour, so labels are always colour-coded', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const first = await json(await me.call('POST', '/labels', { name: 'a' }));
    const second = await json(await me.call('POST', '/labels', { name: 'b' }));
    expect(first.color).toBe(PROJECT_COLORS[0]);
    expect(second.color).toBe(PROJECT_COLORS[1]);
  });

  it('stores a #rgb colour as #rrggbb on create and on edit', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const label = await json(await me.call('POST', '/labels', { name: 'x', color: '#0af' }));
    expect(label.color).toBe('#00aaff');
    expect(await json(await me.call('PATCH', `/labels/${label.id}`, { color: '#f80' }))).toMatchObject({ color: '#ff8800' });
  });

  it('does not let a guest create a label', async () => {
    const { actor } = await bootApi();
    const guest = await actor('guest');
    expect((await guest.call('POST', '/labels', { name: 'bug' })).status).toBe(403);
    expect((await (await actor()).call('POST', '/labels', { name: 'bug' })).status).toBe(201);
  });

  it('does not let a guest edit a label, but lets a member', async () => {
    const { actor } = await bootApi();
    const member = await actor('member');
    const guest = await actor('guest');
    const label = await json(await member.call('POST', '/labels', { name: 'bug', color: '#ff0000' }));
    const refused = await guest.call('PATCH', `/labels/${label.id}`, { color: '#00ff00' });
    expect(refused.status).toBe(403);
    expect(((await json(await member.call('GET', '/labels'))) as unknown as J[])[0].color).toBe('#ff0000');
    expect((await member.call('PATCH', `/labels/${label.id}`, { color: '#00ff00' })).status).toBe(200);
  });

  it('rejects a colour that is not hex', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    expect((await me.call('POST', '/labels', { name: 'x', color: 'red' })).status).toBe(400);
  });

  it('renames and recolours a label, and checks what it is given', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const label = await json(await me.call('POST', '/labels', { name: 'bug', color: '#ff0000' }));
    const res = await me.call('PATCH', `/labels/${label.id}`, { name: ' defect ', color: '#00ff00' });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ id: label.id, name: 'defect', color: '#00ff00' });
    expect(((await json(await me.call('GET', '/labels'))) as unknown as J[])[0]).toMatchObject({ name: 'defect', color: '#00ff00' });
    expect((await me.call('PATCH', `/labels/${label.id}`, { color: 'nope' })).status).toBe(400);
    expect((await me.call('PATCH', `/labels/${label.id}`, { name: ' ' })).status).toBe(400);
    expect((await me.call('PATCH', '/labels/missing', { color: '#00ff00' })).status).toBe(404);
  });

  it('backfills a colour onto labels that predate colour-coding, leaving coloured ones alone', async () => {
    const { db } = await bootApi();
    await db.insertInto('labels').values([{ id: 'l_old1', name: 'old1', color: null }, { id: 'l_keep', name: 'keep', color: '#123456' }, { id: 'l_old2', name: 'old2', color: null }]).execute();
    backfillLabelColors();
    const rows = await db.selectFrom('labels').selectAll().execute();
    const color = (id: string) => rows.find((r) => r.id === id)?.color;
    expect(color('l_old1')).toBe(PROJECT_COLORS[0]);
    expect(color('l_keep')).toBe('#123456');
    expect(color('l_old2')).toBe(PROJECT_COLORS[2]);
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

describe('what guests may not change', () => {
  it('refuses a guest deleting labels, changing custom fields, or editing and archiving projects, and still lets a member', async () => {
    const { actor, container } = await bootApi();
    const guest = await actor('guest');
    const member = await actor('member');
    const label = await container.catalogRepo.createLabel('keep');
    const made = await member.call('POST', '/fields', { key: 'sev', name: 'Severity', type: 'select', options: [], scope: {}, isRequired: false });
    const field = (await made.json()) as { id: string };
    for (const [method, path, body] of [
      ['DELETE', `/labels/${label.id}`],
      ['POST', '/fields', { key: 'x', name: 'X', type: 'text', scope: {}, isRequired: false }],
      ['PATCH', `/fields/${field.id}`, { name: 'Renamed' }],
      ['DELETE', `/fields/${field.id}`],
      ['PATCH', '/projects/proj_test', { archivedAt: new Date().toISOString() }],
    ] as const) {
      expect((await guest.call(method, path, body)).status, `${method} ${path}`).toBe(403);
    }
    expect((await container.catalogRepo.listLabels()).map((l) => l.name)).toContain('keep');
    expect((await container.catalogRepo.listFieldDefinitions()).map((f) => f.name)).toEqual(['Severity']);
    expect((await container.projectRepo.getProjectById('proj_test'))?.archivedAt).toBeUndefined();
    expect((await member.call('DELETE', `/labels/${label.id}`)).status).toBe(200);
    expect((await member.call('PATCH', '/projects/proj_test', { name: 'Renamed' })).status).toBe(200);
  });
});

