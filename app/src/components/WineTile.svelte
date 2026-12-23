<script lang="ts">
  import { bottles } from '../lib/format';
  import { tilePlace, title, vintageLabel } from '../lib/names';
  import type { WineListItem } from '../lib/types';
  import { TYPES } from '../lib/wineTypes';

  let { wine, onopen }: { wine: WineListItem; onopen: (id: string) => void } = $props();

  const done = $derived(wine.inStock <= 0);
  const stock = $derived(done ? 'Loppunut' : bottles(wine.inStock));
  const t = $derived(TYPES[wine.type]);
  let photoFailed = $state(false);
  const photo = $derived(wine.photoUrl && !photoFailed ? wine.photoUrl : null);
</script>

<button
  class="tile"
  class:done
  aria-label="{title(wine)}, {vintageLabel(wine)}, {stock}"
  onclick={() => onopen(wine.id)}>
  <div class="art" data-zoom-id={wine.id} class:studio={!!photo} class:spark={wine.type === 'spark' && !photo} style:--tc={t.color} style:--toc={t.onColor} aria-hidden="true">
    {#if photo}
      <img class={wine.photoKind === 'web' ? 'web' : 'own'} src={photo} alt="" loading="lazy" onerror={() => (photoFailed = true)} />
    {:else}
      <svg class="wm" width="104" height="176" viewBox="0 0 22 34" fill="currentColor"><path d="M8 1h6v7c0 2 4 3 4 8v15a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V16c0-5 4-6 4-8V1z"></path></svg>
      <span class="vint">{vintageLabel(wine)}</span>
    {/if}
    <span class="count">{stock}</span>
  </div>
  <span class="name" aria-hidden="true">{title(wine)}</span>
  <span class="place muted" aria-hidden="true">{tilePlace(wine, !!photo)}</span>
</button>

<style>
  .tile {
    display: flex;
    flex-direction: column;
    gap: 0.1875rem;
    padding: 0 0 0.375rem;
    border-radius: var(--r-tile);
    background: none;
    border: 0;
    text-align: left;
    min-width: 0;
  }
  .tile.done { opacity: 0.5; }
  .art {
    height: 10.75rem;
    border-radius: var(--r-tile);
    position: relative;
    overflow: hidden;
    /* Off screen the picture is not drawn. On the art, not the tile: it would clip the art's shadow at the tile's edge. */
    content-visibility: auto;
    background-color: var(--tc);
    color: var(--toc);
    box-shadow: inset 0 0.0625rem 0 rgba(255, 255, 255, 0.45), inset 0 0 0 0.0625rem rgba(255, 255, 255, 0.08), 0 0.375rem 1rem rgba(0, 0, 0, 0.14);
  }
  .art.spark {
    background-image:
      radial-gradient(circle at 22% 70%, transparent 4px, rgba(255, 255, 255, 0.55) 4.5px, rgba(255, 255, 255, 0.55) 6px, transparent 6.5px),
      radial-gradient(circle at 78% 58%, transparent 6px, rgba(255, 255, 255, 0.5) 6.5px, rgba(255, 255, 255, 0.5) 8px, transparent 8.5px),
      radial-gradient(circle at 68% 22%, transparent 3px, rgba(255, 255, 255, 0.5) 3.5px, rgba(255, 255, 255, 0.5) 5px, transparent 5.5px),
      radial-gradient(circle at 30% 26%, transparent 2px, rgba(255, 255, 255, 0.45) 2.5px, rgba(255, 255, 255, 0.45) 3.5px, transparent 4px),
      radial-gradient(circle at 86% 84%, transparent 2.5px, rgba(255, 255, 255, 0.45) 3px, rgba(255, 255, 255, 0.45) 4px, transparent 4.5px);
  }
  /* A wine with a photo: the light studio panel instead of the type colour. */
  .art.studio { background: linear-gradient(180deg, var(--studio-a), var(--studio-b)); display: flex; align-items: center; justify-content: center; }
  .art img { display: block; }
  /* A product shot: shown whole; multiply lets its white background melt into the panel. It takes the full
     height of the block: a studio cut-out has its own margin (the bottle is 900 of 1100 px, with the shadow
     and reflection below it), so the bottle still clears the edges, and a photo fetched by URL is never cropped. */
  .art img.web { height: 100%; max-width: 100%; object-fit: contain; mix-blend-mode: multiply; }
  /* the member's own (cropped) picture: fills the block */
  .art img.own { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .wm { position: absolute; right: -1rem; bottom: -1.875rem; opacity: 0.16; }
  .vint {
    position: absolute;
    left: 0.875rem;
    bottom: 0.75rem;
    font-size: 2.125rem;
    font-weight: 700;
    letter-spacing: -0.03em;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }
  .count {
    position: absolute;
    top: 0.625rem;
    left: 0.625rem;
    height: 1.75rem;
    padding: 0 0.625rem;
    border-radius: var(--r-pill);
    background: rgba(22, 22, 24, 0.42);
    color: #fff;
    font-size: 0.8125rem;
    font-weight: 600;
    display: flex;
    align-items: center;
    box-shadow: inset 0 0.0625rem 0 rgba(255, 255, 255, 0.3);
    font-variant-numeric: tabular-nums;
  }
  /* on the light studio panel the pill needs to be darker for its white text to read (4.5:1) */
  .art.studio .count { background: rgba(22, 22, 24, 0.62); }
  .name {
    font-size: 0.9375rem;
    font-weight: 600;
    line-height: 1.25;
    padding: 0 0.25rem;
    margin-top: 0.4375rem;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .place {
    font-size: 0.8125rem;
    padding: 0 0.25rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
  }
</style>
