// Replacing and removing a wine's photo from its page. No reader call: it is free and works
// without the API key. A viewfinder shot is cut to the frame guide; a picked photo is the
// member's own choice and is stored as it is (only made smaller).
import { crop as realCrop, downscale as realDownscale } from './image';
import type { Box, PhotoKind } from './types';

const FAILED = 'Kuvaa ei voitu tallentaa. Yritä uudelleen.';

export interface PhotoChangeDeps {
  api: {
    uploadLabel(wineId: string, blob: Blob): Promise<unknown>;
    clearPhoto(wineId: string): Promise<{ path: string | null; kind: PhotoKind | null }>;
    restorePhoto(wineId: string, path: string, kind: PhotoKind | null): Promise<void>;
  };
  toast: { show(text: string, opts?: { undo?: () => void }): void };
  /** The photo changed: reload the wine and the list. */
  onChanged: () => void;
  crop?: (photo: Blob, box: Box) => Promise<Blob>;
  downscale?: (file: Blob) => Promise<Blob>;
}

export function createPhotoChanger(wineId: string, deps: PhotoChangeDeps) {
  const { api, toast, onChanged } = deps;
  const crop = deps.crop ?? realCrop;
  const downscale = deps.downscale ?? realDownscale;
  let busy = false;

  /** One change at a time: a second tap while one is running does nothing. */
  async function once(work: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      await work();
    } catch {
      toast.show(FAILED);
    } finally {
      busy = false;
    }
  }

  const store = (make: () => Promise<Blob>) => once(async () => {
    await api.uploadLabel(wineId, await make());
    toast.show('Kuva vaihdettu');
    onChanged();
  });

  async function restore(path: string, kind: PhotoKind | null): Promise<void> {
    try {
      await api.restorePhoto(wineId, path, kind);
      onChanged();
    } catch {
      toast.show(FAILED);
    }
  }

  return {
    isBusy: () => busy,
    /** A photo from the camera screen: `frame` is where the guide sat, or null for the phone's own camera. */
    take: (photo: Blob, frame: Box | null) => store(() => (frame ? crop(photo, frame) : downscale(photo))),
    /** A photo picked from the library. */
    pick: (file: Blob) => store(() => downscale(file)),
    remove: () => once(async () => {
      const old = await api.clearPhoto(wineId);
      onChanged();
      const path = old.path;
      if (path) toast.show('Kuva poistettu', { undo: () => void restore(path, old.kind) });
      else toast.show('Kuva poistettu');
    }),
  };
}
