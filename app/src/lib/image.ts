import type { Box } from './types';

export const MAX_EDGE = 1568;

/** Size that fits `max` on the long edge, same ratio, never larger than the source. */
export function targetSize(w: number, h: number, max = MAX_EDGE): { w: number; h: number } {
  const long = Math.max(w, h);
  if (long <= max) return { w, h };
  const k = max / long;
  return { w: Math.round(w * k), h: Math.round(h * k) };
}

type Rect = { x: number; y: number; w: number; h: number };

/**
 * Draws `src` (a region of the bitmap) onto a canvas of the given size and encodes it as JPEG (quality 0.85 unless
 * given). With a `background` the canvas is filled with it first, so transparent parts take that colour, not black.
 */
async function encode(bitmap: ImageBitmap, src: Rect, w: number, h: number, quality = 0.85, background?: string): Promise<Blob> {
  const draw = (ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D) => {
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(bitmap, src.x, src.y, src.w, src.h, 0, 0, w, h);
  };
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(w, h);
    draw(canvas.getContext('2d')!);
    return await canvas.convertToBlob({ type: 'image/jpeg', quality });
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', quality));
}

/**
 * JPEG at most 1568 px on the long edge. Always re-encoded, even a small JPEG,
 * so EXIF data (including location) never leaves the phone.
 */
export async function downscale(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const { w, h } = targetSize(bitmap.width, bitmap.height);
    return await encode(bitmap, { x: 0, y: 0, w: bitmap.width, h: bitmap.height }, w, h);
  } finally {
    bitmap.close();
  }
}

/** The most JPEG bytes the app sends with a chat message (the server accepts 500,000). */
export const CHAT_PHOTO_MAX_BYTES = 480_000;

/** Long edge and JPEG quality, tried in order until the photo fits. */
const CHAT_PHOTO_STEPS: [number, number][] = [[1280, 0.8], [1024, 0.65], [768, 0.5]];

/**
 * A JPEG of at most CHAT_PHOTO_MAX_BYTES for a chat message. Always re-encoded (EXIF data,
 * including location, never leaves the phone); rejects when the file is not a readable image
 * or does not fit even at the smallest step.
 */
export async function chatPhoto(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const whole = { x: 0, y: 0, w: bitmap.width, h: bitmap.height };
    for (const [max, quality] of CHAT_PHOTO_STEPS) {
      const { w, h } = targetSize(bitmap.width, bitmap.height, max);
      const out = await encode(bitmap, whole, w, h, quality, '#ffffff'); // a transparent PNG on white, not black
      if (out.size <= CHAT_PHOTO_MAX_BYTES) return out;
    }
    throw new Error('photo_too_large');
  } finally {
    bitmap.close();
  }
}

/** The blob's bytes as base64, without a `data:` prefix. */
export async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/**
 * The pixel rectangle for a box given as fractions of the image. `margin` is a fraction of the
 * image's width (left and right) and height (top and bottom), added on every side; the result
 * is clamped to the image and is never empty.
 */
export function cropRect(box: Box, imgW: number, imgH: number, margin = 0.06): Rect {
  const left = Math.min(Math.round(clamp01(box.x - margin) * imgW), imgW - 1);
  const top = Math.min(Math.round(clamp01(box.y - margin) * imgH), imgH - 1);
  const right = Math.round(clamp01(box.x + box.w + margin) * imgW);
  const bottom = Math.round(clamp01(box.y + box.h + margin) * imgH);
  return { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) };
}

/**
 * Where the camera's frame guide sits in the video frame, as fractions of the frame.
 * `view` is the viewfinder's size on screen, `video` the camera frame's pixel size and `frame`
 * the guide's rectangle inside the viewfinder; the viewfinder shows the video with object-fit: cover.
 */
export function frameBox(view: { w: number; h: number }, video: { w: number; h: number }, frame: Rect): Box {
  const scale = Math.max(view.w / video.w, view.h / video.h);
  const shownW = video.w * scale;
  const shownH = video.h * scale;
  const hiddenX = (shownW - view.w) / 2;
  const hiddenY = (shownH - view.h) / 2;
  const x0 = clamp01((frame.x + hiddenX) / shownW);
  const y0 = clamp01((frame.y + hiddenY) / shownH);
  const x1 = clamp01((frame.x + frame.w + hiddenX) / shownW);
  const y1 = clamp01((frame.y + frame.h + hiddenY) / shownH);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The part of the photo inside `box` (plus the default margin), as a JPEG. */
export async function crop(photo: Blob, box: Box): Promise<Blob> {
  const bitmap = await createImageBitmap(photo, { imageOrientation: 'from-image' });
  try {
    const r = cropRect(box, bitmap.width, bitmap.height);
    return await encode(bitmap, r, r.w, r.h);
  } finally {
    bitmap.close();
  }
}
