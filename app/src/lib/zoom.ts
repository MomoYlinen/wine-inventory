// The wine page grows out of the tile that was tapped and shrinks back into it (spec:
// docs/superpowers/specs/2026-11-30-wine-page-zoom-design.md). The geometry here is pure; the animations
// below it only ever touch transform, opacity and clip-path, through the Web Animations API.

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
