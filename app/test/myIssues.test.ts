import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/api')>()),
  fetchAssignedToMe: vi.fn(),
}));

import * as api from '../src/lib/api';
import MyIssuesView from '../src/lib/components/MyIssuesView.svelte';
import * as ws from '../src/lib/stores/workspace';
import { render } from './componentHelpers';

const issue = (id: string, statusId: string, projectId = 'p1') =>
  ({
    id, key: `PRJ-${id}`, projectId, issueTypeId: 'type_story', statusId, title: `Title ${id}`, priority: 'medium', reporterId: 'u1',
    assigneeIds: [], labelIds: [], loggedSeconds: 0, fieldValues: [], createdAt: '', updatedAt: '',
  }) as never;

beforeEach(() => {
  document.body.innerHTML = '';
  ws.statusCategories.set([{ id: 'cat_todo', type: 'todo' }, { id: 'cat_prog', type: 'inProgress' }] as never);
  ws.workflow.set({
    id: 'wf', initialStatusId: 'st_todo', transitions: [],
    statuses: [
      { id: 'st_todo', name: 'To Do', categoryId: 'cat_todo' }, { id: 'st_prog', name: 'In Progress', categoryId: 'cat_prog' }, { id: 'st_review', name: 'In Review', categoryId: 'cat_prog' },
    ],
  } as never);
  ws.projects.set([{ id: 'p1', name: 'Checkout' }, { id: 'p2', name: 'Mobile' }] as never);
});
afterEach(() => ws.projects.set([]));

async function open(issues: unknown[]) {
  vi.mocked(api.fetchAssignedToMe).mockResolvedValue(issues as never);
  const view = render(MyIssuesView as never);
  await view.settle();
  return view;
}

describe('My Issues', () => {
  it('groups by status, work under way first, leaving out empty groups', async () => {
    const view = await open([issue('1', 'st_todo'), issue('2', 'st_review'), issue('3', 'st_prog')]);
    expect(view.qa('h2').map((h) => h.textContent?.replace(/\s+/g, ''))).toEqual(['InProgress1', 'InReview1', 'ToDo1']);
    view.destroy();

    const one = await open([issue('1', 'st_todo')]);
    expect(one.qa('h2')).toHaveLength(1);
    one.destroy();
  });

  it('says which project each row belongs to', async () => {
    const view = await open([issue('1', 'st_todo', 'p1'), issue('2', 'st_todo', 'p2')]);
    expect(view.qa('.project-chip').map((c) => c.textContent)).toEqual(['Checkout', 'Mobile']);
    view.destroy();
  });

  it('still lists an issue whose status it does not know', async () => {
    const view = await open([issue('1', 'st_gone')]);
    expect(view.qa('.card')).toHaveLength(1);
    view.destroy();
  });
});
