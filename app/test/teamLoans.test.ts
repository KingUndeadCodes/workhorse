import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { teamPeopleIds, type Team } from '$domain';
import TeamsSettings from '../src/lib/components/TeamsSettings.svelte';
import ProfileCard from '../src/lib/components/ProfileCard.svelte';
import * as api from '../src/lib/api';
import { currentUser } from '../src/lib/stores/auth';
import { closeProfileCard, openProfileCard } from '../src/lib/stores/profileCard';
import * as ws from '../src/lib/stores/workspace';
import { endOfDayIso, toDateInput } from '../src/lib/util';
import { render } from './componentHelpers';

const DAY = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString();
const team = (id: string, name: string, memberIds: string[] = [], loans: Team['loans'] = [], parentId?: string): Team => ({ id, workspaceId: 'w', name, memberIds, loans, parentId, createdAt: '' });
const person = (id: string, name: string) => ({ id, kind: 'human', displayName: name, email: `${id}@x.com`, createdAt: '' }) as never;
const text = (e: Element) => e.textContent!.replace(/\s+/g, ' ').trim();

beforeEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  closeProfileCard();
  currentUser.set(person('u1', 'Ada'));
  ws.users.set([person('u1', 'Ada'), person('u2', 'Grace'), person('u3', 'Linus')]);
  ws.issuesStore.set([]);
  ws.teams.set([]);
});
afterEach(() => {
  ws.teams.set([]);
  vi.useRealTimers();
});

describe('loan dates', () => {
  it('end at the last moment of the chosen day, and read back as that day', () => {
    const iso = endOfDayIso('2030-03-09')!;
    const date = new Date(iso);
    expect([date.getHours(), date.getMinutes()]).toEqual([23, 59]);
    expect(toDateInput(date)).toBe('2030-03-09');
    expect(endOfDayIso('')).toBeUndefined();
    expect(endOfDayIso('9 March')).toBeUndefined();
  });
});

describe('a loan while the app is open', () => {
  it('counts in the team and the teams above it, then drops out by itself when it ends', async () => {
    vi.useFakeTimers();
    ws.teams.set([team('t1', 'Engineering'), team('t2', 'Platform', ['u2'], [{ userId: 'u3', endsAt: inDays(1) }], 't1')]);
    expect(teamPeopleIds(get(ws.teams), 't1')).toEqual(['u2', 'u3']);
    await vi.advanceTimersByTimeAsync(DAY - 1000);
    expect(get(ws.teams)[1].loans).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(get(ws.teams)[1].loans).toEqual([]);
    expect(teamPeopleIds(get(ws.teams), 't1')).toEqual(['u2']);
  });

  it('copes with an end further off than a browser timer can count', async () => {
    vi.useFakeTimers();
    ws.teams.set([team('t1', 'Engineering', [], [{ userId: 'u3', endsAt: inDays(300) }])]);
    await vi.advanceTimersByTimeAsync(30 * DAY);
    expect(get(ws.teams)[0].loans).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(271 * DAY);
    expect(get(ws.teams)[0].loans).toEqual([]);
  });
});

describe('loans in Teams settings', () => {
  async function mount(role: 'owner' | 'member', teams: Team[]) {
    ws.workspaceMembers.set([{ workspaceId: 'w', userId: 'u1', role, joinedAt: '' }]);
    ws.teams.set(teams);
    const view = render(TeamsSettings as never, {});
    view.q<HTMLButtonElement>('.team-head')!.click();
    await view.settle();
    return view;
  }

  it('shows people on loan with their end date to everyone, counted in the team', async () => {
    const view = await mount('member', [team('t1', 'Design', ['u1'], [{ userId: 'u2', endsAt: endOfDayIso('2099-05-04')! }])]);
    expect(view.qa('.team-body .on-loan').map(text)).toEqual(['GraceOn loan until May 4, 2099']);
    expect(text(view.q('.team-count')!)).toBe('2 people');
    expect(view.q('.loan-date')).toBeNull();
    expect(view.q('.lend')).toBeNull();
    view.destroy();
  });

  it('lets the owner lend someone who is not already in the team, until the end of the chosen day', async () => {
    const lend = vi.spyOn(api, 'lendToTeam').mockResolvedValue(team('t1', 'Design', ['u1'], [{ userId: 'u3', endsAt: inDays(3) }]));
    const view = await mount('owner', [team('t1', 'Design', ['u1'], [{ userId: 'u2', endsAt: inDays(5) }])]);
    const button = () => [...view.qa<HTMLButtonElement>('.lend button')].find((b) => text(b) === 'Lend')!;
    expect(button().disabled).toBe(true); // nobody chosen yet
    view.q<HTMLButtonElement>('.lend-person [data-popover-trigger]')!.click();
    await view.settle();
    const options = view.qa<HTMLButtonElement>('.lend-person [role="option"]');
    expect(options.map(text)).toEqual(['Lend someone…', 'Linus']);
    options[1].click();
    await view.settle();
    const date = view.q<HTMLInputElement>('.lend-date')!;
    const day = toDateInput(new Date(Date.now() + 3 * DAY));
    date.value = day;
    date.dispatchEvent(new Event('input', { bubbles: true }));
    await view.settle();
    button().click();
    await vi.waitFor(() => expect(lend).toHaveBeenCalledWith('t1', 'u3', endOfDayIso(day)));
    view.destroy();
  });

  it('lets the owner end a loan, and puts the date back if moving it is refused', async () => {
    const endsAt = endOfDayIso('2099-05-04')!;
    const end = vi.spyOn(api, 'endTeamLoan').mockResolvedValue(team('t1', 'Design'));
    vi.spyOn(api, 'lendToTeam').mockRejectedValue(new Error('A loan can last at most a year'));
    const view = await mount('owner', [team('t1', 'Design', [], [{ userId: 'u2', endsAt }])]);
    const date = view.q<HTMLInputElement>('.loan-date')!;
    date.value = '2101-01-01';
    date.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(date.value).toBe('2099-05-04'));
    view.q<HTMLButtonElement>('.loan button[aria-label="End Grace’s loan"]')!.click();
    await vi.waitFor(() => expect(view.qa('.loan')).toHaveLength(0));
    expect(end).toHaveBeenCalledWith('t1', 'u2');
    view.destroy();
  });

  it('shows Save for a changed end date, and saves nothing until it is pressed, whatever the box passed through', async () => {
    const move = vi.spyOn(api, 'lendToTeam').mockResolvedValue(team('t1', 'Design', [], [{ userId: 'u2', endsAt: endOfDayIso('2099-05-21')! }]));
    const view = await mount('owner', [team('t1', 'Design', [], [{ userId: 'u2', endsAt: endOfDayIso('2099-05-04')! }])]);
    const date = view.q<HTMLInputElement>('.loan-date')!;
    const save = () => view.q<HTMLButtonElement>('.loan-save button');
    const type = async (value: string) => {
      date.value = value;
      date.dispatchEvent(new Event('change', { bubbles: true }));
      await view.settle();
    };
    expect(save()).toBeNull();
    await type('2099-05-02');
    expect(save()).not.toBeNull();
    await type('2099-05-04'); // back to what is saved
    expect(save()).toBeNull();
    await type('2099-05-21');
    date.dispatchEvent(new Event('blur'));
    await view.settle();
    expect(move).not.toHaveBeenCalled();
    save()!.click();
    await vi.waitFor(() => expect(save()).toBeNull());
    expect(move.mock.calls).toEqual([['t1', 'u2', endOfDayIso('2099-05-21')]]);
    view.destroy();
  });

  it('lists someone on loan to a sub-team under the team above', async () => {
    const view = await mount('member', [team('t1', 'Engineering'), team('t2', 'Platform', [], [{ userId: 'u3', endsAt: inDays(4) }], 't1')]);
    expect(view.qa('.team-body .inherited').map(text)).toEqual(['LinusPlatform']);
    view.destroy();
  });
});

describe('a loan on the profile card', () => {
  it('shows the team with the date it lasts to, and leaves out one that has ended', async () => {
    ws.teams.set([
      team('t1', 'Design', [], [{ userId: 'u1', endsAt: endOfDayIso('2099-05-04')! }]),
      team('t2', 'Sales', [], [{ userId: 'u1', endsAt: inDays(-1) }]),
    ]);
    const view = render(ProfileCard as never);
    const trigger = document.body.appendChild(document.createElement('span'));
    openProfileCard('u1', trigger);
    await view.settle();
    expect([...document.body.querySelectorAll('.card .team')].map(text)).toEqual(['DesignOn loan until May 4, 2099']);
    view.destroy();
  });
});
