import { get } from 'svelte/store';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from './errors';
import { createAddFlow } from './addFlow';
import type { Candidate, RefPriceFields, WineDraft } from './types';

const draft: WineDraft = { producer: 'Château Laroque', name: 'Grand Cru', vintage: 2019, color: 'red', region: 'Bordeaux', grapes: [{ grape: 'Merlot' }], style: 'Täyteläinen' };
const price: RefPriceFields = { ref_price: 24.9, ref_price_currency: 'EUR', ref_price_source: 'alko', ref_price_url: 'https://alko.fi/x', ref_price_checked_at: '2026-11-01' };
const cand: Candidate = { wine_id: 'w1', producer: 'Château Laroque', name: 'Grand Cru', vintage: 2019, color: 'red', in_stock: 2 };
const photo = new Blob(['p'], { type: 'image/jpeg' });
const CROPPED = new Blob(['c'], { type: 'image/jpeg' });
const FRAME = { x: 0.19, y: 0.2, w: 0.62, h: 0.6 };
const LABEL = { x: 0.3, y: 0.4, w: 0.4, h: 0.3 };
const PAGE = 'https://producer.example/wine';
const LABEL_PATH = 'new1-1.jpg';
const read = (o: Record<string, unknown> = {}) => ({ status: 'read', wine: draft, price: null, candidates: [], photo_page_url: null, label_box: null, ...o });
const REF_KEYS = ['ref_price', 'ref_price_currency', 'ref_price_source', 'ref_price_url', 'ref_price_checked_at'];

function setup(over: Record<string, unknown> = {}) {
  const api = {
    readLabel: vi.fn().mockResolvedValue({ status: 'read', wine: draft, price: null, candidates: [] }),
    addBottles: vi.fn().mockResolvedValue({ status: 'created', wineId: 'new1', inStock: 1 }),
    uploadLabel: vi.fn().mockResolvedValue(LABEL_PATH),
    studioPhoto: vi.fn().mockResolvedValue(false),
    undoLast: vi.fn().mockResolvedValue({ wineId: 'new1', inStock: 0 }),
    getWine: vi.fn().mockResolvedValue({ photoPath: null }),
    saveScan: vi.fn().mockResolvedValue({ wineId: 'sw1', id: 'sid1', createdWine: true, createdWish: true }),
    removeWish: vi.fn().mockResolvedValue(undefined),
    undoTasting: vi.fn().mockResolvedValue(undefined),
    drinkBottle: vi.fn().mockResolvedValue({ eventId: 'e1', inStock: 1 }),
    ...over,
  };
  const toast = { show: vi.fn() };
  const onSaved = vi.fn();
  const onUndone = vi.fn();
  const onUncertain = vi.fn();
  const onPhoto = vi.fn();
  const crop = vi.fn(async (_p: Blob, _b: unknown) => CROPPED);
  const flow = createAddFlow({ api, toast, downscale: async (b: Blob) => b, crop }, { onSaved, onUndone, onUncertain, onPhoto });
  return { api, toast, flow, crop, onSaved, onUndone, onUncertain, onPhoto, s: () => get(flow) };
}

describe('addFlow reading', () => {
  it('goes to the result with the draft when nothing matches', async () => {
    const { flow, s } = setup();
    const p = flow.capture(photo);
    expect(s().step).toBe('reading');
    await p;
    expect(s().step).toBe('result');
    expect(s().match).toBeNull();
    expect(s().draft).toMatchObject({ producer: 'Château Laroque', color: 'red', vintage: 2019 });
    expect(s().photo).toBe(photo);
  });

  it('goes to the result, then to duplicate on Lisää kellariin, when a candidate comes back', async () => {
    const { flow, s } = setup({ readLabel: vi.fn().mockResolvedValue({ status: 'read', wine: draft, price: null, candidates: [cand] }) });
    await flow.capture(photo);
    expect(s().step).toBe('result');
    await flow.toCellar();
    expect(s().step).toBe('duplicate');
    expect(s().candidates).toEqual([cand]);
  });

  it('goes to failed when the label is unreadable', async () => {
    const { flow, s } = setup({ readLabel: vi.fn().mockResolvedValue({ status: 'unreadable' }) });
    await flow.capture(photo);
    expect(s().step).toBe('failed');
    expect(s().error).toBeNull();
  });

  it('shows the Finnish message of a server error', async () => {
    const msg = 'Päivän lukuraja on täynnä. Täytä tiedot itse tai kokeile huomenna.';
    const { flow, s } = setup({ readLabel: vi.fn().mockRejectedValue(new AppError('read_limit')) });
    await flow.capture(photo);
    expect(s().step).toBe('failed');
    expect(s().error).toBe(msg);
  });

  it('fails with a Finnish text when the photo cannot be decoded', async () => {
    const { api } = setup();
    const f = createAddFlow({ api, toast: { show: vi.fn() }, downscale: async () => { throw new Error('x'); } });
    await f.capture(photo);
    expect(get(f).step).toBe('failed');
    expect(get(f).error).toBe('Kuvaa ei voitu avata. Kokeile uudelleen.');
    expect(api.readLabel).not.toHaveBeenCalled();
  });

  it('ignores a late answer after cancel', async () => {
    let resolve!: (v: unknown) => void;
    const { flow, s } = setup({ readLabel: vi.fn().mockReturnValue(new Promise((r) => (resolve = r))) });
    const p = flow.capture(photo);
    flow.cancel();
    resolve({ status: 'read', wine: draft, price: null, candidates: [] });
    await p;
    expect(s().step).toBe('capture');
    expect(s().photo).toBeNull();
  });

  it('retake goes back to capture', async () => {
    const { flow, s } = setup();
    await flow.capture(photo);
    flow.retake();
    expect(s().step).toBe('capture');
    expect(s().photo).toBeNull();
  });
});

describe('addFlow manual entry', () => {
  it('fillManually opens an empty confirm form and keeps the photo', async () => {
    const { flow, s } = setup({ readLabel: vi.fn().mockResolvedValue({ status: 'unreadable' }) });
    await flow.capture(photo);
    flow.fillManually();
    expect(s().step).toBe('confirm');
    expect(s().manual).toBe(true);
    expect(s().draft.producer).toBe('');
    expect(s().photo).toBe(photo);
  });

  it('does nothing on save without a producer', async () => {
    const { api, flow, s } = setup();
    flow.fillManually();
    flow.setType('red');
    await flow.save();
    expect(api.addBottles).not.toHaveBeenCalled();
    expect(s().step).toBe('confirm');
  });

  it('does nothing on save without a type', async () => {
    const { api, flow } = setup();
    flow.fillManually();
    flow.setField('producer', 'Tuottaja');
    await flow.save();
    expect(api.addBottles).not.toHaveBeenCalled();
  });

  it('after manual entry, uploads a viewfinder photo cropped to the frame guide', async () => {
    const { api, flow, crop } = setup({ readLabel: vi.fn().mockResolvedValue({ status: 'unreadable' }) });
    await flow.capture(photo, FRAME);
    flow.fillManually();
    flow.setField('producer', 'Tuottaja');
    flow.setType('spark');
    await flow.save();
    await flow.settled();
    expect(api.addBottles.mock.calls[0][0].wine).toMatchObject({ producer: 'Tuottaja', color: 'sparkling' });
    expect(crop).toHaveBeenCalledWith(photo, FRAME);
    expect(api.uploadLabel).toHaveBeenCalledWith('new1', CROPPED, { onlyIfEmpty: true });
  });

  it('after manual entry with a picked photo (no frame), uploads no photo but asks for a studio photo', async () => {
    const { api, flow } = setup({ readLabel: vi.fn().mockResolvedValue({ status: 'unreadable' }) });
    await flow.capture(photo);
    flow.fillManually();
    flow.setField('producer', 'Tuottaja');
    flow.setType('spark');
    await flow.save();
    await flow.settled();
    expect(api.uploadLabel).not.toHaveBeenCalled();
    expect(api.studioPhoto).toHaveBeenCalledWith('new1', null, null);
  });
});

describe('addFlow editing', () => {
  it('clamps the quantity to 1-48', () => {
    const { flow, s } = setup();
    flow.setQuantity(0);
    expect(s().quantity).toBe(1);
    flow.setQuantity(99);
    expect(s().quantity).toBe(48);
    flow.setQuantity(5);
    expect(s().quantity).toBe(5);
  });

  it('stores the database colour for a type', () => {
    const { flow, s } = setup();
    flow.setType('rose');
    expect(s().draft.color).toBe('rosé');
  });

  it('blocks a vintage that is not a whole year between 1900 and next year', async () => {
    const { api, flow, s } = setup();
    await flow.capture(photo);
    const year = new Date().getFullYear();
    for (const bad of ['abc', '19', '1899', String(year + 2), '2019.5']) {
      flow.setVintage(bad);
      expect(s().vintageError).toBe(true);
      await flow.save();
    }
    expect(api.addBottles).not.toHaveBeenCalled();
    flow.setVintage('');
    expect(s().vintageError).toBe(false);
    expect(s().draft.vintage).toBeUndefined();
    flow.setVintage(' 2020 ');
    expect(s().draft.vintage).toBe(2020);
    expect(s().vintageError).toBe(false);
    for (const ok of ['1900', String(year + 1)]) {
      flow.setVintage(ok);
      expect(s().vintageError).toBe(false);
      expect(s().draft.vintage).toBe(Number(ok));
    }
  });

  it('empties a vintage from the reader that breaks the rule, with no error shown', async () => {
    const year = new Date().getFullYear();
    for (const vintage of [2019.5, 1850, year + 2]) {
      const { flow, s } = setup({ readLabel: vi.fn().mockResolvedValue({ status: 'read', wine: { ...draft, vintage }, price: null, candidates: [] }) });
      await flow.capture(photo);
      expect(s().step).toBe('result');
      expect(s().draft).not.toHaveProperty('vintage');
      expect(s().vintageText).toBe('');
      expect(s().vintageError).toBe(false);
    }
  });

  it('drops the read price when producer, name or vintage changes, not for other fields', async () => {
    const read = () => setup({ readLabel: vi.fn().mockResolvedValue({ status: 'read', wine: draft, price, candidates: [] }) });
    for (const change of [
      (f: ReturnType<typeof setup>['flow']) => f.setField('producer', 'Château Autre'),
      (f: ReturnType<typeof setup>['flow']) => f.setField('name', 'Autre'),
      (f: ReturnType<typeof setup>['flow']) => f.setVintage('2018'),
      (f: ReturnType<typeof setup>['flow']) => f.setVintage(''),
    ]) {
      const { api, flow, s } = read();
      await flow.capture(photo);
      expect(s().price).toEqual(price);
      change(flow);
      expect(s().price).toBeNull();
      await flow.save();
      for (const k of REF_KEYS) expect(api.addBottles.mock.calls[0][0].wine).not.toHaveProperty(k);
    }
    const { flow, s } = read();
    await flow.capture(photo);
    flow.setField('region', 'Pomerol');
    flow.setType('white');
    flow.setVintage('2019');
    flow.setField('producer', 'Château Laroque');
    expect(s().price).toEqual(price);
  });
});

describe('addFlow save', () => {
  it('sends the draft without ref_price fields when no price came back', async () => {
    const { api, flow } = setup();
    await flow.capture(photo);
    await flow.save();
    const arg = api.addBottles.mock.calls[0][0];
    expect(arg.wine).toMatchObject({ producer: 'Château Laroque', vintage: 2019, color: 'red' });
    for (const k of REF_KEYS) expect(arg.wine).not.toHaveProperty(k);
    expect(arg).not.toHaveProperty('confirmNew');
    expect(arg.quantity).toBe(1);
  });

  it('sends the five ref_price fields when a price came back', async () => {
    const { api, flow } = setup({ readLabel: vi.fn().mockResolvedValue({ status: 'read', wine: draft, price, candidates: [] }) });
    await flow.capture(photo);
    await flow.save();
    expect(api.addBottles.mock.calls[0][0].wine).toMatchObject(price);
  });

  it('uploads the cropped photo once, toasts with undo, and calls onSaved', async () => {
    const { api, toast, flow, onSaved } = setup();
    await flow.capture(photo, FRAME);
    flow.setQuantity(2);
    await flow.save();
    await flow.settled();
    expect(api.uploadLabel).toHaveBeenCalledTimes(1);
    expect(api.uploadLabel).toHaveBeenCalledWith('new1', CROPPED, { onlyIfEmpty: true });
    expect(toast.show).toHaveBeenCalledWith('Lisätty: Château Laroque Grand Cru · 2 pulloa', { undo: expect.any(Function) });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('still succeeds when the upload fails', async () => {
    const { toast, flow, onSaved } = setup({ uploadLabel: vi.fn().mockRejectedValue(new Error('x')) });
    await flow.capture(photo, FRAME);
    await flow.save();
    await flow.settled();
    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalled();
  });

  it('undo calls undoLast then onUndone; a failure shows its Finnish text', async () => {
    const { api, toast, flow, onUndone } = setup();
    await flow.capture(photo);
    await flow.save();
    const undo = toast.show.mock.calls[0][1].undo as () => Promise<void>;
    await undo();
    expect(api.undoLast).toHaveBeenCalledTimes(1);
    expect(onUndone).toHaveBeenCalledTimes(1);

    api.undoLast.mockRejectedValue(new AppError('undo_would_go_negative'));
    await undo();
    expect(toast.show).toHaveBeenLastCalledWith('Toimintoa ei voi kumota, koska pulloja ei olisi tarpeeksi.');
    expect(onUndone).toHaveBeenCalledTimes(1);
  });

  it('shows duplicate when the server finds possible duplicates', async () => {
    const { flow, s } = setup({ addBottles: vi.fn().mockResolvedValue({ status: 'possible_duplicates', candidates: [cand] }) });
    await flow.capture(photo);
    await flow.save();
    expect(s().step).toBe('duplicate');
    expect(s().candidates).toEqual([cand]);
  });

  it('notSame then save sends confirmNew', async () => {
    const { api, flow, s } = setup({ readLabel: vi.fn().mockResolvedValue({ status: 'read', wine: draft, price: null, candidates: [cand] }) });
    await flow.capture(photo);
    flow.notSame();
    expect(s().step).toBe('confirm');
    await flow.save();
    expect(api.addBottles.mock.calls[0][0].confirmNew).toBe(true);
  });

  it('calls addBottles once for two saves in a row', async () => {
    const { api, flow } = setup();
    await flow.capture(photo);
    await Promise.all([flow.save(), flow.save()]);
    expect(api.addBottles).toHaveBeenCalledTimes(1);
  });

  it('is in the saving step while in flight', async () => {
    let resolve!: (v: unknown) => void;
    const { flow, s } = setup({ addBottles: vi.fn().mockReturnValue(new Promise((r) => (resolve = r))) });
    await flow.capture(photo);
    const p = flow.save();
    expect(s().step).toBe('saving');
    resolve({ status: 'created', wineId: 'a', inStock: 1 });
    await p;
  });

  it('cannot be cancelled while saving', async () => {
    let resolve!: (v: unknown) => void;
    const { flow, s, onSaved } = setup({ addBottles: vi.fn().mockReturnValue(new Promise((r) => (resolve = r))) });
    await flow.capture(photo);
    const p = flow.save();
    flow.cancel();
    expect(s().step).toBe('saving');
    resolve({ status: 'created', wineId: 'a', inStock: 1 });
    await p;
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('goes back to confirm with a Finnish error when saving fails', async () => {
    const { toast, flow, s, onSaved } = setup({ addBottles: vi.fn().mockRejectedValue(new AppError('network')) });
    await flow.capture(photo);
    await flow.save();
    expect(s().step).toBe('confirm');
    expect(s().error).toBe('Yhteys katkesi. Yritä uudelleen.');
    expect(toast.show).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe('addFlow writes that may have committed', () => {
  it('calls onUncertain after a network failure of save, addToExisting or undo, not for other errors', async () => {
    const net = () => vi.fn().mockRejectedValue(new AppError('network'));
    const a = setup({ addBottles: net() });
    await a.flow.capture(photo);
    await a.flow.save();
    expect(a.onUncertain).toHaveBeenCalledTimes(1);

    const b = setup({ addBottles: net(), readLabel: vi.fn().mockResolvedValue({ status: 'read', wine: draft, price: null, candidates: [cand] }) });
    await b.flow.capture(photo);
    await b.flow.addToExisting();
    expect(b.onUncertain).toHaveBeenCalledTimes(1);

    const c = setup();
    await c.flow.capture(photo);
    await c.flow.save();
    c.api.undoLast.mockRejectedValue(new AppError('network'));
    await (c.toast.show.mock.calls[0][1].undo as () => Promise<void>)();
    await vi.waitFor(() => expect(c.onUncertain).toHaveBeenCalledTimes(1));

    const d = setup({ addBottles: vi.fn().mockRejectedValue(new AppError('invalid_value')) });
    await d.flow.capture(photo);
    await d.flow.save();
    expect(d.onUncertain).not.toHaveBeenCalled();
  });
});

describe('addFlow addToExisting', () => {
  const dup = { readLabel: vi.fn().mockResolvedValue({ status: 'read', wine: draft, price: null, candidates: [cand] }) };
  const added = { addBottles: vi.fn().mockResolvedValue({ status: 'added', wineId: 'w1', inStock: 3 }) };

  it('adds one bottle to the candidate and skips the upload when the wine has a photo', async () => {
    const { api, toast, flow, onSaved } = setup({ ...dup, ...added, getWine: vi.fn().mockResolvedValue({ photoPath: 'a/b.jpg' }) });
    await flow.capture(photo);
    await flow.addToExisting();
    await flow.settled();
    expect(api.addBottles).toHaveBeenCalledWith({ quantity: 1, wineId: 'w1' });
    expect(api.uploadLabel).not.toHaveBeenCalled();
    expect(api.studioPhoto).not.toHaveBeenCalled();
    expect(toast.show).toHaveBeenCalledWith('Lisätty 1 pullo: Château Laroque Grand Cru', { undo: expect.any(Function) });
    expect(onSaved).toHaveBeenCalled();
  });

  it('gives the wine a cropped photo when it has none', async () => {
    const { api, flow, crop } = setup({ ...added, readLabel: vi.fn().mockResolvedValue(read({ candidates: [cand], label_box: LABEL })) });
    await flow.capture(photo);
    await flow.addToExisting();
    await flow.settled();
    expect(crop).toHaveBeenCalledWith(photo, LABEL);
    expect(api.uploadLabel).toHaveBeenCalledWith('w1', CROPPED, { onlyIfEmpty: true });
  });

  it('asks for a studio photo when the wine has none', async () => {
    const { api, flow } = setup({ ...added, readLabel: vi.fn().mockResolvedValue(read({ candidates: [cand], photo_page_url: PAGE, label_box: LABEL })) });
    await flow.capture(photo);
    await flow.addToExisting();
    await flow.settled();
    expect(api.uploadLabel).toHaveBeenCalledWith('w1', CROPPED, { onlyIfEmpty: true });
    expect(api.studioPhoto).toHaveBeenCalledWith('w1', PAGE, LABEL_PATH);
  });

  it('ignores a second call while saving', async () => {
    const { api, flow } = setup({ ...dup, ...added });
    await flow.capture(photo);
    await Promise.all([flow.addToExisting(), flow.addToExisting()]);
    expect(api.addBottles).toHaveBeenCalledTimes(1);
  });

  it('returns to the duplicate screen with an error when it fails', async () => {
    const { toast, flow, s } = setup({ ...dup, addBottles: vi.fn().mockRejectedValue(new AppError('wine_merged')) });
    await flow.capture(photo);
    await flow.addToExisting();
    expect(s().step).toBe('duplicate');
    expect(s().error).toBe('Tämä viini on yhdistetty toiseen viiniin.');
    expect(toast.show).not.toHaveBeenCalled();
  });
});

describe('addFlow photo choice after saving', () => {
  const deferred = <T,>() => { let resolve!: (v: T) => void; let reject!: (e: unknown) => void; const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve, reject }; };

  it('shows the cropped label first, then the studio photo the server found', async () => {
    const studio = deferred<boolean>();
    const { api, flow, crop, onPhoto } = setup({ studioPhoto: vi.fn(() => studio.promise), readLabel: vi.fn().mockResolvedValue(read({ photo_page_url: PAGE, label_box: LABEL })) });
    await flow.capture(photo, FRAME);
    await flow.save();
    await vi.waitFor(() => expect(api.studioPhoto).toHaveBeenCalledWith('new1', PAGE, LABEL_PATH));
    expect(crop).toHaveBeenCalledWith(photo, LABEL); // the label box wins over the frame guide
    expect(api.uploadLabel).toHaveBeenCalledWith('new1', CROPPED, { onlyIfEmpty: true });
    expect(onPhoto).toHaveBeenCalledTimes(1);
    studio.resolve(true);
    await flow.settled();
    expect(onPhoto).toHaveBeenCalledTimes(2);
  });

  it('asks for the studio photo only after the label is stored, so the server sees it', async () => {
    const upload = deferred<string>();
    const { api, flow } = setup({ uploadLabel: vi.fn(() => upload.promise), readLabel: vi.fn().mockResolvedValue(read({ label_box: LABEL })) });
    await flow.capture(photo);
    await flow.save();
    await vi.waitFor(() => expect(api.uploadLabel).toHaveBeenCalled());
    expect(api.studioPhoto).not.toHaveBeenCalled();
    upload.resolve(LABEL_PATH);
    await flow.settled();
    expect(api.studioPhoto).toHaveBeenCalledWith('new1', null, LABEL_PATH);
  });

  it('leaves a photo the member chose before the label was stored, and asks for no other', async () => {
    const { api, flow, onPhoto } = setup({ uploadLabel: vi.fn().mockResolvedValue(null), studioPhoto: vi.fn().mockResolvedValue(true), readLabel: vi.fn().mockResolvedValue(read({ photo_page_url: PAGE, label_box: LABEL })) });
    await flow.capture(photo);
    await flow.save();
    await flow.settled();
    expect(api.studioPhoto).not.toHaveBeenCalled();
    expect(onPhoto).not.toHaveBeenCalled();
  });

  it('does not make the toast wait for the photos', async () => {
    const studio = deferred<boolean>();
    const { toast, flow, onSaved } = setup({ studioPhoto: vi.fn(() => studio.promise) });
    await flow.capture(photo);
    await flow.save();
    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledTimes(1);
    studio.resolve(false);
    await flow.settled();
  });

  it('keeps the label, silently, when no studio photo is found or the server fails', async () => {
    for (const studioPhoto of [vi.fn().mockResolvedValue(false), vi.fn().mockRejectedValue(new AppError('network'))]) {
      const { flow, toast, onPhoto, s } = setup({ studioPhoto, readLabel: vi.fn().mockResolvedValue(read({ label_box: LABEL })) });
      await flow.capture(photo);
      await flow.save();
      await flow.settled();
      expect(onPhoto).toHaveBeenCalledTimes(1);
      expect(toast.show).toHaveBeenCalledTimes(1);
      expect(s().error).toBeNull();
    }
  });

  it('still asks for a studio photo when the label cannot be stored', async () => {
    const { api, flow, onPhoto } = setup({ uploadLabel: vi.fn().mockRejectedValue(new AppError('generic')), studioPhoto: vi.fn().mockResolvedValue(true), readLabel: vi.fn().mockResolvedValue(read({ label_box: LABEL })) });
    await flow.capture(photo);
    await flow.save();
    await flow.settled();
    expect(api.studioPhoto).toHaveBeenCalledWith('new1', null, null);
    expect(onPhoto).toHaveBeenCalledTimes(1);
  });

  it('uses the frame guide when the reader gave no label box', async () => {
    const { api, flow, crop } = setup();
    await flow.capture(photo, FRAME);
    await flow.save();
    await flow.settled();
    expect(crop).toHaveBeenCalledWith(photo, FRAME);
    expect(api.uploadLabel).toHaveBeenCalledWith('new1', CROPPED, { onlyIfEmpty: true });
  });

  it('uploads nothing without a way to crop, but still asks for a studio photo', async () => {
    const { api, flow, onPhoto } = setup();
    await flow.capture(photo);
    await flow.save();
    await flow.settled();
    expect(api.studioPhoto).toHaveBeenCalledWith('new1', null, null);
    expect(api.uploadLabel).not.toHaveBeenCalled();
    expect(onPhoto).not.toHaveBeenCalled();
  });

  it('never uploads the uncropped photo, even when cropping fails', async () => {
    const { api, flow, s } = setup({ readLabel: vi.fn().mockResolvedValue(read({ label_box: LABEL })) });
    const crop = vi.fn().mockRejectedValue(new Error('decode'));
    const f2 = createAddFlow({ api, toast: { show: vi.fn() }, downscale: async (b: Blob) => b, crop });
    await f2.capture(photo);
    await f2.save();
    await f2.settled();
    expect(api.uploadLabel).not.toHaveBeenCalled();
    expect(get(f2).error).toBeNull();
    void flow; void s;
  });

  it('drops the found page when the user changes producer, name or vintage', async () => {
    for (const change of [(f: ReturnType<typeof setup>['flow']) => f.setField('producer', 'Toinen'), (f: ReturnType<typeof setup>['flow']) => f.setField('name', 'Muu'), (f: ReturnType<typeof setup>['flow']) => f.setVintage('2018')]) {
      const { api, flow } = setup({ readLabel: vi.fn().mockResolvedValue(read({ photo_page_url: PAGE, label_box: LABEL })) });
      await flow.capture(photo);
      change(flow);
      await flow.save();
      await flow.settled();
      expect(api.studioPhoto).toHaveBeenCalledWith('new1', null, LABEL_PATH);
      expect(api.uploadLabel).toHaveBeenCalledWith('new1', CROPPED, { onlyIfEmpty: true }); // the member's own label is still theirs
    }
  });

  it('keeps the found page when only the region changes', async () => {
    const { api, flow } = setup({ readLabel: vi.fn().mockResolvedValue(read({ photo_page_url: PAGE })) });
    await flow.capture(photo);
    flow.setField('region', 'Muu alue');
    await flow.save();
    await flow.settled();
    expect(api.studioPhoto).toHaveBeenCalledWith('new1', PAGE, null);
  });
});

describe('addFlow result actions', () => {
  const M = { wineId: 'm1', inStock: 0, openWish: false, lastDrunkAt: null };
  const withMatch = (m: Record<string, unknown> | null, o: Record<string, unknown> = {}) =>
    setup({ readLabel: vi.fn().mockResolvedValue(read({ match: m, ...(m ? { candidates: [cand] } : {}) })), ...o });

  it('lands on the result with the match', async () => {
    const { flow, s } = withMatch(M);
    await flow.capture(photo);
    expect(s().step).toBe('result');
    expect(s().match).toEqual(M);
  });

  it('a late read after retake is still dropped', async () => {
    let resolve!: (v: unknown) => void;
    const { flow, s } = setup({ readLabel: vi.fn().mockReturnValue(new Promise((r) => (resolve = r))) });
    const p = flow.capture(photo);
    flow.retake();
    resolve(read({ match: M }));
    await p;
    expect(s().step).toBe('capture');
    expect(s().match).toBeNull();
  });

  it('toWish without a match sends the wine, toasts, closes and undoes with the returned id', async () => {
    const { api, toast, flow, onSaved, onUndone } = setup();
    await flow.capture(photo, FRAME);
    await flow.toWish();
    expect(api.saveScan).toHaveBeenCalledWith('wish', { wine: expect.objectContaining({ producer: 'Château Laroque', color: 'red' }) });
    expect(toast.show).toHaveBeenCalledWith('Lisätty toiveisiin', { undo: expect.any(Function) });
    expect(onSaved).toHaveBeenCalledTimes(1);
    await flow.settled();
    expect(api.uploadLabel).toHaveBeenCalledWith('sw1', CROPPED, { onlyIfEmpty: true });
    expect(api.getWine).not.toHaveBeenCalled();
    await (toast.show.mock.calls[0][1].undo as () => Promise<void>)();
    await vi.waitFor(() => expect(onUndone).toHaveBeenCalledTimes(1));
    expect(api.removeWish).toHaveBeenCalledWith('sid1');
  });

  it('toWish on a wine that is already wished offers no undo, so Kumoa cannot remove someone else\'s wish', async () => {
    const saved = { saveScan: vi.fn().mockResolvedValue({ wineId: 'm1', id: 'old', createdWine: false, createdWish: false }) };
    const { api, toast, flow, onSaved } = withMatch(M, saved);
    await flow.capture(photo, FRAME);
    await flow.toWish();
    expect(toast.show).toHaveBeenCalledWith('Lisätty toiveisiin');
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(api.removeWish).not.toHaveBeenCalled();
  });

  it('toWish with a match sends its wineId and only gives a photo to a wine without one', async () => {
    const saved = { saveScan: vi.fn().mockResolvedValue({ wineId: 'm1', id: 'sid2', createdWine: false }) };
    const a = withMatch(M, { ...saved, getWine: vi.fn().mockResolvedValue({ photoPath: 'a/b.jpg' }) });
    await a.flow.capture(photo, FRAME);
    await a.flow.toWish();
    await a.flow.settled();
    expect(a.api.saveScan).toHaveBeenCalledWith('wish', { wineId: 'm1' });
    expect(a.api.uploadLabel).not.toHaveBeenCalled();

    const b = withMatch(M, saved);
    await b.flow.capture(photo, FRAME);
    await b.flow.toWish();
    await b.flow.settled();
    expect(b.api.uploadLabel).toHaveBeenCalledWith('m1', CROPPED, { onlyIfEmpty: true });
  });

  it('a failing undo of a wish shows its text; a network failure also calls onUncertain', async () => {
    const { api, toast, flow, onUncertain } = setup();
    await flow.capture(photo);
    await flow.toWish();
    const undo = toast.show.mock.calls[0][1].undo as () => Promise<void>;
    api.removeWish.mockRejectedValue(new AppError('wish_not_found'));
    await undo();
    await vi.waitFor(() => expect(toast.show).toHaveBeenLastCalledWith('Toivetta ei löytynyt.'));
    expect(onUncertain).not.toHaveBeenCalled();
    api.removeWish.mockRejectedValue(new AppError('network'));
    await undo();
    await vi.waitFor(() => expect(onUncertain).toHaveBeenCalledTimes(1));
  });

  it('returns to the result with an error when a wish fails', async () => {
    const { flow, s, onSaved, onUncertain } = setup({ saveScan: vi.fn().mockRejectedValue(new AppError('network')) });
    await flow.capture(photo);
    const p = flow.toWish();
    expect(s().step).toBe('saving');
    expect(s().savingFrom).toBe('result');
    await p;
    expect(s().step).toBe('result');
    expect(s().error).toBe('Yhteys katkesi. Yritä uudelleen.');
    expect(onSaved).not.toHaveBeenCalled();
    expect(onUncertain).toHaveBeenCalledTimes(1);
  });

  it('drank with bottles in the cellar only opens the question', async () => {
    const { api, flow, s } = withMatch({ ...M, inStock: 2 });
    await flow.capture(photo);
    await flow.drank();
    expect(s().drinkChoice).toBe(true);
    expect(s().step).toBe('result');
    expect(api.saveScan).not.toHaveBeenCalled();
    expect(api.drinkBottle).not.toHaveBeenCalled();
    flow.closeDrinkChoice();
    expect(s().drinkChoice).toBe(false);
  });

  it('drankFrom cellar drinks a bottle, toasts and undoes with undoLast', async () => {
    const { api, toast, flow, onSaved } = withMatch({ ...M, inStock: 2 });
    await flow.capture(photo);
    await flow.drank();
    await flow.drankFrom('cellar');
    expect(api.drinkBottle).toHaveBeenCalledWith('m1');
    expect(toast.show).toHaveBeenCalledWith('Otettu kellarista', { undo: expect.any(Function) });
    expect(onSaved).toHaveBeenCalledTimes(1);
    await (toast.show.mock.calls[0][1].undo as () => Promise<void>)();
    expect(api.undoLast).toHaveBeenCalledTimes(1);
  });

  it('drankFrom elsewhere logs a tasting of the matched wine', async () => {
    const { api, toast, flow } = withMatch({ ...M, inStock: 2 }, { saveScan: vi.fn().mockResolvedValue({ wineId: 'm1', id: 't1', createdWine: false }) });
    await flow.capture(photo);
    await flow.drank();
    await flow.drankFrom('elsewhere');
    expect(api.saveScan).toHaveBeenCalledWith('tasting', { wineId: 'm1' });
    expect(toast.show).toHaveBeenCalledWith('Lisätty juotuihin', { undo: expect.any(Function) });
    await (toast.show.mock.calls[0][1].undo as () => Promise<void>)();
    expect(api.undoTasting).toHaveBeenCalledWith('t1');
  });

  it('drank with nothing in the cellar logs a tasting at once', async () => {
    const { api, flow } = withMatch(M);
    await flow.capture(photo);
    await flow.drank();
    expect(api.saveScan).toHaveBeenCalledWith('tasting', { wineId: 'm1' });
  });

  it('drankFrom cellar failing returns to the result with an error', async () => {
    const { toast, flow, s } = withMatch({ ...M, inStock: 1 }, { drinkBottle: vi.fn().mockRejectedValue(new AppError('wine_merged')) });
    await flow.capture(photo);
    await flow.drank();
    await flow.drankFrom('cellar');
    expect(s().step).toBe('result');
    expect(s().error).toBe('Tämä viini on yhdistetty toiseen viiniin.');
    expect(toast.show).not.toHaveBeenCalled();
  });

  it('toCellar without a match goes to confirm, or to duplicate with candidates', async () => {
    const a = setup();
    await a.flow.capture(photo);
    await a.flow.toCellar();
    expect(a.s().step).toBe('confirm');
    const b = setup({ readLabel: vi.fn().mockResolvedValue(read({ candidates: [cand], match: null })) });
    await b.flow.capture(photo);
    await b.flow.toCellar();
    expect(b.s().step).toBe('duplicate');
    await b.flow.notSame();
    expect(b.s().step).toBe('confirm');
  });

  it('toCellar with a matched wine not in stock asks for the quantity, then adds to it', async () => {
    const { api, toast, flow, s, onSaved } = withMatch(M, { addBottles: vi.fn().mockResolvedValue({ status: 'added', wineId: 'm1', inStock: 3 }) });
    await flow.capture(photo);
    await flow.toCellar();
    expect(s().step).toBe('quantity');
    expect(api.addBottles).not.toHaveBeenCalled();
    flow.setQuantity(3);
    await flow.saveQuantity();
    expect(api.addBottles).toHaveBeenCalledWith({ quantity: 3, wineId: 'm1' });
    expect(toast.show).toHaveBeenCalledWith('Lisätty: Château Laroque Grand Cru · 3 pulloa', { undo: expect.any(Function) });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('toCellar with a matched wine in stock adds one bottle at once', async () => {
    const { api, toast, flow } = withMatch({ ...M, inStock: 2 }, { addBottles: vi.fn().mockResolvedValue({ status: 'added', wineId: 'm1', inStock: 3 }) });
    await flow.capture(photo);
    await flow.toCellar();
    expect(api.addBottles).toHaveBeenCalledWith({ quantity: 1, wineId: 'm1' });
    expect(toast.show).toHaveBeenCalledWith('Lisätty 1 pullo: Château Laroque Grand Cru', { undo: expect.any(Function) });
  });

  it('buy enters the quantity step for a wine from its page, and a failure returns to it', async () => {
    const { api, toast, flow, s } = setup({ addBottles: vi.fn().mockRejectedValueOnce(new AppError('wine_merged')).mockResolvedValue({ status: 'added', wineId: 'b1', inStock: 2 }) });
    flow.buy({ wineId: 'b1', title: 'Tuottaja Viini' });
    expect(s().step).toBe('quantity');
    expect(s().quantity).toBe(1);
    await flow.saveQuantity();
    expect(s().step).toBe('quantity');
    expect(s().error).toBe('Tämä viini on yhdistetty toiseen viiniin.');
    flow.setQuantity(2);
    await flow.saveQuantity();
    expect(api.addBottles).toHaveBeenLastCalledWith({ quantity: 2, wineId: 'b1' });
    expect(toast.show).toHaveBeenCalledWith('Lisätty: Tuottaja Viini · 2 pulloa', { undo: expect.any(Function) });
    await flow.settled();
    expect(api.getWine).not.toHaveBeenCalled();
  });

  it('retake and buy do nothing while a scan action is in flight, which then finishes normally', async () => {
    for (const interrupt of [(f: ReturnType<typeof setup>['flow']) => f.retake(), (f: ReturnType<typeof setup>['flow']) => f.buy({ wineId: 'b1', title: 'X' })]) {
      let resolve!: (v: unknown) => void;
      const { toast, flow, s, onSaved } = setup({ saveScan: vi.fn().mockReturnValue(new Promise((r) => (resolve = r))) });
      await flow.capture(photo);
      const p = flow.toWish();
      interrupt(flow);
      expect(s().step).toBe('saving');
      expect(s().photo).toBe(photo);
      resolve({ wineId: 'sw1', id: 'sid1', createdWine: false, createdWish: true });
      await p;
      expect(toast.show).toHaveBeenCalledWith('Lisätty toiveisiin', { undo: expect.any(Function) });
      expect(onSaved).toHaveBeenCalledTimes(1);
    }
  });

  it('a second toWish while saving makes a single saveScan call', async () => {
    const { api, flow } = setup();
    await flow.capture(photo);
    await Promise.all([flow.toWish(), flow.toWish()]);
    expect(api.saveScan).toHaveBeenCalledTimes(1);
  });

  it('drankFrom cellar without the question open calls nothing', async () => {
    const { api, flow } = withMatch({ ...M, inStock: 2 });
    await flow.capture(photo);
    await flow.drankFrom('cellar');
    expect(api.drinkBottle).not.toHaveBeenCalled();
  });
});
