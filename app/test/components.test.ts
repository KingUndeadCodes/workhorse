import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Issue } from '$domain';

vi.mock('../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/api')>()),
  addIssueLink: vi.fn(),
  removeIssueLink: vi.fn(),
  deleteAutomationRule: vi.fn(),
  updateAutomationRule: vi.fn(),
  createAutomationRule: vi.fn(),
}));

import * as api from '../src/lib/api';
import Avatar from '../src/lib/components/Avatar.svelte';
import AutomationsSettings from '../src/lib/components/AutomationsSettings.svelte';
import EmptyBoard from '../src/lib/components/EmptyBoard.svelte';
import KeyboardNavHint from '../src/lib/components/KeyboardNavHint.svelte';
import LinkedIssues from '../src/lib/components/LinkedIssues.svelte';
import LinkPicker from '../src/lib/components/LinkPicker.svelte';
import LoadingShell from '../src/lib/components/LoadingShell.svelte';
import PasswordToggle from '../src/lib/components/PasswordToggle.svelte';
import ProfileCard from '../src/lib/components/ProfileCard.svelte';
import StatusChip from '../src/lib/components/StatusChip.svelte';
import Button from '../src/lib/components/ui/Button.svelte';
import Chip from '../src/lib/components/ui/Chip.svelte';
import IconButton from '../src/lib/components/ui/IconButton.svelte';
import Select from '../src/lib/components/ui/Select.svelte';
import { issueFiltersStore } from '../src/lib/stores/issueFilters';
import { closeProfileCard, openProfileCard } from '../src/lib/stores/profileCard';
import { toasts } from '../src/lib/stores/toast';
import * as ws from '../src/lib/stores/workspace';
import { render } from './componentHelpers';

const issue = (id: string, extra: Partial<Issue> = {}): Issue =>
  ({ id, key: `PRJ-${id}`, projectId: 'p1', issueTypeId: 't', statusId: 'st_todo', title: `Title ${id}`, priority: 'medium', assigneeIds: [], labelIds: [], loggedSeconds: 0, fieldValues: [], createdAt: '', updatedAt: '', ...extra }) as Issue;

function seedWorkflow() {
  ws.statusCategories.set([
    { id: 'cat_todo', workspaceId: 'w', name: 'To Do', type: 'todo', order: 0 },
    { id: 'cat_done', workspaceId: 'w', name: 'Done', type: 'done', order: 1 },
  ]);
  ws.workflow.set({
    id: 'wf', name: 'wf', initialStatusId: 'st_todo',
    statuses: [{ id: 'st_todo', name: 'To Do', categoryId: 'cat_todo' }, { id: 'st_done', name: 'Done', categoryId: 'cat_done' }],
    transitions: [],
  } as never);
}

beforeEach(() => {
  document.body.innerHTML = '';
  toasts.set([]);
  ws.issuesStore.set([]);
  ws.issueLinks.set([]);
  ws.users.set([]);
  ws.agents.set([]);
  ws.workspaceMembers.set([]);
  ws.teams.set([]);
  ws.automationRules.set([]);
  ws.selectedIssueId.set(null);
  closeProfileCard();
  issueFiltersStore.set({ query: '', assigneeIds: [], labelIds: [], priorities: [], issueTypeIds: [], statusIds: [] });
  seedWorkflow();
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe('small building blocks', () => {
  it('Button picks its variant and size and forwards clicks', () => {
    const onClick = vi.fn();
    const view = render(Button as never, { variant: 'primary', size: 'small' } as never);
    const button = view.q<HTMLButtonElement>('button')!;
    expect(button.className).toMatch(/btn\s+primary\s+small/);
    expect(button.type).toBe('button');
    button.addEventListener('click', onClick);
    button.click();
    expect(onClick).toHaveBeenCalled();
    view.destroy();

    const plain = render(Button as never, { disabled: true } as never);
    expect(plain.q<HTMLButtonElement>('button')!.disabled).toBe(true);
    expect(plain.q('button')!.className.trim()).toBe('btn');
    plain.destroy();
  });

  it('IconButton is named by its label', () => {
    const view = render(IconButton as never, { name: 'x', label: 'Close it' } as never);
    const button = view.q('button')!;
    expect(button.getAttribute('aria-label')).toBe('Close it');
    expect(button.title).toBe('Close it');
    view.destroy();
  });

  it('Chip carries its tone', () => {
    const view = render(Chip as never, { tone: 'critical' } as never);
    expect(view.q('.chip')!.classList.contains('critical')).toBe(true);
    view.destroy();
  });

  it('PasswordToggle flips between show and hide', async () => {
    const view = render(PasswordToggle as never, { showLabel: 'Show', hideLabel: 'Hide' } as never);
    const button = view.q<HTMLButtonElement>('button')!;
    expect(button.getAttribute('aria-label')).toBe('Show');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    button.click();
    await view.settle();
    expect(button.getAttribute('aria-label')).toBe('Hide');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    view.destroy();
  });

  it('StatusChip shows a known status and nothing for an unknown one', async () => {
    const known = render(StatusChip as never, { statusId: 'st_done' } as never);
    expect(known.q('.status-chip')?.textContent?.trim()).toBe('Done');
    known.destroy();
    const unknown = render(StatusChip as never, { statusId: 'nope' } as never);
    expect(unknown.q('.status-chip')).toBeNull();
    unknown.destroy();
  });

  it('Avatar shows initials from size 22 up, an image when it has one, and a mark for agents', async () => {
    const big = render(Avatar as never, { userId: 'u1', name: 'Ada Lovelace', size: 28 } as never);
    expect(big.q('.avatar')!.textContent?.trim()).toBe('AL');
    big.destroy();
    const tiny = render(Avatar as never, { userId: 'u1', name: 'Ada Lovelace', size: 18 } as never);
    expect(tiny.q('.avatar')!.textContent?.trim()).toBe('');
    tiny.destroy();
    const picture = render(Avatar as never, { userId: 'u1', name: 'Ada', avatarUrl: '/a.png', size: 28 } as never);
    expect(picture.q<HTMLImageElement>('img.avatar')!.getAttribute('src')).toBe('/a.png');
    // A picture that fails to load falls back to initials instead of a broken image.
    picture.q('img.avatar')!.dispatchEvent(new Event('error'));
    await picture.settle();
    expect(picture.q('img.avatar')).toBeNull();
    expect(picture.q('.avatar')!.textContent?.trim()).toBe('A');
    picture.destroy();
    const agent = render(Avatar as never, { userId: 'u2', name: 'Bot', kind: 'agent', size: 28 } as never);
    expect(agent.q('.agent-avatar img.agent-mark')).not.toBeNull();
    agent.destroy();
  });

  it('LoadingShell announces that it is busy', () => {
    const view = render(LoadingShell as never);
    expect(view.q('[role="status"]')?.getAttribute('aria-busy')).toBe('true');
    expect(view.q('.sr-only')?.textContent).toMatch(/loading/i);
    view.destroy();
  });

  it('KeyboardNavHint stays hidden until the first Tab or arrow key, but always keeps its live region', async () => {
    const view = render(KeyboardNavHint as never, { message: 'Space picks up', announcement: 'Picked up' } as never);
    expect(view.q('.keyboard-nav-hint')).toBeNull();
    expect(view.q('[aria-live="polite"]')?.textContent).toBe('Picked up');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    await view.settle();
    expect(view.q('.keyboard-nav-hint')).toBeNull();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    await view.settle();
    expect(view.q('.keyboard-nav-hint')?.textContent).toBe('Space picks up');
    view.destroy();
  });
});

describe('Select', () => {
  const options = [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }, { value: 'c', label: 'Gamma' }];
  const mountSelect = (value = 'a') => {
    const onChange = vi.fn();
    const view = render(Select as never, { value, options, ariaLabel: 'Letter', onChange } as never);
    return { view, onChange };
  };

  it('shows the current choice and opens a listbox with the options', async () => {
    const { view } = mountSelect('b');
    const trigger = view.q<HTMLButtonElement>('.trigger')!;
    expect(trigger.textContent).toContain('Beta');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    trigger.click();
    await view.settle();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(view.qa('[role="option"]').map((o) => o.textContent?.trim())).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(view.q('[aria-selected="true"]')?.textContent).toContain('Beta');
    view.destroy();
  });

  it('chooses an option, reports it once and closes', async () => {
    const { view, onChange } = mountSelect('a');
    view.q<HTMLButtonElement>('.trigger')!.click();
    await view.settle();
    view.qa<HTMLButtonElement>('[role="option"]')[2].click();
    await view.settle();
    expect(onChange).toHaveBeenCalledWith('c');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(view.q('.trigger')!.getAttribute('aria-expanded')).toBe('false');
    view.destroy();
  });

  it('does not report choosing what is already chosen', async () => {
    const { view, onChange } = mountSelect('a');
    view.q<HTMLButtonElement>('.trigger')!.click();
    await view.settle();
    view.qa<HTMLButtonElement>('[role="option"]')[0].click();
    await view.settle();
    expect(onChange).not.toHaveBeenCalled();
    view.destroy();
  });

  it('closes on Escape, handing focus back, and on a click elsewhere', async () => {
    const { view } = mountSelect();
    const trigger = view.q<HTMLButtonElement>('.trigger')!;
    trigger.click();
    await view.settle();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await view.settle();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);

    trigger.click();
    await view.settle();
    document.body.click();
    await view.settle();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    view.destroy();
  });

  it('moves focus through the options with the arrow keys', async () => {
    const { view } = mountSelect('a');
    view.q<HTMLButtonElement>('.trigger')!.click();
    await view.settle();
    const items = view.qa<HTMLButtonElement>('[role="option"]');
    expect(document.activeElement).toBe(items[0]);
    const list = view.q('[role="listbox"]')!;
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(items[1]);
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(items[2]); // stops at the end
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(document.activeElement).toBe(items[1]);
    view.destroy();
  });
});

describe('EmptyBoard', () => {
  it('invites the first issue in a new project, and opens the new-issue dialog', async () => {
    ws.projects.set([{ id: 'p1', name: 'Data Platform' } as never]);
    ws.currentProjectId.set('p1');
    const view = render(EmptyBoard as never, { mode: 'project' } as never);
    expect(view.q('h2')?.textContent).toBe('Data Platform has no issues yet');
    expect(view.q('.modal')).toBeNull();
    view.q<HTMLButtonElement>('button.btn')!.click();
    await view.settle();
    expect(document.body.querySelector('.modal')).not.toBeNull();
    view.destroy();
  });

  it('explains a search with no matches and clears the search and filters', async () => {
    issueFiltersStore.set({ query: 'zzz', assigneeIds: ['u'], labelIds: [], priorities: ['high'], issueTypeIds: [], statusIds: [] });
    const view = render(EmptyBoard as never, { mode: 'filtered' } as never);
    expect(view.q('h2')?.textContent).toMatch(/No issues match/);
    view.q<HTMLButtonElement>('button.btn')!.click();
    expect(get(issueFiltersStore)).toEqual({ query: '', assigneeIds: [], labelIds: [], priorities: [], issueTypeIds: [], statusIds: [] });
    view.destroy();
  });
});

describe('LinkPicker', () => {
  const candidates = [issue('1', { title: 'Fix login' }), issue('2', { title: 'Add search' }), issue('3', { title: 'Login page copy' })];
  const mountPicker = () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    const view = render(LinkPicker as never, { candidates, onPick, onClose } as never);
    const input = view.q<HTMLInputElement>('input')!;
    const type = async (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await view.settle();
    };
    const key = async (k: string) => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      await view.settle();
    };
    return { view, onPick, onClose, type, key };
  };

  it('focuses the search box and lists everything to begin with', () => {
    const { view } = mountPicker();
    expect(document.activeElement).toBe(view.q('input'));
    expect(view.qa('[role="option"]')).toHaveLength(3);
    view.destroy();
  });

  it('filters by title or key, ignoring case, and says when nothing matches', async () => {
    const { view, type } = mountPicker();
    await type('LOGIN');
    expect(view.qa('[role="option"]').map((o) => o.textContent)).toEqual([expect.stringContaining('Fix login'), expect.stringContaining('Login page copy')]);
    await type('prj-2');
    expect(view.qa('[role="option"]')).toHaveLength(1);
    await type('nothing here');
    expect(view.qa('[role="option"]')).toHaveLength(0);
    expect(view.q('.none')?.textContent).toMatch(/no/i);
    view.destroy();
  });

  it('picks with the arrow keys and Enter, and starts again from the top after a new search', async () => {
    const { view, onPick, type, key } = mountPicker();
    await key('ArrowDown');
    await key('ArrowDown');
    await key('ArrowDown'); // clamps at the last result
    await key('Enter');
    expect(onPick).toHaveBeenLastCalledWith(candidates[2]);

    await key('ArrowUp');
    await key('ArrowUp');
    await key('ArrowUp'); // clamps at the first
    await key('Enter');
    expect(onPick).toHaveBeenLastCalledWith(candidates[0]);

    await key('ArrowDown');
    await type('search');
    await key('Enter');
    expect(onPick).toHaveBeenLastCalledWith(candidates[1]);
    view.destroy();
  });

  it('picks on click, and closes on Escape without the event reaching anything behind', async () => {
    const { view, onPick, onClose } = mountPicker();
    view.qa<HTMLButtonElement>('[role="option"] button')[1].click();
    expect(onPick).toHaveBeenCalledWith(candidates[1]);
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    const behind = vi.fn();
    document.body.addEventListener('keydown', behind);
    view.q('input')!.dispatchEvent(escape);
    expect(onClose).toHaveBeenCalled();
    expect(escape.defaultPrevented).toBe(true);
    expect(behind).not.toHaveBeenCalled();
    document.body.removeEventListener('keydown', behind);
    view.destroy();
  });

  it('shows at most eight results', () => {
    const many = Array.from({ length: 20 }, (_, i) => issue(String(i)));
    const view = render(LinkPicker as never, { candidates: many, onPick: vi.fn(), onClose: vi.fn() } as never);
    expect(view.qa('[role="option"]')).toHaveLength(8);
    view.destroy();
  });

  it('does not pick when there is nothing to pick', async () => {
    const { view, onPick, type, key } = mountPicker();
    await type('zzzz');
    await key('Enter');
    await key('ArrowDown');
    expect(onPick).not.toHaveBeenCalled();
    view.destroy();
  });
});

describe('LinkedIssues', () => {
  const current = issue('1', { title: 'Current' });
  const other = issue('2', { title: 'The blocker', statusId: 'st_done' });
  const third = issue('3', { title: 'Related thing' });

  function seed() {
    ws.issuesStore.set([current, other, third]);
    ws.issueLinks.set([
      { id: 'l1', type: 'blocks', sourceIssueId: '2', targetIssueId: '1', createdAt: '', createdBy: 'u' },
      { id: 'l2', type: 'relatesTo', sourceIssueId: '1', targetIssueId: '3', createdAt: '', createdBy: 'u' },
    ]);
  }

  it('groups links by how they relate to this issue, with the other issue\'s status', () => {
    seed();
    const view = render(LinkedIssues as never, { issue: current } as never);
    const labels = view.qa('.group-label').map((l) => l.textContent?.trim().toLowerCase());
    expect(labels).toEqual(expect.arrayContaining(['is blocked by', 'relates to']));
    const rows = view.qa('.row');
    expect(rows).toHaveLength(2);
    expect(view.q('.row.done')).not.toBeNull(); // a finished blocker is muted
    expect(rows[0].textContent).toContain('The blocker');
    view.destroy();
  });

  it('leaves out links to issues that are not loaded, and the group that would be left empty', () => {
    ws.issuesStore.set([current]);
    ws.issueLinks.set([{ id: 'l9', type: 'blocks', sourceIssueId: 'elsewhere', targetIssueId: '1', createdAt: '', createdBy: 'u' }]);
    const view = render(LinkedIssues as never, { issue: current } as never);
    expect(view.qa('.group')).toHaveLength(0);
    view.destroy();
  });

  it('opens the other issue when its row is clicked', () => {
    seed();
    const view = render(LinkedIssues as never, { issue: current } as never);
    view.qa<HTMLButtonElement>('.row .open')[0].click();
    expect(get(ws.selectedIssueId)).toBe('2');
    view.destroy();
  });

  it('removes a link, and shows an error instead of failing silently', async () => {
    seed();
    const view = render(LinkedIssues as never, { issue: current } as never);
    vi.mocked(api.removeIssueLink).mockResolvedValueOnce({ event: {} } as never);
    view.qa<HTMLButtonElement>('.row .remove')[0].click();
    await vi.waitFor(() => expect(get(ws.issueLinks).map((l) => l.id)).toEqual(['l2']));
    await view.settle();

    vi.mocked(api.removeIssueLink).mockRejectedValueOnce(new Error('Not allowed'));
    view.qa<HTMLButtonElement>('.row .remove')[0].click();
    await vi.waitFor(() => expect(view.q('.error')?.textContent).toBe('Not allowed'));
    expect(get(ws.issueLinks)).toHaveLength(1);
    view.destroy();
  });

  it('opens the picker, offering only issues not already linked that way, and links the one chosen', async () => {
    seed();
    const view = render(LinkedIssues as never, { issue: current } as never);
    expect(view.q('.add-panel')).toBeNull();
    view.q<HTMLButtonElement>('.add')!.click();
    await view.settle();
    expect(view.q('.add-panel')).not.toBeNull();
    // "blocks" is the default relation: nothing blocks-linked from #1 yet, so both others are offered.
    expect(view.qa('[role="option"]').map((o) => o.textContent)).toEqual([expect.stringContaining('The blocker'), expect.stringContaining('Related thing')]);

    vi.mocked(api.addIssueLink).mockResolvedValueOnce({ link: { id: 'l3', type: 'blocks', sourceIssueId: '1', targetIssueId: '3', createdAt: '', createdBy: 'u' }, event: {} } as never);
    view.qa<HTMLButtonElement>('[role="option"] button')[1].click();
    await vi.waitFor(() => expect(api.addIssueLink).toHaveBeenCalledWith('1', 'blocks', '3'));
    await view.settle();
    expect(view.q('.add-panel')).toBeNull(); // closes after a successful link
    view.destroy();
  });

  it('stores "is blocked by" the right way round', async () => {
    seed();
    ws.issueLinks.set([]);
    const view = render(LinkedIssues as never, { issue: current } as never);
    view.q<HTMLButtonElement>('.add')!.click();
    await view.settle();
    const select = view.q<HTMLSelectElement>('.relation-field select')!;
    select.value = 'blockedBy';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await view.settle();
    vi.mocked(api.addIssueLink).mockResolvedValueOnce({ link: { id: 'l4', type: 'blocks', sourceIssueId: '3', targetIssueId: '1', createdAt: '', createdBy: 'u' }, event: {} } as never);
    view.qa<HTMLButtonElement>('[role="option"] button').find((b) => b.textContent?.includes('Related thing'))!.click();
    await vi.waitFor(() => expect(api.addIssueLink).toHaveBeenCalledWith('3', 'blocks', '1'));
    view.destroy();
  });

  it('shows the reason when linking fails and keeps the picker open', async () => {
    seed();
    const view = render(LinkedIssues as never, { issue: current } as never);
    view.q<HTMLButtonElement>('.add')!.click();
    await view.settle();
    vi.mocked(api.addIssueLink).mockRejectedValueOnce(new Error('These issues are already linked that way'));
    view.qa<HTMLButtonElement>('[role="option"] button')[0].click();
    await vi.waitFor(() => expect(view.q('.error')?.textContent).toMatch(/already linked/));
    expect(view.q('.add-panel')).not.toBeNull();
    view.destroy();
  });
});

describe('ProfileCard', () => {
  const person = { id: 'u1', kind: 'human', displayName: 'Ada Lovelace', email: 'ada@example.com', createdAt: '2025-03-04T00:00:00.000Z' } as never;
  const bot = { id: 'a1', kind: 'agent', displayName: 'Triage Bot', email: 'bot@x', createdAt: '' } as never;
  const trigger = () => {
    const el = document.createElement('span');
    el.dataset.profileUser = 'u1';
    document.body.appendChild(el);
    return el;
  };

  it('stays out of the way until opened, then shows who it is', async () => {
    ws.users.set([person]);
    ws.workspaceMembers.set([{ userId: 'u1', role: 'admin' } as never]);
    ws.issuesStore.set([issue('1', { assigneeIds: ['u1'] }), issue('2', { assigneeIds: ['u1'], statusId: 'st_done' })]);
    const view = render(ProfileCard as never);
    expect(view.q('.card')).toBeNull();
    openProfileCard('u1', trigger());
    await view.settle();
    const card = document.body.querySelector('.card')!;
    expect(card.textContent).toContain('Ada Lovelace');
    expect(card.querySelector('a[href="mailto:ada@example.com"]')).not.toBeNull();
    expect(card.textContent).toMatch(/1 open issue/i); // the done one doesn't count
    view.destroy();
  });

  it("lists the person's own teams with where they sit, and marks the ones they lead", async () => {
    const team = (id: string, name: string, memberIds: string[], parentId?: string, leadId?: string) => ({ id, workspaceId: 'w', name, memberIds, parentId, leadId, createdAt: '' });
    ws.users.set([person]);
    ws.teams.set([team('t1', 'Engineering', []), team('t2', 'Platform', ['u1'], 't1', 'u1'), team('t3', 'Design', ['u1']), team('t4', 'Sales', ['u9'])]);
    const view = render(ProfileCard as never);
    openProfileCard('u1', trigger());
    await view.settle();
    // Sorted by path; Engineering isn't listed on its own just because Ada is in a team under it.
    expect([...document.body.querySelectorAll('.card .team')].map((e) => e.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['Design', 'Engineering / PlatformLead']);

    ws.teams.set([team('t4', 'Sales', ['u9'])]);
    await view.settle();
    expect(document.body.querySelector('.card .teams-fact dd')!.textContent!.trim()).toBe('None');

    ws.teams.set([]);
    await view.settle();
    expect(document.body.querySelector('.card .teams-fact')).toBeNull();
    view.destroy();
  });

  it('shows no teams line for an agent', async () => {
    ws.users.set([bot]);
    ws.teams.set([{ id: 't1', workspaceId: 'w', name: 'Engineering', memberIds: [], createdAt: '' }]);
    const view = render(ProfileCard as never);
    openProfileCard('a1', trigger());
    await view.settle();
    expect(document.body.querySelector('.card .teams-fact')).toBeNull();
    view.destroy();
  });

  it('shows an agent with its model and no email', async () => {
    ws.users.set([bot]);
    ws.agents.set([{ userId: 'a1', model: 'llama3.1', enabled: false, description: 'Sorts tickets' } as never]);
    const view = render(ProfileCard as never);
    openProfileCard('a1', trigger());
    await view.settle();
    const card = document.body.querySelector('.card')!;
    expect(card.textContent).toContain('llama3.1');
    expect(card.textContent).toContain('Sorts tickets');
    expect(card.querySelector('a[href^="mailto:"]')).toBeNull();
    view.destroy();
  });

  it('opens from a click on anything marked as a trigger, and the same trigger again closes it', async () => {
    ws.users.set([person]);
    const view = render(ProfileCard as never);
    const el = trigger();
    el.click();
    await view.settle();
    expect(document.body.querySelector('.card')).not.toBeNull();
    el.click();
    await view.settle();
    expect(document.body.querySelector('.card')).toBeNull();
    view.destroy();
  });

  it('closes on Escape, returning focus to what opened it, and on a click outside', async () => {
    ws.users.set([person]);
    const view = render(ProfileCard as never);
    const el = trigger();
    el.tabIndex = 0;
    openProfileCard('u1', el);
    await view.settle();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await view.settle();
    expect(document.body.querySelector('.card')).toBeNull();
    expect(document.activeElement).toBe(el);

    openProfileCard('u1', el);
    await view.settle();
    document.body.click();
    await view.settle();
    expect(document.body.querySelector('.card')).toBeNull();
    view.destroy();
  });

  it('opens from the keyboard on a focused non-button trigger', async () => {
    ws.users.set([person]);
    const view = render(ProfileCard as never);
    const el = trigger();
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await view.settle();
    expect(document.body.querySelector('.card')).not.toBeNull();
    view.destroy();
  });

  it('closes when the person is no longer there', async () => {
    ws.users.set([person]);
    const view = render(ProfileCard as never);
    openProfileCard('u1', trigger());
    await view.settle();
    ws.users.set([]);
    await view.settle();
    expect(document.body.querySelector('.card')).toBeNull();
    view.destroy();
  });

  it('closes when the page scrolls, but not when the card itself scrolls', async () => {
    ws.users.set([person]);
    const view = render(ProfileCard as never);
    openProfileCard('u1', trigger());
    await view.settle();
    document.body.querySelector('.card')!.dispatchEvent(new Event('scroll'));
    await view.settle();
    expect(document.body.querySelector('.card')).not.toBeNull();
    document.dispatchEvent(new Event('scroll'));
    await view.settle();
    expect(document.body.querySelector('.card')).toBeNull();
    view.destroy();
  });
});

describe('AutomationsSettings', () => {
  const rule = (over: object = {}) => ({
    id: 'r1', name: 'Auto-triage', projectId: null, enabled: true, eventFilter: ['issue.created'],
    conditions: [{ field: 'priority', op: '=', value: 'highest' }], actions: [{ type: 'transitionStatus', toStatusId: 'st_done' }], ...over,
  }) as never;

  it('offers a first rule when there are none', () => {
    const view = render(AutomationsSettings as never);
    expect(view.q('.empty h3')?.textContent).toMatch(/No automation rules/);
    view.destroy();
  });

  it('reads each rule as when / if / then in plain words', () => {
    ws.automationRules.set([rule()]);
    const view = render(AutomationsSettings as never);
    const text = view.q('.flow')!.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('an issue is created');
    expect(text).toMatch(/priority is (highest|Highest)/);
    expect(text).toContain('Done');
    view.destroy();
  });

  it('describes a rule for any event, with no conditions, and joins several triggers', () => {
    ws.automationRules.set([rule({ id: 'r2', eventFilter: '*', conditions: [] }), rule({ id: 'r3', eventFilter: ['issue.created', 'comment.created'], conditions: [] })]);
    const view = render(AutomationsSettings as never);
    const flows = view.qa('.flow');
    expect(flows[0].textContent).toContain('anything happens to an issue');
    expect(flows[0].textContent).not.toMatch(/\bIf\b/);
    expect(flows[1].textContent).toMatch(/an issue is created\s*or\s*a comment is added/);
    view.destroy();
  });

  it('dims and switches off a disabled rule, and saves the change', async () => {
    ws.automationRules.set([rule()]);
    const view = render(AutomationsSettings as never);
    vi.mocked(api.updateAutomationRule).mockResolvedValueOnce(rule({ enabled: false }));
    const toggle = view.q<HTMLInputElement>('.switch input')!;
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(api.updateAutomationRule).toHaveBeenCalledWith('r1', { enabled: false }));
    await view.settle();
    expect(view.q('.rule')!.classList.contains('off')).toBe(true);
    view.destroy();
  });

  it('shows a toast when a toggle or delete fails, and removes a rule that was deleted', async () => {
    ws.automationRules.set([rule()]);
    const view = render(AutomationsSettings as never);
    vi.mocked(api.updateAutomationRule).mockRejectedValueOnce(new Error('Forbidden'));
    const toggle = view.q<HTMLInputElement>('.switch input')!;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(get(toasts).map((t) => t.message)).toContain('Forbidden'));

    vi.mocked(api.deleteAutomationRule).mockResolvedValueOnce({ ok: true });
    view.q<HTMLButtonElement>('.rule .icon-btn')!.click();
    await vi.waitFor(() => expect(get(ws.automationRules)).toEqual([]));
    view.destroy();
  });

  it('builds a rule: a template fills it in, the form validates, and saving creates it', async () => {
    const view = render(AutomationsSettings as never);
    view.q<HTMLButtonElement>('.bar button, .empty button')!.click();
    await view.settle();
    expect(view.q('.builder')).not.toBeNull();
    const save = () => view.qa<HTMLButtonElement>('.builder-actions button').find((b) => b.type === 'submit')!;
    expect(save().disabled).toBe(true); // nothing filled in yet

    view.qa<HTMLButtonElement>('.template')[0].click(); // "Welcome new issues"
    await view.settle();
    expect(view.q<HTMLInputElement>('.builder input[type="text"]')!.value).toBe('Welcome new issues');
    expect(save().disabled).toBe(false);

    vi.mocked(api.createAutomationRule).mockImplementationOnce(async (r) => ({ ...r, id: 'new' }) as never);
    view.q<HTMLFormElement>('form.builder')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(api.createAutomationRule).toHaveBeenCalled());
    const sent = vi.mocked(api.createAutomationRule).mock.calls[0][0];
    expect(sent).toMatchObject({ name: 'Welcome new issues', enabled: true, eventFilter: ['issue.created'], conditions: [] });
    expect(sent.actions).toEqual([{ type: 'addComment', body: expect.stringMatching(/Thanks for reporting/) }]);
    await vi.waitFor(() => expect(get(ws.automationRules).map((r) => r.id)).toEqual(['new']));
    view.destroy();
  });

  it('keeps Save disabled until every condition and action is complete', async () => {
    const view = render(AutomationsSettings as never);
    view.q<HTMLButtonElement>('.empty button')!.click();
    await view.settle();
    view.qa<HTMLButtonElement>('.template')[2].click(); // "Escalate urgent issues": the assignee is still to choose
    await view.settle();
    const save = view.qa<HTMLButtonElement>('.builder-actions button').find((b) => b.type === 'submit')!;
    expect(save.disabled).toBe(true);

    ws.users.set([{ id: 'u1', kind: 'human', displayName: 'Sam', email: 's@x', createdAt: '' } as never]);
    await view.settle();
    const assignee = view.qa<HTMLSelectElement>('.builder .line select').find((s) => [...s.options].some((o) => o.value === 'u1'))!;
    assignee.value = 'u1';
    assignee.dispatchEvent(new Event('change', { bubbles: true }));
    await view.settle();
    expect(save.disabled).toBe(false);
    view.destroy();
  });

  it('adds and removes condition and action rows, and cancels without saving', async () => {
    const view = render(AutomationsSettings as never);
    view.q<HTMLButtonElement>('.empty button')!.click();
    await view.settle();
    const add = (label: RegExp) => view.qa<HTMLButtonElement>('.add-line').find((b) => label.test(b.textContent ?? ''))!;
    add(/condition/i).click();
    await view.settle();
    expect(view.qa('.builder .line')).toHaveLength(2); // one condition, one action
    add(/action/i).click();
    await view.settle();
    expect(view.qa('.builder .line')).toHaveLength(3);
    view.qa<HTMLButtonElement>('.builder .line .icon-btn')[0].click(); // remove the condition
    await view.settle();
    expect(view.qa('.builder .line')).toHaveLength(2);

    view.qa<HTMLButtonElement>('.builder-actions button').find((b) => b.type !== 'submit')!.click();
    await view.settle();
    expect(view.q('.builder')).toBeNull();
    expect(api.createAutomationRule).not.toHaveBeenCalled();
    view.destroy();
  });
});
