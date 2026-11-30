<script lang="ts">
  import { session } from './stores/session';
  import { back, nav } from './stores/nav';
  import { swipeBack, swipeDown } from './lib/gestures';
  import { push, rise, skipNextLeave } from './lib/transitions';
  import Login from './screens/Login.svelte';
  import NoAccess from './screens/NoAccess.svelte';
  import Today from './screens/Today.svelte';
  import Cellar from './screens/Cellar.svelte';
  import Wine from './screens/Wine.svelte';
  import AddWine from './screens/AddWine.svelte';
  import TabBar from './components/TabBar.svelte';
  import Toast from './components/Toast.svelte';
  import OfflineBanner from './components/OfflineBanner.svelte';
  import Loading from './components/Loading.svelte';

  const covered = $derived(!!$nav.wineId || $nav.add);

  let base = $state<HTMLDivElement>();
  let addView = $state<ReturnType<typeof AddWine>>();

  // While the wine page is dragged, the tab screen under it follows from −25 % to 0.
  function follow(p: number) {
    if (!base) return;
    base.style.transition = 'none';
    base.style.transform = `translateX(${-25 * (1 - p)}%)`;
  }
  // Back to the stylesheet: .under (−25 %) while the page is open, none once it has gone.
  function release() {
    if (!base) return;
    base.style.transition = '';
    base.style.transform = '';
  }

  const backSwipe = (el: HTMLElement) =>
    swipeBack(el, {
      onProgress: follow,
      onCommit: () => {
        skipNextLeave(); // the spring already took the page off screen
        back();
        release(); // the page and .under go in the same frame, so the screen below stays put at 0
      },
      onCancel: release,
      canStart: () => !el.querySelector('[aria-modal="true"]'), // not while the review sheet is up
    });

  const downSwipe = (el: HTMLElement) =>
    swipeDown(el, {
      onProgress: () => {},
      onCommit: () => {
        if (!addView?.canCancel()) return false;
        skipNextLeave();
        addView.cancel();
      },
      onCancel: () => {},
      canStart: (e) => addView?.canSwipe(e) ?? false,
    });
</script>

{#if $session.status === 'loading'}
  <Loading />
{:else if $session.status === 'signedOut'}
  <Login />
{:else if $session.status === 'noAccess'}
  <NoAccess />
{:else if $session.status === 'ready'}
  <div class="app">
    <div class="base" class:under={!!$nav.wineId} inert={covered} bind:this={base}>
      {#if $nav.tab === 'cellar'}<Cellar />{:else}<Today />{/if}
    </div>
    {#if !covered}<TabBar />{/if}
    {#if $nav.wineId}
      <div class="layer push" in:push out:push {@attach backSwipe}>
        <div class="scroll">{#key $nav.wineId}<Wine id={$nav.wineId} />{/key}</div>
      </div>
    {/if}
    {#if $nav.add}
      <div class="layer modal" in:rise out:rise {@attach downSwipe}><AddWine bind:this={addView} /></div>
    {/if}
    <OfflineBanner />
  </div>
  <Toast />
{/if}

<style>
  .app { min-height: 100dvh; padding: var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left); }
  /* The layer does not scroll itself: its fixed children (back button, drink bar, sheet) stay put while it moves. */
  .layer {
    position: fixed;
    inset: 0;
    overflow: hidden;
    background: var(--bg);
  }
  .scroll {
    position: absolute;
    inset: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left);
  }
  /* Vertical scrolling and pinch zoom stay with the browser; a sideways drag is the swipe back. */
  .push {
    z-index: 5;
    box-shadow: -0.625rem 0 1.875rem rgba(0, 0, 0, 0.14);
  }
  .push,
  .push .scroll {
    touch-action: pan-y pinch-zoom;
  }
  .modal { z-index: 7; }
</style>
