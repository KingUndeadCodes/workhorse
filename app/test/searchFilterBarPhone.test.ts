import { readable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A phone-sized viewport: the filters open in a bottom sheet rather than a popover.
vi.mock('../src/lib/stores/viewport', () => ({ MOBILE_BREAKPOINT: 768, isMobile: readable(true) }));

import { get } from 'svelte/store';
import SearchFilterBar from '../src/lib/components/SearchFilterBar.svelte';
import { issueFiltersStore } from '../src/lib/stores/issueFilters';
import * as ws from '../src/lib/stores/workspace';
import { render } from './componentHelpers';

beforeEach(() => {
  document.body.innerHTML = '';
  issueFiltersStore.set({ query: '', assigneeIds: [], labelIds: [], priorities: [], issueTypeIds: [], statusIds: [] });
  ws.users.set([{ id: 'u1', kind: 'human', displayName: 'Ada Lovelace', email: 'a@x' }] as never);
  ws.issueTypes.set([]);
  ws.workflow.set({ id: 'wf', statuses: [{ id: 's1', name: 'To Do', categoryId: 'c' }], transitions: [] } as never);
});

describe('SearchFilterBar on a phone', () => {
  it('opens the filters in a titled bottom sheet, and closes it from the sheet\'s backdrop', async () => {
    const view = render(SearchFilterBar as never);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    view.q<HTMLButtonElement>('.filter-btn')!.click();
    await view.settle();
    const sheet = document.body.querySelector('[role="dialog"]')!;
    expect(sheet.getAttribute('aria-label')).toBe('Filters');
    expect(view.q('.filter-popover')).toBeNull();

    (document.body.querySelector('.sheet-backdrop') as HTMLElement).click();
    await view.settle();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    view.destroy();
  });

  it('applies a choice made in the sheet to the shared state', async () => {
    const view = render(SearchFilterBar as never);
    view.q<HTMLButtonElement>('.filter-btn')!.click();
    await view.settle();
    const box = [...document.body.querySelectorAll<HTMLLabelElement>('.filter-option')].find((l) => l.textContent?.includes('Ada'))!.querySelector('input')!;
    box.click();
    await view.settle();
    expect(get(issueFiltersStore).assigneeIds).toEqual(['u1']);
    view.destroy();
  });
});
