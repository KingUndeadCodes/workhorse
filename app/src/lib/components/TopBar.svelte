<script lang="ts">
  import { dur } from '../motion';
  import Icon from './Icon.svelte';
  import Avatar from './Avatar.svelte';
  import NewIssueModal from './NewIssueModal.svelte';
  import NotificationBell from './NotificationBell.svelte';
  import Popover from './ui/Popover.svelte';
  import { currentUser, logout } from '../stores/auth';
  import { currentProjectId, currentView, featureFlags, issuesStore, projects, selectedIssueId, settingsJumpTab, sprints, switchProject, workspaceFeatures } from '../stores/workspace';
  import { goToNewLabel, goToNewSprint } from '../actions/quickCreate';
  import { isMobile } from '../stores/viewport';
  import { t } from '../i18n';

  const allTabs: { labelKey: string; view: 'board' | 'backlog' }[] = [
    { labelKey: 'nav.board', view: 'board' },
    { labelKey: 'nav.backlog', view: 'backlog' },
  ];
  $: tabs = $featureFlags.sprints ? allTabs : allTabs.filter((tab) => tab.view !== 'backlog');

  // The crumb names where you are: the project (the brand is already in the sidebar), then its running sprint.
  $: currentProject = $projects.find((p) => p.id === $currentProjectId);
  $: activeSprint = $sprints.find((s) => s.state === 'active');
  // A ticket is only on screen in Board/Backlog — not while parked on Settings or the Workspace view with a stale selection left over.
  $: viewingIssue = $currentView === 'board' || $currentView === 'backlog';
  $: selectedIssue = viewingIssue && $selectedIssueId ? $issuesStore.find((i) => i.id === $selectedIssueId) : undefined;

  /** Switching views always leaves the current ticket — Board/Backlog should show the list, not a stale drawer. */
  function goToView(view: 'board' | 'backlog') {
    $currentView = view;
    $selectedIssueId = null;
  }

  let showNewIssue = false;
  let userOpen = false;
  let newOpen = false;
  let projectOpen = false;

  async function pickProject(id: string) {
    $selectedIssueId = null;
    if (id !== $currentProjectId) await switchProject(id);
  }

  function handleLogout() {
    userOpen = false;
    logout();
  }

  /** Your profile lives in Settings (Personal → Profile) — the avatar menu is just the shortcut people expect to it. */
  function openProfile() {
    userOpen = false;
    settingsJumpTab.set('Profile');
    $currentView = 'settings';
    $selectedIssueId = null;
  }

  function newIssue() {
    document.querySelector<HTMLElement>('.new-issue-btn')?.focus(); // the menu item is about to go; the dialog returns focus here
    newOpen = false;
    showNewIssue = true;
  }

  function newSprint() {
    newOpen = false;
    goToNewSprint();
  }

  function newLabel() {
    newOpen = false;
    goToNewLabel();
  }
</script>

<header class="topbar">
  <div class="crumb-tabs">
    <div class="crumb">
      <Popover bind:open={projectOpen} fixed label={$t('topBar.switchProject')} let:close>
        <button slot="trigger" let:toggle type="button" data-popover-trigger class="crumb-trigger" aria-haspopup="true" aria-expanded={projectOpen} on:click={toggle}>
          <b>{currentProject?.name ?? $t('topBar.workhorseBrand')}</b><Icon name="chevdown" size={10} />
        </button>
        {#each $projects as p (p.id)}
          <button type="button" class="dropdown-item project-item" on:click={() => { void pickProject(p.id); close(); }}>
            <span class="project-dot" style="background:{p.color}"></span>
            <span class="project-name">{p.name}</span>
            {#if p.id === $currentProjectId}<Icon name="check" size={12} />{/if}
          </button>
        {/each}
      </Popover>
      <span>/</span><span>{activeSprint?.name ?? $t('topBar.noActiveSprint')}</span>
    </div>
    <div class="mobile-brand"><Icon name="logo" size={18} /><span class="mobile-brand-name">{$t('topBar.workhorseBrand')}</span></div>
    <div class="view-tabs">
      {#each tabs as tab}
        <button class="view-tab" class:active={tab.view === $currentView && !(selectedIssue && $isMobile)} on:click={() => goToView(tab.view)}>{$t(tab.labelKey)}</button>
      {/each}
    </div>
  </div>
  <div class="topbar-right">
    <div class="new-menu-wrap">
    <Popover bind:open={newOpen} align="end" let:close>
      <button slot="trigger" let:toggle type="button" data-popover-trigger class="new-issue-btn" aria-haspopup="true" aria-expanded={newOpen} on:click={toggle}><Icon name="plus" size={13} /><span class="new-issue-label">{$t('topBar.newButton')}</span></button>
      <button class="dropdown-item" on:click={newIssue}>{$t('topBar.newIssue')}</button>
      {#if $featureFlags.sprints}<button class="dropdown-item" on:click={newSprint}>{$t('topBar.newSprint')}</button>{/if}
      <div class="dropdown-sep"></div>
      {#if $featureFlags.labels}<button class="dropdown-item" on:click={newLabel}>{$t('topBar.newLabel')}</button>{/if}
    </Popover>
    </div>
    <div class="action-group">
      {#if $workspaceFeatures.insights}<button class="icon-btn stats-btn" title={$t('topBar.statsTitle')} aria-label={$t('topBar.statsTitle')} on:click={() => ($currentView = 'stats')}><Icon name="bars" /></button>{/if}
      <button class="icon-btn workspace-settings-btn" title={$t('topBar.workspaceSettingsTitle')} aria-label={$t('topBar.workspaceSettingsTitle')} on:click={() => ($currentView = 'settings')}><Icon name="gear" /></button>
    </div>
    {#if $currentUser}<NotificationBell />{/if}
    {#if $currentUser}
      <div class="user-menu-wrap">
      <Popover bind:open={userOpen} align="end" let:close>
        <button slot="trigger" let:toggle type="button" data-popover-trigger class="avatar-btn" aria-haspopup="true" aria-expanded={userOpen} aria-label={$t('topBar.accountSettings')} on:click={toggle}>
          <Avatar userId={$currentUser.id} name={$currentUser.displayName} avatarUrl={$currentUser.avatarUrl} size={28} />
        </button>
        <div class="user-menu-info">
          <div class="user-menu-name">{$currentUser.displayName}</div>
          <div class="user-menu-email">{$currentUser.email}</div>
        </div>
        <button class="dropdown-item" on:click={openProfile}>{$t('topBar.accountSettings')}</button>
        <button class="dropdown-item" on:click={handleLogout}>{$t('topBar.logOut')}</button>
      </Popover>
      </div>
    {/if}
  </div>
</header>

{#if showNewIssue}
  <NewIssueModal onClose={() => (showNewIssue = false)} />
{/if}

<style>
  .topbar {
    flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between;
    padding: 0 20px; height: 54px; border-bottom: 1px solid var(--border); background: var(--component-topbar-bg, var(--surface));
    gap: 16px;
  }
  /* overflow: hidden is load-bearing, not decorative — without it, once this box gets
     squeezed narrower than .crumb + .view-tabs' combined content width (the band of widths
     just above the 768px breakpoint, before .crumb disappears entirely below it), the content
     doesn't reflow or truncate on its own: it just renders past this box's shrunk edge and
     visually overlaps .topbar-right's "+ New…" button sitting right after it. */
  .crumb-tabs { display: flex; align-items: center; gap: 18px; min-width: 0; overflow: hidden; }
  /* The least essential piece here (brand + sprint name, vs. the Board/Backlog tabs actually
     needed for navigation) — flex-shrink/min-width:0 make it the one that gives up space and
     clips first as the bar narrows, instead of both pieces shrinking together and neither
     staying legible. */
  .crumb { display: flex; align-items: center; gap: 6px; font-size: var(--fs-sm); color: var(--text-2); white-space: nowrap; flex-shrink: 1; min-width: 0; overflow: hidden; }
  .crumb b { color: var(--text); font-weight: 600; }
  .mobile-brand { display: none; }
  .view-tabs { display: flex; align-items: center; gap: 2px; background: var(--component-segment-bg, var(--surface-sunken)); border-radius: var(--r-md); padding: 3px; flex-shrink: 0; }
  .view-tab { padding: 5px 12px; font-size: var(--fs-sm); font-weight: 500; color: var(--text-2); border-radius: var(--r-md); }
  .view-tab.active { background: var(--component-segment-active-bg, var(--surface)); color: var(--text); box-shadow: var(--shadow); font-weight: 600; }
  /* The icons are evened out by what you see, not by their boxes. Each icon button has about 11px of empty space either side of
     its icon, so 2px between buttons leaves about 23px between icons. The avatar fills its whole button, so it takes a 12px
     gap to sit the same distance from the bell. */
  .topbar-right { display: flex; align-items: center; gap: 2px; flex: 0 0 auto; }
  .user-menu-wrap { margin-left: 10px; }
  /* --component-create-button-bg/-fg come from ui.config.json's colorSchemes.*.components
     ("create-button" entry) — see index.html — and fall back to the normal accent colors when a
     scheme doesn't override them. Hover uses a brightness filter rather than a second configured
     color (--accent-strong's role for the default case), since it has to work regardless of
     which color source is live. */
  .new-issue-btn {
    display: flex; align-items: center; gap: 6px; font-size: var(--fs-sm); font-weight: 600; color: var(--component-create-button-fg, var(--accent-on));
    background: var(--component-create-button-bg, var(--accent)); padding: 7px 12px; border-radius: var(--r-md); white-space: nowrap;
    transition: filter var(--dur-1) ease;
  }
  .new-issue-btn:hover { filter: brightness(0.92); }
  .avatar-btn { display: flex; border-radius: 50%; }
  .avatar-btn:hover { opacity: 0.85; }
  .crumb-trigger { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; margin: 0 -2px; border-radius: var(--r-sm); color: var(--text); font-size: inherit; }
  .crumb-trigger:hover, .crumb-trigger[aria-expanded='true'] { background: var(--surface-sunken); }
  .crumb-trigger :global(svg) { color: var(--text-3); }
  .project-item { display: flex; align-items: center; gap: 8px; min-width: 180px; }
  .project-dot { width: 8px; height: 8px; border-radius: var(--r-sm); flex: 0 0 8px; }
  .project-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* A hairline sets the icons off from the create button. The same 8px sits either side of it, and the first icon's button
     (which shows as a box while its screen is open) keeps clear of the line instead of nearly touching it. */
  .action-group { display: flex; align-items: center; gap: 2px; margin-left: 8px; padding-left: 8px; border-left: 1px solid var(--border); }
  .dropdown-sep { height: 1px; background: var(--border); margin: 4px 2px; }
  .user-menu-info { padding: 8px 10px 10px; border-bottom: 1px solid var(--border); margin-bottom: 4px; }
  .user-menu-name { font-size: var(--fs-sm); font-weight: 600; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .user-menu-email { font-size: var(--fs-xs); color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dropdown-item { width: 100%; text-align: left; font-size: var(--fs-sm); color: var(--text-2); padding: 7px 10px; border-radius: var(--r-md); }
  .dropdown-item:hover { background: var(--surface-sunken); color: var(--text); }
  @media (max-width: 768px) {
    .topbar { padding: 0 10px; gap: 8px; height: 58px; }
    /* MobileNav's bottom tab bar replaces the old hamburger-triggered drawer below this width
       — Board/Backlog/Projects/Settings are all one tap away there instead of a second tap
       through a menu, so the icon-only project/workspace settings buttons (now reachable from
       MobileNav's More sheet) stay hidden on mobile too. */
    .action-group { display: none; }
    /* The bar's left side says which project this is (and switches it), after the logo. The sprint is named by the board. */
    .crumb { display: flex; min-width: 0; }
    .crumb > span { display: none; }
    .crumb :global(.crumb-trigger) { min-height: 40px; max-width: calc(100vw - 110px); font-size: var(--fs-lg); }
    .crumb :global(.crumb-trigger b) { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mobile-brand { order: -1; display: flex; align-items: center; color: var(--text); }
    .mobile-brand-name { display: none; }
    .mobile-brand :global(svg) { color: var(--accent); }
    .crumb-tabs { min-width: 0; overflow: hidden; }
    /* The sidebar's own nav already covers Board/Backlog on mobile — drop the duplicate
       tabs here so the space goes to the issue-key pill instead, which can't go anywhere else. */
    .view-tabs { display: none; }
    /* MobileNav's own "New" tab already creates an issue one tap away — this dropdown's other
       options (Sprint/Label/Component/Version) are just shortcuts to creation forms that already
       live in Backlog/Settings/Project settings, all reachable from MobileNav's More sheet, so
       nothing is lost by dropping the second, redundant "+" button here. */
    .new-menu-wrap { display: none; }
    /* MobileNav's own "More" sheet already has Account settings and Log out rows — without
       this, there were two ways to do both: this dropdown, and that sheet. */
    .user-menu-wrap { display: none; }
  }
</style>
