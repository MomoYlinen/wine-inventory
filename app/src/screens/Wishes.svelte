<script lang="ts">
  import { onMount } from 'svelte';
  import ListRow from '../components/ListRow.svelte';
  import Loading from '../components/Loading.svelte';
  import { SOURCE } from '../lib/facts';
  import { fiPrice } from '../lib/format';
  import { rowTitle } from '../lib/names';
  import { pickPrice, vintageMark } from '../lib/shopPrice';
  import type { ShopId, WishItem } from '../lib/types';
  import { TYPES } from '../lib/wineTypes';
  import { openWine } from '../stores/nav';
  import { wishes, wishState } from '../stores/lists';
  import { shopChoice } from '../stores/shop';

  onMount(() => void wishes.ensureLoaded());

  const sub = (w: WishItem) => (w.note ? `”${w.note}”` : [w.region, TYPES[w.type].short].filter(Boolean).join(' · '));
  const price = (w: WishItem, shop: ShopId) => {
    const p = pickPrice(w.prices, shop);
    if (p) return `${SOURCE[p.source]} ${fiPrice(p.amount)}`;
    if (!w.price) return 'Ei hintaa';
    const src = w.price.source ? SOURCE[w.price.source as keyof typeof SOURCE] : '';
    return src ? `${src} ${fiPrice(w.price.amount)}` : fiPrice(w.price.amount);
  };
  const mark = (w: WishItem, shop: ShopId) => {
    const p = pickPrice(w.prices, shop);
    return p ? vintageMark(w.vintage, p.vintage)?.text : undefined;
  };
</script>

{#if $wishState.status === 'loading' || $wishState.status === 'idle'}
  <Loading />
{:else if $wishState.status === 'error'}
  <div class="card note">
    <p class="note-title">{$wishState.error}</p>
    <button class="glass pill" onclick={() => void wishes.ensureLoaded()}>Yritä uudelleen</button>
  </div>
{:else if $wishes.length === 0}
  <div class="card note"><p class="muted">Ei toiveita vielä. Kuvaa pullo ja lisää se toiveisiin.</p></div>
{:else}
  <div class="list">
    {#each $wishes as w (w.wishId)}
      <ListRow type={w.type} photoUrl={w.photoUrl} photoKind={w.photoKind} title={rowTitle(w)} sub={sub(w)} note={mark(w, $shopChoice)} onopen={() => openWine(w.wineId)}>
        {#snippet meta()}<span class="price">{price(w, $shopChoice)}</span><span class="muted by">· {w.addedBy}</span>{/snippet}
      </ListRow>
    {/each}
  </div>
{/if}

<style>
  .list { display: flex; flex-direction: column; gap: 0.625rem; margin-top: 0.25rem; }
  .card { background: var(--card); border-radius: var(--r-card); }
  .note { padding: 1.5rem 1.25rem; text-align: center; }
  .note p { margin: 0; }
  .note-title { font-size: 1.0625rem; font-weight: 600; }
  .pill { border-radius: var(--r-pill); min-height: 2.75rem; padding: 0 1rem; font-size: 0.875rem; margin-top: 0.875rem; border: 0; }
  .list :global(.price) { font-weight: 600; white-space: nowrap; }
  .by { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
</style>
