import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Toaster from '../src/lib/components/ui/Toaster.svelte';
import { dismissToast, holdToast, pushToast, releaseToast, toasts } from '../src/lib/stores/toast';
import { render } from './componentHelpers';

beforeEach(() => {
  vi.useFakeTimers();
  toasts.set([]);
});
afterEach(() => vi.useRealTimers());

describe('toast store', () => {
  it('adds toasts with increasing ids and the kind given', () => {
    const a = pushToast('one');
    const b = pushToast('two', 'success');
    expect(b).toBeGreaterThan(a);
    expect(get(toasts).map((t) => [t.message, t.kind])).toEqual([['one', 'info'], ['two', 'success']]);
  });

  it('keeps at most three on screen, dropping the oldest', () => {
    for (const n of [1, 2, 3, 4]) pushToast(`m${n}`);
    expect(get(toasts).map((t) => t.message)).toEqual(['m2', 'm3', 'm4']);
  });

  it('dismisses on its own: four seconds for ordinary toasts, eight for errors', () => {
    pushToast('info');
    pushToast('bad', 'error');
    vi.advanceTimersByTime(4001);
    expect(get(toasts).map((t) => t.message)).toEqual(['bad']);
    vi.advanceTimersByTime(4000);
    expect(get(toasts)).toEqual([]);
  });

  it('can be dismissed early, and pausing stops the countdown until released', () => {
    const id = pushToast('x');
    holdToast(id);
    vi.advanceTimersByTime(60_000);
    expect(get(toasts)).toHaveLength(1);
    releaseToast(id, 'info');
    vi.advanceTimersByTime(4001);
    expect(get(toasts)).toEqual([]);

    const other = pushToast('y');
    dismissToast(other);
    expect(get(toasts)).toEqual([]);
  });
});

describe('Toaster', () => {
  it('shows each toast with the right role, and removes one when its close button is pressed', async () => {
    const view = render(Toaster);
    pushToast('Saved', 'success');
    pushToast('It broke', 'error');
    await view.settle();

    const items = view.qa('.toast');
    expect(items.map((t) => t.textContent?.trim())).toEqual(expect.arrayContaining([expect.stringContaining('Saved'), expect.stringContaining('It broke')]));
    expect(view.q('.toast.error')?.getAttribute('role')).toBe('alert');
    expect(view.q('.toast.success')?.getAttribute('role')).toBe('status');

    view.q<HTMLButtonElement>('.toast.error .dismiss')!.click();
    await view.settle();
    expect(get(toasts).map((t) => t.message)).toEqual(['Saved']);
    view.destroy();
  });
});
