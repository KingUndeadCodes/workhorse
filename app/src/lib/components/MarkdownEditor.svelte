<script lang="ts">
  // A plain textarea plus a toolbar that inserts markdown syntax at the cursor/selection —
  // "rich text editing" without a WYSIWYG editor or new content format. What's typed is
  // still sanitized markdown, rendered the same way everywhere else (see renderMarkdown).
  // Styled after Jira's field editor (toolbar + body + word-count footer + Submit/Cancel),
  // minus the parts that don't map onto plain markdown: undo/redo (the browser's own
  // Ctrl/Cmd+Z already works inside the textarea), heading levels, and text color (no
  // markdown equivalent without inventing an inline-HTML extension).
  import Icon from './Icon.svelte';
  import Avatar from './Avatar.svelte';
  import { displayName, type Mentionable } from '../util';
  import { t, tn } from '../i18n';
  import { EMOJI } from '../emoji';

  // `autocorrect` is WebKit/Safari-only and isn't part of Svelte's HTMLAttributes typings for
  // <textarea> (unlike spellcheck/autocapitalize/autocomplete, which are standard and set
  // directly in the markup below) — set imperatively instead of erroring svelte-check.
  function noAutocorrect(node: HTMLTextAreaElement) {
    node.setAttribute('autocorrect', 'off');
  }

  export let value = '';
  export let placeholder = '';
  export let rows = 4;
  export let autofocus = false;
  export let submitLabel = 'Submit';
  export let showCancel = false;
  export let submitting = false;
  export let disabled = false;
  export let onSubmit: () => void = () => {};
  export let onCancel: () => void = () => {};
  /** Users offered by the "@" mention autocomplete — omit to disable mentions entirely. */
  export let mentionUsers: Mentionable[] = [];

  let textarea: HTMLTextAreaElement;
  let dropdownEl: HTMLDivElement | undefined;

  // --- @mention autocomplete ---
  let mentionStart = -1;
  let mentionQuery: string | null = null;
  /** What the open menu offers: people after an "@", or emoji after a ":" and two letters (`:ap` -> 🍎 apple). */
  type Suggestion = { kind: 'user'; id: string; user: Mentionable } | { kind: 'emoji'; id: string; name: string; char: string };
  let mentionMatches: Suggestion[] = [];
  let mentionActiveIndex = 0;
  /** Where the "@" the person dismissed with Escape sits, so the menu stays closed for that mention instead of reopening on the next key event. */
  let dismissedStart = -1;

  /** Emoji whose name starts with, then contains, what has been typed after the ":". */
  function emojiMatches(q: string): Suggestion[] {
    const names = Object.keys(EMOJI);
    const found = [...names.filter((n) => n.startsWith(q)), ...names.filter((n) => !n.startsWith(q) && n.includes(q))];
    return found.map((name) => ({ kind: 'emoji', id: `emoji:${name}`, name, char: EMOJI[name] }));
  }

  /** Looks for an in-progress "@word" or ":word" run ending at the cursor and, if found, computes the matching suggestions. */
  function updateMentionState() {
    if (!textarea) {
      mentionQuery = null;
      return;
    }
    const cursor = textarea.selectionStart;
    const before = value.slice(0, cursor);
    const mention = mentionUsers.length > 0 ? before.match(/(?:^|\s)@([^\s@]*)$/) : null;
    const emoji = mention ? null : before.match(/(?:^|\s):([a-z0-9_+-]{2,})$/i);
    const match = mention ?? emoji;
    if (!match) {
      mentionQuery = null;
      dismissedStart = -1;
      return;
    }
    const start = cursor - match[1].length - 1;
    if (start === dismissedStart) {
      mentionQuery = null;
      return;
    }
    mentionQuery = match[1];
    mentionStart = start;
    const q = mentionQuery.toLowerCase();
    mentionMatches = mention
      ? mentionUsers.filter((u) => u.displayName.toLowerCase().includes(q)).map((user) => ({ kind: 'user', id: user.id, user }))
      : emojiMatches(q);
    mentionActiveIndex = 0;
  }

  function selectMention(choice: Suggestion) {
    if (mentionQuery === null || !textarea) return;
    const cursor = textarea.selectionStart;
    // The emoji is stored as its shortcode, which renderMarkdown turns into the picture, so the text stays plain and portable.
    const insertion = choice.kind === 'user' ? `@${choice.user.displayName} ` : `:${choice.name}: `;
    value = value.slice(0, mentionStart) + insertion + value.slice(cursor);
    const newCursor = mentionStart + insertion.length;
    mentionQuery = null;
    requestAnimationFrame(() => {
      if (!textarea) return; // the editor was closed within the frame
      textarea.focus();
      textarea.setSelectionRange(newCursor, newCursor);
    });
  }

  /** Keeps the highlighted option in view when arrowing past the edge of the scrollable dropdown. */
  function scrollActiveMentionIntoView() {
    requestAnimationFrame(() => {
      dropdownEl?.querySelector('.mention-option.active')?.scrollIntoView({ block: 'nearest' });
    });
  }

  /** Keys `handleMentionKeydown` fully handles itself — the keyup handler must not re-run
      `updateMentionState()` for these, or it would immediately reset `mentionActiveIndex` back
      to 0 and undo the navigation. */
  const MENTION_NAV_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape']);

  function handleMentionKeyup(e: KeyboardEvent) {
    // Releasing Escape must not re-run the lookup: the "@word" is still before the cursor, so it would reopen the menu the
    // keydown just closed, which is why it only seemed to go away while the key was held down.
    if (e.key === 'Escape' || (mentionQuery !== null && MENTION_NAV_KEYS.has(e.key))) return;
    updateMentionState();
  }

  function handleMentionKeydown(e: KeyboardEvent) {
    if (mentionQuery === null || mentionMatches.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      mentionActiveIndex = (mentionActiveIndex + 1) % mentionMatches.length;
      scrollActiveMentionIntoView();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      mentionActiveIndex = (mentionActiveIndex - 1 + mentionMatches.length) % mentionMatches.length;
      scrollActiveMentionIntoView();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      selectMention(mentionMatches[mentionActiveIndex]);
    } else if (e.key === 'Escape') {
      e.preventDefault(); // the menu takes this Escape; it must not also close the ticket behind it
      dismissedStart = mentionStart;
      mentionQuery = null;
    }
  }

  interface FormatButton {
    key: string;
    icon: string;
    titleKey: string;
  }

  const buttons: FormatButton[] = [
    { key: 'bold', icon: 'bold', titleKey: 'markdownEditor.boldTitle' },
    { key: 'italic', icon: 'italic', titleKey: 'markdownEditor.italicTitle' },
    { key: 'code', icon: 'code', titleKey: 'markdownEditor.codeTitle' },
    { key: 'link', icon: 'link', titleKey: 'markdownEditor.linkTitle' },
    { key: 'list', icon: 'list', titleKey: 'markdownEditor.listTitle' },
    { key: 'quote', icon: 'quote', titleKey: 'markdownEditor.quoteTitle' },
  ];

  $: wordCount = value.trim() ? value.trim().split(/\s+/).length : 0;

  /** Wraps the current selection (or inserts a placeholder) in `before`/`after`, then restores focus and re-selects the wrapped text. */
  function wrap(before: string, after: string, placeholderText: string) {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = value.slice(start, end) || placeholderText;
    value = value.slice(0, start) + before + selected + after + value.slice(end);
    const selectFrom = start + before.length;
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(selectFrom, selectFrom + selected.length);
    });
  }

  /** Prepends `prefix` to the line the cursor is on. */
  function linePrefix(prefix: string) {
    const start = textarea.selectionStart;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    value = value.slice(0, lineStart) + prefix + value.slice(lineStart);
    const cursor = start + prefix.length;
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(cursor, cursor);
    });
  }

  function applyFormat(key: string) {
    switch (key) {
      case 'bold':
        wrap('**', '**', $t('markdownEditor.boldPlaceholder'));
        break;
      case 'italic':
        wrap('_', '_', $t('markdownEditor.italicPlaceholder'));
        break;
      case 'code':
        wrap('`', '`', $t('markdownEditor.codePlaceholder'));
        break;
      case 'link':
        wrap('[', '](url)', $t('markdownEditor.linkPlaceholder'));
        break;
      case 'list':
        linePrefix('- ');
        break;
      case 'quote':
        linePrefix('> ');
        break;
    }
  }
</script>

<div class="wrap">
  <div class="editor">
    <div class="toolbar">
      {#each buttons as b (b.key)}
        <!-- preventDefault on mousedown, not just click: without it the textarea blurs
             before the click handler below ever runs, which used to tear the editor down
             on save-on-blur — kept even now that saving is explicit, since losing the
             selection mid-format is still a bad click. -->
        <button type="button" title={$t(b.titleKey)} aria-label={$t(b.titleKey)} on:mousedown|preventDefault on:click={() => applyFormat(b.key)}><Icon name={b.icon} size={13} /></button>
      {/each}
    </div>
    <div class="textarea-wrap">
      <!-- svelte-ignore a11y-autofocus -->
      <textarea
        bind:this={textarea}
        bind:value
        {rows}
        {placeholder}
        aria-label={placeholder || submitLabel}
        {autofocus}
        spellcheck="false"
        autocapitalize="off"
        autocomplete="off"
        use:noAutocorrect
        on:input={updateMentionState}
        on:keyup={handleMentionKeyup}
        on:blur={() => (mentionQuery = null)}
        on:keydown={handleMentionKeydown}
        on:keydown
      ></textarea>
      {#if mentionQuery !== null && mentionMatches.length > 0}
        <!-- mousedown on the list itself (its scrollbar) must not move focus off the textarea, or the blur closes the menu. -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="mention-dropdown" bind:this={dropdownEl} on:mousedown={(e) => e.target === e.currentTarget && e.preventDefault()}>
          {#each mentionMatches as m, i (m.id)}
            <button
              type="button"
              class="mention-option"
              class:active={i === mentionActiveIndex}
              on:mousedown|preventDefault={() => selectMention(m)}
            >
              {#if m.kind === 'user'}
                <Avatar userId={m.user.id} name={displayName(m.user)} kind={m.user.kind} size={16} />
                {#if m.user.kind === 'agent'}<Icon name="robot" size={11} />{/if}{displayName(m.user)}
              {:else}
                <span class="emoji-char" aria-hidden="true">{m.char}</span>:{m.name}:
              {/if}
            </button>
          {/each}
        </div>
      {/if}
    </div>
    <div class="footer">
      <span>{$t('markdownEditor.markdownSupported')}</span>
      <span>{$tn('markdownEditor.wordCount', wordCount)}</span>
    </div>
  </div>
  <div class="actions">
    <button type="button" class="btn primary" disabled={disabled || submitting} on:click={onSubmit}>{submitting ? `${submitLabel}…` : submitLabel}</button>
    {#if showCancel}<button type="button" class="btn ghost" on:click={onCancel}>{$t('common.cancel')}</button>{/if}
  </div>
</div>

<style>
  .wrap { display: flex; flex-direction: column; gap: 10px; }
  .editor { border: 1px solid var(--border); border-radius: var(--r-md); background: var(--surface-2); overflow: hidden; }
  .editor:has(textarea:focus-visible) { outline: 2px solid var(--accent); outline-offset: 1px; }
  .toolbar { display: flex; gap: 2px; padding: 6px 8px; border-bottom: 1px solid var(--border); background: var(--surface-sunken); }
  .toolbar button { width: 26px; height: 24px; display: flex; align-items: center; justify-content: center; border-radius: var(--r-sm); color: var(--text-3); }
  .toolbar button:hover { background: var(--surface); color: var(--text); }
  textarea {
    width: 100%; font: inherit; font-size: var(--fs-sm); color: var(--text); line-height: 1.6; resize: vertical;
    background: none; border: none; padding: 10px; outline: none; display: block;
  }
  textarea::placeholder { color: var(--text-3); }
  .textarea-wrap { position: relative; }
  .mention-dropdown {
    position: absolute; top: 4px; left: 10px; z-index: 15; min-width: 180px; max-width: 260px; max-height: 200px; overscroll-behavior: contain;
    background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); padding: 4px;
    box-shadow: var(--shadow-lg); display: flex; flex-direction: column; overflow-y: auto;
  }
  .mention-option {
    display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; font-size: var(--fs-sm);
    color: var(--text); padding: 6px 8px; border-radius: var(--r-md);
  }
  .emoji-char { width: 16px; text-align: center; }
  .mention-option:hover, .mention-option.active { background: var(--surface-2); }
  .footer { display: flex; justify-content: space-between; padding: 5px 10px; border-top: 1px solid var(--border); font-size: var(--fs-xs); color: var(--text-3); }
  .actions { display: flex; gap: 8px; }

  @media (max-width: 640px) {
    /* Toolbar icons and Submit/Cancel were sized for a mouse cursor (26x24 buttons) — grown
       toward the ~40px tap-target minimum so formatting a reply from a phone doesn't mean
       repeatedly missing the bold/italic/etc buttons. */
    .toolbar { padding: 4px 6px; gap: 4px; }
    .toolbar button { width: 34px; height: 34px; }
    textarea { font-size: var(--fs-lg); padding: 12px 10px; }
    .footer { font-size: var(--fs-xs); padding: 7px 10px; }
    .actions { gap: 10px; }
  }
</style>
