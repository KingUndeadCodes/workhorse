<script lang="ts">
  import Sidebar from './lib/components/Sidebar.svelte';
  import TopBar from './lib/components/TopBar.svelte';
  import MobileNav from './lib/components/MobileNav.svelte';
  import Board from './lib/components/Board.svelte';
  import MobileBoard from './lib/components/MobileBoard.svelte';
  import Backlog from './lib/components/Backlog.svelte';
  import Settings from './lib/components/Settings.svelte';
  import MyIssuesView from './lib/components/MyIssuesView.svelte';
  import Stats from './lib/components/Stats.svelte';
  import IssueDrawer from './lib/components/IssueDrawer.svelte';
  import ProfileCard from './lib/components/ProfileCard.svelte';
  import Toaster from './lib/components/ui/Toaster.svelte';
  import { currentView, featureFlags, selectedIssueId, teams, workspaceFeatures } from './lib/stores/workspace';
  import { loanEndedBetween } from './lib/util';
  import './markdown.css';
  import { onMount, tick } from 'svelte';
  import { get } from 'svelte/store';
  import { fly } from 'svelte/transition';
  import { dur } from './lib/motion';
  import { isMobile } from './lib/stores/viewport';
  import { t } from './lib/i18n';

  /**
   * The signed-in app's layout. Its own file so App.svelte can load it on demand (see `shellLoad` there): everything
   * imported above — every view, the issue drawer and the markdown libraries behind it — is then fetched only once
   * someone is signed in, not by every visitor to the landing page.
   */

  $: drawerOpen = !!$selectedIssueId && ($currentView === 'board' || $currentView === 'backlog');

  // Who counts as on loan depends on the time, but the teams store only changes when a team does. Touch it when a loan ends,
  // so team search and the Teams tab drop that person without a reload.
  onMount(() => {
    let last = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      if (loanEndedBetween(get(teams), last, now)) teams.update((all) => [...all]);
      last = now;
    }, 30_000);
    return () => clearInterval(timer);
  });

  /** Where the ticket lies over the board (see the media query below), keyboard focus goes into it: the board underneath, which comes first in the page, has cards hidden by it. */
  function focusWhenOverlaid(node: HTMLElement) {
    if (typeof matchMedia === 'function' && matchMedia('(max-width: 1199px)').matches) node.focus({ preventScroll: true });
  }

  // Escape closes the open ticket, unless something nearer to the keypress (a picker, the profile card, a text field) already took it.
  function handleKeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !drawerOpen || e.defaultPrevented) return;
    // A card picked up with the keyboard takes Escape to cancel the move; the board's own handler runs after this one, so look at the card.
    if (document.querySelector('.card.held')) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
    const id = $selectedIssueId;
    $selectedIssueId = null;
    if (id) void tick().then(() => document.getElementById(`issue-card-${id}`)?.focus({ preventScroll: true }));
  }

  // Insights switched off (possibly while it's open) — don't leave the user on a view that no longer exists.
  $: if (!$workspaceFeatures.insights && $currentView === 'stats') currentView.set('board');
  // Same for sprints turned off while looking at the Backlog view.
  $: if (!$featureFlags.sprints && $currentView === 'backlog') currentView.set('board');
</script>

<svelte:window on:keydown={handleKeydown} />

<a href="#main-content" class="skip-link">{$t('app.skipToContent')}</a>
<div class="app">
  <Sidebar />
  <main class="main" id="main-content" tabindex="-1">
    <TopBar />
    {#if $isMobile && drawerOpen}
      <IssueDrawer />
    {:else}
      <div class="content">
        <div class="view">
          {#if $currentView === 'board'}
            {#if $isMobile}<MobileBoard />{:else}<Board />{/if}
          {:else if $currentView === 'backlog'}
            <Backlog />
          {:else if $currentView === 'myIssues'}
            <MyIssuesView />
          {:else if $currentView === 'stats'}
            <Stats />
          {:else}
            <Settings />
          {/if}
        </div>
        {#if drawerOpen}
          <!-- On a desktop the ticket opens beside the board or backlog, which stays where it was; a phone gives it the whole screen (above). -->
          <aside class="drawer-panel" tabindex="-1" use:focusWhenOverlaid aria-label={$t('issueDrawer.panelLabel')} transition:fly={{ x: 48, duration: dur(200) }}>
            <IssueDrawer />
          </aside>
        {/if}
      </div>
    {/if}
  </main>
  <MobileNav />
</div>
<ProfileCard />
<Toaster />

<style>
  .skip-link {
    position: absolute; top: -48px; left: 8px; z-index: 1000;
    background: var(--accent); color: var(--accent-on); font-size: 12.5px; font-weight: 600;
    padding: 10px 16px; border-radius: 6px; transition: top .15s ease;
  }
  .skip-link:focus-visible { top: 8px; }
  .app {
    display: flex;
    height: 100vh;
    width: 100%;
  }
  .main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    background: var(--bg);
  }
  .content { flex: 1; min-height: 0; display: flex; }
  /* The board, backlog and other views are written to fill a column: this keeps them doing so next to the ticket panel. */
  .view { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .drawer-panel:focus { outline: none; }
  .drawer-panel { flex: 0 0 auto; width: min(520px, 45vw); min-width: 0; display: flex; border-left: 1px solid var(--border); background: var(--surface); }
  /* Without room for both, the ticket lies over the board or backlog instead of squeezing it. The view underneath keeps
     its full width. 15 keeps it under the menus and popovers that open from the top bar and the search row. */
  @media (max-width: 1199px) {
    .content { position: relative; }
    .drawer-panel { position: absolute; top: 0; right: 0; bottom: 0; z-index: 15; width: min(520px, 100%); box-shadow: var(--shadow-lg); }
  }
  /* The same widths that get the phone's bottom bar: the ticket takes the whole area. */
  @media (max-width: 768px) {
    .drawer-panel { width: 100%; border-left: none; }
  }
  /* The skip link's jump target — not part of the normal Tab order (tabindex="-1"), so no
     focus ring is needed here; the visible effect of "skipping" is the content scrolling into
     view, not a ring around the whole landmark. */
  .main:focus { outline: none; }
  /* Reserves room for MobileNav's fixed bottom tab bar (~54px + its own 8px gap above the
     safe-area inset — see that component's .mobile-nav padding-bottom) so the last row of
     board/backlog/settings content isn't hidden underneath it. Desktop is untouched — MobileNav
     renders nothing above 768px. */
  @media (max-width: 768px) {
    .main { padding-bottom: calc(62px + env(safe-area-inset-bottom)); }
  }
</style>
