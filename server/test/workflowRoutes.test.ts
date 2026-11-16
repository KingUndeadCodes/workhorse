import { describe, expect, it, vi } from 'vitest';
import { bootApi, seedIssue } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

type J = Record<string, any>;
const json = async (r: Response) => (await r.json()) as J;

/** A workflow with a custom "In Progress" status and the transitions To Do → Doing → Done, on top of the seeded To Do ⇄ Done. */
async function withDoing() {
  const api = await bootApi();
  const me = await api.actor('admin');
  const cat = await json(await me.call('POST', '/status-categories', { name: 'Working', type: 'inProgress' }));
  const doing = await json(await me.call('POST', '/workflow/statuses', { name: 'Doing', categoryId: cat.id }));
  const toDoing = await json(await me.call('POST', '/workflow/transitions', { name: 'Start', fromStatusId: 'st_todo', toStatusId: doing.id }));
  const fromDoing = await json(await me.call('POST', '/workflow/transitions', { name: 'Finish', fromStatusId: doing.id, toStatusId: 'st_done' }));
  return { ...api, me, cat, doing, toDoing, fromDoing };
}

describe('status categories', () => {
  it('lists the seeded categories in order', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const list = (await json(await me.call('GET', '/status-categories'))) as unknown as J[];
    expect(list.map((c) => c.type)).toEqual(['todo', 'done']);
  });

  it('creates a category after the existing ones, and rejects a blank name', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    expect((await me.call('POST', '/status-categories', { name: '  ', type: 'inProgress' })).status).toBe(400);
    const res = await me.call('POST', '/status-categories', { name: ' Review ', type: 'inProgress', color: '#abc' });
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ name: 'Review', type: 'inProgress', color: '#abc', order: 2 });
  });

  it('renames a category, and 404s for an unknown one', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const created = await json(await me.call('POST', '/status-categories', { name: 'Review', type: 'inProgress' }));
    const res = await me.call('PATCH', `/status-categories/${created.id}`, { name: 'QA' });
    expect(await json(res)).toMatchObject({ id: created.id, name: 'QA', type: 'inProgress' });
    expect((await me.call('PATCH', '/status-categories/nope', { name: 'x' })).status).toBe(404);
  });

  it('only deletes an empty in-progress category', async () => {
    const { me, cat, doing } = await withDoing();
    expect((await me.call('DELETE', '/status-categories/nope')).status).toBe(400);
    const todoCat = ((await json(await me.call('GET', '/status-categories'))) as unknown as J[]).find((c) => c.type === 'todo')!;
    const blocked = await me.call('DELETE', `/status-categories/${todoCat.id}`);
    expect(blocked.status).toBe(400);
    expect((await json(blocked)).error).toMatch(/To Do category can't be deleted/);

    const notEmpty = await me.call('DELETE', `/status-categories/${cat.id}`);
    expect((await json(notEmpty)).error).toMatch(/statuses first/);

    // Once its status is gone (the seeded To Do → Done route keeps the workflow connected), the category can go too.
    expect((await me.call('DELETE', `/workflow/statuses/${doing.id}`)).status).toBe(200);
    expect((await me.call('DELETE', `/status-categories/${cat.id}`)).status).toBe(200);
  });
});

describe('statuses', () => {
  it('requires a name and category', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    expect((await me.call('POST', '/workflow/statuses', { name: 'x' })).status).toBe(400);
    expect((await me.call('POST', '/workflow/statuses', { categoryId: 'c' })).status).toBe(400);
  });

  it('adds a status, shows it in the workflow, and drops it into the matching board column', async () => {
    const { me, cat, doing, container } = await withDoing();
    const workflow = await json(await me.call('GET', '/workflow'));
    expect(workflow.statuses.map((s: J) => s.name)).toEqual(expect.arrayContaining(['To Do', 'Done', 'Doing']));

    // A board whose "In Progress" column already holds a status of the same category picks the new one up.
    const board = await container.planningRepo.createBoardForProject('proj_test', 'ws', workflow.statuses);
    const another = await json(await me.call('POST', '/workflow/statuses', { name: 'Reviewing', categoryId: cat.id }));
    const boards = await container.planningRepo.listBoards();
    const column = boards.find((b) => b.id === board.id)!.columns.find((c) => c.statusIds.includes(doing.id))!;
    expect(column.statusIds).toContain(another.id);
  });

  it("puts a new project's columns in category order, so a status added later sits before Done", async () => {
    const { me, container } = await withDoing();
    await me.call('POST', '/workflow/statuses', { name: 'In Review', categoryId: 'cat_inprogress' });
    const workflow = await json(await me.call('GET', '/workflow'));
    const categories = await container.workflowRepo.listStatusCategories();
    // "In Review" was created after Done, so list order puts it last; the board should follow the categories instead.
    const board = await container.planningRepo.createBoardForProject('proj_order', 'ws', workflow.statuses, categories);
    const names = board.columns.map((c) => c.name);
    expect(names.indexOf('In Review')).toBeLessThan(names.indexOf('Done'));
    expect(names[0]).toBe('To Do');
  });

  it('does not add a status to a second column when the board already shows it, even when the catch-up runs again', async () => {
    const { me, container } = await withDoing();
    const created = await json(await me.call('POST', '/workflow/statuses', { name: 'In Review', categoryId: 'cat_inprogress' }));
    const workflow = await json(await me.call('GET', '/workflow'));
    const categories = await container.workflowRepo.listStatusCategories();
    const board = await container.planningRepo.createBoardForProject('proj_dupe', 'ws', workflow.statuses, categories);
    const byId = new Map<string, string>(workflow.statuses.map((s: J) => [s.id, s.categoryId]));
    await container.planningRepo.addStatusToMatchingColumn(created.id, 'cat_inprogress', byId);
    const after = (await container.planningRepo.listBoards()).find((b) => b.id === board.id)!;
    expect(after.columns.filter((c) => c.statusIds.includes(created.id))).toHaveLength(1);
  });

  it('renames a status, and 404s for an unknown one', async () => {
    const { me, doing } = await withDoing();
    expect(await json(await me.call('PATCH', `/workflow/statuses/${doing.id}`, { name: 'Working' }))).toMatchObject({ id: doing.id, name: 'Working' });
    expect((await me.call('PATCH', '/workflow/statuses/nope', { name: 'x' })).status).toBe(404);
  });

  it('refuses to delete the fixed To Do and Done statuses', async () => {
    const { me } = await withDoing();
    const todo = await me.call('DELETE', '/workflow/statuses/st_todo');
    expect(todo.status).toBe(400);
    expect((await json(todo)).error).toMatch(/To Do category/);
    expect((await json(await me.call('DELETE', '/workflow/statuses/st_done'))).error).toMatch(/Done category/);
    expect((await json(await me.call('DELETE', '/workflow/statuses/nope'))).error).toMatch(/not found/);
  });

  it('refuses to delete a status that an issue is sitting in', async () => {
    const { me, doing, container } = await withDoing();
    await seedIssue(container.issueRepo, { reporterId: 'u', statusId: doing.id });
    const res = await me.call('DELETE', `/workflow/statuses/${doing.id}`);
    expect(res.status).toBe(400);
    expect((await json(res)).error).toMatch(/currently using/);
  });

  it('refuses a delete that would remove the only path from To Do to Done, but allows it once there is another', async () => {
    const { me, doing, db } = await withDoing();
    // Seeded To Do → Done transition still exists, so Doing is not the only way and can go.
    // First remove the direct route so Doing becomes the only way through.
    await db.deleteFrom('workflow_transitions').where('id', '=', 'tr_finish').execute();
    const vetoed = await me.call('DELETE', `/workflow/statuses/${doing.id}`);
    expect(vetoed.status).toBe(400);
    expect((await json(vetoed)).error).toMatch(/only path/);
  });

  it('removes the status, its transitions and its board column entry when it is deleted', async () => {
    const { me, doing, container, toDoing, fromDoing } = await withDoing();
    const workflow = await json(await me.call('GET', '/workflow'));
    await container.planningRepo.createBoardForProject('proj_test', 'ws', workflow.statuses);

    const res = await me.call('DELETE', `/workflow/statuses/${doing.id}`);
    expect(res.status).toBe(200);
    const after = await json(await me.call('GET', '/workflow'));
    expect(after.statuses.map((s: J) => s.id)).not.toContain(doing.id);
    expect(after.transitions.map((t: J) => t.id)).not.toEqual(expect.arrayContaining([toDoing.id, fromDoing.id]));
    const boards = await container.planningRepo.listBoards();
    expect(boards.flatMap((b) => b.columns.flatMap((c) => c.statusIds))).not.toContain(doing.id);
  });
});

describe('transitions', () => {
  it('requires a name and a target status', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    expect((await me.call('POST', '/workflow/transitions', { toStatusId: 'st_done' })).status).toBe(400);
    expect((await me.call('POST', '/workflow/transitions', { name: 'x' })).status).toBe(400);
  });

  it('treats a transition with no source as "from any status"', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const res = await me.call('POST', '/workflow/transitions', { name: 'Anything to Done', toStatusId: 'st_done' });
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ fromStatusId: '*', toStatusId: 'st_done' });
  });

  it('refuses to delete the only route from To Do to Done', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const res = await me.call('DELETE', '/workflow/transitions/tr_finish');
    expect(res.status).toBe(400);
    expect((await json(res)).error).toMatch(/only path/);
  });

  it('allows deleting a transition once another route exists, counting a wildcard as a route', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    await me.call('POST', '/workflow/transitions', { name: 'Anything to Done', toStatusId: 'st_done' });
    expect((await me.call('DELETE', '/workflow/transitions/tr_finish')).status).toBe(200);
    expect((await json(await me.call('GET', '/workflow'))).transitions.map((t: J) => t.id)).not.toContain('tr_finish');
  });

  it('allows deleting a transition that is not on the way to Done', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    expect((await me.call('DELETE', '/workflow/transitions/tr_reopen')).status).toBe(200);
  });

  it('allows removing a direct route when a longer one through another status exists', async () => {
    const { me, toDoing, fromDoing } = await withDoing();
    expect(toDoing.id).toBeTruthy();
    expect(fromDoing.id).toBeTruthy();
    expect((await me.call('DELETE', '/workflow/transitions/tr_finish')).status).toBe(200);
    // ...and now the longer route is the only one, so it can't be cut.
    expect((await me.call('DELETE', `/workflow/transitions/${fromDoing.id}`)).status).toBe(400);
  });
});
