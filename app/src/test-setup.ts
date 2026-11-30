// jsdom has no Web Animations API. Svelte's in:/out: transitions call element.animate(), so tests get a
// stand-in that finishes on the next microtask: content stays mounted through a leave, then goes.
if (typeof Element !== 'undefined' && typeof Element.prototype.animate !== 'function') {
  Element.prototype.animate = function animate(): Animation {
    let cancelled = false;
    const anim = {
      currentTime: 0,
      playState: 'running',
      effect: null,
      onfinish: null as ((this: Animation, ev: AnimationPlaybackEvent) => unknown) | null,
      cancel() {
        cancelled = true;
        anim.playState = 'idle';
      },
      finish() {},
    };
    queueMicrotask(() => {
      if (cancelled) return;
      anim.playState = 'finished';
      anim.onfinish?.call(anim as unknown as Animation, {} as AnimationPlaybackEvent);
    });
    return anim as unknown as Animation;
  };
}

// jsdom has no ResizeObserver; Svelte's bind:clientHeight uses it. A stand-in that never reports.
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}
