import { describe, expect, it, vi } from 'vitest';
import { bootApi } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

type J = Record<string, any>;
const json = async (r: Response) => (await r.json()) as J;

/** An owner, and a way to make a team as them. */
async function setup() {
  const api = await bootApi();
  const owner = await api.actor('owner');
  const make = async (name: string, extra: J = {}) => json(await owner.call('POST', '/teams', { name, ...extra }));
  const list = async () => (await json(await owner.call('GET', '/teams'))) as unknown as J[];
  return { ...api, owner, make, list };
}

describe('who may change teams', () => {
  it('lets only an owner create, change and delete them; everyone can read them', async () => {
    const { actor, make, list } = await setup();
    const team = await make('Engineering');
    for (const role of ['admin', 'member', 'guest'] as const) {
      const who = await actor(role);
      expect((await who.call('POST', '/teams', { name: 'Mine' })).status).toBe(403);
      expect((await who.call('PATCH', `/teams/${team.id}`, { name: 'Mine' })).status).toBe(403);
      expect((await who.call('DELETE', `/teams/${team.id}`)).status).toBe(403);
      expect((await who.call('GET', '/teams')).status).toBe(200);
    }
    expect((await list()).map((t) => t.name)).toEqual(['Engineering']);
  });

  it('includes teams in the bootstrap payload', async () => {
    const { owner, make, db } = await setup();
    // Bootstrap reads the open project's board, which the shared test setup doesn't create.
    await db.insertInto('board').values({ id: 'board_test', project_id: 'proj_test', name: 'Board', type: 'kanban', filter_id: null, swimlane_by: null, columns: '[]' }).execute();
    await make('Engineering');
    const boot = await json(await owner.call('GET', '/bootstrap'));
    expect(boot.teams.map((t: J) => t.name)).toEqual(['Engineering']);
  });
});

describe('names', () => {
  it('trims them and refuses blank, over-long, quoted and non-string ones', async () => {
    const { owner, make } = await setup();
    expect((await make('  Design  ')).name).toBe('Design');
    for (const name of ['', '   ', '---', 'x'.repeat(61), 'The "A" team', 7, undefined]) {
      expect((await owner.call('POST', '/teams', { name })).status, String(name)).toBe(400);
    }
    expect((await owner.call('POST', '/teams', [])).status).toBe(400);
  });

  it('treats names that search would read alike as the same name', async () => {
    const { owner, make } = await setup();
    const team = await make('Core Platform');
    expect((await owner.call('POST', '/teams', { name: 'core-platform' })).status).toBe(400);
    // Renaming a team to a variant of its own name is fine.
    expect((await owner.call('PATCH', `/teams/${team.id}`, { name: 'core platform' })).status).toBe(200);
  });
});

describe('nesting', () => {
  it('moves teams under others and back to the top level', async () => {
    const { owner, make } = await setup();
    const eng = await make('Engineering');
    const platform = await make('Platform', { parentId: eng.id });
    expect(platform.parentId).toBe(eng.id);
    expect((await json(await owner.call('PATCH', `/teams/${platform.id}`, { parentId: null }))).parentId).toBeUndefined();
    expect((await owner.call('PATCH', `/teams/${platform.id}`, { parentId: 'team_nope' })).status).toBe(400);
  });

  it('refuses to put a team inside itself or its own sub-teams, even when two moves race', async () => {
    const { owner, make, list } = await setup();
    const a = await make('A');
    const b = await make('B', { parentId: a.id });
    expect((await owner.call('PATCH', `/teams/${a.id}`, { parentId: a.id })).status).toBe(400);
    expect((await owner.call('PATCH', `/teams/${a.id}`, { parentId: b.id })).status).toBe(400);
    const c = await make('C');
    const d = await make('D');
    const results = await Promise.all([
      owner.call('PATCH', `/teams/${c.id}`, { parentId: d.id }),
      owner.call('PATCH', `/teams/${d.id}`, { parentId: c.id }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    expect((await list()).filter((t) => [c.id, d.id].includes(t.id) && t.parentId)).toHaveLength(1);
  });

  it('stops at five levels, counting what moves along with a team', async () => {
    const { owner, make } = await setup();
    let parentId: string | undefined;
    const chain: J[] = [];
    for (let level = 1; level <= 5; level++) {
      const team: J = await make(`Level ${level}`, parentId ? { parentId } : {});
      chain.push(team);
      parentId = team.id;
    }
    expect((await owner.call('POST', '/teams', { name: 'Level 6', parentId })).status).toBe(400);
    const pair = await make('Pair');
    await make('Pair child', { parentId: pair.id });
    expect((await owner.call('PATCH', `/teams/${pair.id}`, { parentId: chain[3].id })).status).toBe(400);
    expect((await owner.call('PATCH', `/teams/${pair.id}`, { parentId: chain[2].id })).status).toBe(200);
  });

  it('moves sub-teams up a level when their parent is deleted', async () => {
    const { owner, make } = await setup();
    const top = await make('Top');
    const middle = await make('Middle', { parentId: top.id });
    const leaf = await make('Leaf', { parentId: middle.id });
    const res = await owner.call('DELETE', `/teams/${middle.id}`);
    expect(res.status).toBe(200);
    const left = (await json(res)) as unknown as J[];
    expect(left.map((t) => t.name).sort()).toEqual(['Leaf', 'Top']);
    expect(left.find((t) => t.id === leaf.id)?.parentId).toBe(top.id);
    expect((await owner.call('DELETE', `/teams/${middle.id}`)).status).toBe(404);
  });
});

describe('members and leads', () => {
  it('saves the members, adds a new lead to them, and ends the lead of someone removed', async () => {
    const { owner, actor, make } = await setup();
    const ada = await actor('member');
    const bo = await actor('guest');
    const team = await make('Design', { memberIds: [ada.user.id, ada.user.id] });
    expect(team.memberIds).toEqual([ada.user.id]);

    const led = await json(await owner.call('PATCH', `/teams/${team.id}`, { leadId: bo.user.id }));
    expect(led.leadId).toBe(bo.user.id);
    expect(led.memberIds.sort()).toEqual([ada.user.id, bo.user.id].sort());

    const without = await json(await owner.call('PATCH', `/teams/${team.id}`, { memberIds: [ada.user.id] }));
    expect(without.memberIds).toEqual([ada.user.id]);
    expect(without.leadId).toBeUndefined();
  });

  it('refuses people who are not in the workspace, agents, and bad values', async () => {
    const { owner, make, container, workspaceId } = await setup();
    const team = await make('Design');
    await container.userRepo.createAgentUser('u_bot', 'bot@agents.local', 'Bot', new Date().toISOString());
    await container.workspaceRepo.addMember(workspaceId, 'u_bot', 'member', new Date().toISOString());
    const outsider = await container.userRepo.createHuman('out@example.com', 'Out', 'hash');
    for (const body of [{ memberIds: ['u_bot'] }, { memberIds: [outsider.id] }, { leadId: outsider.id }, { memberIds: 'everyone' }, { leadId: 5 }]) {
      expect((await owner.call('PATCH', `/teams/${team.id}`, body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it('takes someone out of their teams when they are removed from the workspace', async () => {
    const { owner, actor, make, list } = await setup();
    const ada = await actor('member');
    await make('Design', { leadId: ada.user.id });
    expect((await owner.call('DELETE', `/workspace-members/${ada.user.id}`)).status).toBe(200);
    expect((await list())[0]).toMatchObject({ memberIds: [] });
    expect((await list())[0].leadId).toBeUndefined();
  });
});
