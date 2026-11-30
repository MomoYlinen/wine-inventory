<script lang="ts">
  import type { WineType } from '../lib/types';
  import { TYPES } from '../lib/wineTypes';

  let { label, type, pressed, onclick }: { label: string; type?: WineType; pressed: boolean; onclick: () => void } = $props();
</script>

<button class="glass chip" class:on={pressed} class:nodot={!type} aria-pressed={pressed} {onclick}>
  {#if type}<span class="cdot" aria-hidden="true" style:background={TYPES[type].color}></span>{/if}{label}
</button>

<style>
  .chip {
    border-radius: var(--r-pill);
    height: 2.25rem;
    display: inline-flex;
    align-items: center;
    gap: 0.4375rem;
    padding: 0 0.875rem 0 0.75rem;
    font-size: 0.875rem;
    letter-spacing: -0.01em;
    white-space: nowrap;
    font-weight: 500;
    color: var(--fg);
    box-shadow: inset 0 -0.0625rem 0.0625rem var(--g-inner-lo), 0 0.125rem 0.5rem rgba(0, 0, 0, 0.08);
  }
  /* The tap area grows from 36 to 44 px. */
  .chip::after { content: ''; position: absolute; inset: -0.25rem 0; }
  .cdot {
    width: 0.5625rem;
    height: 0.5625rem;
    border-radius: 50%;
    flex-shrink: 0;
    box-shadow: inset 0 0 0 0.0625rem rgba(255, 255, 255, 0.3);
  }
  .chip.on {
    background: var(--on-bg);
    color: var(--on-fg);
    font-weight: 600;
    box-shadow: 0 0.1875rem 0.625rem rgba(0, 0, 0, 0.18);
  }
  .chip.nodot { padding: 0 1rem; }
  .chip.on::before { display: none; }
  @media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
    .chip.on { background: var(--on-bg); color: var(--on-fg) !important; }
  }
</style>
