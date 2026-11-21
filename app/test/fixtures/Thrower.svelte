<script lang="ts" context="module">
  export const state = { fail: true };
</script>
<script lang="ts">
  if (state.fail) throw new Error('render failed');
</script>

<p class="ok">fine</p>
