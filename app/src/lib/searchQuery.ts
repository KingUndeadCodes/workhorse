/**
 * The search box's mini language: free words search titles and keys, and `key:value` words filter, like `assignee:ada`,
 * `label:bug`, `priority:high`, `type:story`, `status:"in progress"`, `team:platform` (anyone in it or its sub-teams). Values can be a prefix of the name (`assignee:ad`), are
 * case-insensitive, and are quoted when they contain a space. A value inside closed quotes must be exactly that name
 * (`assignee:"Leon"` does not match "Leon Slavin"); an unquoted one may be just its start. `assignee:me` means the signed-in person.
 *
 * Pure functions only (no stores): `tokenize` splits the text, `resolveQuery` turns tokens into the facet filters the boards
 * already understand, and `suggest`/`applySuggestion` drive the predictive dropdown.
 */

export type SearchKey = 'assignee' | 'team' | 'label' | 'priority' | 'type' | 'status';
export const SEARCH_KEYS: readonly SearchKey[] = ['assignee', 'team', 'label', 'priority', 'type', 'status'];

const ALIASES: Record<string, SearchKey> = { assignee: 'assignee', team: 'team', label: 'label', priority: 'priority', type: 'type', status: 'status' };

/** What the words can be matched against: people, labels, issue types, statuses; priorities are fixed. */
export interface SearchCatalog {
  users: { id: string; name: string; email?: string; avatarUrl?: string }[];
  /** The signed-in person, for `assignee:me`. */
  me?: string;
  labels: { id: string; name: string; color?: string }[];
  types: { id: string; name: string }[];
  statuses: { id: string; name: string }[];
  /** The workspace's teams; `memberIds` counts the people in their sub-teams too. */
  teams?: { id: string; name: string; memberIds: string[] }[];
  /** Which keys to offer in suggestions (a project can switch labels or priority off); every key still works when typed. */
  keys?: readonly SearchKey[];
}

export const PRIORITIES = ['highest', 'high', 'medium', 'low', 'lowest'] as const;
/** An id nothing has: a facet set to this matches no issue, so a value that matched nothing shows nothing instead of everything. */
export const NO_MATCH = '__no_match__';

export interface Token {
  /** Offsets into the text, `end` exclusive. */
  start: number;
  end: number;
  raw: string;
  /** Set when the word is `key:…` for a known key. */
  key?: SearchKey;
  /** The part after the colon, or the whole word for free text; quotes removed. */
  value: string;
  /** A closed quote around the value (`assignee:"Ada Lovelace"`) means exactly that name; without quotes it may be just the start of one. */
  exact?: boolean;
}

const isSpace = (c: string) => c === ' ' || c === '\t' || c === '\n';

/** Splits on whitespace, keeping a quoted stretch together (`status:"in progress"`, `"two words"`); an unclosed quote runs to the end. */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    if (isSpace(text[i])) {
      i++;
      continue;
    }
    const start = i;
    let inQuote = false;
    while (i < text.length && (inQuote || !isSpace(text[i]))) {
      if (text[i] === '"') inQuote = !inQuote;
      i++;
    }
    const raw = text.slice(start, i);
    const colon = firstUnquoted(raw, ':');
    const keyText = colon > 0 ? raw.slice(0, colon).toLowerCase() : '';
    const key = keyText && /^[a-z]+$/.test(keyText) ? ALIASES[keyText] : undefined;
    const rawValue = key ? raw.slice(colon + 1) : raw;
    tokens.push({ start, end: i, raw, key, value: stripQuotes(rawValue), exact: !!key && /^".+"$/.test(rawValue) });
  }
  return tokens;
}

function firstUnquoted(s: string, ch: string): number {
  let inQuote = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '"') inQuote = !inQuote;
    else if (s[i] === ch && !inQuote) return i;
  }
  return -1;
}
const stripQuotes = (s: string) => s.replace(/"/g, '');

/** Lowercase, with dashes and underscores read as spaces, so `in-progress` finds "In Progress". */
export const norm = (s: string) => s.toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Whether `name` is `value`, starts with it, or has a word that does. */
function matchesStart(name: string, value: string): boolean {
  const n = norm(name);
  return n.startsWith(value) || n.split(' ').some((w) => w.startsWith(value));
}

/** Items named exactly `value` if there are any (so `priority:high` is not also "highest"), otherwise those that start with it; with `exact`, only those named exactly that. */
function pick<T>(items: T[], names: (item: T) => string[], value: string, exact = false): T[] {
  const v = norm(value);
  if (!v) return [];
  const same = items.filter((it) => names(it).some((n) => norm(n) === v));
  if (exact || same.length) return same;
  return items.filter((it) => names(it).some((n) => matchesStart(n, v)));
}

/** The (normalised) display names that more than one person has. */
export function sharedNames(c: SearchCatalog): Set<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const u of c.users) {
    const n = norm(u.name);
    if (seen.has(n)) shared.add(n);
    seen.add(n);
  }
  return shared;
}

const userNames = (u: { name: string; email?: string }) => [u.name, ...(u.email ? [u.email.split('@')[0]] : [])];

export interface ResolvedQuery {
  /** The free words, for the title/key search. */
  text: string;
  assigneeIds?: string[];
  labelIds?: string[];
  priorities?: string[];
  issueTypeIds?: string[];
  statusIds?: string[];
  teamIds?: string[];
  /** Set with {@link teamIds}: the people those teams hold. An issue matches if one of them is assigned, on top of any `assignee:` filter. */
  teamMemberIds?: string[];
  /** Filter words that matched nothing, as typed (`label:bugz`). */
  invalid: string[];
}

/** Turns the search text into free text plus facet filters. Several words for one key add up (OR); a word that matches nothing blocks that facet. */
export function resolveQuery(text: string, catalog: SearchCatalog): ResolvedQuery {
  const free: string[] = [];
  const found: Partial<Record<SearchKey, Set<string>>> = {};
  const invalid: string[] = [];
  for (const token of tokenize(text)) {
    if (!token.key) {
      if (token.value) free.push(token.value);
      continue;
    }
    if (!token.value) continue; // `assignee:` with nothing after it yet: still being typed
    const ids = resolveValue(token.key, token.value, catalog, token.exact);
    const set = (found[token.key] ??= new Set());
    if (ids.length === 0) invalid.push(token.raw);
    ids.forEach((id) => set.add(id));
  }
  const out: ResolvedQuery = { text: free.join(' '), invalid };
  const list = (key: SearchKey) => (found[key] ? (found[key]!.size ? [...found[key]!] : [NO_MATCH]) : undefined);
  out.assigneeIds = list('assignee');
  out.labelIds = list('label');
  out.priorities = list('priority');
  out.issueTypeIds = list('type');
  out.statusIds = list('status');
  out.teamIds = list('team');
  if (out.teamIds) {
    const people = [...new Set((catalog.teams ?? []).filter((t) => out.teamIds!.includes(t.id)).flatMap((t) => t.memberIds))];
    out.teamMemberIds = people.length ? people : [NO_MATCH]; // a team with nobody in it has no issues, not all of them
  }
  return out;
}

function resolveValue(key: SearchKey, value: string, c: SearchCatalog, exact = false): string[] {
  switch (key) {
    case 'assignee':
      if (norm(value) === 'me') return c.me ? [c.me] : [];
      // A whole email address is exact and unique: how two people with the same name are told apart.
      if (value.includes('@')) return c.users.filter((u) => u.email?.toLowerCase() === value.toLowerCase()).map((u) => u.id);
      // Quoted, a person is matched by their display name alone; unquoted, the start of their email name counts too.
      return pick(c.users, exact ? (u) => [u.name] : userNames, value, exact).map((u) => u.id);
    case 'team':
      return pick(c.teams ?? [], (t) => [t.name], value, exact).map((t) => t.id);
    case 'label':
      return pick(c.labels, (l) => [l.name], value, exact).map((l) => l.id);
    case 'priority':
      return pick([...PRIORITIES], (p) => [p], value, exact);
    case 'type':
      return pick(c.types, (t) => [t.name], value, exact).map((t) => t.id);
    case 'status':
      return pick(c.statuses, (s) => [s.name], value, exact).map((s) => s.id);
  }
}

/** Completes the word being typed: a key (`assignee:`) or a finished `key:value`. */
export interface FilterSuggestion {
  kind: 'key' | 'value';
  key: SearchKey;
  /** What to show: `assignee:` for a key, the name for a value. */
  label: string;
  /** What replaces the word being typed. */
  insert: string;
  /** Colour, for a label value. */
  color?: string;
  /** Told apart from others with the same label, e.g. a person's email when two people share a name. */
  detail?: string;
  /** For an assignee value: who it is, so the list can show their picture (or initials when they have none). */
  person?: { id: string; name: string; avatarUrl?: string };
}

/** An issue that matches the words typed: choosing it opens the issue rather than changing the text. */
export interface IssueSuggestion {
  kind: 'issue';
  issueId: string;
  issueKey: string;
  /** The issue's title. */
  label: string;
  /** Unique per issue, for list keys. */
  insert: string;
}

export type Suggestion = FilterSuggestion | IssueSuggestion;

export const quote = (v: string) => (/\s/.test(v) ? `"${v}"` : v);

type ValueOption = { /** What the facet filters hold for this value, to tell which are already applied. */ id: string; label: string; color?: string; detail?: string; /** The text to insert after `key:`, when it is not just the quoted label. */ word?: string; person?: { id: string; name: string; avatarUrl?: string } };

function valuesFor(key: SearchKey, c: SearchCatalog): ValueOption[] {
  switch (key) {
    case 'assignee': {
      const shared = sharedNames(c);
      // Two people with one name can only be told apart by email, so that is what gets inserted (and shown beside them).
      return c.users.map((u) => ({ id: u.id, label: u.name, ...(shared.has(norm(u.name)) && u.email ? { word: u.email, detail: u.email } : {}), person: { id: u.id, name: u.name, avatarUrl: u.avatarUrl } }));
    }
    case 'team':
      return (c.teams ?? []).map((t) => ({ id: t.id, label: t.name }));
    case 'label':
      return c.labels.map((l) => ({ id: l.id, label: l.name, color: l.color }));
    case 'priority':
      return PRIORITIES.map((p) => ({ id: p, label: p }));
    case 'type':
      return c.types.map((t) => ({ id: t.id, label: t.name }));
    case 'status':
      return c.statuses.map((s) => ({ id: s.id, label: s.name }));
  }
}

const valueSuggestion = (key: SearchKey, v: ValueOption): FilterSuggestion => ({ kind: 'value', key, label: v.label, color: v.color, detail: v.detail, person: v.person, insert: `${key}:${v.word ?? quote(v.label)}` });

/** The word the caret is in (or touching), if any. */
export function tokenAt(text: string, caret: number): Token | undefined {
  return tokenize(text).find((t) => t.start <= caret && caret <= t.end);
}

/**
 * The values already in force for each key, so they are not offered again: those typed in the other words of the box, and
 * those ticked in the Filters panel. The word at the caret is left out of the typed ones, because while `label:bu` is being
 * written it already prefix-matches `bug`, and `bug` is exactly what is about to be picked.
 */
function appliedValues(text: string, at: Token, ticked: Partial<Record<SearchKey, readonly string[]>>, c: SearchCatalog): Partial<Record<SearchKey, Set<string>>> {
  const rest = resolveQuery(text.slice(0, at.start) + ' ' + text.slice(at.end), c);
  const typed: Record<SearchKey, string[] | undefined> = { assignee: rest.assigneeIds, team: rest.teamIds, label: rest.labelIds, priority: rest.priorities, type: rest.issueTypeIds, status: rest.statusIds };
  const out: Partial<Record<SearchKey, Set<string>>> = {};
  for (const key of SEARCH_KEYS) out[key] = new Set([...(typed[key] ?? []), ...(ticked[key] ?? [])].filter((id) => id !== NO_MATCH));
  return out;
}

/**
 * What to offer for the word at `caret` (never a value that is already applied):
 *  - `key:part` -> that key's values starting with `part`;
 *  - a plain word -> keys it starts (`ass` -> `assignee:`) and values of any key it starts (`ada` -> `assignee:Ada Lovelace`);
 *  - an empty box -> the keys, so people can see what is possible.
 *
 * `limit` caps the mixed suggestions (keys, values and issues) offered while a word is being typed. Finishing a `key:` word
 * lists values for that one key, which a person may want to walk through in full (every member of a large workspace), so it has
 * its own `valueLimit`, which is `limit` unless given.
 */
export function suggest(text: string, caret: number, catalog: SearchCatalog, limit = 8, ticked: Partial<Record<SearchKey, readonly string[]>> = {}, valueLimit = limit): FilterSuggestion[] {
  const keys = catalog.keys ?? SEARCH_KEYS.filter((k) => k !== 'team' || !!catalog.teams?.length);
  const token = tokenAt(text, caret);
  if (!token) return text.trim() === '' ? keys.map((key) => ({ kind: 'key', key, label: `${key}:`, insert: `${key}:` })) : [];
  const applied = appliedValues(text, token, ticked, catalog);
  const fresh = (key: SearchKey, options: ValueOption[]) => options.filter((o) => !applied[key]?.has(o.id));

  if (token.key) {
    const v = norm(token.value);
    return fresh(token.key, valuesFor(token.key, catalog))
      .filter((val) => !v || matchesStart(val.label, v))
      .slice(0, valueLimit)
      .map((val) => valueSuggestion(token.key!, val));
  }

  if (token.raw.includes(':') || token.raw.includes('"')) return [];
  const w = norm(token.raw);
  if (!w) return [];
  const out: FilterSuggestion[] = keys.filter((k) => k.startsWith(w) && k !== w).map((key) => ({ kind: 'key', key, label: `${key}:`, insert: `${key}:` }));
  if (w.length >= 2) {
    for (const key of keys) {
      for (const val of fresh(key, valuesFor(key, catalog))) {
        if (matchesStart(val.label, w)) out.push(valueSuggestion(key, val));
      }
    }
  }
  return out.slice(0, limit);
}

/** Replaces the word at `caret` with the suggestion (a finished value gets a space after it) and says where the caret goes. */
export function applySuggestion(text: string, caret: number, s: FilterSuggestion): { text: string; caret: number } {
  const token = tokenAt(text, caret);
  const start = token?.start ?? caret;
  const end = token?.end ?? caret;
  const insert = s.kind === 'value' ? `${s.insert} ` : s.insert;
  const rest = s.kind === 'value' ? text.slice(end).replace(/^ /, '') : text.slice(end);
  const next = text.slice(0, start) + insert + rest;
  return { text: next, caret: start + insert.length };
}

/**
 * Issues to offer for the free words typed, best first: a key that starts with the words (`chk-1`), then one that contains
 * them, then a title that starts with them, then a word in the title that does, then anything else that matched. `issues`
 * are the ones already matching the search (free words and filters), so this only orders and trims them.
 */
export function suggestIssues(issues: { id: string; key: string; title: string }[], freeText: string, limit = 5): IssueSuggestion[] {
  const w = freeText.trim().toLowerCase();
  if (!w) return [];
  const rank = (i: { key: string; title: string }) => {
    const key = i.key.toLowerCase();
    const title = i.title.toLowerCase();
    if (key.startsWith(w)) return 0;
    if (key.includes(w)) return 1;
    if (title.startsWith(w)) return 2;
    if (title.split(/\s+/).some((word) => word.startsWith(w))) return 3;
    return 4;
  };
  return issues
    .map((issue, index) => ({ issue, index, rank: rank(issue) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, limit)
    .map(({ issue }) => ({ kind: 'issue', issueId: issue.id, issueKey: issue.key, label: issue.title, insert: issue.key }));
}

/**
 * The text after `key:` that picks exactly this one value out: its name in closing quotes, or an email address for a person
 * whose name someone else shares.
 */
const exactWordFor = (key: SearchKey, id: string, c: SearchCatalog): string | undefined => {
  const q = (name: string | undefined) => (name ? `"${name}"` : undefined);
  switch (key) {
    case 'assignee': {
      const u = c.users.find((x) => x.id === id);
      if (!u) return undefined;
      return sharedNames(c).has(norm(u.name)) && u.email ? u.email : q(u.name);
    }
    case 'team':
      return q(c.teams?.find((t) => t.id === id)?.name);
    case 'label':
      return q(c.labels.find((l) => l.id === id)?.name);
    case 'priority':
      return q(id);
    case 'type':
      return q(c.types.find((t) => t.id === id)?.name);
    case 'status':
      return q(c.statuses.find((s) => s.id === id)?.name);
  }
};

/**
 * Takes one value out of the typed words, for when someone unticks it in the Filters panel. A word that means only that
 * value (`assignee:"Leon Slavin"`) is deleted; a word that also matched others (`assignee:ad` matched Ada and Adam) is
 * replaced by explicit words for the others, so unticking Ada leaves Adam applied.
 */
export function removeFacetValue(text: string, key: SearchKey, id: string, catalog: SearchCatalog): string {
  let out = text;
  for (const token of tokenize(text).reverse()) {
    if (token.key !== key || !token.value) continue;
    const ids = resolveValue(key, token.value, catalog, token.exact);
    if (!ids.includes(id)) continue;
    const others = ids
      .filter((x) => x !== id)
      .map((x) => exactWordFor(key, x, catalog))
      .filter((w): w is string => !!w)
      .map((w) => `${key}:${w}`);
    out = out.slice(0, token.start) + others.join(' ') + out.slice(token.end);
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

/** The text with every `key:value` word removed, leaving the free words; what "Clear" in the Filters panel does to the search box. */
export function stripFilterWords(text: string): string {
  let out = text;
  for (const token of tokenize(text).reverse()) if (token.key) out = out.slice(0, token.start) + out.slice(token.end);
  return out.replace(/\s{2,}/g, ' ').trim();
}
