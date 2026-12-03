import { describe, expect, it } from 'vitest';
import type { IssueLink } from '$domain';
import type { AgentRun, AutomationAction, Comment, EventEnvelope, User, Workflow } from '$domain';
import {
  labelChipStyle,
  agentRunStatusLabel, avatarColor, legalColumnTarget, legalTargetStatusIds, describeAutomationAction, describeEvent, describeEventType, formatBucketLabel, formatDuration, formatHours,
  formatRelativeDate, formatTokenCount, groupActivityEvents, groupIssueLinks, initials, openBlockerKeys, relationFor, relationToStored, openAssignedIssueCount, priorityIcon, recentRunsForAgent, removeCommentSubtree, splitHumansAndAgents,
  storyPointColor, storyPointDueDateWarning, totalTokensForAgent, typeIcon, colorForEpic, chartCeiling, loanEndedBetween, shortDate } from '../src/lib/util';

// Echoes the key and params, so assertions check *which* message was chosen and *what* it was filled with.
const t = (key: string, params?: Record<string, string | number>) => (params ? `${key}${JSON.stringify(params)}` : key);
const tn = (key: string, count: number) => `${key}:${count}`;

describe('removeCommentSubtree', () => {
  const c = (id: string, parentCommentId?: string) => ({ id, parentCommentId }) as Comment;

  it('removes a comment and every reply beneath it, however deep', () => {
    const list = [c('a'), c('b', 'a'), c('c', 'b'), c('d'), c('e', 'd')];
    expect(removeCommentSubtree(list, 'a').map((x) => x.id)).toEqual(['d', 'e']);
  });

  it('handles replies listed before their parent', () => {
    const list = [c('c', 'b'), c('b', 'a'), c('a')];
    expect(removeCommentSubtree(list, 'a')).toEqual([]);
  });

  it('leaves siblings alone and does not mutate the input', () => {
    const list = [c('a'), c('b', 'a'), c('x')];
    expect(removeCommentSubtree(list, 'b').map((x) => x.id)).toEqual(['a', 'x']);
    expect(list).toHaveLength(3);
  });
});

describe('people helpers', () => {
  it('initials takes up to two uppercase initials', () => {
    expect(initials('Jordan Cole')).toBe('JC');
    expect(initials('madonna')).toBe('M');
    expect(initials('Mary Jane Watson')).toBe('MJ');
  });

  it('avatarColor is deterministic per id and always a palette color', () => {
    expect(avatarColor('u_123')).toBe(avatarColor('u_123'));
    const colors = new Set(Array.from({ length: 50 }, (_, i) => avatarColor(`user-${i}`)));
    expect(colors.size).toBeGreaterThan(3);
  });

  it('splitHumansAndAgents puts agents in their own group', () => {
    const { humans, agents } = splitHumansAndAgents([{ kind: 'human', n: 1 }, { kind: 'agent', n: 2 }, { kind: 'human', n: 3 }]);
    expect(humans.map((u) => u.n)).toEqual([1, 3]);
    expect(agents.map((u) => u.n)).toEqual([2]);
  });
});

describe('agent run helpers', () => {
  const run = (agentUserId: string, startedAt: string, tokenUsage?: number) => ({ agentUserId, startedAt, tokenUsage }) as AgentRun;
  const runs = [run('a1', '2026-01-01', 100), run('a1', '2026-01-03', 50), run('a2', '2026-01-02', 999), run('a1', '2026-01-02')];

  it('totals tokens for one agent only, treating a missing usage as 0', () => {
    expect(totalTokensForAgent('a1', runs)).toBe(150);
    expect(totalTokensForAgent('nobody', runs)).toBe(0);
  });

  it('lists an agent\'s runs newest first, capped by the limit', () => {
    expect(recentRunsForAgent('a1', runs).map((r) => r.startedAt)).toEqual(['2026-01-03', '2026-01-02', '2026-01-01']);
    expect(recentRunsForAgent('a1', runs, 1)).toHaveLength(1);
  });

  it('formats token counts compactly', () => {
    expect([formatTokenCount(999), formatTokenCount(1500), formatTokenCount(2_500_000)]).toEqual(['999', '1.5k', '2.5M']);
  });

  it('labels a run status through the translator', () => {
    expect(agentRunStatusLabel('awaitingApproval', t)).toBe('agentsSettings.statusLabels.awaitingApproval');
  });
});

describe('icons', () => {
  it('maps priorities, defaulting to a flat dash', () => {
    expect(['highest', 'high', 'medium', 'low', 'lowest', 'weird'].map(priorityIcon)).toEqual(['chevup2', 'chevup', 'minus', 'chevdown', 'chevdown2', 'minus']); // lowest has its own, so it differs from low beside it
  });
  it('maps issue types, defaulting to story', () => {
    expect([typeIcon('Bug'), typeIcon('Task'), typeIcon('Epic')]).toEqual(['bug', 'task', 'story']);
  });
});

describe('time formatting', () => {
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

  it('formatRelativeDate: today, N days ago (plural-aware), then a locale date after a month', () => {
    expect(formatRelativeDate(new Date().toISOString(), t, tn)).toBe('relativeDate.today');
    expect(formatRelativeDate(daysAgo(3), t, tn)).toBe('relativeDate.daysAgo:3');
    expect(formatRelativeDate(daysAgo(45), t, tn)).toBe(new Date(daysAgo(45)).toLocaleDateString('en'));
  });

  it('formatDuration shows whole hours bare and others to one decimal', () => {
    expect([formatDuration(21600), formatDuration(9000), formatDuration(0)]).toEqual(['6h', '2.5h', '0h']);
  });

  it('formatHours follows the locale\'s separators', () => {
    expect(formatHours(6.5, 'en')).toBe('6.5');
    expect(formatHours(6.5, 'de')).toBe('6,5');
    expect(formatHours(6.456, 'en', 2)).toBe('6.46');
  });

  it('formatBucketLabel picks hour / weekday / date by window', () => {
    const iso = '2026-03-04T15:00:00';
    expect(formatBucketLabel(iso, '24h')).toBe(new Date(iso).toLocaleTimeString('en', { hour: 'numeric' }));
    expect(formatBucketLabel(iso, '1w')).toBe('Wed');
    expect(formatBucketLabel(iso, '30d')).toBe('Mar 4');
  });
});

describe('story points', () => {
  it('colors known sizes and falls back to theme tokens for others', () => {
    expect(storyPointColor(13)).toEqual({ bg: 'var(--critical-solid)', text: 'var(--critical-solid-on)' });
    expect(storyPointColor(4)).toEqual({ bg: 'var(--surface-2)', text: 'var(--text-2)' });
  });

  describe('storyPointDueDateWarning', () => {
    const today = new Date('2026-06-10T09:00:00');

    it('says nothing without a due date or for an unknown size', () => {
      expect(storyPointDueDateWarning(5, undefined, t, tn, today)).toBeNull();
      expect(storyPointDueDateWarning(4, '2026-06-10', t, tn, today)).toBeNull();
    });

    it('flags a due date in the past', () => {
      expect(storyPointDueDateWarning(3, '2026-06-09', t, tn, today)).toBe('storyPointWarning.pastDue{"points":3}');
    });

    it('flags a due date sooner than the size\'s typical effort, but not one with enough runway', () => {
      expect(storyPointDueDateWarning(8, '2026-06-12', t, tn, today)).toContain('storyPointWarning.tooSoon');
      expect(storyPointDueDateWarning(8, '2026-06-17', t, tn, today)).toBeNull();
    });

    it('expresses sub-day estimates in hours', () => {
      expect(storyPointDueDateWarning(1, '2026-06-10', t, tn, today)).toContain('storyPointWarning.hoursDuration');
    });
  });
});

describe('activity descriptions', () => {
  const ctx = {
    workflow: { statuses: [{ id: 's1', name: 'To Do' }, { id: 's2', name: 'Done' }] } as Workflow,
    labels: [{ id: 'l1', name: 'urgent' }] as never,
    users: [{ id: 'u1', displayName: 'Jordan' }, { id: 'u2', displayName: 'Sam' }] as User[],
  };
  const ev = (payload: object) => ({ payload }) as EventEnvelope;

  it('describeEventType maps known types and de-dots unknown ones', () => {
    expect(describeEventType('issue.statusChanged', t)).toBe('activity.eventType.issueStatusChanged');
    expect(describeEventType('comment.mentioned', t)).toBe('activity.eventType.commentMentioned');
    expect(describeEventType('agent.runApplied' as never, t)).toBe('agent runApplied');
  });

  it('describeEvent resolves ids to names, falling back to the raw id', () => {
    expect(describeEvent(ev({ type: 'issue.statusChanged', fromStatusId: 's1', toStatusId: 's2' }), ctx, t)).toBe('activity.event.issueStatusChanged{"from":"To Do","to":"Done"}');
    expect(describeEvent(ev({ type: 'issue.resolved', statusId: 'gone' }), ctx, t)).toBe('activity.event.issueResolved{"status":"gone"}');
    expect(describeEvent(ev({ type: 'issue.assigneesChanged', fromUserIds: ['u1'], toUserIds: ['u2'] }), ctx, t)).toBe('activity.event.assigneesChangedTo{"from":"Jordan","to":"Sam"}');
    expect(describeEvent(ev({ type: 'issue.assigneesChanged', fromUserIds: [], toUserIds: [] }), ctx, t)).toContain('assigneesUnassignedAll');
  });

  it('describeEvent distinguishes a reply from a top-level comment, and a cleared due date from a set one', () => {
    expect(describeEvent(ev({ type: 'comment.created', parentCommentId: 'c0' }), ctx, t)).toBe('activity.event.commentReplied');
    expect(describeEvent(ev({ type: 'comment.created' }), ctx, t)).toBe('activity.event.commentCreated');
    expect(describeEvent(ev({ type: 'issue.dueDateChanged', toDueDate: '2026-01-01' }), ctx, t)).toContain('dueDateSet');
    expect(describeEvent(ev({ type: 'issue.dueDateChanged' }), ctx, t)).toBe('activity.event.dueDateCleared');
  });

  it('describeEvent falls back to a readable version of the type for the long tail', () => {
    expect(describeEvent(ev({ type: 'issue.repoFileRead' }), ctx, t)).toBe('issue repoFileRead');
  });

  it('describeAutomationAction names each action, truncating long comment bodies', () => {
    const c = { workflow: ctx.workflow, users: ctx.users, fieldDefinitions: [{ id: 'f1', name: 'Severity' }] as never };
    const d = (a: AutomationAction) => describeAutomationAction(a, c, t);
    expect(d({ type: 'transitionStatus', toStatusId: 's2' })).toBe('automation.action.transitionStatus{"status":"Done"}');
    expect(d({ type: 'assignTo', userId: 'u1' })).toBe('automation.action.assignTo{"name":"Jordan"}');
    expect(d({ type: 'addComment', body: 'x'.repeat(40) })).toContain(`${'x'.repeat(30)}…`);
    expect(d({ type: 'addComment', body: 'short' })).toContain('"short"');
    expect(d({ type: 'setField', fieldId: 'f1', value: 'high' })).toBe('automation.action.setField{"field":"Severity","value":"\\"high\\""}');
    expect(d({ type: 'readRepoFile', path: 'README.md' })).toBe('automation.action.readRepoFile{"path":"README.md"}');
    expect(d({ type: 'writeRepoFile', path: 'a.ts', content: '', branchName: 'b' })).toBe('automation.action.writeRepoFile{"path":"a.ts","branch":"b"}');
  });
});

describe('workflow transitions (what the UI may offer)', () => {
  const workflow = {
    statuses: [],
    transitions: [
      { id: 't1', name: 'Start', fromStatusId: 'todo', toStatusId: 'doing' },
      { id: 't2', name: 'Finish', fromStatusId: 'doing', toStatusId: 'done' },
      { id: 't3', name: 'Reopen', fromStatusId: '*', toStatusId: 'todo' },
    ],
  } as unknown as Workflow;

  it('legalTargetStatusIds follows the transitions out of the current status, plus wildcards', () => {
    expect([...legalTargetStatusIds(workflow, 'todo')]).toEqual(['doing']);
    expect([...legalTargetStatusIds(workflow, 'doing')].sort()).toEqual(['done', 'todo']);
    expect([...legalTargetStatusIds(workflow, 'done')]).toEqual(['todo']);
  });

  it('never lists the current status itself, even when a wildcard points at it', () => {
    expect(legalTargetStatusIds(workflow, 'todo').has('todo')).toBe(false);
  });

  it('offers nothing for an unknown status without a wildcard, and nothing while the workflow is still loading', () => {
    expect([...legalTargetStatusIds(workflow, 'ghost')]).toEqual(['todo']); // only the wildcard applies
    expect(legalTargetStatusIds(null, 'todo').size).toBe(0);
    expect(legalTargetStatusIds(undefined, 'todo').size).toBe(0);
  });

  it('legalColumnTarget picks the first status in the column the issue may actually move to', () => {
    expect(legalColumnTarget(workflow, ['review', 'doing'], 'todo')).toBe('doing'); // skips a status it can't reach
    expect(legalColumnTarget(workflow, ['done'], 'todo')).toBeUndefined(); // To Do -> Done isn't a transition
    expect(legalColumnTarget(workflow, ['todo'], 'done')).toBe('todo');
    expect(legalColumnTarget(workflow, [], 'todo')).toBeUndefined();
  });
});


describe('groupActivityEvents', () => {
  type Ev = Parameters<typeof groupActivityEvents>[0][number];
  // Local-time constructor, so the hour boundaries mean the same in any timezone the tests run in.
  const at = (h: number, m: number) => new Date(2026, 5, 10, h, m).toISOString();
  const user = (id: string) => ({ kind: 'user', userId: id }) as Ev['actor'];
  const ev = (id: string, actor: Ev['actor'], when: string): Ev => ({ id, actor, occurredAt: when, type: 'issue.updated' });
  const shape = (events: Ev[]) => groupActivityEvents(events).map((g) => g.events.map((e) => e.id));

  it('makes a lone event a group of one', () => {
    expect(shape([ev('a', user('u1'), at(14, 5))])).toEqual([['a']]);
  });

  it('merges one actor\'s events within the same clock hour, keeping the first id and the order', () => {
    const groups = groupActivityEvents([ev('a', user('u1'), at(14, 5)), ev('b', user('u1'), at(14, 30)), ev('c', user('u1'), at(14, 59))]);
    expect(groups).toHaveLength(1);
    expect(groups[0].id).toBe('a');
    expect(groups[0].events.map((e) => e.id)).toEqual(['a', 'b', 'c']);
  });

  it('splits at the hour boundary even when the events are minutes apart', () => {
    expect(shape([ev('a', user('u1'), at(14, 59)), ev('b', user('u1'), at(15, 1))])).toEqual([['a'], ['b']]);
  });

  it('only merges consecutive events: A, B, A is three groups', () => {
    expect(shape([ev('a', user('u1'), at(14, 1)), ev('b', user('u2'), at(14, 2)), ev('c', user('u1'), at(14, 3))])).toEqual([['a'], ['b'], ['c']]);
  });

  it('keeps a person, an automation rule and the system apart, and different rules apart', () => {
    const rule = (id: string) => ({ kind: 'automation', ruleId: id }) as Ev['actor'];
    expect(
      shape([ev('a', user('u1'), at(14, 1)), ev('b', rule('r1'), at(14, 1)), ev('c', rule('r2'), at(14, 1)), ev('d', { kind: 'system' } as Ev['actor'], at(14, 1)), ev('e', { kind: 'system' } as Ev['actor'], at(14, 2))]),
    ).toEqual([['a'], ['b'], ['c'], ['d', 'e']]);
  });

  it('returns nothing for no events', () => {
    expect(groupActivityEvents([])).toEqual([]);
  });
});

describe('openAssignedIssueCount', () => {
  const workflow = { statuses: [{ id: 's-todo', categoryId: 'c-todo' }, { id: 's-done', categoryId: 'c-done' }] } as unknown as Workflow;
  const categories = [{ id: 'c-todo', type: 'todo' }, { id: 'c-done', type: 'done' }];
  const issues = [
    { assigneeIds: ['u1'], statusId: 's-todo' },
    { assigneeIds: ['u1', 'u2'], statusId: 's-todo' },
    { assigneeIds: ['u1'], statusId: 's-done' },
    { assigneeIds: ['u2'], statusId: 's-todo' },
  ];

  it('counts only issues assigned to the person whose status is not in a done category', () => {
    expect(openAssignedIssueCount('u1', issues, workflow, categories)).toBe(2);
    expect(openAssignedIssueCount('u2', issues, workflow, categories)).toBe(2);
    expect(openAssignedIssueCount('nobody', issues, workflow, categories)).toBe(0);
  });

  it('counts an attached AI agent as assigned, since agents are never assignees', () => {
    const withAgent = [...issues, { assigneeIds: [], agentAssignments: ['bot'], statusId: 's-todo' }, { assigneeIds: [], agentAssignments: ['bot'], statusId: 's-done' }];
    expect(openAssignedIssueCount('bot', withAgent, workflow, categories)).toBe(1);
  });

  it('treats everything as open when the workflow has not loaded', () => {
    expect(openAssignedIssueCount('u1', issues, null, categories)).toBe(3);
  });
});

describe('issue links', () => {
  const link = (id: string, type: IssueLink['type'], source: string, target: string, createdAt = '2026-01-01T00:00:00Z') => ({ id, type, sourceIssueId: source, targetIssueId: target, createdAt, createdBy: 'u1' }) as IssueLink;

  it('reads each link one way from its source and the other way from its target', () => {
    const cases: [IssueLink['type'], string, string][] = [
      ['blocks', 'blocks', 'blockedBy'],
      ['causes', 'causes', 'causedBy'],
      ['duplicates', 'duplicates', 'duplicatedBy'],
      ['clones', 'clones', 'clonedBy'],
      ['relatesTo', 'relatesTo', 'relatesTo'],
    ];
    for (const [type, fromSource, fromTarget] of cases) {
      expect(relationFor('A', link('l', type, 'A', 'B'))).toBe(fromSource);
      expect(relationFor('B', link('l', type, 'A', 'B'))).toBe(fromTarget);
    }
  });

  it('stores a relation chosen from this issue so the direction is right ("is blocked by B" is saved as "B blocks this")', () => {
    expect(relationToStored('blocks')).toEqual({ type: 'blocks', reverse: false });
    expect(relationToStored('blockedBy')).toEqual({ type: 'blocks', reverse: true });
    expect(relationToStored('clonedBy')).toEqual({ type: 'clones', reverse: true });
    expect(relationToStored('relatesTo')).toEqual({ type: 'relatesTo', reverse: false });
  });

  it('groups by relation with what blocks you first, oldest first within a group, ignoring links that are not this issue\'s', () => {
    const links = [
      link('1', 'relatesTo', 'A', 'B', '2026-01-03T00:00:00Z'),
      link('2', 'blocks', 'A', 'C', '2026-01-02T00:00:00Z'),
      link('3', 'blocks', 'D', 'A', '2026-01-05T00:00:00Z'),
      link('4', 'blocks', 'E', 'A', '2026-01-04T00:00:00Z'),
      link('5', 'blocks', 'X', 'Y'),
    ];
    const groups = groupIssueLinks('A', links);
    expect(groups.map((g) => g.relation)).toEqual(['blockedBy', 'blocks', 'relatesTo']);
    expect(groups[0].links.map((l) => l.otherId)).toEqual(['E', 'D']);
    expect(groups[1].links.map((l) => l.otherId)).toEqual(['C']);
  });

  it('names the unfinished blockers of each issue, skipping finished ones and non-blocking links', () => {
    const issues = [
      { id: 'A', key: 'P-1', statusId: 's-todo' },
      { id: 'B', key: 'P-2', statusId: 's-todo' },
      { id: 'C', key: 'P-3', statusId: 's-done' },
      { id: 'D', key: 'P-4', statusId: 's-todo' },
    ];
    const links = [link('1', 'blocks', 'A', 'B'), link('2', 'blocks', 'C', 'B'), link('3', 'blocks', 'D', 'B'), link('4', 'relatesTo', 'A', 'D')];
    const result = openBlockerKeys(links, issues, new Set(['s-done']));
    expect(result.get('B')).toEqual(['P-1', 'P-4']);
    expect(result.has('D')).toBe(false);
  });
});

describe('readableTextOn', () => {
  it('picks white on dark backgrounds and near-black on light ones', async () => {
    const { readableTextOn } = await import('../src/lib/util');
    expect(readableTextOn('#137A6E')).toBe('#fff');
    expect(readableTextOn('#C9A227')).toBe('#1A1A1A');
    expect(readableTextOn('not-a-color')).toBe('#fff');
  });
});

describe('labelChipStyle', () => {
  it('hands the label colour to the chip, falling back to grey when it has none', () => {
    expect(labelChipStyle('#137A6E')).toBe('--label:#137A6E');
    expect(labelChipStyle(undefined)).toBe('--label:var(--text-3)');
  });
});

describe('colorForEpic', () => {
  it('gives an epic the same colour every time, and not every epic the same one', () => {
    const ids = ['epic_a', 'epic_b', 'epic_c', 'epic_d', 'epic_e', 'epic_f'];
    expect(ids.map(colorForEpic)).toEqual(ids.map(colorForEpic));
    expect(new Set(ids.map(colorForEpic)).size).toBeGreaterThan(1);
  });
});

describe('chartCeiling', () => {
  const hours = (n: number) => chartCeiling(n * 3600) / 3600;
  it('tops a chart with a round number of hours, never below the tallest bar', () => {
    expect([0, 0.5, 1, 1.5, 3, 9, 11, 44, 130].map(hours)).toEqual([1, 1, 1, 2, 4, 10, 20, 60, 200]);
  });
});

describe('shortDate', () => {
  it('leaves the year off only for this year, and keeps the day it was given', () => {
    const today = new Date(2026, 11, 1);
    expect(shortDate('2026-12-03', 'en', today)).toBe('Dec 3');
    expect(shortDate('2027-01-01', 'en', today)).toBe('Jan 1, 2027');
  });
});

describe('loanEndedBetween', () => {
  const teams = [{ loans: [{ endsAt: '2026-12-01T18:00:00Z' }] }, { loans: undefined }, {}];
  const at = (iso: string) => Date.parse(iso);
  it('is true only when a loan ended inside the window', () => {
    expect(loanEndedBetween(teams, at('2026-12-01T17:59:00Z'), at('2026-12-01T18:00:30Z'))).toBe(true);
    expect(loanEndedBetween(teams, at('2026-12-01T17:00:00Z'), at('2026-12-01T17:59:00Z'))).toBe(false);
    expect(loanEndedBetween(teams, at('2026-12-01T18:00:00Z'), at('2026-12-01T19:00:00Z'))).toBe(false); // it had already ended
  });
});

