import { describe, expect, it, vi } from 'vitest';
import type { Team } from '../src/domain';
import { teamNotices } from '../src/services/teamNotifications';
import { bootApi } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

type J = Record<string, any>;
const json = async (r: Response) => (await r.json()) as J;

const team = (memberIds: string[], leadId?: string): Team => ({ id: 't', workspaceId: 'w', name: 'Design', memberIds, leadId, createdAt: '' });
const lines = (before: Team | undefined, after: Team, actor = 'boss') =>
  teamNotices(before, after, actor).map((n) => `${n.recipientUserId} ${n.kind}${n.userId ? ` ${n.userId}` : ''}`).sort();

describe('who hears about a team change', () => {
  it('tells a new member they joined, and the others who joined', () => {
    expect(lines(team(['a', 'b']), team(['a', 'b', 'c']))).toEqual(['a teamMemberJoined c', 'b teamMemberJoined c', 'c teamAdded']);
  });

  it('does not tell people who join together about each other', () => {
    expect(lines(undefined, team(['a', 'b']))).toEqual(['a teamAdded', 'b teamAdded']);
  });

  it('tells only the person removed', () => {
    expect(lines(team(['a', 'b']), team(['a']))).toEqual(['b teamRemoved']);
  });

  it('tells the team about a new lead, including the lead', () => {
    expect(lines(team(['a', 'b'], 'a'), team(['a', 'b'], 'b'))).toEqual(['a teamLeadChanged b', 'b teamLeadChanged b']);
  });

  it('sends one notice each when the new lead is also new to the team', () => {
    expect(lines(team(['a']), team(['a', 'c'], 'c'))).toEqual(['a teamLeadChanged c', 'c teamLeadChanged c']);
  });

  it('says nothing when a lead is only cleared, or when nothing about people changed', () => {
    expect(lines(team(['a', 'b'], 'a'), team(['a', 'b']))).toEqual([]);
    expect(lines(team(['a'], 'a'), { ...team(['a'], 'a'), name: 'Renamed' })).toEqual([]);
  });

  it('never tells the person who made the change', () => {
    expect(lines(team(['boss', 'a']), team(['boss', 'a', 'b']))).toEqual(['a teamMemberJoined b', 'b teamAdded']);
    expect(lines(undefined, team(['boss'], 'boss'))).toEqual([]);
  });
});

describe('team notifications through the API', () => {
  async function boot() {
    const api = await bootApi();
    const owner = await api.actor('owner');
    const ada = await api.actor();
    const bo = await api.actor();
    const mine = async (who: typeof ada) => (await json(await who.call('GET', '/notifications'))).notifications as J[];
    return { ...api, owner, ada, bo, mine };
  }

  it('stores them with who did it, the team and who it is about', async () => {
    const { owner, ada, bo, mine } = await boot();
    const design = await json(await owner.call('POST', '/teams', { name: 'Design', memberIds: [ada.user.id] }));
    await owner.call('PATCH', `/teams/${design.id}`, { memberIds: [ada.user.id, bo.user.id] });

    expect((await mine(bo)).map((n) => n.kind)).toEqual(['teamAdded']);
    const adas = await mine(ada);
    expect(adas.map((n) => n.kind).sort()).toEqual(['teamAdded', 'teamMemberJoined']);
    expect(adas.find((n) => n.kind === 'teamMemberJoined')).toMatchObject({
      teamName: 'Design', subjectName: bo.user.displayName, actorName: owner.user.displayName, actorId: owner.user.id, read: false,
    });
    expect(adas[0].issueId).toBeUndefined();
    expect(await mine(owner)).toEqual([]);
  });

  it('tells someone moved between teams both that they left and that they joined', async () => {
    const { owner, ada, mine } = await boot();
    const a = await json(await owner.call('POST', '/teams', { name: 'A', memberIds: [ada.user.id] }));
    const b = await json(await owner.call('POST', '/teams', { name: 'B' }));
    await owner.call('POST', '/notifications/read-all');
    await ada.call('POST', '/notifications/read-all');
    await owner.call('PATCH', `/teams/${a.id}`, { memberIds: [] });
    await owner.call('PATCH', `/teams/${b.id}`, { memberIds: [ada.user.id] });
    const unread = (await mine(ada)).filter((n) => !n.read).map((n) => `${n.kind} ${n.teamName}`).sort();
    expect(unread).toEqual(['teamAdded B', 'teamRemoved A']);
    expect((await json(await ada.call('GET', '/notifications/unread-count'))).count).toBe(2);
  });

  it('follows a rename, keeps the old name once the team is gone, and can be marked read', async () => {
    const { owner, ada, mine } = await boot();
    const t = await json(await owner.call('POST', '/teams', { name: 'Old name', memberIds: [ada.user.id] }));
    await owner.call('PATCH', `/teams/${t.id}`, { name: 'New name' });
    expect((await mine(ada)).map((n) => n.teamName)).toEqual(['New name']);
    await owner.call('DELETE', `/teams/${t.id}`);
    const [note] = await mine(ada);
    expect(note.teamName).toBe('Old name'); // the stored name: what it was called when it happened
    expect((await ada.call('POST', `/notifications/${note.id}/read`)).status).toBe(200);
  });

  it('sends nothing for a change the server refuses', async () => {
    const { owner, ada, mine } = await boot();
    await owner.call('POST', '/teams', { name: 'A' });
    expect((await owner.call('POST', '/teams', { name: 'a', memberIds: [ada.user.id] })).status).toBe(400);
    expect(await mine(ada)).toEqual([]);
  });
});
