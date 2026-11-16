<script lang="ts">
  import { fly } from 'svelte/transition';
  import { dur } from '../../motion';

  /**
   * A small floating panel under its trigger: closes on Escape (without reaching the drawer or modal behind it) and
   * on an outside click, hands focus back to the trigger, and eases in. The trigger goes in the `trigger` slot and must
   * carry `data-popover-trigger`; the panel's content is the default slot, which gets a `close` function.
   */
  export let open = false;
  export let align: 'start' | 'end' = 'start';
  export let label = '';
  /** Place the panel with `position: fixed` under the trigger, so a parent with `overflow: hidden` can't clip it. */
  export let fixed = false;

  let wrap: HTMLDivElement;
  let fixedStyle = '';
  $: if (open && fixed && wrap) {
    const r = wrap.getBoundingClientRect();
    fixedStyle = align === 'end' ? `top:${r.bottom + 6}px;right:${window.innerWidth - r.right}px` : `top:${r.bottom + 6}px;left:${r.left}px`;
  }

  function close(returnFocus = true) {
    if (!open) return;
    open = false;
    if (returnFocus) wrap?.querySelector<HTMLElement>('[data-popover-trigger]')?.focus();
  }
  function handleClick(e: MouseEvent) {
    if (open && wrap && !wrap.contains(e.target as Node)) close(false);
  }
  function handleKeydown(e: KeyboardEvent) {
    if (open && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }
</script>

<svelte:window on:click={handleClick} on:keydown|capture={handleKeydown} />

<div class="pop-wrap" bind:this={wrap}>
  <slot name="trigger" {open} toggle={() => (open = !open)} />
  {#if open}
    <div class="pop" class:end={align === 'end'} class:fixed style={fixed ? fixedStyle : undefined} role="group" aria-label={label || undefined} transition:fly={{ y: 6, duration: dur(150) }}>
      <slot {close} />
    </div>
  {/if}
</div>

<style>
  .pop-wrap { position: relative; display: inline-block; }
  .pop {
    position: absolute; z-index: 40; top: calc(100% + 6px); left: 0; min-width: 180px; padding: 4px;
    background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); box-shadow: var(--shadow-lg);
  }
  .pop.end { left: auto; right: 0; }
  .pop.fixed { position: fixed; top: auto; left: auto; right: auto; }
</style>
