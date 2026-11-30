export const MAX_EDGE = 1568;

/** Size that fits `max` on the long edge, same ratio, never larger than the source. */
export function targetSize(w: number, h: number, max = MAX_EDGE): { w: number; h: number } {
  const long = Math.max(w, h);
  if (long <= max) return { w, h };
  const k = max / long;
  return { w: Math.round(w * k), h: Math.round(h * k) };
}

/** JPEG at most 1568 px on the long edge. A small JPEG is returned as it is. */
export async function downscale(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const { w, h } = targetSize(bitmap.width, bitmap.height);
    if (file.type === 'image/jpeg' && w === bitmap.width && h === bitmap.height) return file;
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(w, h);
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h);
      return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', 0.85));
  } finally {
    bitmap.close();
  }
}
