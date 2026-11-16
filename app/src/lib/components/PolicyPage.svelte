<script lang="ts">
  export let title: string;
  export let sections: { heading: string; body: string }[];
  export let onBack: () => void;
  /** Set false once a page's content is real, not a stand-in — showing the placeholder warning
   * over real content would be actively misleading rather than just unnecessary. */
  export let showPlaceholderNotice = true;

  $: document.title = `${title} — Workhorse`;
</script>

<!-- Same rationale as LandingPage.svelte: an unauthenticated page, so no dependency on the
     shared i18n locale store — every string here is a literal passed in as a prop, always
     English. -->
<div class="policy-page">
  <div class="policy-card">
    <button type="button" class="link back-link" on:click={onBack}>← Back</button>
    <h1>{title}</h1>
    {#if showPlaceholderNotice}
      <p class="placeholder-notice">This is placeholder text, not a real policy. Replace it before launch.</p>
    {/if}
    {#each sections as s}
      <section>
        <h2>{s.heading}</h2>
        <p>{s.body}</p>
      </section>
    {/each}
  </div>
</div>

<style>
  /* Same theme rules as LandingPage.svelte: an explicit data-theme wins, otherwise prefers-color-scheme. */
  .policy-page {
    --lp-bg: #F5F5F5;
    --lp-text: #1F1F1F;
    --lp-text-2: #5A5A5A;
    --lp-accent: #46484D;
    --lp-warning: #B9791A;
    --lp-warning-soft: #FBF0DD;
  }
  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .policy-page {
      --lp-bg: #161616;
      --lp-text: #EDEDED;
      --lp-text-2: #B0B0B0;
      --lp-accent: #9AA0A6;
      --lp-warning: #E0A53D;
      --lp-warning-soft: rgba(224,165,61,.15);
    }
  }
  :global(:root[data-theme="dark"]) .policy-page {
    --lp-bg: #161616;
    --lp-text: #EDEDED;
    --lp-text-2: #B0B0B0;
    --lp-accent: #9AA0A6;
    --lp-warning: #E0A53D;
    --lp-warning-soft: rgba(224,165,61,.15);
  }
  .policy-page {
    height: 100vh;
    overflow-y: auto;
    overscroll-behavior: contain;
    width: 100%;
    background: var(--lp-bg);
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding: 64px 24px 80px;
    box-sizing: border-box;
  }
  .policy-card {
    width: 100%;
    max-width: 640px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .link {
    background: none;
    border: none;
    color: var(--lp-text-2);
    font-size: 14px;
    cursor: pointer;
    padding: 10px 0;
    align-self: flex-start;
  }
  .link:hover { color: var(--lp-accent); }
  h1 {
    font-size: 24px;
    font-weight: 800;
    color: var(--lp-text);
    margin: 4px 0 0;
  }
  .placeholder-notice {
    font-size: 12.5px;
    color: var(--lp-warning);
    background: var(--lp-warning-soft);
    border-radius: 8px;
    padding: 10px 14px;
    margin: 0;
  }
  section { display: flex; flex-direction: column; gap: 6px; }
  h2 {
    font-size: 15px;
    font-weight: 700;
    color: var(--lp-text);
    margin: 0;
  }
  p {
    font-size: 13.5px;
    color: var(--lp-text-2);
    line-height: 1.65;
    margin: 0;
  }

  @media (max-width: 480px) {
    .policy-page { padding: 40px 16px 60px; }
    h1 { font-size: 20px; }
  }
</style>
