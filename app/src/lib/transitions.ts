import { cubicBezier } from 'motion';
import { tick } from 'svelte';
import type { TransitionConfig } from 'svelte/transition';
import { prefersReducedMotion } from './gestures';

// The same curves as --ease-drawer, --ease-out and `ease` in tokens.css / motion.css.
const drawer = cubicBezier(0.32, 0.72, 0, 1);
const easeOut = cubicBezier(0.23, 1, 0.32, 1);
const ease = cubicBezier(0.25, 0.1, 0.25, 1);

type Dir = { direction?: 'in' | 'out' | 'both' };

/** Reduced motion: every slide becomes a 200 ms opacity fade. (The wine page's zoom is in lib/zoom.ts.) */
const calm = (): TransitionConfig => ({ duration: 200, easing: ease, css: (t) => `opacity: ${t}` });

let skip = false;

/**
 * A swipe has already carried the leaving layer off screen with its spring: the next layer leave
 * runs in 0 ms instead of playing its slide again from the start. Cleared after the update that uses it.
 */
export function skipNextLeave(): void {
  skip = true;
  void tick().then(() => (skip = false));
}

function leaveSkipped(dir?: Dir): boolean {
  if (dir?.direction !== 'out' || !skip) return false;
  skip = false;
  return true;
}

/** Viiniapuri (chat) screen: slides in from the right and leaves to the right, 380 ms on the drawer curve. */
export function push(_node: Element, _p: unknown = {}, dir?: Dir): TransitionConfig {
  if (leaveSkipped(dir)) return { duration: 0 };
  if (prefersReducedMotion()) return calm();
  return { duration: 380, easing: drawer, css: (t) => `transform: translateX(${(1 - t) * 100}%)` };
}

/** Add modal and sheets: rise from the bottom and leave downward, 500 ms on the drawer curve. */
export function rise(_node: Element, { offset = '100%' }: { offset?: string } = {}, dir?: Dir): TransitionConfig {
  if (leaveSkipped(dir)) return { duration: 0 };
  if (prefersReducedMotion()) return calm();
  return { duration: 500, easing: drawer, css: (_t, u) => `transform: translateY(calc(${offset} * ${u}))` };
}

/** Profile menu: scales from .95 and fades, 200 ms ease-out, from its transform-origin (top right). */
export function pop(_node: Element, _p: unknown = {}, _dir?: Dir): TransitionConfig {
  if (prefersReducedMotion()) return calm();
  return { duration: 200, easing: easeOut, css: (t) => `opacity: ${t}; transform: scale(${0.95 + 0.05 * t})` };
}

/** Plain opacity fade (scrims, add-wine steps); ease-out unless told otherwise. */
export function fade(_node: Element, { duration = 200, easing = easeOut }: { duration?: number; easing?: (t: number) => number } = {}): TransitionConfig {
  return { duration, easing, css: (t) => `opacity: ${t}` };
}
