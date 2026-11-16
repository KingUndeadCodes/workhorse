import { get } from 'svelte/store';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_FEATURE_FLAGS } from '$domain';
import SearchFilterBar from '../src/lib/components/SearchFilterBar.svelte';
import { activeFilterCount, issueFiltersStore } from '../src/lib/stores/issueFilters';
import * as ws from '../src/lib/stores/workspace';
import { render } from './componentHelpers';

const empty = { query: '', assigneeIds: [], labelIds: [], priorities: [], issueTypeIds: [], statusIds: [] };

beforeEach(() => {
  document.body.innerHTML = '';
  issueFiltersStore.set({ ...empty });
  ws.users.set([
    { id: 'u1', kind: 'human', displayName: 'Ada Lovelace', email: 'a@x' },
    { id: 'u2', kind: 'human', displayName: 'Grace Hopper', email: 'g@x' },
    { id: 'a1', kind: 'agent', displayName: 'Triage Bot', email: 'b@x' },
  ] as never);
  ws.labels.set([{ id: 'l1', name: 'bug', color: '#f00' }, { id: 'l2', name: 'ux', color: '#0f0' }] as never);
  ws.issueTypes.set([{ id: 't_story', name: 'Story' }, { id: 't_bug', name: 'Bug' }, { id: 't_epic', name: 'Epic' }] as never);
  ws.statusCategories.set([{ id: 'c1', type: 'todo' }] as never);
  ws.workflow.set({ id: 'wf', statuses: [{ id: 's1', name: 'To Do', categoryId: 'c1' }, { id: 's2', name: 'Done', categoryId: 'c1' }], transitions: [] } as never);
  ws.projects.set([{ id: 'p1', featureFlags: DEFAULT_FEATURE_FLAGS } as never]);
  ws.currentProjectId.set('p1');
});

async function open() {
  const view = render(SearchFilterBar as never);
  view.q<HTMLButtonElement>('.filter-btn')!.click();
  await view.settle();
  return view;
}
/** An option's visible name, without the initials an avatar without a picture draws. */
const nameOf = (o: Element) => {
  const copy = o.cloneNode(true) as Element;
  copy.querySelectorAll('.avatar').forEach((a) => a.remove());
  return copy.textContent?.replace(/\s+/g, ' ').trim();
};
const optionLabels = (view: ReturnType<typeof render>) => view.qa('.filter-option').map(nameOf);
const sectionLabels = (view: ReturnType<typeof render>) => view.qa('.filter-section-label').map((s) => s.textContent?.trim());
/** The checkbox whose label is exactly `text` (ignoring case and spacing), so "high" is not mistaken for "highest". */
const checkbox = (view: ReturnType<typeof render>, text: string) => {
  const want = text.toLowerCase();
  const labels = view.qa<HTMLLabelElement>('.filter-option');
  const label = labels.find((o) => nameOf(o)?.toLowerCase() === want);
  if (!label) throw new Error(`no filter option "${text}" among ${JSON.stringify(labels.map(nameOf))}`);
  return label.querySelector<HTMLInputElement>('input')!;
};

describe('people in the filter panel', () => {
  it('shows each person\'s picture, or their initials when they have none, like the search suggestions', async () => {
    ws.users.set([
      { id: 'u1', kind: 'human', displayName: 'Ada Lovelace', email: 'a@x', avatarUrl: 'https://img.test/ada.png' },
      { id: 'u2', kind: 'human', displayName: 'Grace Hopper', email: 'g@x' },
    ] as never);
    const view = await open();
    const rows = view.qa('.filter-option').filter((o) => o.querySelector('.avatar'));
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector('img')?.getAttribute('src')).toBe('https://img.test/ada.png');
    expect(rows[1].querySelector('.avatar')?.textContent?.trim()).toBe('GH');
    view.destroy();
  });
});

describe('search', () => {
  it('writes what is typed into the shared filter state', async () => {
    const view = render(SearchFilterBar as never);
    const input = view.q<HTMLInputElement>('.search-field input')!;
    input.value = 'login';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await view.settle();
    expect(get(issueFiltersStore).query).toBe('login');
    view.destroy();
  });

  it('shows a search that was set elsewhere', async () => {
    issueFiltersStore.update((f) => ({ ...f, query: 'from the board' }));
    const view = render(SearchFilterBar as never);
    expect(view.q<HTMLInputElement>('.search-field input')!.value).toBe('from the board');
    view.destroy();
  });
});

describe('the filter panel', () => {
  it('opens and closes with the Filters button, and is closed to begin with', async () => {
    const view = render(SearchFilterBar as never);
    expect(view.q('.filter-popover')).toBeNull();
    const button = view.q<HTMLButtonElement>('.filter-btn')!;
    button.click();
    await view.settle();
    expect(view.q('.filter-popover')).not.toBeNull();
    // Pressing the button again must close it (it used to count as an outside click, close it, then reopen it).
    button.click();
    await view.settle();
    expect(view.q('.filter-popover')).toBeNull();
    view.destroy();
  });

  it('closes on a click anywhere else', async () => {
    const view = await open();
    document.body.click();
    await view.settle();
    expect(view.q('.filter-popover')).toBeNull();
    view.destroy();
  });

  it('stays open when the click is inside the panel', async () => {
    const view = await open();
    view.q('.filter-section-label')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await view.settle();
    expect(view.q('.filter-popover')).not.toBeNull();
    view.destroy();
  });

  it('offers people (not agents), labels, priorities, types without epics, and statuses', async () => {
    const view = await open();
    expect(sectionLabels(view)).toEqual(['Assignee', 'Label', 'Priority', 'Type', 'Status']);
    const options = optionLabels(view);
    expect(options).toEqual(expect.arrayContaining(['Ada Lovelace', 'Grace Hopper', 'bug', 'ux', 'Story', 'Bug', 'To Do', 'Done']));
    expect(options.some((o) => o?.includes('Triage Bot'))).toBe(false);
    expect(options).not.toContain('Epic');
    view.destroy();
  });

  it('hides the Label section when labels are switched off or there are none, and Priority when it is switched off', async () => {
    ws.projects.set([{ id: 'p1', featureFlags: { ...DEFAULT_FEATURE_FLAGS, labels: false, priority: false } } as never]);
    let view = await open();
    expect(sectionLabels(view)).toEqual(['Assignee', 'Type', 'Status']);
    view.destroy();

    ws.projects.set([{ id: 'p1', featureFlags: DEFAULT_FEATURE_FLAGS } as never]);
    ws.labels.set([]);
    view = await open();
    expect(sectionLabels(view)).not.toContain('Label');
    view.destroy();
  });
});

describe('choosing filters', () => {
  it('adds and removes a person, label, priority, type and status', async () => {
    const view = await open();
    for (const [text, key, id] of [
      ['Grace Hopper', 'assigneeIds', 'u2'], ['bug', 'labelIds', 'l1'], ['Story', 'issueTypeIds', 't_story'], ['Done', 'statusIds', 's2'],
    ] as const) {
      const box = checkbox(view, text);
      box.click();
      await view.settle();
      expect(get(issueFiltersStore)[key]).toEqual([id]);
      box.click();
      await view.settle();
      expect(get(issueFiltersStore)[key]).toEqual([]);
    }
    checkbox(view, 'high').click(); // "high", not "highest"
    await view.settle();
    expect(get(issueFiltersStore).priorities).toEqual(['high']);
    view.destroy();
  });

  it('keeps several choices within one facet', async () => {
    const view = await open();
    checkbox(view, 'Ada Lovelace').click();
    checkbox(view, 'Grace Hopper').click();
    await view.settle();
    expect(get(issueFiltersStore).assigneeIds).toEqual(['u1', 'u2']);
    view.destroy();
  });

  it('reflects filters that were already set when the panel opens', async () => {
    issueFiltersStore.update((f) => ({ ...f, labelIds: ['l2'], statusIds: ['s1'] }));
    const view = await open();
    expect(checkbox(view, 'ux').checked).toBe(true);
    expect(checkbox(view, 'bug').checked).toBe(false);
    expect(checkbox(view, 'To Do').checked).toBe(true);
    view.destroy();
  });

  it('counts the active facets on the button and highlights it, but does not count the search text', async () => {
    const view = render(SearchFilterBar as never);
    const button = view.q('.filter-btn')!;
    expect(button.classList.contains('active')).toBe(false);
    expect(view.q('.filter-count')).toBeNull();

    issueFiltersStore.set({ ...empty, query: 'text', assigneeIds: ['u1'], priorities: ['high', 'low'], statusIds: ['s1'] });
    await view.settle();
    expect(get(activeFilterCount)).toBe(4);
    expect(view.q('.filter-count')?.textContent).toBe('4');
    expect(button.classList.contains('active')).toBe(true);
    view.destroy();
  });

  it('clears the facets but leaves the typed search alone', async () => {
    issueFiltersStore.set({ ...empty, query: 'keep me', labelIds: ['l1'], priorities: ['high'] });
    const view = await open();
    view.q<HTMLButtonElement>('.clear-link')!.click();
    await view.settle();
    expect(get(issueFiltersStore)).toEqual({ ...empty, query: 'keep me' });
    expect(view.q('.filter-count')).toBeNull();
    view.destroy();
  });
});
