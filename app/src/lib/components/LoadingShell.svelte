<script lang="ts">
  import { t } from '../i18n';

  /**
   * What shows while the workspace data and the signed-in app's code are still arriving: the same frame the app will
   * have (sidebar, top bar, three board columns) as quiet shimmering blocks, so the real thing replaces it in place
   * instead of popping in over a blank page. Small on purpose — it ships in the first bundle.
   */
  const COLUMNS = [3, 2, 1];
</script>

<div class="shell" role="status" aria-live="polite" aria-busy="true">
  <span class="sr-only">{$t('app.loadingWorkspace')}</span>
  <aside class="side" aria-hidden="true">
    <span class="bar w60"></span>
    <span class="bar w80 gap"></span>
    <span class="bar w70"></span>
    <span class="bar w50"></span>
  </aside>
  <div class="main" aria-hidden="true">
    <div class="top"><span class="bar w30"></span></div>
    <div class="cols">
      {#each COLUMNS as cards}
        <div class="col">
          <span class="bar w40"></span>
          {#each Array(cards) as _}<span class="card"></span>{/each}
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  .shell { display: flex; height: 100vh; background: var(--bg); }
  .side { width: 224px; flex: 0 0 224px; padding: 20px 16px; display: flex; flex-direction: column; gap: 14px; background: var(--sidebar-bg); border-right: 1px solid var(--sidebar-border); }
  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .top { height: 52px; flex: 0 0 52px; padding: 0 20px; display: flex; align-items: center; border-bottom: 1px solid var(--border); background: var(--surface); }
  .cols { flex: 1; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; padding: 20px; align-content: start; }
  .col { display: flex; flex-direction: column; gap: 10px; }
  .bar, .card {
    display: block; border-radius: var(--r-sm); background: linear-gradient(90deg, var(--surface-sunken) 0%, var(--surface-2) 50%, var(--surface-sunken) 100%);
    background-size: 200% 100%; animation: shimmer 1.4s ease-in-out infinite;
  }
  .bar { height: 10px; }
  .card { height: 72px; border-radius: var(--r-md); }
  .gap { margin-top: 14px; }
  .w30 { width: 30%; } .w40 { width: 40%; } .w50 { width: 50%; } .w60 { width: 60%; } .w70 { width: 70%; } .w80 { width: 80%; }
  .sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
  @keyframes shimmer { from { background-position: 100% 0; } to { background-position: -100% 0; } }
  @media (max-width: 768px) {
    .side { display: none; }
    .cols { grid-template-columns: 1fr; }
    .col:nth-child(n + 2) { display: none; }
  }
</style>
