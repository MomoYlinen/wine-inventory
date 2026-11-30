<script lang="ts">
  import { onMount } from 'svelte';
  import { fade, rise } from '../lib/transitions';

  let { wineTitle, saving, error, onsave, onclose }: {
    wineTitle: string;
    saving: boolean;
    error: string;
    onsave: (rating: number | null, note: string) => void;
    onclose: () => void;
  } = $props();

  const uid = $props.id();
  let rating = $state<number | null>(null);
  let note = $state('');
  let sheet: HTMLDivElement;
  let stars = $state<HTMLButtonElement[]>([]);

  onMount(() => sheet.focus());

  const label = (n: number) => (n === 1 ? '1 tähti' : `${n} tähteä`);

  function pick(n: number) {
    rating = rating === n ? null : n;
  }

  function starKey(e: KeyboardEvent, n: number) {
    const next = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? Math.min(5, n + 1)
      : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? Math.max(1, n - 1)
      : null;
    if (next === null) return;
    e.preventDefault();
    rating = next;
    stars[next - 1]?.focus();
  }

  function close() {
    if (!saving) onclose();
  }

  function save() {
    if (saving) return;
    const text = note.trim();
    if (rating === null && text === '') onclose();
    else onsave(rating, text);
  }

  function keydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      const items = [...sheet.querySelectorAll<HTMLElement>('button:not([disabled]):not([tabindex="-1"]), textarea')];
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === sheet)) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    }
  }
</script>

<button class="dim" tabindex="-1" aria-hidden="true" onclick={close} transition:fade={{ duration: 300 }}></button>
<div
  transition:rise={{ offset: '120%' }}
  class="glass sheet"
  role="dialog"
  aria-modal="true"
  aria-labelledby="{uid}-h"
  tabindex="-1"
  bind:this={sheet}
  onkeydown={keydown}>
  <h2 id="{uid}-h">Miltä viini maistui?</h2>
  <p class="muted wname">{wineTitle}</p>
  <div class="stars" role="radiogroup" aria-label="Tähdet">
    {#each [1, 2, 3, 4, 5] as n (n)}
      <button
        class="star"
        class:on={rating !== null && n <= rating}
        role="radio"
        aria-checked={rating === n}
        aria-label={label(n)}
        tabindex={(rating === null ? n === 1 : n === rating) ? 0 : -1}
        bind:this={stars[n - 1]}
        onclick={() => pick(n)}
        onkeydown={(e) => starKey(e, n)}>★</button>
    {/each}
  </div>
  <label class="muted nlabel" for="{uid}-note">Muistiinpano (valinnainen)</label>
  <textarea id="{uid}-note" class="field" rows="2" placeholder="Esim. erinomainen lampaan kanssa" bind:value={note}></textarea>
  {#if error}<p class="err" role="alert">{error}</p>{/if}
  <button class="primary" disabled={saving} onclick={save}>Tallenna arvio</button>
  <button class="skip" onclick={close}>Ohita</button>
</div>

<style>
  .dim {
    position: fixed;
    inset: 0;
    z-index: 8;
    border: 0;
    padding: 0;
    background: var(--scrim);
  }
  .sheet {
    position: fixed;
    left: calc(0.75rem + var(--safe-left));
    right: calc(0.75rem + var(--safe-right));
    bottom: calc(1rem + var(--safe-bottom));
    z-index: 9;
    border-radius: var(--r-sheet);
    padding: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    --g-fill: var(--card);
    outline: none;
  }
  h2 { margin: 0; font-size: 1.25rem; font-weight: 700; }
  .wname { margin: 0; font-size: 0.875rem; overflow-wrap: anywhere; }
  .stars { display: flex; justify-content: center; gap: 0.25rem; }
  .star {
    width: 3rem;
    height: 3rem;
    border: 0;
    background: none;
    font-size: 1.875rem;
    line-height: 1;
    color: var(--sep);
    padding: 0;
  }
  .star.on { color: var(--star); }
  .nlabel { font-size: 0.8125rem; }
  .field {
    width: 100%;
    border-radius: var(--r-field);
    padding: 0.8125rem 0.875rem;
    font: inherit;
    font-size: 1rem;
    color: var(--fg);
    background: var(--bg);
    border: 0.0625rem solid var(--sep);
    outline: none;
    resize: none;
  }
  .field::placeholder { color: var(--fg3); }
  .field:focus { border-color: var(--fg); }
  .err { margin: 0; font-size: 0.875rem; color: var(--warn); }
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
  .primary:disabled { opacity: 0.5; }
  .skip { min-height: 2.75rem; border: 0; background: none; font-size: 1rem; color: var(--fg2); }
</style>
