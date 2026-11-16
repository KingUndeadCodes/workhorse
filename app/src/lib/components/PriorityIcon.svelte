<script lang="ts">
  // A priority's icon in its colour: a double chevron up for highest, down for lowest, one chevron for high and low, a dash for
  // medium. Always shown beside the priority's name where it is chosen or filtered, never as the only signal.
  import Icon from './Icon.svelte';
  import { priorityIcon } from '../util';

  export let priority: string;
  export let size = 12;
</script>

<span class="priority-flag {priority}"><Icon name={priorityIcon(priority)} {size} /></span>

<style>
  .priority-flag { display: inline-flex; align-items: center; flex: 0 0 auto; color: var(--text-3); }
  .priority-flag.highest { color: var(--critical); }
  .priority-flag.high { color: var(--warning); }
</style>
