<script lang="ts">
  import type { Fact } from '../lib/facts';

  let { facts, tight = false }: { facts: Fact[]; tight?: boolean } = $props();
</script>

<div class="facts" class:tight>
  {#each facts as f (f.label)}
    <div class="fact">
      <span class="flabel">{f.label}</span>
      <span class="fval">{f.value}</span>
      {#if f.href}
        <a class="fsub link" href={f.href} target="_blank" rel="noopener noreferrer">{f.sub}</a>
      {:else}
        <span class="fsub">{f.sub}</span>
      {/if}
    </div>
  {/each}
</div>

<style>
  .facts {
    display: flex;
    margin: 1rem 0 1.125rem;
    padding: 0.75rem 0;
    border-top: 0.0625rem solid var(--sep);
    border-bottom: 0.0625rem solid var(--sep);
  }
  .facts.tight { margin-bottom: 0; }
  .fact {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.125rem;
    padding: 0 0.25rem;
    text-align: center;
  }
  .fact + .fact { border-left: 0.0625rem solid var(--sep); }
  .flabel { font-size: 0.6875rem; font-weight: 600; color: var(--label); }
  .fval { font-size: 0.875rem; font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
  /* A 44 px hit area (min-height) that leaves the strip's layout alone (the negative margin takes the extra height back). */
  .fsub.link {
    color: var(--fg); text-decoration: none; font-weight: 600;
    display: inline-flex; align-items: center; min-height: 2.75rem; margin-block: -0.9375rem;
  }
  .fsub { font-size: 0.6875rem; min-height: 0.875rem; color: var(--fg2); white-space: nowrap; }
</style>
