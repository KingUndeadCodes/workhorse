import { describe, expect, it } from 'vitest';
import { colorStyles, type UiConfig } from '../uiColors';

const palette = (bg: string) => ({ bg, surface: '#FFFFFF', text: '#111111' });
/** Two light styles and two dark ones: the default ("main") has a create-button override and a top bar one, "calm" has neither. */
const config = (extra: Partial<UiConfig> = {}): UiConfig => ({
  font: { family: 'F', googleFontsUrl: 'u' },
  activeColorScheme: 'main',
  colorSchemes: {
    mainlight: { ...palette('#F0F0F0'), components: { 'create-button': { bg: '#2563EB', fg: '#FFFFFF' } } },
    maindark: { ...palette('#101010'), components: { topbar: { bg: '#000000' } } },
    calmlight: palette('#EEF2F7'),
    calmdark: palette('#1A1F27'),
  },
  darkStyleLabels: { main: 'Main', calm: 'Calm' },
  lightStyleLabels: { main: 'Main', calm: 'Calm' },
  ...extra,
});

describe('colorStyles', () => {
  it('lists the active scheme first as the default, with labels, and writes rules for the others only', () => {
    const dark = colorStyles(config(), 'dark');
    expect(JSON.parse(dark.json)).toEqual({ default: 'main', styles: [{ id: 'main', label: 'Main' }, { id: 'calm', label: 'Calm' }] });
    expect(dark.css).toContain('data-dark-style="calm"');
    expect(dark.css).not.toContain('data-dark-style="main"');
  });

  it('applies a dark style only while the theme is dark, in both ways of being dark', () => {
    const { css } = colorStyles(config(), 'dark');
    expect(css).toContain('@media (prefers-color-scheme: dark) { :root[data-dark-style="calm"]:not([data-theme="light"])');
    expect(css).toContain(':root[data-dark-style="calm"][data-theme="dark"]');
    expect(css).toContain('--bg: #1A1F27');
  });

  it('applies a light style only while the theme is light, and keeps a copy of its colors for the theme picker preview', () => {
    const { css } = colorStyles(config(), 'light');
    expect(css).toContain(':root[data-light-style="calm"][data-theme="light"]');
    expect(css).toContain('@media (prefers-color-scheme: light) { :root[data-light-style="calm"]:not([data-theme])');
    expect(css).toContain(':root[data-light-style="calm"] { --preview-light-bg: #EEF2F7');
    expect(css).not.toContain('data-dark-style');
  });

  it("resets a component colour the default has and the style lacks, so the default's does not leak in", () => {
    expect(colorStyles(config(), 'dark').css).toContain('--component-topbar-bg: initial; --component-topbar-fg: initial;');
    expect(colorStyles(config(), 'light').css).toContain('--component-create-button-bg: initial;');
  });

  it("does not reset a component the style sets itself", () => {
    const withOwn = config();
    withOwn.colorSchemes.calmdark = { ...palette('#1A1F27'), components: { topbar: { bg: '#111111' } } };
    const { css } = colorStyles(withOwn, 'dark');
    expect(css).toContain('--component-topbar-bg: #111111');
    expect(css).not.toContain('--component-topbar-bg: initial');
  });

  it('names the real scheme when one of its colours is invalid', () => {
    const broken = config();
    broken.colorSchemes.calmdark = { ...palette('#12') };
    expect(() => colorStyles(broken, 'dark')).toThrow(/calm/);
  });

  it('leaves a label containing a pattern such as "$&" as written, and never lets one end the script tag', () => {
    const json = colorStyles(config({ darkStyleLabels: { calm: 'Cost$&</script>' } }), 'dark').json;
    expect(json).not.toContain('</script>');
    expect(JSON.parse(json).styles[1].label).toBe('Cost$&</script>');
  });
});
