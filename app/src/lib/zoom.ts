// The wine page grows out of the tile that was tapped and shrinks back into it (spec:
// docs/superpowers/specs/2026-11-30-wine-page-zoom-design.md). The geometry here is pure; the animations
// below it only ever touch transform, opacity and clip-path, through the Web Animations API.

import type { Attachment } from 'svelte/attachments';
import type { TransitionConfig } from 'svelte/transition';
import { prefersReducedMotion } from './gestures';

export type Rect = { x: number; y: number; w: number; h: number };
export type Frame = { transform: string; clipPath: string };
type View = { w: number; h: number };

/** Rounded to 1/10000: keeps CSS strings short and free of exponent notation (1e-15). */
const n = (v: number) => Math.round(v * 1e4) / 1e4 + 0;
const T = (x: number, y: number, s: number) => `translate(${n(x)}px, ${n(y)}px) scale(${n(s)})`;
const clip = (t: number, r: number, b: number, l: number, round: number) =>
  `inset(${n(t)}px ${n(r)}px ${n(b)}px ${n(l)}px round ${n(round)}px)`;

export const REST: Frame = { transform: T(0, 0, 1), clipPath: clip(0, 0, 0, 0, 0) };

/**
 * The page layer's first frame: scaled (origin 0 0) so the hero covers the tile, and clipped to the tile's
 * shape, centred on the hero. `ox`/`oy` are the translate, `s` the scale.
 */
export function startFrame(tile: Rect, view: View, heroH: number, radius: number): Frame & { s: number; ox: number; oy: number } {
  const s = Math.max(tile.w / view.w, tile.h / heroH);
  const cw = tile.w / s, ch = tile.h / s;
  const cx = (view.w - cw) / 2, cy = (heroH - ch) / 2;
  const ox = tile.x - cx * s, oy = tile.y - cy * s;
  return { s, ox, oy, transform: T(ox, oy, s), clipPath: clip(cy, view.w - cx - cw, view.h - cy - ch, cx, radius / s) };
}

/**
 * The counter-transform (origin: the img's centre) that puts the hero photo, seen through the page's first
 * frame, exactly where the tile's photo is. `heroImg` is measured with the page at rest.
 */
export function bottleFrom(tileImg: Rect, heroImg: Rect, start: { s: number; ox: number; oy: number }): string {
  const { s, ox, oy } = start;
  const k = tileImg.h / (s * heroImg.h);
  const dx = (tileImg.x + tileImg.w / 2 - (ox + s * (heroImg.x + heroImg.w / 2))) / s;
  const dy = (tileImg.y + tileImg.h / 2 - (oy + s * (heroImg.y + heroImg.h / 2))) / s;
  return T(dx, dy, k);
}

/** The page under a drag back: `d` is the distance along the gesture, dx/dy the finger's offset. */
export function dragFrame(dx: number, dy: number, d: number, view: View): Frame {
  const p = Math.min(Math.max(d, 0) / 260, 1);
  const sc = 1 - 0.2 * p;
  if (p === 0) return REST;
  return {
    transform: T((view.w * (1 - sc)) / 2 + 0.35 * dx, (view.h * (1 - sc)) / 2 + 0.35 * dy, sc),
    clipPath: clip(0, 0, 0, 0, (32 * p) / sc),
  };
}

/** The whole rect is inside the viewport (a tile scrolled half away is not a good place to land). */
export function onScreen(r: Rect, view: View): boolean {
  return r.w > 0 && r.h > 0 && r.x >= 0 && r.y >= 0 && r.x + r.w <= view.w && r.y + r.h <= view.h;
}

// ---- The page layer's open and close (Svelte transition functions) ----

export const ZOOM = { open: 720, dive: 1350, close: 400, fallback: 250, calm: 200, clone: 240, rise: 320, fadeOut: 120 } as const;
const DRAWER = 'cubic-bezier(0.32, 0.72, 0, 1)';
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
const EASE_IN_OUT = 'cubic-bezier(0.77, 0, 0.175, 1)';
/** The dive peaks at 42 %; the page parts start rising there, once the pull-back is under way. */
const DIVE_PEAK = 0.42;
const STAGGER = 40;
/** A part that first appears this long after the open just appears: no rise for a late toggle or reload. */
const RISE_LIMIT = 3000;

type Layer = {
  id: string;
  source: HTMLElement | null;
  anims: Animation[];
  /** Whether this page zoomed open (its parts rise), when, and when the first part starts. */
  rise: boolean;
  openedAt: number;
  riseStart: number;
  /** The bottle's dive: dropped, never kept, when the page closes. */
  dive: Animation | null;
};
const fresh = (id: string): Layer => ({ id, source: null, anims: [], rise: false, openedAt: 0, riseStart: 0, dive: null });
const layers = new WeakMap<Element, Layer>();

const view = () => ({ w: window.innerWidth, h: window.innerHeight });
const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};

/**
 * The art of this wine on the screen directly below the wine page, if all of it is visible: a tile (Kellari)
 * or a thumbnail (Tänään), or, when Viiniapuri is open, a proposal card's thumbnail in the chat. With the
 * chat open the tab screen is never searched: it is hidden behind the chat. The same wine can be on several
 * cards of one conversation; the newest one that is on screen is the one that was tapped or will be seen.
 */
let preferred: WeakRef<HTMLElement> | null = null;

function centreOnScreen(r: { x: number; y: number; w: number; h: number }, v: { w: number; h: number }): boolean {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  return cx >= 0 && cx <= v.w && cy >= 0 && cy <= v.h;
}

/**
 * The element the member tapped (a bottle on one of the Tänään shelves) is the zoom's source when its wine is on
 * screen more than once; kept until the next call, so the close lands back in the same element.
 */
export function preferSource(el: HTMLElement): void {
  preferred = new WeakRef(el);
}

function sourceFor(id: string): HTMLElement | null {
  const below = document.querySelector('.layer.chat') ?? document.querySelector('.base');
  if (!below) return null;
  const pick = preferred?.deref();
  // A shelf bottle's photo box is wider than the bottle and may reach past the screen edge: its centre counts.
  if (pick && below.contains(pick) && pick.dataset.zoomId === id && centreOnScreen(rectOf(pick), view())) return pick;
  const marked = below.querySelectorAll<HTMLElement>(`[data-zoom-id="${id.replace(/["\\]/g, '\\$&')}"]`);
  return [...marked].reverse().find((el) => onScreen(rectOf(el), view())) ?? null;
}

/** The hero's layout height: unlike its on-screen rect, it does not shrink while the page is scaled. */
function heroHeight(layer: Element): number {
  const hero = layer.querySelector<HTMLElement>('.hero');
  return hero ? hero.offsetHeight || hero.getBoundingClientRect().height : 0;
}

/** Reads layout with these elements at rest (no inline transform or clip), then puts their inline style back. */
function atRest<R>(els: (HTMLElement | null)[], read: () => R): R {
  const saved = els.map((el) => (el ? [el.style.transform, el.style.clipPath] : ['', '']));
  for (const el of els) if (el) Object.assign(el.style, { transform: 'none', clipPath: 'none' });
  try {
    return read();
  } finally {
    els.forEach((el, i) => el && Object.assign(el.style, { transform: saved[i][0], clipPath: saved[i][1] }));
  }
}

function startFor(layer: Element, source: HTMLElement) {
  const radius = parseFloat(getComputedStyle(source).borderTopLeftRadius) || 16;
  return startFrame(rectOf(source), view(), heroHeight(layer) || view().h * 0.45, radius);
}

/** Grow-and-fade stand-in when there is no tile to zoom from or into. */
function fallbackFrames(): Keyframe[] {
  const { w, h } = view();
  const s = 0.94;
  return [
    { opacity: 0, transform: T((w * (1 - s)) / 2, (h * (1 - s)) / 2, s) },
    { opacity: 1, transform: REST.transform },
  ];
}

const calm = (): TransitionConfig => ({ duration: ZOOM.calm, css: (t) => `opacity: ${t}` });

function run(state: Layer, el: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions): Animation {
  const a = el.animate(keyframes, { fill: 'both', ...options });
  state.anims.push(a);
  return a;
}

/** Commits every running animation of the layer to inline style and stops it, so a close starts where it is. */
function settle(state: Layer) {
  for (const a of state.anims) {
    try {
      a.commitStyles?.();
    } catch {
      // an element that is no longer rendered cannot commit; it is about to go anyway
    }
    a.cancel();
  }
  state.anims = [];
}

/** Opening: the page layer grows out of the wine's tile. */
export function zoomIn(node: HTMLElement, { id }: { id: string }): TransitionConfig {
  const old = layers.get(node);
  if (old) reset(node, old); // reopened while it was closing: the close is dropped, not kept
  const state = fresh(id);
  layers.set(node, state);
  node.style.transformOrigin = '0 0'; // every frame here (and the drag's) is computed from the top left corner
  if (prefersReducedMotion()) return calm();
  if (typeof node.animate !== 'function') return { duration: 0 };
  const source = sourceFor(id);
  if (!source) {
    const f = run(state, node, fallbackFrames(), { duration: ZOOM.fallback, easing: DRAWER });
    f.onfinish = () => drop(state, f);
    return { duration: ZOOM.fallback };
  }

  // Measure everything before anything moves: a started animation already shows its first frame.
  const flip = node.querySelector<HTMLElement>('[data-zoom-flip]');
  const dive = node.querySelector<HTMLElement>('[data-zoom-dive]');
  const tileImg = source.querySelector('img');
  const web = !!(flip && dive && tileImg && dive.querySelector('img.web'));
  const start = startFor(node, source);
  const bottleStart = web ? bottleFrom(rectOf(tileImg!), rectOf(flip!), start) : null;

  state.source = source;
  source.style.visibility = 'hidden';
  const a = run(state, node, [{ transform: start.transform, clipPath: start.clipPath }, REST], { duration: ZOOM.open, easing: DRAWER });
  a.onfinish = () => drop(state, a);
  if (bottleStart) {
    const f = run(state, flip!, [{ transform: bottleStart }, { transform: REST.transform }], { duration: ZOOM.open, easing: DRAWER });
    f.onfinish = () => drop(state, f);
    const d = run(state, dive!, [
      { transform: 'scale(1)', offset: 0, easing: EASE_IN_OUT },
      { transform: 'scale(1.9)', offset: DIVE_PEAK, easing: EASE_OUT },
      { transform: 'scale(1)', offset: 1 },
    ], { duration: ZOOM.dive });
    d.onfinish = () => {
      drop(state, d);
      state.dive = null;
    };
    state.dive = d;
  } else {
    cloneTile(state, node, source, start);
  }
  state.rise = true;
  state.openedAt = performance.now();
  state.riseStart = web ? Math.round(ZOOM.dive * DIVE_PEAK) : 160;
  return { duration: ZOOM.open };
}

/** Drops a close in progress and everything it wrote inline, and shows its tile again. */
function reset(node: HTMLElement, state: Layer) {
  for (const a of state.anims) a.cancel();
  state.anims = [];
  if (state.source) state.source.style.visibility = '';
  Object.assign(node.style, { transform: '', clipPath: '' });
  const content = node.querySelector('.scroll')?.firstElementChild as HTMLElement | null | undefined;
  for (const el of [content, ...node.querySelectorAll<HTMLElement>('[data-zoom-flip], [data-zoom-dive], [data-rise], [data-zoom-fixed]')]) {
    if (el) Object.assign(el.style, { transform: '', opacity: '' });
  }
  for (const clone of node.querySelectorAll('[data-zoom-clone]')) clone.remove();
}

/** A finished animation hands back to the stylesheet: nothing inline, nothing filling. */
function drop(state: Layer, a: Animation) {
  a.cancel();
  state.anims = state.anims.filter((x) => x !== a);
}

/**
 * An own photo or a wine without one cannot turn into its hero by scaling, so a copy of the tile sits over the
 * page where the tile is, grows with it and fades out.
 */
function cloneTile(state: Layer, layer: HTMLElement, source: HTMLElement, start: { s: number; ox: number; oy: number }) {
  const tile = rectOf(source);
  const clone = source.cloneNode(true) as HTMLElement;
  clone.removeAttribute('data-zoom-id');
  clone.setAttribute('data-zoom-clone', '');
  clone.setAttribute('aria-hidden', 'true');
  Object.assign(clone.style, {
    visibility: 'visible',
    position: 'absolute',
    margin: '0',
    left: `${(tile.x - start.ox) / start.s}px`,
    top: `${(tile.y - start.oy) / start.s}px`,
    width: `${tile.w}px`,
    height: `${tile.h}px`,
    transformOrigin: '0 0',
    transform: `scale(${1 / start.s})`,
    pointerEvents: 'none',
    zIndex: '1',
  });
  layer.append(clone);
  const a = run(state, clone, [{ opacity: 1 }, { opacity: 0 }], { duration: ZOOM.clone, easing: 'ease' });
  a.onfinish = () => {
    drop(state, a);
    clone.remove();
  };
}

/**
 * A part of the page rises 10 px and fades in, 40 ms after the one before it, once the page has zoomed open.
 * Parts that arrive late (the detail loaded after their slot) rise at once; nothing rises without a zoom.
 */
export function riseIn(i: number): Attachment<HTMLElement> {
  return (el) => {
    let a: Animation | null = null;
    queueMicrotask(() => {
      const layer = el.closest('.layer');
      const state = layer ? layers.get(layer) : undefined;
      if (!state?.rise || prefersReducedMotion() || typeof el.animate !== 'function') return;
      el.setAttribute('data-rise', '');
      const elapsed = performance.now() - state.openedAt;
      if (elapsed > RISE_LIMIT) return;
      const delay = Math.max(0, state.riseStart + STAGGER * i - elapsed);
      const r = run(state, el, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'translateY(0px)' }], { duration: ZOOM.rise, delay, easing: EASE_OUT });
      r.onfinish = () => drop(state, r);
      a = r;
    });
    return () => a?.cancel();
  };
}

/** Closing: the page shrinks back into the wine's tile, from wherever it is now. */
export function zoomOut(node: HTMLElement): TransitionConfig {
  const state = layers.get(node) ?? fresh('');
  const restore = () => {
    if (state.source) state.source.style.visibility = '';
  };
  if (prefersReducedMotion()) {
    restore();
    return calm();
  }
  if (typeof node.animate !== 'function') {
    restore();
    return { duration: 0 };
  }
  // The dive is dropped, not kept: the bottle goes home at its normal size. Everything else stops where it is.
  if (state.dive) {
    state.dive.cancel();
    state.anims = state.anims.filter((x) => x !== state.dive);
    state.dive = null;
  }
  settle(state);
  for (const clone of node.querySelectorAll('[data-zoom-clone]')) clone.remove();
  for (const part of node.querySelectorAll('[data-rise]')) run(state, part, [{ opacity: 0 }], { duration: ZOOM.fadeOut, easing: 'ease' });
  const from = { transform: node.style.transform || REST.transform, clipPath: node.style.clipPath || REST.clipPath };
  const flip = node.querySelector<HTMLElement>('[data-zoom-flip]');
  const flipFrom = flip?.style.transform || REST.transform;

  // From further down the page: jump to the top and scroll back up while shrinking, so the hero lands in the tile.
  const scroller = node.querySelector<HTMLElement>('.scroll');
  const content = scroller?.firstElementChild;
  const scrolled = scroller?.scrollTop ?? 0;
  if (scroller) scroller.scrollTop = 0;

  const source = sourceFor(state.id);
  const tileImg = source?.querySelector('img');
  const web = !!(flip && tileImg && node.querySelector('[data-zoom-dive] img.web'));
  const { end, flipRest } = atRest([node, flip], () => ({
    end: source ? startFor(node, source) : null,
    flipRest: web ? rectOf(flip!) : null,
  }));

  if (content && scrolled > 0) {
    // the fixed buttons would ride along with the content's offset: they go at once instead
    for (const fixed of node.querySelectorAll('[data-zoom-fixed]')) run(state, fixed, [{ opacity: 0 }, { opacity: 0 }], { duration: ZOOM.close });
    run(state, content, [{ transform: `translateY(${-scrolled}px)` }, { transform: 'translateY(0px)' }], { duration: ZOOM.close, easing: DRAWER });
  }

  let a: Animation;
  let duration: number;
  if (source && end) {
    if (state.source && state.source !== source) state.source.style.visibility = '';
    state.source = source;
    source.style.visibility = 'hidden';
    a = run(state, node, [from, { transform: end.transform, clipPath: end.clipPath }], { duration: ZOOM.close, easing: DRAWER });
    if (flip && flipRest && tileImg) {
      run(state, flip, [{ transform: flipFrom }, { transform: bottleFrom(rectOf(tileImg), flipRest, end) }], { duration: ZOOM.close, easing: DRAWER });
    }
    duration = ZOOM.close;
  } else {
    const [hidden] = fallbackFrames();
    a = run(state, node, [{ ...from, opacity: 1 }, { ...hidden, clipPath: from.clipPath }], { duration: ZOOM.fallback, easing: DRAWER });
    duration = ZOOM.fallback;
  }
  a.onfinish = restore;
  return { duration };
}
