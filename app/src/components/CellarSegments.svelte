<script lang="ts">
  import { goView, nav } from '../stores/nav';
  import type { CellarView } from '../stores/nav';

  const SEGMENTS: { view: CellarView; label: string }[] = [
    { view: 'cellar', label: 'Kellarissa' },
    { view: 'wish', label: 'Toiveet' },
    { view: 'drunk', label: 'Juodut' },
  ];
</script>

<div class="seg" role="group" aria-label="Kellarin näkymä">
  {#each SEGMENTS as s (s.view)}
    <button class="s" class:on={$nav.view === s.view} aria-current={$nav.view === s.view ? 'page' : undefined} onclick={() => goView(s.view)}>{s.label}</button>
  {/each}
</div>

<style>
  .seg {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    padding: 0.1875rem;
    border-radius: var(--r-pill);
    background: var(--sep);
  }
  .s {
    min-height: 2.75rem;
    border: 0;
    border-radius: var(--r-pill);
    background: transparent;
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--fg2);
    white-space: nowrap;
  }
  .s.on { background: var(--card); color: var(--fg); box-shadow: 0 0.125rem 0.375rem rgba(0, 0, 0, 0.12); }
</style>
