import { get } from 'svelte/store';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_FEATURE_FLAGS } from '$domain';
import SearchFilterBar from '../src/lib/components/SearchFilterBar.svelte';
import { currentUser } from '../src/lib/stores/auth';
import { activeFilterCount, effectiveFilters, issueFiltersStore, issueMatchesFilters } from '../src/lib/stores/issueFilters';
import * as ws from '../src/lib/stores/workspace';
import { render } from './componentHelpers';

const empty = { query: '', assigneeIds: [], labelIds: [], priorities: [], issueTypeIds: [], statusIds: [] };

beforeEach(() => {
  document.body.innerHTML = '';
  issueFiltersStore.set({ ...empty });
  currentUser.set({ id: 'u2', displayName: 'Grace Hopper', email: 'g@x', kind: 'human' } as never);
  ws.users.set([
    { id: 'u1', kind: 'human', displayName: 'Ada Lovelace', email: 'ada@x' },
    { id: 'u2', kind: 'human', displayName: 'Grace Hopper', email: 'g@x' },
    { id: 'a1', kind: 'agent', displayName: 'Adabot', email: 'b@x' },
  ] as never);
  ws.labels.set([{ id: 'l1', name: 'bug', color: '#f00' }, { id: 'l2', name: 'ux', color: '#0f0' }]);
  ws.issueTypes.set([{ id: 't_story', name: 'Story' }, { id: 't_bug', name: 'Bug' }, { id: 't_epic', name: 'Epic' }] as never);
  ws.statusCategories.set([{ id: 'c1', type: 'todo' }] as never);
  ws.workflow.set({ id: 'wf', statuses: [{ id: 's1', name: 'To Do', categoryId: 'c1' }, { id: 's2', name: 'In Progress', categoryId: 'c1' }], transitions: [] } as never);
  ws.issuesStore.set([
    { id: 'i1', key: 'CHK-1', title: 'Login redirect loops', issueTypeId: 't_bug', statusId: 's1', priority: 'high', assigneeIds: ['u1'], labelIds: ['l1'] },
    { id: 'i2', key: 'CHK-2', title: 'Login page copy', issueTypeId: 't_story', statusId: 's1', priority: 'low', assigneeIds: ['u2'], labelIds: [] },
    { id: 'i3', key: 'CHK-3', title: 'Slow checkout', issueTypeId: 't_story', statusId: 's2', priority: 'low', assigneeIds: [], labelIds: [] },
  ] as never);
  ws.selectedIssueId.set(null);
  ws.projects.set([{ id: 'p1', featureFlags: DEFAULT_FEATURE_FLAGS } as never]);
  ws.currentProjectId.set('p1');
});

const input = (v: ReturnType<typeof render>) => v.q<HTMLInputElement>('.search-field input')!;
const rows = (v: ReturnType<typeof render>) => v.qa('.suggest-row').map((r) => r.textContent?.replace(/\s+/g, ' ').trim());
async function type(v: ReturnType<typeof render>, text: string) {
  const el = input(v);
  el.focus();
  el.value = text;
  el.setSelectionRange(text.length, text.length);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  await v.settle();
}
async function press(v: ReturnType<typeof render>, key: string) {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  input(v).dispatchEvent(e);
  await v.settle();
  return e;
}

describe('a long list of people', () => {
  it('keeps the search box focused when the list itself is pressed, so grabbing its scrollbar does not close it', async () => {
    ws.users.set(Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, kind: 'human', displayName: `Person ${String(i).padStart(2, '0')}`, email: `p${i}@x` })) as never);
    const v = render(SearchFilterBar as never);
    await type(v, 'assignee:');
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    v.q('#search-suggestions')!.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true); // what stops the browser moving focus off the box
    v.destroy();
  });

  it('offers every member after "assignee:", and ArrowUp from the top reaches the last one and scrolls to it', async () => {
    ws.users.set(Array.from({ length: 16 }, (_, i) => ({ id: `p${i}`, kind: 'human', displayName: `Person ${String(i).padStart(2, '0')}`, email: `p${i}@x` })) as never);
    const scrolled: { id: string; arg: unknown }[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, arg?: boolean | ScrollIntoViewOptions) { scrolled.push({ id: this.id, arg }); };
    try {
      const v = render(SearchFilterBar as never);
      await type(v, 'assignee:');
      expect(rows(v)).toHaveLength(16);
      await press(v, 'ArrowUp');
      expect(v.q('.suggest-row.active')!.textContent).toContain('Person 15');
      expect(scrolled.at(-1)).toEqual({ id: 'search-option-15', arg: { block: 'nearest' } });
      await press(v, 'ArrowUp');
      expect(scrolled.at(-1)?.id).toBe('search-option-14');
      v.destroy();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});

describe('predictive search', () => {
  it('shows nothing just for focusing an empty box', async () => {
    const v = render(SearchFilterBar as never);
    input(v).focus();
    await v.settle();
    expect(v.q('.suggest')).toBeNull();
    v.destroy();
  });

  it('opens the key list from an empty box with Down Arrow, highlighting the first, or with Enter', async () => {
    const v = render(SearchFilterBar as never);
    input(v).focus();
    const down = await press(v, 'ArrowDown');
    expect(down.defaultPrevented).toBe(true);
    expect(rows(v)).toEqual(['assignee:Assignee', 'label:Label', 'priority:Priority', 'type:Type', 'status:Status']);
    expect(v.qa('.suggest-row')[0].classList.contains('active')).toBe(true);
    await press(v, 'Escape');
    expect(v.q('.suggest')).toBeNull();

    // Enter opens it too, with nothing highlighted until an arrow key chooses.
    await press(v, 'ArrowDown'); // reopens after Escape
    await press(v, 'Escape');
    input(v).blur();
    input(v).focus();
    await press(v, 'Enter');
    expect(rows(v)).toHaveLength(5);
    expect(v.q('.suggest-row.active')).toBeNull();
    expect(get(issueFiltersStore).query).toBe('');
    v.destroy();
  });

  it('picks a key from the on-demand list and carries on to its values', async () => {
    const v = render(SearchFilterBar as never);
    input(v).focus();
    await press(v, 'ArrowDown');
    await press(v, 'ArrowDown'); // second row: label
    await press(v, 'Enter');
    expect(get(issueFiltersStore).query).toBe('label:');
    await v.settle();
    expect(rows(v)).toEqual(['label: bug', 'label: ux']);
    v.destroy();
  });

  it('closes the on-demand list as soon as there is typing, and does not come back when the box is emptied', async () => {
    const v = render(SearchFilterBar as never);
    input(v).focus();
    await press(v, 'Enter');
    expect(v.q('.suggest')).not.toBeNull();
    await type(v, 'x');
    expect(v.q('.suggest')).toBeNull();
    await type(v, '');
    expect(v.q('.suggest')).toBeNull();
    v.destroy();
  });

  it('leaves Enter and Down Arrow alone when there is text and nothing to suggest', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'zzzz');
    expect((await press(v, 'Enter')).defaultPrevented).toBe(false);
    expect((await press(v, 'ArrowDown')).defaultPrevented).toBe(false);
    v.destroy();
  });

  it('completes a key with Tab, then offers its values', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'ass');
    expect(rows(v)).toEqual(['assignee:Assignee']);
    const tab = await press(v, 'Tab');
    expect(tab.defaultPrevented).toBe(true);
    expect(get(issueFiltersStore).query).toBe('assignee:');
    await v.settle();
    expect(v.qa('.s-value').map((n) => n.textContent)).toEqual(['Ada Lovelace', 'Grace Hopper']); // people only, never agents, and no "me" row
    v.destroy();
  });

  it('completes a value, quoting a name with a space, and moves on ready for the next word', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'assignee:ad');
    await press(v, 'Enter');
    expect(get(issueFiltersStore).query).toBe('assignee:"Ada Lovelace" ');
    expect(document.activeElement).toBe(input(v));
    expect(v.q('.suggest')).toBeNull();
    v.destroy();
  });

  it('chooses with the arrow keys and Enter, wrapping around', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'bug'); // plain word: values of any key it starts
    expect(rows(v)).toEqual(['label: bug', 'type: Bug']);
    await press(v, 'Enter'); // nothing chosen yet, so Enter leaves the text alone
    expect(get(issueFiltersStore).query).toBe('bug');
    await press(v, 'ArrowDown');
    await press(v, 'ArrowDown');
    expect(v.qa('.suggest-row')[1].classList.contains('active')).toBe(true);
    await press(v, 'ArrowDown'); // wraps
    expect(v.qa('.suggest-row')[0].classList.contains('active')).toBe(true);
    await press(v, 'ArrowUp'); // wraps back
    await press(v, 'Enter');
    expect(get(issueFiltersStore).query).toBe('type:Bug ');
    v.destroy();
  });

  it('lets Tab move on when the word is only plain text', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'bug');
    const tab = await press(v, 'Tab');
    expect(tab.defaultPrevented).toBe(false);
    expect(get(issueFiltersStore).query).toBe('bug');
    v.destroy();
  });

  it('accepts a suggestion with a click, without taking focus from the box', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'label:');
    const row = v.qa<HTMLElement>('.suggest-row')[1];
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    row.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    row.click();
    await v.settle();
    expect(get(issueFiltersStore).query).toBe('label:ux ');
    v.destroy();
  });

  it('closes on Escape and comes back when typing again', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'ass');
    expect(v.q('.suggest')).not.toBeNull();
    const esc = await press(v, 'Escape');
    expect(esc.defaultPrevented).toBe(true);
    expect(v.q('.suggest')).toBeNull();
    await type(v, 'assi');
    expect(v.q('.suggest')).not.toBeNull();
    v.destroy();
  });

  it('closes when the box loses focus', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'ass');
    input(v).blur();
    await v.settle();
    expect(v.q('.suggest')).toBeNull();
    v.destroy();
  });

  it('is a combobox that points at the highlighted option', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'ass');
    const el = input(v);
    expect(el.getAttribute('role')).toBe('combobox');
    expect(el.getAttribute('aria-expanded')).toBe('true');
    expect(v.q('.suggest')!.getAttribute('role')).toBe('listbox');
    expect(el.getAttribute('aria-activedescendant')).toBe('search-option-0'); // a key being completed is highlighted
    v.destroy();
  });

  it('says which word matched nothing', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'label:bugz assignee:ada');
    expect(v.q('.search-hint')?.textContent).toContain('label:bugz');
    expect(input(v).getAttribute('aria-invalid')).toBe('true');
    await type(v, 'label:bug');
    expect(v.q('.search-hint')).toBeNull();
    v.destroy();
  });
});

describe('people in the assignee suggestions', () => {
  it('shows each person\'s picture, or their initials when they have none', async () => {
    ws.users.set([
      { id: 'u1', kind: 'human', displayName: 'Ada Lovelace', email: 'ada@x', avatarUrl: 'https://img.test/ada.png' },
      { id: 'u2', kind: 'human', displayName: 'Grace Hopper', email: 'g@x' },
    ] as never);
    const v = render(SearchFilterBar as never);
    await type(v, 'assignee:');
    const row = (name: string) => v.qa('.suggest-row').find((r) => r.querySelector('.s-value')?.textContent === name)!;
    expect(row('Ada Lovelace').querySelector('img')?.getAttribute('src')).toBe('https://img.test/ada.png');
    expect(row('Grace Hopper').querySelector('.avatar')?.textContent?.trim()).toBe('GH'); // no picture: initials
    expect(v.qa('.s-value').map((n) => n.textContent)).not.toContain('me');
    v.destroy();
  });

  it('shows the picture in suggestions found by typing a name, but not for other kinds of value', async () => {
    ws.users.set([{ id: 'u1', kind: 'human', displayName: 'Ada Lovelace', email: 'ada@x', avatarUrl: 'https://img.test/ada.png' }] as never);
    const v = render(SearchFilterBar as never);
    await type(v, 'ada');
    expect(v.q('.suggest-row img')?.getAttribute('src')).toBe('https://img.test/ada.png');
    await type(v, 'label:');
    expect(v.qa('.suggest-row img, .suggest-row .avatar')).toHaveLength(0);
    v.destroy();
  });
});

describe('two people with the same name', () => {
  const twins = () =>
    ws.users.set([
      { id: 'a', kind: 'human', displayName: 'Leon Slavin', email: 'leon@one.com' },
      { id: 'b', kind: 'human', displayName: 'Leon Slavin', email: 'leon@two.com' },
      { id: 'c', kind: 'human', displayName: 'Grace Hopper', email: 'grace@x.com' },
    ] as never);

  it('lists both in the dropdown with their emails, as distinct rows', async () => {
    twins();
    const v = render(SearchFilterBar as never);
    await type(v, 'assignee:');
    expect(v.qa('.suggest-row')).toHaveLength(3);
    expect(v.qa('.suggest-row .s-hint').map((h) => h.textContent)).toEqual(['leon@one.com', 'leon@two.com']);
    v.qa<HTMLElement>('.suggest-row')[1].click();
    await v.settle();
    expect(get(issueFiltersStore).query).toBe('assignee:leon@two.com ');
    v.destroy();
  });

  it('shows their emails in the panel, and unticks them one at a time', async () => {
    twins();
    const v = render(SearchFilterBar as never);
    v.q<HTMLButtonElement>('.filter-btn')!.click();
    await v.settle();
    expect(v.qa('.opt-detail').map((d) => d.textContent)).toEqual(['leon@one.com', 'leon@two.com']);

    issueFiltersStore.update((f) => ({ ...f, query: 'assignee:"Leon Slavin"' }));
    await v.settle();
    const boxes = () => v.qa<HTMLLabelElement>('.filter-option').filter((o) => o.textContent?.includes('Leon Slavin')).map((o) => o.querySelector<HTMLInputElement>('input')!.checked);
    expect(boxes()).toEqual([true, true]);

    v.qa<HTMLLabelElement>('.filter-option').filter((o) => o.textContent?.includes('Leon Slavin'))[0].querySelector<HTMLInputElement>('input')!.click();
    await v.settle();
    expect(get(issueFiltersStore).query).toBe('assignee:leon@two.com');
    expect(boxes()).toEqual([false, true]);

    v.qa<HTMLLabelElement>('.filter-option').filter((o) => o.textContent?.includes('Leon Slavin'))[1].querySelector<HTMLInputElement>('input')!.click();
    await v.settle();
    expect(get(issueFiltersStore).query).toBe('');
    expect(boxes()).toEqual([false, false]);
    v.destroy();
  });

  it('shows no email beside people whose names are unique', async () => {
    const v = render(SearchFilterBar as never);
    v.q<HTMLButtonElement>('.filter-btn')!.click();
    await v.settle();
    expect(v.qa('.opt-detail')).toHaveLength(0);
    v.destroy();
  });
});

describe('priority icons in the search', () => {
  it('shows an icon beside each priority in the Filters panel, with its name', async () => {
    const v = render(SearchFilterBar as never);
    v.q<HTMLButtonElement>('.filter-btn')!.click();
    await v.settle();
    const rows = v.qa<HTMLLabelElement>('.filter-option').filter((o) => o.querySelector('.priority-flag'));
    expect(rows.map((o) => o.textContent?.trim())).toEqual(['highest', 'high', 'medium', 'low', 'lowest']);
    expect(rows.map((o) => o.querySelector('.priority-flag')!.classList[1])).toEqual(['highest', 'high', 'medium', 'low', 'lowest']);
    v.destroy();
  });

  it('shows the icon in the priority: suggestions, and not in other kinds of row', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'priority:');
    expect(v.qa('.suggest-row')).toHaveLength(5);
    expect(v.qa('.suggest-row').every((r) => r.querySelector('.priority-flag svg'))).toBe(true);
    await type(v, 'label:');
    expect(v.qa('.suggest-row .priority-flag')).toHaveLength(0);
    await type(v, 'assignee:');
    expect(v.qa('.suggest-row .priority-flag')).toHaveLength(0);
    v.destroy();
  });
});

describe('labels that share a name', () => {
  it('lists both in the suggestions, each as its own row', async () => {
    ws.labels.set([{ id: 'l1', name: 'bug', color: '#f00' }, { id: 'l2', name: 'bug', color: '#0f0' }]);
    const v = render(SearchFilterBar as never);
    await type(v, 'label:');
    expect(v.qa('.suggest-row')).toHaveLength(2);
    expect(v.qa('.suggest-row .ldot').map((d) => (d as HTMLElement).style.background)).toHaveLength(2);
    v.destroy();
  });
});

describe('with no labels set up', () => {
  it('leaves the label: key out of the list, and still offers the others', async () => {
    ws.labels.set([]);
    const v = render(SearchFilterBar as never);
    input(v).focus();
    await press(v, 'ArrowDown');
    expect(v.qa('.s-key').map((k) => k.textContent)).toEqual(['assignee:', 'priority:', 'type:', 'status:']);
    v.destroy();
  });

  it('does not complete lab into label:, but a typed label: word still works as a filter that matches nothing', async () => {
    ws.labels.set([]);
    const v = render(SearchFilterBar as never);
    await type(v, 'lab');
    expect(v.qa('.s-key').map((k) => k.textContent)).toEqual([]);
    await type(v, 'label:bug');
    expect(v.q('.search-hint')?.textContent).toContain('label:bug');
    v.destroy();
  });

  it('brings label: back once a label exists', async () => {
    ws.labels.set([]);
    const v = render(SearchFilterBar as never);
    input(v).focus();
    await press(v, 'ArrowDown');
    expect(v.qa('.s-key').map((k) => k.textContent)).not.toContain('label:');
    ws.labels.set([{ id: 'l1', name: 'bug', color: '#f00' }]);
    await v.settle();
    expect(v.qa('.s-key').map((k) => k.textContent)).toContain('label:');
    v.destroy();
  });
});

describe('issues in the suggestions', () => {
  it('lists the issues that match the words typed, after the filter completions', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'login');
    expect(v.qa('.suggest-row').filter((r) => r.querySelector('.s-title')).map((r) => r.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['CHK-1Login redirect loops', 'CHK-2Login page copy']);
    // issue rows come last
    const kinds = v.qa('.suggest-row').map((r) => (r.querySelector('.s-title') ? 'issue' : 'other'));
    expect(kinds.lastIndexOf('other')).toBeLessThan(kinds.indexOf('issue'));
    v.destroy();
  });

  it('finds an issue by its key', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'chk-3');
    expect(v.qa('.s-title').map((r) => r.textContent)).toEqual(['Slow checkout']);
    v.destroy();
  });

  it('opens the issue when it is clicked, and leaves the typed text alone', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'login');
    v.qa<HTMLElement>('.suggest-row').find((r) => r.textContent?.includes('CHK-2'))!.click();
    await v.settle();
    expect(get(ws.selectedIssueId)).toBe('i2');
    expect(get(issueFiltersStore).query).toBe('login');
    expect(v.q('.suggest')).toBeNull();
    v.destroy();
  });

  it('opens the issue chosen with the arrow keys and Enter', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'slow');
    await press(v, 'ArrowDown');
    expect(v.q('.suggest-row.active')?.textContent).toContain('CHK-3');
    await press(v, 'Enter');
    expect(get(ws.selectedIssueId)).toBe('i3');
    v.destroy();
  });

  it('only offers issues that also match the typed filters', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'assignee:grace login');
    expect(v.qa('.s-title').map((r) => r.textContent)).toEqual(['Login page copy']);
    v.destroy();
  });

  it('offers no issues for one letter, for a key: word being finished, or for an empty box', async () => {
    const v = render(SearchFilterBar as never);
    await type(v, 'l');
    expect(v.qa('.s-title')).toHaveLength(0);
    await type(v, 'label:b');
    expect(v.qa('.s-title')).toHaveLength(0);
    input(v).focus();
    await type(v, '');
    await press(v, 'ArrowDown');
    expect(v.qa('.s-title')).toHaveLength(0);
    v.destroy();
  });

  it('shows at most five', async () => {
    ws.issuesStore.set(Array.from({ length: 9 }, (_, n) => ({ id: `x${n}`, key: `CHK-${n + 10}`, title: `Search target ${n}`, issueTypeId: 't_story', statusId: 's1', priority: 'low', assigneeIds: [], labelIds: [] })) as never);
    const v = render(SearchFilterBar as never);
    await type(v, 'target');
    expect(v.qa('.s-title')).toHaveLength(5);
    v.destroy();
  });
});

describe('typed filters combine with the Filters panel', () => {
  const issue = (over: Record<string, unknown>) => ({ id: 'i', key: 'PRJ-1', title: 'Fix login', assigneeIds: [], labelIds: [], priority: 'medium', issueTypeId: 't_story', statusId: 's1', ...over }) as never;
  const matches = (i: never) => issueMatchesFilters(i, get(effectiveFilters));

  it('filters by the words typed, with free text searching titles', () => {
    issueFiltersStore.set({ ...empty, query: 'login assignee:ada label:bug' });
    expect(matches(issue({ assigneeIds: ['u1'], labelIds: ['l1'] }))).toBe(true);
    expect(matches(issue({ assigneeIds: ['u2'], labelIds: ['l1'] }))).toBe(false);
    expect(matches(issue({ assigneeIds: ['u1'], labelIds: ['l1'], title: 'Unrelated' }))).toBe(false);
  });

  it('understands assignee:me as the signed-in person', () => {
    issueFiltersStore.set({ ...empty, query: 'assignee:me' });
    expect(matches(issue({ assigneeIds: ['u2'] }))).toBe(true);
    expect(matches(issue({ assigneeIds: ['u1'] }))).toBe(false);
  });

  it('shows nothing, not everything, for a value that matches nothing', () => {
    issueFiltersStore.set({ ...empty, query: 'label:zzz' });
    expect(matches(issue({ labelIds: ['l1'] }))).toBe(false);
  });

  it('adds up the typed word and the panel ticks for the same facet, as the panel shows them', () => {
    issueFiltersStore.set({ ...empty, query: 'label:bug', labelIds: ['l2'] });
    expect(matches(issue({ labelIds: ['l1'] }))).toBe(true); // typed
    expect(matches(issue({ labelIds: ['l2'] }))).toBe(true); // ticked
    expect(matches(issue({ labelIds: [] }))).toBe(false);
    // a typed word that matches nothing adds nothing when something else is chosen
    issueFiltersStore.set({ ...empty, query: 'label:zzz', labelIds: ['l2'] });
    expect(matches(issue({ labelIds: ['l2'] }))).toBe(true);
    expect(matches(issue({ labelIds: ['l1'] }))).toBe(false);
  });

  it('counts typed filters in the Filters badge (not the free words), since the panel shows them ticked', () => {
    issueFiltersStore.set({ ...empty, query: 'login label:bug assignee:ada', priorities: ['high'] });
    expect(get(activeFilterCount)).toBe(3);
    issueFiltersStore.set({ ...empty, query: 'label:zzz' });
    expect(get(activeFilterCount)).toBe(0); // a word that matched nothing is not a choice
  });
});

describe('the Filters panel mirrors the typed filters', () => {
  async function openPanel(v: ReturnType<typeof render>) {
    v.q<HTMLButtonElement>('.filter-btn')!.click();
    await v.settle();
  }
  const box = (v: ReturnType<typeof render>, name: string) =>
    v.qa<HTMLLabelElement>('.filter-option').find((o) => o.textContent?.replace(/\s+/g, ' ').includes(name))!.querySelector<HTMLInputElement>('input')!;

  it('ticks the person typed as assignee:"Ada Lovelace"', async () => {
    const v = render(SearchFilterBar as never);
    await openPanel(v);
    expect(box(v, 'Ada Lovelace').checked).toBe(false);
    issueFiltersStore.update((f) => ({ ...f, query: 'assignee:"Ada Lovelace"' }));
    await v.settle();
    expect(box(v, 'Ada Lovelace').checked).toBe(true);
    expect(box(v, 'Grace Hopper').checked).toBe(false);
    v.destroy();
  });

  it('ticks every person a prefix matches, and the label, type, status and priority typed too', async () => {
    ws.users.set([{ id: 'u1', kind: 'human', displayName: 'Ada Lovelace', email: 'a@x' }, { id: 'u3', kind: 'human', displayName: 'Adam Smith', email: 's@x' }, { id: 'u2', kind: 'human', displayName: 'Grace Hopper', email: 'g@x' }] as never);
    const v = render(SearchFilterBar as never);
    await openPanel(v);
    issueFiltersStore.update((f) => ({ ...f, query: 'assignee:ad label:bug type:story status:"in progress" priority:high' }));
    await v.settle();
    expect(box(v, 'Ada Lovelace').checked && box(v, 'Adam Smith').checked).toBe(true);
    expect(box(v, 'Grace Hopper').checked).toBe(false);
    for (const name of ['bug', 'Story', 'In Progress', 'high']) {
      const matching = v.qa<HTMLLabelElement>('.filter-option').filter((o) => o.textContent?.trim().toLowerCase() === name.toLowerCase());
      expect(matching.some((o) => o.querySelector<HTMLInputElement>('input')!.checked)).toBe(true);
    }
    v.destroy();
  });

  it('unticks a person when the quoted name is edited to something that is no longer their exact name', async () => {
    const v = render(SearchFilterBar as never);
    await openPanel(v);
    issueFiltersStore.update((f) => ({ ...f, query: 'assignee:"Ada Lovelace"' }));
    await v.settle();
    expect(box(v, 'Ada Lovelace').checked).toBe(true);
    issueFiltersStore.update((f) => ({ ...f, query: 'assignee:"Ada"' }));
    await v.settle();
    expect(box(v, 'Ada Lovelace').checked).toBe(false);
    expect(v.q('.search-hint')?.textContent).toContain('assignee:"Ada"');
    issueFiltersStore.update((f) => ({ ...f, query: 'assignee:Ada' })); // unquoted: a start of the name is fine
    await v.settle();
    expect(box(v, 'Ada Lovelace').checked).toBe(true);
    v.destroy();
  });

  it('unticking a typed choice takes its word out of the search box', async () => {
    const v = render(SearchFilterBar as never);
    await openPanel(v);
    issueFiltersStore.update((f) => ({ ...f, query: 'login assignee:"Ada Lovelace" label:bug' }));
    await v.settle();
    box(v, 'Ada Lovelace').click();
    await v.settle();
    expect(get(issueFiltersStore).query).toBe('login label:bug');
    expect(box(v, 'Ada Lovelace').checked).toBe(false);
    v.destroy();
  });

  it('unticking one person a prefix matched leaves the other applied', async () => {
    ws.users.set([{ id: 'u1', kind: 'human', displayName: 'Ada Lovelace', email: 'a@x' }, { id: 'u3', kind: 'human', displayName: 'Adam Smith', email: 's@x' }] as never);
    const v = render(SearchFilterBar as never);
    await openPanel(v);
    issueFiltersStore.update((f) => ({ ...f, query: 'assignee:ad' }));
    await v.settle();
    box(v, 'Ada Lovelace').click();
    await v.settle();
    expect(get(issueFiltersStore).query).toBe('assignee:"Adam Smith"');
    expect(box(v, 'Adam Smith').checked).toBe(true);
    expect(box(v, 'Ada Lovelace').checked).toBe(false);
    v.destroy();
  });

  it('ticking a box adds to what was typed, not replaces it', async () => {
    const v = render(SearchFilterBar as never);
    await openPanel(v);
    issueFiltersStore.update((f) => ({ ...f, query: 'assignee:"Ada Lovelace"' }));
    await v.settle();
    box(v, 'Grace Hopper').click();
    await v.settle();
    expect(get(issueFiltersStore).assigneeIds).toEqual(['u2']);
    expect(get(effectiveFilters).assigneeIds.sort()).toEqual(['u1', 'u2']);
    expect(box(v, 'Ada Lovelace').checked && box(v, 'Grace Hopper').checked).toBe(true);
    v.destroy();
  });

  it('Clear unticks everything, typed filters included, and keeps the free words', async () => {
    const v = render(SearchFilterBar as never);
    await openPanel(v);
    issueFiltersStore.update((f) => ({ ...f, query: 'login assignee:ada label:bug', priorities: ['high'] }));
    await v.settle();
    v.q<HTMLButtonElement>('.clear-link')!.click();
    await v.settle();
    expect(get(issueFiltersStore).query).toBe('login');
    expect(get(issueFiltersStore).priorities).toEqual([]);
    expect(v.qa<HTMLInputElement>('.filter-option input').some((i) => i.checked)).toBe(false);
    v.destroy();
  });
});
