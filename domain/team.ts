import type { TeamId, UserId, WorkspaceId } from './ids';

/**
 * A named group of people in the workspace. Teams nest (Engineering > Platform) to describe how the workspace is organized.
 * They are for finding and assigning people only: being in a team, or leading one, grants no access to anything.
 * Only a workspace owner may change them.
 */
export interface Team {
  id: TeamId;
  workspaceId: WorkspaceId;
  /** Unique in the workspace ignoring case, dashes, underscores and extra spaces (see {@link teamNameKey}), so `team:name` in search means one team. */
  name: string;
  /** The team this one sits under; unset for a top-level team. */
  parentId?: TeamId;
  /** Always one of {@link memberIds} when set. */
  leadId?: UserId;
  /** The people in this team itself, not counting its sub-teams. A person can be in several teams. */
  memberIds: UserId[];
  /** People lent to this team for a while. They keep their own teams; nobody is both a member and on loan here. */
  loans?: TeamLoan[];
  createdAt: string;
}

/** Someone belonging to a team until a set moment. While it lasts they count as one of its people, but can't lead it. */
export interface TeamLoan {
  userId: UserId;
  /** ISO moment the loan stops: the end of its last day where whoever set it was. After this it no longer counts anywhere. */
  endsAt: string;
}

/** How far ahead a loan may end; anything longer is a membership. */
export const MAX_TEAM_LOAN_DAYS = 366;

/** The loans still running at `now`. */
export function activeLoans(team: Team, now: number = Date.now()): TeamLoan[] {
  return (team.loans ?? []).filter((loan) => Date.parse(loan.endsAt) > now);
}

/** The people who count as this team's own right now: its members and whoever is on loan to it. */
export function teamOwnPeopleIds(team: Team, now: number = Date.now()): UserId[] {
  return [...team.memberIds, ...activeLoans(team, now).map((l) => l.userId)];
}

export const MAX_TEAM_NAME_LENGTH = 60;
/** How many levels teams can nest, a top-level team being level 1. */
export const MAX_TEAM_DEPTH = 5;

/** The form two names are compared in; it matches how the search box reads names. */
export function teamNameKey(name: string): string {
  return name.toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** `id` and every team under it. Safe against a parent loop in bad data. */
export function teamSubtreeIds(teams: readonly Team[], id: TeamId): TeamId[] {
  const found = new Set<TeamId>([id]);
  // A Set's iteration includes what is added during it, which walks the tree level by level.
  for (const parent of found) for (const team of teams) if (team.parentId === parent) found.add(team.id);
  return [...found];
}

/** The names from the top-level team down to `id`: ["Engineering", "Platform"]. Safe against a parent loop in bad data. */
export function teamPath(teams: readonly Team[], id: TeamId): string[] {
  const seen = new Set<TeamId>();
  const names: string[] = [];
  let current = teams.find((t) => t.id === id);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    names.unshift(current.name);
    const parentId: TeamId | undefined = current.parentId;
    current = parentId ? teams.find((t) => t.id === parentId) : undefined;
  }
  return names;
}

/** Everyone in the team or any team under it right now, people on loan included, each once. */
export function teamPeopleIds(teams: readonly Team[], id: TeamId, now: number = Date.now()): UserId[] {
  const ids = new Set(teamSubtreeIds(teams, id));
  return [...new Set(teams.filter((t) => ids.has(t.id)).flatMap((t) => teamOwnPeopleIds(t, now)))];
}

/** The level a team sits at: 1 for a top-level team. */
export function teamDepth(teams: readonly Team[], id: TeamId): number {
  const seen = new Set<TeamId>();
  let current = teams.find((t) => t.id === id);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    const parentId: TeamId | undefined = current.parentId;
    current = parentId ? teams.find((t) => t.id === parentId) : undefined;
  }
  return seen.size;
}

/** How many levels the team and what is under it take up: 1 for a team with no sub-teams. */
export function teamHeight(teams: readonly Team[], id: TeamId): number {
  const base = teamDepth(teams, id);
  return 1 + Math.max(0, ...teamSubtreeIds(teams, id).map((t) => teamDepth(teams, t) - base));
}

/** Whether `teamId` (or a new team, when unset) may sit under `parentId`: not inside itself, and not past {@link MAX_TEAM_DEPTH}. */
export function canNestTeam(teams: readonly Team[], teamId: TeamId | undefined, parentId: TeamId): boolean {
  if (teamId && teamSubtreeIds(teams, teamId).includes(parentId)) return false;
  return teamDepth(teams, parentId) + (teamId ? teamHeight(teams, teamId) : 1) <= MAX_TEAM_DEPTH;
}

/** The teams in the order a tree is read (each followed by its sub-teams, siblings by name), with each one's level. */
export function flattenTeamTree(teams: readonly Team[]): { team: Team; depth: number }[] {
  const ids = new Set(teams.map((t) => t.id));
  const rows: { team: Team; depth: number }[] = [];
  const visit = (parentId: TeamId | undefined, depth: number) => {
    teams
      .filter((t) => (t.parentId && ids.has(t.parentId) ? t.parentId : undefined) === parentId)
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach((team) => {
        rows.push({ team, depth });
        visit(team.id, depth + 1);
      });
  };
  visit(undefined, 1);
  return rows;
}
