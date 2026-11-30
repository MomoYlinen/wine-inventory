// The wine page grows out of the tile that was tapped and shrinks back into it (spec:
// docs/superpowers/specs/2026-11-30-wine-page-zoom-design.md). The geometry here is pure; the animations
// below it only ever touch transform, opacity and clip-path, through the Web Animations API.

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

export const ZOOM = { open: 720, dive: 1350, close: 400, fallback: 250, calm: 200 } as const;
const DRAWER = 'cubic-bezier(0.32, 0.72, 0, 1)';

type Layer = { id: string; source: HTMLElement | null; anims: Animation[] };
const layers = new WeakMap<Element, Layer>();

const view = () => ({ w: window.innerWidth, h: window.innerHeight });
const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};

/** The tile (Kellari) or thumbnail (Tänään) of this wine on the screen below, if all of it is visible. */
function sourceFor(id: string): HTMLElement | null {
  const el = document.querySelector<HTMLElement>(`.base [data-zoom-id="${id.replace(/["\\]/g, '\\$&')}"]`);
  return el && onScreen(rectOf(el), view()) ? el : null;
}

function heroHeight(layer: Element): number {
  const hero = layer.querySelector('.hero');
  return hero ? hero.getBoundingClientRect().height : 0;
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
  const state: Layer = { id, source: null, anims: [] };
  layers.set(node, state);
  if (prefersReducedMotion()) return calm();
  if (typeof node.animate !== 'function') return { duration: 0 };
  const source = sourceFor(id);
  if (!source) {
    run(state, node, fallbackFrames(), { duration: ZOOM.fallback, easing: DRAWER });
    return { duration: ZOOM.fallback };
  }
  state.source = source;
  source.style.visibility = 'hidden';
  const start = startFor(node, source);
  const a = run(state, node, [{ transform: start.transform, clipPath: start.clipPath }, REST], { duration: ZOOM.open, easing: DRAWER });
  a.onfinish = () => {
    // back to the stylesheet: nothing inline, nothing filling
    a.cancel();
    state.anims = state.anims.filter((x) => x !== a);
  };
  return { duration: ZOOM.open };
}

/** Closing: the page shrinks back into the wine's tile, from wherever it is now. */
export function zoomOut(node: HTMLElement): TransitionConfig {
  const state = layers.get(node) ?? { id: '', source: null, anims: [] };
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
  settle(state);
  const from = { transform: node.style.transform || REST.transform, clipPath: node.style.clipPath || REST.clipPath };

  // From further down the page: jump to the top and scroll back up while shrinking, so the hero lands in the tile.
  const scroller = node.querySelector<HTMLElement>('.scroll');
  const content = scroller?.firstElementChild;
  const scrolled = scroller?.scrollTop ?? 0;
  if (scroller && content && scrolled > 0) {
    scroller.scrollTop = 0;
    run(state, content, [{ transform: `translateY(${-scrolled}px)` }, { transform: 'translateY(0px)' }], { duration: ZOOM.close, easing: DRAWER });
  }

  const source = sourceFor(state.id);
  let a: Animation;
  let duration: number;
  if (source) {
    if (state.source && state.source !== source) state.source.style.visibility = '';
    state.source = source;
    source.style.visibility = 'hidden';
    const end = startFor(node, source);
    a = run(state, node, [from, { transform: end.transform, clipPath: end.clipPath }], { duration: ZOOM.close, easing: DRAWER });
    duration = ZOOM.close;
  } else {
    const [hidden] = fallbackFrames();
    a = run(state, node, [{ ...from, opacity: 1 }, { ...hidden, clipPath: from.clipPath }], { duration: ZOOM.fallback, easing: DRAWER });
    duration = ZOOM.fallback;
  }
  a.onfinish = restore;
  return { duration };
}
