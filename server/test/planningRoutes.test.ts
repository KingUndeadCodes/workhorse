import { describe, expect, it, vi } from 'vitest';
import { bootApi, seedIssue } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

type J = Record<string, any>;
const json = async (r: Response) => (await r.json()) as J;

describe('sprints', () => {
  it('needs a projectId to list', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    expect((await me.call('GET', '/sprints')).status).toBe(400);
  });

  it('validates the name and project when creating', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    expect((await me.call('POST', '/sprints', { name: ' ', projectId: 'proj_test' })).status).toBe(400);
    expect((await me.call('POST', '/sprints', { name: 'S1' })).status).toBe(400);
    const unknown = await me.call('POST', '/sprints', { name: 'S1', projectId: 'proj_nope' });
    expect(unknown.status).toBe(400);
    expect((await json(unknown)).error).toBe('Unknown projectId');
  });

  it('creates a future sprint and lists it for its project only', async () => {
    const { actor, container } = await bootApi();
    const me = await actor();
    const res = await me.call('POST', '/sprints', { name: ' Sprint 1 ', goal: 'Ship', startDate: '2026-01-01', endDate: '2026-01-14', projectId: 'proj_test' });
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ name: 'Sprint 1', goal: 'Ship', state: 'future', projectId: 'proj_test' });

    await container.planningRepo.createSprint('proj_other', 'Elsewhere');
    const list = (await json(await me.call('GET', '/sprints?projectId=proj_test'))) as unknown as J[];
    expect(list.map((s) => s.name)).toEqual(['Sprint 1']);
  });

  it('starts and completes a sprint, emitting an event each time', async () => {
    const { actor, container } = await bootApi();
    const me = await actor();
    const sprint = await json(await me.call('POST', '/sprints', { name: 'S', projectId: 'proj_test' }));

    const started = await json(await me.call('POST', `/sprints/${sprint.id}/start`));
    expect(started.sprint.state).toBe('active');
    expect(started.event.payload).toMatchObject({ type: 'sprint.started', sprintId: sprint.id });

    const done = await json(await me.call('POST', `/sprints/${sprint.id}/complete`));
    expect(done.sprint.state).toBe('closed');
    expect(done.sprint.completedAt).toBeTruthy();
    expect(done.event.payload.type).toBe('sprint.completed');
    expect((await container.planningRepo.getSprint(sprint.id))?.state).toBe('closed');
  });

  it('only starts a sprint that has not started, and only completes one that is active', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const sprint = await json(await me.call('POST', '/sprints', { name: 'S', projectId: 'proj_test' }));

    expect((await me.call('POST', `/sprints/${sprint.id}/complete`)).status).toBe(409); // not started yet
    expect((await me.call('POST', `/sprints/${sprint.id}/start`)).status).toBe(200);
    expect((await me.call('POST', `/sprints/${sprint.id}/start`)).status).toBe(409); // already running
    expect((await me.call('POST', `/sprints/${sprint.id}/complete`)).status).toBe(200);

    const again = await me.call('POST', `/sprints/${sprint.id}/start`); // a finished sprint stays finished
    expect(again.status).toBe(409);
    expect((await json(again)).error).toContain('closed');
    expect((await me.call('POST', `/sprints/${sprint.id}/complete`)).status).toBe(409);
  });

  it('runs one sprint at a time in a project, even when two are started at once', async () => {
    const { actor, container } = await bootApi();
    const me = await actor();
    const a = await json(await me.call('POST', '/sprints', { name: 'A', projectId: 'proj_test' }));
    const b = await json(await me.call('POST', '/sprints', { name: 'B', projectId: 'proj_test' }));
    const results = await Promise.all([me.call('POST', `/sprints/${a.id}/start`), me.call('POST', `/sprints/${b.id}/start`)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await container.planningRepo.listSprints('proj_test')).filter((s) => s.state === 'active')).toHaveLength(1);
    const refused = await json(results.find((r) => r.status === 409)!);
    expect(refused.error).toMatch(/already active/);
    const other = await container.planningRepo.createSprint('proj_other', 'Elsewhere');
    expect((await me.call('POST', `/sprints/${other.id}/start`)).status).toBe(200);
  });

  it('moves unfinished issues where asked when a sprint is completed, and leaves done ones', async () => {
    const { actor, container } = await bootApi();
    const me = await actor();
    const make = async (name: string) => json(await me.call('POST', '/sprints', { name, projectId: 'proj_test' }));
    const [now, next, old_] = [await make('Now'), await make('Next'), await make('Old')];
    await me.call('POST', `/sprints/${old_.id}/start`);
    await me.call('POST', `/sprints/${old_.id}/complete`);
    await me.call('POST', `/sprints/${now.id}/start`);
    const open = await seedIssue(container.issueRepo, { reporterId: me.user.id, sprintId: now.id, statusId: 'st_todo' });
    const done = await seedIssue(container.issueRepo, { reporterId: me.user.id, sprintId: now.id, statusId: 'st_done' });

    for (const bad of [now.id, old_.id, 'sprint_ghost', 7]) {
      expect((await me.call('POST', `/sprints/${now.id}/complete`, { moveUnfinishedTo: bad })).status, String(bad)).toBe(400);
    }
    const res = await json(await me.call('POST', `/sprints/${now.id}/complete`, { moveUnfinishedTo: next.id }));
    expect(res.movedIssueIds).toEqual([open.id]);
    expect((await container.issueRepo.get(open.id))?.sprintId).toBe(next.id);
    expect((await container.issueRepo.get(done.id))?.sprintId).toBe(now.id);

    await me.call('POST', `/sprints/${next.id}/start`);
    await me.call('POST', `/sprints/${next.id}/complete`, { moveUnfinishedTo: null });
    expect((await container.issueRepo.get(open.id))?.sprintId).toBeUndefined();
  });

  it('404s when starting or completing a sprint that does not exist', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    expect((await me.call('POST', '/sprints/nope/start')).status).toBe(404);
    expect((await me.call('POST', '/sprints/nope/complete')).status).toBe(404);
  });
});

describe('saved views', () => {
  it('requires a name', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    expect((await me.call('POST', '/views', { name: ' ', query: {} })).status).toBe(400);
  });

  it('creates and lists views, defaulting to private and to an empty query', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const created = await json(await me.call('POST', '/views', { name: ' Mine ' }));
    expect(created).toMatchObject({ name: 'Mine', ownerId: me.user.id, isShared: false });
    const shared = await json(await me.call('POST', '/views', { name: 'Team', isShared: true, query: { all: [{ field: 'priority', op: '=', value: 'high' }] } }));
    expect(shared.isShared).toBe(true);
    expect(shared.query).toEqual({ all: [{ field: 'priority', op: '=', value: 'high' }] });
    const list = (await json(await me.call('GET', '/views'))) as unknown as J[];
    expect(list.map((v) => v.name).sort()).toEqual(['Mine', 'Team']);
  });

  it('only lets the owner delete a view, and 404s for a missing one', async () => {
    const { actor } = await bootApi();
    const owner = await actor();
    const other = await actor();
    const view = await json(await owner.call('POST', '/views', { name: 'V' }));

    const refused = await other.call('DELETE', `/views/${view.id}`);
    expect(refused.status).toBe(403);
    expect((await json(await owner.call('GET', '/views'))) as unknown as J[]).toHaveLength(1);

    expect((await owner.call('DELETE', `/views/${view.id}`)).status).toBe(200);
    expect((await json(await owner.call('GET', '/views'))) as unknown as J[]).toHaveLength(0);
    expect((await owner.call('DELETE', `/views/${view.id}`)).status).toBe(404);
  });
});
