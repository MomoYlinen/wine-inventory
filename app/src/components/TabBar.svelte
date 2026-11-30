<script lang="ts">
  import { nav as navState, goTab } from '../stores/nav';
</script>

<nav class="glass tabbar" aria-label="Päävalikko">
  <button class="tab" class:on={$navState.tab === 'today'} aria-current={$navState.tab === 'today' ? 'page' : undefined} onclick={() => goTab('today')}>
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z"></path></svg>
    Tänään
  </button>
  <button class="tab" class:on={$navState.tab === 'cellar'} aria-current={$navState.tab === 'cellar' ? 'page' : undefined} onclick={() => goTab('cellar')}>
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"></path></svg>
    Kellari
  </button>
</nav>

<style>
  .tabbar {
    position: fixed;
    left: 50%;
    bottom: calc(1.75rem + var(--safe-bottom));
    transform: translateX(-50%);
    display: flex;
    gap: 0.25rem;
    padding: 0.3125rem;
    border-radius: var(--r-pill);
    z-index: 5; /* same as the wine page and before it in the DOM, so a leaving page slides over it */
  }
  .tab {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.125rem;
    min-width: 5.75rem;
    min-height: 2.75rem;
    padding: 0.4375rem 1.125rem;
    border-radius: var(--r-pill);
    font-size: 0.6875rem;
    font-weight: 600;
    color: var(--fg2);
    background: transparent;
    border: 0;
  }
  .tab.on { background: var(--sep); color: var(--fg); }
</style>
