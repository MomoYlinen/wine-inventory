<script lang="ts">
  import { onMount } from 'svelte';

  // Read out at once; shown only when the load takes longer than 400 ms, so fast loads do not flash it.
  let visible = $state(false);
  onMount(() => {
    const timer = setTimeout(() => (visible = true), 400);
    return () => clearTimeout(timer);
  });
</script>

<p class="loading" class:sr={!visible} role="status">Ladataan…</p>

<style>
  .loading { margin: 2.5rem 0 0; text-align: center; font-size: 0.875rem; color: var(--fg2); }
</style>
