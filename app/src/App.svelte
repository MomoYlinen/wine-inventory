<script lang="ts">
  import { session } from './stores/session';
  import { nav } from './stores/nav';
  import Login from './screens/Login.svelte';
  import NoAccess from './screens/NoAccess.svelte';
  import Today from './screens/Today.svelte';
  import Cellar from './screens/Cellar.svelte';
  import Wine from './screens/Wine.svelte';
  import AddWine from './screens/AddWine.svelte';
  import TabBar from './components/TabBar.svelte';
  import Toast from './components/Toast.svelte';
  import OfflineBanner from './components/OfflineBanner.svelte';
</script>

{#if $session.status === 'signedOut'}
  <Login />
{:else if $session.status === 'noAccess'}
  <NoAccess />
{:else if $session.status === 'ready'}
  <div class="app">
    {#if $nav.tab === 'cellar'}<Cellar />{:else}<Today />{/if}
    {#if $nav.wineId}{#key $nav.wineId}<div class="layer push"><Wine id={$nav.wineId} /></div>{/key}{/if}
    {#if $nav.add}<div class="layer modal"><AddWine /></div>{/if}
    {#if !$nav.wineId && !$nav.add}<TabBar />{/if}
    <OfflineBanner />
  </div>
  <Toast />
{/if}

<style>
  .app { min-height: 100dvh; padding: var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left); }
  .layer {
    position: fixed;
    inset: 0;
    overflow-y: auto;
    background: var(--bg);
    padding: var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left);
  }
  .push { z-index: 5; animation: push 400ms var(--ease-drawer); }
  .modal { z-index: 7; animation: rise 500ms var(--ease-drawer); }
  @keyframes push { from { transform: translateX(100%); } }
  @keyframes rise { from { transform: translateY(100%); } }
  @media (prefers-reduced-motion: reduce) { .push, .modal { animation: none; } }
</style>
