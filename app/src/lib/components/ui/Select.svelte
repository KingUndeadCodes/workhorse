<script lang="ts">
  import { tick } from 'svelte';
  import Icon from '../Icon.svelte';
  import Popover from './Popover.svelte';
  import { isMobile } from '../../stores/viewport';

  /**
   * A choose-one control. On a desktop it is a quiet pill that opens a small themed menu (the browser's own select popup
   * ignores the theme and looks out of place); on a phone it stays a native select, because the OS picker is the best
   * one there is. `tone` is an optional inline style for the pill (story points tint theirs). An `icon` slot, given the
   * option, puts a small icon before each label and in the pill (the phone's native picker can't show it).
   */
  export let value: string;
  export let options: { value: string; label: string }[];
  export let ariaLabel: string;
  export let onChange: (value: string) => void;
  export let tone = '';

  let open = false;
  let list: HTMLDivElement | undefined;
  $: current = options.find((o) => o.value === value);

  async function toggle() {
    open = !open;
    if (open) {
      await tick();
      ((list?.querySelector('[aria-selected="true"]') ?? list?.querySelector('[role="option"]')) as HTMLElement | null)?.focus();
    }
  }

  function handleListKeydown(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'ArrowDown' ? Math.min(at + 1, items.length - 1) : Math.max(at - 1, 0);
    items[next]?.focus();
  }

  function choose(v: string, close: () => void) {
    if (v !== value) onChange(v);
    close();
  }
</script>

{#if $isMobile}
  <select class="native" aria-label={ariaLabel} {value} style={tone || undefined} on:change={(e) => onChange(e.currentTarget.value)}>
    {#each options as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
  </select>
{:else}
  <div class="select">
    <Popover bind:open let:close>
      <button slot="trigger" type="button" data-popover-trigger class="trigger" style={tone || undefined} aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel} on:click={toggle}>
        {#if current}<slot name="icon" option={current} />{/if}<span class="val">{current?.label ?? '—'}</span><Icon name="chevdown" size={10} />
      </button>
      <div class="list" role="listbox" tabindex="-1" aria-label={ariaLabel} bind:this={list} on:keydown={handleListKeydown}>
        {#each options as o (o.value)}
          <button type="button" role="option" aria-selected={o.value === value} class="opt" class:active={o.value === value} on:click={() => choose(o.value, close)}>
            <slot name="icon" option={o} /><span class="opt-label">{o.label}</span>{#if o.value === value}<Icon name="check" size={12} />{/if}
          </button>
        {/each}
      </div>
    </Popover>
  </div>
{/if}

<style>
  .select { width: 100%; }
  .select :global(.pop-wrap) { display: block; }
  .select :global(.pop) { min-width: 100%; max-height: 260px; overflow-y: auto; }
  .trigger {
    display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; height: 30px; padding: 0 8px;
    font: inherit; font-size: var(--fs-sm); color: var(--text); text-align: left; background: transparent; border: 1px solid transparent; border-radius: var(--r-md);
    transition: background var(--dur-1) var(--ease), border-color var(--dur-1) var(--ease);
  }
  .trigger:hover, .trigger[aria-expanded='true'] { background: var(--surface-2); border-color: var(--border); }
  /* Only the dropdown chevron (a direct child) is greyed; an icon passed in the slot keeps its own colour. */
  .trigger > :global(svg) { color: var(--text-3); flex: 0 0 auto; }
  .opt-label { flex: 1; min-width: 0; }
  .trigger .val { flex: 1; }
  .val { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .opt {
    display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; padding: 7px 8px; text-align: left;
    font-size: var(--fs-sm); color: var(--text); border-radius: var(--r-sm);
  }
  .opt:hover, .opt:focus-visible { background: var(--surface-sunken); outline: none; }
  .opt.active { font-weight: 600; }
  .native {
    font: inherit; font-size: var(--fs-sm); color: var(--text); background: var(--surface-2); border: 1px solid var(--border);
    border-radius: var(--r-md); padding: 0 10px; height: 40px; width: 100%;
  }
</style>
