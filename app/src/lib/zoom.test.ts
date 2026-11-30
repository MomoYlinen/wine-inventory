import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REST, ZOOM, bottleFrom, dragFrame, onScreen, preferSource, riseIn, startFrame, zoomIn, zoomOut } from './zoom';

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
function scene(tileOnScreen = true, hero = '') {
  document.body.innerHTML = `
    <div class="base"><div class="art" data-zoom-id="w1" style="border-radius: 16px"><img><span class="vint">2019</span></div></div>
    <div class="layer"><div class="scroll"><main class="wine"><div class="hero">${hero}</div><h1>Viini</h1></main></div></div>`;
  const art = document.querySelector<HTMLElement>('.art')!;
  rect(art, 16, tileOnScreen ? 300 : -200, 175, 172);
  rect(document.querySelector('.hero')!, 0, 0, window.innerWidth, 380);
  return { art, layer: document.querySelector<HTMLElement>('.layer')!, scroll: document.querySelector<HTMLElement>('.scroll')! };
}

describe('zoom open and close', () => {
  beforeEach(() => {
    vi.spyOn(performance, 'now').mockReturnValue(1000); // the rise delays depend on the time since the open
    runs = [];
    Element.prototype.animate = function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
      const anim = {
        onfinish: null as null | (() => void),
        cancelled: false,
        commitStyles: vi.fn(),
        cancel: vi.fn(() => { anim.cancelled = true; }),
        done() { anim.onfinish?.(); },
      };
      runs.push({ el: this, keyframes, options, anim: anim as unknown as Run['anim'] });
      return anim as unknown as Animation;
    } as typeof Element.prototype.animate;
  });
  afterEach(() => {
    vi.restoreAllMocks();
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

  it('pins the layer\'s transform origin to its top left corner (the geometry assumes it)', () => {
    const { layer } = scene();
    zoomIn(layer, { id: 'w1' });
    expect(layer.style.transformOrigin).toBe('0px 0px');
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

  it('opens from the element that was tapped when the wine is on screen twice, and closes back into it', () => {
    const { layer } = scene();
    const base = document.querySelector('.base')!;
    base.insertAdjacentHTML('beforeend', '<div class="shelf" data-zoom-id="w1"><img></div>');
    const [first, second] = [...document.querySelectorAll<HTMLElement>('[data-zoom-id="w1"]')];
    rect(second, 200, 500, 104, 136);
    preferSource(first);
    zoomIn(layer, { id: 'w1' });
    layerRuns(layer)[0].anim.done();
    expect(first.style.visibility).toBe('hidden');
    expect(second.style.visibility).toBe('');
    zoomOut(layer);
    layerRuns(layer).at(-1)!.anim.done();
    expect(first.style.visibility).toBe('');
  });

  it('opens from a tapped edge bottle whose wide photo box reaches past the screen edge', () => {
    const { layer } = scene();
    const base = document.querySelector('.base')!;
    base.insertAdjacentHTML('beforeend', '<div class="edge" data-zoom-id="w1"><img></div>');
    const edge = document.querySelector<HTMLElement>('.edge')!;
    rect(edge, -41, 160, 160, 220);
    preferSource(edge);
    zoomIn(layer, { id: 'w1' });
    layerRuns(layer)[0].anim.done();
    expect(edge.style.visibility).toBe('hidden');
  });

  // ---- Opened from a Viiniapuri card: the chat is the screen below ----

  /** The scene with the chat open over the tab screen; each card thumbnail of the wine sits at the given y. */
  function chatScene(ys: number[] = [400]) {
    const s = scene();
    const chat = document.createElement('div');
    chat.className = 'layer push chat';
    chat.innerHTML = ys.map(() => '<span class="thumb" data-zoom-id="w1" style="border-radius: 12px"><img></span>').join('');
    document.body.insertBefore(chat, s.layer);
    const thumbs = [...chat.querySelectorAll<HTMLElement>('.thumb')];
    thumbs.forEach((t, i) => rect(t, 26, ys[i], 56, 76));
    return { ...s, chat, thumbs };
  }

  it('with the chat open, the page grows out of the chat card and not out of a tile under the chat', () => {
    const { layer, art, thumbs } = chatScene();
    const t = zoomIn(layer, { id: 'w1' });
    const [run] = layerRuns(layer);
    expect(t.duration).toBe(ZOOM.open);
    expect(run.keyframes[0].transform).toMatch(/scale\(0\.2\)/); // 76 px card thumbnail against the 380 px hero
    run.anim.done();
    expect(thumbs[0].style.visibility).toBe('hidden');
    expect(art.style.visibility).toBe('');
  });

  it('with the chat open and no card for the wine, the page fades in even though a tile under the chat matches', () => {
    const { layer, art } = chatScene([]);
    const t = zoomIn(layer, { id: 'w1' });
    expect(t.duration).toBe(ZOOM.fallback);
    expect(art.style.visibility).toBe('');
  });

  it('when the wine is on two cards, the one on screen is the source', () => {
    const { layer, thumbs } = chatScene([-300, 400]);
    zoomIn(layer, { id: 'w1' });
    layerRuns(layer)[0].anim.done();
    expect(thumbs[0].style.visibility).toBe('');
    expect(thumbs[1].style.visibility).toBe('hidden');
  });

  it('closes back into the chat card and shows it again', () => {
    const { layer, thumbs } = chatScene();
    zoomIn(layer, { id: 'w1' });
    layerRuns(layer)[0].anim.done();
    const t = zoomOut(layer);
    const close = layerRuns(layer).at(-1)!;
    expect(t.duration).toBe(ZOOM.close);
    expect(close.keyframes[1].transform).toMatch(/scale\(0\.2\)/);
    close.anim.done();
    expect(thumbs[0].style.visibility).toBe('');
  });

  // ---- Bottle, page parts, clone (Task 3) ----
  const WEB = '<div data-zoom-flip><div data-zoom-dive><img class="web"></div></div>';
  const OWN = '<div data-zoom-flip><div data-zoom-dive><img class="own"></div></div>';
  const flush = () => new Promise<void>((r) => queueMicrotask(r));

  it('dives a web bottle for 1350 ms, scale 1 → 1.9 at 42 % → 1, after flipping it from the tile in 720 ms', () => {
    const { layer } = scene(true, WEB);
    rect(layer.querySelector('[data-zoom-flip]')!, 86, 60, 218, 300);
    rect(document.querySelector('.art img')!, 50, 310, 110, 150);
    zoomIn(layer, { id: 'w1' });
    const dive = runs.find((r) => r.el.hasAttribute('data-zoom-dive'))!;
    expect(dive.options.duration).toBe(1350);
    expect(dive.keyframes.map((k) => k.transform)).toEqual(['scale(1)', 'scale(1.9)', 'scale(1)']);
    expect(dive.keyframes[1].offset).toBe(0.42);
    expect(dive.keyframes[0].easing).toBe('cubic-bezier(0.77, 0, 0.175, 1)');
    expect(dive.keyframes[1].easing).toBe('cubic-bezier(0.23, 1, 0.32, 1)');
    const flip = runs.find((r) => r.el.hasAttribute('data-zoom-flip'))!;
    expect(flip.options.duration).toBe(720);
    expect(flip.keyframes[1].transform).toBe(REST.transform);
  });

  it('clones the tile art for an own photo and removes it after 240 ms', () => {
    const { layer } = scene(true, OWN);
    zoomIn(layer, { id: 'w1' });
    const clone = layer.querySelector<HTMLElement>('[data-zoom-clone]')!;
    expect(clone).toBeTruthy();
    expect(clone.hasAttribute('data-zoom-id')).toBe(false);
    expect(clone.style.visibility).toBe('visible');
    const fade = runs.find((r) => r.el === clone)!;
    expect(fade.options.duration).toBe(240);
    expect(fade.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(runs.some((r) => r.el.hasAttribute('data-zoom-dive'))).toBe(false);
    fade.anim.done();
    expect(layer.querySelector('[data-zoom-clone]')).toBeNull();
  });

  it('no dive and parts start at 160 ms without a web photo', async () => {
    const { layer } = scene(true, '');
    zoomIn(layer, { id: 'w1' });
    const h1 = layer.querySelector('h1')!;
    riseIn(3)(h1);
    await flush();
    const r = runs.find((x) => x.el === h1)!;
    expect(r.options.delay).toBeCloseTo(160 + 3 * 40, 0);
    expect(r.options.duration).toBe(320);
    expect(r.keyframes).toEqual([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'translateY(0px)' }]);
  });

  it('web parts start once the pull-back is under way (567 ms)', async () => {
    const { layer } = scene(true, WEB);
    zoomIn(layer, { id: 'w1' });
    const h1 = layer.querySelector('h1')!;
    riseIn(0)(h1);
    await flush();
    expect(runs.find((x) => x.el === h1)!.options.delay).toBeCloseTo(567, 0);
  });

  it('late parts rise once without waiting, and not at all much later', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const { layer } = scene(true, '');
    zoomIn(layer, { id: 'w1' });
    now.mockReturnValue(1000 + 900); // the detail arrived after the stagger window
    const late = document.createElement('section');
    layer.querySelector('main')!.append(late);
    riseIn(8)(late);
    await flush();
    expect(runs.filter((x) => x.el === late)).toHaveLength(1);
    expect(runs.find((x) => x.el === late)!.options.delay).toBe(0);
    now.mockReturnValue(1000 + 5000);
    const much = document.createElement('section');
    layer.querySelector('main')!.append(much);
    riseIn(9)(much);
    await flush();
    expect(runs.some((x) => x.el === much)).toBe(false);
  });

  it('parts do not rise when the page opened without a zoom', async () => {
    const { layer } = scene(false, '');
    zoomIn(layer, { id: 'w1' }); // no tile on screen: the grow-and-fade stand-in
    const h1 = layer.querySelector('h1')!;
    riseIn(3)(h1);
    await flush();
    expect(runs.some((x) => x.el === h1)).toBe(false);
  });

  it('fades the page parts in 120 ms when closing', async () => {
    const { layer } = scene(true, '');
    zoomIn(layer, { id: 'w1' });
    const h1 = layer.querySelector('h1')!;
    riseIn(3)(h1);
    await flush();
    zoomOut(layer);
    const fade = runs.filter((x) => x.el === h1).at(-1)!;
    expect(fade.options.duration).toBe(120);
    expect(fade.keyframes.at(-1)).toEqual({ opacity: 0 });
  });

  // ---- Final review fixes ----
  const moving = (layer: HTMLElement) =>
    (!!layer.style.transform && layer.style.transform !== 'none') ||
    runs.some((r) => r.el === layer && !(r.anim as unknown as { cancelled: boolean }).cancelled);
  /** A rect that is read scaled by half while the layer is transformed, as getBoundingClientRect is. */
  function restRect(el: Element, layer: HTMLElement, x: number, y: number, w: number, h: number) {
    const at = (k: number) => ({ x: x * k, y: y * k, left: x * k, top: y * k, width: w * k, height: h * k, right: (x + w) * k, bottom: (y + h) * k, toJSON: () => ({}) }) as DOMRect;
    el.getBoundingClientRect = () => at(moving(layer) ? 0.5 : 1);
  }
  const tile = { x: 16, y: 300, w: 175, h: 172 };
  const tileImgRect = { x: 50, y: 310, w: 110, h: 150 };
  const end = () => startFrame(tile, { w: window.innerWidth, h: window.innerHeight }, 380, 16);

  it('measures the hero bottle before the layer starts to move', () => {
    const { layer } = scene(true, WEB);
    const flip = layer.querySelector('[data-zoom-flip]')!;
    restRect(flip, layer, 86, 60, 218, 300);
    rect(document.querySelector('.art img')!, tileImgRect.x, tileImgRect.y, tileImgRect.w, tileImgRect.h);
    zoomIn(layer, { id: 'w1' });
    const run = runs.find((r) => r.el === flip)!;
    expect(run.keyframes[0].transform).toBe(bottleFrom(tileImgRect, { x: 86, y: 60, w: 218, h: 300 }, end()));
  });

  it('a fallback open hands the layer back to the stylesheet when it finishes', () => {
    const { layer } = scene(false);
    zoomIn(layer, { id: 'w1' });
    const [run] = layerRuns(layer);
    run.anim.done();
    expect(run.anim.cancel).toHaveBeenCalled();
  });

  it('the close end frame ignores the current scale of the layer', () => {
    const { layer } = scene();
    const hero = layer.querySelector('.hero')!;
    Object.defineProperty(hero, 'offsetHeight', { configurable: true, value: 380 });
    rect(hero, 0, 0, window.innerWidth * 0.8, 304); // read under a drag at scale 0.8
    zoomIn(layer, { id: 'w1' });
    zoomOut(layer);
    expect(layerRuns(layer).at(-1)!.keyframes[1].transform).toBe(end().transform);
  });

  it('closing flips the bottle back into the tile and drops the dive without keeping it', () => {
    const { layer } = scene(true, WEB);
    const flip = layer.querySelector<HTMLElement>('[data-zoom-flip]')!;
    restRect(flip, layer, 86, 60, 218, 300);
    rect(document.querySelector('.art img')!, tileImgRect.x, tileImgRect.y, tileImgRect.w, tileImgRect.h);
    zoomIn(layer, { id: 'w1' });
    const dive = runs.find((r) => r.el.hasAttribute('data-zoom-dive'))!;
    zoomOut(layer);
    expect(dive.anim.cancel).toHaveBeenCalled();
    expect(dive.anim.commitStyles).not.toHaveBeenCalled();
    const back = runs.filter((r) => r.el === flip).at(-1)!;
    expect(back.options.duration).toBe(400);
    expect(back.keyframes[1].transform).toBe(bottleFrom(tileImgRect, { x: 86, y: 60, w: 218, h: 300 }, end()));
  });

  it('reopening during the close cancels the close and clears what it left inline', () => {
    const { layer } = scene();
    zoomIn(layer, { id: 'w1' });
    zoomOut(layer);
    const closing = runs.slice();
    layer.style.transform = 'translate(1px, 1px) scale(0.5)';
    layer.style.clipPath = 'inset(1px)';
    zoomIn(layer, { id: 'w1' });
    for (const r of closing) expect(r.anim.cancel).toHaveBeenCalled();
    expect(layer.style.transform).toBe('');
    expect(layer.style.clipPath).toBe('');
  });

  it('closing from further down hides the fixed buttons at once instead of moving them with the content', () => {
    const { layer, scroll } = scene();
    const fixed = document.createElement('button');
    fixed.setAttribute('data-zoom-fixed', '');
    layer.querySelector('main')!.append(fixed);
    zoomIn(layer, { id: 'w1' });
    scroll.scrollTop = 500;
    zoomOut(layer);
    const run = runs.find((r) => r.el === fixed)!;
    expect(run.keyframes).toEqual([{ opacity: 0 }, { opacity: 0 }]);
  });
});
