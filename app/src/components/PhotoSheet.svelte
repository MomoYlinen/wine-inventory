<script lang="ts">
  // The small sheet behind "Vaihda kuva" / "Lisää kuva" on the wine page.
  import { onMount } from 'svelte';
  import { fade, rise } from '../lib/transitions';

  let { heading, hasPhoto, busy, ontake, onpick, onremove, onclose }: {
    heading: string;
    hasPhoto: boolean;
    busy: boolean;
    ontake: () => void;
    onpick: (file: Blob) => void;
    onremove: () => void;
    onclose: () => void;
  } = $props();

  const uid = $props.id();
  let sheet: HTMLDivElement;
  let input: HTMLInputElement;

  onMount(() => sheet.focus());

  function close() {
    if (!busy) onclose();
  }

  function picked() {
    const f = input.files?.[0];
    input.value = '';
    if (f) onpick(f);
  }

  function keydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      const items = [...sheet.querySelectorAll<HTMLElement>('button:not([disabled])')];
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
  <h2 id="{uid}-h">{heading}</h2>
  <input class="file" type="file" accept="image/*" bind:this={input} onchange={picked} tabindex="-1" aria-hidden="true" />
  <button class="choice" disabled={busy} onclick={ontake}>Ota uusi kuva</button>
  <button class="choice" disabled={busy} onclick={() => input.click()}>Valitse kuvista</button>
  {#if hasPhoto}<button class="choice danger" disabled={busy} onclick={onremove}>Poista kuva</button>{/if}
  <button class="skip" onclick={close}>Peruuta</button>
</div>

<style>
  .dim { position: fixed; inset: 0; z-index: 8; border: 0; padding: 0; background: var(--scrim); }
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
    gap: 0.5rem;
    --g-fill: var(--card);
    outline: none;
  }
  h2 { margin: 0 0 0.25rem; font-size: 1.25rem; font-weight: 700; }
  .file { display: none; }
  .choice {
    min-height: 3.25rem;
    border: 0;
    border-radius: var(--r-button);
    background: var(--bg);
    color: var(--fg);
    font-size: 1.0625rem;
    font-weight: 600;
    text-align: center;
  }
  .choice:disabled { opacity: 0.5; }
  .danger { color: var(--err); }
  .skip { min-height: 2.75rem; border: 0; background: none; font-size: 1rem; color: var(--fg2); }
</style>
