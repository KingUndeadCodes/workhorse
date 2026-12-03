import { PROJECT_COLORS, STORY_POINT_VALUES } from '$domain';
import type { ActivityEventSummary } from './api';
import type { AgentRun, AgentRunStatus, AutomationAction, Comment, EventEnvelope, EventType, FieldDefinition, IssueLink, IssueLinkType, Label, Mentionable, StatsWindow, User, Workflow } from '$domain';

/** The resolved value of the `t`/`tn` i18n stores (see `lib/i18n/index.ts`) — plain functions,
 * not stores, since these are called from ordinary functions below rather than `.svelte`
 * markup. Callers pass `$t`/`$tn` from their own component. */
type Translate = (key: string, params?: Record<string, string | number>) => string;
type TranslatePlural = (key: string, count: number, params?: Record<string, string | number>) => string;

export type { Mentionable };

/**
 * Removes a comment and every reply beneath it (transitively) from a comment list — the local
 * mirror of the server's cascade delete (IssueRepository.deleteComment). Shared by the
 * locally-initiated delete path (stores/workspace.ts's removeComment) and the WebSocket-driven
 * one (ws.ts's comment.deleted handler) so the two can't silently diverge on what counts as
 * "beneath" a deleted comment.
 */
export function removeCommentSubtree(list: Comment[], commentId: string): Comment[] {
  const toRemove = new Set([commentId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of list) {
      if (c.parentCommentId && toRemove.has(c.parentCommentId) && !toRemove.has(c.id)) {
        toRemove.add(c.id);
        grew = true;
      }
    }
  }
  return list.filter((c) => !toRemove.has(c.id));
}

/** Up to two uppercase initials from a display name, e.g. "Jordan Cole" -> "JC". */
export function initials(name: string): string {
  return name
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

/** Cheap, deterministic string hash (djb2) — not cryptographic, just needs to spread ids evenly across {@link PROJECT_COLORS}. */
function hashString(s: string): number {
  let hash = 5381;
  for (let i = 0; i < s.length; i++) hash = (hash * 33) ^ s.charCodeAt(i);
  return hash >>> 0;
}

/**
 * A user's avatar color, deterministic from their id — same on-brand palette
 * {@link PROJECT_COLORS} uses (one curated non-purple/non-black set instead of a second one
 * just for avatars), picked by hashing the id instead of a fixed per-user lookup table. A
 * fixed table only ever covered the ~7 seed users and silently gave everyone else the exact
 * same fallback gray; hashing spreads every user (seed or real) across the whole palette, and
 * stays stable for a given id since the hash is pure.
 */
export function avatarColor(userId: string): string {
  return PROJECT_COLORS[hashString(userId) % PROJECT_COLORS.length];
}

/** What kind of step a board column is, from the category of its first status; drives the column's dot color. */
export function columnKind(statusIds: string[], workflow: Workflow | null, categories: { id: string; type: 'todo' | 'inProgress' | 'done' }[]): 'todo' | 'inProgress' | 'done' {
  const status = workflow?.statuses.find((x) => x.id === statusIds[0]);
  return categories.find((c) => c.id === status?.categoryId)?.type ?? 'todo';
}

/** White or near-black, whichever reads better on a `#RRGGBB` background (WCAG relative luminance). */
export function readableTextOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return '#fff';
  const channel = (i: number) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  // Whichever contrasts more. A fixed cut-off got mid-tones wrong. 0.0103 is the luminance of #1A1A1A.
  const withWhite = 1.05 / (luminance + 0.05);
  const withDark = (luminance + 0.05) / (0.0103 + 0.05);
  return withDark > withWhite ? '#1A1A1A' : '#fff';
}

/** A user's plain display name — callers that render this as visible text should pair it with
 * an <Icon name="robot"> when `user.kind === 'agent'` (see CommentThread/IssueDrawer/etc.)
 * rather than baking a text marker in here; this stays plain since it also feeds non-visual
 * uses like an <Avatar>'s title attribute, where an icon can't go. */
export function displayName(user: { kind?: string; displayName: string }): string {
  return user.displayName;
}

/**
 * Splits a user list into humans first, agents last — the grouping every people-picker
 * (assignee list, etc.) uses so AI agents always sit in their own section at the bottom.
 */
export function splitHumansAndAgents<T extends { kind: string }>(users: T[]): { humans: T[]; agents: T[] } {
  return { humans: users.filter((u) => u.kind !== 'agent'), agents: users.filter((u) => u.kind === 'agent') };
}

/** All-time token usage across every run an agent has ever made — the same field `withinBudget`
 * sums for `maxSpendPerDay` (server/src/services/EventEngine.ts), just not scoped to today here. */
export function totalTokensForAgent(agentUserId: string, agentRuns: AgentRun[]): number {
  return agentRuns.filter((r) => r.agentUserId === agentUserId).reduce((sum, r) => sum + (r.tokenUsage ?? 0), 0);
}

/** Every run for one agent, newest first — from the already-loaded `agentRuns` store, no extra fetch. */
export function recentRunsForAgent(agentUserId: string, agentRuns: AgentRun[], limit = 5): AgentRun[] {
  return agentRuns
    .filter((r) => r.agentUserId === agentUserId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, limit);
}

export function formatTokenCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return `${n}`;
}

export function agentRunStatusLabel(status: AgentRunStatus, t: Translate): string {
  return t(`agentsSettings.statusLabels.${status}`);
}

/**
 * The statuses an issue currently in `fromStatusId` may move to: every transition leaving that status (or
 * leaving `'*'`, meaning "from anywhere"). The server enforces the same rule on every status edit
 * (routes/issues.ts's checkTransition) — this is what lets the UI offer only moves that will succeed.
 */
export function legalTargetStatusIds(workflow: Workflow | null | undefined, fromStatusId: string): Set<string> {
  const targets = new Set<string>();
  for (const t of workflow?.transitions ?? []) {
    if ((t.fromStatusId === fromStatusId || t.fromStatusId === '*') && t.toStatusId !== fromStatusId) targets.add(t.toStatusId);
  }
  return targets;
}

/** Which of a board column's statuses (a column can hold several) an issue in `fromStatusId` can actually move to — the first legal one, or `undefined` if the column is off-limits for it. */
export function legalColumnTarget(workflow: Workflow | null | undefined, columnStatusIds: string[], fromStatusId: string): string | undefined {
  const legal = legalTargetStatusIds(workflow, fromStatusId);
  return columnStatusIds.find((id) => legal.has(id));
}

/** Maps an {@link IssuePriority} to the icon name that represents it (see public/icons.svg). */
export function priorityIcon(priority: string): string {
  switch (priority) {
    case 'highest':
      return 'chevup2';
    case 'high':
      return 'chevup';
    case 'low':
      return 'chevdown';
    case 'lowest':
      return 'chevdown2';
    default:
      return 'minus';
  }
}

/** The epics among `issues`: those of the issue type named "Epic" (the board draws a lane for each), oldest first as listed. */
export function epicsAmong<T extends { issueTypeId: string }>(issues: T[], types: { id: string; name: string }[]): T[] {
  const epicTypeId = types.find((t) => t.name === 'Epic')?.id;
  return epicTypeId ? issues.filter((i) => i.issueTypeId === epicTypeId) : [];
}

/** Maps an issue type's display name to the icon name that represents it. */
export function typeIcon(typeName: string): string {
  if (typeName === 'Bug') return 'bug';
  if (typeName === 'Task') return 'task';
  return 'story';
}

/** A calendar day, like "Dec 14, 2026", in the viewer's own time zone. */
export function formatDay(iso: string, localeId = 'en'): string {
  return new Date(iso).toLocaleDateString(localeId, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** A moment as the `YYYY-MM-DD` a date input holds, in local time. */
export function toDateInput(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** The last moment, local time, of the day a date input holds, as ISO. `undefined` if it doesn't hold a date. */
export function endOfDayIso(value: string): string | undefined {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!parts) return undefined;
  return new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]), 23, 59, 59, 999).toISOString();
}

/** Formats an ISO timestamp as "today", "N days ago", or a locale date beyond a month.
 * `localeId` only affects that last, `toLocaleDateString` case — pass the active `Locale`. */
export function formatRelativeDate(iso: string, t: Translate, tn: TranslatePlural, localeId = 'en'): string {
  const then = new Date(iso).getTime();
  const now = Date.now();
  const diffMs = now - then;
  const dayMs = 24 * 60 * 60 * 1000;
  const days = Math.round(diffMs / dayMs);
  if (days <= 0) return t('relativeDate.today');
  if (days < 30) return tn('relativeDate.daysAgo', days);
  return new Date(iso).toLocaleDateString(localeId);
}

/** Formats a duration in seconds as whole or one-decimal hours, e.g. "6h" or "2.5h". */
export function formatDuration(seconds: number): string {
  const hours = seconds / 3600;
  return `${hours % 1 === 0 ? hours : hours.toFixed(1)}h`;
}

/** Formats a fractional hour count via `Intl.NumberFormat` — just the numeral (e.g. "6.5"),
 * callers supply their own unit/suffix text. Pass the active `Locale` so grouping/decimal
 * separators match it (e.g. "6,5" in most European locales) rather than always reading English. */
export function formatHours(hours: number, localeId = 'en', maximumFractionDigits = 1): string {
  return new Intl.NumberFormat(localeId, { maximumFractionDigits }).format(hours);
}

/** X-axis label for one time-spent bucket — hour-of-day for the 24h window (hourly buckets), short weekday/date for 1w/30d (daily buckets). */
export function formatBucketLabel(iso: string, window: StatsWindow, localeId = 'en'): string {
  const date = new Date(iso);
  if (window === '24h') return date.toLocaleTimeString(localeId, { hour: 'numeric' });
  if (window === '1w') return date.toLocaleDateString(localeId, { weekday: 'short' });
  return date.toLocaleDateString(localeId, { month: 'short', day: 'numeric' });
}

export type StoryPointValue = (typeof STORY_POINT_VALUES)[number];

/** Background/text colors per story point value: neutral grays for small sizes, warming to the warning and critical colors as size grows. Built from theme tokens so it reads correctly in light and dark. */
const STORY_POINT_COLORS: Record<StoryPointValue, { bg: string; text: string }> = {
  1: { bg: 'color-mix(in srgb, var(--text) 6%, var(--surface))', text: 'var(--text-2)' },
  2: { bg: 'color-mix(in srgb, var(--text) 11%, var(--surface))', text: 'var(--text)' },
  3: { bg: 'color-mix(in srgb, var(--text) 17%, var(--surface))', text: 'var(--text)' },
  5: { bg: 'color-mix(in srgb, var(--warning) 32%, var(--surface))', text: 'var(--text)' },
  8: { bg: 'color-mix(in srgb, var(--critical) 30%, var(--surface))', text: 'var(--text)' },
  13: { bg: 'var(--critical-solid)', text: 'var(--critical-solid-on)' },
};

export function storyPointColor(points: number): { bg: string; text: string } {
  return STORY_POINT_COLORS[points as StoryPointValue] ?? { bg: 'var(--surface-2)', text: 'var(--text-2)' };
}

/** Rough upper bound, in calendar days, on how long a ticket of this size should realistically take — the same "work effort" bands the cheat sheet uses. */
const STORY_POINT_MAX_DAYS: Record<StoryPointValue, number> = {
  1: 0.25,
  2: 0.5,
  3: 2,
  5: 4,
  8: 7,
  13: 14,
};

/**
 * Non-blocking sanity check: does the due date leave enough runway for this many story
 * points? Returns a warning string if the due date is sooner than the size's typical
 * effort would need, else `null`. Purely advisory — never used to block saving.
 */
export function storyPointDueDateWarning(points: number, dueDate: string | undefined, t: Translate, tn: TranslatePlural, today: Date = new Date()): string | null {
  if (!dueDate) return null;
  const maxDays = STORY_POINT_MAX_DAYS[points as StoryPointValue];
  if (maxDays === undefined) return null;
  const dayMs = 24 * 60 * 60 * 1000;
  const daysUntilDue = (new Date(`${dueDate}T00:00:00`).getTime() - new Date(today.toDateString()).getTime()) / dayMs;
  if (daysUntilDue < 0) return t('storyPointWarning.pastDue', { points });
  if (daysUntilDue < maxDays) {
    const maxDuration = maxDays < 1 ? t('storyPointWarning.hoursDuration', { hours: maxDays * 24 }) : tn('storyPointWarning.daysDuration', maxDays);
    return t('storyPointWarning.tooSoon', { points, maxDuration, daysUntilDue: tn('storyPointWarning.daysDuration', Math.round(daysUntilDue)) });
  }
  return null;
}

/**
 * Generic one-line label for an Activity row's collapsed state — derived from the event's
 * `type` alone, since the row list ({@link ActivityEventSummary} in api.ts) is deliberately
 * sent without the full payload. Vaguer than {@link describeEvent} on purpose ("changed the
 * status" rather than "changed status to In Progress") — the specifics only get fetched, and
 * only get rendered, once a row is actually expanded.
 */
export function describeEventType(type: EventType, t: Translate): string {
  switch (type) {
    case 'issue.created':
      return t('activity.eventType.issueCreated');
    case 'issue.statusChanged':
      return t('activity.eventType.issueStatusChanged');
    case 'issue.resolved':
      return t('activity.eventType.issueResolved');
    case 'issue.reopened':
      return t('activity.eventType.issueReopened');
    case 'issue.assigneesChanged':
      return t('activity.eventType.issueAssigneesChanged');
    case 'issue.agentAssigned':
      return t('activity.eventType.issueAgentAssigned');
    case 'issue.agentUnassigned':
      return t('activity.eventType.issueAgentUnassigned');
    case 'issue.priorityChanged':
      return t('activity.eventType.issuePriorityChanged');
    case 'issue.labelsChanged':
      return t('activity.eventType.issueLabelsChanged');
    case 'issue.dueDateChanged':
      return t('activity.eventType.issueDueDateChanged');
    case 'issue.sprintChanged':
      return t('activity.eventType.issueSprintChanged');
    case 'issue.updated':
      return t('activity.eventType.issueUpdated');
    case 'issue.linked':
      return t('activity.eventType.issueLinked');
    case 'issue.unlinked':
      return t('activity.eventType.issueUnlinked');
    case 'issue.deleted':
      return t('activity.eventType.issueDeleted');
    case 'issue.worklogAdded':
      return t('activity.eventType.issueWorklogAdded');
    case 'issue.attachmentAdded':
      return t('activity.eventType.issueAttachmentAdded');
    case 'issue.attachmentRemoved':
      return t('activity.eventType.issueAttachmentRemoved');
    case 'issue.branchCreated':
      return t('activity.eventType.issueBranchCreated');
    case 'issue.branchDeleted':
      return t('activity.eventType.issueBranchDeleted');
    case 'comment.created':
      return t('activity.eventType.commentCreated');
    case 'comment.edited':
      return t('activity.eventType.commentEdited');
    case 'comment.deleted':
      return t('activity.eventType.commentDeleted');
    case 'comment.mentioned':
      return t('activity.eventType.commentMentioned');
    default:
      return type.replace(/[._]/g, ' ');
  }
}

/**
 * One-line human-readable summary of a logged event's full detail, e.g. "changed status to
 * In Progress" or "added a comment". Needs the complete {@link EventEnvelope} (fetched only
 * once a row is expanded, see {@link describeEventType} for the collapsed-row equivalent) —
 * `who` said it is rendered separately by the caller (the actor is already resolved to a
 * display string there); this only covers the "what". Falls back to a de-camel-cased version
 * of the event's own type string for the long tail of event kinds that don't need a bespoke
 * phrasing (repo file reads/writes, agent run lifecycle, project/sprint events reaching this
 * issue indirectly, etc).
 */
export function describeEvent(event: EventEnvelope, ctx: { workflow: Workflow | null; labels: Label[]; users: User[] }, t: Translate): string {
  const p = event.payload;
  const statusName = (id: string) => ctx.workflow?.statuses.find((s) => s.id === id)?.name ?? id;
  const labelName = (id: string) => ctx.labels.find((l) => l.id === id)?.name ?? id;
  const userName = (id: string) => ctx.users.find((u) => u.id === id)?.displayName ?? id;
  switch (p.type) {
    case 'issue.created':
      return t('activity.event.issueCreated');
    case 'issue.statusChanged':
      return t('activity.event.issueStatusChanged', { from: statusName(p.fromStatusId), to: statusName(p.toStatusId) });
    case 'issue.resolved':
      return t('activity.event.issueResolved', { status: statusName(p.statusId) });
    case 'issue.reopened':
      return t('activity.event.issueReopened', { status: statusName(p.statusId) });
    case 'issue.assigneesChanged':
      return p.toUserIds.length
        ? t('activity.event.assigneesChangedTo', { from: p.fromUserIds.map(userName).join(', ') || t('activity.event.noOne'), to: p.toUserIds.map(userName).join(', ') })
        : t('activity.event.assigneesUnassignedAll', { from: p.fromUserIds.map(userName).join(', ') || t('activity.event.noOne') });
    case 'issue.agentAssigned':
      return t('activity.event.issueAgentAssigned');
    case 'issue.agentUnassigned':
      return t('activity.event.issueAgentUnassigned');
    case 'issue.priorityChanged':
      return t('activity.event.issuePriorityChanged', { from: p.fromPriority, to: p.toPriority });
    case 'issue.labelsChanged':
      return t('activity.event.issueLabelsChanged', {
        from: p.fromLabelIds.map(labelName).join(', ') || t('activity.event.labelsNone'),
        to: p.toLabelIds.map(labelName).join(', ') || t('activity.event.labelsNone'),
      });
    case 'issue.dueDateChanged':
      return p.toDueDate ? t('activity.event.dueDateSet', { date: p.toDueDate }) : t('activity.event.dueDateCleared');
    case 'issue.sprintChanged':
      return p.toSprintId ? t('activity.event.sprintSet') : t('activity.event.sprintCleared');
    case 'issue.updated':
      return t('activity.event.issueUpdated', { fields: Object.keys(p.changes).join(', ') || t('activity.event.issueUpdatedFallback') });
    case 'issue.linked':
      return t('activity.event.issueLinked');
    case 'issue.unlinked':
      return t('activity.event.issueUnlinked');
    case 'issue.deleted':
      return t('activity.event.issueDeleted');
    case 'issue.worklogAdded':
      return t('activity.event.worklogAdded', { duration: formatDuration(p.timeSpentSeconds) });
    case 'issue.attachmentAdded':
      return t('activity.event.attachmentAdded', { fileName: p.fileName });
    case 'issue.attachmentRemoved':
      return t('activity.event.attachmentRemoved');
    case 'issue.branchCreated':
      return t('activity.event.branchCreated', { name: p.name });
    case 'issue.branchDeleted':
      return t('activity.event.branchDeleted');
    case 'comment.created':
      return p.parentCommentId ? t('activity.event.commentReplied') : t('activity.event.commentCreated');
    case 'comment.edited':
      return t('activity.event.commentEdited');
    case 'comment.deleted':
      return t('activity.event.commentDeleted');
    case 'comment.mentioned':
      return t('activity.event.commentMentioned');
    default:
      return p.type.replace(/[._]/g, ' ');
  }
}

/** One-line human-readable summary of an automation/agent action, e.g. "→ In Progress" or `comment "Thanks!"` — shared between the Automations rule list and Agents' proposed/past-run displays. */
export function describeAutomationAction(a: AutomationAction, ctx: { workflow: Workflow | null; users: User[]; fieldDefinitions: FieldDefinition[] }, t: Translate): string {
  switch (a.type) {
    case 'transitionStatus':
      return t('automation.action.transitionStatus', { status: ctx.workflow?.statuses.find((s) => s.id === a.toStatusId)?.name ?? a.toStatusId });
    case 'assignTo':
      return t('automation.action.assignTo', { name: ctx.users.find((u) => u.id === a.userId)?.displayName ?? a.userId });
    case 'addComment':
      return t('automation.action.addComment', { body: a.body.length > 30 ? `${a.body.slice(0, 30)}…` : a.body });
    case 'setField':
      return t('automation.action.setField', { field: ctx.fieldDefinitions.find((f) => f.id === a.fieldId)?.name ?? a.fieldId, value: JSON.stringify(a.value) });
    case 'readRepoFile':
      return t('automation.action.readRepoFile', { path: a.path });
    case 'writeRepoFile':
      return t('automation.action.writeRepoFile', { path: a.path, branch: a.branchName });
  }
}

/** One actor's consecutive events within a single clock hour — what the Activity tab shows as one row (or, for several events, one expandable group). */
export interface ActivityGroup {
  /** The first event's id: stable while later events join the group, so it can key the list and remember what's expanded. */
  id: string;
  actor: ActivityEventSummary['actor'];
  events: ActivityEventSummary[];
}

function activityActorKey(actor: ActivityEventSummary['actor']): string {
  return actor.kind === 'user' ? `user:${actor.userId}` : actor.kind === 'automation' ? `automation:${actor.ruleId}` : 'system';
}

/** Start of the viewer's local clock hour containing `iso`, so 2:05 and 2:55 PM share a bucket and 2:59 and 3:01 PM don't. */
function localHourOf(iso: string): number {
  const d = new Date(iso);
  d.setMinutes(0, 0, 0);
  return d.getTime();
}

/**
 * Groups an issue's events (oldest first, as the API returns them) into runs by the same actor within one
 * local clock hour. Only *consecutive* events merge, so A, B, A stays three groups and the order stays truthful.
 * Returns groups oldest first.
 */
export function groupActivityEvents(events: ActivityEventSummary[]): ActivityGroup[] {
  const groups: ActivityGroup[] = [];
  let lastKey = '';
  let lastHour = NaN;
  for (const event of events) {
    const key = activityActorKey(event.actor);
    const hour = localHourOf(event.occurredAt);
    if (groups.length === 0 || key !== lastKey || hour !== lastHour) {
      groups.push({ id: event.id, actor: event.actor, events: [] });
      lastKey = key;
      lastHour = hour;
    }
    groups[groups.length - 1].events.push(event);
  }
  return groups;
}

/**
 * How many of a person's assigned issues are still open — i.e. whose status doesn't belong to a 'done' category.
 * The profile card shows this; it's derived from what the app already holds, not asked of the server.
 */
export function openAssignedIssueCount(userId: string, issues: { assigneeIds: string[]; agentAssignments?: string[]; statusId: string }[], workflow: Workflow | null | undefined, categories: { id: string; type: string }[]): number {
  const doneCategories = new Set(categories.filter((c) => c.type === 'done').map((c) => c.id));
  const doneStatuses = new Set((workflow?.statuses ?? []).filter((s) => doneCategories.has(s.categoryId)).map((s) => s.id));
  // An AI agent is never an assignee — it is attached (agentAssignments) — so count either, for humans and agents alike.
  return issues.filter((i) => (i.assigneeIds.includes(userId) || (i.agentAssignments ?? []).includes(userId)) && !doneStatuses.has(i.statusId)).length;
}

/** How one issue relates to another *as seen from this one* — each stored link reads one way from its source and the other way from its target. */
export type LinkRelation = 'blockedBy' | 'blocks' | 'causedBy' | 'causes' | 'duplicatedBy' | 'duplicates' | 'clonedBy' | 'clones' | 'relatesTo';

/** Display order: what blocks you first (the one that matters most), then causes, duplicates, clones, and the undirected "relates to" last. */
export const LINK_RELATION_ORDER: LinkRelation[] = ['blockedBy', 'blocks', 'causedBy', 'causes', 'duplicatedBy', 'duplicates', 'clonedBy', 'clones', 'relatesTo'];

const FORWARD_RELATION: Record<IssueLinkType, LinkRelation> = { blocks: 'blocks', causes: 'causes', duplicates: 'duplicates', clones: 'clones', relatesTo: 'relatesTo' };
const INVERSE_RELATION: Record<IssueLinkType, LinkRelation> = { blocks: 'blockedBy', causes: 'causedBy', duplicates: 'duplicatedBy', clones: 'clonedBy', relatesTo: 'relatesTo' };

/** The relation `issueId` has to the other end of `link` — "blocks" on the source, "is blocked by" on the target. */
export function relationFor(issueId: string, link: IssueLink): LinkRelation {
  return link.sourceIssueId === issueId ? FORWARD_RELATION[link.type] : INVERSE_RELATION[link.type];
}

/**
 * How to *store* a relation chosen from one issue's point of view: "is blocked by B" is saved as `B blocks this`, so
 * `reverse` says the open issue is the target, not the source. Stored direction never depends on the user knowing it.
 */
export function relationToStored(relation: LinkRelation): { type: IssueLinkType; reverse: boolean } {
  for (const type of Object.keys(FORWARD_RELATION) as IssueLinkType[]) {
    if (FORWARD_RELATION[type] === relation) return { type, reverse: false };
    if (INVERSE_RELATION[type] === relation) return { type, reverse: true };
  }
  return { type: 'relatesTo', reverse: false };
}

export interface LinkGroup {
  relation: LinkRelation;
  links: { link: IssueLink; otherId: string }[];
}

/** An issue's links grouped by relation in {@link LINK_RELATION_ORDER}, oldest first within a group; empty groups are left out. */
export function groupIssueLinks(issueId: string, links: IssueLink[]): LinkGroup[] {
  const byRelation = new Map<LinkRelation, LinkGroup>();
  for (const link of [...links].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (link.sourceIssueId !== issueId && link.targetIssueId !== issueId) continue;
    const relation = relationFor(issueId, link);
    const group = byRelation.get(relation) ?? { relation, links: [] };
    group.links.push({ link, otherId: link.sourceIssueId === issueId ? link.targetIssueId : link.sourceIssueId });
    byRelation.set(relation, group);
  }
  return LINK_RELATION_ORDER.flatMap((r) => byRelation.get(r) ?? []);
}

/**
 * For every issue, the keys of the issues that block it and aren't finished yet — so a board can flag "blocked" and
 * the resolve warning can name the blocker. Built once over all links (not per card) and keyed by the blocked issue.
 */
export function openBlockerKeys(links: IssueLink[], issues: { id: string; key: string; statusId: string }[], doneStatusIds: Set<string>): Map<string, string[]> {
  const byId = new Map(issues.map((i) => [i.id, i]));
  const result = new Map<string, string[]>();
  for (const link of links) {
    if (link.type !== 'blocks') continue;
    const blocker = byId.get(link.sourceIssueId);
    if (!blocker || doneStatusIds.has(blocker.statusId)) continue;
    result.set(link.targetIssueId, [...(result.get(link.targetIssueId) ?? []), blocker.key]);
  }
  return result;
}

/** Inline style that hands a label's colour to the chip's CSS as `--label` (grey when it has none); the chip tints itself from it. */
export function labelChipStyle(color?: string): string {
  return `--label:${color ?? 'var(--text-3)'}`;
}

/** Display-only grouping colour, not domain data. Shared by both boards, so an epic looks the same on each. */
const EPIC_PALETTE = ['var(--epic-a)', 'var(--epic-b)', 'var(--epic-c)', 'var(--info)', 'var(--success)', 'var(--warning)'];
export function colorForEpic(epicId: string): string {
  // A stable pick per epic id, so any epic gets a colour and it doesn't change between renders.
  let hash = 0;
  for (let i = 0; i < epicId.length; i++) hash = (hash * 31 + epicId.charCodeAt(i)) >>> 0;
  return EPIC_PALETTE[hash % EPIC_PALETTE.length];
}

/** A due date (`YYYY-MM-DD`) as "Dec 3", with the year only when it isn't this one. */
export function shortDate(day: string, localeId = 'en', today: Date = new Date()): string {
  const date = new Date(`${day}T00:00:00`); // local midnight, so the day doesn't shift with the time zone
  const year = date.getFullYear() === today.getFullYear() ? undefined : 'numeric';
  return date.toLocaleDateString(localeId, { month: 'short', day: 'numeric', year });
}

/** The top of a time chart: the first round number of hours at or above `seconds`, chosen so that half of it is round too. */
export function chartCeiling(seconds: number): number {
  const hours = seconds / 3600;
  if (hours <= 1) return 3600;
  for (let scale = 1; ; scale *= 10) {
    const top = [2, 4, 6, 8, 10].map((step) => step * scale).find((value) => value >= hours);
    if (top) return top * 3600;
  }
}

/** Whether any loan on `teams` ended after `from` and by `to`: a sign that who counts as on loan has changed since. */
export function loanEndedBetween(teams: readonly { loans?: readonly { endsAt: string }[] }[], from: number, to: number): boolean {
  return teams.some((t) => t.loans?.some((l) => { const end = Date.parse(l.endsAt); return end > from && end <= to; }));
}

