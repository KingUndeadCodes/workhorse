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

describe('dark style', () => {
  const offer = () => {
    (window as unknown as Record<string, unknown>).__DARK_STYLES__ = { default: 'black', styles: [{ id: 'black', label: 'Black' }, { id: 'slate', label: 'Slate' }] };
  };
  beforeEach(() => {
    delete document.documentElement.dataset.darkStyle;
    delete (window as unknown as Record<string, unknown>).__DARK_STYLES__;
  });

  it('offers nothing, and sets nothing, when no styles were configured', async () => {
    installMatchMedia({ dark: true, narrow: false });
    const { DARK_STYLES, darkStyle } = await import('../src/lib/stores/theme');
    expect(DARK_STYLES).toEqual([]);
    expect(get(darkStyle)).toBe('');
    expect(document.documentElement.dataset.darkStyle).toBeUndefined();
  });

  it('starts on the default style, leaving the attribute unset', async () => {
    installMatchMedia({ dark: true, narrow: false });
    offer();
    const { darkStyle } = await import('../src/lib/stores/theme');
    expect(get(darkStyle)).toBe('black');
    expect(document.documentElement.dataset.darkStyle).toBeUndefined();
  });

  it('applies and remembers another style, and forgets it again on the default', async () => {
    installMatchMedia({ dark: true, narrow: false });
    offer();
    const { darkStyle } = await import('../src/lib/stores/theme');
    darkStyle.set('slate');
    expect(document.documentElement.dataset.darkStyle).toBe('slate');
    expect(localStorage.getItem('workhorse-dark-style')).toBe('slate');
    darkStyle.set('black');
    expect(document.documentElement.dataset.darkStyle).toBeUndefined();
    expect(localStorage.getItem('workhorse-dark-style')).toBeNull(); // so a new default in the config reaches this person
  });

  it('restores a stored choice, and ignores one that is no longer offered', async () => {
    installMatchMedia({ dark: true, narrow: false });
    offer();
    localStorage.setItem('workhorse-dark-style', 'slate');
    expect(get((await import('../src/lib/stores/theme')).darkStyle)).toBe('slate');

    vi.resetModules();
    delete document.documentElement.dataset.darkStyle;
    localStorage.setItem('workhorse-dark-style', 'gone');
    expect(get((await import('../src/lib/stores/theme')).darkStyle)).toBe('black');
  });
});

describe('light style', () => {
  const offer = () => {
    const w = window as unknown as Record<string, unknown>;
    w.__LIGHT_STYLES__ = { default: 'graphite', styles: [{ id: 'graphite', label: 'Graphite' }, { id: 'paper', label: 'Paper' }] };
    w.__DARK_STYLES__ = { default: 'graphite', styles: [{ id: 'graphite', label: 'Graphite' }, { id: 'slate', label: 'Slate' }] };
  };
  beforeEach(() => {
    delete document.documentElement.dataset.lightStyle;
    delete document.documentElement.dataset.darkStyle;
    delete (window as unknown as Record<string, unknown>).__LIGHT_STYLES__;
    delete (window as unknown as Record<string, unknown>).__DARK_STYLES__;
  });

  it('offers nothing when no light styles were configured', async () => {
    installMatchMedia({ dark: false, narrow: false });
    const { LIGHT_STYLES, lightStyle } = await import('../src/lib/stores/theme');
    expect(LIGHT_STYLES).toEqual([]);
    expect(get(lightStyle)).toBe('');
  });

  it('applies, remembers and forgets a light style like a dark one, under its own key', async () => {
    installMatchMedia({ dark: false, narrow: false });
    offer();
    const { lightStyle } = await import('../src/lib/stores/theme');
    expect(get(lightStyle)).toBe('graphite');
    lightStyle.set('paper');
    expect(document.documentElement.dataset.lightStyle).toBe('paper');
    expect(localStorage.getItem('workhorse-light-style')).toBe('paper');
    lightStyle.set('graphite');
    expect(document.documentElement.dataset.lightStyle).toBeUndefined();
    expect(localStorage.getItem('workhorse-light-style')).toBeNull();
  });

  it('keeps the light and dark choices apart', async () => {
    installMatchMedia({ dark: false, narrow: false });
    offer();
    const { darkStyle, lightStyle } = await import('../src/lib/stores/theme');
    lightStyle.set('paper');
    darkStyle.set('slate');
    expect(document.documentElement.dataset.lightStyle).toBe('paper');
    expect(document.documentElement.dataset.darkStyle).toBe('slate');
    darkStyle.set('graphite');
    expect(document.documentElement.dataset.lightStyle).toBe('paper'); // changing one leaves the other alone
    expect(localStorage.getItem('workhorse-light-style')).toBe('paper');
  });

  it('restores a stored choice, and ignores one that is no longer offered', async () => {
    installMatchMedia({ dark: false, narrow: false });
    offer();
    localStorage.setItem('workhorse-light-style', 'paper');
    expect(get((await import('../src/lib/stores/theme')).lightStyle)).toBe('paper');
    vi.resetModules();
    delete document.documentElement.dataset.lightStyle;
    localStorage.setItem('workhorse-light-style', 'gone');
    expect(get((await import('../src/lib/stores/theme')).lightStyle)).toBe('graphite');
  });
});

