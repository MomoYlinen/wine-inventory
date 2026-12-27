<script lang="ts">
  import type { Fact } from '../lib/facts';
  import type { ShopId } from '../lib/types';

  let { facts, tight = false, onswap }: { facts: Fact[]; tight?: boolean; onswap?: (shop: ShopId) => void } = $props();
</script>

{#snippet lines(f: Fact)}
  <span class="fval">{f.value}</span>
  {#if f.href}
    <a class="fsub link" href={f.href} target="_blank" rel="noopener noreferrer">{f.sub}</a>
  {:else if f.sub}
    <span class="fsub">{f.sub}</span>
  {/if}
  {#if f.note}<span class="fnote">{f.note}</span>{/if}
{/snippet}

<div class="facts" class:tight>
  {#each facts as f (f.label)}
    {#if f.swap}
      {@const swap = f.swap}
      <button class="fact" class:tall={f.tall} aria-label={swap.label} onclick={() => onswap?.(swap.to)}>
        <span class="flabel">{f.label}
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4 3 8l4 4M3 8h18M17 12l4 4-4 4M21 16H3"></path></svg>
        </span>
        {@render lines(f)}
      </button>
    {:else}
      <div class="fact">
        <span class="flabel">{f.label}</span>
        {@render lines(f)}
      </div>
    {/if}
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
    justify-content: center; /* level with a taller neighbour */
    gap: 0.125rem;
    padding: 0 0.25rem;
    text-align: center;
  }
  .fact + .fact { border-left: 0.0625rem solid var(--sep); }
  button.fact { font: inherit; color: inherit; background: none; border-width: 0; min-height: 2.75rem; }
  /* label, value, shop and note: 4 lines and 3 gaps */
  button.fact.tall { min-height: 4.125rem; }
  .flabel { display: inline-flex; align-items: center; gap: 0.25rem; font-size: 0.6875rem; font-weight: 600; color: var(--label); }
  .fval { font-size: 0.875rem; font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
  /* A 44 px hit area (min-height) that leaves the strip's layout alone (the negative margin takes the extra height back). */
  .fsub.link {
    color: var(--fg); text-decoration: none; font-weight: 600;
    display: inline-flex; align-items: center; min-height: 2.75rem; margin-block: -0.9375rem;
  }
  .fsub, .fnote { font-size: 0.6875rem; color: var(--fg2); white-space: nowrap; }
  /* The link above reaches over the note: a tap there still opens it. */
  .fnote { color: var(--warn); font-weight: 600; pointer-events: none; }
</style>
