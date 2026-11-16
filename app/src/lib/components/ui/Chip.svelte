<script lang="ts">
  /** A small pill label. `tone` picks a theme color; neutral by default. */
  export let tone: 'neutral' | 'info' | 'success' | 'warning' | 'critical' = 'neutral';
</script>

<span class="chip {tone}"><slot /></span>

<style>
  .chip { display: inline-flex; align-items: center; font-size: var(--fs-xs); font-weight: 600; padding: 1px 8px; border-radius: var(--r-pill); color: var(--text-2); background: var(--surface-sunken); border: 1px solid var(--border); white-space: nowrap; }
  .info { color: var(--info); background: var(--info-soft); border-color: transparent; }
  .success { color: var(--success); background: var(--success-soft); border-color: transparent; }
  .warning { color: var(--warning); background: var(--warning-soft); border-color: transparent; }
  .critical { color: var(--critical); background: var(--critical-soft); border-color: transparent; }
</style>
