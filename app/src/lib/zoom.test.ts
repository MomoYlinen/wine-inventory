import { describe, expect, it } from 'vitest';
import { REST, bottleFrom, dragFrame, onScreen, startFrame } from './zoom';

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
