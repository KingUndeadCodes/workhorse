/** Per-theme override of one component's colors — currently just `bg`/`fg`, the only two a
 * component has ever needed (see `colorSchemes.*.components` below). */
export interface ComponentColorOverride { bg?: string; fg?: string }

export interface UiConfig {
  font: { family: string; googleFontsUrl: string };
  /** Which named scheme in `colorSchemes` is live — looked up as `${activeColorScheme}light` /
   * `${activeColorScheme}dark`, so switching schemes (or adding a new one) is a one-line change
   * here plus a new pair of entries in `colorSchemes`, never a code change. */
  activeColorScheme: string;
  /**
   * Each entry's keys are CSS custom property names without the leading `--` (e.g. "accent" ->
   * --accent), except for the reserved `components` key. A `*dark` entry only needs to list the
   * keys that actually differ under prefers-color-scheme: dark — anything it omits (rare —
   * mainly sidebar-*, which usually stays the same dark chrome in both themes) just keeps the
   * `*light` value.
   *
   * `components` is an optional map from component name (kebab-case, e.g. "create-button") to a
   * `{ bg?, fg? }` override for that component's default colors — the generic mechanism any
   * component can opt into instead of each one inventing its own top-level colorScheme keys. See
   * `toComponentCssVars` for how these become CSS vars.
   */
  colorSchemes: Record<string, { [key: string]: string | Record<string, ComponentColorOverride> | undefined; components?: Record<string, ComponentColorOverride> }>;
  /** Names for the dark styles a person can pick in Settings → Appearance, by scheme name (`"slate": "Slate"`). A scheme without one is shown under its own name. */
  darkStyleLabels?: Record<string, string>;
  /** The same for the light styles, by scheme name. */
  lightStyleLabels?: Record<string, string>;
}

/** `{ bg: '#FFF', accentSoft: '#EEE' }` -> `--bg: #FFF; --accent-soft: #EEE;` for inlining into a <style> block. An optional `prefix` produces a differently-named copy of the same vars (e.g. `--preview-light-bg`) — used to expose a palette that isn't the currently-active theme, see uiConfigHtmlPlugin. */
export function toCssVars(vars: Record<string, string>, prefix = ''): string {
  return Object.entries(vars).map(([key, value]) => `--${prefix}${key}: ${value};`).join(' ');
}

/** Same idea as `toCssVars`, but for `colorSchemes.*.components` — `{ "create-button": { bg: '#2563EB', fg: '#FFF' } }` -> `--component-create-button-bg: #2563EB; --component-create-button-fg: #FFF;`. Only the properties a given component actually overrides are emitted, so consumers still need their own `var(--component-x-bg, var(--accent))`-style fallback. */
export function toComponentCssVars(components: Record<string, ComponentColorOverride>, prefix = ''): string {
  return Object.entries(components)
    .flatMap(([name, { bg, fg }]) => [
      bg ? `--${prefix}component-${name}-bg: ${bg};` : '',
      fg ? `--${prefix}component-${name}-fg: ${fg};` : '',
    ])
    .filter(Boolean)
    .join(' ');
}

/** `#RGB`, `#RRGGBB`, or `rgb()`/`rgba()` — the only color formats actually used in ui.config.json. */
const COLOR_VALUE_RE = /^(#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})|rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(,\s*[\d.]+\s*)?\))$/;

export interface ResolvedScheme {
  vars: Record<string, string>;
  components: Record<string, ComponentColorOverride>;
}

/**
 * Resolves the `light`/`dark` pair for `activeColorScheme`, throwing a descriptive error rather
 * than silently degrading if the config is wrong in any of three ways: (1) `activeColorScheme`
 * doesn't match any entry in `colorSchemes` (a typo'd name would otherwise resolve both sides to
 * `{}`, leaving every CSS variable unset and the whole app unstyled with no indication why), (2)
 * some flat palette value isn't actually a color, or (3) some component override's `bg`/`fg`
 * isn't actually a color (either would otherwise flow straight into the generated CSS and just
 * silently fail to apply). Collects every bad key in one pass so a broken config gets fixed in
 * one edit instead of one Vite error at a time.
 */
export function resolveColorScheme(config: UiConfig): { light: ResolvedScheme; dark: ResolvedScheme } {
  const lightKey = `${config.activeColorScheme}light`;
  const darkKey = `${config.activeColorScheme}dark`;
  const lightEntry = config.colorSchemes[lightKey];
  const darkEntry = config.colorSchemes[darkKey];
  if (!lightEntry || !darkEntry) {
    const available = Object.keys(config.colorSchemes).join(', ') || '(none defined)';
    throw new Error(
      `ui.config.json: activeColorScheme "${config.activeColorScheme}" has no "${lightKey}"/"${darkKey}" entry in colorSchemes. Available: ${available}`,
    );
  }

  const split = (entry: (typeof config.colorSchemes)[string]): ResolvedScheme => {
    const { components = {}, ...vars } = entry;
    return { vars: vars as Record<string, string>, components };
  };
  const light = split(lightEntry);
  const dark = split(darkEntry);

  const badVarEntries = [...Object.entries(light.vars), ...Object.entries(dark.vars)].filter(([, value]) => !COLOR_VALUE_RE.test(value));
  const badComponentEntries = [...Object.entries(light.components), ...Object.entries(dark.components)].flatMap(([name, { bg, fg }]) =>
    [bg ? [`components.${name}.bg`, bg] : null, fg ? [`components.${name}.fg`, fg] : null].filter((e): e is [string, string] => e !== null),
  ).filter(([, value]) => !COLOR_VALUE_RE.test(value));
  const badEntries = [...badVarEntries, ...badComponentEntries];
  if (badEntries.length > 0) {
    const description = badEntries.map(([key, value]) => `${key}: "${value}"`).join(', ');
    throw new Error(`ui.config.json: colorSchemes."${config.activeColorScheme}light"/"...dark" has invalid color value(s) — ${description}`);
  }
  return { light, dark };
}

/**
 * The styles a person can choose for one theme: every scheme with a `<name>light` (or `<name>dark`) entry. The active scheme is
 * the default and comes first. Each other style becomes rules that override the default's colors when
 * `<html data-light-style="…">` (or `data-dark-style`) is set, so switching is just an attribute (see src/lib/stores/theme.ts).
 * A component override the default has but a style lacks is reset, so nothing of the default's leaks into it. The dark rules
 * apply only while the theme is dark, and the light ones only while it is light, so one theme's pick never shows in the other.
 */
export function colorStyles(config: UiConfig, mode: 'light' | 'dark'): { json: string; css: string } {
  const names = [config.activeColorScheme, ...Object.keys(config.colorSchemes).filter((k) => k.endsWith(mode)).map((k) => k.slice(0, -mode.length)).filter((n) => n !== config.activeColorScheme)];
  const resolve = (name: string): ResolvedScheme => {
    // Checked like the active scheme is, with the one entry standing in for both halves of the pair, under its real name so an
    // error in it says which scheme to look at.
    const entry = config.colorSchemes[`${name}${mode}`];
    return resolveColorScheme({ ...config, activeColorScheme: name, colorSchemes: { [`${name}light`]: entry, [`${name}dark`]: entry } })[mode];
  };
  const resolved = new Map(names.map((name) => [name, resolve(name)]));
  const everyComponent = [...new Set([...resolved.values()].flatMap((s) => Object.keys(s.components)))];
  const css = names.slice(1).map((name) => {
    const { vars, components } = resolved.get(name)!;
    const resets = everyComponent.filter((c) => !components[c]).map((c) => `--component-${c}-bg: initial; --component-${c}-fg: initial;`).join(' ');
    const colors = `${toCssVars(vars)} ${toComponentCssVars(components)} ${resets}`;
    const sel = `:root[data-${mode}-style="${name}"]`;
    const rules =
      mode === 'dark'
        ? [`@media (prefers-color-scheme: dark) { ${sel}:not([data-theme="light"]) { ${colors} } }`, `${sel}[data-theme="dark"] { ${colors} }`]
        : [`${sel}[data-theme="light"] { ${colors} }`, `@media (prefers-color-scheme: light) { ${sel}:not([data-theme]) { ${colors} } }`];
    return [...rules, `${sel} { ${toCssVars(vars, `preview-${mode}-`)} }`].join('\n      ');
  }).join('\n      ');
  const labels = (mode === 'dark' ? config.darkStyleLabels : config.lightStyleLabels) ?? {};
  const styles = names.map((id) => ({ id, label: labels[id] ?? id }));
  // "<" is escaped so a label can never end the script tag it is written into.
  return { json: JSON.stringify({ default: names[0], styles }).replaceAll('<', '\\u003c'), css };
}
