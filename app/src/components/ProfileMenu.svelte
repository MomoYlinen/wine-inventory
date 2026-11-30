<script lang="ts">
  import { session, signOut } from '../stores/session';

  let open = $state(false);
  let trigger: HTMLButtonElement | undefined = $state();

  const name = $derived($session.member?.name ?? '');
  const initial = $derived(name ? name.trim().charAt(0).toUpperCase() : '•');

  function close() {
    open = false;
  }
  function onKey(e: KeyboardEvent) {
    if (open && e.key === 'Escape') {
      close();
      trigger?.focus();
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="profile">
  <button
    bind:this={trigger}
    class="glass avatar"
    aria-label="Profiili ja uloskirjautuminen"
    aria-haspopup="menu"
    aria-expanded={open}
    onclick={() => (open = !open)}>{initial}</button>
  {#if open}
    <div class="catcher" data-testid="menu-catcher" onclick={close} aria-hidden="true"></div>
    <div class="glass menu" role="menu">
      {#if name}<p class="who muted">Kirjautuneena: {name}</p>{/if}
      <button class="menu-item" role="menuitem" onclick={() => void signOut()}>Kirjaudu ulos</button>
    </div>
  {/if}
</div>

<style>
  .profile { position: relative; }
  .avatar { width: 2.75rem; height: 2.75rem; border-radius: 50%; font-size: 0.9375rem; font-weight: 600; }
  .catcher { position: fixed; inset: 0; z-index: 8; }
  .menu {
    position: absolute;
    top: calc(100% + 0.5rem);
    right: 0;
    width: 14.5rem;
    z-index: 9;
    border-radius: 1.375rem;
    padding: 0.375rem;
    --g-fill: var(--card);
    transform-origin: top right;
    animation: pop 200ms var(--ease-out);
  }
  .who { margin: 0; padding: 0.625rem 0.875rem 0.375rem; font-size: 0.8125rem; }
  .menu-item {
    width: 100%;
    min-height: 2.75rem;
    display: flex;
    align-items: center;
    padding: 0 0.875rem;
    border: 0;
    border-radius: 1rem;
    background: transparent;
    font-size: 1rem;
    text-align: left;
  }
  .menu-item:active { background: var(--sep); }
  @keyframes pop { from { opacity: 0; transform: scale(0.95); } }
  @media (prefers-reduced-motion: reduce) { .menu { animation: none; } }
</style>
