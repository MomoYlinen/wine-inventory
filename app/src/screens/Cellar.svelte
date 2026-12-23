<script lang="ts">
  import { onMount } from 'svelte';
  import Loading from '../components/Loading.svelte';
  import ProfileMenu from '../components/ProfileMenu.svelte';
  import CellarSegments from '../components/CellarSegments.svelte';
  import Chip from '../components/Chip.svelte';
  import TypeMeter from '../components/TypeMeter.svelte';
  import WineTile from '../components/WineTile.svelte';
  import { cellarView } from '../lib/cellar';
  import type { WineType } from '../lib/types';
  import { TYPES, TYPE_ORDER } from '../lib/wineTypes';
  import { consumeFocusSearch, nav, openWine } from '../stores/nav';
  import Drunk from './Drunk.svelte';
  import Wishes from './Wishes.svelte';
  import { listState, wines } from '../stores/wines';

  let query = $state('');
  let filter = $state<WineType | 'all'>('all');
  let showFinished = $state(false);
  let input: HTMLInputElement | undefined = $state();

  const view = $derived(cellarView($wines, { filter, query, showFinished }));
  const hasWines = $derived($wines.length > 0);

  onMount(() => {
    void wines.ensureLoaded();
    if (consumeFocusSearch()) input?.focus();
  });

  const clearSearch = () => { query = ''; input?.focus(); };
  const reset = () => { query = ''; filter = 'all'; };
</script>

<div class="screen">
  <div class="bar">
    <div class="top">
      <h1>Kellari</h1>
      <ProfileMenu />
    </div>
    <CellarSegments />
    {#if $nav.view === 'cellar'}
    <div class="glass search">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg>
      <input
        bind:this={input}
        bind:value={query}
        type="search"
        aria-label="Hae viiniä"
        placeholder="Hae viiniä"
        enterkeyhint="search"
        autocapitalize="none"
        autocorrect="off"
        autocomplete="off"
        spellcheck="false" />
      {#if query}
        <button class="clear" aria-label="Tyhjennä hakukenttä" onclick={clearSearch}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"></path></svg>
        </button>
      {/if}
    </div>
    <div class="chips" role="group" aria-label="Viinityyppi">
      <Chip label="Kaikki" pressed={filter === 'all'} onclick={() => (filter = 'all')} />
      {#each TYPE_ORDER as t (t)}
        <Chip label={TYPES[t].chip} type={t} pressed={filter === t} onclick={() => (filter = t)} />
      {/each}
    </div>
    {/if}
  </div>

  {#if $nav.view === 'wish'}
    <Wishes />
  {:else if $nav.view === 'drunk'}
    <Drunk />
  {:else if $listState.status === 'loading' || $listState.status === 'idle'}
    <Loading />
  {:else if $listState.status === 'error'}
    <div class="card note">
      <p class="note-title">{$listState.error}</p>
      <button class="glass pill" onclick={() => void wines.ensureLoaded()}>Yritä uudelleen</button>
    </div>
  {:else}
    {#if hasWines}
      <div class="summary">
        <p class="muted">{view.summary.text}</p>
        <TypeMeter meter={view.meter} />
      </div>
    {/if}

    {#each view.groups as g (g.type)}
      <div class="ghead">
        <span class="gdot" aria-hidden="true" style:background={TYPES[g.type].color}></span>
        <h2>{g.title}</h2>
        <span class="muted total">{g.total}</span>
      </div>
      <div class="grid">
        {#each g.wines as w (w.id)}
          <WineTile wine={w} onopen={openWine} />
        {/each}
      </div>
    {/each}

    {#if view.empty}
      <div class="card note">
        {#if view.empty === 'cellar'}
          <p class="note-title">Kellari on tyhjä</p>
          <p class="muted note-body">Lisää ensimmäinen viini kuvaamalla etiketti.</p>
        {:else if view.empty === 'finished'}
          <p class="note-title">Kellari on tyhjä</p>
          <p class="muted note-body">Kaikki pullot on juotu. Loppuneet viinit näkyvät, kun valitset Näytä loppuneet.</p>
        {:else if view.empty === 'search'}
          <p class="note-title">Ei osumia haulle ”{query.trim()}”</p>
          <p class="muted note-body">Sinulla ei ole tätä viiniä. Kokeile tuottajan nimeä tai poista suodatin.</p>
          <button class="glass pill" onclick={reset}>Tyhjennä haku</button>
        {:else}
          <p class="note-title">Ei viinejä tässä ryhmässä</p>
          <p class="muted note-body">{showFinished ? 'Valitse toinen viinityyppi.' : 'Loppuneet viinit näkyvät, kun kytket ne päälle alta.'}</p>
          <button class="glass pill" onclick={() => (filter = 'all')}>Näytä kaikki</button>
        {/if}
      </div>
    {/if}

    {#if hasWines}
      <div class="switchrow">
        <span id="finished-label" class="muted">Näytä loppuneet</span>
        <button class="toggle" class:on={showFinished} role="switch" aria-checked={showFinished} aria-labelledby="finished-label" onclick={() => (showFinished = !showFinished)}><span></span></button>
      </div>
    {/if}
  {/if}
</div>

<style>
  .screen { padding: 0 1rem 8.125rem; }
  .bar {
    position: sticky;
    top: 0;
    z-index: 4;
    margin: calc(-1 * var(--safe-top)) -1rem 0;
    padding: calc(var(--safe-top) + 0.75rem) 1rem 0.75rem;
  }
  .bar::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    background: linear-gradient(var(--bg) 30%, transparent);
    -webkit-backdrop-filter: blur(0.5rem);
    backdrop-filter: blur(0.5rem);
    -webkit-mask-image: linear-gradient(#000 55%, transparent);
    mask-image: linear-gradient(#000 55%, transparent);
  }
  .top { display: flex; align-items: center; justify-content: space-between; margin: 0 0.25rem 0.75rem; }
  h1 { margin: 0; font-family: var(--font-display); font-size: 2.625rem; font-weight: 400; letter-spacing: 0; line-height: 1.15; }
  .search {
    margin-top: 0.75rem;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.75rem;
    border-radius: var(--r-pill);
    padding: 0 1rem;
  }
  .search svg { color: var(--fg3); flex-shrink: 0; }
  .search:focus-within { outline: 0.125rem solid var(--fg2); outline-offset: 0.0625rem; }
  .search input {
    all: unset;
    flex: 1;
    min-width: 0;
    font-size: 1rem;
    color: var(--fg);
    align-self: stretch;
  }
  .search input::-webkit-search-cancel-button { display: none; }
  .clear {
    width: 2.75rem;
    height: 2.75rem;
    margin: 0 -1rem 0 0;
    border: 0;
    background: none;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--fg3);
    flex-shrink: 0;
  }
  .chips {
    display: flex;
    gap: 0.5rem;
    /* The row clips the chips' shadows at its padding: the extra below holds them, the negative margin takes it back. */
    margin: 0.625rem -1rem -0.75rem;
    padding: 0.25rem 1rem 1rem;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .chips::-webkit-scrollbar { display: none; }
  .summary { margin: 0.125rem 0.25rem 0.875rem; }
  .summary p { margin: 0 0 0.375rem; font-size: 0.875rem; }
  .ghead { display: flex; align-items: center; gap: 0.5rem; margin: 1.125rem 0.25rem 0.625rem; }
  .gdot { width: 0.625rem; height: 0.625rem; border-radius: 50%; flex-shrink: 0; }
  .ghead h2 { margin: 0; font-size: 1.1875rem; font-weight: 700; flex: 1; }
  .total { font-size: 0.875rem; font-variant-numeric: tabular-nums; }
  .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.75rem; }
  .card { background: var(--card); border-radius: var(--r-card); }
  .note { padding: 1.5rem 1.25rem; text-align: center; }
  .note p { margin: 0; }
  .note-title { font-size: 1.0625rem; font-weight: 600; overflow-wrap: anywhere; margin-bottom: 0.375rem !important; }
  .note-body { font-size: 0.875rem; }
  .pill {
    border-radius: var(--r-pill);
    min-height: 2.75rem;
    padding: 0 1rem;
    font-size: 0.875rem;
    margin-top: 0.875rem;
    border: 0;
  }
  .switchrow {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 0.875rem;
    padding: 0 0.25rem;
    min-height: 2.75rem;
  }
  .switchrow .muted { font-size: 0.9375rem; }
  .toggle {
    width: 3.1875rem;
    height: 1.9375rem;
    border-radius: var(--r-pill);
    background: var(--sep);
    position: relative;
    border: 0;
    padding: 0;
    flex-shrink: 0;
  }
  .toggle::after { content: ''; position: absolute; inset: -0.4375rem -0.25rem; }
  .toggle span {
    position: absolute;
    top: 0.125rem;
    left: 0.125rem;
    width: 1.6875rem;
    height: 1.6875rem;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 0.125rem 0.375rem rgba(0, 0, 0, 0.2);
    transition: transform 200ms var(--ease-out);
  }
  .toggle.on { background: #34c759; }
  .toggle.on span { transform: translateX(1.25rem); }
  @media (prefers-reduced-motion: reduce) { .toggle span { transition: none; } }
  @media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
    .bar::before { -webkit-backdrop-filter: none; backdrop-filter: none; }
  }
</style>
