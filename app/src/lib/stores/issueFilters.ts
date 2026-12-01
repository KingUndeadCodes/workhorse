import { derived, writable, type Readable } from 'svelte/store';
import { teamPeopleIds, type FilterQuery, type Issue, type Sprint } from '$domain';
import { NO_MATCH, resolveQuery, stripFilterWords, type SearchCatalog, type SearchKey } from '../searchQuery';
import { displayName, splitHumansAndAgents } from '../util';
import { currentUser } from './auth';
import { featureFlags, issueTypes, labels, teams, users, workflow } from './workspace';

/**
 * Shared search/filter state for Board.svelte, MobileBoard.svelte, and Backlog.svelte — one
 * store so switching between those views keeps the same search text and filters active instead
 * of each view starting fresh. Purely client-side: the whole project's issues are already
 * loaded into `issuesStore` up front (see workspace.ts), so there's no server round-trip here,
 * just an in-memory predicate the three views apply to their own derived issue lists.
 */
export interface IssueFilterState {
  query: string;
  assigneeIds: string[];
  labelIds: string[];
  priorities: string[];
  issueTypeIds: string[];
  statusIds: string[];
  /** Only in {@link effectiveFilters}, from typed `team:` words (the box's text is what is stored and saved): those teams, and the people in them. */
  teamIds?: string[];
  teamMemberIds?: string[];
}

function emptyFilters(): IssueFilterState {
  return { query: '', assigneeIds: [], labelIds: [], priorities: [], issueTypeIds: [], statusIds: [] };
}

export const issueFiltersStore = writable<IssueFilterState>(emptyFilters());

/** Clears everything, the search text included. */
export function resetFilters(): void {
  issueFiltersStore.set(emptyFilters());
}

/**
 * Clears every filter facet, the ones typed as `key:value` words included (the panel shows both as ticked, so Clear unticks
 * both), and leaves the free search words alone.
 */
export function clearFilters(): void {
  issueFiltersStore.update((f) => ({ ...emptyFilters(), query: stripFilterWords(f.query) }));
}

/** Whether `issue` matches the current search text and every active filter facet (AND across facets, OR within one). */
export function issueMatchesFilters(issue: Issue, filters: IssueFilterState): boolean {
  const query = filters.query.trim().toLowerCase();
  if (query && !issue.title.toLowerCase().includes(query) && !issue.key.toLowerCase().includes(query)) return false;
  if (filters.assigneeIds.length && !issue.assigneeIds.some((id) => filters.assigneeIds.includes(id))) return false;
  if (filters.teamMemberIds?.length && !issue.assigneeIds.some((id) => filters.teamMemberIds!.includes(id))) return false;
  if (filters.labelIds.length && !issue.labelIds.some((id) => filters.labelIds.includes(id))) return false;
  if (filters.priorities.length && !filters.priorities.includes(issue.priority)) return false;
  if (filters.issueTypeIds.length && !filters.issueTypeIds.includes(issue.issueTypeId)) return false;
  if (filters.statusIds.length && !filters.statusIds.includes(issue.statusId)) return false;
  return true;
}

const FACETS = [
  ['assigneeIds', 'assigneeId'],
  ['labelIds', 'labelId'],
  ['priorities', 'priority'],
  ['issueTypeIds', 'issueTypeId'],
  ['statusIds', 'statusId'],
] as const;

/** The current search/filters as a {@link FilterQuery}, the shape a saved view stores. Empty facets are left out. */
export function filtersToQuery(f: IssueFilterState): FilterQuery {
  const all: FilterQuery[] = [];
  if (f.query.trim()) all.push({ field: 'text', op: 'contains', value: f.query.trim() });
  for (const [key, field] of FACETS) if (f[key].length) all.push({ field, op: 'in', value: [...f[key]] });
  return { all };
}

/** The inverse of {@link filtersToQuery}: unrecognised clauses are ignored, so a view saved by something else still loads. */
export function queryToFilters(query: FilterQuery): IssueFilterState {
  const result = emptyFilters();
  const clauses = 'all' in query ? query.all : [];
  for (const clause of clauses) {
    if (!('field' in clause)) continue;
    if (clause.field === 'text' && typeof clause.value === 'string') result.query = clause.value;
    for (const [key, field] of FACETS) {
      if (clause.field === field && Array.isArray(clause.value)) result[key] = clause.value.filter((v): v is string => typeof v === 'string');
    }
  }
  return result;
}

/**
 * Whether the board shows just the active sprint's issues ('sprint', the default, like any scrum board) or everything
 * in the project ('all'). Has no effect while no sprint is running: with nothing to scope to, the board shows all work.
 */
export const boardScope = writable<'sprint' | 'all'>('sprint');

/** The issues the board should lay out: the active sprint's when scoped to it, otherwise all of them. */
export function scopeIssues(issues: Issue[], activeSprint: Sprint | undefined, scope: 'sprint' | 'all'): Issue[] {
  return activeSprint && scope === 'sprint' ? issues.filter((i) => i.sprintId === activeSprint.id) : issues;
}

/** What the search words can mean right now: the people, labels, types and statuses of the open project, and who is signed in. */
export const searchCatalog: Readable<SearchCatalog> = derived([users, labels, issueTypes, workflow, currentUser, featureFlags, teams], ([$users, $labels, $types, $workflow, $me, $flags, $teams]) => {
  const epicId = $types.find((t) => t.name === 'Epic')?.id;
  // `label:` is only worth suggesting when there are labels to complete it with.
  const keys: SearchKey[] = ['assignee', ...($teams.length > 0 ? (['team'] as const) : []), ...($flags.labels && $labels.length > 0 ? (['label'] as const) : []), ...($flags.priority ? (['priority'] as const) : []), 'type', 'status'];
  return {
    users: splitHumansAndAgents($users).humans.map((u) => ({ id: u.id, name: displayName(u), email: u.email, avatarUrl: u.avatarUrl })),
    me: $me?.id,
    labels: $labels.map((l) => ({ id: l.id, name: l.name, color: l.color })),
    types: $types.filter((t) => t.id !== epicId).map((t) => ({ id: t.id, name: t.name })),
    statuses: ($workflow?.statuses ?? []).map((s) => ({ id: s.id, name: s.name })),
    teams: $teams.map((t) => ({ id: t.id, name: t.name, memberIds: teamPeopleIds($teams, t.id) })),
    keys,
  };
});

/**
 * Both ways of filtering as one: the Filters panel's checkboxes plus the words typed in the search box (`assignee:ada` and
 * friends). Free words become the title search. This is what the board, backlog and phone board filter with.
 */
export function mergeSearch(filters: IssueFilterState, catalog: SearchCatalog): IssueFilterState {
  const r = resolveQuery(filters.query, catalog);
  // Within one facet the Filters panel's ticks and the typed words add up (an issue matching either one applies), which is
  // also what the panel shows: a typed `assignee:"Leon Slavin"` appears ticked there. A typed word that matched nothing
  // adds nothing, and only blocks the facet when nothing else is chosen for it.
  const both = (panel: string[], typed: string[] | undefined) => {
    if (!typed) return panel;
    const merged = [...new Set([...panel, ...typed.filter((id) => id !== NO_MATCH)])];
    return merged.length ? merged : [NO_MATCH];
  };
  return {
    query: r.text,
    assigneeIds: both(filters.assigneeIds, r.assigneeIds),
    labelIds: both(filters.labelIds, r.labelIds),
    priorities: both(filters.priorities, r.priorities),
    issueTypeIds: both(filters.issueTypeIds, r.issueTypeIds),
    statusIds: both(filters.statusIds, r.statusIds),
    ...(r.teamMemberIds ? { teamIds: r.teamIds, teamMemberIds: r.teamMemberIds } : {}),
  };
}

export const effectiveFilters: Readable<IssueFilterState> = derived([issueFiltersStore, searchCatalog], ([$f, $c]) => mergeSearch($f, $c));

/** How many filter choices are applied, the typed ones included (they show ticked in the Filters panel); for the Filters button's badge. The search words themselves aren't counted. */
export const activeFilterCount: Readable<number> = derived(effectiveFilters, (f) =>
  [f.assigneeIds, f.teamIds ?? [], f.labelIds, f.priorities, f.issueTypeIds, f.statusIds].reduce((n, ids) => n + ids.filter((id) => id !== NO_MATCH).length, 0),
);
