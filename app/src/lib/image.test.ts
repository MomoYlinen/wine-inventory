import { afterEach, describe, expect, it, vi } from 'vitest';
import { downscale, targetSize } from './image';

describe('targetSize', () => {
  it('shrinks landscape and portrait photos to 1568 on the long edge', () => {
    expect(targetSize(4032, 3024)).toEqual({ w: 1568, h: 1176 });
    expect(targetSize(3024, 4032)).toEqual({ w: 1176, h: 1568 });
  });
  it('never upscales', () => {
    expect(targetSize(800, 600)).toEqual({ w: 800, h: 600 });
    expect(targetSize(1568, 1568)).toEqual({ w: 1568, h: 1568 });
  });
  it('rounds and honours a custom max', () => {
    expect(targetSize(1000, 333, 500)).toEqual({ w: 500, h: 167 });
  });
});

describe('downscale', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubCanvas(blob: Blob) {
    const ctx = { drawImage: vi.fn() };
    const canvas = { width: 0, height: 0, getContext: () => ctx, toBlob: vi.fn((cb: (b: Blob | null) => void) => cb(blob)) };
    vi.spyOn(document, 'createElement').mockReturnValue(canvas as unknown as HTMLElement);
    vi.stubGlobal('OffscreenCanvas', undefined);
    return { ctx, canvas };
  }

  it('re-encodes even a small JPEG, so EXIF data (location) never leaves the phone', async () => {
    const out = new Blob(['y'], { type: 'image/jpeg' });
    const { canvas } = stubCanvas(out);
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 800, height: 600, close }));
    const file = new Blob(['x'], { type: 'image/jpeg' });
    const r = await downscale(file);
    expect(r).not.toBe(file);
    expect(r).toBe(out);
    expect(canvas.width).toBe(800);
    expect(canvas.height).toBe(600);
    expect(close).toHaveBeenCalled();
  });

  it('re-encodes a large photo as JPEG at 0.85 with EXIF orientation', async () => {
    const out = new Blob(['y'], { type: 'image/jpeg' });
    const { ctx, canvas } = stubCanvas(out);
    const create = vi.fn().mockResolvedValue({ width: 4032, height: 3024, close: vi.fn() });
    vi.stubGlobal('createImageBitmap', create);
    const file = new Blob(['x'], { type: 'image/jpeg' });
    expect(await downscale(file)).toBe(out);
    expect(create).toHaveBeenCalledWith(file, { imageOrientation: 'from-image' });
    expect(canvas.width).toBe(1568);
    expect(canvas.height).toBe(1176);
    expect(ctx.drawImage).toHaveBeenCalled();
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.85);
  });

  it('re-encodes a small non-JPEG (HEIC, PNG) as JPEG', async () => {
    const out = new Blob(['y'], { type: 'image/jpeg' });
    stubCanvas(out);
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 800, height: 600, close: vi.fn() }));
    expect(await downscale(new Blob(['x'], { type: 'image/png' }))).toBe(out);
  });

  it('rejects when the image cannot be decoded', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('bad')));
    await expect(downscale(new Blob(['x']))).rejects.toThrow();
  });
});
