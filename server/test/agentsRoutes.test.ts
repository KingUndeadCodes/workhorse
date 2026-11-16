import { describe, expect, it, vi } from 'vitest';
import { bootApi, fixedDecisionRuntime, seedAgent, seedIssue } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

type J = Record<string, any>;
const json = async (r: Response) => (await r.json()) as J;

const newAgentBody = (overrides: J = {}) => ({
  name: 'Triage Bot', eventFilter: ['issue.created'], allowedActionTypes: ['addComment'], approvalPolicy: { mode: 'autoApplyAll' }, budget: {}, ...overrides,
});

describe('runtimes', () => {
  it('lists the registered runtimes', async () => {
    const { actor, container } = await bootApi();
    const me = await actor();
    container.agentRuntimes.register(fixedDecisionRuntime([]));
    expect(await json(await me.call('GET', '/agent-runtimes'))).toContain('fake');
  });

  it('reports health: unknown runtime is a 404, one without a probe is healthy, one with a probe is as it says', async () => {
    const { actor, container } = await bootApi();
    const me = await actor();
    expect((await me.call('GET', '/agent-runtimes/ghost/health')).status).toBe(404);

    container.agentRuntimes.register(fixedDecisionRuntime([]));
    expect(await json(await me.call('GET', '/agent-runtimes/fake/health'))).toEqual({ ok: true });

    container.agentRuntimes.register({ id: 'probed', decide: async () => ({ toolCalls: [], text: '', tokenUsage: 0 }), checkHealth: async () => ({ ok: false, error: 'down' }) } as any);
    expect(await json(await me.call('GET', '/agent-runtimes/probed/health'))).toEqual({ ok: false, error: 'down' });
  });
});

describe('registering and editing agents', () => {
  it('creates the agent and its assignable user together, with defaults', async () => {
    const { actor, container } = await bootApi();
    const me = await actor();
    const res = await me.call('POST', '/agents', newAgentBody({ description: 'Sorts things' }));
    expect(res.status).toBe(201);
    const { agent, user } = await json(res);
    expect(agent).toMatchObject({ name: 'Triage Bot', description: 'Sorts things', runtime: 'ollama', model: 'llama3.1', contextScope: 'ticket', enabled: true, ignoreSelfTriggeredEvents: true });
    expect(user).toMatchObject({ id: agent.userId, kind: 'agent', displayName: 'Triage Bot', email: 'triage-bot.agent@local' });
    expect((await container.agentRepo.get(agent.userId))?.name).toBe('Triage Bot');
  });

  it('honours an explicit runtime, model and scope, and trims text', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const { agent } = await json(await me.call('POST', '/agents', newAgentBody({ name: '  Spaced  ', runtime: ' fake ', model: ' m1 ', contextScope: 'project' })));
    expect(agent).toMatchObject({ name: 'Spaced', runtime: 'fake', model: 'm1', contextScope: 'project' });
  });

  it('needs a name, and is closed to guests', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const guest = await actor('guest');
    expect((await me.call('POST', '/agents', newAgentBody({ name: '  ' }))).status).toBe(400);
    expect((await guest.call('POST', '/agents', newAgentBody())).status).toBe(403);
  });

  it('lists agents', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    await me.call('POST', '/agents', newAgentBody());
    expect(((await json(await me.call('GET', '/agents'))) as unknown as J[]).map((a) => a.name)).toEqual(['Triage Bot']);
  });

  it('edits only the allowed fields, and keeps the user row\'s name in step with a rename', async () => {
    const { actor, container } = await bootApi();
    const me = await actor();
    const { agent } = await json(await me.call('POST', '/agents', newAgentBody()));
    const res = await me.call('PATCH', `/agents/${agent.userId}`, {
      name: ' Renamed ', enabled: false, model: 'm2', userId: 'hijack', projectId: 'proj_test', workspaceId: 'ws_other', createdAt: 'yesterday',
    });
    const merged = await json(res);
    expect(merged).toMatchObject({ name: 'Renamed', enabled: false, model: 'm2', userId: agent.userId, workspaceId: agent.workspaceId, projectId: null, createdAt: agent.createdAt });
    expect((await container.userRepo.getById(agent.userId))?.displayName).toBe('Renamed');
  });

  it('404s for an unknown agent and refuses guests', async () => {
    const { actor } = await bootApi();
    const me = await actor();
    const guest = await actor('guest');
    expect((await me.call('PATCH', '/agents/nope', { name: 'x' })).status).toBe(404);
    expect((await guest.call('PATCH', '/agents/nope', { name: 'x' })).status).toBe(403);
  });
});

describe('triggering and approving runs', () => {
  async function withAttachedAgent(policy: J = { mode: 'autoApplyAll' }) {
    const api = await bootApi();
    const me = await api.actor();
    api.container.agentRuntimes.register(fixedDecisionRuntime([{ name: 'addComment', input: { body: 'Looked at it.' } }], 'ok'));
    const agent = await seedAgent(api.container.userRepo, api.container.agentRepo, { workspaceId: api.workspaceId, approvalPolicy: policy as any });
    const issue = await seedIssue(api.container.issueRepo, { reporterId: me.user.id });
    await api.container.issueRepo.assignAgent(issue.id, agent.userId, new Date().toISOString());
    return { ...api, me, agent, issue };
  }

  it('runs an agent on an attached issue, and the comment lands', async () => {
    const { me, agent, issue, container } = await withAttachedAgent();
    const res = await me.call('POST', `/agents/${agent.userId}/trigger`, { issueId: issue.id });
    expect(res.status).toBe(201);
    const { event, run } = await json(res);
    expect(event.payload.type).toBe('agent.manuallyTriggered');
    expect(run.status).toBe('applied');
    expect((await container.issueRepo.listCommentsFor(issue.id)).map((c) => c.body.plainText)).toContain('Looked at it.');
    expect(((await json(await me.call('GET', '/agent-runs'))) as unknown as J[]).map((r) => r.id)).toContain(run.id);
  });

  it('triggers without an issue as a bare event, with no run', async () => {
    const { me, agent } = await withAttachedAgent();
    const { event, run } = await json(await me.call('POST', `/agents/${agent.userId}/trigger`, {}));
    expect(event.payload.type).toBe('agent.manuallyTriggered');
    expect(run).toBeUndefined();
  });

  it('maps failures to the right status', async () => {
    const { me, agent, actor, container } = await withAttachedAgent();
    const guest = await actor('guest');
    expect((await guest.call('POST', `/agents/${agent.userId}/trigger`, {})).status).toBe(403);
    expect((await me.call('POST', '/agents/nope/trigger', {})).status).toBe(404);
    expect((await me.call('POST', `/agents/${agent.userId}/trigger`, { issueId: 'nope' })).status).toBe(404);

    const unattached = await seedIssue(container.issueRepo, { reporterId: me.user.id });
    const res = await me.call('POST', `/agents/${agent.userId}/trigger`, { issueId: unattached.id });
    expect(res.status).toBe(400);
    expect((await json(res)).error).toMatch(/Attach this agent/);

    await container.agentRepo.update({ ...agent, enabled: false });
    expect((await me.call('POST', `/agents/${agent.userId}/trigger`, {})).status).toBe(400);
  });

  it('holds a run for approval, and applies it once approved', async () => {
    const { me, agent, issue, container } = await withAttachedAgent({ mode: 'requireApprovalForAll' });
    const { run } = await json(await me.call('POST', `/agents/${agent.userId}/trigger`, { issueId: issue.id }));
    expect(run.status).toBe('awaitingApproval');
    expect(await container.issueRepo.listCommentsFor(issue.id)).toEqual([]);

    const approved = await json(await me.call('POST', `/agent-runs/${run.id}/approve`));
    expect(approved.run.status).toBe('applied');
    expect(await container.issueRepo.listCommentsFor(issue.id)).toHaveLength(1);
    // A run can only be decided once.
    expect((await me.call('POST', `/agent-runs/${run.id}/approve`)).status).toBe(404);
  });

  it('discards a run that is rejected', async () => {
    const { me, agent, issue, container } = await withAttachedAgent({ mode: 'requireApprovalForAll' });
    const { run } = await json(await me.call('POST', `/agents/${agent.userId}/trigger`, { issueId: issue.id }));
    const rejected = await json(await me.call('POST', `/agent-runs/${run.id}/reject`));
    expect(rejected.run.status).toBe('rejected');
    expect(await container.issueRepo.listCommentsFor(issue.id)).toEqual([]);
  });

  it('404s on unknown runs and keeps guests from deciding', async () => {
    const { me, actor } = await withAttachedAgent();
    const guest = await actor('guest');
    expect((await me.call('POST', '/agent-runs/nope/approve')).status).toBe(404);
    expect((await me.call('POST', '/agent-runs/nope/reject')).status).toBe(404);
    expect((await guest.call('POST', '/agent-runs/nope/approve')).status).toBe(403);
    expect((await guest.call('POST', '/agent-runs/nope/reject')).status).toBe(403);
  });
});
