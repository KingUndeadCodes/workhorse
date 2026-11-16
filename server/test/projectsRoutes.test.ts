import { describe, expect, it, vi } from 'vitest';
import { PROJECT_COLORS } from '../src/domain';
import { bootApi } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

type J = Record<string, any>;
const json = async (r: Response) => (await r.json()) as J;

describe('POST /api/projects', () => {
  it('requires a name and a key', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    expect((await me.call('POST', '/projects', { name: 'X' })).status).toBe(400);
    expect((await me.call('POST', '/projects', { key: 'X' })).status).toBe(400);
    expect((await me.call('POST', '/projects', { name: ' ', key: ' ' })).status).toBe(400);
  });

  it('creates a project with an upper-cased key, the shared workflow, and a board with a column per status', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const res = await me.call('POST', '/projects', { name: ' Mobile ', key: ' mob ' });
    expect(res.status).toBe(201);
    const { project, board } = await json(res);
    expect(project).toMatchObject({ name: 'Mobile', key: 'MOB' });
    expect(project.defaultWorkflowId).toBeTruthy();
    expect(board.projectId).toBe(project.id);
    expect(board.columns.map((c: J) => c.name).sort()).toEqual(['Done', 'To Do']);
  });

  it('picks the next palette color by default and honours an explicit one', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    // proj_test already exists, so the first created project is the second one.
    const first = await json(await me.call('POST', '/projects', { name: 'A', key: 'AAA' }));
    expect(first.project.color).toBe(PROJECT_COLORS[1 % PROJECT_COLORS.length]);
    const second = await json(await me.call('POST', '/projects', { name: 'B', key: 'BBB', color: ' #123456 ' }));
    expect(second.project.color).toBe('#123456');
  });

  it('refuses a key that is already taken, case-insensitively', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    await me.call('POST', '/projects', { name: 'A', key: 'DUP' });
    const again = await me.call('POST', '/projects', { name: 'B', key: 'dup' });
    expect(again.status).toBe(409);
    expect((await json(again)).error).toMatch(/already in use/);
  });

  it('emits a project.created event', async () => {
    const { actor, workspaceId } = await bootApi();
    const me = await actor();
    const { project } = await json(await me.call('POST', '/projects', { name: 'A', key: 'EVT' }));
    const { getAllEvents } = await import('../src/eventLog');
    expect(getAllEvents(workspaceId).some((e) => e.payload.type === 'project.created' && e.payload.projectId === project.id)).toBe(true);
  });
});

describe('PATCH /api/projects/:id', () => {
  it('404s for an unknown project', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    expect((await me.call('PATCH', '/projects/nope', { name: 'x' })).status).toBe(404);
  });

  it('updates fields and records only what actually changed in the event', async () => {
    const { actor, workspaceId } = await bootApi();
    const me = await actor();
    const { project } = await json(await me.call('POST', '/projects', { name: 'Old', key: 'UPD', color: '#111111' }));

    const res = await me.call('PATCH', `/projects/${project.id}`, { name: 'New', color: '#111111' }); // color unchanged
    expect(await json(res)).toMatchObject({ name: 'New', color: '#111111', key: 'UPD' });

    const { getAllEvents } = await import('../src/eventLog');
    const updates = getAllEvents(workspaceId).filter((e) => e.payload.type === 'project.updated');
    expect(updates).toHaveLength(1);
    expect((updates[0].payload as J).changes).toEqual({ name: 'New' });
  });

  it('emits nothing when nothing changed, and never changes the key', async () => {
    const { actor, workspaceId } = await bootApi();
    const me = await actor();
    const { project } = await json(await me.call('POST', '/projects', { name: 'Same', key: 'SAM' }));
    const res = await me.call('PATCH', `/projects/${project.id}`, { name: 'Same', key: 'HACK' });
    expect((await json(res)).key).toBe('SAM');
    const list = (await json(await me.call('GET', '/projects'))) as unknown as J[];
    expect(list.find((p) => p.id === project.id)?.key).toBe('SAM');
    const { getAllEvents } = await import('../src/eventLog');
    expect(getAllEvents(workspaceId).filter((e) => e.payload.type === 'project.updated')).toHaveLength(0);
  });

  it('can archive a project', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const { project } = await json(await me.call('POST', '/projects', { name: 'Gone', key: 'ARC' }));
    const res = await json(await me.call('PATCH', `/projects/${project.id}`, { archivedAt: '2026-01-01T00:00:00.000Z' }));
    expect(res.archivedAt).toBe('2026-01-01T00:00:00.000Z');
  });
});

describe('listing and git', () => {
  it('lists projects', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    await me.call('POST', '/projects', { name: 'A', key: 'LST' });
    const list = (await json(await me.call('GET', '/projects'))) as unknown as J[];
    expect(list.map((p) => p.key).sort()).toEqual(['LST', 'TEST']);
  });

  it('lists the registered git providers', async () => {
    const { actor, container } = await bootApi();
    const me = await actor();
    const ids = (await json(await me.call('GET', '/git-providers'))) as unknown as string[];
    expect(ids).toEqual(container.gitProviders.list().map((p) => p.id));
  });

  it('returns null for a project with no linked repo', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const res = await me.call('GET', '/projects/proj_test/git-repo-link');
    expect(res.status).toBe(200);
    expect(await res.json()).toBeNull();
  });

  it('keeps guests from linking or unlinking a repo', async () => {
    const { actor } = await bootApi();
    const guest = await actor('guest');
    expect((await guest.call('POST', '/projects/proj_test/git-repo-link', { provider: 'github', owner: 'o', repo: 'r' })).status).toBe(403);
    expect((await guest.call('DELETE', '/projects/proj_test/git-repo-link')).status).toBe(403);
  });

  it('validates the link body and the branch name before contacting any provider', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    expect((await me.call('POST', '/projects/proj_test/git-repo-link', { provider: 'github', owner: 'o' })).status).toBe(400);
    const badBranch = await me.call('POST', '/projects/proj_test/git-repo-link', { provider: 'github', owner: 'o', repo: 'r', defaultBranch: '-bad' });
    expect(badBranch.status).toBe(400);
    expect((await json(badBranch)).error).toMatch(/Invalid branch name/);
  });

  it('reports an unusable provider or missing connection as a 400, not a crash', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const res = await me.call('POST', '/projects/proj_test/git-repo-link', { provider: 'nonexistent', owner: 'o', repo: 'r' });
    expect(res.status).toBe(400);
    expect(typeof (await json(res)).error).toBe('string');
  });

  it('404s when unlinking a project that has no repo', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    expect((await me.call('DELETE', '/projects/proj_test/git-repo-link')).status).toBe(404);
  });
});
