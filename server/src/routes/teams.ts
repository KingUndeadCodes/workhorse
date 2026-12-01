import { randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import type { Team } from '../domain';
import { MAX_TEAM_DEPTH, MAX_TEAM_LOAN_DAYS, MAX_TEAM_NAME_LENGTH, canNestTeam, teamNameKey } from '../domain';
import type { AuthVariables } from '../auth/middleware';
import { teamRepo, userRepo, workspaceRepo } from '../container';
import { notifyLoan, notifyTeamChange } from '../services/teamNotifications';

/**
 * The workspace's organizational structure: nested teams, their members and leads. Any member can read it; only an owner
 * can change it. Like labels, this is configuration, so it writes no log events. Teams grant no access to anything.
 */
export const teamsRouter = new Hono<{ Variables: AuthVariables }>();

// Every change reads all the teams to check it, then writes. Running them one at a time stops two requests that are each
// fine alone from together making a loop (A under B while B goes under A) or two teams with one name.
let teamLock: Promise<unknown> = Promise.resolve();
export function withTeamLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = teamLock.then(fn, fn);
  teamLock = next.catch(() => undefined);
  return next;
}

async function isOwner(c: { get(key: 'user'): { id: string } }): Promise<boolean> {
  return (await workspaceRepo.getMember(c.get('user').id))?.role === 'owner';
}

interface TeamInput {
  name?: unknown;
  /** `null` moves the team to the top level. */
  parentId?: unknown;
  /** `null` leaves the team without a lead. */
  leadId?: unknown;
  /** The complete list of the team's own members. */
  memberIds?: unknown;
}

async function readInput(c: Context): Promise<TeamInput | undefined> {
  const body = await c.req.json<unknown>().catch(() => null);
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as TeamInput) : undefined;
}

/** `team` with `input` applied, or why it can't be. `team.id` is not in `teams` yet when the team is being created. */
async function applyInput(teams: Team[], team: Team, input: TeamInput): Promise<{ team: Team } | { error: string }> {
  const next: Team = { ...team };
  const isNew = !teams.some((t) => t.id === team.id);

  if (input.name !== undefined || isNew) {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || !teamNameKey(name)) return { error: 'A team needs a name' };
    if (name.length > MAX_TEAM_NAME_LENGTH) return { error: `A team name can be at most ${MAX_TEAM_NAME_LENGTH} characters` };
    if (name.includes('"')) return { error: 'A team name cannot contain quotation marks' }; // search quotes names with them
    if (teams.some((t) => t.id !== team.id && teamNameKey(t.name) === teamNameKey(name))) return { error: 'Another team already has that name' };
    next.name = name;
  }

  if (input.parentId !== undefined) {
    if (input.parentId === null) next.parentId = undefined;
    else {
      const parentId = input.parentId;
      if (typeof parentId !== 'string' || !teams.some((t) => t.id === parentId)) return { error: 'The parent team does not exist' };
      if (!canNestTeam(teams, isNew ? undefined : team.id, parentId)) {
        return { error: `A team cannot sit inside itself or its own sub-teams, and teams nest at most ${MAX_TEAM_DEPTH} levels` };
      }
      next.parentId = parentId;
    }
  }

  if (input.memberIds !== undefined || (input.leadId !== undefined && input.leadId !== null)) {
    if (input.memberIds !== undefined && !(Array.isArray(input.memberIds) && input.memberIds.every((id) => typeof id === 'string'))) {
      return { error: 'memberIds must be a list of user ids' };
    }
    const memberIds = new Set<string>((input.memberIds as string[] | undefined) ?? next.memberIds);
    if (typeof input.leadId === 'string') memberIds.add(input.leadId); // a lead is part of the team they lead
    else if (input.leadId !== undefined && input.leadId !== null) return { error: 'leadId must be a user id' };
    // Only people can be in a team (not agents), and only ones in this workspace. Those already in it are not re-checked.
    for (const id of memberIds) {
      if (team.memberIds.includes(id)) continue;
      const [member, user] = await Promise.all([workspaceRepo.getMember(id), userRepo.getById(id)]);
      if (!member || user?.kind !== 'human') return { error: 'Only people in this workspace can join a team' };
    }
    next.memberIds = [...memberIds];
  }

  if (input.leadId !== undefined) next.leadId = (input.leadId as string | null) ?? undefined;
  // Becoming a member ends a loan to the same team: it is no longer temporary.
  if (next.loans) next.loans = next.loans.filter((loan) => !next.memberIds.includes(loan.userId));

  // Taking the lead out of the team ends their time as its lead.
  if (next.leadId && !next.memberIds.includes(next.leadId)) next.leadId = undefined;

  return { team: next };
}

teamsRouter.get('/teams', async (c) => c.json(await teamRepo.list()));

teamsRouter.post('/teams', async (c) => {
  if (!(await isOwner(c))) return c.json({ error: 'Only the workspace owner can change teams' }, 403);
  const input = await readInput(c);
  if (!input) return c.json({ error: 'Expected an object describing the team' }, 400);
  return withTeamLock(async () => {
    const workspace = await workspaceRepo.getWorkspace();
    const blank: Team = { id: `team_${randomUUID()}`, workspaceId: workspace.id, name: '', memberIds: [], createdAt: new Date().toISOString() };
    const result = await applyInput(await teamRepo.list(), blank, input);
    if ('error' in result) return c.json({ error: result.error }, 400);
    await teamRepo.create(result.team);
    await notifyTeamChange(undefined, result.team, c.get('user').id);
    return c.json(result.team, 201);
  });
});

teamsRouter.patch('/teams/:id', async (c) => {
  if (!(await isOwner(c))) return c.json({ error: 'Only the workspace owner can change teams' }, 403);
  const input = await readInput(c);
  if (!input) return c.json({ error: 'Expected an object of changes' }, 400);
  return withTeamLock(async () => {
    const teams = await teamRepo.list();
    const team = teams.find((t) => t.id === c.req.param('id'));
    if (!team) return c.json({ error: 'Team not found' }, 404);
    const result = await applyInput(teams, team, input);
    if ('error' in result) return c.json({ error: result.error }, 400);
    await teamRepo.save(result.team);
    await notifyTeamChange(team, result.team, c.get('user').id);
    return c.json(result.team);
  });
});

/**
 * PUT /api/teams/:id/loans/:userId `{ endsAt }` — lends someone to a team until then, or moves the end of their loan.
 * Their other teams are untouched. Answers with the team.
 */
teamsRouter.put('/teams/:id/loans/:userId', async (c) => {
  if (!(await isOwner(c))) return c.json({ error: 'Only the workspace owner can change teams' }, 403);
  const body = await c.req.json<{ endsAt?: unknown }>().catch(() => null);
  const endsAt = typeof body?.endsAt === 'string' ? Date.parse(body.endsAt) : NaN;
  if (Number.isNaN(endsAt)) return c.json({ error: 'A loan needs the date it ends' }, 400);
  if (endsAt <= Date.now()) return c.json({ error: 'A loan has to end in the future' }, 400);
  // A day of slack, since "the end of a day" a year out can be just past the exact count.
  if (endsAt > Date.now() + (MAX_TEAM_LOAN_DAYS + 1) * 86_400_000) return c.json({ error: 'A loan can last at most a year' }, 400);
  const userId = c.req.param('userId');
  return withTeamLock(async () => {
    const team = (await teamRepo.list()).find((t) => t.id === c.req.param('id'));
    if (!team) return c.json({ error: 'Team not found' }, 404);
    const [member, user] = await Promise.all([workspaceRepo.getMember(userId), userRepo.getById(userId)]);
    if (!member || user?.kind !== 'human') return c.json({ error: 'Only people in this workspace can join a team' }, 400);
    if (team.memberIds.includes(userId)) return c.json({ error: 'They are already a member of this team' }, 400);
    const previous = team.loans?.find((l) => l.userId === userId);
    const until = new Date(endsAt).toISOString();
    const next: Team = { ...team, loans: [...(team.loans ?? []).filter((l) => l.userId !== userId), { userId, endsAt: until }] };
    await teamRepo.save(next);
    if (previous?.endsAt !== until) await notifyLoan(next, userId, previous ? 'moved' : 'started', c.get('user').id, until);
    return c.json((await teamRepo.list()).find((t) => t.id === team.id)!);
  });
});

/** DELETE /api/teams/:id/loans/:userId — ends a loan now. Answers with the team. */
teamsRouter.delete('/teams/:id/loans/:userId', async (c) => {
  if (!(await isOwner(c))) return c.json({ error: 'Only the workspace owner can change teams' }, 403);
  const userId = c.req.param('userId');
  return withTeamLock(async () => {
    const team = (await teamRepo.list()).find((t) => t.id === c.req.param('id'));
    if (!team?.loans?.some((l) => l.userId === userId)) return c.json({ error: 'There is no such loan' }, 404);
    const next: Team = { ...team, loans: team.loans.filter((l) => l.userId !== userId) };
    await teamRepo.save(next);
    await notifyLoan(next, userId, 'ended', c.get('user').id);
    return c.json(next);
  });
});

/** Deletes a team, moving its sub-teams up a level. Answers with every remaining team, since several may have moved. */
teamsRouter.delete('/teams/:id', async (c) => {
  if (!(await isOwner(c))) return c.json({ error: 'Only the workspace owner can change teams' }, 403);
  return withTeamLock(async () => {
    const team = (await teamRepo.list()).find((t) => t.id === c.req.param('id'));
    if (!team) return c.json({ error: 'Team not found' }, 404);
    await teamRepo.delete(team);
    return c.json(await teamRepo.list());
  });
});
