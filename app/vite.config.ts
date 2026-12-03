import { defineConfig, type Plugin } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import path from 'path'
import { readdirSync, readFileSync } from 'fs'

/** Per-theme override of one component's colors — currently just `bg`/`fg`, the only two a
 * component has ever needed (see `colorSchemes.*.components` below). */
interface ComponentColorOverride { bg?: string; fg?: string }

interface UiConfig {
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
function toCssVars(vars: Record<string, string>, prefix = ''): string {
  return Object.entries(vars).map(([key, value]) => `--${prefix}${key}: ${value};`).join(' ');
}

/** Same idea as `toCssVars`, but for `colorSchemes.*.components` — `{ "create-button": { bg: '#2563EB', fg: '#FFF' } }` -> `--component-create-button-bg: #2563EB; --component-create-button-fg: #FFF;`. Only the properties a given component actually overrides are emitted, so consumers still need their own `var(--component-x-bg, var(--accent))`-style fallback. */
function toComponentCssVars(components: Record<string, ComponentColorOverride>, prefix = ''): string {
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

interface ResolvedScheme {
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
function resolveColorScheme(config: UiConfig): { light: ResolvedScheme; dark: ResolvedScheme } {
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
function colorStyles(config: UiConfig, mode: 'light' | 'dark'): { json: string; css: string } {
  const names = [config.activeColorScheme, ...Object.keys(config.colorSchemes).filter((k) => k.endsWith(mode)).map((k) => k.slice(0, -mode.length)).filter((n) => n !== config.activeColorScheme)];
  const resolve = (name: string): ResolvedScheme => {
    // Checked like the active scheme is, with the one entry standing in for both halves of the pair.
    const entry = config.colorSchemes[`${name}${mode}`];
    return resolveColorScheme({ ...config, activeColorScheme: 'x', colorSchemes: { xlight: entry, xdark: entry } })[mode];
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

/**
 * Substitutes `{{UI_FONT_FAMILY}}` / `{{UI_FONT_GOOGLE_URL}}` / `{{UI_COLOR_SCHEME_LIGHT}}` /
 * `{{UI_COLOR_SCHEME_DARK}}` in index.html with values built from ui.config.json — a plain
 * committed config file rather than an env var, since none of this is secret/per-deployment,
 * just something to switch and try out (see index.html's comment for how it's consumed).
 * Re-reads the file on every request in dev, so editing ui.config.json and reloading the page
 * is enough; no server restart needed.
 */
function uiConfigHtmlPlugin(): Plugin {
  return {
    name: 'ui-config-html',
    transformIndexHtml(html) {
      const config = JSON.parse(readFileSync(new URL('./ui.config.json', import.meta.url), 'utf-8')) as UiConfig;
      const { light, dark } = resolveColorScheme(config);
      const darkStyles = colorStyles(config, 'dark');
      const lightStyles = colorStyles(config, 'light');
      return html
        .replaceAll('{{UI_DARK_STYLES_CSS}}', darkStyles.css)
        .replaceAll('{{UI_DARK_STYLES_JSON}}', darkStyles.json)
        .replaceAll('{{UI_LIGHT_STYLES_CSS}}', lightStyles.css)
        .replaceAll('{{UI_LIGHT_STYLES_JSON}}', lightStyles.json)
        .replaceAll('{{UI_FONT_FAMILY}}', config.font.family)
        .replaceAll('{{UI_FONT_GOOGLE_URL}}', config.font.googleFontsUrl)
        .replaceAll('{{UI_COLOR_SCHEME_LIGHT}}', toCssVars(light.vars) + toComponentCssVars(light.components))
        .replaceAll('{{UI_COLOR_SCHEME_DARK}}', toCssVars(dark.vars) + toComponentCssVars(dark.components))
        // Unscoped, always-active copies of both palettes (not gated by [data-theme]) — so the
        // Appearance tab's theme picker can render an accurate preview of *both* options at
        // once, regardless of which one is actually live right now. Component overrides aren't
        // part of that preview (nothing consumes them there today), so only the flat vars are
        // mirrored here.
        .replaceAll('{{UI_COLOR_PREVIEW_LIGHT}}', toCssVars(light.vars, 'preview-light-'))
        .replaceAll('{{UI_COLOR_PREVIEW_DARK}}', toCssVars(dark.vars, 'preview-dark-'));
    },
  };
}

/** A leaf value in a locale JSON file — see `src/lib/i18n/index.ts`'s identical types/logic,
 * which this deliberately duplicates rather than imports: that module is browser-side Svelte
 * store code, and this plugin needs to run in Node, once, before the dev server or build even
 * starts serving anything. */
const PLURAL_CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'];
function isPluralForms(value: unknown): value is Record<string, string> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    PLURAL_CATEGORIES.some((c) => typeof (value as Record<string, unknown>)[c] === 'string' && (value as Record<string, unknown>)[c]);
}

/** Every dotted path in a locale dict that resolves to a translatable leaf (a string, or a
 * plural-forms group) rather than a namespace to recurse into further. */
function collectLeafPaths(dict: Record<string, unknown>, prefix: string[] = []): string[][] {
  const paths: string[][] = [];
  for (const [key, value] of Object.entries(dict)) {
    const path = [...prefix, key];
    if (typeof value === 'string' || isPluralForms(value)) {
      paths.push(path);
    } else if (typeof value === 'object' && value !== null) {
      paths.push(...collectLeafPaths(value as Record<string, unknown>, path));
    }
  }
  return paths;
}

function getAtPath(dict: Record<string, unknown>, path: string[]): unknown {
  let node: unknown = dict;
  for (const segment of path) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[segment];
  }
  return node;
}

/**
 * Prints a warning to the terminal running `npm run dev`/`vite build` — not the browser
 * console — for every locale under `src/lib/i18n/locales/` that's missing (or has left empty)
 * a key `en.json` defines. Same "not translated yet" condition `t()`/`tn()` use to silently
 * fall back to English for that string at runtime (see that file). An incomplete language pack
 * is a perfectly valid, shippable state (see that directory's README) — this is a heads-up for
 * whoever's actively filling one in, surfaced before the app is even served rather than only
 * discoverable by clicking through the UI in that language.
 */
function localeCompletenessPlugin(): Plugin {
  return {
    name: 'locale-completeness-check',
    buildStart() {
      const localesDir = new URL('./src/lib/i18n/locales/', import.meta.url);
      const en = JSON.parse(readFileSync(new URL('en.json', localesDir), 'utf-8'));
      const enPaths = collectLeafPaths(en);
      const otherFiles = readdirSync(localesDir).filter((f) => f.endsWith('.json') && f !== 'en.json');

      for (const file of otherFiles) {
        const locale = JSON.parse(readFileSync(new URL(file, localesDir), 'utf-8'));
        const missing = enPaths.filter((path) => {
          const value = getAtPath(locale, path);
          return !(typeof value === 'string' && value) && !isPluralForms(value);
        });
        if (missing.length === 0) continue;
        const id = file.replace(/\.json$/, '');
        const preview = missing.slice(0, 10).map((p) => p.join('.'));
        const rest = missing.length - preview.length;
        console.warn(
          `[locale-completeness] "${id}" is missing ${missing.length}/${enPaths.length} translation${enPaths.length === 1 ? '' : 's'} (falls back to English): ${preview.join(', ')}${rest > 0 ? `, +${rest} more` : ''}`,
        );
      }
    },
  };
}

/**
 * Dev server only. A component's styles are a separate request (`Foo.svelte?svelte&type=style&lang.css`) that the Svelte
 * plugin can only answer once it has compiled `Foo.svelte`. A freshly started server hasn't yet, so if a tab left over from
 * the previous run asks for the styles first, Vite hands the whole .svelte file to PostCSS, which fails with
 * `Unknown word <script`. Compiling the component before answering avoids that.
 */
function compileBeforeStylePlugin(): Plugin {
  return {
    name: 'compile-component-before-its-style',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const [file, query = ''] = (req.url ?? '').split('?');
        if (!file.startsWith('/src/') || !file.endsWith('.svelte') || !/(^|&)type=style(&|$)/.test(query)) return next();
        // A failure here (a missing file, a syntax error) is left for the style request itself to report.
        server.transformRequest(file).then(() => next(), () => next());
      });
    },
  };
}

// Where the API is. These two are only set by /ui-review, which runs a second dev server beside the usual one against a
// throwaway copy of the API (see .claude/skills/ui-review/scripts/sandbox.mjs).
const apiUrl = process.env.WORKHORSE_API || 'http://localhost:8787';
const reviewScripts = process.env.UI_REVIEW_SCRIPTS;

// https://vite.dev/config/
export default defineConfig({
  // Two dev servers sharing a dependency cache upset each other, so a second one is given its own.
  ...(process.env.VITE_CACHE_DIR ? { cacheDir: process.env.VITE_CACHE_DIR } : {}),
  plugins: [svelte(), compileBeforeStylePlugin(), uiConfigHtmlPlugin(), localeCompletenessPlugin()],
  resolve: {
    alias: {
      $domain: path.resolve(__dirname, '../domain'),
    },
  },
  server: {
    fs: {
      // The shared code in ../domain sits outside this folder. Vite only lets it through once it has seen a file import it,
      // so name it here too, or a request made before that (just after a restart) is refused. Only that folder: the rest of
      // the repository, including the server's data, stays off limits. Setting `allow` replaces the default, hence '.'.
      allow: ['.', '../domain', ...(reviewScripts ? [reviewScripts] : [])], // the last lets a review load its page checks
    },
    proxy: {
      '/api': apiUrl,
      '/ws': { target: apiUrl.replace(/^http/, 'ws'), ws: true },
    },
  },
  optimizeDeps: {
    // highlightjs-line-numbers.js is only ever reached via a dynamic `import()` inside
    // lineNumbers.ts (deliberately — it patches methods onto the global `hljs`, and has to
    // run after that assignment, which a static import can't guarantee; see that file's
    // comment). Vite's cold-start dependency scan doesn't reliably follow that dynamic import,
    // which caused it to re-optimize mid-session and momentarily end up with two out-of-sync
    // highlight.js module instances. Listing both here forces them into the initial pre-bundle
    // instead of leaving it to runtime discovery.
    include: ['highlight.js', 'highlightjs-line-numbers.js'],
  },
})
