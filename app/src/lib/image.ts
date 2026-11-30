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

/** Draws `src` (a region of the bitmap) onto a canvas of the given size and encodes it as JPEG 0.85. */
async function encode(bitmap: ImageBitmap, src: Rect, w: number, h: number): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d')!.drawImage(bitmap, src.x, src.y, src.w, src.h, 0, 0, w, h);
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(bitmap, src.x, src.y, src.w, src.h, 0, 0, w, h);
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', 0.85));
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
