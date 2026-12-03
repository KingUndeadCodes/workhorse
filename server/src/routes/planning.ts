import { Hono } from 'hono';
import type { AuthVariables } from '../auth/middleware';
import { engine, issueRepo, planningRepo, projectRepo, workflowRepo, workspaceRepo } from '../container';

export const planningRouter = new Hono<{ Variables: AuthVariables }>();

// ---- Sprints ----------------------------------------------------------------

planningRouter.get('/sprints', async (c) => {
  const projectId = c.req.query('projectId');
  if (!projectId) return c.json({ error: 'projectId is required' }, 400);
  return c.json(await planningRepo.listSprints(projectId));
});

planningRouter.post('/sprints', async (c) => {
  const body = await c.req.json<{ name: string; goal?: string; startDate?: string; endDate?: string; projectId: string }>();
  if (!body.name?.trim()) return c.json({ error: 'name is required' }, 400);
  if (!body.projectId?.trim()) return c.json({ error: 'projectId is required' }, 400);
  if (!(await projectRepo.getProjectById(body.projectId))) return c.json({ error: 'Unknown projectId' }, 400);
  return c.json(await planningRepo.createSprint(body.projectId, body.name.trim(), body.goal, body.startDate, body.endDate), 201);
});

// Starting and completing read the project's sprints to check the change, then write. Running them one at a time stops two
// requests that are each fine alone from together leaving a project with two active sprints.
let sprintLock: Promise<unknown> = Promise.resolve();
function withSprintLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = sprintLock.then(fn, fn);
  sprintLock = next.catch(() => undefined);
  return next;
}

/** POST /api/sprints/:id/start — emits `sprint.started`. A project runs one sprint at a time: 409 while another is active. */
planningRouter.post('/sprints/:id/start', async (c) => {
  const id = c.req.param('id');
  return withSprintLock(async () => {
    const sprint = await planningRepo.getSprint(id);
    if (!sprint) return c.json({ error: 'Not found' }, 404);
    if (sprint.state !== 'future') return c.json({ error: `"${sprint.name}" is ${sprint.state}; only a sprint that hasn't started can be started.` }, 409);
    const running = (await planningRepo.listSprints(sprint.projectId)).find((s) => s.state === 'active' && s.id !== id);
    if (running) return c.json({ error: `"${running.name}" is already active. Complete it before starting another sprint.` }, 409);
    const event = await engine.emitEvent({ actor: { kind: 'user', userId: c.get('user').id }, subject: { type: 'sprint', id }, payload: { type: 'sprint.started', sprintId: id } });
    return c.json({ sprint: await planningRepo.getSprint(id), event });
  });
});

/**
 * POST /api/sprints/:id/complete — emits `sprint.completed`. With `{ moveUnfinishedTo }` (a sprint of the same project
 * that isn't closed, or `null` for the backlog), every issue in the sprint that isn't done is moved there first, each
 * with its own `issue.sprintChanged`. Without it they stay in the sprint.
 */
planningRouter.post('/sprints/:id/complete', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json<{ moveUnfinishedTo?: unknown }>().catch(() => null);
  return withSprintLock(async () => {
    const sprint = await planningRepo.getSprint(id);
    if (!sprint) return c.json({ error: 'Not found' }, 404);
    if (sprint.state !== 'active') return c.json({ error: `"${sprint.name}" is ${sprint.state}; only an active sprint can be completed.` }, 409);
    const actor = { kind: 'user' as const, userId: c.get('user').id };
    const target = body?.moveUnfinishedTo;
    const movedIssueIds: string[] = [];
    if (target !== undefined) {
      if (target !== null) {
        const to = typeof target === 'string' && target !== id ? await planningRepo.getSprint(target) : undefined;
        if (!to || to.projectId !== sprint.projectId || to.state === 'closed') return c.json({ error: 'Unfinished work can only move to the backlog or an open sprint of this project' }, 400);
      }
      const [workflow, categories] = await Promise.all([workflowRepo.getWorkflow(), workflowRepo.listStatusCategories()]);
      const doneCategories = new Set(categories.filter((cat) => cat.type === 'done').map((cat) => cat.id));
      const doneStatuses = new Set(workflow.statuses.filter((s) => doneCategories.has(s.categoryId)).map((s) => s.id));
      const unfinished = (await issueRepo.list(sprint.projectId)).filter((i) => i.sprintId === id && !doneStatuses.has(i.statusId));
      try {
        for (const issue of unfinished) {
          await engine.emitEvent({ actor, subject: { type: 'issue', id: issue.id }, payload: { type: 'issue.sprintChanged', issueId: issue.id, fromSprintId: id, toSprintId: (target as string | null) ?? undefined } });
          movedIssueIds.push(issue.id);
        }
      } catch (err) {
        // Say what happened rather than a bare 500: the moved ones are no longer in the sprint, so trying again moves the rest.
        const why = err instanceof Error ? err.message : 'unknown error';
        return c.json({ error: `Moved ${movedIssueIds.length} of ${unfinished.length} unfinished issues, then failed (${why}). "${sprint.name}" is still active; complete it again to move the rest.`, movedIssueIds }, 500);
      }
    }
    const event = await engine.emitEvent({ actor, subject: { type: 'sprint', id }, payload: { type: 'sprint.completed', sprintId: id } });
    return c.json({ sprint: await planningRepo.getSprint(id), event, movedIssueIds });
  });
});

// ---- Saved views / filters ----------------------------------------------------

planningRouter.get('/views', async (c) => c.json(await planningRepo.listSavedViews()));

planningRouter.post('/views', async (c) => {
  const body = await c.req.json<{ name: string; isShared?: boolean; query: unknown }>();
  if (!body.name?.trim()) return c.json({ error: 'name is required' }, 400);
  const workspace = await workspaceRepo.getWorkspace();
  return c.json(await planningRepo.createSavedView(workspace.id, body.name.trim(), c.get('user').id, body.isShared ?? false, body.query), 201);
});

planningRouter.delete('/views/:id', async (c) => {
  const id = c.req.param('id');
  const view = await planningRepo.getSavedView(id);
  if (!view) return c.json({ error: 'Not found' }, 404);
  if (view.ownerId && view.ownerId !== c.get('user').id) return c.json({ error: 'Only the owner can delete this view' }, 403);
  await planningRepo.deleteSavedView(id);
  return c.json({ ok: true });
});
