<script lang="ts">
  import { cardName, countText } from '../lib/pairingWords';
  import type { PairingCard } from '../lib/types';
  import { TYPES } from '../lib/wineTypes';
  import { openWine } from '../stores/nav';

  // Everything shown here comes from the server: it is only ever rendered as text.
  let { card }: { card: PairingCard } = $props();

  const uid = $props.id();
  const t = $derived(TYPES[card.type]);
  let photoFailed = $state(false);
  const photo = $derived(card.photoUrl && !photoFailed ? card.photoUrl : null);
  /** Vintage and region, whichever exist; this part shortens with "…", the count beside it never does. */
  const place = $derived([card.vintage == null ? null : String(card.vintage), card.region].filter(Boolean).join(' · '));
  const count = $derived((place ? ' · ' : '') + countText(card.inStock));
</script>

<button class="card" aria-label={cardName(card)} aria-describedby="{uid}-why" onclick={() => openWine(card.wineId)}>
  <span class="thumb" data-zoom-id={card.wineId} class:studio={!!photo} style:--tc={t.color} style:--toc={t.onColor} aria-hidden="true">
    {#if photo}
      <img class={card.photoKind === 'web' ? 'web' : 'own'} src={photo} alt="" loading="lazy" onerror={() => (photoFailed = true)} />
    {:else}
      <svg class="wm" width="30" height="46" viewBox="0 0 22 34" fill="currentColor"><path d="M8 1h6v7c0 2 4 3 4 8v15a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V16c0-5 4-6 4-8V1z"></path></svg>
      <b>{card.vintage ?? 'NV'}</b>
    {/if}
  </span>
  <span class="cb">
    <span class="tag">{card.label}</span>
    <span class="nm">{card.title}</span>
    <span class="mt"><span class="pl">{place}</span><span class="ct">{count}</span></span>
    <span class="why" id="{uid}-why">{card.reason}</span>
  </span>
  <svg class="go" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1 1 6 6-6 6"></path></svg>
</button>

<style>
  .card {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    width: 100%;
    min-height: 7.5rem;
    padding: 0.625rem;
    border: 0;
    border-radius: 1.25rem;
    background: var(--card);
    color: var(--fg);
    text-align: left;
    box-shadow: 0 0.0625rem 0.125rem rgba(0, 0, 0, 0.05);
    transition: transform 140ms var(--ease-out);
  }
  /* Press feedback: 140 ms to .98, transform only; none with reduced motion. */
  .card:active { transform: scale(0.98); }
  .thumb {
    position: relative;
    width: 3.5rem;
    height: 4.75rem;
    border-radius: 0.75rem;
    flex-shrink: 0;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--tc);
    color: var(--toc);
  }
  /* A wine with a photo: the light studio panel, as on the Kellari tile. */
  .thumb.studio { background: linear-gradient(180deg, var(--studio-a), var(--studio-b)); }
  .thumb img { display: block; }
  .thumb img.web { height: 100%; max-width: 100%; object-fit: contain; mix-blend-mode: multiply; }
  .thumb img.own { width: 100%; height: 100%; object-fit: cover; }
  .wm { position: absolute; right: -0.375rem; bottom: -0.5rem; opacity: 0.18; }
  .thumb b {
    position: absolute;
    left: 0.4375rem;
    bottom: 0.375rem;
    font-size: 0.9375rem;
    font-weight: 700;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
  }
  .cb { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 0.125rem; }
  .tag {
    align-self: flex-start;
    max-width: 100%;
    height: 1.375rem;
    line-height: 1.375rem;
    padding: 0 0.5rem;
    margin-bottom: 0.125rem;
    border-radius: var(--r-pill);
    background: rgba(120, 120, 128, 0.16);
    font-size: 0.75rem;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .nm {
    font-size: 0.9375rem;
    font-weight: 600;
    line-height: 1.25;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .mt { display: flex; font-size: 0.8125rem; color: var(--fg2); white-space: nowrap; }
  .pl { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .ct { flex-shrink: 0; white-space: pre; font-variant-numeric: tabular-nums; }
  .why { font-size: 0.84375rem; line-height: 1.35; overflow-wrap: anywhere; }
  .go { flex-shrink: 0; align-self: center; color: var(--fg3); }
  @media (prefers-color-scheme: dark) {
    .tag { background: rgba(120, 120, 128, 0.28); }
  }
  @media (prefers-reduced-motion: reduce) {
    .card { transition: none; }
    .card:active { transform: none; }
  }
</style>
