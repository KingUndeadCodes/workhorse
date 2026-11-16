<script context="module" lang="ts">
  import type { Comment } from '$domain';

  // One CommentThread instance is mounted per comment in the tree (recursive via
  // <svelte:self>), and every instance is handed the same `allComments` array reference. Without
  // this cache, each instance independently re-filters that whole array (once for its own
  // `children`, again inside `countDescendants`'s own recursion), which is O(N) work per node —
  // O(N^2) total across a thread with N comments, redone on every reactive tick that touches
  // `allComments` even when the change is unrelated to a given node's subtree. Keyed by the
  // array's own identity (a WeakMap, so it's dropped once that array is replaced) so every
  // instance sharing the same `allComments` reference reuses one O(N) grouping pass instead of
  // paying for its own.
  const childrenByParentCache = new WeakMap<Comment[], Map<string, Comment[]>>();
  function getChildrenByParent(allComments: Comment[]): Map<string, Comment[]> {
    const cached = childrenByParentCache.get(allComments);
    if (cached) return cached;
    const map = new Map<string, Comment[]>();
    for (const c of allComments) {
      if (!c.parentCommentId) continue;
      const siblings = map.get(c.parentCommentId);
      if (siblings) siblings.push(c);
      else map.set(c.parentCommentId, [c]);
    }
    childrenByParentCache.set(allComments, map);
    return map;
  }
</script>

<script lang="ts">
  // Recursive: a comment plus every reply beneath it, nested to any depth (a reply can
  // itself be replied to). Renders itself again via <svelte:self> for each child, so the
  // whole tree is just this component repeated with `depth` incremented.
  import Avatar from './Avatar.svelte';
  import { profileTrigger } from '../actions/profileTrigger';
  import Icon from './Icon.svelte';
  import MarkdownEditor from './MarkdownEditor.svelte';
  import { displayName, formatRelativeDate } from '../util';
  import { renderMarkdown } from '../markdown';
  import { lineNumbers } from '../actions/lineNumbers';
  import { isMobile } from '../stores/viewport';
  import { locale, t, tn } from '../i18n';
  import type { User } from '$domain';

  export let comment: Comment;
  export let allComments: Comment[];
  export let users: User[];
  export let currentUserId: string | undefined;
  export let depth = 0;
  /**
   * Depth within the currently-visible "page" of the thread — distinct from `depth` (which
   * keeps counting up forever, for indent). Resets to 0 whenever a "Continue thread" stub is
   * expanded, so replies only ever render 4 levels at a time no matter how deep the underlying
   * thread actually goes; see `MAX_WINDOW_DEPTH` below.
   */
  export let windowDepth = 0;
  export let replyingToId: string | null;
  export let draftReply: string;
  export let submittingReply: boolean;
  export let onStartReply: (id: string) => void;
  export let onCancelReply: () => void;
  export let onSubmitReply: () => void;
  export let onEditComment: (commentId: string, body: string) => Promise<void>;
  export let onDeleteComment: (commentId: string) => Promise<void>;

  $: commentHtml = renderMarkdown(comment.body.plainText, users);
  $: author = users.find((u) => u.id === comment.authorId);
  $: childrenByParent = getChildrenByParent(allComments);
  $: children = [...(childrenByParent.get(comment.id) ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  // Indentation is capped, not unbounded — a very deep thread should still stay readable
  // rather than squeezing itself into a sliver on the right edge of the drawer. The per-level
  // pixel amount lives in CSS (see --depth below), not here, so the mobile breakpoint can use a
  // tighter indent on narrow screens without this needing to know the viewport width.
  $: depthLevel = Math.min(depth, 4);

  /** Every reply under this comment, however deep — the count shown on a collapsed thread, same idea as Reddit's "[+] N children" stub. */
  function countDescendants(commentId: string, map: Map<string, Comment[]>): number {
    const direct = map.get(commentId) ?? [];
    return direct.length + direct.reduce((sum, c) => sum + countDescendants(c.id, map), 0);
  }
  $: descendantCount = countDescendants(comment.id, childrenByParent);

  // Collapsing a comment hides its body, actions, and every reply beneath it, leaving just the
  // meta line — for a user who wants to skim past one specific sub-conversation. Local to this
  // instance on purpose: collapsing one subtree shouldn't affect sibling threads, and there's
  // no reason to persist it server-side.
  let collapsed = false;

  // Only 4 levels of a thread are ever mounted at once — past that, children are replaced by a
  // "Continue thread" stub instead of being rendered (not just visually hidden). A reply chain
  // that goes 15 deep would otherwise mean 15 levels of DOM, markdown rendering, and shrinking
  // indent all at once; this caps the cost the same way pagination would, just keyed on depth
  // instead of comment count. Expanding a stub only re-opens *its* branch, starting a fresh
  // 4-level window from there — sibling branches and everything above stay exactly as they were.
  const MAX_WINDOW_DEPTH = 4;
  let continued = false;
  $: atWindowEdge = windowDepth + 1 >= MAX_WINDOW_DEPTH && !continued;

  // On mobile every comment's replies start hidden behind a "Show N replies" tap, same shape
  // as the "Continue thread" stub above but user-initiated rather than depth-triggered — a
  // thread with several replies at every level otherwise dumps the whole conversation on
  // screen at once, which reads fine on a wide desktop drawer but buries the top-level comment
  // a mobile reader actually opened the thread for. Desktop is unaffected: `$isMobile` gates
  // this off entirely there, so children always render immediately like before.
  let repliesRevealed = false;
  function revealRepliesAndReply() {
    repliesRevealed = true;
    onStartReply(comment.id);
  }

  let editing = false;
  let editDraft = '';
  let submittingEdit = false;
  let deleting = false;

  async function handleDelete() {
    if (deleting) return;
    const hasReplies = allComments.some((c) => c.parentCommentId === comment.id);
    const message = hasReplies ? $t('commentThread.deleteConfirmWithReplies') : $t('commentThread.deleteConfirm');
    if (!confirm(message)) return;
    deleting = true;
    try {
      await onDeleteComment(comment.id);
    } finally {
      deleting = false;
    }
  }

  function startEdit() {
    editDraft = comment.body.plainText;
    editing = true;
  }

  function cancelEdit() {
    editing = false;
  }

  async function submitEdit() {
    if (!editDraft.trim() || submittingEdit) return;
    submittingEdit = true;
    try {
      await onEditComment(comment.id, editDraft.trim());
      editing = false;
    } finally {
      submittingEdit = false;
    }
  }
</script>

{#if author}
  <div class="comment" style="--depth:{depthLevel}">
    <span class="profile-link" use:profileTrigger={author.id}><Avatar userId={author.id} name={displayName(author)} avatarUrl={author.avatarUrl} kind={author.kind} size={depth === 0 ? 26 : 22} /></span>
    <div class="comment-body">
      <button type="button" class="comment-meta" on:click={() => (collapsed = !collapsed)} aria-expanded={!collapsed}>
        <Icon name={collapsed ? 'chevron' : 'chevdown'} size={9} />
        <span class="comment-name">{#if author.kind === 'agent'}<Icon name="robot" size={11} />{/if}{displayName(author)}</span>
        <span class="comment-time">{formatRelativeDate(comment.createdAt, $t, $tn, $locale)}</span>
        {#if comment.editedAt}<span class="comment-edited">{$t('commentThread.edited')}</span>{/if}
        {#if collapsed}<span class="comment-collapsed-count">{$tn('commentThread.repliesHidden', descendantCount)}</span>{/if}
      </button>

      {#if collapsed}
        <!-- Body, actions, and every reply beneath this comment stay unmounted while
             collapsed — not just visually hidden — so a long-collapsed thread doesn't pay for
             rendering (or fetching) content nobody's looking at. -->
      {:else if editing}
        <div class="edit-composer">
          <MarkdownEditor
            bind:value={editDraft}
            rows={3}
            autofocus
            submitLabel={$t('common.save')}
            showCancel
            disabled={!editDraft.trim()}
            submitting={submittingEdit}
            onSubmit={submitEdit}
            onCancel={cancelEdit}
            mentionUsers={users}
          />
        </div>
      {:else}
        <div class="comment-text markdown" use:lineNumbers={commentHtml}>{@html commentHtml}</div>
        <div class="comment-actions">
          <button class="reply-btn" on:click={revealRepliesAndReply}><Icon name="reply" size={12} />{$t('commentThread.reply')}</button>
          {#if comment.authorId === currentUserId}
            <button class="reply-btn" on:click={startEdit}><Icon name="pencil" size={12} />{$t('commentThread.edit')}</button>
            <button class="reply-btn" on:click={handleDelete} disabled={deleting}><Icon name="trash" size={12} />{deleting ? $t('commentThread.deleting') : $t('commentThread.delete')}</button>
          {/if}
        </div>
      {/if}

      {#if !collapsed}
        {#if replyingToId === comment.id}
          <div class="reply-composer">
            <MarkdownEditor
              bind:value={draftReply}
              rows={2}
              autofocus
              placeholder={$t('commentThread.replyPlaceholder')}
              submitLabel={$t('commentThread.replyButton')}
              showCancel
              disabled={!draftReply.trim()}
              submitting={submittingReply}
              onSubmit={onSubmitReply}
              onCancel={onCancelReply}
              mentionUsers={users}
            />
          </div>
        {/if}

        {#if children.length > 0 && atWindowEdge}
          <button type="button" class="continue-thread" on:click={() => (continued = true)} aria-expanded="false">
            <Icon name="chevron" size={9} />
            {$tn('commentThread.continueThread', children.length)}
          </button>
        {:else if children.length > 0 && $isMobile && !repliesRevealed}
          <button type="button" class="continue-thread" on:click={() => (repliesRevealed = true)} aria-expanded="false">
            <Icon name="chevron" size={9} />
            {$tn('commentThread.showReplies', children.length)}
          </button>
        {:else}
          {#each children as child (child.id)}
            <svelte:self
              comment={child}
              {allComments}
              {users}
              {currentUserId}
              depth={depth + 1}
              windowDepth={continued ? 0 : windowDepth + 1}
              {replyingToId}
              bind:draftReply
              {submittingReply}
              {onStartReply}
              {onCancelReply}
              {onSubmitReply}
              {onEditComment}
              {onDeleteComment}
            />
          {/each}
        {/if}
      {/if}
    </div>
  </div>
{/if}

<style>
  .profile-link { display: inline-flex; align-items: center; gap: inherit; cursor: pointer; border-radius: var(--r-md); }
  .profile-link:hover { text-decoration: underline; text-decoration-color: var(--text-3); text-underline-offset: 3px; }
  .profile-link:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .comment { display: flex; gap: 9px; margin-top: 14px; margin-left: calc(var(--depth) * 22px); }
  .comment-body { flex: 1; min-width: 0; }
  /* The row is as tall as the whole thread (replies nest inside the body), so the avatar's wrapper must not stretch
     to it — a stretched wrapper centres the avatar halfway down the thread. */
  .comment > .profile-link { align-self: flex-start; flex: 0 0 auto; }
  .comment-meta {
    display: flex; align-items: baseline; gap: 7px; margin-bottom: 3px;
    width: 100%; text-align: left; font: inherit; color: inherit; cursor: pointer; border-radius: var(--r-sm);
  }
  .comment-meta:hover { background: var(--surface-2); }
  .comment-meta :global(svg:first-child) { color: var(--text-3); flex: 0 0 auto; }
  .comment-collapsed-count { font-size: var(--fs-xs); color: var(--text-3); font-style: italic; }
  .comment-name { display: inline-flex; align-items: center; gap: 4px; font-size: var(--fs-sm); font-weight: 600; color: var(--text); }
  .comment-name :global(svg) { color: var(--agent-accent); }
  .comment-time { font-size: var(--fs-xs); color: var(--text-3); }
  .comment-text { margin: 0; }
  .comment-edited { font-size: var(--fs-xs); color: var(--text-3); font-style: italic; }
  .comment-actions { display: flex; gap: 12px; margin-top: 4px; }
  .reply-btn { display: flex; align-items: center; gap: 4px; font-size: var(--fs-xs); font-weight: 600; color: var(--text-3); }
  .reply-btn:hover { color: var(--text-2); }
  .continue-thread {
    display: flex; align-items: center; gap: 4px; margin-top: 10px; padding: 4px 8px;
    font-size: var(--fs-xs); font-weight: 600; color: var(--accent-strong); border-radius: var(--r-sm);
  }
  .continue-thread:hover { background: var(--accent-soft); }
  .reply-composer, .edit-composer { margin-top: 10px; }

  @media (max-width: 640px) {
    /* Nesting still needs to read as nesting, but 22px/level eats too much of a ~375px
       viewport by depth 3-4, squeezing body text into a sliver — tighter per-level indent
       than desktop, capped the same way via --depth. */
    .comment { gap: 8px; margin-left: calc(var(--depth) * 12px); }
    .comment-name { font-size: var(--fs-md); }
    .comment-time, .comment-collapsed-count, .comment-edited { font-size: var(--fs-sm); }
    /* The whole meta row is the collapse toggle — give it real tap height instead of
       hugging the text, same idea as the reply/edit/delete row below. */
    .comment-meta { padding: 6px 4px; margin: 0 0 2px -4px; }
    /* Reply/Edit/Delete were a row of small text links sized for a mouse — widened gap and
       padding so adjacent actions don't get mistapped on a touchscreen. */
    .comment-actions { gap: 18px; }
    .reply-btn { font-size: var(--fs-sm); padding: 8px 2px; }
    .continue-thread { padding: 8px 10px; font-size: var(--fs-sm); }
  }
</style>
