import { get, writable } from 'svelte/store';

/** The user's stored preference — `'system'` means "keep following the browser/OS setting live", not just at load. */
export type Theme = 'light' | 'dark' | 'system';
/** What actually renders right now — always one of the two real palettes, never `'system'` itself. */
export type ResolvedTheme = 'light' | 'dark';

const STORAGE_KEY = 'workhorse-theme';

function systemPrefersDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

function initialTheme(): Theme {
  const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
  if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
  return 'system'; // first-ever visit: follow the browser until the user picks something explicit
}

/** The user's chosen preference, persisted across reloads — see {@link Theme}. */
export const theme = writable<Theme>(initialTheme());
/** The theme actually in effect right now — resolves `'system'` against the live OS preference. Read this (not {@link theme}) anywhere that needs to know what's actually rendering, e.g. picking a light-background-only vs dark-background-only image asset. */
export const resolvedTheme = writable<ResolvedTheme>(systemPrefersDark() ? 'dark' : 'light');

/**
 * Applies one resolved theme to the document and updates {@link resolvedTheme}. When `pref` is
 * `'system'`, `data-theme` is deliberately left unset rather than pinned to today's OS value —
 * index.html's `@media (prefers-color-scheme: dark)` rule then drives the actual CSS, so a
 * live OS theme change is reflected immediately with zero JS involved in the *rendering* (this
 * function still runs, to keep `resolvedTheme` accurate for consumers like Avatar.svelte).
 */
function applyTheme(pref: Theme): void {
  const resolved: ResolvedTheme = pref === 'system' ? (systemPrefersDark() ? 'dark' : 'light') : pref;
  resolvedTheme.set(resolved);
  if (typeof document === 'undefined') return;
  if (pref === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = pref;
}

theme.subscribe((value) => {
  applyTheme(value);
  if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, value);
});

// Only relevant while `theme` is 'system' — re-resolves live if the OS preference flips without
// a reload, instead of only ever being checked once at load like the old single-shot guess was.
if (typeof matchMedia === 'function') {
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (get(theme) === 'system') applyTheme('system');
  });
}

/** A palette a person can choose for one theme; the lists come from ui.config.json by way of index.html (`window.__DARK_STYLES__`, `__LIGHT_STYLES__`). */
export interface ColorStyle { id: string; label: string }
export type DarkStyle = ColorStyle;
type Offered = { default: string; styles: ColorStyle[] };

/**
 * A chosen style for one theme: the list on offer, a store holding the pick, and the pick kept in `<html data-…-style>` and in
 * localStorage. The default is the absence of a choice, so a new default in ui.config.json reaches people who never picked one.
 */
function styleChoice(kind: 'dark' | 'light', injectedKey: '__DARK_STYLES__' | '__LIGHT_STYLES__') {
  const offered = typeof window !== 'undefined' ? (window as unknown as Record<string, Offered | undefined>)[injectedKey] : undefined;
  const styles: ColorStyle[] = offered?.styles ?? [];
  const fallback = offered?.default ?? styles[0]?.id ?? '';
  const storageKey = `workhorse-${kind}-style`;
  const attribute = `${kind}Style`;
  const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(storageKey) : null;
  const store = writable<string>(stored && styles.some((s) => s.id === stored) ? stored : fallback);
  store.subscribe((id) => {
    if (typeof document !== 'undefined') {
      if (id === fallback || !styles.some((s) => s.id === id)) delete document.documentElement.dataset[attribute];
      else document.documentElement.dataset[attribute] = id;
    }
    if (typeof localStorage !== 'undefined') {
      if (id === fallback || !id) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, id);
    }
  });
  return { styles, store };
}

const dark = styleChoice('dark', '__DARK_STYLES__');
const light = styleChoice('light', '__LIGHT_STYLES__');
export const DARK_STYLES = dark.styles;
/** Which dark palette is used when the theme is dark: always one of {@link DARK_STYLES}, or empty when none are configured. */
export const darkStyle = dark.store;
export const LIGHT_STYLES = light.styles;
/** The same for the light theme. */
export const lightStyle = light.store;
