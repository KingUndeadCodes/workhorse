import { describe, expect, it } from 'vitest';
import { NO_MATCH, applySuggestion, removeFacetValue, resolveQuery, stripFilterWords, suggest, suggestIssues, tokenAt, tokenize, type SearchCatalog } from '../src/lib/searchQuery';

const catalog: SearchCatalog = {
  users: [
    { id: 'u1', name: 'Ada Lovelace', email: 'ada@x.com' },
    { id: 'u2', name: 'Grace Hopper', email: 'grace.hopper@x.com' },
    { id: 'u3', name: 'Adam Smith', email: 'adam@x.com' },
  ],
  me: 'u2',
  labels: [{ id: 'l1', name: 'bug', color: '#f00' }, { id: 'l2', name: 'ux-research' }, { id: 'l3', name: 'ux' }],
  types: [{ id: 't1', name: 'Story' }, { id: 't2', name: 'Bug' }],
  statuses: [{ id: 's1', name: 'To Do' }, { id: 's2', name: 'In Progress' }, { id: 's3', name: 'In Review' }, { id: 's4', name: 'Done' }],
};

describe('tokenize', () => {
  it('splits on spaces and recognises key:value words, whatever the case of the key', () => {
    const t = tokenize('login assignee:ada Label:bug TYPE:Story');
    expect(t.map((x) => [x.key, x.value])).toEqual([[undefined, 'login'], ['assignee', 'ada'], ['label', 'bug'], ['type', 'Story']]);
  });

  it('keeps a quoted value together, and an unclosed quote runs to the end', () => {
    expect(tokenize('status:"in progress" x')[0]).toMatchObject({ key: 'status', value: 'in progress', raw: 'status:"in progress"' });
    expect(tokenize('assignee:"Ada Lo')[0]).toMatchObject({ key: 'assignee', value: 'Ada Lo' });
  });

  it('leaves one-letter prefixes like t:30pm or s:3 as plain text, so they search titles', () => {
    expect(tokenize('t:30pm s:3 a:b l:x p:1').every((t) => t.key === undefined)).toBe(true);
    expect(resolveQuery('t:30pm', catalog)).toMatchObject({ text: 't:30pm', invalid: [] });
  });

  it('treats an unknown key, or a colon with no key, as plain text', () => {
    expect(tokenize('fix:login')[0]).toMatchObject({ key: undefined, value: 'fix:login' });
    expect(tokenize(':x')[0].key).toBeUndefined();
  });

  it('records where each word starts and ends', () => {
    expect(tokenize('  a:b  cd')).toMatchObject([{ start: 2, end: 5 }, { start: 7, end: 9 }]);
    expect(tokenAt('ab cd', 4)?.raw).toBe('cd');
    expect(tokenAt('ab cd', 2)?.raw).toBe('ab'); // touching the end of a word counts as in it
    expect(tokenAt('ab  cd', 3)).toBeUndefined();
  });
});

describe('resolveQuery', () => {
  it('collects the free words and resolves each key to ids, ignoring case', () => {
    expect(resolveQuery('login redirect Assignee:ADA label:BUG', catalog)).toMatchObject({ text: 'login redirect', assigneeIds: ['u1'], labelIds: ['l1'], invalid: [] });
  });

  it('matches a prefix, or a word within a name, or the start of an email', () => {
    expect(resolveQuery('assignee:gra', catalog).assigneeIds).toEqual(['u2']);
    expect(resolveQuery('assignee:hopper', catalog).assigneeIds).toEqual(['u2']);
    expect(resolveQuery('assignee:grace.hop', catalog).assigneeIds).toEqual(['u2']);
    expect(resolveQuery('assignee:ad', catalog).assigneeIds).toEqual(['u1', 'u3']);
  });

  it('treats a value in closed quotes as exactly that name, and an unquoted or unfinished one as a prefix', () => {
    expect(resolveQuery('assignee:"Ada Lovelace"', catalog).assigneeIds).toEqual(['u1']);
    expect(resolveQuery('assignee:"Ada"', catalog)).toMatchObject({ assigneeIds: [NO_MATCH], invalid: ['assignee:"Ada"'] });
    expect(resolveQuery('assignee:Ada', catalog).assigneeIds).toEqual(['u1']);
    expect(resolveQuery('assignee:"Ada Lo', catalog).assigneeIds).toEqual(['u1']); // still being typed: no closing quote yet
    expect(resolveQuery('label:"bu"', catalog).labelIds).toEqual([NO_MATCH]);
    expect(resolveQuery('label:"BUG"', catalog).labelIds).toEqual(['l1']);
    expect(tokenize('assignee:"Ada"')[0].exact).toBe(true);
    expect(tokenize('assignee:Ada')[0].exact).toBe(false);
  });

  it('prefers an exact name over longer ones that start with it', () => {
    expect(resolveQuery('label:ux', catalog).labelIds).toEqual(['l3']);
    expect(resolveQuery('priority:high', catalog).priorities).toEqual(['high']);
    expect(resolveQuery('priority:hi', catalog).priorities).toEqual(['highest', 'high']);
  });

  it('reads dashes as spaces, and accepts quoted names', () => {
    expect(resolveQuery('status:in-progress', catalog).statusIds).toEqual(['s2']);
    expect(resolveQuery('status:"in review"', catalog).statusIds).toEqual(['s3']);
    expect(resolveQuery('assignee:"Ada Lovelace"', catalog).assigneeIds).toEqual(['u1']);
  });

  it('resolves me to the signed-in person', () => {
    expect(resolveQuery('assignee:me', catalog).assigneeIds).toEqual(['u2']);
    expect(resolveQuery('assignee:me', { ...catalog, me: undefined })).toMatchObject({ assigneeIds: [NO_MATCH], invalid: ['assignee:me'] });
  });

  it('ORs repeated keys, and ANDs different ones', () => {
    expect(resolveQuery('label:bug label:ux type:story', catalog)).toMatchObject({ labelIds: ['l1', 'l3'], issueTypeIds: ['t1'] });
  });

  it('blocks a facet whose value matches nothing, and reports the word', () => {
    expect(resolveQuery('label:bugz', catalog)).toMatchObject({ labelIds: [NO_MATCH], invalid: ['label:bugz'] });
    // one good value among bad ones still filters by the good one
    expect(resolveQuery('label:bug label:nope', catalog)).toMatchObject({ labelIds: ['l1'], invalid: ['label:nope'] });
  });

  it('ignores a key with nothing after it yet, so typing does not flash an empty board', () => {
    expect(resolveQuery('assignee:', catalog)).toMatchObject({ text: '', assigneeIds: undefined, invalid: [] });
  });

  it('leaves facets unset when no word uses them', () => {
    const r = resolveQuery('just text', catalog);
    expect(r).toMatchObject({ text: 'just text', invalid: [] });
    expect(r.assigneeIds).toBeUndefined();
  });
});

describe('suggest', () => {
  const labels = (text: string, caret = text.length, limit?: number) => suggest(text, caret, catalog, limit).map((s) => s.insert);

  it('lists the keys when the box is empty, and only the enabled ones', () => {
    expect(labels('')).toEqual(['assignee:', 'label:', 'priority:', 'type:', 'status:']);
    expect(suggest('', 0, { ...catalog, keys: ['assignee', 'status'] }).map((s) => s.insert)).toEqual(['assignee:', 'status:']);
  });

  it('completes a key name from its first letters', () => {
    expect(labels('ass')).toEqual(['assignee:']);
    expect(labels('sta')).toContain('status:');
    expect(labels('assignee')).toEqual([]); // already a whole key with no colon: nothing to add
  });

  it('suggests values of any key that a plain word starts, as ready-to-use key:value', () => {
    expect(labels('ada')).toEqual(['assignee:"Ada Lovelace"', 'assignee:"Adam Smith"']);
    expect(labels('bug')).toEqual(['label:bug', 'type:Bug']);
  });

  it('waits for two letters before suggesting values, to keep a single letter quiet', () => {
    expect(labels('b')).toEqual([]);
  });

  it('suggests the values of the key being typed, narrowing as you type', () => {
    expect(labels('assignee:')).toEqual(['assignee:"Ada Lovelace"', 'assignee:"Grace Hopper"', 'assignee:"Adam Smith"']);
    expect(labels('assignee:ad')).toEqual(['assignee:"Ada Lovelace"', 'assignee:"Adam Smith"']);
    expect(labels('status:in')).toEqual(['status:"In Progress"', 'status:"In Review"']);
    expect(labels('priority:l')).toEqual(['priority:low', 'priority:lowest']);
  });

  it('works on the word at the caret, not just the last one', () => {
    expect(labels('label:b assignee:x', 7)).toEqual(['label:bug']);
  });

  it('suggests nothing for plain text in the middle of a sentence, a quote, or an unknown key', () => {
    expect(labels('a b ', 4)).toEqual([]);
    expect(labels('"quoted')).toEqual([]);
    expect(labels('foo:ba')).toEqual([]);
  });

  it('lists every match for a finished key with its own value limit, but caps mixed suggestions', () => {
    const many = { ...catalog, users: Array.from({ length: 16 }, (_, i) => ({ id: `p${i}`, name: `Person ${String(i).padStart(2, '0')}`, email: `p${i}@x` })) };
    expect(suggest('assignee:', 9, many)).toHaveLength(8); // by default the value limit is the limit
    expect(suggest('assignee:', 9, many, 8, {}, 200)).toHaveLength(16);
    expect(suggest('assignee:pe', 11, many, 8, {}, 200)).toHaveLength(16);
    expect(suggest('pe', 2, many, 8, {}, 200)).toHaveLength(8); // typing a bare word is still capped
  });

  it('honours the limit, and carries a label colour', () => {
    expect(labels('assignee:', undefined, 2)).toHaveLength(2);
    expect(suggest('label:b', 7, catalog)[0]).toMatchObject({ kind: 'value', key: 'label', color: '#f00' });
  });
});

describe('applySuggestion', () => {
  const pick = (text: string, caret: number, insert: string, kind: 'key' | 'value' = 'value') =>
    applySuggestion(text, caret, { kind, key: 'label', label: insert, insert });

  it('replaces the word being typed with a finished value and a space', () => {
    expect(pick('bu', 2, 'label:bug')).toEqual({ text: 'label:bug ', caret: 10 });
  });

  it('puts the caret right after a key, ready for its value, with no space', () => {
    expect(pick('ass', 3, 'assignee:', 'key')).toEqual({ text: 'assignee:', caret: 9 });
  });

  it('keeps what comes before and after, without doubling the space', () => {
    expect(pick('login lab here', 9, 'label:bug')).toEqual({ text: 'login label:bug here', caret: 16 });
  });

  it('inserts at the caret when there is no word there', () => {
    expect(pick('', 0, 'label:', 'key')).toEqual({ text: 'label:', caret: 6 });
    expect(pick('a  b', 2, 'label:bug')).toEqual({ text: 'a label:bug b', caret: 12 });
  });
});

describe('suggest skips what is already applied', () => {
  const offered = (text: string, caret = text.length, ticked = {}) => suggest(text, caret, catalog, 8, ticked).map((s) => s.insert);

  it('does not offer a value typed elsewhere in the box, but still offers the others of that key', () => {
    expect(offered('label:bug label:')).toEqual(['label:ux-research', 'label:ux']);
    expect(offered('label:bug label:u')).toEqual(['label:ux-research', 'label:ux']);
  });

  it('does not count the word being typed as applied, even though it already matches something', () => {
    // `label:bu` prefix-matches `bug` for filtering, but `bug` is what is about to be picked.
    expect(offered('label:bu')).toEqual(['label:bug']);
    expect(offered('label:bug')).toEqual(['label:bug']);
    expect(offered('label:b')).toEqual(['label:bug']);
  });

  it('uses the word at the caret, not the end, when editing in the middle', () => {
    const text = 'label:bug label:ux status:done';
    expect(offered(text, 'label:bug label:u'.length)).toEqual(['label:ux-research', 'label:ux']); // `label:ux` is being edited, `bug` stays hidden
    expect(offered(text, 'label:b'.length)).toEqual(['label:bug']); // `label:bug` is being edited, `ux` stays hidden: it just does not match `b`
  });

  it('does not offer a value ticked in the Filters panel', () => {
    expect(offered('label:', undefined, { label: ['l1'] })).toEqual(['label:ux-research', 'label:ux']);
    expect(offered('priority:', undefined, { priority: ['high', 'low'] })).toEqual(['priority:highest', 'priority:medium', 'priority:lowest']);
  });

  it('hides it from the plain-word suggestions too, and only for its own key', () => {
    expect(offered('bu')).toContain('label:bug');
    expect(offered('bu', undefined, { label: ['l1'] })).not.toContain('label:bug');
    // Bug the issue type is a different value and is still offered.
    expect(suggest('bug', 3, catalog, 8, { label: ['l1'] }).map((s) => `${s.key}:${s.label}`)).toEqual(['type:Bug']);
  });

  it('knows people by email address and by "me"', () => {
    expect(offered('assignee:me assignee:')).toEqual(['assignee:"Ada Lovelace"', 'assignee:"Adam Smith"']);
    expect(offered('assignee:ada@x.com assignee:a')).toEqual(['assignee:"Adam Smith"']);
  });

  it('ignores a filter word that matched nothing, and a facet that matched nothing', () => {
    expect(offered('label:zzz label:')).toEqual(['label:bug', 'label:ux-research', 'label:ux']);
    expect(offered('label:', undefined, { label: ['__no_match__'] })).toEqual(['label:bug', 'label:ux-research', 'label:ux']);
  });

  it('shows everything again once the applied word is removed', () => {
    expect(offered('label:')).toEqual(['label:bug', 'label:ux-research', 'label:ux']);
  });
});

describe('suggestIssues', () => {
  const issues = [
    { id: 'a', key: 'CHK-2', title: 'Fix the login redirect' },
    { id: 'b', key: 'CHK-12', title: 'Login page copy' },
    { id: 'c', key: 'CHK-20', title: 'Slow checkout' },
    { id: 'd', key: 'CHK-1', title: 'Logging cleanup' },
  ];

  it('puts a key that starts with the text first, then one that contains it, then titles that start with it, then words in a title', () => {
    expect(suggestIssues(issues, 'chk-1').map((s) => s.issueKey)).toEqual(['CHK-12', 'CHK-1', 'CHK-2', 'CHK-20']); // keys starting with it, then the rest in their own order
    expect(suggestIssues(issues, 'log').map((s) => s.issueKey)).toEqual(['CHK-12', 'CHK-1', 'CHK-2', 'CHK-20']); // titles starting with "log", then a title word starting with it
  });

  it('keeps the original order within a rank, and trims to the limit', () => {
    expect(suggestIssues(issues, 'log', 2)).toHaveLength(2);
    expect(suggestIssues(issues, '12')[0]).toMatchObject({ kind: 'issue', issueId: 'b', issueKey: 'CHK-12', label: 'Login page copy', insert: 'CHK-12' });
  });

  it('offers nothing for empty text', () => {
    expect(suggestIssues(issues, '  ')).toEqual([]);
  });
});

describe('removeFacetValue', () => {
  it('deletes a word that meant only that value, keeping the rest in order and tidying the spaces', () => {
    expect(removeFacetValue('login assignee:"Ada Lovelace" label:bug', 'assignee', 'u1', catalog)).toBe('login label:bug');
    expect(removeFacetValue('assignee:ada', 'assignee', 'u1', catalog)).toBe('');
  });

  it('replaces a word that matched several with explicit words for the others', () => {
    expect(removeFacetValue('assignee:ad', 'assignee', 'u1', catalog)).toBe('assignee:"Adam Smith"');
    expect(removeFacetValue('assignee:ad', 'assignee', 'u3', catalog)).toBe('assignee:"Ada Lovelace"');
  });

  it('handles me and each key', () => {
    expect(removeFacetValue('assignee:me x', 'assignee', 'u2', catalog)).toBe('x');
    expect(removeFacetValue('label:bug status:"in progress" priority:high', 'status', 's2', catalog)).toBe('label:bug priority:high');
    expect(removeFacetValue('priority:hi', 'priority', 'high', catalog)).toBe('priority:"highest"');
    expect(removeFacetValue('type:bug', 'type', 't2', catalog)).toBe('');
  });

  it('does not take a value out of a quoted word that no longer means it', () => {
    expect(removeFacetValue('assignee:"Ada"', 'assignee', 'u1', catalog)).toBe('assignee:"Ada"');
  });

  it('leaves the text alone when no word covers the value', () => {
    expect(removeFacetValue('label:bug assignee:ada', 'assignee', 'u2', catalog)).toBe('label:bug assignee:ada');
  });
});

describe('stripFilterWords', () => {
  it('removes every key:value word, valid or not, and keeps the free words', () => {
    expect(stripFilterWords('login assignee:ada label:zzz redirect status:"in progress"')).toBe('login redirect');
    expect(stripFilterWords('assignee:')).toBe('');
    expect(stripFilterWords('plain words only')).toBe('plain words only');
  });
});

describe('two people with the same name', () => {
  const twins: SearchCatalog = {
    ...catalog,
    users: [
      { id: 'a', name: 'Leon Slavin', email: 'leon@one.com' },
      { id: 'b', name: 'Leon Slavin', email: 'LEON@two.com' },
      { id: 'c', name: 'Grace Hopper', email: 'grace@x.com' },
    ],
  };

  it('matches both by name, and exactly one by email address (in any case)', () => {
    expect(resolveQuery('assignee:"Leon Slavin"', twins).assigneeIds).toEqual(['a', 'b']);
    expect(resolveQuery('assignee:leon@one.com', twins).assigneeIds).toEqual(['a']);
    expect(resolveQuery('assignee:leon@TWO.com', twins).assigneeIds).toEqual(['b']);
    expect(resolveQuery('assignee:nobody@x.com', twins)).toMatchObject({ assigneeIds: [NO_MATCH], invalid: ['assignee:nobody@x.com'] });
  });

  it('suggests each by email, with the email shown, so the rows differ; others keep their quoted name', () => {
    const rows = suggest('assignee:', 9, twins);
    expect(rows.map((r) => r.insert)).toEqual(['assignee:leon@one.com', 'assignee:LEON@two.com', 'assignee:"Grace Hopper"']);
    expect(rows.map((r) => r.detail)).toEqual(['leon@one.com', 'LEON@two.com', undefined]);
    expect(new Set(rows.map((r) => r.insert)).size).toBe(rows.length); // usable as list keys
  });

  it('suggests them by email when found by typing the name too', () => {
    expect(suggest('leon', 4, twins).filter((r) => r.kind === 'value').map((r) => r.insert)).toEqual(['assignee:leon@one.com', 'assignee:LEON@two.com']);
  });

  it('unticking one leaves the other applied, by email, so it can be removed in turn', () => {
    const first = removeFacetValue('assignee:"Leon Slavin"', 'assignee', 'a', twins);
    expect(first).toBe('assignee:LEON@two.com');
    expect(resolveQuery(first, twins).assigneeIds).toEqual(['b']);
    expect(removeFacetValue(first, 'assignee', 'b', twins)).toBe('');
  });

  it('only uses emails when names actually clash', () => {
    expect(suggest('assignee:', 9, catalog).map((r) => r.detail)).toEqual([undefined, undefined, undefined]);
  });
});
