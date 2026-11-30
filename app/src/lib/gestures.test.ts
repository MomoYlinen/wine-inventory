import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The spring is replaced by one that lands at once, so a release can be followed to its end.
// `spring` stands in for motion's spring generator, so the options read as they are passed.
// With `overshoot` set, it first swings that fraction of the distance past the target, as a bouncy spring can.
const spring = vi.hoisted(() => ({ calls: [] as { from: number; to: number; opts: Record<string, unknown> }[], overshoot: 0 }));
vi.mock('motion', () => ({
  spring: 'spring',
  animateValue: (opts: { keyframes: number[]; onUpdate?: (v: number) => void; onComplete?: () => void }) => {
    const [from, to] = opts.keyframes;
    spring.calls.push({ from, to, opts: opts as unknown as Record<string, unknown> });
    if (spring.overshoot) opts.onUpdate?.(to + (to - from) * spring.overshoot);
    opts.onUpdate?.(to);
    opts.onComplete?.();
    return { stop() {} };
  },
}));

import { project, rubberband, shouldCommit, shrinkBack, swipeBack, swipeDown } from './gestures';

describe('project', () => {
  it('projects where a release at this velocity would come to rest', () => {
    expect(project(1000)).toBeGreaterThanOrEqual(498);
    expect(project(1000)).toBeLessThanOrEqual(500);
    expect(project(0)).toBe(0);
  });
});

describe('rubberband', () => {
  it('gives nothing for no overshoot and a damped amount for some', () => {
    expect(rubberband(0, 800)).toBe(0);
    const r = rubberband(100, 800);
    expect(r).toBeGreaterThan(40);
    expect(r).toBeLessThan(60);
  });
});

describe('shouldCommit', () => {
  it('decides from the projected end point', () => {
    expect(shouldCommit(50, 2000, 390)).toBe(true); // a fast flick from a small offset
    expect(shouldCommit(180, -1500, 390)).toBe(false); // reversed
    expect(shouldCommit(220, 0, 390)).toBe(true);
    expect(shouldCommit(100, 0, 390)).toBe(false);
  });
});

function mockReducedMotion(reduce: boolean) {
  window.matchMedia = vi.fn((q: string) => ({
    matches: reduce && q.includes('prefers-reduced-motion: reduce'),
    media: q,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

function layer(width = 390, height = 844) {
  const el = document.createElement('div');
  el.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0, toJSON() {} });
  document.body.appendChild(el);
  return el;
}

let t = 0;
function pointer(el: Element, type: string, x: number, y: number, dt = 16) {
  t += dt;
  const e = new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, isPrimary: true, bubbles: true, cancelable: true, button: 0, pointerType: 'touch' });
  Object.defineProperty(e, 'timeStamp', { value: t });
  el.dispatchEvent(e);
}

function handlers() {
  return { onProgress: vi.fn(), onCommit: vi.fn(), onCancel: vi.fn() };
}
function shrinkHandlers(canStart = (_e: PointerEvent, _axis: 'x' | 'y') => true) {
  return { onMove: vi.fn(), onCommit: vi.fn(), onCancel: vi.fn(), canStart: vi.fn(canStart) };
}

describe('gesture attach', () => {
  const realMatchMedia = window.matchMedia;
  beforeEach(() => {
    spring.calls = [];
    spring.overshoot = 0;
    t = 0;
  });
  afterEach(() => {
    window.matchMedia = realMatchMedia;
    document.body.innerHTML = '';
  });

  it('registers no pointer listeners under reduced motion', () => {
    mockReducedMotion(true);
    const el = layer();
    const add = vi.spyOn(el, 'addEventListener');
    const offBack = shrinkBack(el, shrinkHandlers());
    const offDown = swipeDown(el, handlers());
    expect(add.mock.calls.filter(([type]) => String(type).startsWith('pointer'))).toEqual([]);
    offBack();
    offDown();
  });

  it('registers pointer listeners otherwise and removes them on destroy', () => {
    mockReducedMotion(false);
    const el = layer();
    const add = vi.spyOn(el, 'addEventListener');
    const remove = vi.spyOn(el, 'removeEventListener');
    const off = shrinkBack(el, shrinkHandlers());
    const added = add.mock.calls.map(([type]) => type);
    expect(added).toContain('pointerdown');
    off();
    expect(remove.mock.calls.map(([type]) => type).sort()).toEqual([...added].sort());
  });

  describe('shrinkBack', () => {
    beforeEach(() => mockReducedMotion(false));

    it('an edge drag of 80 px commits', () => {
      const el = layer();
      const h = shrinkHandlers();
      shrinkBack(el, h);
      pointer(el, 'pointerdown', 10, 300);
      pointer(el, 'pointermove', 25, 302); // decides: rightward from the edge, tracking starts here
      pointer(el, 'pointermove', 105, 306);
      expect(h.onMove).toHaveBeenLastCalledWith(80, 4, 80);
      pointer(el, 'pointermove', 105, 306, 200);
      pointer(el, 'pointerup', 105, 306, 200); // slow release past 65 px
      expect(h.onCommit).toHaveBeenCalledTimes(1);
      expect(h.onCancel).not.toHaveBeenCalled();
      expect(spring.calls).toEqual([]);
    });

    it('a 40 px drag released slowly springs back to 0 and calls onCancel', () => {
      const el = layer();
      const h = shrinkHandlers();
      shrinkBack(el, h);
      pointer(el, 'pointerdown', 10, 300);
      pointer(el, 'pointermove', 25, 300);
      pointer(el, 'pointermove', 65, 300, 200);
      pointer(el, 'pointerup', 65, 300, 200);
      expect(spring.calls[0]).toMatchObject({ from: 40, to: 0, opts: { type: 'spring', bounce: 0, visualDuration: 0.35 } });
      expect(h.onMove).toHaveBeenLastCalledWith(0, 0, 0);
      expect(h.onCancel).toHaveBeenCalledTimes(1);
      expect(h.onCommit).not.toHaveBeenCalled();
    });

    it('a quick 30 px flick commits', () => {
      const el = layer();
      const h = shrinkHandlers();
      shrinkBack(el, h);
      pointer(el, 'pointerdown', 10, 300);
      pointer(el, 'pointermove', 25, 300);
      pointer(el, 'pointermove', 55, 300, 16);
      pointer(el, 'pointerup', 55, 300, 16);
      expect(h.onCommit).toHaveBeenCalledTimes(1);
    });

    it('a downward drag only starts when canStart allows axis y', () => {
      const el = layer();
      const no = shrinkHandlers((_e, axis) => axis !== 'y');
      const off = shrinkBack(el, no);
      pointer(el, 'pointerdown', 200, 100);
      pointer(el, 'pointermove', 202, 120);
      pointer(el, 'pointermove', 204, 220);
      pointer(el, 'pointerup', 204, 220);
      expect(no.onMove).not.toHaveBeenCalled();
      off();

      const yes = shrinkHandlers();
      shrinkBack(el, yes);
      pointer(el, 'pointerdown', 200, 100);
      pointer(el, 'pointermove', 202, 120);
      pointer(el, 'pointermove', 204, 220);
      expect(yes.onMove).toHaveBeenLastCalledWith(2, 100, 100);
      expect(yes.canStart).toHaveBeenCalledWith(expect.anything(), 'y');
    });

    it('does not start away from the edge sideways, or upward', () => {
      const el = layer();
      const h = shrinkHandlers();
      shrinkBack(el, h);
      pointer(el, 'pointerdown', 60, 300);
      pointer(el, 'pointermove', 200, 300);
      pointer(el, 'pointerup', 200, 300);
      pointer(el, 'pointerdown', 200, 300);
      pointer(el, 'pointermove', 200, 200);
      pointer(el, 'pointerup', 200, 200);
      expect(h.onMove).not.toHaveBeenCalled();
    });
  });

  describe('swipeBack (the Viiniapuri screen)', () => {
    beforeEach(() => mockReducedMotion(false));

    it('follows the finger from the left edge and commits past half way', () => {
      const el = layer();
      const h = handlers();
      swipeBack(el, h);
      pointer(el, 'pointerdown', 10, 300);
      pointer(el, 'pointermove', 25, 302); // decides: horizontal, starts tracking here
      pointer(el, 'pointermove', 125, 304);
      expect(el.style.transform).toBe('translateX(100px)'); // 1:1 from where it was grabbed
      expect(h.onProgress).toHaveBeenLastCalledWith(100 / 390);
      pointer(el, 'pointermove', 265, 304, 200);
      pointer(el, 'pointerup', 265, 304, 200); // slow release at 240 px
      expect(spring.calls[0]).toMatchObject({ from: 240, to: 390, opts: { type: 'spring', bounce: 0, visualDuration: 0.35 } });
      expect(h.onCommit).toHaveBeenCalledTimes(1);
      expect(h.onCancel).not.toHaveBeenCalled();
    });

    it('can be reversed: a release short of half way springs back and leaves no inline transform', () => {
      const el = layer();
      const h = handlers();
      swipeBack(el, h);
      pointer(el, 'pointerdown', 5, 300);
      pointer(el, 'pointermove', 20, 300);
      pointer(el, 'pointermove', 220, 300);
      pointer(el, 'pointermove', 80, 300, 200); // back towards the edge
      pointer(el, 'pointerup', 80, 300, 200);
      expect(spring.calls[0]).toMatchObject({ from: 60, to: 0 });
      expect(h.onCancel).toHaveBeenCalledTimes(1);
      expect(h.onCommit).not.toHaveBeenCalled();
      expect(el.style.transform).toBe('');
    });

    it('does not start away from the edge, on a vertical move, or on a horizontal scroller', () => {
      const el = layer();
      const h = handlers();
      swipeBack(el, h);
      pointer(el, 'pointerdown', 60, 300);
      pointer(el, 'pointermove', 200, 300);
      pointer(el, 'pointerup', 200, 300);

      pointer(el, 'pointerdown', 10, 300);
      pointer(el, 'pointermove', 14, 340);
      pointer(el, 'pointermove', 200, 340);
      pointer(el, 'pointerup', 200, 340);

      const strip = document.createElement('div');
      strip.style.overflowX = 'auto';
      Object.defineProperty(strip, 'scrollWidth', { value: 900 });
      Object.defineProperty(strip, 'clientWidth', { value: 390 });
      const chip = document.createElement('button');
      strip.appendChild(chip);
      el.appendChild(strip);
      pointer(chip, 'pointerdown', 10, 300);
      pointer(chip, 'pointermove', 200, 300);
      pointer(chip, 'pointerup', 200, 300);

      expect(h.onProgress).not.toHaveBeenCalled();
      expect(el.style.transform).toBe('');
      expect(spring.calls).toEqual([]);
    });
  });

  describe('swipeDown', () => {
    beforeEach(() => mockReducedMotion(false));

    it('closes after a downward flick with a bouncier spring', () => {
      const el = layer();
      const h = handlers();
      swipeDown(el, h);
      pointer(el, 'pointerdown', 200, 30);
      pointer(el, 'pointermove', 202, 45);
      pointer(el, 'pointermove', 203, 105, 50); // 60 px in 50 ms = 1200 px/s
      pointer(el, 'pointerup', 203, 105, 0);
      expect(spring.calls[0]).toMatchObject({ from: 60, to: 844, opts: { type: 'spring', bounce: 0.2, visualDuration: 0.35, velocity: 1200 } }); // carries on at the finger's speed
      expect(h.onCommit).toHaveBeenCalledTimes(1);
    });

    it('rubber-bands above the top and springs back to rest', () => {
      const el = layer();
      const h = handlers();
      swipeDown(el, h);
      pointer(el, 'pointerdown', 200, 30);
      pointer(el, 'pointermove', 200, 45);
      pointer(el, 'pointermove', 200, 145, 300);
      pointer(el, 'pointermove', 200, 45 - 100, 300); // 100 px above where it was grabbed
      const y = Number(/translateY\((-?[\d.]+)px\)/.exec(el.style.transform)?.[1]);
      expect(y).toBeCloseTo(-rubberband(100, 844), 3); // the style keeps 4 decimals
      pointer(el, 'pointerup', 200, -55, 300);
      expect(spring.calls[0].to).toBe(0);
      expect(h.onCancel).toHaveBeenCalledTimes(1);
      expect(el.style.transform).toBe('');
    });

    it('does not start when canStart says no', () => {
      const el = layer();
      const h = { ...handlers(), canStart: () => false };
      swipeDown(el, h);
      pointer(el, 'pointerdown', 200, 30);
      pointer(el, 'pointermove', 200, 200);
      pointer(el, 'pointerup', 200, 200);
      expect(h.onProgress).not.toHaveBeenCalled();
      expect(el.style.transform).toBe('');
    });

    it('springs back when the commit is refused', () => {
      const el = layer();
      const h = { ...handlers(), onCommit: vi.fn(() => false) };
      swipeDown(el, h);
      pointer(el, 'pointerdown', 200, 30);
      pointer(el, 'pointermove', 200, 45);
      pointer(el, 'pointermove', 200, 545, 300);
      pointer(el, 'pointerup', 200, 545, 300);
      expect(h.onCommit).toHaveBeenCalledTimes(1);
      expect(spring.calls.map((c) => c.to)).toEqual([844, 0]);
      expect(h.onCancel).toHaveBeenCalledTimes(1);
      expect(el.style.transform).toBe('');
    });
  });

  describe('settling back to rest', () => {
    beforeEach(() => mockReducedMotion(false));

    /** Every transform written to the element. */
    function record(el: HTMLElement): string[] {
      const seen: string[] = [];
      const style = el.style;
      Object.defineProperty(style, 'transform', {
        configurable: true,
        get: () => seen.at(-1) ?? '',
        set: (v: string) => { seen.push(v); },
      });
      return seen;
    }
    const offsets = (seen: string[]) => seen.filter(Boolean).map((s) => Number(/\((-?[\d.]+)px\)/.exec(s)?.[1]));

    it('swipe down never goes above rest while a cancelled swipe settles', () => {
      spring.overshoot = 0.3;
      const el = layer();
      const seen = record(el);
      const h = handlers();
      swipeDown(el, h);
      pointer(el, 'pointerdown', 200, 30);
      pointer(el, 'pointermove', 200, 45);
      pointer(el, 'pointermove', 200, 145, 300);
      pointer(el, 'pointerup', 200, 145, 300); // 100 px, slow: back to rest
      expect(spring.calls[0]).toMatchObject({ from: 100, to: 0 });
      expect(Math.min(...offsets(seen))).toBeGreaterThanOrEqual(0);
      expect(h.onCancel).toHaveBeenCalledTimes(1);
    });
  });
});
