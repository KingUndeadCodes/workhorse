<script lang="ts">
  import { loadStats, statsWindow, workspaceStats } from '../stores/stats';
  import { reconnects } from '../ws';
  import Button from './ui/Button.svelte';
  import { chartCeiling, formatBucketLabel, formatDuration } from '../util';
  import { locale, t } from '../i18n';
  import type { StatsWindow } from '$domain';

  let failed = false;
  async function load() {
    failed = false;
    try {
      await loadStats();
    } catch {
      failed = true; // said here, where it stays, with a way to try again
    }
  }
  // Runs as the screen opens, and again whenever the live connection comes back.
  $: $reconnects, void load();

  const WINDOWS: { value: StatsWindow; labelKey: string }[] = [
    { value: '24h', labelKey: 'stats.window24h' },
    { value: '1w', labelKey: 'stats.window1w' },
    { value: '30d', labelKey: 'stats.window30d' },
  ];

  $: current = $workspaceStats?.windows[$statsWindow];
  $: buckets = current?.timeSpentBuckets ?? [];
  $: top = chartCeiling(Math.max(0, ...buckets.map((b) => b.totalSeconds)));
  $: maxEventCount = Math.max(1, ...(current?.mostActiveTickets.map((ticket) => ticket.eventCount) ?? [0]));
  /** The room one date needs to be written level without touching the next. */
  const LABEL_WIDTH = 58;
  let plotWidth = 0;
  // Every 4th hour on the 24h view, every 5th day on 30d and every day on 1w, and fewer when the chart is narrow.
  $: baseStride = $statsWindow === '24h' ? 4 : $statsWindow === '30d' ? 5 : 1;
  $: labelStride = plotWidth && buckets.length ? Math.max(baseStride, Math.ceil(LABEL_WIDTH / (plotWidth / buckets.length))) : baseStride;
  /** A label starts at its column, so one too close to the end would run off the chart. */
  const labelled = (i: number, stride: number, count: number, width: number) => i % stride === 0 && (!width || (count - i) * (width / count) >= LABEL_WIDTH * 0.7);

  // The bar being pointed at, focused or tapped, whose exact value is written above the chart until that moves away.
  let picked: string | null = null;
  $: pickedBucket = buckets.find((b) => b.bucketStart === picked);
</script>

<div class="stats-view">
  <div class="header">
    <h1>{$t('stats.title')}</h1>
    <div class="window-switcher">
      {#each WINDOWS as w (w.value)}
        <button type="button" class="view-tab" class:active={w.value === $statsWindow} on:click={() => statsWindow.set(w.value)}>{$t(w.labelKey)}</button>
      {/each}
    </div>
  </div>

  {#if failed}
    <div class="load-failed" role="alert">
      <span>{$t('stats.loadFailed')}</span>
      <Button size="small" on:click={load}>{$t('app.tryAgain')}</Button>
    </div>
  {/if}
  {#if !$workspaceStats}
    {#if !failed}<div class="status-card"><div class="status-title">{$t('stats.loading')}</div></div>{/if}
  {:else if current}
    <div class="subsection-label usage-label">
      {$t('stats.timeSpentLabel')}
      <span class="total-seconds mono">{formatDuration(current.totalSecondsLogged)}</span>
    </div>
    <!-- Its class must not be one a column can have: sharing "picked" once shrank the picked column to this line's height. -->
    <div class="readout mono" aria-hidden="true">{pickedBucket ? `${formatBucketLabel(pickedBucket.bucketStart, $statsWindow, $locale)} · ${formatDuration(pickedBucket.totalSeconds)}` : ''}</div>
    <!-- Always drawn, even with nothing logged: swapping it for a line of text made an empty graph look like a missing one. -->
    <div class="chart">
      <div class="y-axis mono" aria-hidden="true"><span>{formatDuration(top)}</span><span>{formatDuration(top / 2)}</span><span>0h</span></div>
      <div class="plot" bind:clientWidth={plotWidth}>
        <div class="bar-chart">
          {#each buckets as bucket (bucket.bucketStart)}
            {#if bucket.totalSeconds > 0}
              {@const name = `${formatBucketLabel(bucket.bucketStart, $statsWindow, $locale)}: ${formatDuration(bucket.totalSeconds)}`}
              <button type="button" class="bar-col" class:picked={picked === bucket.bucketStart} aria-label={name} title={name}
                on:click={() => (picked = bucket.bucketStart)} on:focus={() => (picked = bucket.bucketStart)} on:mouseenter={() => (picked = bucket.bucketStart)} on:mouseleave={() => (picked = null)} on:blur={() => (picked = null)}>
                <span class="bar-fill" style="height:{(bucket.totalSeconds / top) * 100}%"></span>
              </button>
            {:else}
              <div class="bar-col"></div>
            {/if}
          {/each}
        </div>
        <div class="x-axis" aria-hidden="true">
          {#each buckets as bucket, i (bucket.bucketStart)}
            <span class="x-slot">{#if labelled(i, labelStride, buckets.length, plotWidth)}<span class="bar-label">{formatBucketLabel(bucket.bucketStart, $statsWindow, $locale)}</span>{/if}</span>
          {/each}
        </div>
      </div>
    </div>
    {#if current.totalSecondsLogged === 0}
      <p class="no-activity">{$t('stats.noActivity')}</p>
    {/if}

    <div class="subsection-label">{$t('stats.mostActiveLabel')}</div>
    {#if current.mostActiveTickets.length === 0}
      <p class="no-activity">{$t('stats.noActivity')}</p>
    {:else}
      <div class="ticket-list">
        <div class="ticket-row ticket-head"><span class="ticket-key">{$t('stats.ticketColumn')}</span><span class="ticket-title"></span><span class="ticket-activity">{$t('stats.activityColumn')}</span></div>
        {#each current.mostActiveTickets as ticket (ticket.issueId)}
          <div class="ticket-row">
            <span class="ticket-key mono">{ticket.issueKey}</span>
            <span class="ticket-title">{ticket.issueTitle}</span>
            <div class="ticket-bar"><span style="width:{(ticket.eventCount / maxEventCount) * 100}%"></span></div>
            <span class="ticket-count mono">{ticket.eventCount}</span>
          </div>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .load-failed { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 18px; padding: 12px 14px; font-size: var(--fs-md); color: var(--text); background: var(--surface); border: 1px solid var(--critical); border-radius: var(--r-md); }
  .stats-view { flex: 1; overflow-y: auto; padding: 28px 32px; width: 100%; max-width: 1024px; box-sizing: border-box; }
  .header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 22px; flex-wrap: wrap; gap: 12px; }
  h1 { font-size: var(--fs-xl); font-weight: 700; color: var(--text); margin: 0; }

  .window-switcher { display: flex; align-items: center; gap: 2px; background: var(--component-segment-bg, var(--surface-sunken)); border-radius: var(--r-md); padding: 3px; flex-shrink: 0; }
  .view-tab { padding: 5px 12px; font-size: var(--fs-sm); font-weight: 500; color: var(--text-2); border-radius: var(--r-md); }
  .view-tab.active { background: var(--component-segment-active-bg, var(--surface)); color: var(--text); box-shadow: var(--shadow); font-weight: 600; }

  .status-card { padding: 24px 0; }
  .status-title { font-size: var(--fs-md); color: var(--text-2); }

  .subsection-label { font-size: var(--fs-xs); font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--text-2); margin: 24px 0 10px; }
  .subsection-label:first-of-type { margin-top: 0; }
  .usage-label { display: flex; align-items: center; justify-content: space-between; }
  .total-seconds { font-size: var(--fs-sm); font-weight: 600; color: var(--text-3); text-transform: none; letter-spacing: normal; }

  .no-activity { font-size: var(--fs-sm); color: var(--text-3); font-style: italic; margin: 0; }

  .readout { height: 16px; margin: -4px 0 4px; text-align: right; font-size: var(--fs-xs); color: var(--text-2); }
  .chart { display: flex; gap: 8px; }
  .y-axis { display: flex; flex-direction: column; justify-content: space-between; align-items: flex-end; height: 150px; flex: 0 0 auto; min-width: 28px; font-size: var(--fs-xs); color: var(--text-3); }
  /* Each number is centred on its line rather than sitting inside the chart's edges. */
  .y-axis span { line-height: 0; }
  .plot { flex: 1; min-width: 0; }
  /* Two gridlines and a baseline. A column with nothing logged is left empty: a filled slot reads as a bar. */
  .bar-chart {
    display: flex; align-items: flex-end; gap: 3px; height: 150px; box-sizing: border-box;
    border-top: 1px solid var(--border); border-bottom: 1px solid var(--border-strong);
    background: linear-gradient(var(--border), var(--border)) left center / 100% 1px no-repeat;
  }
  .bar-col { flex: 1 1 0; min-width: 0; height: 100%; display: flex; align-items: flex-end; padding: 0; }
  button.bar-col { border-radius: var(--r-sm); }
  button.bar-col:hover, .bar-col.picked { background: color-mix(in srgb, var(--text) 8%, transparent); }
  .bar-fill { display: block; width: 100%; background: var(--accent); border-radius: var(--r-sm) var(--r-sm) 0 0; min-height: 2px; }
  .x-axis { display: flex; gap: 3px; height: 20px; padding-top: 4px; }
  .x-slot { flex: 1 1 0; min-width: 0; position: relative; }
  .bar-label { position: absolute; left: 0; top: 0; white-space: nowrap; font-size: var(--fs-xs); color: var(--text-3); }

  .ticket-list { display: flex; flex-direction: column; gap: 4px; }
  .ticket-row { display: flex; align-items: center; gap: 10px; font-size: var(--fs-sm); padding: 6px 0; }
  /* One width for every key, so the titles start in a line. */
  .ticket-key { color: var(--text-3); flex: 0 0 84px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ticket-head { font-size: var(--fs-xs); font-weight: 700; color: var(--text-3); border-bottom: 1px solid var(--border); }
  .ticket-activity { flex: 0 0 auto; width: calc(96px + 10px + 2em); text-align: right; }
  .ticket-title { color: var(--text-2); flex: 1 1 auto; min-width: 80px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ticket-bar { width: 96px; height: 6px; border-radius: var(--r-pill); background: var(--surface-sunken); overflow: hidden; flex: 0 0 auto; }
  .ticket-bar > span { display: block; height: 100%; border-radius: var(--r-pill); background: var(--accent); }
  .ticket-count { color: var(--text-3); flex: 0 0 auto; width: 2em; text-align: right; }

  @media (max-width: 767px) {
    .stats-view { padding: 16px; }
    .header { margin-bottom: 16px; }
    h1 { font-size: var(--fs-xl); }
    .bar-chart, .y-axis { height: 120px; }
    .ticket-title { min-width: 60px; }
    .ticket-bar { width: 56px; }
    .ticket-key { flex-basis: 70px; }
    .ticket-activity { width: calc(56px + 10px + 2em); }
  }
</style>
