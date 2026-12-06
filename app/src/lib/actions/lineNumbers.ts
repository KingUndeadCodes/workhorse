import { tick } from 'svelte';
import hljs from 'highlight.js';

type HljsWithLineNumbers = typeof hljs & { lineNumbersBlockSync: (element: HTMLElement, options?: { singleLine?: boolean }) => void };

const MAX_MARKED_LINES = 10_000;

/** `3,5-7` -> {3, 5, 6, 7}, counted from the first line of the block. The text comes from `highlight=` in the fence (checked there). */
function linesToMark(spec: string | undefined): Set<number> {
  const lines = new Set<number>();
  for (const part of (spec ?? '').split(',')) {
    const [from, to = from] = part.split('-').map(Number);
    for (let n = from; n <= to && n - from < MAX_MARKED_LINES; n++) lines.add(n);
  }
  lines.delete(NaN);
  return lines;
}

// highlightjs-line-numbers.js is a classic script, not an ES module — it patches methods onto
// whatever `hljs` it finds on `window` at load time. Static `import` declarations are always
// hoisted above other top-level code (even code written between two imports), so assigning
// `window.hljs` and then statically importing the plugin doesn't reliably run in that order —
// a dynamic `import()` is the only way to guarantee the assignment happens first. Same `hljs`
// instance util.ts's renderMarkdown already highlights code with.
let pluginLoaded: Promise<void> | undefined;
function ensurePluginLoaded(): Promise<void> {
  if (!pluginLoaded) {
    (window as unknown as { hljs: typeof hljs }).hljs = hljs;
    pluginLoaded = import('highlightjs-line-numbers.js').then(() => undefined);
  }
  return pluginLoaded;
}

/**
 * Svelte action: adds a line-number gutter to every highlight.js code block inside `node`,
 * turning each `<code class="hljs">` into a `<table class="hljs-ln">` (see
 * CommentThread.svelte / IssueDrawer.svelte for the `.hljs-ln-*` styling, built from the same
 * theme tokens as the syntax colors). Pass the same HTML string driving the sibling `{@html}`
 * block as this action's parameter — `{@html}` doesn't re-fire actions on its own, so `update`
 * needs a value that actually changes (a new comment, an edit, streamed agent output) to know
 * when to re-scan. `tick()` waits for that `{@html}` update to actually land in the DOM first.
 *
 * Idempotent per DOM node via a data attribute: running the plugin twice on an
 * already-transformed block would re-parse its own `<table>` output as source code and corrupt
 * it, but every real content change replaces the block with a fresh, unmarked one anyway.
 */
export function lineNumbers(node: HTMLElement, _html: string) {
  function run() {
    ensurePluginLoaded().then(() => {
      node.querySelectorAll<HTMLElement>('pre code.hljs').forEach((block) => {
        if (block.dataset.hljsLn) return;
        block.dataset.hljsLn = 'true';
        const marked = linesToMark(block.dataset.lnHighlight);
        // `nolines` only hides the number column (in CSS): the rows are still needed to mark lines. A one-line block gets no
        // gutter from the plugin unless asked, so it is asked when it has a line to mark.
        (hljs as HljsWithLineNumbers).lineNumbersBlockSync(block, marked.size ? { singleLine: true } : undefined);
        block.querySelectorAll('tr').forEach((row, i) => row.classList.toggle('hljs-ln-hl', marked.has(i + 1)));
      });
    });
  }
  tick().then(run);
  return {
    update() {
      tick().then(run);
    },
  };
}
