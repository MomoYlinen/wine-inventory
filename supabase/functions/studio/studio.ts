// The studio look: cut the bottle out of a shop photo with a plain background and place it on the
// canvas every wine photo shares (see app/src/lib/shelf.ts, which relies on the floor line).
// Plain pixel code: an Edge Function has no native image libraries. It may compute for 2 s per request, so
// the work is kept small: the empty surroundings are cut away first, and the shadows are made at quarter size.
import { decodeImage, encodeWebp, imageSize, type Img } from "./codecs.ts";

const W = 800;
const H = 1100;
const BOTTLE_H = 900;
const BOTTLE_MAX_W = 640;
const FLOOR_Y = 1000;

const MAX_PIXELS = 12_000_000;
const MAX_SIDE = 8000;
/** The cut-out is made at no more than this many pixels on the longer side. */
const WORK_SIDE = 1200;
/** Below this the bottle would look soft on a phone. */
const MIN_BOTTLE_H = 500;
/** Height divided by width of one bottle, from a stout magnum to a slim flute. */
const MIN_SHAPE = 2.2;
const MAX_SHAPE = 5.5;
/** The app's light panel, behind the preview. */
const PANEL = 230;

export type StudioCode =
  | "too_big"
  | "unsupported"
  | "not_plain"
  | "too_small"
  | "not_a_bottle";

export class StudioError extends Error {
  constructor(readonly code: StudioCode) {
    super(code);
    this.name = "StudioError";
  }
}

export interface Studio {
  /** The finished photo: 800 × 1100 WebP with a transparent background. */
  webp(): Promise<Uint8Array>;
  /** A half-size WebP on the app's panel colour, for checking the cut-out. */
  preview(): Promise<Uint8Array>;
}

export async function makeStudio(bytes: Uint8Array): Promise<Studio> {
  const size = imageSize(bytes);
  if (!size) throw new StudioError("unsupported");
  if (
    size.width * size.height > MAX_PIXELS ||
    Math.max(size.width, size.height) > MAX_SIDE
  ) throw new StudioError("too_big");

  let img: Img;
  try {
    img = await decodeImage(bytes);
  } catch {
    throw new StudioError("unsupported");
  }
  const around = surroundings(img);
  if (!around) throw new StudioError("not_plain");
  const rough = roughCrop(img, around);
  if (!rough) throw new StudioError("not_a_bottle");
  img = rough;
  const scale = Math.min(1, WORK_SIDE / Math.max(img.width, img.height));
  if (scale < 1) {
    img = resize(
      img,
      Math.max(1, Math.round(img.width * scale)),
      Math.max(1, Math.round(img.height * scale)),
    );
  }
  if (around !== "clear") cutOut(img, around);
  const bottle = trim(img);
  if (!bottle) throw new StudioError("not_a_bottle");
  const shape = bottle.height / bottle.width;
  if (shape < MIN_SHAPE || shape > MAX_SHAPE) {
    throw new StudioError("not_a_bottle");
  }
  if (bottle.height / scale < MIN_BOTTLE_H) throw new StudioError("too_small");

  const fit = Math.min(BOTTLE_H / bottle.height, BOTTLE_MAX_W / bottle.width);
  const canvas = compose(
    resize(
      bottle,
      Math.round(bottle.width * fit),
      Math.round(bottle.height * fit),
    ),
  );
  return {
    webp: () => encodeWebp(canvas),
    preview: () => encodeWebp(onPanel(resize(canvas, W / 2, H / 2)), 80, 0),
  };
}

// ---------------------------------------------------------------- cutting out

type Rgb = [number, number, number];

/** What is around the bottle: nothing (the shop cut it out already), a plain pale colour, or null for a scene. */
function surroundings(
  { data: d, width: w, height: h }: Img,
): "clear" | Rgb | null {
  const mean: Rgb = [0, 0, 0];
  let edge = 0, clear = 0, pale = 0;
  const look = (p: number) => {
    const q = p * 4, a = d[q + 3] / 255;
    edge++;
    if (d[q + 3] < 10) clear++;
    const c = [0, 1, 2].map((k) => d[q + k] * a + 255 * (1 - a));
    if (Math.min(...c) <= 232) return;
    pale++;
    for (let k = 0; k < 3; k++) mean[k] += c[k];
  };
  for (let x = 0; x < w; x++) {
    look(x);
    look((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    look(y * w);
    look(y * w + w - 1);
  }
  if (clear / edge > 0.9) return "clear";
  if (pale / edge < 0.9) return null;
  return mean.map((v) => v / pale) as Rgb;
}

/** How far a colour may be from the background's and still belong to it (the three differences added). */
const PLAIN = 28;

/** Cuts away the empty surroundings, looking at every fourth pixel; null when there is nothing else. */
function roughCrop(img: Img, around: "clear" | Rgb): Img | null {
  const { data: d, width: w, height: h } = img;
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      const q = (y * w + x) * 4;
      if (d[q + 3] < 10) continue;
      if (
        around !== "clear" && d[q + 3] === 255 &&
        Math.abs(d[q] - around[0]) + Math.abs(d[q + 1] - around[1]) +
              Math.abs(d[q + 2] - around[2]) <= PLAIN
      ) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  if (x1 < 0) return null;
  // Room for what the coarse look missed, and an empty rim for the fill to start from.
  const rim = 8 + Math.round(Math.max(w, h) / 100);
  x0 = Math.max(0, x0 - rim);
  y0 = Math.max(0, y0 - rim);
  return part(
    img,
    x0,
    y0,
    Math.min(w, x1 + rim + 1) - x0,
    Math.min(h, y1 + rim + 1) - y0,
  );
}

function part(
  { data: d, width: w }: Img,
  x0: number,
  y0: number,
  width: number,
  height: number,
): Img {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const from = ((y + y0) * w + x0) * 4;
    data.set(d.subarray(from, from + width * 4), y * width * 4);
  }
  return { data, width, height };
}

/** Makes everything but the bottle transparent, in place. `plain` is the background's colour. */
function cutOut(img: Img, plain: Rgb): void {
  const { data: d, width: w, height: h } = img;
  const n = w * h;
  for (let q = 0; q < d.length; q += 4) {
    if (d[q + 3] === 255) continue;
    const a = d[q + 3] / 255;
    for (let c = 0; c < 3; c++) d[q + c] = d[q + c] * a + 255 * (1 - a);
    d[q + 3] = 255;
  }

  const background = new Uint8Array(n);
  const stack = new Int32Array(n);
  let top = 0;
  const push = (p: number) => {
    background[p] = 1;
    stack[top++] = p;
  };
  /** Spreads from the pixels on the stack to every neighbour that `joins`. */
  const spread = (joins: (to: number, from: number) => boolean) => {
    while (top) {
      const p = stack[--top];
      const x = p % w;
      if (x > 0 && !background[p - 1] && joins(p - 1, p)) push(p - 1);
      if (x < w - 1 && !background[p + 1] && joins(p + 1, p)) push(p + 1);
      if (p >= w && !background[p - w] && joins(p - w, p)) push(p - w);
      if (p < n - w && !background[p + w] && joins(p + w, p)) push(p + w);
    }
  };

  // 1) The plain background, reached from the edge.
  const isPlain = (p: number) =>
    Math.abs(d[p * 4] - plain[0]) + Math.abs(d[p * 4 + 1] - plain[1]) +
        Math.abs(d[p * 4 + 2] - plain[2]) <= PLAIN;
  const seed = (p: number) => {
    if (!background[p] && isPlain(p)) push(p);
  };
  for (let x = 0; x < w; x++) {
    seed(x);
    seed((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    seed(y * w);
    seed(y * w + w - 1);
  }
  spread(isPlain);

  // 2) A soft grey shadow the shop put on the floor: only around the base, and only while the grey
  //    changes little from pixel to pixel (the bottle's own edge is a jump).
  let first = -1, last = -1;
  for (let p = 0; p < n; p++) {
    if (background[p]) continue;
    if (first < 0) first = p;
    last = p;
  }
  if (first < 0) {
    for (let q = 3; q < d.length; q += 4) d[q] = 0;
    return;
  }
  const bottom = Math.floor(last / w);
  const base = Math.round(bottom - (bottom - Math.floor(first / w)) * 0.1) * w;
  for (let p = base; p < n; p++) if (background[p]) stack[top++] = p;
  const sum = (p: number) => d[p * 4] + d[p * 4 + 1] + d[p * 4 + 2];
  spread((to, from) => {
    if (to < base) return false;
    const r = d[to * 4], g = d[to * 4 + 1], b = d[to * 4 + 2];
    const low = Math.min(r, g, b);
    return low > 110 && Math.max(r, g, b) - low <= 14 &&
      Math.abs(sum(to) - sum(from)) <= 24;
  });

  // 3) The biggest piece that is left is the bottle; stickers, marks and a second object go.
  const piece = new Int32Array(n);
  let pieces = 0, bottle = 0, bottleSize = 0;
  for (let start = 0; start < n; start++) {
    if (background[start] || piece[start]) continue;
    pieces++;
    let size = 0;
    const join = (p: number) => {
      if (background[p] || piece[p]) return;
      piece[p] = pieces;
      stack[top++] = p;
    };
    join(start);
    while (top) {
      const p = stack[--top];
      const x = p % w;
      size++;
      if (x > 0) join(p - 1);
      if (x < w - 1) join(p + 1);
      if (p >= w) join(p - w);
      if (p < n - w) join(p + w);
    }
    if (size > bottleSize) {
      bottleSize = size;
      bottle = pieces;
    }
  }

  // 4) Take one pixel off the edge (it is mixed with the background) and soften what is left.
  const inside = new Uint8Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      if (
        piece[p] === bottle && piece[p - 1] === bottle &&
        piece[p + 1] === bottle && piece[p - w] === bottle &&
        piece[p + w] === bottle
      ) inside[p] = 1;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      let sum = 0;
      if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
        sum = 4 * inside[p] +
          2 * (inside[p - 1] + inside[p + 1] + inside[p - w] + inside[p + w]) +
          inside[p - w - 1] + inside[p - w + 1] + inside[p + w - 1] +
          inside[p + w + 1];
      }
      d[p * 4 + 3] = sum * 255 / 16;
    }
  }
}

/** The part of the picture that is not transparent, or null when nothing is left. */
function trim(img: Img): Img | null {
  const { data: d, width: w, height: h } = img;
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] <= 12) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  return x1 < 0 ? null : part(img, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
}

// ---------------------------------------------------------------- pixels

/** For each target pixel along one side: the first source pixel and the weights from there on. */
function weights(from: number, to: number) {
  const step = from / to;
  const reach = Math.max(1, step);
  return Array.from({ length: to }, (_, i) => {
    const centre = (i + 0.5) * step - 0.5;
    const first = Math.max(0, Math.ceil(centre - reach));
    const last = Math.min(from - 1, Math.floor(centre + reach));
    const w = new Float32Array(last - first + 1);
    let total = 0;
    for (let k = 0; k < w.length; k++) {
      w[k] = Math.max(0, 1 - Math.abs(first + k - centre) / reach);
      total += w[k];
    }
    for (let k = 0; k < w.length; k++) w[k] /= total;
    return { first, w };
  });
}

/** Resizes smoothly (a triangle filter), mixing colours by their opacity so no fringe appears. */
function resize({ data: s, width, height }: Img, W2: number, H2: number): Img {
  const across = weights(width, W2);
  const down = weights(height, H2);
  const mid = new Float32Array(W2 * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < W2; x++) {
      const { first, w } = across[x];
      let r = 0, g = 0, b = 0, a = 0;
      let p = (y * width + first) * 4;
      for (let k = 0; k < w.length; k++, p += 4) {
        const m = w[k] * s[p + 3];
        r += m * s[p];
        g += m * s[p + 1];
        b += m * s[p + 2];
        a += m;
      }
      const q = (y * W2 + x) * 4;
      mid[q] = r;
      mid[q + 1] = g;
      mid[q + 2] = b;
      mid[q + 3] = a;
    }
  }
  const data = new Uint8ClampedArray(W2 * H2 * 4);
  for (let y = 0; y < H2; y++) {
    const { first, w } = down[y];
    for (let x = 0; x < W2; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      let p = (first * W2 + x) * 4;
      for (let k = 0; k < w.length; k++, p += W2 * 4) {
        r += w[k] * mid[p];
        g += w[k] * mid[p + 1];
        b += w[k] * mid[p + 2];
        a += w[k] * mid[p + 3];
      }
      if (a <= 0) continue;
      const q = (y * W2 + x) * 4;
      data[q] = r / a;
      data[q + 1] = g / a;
      data[q + 2] = b / a;
      data[q + 3] = a;
    }
  }
  return { data, width: W2, height: H2 };
}

/** Three box blurs in a row, which look like a Gaussian blur of this `sigma`. In place. */
function blur(a: Float32Array, w: number, h: number, sigma: number) {
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  const n = 2 * r + 1;
  const t = new Float32Array(a.length);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = 0;
      for (let x = -r; x < w; x++) {
        if (x + r < w) sum += a[row + x + r];
        if (x - r - 1 >= 0) sum -= a[row + x - r - 1];
        if (x >= 0) t[row + x] = sum / n;
      }
    }
    const sums = new Float32Array(w);
    for (let y = -r; y < h; y++) {
      if (y + r < h) {
        for (let x = 0, p = (y + r) * w; x < w; x++, p++) sums[x] += t[p];
      }
      if (y - r - 1 >= 0) {
        for (let x = 0, p = (y - r - 1) * w; x < w; x++, p++) sums[x] -= t[p];
      }
      if (y >= 0) {
        for (let x = 0, p = y * w; x < w; x++, p++) a[p] = sums[x] / n;
      }
    }
  }
}

// ---------------------------------------------------------------- the canvas

/** Reflection, contact shadow, drop shadow and the bottle, in that order from the back. */
function compose(b: Img): Img {
  const left = (W - b.width) >> 1;
  const top = FLOOR_Y - b.height;
  // Colours multiplied by alpha, alpha 0–1.
  const c = new Float32Array(W * H * 4);
  const over = (p: number, r: number, g: number, bl: number, a: number) => {
    const q = p * 4, k = 1 - a;
    c[q] = r * a + c[q] * k;
    c[q + 1] = g * a + c[q + 1] * k;
    c[q + 2] = bl * a + c[q + 2] * k;
    c[q + 3] = a + c[q + 3] * k;
  };

  // The bottle upside down below the floor line, fading out over a quarter of its height, a little soft.
  const rh = H - FLOOR_Y;
  const layer = [0, 1, 2, 3].map(() => new Float32Array(W * rh));
  for (let y = 0; y < Math.min(rh, b.height); y++) {
    const fade = Math.max(0, 1 - 4 * y / b.height);
    for (let x = 0; x < b.width; x++) {
      const s = ((b.height - 1 - y) * b.width + x) * 4;
      const a = b.data[s + 3] / 255 * fade;
      const p = y * W + left + x;
      for (let k = 0; k < 3; k++) layer[k][p] = b.data[s + k] * a;
      layer[3][p] = a;
    }
  }
  for (const l of layer) blur(l, W, rh, 1.5);
  for (let p = 0; p < W * rh; p++) {
    for (let k = 0; k < 4; k++) c[(FLOOR_Y * W + p) * 4 + k] = layer[k][p];
  }

  // Shadows are soft, so a quarter of the size is enough; they are smoothed again when laid on.
  const sw = W / 4, sh = H / 4;
  const shade = new Float32Array(sw * sh);
  const lay = (sigma: number) => {
    blur(shade, sw, sh, sigma / 4);
    for (let y = 0; y < H; y++) {
      const v = Math.min(sh - 1.001, Math.max(0, (y - 1.5) / 4));
      const row = Math.floor(v) * sw, fy = v - Math.floor(v);
      for (let x = 0; x < W; x++) {
        const u = Math.min(sw - 1.001, Math.max(0, (x - 1.5) / 4));
        const i = row + Math.floor(u), fx = u - Math.floor(u);
        const a = (shade[i] * (1 - fx) + shade[i + 1] * fx) * (1 - fy) +
          (shade[i + sw] * (1 - fx) + shade[i + sw + 1] * fx) * fy;
        if (a > 0.002) over(y * W + x, 0, 0, 0, a);
      }
    }
  };

  // Where the bottle meets the floor: a flat ellipse, a little wider than the bottle.
  const cx = left + b.width / 2, cy = FLOOR_Y + 2, rx = b.width * 0.55, ry = 12;
  for (let y = cy - ry; y <= cy + ry; y++) {
    for (let x = 0; x < W; x++) {
      if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) {
        shade[(y >> 2) * sw + (x >> 2)] += 110 / 255 / 16;
      }
    }
  }
  lay(10);

  // The bottle's own shape, a little to the right and down.
  shade.fill(0);
  for (let y = 2; y < b.height; y += 4) {
    const row = ((top + y + 10) >> 2) * sw;
    if (row >= shade.length) break;
    for (let x = 2; x < b.width && left + x + 14 < W; x += 4) {
      shade[row + ((left + x + 14) >> 2)] = b.data[(y * b.width + x) * 4 + 3] /
        255 * 0.18;
    }
  }
  lay(18);

  for (let y = 0; y < b.height; y++) {
    for (let x = 0; x < b.width; x++) {
      const s = (y * b.width + x) * 4;
      if (!b.data[s + 3]) continue;
      over(
        (top + y) * W + left + x,
        b.data[s],
        b.data[s + 1],
        b.data[s + 2],
        b.data[s + 3] / 255,
      );
    }
  }

  const data = new Uint8ClampedArray(W * H * 4);
  for (let q = 0; q < data.length; q += 4) {
    const a = c[q + 3];
    if (a <= 0) continue;
    data[q] = c[q] / a;
    data[q + 1] = c[q + 1] / a;
    data[q + 2] = c[q + 2] / a;
    data[q + 3] = a * 255;
  }
  return { data, width: W, height: H };
}

function onPanel(img: Img): Img {
  const d = img.data;
  for (let q = 0; q < d.length; q += 4) {
    const a = d[q + 3] / 255;
    for (let k = 0; k < 3; k++) d[q + k] = d[q + k] * a + PANEL * (1 - a);
    d[q + 3] = 255;
  }
  return img;
}
