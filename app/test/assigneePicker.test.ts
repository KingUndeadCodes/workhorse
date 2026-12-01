import { beforeEach, describe, expect, it, vi } from 'vitest';
import AssigneePicker from '../src/lib/components/AssigneePicker.svelte';
import { currentUser } from '../src/lib/stores/auth';
import * as ws from '../src/lib/stores/workspace';
import { render } from './componentHelpers';

const person = (id: string, name: string, email = `${id}@x.com`, kind = 'human') => ({ id, kind, displayName: name, email, createdAt: '' }) as never;
const issueFor = (id: string, ...assigneeIds: string[]) => ({ id, assigneeIds }) as never;

beforeEach(() => {
  document.body.innerHTML = '';
  currentUser.set(person('u1', 'Ada Lovelace'));
  ws.users.set([person('u1', 'Ada Lovelace'), person('u2', 'Grace Hopper'), person('u3', 'Alan Turing'), person('ag1', 'Triage Bot', 'bot@x.com', 'agent')]);
  ws.issuesStore.set([]);
  ws.teams.set([]);
});

async function mount(value: string[] = [], props: Record<string, unknown> = {}) {
  const onChange = vi.fn();
  const view = render(AssigneePicker as never, { value, onChange, ...props });
  await view.settle();
  const open = async () => {
    view.q<HTMLButtonElement>('.assignee-add')!.click();
    await view.settle();
  };
  const rows = () => view.qa('.picker-row').map((r) => r.textContent?.replace(/\s+/g, ' ').trim());
  const search = () => view.q<HTMLInputElement>('.picker-search')!;
  const type = async (text: string) => {
    search().value = text;
    search().dispatchEvent(new Event('input', { bubbles: true }));
    await view.settle();
  };
  const key = async (k: string) => {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    search().dispatchEvent(e);
    await view.settle();
    return e;
  };
  return { view, onChange, open, rows, search, type, key };
}

describe('the assignee picker', () => {
  it('still builds on a pick being saved after it is closed and made again', async () => {
    const answers: (() => void)[] = [];
    const sent: string[][] = [];
    const onChange = (ids: string[]) => (sent.push(ids), new Promise<void>((resolve) => answers.push(resolve)));
    const click = async (m: Awaited<ReturnType<typeof mount>>, name: string) => {
      m.view.qa<HTMLElement>('.picker-row').find((r) => r.textContent!.trim() === name)!.click();
      await m.view.settle();
    };
    const first = await mount([], { onChange, saveKey: 'issue-assignees:rebuilt' });
    await first.open();
    await click(first, 'Grace Hopper');
    first.view.destroy();
    const second = await mount([], { onChange, saveKey: 'issue-assignees:rebuilt' });
    expect(second.view.qa('.assignee-chip')).toHaveLength(1);
    await second.open();
    await click(second, 'Alan Turing');
    expect(sent).toEqual([['u2']]);
    answers[0]();
    await vi.waitFor(() => expect(sent).toEqual([['u2'], ['u2', 'u3']]));
    answers[1]();
    await vi.waitFor(() => expect(second.view.qa('.assignee-chip')).toHaveLength(0));
    second.view.destroy();
  });

  it('keeps a first pick when a second is made before it is saved, sending one save at a time', async () => {
    const answers: (() => void)[] = [];
    const sent: string[][] = [];
    const onChange = (ids: string[]) => (sent.push(ids), new Promise<void>((resolve) => answers.push(resolve)));
    const { view, open } = await mount([], { onChange });
    await open();
    const click = async (name: string) => {
      view.qa<HTMLElement>('.picker-row').find((r) => r.textContent!.trim() === name)!.click();
      await view.settle();
    };
    await click('Grace Hopper');
    await click('Alan Turing');
    expect(sent).toEqual([['u2']]); // the second waits for the first
    expect(view.qa('.assignee-chip')).toHaveLength(2); // both show at once
    answers[0]();
    await vi.waitFor(() => expect(sent).toEqual([['u2'], ['u2', 'u3']]));
    answers[1]();
    await vi.waitFor(() => expect(view.qa('.assignee-chip')).toHaveLength(0)); // back to `value`, which this test never moves
    view.destroy();
  });

  it('opens a search box with everyone who can be assigned, never an agent, and focuses it', async () => {
    const { view, open, rows, search } = await mount();
    expect(view.q('.picker')).toBeNull();
    await open();
    expect(rows()).toEqual(['Assign to me', 'Ada Lovelace', 'Alan Turing', 'Grace Hopper']);
    expect(document.activeElement).toBe(search());
    view.destroy();
  });

  it('filters by name as you type, and by the start of an email address', async () => {
    const { view, open, rows, type } = await mount();
    await open();
    await type('l');
    expect(rows()).toEqual(['Ada Lovelace', 'Alan Turing']); // an "l" is in both names; "Assign to me" gives way to a search
    await type('grace');
    expect(rows()).toEqual(['Grace Hopper']);
    await type('u3@');
    expect(rows()).toEqual(['Alan Turing']);
    await type('zzz');
    expect(rows()).toEqual([]);
    expect(view.q('.picker-empty')!.textContent).toBe('No one matches');
    view.destroy();
  });

  it('moves with the arrow keys, picks with Enter and unpicks the same way, without submitting a form', async () => {
    const { view, onChange, open, key } = await mount();
    await open();
    await key('ArrowDown'); // from "Assign to me" down to Ada
    await key('ArrowDown'); // Alan
    const enter = await key('Enter');
    expect(enter.defaultPrevented).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(['u3']);
    await key('ArrowUp'); // wraps and moves
    await key('ArrowUp');
    await key('ArrowUp'); // up from "Assign to me" wraps to Grace
    await key('Enter');
    expect(onChange).toHaveBeenLastCalledWith(['u2']);
    view.destroy();
  });

  it('assigns the signed-in person with one pick of "Assign to me", then drops that row', async () => {
    const { view, onChange, open } = await mount();
    await open();
    view.qa('.picker-row')[0].click();
    expect(onChange).toHaveBeenCalledWith(['u1']);
    view.destroy();
    const again = await mount(['u1']);
    await again.open();
    expect(again.rows()).toEqual(['Ada Lovelace', 'Alan Turing', 'Grace Hopper']); // already assigned: no shortcut
    again.view.destroy();
  });

  it('marks who is picked, and unpicks them with a click', async () => {
    const { view, onChange, open } = await mount(['u2']);
    await open();
    const grace = view.qa('.picker-row').find((r) => r.textContent?.includes('Grace'))!;
    expect(grace.getAttribute('aria-selected')).toBe('true');
    expect(view.qa('.picker-row').filter((r) => r.getAttribute('aria-selected') === 'true').length).toBe(1);
    grace.click();
    expect(onChange).toHaveBeenCalledWith([]);
    view.destroy();
  });

  it('puts the people with the most issues in this project first', async () => {
    ws.issuesStore.set([issueFor('a', 'u2'), issueFor('b', 'u2', 'u3'), issueFor('c', 'u3'), issueFor('d', 'u2')]);
    const { view, open, rows } = await mount();
    await open();
    expect(rows()).toEqual(['Assign to me', 'Grace Hopper', 'Alan Turing', 'Ada Lovelace']); // Grace 3, Alan 2, Ada 0
    view.destroy();
  });

  it('tells two people with the same name apart by their email, and only then', async () => {
    ws.users.set([person('u1', 'Ada Lovelace', 'ada@x.com'), person('u4', 'Ada Lovelace', 'ada.l@y.org'), person('u2', 'Grace Hopper', 'grace@x.com')]);
    const { view, open, rows } = await mount();
    await open();
    expect(rows()).toEqual(['Assign to me', 'Ada Lovelace ada@x.com', 'Ada Lovelace ada.l@y.org', 'Grace Hopper']);
    view.destroy();
  });

  it('closes with Escape without anything else seeing it, and starts clean next time', async () => {
    const { view, open, type, rows } = await mount();
    await open();
    await type('gra');
    const seen = vi.fn();
    window.addEventListener('keydown', seen);
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(esc);
    await view.settle();
    window.removeEventListener('keydown', seen);
    await vi.waitFor(() => expect(view.q('.picker')).toBeNull());
    expect(seen).not.toHaveBeenCalled();
    await open();
    expect(view.q<HTMLInputElement>('.picker-search')!.value).toBe('');
    expect(rows().length).toBe(4);
    view.destroy();
  });

  it('removes a chosen person from their chip', async () => {
    const { view, onChange } = await mount(['u2', 'u3']);
    expect(view.qa('.assignee-chip').map((c) => c.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['Grace Hopper', 'Alan Turing']);
    view.qa<HTMLButtonElement>('.chip-remove')[0].click();
    expect(onChange).toHaveBeenCalledWith(['u3']);
    view.destroy();
  });
});

describe('assigning a whole team', () => {
  const team = (id: string, name: string, memberIds: string[], parentId?: string) => ({ id, workspaceId: 'w', name, memberIds, parentId, createdAt: '' });
  beforeEach(() => ws.teams.set([team('t1', 'Engineering', ['u2']), team('t2', 'Platform', ['u3', 'ag1'], 't1'), team('t3', 'Empty', [])]));

  it('is offered only where asked for, and only for teams with people in them', async () => {
    const plain = await mount();
    await plain.open();
    expect(plain.view.qa('.picker-row.team')).toHaveLength(0);
    plain.view.destroy();

    const { view, open, rows } = await mount([], { includeTeams: true });
    await open();
    // Sub-team members count towards the parent; the agent in Platform does not count anywhere.
    expect(rows().slice(0, 3)).toEqual(['Assign to me', 'Engineering 2 people', 'Platform 1 person']);
    view.destroy();
  });

  it('adds everyone in the team and its sub-teams without repeating anyone already chosen', async () => {
    const { view, onChange, open } = await mount(['u1', 'u2'], { includeTeams: true });
    await open();
    view.qa('.picker-row.team')[0].click();
    expect(onChange).toHaveBeenLastCalledWith(['u1', 'u2', 'u3']);
    view.destroy();
  });

  it('takes the team out again once all of it is chosen, leaving everyone else', async () => {
    const { view, onChange, open, type, key } = await mount(['u1', 'u2', 'u3'], { includeTeams: true });
    await open();
    await type('engin');
    expect(view.q('.picker-row.team')!.getAttribute('aria-selected')).toBe('true');
    await key('Enter');
    expect(onChange).toHaveBeenLastCalledWith(['u1']);
    view.destroy();
  });
});
