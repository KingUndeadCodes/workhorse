import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/stores/stats', async () => {
  const { writable } = await import('svelte/store');
  const window = {
    totalSecondsLogged: 7200, mostActiveTickets: [],
    timeSpentBuckets: [{ bucketStart: '2026-12-01T10:00:00Z', totalSeconds: 0 }, { bucketStart: '2026-12-01T11:00:00Z', totalSeconds: 7200 }],
  };
  return { statsWindow: writable('24h'), workspaceStats: writable({ windows: { '24h': window } }), loadStats: vi.fn().mockResolvedValue(undefined) };
});

import Stats from '../src/lib/components/Stats.svelte';
import { render } from './componentHelpers';

beforeEach(() => {
  document.body.innerHTML = '';
  // The chart measures its own width, and the test page has nothing to measure with.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => vi.unstubAllGlobals());

describe('the time chart', () => {
  it('shows a bar\'s value while it is pointed at or focused, and lets go of it afterwards', async () => {
    const view = render(Stats as never);
    await view.settle();
    const bar = view.q<HTMLButtonElement>('button.bar-col')!;
    const readout = () => view.q('.readout')!.textContent;

    for (const [on, off] of [['mouseenter', 'mouseleave'], ['focus', 'blur']]) {
      bar.dispatchEvent(new Event(on));
      await view.settle();
      expect(readout()).toContain('2h');
      expect(bar.classList.contains('picked')).toBe(true);
      bar.dispatchEvent(new Event(off));
      await view.settle();
      expect(readout()).toBe('');
      expect(bar.classList.contains('picked')).toBe(false);
    }
    view.destroy();
  });

  it('keeps the readout\'s class off the columns, whose height it would change', async () => {
    const view = render(Stats as never);
    await view.settle();
    const bar = view.q<HTMLButtonElement>('button.bar-col')!;
    bar.dispatchEvent(new Event('mouseenter'));
    await view.settle();
    const shared = [...view.q('.readout')!.classList].filter((c) => !c.startsWith('s-') && !c.startsWith('svelte-') && c !== 'mono' && bar.classList.contains(c));
    expect(shared).toEqual([]);
    view.destroy();
  });
});
