import { randomUUID } from 'node:crypto';
import { teamOwnPeopleIds, type Notification, type Team, type TeamNotificationKind, type UserId } from '../domain';
import { notificationRepo, teamRepo, userRepo } from '../container';
import { broadcastToUser } from '../ws';

export interface TeamNotice {
  recipientUserId: UserId;
  kind: TeamNotificationKind;
  /** Who the news is about, for a new member, a new lead or someone lent to the team. */
  userId?: UserId;
  /** When a loan ends, for the notice telling someone about theirs. */
  until?: string;
}

/**
 * Who should hear about a team going from `before` (unset for a new team) to `after`, with none for whoever made the
 * change. Each piece of news is its own notice:
 *  - the new lead is told they lead it (which also covers having just joined);
 *  - anyone else added is told they joined, and anyone taken out that they left;
 *  - those already in the team are told about a new lead, and about each new member, so a change with several of these
 *    sends them several notices.
 * Only the team's own members count: a sub-team's changes are not news to the teams above it.
 */
export function teamNotices(before: Team | undefined, after: Team, actorId: UserId): TeamNotice[] {
  const was = new Set(before?.memberIds ?? []);
  const now = new Set(after.memberIds);
  const added = after.memberIds.filter((id) => !was.has(id));
  // People on loan to the team are part of it too, so they hear its news alongside the members who stayed.
  const onLoan = teamOwnPeopleIds(after).filter((id) => !now.has(id));
  const stayed = [...after.memberIds.filter((id) => was.has(id)), ...onLoan];
  const newLead = after.leadId && after.leadId !== before?.leadId ? after.leadId : undefined;
  const notices: TeamNotice[] = [];

  if (newLead) notices.push({ recipientUserId: newLead, kind: 'teamLeadChanged', userId: newLead });
  for (const id of added) if (id !== newLead) notices.push({ recipientUserId: id, kind: 'teamAdded' });
  for (const id of was) if (!now.has(id)) notices.push({ recipientUserId: id, kind: 'teamRemoved' });
  for (const id of stayed) {
    if (id === newLead) continue;
    if (newLead) notices.push({ recipientUserId: id, kind: 'teamLeadChanged', userId: newLead });
    // A new lead who has also just joined is covered by the line above.
    for (const joined of added) if (joined !== newLead) notices.push({ recipientUserId: id, kind: 'teamMemberJoined', userId: joined });
  }
  return notices.filter((n) => n.recipientUserId !== actorId);
}

/**
 * Who hears about a loan to `team` (as it is after the change). The person lent is told when it starts, moves or is ended
 * early; the rest of the team only when it starts. A loan running out on its own sends nothing: its end date was given.
 */
export function loanNotices(team: Team, lentUserId: UserId, change: 'started' | 'moved' | 'ended', actorId: UserId, until?: string): TeamNotice[] {
  const notices: TeamNotice[] = [{ recipientUserId: lentUserId, kind: change === 'ended' ? 'teamLoanEnded' : 'teamLoaned', ...(until ? { until } : {}) }];
  if (change === 'started') {
    for (const id of teamOwnPeopleIds(team)) if (id !== lentUserId) notices.push({ recipientUserId: id, kind: 'teamMemberLoaned', userId: lentUserId });
  }
  return notices.filter((n) => n.recipientUserId !== actorId);
}

/** What a team notification shows beside its stored row: current names, falling back to the stored team name once it is deleted. */
export async function teamNotificationContext(n: Notification) {
  const details = n.team!;
  const [teams, actor, subject] = await Promise.all([teamRepo.list(), userRepo.getById(details.actorId), details.userId ? userRepo.getById(details.userId) : undefined]);
  return {
    actorName: actor?.displayName,
    actorId: actor?.id,
    actorKind: 'user' as const,
    teamName: teams.find((t) => t.id === details.id)?.name ?? details.name,
    subjectName: subject?.displayName,
  };
}

/**
 * Stores and pushes the notifications for a change to a team. The change is already saved, so a failure here is logged
 * rather than reported as the change having failed.
 */
export async function notifyTeamChange(before: Team | undefined, after: Team, actorId: UserId): Promise<void> {
  await send(after, teamNotices(before, after, actorId), actorId);
}

/** The same for a loan; see {@link loanNotices}. */
export async function notifyLoan(team: Team, lentUserId: UserId, change: 'started' | 'moved' | 'ended', actorId: UserId, until?: string): Promise<void> {
  await send(team, loanNotices(team, lentUserId, change, actorId, until), actorId);
}

async function send(after: Team, notices: TeamNotice[], actorId: UserId): Promise<void> {
  try {
    for (const notice of notices) {
      const notification: Notification = {
        id: `ntf_${randomUUID()}`,
        workspaceId: after.workspaceId,
        recipientUserId: notice.recipientUserId,
        kind: notice.kind,
        team: { id: after.id, name: after.name, actorId, ...(notice.userId ? { userId: notice.userId } : {}), ...(notice.until ? { until: notice.until } : {}) },
        read: false,
        createdAt: new Date().toISOString(),
      };
      await notificationRepo.create(notification);
      broadcastToUser(notice.recipientUserId, { kind: 'notification', notification: { ...notification, ...(await teamNotificationContext(notification)) } });
    }
  } catch (err) {
    console.error(`Failed to send notifications for team ${after.id}:`, err instanceof Error ? err.message : err);
  }
}
