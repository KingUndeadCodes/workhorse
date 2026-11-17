import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// server/src/domain.ts has to re-export every runtime value (const, function, class) from domain/ by name: under tsx a plain
// `export *` chain drops them, so a missing line crashes the real server at startup while vitest (which resolves modules
// differently) keeps passing. This reads the files instead, so a forgotten re-export fails here.
const DOMAIN_DIR = resolve(__dirname, '../../domain');
const SERVER_DOMAIN = readFileSync(resolve(__dirname, '../src/domain.ts'), 'utf8');

function runtimeExports(): { file: string; name: string }[] {
  const out: { file: string; name: string }[] = [];
  for (const file of readdirSync(DOMAIN_DIR).filter((f) => f.endsWith('.ts') && f !== 'index.ts')) {
    const text = readFileSync(join(DOMAIN_DIR, file), 'utf8');
    for (const m of text.matchAll(/^export (?:const|function|class|enum) (\w+)/gm)) out.push({ file, name: m[1] });
  }
  return out;
}

describe('server/src/domain.ts', () => {
  it('re-exports by name every runtime value that domain/ defines', () => {
    const missing = runtimeExports().filter(({ name }) => !new RegExp(`export\\s*\\{[^}]*\\b${name}\\b[^}]*\\}`).test(SERVER_DOMAIN));
    expect(missing).toEqual([]);
  });
});
