<script lang="ts">
  import PlaceholderBottle from './PlaceholderBottle.svelte';
  import { centreOut, footTop, SLOT } from '../lib/shelf';
  import { title, vintageLabel } from '../lib/names';
  import type { WineListItem } from '../lib/types';
  import { preferSource } from '../lib/zoom';
  import { openWine } from '../stores/nav';

  /**
   * The Tänään shelf (home shelf design): the picked bottles stand in a row in warm light, each photo's foot on
   * the floor line. A tap lifts a bottle and shows its name; the name opens the wine, zooming out of the bottle.
   * `arrive`: play the arrival (once per app launch), as soon as the photos are in or after 600 ms.
   */
  let { wines, arrive = false }: { wines: WineListItem[]; arrive?: boolean } = $props();

  const FLOOR = 360;
  const PHOTO_H = 220;
  /** A drawn bottle as tall as a studio bottle (its body spans 196 of 200 units, a photo's 895 of 1100 px). */
  const DRAWN_H = Math.round((PHOTO_H * 895) / 1100 / 0.98);

  const order = $derived(centreOut(wines.map((w, pick) => ({ w, pick }))));
  const mid = $derived(Math.floor((order.length - 1) / 2));
  const studio = (w: WineListItem) => w.photoKind === 'web' && !!w.photoUrl;

  let lifted = $state<string | null>(null);
  let go = $state(false);
  const arts = $state<Record<string, HTMLElement>>({});

  // The arrival waits for the photos (or 600 ms), so bottles never rise onto empty space.
  // A photo still on its way when the arrival starts stays hidden, then fades in where it stands (no rise).
  const loaded = $state<Record<string, 'early' | 'late'>>({});
  $effect(() => {
    if (!arrive) return;
    const t = setTimeout(() => (go = true), 600);
    return () => clearTimeout(t);
  });
  function onPhoto(id: string) {
    loaded[id] = go ? 'late' : 'early';
    if (arrive && wines.filter(studio).every((w) => loaded[w.id])) go = true;
  }

  function tap(id: string) {
    lifted = lifted === id ? null : id;
  }
  function open(w: WineListItem) {
    const art = arts[w.id];
    if (art) preferSource(art);
    openWine(w.id);
  }

  // A tap anywhere else on the page, or a scroll, puts the bottle back (a lifted shelf lies above the title bar).
  $effect(() => {
    if (!lifted) return;
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest('.hero-shelf .bottle, .hero-shelf .tag')) lifted = null;
    };
    const down = () => (lifted = null);
    document.addEventListener('pointerdown', away);
    window.addEventListener('scroll', down, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('scroll', down);
    };
  });

  const distance = (slot: number) => Math.abs(slot - mid);
  const tagSide = (slot: number) => (slot < 2 && order.length > 4 ? 'left' : slot > order.length - 3 && order.length > 4 ? 'right' : 'centre');
</script>

<div class="hero-shelf" class:arrive={arrive && go} class:waiting={arrive && !go}>
  <div class="glow" aria-hidden="true"></div>
  <div class="floor" aria-hidden="true"></div>
  <div class="row" style:width="{order.length * SLOT}px">
    {#each order as { w, pick }, slot (w.id)}
      <div class="slot d{Math.min(distance(slot), 3)} s{Math.min(Math.ceil(pick / 2), 4)}" class:lifted={lifted === w.id} class:dim={lifted !== null && lifted !== w.id} style:left="{slot * SLOT}px">
        <button class="bottle" data-shelf-bottle aria-label={title(w)} aria-pressed={lifted === w.id} onclick={() => tap(w.id)}>
          <span class="pool" aria-hidden="true"></span>
          {#if studio(w)}
            <span class="art photo" class:pending={arrive && !loaded[w.id]} class:late={loaded[w.id] === 'late'} data-zoom-id={w.id} bind:this={arts[w.id]} style:top="{footTop(FLOOR, PHOTO_H)}px">
              <img src={w.photoUrl} alt="" onload={() => onPhoto(w.id)} onerror={() => onPhoto(w.id)} />
            </span>
          {:else}
            <span class="art drawn" data-zoom-id={w.id} bind:this={arts[w.id]} style:top="{FLOOR - (DRAWN_H * 198) / 200}px" style:height="{DRAWN_H}px">
              <PlaceholderBottle type={w.type} photo={w.photoKind !== 'web' ? w.photoUrl : null} vintage={vintageLabel(w)} />
            </span>
          {/if}
        </button>
        {#if lifted === w.id}
          <button class="tag smoke {tagSide(slot)}" aria-label="Avaa {title(w)}" onclick={() => open(w)}>
            <span>{title(w)}</span>
            <svg width="7" height="12" viewBox="0 0 8 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1 1 6 6-6 6"></path></svg>
          </button>
        {/if}
      </div>
    {/each}
  </div>
</div>

<style>
  .hero-shelf { position: absolute; left: 0; right: 0; top: 0; height: 25.625rem; overflow: hidden; }
  /* The reflections under the floor fade out before Viiniapuri's title. */
  .glow, .floor, .row {
    -webkit-mask-image: linear-gradient(#000 calc(100% - 3.25rem), transparent calc(100% - 0.5rem));
    mask-image: linear-gradient(#000 calc(100% - 3.25rem), transparent calc(100% - 0.5rem));
  }
  .glow {
    position: absolute;
    inset: 0 -3.75rem auto;
    height: 26.25rem;
    background:
      radial-gradient(ellipse 52% 50% at 50% 60%, var(--shelf-glow), transparent 72%),
      radial-gradient(ellipse 34% 26% at 50% 34%, var(--shelf-glow2), transparent 72%);
  }
  .floor {
    position: absolute;
    left: 0;
    right: 0;
    top: 22rem;
    height: 3.625rem;
    background: radial-gradient(ellipse 58% 100% at 50% 0, var(--shelf-floor), transparent 72%);
  }
  .row { position: absolute; top: 0; bottom: 0; left: 50%; translate: -50% 0; }
  .slot { position: absolute; top: 0; bottom: 0; width: 3.25rem; }
  .bottle {
    position: absolute;
    left: 0;
    top: 10rem;
    width: 3.25rem;
    height: 12.5rem;
    padding: 0;
    border: 0;
    background: none;
    -webkit-touch-callout: none;
    user-select: none;
    transition: transform 0.45s cubic-bezier(0.23, 1, 0.32, 1), opacity 0.3s ease;
  }
  .art { position: absolute; left: 50%; display: block; pointer-events: none; margin-top: -10rem; }
  .art.photo { width: 10rem; height: 13.75rem; margin-left: -5rem; }
  .art.photo img { display: block; width: 100%; height: 100%; object-fit: contain; }
  .art.drawn { width: auto; aspect-ratio: 60 / 200; translate: -50% 0; }
  .art.drawn :global(svg) { width: 100%; height: 100%; filter: drop-shadow(0 0.5rem 0.625rem rgba(0, 0, 0, 0.35)); }
  .d3 .art { filter: brightness(0.78); }
  .d2 .art { filter: brightness(0.9); }
  .pool {
    position: absolute;
    left: 50%;
    top: 11.625rem;
    width: 5.625rem;
    height: 1.5rem;
    margin-left: -2.8125rem;
    background: radial-gradient(ellipse 50% 50% at 50% 50%, rgba(255, 226, 200, 0.4), transparent 70%);
    opacity: 0;
    transition: opacity 0.3s ease;
  }
  .lifted { z-index: 3; }
  .lifted .bottle { transform: translateY(-1.125rem); }
  .lifted .pool { opacity: 1; }
  .dim .bottle { opacity: 0.45; }
  .tag {
    position: absolute;
    top: 6.25rem;
    z-index: 4;
    max-width: 14.375rem;
    height: 2.25rem;
    padding: 0 0.625rem 0 0.875rem;
    border: 0;
    border-radius: var(--r-pill);
    display: flex;
    align-items: center;
    gap: 0.375rem;
    font-family: var(--font-display);
    font-size: 1rem;
    white-space: nowrap;
    animation: tag-in 0.35s cubic-bezier(0.23, 1, 0.32, 1) both;
  }
  .tag span { overflow: hidden; text-overflow: ellipsis; }
  .tag.centre { left: 50%; translate: -50% 0; width: max-content; }
  .tag.left { left: 0; }
  .tag.right { right: 0; }
  .smoke {
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.16), rgba(255, 255, 255, 0) 60%), rgba(22, 22, 24, 0.42);
    -webkit-backdrop-filter: blur(0.875rem) saturate(140%);
    backdrop-filter: blur(0.875rem) saturate(140%);
    box-shadow: inset 0 0.0625rem 0 rgba(255, 255, 255, 0.3), 0 0.5rem 1.375rem rgba(0, 0, 0, 0.3);
    color: #fff;
  }
  @keyframes tag-in { from { opacity: 0; transform: translateY(0.5rem) scale(0.94); } to { opacity: 1; transform: none; } }

  /* Arrival: glow, then the bottles rise from the middle outwards (canvas HA1). */
  .waiting .glow, .waiting .floor, .waiting .art { opacity: 0; }
  @keyframes stand { from { opacity: 0; transform: translateY(2.5rem) scale(0.96); } to { opacity: 1; transform: none; } }
  @keyframes light { from { opacity: 0; } to { opacity: 1; } }
  .arrive .glow { animation: light 1.1s ease-out both; }
  .arrive .floor { animation: light 1.1s ease-out 0.16s both; }
  .arrive .art { animation: stand 0.8s cubic-bezier(0.23, 1, 0.32, 1) both; }
  .arrive .s0 .art { animation-delay: 0.08s; }
  .arrive .s1 .art { animation-delay: 0.16s; }
  .arrive .s2 .art { animation-delay: 0.24s; }
  .arrive .s3 .art, .arrive .s4 .art { animation-delay: 0.32s; }
  .arrive .art.pending { animation: none; opacity: 0; }
  .arrive .art.late { animation: light 0.3s ease-out both; }

  @media (prefers-reduced-motion: reduce) {
    .arrive .glow, .arrive .floor, .arrive .art { animation: light 0.2s ease-out both; }
    .lifted .bottle { transform: none; }
    .bottle { transition: opacity 0.2s ease; }
    .tag { animation: light 0.2s ease-out both; }
  }
</style>
