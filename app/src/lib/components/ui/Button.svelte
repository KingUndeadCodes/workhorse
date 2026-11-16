<script lang="ts">
  /** The app's one button. Styling lives in app.css (`.btn`); this just picks the variant and size. */
  export let variant: 'primary' | 'secondary' | 'ghost' | 'danger' = 'secondary';
  export let size: 'md' | 'small' = 'md';
  export let type: 'button' | 'submit' | 'reset' = 'button';
  export let disabled = false;
</script>

<button {type} {disabled} class="btn {variant === 'secondary' ? '' : variant} {size === 'small' ? 'small' : ''}" on:click {...$$restProps}><slot /></button>
