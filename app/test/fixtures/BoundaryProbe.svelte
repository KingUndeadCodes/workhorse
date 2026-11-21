<script lang="ts">
  import Thrower from './Thrower.svelte';
  export let onError: (e: unknown) => void;
</script>

<svelte:boundary onerror={onError}>
  <Thrower />
  {#snippet failed(_error, reset)}
    <div role="alert"><button type="button" class="again" on:click={reset}>Try again</button></div>
  {/snippet}
</svelte:boundary>
