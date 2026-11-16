<script lang="ts">
  import Icon from '../Icon.svelte';
  /** A square icon-only button. `label` is required: it is the accessible name and the tooltip. */
  export let name: string;
  export let label: string;
  export let size = 16;
  export let type: 'button' | 'submit' = 'button';
  export let disabled = false;
</script>

<button {type} {disabled} class="icon-btn" title={label} aria-label={label} on:click {...$$restProps}><Icon {name} {size} /></button>
