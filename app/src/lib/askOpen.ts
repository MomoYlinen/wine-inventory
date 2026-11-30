import type { TransitionConfig } from 'svelte/transition';
import { writable } from 'svelte/store';
import { prefersReducedMotion } from './gestures';
import { push } from './transitions';

/**
 * Opening Viiniapuri from its field on Tänään (home shelf design): the shelf hops, a ring bursts from the field,
 * the chat floods out of it as a growing circle and the field docks into the chat's composer. `startAsk` runs
 * inside the tap; the chat layer's `in:flood` transition reads what it recorded.
 */

let origin: DOMRect | null = null;
let focusWanted = false;
/** True while a chat opened from the field is up: the screen below does not drift under it. */
export const floodOpen = writable(false);

const DRAWER = 'cubic-bezier(0.32, 0.72, 0, 1)';
const EASE_IN_OUT = 'cubic-bezier(0.77, 0, 0.175, 1)';
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';

/** In the tap: where the field is, and (iOS raises the keyboard only for a focus inside a tap) a stand-in focus. */
export function startAsk(field: HTMLElement, { focus }: { focus: boolean }): void {
  origin = field.getBoundingClientRect();
  focusWanted = focus;
  floodOpen.set(true);
  if (focus) document.getElementById('ask-proxy')?.focus({ preventScroll: true });
}

export function takeAskOrigin(): DOMRect | null {
  const o = origin;
  origin = null;
  return o;
}

/** Read once by the chat on mount: move the focus (and the raised keyboard) into its composer. */
export function wantsFocus(): boolean {
  const f = focusWanted;
  focusWanted = false;
  return f;
}

function ring(cx: number, cy: number): void {
  document.querySelectorAll('.ask-ring').forEach((el) => el.remove());
  const el = document.createElement('div');
  el.className = 'ask-ring';
  el.setAttribute('aria-hidden', 'true');
  Object.assign(el.style, {
    position: 'fixed', left: `${cx - 28}px`, top: `${cy - 28}px`, width: '56px', height: '56px', borderRadius: '50%',
    boxShadow: '0 0 0 2px rgba(214,80,112,.9), 0 0 24px rgba(214,80,112,.7)', zIndex: '30', pointerEvents: 'none',
  });
  document.body.append(el);
  const a = el.animate([{ opacity: 0.9, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(15)' }], { duration: 700, delay: 50, easing: EASE_OUT, fill: 'both' });
  a.onfinish = () => el.remove();
}

/** The chat layer's entrance: the flood when opened from the field, else the usual slide (or fade). */
export function flood(node: HTMLElement, _p: unknown = {}, dir?: { direction?: 'in' | 'out' | 'both' }): TransitionConfig {
  const o = takeAskOrigin();
  if (!o || prefersReducedMotion()) return push(node, {}, dir);
  const cx = o.left + o.width / 2;
  const cy = o.top + o.height / 2;
  const far = Math.ceil(Math.hypot(Math.max(cx, window.innerWidth - cx), Math.max(cy, window.innerHeight - cy)));

  // 1. the shelf hops in a wave, left to right
  const arts = [...document.querySelectorAll<HTMLElement>('.base [data-shelf-bottle] .art')]
    .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
  arts.forEach((art, i) =>
    art.animate(
      [{ transform: 'none' }, { transform: 'translateY(-26px) rotate(-4deg)', offset: 0.38 }, { transform: 'translateY(2px)', offset: 0.7 }, { transform: 'none' }],
      { duration: 550, delay: i * 40, easing: 'cubic-bezier(0.3, 0.7, 0.4, 1)' },
    ));
  // 2. a ring bursts from the field
  ring(cx, cy);
  // 3. the chat floods out of the field
  node.classList.add('flooding');
  const wave = node.animate([{ clipPath: `circle(28px at ${cx}px ${cy}px)` }, { clipPath: `circle(${far}px at ${cx}px ${cy}px)` }], { duration: 700, delay: 160, easing: EASE_IN_OUT, fill: 'backwards' });
  wave.onfinish = () => node.classList.remove('flooding');
  // 4. the field travels down into the composer
  const composer = node.querySelector<HTMLElement>('[data-ask-composer]');
  if (composer) {
    const from = `translateY(${Math.round(o.top - composer.getBoundingClientRect().top)}px)`;
    composer.animate([{ transform: from, offset: 0 }, { transform: from, offset: 0.18 }, { transform: 'none' }], { duration: 750, easing: DRAWER });
  }
  // 5. the chat's own parts rise in
  //    They take no taps until they are in: a quick second tap on the field must not land on a hidden question.
  node.querySelectorAll<HTMLElement>('[data-ask-rise]').forEach((el, i) => {
    el.style.pointerEvents = 'none';
    const a = el.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 400, delay: 600 + i * 60, easing: EASE_OUT, fill: 'backwards' });
    const done = () => (el.style.pointerEvents = '');
    a.onfinish = done;
    a.oncancel = done;
  });
  return { duration: 1100 };
}
