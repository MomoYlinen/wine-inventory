<script lang="ts">
  import { onMount } from 'svelte';
  import Loading from '../components/Loading.svelte';
  import ProfileMenu from '../components/ProfileMenu.svelte';
  import { greeting, plural } from '../lib/format';
  import { title, vintageLabel } from '../lib/names';
  import { mainCard, recentlyAdded } from '../lib/today';
  import { TYPES } from '../lib/wineTypes';
  import { goTab, openAdd, openChat, openWine } from '../stores/nav';
  import { session } from '../stores/session';
  import { listState, wines } from '../stores/wines';

  const name = $derived($session.member?.name ?? '');
  const hello = $derived(name ? `${greeting(new Date().getHours())}, ${name}` : greeting(new Date().getHours()));
  const card = $derived(mainCard($wines));
  const recent = $derived(recentlyAdded($wines, 3));
  /** Wines whose photo did not load: they fall back to the colour thumbnail. */
  const photoFailed = $state<Record<string, boolean>>({});

  onMount(() => void wines.ensureLoaded());
</script>

<div class="screen">
  <div class="bar">
    <div class="top">
      <div>
        <p class="greet muted">{hello}</p>
        <h1>Tänään</h1>
      </div>
      <ProfileMenu />
    </div>
  </div>

  {#if $listState.status === 'loading' || $listState.status === 'idle'}
    <Loading />
  {:else if $listState.status === 'error'}
    <div class="card note">
      <p class="note-title">{$listState.error}</p>
      <button class="glass pill" onclick={() => void wines.ensureLoaded()}>Yritä uudelleen</button>
    </div>
  {:else}
    <button class="cta" onclick={() => (card.target === 'add' ? openAdd() : openChat())}>
      <span class="cta-text">
        <span class="cta-title">{card.title}</span>
        <span class="cta-body">{card.body}</span>
      </span>
      <span class="glass go" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="m9 6 6 6-6 6"></path></svg>
      </span>
    </button>

    <div class="quicks">
      <button class="card quick" onclick={() => openAdd()}>
        <span class="qicon"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"></path></svg></span>
        <span><span class="q-title">Lisää viini</span><span class="muted q-sub">Kuvaa etiketti Claudelle</span></span>
      </button>
      <button class="card quick" onclick={() => goTab('cellar', { focusSearch: true })}>
        <span class="qicon"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg></span>
        <span><span class="q-title">Onko meillä?</span><span class="muted q-sub">Hae kellarista</span></span>
      </button>
    </div>

    {#if recent.length > 0}
      <div class="shead"><h2>Viimeksi lisätyt</h2></div>
      <ul class="card list">
        {#each recent as w (w.id)}
          {@const photo = w.photoUrl && !photoFailed[w.id] ? w.photoUrl : null}
          <li>
            <button class="row" onclick={() => openWine(w.id)}>
              <span class="thumb" data-zoom-id={w.id} class:studio={!!photo} aria-hidden="true" style:background={photo ? undefined : TYPES[w.type].color} style:color={TYPES[w.type].onColor}>
                {#if photo}
                  <img class={w.photoKind === 'web' ? 'web' : 'own'} src={photo} alt="" loading="lazy" onerror={() => (photoFailed[w.id] = true)} />
                {:else}
                  <svg width="16" height="26" viewBox="0 0 22 34" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M8 1h6v7c0 2 4 3 4 8v15a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V16c0-5 4-6 4-8V1z"></path><path d="M4 20h14"></path></svg>
                {/if}
              </span>
              <span class="who">
                <span class="name">{title(w)}</span>
                <span class="muted meta">{[w.vintage == null ? null : vintageLabel(w), TYPES[w.type].short].filter(Boolean).join(' · ')}</span>
              </span>
              <span class="n">
                <span class="num">{w.inStock}</span>
                <span class="unit">{plural(w.inStock, 'pullo', 'pulloa')}</span>
              </span>
            </button>
          </li>
        {/each}
      </ul>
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
    padding: calc(var(--safe-top) + 0.75rem) 1rem 0.375rem;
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
  .top { display: flex; align-items: center; justify-content: space-between; margin: 0 0.25rem; }
  .greet { margin: 0; font-size: 0.9375rem; }
  h1 { margin: 0; font-size: 2.125rem; font-weight: 700; letter-spacing: -0.02em; }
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
  .cta-title { display: block; font-size: 1.3125rem; font-weight: 700; letter-spacing: -0.01em; }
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
  .shead { margin: 1.5rem 0.25rem 0.625rem; }
  .shead h2 { margin: 0; font-size: 1.25rem; font-weight: 700; letter-spacing: -0.01em; }
  .list { list-style: none; margin: 0; padding: 0; overflow: hidden; }
  .row {
    width: 100%;
    display: grid;
    grid-template-columns: 2.75rem minmax(0, 1fr) auto;
    gap: 0.75rem;
    align-items: center;
    padding: 0.625rem 0.875rem;
    text-align: left;
    background: transparent;
    border: 0;
    position: relative;
    min-height: 2.75rem;
  }
  .list li + li .row::after {
    content: '';
    position: absolute;
    top: 0;
    left: 4.375rem;
    right: 0;
    height: 0.0625rem;
    background: var(--sep);
    transform: scaleY(0.5);
  }
  .row:active { background: var(--sep); }
  .thumb {
    width: 2.75rem;
    height: 3.625rem;
    border-radius: 0.625rem;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: inset 0 0.0625rem 0 rgba(255, 255, 255, 0.35);
  }
  .thumb.studio { background: linear-gradient(180deg, var(--studio-a), var(--studio-b)); overflow: hidden; }
  .thumb img { display: block; }
  /* full height, as on the Kellari tile: the studio cut-out's own margin keeps the bottle off the edges */
  .thumb img.web { height: 100%; max-width: 100%; object-fit: contain; mix-blend-mode: multiply; }
  .thumb img.own { width: 100%; height: 100%; object-fit: cover; }
  .who { min-width: 0; }
  .name {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    overflow-wrap: anywhere;
    font-size: 1rem;
    font-weight: 600;
    line-height: 1.25;
  }
  .meta { display: block; font-size: 0.8125rem; margin-top: 0.125rem; }
  .n { text-align: right; flex-shrink: 0; }
  .num { display: block; font-size: 1.25rem; font-weight: 600; font-variant-numeric: tabular-nums; }
  .unit { display: block; font-size: 0.6875rem; color: var(--fg3); }
  .note { padding: 1.5rem 1.25rem; text-align: center; }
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
  @media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
    .bar::before { -webkit-backdrop-filter: none; backdrop-filter: none; }
  }
</style>
