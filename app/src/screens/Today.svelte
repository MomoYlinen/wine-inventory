<script lang="ts">
  import { onMount } from 'svelte';
  import AskBar from '../components/AskBar.svelte';
  import HeroShelf from '../components/HeroShelf.svelte';
  import Loading from '../components/Loading.svelte';
  import ProfileMenu from '../components/ProfileMenu.svelte';
  import RecentShelf from '../components/RecentShelf.svelte';
  import { takeArrival } from '../lib/arrival';
  import { greeting } from '../lib/format';
  import { localDay, pickShelf } from '../lib/shelf';
  import { emptyCard, recentlyAdded } from '../lib/today';
  import { goTab, openAdd } from '../stores/nav';
  import { session } from '../stores/session';
  import { listState, wines } from '../stores/wines';

  // Tänään (home shelf design): the greeting is the title, the household's bottles stand on a shelf behind it,
  // Viiniapuri waits under the shelf, the newest wines stand on a second shelf.
  const name = $derived($session.member?.name ?? '');
  const hello = greeting(new Date().getHours());
  const empty = $derived(emptyCard($wines));
  const shelf = $derived(pickShelf($wines, localDay(new Date())));
  const recent = $derived(recentlyAdded($wines));
  const ready = $derived($listState.status === 'ready');

  // The arrival plays the first time Tänään shows a ready list after the app starts.
  let arrive = $state(false);
  let asked = false;
  $effect(() => {
    if (!ready || asked) return;
    asked = true;
    arrive = takeArrival();
  });

  // The bar shows its background only once the page has moved, so the glow and bottles show at the top.
  let scrolled = $state(false);
  let barH = $state(0);
  onMount(() => {
    void wines.ensureLoaded();
    const onScroll = () => (scrolled = window.scrollY > 40);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  });
</script>

<div class="screen today" class:arrive>
  {#if ready && !empty}
    <div class="hero-wrap"><HeroShelf wines={shelf} {arrive} /></div>
  {/if}

  <div class="bar" class:scrolled bind:clientHeight={barH}>
    <div class="top">
      <div>
        <h1 class="sr">Tänään</h1>
        <p class="hello">{#if name}{hello},<br />{name}{:else}{hello}{/if}</p>
      </div>
      <div class="menu"><ProfileMenu /></div>
    </div>
  </div>

  {#if $listState.status === 'loading' || $listState.status === 'idle'}
    <Loading />
  {:else if $listState.status === 'error'}
    <div class="card note">
      <p class="note-title">{$listState.error}</p>
      <button class="glass pill" onclick={() => void wines.ensureLoaded()}>Yritä uudelleen</button>
    </div>
  {:else if empty}
    <button class="cta" onclick={() => openAdd()}>
      <span class="cta-text">
        <span class="cta-title">{empty.title}</span>
        <span class="cta-body">{empty.body}</span>
      </span>
      <span class="glass go" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="m9 6 6 6-6 6"></path></svg>
      </span>
    </button>
  {:else}
    <!-- The page starts under the shelf's floor, 380 px from the top of the screen: the bar's height already holds the safe area. -->
    <div class="under-shelf" style:height="calc(23.75rem - {barH}px)"></div>
    <div class="part p1"><AskBar /></div>
    <div class="quicks part p2">
      <button class="card quick" onclick={() => openAdd()}>
        <span class="qicon"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"></path><circle cx="12" cy="13" r="3.5"></circle></svg></span>
        <span><span class="q-title">Kuvaa pullo</span><span class="muted q-sub">Tunnista mikä tahansa viini</span></span>
      </button>
      <button class="card quick" onclick={() => goTab('cellar', { focusSearch: true })}>
        <span class="qicon"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg></span>
        <span><span class="q-title">Onko meillä?</span><span class="muted q-sub">Hae kellarista</span></span>
      </button>
    </div>
    <div class="part p3"><RecentShelf wines={recent} /></div>
  {/if}
</div>

<style>
  /* flow-root: the bar's negative top margin must not collapse through, so the screen starts under the safe area and
     the shelf (top: −safe-top) lines up with the screen's top edge. */
  .screen { position: relative; display: flow-root; padding: 0 1rem 8.125rem; }
  /* The shelf spans the screen from its very top edge; it lies above the bar only while a bottle is lifted,
     so a lifted bottle's name can be tapped. */
  .hero-wrap { position: absolute; left: 0; right: 0; top: calc(-1 * var(--safe-top)); height: 25.625rem; z-index: 1; pointer-events: none; }
  .hero-wrap :global(.bottle), .hero-wrap :global(.tag) { pointer-events: auto; }
  .hero-wrap:has(:global(.lifted)) { z-index: 5; }
  .bar {
    position: sticky;
    top: 0;
    z-index: 4;
    margin: calc(-1 * var(--safe-top)) -1rem 0;
    padding: calc(var(--safe-top) + 0.75rem) 1rem 0.375rem;
    pointer-events: none;
  }
  /* Solid behind both rows of the greeting, so nothing shows through its text; the fade starts right under them. */
  .bar::before {
    content: '';
    position: absolute;
    inset: 0 0 -0.875rem;
    z-index: -1;
    background: linear-gradient(var(--bg) calc(100% - 1.25rem), transparent);
    -webkit-backdrop-filter: blur(0.5rem);
    backdrop-filter: blur(0.5rem);
    -webkit-mask-image: linear-gradient(#000 calc(100% - 1.25rem), transparent);
    mask-image: linear-gradient(#000 calc(100% - 1.25rem), transparent);
    opacity: 0;
    transition: opacity 0.2s ease;
  }
  .bar.scrolled::before { opacity: 1; }
  .top { display: flex; align-items: flex-start; justify-content: space-between; margin: 0 0.25rem; }
  .menu { pointer-events: auto; }
  .hello { margin: 0; font-family: var(--font-display); font-size: 2.375rem; line-height: 1.1; }
  .card { background: var(--card); border-radius: var(--r-card); }
  .cta {
    width: 100%;
    margin-top: 0.375rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 1.25rem;
    border-radius: 1.5rem;
    border: 0;
    text-align: left;
    background: var(--on-bg);
    color: var(--on-fg);
    box-shadow: inset 0 0.0625rem 0 rgba(255, 255, 255, 0.18), 0 0.75rem 1.875rem rgba(0, 0, 0, 0.18);
  }
  .cta-text { min-width: 0; }
  .cta-title { display: block; font-family: var(--font-display); font-size: 1.5rem; line-height: 1.25; }
  .cta-body { display: block; font-size: 0.9375rem; opacity: 0.85; margin-top: 0.25rem; }
  .go {
    width: 2.5rem;
    height: 2.5rem;
    border-radius: 50%;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    --g-fill: rgba(127, 127, 127, 0.22);
    --g-rim-a: rgba(255, 255, 255, 0.55);
    --g-rim-b: rgba(127, 127, 127, 0.12);
  }
  .under-shelf { min-height: 0; }
  .part { position: relative; z-index: 2; }
  .quicks { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.75rem; margin-top: 0.75rem; }
  .quick {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.625rem;
    padding: 1rem;
    border: 0;
    text-align: left;
    border-radius: 1.25rem;
    min-height: 2.75rem;
  }
  .qicon {
    width: 2.125rem;
    height: 2.125rem;
    border-radius: 0.625rem;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--sep);
  }
  .q-title { display: block; font-size: 1rem; font-weight: 600; }
  .q-sub { display: block; font-size: 0.8125rem; }
  .note { padding: 1.5rem 1.25rem; text-align: center; margin-top: 1rem; }
  .note p { margin: 0; }
  .note-title { font-size: 1.0625rem; font-weight: 600; overflow-wrap: anywhere; }
  .pill {
    border-radius: var(--r-pill);
    min-height: 2.75rem;
    padding: 0 1rem;
    font-size: 0.875rem;
    margin-top: 0.875rem;
    border: 0;
  }

  /* Arrival (once per launch): the greeting, then the parts under the shelf rise in, 70 ms apart. */
  @keyframes rise { from { opacity: 0; transform: translateY(0.625rem); } to { opacity: 1; transform: none; } }
  .arrive .top { animation: rise 0.36s cubic-bezier(0.23, 1, 0.32, 1) both; }
  .arrive .part { animation: rise 0.36s cubic-bezier(0.23, 1, 0.32, 1) both; }
  .arrive .p1 { animation-delay: 0.45s; }
  .arrive .p2 { animation-delay: 0.52s; }
  .arrive .p3 { animation-delay: 0.59s; }
  @media (prefers-reduced-motion: reduce) {
    @keyframes fade-only { from { opacity: 0; } to { opacity: 1; } }
    .arrive .top, .arrive .part { animation: fade-only 0.2s ease-out both; }
  }
  @media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
    .bar::before { -webkit-backdrop-filter: none; backdrop-filter: none; }
  }
</style>
