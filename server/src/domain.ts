/**
 * Single re-export point for the domain package, so every other server file uses a short
 * relative path (`./domain`) instead of reaching across into `../../domain` repeatedly.
 */
export * from '../../domain/index';
// `domain/` is otherwise types-only, so these are the only runtime values it exports — a
// plain `export *` chain (this file -> domain/index.ts -> issue.ts/integrations.ts) silently
// drops them at runtime under tsx's loader, so they're re-exported explicitly instead.
export { STORY_POINT_VALUES } from '../../domain/issue';
export { slugifyBranchName } from '../../domain/integrations';
export { parseMentionedUserIds, replaceMentions } from '../../domain/mentions';
export { PROJECT_COLORS, DEFAULT_FEATURE_FLAGS } from '../../domain/project';
export { dedupeBoardColumns } from '../../domain/board';
export { normalizeEmail } from '../../domain/user';
export { MAX_TEAM_DEPTH, MAX_TEAM_LOAN_DAYS, MAX_TEAM_NAME_LENGTH, activeLoans, canNestTeam, teamOwnPeopleIds, flattenTeamTree, teamDepth, teamHeight, teamNameKey, teamPath, teamPeopleIds, teamSubtreeIds } from '../../domain/team';
export { DEFAULT_WORKSPACE_FEATURE_FLAGS } from '../../domain/workspace';
