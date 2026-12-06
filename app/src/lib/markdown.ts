import { Marked } from 'marked';
import hljs from 'highlight.js';
import DOMPurify from 'dompurify';
import { replaceMentions } from '$domain';
import type { Mentionable } from '$domain';
import { EMOJI } from './emoji';

/**
 * Markdown rendering for comments and descriptions. Lives apart from util.ts on purpose: these libraries are
 * large, util.ts is imported by the signed-out landing page, and only the issue drawer and comment threads ever
 * render markdown — so they should travel with the signed-in app, not with every first visit. Don't re-export
 * this from util.ts.
 */

// A private instance, not marked's global one: a fresh instance per evaluation can't accumulate extensions when Vite
// hot-reloads this module in dev.
//
// Fenced code blocks (```js, ```python, ...) are syntax-highlighted with highlight.js, tagging each token with an
// .hljs-* class. No hardcoded theme here — the colors for those classes live in CommentThread.svelte/IssueDrawer.svelte's
// :global(.hljs-*) rules, built from the same --accent/--success/--text-3/etc. tokens as everything else, so highlighted
// code follows the light/dark toggle and color scheme for free.
//
// The line-number gutter (the `lineNumbers` action) can be customised from the fence's info string, after the language:
//   ```js start=10   numbers the first line 10 (any whole number from 0 up)
//   ```js nolines    shows no numbers for this block (`lines=false` means the same, `lines=true` the default)
//   ```js highlight=3,5-7   marks those lines, counted from 1 at the top of the block whatever `start=` says
const MAX_START_LINE = 999_999;
const md = new Marked({ breaks: true, gfm: true });
md.use({
  renderer: {
    code({ text, lang }) {
      const [language = '', ...options] = (lang ?? '').trim().split(/\s+/);
      const code = text.replace(/\n$/, '');
      if (!language) return `<pre><code>${escapeHtml(code)}\n</code></pre>\n`;
      const known = hljs.getLanguage(language) ? language : 'plaintext';
      let attrs = '';
      for (const option of options) {
        const start = /^start=(\d{1,6})$/.exec(option);
        const marked = /^highlight=(\d{1,6}(?:-\d{1,6})?(?:,\d{1,6}(?:-\d{1,6})?){0,49})$/.exec(option);
        if (option === 'nolines' || option === 'lines=false') attrs += ' data-ln-off="true"';
        else if (marked) attrs += ` data-ln-highlight="${marked[1]}"`;
        else if (start && Number(start[1]) <= MAX_START_LINE) attrs += ` data-ln-start-from="${start[1]}"`;
      }
      return `<pre><code class="hljs language-${escapeHtml(language)}"${attrs}>${hljs.highlight(code, { language: known }).value}\n</code></pre>\n`;
    },
  },
});

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// `:apple:` -> 🍎. An inline rule, so the text inside `code` and fenced blocks is never touched; a name that is not in EMOJI
// (a time like 10:30:45, say) is left as typed.
md.use({
  extensions: [
    {
      name: 'emoji',
      level: 'inline',
      start: (src: string) => src.indexOf(':'),
      tokenizer(src: string) {
        const match = /^:([a-z0-9_+-]+):/.exec(src);
        const char = match && Object.hasOwn(EMOJI, match[1]) ? EMOJI[match[1]] : undefined;
        return char ? { type: 'emoji', raw: match![0], text: char } : undefined;
      },
      renderer: (token) => token.text ?? '',
    },
  ],
});


// A link in someone's description or comment must not take the reader out of the app, or hand the new page a way back into it.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  // A task list's checkbox is named by the line it ticks, or a screen reader just says "checkbox".
  if (node.tagName === 'INPUT' && node.getAttribute('type') === 'checkbox') node.setAttribute('aria-label', node.parentElement?.textContent?.trim() ?? '');
  if (node.tagName !== 'A' || !node.hasAttribute('href') || node.getAttribute('href')!.startsWith('#')) return;
  node.setAttribute('target', '_blank');
  node.setAttribute('rel', 'noopener noreferrer');
});

/**
 * Wraps every "@Full Name" occurrence that matches a real workspace user in a `<span>`, so
 * `renderMarkdown` can turn it into a styled mention pill. The match itself — what counts as a
 * mention at all — is `domain/mentions.ts`'s `replaceMentions`, shared with the server's
 * `comment.mentioned` event detection so the two can't drift into recognizing different things
 * as mentions; this function only supplies the HTML the match gets turned into.
 */
function highlightMentions(text: string, users: Mentionable[]): string {
  return replaceMentions(text, users, (name, user) => {
    const cls = user.kind === 'agent' ? 'mention mention-agent' : 'mention';
    // data-profile-user + role/tabindex make the pill open that person's profile card (see ProfileCard.svelte).
    return `<span class="${cls}" data-profile-user="${user.id}" role="button" tabindex="0">@${name}</span>`;
  });
}

/**
 * Renders user-authored markdown (comments, descriptions) to sanitized HTML for `{@html}`.
 * Sanitizing is not optional: markdown allows raw inline HTML, and comment bodies are other
 * users' input — skipping this would be a stored-XSS hole the moment a second person joins.
 * `mentionUsers`, if given, turns any "@Full Name" match into a styled mention span.
 */
export function renderMarkdown(text: string, mentionUsers: Mentionable[] = []): string {
  if (!text.trim()) return '';
  const withMentions = highlightMentions(text, mentionUsers);
  const html = md.parse(withMentions, { async: false }) as string;
  return DOMPurify.sanitize(html);
}
