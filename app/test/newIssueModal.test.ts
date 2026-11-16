import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FEATURE_FLAGS } from '$domain';

vi.mock('../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/api')>()),
  createIssue: vi.fn(),
}));

import * as api from '../src/lib/api';
import NewIssueModal from '../src/lib/components/NewIssueModal.svelte';
import * as ws from '../src/lib/stores/workspace';
import { render } from './componentHelpers';

function setup(flags: Partial<typeof DEFAULT_FEATURE_FLAGS> = {}) {
  document.body.innerHTML = '';
  vi.clearAllMocks();
  ws.users.set([{ id: 'u1', kind: 'human', displayName: 'Ada', email: 'a@x' }] as never);
  ws.issueTypes.set([{ id: 'type_story', name: 'Story' }] as never);
  ws.labels.set([{ id: 'l1', name: 'bug', color: '#f00' }, { id: 'l2', name: 'ux', color: '#0f0' }]);
  ws.projects.set([{ id: 'p1', featureFlags: { ...DEFAULT_FEATURE_FLAGS, ...flags } } as never]);
  ws.currentProjectId.set('p1');
}

describe('New Issue modal labels', () => {
  beforeEach(() => setup());

  it('creates the issue with the labels chosen from the menu', async () => {
    vi.mocked(api.createIssue).mockResolvedValue({ issue: { id: 'i1' } } as never);
    const onClose = vi.fn();
    const view = render(NewIssueModal as never, { onClose });
    await view.settle();

    const title = view.q<HTMLInputElement>('input[type="text"]')!;
    title.value = 'Crash on launch';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    view.q<HTMLButtonElement>('.label-control .add')!.click();
    await view.settle();
    view.qa<HTMLInputElement>('.label-control .option input')[1].click();
    await view.settle();
    expect(view.qa('.label-control .chip')).toHaveLength(1);

    view.q<HTMLFormElement>('form')!.requestSubmit();
    await vi.waitFor(() => expect(api.createIssue).toHaveBeenCalledWith(expect.objectContaining({ title: 'Crash on launch', labelIds: ['l2'] })));
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    view.destroy();
  });

  it('with no labels yet, offers to create one in Settings and closes itself first', async () => {
    ws.labels.set([]);
    const onClose = vi.fn();
    const view = render(NewIssueModal as never, { onClose });
    await view.settle();
    view.q<HTMLButtonElement>('.label-control .add')!.click();
    await view.settle();
    expect(view.q('.label-control .empty p')?.textContent).toBe('No labels yet');
    view.q<HTMLButtonElement>('.label-control .manage')!.click();
    expect(onClose).toHaveBeenCalled();
    expect(get(ws.settingsJumpTab)).toBe('Labels');
    view.destroy();
  });

  it('has no label field when labels are switched off', async () => {
    setup({ labels: false });
    const view = render(NewIssueModal as never, { onClose: vi.fn() });
    await view.settle();
    expect(view.q('.label-control')).toBeNull();
    view.destroy();
  });
});
