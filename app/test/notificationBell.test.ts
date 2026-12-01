import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationWithContext } from '../src/lib/api';

vi.mock('../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/api')>()),
  fetchNotifications: vi.fn(),
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
}));
// Switching project normally reloads the workspace from the API; here it just records which project was asked for.
vi.mock('../src/lib/stores/workspace', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/stores/workspace')>();
  return { ...actual, switchProject: vi.fn(async (id: string) => actual.currentProjectId.set(id)) };
});

import * as api from '../src/lib/api';
import NotificationBell from '../src/lib/components/NotificationBell.svelte';
import * as notif from '../src/lib/stores/notifications';
import * as ws from '../src/lib/stores/workspace';
import { render } from './componentHelpers';

const DAY = 24 * 60 * 60 * 1000;
/** `daysAgo` days before now, at midday so it falls on that calendar day in any timezone. */
const at = (daysAgo: number) => {
  const d = new Date(Date.now() - daysAgo * DAY);
  d.setHours(12, 0, 0, 0);
  return d.toISOString();
};
let n = 0;
const row = (over: Partial<NotificationWithContext> = {}): NotificationWithContext => ({
  id: `n${++n}`, workspaceId: 'w', recipientUserId: 'me', eventId: 'e', issueId: 'i1', kind: 'commented', read: false, createdAt: at(0),
  issueKey: 'PRJ-1', issueTitle: 'Fix login', projectId: 'p1', actorName: 'Ada', actorId: 'u1', actorKind: 'user',
  ...over,
}) as NotificationWithContext;

function setList(list: NotificationWithContext[], unread = list.filter((x) => !x.read).length) {
  notif.notifications.set(list);
  notif.unreadCount.set(unread);
  notif.notificationsLoaded.set(true);
  notif.hasMoreNotifications.set(false);
}

async function openPanel(list: NotificationWithContext[] = []) {
  setList(list);
  const view = render(NotificationBell as never);
  view.q<HTMLButtonElement>('.bell-btn')!.click();
  await view.settle();
  return view;
}
const rows = (view: ReturnType<typeof render>) => view.qa('.notif-row');
const key = (el: Element | Window, k: string) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};

beforeEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
  notif.resetNotifications();
  ws.users.set([{ id: 'u1', kind: 'human', displayName: 'Ada Lovelace' } as never]);
  ws.currentProjectId.set('p1');
  ws.currentView.set('settings');
  ws.selectedIssueId.set(null);
  vi.mocked(api.markNotificationRead).mockResolvedValue({} as never);
  vi.mocked(api.markAllNotificationsRead).mockResolvedValue({ ok: true });
});

describe('the bell button', () => {
  it('shows no badge when everything is read, and the plain label', () => {
    setList([row({ read: true })]);
    const view = render(NotificationBell as never);
    expect(view.q('.badge')).toBeNull();
    expect(view.q('.bell-btn')!.getAttribute('aria-label')).toBe('Notifications');
    view.destroy();
  });

  it('shows the unread count, in its accessible name too, capped at 99+', async () => {
    setList([row(), row()], 2);
    const view = render(NotificationBell as never);
    expect(view.q('.badge')!.textContent).toBe('2');
    expect(view.q('.bell-btn')!.getAttribute('aria-label')).toBe('Notifications (2 unread)');
    notif.unreadCount.set(250);
    await view.settle();
    expect(view.q('.badge')!.textContent).toBe('99+');
    view.destroy();
  });

  it('starts closed and opens a menu panel, moving focus into it', async () => {
    setList([row()]);
    const view = render(NotificationBell as never);
    expect(view.q('.panel')).toBeNull();
    view.q<HTMLButtonElement>('.bell-btn')!.click();
    await view.settle();
    const panel = view.q('.panel')!;
    expect(panel.getAttribute('role')).toBe('menu');
    expect(document.activeElement).toBe(panel);
    view.destroy();
  });

  it('closes when the bell is pressed again, and on a click elsewhere but not inside', async () => {
    const view = await openPanel([row()]);
    view.q('.panel-title')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await view.settle();
    expect(view.q('.panel')).not.toBeNull();
    document.body.click();
    await view.settle();
    expect(view.q('.panel')).toBeNull();

    view.q<HTMLButtonElement>('.bell-btn')!.click();
    await view.settle();
    view.q<HTMLButtonElement>('.bell-btn')!.click();
    await view.settle();
    expect(view.q('.panel')).toBeNull();
    view.destroy();
  });
});

describe('what the panel shows', () => {
  it('says it is loading until the first page arrives, and then that there is nothing', async () => {
    const view = render(NotificationBell as never);
    view.q<HTMLButtonElement>('.bell-btn')!.click();
    await view.settle();
    expect(view.q('.panel-empty')!.textContent).toContain('Loading');
    notif.notificationsLoaded.set(true);
    await view.settle();
    expect(view.q('.panel-empty')!.textContent).toContain('No notifications yet');
    view.destroy();
  });

  it('groups by calendar day: today, yesterday, earlier this week, earlier', async () => {
    const view = await openPanel([row({ createdAt: at(0) }), row({ createdAt: at(1) }), row({ createdAt: at(3) }), row({ createdAt: at(20) })]);
    expect(view.qa('.section-label').map((l) => l.textContent)).toEqual(['Today', 'Yesterday', 'Earlier this week', 'Earlier']);
    expect(rows(view)).toHaveLength(4);
    view.destroy();
  });

  it('keeps rows in one group together, and does not repeat a heading', async () => {
    const view = await openPanel([row({ createdAt: at(0) }), row({ createdAt: at(0) }), row({ createdAt: at(2) })]);
    expect(view.qa('.section-label').map((l) => l.textContent)).toEqual(['Today', 'Earlier this week']);
    view.destroy();
  });

  it('describes each kind of notification', async () => {
    const kinds: [NotificationWithContext['kind'], string][] = [
      ['assigned', 'assigned you'], ['statusChanged', 'changed the status'], ['resolved', 'resolved this'], ['commented', 'commented'], ['mentioned', 'mentioned you'],
    ];
    const view = await openPanel(kinds.map(([kind]) => row({ kind })));
    expect(view.qa('.notif-action').map((a) => a.textContent)).toEqual(kinds.map(([, text]) => text));
    view.destroy();
  });

  it('names who did it, falling back for automations and for someone unknown', async () => {
    const view = await openPanel([row({ actorName: 'Ada' }), row({ actorName: undefined, actorKind: 'automation', actorId: undefined }), row({ actorName: undefined, actorKind: 'system', actorId: undefined })]);
    expect(view.qa('.notif-actor').map((a) => a.textContent)).toEqual(['Ada', 'Automation', 'Someone']);
    view.destroy();
  });

  it('shows the person\'s avatar when known, and an icon when nobody is behind it', async () => {
    const view = await openPanel([row({ actorId: 'u1' }), row({ actorId: undefined, actorKind: 'automation' }), row({ actorId: 'gone' })]);
    const avatars = view.qa('.notif-avatar');
    expect(avatars[0].querySelector('.avatar')).not.toBeNull();
    expect(avatars[1].querySelector('.actor-fallback')).not.toBeNull();
    expect(avatars[2].querySelector('.actor-fallback')).not.toBeNull(); // user no longer in the workspace
    view.destroy();
  });

  it('shows the issue key and title, or says the issue was deleted', async () => {
    const view = await openPanel([row(), row({ issueKey: undefined, issueTitle: undefined, projectId: undefined })]);
    const issues = view.qa('.notif-issue');
    expect(issues[0].textContent).toContain('PRJ-1');
    expect(issues[0].textContent).toContain('Fix login');
    expect(issues[1].textContent).toContain('a deleted issue');
    view.destroy();
  });

  it('shows where a status moved from and to, only the destination when there is no origin, and no chips otherwise', async () => {
    const view = await openPanel([
      row({ kind: 'statusChanged', fromStatusName: 'To Do', statusName: 'Done' }),
      row({ kind: 'resolved', statusName: 'Done' }),
      row(),
    ]);
    const lines = view.qa('.status-line');
    expect(lines).toHaveLength(2);
    expect(lines[0].textContent).toContain('To Do');
    expect(lines[0].textContent).toContain('Done');
    expect(lines[1].textContent?.trim()).toBe('Done');
    view.destroy();
  });

  it('quotes a comment preview, and omits the quote when there is none', async () => {
    const view = await openPanel([row({ commentPreview: 'Looks good to me' }), row()]);
    expect(view.qa('.notif-quote').map((q) => q.textContent)).toEqual(['Looks good to me']);
    view.destroy();
  });

  it('marks unread rows with a dot and a class, and read rows with neither', async () => {
    const view = await openPanel([row({ read: false }), row({ read: true })]);
    const items = rows(view);
    expect(items[0].classList.contains('unread')).toBe(true);
    expect(items[0].querySelector('.unread-dot')).not.toBeNull();
    expect(items[1].classList.contains('unread')).toBe(false);
    expect(items[1].querySelector('.unread-dot')).toBeNull();
    view.destroy();
  });

  it('puts a timestamp on each row', async () => {
    const created = at(0);
    const view = await openPanel([row({ createdAt: created })]);
    const time = view.q('time')!;
    expect(time.getAttribute('datetime')).toBe(created);
    expect(time.textContent?.trim().length).toBeGreaterThan(0);
    view.destroy();
  });
});

describe('the header and loading more', () => {
  it('offers "Mark all as read" only while something is unread, and marks everything read', async () => {
    const view = await openPanel([row(), row({ read: true })]);
    expect(view.q('.count-pill')!.textContent).toBe('1 unread');
    view.q<HTMLButtonElement>('.mark-all-btn')!.click();
    await view.settle();
    expect(api.markAllNotificationsRead).toHaveBeenCalled();
    expect(get(notif.unreadCount)).toBe(0);
    expect(view.q('.mark-all-btn')).toBeNull();
    expect(view.q('.count-pill')).toBeNull();
    view.destroy();
  });

  it('shows "Load more" only when there is another page, and fetches the next one', async () => {
    const view = await openPanel([row(), row()]);
    expect(view.q('.load-more-btn')).toBeNull();
    notif.hasMoreNotifications.set(true);
    await view.settle();
    vi.mocked(api.fetchNotifications).mockResolvedValueOnce({ notifications: [row({ createdAt: at(20) })], hasMore: false });
    view.q<HTMLButtonElement>('.load-more-btn')!.click();
    await vi.waitFor(() => expect(rows(view)).toHaveLength(3));
    expect(api.fetchNotifications).toHaveBeenCalledWith(20, 2);
    expect(view.q('.load-more-btn')).toBeNull();
    view.destroy();
  });
});

describe('opening a notification', () => {
  it('closes the panel, marks it read, and opens that issue on the board', async () => {
    const target = row({ issueId: 'i7', projectId: 'p1' });
    const view = await openPanel([target]);
    rows(view)[0].click();
    await vi.waitFor(() => expect(get(ws.selectedIssueId)).toBe('i7'));
    expect(get(ws.currentView)).toBe('board');
    expect(api.markNotificationRead).toHaveBeenCalledWith(target.id);
    expect(get(notif.unreadCount)).toBe(0);
    await view.settle();
    expect(view.q('.panel')).toBeNull();
    expect(ws.switchProject).not.toHaveBeenCalled(); // already in that project
    view.destroy();
  });

  it('switches to the notification\'s project first when it belongs to another one', async () => {
    const view = await openPanel([row({ issueId: 'i9', projectId: 'p2' })]);
    rows(view)[0].click();
    await vi.waitFor(() => expect(get(ws.selectedIssueId)).toBe('i9'));
    expect(ws.switchProject).toHaveBeenCalledWith('p2');
    view.destroy();
  });

  it('marks a notification about a deleted issue read, but has nowhere to go', async () => {
    const view = await openPanel([row({ issueKey: undefined, projectId: undefined })]);
    rows(view)[0].click();
    await vi.waitFor(() => expect(api.markNotificationRead).toHaveBeenCalled());
    expect(get(ws.selectedIssueId)).toBeNull();
    expect(get(ws.currentView)).toBe('settings');
    view.destroy();
  });
});

describe('keyboard', () => {
  it('moves through the rows with the arrow keys, stopping at each end', async () => {
    const view = await openPanel([row(), row(), row()]);
    const panel = view.q('.panel')!;
    const focused = () => document.activeElement?.id;
    key(panel, 'ArrowDown');
    await view.settle();
    expect(focused()).toBe('notif-row-0');
    key(document.activeElement!, 'ArrowDown');
    key(document.activeElement!, 'ArrowDown');
    key(document.activeElement!, 'ArrowDown');
    await view.settle();
    expect(focused()).toBe('notif-row-2');
    key(document.activeElement!, 'ArrowUp');
    await view.settle();
    expect(focused()).toBe('notif-row-1');
    key(document.activeElement!, 'ArrowUp');
    key(document.activeElement!, 'ArrowUp');
    await view.settle();
    expect(focused()).toBe('notif-row-0');
    view.destroy();
  });

  it('keeps the arrow keys to itself so the board underneath does not also move', async () => {
    const view = await openPanel([row(), row()]);
    const reachedWindow = vi.fn();
    window.addEventListener('keydown', reachedWindow);
    const event = key(view.q('.panel')!, 'ArrowDown');
    expect(event.defaultPrevented).toBe(true);
    expect(reachedWindow).not.toHaveBeenCalled();
    window.removeEventListener('keydown', reachedWindow);
    view.destroy();
  });

  it('does nothing on arrows or Enter when there is nothing to move through', async () => {
    const view = await openPanel([]);
    const panel = view.q('.panel')!;
    expect(() => {
      key(panel, 'ArrowDown');
      key(panel, 'ArrowUp');
      key(panel, 'Enter');
    }).not.toThrow();
    expect(api.markNotificationRead).not.toHaveBeenCalled();
    view.destroy();
  });

  it('opens the focused row with Enter, but not before a row has focus', async () => {
    const target = row({ issueId: 'i3' });
    const view = await openPanel([target]);
    const panel = view.q('.panel')!;
    key(panel, 'Enter');
    expect(api.markNotificationRead).not.toHaveBeenCalled();

    key(panel, 'ArrowDown');
    await view.settle();
    key(document.activeElement!, 'Enter');
    await vi.waitFor(() => expect(get(ws.selectedIssueId)).toBe('i3'));
    view.destroy();
  });

  it('closes on Escape and hands focus back to the bell', async () => {
    const view = await openPanel([row()]);
    const event = key(view.q('.panel')!, 'Escape');
    await view.settle();
    expect(event.defaultPrevented).toBe(true);
    expect(view.q('.panel')).toBeNull();
    expect(document.activeElement).toBe(view.q('.bell-btn'));
    view.destroy();
  });

  it('starts from the top each time it is reopened', async () => {
    const view = await openPanel([row(), row()]);
    key(view.q('.panel')!, 'ArrowDown');
    await view.settle();
    key(document.activeElement!, 'ArrowDown');
    await view.settle();
    expect(document.activeElement?.id).toBe('notif-row-1');

    view.q<HTMLButtonElement>('.bell-btn')!.click(); // close
    await view.settle();
    view.q<HTMLButtonElement>('.bell-btn')!.click(); // reopen
    await view.settle();
    key(view.q('.panel')!, 'ArrowDown');
    await view.settle();
    expect(document.activeElement?.id).toBe('notif-row-0');
    view.destroy();
  });
});

describe('team notifications', () => {
  const teamRow = (kind: string, over: Record<string, unknown> = {}) =>
    row({
      kind, eventId: undefined, issueId: undefined, issueKey: undefined, issueTitle: undefined, projectId: undefined,
      team: { id: 't2', name: 'Platform', actorId: 'u1', userId: 'u2' }, teamName: 'Platform', subjectName: 'Grace', ...over,
    } as never);
  const text = (el: Element) => el.querySelector('.notif-line')!.textContent!.replace(/\s+/g, ' ').trim();

  it('says what happened and to which team, never calling it a deleted issue', async () => {
    const view = await openPanel([teamRow('teamAdded'), teamRow('teamRemoved'), teamRow('teamMemberJoined'), teamRow('teamLeadChanged')]);
    expect(rows(view).map(text)).toEqual([
      'Ada added you to a team', 'Ada removed you from a team', 'Ada added Grace to your team', 'Ada made Grace lead of your team',
    ]);
    expect(rows(view).map((r) => r.querySelector('.notif-issue')!.textContent!.trim())).toEqual(['Platform', 'Platform', 'Platform', 'Platform']);
    view.destroy();
  });

  it('words loans, with the date one lasts to', async () => {
    const until = new Date(2099, 4, 4, 23, 59).toISOString();
    const view = await openPanel([
      teamRow('teamLoaned', { team: { id: 't2', name: 'Platform', actorId: 'u1', until } }),
      teamRow('teamMemberLoaned'),
      teamRow('teamLoanEnded'),
    ]);
    expect(rows(view).map(text)).toEqual(['Ada lent you to a team until May 4, 2099', 'Ada lent Grace to your team', 'Ada ended your loan to a team']);
    view.destroy();
  });

  it('words it to you when you are the new lead', async () => {
    const view = await openPanel([teamRow('teamLeadChanged', { recipientUserId: 'me', team: { id: 't2', name: 'Platform', actorId: 'u1', userId: 'me' } })]);
    expect(text(rows(view)[0])).toBe('Ada made you a team lead');
    view.destroy();
  });

  it('opens the team in Settings when clicked, fetching the teams again', async () => {
    const list = vi.spyOn(api, 'listTeams').mockResolvedValue([]);
    ws.selectedIssueId.set('i9');
    ws.currentView.set('board');
    ws.settingsJumpTab.set(null);
    const view = await openPanel([teamRow('teamAdded')]);
    (rows(view)[0] as HTMLElement).click();
    await vi.waitFor(() => expect(get(ws.currentView)).toBe('settings'));
    expect(get(ws.settingsJumpTab)).toBe('Teams');
    expect(get(ws.teamToOpen)).toBe('t2');
    expect(get(ws.selectedIssueId)).toBeNull();
    expect(ws.switchProject).not.toHaveBeenCalled();
    expect(list).toHaveBeenCalled();
    view.destroy();
  });
});
