<script lang="ts">
  import type { WineType } from '../lib/types';
  import { TYPES } from '../lib/wineTypes';

  let { meter }: { meter: { type: WineType; bottles: number }[] } = $props();
  const label = $derived('Pullot tyypeittäin: ' + meter.map((m) => `${TYPES[m.type].plural} ${m.bottles}`).join(', '));
</script>

<div class="meter" role="img" aria-label={label}>
  {#each meter as m (m.type)}
    <span style:background={TYPES[m.type].color} style:flex-grow={m.bottles}></span>
  {/each}
</div>

<style>
  .meter { display: flex; height: 0.375rem; border-radius: var(--r-pill); overflow: hidden; }
  .meter span { flex-basis: 0; flex-shrink: 1; min-width: 0; }
  .meter span + span { margin-left: 0.1875rem; }
</style>
