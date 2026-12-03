import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import type { FieldDefinition } from '../domain';
import { catalogRepo, workspaceRepo } from '../container';
import { requireNonGuest, type AuthVariables } from '../auth/middleware';

/**
 * CRUD for project/workspace reference data: labels, custom field
 * definitions. None of this emits log events — these are configuration/schema changes, not
 * the kind of runtime activity a notification or webhook subscriber cares about (see the
 * same distinction drawn for automation-rule and workflow definitions) — so it goes through
 * {@link catalogRepo} directly rather than {@link EventEngine}.
 */
export const catalogRouter = new Hono<{ Variables: AuthVariables }>();

// ---- Labels ---------------------------------------------------------------

catalogRouter.get('/labels', async (c) => c.json(await catalogRepo.listLabels()));

const HEX_COLOR = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
/** `#f00` -> `#ff0000`: a colour input only understands the six-digit form, so that is the one stored. */
const toSixDigitHex = (hex: string) => (hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex);

catalogRouter.post('/labels', async (c) => {
  const forbidden = await requireNonGuest(c, 'create labels');
  if (forbidden) return c.json({ error: forbidden }, 403);
  const body = await c.req.json<{ name: string; color?: string }>();
  if (!body.name?.trim()) return c.json({ error: 'name is required' }, 400);
  if (body.color !== undefined && !HEX_COLOR.test(body.color)) return c.json({ error: 'color must be a hex colour like #3E6FB0' }, 400);
  return c.json(await catalogRepo.createLabel(body.name.trim(), body.color && toSixDigitHex(body.color)), 201);
});

/** PATCH /api/labels/:id — renames and/or recolours a label. */
catalogRouter.patch('/labels/:id', async (c) => {
  const forbidden = await requireNonGuest(c, 'edit labels');
  if (forbidden) return c.json({ error: forbidden }, 403);
  const body = await c.req.json<{ name?: string; color?: string }>();
  if (body.name !== undefined && !body.name.trim()) return c.json({ error: 'name cannot be empty' }, 400);
  if (body.color !== undefined && !HEX_COLOR.test(body.color)) return c.json({ error: 'color must be a hex colour like #3E6FB0' }, 400);
  const label = await catalogRepo.updateLabel(c.req.param('id'), { name: body.name?.trim(), color: body.color && toSixDigitHex(body.color) });
  return label ? c.json(label) : c.json({ error: 'Label not found' }, 404);
});

catalogRouter.delete('/labels/:id', async (c) => {
  const forbidden = await requireNonGuest(c, 'delete labels');
  if (forbidden) return c.json({ error: forbidden }, 403);
  await catalogRepo.deleteLabel(c.req.param('id'));
  return c.json({ ok: true });
});

// ---- Custom fields ------------------------------------------------------------

catalogRouter.get('/fields', async (c) => c.json(await catalogRepo.listFieldDefinitions()));

catalogRouter.post('/fields', async (c) => {
  const forbidden = await requireNonGuest(c, 'add custom fields');
  if (forbidden) return c.json({ error: forbidden }, 403);
  const body = await c.req.json<Omit<FieldDefinition, 'id' | 'workspaceId'>>();
  if (!body.key?.trim() || !body.name?.trim()) return c.json({ error: 'key and name are required' }, 400);
  const workspace = await workspaceRepo.getWorkspace();
  // id and workspaceId come last so a client-supplied value can't override what the server decides.
  const field: FieldDefinition = { ...body, id: `field_${randomUUID()}`, workspaceId: workspace.id };
  return c.json(await catalogRepo.createField(field), 201);
});

catalogRouter.patch('/fields/:id', async (c) => {
  const forbidden = await requireNonGuest(c, 'edit custom fields');
  if (forbidden) return c.json({ error: forbidden }, 403);
  const { id: _id, workspaceId: _workspaceId, ...changes } = await c.req.json<Partial<FieldDefinition>>();
  const updated = await catalogRepo.updateField(c.req.param('id'), changes);
  if (!updated) return c.json({ error: 'Not found' }, 404);
  return c.json(updated);
});

catalogRouter.delete('/fields/:id', async (c) => {
  const forbidden = await requireNonGuest(c, 'delete custom fields');
  if (forbidden) return c.json({ error: forbidden }, 403);
  await catalogRepo.deleteField(c.req.param('id'));
  return c.json({ ok: true });
});
