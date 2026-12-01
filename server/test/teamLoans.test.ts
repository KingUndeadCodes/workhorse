import { describe, expect, it, vi } from 'vitest';
import { teamPeopleIds, type Team } from '../src/domain';
import { bootApi } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

type J = Record<string, any>;
const json = async (r: Response) => (await r.json()) as J;
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

async function boot() {
  const api = await bootApi();
  const owner = await api.actor('owner');
  const ada = await api.actor();
  const bo = await api.actor();
  const design = await json(await owner.call('POST', '/teams', { name: 'Design', memberIds: [ada.user.id] }));
  const lend = (userId: string, endsAt: unknown = inDays(7), teamId = design.id) => owner.call('PUT', `/teams/${teamId}/loans/${userId}`, { endsAt });
  const current = async () => ((await json(await owner.call('GET', '/teams'))) as unknown as J[]).find((t) => t.id === design.id)!;
  const kinds = async (who: typeof ada) => ((await json(await who.call('GET', '/notifications'))).notifications as J[]).map((n) => n.kind);
  return { ...api, owner, ada, bo, design, lend, current, kinds };
}

describe('lending someone to a team', () => {
  it('lasts until its date, leaving their own teams alone', async () => {
    const { owner, bo, lend, current } = await boot();
    const home = await json(await owner.call('POST', '/teams', { name: 'Home', memberIds: [bo.user.id] }));
    const until = inDays(7);
    expect((await lend(bo.user.id, until)).status).toBe(200);
    expect((await current()).loans).toEqual([{ userId: bo.user.id, endsAt: until }]);
    expect((await current()).memberIds).not.toContain(bo.user.id);
    const teams = (await json(await owner.call('GET', '/teams'))) as unknown as J[];
    expect(teams.find((t) => t.id === home.id)!.memberIds).toEqual([bo.user.id]);
  });

  it('stops counting once its date has passed', async () => {
    const { bo, lend, current, container } = await boot();
    await lend(bo.user.id, inDays(2));
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 3 * 86_400_000);
      // Read straight from the repository: a sign-in token from before the jump is no use after it.
      expect((await container.teamRepo.list()).flatMap((t) => t.loans ?? [])).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
    const stale: Team = { id: 't', workspaceId: 'w', name: 'T', memberIds: ['a'], loans: [{ userId: 'b', endsAt: inDays(-1) }, { userId: 'c', endsAt: inDays(1) }], createdAt: '' };
    expect(teamPeopleIds([stale], 't')).toEqual(['a', 'c']);
    expect((await current()).loans).toHaveLength(1); // back in the present, it is still running
  });

  it('lets only the owner lend or end a loan', async () => {
    const { ada, bo, design, lend } = await boot();
    await lend(bo.user.id);
    expect((await ada.call('PUT', `/teams/${design.id}/loans/${bo.user.id}`, { endsAt: inDays(3) })).status).toBe(403);
    expect((await ada.call('DELETE', `/teams/${design.id}/loans/${bo.user.id}`)).status).toBe(403);
  });

  it('refuses bad dates, members of the team, agents and unknown teams or people', async () => {
    const { ada, bo, lend, container, workspaceId } = await boot();
    for (const endsAt of [null, 'soon', 5, inDays(-1), inDays(400)]) expect((await lend(bo.user.id, endsAt)).status, String(endsAt)).toBe(400);
    expect((await lend(bo.user.id, inDays(366))).status).toBe(200);
    expect((await json(await lend(ada.user.id))).error).toMatch(/already a member/);
    await container.userRepo.createAgentUser('u_bot', 'bot@agents.local', 'Bot', new Date().toISOString());
    await container.workspaceRepo.addMember(workspaceId, 'u_bot', 'member', new Date().toISOString());
    expect((await lend('u_bot')).status).toBe(400);
    expect((await lend('nobody')).status).toBe(400);
    expect((await lend(bo.user.id, inDays(3), 'team_nope')).status).toBe(404);
  });

  it('can be moved and ended early', async () => {
    const { owner, bo, design, lend, current } = await boot();
    await lend(bo.user.id, inDays(3));
    const later = inDays(9);
    await lend(bo.user.id, later);
    expect((await current()).loans).toEqual([{ userId: bo.user.id, endsAt: later }]);
    expect((await owner.call('DELETE', `/teams/${design.id}/loans/${bo.user.id}`)).status).toBe(200);
    expect((await current()).loans).toEqual([]);
    expect((await owner.call('DELETE', `/teams/${design.id}/loans/${bo.user.id}`)).status).toBe(404);
  });

  it('turns into membership if they are added, and cannot make them lead while it is a loan', async () => {
    const { owner, ada, bo, design, lend, current } = await boot();
    await lend(bo.user.id);
    await owner.call('PATCH', `/teams/${design.id}`, { name: 'Design studio' });
    expect((await current()).loans).toHaveLength(1); // other edits keep it
    // Choosing them as lead makes them a member, which ends the loan: a lead is never on loan.
    await owner.call('PATCH', `/teams/${design.id}`, { leadId: bo.user.id });
    expect(await current()).toMatchObject({ loans: [], leadId: bo.user.id });
    expect((await current()).memberIds.sort()).toEqual([ada.user.id, bo.user.id].sort());
  });

  it('goes when the person leaves the workspace or the team is deleted', async () => {
    const { owner, bo, design, lend, current, db } = await boot();
    await lend(bo.user.id);
    await owner.call('DELETE', `/workspace-members/${bo.user.id}`);
    expect((await current()).loans).toEqual([]);
    await owner.call('DELETE', `/teams/${design.id}`);
    expect(await db.selectFrom('team_loans').selectAll().execute()).toEqual([]);
  });
});

describe('loan notifications', () => {
  it('tells the person and the team at the start, then only the person about changes', async () => {
    const { owner, ada, bo, design, lend, kinds } = await boot();
    await ada.call('POST', '/notifications/read-all');
    const until = inDays(5);
    await lend(bo.user.id, until);
    expect(await kinds(bo)).toEqual(['teamLoaned']);
    expect((await json(await bo.call('GET', '/notifications'))).notifications[0].team.until).toBe(until);
    expect((await kinds(ada)).sort()).toEqual(['teamAdded', 'teamMemberLoaned']);

    await lend(bo.user.id, until); // the same date again is no news
    expect(await kinds(bo)).toHaveLength(1);
    await lend(bo.user.id, inDays(8));
    await owner.call('DELETE', `/teams/${design.id}/loans/${bo.user.id}`);
    expect((await kinds(bo)).sort()).toEqual(['teamLoanEnded', 'teamLoaned', 'teamLoaned']);
    expect(await kinds(ada)).toHaveLength(2);
  });

  it('tells someone on loan when a member joins the team', async () => {
    const { owner, ada, bo, design, lend, kinds, actor } = await boot();
    await lend(bo.user.id);
    const cy = await actor();
    await owner.call('PATCH', `/teams/${design.id}`, { memberIds: [ada.user.id, cy.user.id] });
    expect(await kinds(bo)).toContain('teamMemberJoined');
  });
});
