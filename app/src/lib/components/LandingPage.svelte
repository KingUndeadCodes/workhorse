<script lang="ts">
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';

  export let onGetStarted: () => void;
  export let onLogin: () => void;
  export let onPrivacy: () => void;
  export let onTerms: () => void;
  export let onAccessibility: () => void;

  const STEPS: { n: string; icon: string; title: string; desc: string }[] = [
    { n: '1', icon: 'link', title: 'Attach', desc: 'Pick an agent and attach it to a ticket.' },
    { n: '2', icon: 'robot', title: 'Propose', desc: 'It reads the ticket and proposes actions from a closed, safe vocabulary.' },
    { n: '3', icon: 'check', title: 'Approve', desc: 'Auto-apply, or review each proposal first. Everything lands in the activity log.' },
  ];

  // The three things the hero promises, in the page's own words, so they can be taken in at a glance.
  const POINTS: { icon: string; text: string }[] = [
    { icon: 'columns', text: 'Boards and sprints in one place' },
    { icon: 'robot', text: 'Agents that work tickets, with you approving' },
    { icon: 'lock', text: 'Self-hosted, so your data stays yours' },
  ];

  const currentYear = new Date().getFullYear();

  // The showcase is large, animated and below the fold, so it is its own chunk, fetched as the visitor nears it
  // (see the placeholder in the template) rather than with the page.
  let Showcase: typeof import('./LandingShowcase.svelte').default | undefined;
  let showcaseSlot: HTMLElement;
  let showcaseRequested = false;
  function loadShowcase() {
    if (showcaseRequested) return;
    showcaseRequested = true;
    import('./LandingShowcase.svelte').then((m) => (Showcase = m.default));
  }

  function seeItWork() {
    loadShowcase();
    showcaseSlot?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }

  // The tab title is otherwise the app's ("Workhorse — Board"); restore it when the visitor
  // moves on to login or signs in.
  onMount(() => {
    document.title = 'Workhorse — Project management with AI agents';
    // Start well before it scrolls into view, so it is in place by the time the visitor gets there.
    if (typeof IntersectionObserver === 'undefined') {
      loadShowcase();
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        loadShowcase();
        observer.disconnect();
      }
    }, { rootMargin: '600px 0px' });
    observer.observe(showcaseSlot);
    return () => observer.disconnect();
  });
</script>

<!-- This is an unauthenticated marketing page and must not depend on anything the authenticated
     app can mutate — not the shared theme tokens (see <style> below), and not the shared i18n
     locale store either. Every string here is a literal, always in English. -->
<div class="landing">
  <header class="nav">
    <div class="nav-inner">
      <div class="brand"><Icon name="logo" size={26} />Workhorse</div>
      <div class="nav-actions">
        <button type="button" class="login-link" on:click={onLogin}>Log in</button>
        <button type="button" class="btn small" on:click={onGetStarted}>Get started</button>
      </div>
    </div>
  </header>

  <main class="content">
    <section class="hero">
      <span class="eyebrow"><span class="eyebrow-dot" aria-hidden="true"></span>Boards · Sprints · AI agents</span>
      <h1>Project management that <span class="muted">keeps up with your team</span></h1>
      <p class="subtitle">Plan sprints, move work across the board, and let AI agents pick up tickets and work them, with you approving every step that matters. Self-hosted, so your data stays yours.</p>
      <div class="hero-actions">
        <button type="button" class="btn large" on:click={onGetStarted}>Get started <Icon name="chevron" size={16} /></button>
        <button type="button" class="btn ghost large" on:click={seeItWork}>See it work</button>
      </div>
      <ul class="points">
        {#each POINTS as pt}
          <li><Icon name={pt.icon} size={15} />{pt.text}</li>
        {/each}
      </ul>
    </section>

    <div class="showcase-slot" bind:this={showcaseSlot} aria-hidden={Showcase ? undefined : 'true'}>
      {#if Showcase}<svelte:component this={Showcase} />{/if}
    </div>

    <section class="section">
      <span class="kicker">How agents work</span>
      <h2>Automation you can trust</h2>
      <p class="section-sub">Agents never get a free hand. Every action comes from a short, fixed list, and you decide how much they can do alone.</p>
      <ol class="steps">
        {#each STEPS as st}
          <li class="step">
            <div class="step-head">
              <span class="step-icon"><Icon name={st.icon} size={18} /></span>
              <span class="step-n">Step {st.n}</span>
            </div>
            <div class="step-title">{st.title}</div>
            <p class="step-desc">{st.desc}</p>
          </li>
        {/each}
      </ol>
    </section>

    <section class="cta-band">
      <h2>Ready when your team is</h2>
      <p>Create a workspace and start moving work in minutes.</p>
      <div class="cta-actions">
        <button type="button" class="btn large" on:click={onGetStarted}>Get started <Icon name="chevron" size={16} /></button>
        <button type="button" class="btn ghost large" on:click={onLogin}>Log in</button>
      </div>
    </section>
  </main>

  <footer class="footer">
    <div class="footer-inner">
      <div class="footer-brand">
        <div class="brand small-brand"><Icon name="logo" size={20} />Workhorse</div>
        <p class="copyright">© {currentYear} Workhorse. All rights reserved.</p>
      </div>
      <nav class="footer-links" aria-label="Footer">
        <button type="button" class="footer-link" on:click={onGetStarted}>Get started</button>
        <a class="footer-link" href="/privacy" on:click|preventDefault={onPrivacy}>Privacy Policy</a>
        <a class="footer-link" href="/terms" on:click|preventDefault={onTerms}>Terms of Use</a>
        <a class="footer-link" href="/accessibility" on:click|preventDefault={onAccessibility}>Accessibility Statement</a>
        <a class="footer-link github-link" href="https://github.com/KingUndeadCodes/workhorse" target="_blank" rel="noopener noreferrer">
          <img class="github-icon" src="/github.svg" alt="" width="20" height="20" />
          GitHub
        </a>
      </nav>
    </div>
  </footer>
</div>

<style>
  /* Holds the showcase's place until its chunk arrives, at about its scroll-story height (6 scenes x 78vh, minus its
     -48px pull-up), so nothing below it jumps when it mounts. */
  .showcase-slot { width: 100%; display: flex; flex-direction: column; align-items: center; min-height: calc(6 * 78vh - 48px); }
  /* This page keeps its own marketing palette (the --lp-* tokens below, local to this component) rather than the app's
     tokens, but it follows the same theme rules as the app: an explicit light/dark choice (data-theme on <html>,
     set from Settings and applied before first paint) wins, otherwise the browser's prefers-color-scheme. */
  .landing {
    --lp-bg: #F5F5F5;
    --lp-surface: #FFFFFF;
    --lp-surface-2: #FAFAFA;
    --lp-surface-sunken: #EBEBEB;
    --lp-border: #DDDDDD;
    --lp-border-strong: #C6C6C6;
    --lp-text: #1F1F1F;
    --lp-text-2: #5A5A5A;
    --lp-text-3: #8C8C8C;
    --lp-accent: #46484D;
    --lp-accent-strong: #2E2F33;
    --lp-accent-soft: #E9E9EA;
    --lp-accent-on: #FFFFFF;
    /* Status/priority/agent colors copied from the app's own light tokens, for the mock board. */
    --lp-info: #3B7DC4; --lp-info-soft: #E6EFFA;
    --lp-success: #2E9E58; --lp-success-soft: #E3F5E9;
    --lp-warning: #B9791A; --lp-warning-soft: #FBF0DD;
    --lp-critical: #D6455A; --lp-critical-soft: #FBE6EA;
    --lp-agent: #CC785C;
    --lp-agent-soft: rgba(204,120,92,.14);
    --lp-create-bg: #2563EB;
    /* The mock window is the one genuinely elevated surface on this page (the style guide reserves shadows for
       those), so it gets a layered shadow: a long soft fall-off plus a tighter contact shadow. Cards inside stay flat. */
    --lp-shadow-lg: 0 32px 64px -16px rgba(12,43,78,.30), 0 12px 24px -8px rgba(12,43,78,.16), 0 2px 6px rgba(12,43,78,.08);
  }
  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .landing {
      --lp-bg: #161616;
      --lp-surface: #1E1E1E;
      --lp-surface-2: #232323;
      --lp-surface-sunken: #121212;
      --lp-border: #333333;
      --lp-border-strong: #444444;
      --lp-text: #EDEDED;
      --lp-text-2: #B0B0B0;
      --lp-text-3: #7A7A7A;
      --lp-accent: #9AA0A6;
      --lp-accent-strong: #C2C7CC;
      --lp-accent-soft: rgba(154,160,166,.14);
      --lp-accent-on: #101114;
      --lp-info: #6FA8E4; --lp-info-soft: rgba(111,168,228,.15);
      --lp-success: #4FBE7C; --lp-success-soft: rgba(79,190,124,.15);
      --lp-warning: #E0A53D; --lp-warning-soft: rgba(224,165,61,.15);
      --lp-critical: #E8677C; --lp-critical-soft: rgba(232,103,124,.15);
      /* Black on a near-black page barely shows, so the dark version is heavier and adds a 1px light edge for definition. */
      --lp-shadow-lg: 0 32px 80px -12px rgba(0,0,0,.85), 0 12px 28px -8px rgba(0,0,0,.65), 0 0 0 1px rgba(255,255,255,.06);
    }
  }
  :global(:root[data-theme="dark"]) .landing {
    --lp-bg: #161616;
    --lp-surface: #1E1E1E;
    --lp-surface-2: #232323;
    --lp-surface-sunken: #121212;
    --lp-border: #333333;
    --lp-border-strong: #444444;
    --lp-text: #EDEDED;
    --lp-text-2: #B0B0B0;
    --lp-text-3: #7A7A7A;
    --lp-accent: #9AA0A6;
    --lp-accent-strong: #C2C7CC;
    --lp-accent-soft: rgba(154,160,166,.14);
    --lp-accent-on: #101114;
    --lp-info: #6FA8E4; --lp-info-soft: rgba(111,168,228,.15);
    --lp-success: #4FBE7C; --lp-success-soft: rgba(79,190,124,.15);
    --lp-warning: #E0A53D; --lp-warning-soft: rgba(224,165,61,.15);
    --lp-critical: #E8677C; --lp-critical-soft: rgba(232,103,124,.15);
    /* Black on a near-black page barely shows, so the dark version is heavier and adds a 1px light edge for definition. */
    --lp-shadow-lg: 0 32px 80px -12px rgba(0,0,0,.85), 0 12px 28px -8px rgba(0,0,0,.65), 0 0 0 1px rgba(255,255,255,.06);
  }
  .landing {
    height: 100vh;
    overflow-y: auto;
    overflow-x: clip;
    overscroll-behavior: contain;
    width: 100%;
    background: var(--lp-bg);
    display: flex;
    flex-direction: column;
    align-items: center;
    box-sizing: border-box;
  }

  /* ---- nav ---- */
  .nav {
    position: sticky; top: 0; z-index: 5; width: 100%;
    background: color-mix(in srgb, var(--lp-bg) 80%, transparent);
    backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--lp-border);
  }
  .nav-inner {
    max-width: 1120px; margin: 0 auto; padding: 12px 24px;
    display: flex; align-items: center; justify-content: space-between;
  }
  .brand { display: flex; align-items: center; gap: 9px; font-size: 16px; font-weight: 700; color: var(--lp-text); letter-spacing: -.01em; }
  .brand :global(svg) { color: var(--lp-accent-strong); }
  .nav-actions { display: flex; align-items: center; gap: 8px; }

  .login-link {
    background: none; border: none; cursor: pointer; font-size: 14px; font-weight: 600;
    color: var(--lp-text-2); padding: 10px 12px; border-radius: 8px; transition: color .15s, background .15s;
  }
  .login-link:hover { color: var(--lp-text); background: var(--lp-accent-soft); }
  .login-link:focus-visible { outline: 2px solid var(--lp-accent); outline-offset: 2px; }

  /* ---- buttons ---- */
  .btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    padding: 12px 24px; border-radius: 10px; border: 1px solid transparent;
    background: var(--lp-text); color: var(--lp-bg);
    font-size: 14px; font-weight: 700; cursor: pointer; text-decoration: none;
    transition: transform .15s, background .15s, border-color .15s, box-shadow .15s;
  }
  .btn:hover { transform: translateY(-1px); box-shadow: 0 8px 24px -8px color-mix(in srgb, var(--lp-text) 45%, transparent); }
  .btn:active { transform: translateY(0); }
  /* The icon set's chevron points down; turned to point on, for the "Get started" arrow. */
  .btn :global(svg) { transform: rotate(-90deg); }
  .btn.small { padding: 8px 16px; border-radius: 8px; font-size: 13px; }
  .btn.large { padding: 14px 28px; font-size: 15px; border-radius: 12px; }
  .btn.ghost { background: transparent; color: var(--lp-text); border-color: var(--lp-border-strong); }
  .btn.ghost:hover { background: var(--lp-accent-soft); box-shadow: none; }
  .btn:focus-visible, .footer-link:focus-visible { outline: 2px solid var(--lp-accent); outline-offset: 2px; }

  .content {
    width: 100%; max-width: 1120px; box-sizing: border-box;
    padding: 0 24px 24px;
    display: flex; flex-direction: column; align-items: center; gap: 104px;
  }

  /* ---- hero ---- */
  .hero {
    display: flex; flex-direction: column; align-items: center; text-align: center; gap: 22px;
    max-width: 900px; padding-top: 96px;
  }
  .eyebrow {
    display: inline-flex; align-items: center; gap: 8px;
    font-size: 12px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase;
    color: var(--lp-text-2); background: var(--lp-accent-soft);
    border: 1px solid var(--lp-border); border-radius: 999px; padding: 6px 14px;
  }
  .eyebrow-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--lp-success); box-shadow: 0 0 0 3px var(--lp-success-soft); }
  h1 { font-size: 60px; font-weight: 800; line-height: 1.05; letter-spacing: -.03em; color: var(--lp-text); margin: 0; text-wrap: balance; }
  h1 .muted { color: var(--lp-text-3); }
  .subtitle { font-size: 18px; line-height: 1.65; color: var(--lp-text-2); margin: 0; max-width: 640px; text-wrap: pretty; }
  .hero-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; margin-top: 6px; }
  .points { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-wrap: wrap; justify-content: center; gap: 10px 22px; }
  .points li { display: inline-flex; align-items: center; gap: 8px; font-size: 13.5px; color: var(--lp-text-2); }
  .points li :global(svg) { color: var(--lp-text-3); }

  @media (prefers-reduced-motion: no-preference) {
    .hero > * { animation: rise .6s cubic-bezier(.2,.8,.2,1) both; }
    .hero > :nth-child(2) { animation-delay: .06s; }
    .hero > :nth-child(3) { animation-delay: .12s; }
    .hero > :nth-child(4) { animation-delay: .18s; }
    .hero > :nth-child(5) { animation-delay: .24s; }
    @keyframes rise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
  }

  /* ---- sections ---- */
  .section { width: 100%; display: flex; flex-direction: column; align-items: center; gap: 14px; text-align: center; }
  .kicker { font-size: 12px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--lp-text-3); }
  h2 { font-size: 36px; font-weight: 800; letter-spacing: -.02em; line-height: 1.15; color: var(--lp-text); margin: 0; text-wrap: balance; }
  .section-sub { font-size: 16px; line-height: 1.65; color: var(--lp-text-2); max-width: 580px; margin: 0 0 18px; text-wrap: pretty; }

  .steps { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; width: 100%; text-align: left; }
  .step {
    position: relative; padding: 26px; display: flex; flex-direction: column; gap: 8px;
    background: var(--lp-surface); border: 1px solid var(--lp-border); border-radius: 16px;
    transition: border-color .2s, transform .2s;
  }
  .step:hover { border-color: var(--lp-border-strong); transform: translateY(-2px); }
  .step-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
  .step-icon {
    width: 38px; height: 38px; border-radius: 10px; display: inline-flex; align-items: center; justify-content: center;
    background: var(--lp-accent-soft); color: var(--lp-text); border: 1px solid var(--lp-border);
  }
  .step-n { font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--lp-text-3); }
  .step-title { font-size: 19px; font-weight: 700; letter-spacing: -.01em; color: var(--lp-text); }
  .step-desc { font-size: 14.5px; line-height: 1.6; color: var(--lp-text-2); margin: 0; }

  .cta-band {
    width: 100%; box-sizing: border-box; text-align: center; padding: 72px 24px;
    background: var(--lp-surface); border: 1px solid var(--lp-border); border-radius: 24px;
    display: flex; flex-direction: column; align-items: center; gap: 12px;
  }
  .cta-band p { font-size: 16px; color: var(--lp-text-2); margin: 0 0 14px; }
  .cta-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; }

  /* ---- footer ---- */
  .footer { width: 100%; border-top: 1px solid var(--lp-border); margin-top: 40px; }
  .footer-inner {
    max-width: 1120px; margin: 0 auto; box-sizing: border-box; padding: 40px 24px 56px;
    display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 28px;
  }
  .footer-brand { display: flex; flex-direction: column; gap: 8px; }
  .small-brand { font-size: 15px; }
  .copyright { font-size: 12.5px; color: var(--lp-text-3); margin: 0; }
  .footer-links { display: flex; flex-wrap: wrap; align-items: center; gap: 0 4px; }
  .footer-link {
    display: inline-flex; align-items: center; gap: 7px; background: none; border: none;
    color: var(--lp-text-2); font-size: 13.5px; text-decoration: none; cursor: pointer; padding: 10px 10px; min-height: 44px; box-sizing: border-box; border-radius: 8px;
    transition: color .15s, background .15s;
  }
  .footer-link:hover { color: var(--lp-text); background: var(--lp-accent-soft); }
  .github-link { font-weight: 600; }
  /* github.svg is a fixed black fill, not currentColor — invisible-ish against the dark-mode
     footer otherwise, so it's inverted the same way this page already branches every other
     color on the theme (see the custom properties above). */
  .github-icon { display: block; }
  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .github-icon { filter: invert(1); }
  }
  :global(:root[data-theme="dark"]) .github-icon { filter: invert(1); }

  @media (max-width: 900px) {
    h1 { font-size: 48px; }
    h2 { font-size: 30px; }
    .steps { grid-template-columns: 1fr; max-width: 520px; }
    .content { gap: 80px; }
  }
  @media (max-width: 600px) {
    .content { padding: 0 16px 16px; gap: 64px; }
    .hero { padding-top: 56px; gap: 18px; }
    .nav-inner { padding: 10px 16px; }
    h1 { font-size: 33px; letter-spacing: -.025em; }
    .subtitle { font-size: 16px; }
    .hero-actions, .cta-actions { width: 100%; flex-direction: column; }
    .hero-actions .btn, .cta-actions .btn { width: 100%; }
    .points { flex-direction: column; align-items: flex-start; gap: 10px; }
    h2 { font-size: 26px; }
    .cta-band { padding: 48px 20px; border-radius: 20px; }
    .footer-inner { padding: 32px 16px 44px; }
    .login-link { padding: 10px 8px; }
  }
</style>
