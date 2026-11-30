<script lang="ts">
  import PlaceholderBottle from './PlaceholderBottle.svelte';
  import { FOOT } from '../lib/shelf';
  import { title, vintageLabel } from '../lib/names';
  import type { WineListItem } from '../lib/types';
  import { TYPES } from '../lib/wineTypes';
  import { preferSource } from '../lib/zoom';
  import { openWine } from '../stores/nav';

  /**
   * "Viimeksi lisätyt" as a shelf (home shelf design): studio photos stand on a lit plank; a wine without one
   * yet is a drawn bottle of its type with the household's own label photo (or the vintage) on its label.
   */
  let { wines }: { wines: WineListItem[] } = $props();

  const PHOTO_H = 150;
  /** The crop ends at the photo's foot, so its mirrored reflection stays off the plank. */
  const CROP_H = Math.round(PHOTO_H * FOOT);
  const DRAWN_H = 124.5;
  /** Studio photos that did not load: their wine is drawn instead. */
  const failed = $state<Record<string, boolean>>({});
  const studio = (w: WineListItem) => w.photoKind === 'web' && !!w.photoUrl && !failed[w.id];
  const arts = $state<Record<string, HTMLElement>>({});

  function open(w: WineListItem) {
    const art = arts[w.id];
    if (art) preferSource(art);
    openWine(w.id);
  }
</script>

{#if wines.length > 0}
  <section class="recent">
    <h2>Viimeksi lisätyt</h2>
    <div class="shelf">
      <div class="plank" aria-hidden="true"></div>
      <div class="row">
        {#each wines as w (w.id)}
          <button class="item" aria-label={title(w)} onclick={() => open(w)}>
            <span class="art" data-zoom-id={w.id} bind:this={arts[w.id]} style:height="{CROP_H}px">
              {#if studio(w)}
                <img src={w.photoUrl} alt="" loading="lazy" style:height="{PHOTO_H}px" onerror={() => (failed[w.id] = true)} />
              {:else}
                <span class="drawn" style:height="{DRAWN_H}px" style:margin-top="{CROP_H - (DRAWN_H * 198) / 200}px">
                  <PlaceholderBottle type={w.type} photo={w.photoKind === 'web' ? null : w.photoUrl} vintage={vintageLabel(w)} />
                </span>
              {/if}
            </span>
            <span class="name clamp">{title(w)}</span>
            <span class="label">{TYPES[w.type].short} · {w.inStock}</span>
          </button>
        {/each}
      </div>
    </div>
  </section>
{/if}

<style>
  h2 { margin: 1.5rem 0.25rem 0.375rem; font-family: var(--font-display); font-size: 1.5rem; font-weight: 400; line-height: 1.25; }
  .shelf {
    position: relative;
    margin: 0 -1rem;
    padding: 0.5rem 2rem 0.5rem 1rem;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scroll-snap-type: x proximity;
    scrollbar-width: none;
    -webkit-mask-image: linear-gradient(90deg, #000 calc(100% - 1.75rem), transparent);
    mask-image: linear-gradient(90deg, #000 calc(100% - 1.75rem), transparent);
  }
  .shelf::-webkit-scrollbar { display: none; }
  .row { position: relative; display: flex; gap: 0.125rem; width: max-content; }
  /* The plank runs under the whole row, two pixels above the bottles' feet. */
  .plank {
    position: absolute;
    left: 0;
    right: 0;
    top: calc(0.5rem + 8.375rem);
    height: 0.625rem;
    border-radius: 0.3125rem;
    background: linear-gradient(180deg, var(--plank-a), var(--plank-b));
    box-shadow: 0 0.625rem 1.25rem var(--plank-shadow);
    min-width: 100%;
    width: max-content;
  }
  .item {
    flex-shrink: 0;
    width: 6.5rem;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 0;
    border: 0;
    background: none;
    scroll-snap-align: start;
    -webkit-touch-callout: none;
  }
  .art { position: relative; z-index: 1; width: 6.5rem; display: flex; justify-content: center; align-items: flex-start; overflow: hidden; }
  .art img { display: block; width: auto; }
  .drawn { display: block; aspect-ratio: 60 / 200; filter: drop-shadow(0 0.375rem 0.5rem rgba(0, 0, 0, 0.35)); }
  .drawn :global(svg) { width: 100%; height: 100%; }
  .name {
    width: 100%;
    margin-top: 0.875rem;
    padding: 0 0.25rem;
    font-family: var(--font-display);
    font-size: 1rem;
    line-height: 1.25;
    text-align: center;
    overflow-wrap: anywhere;
  }
  .clamp { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .label {
    margin-top: 0.125rem;
    font-size: 0.625rem;
    font-weight: 600;
    letter-spacing: 0.09em;
    text-transform: uppercase;
    color: var(--fg2);
  }
</style>
