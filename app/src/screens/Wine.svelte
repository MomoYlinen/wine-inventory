<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import FactsStrip from '../components/FactsStrip.svelte';
  import LabelCamera from '../components/LabelCamera.svelte';
  import PhotoSheet from '../components/PhotoSheet.svelte';
  import ReviewSheet from '../components/ReviewSheet.svelte';
  import TiedotCard from '../components/TiedotCard.svelte';
  import { errorText } from '../lib/errors';
  import { factsView } from '../lib/facts';
  import { bottles, fiShortDate, starCount } from '../lib/format';
  import { historyView, reviewsView } from '../lib/history';
  import { origin, title, vintageLabel } from '../lib/names';
  import { read, save } from '../lib/offline';
  import { createPhotoChanger } from '../lib/photoChange';
  import { api } from '../lib/supabase';
  import type { Box, WineDetail } from '../lib/types';
  import { TYPES } from '../lib/wineTypes';
  import { riseIn } from '../lib/zoom';
  import { drunk, wishes } from '../stores/lists';
  import { back, nav, openBuy } from '../stores/nav';
  import { shopChoice } from '../stores/shop';
  import { show } from '../stores/toast';
  import { offline, wines } from '../stores/wines';

  let { id }: { id: string } = $props();

  const code = (e: unknown) => (e as { code?: string }).code ?? 'generic';
  /** A write that failed with `network` may still have committed: reload the list in the background. */
  const recheckList = (e: unknown) => { if (code(e) === 'network') void wines.refresh(); };

  let wine = $state<WineDetail | null>(null);
  let status = $state<'loading' | 'ready' | 'error'>('loading');
  let errorMessage = $state('');
  let cached = $state(false);
  let stock = $state(0);
  let descOpen = $state(false);
  let showAllEvents = $state(false);
  let verified = $state(false);
  let drinking = $state(false);
  let verifying = $state(false);
  let eventId = $state<string | null>(null);
  let sheetOpen = $state(false);
  let sheetNo = 0;
  let saving = $state(false);
  let sheetError = $state('');
  let photoFailed = $state(false);
  let photoSheet = $state(false);
  let camera = $state(false);
  let photoBusy = $state(false);
  let photoButton = $state<HTMLButtonElement>();
  let drinkButton = $state<HTMLButtonElement>();
  let heading = $state<HTMLHeadingElement>();

  const detail = $derived(wine ? { ...wine, specsVerified: wine.specsVerified || verified } : null);
  const year = new Date().getFullYear();
  // Until the detail arrives the hero is drawn from the list row, so the page can grow out of its tile
  // with the photo already in place.
  const listed = $derived($wines.find((w) => w.id === id) ?? null);
  const shown = $derived(wine ?? listed);
  const t = $derived(shown ? TYPES[shown.type] : null);
  const facts = $derived(wine ? factsView(wine, year, $shopChoice) : null);
  const history = $derived(wine ? historyView(wine, showAllEvents) : null);
  const reviews = $derived(wine ? reviewsView(wine) : []);
  const photo = $derived(shown?.photoUrl && !photoFailed ? shown.photoUrl : null);
  /** The wine has a photo on record (even if it did not load just now). */
  const hasPhoto = $derived(!!wine?.photoPath);
  const photoLabel = $derived(hasPhoto ? 'Vaihda kuva' : 'Lisää kuva');
  const longDesc = $derived((wine?.description?.length ?? 0) > 200);
  const stockNow = $derived(wine ? stock : (listed?.inStock ?? 0));
  const wish = $derived(wine?.openWish ?? null);
  // A wine that was never in the cellar (saved from a scan) is "Ei kellarissa"; one that ran out is "Loppunut".
  const hadStock = $derived(!wine || wine.events.length > 0);
  const stockText = $derived(
    stockNow > 0 ? bottles(stockNow)
      : wish ? `Toiveissa · ${wish.by}`
      : hadStock ? 'Loppunut' : 'Ei kellarissa',
  );
  /** Edits to the wish, the tastings and the stock need the network; a saved copy is read-only. */
  const locked = $derived($offline || cached);
  const backLabel = $derived($nav.chat ? 'Viiniapuri' : $nav.from === 'today' ? 'Tänään' : 'Kellari');

  // Every load/refresh takes a token; only the latest one may apply its response or write the cache.
  let seq = 0;
  onDestroy(() => seq++);

  async function load() {
    const mine = ++seq;
    status = 'loading';
    try {
      const w = await api.getWine(id);
      if (mine !== seq) return;
      wine = w;
      stock = w.inStock;
      cached = false;
      save(`wine:${id}`, w);
      status = 'ready';
    } catch (e) {
      if (mine !== seq) return;
      const saved = read<WineDetail>(`wine:${id}`);
      if (saved) {
        wine = saved;
        stock = saved.inStock;
        cached = true;
        status = 'ready';
      } else {
        errorMessage = errorText(code(e));
        status = 'error';
      }
    }
  }

  /** Refreshes Historia and Arviot after a change. A failure is ignored. */
  async function refresh(syncStock = false) {
    const mine = ++seq;
    try {
      const w = await api.getWine(id);
      if (mine !== seq) return;
      wine = w;
      save(`wine:${id}`, w);
      if (syncStock && !drinking) stock = w.inStock;
    } catch {
      // the screen already shows the result of the action
    }
  }

  $effect(() => {
    id;
    untrack(() => void load());
  });

  // Back from the buy flow, or the list learning of a stock change (an undo of the purchase): reload the wine.
  let wasAdding = false;
  $effect(() => {
    const adding = !!$nav.add;
    untrack(() => {
      if (wasAdding && !adding && status === 'ready' && !cached) void refresh(true);
      wasAdding = adding;
    });
  });
  let listedStock: number | undefined;
  $effect(() => {
    const n = listed?.inStock;
    untrack(() => {
      // The wine leaving the list (its only purchase was undone) is a change too.
      const changed = listedStock !== undefined && n !== listedStock;
      listedStock = n;
      if (changed && status === 'ready' && !cached && n !== stock && !drinking) void refresh(true);
    });
  });

  // The wish note: the field follows the wish (a reload, an undo) and saves on blur when it changed.
  let noteText = $state('');
  let noteKey = '';
  $effect(() => {
    const key = `${wish?.id ?? ''}\n${wish?.note ?? ''}`;
    if (key !== noteKey) { noteKey = key; noteText = wish?.note ?? ''; }
  });
  let working = $state(false);
  const reloadLists = () => { void wishes.refresh(); void drunk.refresh(); };

  /** One wish/tasting action: at most one toast with Kumoa; afterwards the wine and the lists are reloaded. */
  async function act(work: () => Promise<{ text: string; undo: () => Promise<unknown> }>) {
    if (working || !wine) return;
    working = true;
    try {
      const { text, undo: undoWork } = await work();
      show(text, {
        undo: async () => {
          try { await undoWork(); } catch (e) { show(errorText(code(e))); }
          void refresh(true);
          reloadLists();
        },
      });
    } catch (e) {
      show(errorText(code(e)));
      recheckList(e);
    }
    // Stay busy until the reload is in, so a second tap cannot act on the old wish or tasting.
    try { await refresh(true); } finally { working = false; }
    reloadLists();
  }
  const removeWish = () => act(async () => {
    const wishId = wish!.id;
    await api.removeWish(wishId);
    return { text: 'Poistettu toiveista', undo: () => api.reopenWish(wishId) };
  });
  const drankElsewhere = () => act(async () => {
    const r = await api.saveScan('tasting', { wineId: id });
    return { text: 'Lisätty juotuihin', undo: () => api.undoTasting(r.id) };
  });
  const removeTasting = (tastingId: string) => act(async () => {
    await api.undoTasting(tastingId);
    return { text: 'Merkintä poistettu', undo: () => api.restoreTasting(tastingId) };
  });
  async function saveNote() {
    if (!wish || locked) return;
    const next = noteText.trim() || null;
    if (next === (wish.note ?? null)) { noteText = wish.note ?? ''; return; }
    try {
      await api.setWishNote(wish.id, next);
    } catch (e) {
      show(errorText(code(e)));
      recheckList(e);
      return;
    }
    void refresh();
    void wishes.refresh();
  }

  // The list can learn of a photo while this page is open: the automatic photo after adding a wine
  // arrives in the background. Reload the wine once for each such change (not in a loop if they disagree).
  let listedPath: string | null | undefined;
  $effect(() => {
    const row = $wines.find((w) => w.id === id);
    if (!row || status !== 'ready' || cached) return;
    const listed = row.photoPath ?? null;
    untrack(() => {
      if (listed === (wine?.photoPath ?? null) || listed === listedPath) return;
      listedPath = listed;
      photoFailed = false;
      void refresh();
    });
  });

  // Replacing and removing the photo. After a change the wine and the list are reloaded.
  const changer = createPhotoChanger(untrack(() => id), {
    api,
    toast: { show },
    onChanged: () => { photoFailed = false; void refresh(); void wines.refresh(); },
  });
  async function changePhoto(work: () => Promise<void>) {
    if (photoBusy) return;
    photoBusy = true;
    try { await work(); } finally { photoBusy = false; }
    await closePhotoSheet();
  }
  async function closePhotoSheet() {
    photoSheet = false;
    await tick();
    photoButton?.focus();
  }
  function openCamera() {
    photoSheet = false;
    camera = true;
  }
  async function closeCamera() {
    camera = false;
    await tick();
    photoButton?.focus();
  }
  function taken(shot: Blob, frame: Box | null) {
    camera = false;
    void changePhoto(() => changer.take(shot, frame));
  }

  async function closeSheet() {
    sheetOpen = false;
    await tick();
    (drinkButton ?? heading)?.focus();
  }

  async function drink() {
    if (drinking || !wine) return;
    drinking = true;
    const before = stock;
    stock = before - 1;
    let result;
    try {
      result = await api.drinkBottle(id);
    } catch (e) {
      stock = before;
      drinking = false;
      show(errorText(code(e)));
      void refresh(true);
      recheckList(e);
      return;
    }
    drinking = false;
    stock = result.inStock;
    wines.patchStock(id, result.inStock);
    eventId = result.eventId;
    sheetError = '';
    sheetNo++;
    show(`Merkitty juoduksi: ${title(wine)}`, { undo });
    sheetOpen = true;
    void refresh();
  }

  async function undo() {
    void closeSheet();
    try {
      const r = await api.undoLast();
      if (r.wineId === id) stock = r.inStock;
      wines.patchStock(r.wineId, r.inStock);
      void refresh();
    } catch (e) {
      show(errorText(code(e)));
      void refresh(true);
      recheckList(e);
    }
  }

  async function saveReview(rating: number | null, note: string) {
    if (saving || !eventId) return;
    saving = true;
    sheetError = '';
    const mine = sheetNo;
    const stillOpen = () => sheetOpen && mine === sheetNo;
    try {
      await api.reviewWine(id, eventId, rating, note);
    } catch (e) {
      saving = false;
      if (stillOpen()) sheetError = errorText(code(e));
      else show(errorText(code(e)));
      recheckList(e);
      return;
    }
    saving = false;
    if (stillOpen()) void closeSheet();
    void refresh();
  }

  async function verify() {
    if (verifying) return;
    verifying = true;
    verified = true;
    try {
      await api.markVerified(id);
      void refresh();
    } catch (e) {
      verified = false;
      show(errorText(code(e)));
      recheckList(e);
    }
    verifying = false;
  }
</script>

<main class="wine" class:withwish={!!wish && stock <= 0 && !cached} inert={sheetOpen || photoSheet || camera}>
  <div class="hero" class:neutral={!shown} class:studio={!!photo} class:spark={shown?.type === 'spark' && !photo} style:--tc={t?.color} style:--toc={t?.onColor}>
    {#if photo}
      <!-- flip: from the tile's photo to here (lib/zoom.ts); dive: into the label and back; img: the scroll motion -->
      <div class="flip" data-zoom-flip><div class="dive" data-zoom-dive>
        <img class={shown?.photoKind === 'web' ? 'web' : 'own'} src={photo} alt="" onerror={() => (photoFailed = true)} />
      </div></div>
    {:else if shown}
      <svg width="74" height="124" viewBox="0 0 22 34" fill="rgba(255,255,255,.16)" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" aria-hidden="true"><path d="M8 1h6v7c0 2 4 3 4 8v15a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V16c0-5 4-6 4-8V1z"></path><path d="M4 20h14"></path></svg>
    {/if}
    {#if shown}<span class="glass stock" class:glass-light={!!photo} {@attach riseIn(1)}>{stockText}</span>{/if}
    {#if wine && !cached}
      <button class="glass swap" class:glass-light={!!photo} aria-label={photoLabel} bind:this={photoButton} onclick={() => (photoSheet = true)} {@attach riseIn(2)}>
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"></path><circle cx="12" cy="13" r="3.5"></circle></svg>
      </button>
    {/if}
  </div>

  <button class="glass floating back" class:glass-light={!!photo} onclick={back} data-zoom-fixed {@attach riseIn(0)}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="m15 18-6-6 6-6"></path></svg>{backLabel}
  </button>

  {#if status === 'loading' && !wine}
    <p class="loading sr" role="status">Ladataan…</p>
  {:else if status === 'error'}
    <div class="card sec failed">
      <p class="msg">{errorMessage}</p>
      <button class="glass retry" onclick={() => void load()}>Yritä uudelleen</button>
    </div>
  {:else if wine && detail && facts && history}
    <h1 bind:this={heading} tabindex="-1" {@attach riseIn(3)}>{title(wine)} {vintageLabel(wine)}</h1>
    {#if origin(wine)}<p class="origin muted" {@attach riseIn(4)}>{origin(wine)}</p>{/if}

    {#if wish}
      <section class="card sec wish" aria-label="Toive" {@attach riseIn(4)}>
        <h2>{wish.by} · {fiShortDate(wish.createdAt)}</h2>
        <label class="notefield">
          <span class="notelab">Muistiinpano</span>
          <textarea rows="2" maxlength="500" bind:value={noteText} onblur={() => void saveNote()} disabled={locked} placeholder="Esim. mistä kuulit tästä"></textarea>
        </label>
        {#if stock > 0}
          <button class="link" onclick={() => void removeWish()} disabled={locked || working}>Poista toiveista</button>
        {/if}
      </section>
    {/if}

    <div {@attach riseIn(5)}><FactsStrip facts={facts.facts} tight={facts.window !== null} onswap={(shop) => shopChoice.set(shop)} /></div>
    {#if facts.window}
      {@const win = facts.window}
      <div class="wrow" {@attach riseIn(6)}>
        <span class="muted">Juomaikkuna</span>
        <span>
          <span class="fval">{win.range}</span>
          <span class="muted">·</span>
          <span class="wstat" class:ok={win.status === 'ready'} class:warn={win.status !== 'ready'}>{win.text}</span>
        </span>
      </div>
    {/if}

    {#if wine.description}
      <section class="desc" aria-label="Kuvaus" {@attach riseIn(7)}>
        <p id="desc-text" class:clamp4={longDesc && !descOpen}>{wine.description}</p>
        {#if longDesc}
          <button class="link" aria-expanded={descOpen} aria-controls="desc-text" onclick={() => (descOpen = !descOpen)}>
            {descOpen ? 'Näytä vähemmän' : 'Näytä enemmän'}
          </button>
        {/if}
      </section>
    {/if}

    <div {@attach riseIn(8)}><TiedotCard wine={detail} shop={$shopChoice} onverify={() => void verify()} /></div>

    <section class="card sec" {@attach riseIn(9)}>
      <h2>Arviot</h2>
      {#each reviews as r, i (i)}
        <div class="review">
          <div class="avatar" aria-hidden="true">{r.initial}</div>
          <div class="rbody">
            <div class="rname">{r.name}</div>
            {#if r.stars}<div class="rstars" role="img" aria-label={starCount(r.stars.length)}>{r.stars}</div>{/if}
            {#if r.note}<div class="rnote">{r.note}</div>{/if}
          </div>
        </div>
      {/each}
      {#if reviews.length === 0}
        <p class="muted none">Ei vielä arvioita. Kerro Claudelle, miltä viini maistui.</p>
      {/if}
    </section>

    <section class="card sec" {@attach riseIn(10)}>
      <h2>Historia</h2>
      {#each history.rows as e, i (i)}
        <div class="ev">
          <span class="evtext">{e.text}</span>
          <span class="evright">
            <span class="evdate">{e.date}</span>
            {#if e.tastingId}
              <button class="link small" aria-label="Poista juomismerkintä" onclick={() => void removeTasting(e.tastingId!)} disabled={locked || working}>Poista</button>
            {/if}
          </span>
        </div>
      {/each}
      {#if history.moreCount > 0}
        <button class="more" aria-expanded="false" onclick={() => (showAllEvents = true)}>Näytä kaikki ({history.moreCount})</button>
      {/if}
    </section>

    {#if stock > 0 && !cached}
      <div class="glass drinkbar" data-zoom-fixed {@attach riseIn(11)}>
        <button class="primary" bind:this={drinkButton} onclick={() => void drink()}>Merkitse juoduksi</button>
      </div>
    {:else if wish && stock <= 0 && !cached}
      <div class="glass drinkbar wishbar" data-zoom-fixed {@attach riseIn(11)}>
        <button class="btn" onclick={() => void drankElsewhere()} disabled={$offline || working}>Joimme tämän</button>
        <button class="btn" onclick={() => void removeWish()} disabled={$offline || working}>Poista</button>
        <button class="primary" onclick={() => openBuy(id, title(wine!))} disabled={$offline || working}>Ostettu – lisää kellariin</button>
      </div>
    {/if}

  {/if}
</main>

<!-- Outside the page so the page can be inert behind them. -->
{#if photoSheet && wine}
  <PhotoSheet
    heading={photoLabel}
    {hasPhoto}
    busy={photoBusy}
    ontake={openCamera}
    onpick={(file) => void changePhoto(() => changer.pick(file))}
    onremove={() => void changePhoto(() => changer.remove())}
    onclose={() => void closePhotoSheet()} />
{/if}
{#if camera}
  <div class="camera" role="dialog" aria-modal="true" aria-label="Ota uusi kuva">
    <LabelCamera oncapture={taken} oncancel={() => void closeCamera()} />
  </div>
{/if}

{#if sheetOpen && wine}
  <ReviewSheet wineTitle={title(wine)} {saving} error={sheetError} onsave={(r, n) => void saveReview(r, n)} onclose={() => void closeSheet()} />
{/if}

<style>
  .wine {
    position: relative;
    padding: 0 1rem calc(7.5rem + var(--safe-bottom));
    margin-top: calc(-1 * var(--safe-top));
  }
  .wine.withwish { padding-bottom: calc(11rem + var(--safe-bottom)); }
  .hero {
    margin: 0 -1rem;
    height: calc(23.75rem + var(--safe-top));
    padding-top: calc(2.5rem + var(--safe-top));
    border-radius: 0 0 var(--r-sheet) var(--r-sheet);
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
    overflow: hidden;
    background-color: var(--tc);
    color: var(--toc);
  }
  .hero.neutral { background-color: var(--sep); }
  .hero.spark {
    background-image:
      radial-gradient(circle at 22% 70%, transparent 4px, rgba(255, 255, 255, 0.55) 4.5px, rgba(255, 255, 255, 0.55) 6px, transparent 6.5px),
      radial-gradient(circle at 78% 58%, transparent 6px, rgba(255, 255, 255, 0.5) 6.5px, rgba(255, 255, 255, 0.5) 8px, transparent 8.5px),
      radial-gradient(circle at 68% 22%, transparent 3px, rgba(255, 255, 255, 0.5) 3.5px, rgba(255, 255, 255, 0.5) 5px, transparent 5.5px),
      radial-gradient(circle at 30% 26%, transparent 2px, rgba(255, 255, 255, 0.45) 2.5px, rgba(255, 255, 255, 0.45) 3.5px, transparent 4px),
      radial-gradient(circle at 86% 84%, transparent 2.5px, rgba(255, 255, 255, 0.45) 3px, rgba(255, 255, 255, 0.45) 4px, transparent 4.5px);
  }
  /* A wine with a photo: a light studio panel, with the type colour as a stripe along the bottom. */
  .hero.studio { background: linear-gradient(180deg, var(--studio-a), var(--studio-b)); color: #1c1c1e; }
  .hero.studio::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 0.375rem; background: var(--tc); }
  .hero img { display: block; }
  .flip { transform-origin: 50% 50%; }
  /* the label sits about two thirds down a studio shot */
  .dive { transform-origin: 50% 65%; }
  /* A product shot: shown whole; multiply lets its white background melt into the panel.
     No drop shadow: a real photo has no transparency, so the shadow would outline its rectangle. */
  /* A fixed 218 × 300 box (the studio canvas, 800 × 1100): the zoom can measure it before the photo loads. */
  .hero img.web { width: 13.625rem; height: 18.75rem; max-width: 80vw; object-fit: contain; mix-blend-mode: multiply; }
  /* Scroll: as the hero scrolls away, the product shot sinks a little behind the page (parallax), grows a
     touch and tips, pivoting on its floor line; its baked-in shadow moves with it. Scroll-driven, so it runs on
     the compositor with no script. Without support (iOS < 26) or with reduced motion it stays still.
     Studio shots stand on a floor line at 91 % of the canvas (y 1000 of 1100), about 2.6rem above the hero's
     bottom edge: the 2rem sink keeps the bottle above the stripe and only the faint reflection goes behind it.
     The timeline is named on the hero because the hero's overflow: hidden makes it a scroll container, so a
     plain view() on the photo would follow the hero instead of the page (.scroll in App.svelte).
     Multiply stays: studio cut-outs are transparent, but photos fetched later by URL still have a white
     background, which the blend hides even while the photo turns. */
  @supports (animation-timeline: view()) {
    @media (prefers-reduced-motion: no-preference) {
      .hero.studio { view-timeline: --hero block; }
      .hero img.web {
        transform-origin: 50% 91%;
        animation: bottle-drift linear both;
        animation-timeline: --hero;
        /* done by the time half the hero has scrolled away: short pages scroll only ~120 px */
        animation-range: exit 0% exit 50%;
      }
    }
  }
  @keyframes bottle-drift {
    to { transform: translateY(2rem) scale(1.04) rotate(-2deg); }
  }
  /* the member's own (cropped) picture: a card */
  .hero img.own { width: 12.75rem; height: 15.75rem; object-fit: cover; border-radius: 0.875rem; box-shadow: 0 0.875rem 1.875rem rgba(0, 0, 0, 0.22); transform: translateY(0.25rem); }
  .stock {
    position: absolute;
    left: 1rem;
    bottom: 1rem;
    border-radius: var(--r-pill);
    padding: 0.4375rem 0.8125rem;
    font-size: 0.875rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .swap {
    position: absolute;
    right: 1rem;
    bottom: 0.75rem;
    width: 2.75rem;
    height: 2.75rem;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .camera { position: fixed; inset: 0; z-index: 10; background: #0b0b0c; color: #fff; }
  .back {
    position: fixed;
    top: calc(0.75rem + var(--safe-top));
    left: calc(1rem + var(--safe-left));
    z-index: 5;
    min-height: 2.75rem;
    min-width: 2.75rem;
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.5625rem 0.9375rem 0.5625rem 0.6875rem;
    border-radius: var(--r-pill);
    font-size: 0.9375rem;
    font-weight: 500;
  }
  h1 {
    font-family: var(--font-display);
    font-size: 2.125rem;
    font-weight: 400;
    letter-spacing: 0;
    margin: 1.125rem 0.25rem 0.125rem;
    line-height: 1.15;
    overflow-wrap: anywhere;
    outline: none;
  }
  .origin { font-size: 0.875rem; margin: 0 0.25rem; overflow-wrap: anywhere; }
  .wrow {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.75rem;
    padding: 0.75rem 0.25rem;
    margin-bottom: 1.125rem;
    border-bottom: 0.0625rem solid var(--sep);
    font-size: 0.875rem;
  }
  .fval { font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .wstat { font-weight: 600; }
  .wstat.ok { color: var(--ok); }
  .wstat.warn { color: var(--warn); }
  .desc { margin: 0.25rem 0.25rem 1.25rem; }
  .desc p { margin: 0; font-size: 1.0625rem; line-height: 1.5; overflow-wrap: anywhere; }
  .clamp4 { display: -webkit-box; -webkit-line-clamp: 4; line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
  .link, .more {
    background: none;
    border: 0;
    padding: 0;
    font-size: 0.9375rem;
    color: var(--fg);
    font-weight: 600;
    min-height: 2.75rem;
  }
  .card { background: var(--card); border-radius: var(--r-card); }
  .sec { padding: 0.875rem 1rem; margin-bottom: 0.75rem; }
  .sec h2 { margin: 0 0 0.5rem; font-size: 0.8125rem; font-weight: 600; color: var(--label); }
  .none { margin: 0; font-size: 0.875rem; }
  .review { display: flex; gap: 0.625rem; align-items: flex-start; padding: 0.375rem 0; font-size: 0.9375rem; }
  .avatar {
    width: 1.875rem;
    height: 1.875rem;
    border-radius: 50%;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 0.75rem;
    font-weight: 600;
    background: var(--sep);
  }
  .rbody { min-width: 0; }
  .rname { font-size: 0.8125rem; font-weight: 600; overflow-wrap: anywhere; }
  .rstars { color: var(--star); letter-spacing: 0.0625rem; font-size: 0.8125rem; }
  .rnote { overflow-wrap: anywhere; }
  .ev {
    display: flex;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.5rem 0;
    font-size: 0.9375rem;
    border-top: 0.0625rem solid var(--sep);
  }
  .ev:first-of-type { border-top: 0; }
  .evtext { min-width: 0; overflow-wrap: anywhere; }
  .evright { display: flex; align-items: center; gap: 0.75rem; flex-shrink: 0; }
  .evdate { color: var(--label); white-space: nowrap; }
  .link.small { font-size: 0.875rem; font-weight: 500; color: var(--fg2); min-width: 2.75rem; }
  .wish { margin-top: 1rem; }
  .wish h2 { overflow-wrap: anywhere; }
  .notefield { display: block; }
  .notelab { display: block; font-size: 0.75rem; color: var(--fg2); margin-bottom: 0.125rem; }
  .notefield textarea {
    all: unset;
    box-sizing: border-box;
    display: block;
    width: 100%;
    min-height: 2.75rem;
    font-size: 1rem;
    line-height: 1.4;
    color: var(--fg);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .notefield textarea::placeholder { color: var(--fg3); }
  .notefield textarea:focus-visible { outline: 0.125rem solid var(--fg); outline-offset: 0.125rem; border-radius: 0.25rem; }
  .wish .link { display: block; margin-top: 0.25rem; }
  .link:disabled, .wishbar button:disabled { opacity: 0.45; cursor: default; }
  .more { padding-top: 0.5rem; }
  .failed { margin-top: 1.25rem; display: flex; flex-direction: column; align-items: flex-start; gap: 0.75rem; }
  .msg { margin: 0; font-size: 1rem; font-weight: 600; }
  .retry { border-radius: var(--r-pill); min-height: 2.75rem; padding: 0 1rem; font-size: 0.9375rem; }
  .drinkbar {
    position: fixed;
    left: calc(1rem + var(--safe-left));
    right: calc(1rem + var(--safe-right));
    bottom: calc(1.75rem + var(--safe-bottom));
    z-index: 6;
    padding: 0.375rem;
    border-radius: 1.5rem;
  }
  .wishbar { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.375rem; }
  .wishbar .primary { grid-column: 1 / -1; min-height: 3.25rem; }
  .btn {
    min-height: 3rem;
    border: 0;
    border-radius: var(--r-button);
    padding: 0.75rem 0.625rem;
    font-size: 1rem;
    font-weight: 600;
    background: var(--sep);
    color: var(--fg);
  }
  .primary {
    width: 100%;
    min-height: 2.75rem;
    border: 0;
    border-radius: var(--r-button);
    padding: 0.9375rem;
    font-size: 1.0625rem;
    font-weight: 600;
    background: var(--on-bg);
    color: var(--on-fg);
  }
</style>
