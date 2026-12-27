<script lang="ts">
  import { tiedotView } from '../lib/tiedot';
  import type { ShopId, WineDetail } from '../lib/types';
  import { TYPES } from '../lib/wineTypes';

  let { wine, shop = 'alko', onverify }: { wine: WineDetail; shop?: ShopId; onverify: () => void } = $props();

  let showAllGrapes = $state(false);
  const v = $derived(tiedotView(wine, { showAllGrapes, shop }));
  const tone = (t: number | 'rest' | null) => (t === 'rest' ? 'sgm' : t === null ? 'none' : `sg${t}`);
</script>

<section class="card sec" style:--base={TYPES[wine.type].color}>
  <h2 class="sr">Tiedot</h2>
  {#if !v.hasAny}
    <p class="none muted">Tarkempia tietoja ei vielä ole. Pyydä Claudea täydentämään ne.</p>
  {:else}
    {#if v.rows.length > 0}
      <h3>Rypäleet</h3>
      {#if v.bar.length > 0}
        <div class="blend" role="img" aria-label={v.barLabel}>
          {#each v.bar as u, i (i)}<span class={tone(u.tone)} style:flex-grow={u.share}></span>{/each}
        </div>
      {/if}
      {#each v.rows as g, i (i)}
        <div class="grow">
          {#if v.bar.length > 0}<span class="gsw {tone(g.tone)}" aria-hidden="true"></span>{/if}
          <span class="gname">{g.name}</span>
          {#if g.pct}<span class="pct">{g.pct}</span>{/if}
        </div>
      {/each}
      {#if v.moreCount > 0}
        <button class="link" aria-expanded="false" onclick={() => (showAllGrapes = true)}>Näytä kaikki ({v.moreCount})</button>
      {/if}
    {/if}
    {#if v.style}
      {#if v.rows.length > 0}<div class="tsep"></div>{/if}
      <h3>Tyyli</h3>
      <p class="style">{v.style}</p>
    {/if}
    {#if v.pairings.length > 0}
      {#if v.rows.length > 0 || v.style}<div class="tsep"></div>{/if}
      <h3>Sopii ruoalle</h3>
      <div class="pchips">{#each v.pairings as p (p)}<span class="pchip">{p}</span>{/each}</div>
    {/if}
  {/if}
</section>

{#if v.foot}
  <div class="tfoot">
    {#if v.foot.kind === 'unverified'}
      <span class="note muted">{v.foot.text}</span>
      <button class="link verify" onclick={onverify}>✓ Tiedot oikein</button>
    {:else}
      <span class="done">{v.foot.text}</span>
    {/if}
  </div>
{/if}

<style>
  .card { background: var(--card); border-radius: var(--r-card); }
  .sec { padding: 0.875rem 1rem; margin-bottom: 0.75rem; }
  h3 { margin: 0 0 0.5rem; font-size: 0.8125rem; font-weight: 600; color: var(--label); }
  .none { margin: 0; font-size: 0.875rem; }
  .style { margin: 0; font-size: 0.9375rem; }
  .blend { display: flex; height: 0.375rem; border-radius: var(--r-pill); overflow: hidden; margin-bottom: 0.5rem; }
  .blend span { flex-basis: 0; flex-shrink: 1; min-width: 0; }
  .blend span + span { margin-left: 0.1875rem; }
  .sg0 { background: var(--base); }
  .sg1 { background: color-mix(in srgb, var(--base) 78%, #8e8e93); }
  .sg2 { background: color-mix(in srgb, var(--base) 56%, #8e8e93); }
  .sg3 { background: color-mix(in srgb, var(--base) 34%, #8e8e93); }
  .sgm { background: var(--sep); }
  .grow { display: flex; align-items: baseline; gap: 0.5rem; font-size: 0.9375rem; margin-top: 0.1875rem; }
  .gname { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .pct { color: var(--fg2); white-space: nowrap; flex-shrink: 0; font-variant-numeric: tabular-nums; }
  .gsw { width: 0.5rem; height: 0.5rem; border-radius: 50%; flex-shrink: 0; align-self: flex-start; margin-top: 0.375rem; }
  .gsw.none { background: none; }
  .tsep { border-top: 0.0625rem solid var(--sep); margin: 0.75rem 0 0.625rem; }
  .pchips { display: flex; flex-wrap: wrap; gap: 0.375rem; }
  .pchip { font-size: 0.8125rem; padding: 0.25rem 0.625rem; border-radius: 0.875rem; background: var(--sep); overflow-wrap: anywhere; }
  .link { background: none; border: 0; padding: 0; font-size: 0.9375rem; color: var(--fg); font-weight: 600; min-height: 2.75rem; }
  .tfoot { display: flex; align-items: center; justify-content: space-between; gap: 0.625rem; margin: -0.25rem 0.25rem 0.875rem; min-height: 2.75rem; }
  .note { font-size: 0.75rem; min-width: 0; }
  .verify { white-space: nowrap; }
  .done { font-size: 0.8125rem; font-weight: 600; color: var(--ok); }
</style>
