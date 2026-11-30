import { describe, expect, it, vi } from 'vitest';
import { createPhotoChanger } from './photoChange';

const PHOTO = new Blob(['p'], { type: 'image/jpeg' });
const CROPPED = new Blob(['c'], { type: 'image/jpeg' });
const SMALL = new Blob(['s'], { type: 'image/jpeg' });
const FRAME = { x: 0.19, y: 0.2, w: 0.62, h: 0.6 };
const FAILED = 'Kuvaa ei voitu tallentaa. Yritä uudelleen.';

function setup(over: Record<string, unknown> = {}) {
  const api = {
    uploadLabel: vi.fn().mockResolvedValue(undefined),
    clearPhoto: vi.fn().mockResolvedValue({ path: 'w1-1.jpg', kind: 'web' }),
    restorePhoto: vi.fn().mockResolvedValue(undefined),
    ...over,
  };
  const toast = { show: vi.fn() };
  const crop = vi.fn(async () => CROPPED);
  const downscale = vi.fn(async () => SMALL);
  const onChanged = vi.fn();
  const changer = createPhotoChanger('w1', { api, toast, crop, downscale, onChanged });
  return { api, toast, crop, downscale, onChanged, changer };
}

describe('photo changer', () => {
  it('stores a viewfinder shot cropped to the frame guide', async () => {
    const { api, toast, crop, downscale, onChanged, changer } = setup();
    await changer.take(PHOTO, FRAME);
    expect(crop).toHaveBeenCalledWith(PHOTO, FRAME);
    expect(downscale).not.toHaveBeenCalled();
    expect(api.uploadLabel).toHaveBeenCalledWith('w1', CROPPED);
    expect(toast.show).toHaveBeenCalledWith('Kuva vaihdettu');
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('stores a picked photo as it is, only made smaller', async () => {
    const a = setup();
    await a.changer.pick(PHOTO);
    expect(a.downscale).toHaveBeenCalledWith(PHOTO);
    expect(a.crop).not.toHaveBeenCalled();
    expect(a.api.uploadLabel).toHaveBeenCalledWith('w1', SMALL);
    const b = setup();
    await b.changer.take(PHOTO, null); // the phone's own camera, no frame guide
    expect(b.api.uploadLabel).toHaveBeenCalledWith('w1', SMALL);
  });

  it('says so and keeps the photo when storing fails', async () => {
    for (const over of [{ uploadLabel: vi.fn().mockRejectedValue(new Error('x')) }, {}]) {
      const { toast, onChanged, changer, crop } = setup(over);
      if (!('uploadLabel' in over)) crop.mockRejectedValue(new Error('decode'));
      await changer.take(PHOTO, FRAME);
      expect(toast.show).toHaveBeenCalledTimes(1);
      expect(toast.show).toHaveBeenCalledWith(FAILED);
      expect(onChanged).not.toHaveBeenCalled();
    }
  });

  it('sends one request for a double tap', async () => {
    let release!: () => void;
    const { api, changer } = setup({ uploadLabel: vi.fn(() => new Promise<void>((r) => { release = r; })) });
    const first = changer.pick(PHOTO);
    const second = changer.pick(PHOTO);
    expect(changer.isBusy()).toBe(true);
    await second;
    await vi.waitFor(() => expect(api.uploadLabel).toHaveBeenCalledTimes(1));
    release();
    await first;
    expect(api.uploadLabel).toHaveBeenCalledTimes(1);
    expect(changer.isBusy()).toBe(false);
  });

  it('removes the photo and offers Kumoa, which puts the same photo back', async () => {
    const { api, toast, onChanged, changer } = setup();
    await changer.remove();
    expect(api.clearPhoto).toHaveBeenCalledWith('w1');
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(toast.show).toHaveBeenCalledWith('Kuva poistettu', { undo: expect.any(Function) });
    toast.show.mock.calls[0][1].undo();
    await vi.waitFor(() => expect(api.restorePhoto).toHaveBeenCalledWith('w1', 'w1-1.jpg', 'web'));
    await vi.waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
  });

  it('offers no Kumoa when there was nothing to put back', async () => {
    const { toast, changer } = setup({ clearPhoto: vi.fn().mockResolvedValue({ path: null, kind: null }) });
    await changer.remove();
    expect(toast.show).toHaveBeenCalledWith('Kuva poistettu');
  });

  it('says so when removing or restoring fails', async () => {
    const a = setup({ clearPhoto: vi.fn().mockRejectedValue(new Error('x')) });
    await a.changer.remove();
    expect(a.toast.show).toHaveBeenCalledWith(FAILED);
    expect(a.onChanged).not.toHaveBeenCalled();
    const b = setup({ restorePhoto: vi.fn().mockRejectedValue(new Error('x')) });
    await b.changer.remove();
    b.toast.show.mock.calls[0][1].undo();
    await vi.waitFor(() => expect(b.toast.show).toHaveBeenCalledWith(FAILED));
  });
});
