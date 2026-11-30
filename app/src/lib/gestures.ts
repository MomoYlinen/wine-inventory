import { animateValue, spring } from 'motion';

/** Where a release at `velocity` (px/s) would come to rest, as UIScrollView decelerates (Apple, WWDC 2018). */
export function project(velocity: number, deceleration = 0.998): number {
  return ((velocity / 1000) * deceleration) / (1 - deceleration);
}

/** How far a drag past a limit actually moves: less and less the further it goes, never past `dimension`. */
export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  if (overshoot === 0 || dimension <= 0) return 0;
  const x = Math.abs(overshoot);
  return Math.sign(overshoot) * (1 - 1 / ((x * constant) / dimension + 1)) * dimension;
}

/** Commit when the projected end point lands past half way, so a flick from a small offset still goes. */
export function shouldCommit(offset: number, velocity: number, size: number): boolean {
  return offset + project(velocity) > size / 2;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface SwipeOptions {
  /** 0 at rest, 1 fully away; called while dragging and on every frame of the spring. */
  onProgress(p: number): void;
  /** Called once the spring has carried the element fully away. Return false to refuse: it springs back. */
  onCommit(): boolean | void;
  /** Called once the spring has brought the element back to rest and its inline transform is gone. */
  onCancel(): void;
  /** Asked on pointer down; false leaves the touch to the page. */
  canStart?(e: PointerEvent): boolean;
}

const EDGE = 24; // px from the left edge where swipe back may start
const SLOP = 10; // px before the direction is decided
const WINDOW = 100; // ms of samples the release velocity is measured over
const FLICK = 500; // px/s; a faster release on the modal gets the bouncier spring
/**
 * The release spring: critically damped (bounce 0) unless a flick asks for 0.2, settling in about 0.35 s.
 * visualDuration, not duration: in motion 14 a duration-resolved spring starts from rest and drops the
 * velocity it is given, and the point is to carry on at the finger's speed.
 */
const SETTLE = 0.35;

interface Axis {
  /** true: the drag runs downward (modal); false: rightward (page). */
  y: boolean;
  /** Whether a touch at this point may become a drag at all. */
  starts(e: PointerEvent, rect: DOMRect): boolean;
  /** The shown offset for a raw finger offset (clamped or rubber-banded past rest). */
  resist(raw: number, size: number): number;
  /** Spring bounce for a release at this velocity. */
  bounce(velocity: number): number;
}

/** True when the touch begins inside something that scrolls sideways, which must keep its own gesture. */
function inSideScroller(target: EventTarget | null, root: HTMLElement): boolean {
  for (let n = target instanceof Element ? target : null; n && n !== root; n = n.parentElement) {
    const o = getComputedStyle(n).overflowX;
    if ((o === 'auto' || o === 'scroll') && n.scrollWidth > n.clientWidth) return true;
  }
  return false;
}

function attach(el: HTMLElement, opts: SwipeOptions, axis: Axis): () => void {
  if (prefersReducedMotion()) return () => {};

  let state: 'idle' | 'pending' | 'dragging' | 'settling' = 'idle';
  let id = -1;
  let startX = 0, startY = 0; // where the finger went down
  let origin = 0; // finger position (on the axis) that maps to offset 0, so the grab point is kept
  let offset = 0; // shown offset
  let size = 0;
  let samples: { t: number; v: number }[] = [];
  let running: { stop(): void } | null = null;
  let draggedAt = -Infinity;

  const pos = (e: { clientX: number; clientY: number }) => (axis.y ? e.clientY : e.clientX);

  function show(v: number) {
    offset = v;
    el.style.transform = axis.y ? `translateY(${v}px)` : `translateX(${v}px)`;
    opts.onProgress(size > 0 ? Math.max(0, v) / size : 0);
  }

  function sample(t: number, raw: number) {
    samples.push({ t, v: raw });
    while (samples.length > 2 && t - samples[0].t > WINDOW) samples.shift();
  }

  function velocity(): number {
    const last = samples[samples.length - 1];
    const first = samples.find((s) => last.t - s.t <= WINDOW) ?? last;
    const dt = last.t - first.t;
    return dt > 0 ? ((last.v - first.v) / dt) * 1000 : 0;
  }

  function rest() {
    el.style.transform = '';
    state = 'idle';
    opts.onCancel();
  }

  function settle(to: number, v: number, bounce: number, done: () => void, clamp: (x: number) => number = (x) => x) {
    state = 'settling';
    if (Math.abs(to - offset) < 0.5 && Math.abs(v) < 1) {
      done();
      return;
    }
    // animateValue is motion's number animation: the same spring as animate(from, to, { type: 'spring' })
    // without the element/timeline machinery (a third of the bundle). The transform string is written here.
    running = animateValue({
      keyframes: [offset, to],
      type: spring,
      bounce,
      visualDuration: SETTLE,
      velocity: v, // px/s at release
      onUpdate: (x: number) => show(clamp(x)),
      onComplete: () => {
        running = null;
        done();
      },
    });
  }

  /** Back to rest. The shown offset stays on the side it starts from, so a bouncy spring never carries the layer past rest. */
  function back(v: number) {
    const clamp = offset >= 0 ? (x: number) => Math.max(0, x) : (x: number) => Math.min(0, x);
    settle(0, v, axis.bounce(v), rest, clamp);
  }

  function down(e: PointerEvent) {
    if (state !== 'idle' || !e.isPrimary || e.button !== 0) return;
    if (el.inert || el.getAnimations?.().length) return; // still entering or already leaving
    if (!axis.starts(e, el.getBoundingClientRect())) return;
    if (inSideScroller(e.target, el)) return;
    if (opts.canStart && !opts.canStart(e)) return;
    state = 'pending';
    id = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
  }

  function move(e: PointerEvent) {
    if (e.pointerId !== id) return;
    if (state === 'pending') {
      const dx = e.clientX - startX, dy = e.clientY - startY;
      if (Math.hypot(dx, dy) < SLOP) return;
      const along = axis.y ? dy : dx, across = axis.y ? dx : dy;
      if (along <= 0 || Math.abs(along) <= Math.abs(across)) {
        state = 'idle';
        return;
      }
      state = 'dragging';
      size = axis.y ? el.getBoundingClientRect().height : el.getBoundingClientRect().width;
      origin = pos(e);
      samples = [];
      sample(e.timeStamp, 0);
      try {
        el.setPointerCapture?.(e.pointerId);
      } catch {
        // a synthetic or already-ended pointer cannot be captured; the drag still follows it
      }
      return;
    }
    if (state !== 'dragging') return;
    if (el.inert) {
      // the page left under the finger (system back): hand everything back untouched
      state = 'idle';
      opts.onCancel();
      return;
    }
    const raw = pos(e) - origin;
    sample(e.timeStamp, raw);
    show(axis.resist(raw, size));
  }

  function up(e: PointerEvent) {
    if (e.pointerId !== id) return;
    id = -1;
    if (state === 'pending') state = 'idle';
    if (state !== 'dragging') return;
    draggedAt = e.timeStamp;
    if (e.type === 'pointercancel') return back(0);
    sample(e.timeStamp, pos(e) - origin);
    const v = velocity();
    if (!shouldCommit(offset, v, size)) return back(v);
    settle(size, v, axis.bounce(v), () => {
      state = 'idle';
      if (opts.onCommit() === false) back(0);
    });
  }

  // Once a drag decides, the page must not scroll under it (pointer events alone cannot stop that on iOS).
  function touchmove(e: TouchEvent) {
    if (state === 'dragging') e.preventDefault();
    else if (state === 'pending' && axis.y && e.touches[0] && e.touches[0].clientY - startY >= 0) e.preventDefault();
  }

  // A drag that ends over a button must not also press it.
  function click(e: MouseEvent) {
    if (e.timeStamp - draggedAt < 300) {
      draggedAt = -Infinity;
      e.preventDefault();
      e.stopPropagation();
    }
  }

  const on: [string, EventListener, AddEventListenerOptions?][] = [
    ['pointerdown', down as EventListener],
    ['pointermove', move as EventListener],
    ['pointerup', up as EventListener],
    ['pointercancel', up as EventListener],
    ['touchmove', touchmove as EventListener, { passive: false }],
    ['click', click as EventListener, { capture: true }],
  ];
  for (const [type, fn, o] of on) el.addEventListener(type, fn, o);

  return () => {
    for (const [type, fn, o] of on) el.removeEventListener(type, fn, o);
    running?.stop();
    if (state === 'dragging' || state === 'settling') opts.onCancel();
  };
}

/** Swipe back from the left edge of a pushed page (the Viiniapuri screen; the wine page uses shrinkBack). */
export function swipeBack(el: HTMLElement, opts: SwipeOptions): () => void {
  return attach(el, opts, {
    y: false,
    starts: (e, rect) => e.clientX - rect.left <= EDGE,
    resist: (raw) => Math.max(0, raw),
    bounce: () => 0,
  });
}

/** Swipe a modal down to close it; past the top it rubber-bands. */
export function swipeDown(el: HTMLElement, opts: SwipeOptions): () => void {
  return attach(el, opts, {
    y: true,
    starts: () => true,
    resist: (raw, size) => (raw < 0 ? -rubberband(-raw, size) : raw),
    bounce: (v) => (Math.abs(v) > FLICK ? 0.2 : 0),
  });
}

export interface ShrinkOptions {
  /** The finger's offset since the drag decided, and the distance along the gesture (never below 0). */
  onMove(dx: number, dy: number, d: number): void;
  /** Released far or fast enough: the caller closes the page from where the drag left it. */
  onCommit(): void;
  /** Sprung back to rest (onMove has been called with d = 0). */
  onCancel(): void;
  /** Asked on pointer down for each way the drag could go; false leaves that way to the page. */
  canStart?(e: PointerEvent, axis: 'x' | 'y'): boolean;
}

/** Released this far (finger plus its projected glide), the page closes: 25 % of the 260 px full shrink. */
const SHRINK_COMMIT = 65;

/**
 * Drag the wine page to shrink it back toward its tile: rightward from the left edge (axis x), or downward
 * where the caller allows it (axis y: on the photo, with the page at its top). The caller draws the frame.
 */
export function shrinkBack(el: HTMLElement, opts: ShrinkOptions): () => void {
  if (prefersReducedMotion()) return () => {};

  let state: 'idle' | 'pending' | 'dragging' | 'settling' = 'idle';
  let id = -1;
  let axis: 'x' | 'y' = 'x';
  let allowX = false, allowY = false;
  let startX = 0, startY = 0, originX = 0, originY = 0;
  let dx = 0, dy = 0, d = 0;
  let samples: { t: number; v: number }[] = [];
  let running: { stop(): void } | null = null;
  let draggedAt = -Infinity;

  const along = (x: number, y: number) => (axis === 'x' ? x : y);

  function move(x: number, y: number) {
    dx = x;
    dy = y;
    d = Math.max(0, along(x, y));
    opts.onMove(dx, dy, d);
  }

  function velocity(): number {
    const last = samples[samples.length - 1];
    const first = samples.find((s) => last.t - s.t <= WINDOW) ?? last;
    const dt = last.t - first.t;
    return dt > 0 ? ((last.v - first.v) / dt) * 1000 : 0;
  }

  function down(e: PointerEvent) {
    if (state !== 'idle' || !e.isPrimary || e.button !== 0) return;
    if (el.inert || el.getAnimations?.().length) return; // still opening or already closing
    if (inSideScroller(e.target, el)) return;
    allowX = e.clientX - el.getBoundingClientRect().left <= EDGE && (opts.canStart?.(e, 'x') ?? true);
    allowY = opts.canStart?.(e, 'y') ?? false;
    if (!allowX && !allowY) return;
    state = 'pending';
    id = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
  }

  function pointermove(e: PointerEvent) {
    if (e.pointerId !== id) return;
    if (state === 'pending') {
      const mx = e.clientX - startX, my = e.clientY - startY;
      if (Math.hypot(mx, my) < SLOP) return;
      if (allowX && mx > 0 && Math.abs(mx) > Math.abs(my)) axis = 'x';
      else if (allowY && my > 0 && Math.abs(my) > Math.abs(mx)) axis = 'y';
      else {
        state = 'idle';
        return;
      }
      state = 'dragging';
      originX = e.clientX;
      originY = e.clientY;
      samples = [{ t: e.timeStamp, v: 0 }];
      try {
        el.setPointerCapture?.(e.pointerId);
      } catch {
        // a synthetic or already-ended pointer cannot be captured; the drag still follows it
      }
      return;
    }
    if (state !== 'dragging') return;
    if (el.inert) {
      state = 'idle'; // the page left under the finger (system back)
      return;
    }
    move(e.clientX - originX, e.clientY - originY);
    samples.push({ t: e.timeStamp, v: along(dx, dy) });
    while (samples.length > 2 && e.timeStamp - samples[0].t > WINDOW) samples.shift();
  }

  function up(e: PointerEvent) {
    if (e.pointerId !== id) return;
    id = -1;
    if (state === 'pending') state = 'idle';
    if (state !== 'dragging') return;
    draggedAt = e.timeStamp;
    const v = e.type === 'pointercancel' ? 0 : velocity();
    if (e.type !== 'pointercancel' && d + project(v) > SHRINK_COMMIT) {
      state = 'idle';
      opts.onCommit();
      return;
    }
    state = 'settling';
    const from = d, fx = dx, fy = dy;
    if (from < 0.5) {
      move(0, 0);
      state = 'idle';
      opts.onCancel();
      return;
    }
    running = animateValue({
      keyframes: [from, 0],
      type: spring,
      bounce: 0,
      visualDuration: SETTLE,
      velocity: v, // px/s along the gesture at release
      onUpdate: (x: number) => {
        const k = Math.max(0, x) / from;
        opts.onMove(fx * k, fy * k, Math.max(0, x));
      },
      onComplete: () => {
        running = null;
        state = 'idle';
        opts.onCancel();
      },
    });
  }

  // Once a drag decides, the page must not scroll under it; a downward drag allowed on the photo must not
  // start a scroll either (pointer events alone cannot stop that on iOS).
  function touchmove(e: TouchEvent) {
    if (state === 'dragging') e.preventDefault();
    else if (state === 'pending' && allowY && e.touches[0] && e.touches[0].clientY - startY >= 0) e.preventDefault();
  }

  function click(e: MouseEvent) {
    if (e.timeStamp - draggedAt < 300) {
      draggedAt = -Infinity;
      e.preventDefault();
      e.stopPropagation();
    }
  }

  const on: [string, EventListener, AddEventListenerOptions?][] = [
    ['pointerdown', down as EventListener],
    ['pointermove', pointermove as EventListener],
    ['pointerup', up as EventListener],
    ['pointercancel', up as EventListener],
    ['touchmove', touchmove as EventListener, { passive: false }],
    ['click', click as EventListener, { capture: true }],
  ];
  for (const [type, fn, o] of on) el.addEventListener(type, fn, o);

  return () => {
    for (const [type, fn, o] of on) el.removeEventListener(type, fn, o);
    running?.stop();
  };
}
