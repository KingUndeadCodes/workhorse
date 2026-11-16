import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A controllable stand-in for `matchMedia`: tests flip `state.dark`/`state.narrow` and fire the registered change listeners. */
function installMatchMedia(state: { dark: boolean; narrow: boolean }) {
  const listeners = new Map<string, Set<() => void>>();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query.includes('prefers-color-scheme') ? state.dark : state.narrow;
    },
    addEventListener: (_: string, fn: () => void) => (listeners.get(query) ?? listeners.set(query, new Set()).get(query)!).add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.get(query)?.delete(fn),
  }));
  return { fire: (needle: string) => [...listeners].filter(([q]) => q.includes(needle)).forEach(([, set]) => set.forEach((fn) => fn())) };
}

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  vi.resetModules();
});
afterEach(() => vi.unstubAllGlobals());

describe('theme', () => {
  it('starts on "system" with nothing stored, leaving data-theme unset so CSS follows the OS', async () => {
    installMatchMedia({ dark: true, narrow: false });
    const { theme, resolvedTheme } = await import('../src/lib/stores/theme');
    expect(get(theme)).toBe('system');
    expect(get(resolvedTheme)).toBe('dark');
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it('restores a stored explicit choice and applies it to the document', async () => {
    installMatchMedia({ dark: false, narrow: false });
    localStorage.setItem('workhorse-theme', 'dark');
    const { theme, resolvedTheme } = await import('../src/lib/stores/theme');
    expect(get(theme)).toBe('dark');
    expect(get(resolvedTheme)).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('ignores a stored value it does not recognise', async () => {
    installMatchMedia({ dark: false, narrow: false });
    localStorage.setItem('workhorse-theme', 'sepia');
    const { theme } = await import('../src/lib/stores/theme');
    expect(get(theme)).toBe('system');
  });

  it('persists and applies a new choice, and goes back to unset for "system"', async () => {
    installMatchMedia({ dark: false, narrow: false });
    const { theme, resolvedTheme } = await import('../src/lib/stores/theme');
    theme.set('dark');
    expect(localStorage.getItem('workhorse-theme')).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    theme.set('light');
    expect(get(resolvedTheme)).toBe('light');
    theme.set('system');
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(localStorage.getItem('workhorse-theme')).toBe('system');
  });

  it('re-resolves live when the OS preference flips, but only while following the system', async () => {
    const state = { dark: false, narrow: false };
    const mm = installMatchMedia(state);
    const { theme, resolvedTheme } = await import('../src/lib/stores/theme');
    expect(get(resolvedTheme)).toBe('light');

    state.dark = true;
    mm.fire('prefers-color-scheme');
    expect(get(resolvedTheme)).toBe('dark');

    theme.set('light');
    mm.fire('prefers-color-scheme'); // an explicit choice must not be overridden by the OS
    expect(get(resolvedTheme)).toBe('light');
  });
});

describe('isMobile', () => {
  it('reflects the viewport now, and follows it while subscribed', async () => {
    const state = { dark: false, narrow: true };
    const mm = installMatchMedia(state);
    const { isMobile, MOBILE_BREAKPOINT } = await import('../src/lib/stores/viewport');
    expect(MOBILE_BREAKPOINT).toBe(768);

    const seen: boolean[] = [];
    const stop = isMobile.subscribe((v) => seen.push(v));
    expect(seen).toEqual([true]);
    state.narrow = false;
    mm.fire('max-width');
    expect(seen).toEqual([true, false]);

    stop();
    state.narrow = true;
    mm.fire('max-width'); // unsubscribed: nothing more should be recorded
    expect(seen).toEqual([true, false]);
  });

  it('is simply false when the browser has no matchMedia', async () => {
    vi.stubGlobal('matchMedia', undefined);
    const { isMobile } = await import('../src/lib/stores/viewport');
    expect(get(isMobile)).toBe(false);
  });
});
