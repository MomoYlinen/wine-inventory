<script lang="ts">
  import { onDestroy } from 'svelte';
  import { toast, dismiss, type ToastState } from '../stores/toast';

  // The store clears the moment the toast is done; the last one stays rendered for the 400 ms it takes
  // to leave upward, so it does not empty out while still on screen.
  const LEAVE_MS = 400;
  let last = $state<ToastState | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = toast.subscribe((t) => {
    clearTimeout(timer);
    if (t) last = t;
    else timer = setTimeout(() => (last = null), LEAVE_MS);
  });
  onDestroy(() => {
    unsubscribe();
    clearTimeout(timer);
  });

  function undo() {
    $toast?.undo?.();
    dismiss();
  }
</script>

<div class="glass toast" class:show={$toast !== null} role="status" aria-live="polite">
  {#if last}
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#34C759" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10"></path></svg>
    <span class="text">{last.text}</span>
    {#if last.undo}<button class="undo" tabindex={$toast ? undefined : -1} onclick={undo}>Kumoa</button>{/if}
  {/if}
</div>

<style>
  .toast {
    position: fixed;
    left: calc(1rem + var(--safe-left));
    right: calc(1rem + var(--safe-right));
    top: calc(0.75rem + var(--safe-top));
    z-index: 9;
    border-radius: 1.125rem;
    padding: 0.8125rem 1rem;
    font-size: 0.9375rem;
    font-weight: 500;
    display: flex;
    gap: 0.625rem;
    align-items: center;
    --g-fill: var(--card);
    opacity: 0;
    transform: translateY(-140%);
    pointer-events: none;
    transition: opacity 400ms ease, transform 400ms ease;
  }
  .toast.show { opacity: 1; transform: translateY(0); pointer-events: auto; }
  svg { flex-shrink: 0; }
  .text { min-width: 0; flex: 1; }
  .undo { min-height: 2.75rem; padding: 0 0.375rem; border: 0; background: none; font-size: 0.9375rem; font-weight: 600; }
  @media (prefers-reduced-motion: reduce) { .toast, .toast.show { transform: none; } }
</style>
