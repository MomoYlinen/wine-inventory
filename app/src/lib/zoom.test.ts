import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REST, ZOOM, bottleFrom, dragFrame, onScreen, startFrame, zoomIn, zoomOut } from './zoom';

const view = { w: 390, h: 844 };
const nums = (s: string) => (s.match(/-?\d+(\.\d+)?(e[-+]?\d+)?/gi) ?? []).map(Number);

describe('zoom geometry', () => {
  it('startFrame fits a 175×172 tile at (16, 300) into a 390×844 view with a 380 px hero', () => {
    const f = startFrame({ x: 16, y: 300, w: 175, h: 172 }, view, 380, 16);
    expect(f.s).toBeCloseTo(172 / 380, 4);
    // the clip keeps the whole hero height (top and bottom insets leave 380 px) and the tile's width
    const [top, right, bottom, left, radius] = nums(f.clipPath);
    expect(top).toBeCloseTo(0, 3);
    expect(844 - top - bottom).toBeCloseTo(380, 3);
    expect(390 - left - right).toBeCloseTo(175 / f.s, 3);
    expect(radius).toBeCloseTo(16 / f.s, 3);
    // the clipped area lands exactly on the tile
    expect(f.ox + left * f.s).toBeCloseTo(16, 3);
    expect(f.oy + top * f.s).toBeCloseTo(300, 3);
    expect(f.transform).toMatch(/^translate\(.+px, .+px\) scale\(0\.452/);
  });

  it('startFrame uses the width ratio for a wide tile', () => {
    const f = startFrame({ x: 0, y: 0, w: 300, h: 100 }, view, 380, 10);
    expect(f.s).toBeCloseTo(300 / 390, 4);
    const [top, , bottom] = nums(f.clipPath);
    expect(844 - top - bottom).toBeCloseTo(100 / f.s, 3);
    expect(top).toBeCloseTo((380 - 100 / f.s) / 2, 3); // centred on the hero
  });

  it('bottleFrom returns scale 1 and no shift when the tile img already matches', () => {
    const start = startFrame({ x: 16, y: 300, w: 175, h: 172 }, view, 380, 16);
    const hero = { x: 86, y: 60, w: 218, h: 300 };
    const tileImg = { x: start.ox + start.s * hero.x, y: start.oy + start.s * hero.y, w: start.s * hero.w, h: start.s * hero.h };
    const [dx, dy, k] = nums(bottleFrom(tileImg, hero, start));
    expect(dx).toBeCloseTo(0, 3);
    expect(dy).toBeCloseTo(0, 3);
    expect(k).toBeCloseTo(1, 4);
  });

  it('bottleFrom scales and shifts the hero img onto a bigger, lower tile img', () => {
    const start = { s: 0.5, ox: 0, oy: 0 };
    const hero = { x: 0, y: 0, w: 100, h: 200 }; // shows at 50×100, centre (25, 50)
    const [dx, dy, k] = nums(bottleFrom({ x: 0, y: 10, w: 75, h: 150 }, hero, start)); // centre (37.5, 85)
    expect(k).toBeCloseTo(1.5, 4);
    expect(dx).toBeCloseTo(25, 3); // (37.5 − 25) / 0.5
    expect(dy).toBeCloseTo(70, 3); // (85 − 50) / 0.5
  });

  it('dragFrame at d = 0 is the rest transform', () => {
    expect(dragFrame(0, 0, 0, view).transform).toBe(REST.transform);
  });

  it('dragFrame at d = 260 scales to 0.8 with a 40 px radius', () => {
    const f = dragFrame(260, 0, 260, view);
    expect(nums(f.transform)[2]).toBeCloseTo(0.8, 4);
    expect(nums(f.transform)[0]).toBeCloseTo((390 * 0.2) / 2 + 0.35 * 260, 3);
    expect(nums(f.clipPath)[4]).toBeCloseTo(40, 3);
  });

  it('onScreen is false for a rect partly above the top and true for one inside', () => {
    expect(onScreen({ x: 10, y: -10, w: 100, h: 100 }, view)).toBe(false);
    expect(onScreen({ x: 10, y: 10, w: 100, h: 100 }, view)).toBe(true);
    expect(onScreen({ x: 300, y: 10, w: 100, h: 100 }, view)).toBe(false);
  });
});

// ---- Open and close (Task 2) ----

type Run = { el: Element; keyframes: Keyframe[]; options: KeyframeAnimationOptions; anim: Animation & { done(): void } };
let runs: Run[] = [];
const realAnimate = Element.prototype.animate;

function rect(el: Element, x: number, y: number, w: number, h: number) {
  el.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect;
}

/** A tab screen with one tile (on screen unless told otherwise) and an open wine layer with a 380 px hero. */
function scene(tileOnScreen = true) {
  document.body.innerHTML = `
    <div class="base"><div class="art" data-zoom-id="w1" style="border-radius: 16px"><img></div></div>
    <div class="layer"><div class="scroll"><main class="wine"><div class="hero"></div></main></div></div>`;
  const art = document.querySelector<HTMLElement>('.art')!;
  rect(art, 16, tileOnScreen ? 300 : -200, 175, 172);
  rect(document.querySelector('.hero')!, 0, 0, window.innerWidth, 380);
  return { art, layer: document.querySelector<HTMLElement>('.layer')!, scroll: document.querySelector<HTMLElement>('.scroll')! };
}

describe('zoom open and close', () => {
  beforeEach(() => {
    runs = [];
    Element.prototype.animate = function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
      const anim = {
        onfinish: null as null | (() => void),
        commitStyles: vi.fn(),
        cancel: vi.fn(),
        done() { anim.onfinish?.(); },
      };
      runs.push({ el: this, keyframes, options, anim: anim as unknown as Run['anim'] });
      return anim as unknown as Animation;
    } as typeof Element.prototype.animate;
  });
  afterEach(() => {
    Element.prototype.animate = realAnimate;
    document.body.innerHTML = '';
  });

  const layerRuns = (layer: Element) => runs.filter((r) => r.el === layer);

  it('zoomIn animates the layer from the tile\'s start frame to rest in 720 ms', () => {
    const { layer } = scene();
    const t = zoomIn(layer, { id: 'w1' });
    const [run] = layerRuns(layer);
    expect(t.duration).toBe(ZOOM.open);
    expect(run.options.duration).toBe(720);
    expect(run.options.easing).toBe('cubic-bezier(0.32, 0.72, 0, 1)');
    expect(run.keyframes[0].transform).toMatch(/scale\(0\.45/);
    expect(run.keyframes[0].clipPath).toMatch(/^inset\(/);
    expect(run.keyframes[1].transform).toBe('translate(0px, 0px) scale(1)');
  });

  it('falls back without a source', () => {
    const { layer } = scene(false);
    const t = zoomIn(layer, { id: 'w1' });
    const [run] = layerRuns(layer);
    expect(t.duration).toBe(250);
    expect(run.keyframes[0].opacity).toBe(0);
    expect(run.keyframes[0].transform).toMatch(/scale\(0\.94\)/);
    expect(run.keyframes[1].opacity).toBe(1);
  });

  it('closes from the current values while the open still runs', () => {
    const { layer } = scene();
    zoomIn(layer, { id: 'w1' });
    const open = layerRuns(layer)[0];
    (open.anim.commitStyles as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => {
      layer.style.transform = 'translate(5px, 6px) scale(0.7)';
    });
    const t = zoomOut(layer);
    expect(open.anim.commitStyles).toHaveBeenCalled();
    expect(open.anim.cancel).toHaveBeenCalled();
    const close = layerRuns(layer)[1];
    expect(t.duration).toBe(400);
    expect(close.keyframes[0].transform).toBe('translate(5px, 6px) scale(0.7)');
    expect(close.keyframes[1].transform).toMatch(/scale\(0\.45/);
  });

  it('scrolls back up while closing', () => {
    const { layer, scroll } = scene();
    zoomIn(layer, { id: 'w1' });
    scroll.scrollTop = 500;
    zoomOut(layer);
    expect(scroll.scrollTop).toBe(0);
    const content = runs.find((r) => r.el === scroll.firstElementChild)!;
    expect(content.keyframes).toEqual([{ transform: 'translateY(-500px)' }, { transform: 'translateY(0px)' }]);
    expect(content.options.duration).toBe(400);
  });

  it('hides the source art while open and shows it after the close', () => {
    const { art, layer } = scene();
    zoomIn(layer, { id: 'w1' });
    layerRuns(layer)[0].anim.done();
    expect(art.style.visibility).toBe('hidden');
    zoomOut(layer);
    expect(art.style.visibility).toBe('hidden');
    layerRuns(layer).at(-1)!.anim.done();
    expect(art.style.visibility).toBe('');
  });
});
