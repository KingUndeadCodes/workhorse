import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FEATURE_FLAGS } from '$domain';

vi.mock('../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/api')>()),
  createSavedView: vi.fn(),
  deleteSavedView: vi.fn(),
}));

import * as api from '../src/lib/api';
import SearchFilterBar from '../src/lib/components/SearchFilterBar.svelte';
import { currentUser } from '../src/lib/stores/auth';
import { issueFiltersStore } from '../src/lib/stores/issueFilters';
import * as ws from '../src/lib/stores/workspace';
import { render } from './componentHelpers';

const empty = { query: '', assigneeIds: [], labelIds: [], priorities: [], issueTypeIds: [], statusIds: [] };
const view = (id: string, name: string, ownerId: string | undefined, isShared: boolean, query: unknown) => ({ id, workspaceId: 'w', name, ownerId, isShared, query }) as never;

beforeEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
  issueFiltersStore.set({ ...empty });
  currentUser.set({ id: 'u1', displayName: 'Ada', email: 'a@x', kind: 'human' } as never);
  ws.users.set([{ id: 'u1', kind: 'human', displayName: 'Ada', email: 'a@x' }] as never);
  ws.labels.set([]);
  ws.issueTypes.set([]);
  ws.statusCategories.set([]);
  ws.workflow.set({ id: 'wf', statuses: [], transitions: [] } as never);
  ws.projects.set([{ id: 'p1', featureFlags: DEFAULT_FEATURE_FLAGS } as never]);
  ws.currentProjectId.set('p1');
  ws.savedViews.set([
    view('v_board', 'Board default', undefined, true, { all: [] }),
    view('v_mine', 'My high bugs', 'u1', false, { all: [{ field: 'priority', op: 'in', value: ['high'] }] }),
    view('v_shared', 'Team view', 'u2', true, { all: [] }),
    view('v_private', 'Their private view', 'u2', false, { all: [] }),
  ]);
});

async function open() {
  const v = render(SearchFilterBar as never);
  v.q<HTMLButtonElement>('.views-btn')!.click();
  await v.settle();
  return v;
}

describe('saved views menu', () => {
  it('lists my views and shared ones, but not the board default or other people\'s private views', async () => {
    const v = await open();
    expect(v.qa('.view-apply').map((b) => b.textContent?.trim())).toEqual(['My high bugs', 'Team view']);
    // Only the owner can delete.
    expect(v.qa('.view-delete')).toHaveLength(1);
    v.destroy();
  });

  it('applies a view\'s filters to the shared state', async () => {
    const v = await open();
    v.qa<HTMLButtonElement>('.view-apply')[0].click();
    await v.settle();
    expect(get(issueFiltersStore).priorities).toEqual(['high']);
    v.destroy();
  });

  it('saves the current search and filters under a name, only when there is something to save', async () => {
    const v = await open();
    const name = v.q<HTMLInputElement>('.view-save input[type="text"]')!;
    const save = v.q<HTMLButtonElement>('.view-save button[type="submit"]')!;
    name.value = 'Login bugs';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    await v.settle();
    expect(save.disabled).toBe(true); // nothing to save yet

    issueFiltersStore.set({ ...empty, query: 'login', priorities: ['high'] });
    await v.settle();
    expect(save.disabled).toBe(false);

    vi.mocked(api.createSavedView).mockResolvedValue(view('v_new', 'Login bugs', 'u1', false, {}));
    save.click();
    await vi.waitFor(() =>
      expect(api.createSavedView).toHaveBeenCalledWith('Login bugs', false, { all: [{ field: 'text', op: 'contains', value: 'login' }, { field: 'priority', op: 'in', value: ['high'] }] }),
    );
    await vi.waitFor(() => expect(get(ws.savedViews).some((s) => s.id === 'v_new')).toBe(true));
    v.destroy();
  });

  it('deletes one of my views', async () => {
    vi.mocked(api.deleteSavedView).mockResolvedValue({ ok: true });
    const v = await open();
    v.q<HTMLButtonElement>('.view-delete')!.click();
    await vi.waitFor(() => expect(api.deleteSavedView).toHaveBeenCalledWith('v_mine'));
    await vi.waitFor(() => expect(get(ws.savedViews).some((s) => s.id === 'v_mine')).toBe(false));
    v.destroy();
  });

  it('says so when there are no views', async () => {
    ws.savedViews.set([]);
    const v = await open();
    expect(v.q('.views-empty')).not.toBeNull();
    v.destroy();
  });
});
