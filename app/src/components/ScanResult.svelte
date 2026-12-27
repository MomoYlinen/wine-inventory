<script lang="ts">
  // The result of a scan, drawn like the wine page but read-only: hero, facts, drinking window, description,
  // pairings and the three actions. What the wine already is for the household shows in the badge and a card.
  import { drinkWindow, SOURCE, type Fact } from '../lib/facts';
  import { bottles, fiPercent, fiPrice, fiShortDate } from '../lib/format';
  import type { Draft } from '../lib/addFlow';
  import { vintageMark } from '../lib/shopPrice';
  import type { RefPriceFields, ScanMatch } from '../lib/types';
  import { TYPES, typeFromDb } from '../lib/wineTypes';
  import FactsStrip from './FactsStrip.svelte';

  let { draft, price, match, preview, busy, blocked, error = null, onwish, ondrank, oncellar, onretake, onopen }: {
    draft: Draft;
    price: RefPriceFields | null;
    match: ScanMatch | null;
    /** The member's photo cropped to the label, or null. */
    preview: string | null;
    busy: boolean;
    blocked: boolean;
    error?: string | null;
    onwish: () => void;
    ondrank: () => void;
    oncellar: () => void;
    onretake: () => void;
    /** Opens the matched wine's own page. */
    onopen: () => void;
  } = $props();

  const t = $derived(draft.color ? TYPES[typeFromDb(draft.color)] : null);
  const titleText = $derived(`${[draft.producer, draft.name].filter(Boolean).join(' ')} ${draft.vintage ?? 'NV'}`);
  const origin = $derived(
    [draft.appellation, [draft.region, draft.country].filter(Boolean).join(', ')].filter(Boolean).join(' · '),
  );

  const stock = $derived(match?.inStock ?? 0);
  const badge = $derived.by(() => {
    if (match && stock > 0) return `Kellarissa ${bottles(stock)}`;
    if (match?.openWish) return 'Toiveissa';
    if (match?.lastDrunkAt && fiShortDate(match.lastDrunkAt)) return `Juotu ${fiShortDate(match.lastDrunkAt)}`;
    return 'Ei kellarissa';
  });
  const known = $derived.by(() => {
    if (!match) return null;
    if (stock > 0) return 'Teillä on tämä viini.';
    if (match.openWish) return 'Toiveissa.';
    if (match.lastDrunkAt) return 'Olette juoneet tämän.';
    return null;
  });

  const facts = $derived.by(() => {
    const out: Fact[] = [];
    if (t) out.push({ label: 'Tyyppi', value: t.short, sub: draft.style ?? '' });
    const grapes = draft.grapes ?? [];
    if (grapes.length > 0) {
      const rest = grapes.length === 2 ? `+ ${grapes[1].grape}` : grapes.length > 2 ? `+ ${grapes.length - 1} muuta` : '';
      out.push({ label: 'Rypäleet', value: grapes[0].grape, sub: rest });
    }
    if (draft.abv != null) out.push({ label: 'Alkoholi', value: fiPercent(draft.abv), sub: '' });
    if (price) out.push({ label: SOURCE[price.ref_price_source] ?? 'Hinta', value: fiPrice(price.ref_price), sub: 'Katso →', href: price.ref_price_url, note: vintageMark(draft.vintage ?? null, price.ref_price_vintage ?? null)?.text });
    return out;
  });
  const win = $derived(drinkWindow(draft.drink_from, draft.drink_until, new Date().getFullYear()));
  const pairings = $derived(draft.pairings ?? []);
  const off = $derived(busy || blocked);
</script>

<main class="result">
  <div class="hero" class:neutral={!t} class:studio={!!preview} class:spark={draft.color === 'sparkling' && !preview} style:--tc={t?.color} style:--toc={t?.onColor}>
    {#if preview}
      <img class="own" src={preview} alt="" />
    {:else if t}
      <svg width="74" height="124" viewBox="0 0 22 34" fill="rgba(255,255,255,.16)" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" aria-hidden="true"><path d="M8 1h6v7c0 2 4 3 4 8v15a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V16c0-5 4-6 4-8V1z"></path><path d="M4 20h14"></path></svg>
    {/if}
    <span class="glass stock" class:glass-light={!!preview}>{#if stock > 0}<span class="dot" aria-hidden="true"></span>{/if}{badge}</span>
  </div>

  <button class="glass floating back" class:glass-light={!!preview} onclick={onretake} disabled={busy}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="m15 18-6-6 6-6"></path></svg>Kuvaa uusi
  </button>

  <h1 id="add-h">{titleText}</h1>
  {#if origin}<p class="origin muted">{origin}</p>{/if}

  {#if known}
    <div class="card owned">
      <span>{known}</span>
      <button class="open" onclick={onopen} disabled={busy}>Avaa viinin sivu<span class="chev" aria-hidden="true">›</span></button>
    </div>
  {/if}

  {#if facts.length > 0}<FactsStrip {facts} tight={win !== null} />{/if}
  {#if win}
    <div class="wrow">
      <span class="muted">Juomaikkuna</span>
      <span>
        <span class="fval">{win.range}</span>
        <span class="muted">·</span>
        <span class="wstat" class:ok={win.status === 'ready'} class:warn={win.status !== 'ready'}>{win.text}</span>
      </span>
    </div>
  {/if}

  {#if draft.description}
    <section class="desc" aria-label="Kuvaus"><p>{draft.description}</p></section>
  {/if}

  {#if pairings.length > 0}
    <section class="card sec">
      <h2>Sopii</h2>
      {#each pairings as p (p)}<div class="kv">{p}</div>{/each}
    </section>
  {/if}

  {#if error}<p class="err" role="alert">{error}</p>{/if}

  <div class="glass drinkbar">
    <button class="btn" onclick={onwish} disabled={off}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"></path></svg>Toiveisiin
    </button>
    <button class="btn" onclick={ondrank} disabled={off}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M8 3h8l-1 7a3 3 0 0 1-6 0zM12 13v7M8.5 20h7"></path></svg>Joimme tämän
    </button>
    <button class="btn primary" onclick={oncellar} disabled={off}>{stock > 0 ? 'Lisää pullo kellariin' : 'Lisää kellariin'}</button>
  </div>
</main>

<style>
  .result {
    position: relative;
    padding: 0 1rem calc(11rem + var(--safe-bottom));
    margin-top: calc(-1 * var(--safe-top));
  }
  .muted { color: var(--fg2); }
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
      radial-gradient(circle at 68% 22%, transparent 3px, rgba(255, 255, 255, 0.5) 3.5px, rgba(255, 255, 255, 0.5) 5px, transparent 5.5px);
  }
  .hero.studio { background: linear-gradient(180deg, var(--studio-a), var(--studio-b)); color: #1c1c1e; }
  .hero.studio::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 0.375rem; background: var(--tc); }
  .hero img { display: block; }
  .hero img.own { width: 12.75rem; height: 15.75rem; object-fit: cover; border-radius: 0.875rem; box-shadow: 0 0.875rem 1.875rem rgba(0, 0, 0, 0.22); transform: translateY(0.25rem); }
  .stock {
    position: absolute;
    left: 1rem;
    bottom: 1rem;
    display: flex;
    align-items: center;
    gap: 0.375rem;
    border-radius: var(--r-pill);
    padding: 0.4375rem 0.8125rem;
    font-size: 0.875rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .dot { width: 0.5rem; height: 0.5rem; border-radius: 50%; background: var(--ok); }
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
  }
  .origin { font-size: 0.875rem; margin: 0 0.25rem; overflow-wrap: anywhere; }
  .card { background: var(--card); border-radius: var(--r-card); }
  .owned { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; padding: 0.875rem 1rem; margin: 1rem 0 0; font-size: 0.9375rem; line-height: 1.35; }
  .open {
    display: inline-flex; align-items: center; gap: 0.5rem; min-height: 2.75rem; border: 0; background: none; padding: 0;
    color: var(--fg); font-size: 0.9375rem; font-weight: 600;
  }
  .chev { color: var(--fg3); font-size: 1.375rem; }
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
  .sec { padding: 0.875rem 1rem; margin-bottom: 0.75rem; }
  .sec h2 { margin: 0 0 0.5rem; font-size: 0.8125rem; font-weight: 600; color: var(--label); }
  .kv { padding: 0.25rem 0; font-size: 0.9375rem; overflow-wrap: anywhere; }
  .err { color: var(--err); margin: 0.5rem 0.25rem 0; font-size: 0.875rem; }
  .drinkbar {
    position: fixed;
    left: calc(1rem + var(--safe-left));
    right: calc(1rem + var(--safe-right));
    bottom: calc(1.75rem + var(--safe-bottom));
    z-index: 6;
    padding: 0.375rem;
    border-radius: 1.5rem;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.375rem;
  }
  .btn {
    min-height: 3rem;
    border: 0;
    border-radius: var(--r-button);
    padding: 0.75rem 0.625rem;
    font-size: 1rem;
    font-weight: 600;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.4375rem;
    background: var(--sep);
    color: var(--fg);
  }
  .btn.primary { grid-column: 1 / -1; min-height: 3.25rem; font-size: 1.0625rem; background: var(--on-bg); color: var(--on-fg); }
  button:disabled { opacity: 0.45; cursor: default; }
</style>
