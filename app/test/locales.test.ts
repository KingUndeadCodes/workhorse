import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SUPPORTED_LOCALES } from '../src/lib/i18n';

// Automates the "Verifying a locale file" checklist in this directory's README. Empty strings are
// deliberately allowed everywhere: they are the documented "not translated yet" scaffold that falls
// back to English at runtime, so a partially translated locale is valid — a *missing* key, an
// orphaned key, a mismatched placeholder, or an impossible plural form is not.
// Vitest runs from app/ (see vitest.config.ts); import.meta.url isn't a file: URL under jsdom, so resolve from cwd.
const LOCALES_DIR = resolve(process.cwd(), 'src/lib/i18n/locales');
const PLURAL_CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'];

type Dict = { [key: string]: string | Dict };
const load = (id: string): Dict => JSON.parse(readFileSync(join(LOCALES_DIR, `${id}.json`), 'utf8'));

const isPluralForms = (v: unknown): v is Record<string, string> =>
  typeof v === 'object' && v !== null && Object.keys(v).length > 0 && Object.keys(v).every((k) => PLURAL_CATEGORIES.includes(k));

/** dotted path -> leaf (a string, or a plural-forms object); namespaces are recursed into. */
function leaves(dict: Dict, prefix = ''): Map<string, string | Record<string, string>> {
  const out = new Map<string, string | Record<string, string>>();
  for (const [key, value] of Object.entries(dict)) {
    const path = prefix + key;
    if (typeof value === 'string' || isPluralForms(value)) out.set(path, value as string | Record<string, string>);
    else leaves(value as Dict, `${path}.`).forEach((v, k) => out.set(k, v));
  }
  return out;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const strings = (leaf: string | Record<string, string>) => (typeof leaf === 'string' ? [leaf] : Object.values(leaf));

const en = leaves(load('en'));
const otherIds = SUPPORTED_LOCALES.map((l) => l.id).filter((id) => id !== 'en');

describe('locale registry', () => {
  it('every locales/*.json file is registered in SUPPORTED_LOCALES, and vice versa', () => {
    const files = readdirSync(LOCALES_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort();
    expect(files).toEqual(SUPPORTED_LOCALES.map((l) => l.id).sort());
  });

  it('en is the source of truth: no empty strings, so the English fallback is never blank', () => {
    const empty = [...en].filter(([, leaf]) => strings(leaf).some((s) => !s.trim())).map(([path]) => path);
    expect(empty).toEqual([]);
  });
});

describe.each(otherIds)('locale "%s" mirrors en.json', (id) => {
  const locale = leaves(load(id));

  it('has every key en.json has (no missing keys)', () => {
    const missing = [...en.keys()].filter((path) => !locale.has(path));
    expect(missing).toEqual([]);
  });

  it('has no keys en.json lacks (no orphans from a renamed/removed string)', () => {
    const orphans = [...locale.keys()].filter((path) => !en.has(path));
    expect(orphans).toEqual([]);
  });

  it('uses the same leaf kind as en: a plain string stays a string, plural forms stay plural forms', () => {
    const mismatched = [...locale].filter(([path, leaf]) => en.has(path) && typeof leaf !== typeof en.get(path)).map(([path]) => path);
    expect(mismatched).toEqual([]);
  });

  it('keeps every {placeholder} the English string has, and adds none', () => {
    const problems: string[] = [];
    for (const [path, leaf] of locale) {
      const english = en.get(path);
      if (english === undefined) continue;
      if (typeof leaf === 'string' && typeof english === 'string') {
        if (leaf && placeholders(leaf).join() !== placeholders(english).join()) problems.push(`${path}: {${placeholders(english)}} -> {${placeholders(leaf)}}`);
      } else if (typeof leaf === 'object' && typeof english === 'object') {
        // Plural forms: {count} is always supplied by tn(), so only the *other* placeholders must agree, form by form.
        const expected = placeholders(english.other ?? Object.values(english)[0]).filter((p) => p !== 'count').join();
        for (const [category, text] of Object.entries(leaf)) {
          if (text && placeholders(text).filter((p) => p !== 'count').join() !== expected) problems.push(`${path}.${category}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('plural entries use only categories this language has, and include "other" once translated', () => {
    const valid = new Set(new Intl.PluralRules(id).resolvedOptions().pluralCategories);
    const problems: string[] = [];
    for (const [path, leaf] of locale) {
      if (typeof leaf !== 'object') continue;
      const translated = Object.entries(leaf).filter(([, text]) => text);
      if (translated.length === 0) continue; // all-empty scaffold
      for (const [category] of translated) if (!valid.has(category as Intl.LDMLPluralRule)) problems.push(`${path}: "${category}" is not a plural category of ${id}`);
      if (!leaf.other) problems.push(`${path}: missing "other"`);
    }
    expect(problems).toEqual([]);
  });
});

describe('keys used in code', () => {
  // A key written as a plain string literal in `$t('…')`/`tn('…')` must exist in the English file: a typo or a forgotten
  // addition otherwise shows the raw key on screen (the parity checks above only compare the locale files to each other).
  function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = join(dir, e.name);
      return e.isDirectory() ? sourceFiles(p) : /\.(svelte|ts)$/.test(e.name) ? [p] : [];
    });
  }

  it('exist in en.json', () => {
    const en = leaves(load('en'));
    const known = new Set(en.keys());
    const missing: string[] = [];
    for (const file of sourceFiles(resolve(process.cwd(), 'src'))) {
      // Doc comments quote example keys; only code counts.
      const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      for (const m of text.matchAll(/(?:\$t|\bt|\btn)\(\s*'([a-zA-Z][\w.]*\.[\w.]+)'/g)) {
        if (!known.has(m[1])) missing.push(`${file.replace(process.cwd() + '/', '')}: ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });
  // The reverse of the check above: a string nobody asks for is dead weight in all eight locale files (and in every
  // translator's queue). A key counts as used when it appears as a quoted literal anywhere in src/, or when a key built at
  // run time matches it: `t(\`automations.op.${OP_KEYS[op]}\`)` covers every key one segment below `automations.op.`, and
  // `'settings.tabs.' + id` likewise. Comments do not count, so a doc comment quoting a key does not keep it alive.
  const DOTTED_VALUES = ['agentForm.eventTypes.', 'automations.trigger.', 'projectSettings.colorNames.'];
  it('every en.json key is used somewhere in the code', () => {
    // `(?<![\w/])` so `accept="image/*"` is not taken for the start of a comment that swallows the markup after it.
    const texts = sourceFiles(resolve(process.cwd(), 'src')).map((file) =>
      readFileSync(file, 'utf8').replace(/(?<![\w/'"])\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''),
    );
    const code = texts.join('\n');
    const escape = (lit: string) => lit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const dynamic: RegExp[] = [];
    for (const m of code.matchAll(/`([A-Za-z][\w.]*\.[^`]*\$\{[^`]*)`/g)) {
      const pieces = m[1].split(/\$\{[^}]*\}/);
      if (!/^[\w.]*$/.test(pieces.join(''))) continue; // not shaped like a key
      // The value filling the hole is one word, except under these prefixes where it is an event type (`issue.created`) or a hex colour.
      const hole = DOTTED_VALUES.some((prefix) => pieces[0] === prefix) ? '[\\w.#-]+' : '[\\w-]+';
      dynamic.push(new RegExp('^' + pieces.map(escape).join(hole) + '$'));
    }
    for (const m of code.matchAll(/['"]([A-Za-z][\w.]*\.)['"]\s*\+/g)) dynamic.push(new RegExp('^' + escape(m[1]) + '[\\w-]+$'));

    const unused = [...leaves(load('en')).keys()].filter((key) => {
      const quoted = new RegExp('[\'"`]' + escape(key) + '[\'"`]');
      return !quoted.test(code) && !dynamic.some((re) => re.test(key));
    });
    expect(unused, 'en.json keys no code asks for: delete them from every locale file (or use them)').toEqual([]);
  });
});
