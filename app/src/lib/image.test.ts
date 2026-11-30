import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHAT_PHOTO_MAX_BYTES, chatPhoto, crop, cropRect, downscale, frameBox, targetSize, toBase64 } from './image';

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

describe('chatPhoto', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A fake OffscreenCanvas whose blob size comes from `sizeFor(width, quality)`; `drawn` records the 2D calls. */
  function stub(width: number, height: number, sizeFor: (w: number, q: number) => number) {
    const calls: { w: number; h: number; q: number }[] = [];
    const drawn: string[] = [];
    const close = vi.fn();
    class FakeCanvas {
      constructor(public width: number, public height: number) {}
      getContext() {
        const ctx = {
          fillStyle: '#000000',
          fillRect: (x: number, y: number, w: number, h: number) => drawn.push(`fillRect ${ctx.fillStyle} ${x} ${y} ${w} ${h}`),
          drawImage: () => drawn.push('drawImage'),
        };
        return ctx;
      }
      async convertToBlob(o: { type: string; quality: number }) {
        calls.push({ w: this.width, h: this.height, q: o.quality });
        return new Blob([new Uint8Array(sizeFor(this.width, o.quality))], { type: o.type });
      }
    }
    vi.stubGlobal('OffscreenCanvas', FakeCanvas);
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width, height, close }));
    return { calls, close, drawn };
  }

  it('limits the photo to 480,000 bytes', () => expect(CHAT_PHOTO_MAX_BYTES).toBe(480_000));

  it('draws a 4000x3000 photo at 1280x960, quality 0.8, and returns it when it fits', async () => {
    const { calls, close } = stub(4000, 3000, () => CHAT_PHOTO_MAX_BYTES);
    const out = await chatPhoto(new Blob(['x']));
    expect(calls).toEqual([{ w: 1280, h: 960, q: 0.8 }]);
    expect(out.size).toBe(480_000);
    expect(out.type).toBe('image/jpeg');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('encodes again at 1024 px / 0.65, then 768 px / 0.5, and returns the first that fits', async () => {
    const first = stub(4000, 3000, (_w, q) => (q === 0.8 ? 480_001 : q === 0.65 ? 480_001 : 1000));
    const out = await chatPhoto(new Blob(['x']));
    expect(first.calls).toEqual([{ w: 1280, h: 960, q: 0.8 }, { w: 1024, h: 768, q: 0.65 }, { w: 768, h: 576, q: 0.5 }]);
    expect(out.size).toBe(1000);
    const second = stub(4000, 3000, (_w, q) => (q === 0.8 ? 480_001 : 1000));
    await chatPhoto(new Blob(['x']));
    expect(second.calls).toEqual([{ w: 1280, h: 960, q: 0.8 }, { w: 1024, h: 768, q: 0.65 }]);
  });

  it('rejects when all three are too large, and closes the bitmap', async () => {
    const { calls, close } = stub(4000, 3000, () => 480_001);
    await expect(chatPhoto(new Blob(['x']))).rejects.toThrow();
    expect(calls).toHaveLength(3);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('fills the canvas white before drawing, so a transparent PNG does not turn black', async () => {
    const { drawn } = stub(4000, 3000, (_w, q) => (q === 0.8 ? 480_001 : 1000));
    await chatPhoto(new Blob(['x'], { type: 'image/png' }));
    expect(drawn).toEqual([
      'fillRect #ffffff 0 0 1280 960', 'drawImage',
      'fillRect #ffffff 0 0 1024 768', 'drawImage',
    ]);
  });

  it('does not enlarge a small source, and still re-encodes it', async () => {
    const { calls } = stub(800, 600, () => 100);
    await chatPhoto(new Blob(['x']));
    expect(calls).toEqual([{ w: 800, h: 600, q: 0.8 }]);
  });

  it('rejects a file that cannot be read as an image', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('bad')));
    await expect(chatPhoto(new Blob(['x']))).rejects.toThrow();
  });

  it('closes the bitmap when encoding fails', async () => {
    const { close } = stub(800, 600, () => 100);
    vi.stubGlobal('OffscreenCanvas', class { getContext() { return { drawImage() {} }; } async convertToBlob() { throw new Error('encode'); } });
    await expect(chatPhoto(new Blob(['x']))).rejects.toThrow();
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('toBase64', () => {
  it('gives the bytes as base64 without a data: prefix', async () => {
    expect(await toBase64(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])]))).toBe('/9j/4A==');
  });
  it('handles a blob larger than one chunk', async () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i % 251);
    const expected = Buffer.from(bytes).toString('base64');
    expect(await toBase64(new Blob([bytes]))).toBe(expected);
  });
});

describe('cropRect', () => {
  it('adds a margin of the image size on every side, in whole pixels', () => {
    expect(cropRect({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, 1000, 2000)).toEqual({ x: 190, y: 380, w: 620, h: 1240 });
  });
  it('clamps to the image when the box touches an edge', () => {
    expect(cropRect({ x: 0, y: 0, w: 0.5, h: 0.5 }, 1000, 1000)).toEqual({ x: 0, y: 0, w: 560, h: 560 });
    expect(cropRect({ x: 0.6, y: 0.7, w: 0.4, h: 0.3 }, 1000, 1000)).toEqual({ x: 540, y: 640, w: 460, h: 360 });
  });
  it('honours a custom margin and never returns an empty rectangle', () => {
    expect(cropRect({ x: 0.2, y: 0.2, w: 0.2, h: 0.2 }, 100, 100, 0)).toEqual({ x: 20, y: 20, w: 20, h: 20 });
    const r = cropRect({ x: 0.999, y: 0.999, w: 0.001, h: 0.001 }, 10, 10, 0);
    expect(r.w).toBeGreaterThanOrEqual(1);
    expect(r.h).toBeGreaterThanOrEqual(1);
    expect(r.x + r.w).toBeLessThanOrEqual(10);
    expect(r.y + r.h).toBeLessThanOrEqual(10);
  });
});

describe('frameBox', () => {
  const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.0015);
  it('maps the frame guide from a cover-fitted portrait viewfinder to fractions of the video frame', () => {
    // cover scale 390/1080 = 0.3611; the video is 693.3 px tall on screen, 46.7 px hidden above the view
    const b = frameBox({ w: 390, h: 600 }, { w: 1080, h: 1920 }, { x: 74, y: 90, w: 242, h: 420 });
    near(b.x, 0.190); near(b.y, 0.197); near(b.w, 0.621); near(b.h, 0.606);
  });
  it('handles a landscape video in a portrait view (sides hidden)', () => {
    const b = frameBox({ w: 390, h: 600 }, { w: 1920, h: 1080 }, { x: 74, y: 90, w: 242, h: 420 });
    // cover scale 600/1080; the video is 1066.7 px wide on screen, 338.3 px hidden on each side
    near(b.x, (74 + 338.33) / 1066.67); near(b.y, 90 / 600); near(b.w, 242 / 1066.67); near(b.h, 420 / 600);
    for (const v of [b.x, b.y, b.w, b.h, b.x + b.w, b.y + b.h]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  });
  it('clamps a frame that reaches outside the view', () => {
    const b = frameBox({ w: 100, h: 100 }, { w: 100, h: 100 }, { x: -10, y: 50, w: 200, h: 80 });
    expect(b).toEqual({ x: 0, y: 0.5, w: 1, h: 0.5 });
  });
});

describe('crop', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('draws only the box (plus margin) and returns a JPEG', async () => {
    const out = new Blob(['c'], { type: 'image/jpeg' });
    const ctx = { drawImage: vi.fn() };
    const canvas = { width: 0, height: 0, getContext: () => ctx, toBlob: vi.fn((cb: (b: Blob | null) => void) => cb(out)) };
    vi.spyOn(document, 'createElement').mockReturnValue(canvas as unknown as HTMLElement);
    vi.stubGlobal('OffscreenCanvas', undefined);
    const bitmap = { width: 1000, height: 2000, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
    const r = await crop(new Blob(['x'], { type: 'image/jpeg' }), { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
    expect(r).toBe(out);
    expect(canvas.width).toBe(620);
    expect(canvas.height).toBe(1240);
    expect(ctx.drawImage).toHaveBeenCalledWith(bitmap, 190, 380, 620, 1240, 0, 0, 620, 1240);
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.85);
    expect(bitmap.close).toHaveBeenCalled();
  });
});
