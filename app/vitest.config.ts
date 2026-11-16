import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';
import path from 'path';

// Standalone (not merged with vite.config.ts) on purpose: that file's plugins rewrite index.html and
// scan locales at build time, neither of which tests need. jsdom supplies localStorage/window for the
// stores, and DOMPurify for renderMarkdown. The Svelte plugin lets component tests import `.svelte`
// files; `conditions: ['browser']` makes `svelte` resolve to its client build, which is what `mount` needs.
export default defineConfig({
  plugins: [svelte()],
  resolve: { alias: { $domain: path.resolve(__dirname, '../domain') }, conditions: ['browser'] },
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.ts'],
    setupFiles: ['./test/setup.ts'],
    coverage: { provider: 'v8', include: ['src/**/*.ts', 'src/**/*.svelte'], exclude: ['src/main.ts'], reporter: ['text', 'html'] },
  },
});
