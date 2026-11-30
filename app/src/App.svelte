<script lang="ts">
  import { session } from './stores/session';
  import { back, nav } from './stores/nav';
  import { shrinkBack, swipeBack, swipeDown } from './lib/gestures';
  import { fade, push, rise, skipNextLeave } from './lib/transitions';
  import { dragFrame, zoomIn, zoomOut } from './lib/zoom';
  import Login from './screens/Login.svelte';
  import NoAccess from './screens/NoAccess.svelte';
  import Today from './screens/Today.svelte';
  import Cellar from './screens/Cellar.svelte';
  import Wine from './screens/Wine.svelte';
  import Pairing from './screens/Pairing.svelte';
  import AddWine from './screens/AddWine.svelte';
  import TabBar from './components/TabBar.svelte';
  import Toast from './components/Toast.svelte';
  import OfflineBanner from './components/OfflineBanner.svelte';
  import Loading from './components/Loading.svelte';

  const covered = $derived(!!$nav.wineId || $nav.add || $nav.chat);

  let base = $state<HTMLDivElement>();

  // While a pushed page is dragged, the screen under it follows from −25 % to 0.
  function follow(under: HTMLElement | undefined, p: number) {
    if (!under) return;
    under.style.transition = 'none';
    under.style.transform = `translateX(${-25 * (1 - p)}%)`;
  }
  // Back to the stylesheet: .under (−25 %) while the page is open, none once it has gone.
  function release(under: HTMLElement | undefined) {
    if (!under) return;
    under.style.transition = '';
    under.style.transform = '';
  }

  /** The swipe back on the pushed chat screen; `below` is what lies under it (Tänään or Kellari). */
  const pushSwipe = (below: () => HTMLElement | undefined) => (el: HTMLElement) =>
    swipeBack(el, {
      onProgress: (p) => follow(below(), p),
      onCommit: () => {
        const under = below();
        skipNextLeave(); // the spring already took the page off screen
        back();
        release(under); // the page and .under go in the same frame, so the screen below stays put at 0
      },
      onCancel: () => release(below()),
      canStart: () => !el.querySelector('[aria-modal="true"]'), // not while the review sheet is up
    });

  let addView = $state<ReturnType<typeof AddWine>>();

  // Drag the wine page to shrink it back toward its tile: from the left edge, or down on the photo when the
  // page is at its top. A committed drag closes from where it left the page (zoomOut starts from inline style).
  const backSwipe = (el: HTMLElement) =>
    shrinkBack(el, {
      onMove: (dx, dy, d) => {
        const f = dragFrame(dx, dy, d, { w: window.innerWidth, h: window.innerHeight });
        el.style.transform = d > 0 ? f.transform : '';
        el.style.clipPath = d > 0 ? f.clipPath : '';
      },
      onCommit: () => back(),
      onCancel: () => {
        el.style.transform = '';
        el.style.clipPath = '';
      },
      canStart: (e, axis) => {
        if (el.querySelector('[aria-modal="true"]')) return false; // not while a sheet is up
        if (axis === 'x') return true;
        const scroll = el.querySelector('.scroll');
        return !!(e.target instanceof Element && e.target.closest('.hero')) && (scroll?.scrollTop ?? 0) <= 0;
      },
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
    <div class="base" class:under={$nav.chat} inert={covered} bind:this={base}>
      {#if $nav.tab === 'cellar'}<Cellar />{:else}<Today />{/if}
    </div>
    <!-- The tab bar fades with the zoom instead of popping out and back in. -->
    {#if !covered}<div class="tabs" in:fade={{ duration: 400 }} out:fade={{ duration: 200 }}><TabBar /></div>{/if}
    {#if $nav.chat}
      <div class="layer push chat" inert={!!$nav.wineId} in:push out:push {@attach pushSwipe(() => base)}>
        <Pairing />
      </div>
    {/if}
    {#if $nav.wineId}
      <!-- Opened from the chat, no tile of the screen below was tapped: the zoom takes its no-source fade. -->
      <div class="layer push" in:zoomIn={{ id: $nav.chat ? '' : ($nav.wineId ?? '') }} out:zoomOut {@attach backSwipe}>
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
  /* Vertical scrolling and pinch zoom stay with the browser; a sideways drag from the edge shrinks the page back. */
  .push {
    z-index: 5;
    box-shadow: -0.625rem 0 1.875rem rgba(0, 0, 0, 0.14);
  }
  .push,
  .push .scroll {
    touch-action: pan-y pinch-zoom;
  }
  /* The tab screen drifts 25 % left under the pushed chat and comes back as it leaves (380 ms). The wine page's
     zoom leaves the screen below it still, so a chat under a wine page stays put too (zoom design). */
  .base { transition: transform 380ms var(--ease-drawer); }
  .base.under { transform: translateX(-25%); }
  @media (prefers-reduced-motion: reduce) {
    .base,
    .base.under { transform: none; transition: none; }
  }
  .modal { z-index: 7; }
</style>
