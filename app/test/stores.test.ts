import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationWithContext } from '../src/lib/api';

vi.mock('../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/api')>()),
  fetchNotifications: vi.fn(),
  fetchUnreadNotificationCount: vi.fn(),
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
  fetchStats: vi.fn(),
}));

import * as api from '../src/lib/api';
import { closeProfileCard, openProfileCard, profileCard } from '../src/lib/stores/profileCard';
import * as notif from '../src/lib/stores/notifications';
import { loadStats, statsWindow, workspaceStats } from '../src/lib/stores/stats';
import { dur, reducedMotion } from '../src/lib/motion';
import { goToNewLabel, goToNewSprint } from '../src/lib/actions/quickCreate';
import { profileTrigger } from '../src/lib/actions/profileTrigger';
import { currentView, selectedIssueId, settingsJumpTab } from '../src/lib/stores/workspace';

const row = (id: string, read = false): NotificationWithContext => ({ id, read, issueId: 'i', kind: 'commented', createdAt: '', workspaceId: 'w', recipientUserId: 'u', eventId: 'e' }) as NotificationWithContext;

describe('profile card store', () => {
  it('opens for a person anchored to an element, and closes', () => {
    const el = document.createElement('button');
    openProfileCard('u1', el);
    expect(get(profileCard)).toEqual({ userId: 'u1', trigger: el });
    closeProfileCard();
    expect(get(profileCard)).toBeNull();
  });
});

describe('profileTrigger action', () => {
  it('labels a plain element and makes it reachable and announced as a button', () => {
    const el = document.createElement('span');
    profileTrigger(el, 'u1');
    expect(el.dataset.profileUser).toBe('u1');
    expect(el.getAttribute('role')).toBe('button');
    expect(el.tabIndex).toBe(0);
  });

  it('leaves native buttons and links alone apart from the label', () => {
    for (const el of [document.createElement('button'), document.createElement('a')]) {
      profileTrigger(el, 'u1');
      expect(el.dataset.profileUser).toBe('u1');
      expect(el.hasAttribute('role')).toBe(false);
    }
  });

  it('follows a change of person', () => {
    const el = document.createElement('span');
    const action = profileTrigger(el, 'u1');
    action.update('u2');
    expect(el.dataset.profileUser).toBe('u2');
  });
});

describe('notifications store', () => {
  beforeEach(() => {
    notif.resetNotifications();
    vi.mocked(api.markNotificationRead).mockReset().mockResolvedValue(undefined as never);
    vi.mocked(api.markAllNotificationsRead).mockReset().mockResolvedValue(undefined as never);
  });

  it('loads the first page with the unread count and flags that it has loaded', async () => {
    vi.mocked(api.fetchNotifications).mockResolvedValueOnce({ notifications: [row('a'), row('b')], hasMore: true });
    vi.mocked(api.fetchUnreadNotificationCount).mockResolvedValueOnce({ count: 2 });
    await notif.initNotifications();
    expect(get(notif.notifications).map((n) => n.id)).toEqual(['a', 'b']);
    expect(get(notif.unreadCount)).toBe(2);
    expect(get(notif.hasMoreNotifications)).toBe(true);
    expect(get(notif.notificationsLoaded)).toBe(true);
    expect(api.fetchNotifications).toHaveBeenCalledWith(20, 0);
  });

  it('appends the next page using the current length as the offset', async () => {
    notif.notifications.set([row('a'), row('b')]);
    vi.mocked(api.fetchNotifications).mockResolvedValueOnce({ notifications: [row('c')], hasMore: false });
    await notif.loadMoreNotifications();
    expect(api.fetchNotifications).toHaveBeenLastCalledWith(20, 2);
    expect(get(notif.notifications).map((n) => n.id)).toEqual(['a', 'b', 'c']);
    expect(get(notif.hasMoreNotifications)).toBe(false);
  });

  it('puts a live notification first and bumps the badge, but ignores one it already has', () => {
    notif.notifications.set([row('a')]);
    notif.unreadCount.set(1);
    notif.receiveLiveNotification(row('b'));
    expect(get(notif.notifications).map((n) => n.id)).toEqual(['b', 'a']);
    expect(get(notif.unreadCount)).toBe(2);
    notif.receiveLiveNotification(row('b'));
    expect(get(notif.notifications)).toHaveLength(2);
    expect(get(notif.unreadCount)).toBe(2);
  });

  it('marks one read straight away', async () => {
    notif.notifications.set([row('a'), row('b')]);
    notif.unreadCount.set(2);
    await notif.markRead('a');
    expect(get(notif.notifications).find((n) => n.id === 'a')?.read).toBe(true);
    expect(get(notif.unreadCount)).toBe(1);
    expect(api.markNotificationRead).toHaveBeenCalledWith('a');
  });

  it('does nothing for an unknown or already-read notification', async () => {
    notif.notifications.set([row('a', true)]);
    notif.unreadCount.set(0);
    await notif.markRead('a');
    await notif.markRead('zzz');
    expect(api.markNotificationRead).not.toHaveBeenCalled();
    expect(get(notif.unreadCount)).toBe(0);
  });

  it('puts it back when marking one read fails', async () => {
    notif.notifications.set([row('a')]);
    notif.unreadCount.set(1);
    vi.mocked(api.markNotificationRead).mockRejectedValueOnce(new Error('offline'));
    await notif.markRead('a');
    expect(get(notif.notifications)[0].read).toBe(false);
    expect(get(notif.unreadCount)).toBe(1);
  });

  it('marks everything read, and restores the list if that fails', async () => {
    notif.notifications.set([row('a'), row('b', true), row('c')]);
    notif.unreadCount.set(2);
    await notif.markAllRead();
    expect(get(notif.notifications).every((n) => n.read)).toBe(true);
    expect(get(notif.unreadCount)).toBe(0);

    notif.notifications.set([row('a'), row('b')]);
    notif.unreadCount.set(2);
    vi.mocked(api.markAllNotificationsRead).mockRejectedValueOnce(new Error('offline'));
    await notif.markAllRead();
    expect(get(notif.notifications).map((n) => n.read)).toEqual([false, false]);
    expect(get(notif.unreadCount)).toBe(2);
  });

  it('skips the request when there is nothing unread', async () => {
    notif.unreadCount.set(0);
    await notif.markAllRead();
    expect(api.markAllNotificationsRead).not.toHaveBeenCalled();
  });

  it('forgets everything on reset', () => {
    notif.notifications.set([row('a')]);
    notif.unreadCount.set(3);
    notif.notificationsLoaded.set(true);
    notif.hasMoreNotifications.set(true);
    notif.resetNotifications();
    expect([get(notif.notifications), get(notif.unreadCount), get(notif.notificationsLoaded), get(notif.hasMoreNotifications)]).toEqual([[], 0, false, false]);
  });
});

describe('stats store', () => {
  it('starts on the 24 hour window with no report, and loads one on request', async () => {
    expect(get(statsWindow)).toBe('24h');
    expect(get(workspaceStats)).toBeNull();
    const report = { computedAt: 'now', windows: {} } as never;
    vi.mocked(api.fetchStats).mockResolvedValueOnce(report);
    await loadStats();
    expect(get(workspaceStats)).toBe(report);
  });
});

describe('quick-create shortcuts', () => {
  it('goes to the backlog for a sprint and drops any open issue', () => {
    selectedIssueId.set('i1');
    goToNewSprint();
    expect(get(currentView)).toBe('backlog');
    expect(get(selectedIssueId)).toBeNull();
  });

  it('jumps to the Labels settings tab for a label', () => {
    goToNewLabel();
    expect(get(currentView)).toBe('settings');
    expect(get(settingsJumpTab)).toBe('Labels');
  });
});

describe('motion helpers', () => {
  it('reports reduced motion from the media query, and zeroes durations when set', () => {
    const matchMedia = vi.fn().mockReturnValue({ matches: false });
    vi.stubGlobal('matchMedia', matchMedia);
    expect(reducedMotion()).toBe(false);
    expect(dur(150)).toBe(150);
    matchMedia.mockReturnValue({ matches: true });
    expect(reducedMotion()).toBe(true);
    expect(dur(150)).toBe(0);
    vi.unstubAllGlobals();
  });

  it('treats a missing matchMedia as full motion', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(dur(200)).toBe(200);
    vi.unstubAllGlobals();
  });
});
