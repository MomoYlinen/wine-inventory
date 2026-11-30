import { get } from 'svelte/store';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from './errors';
import { createAddFlow } from './addFlow';
import type { Candidate, RefPriceFields, WineDraft } from './types';

const draft: WineDraft = { producer: 'Château Laroque', name: 'Grand Cru', vintage: 2019, color: 'red', region: 'Bordeaux', grapes: [{ grape: 'Merlot' }], style: 'Täyteläinen' };
const price: RefPriceFields = { ref_price: 24.9, ref_price_currency: 'EUR', ref_price_source: 'alko', ref_price_url: 'https://alko.fi/x', ref_price_checked_at: '2026-11-01' };
const cand: Candidate = { wine_id: 'w1', producer: 'Château Laroque', name: 'Grand Cru', vintage: 2019, color: 'red', in_stock: 2 };
const photo = new Blob(['p'], { type: 'image/jpeg' });
const REF_KEYS = ['ref_price', 'ref_price_currency', 'ref_price_source', 'ref_price_url', 'ref_price_checked_at'];

function setup(over: Record<string, unknown> = {}) {
  const api = {
    readLabel: vi.fn().mockResolvedValue({ status: 'read', wine: draft, price: null, candidates: [] }),
    addBottles: vi.fn().mockResolvedValue({ status: 'created', wineId: 'new1', inStock: 1 }),
    uploadLabel: vi.fn().mockResolvedValue(undefined),
    undoLast: vi.fn().mockResolvedValue({ wineId: 'new1', inStock: 0 }),
    getWine: vi.fn().mockResolvedValue({ photoPath: null }),
    ...over,
  };
  const toast = { show: vi.fn() };
  const onSaved = vi.fn();
  const onUndone = vi.fn();
  const onUncertain = vi.fn();
  const flow = createAddFlow({ api, toast, downscale: async (b: Blob) => b }, { onSaved, onUndone, onUncertain });
  return { api, toast, flow, onSaved, onUndone, onUncertain, s: () => get(flow) };
}

describe('addFlow reading', () => {
  it('goes to confirm with the draft when nothing matches', async () => {
    const { flow, s } = setup();
    const p = flow.capture(photo);
    expect(s().step).toBe('reading');
    await p;
    expect(s().step).toBe('confirm');
    expect(s().draft).toMatchObject({ producer: 'Château Laroque', color: 'red', vintage: 2019 });
    expect(s().photo).toBe(photo);
  });

  it('goes to duplicate when a candidate comes back', async () => {
    const { flow, s } = setup({ readLabel: vi.fn().mockResolvedValue({ status: 'read', wine: draft, price: null, candidates: [cand] }) });
    await flow.capture(photo);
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

  it('uploads the kept photo after saving a manual wine', async () => {
    const { api, flow } = setup({ readLabel: vi.fn().mockResolvedValue({ status: 'unreadable' }) });
    await flow.capture(photo);
    flow.fillManually();
    flow.setField('producer', 'Tuottaja');
    flow.setType('spark');
    await flow.save();
    expect(api.addBottles.mock.calls[0][0].wine).toMatchObject({ producer: 'Tuottaja', color: 'sparkling' });
    expect(api.uploadLabel).toHaveBeenCalledWith('new1', photo);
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
      expect(s().step).toBe('confirm');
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

  it('uploads the photo once, toasts with undo, and calls onSaved', async () => {
    const { api, toast, flow, onSaved } = setup();
    await flow.capture(photo);
    flow.setQuantity(2);
    await flow.save();
    expect(api.uploadLabel).toHaveBeenCalledTimes(1);
    expect(api.uploadLabel).toHaveBeenCalledWith('new1', photo);
    expect(toast.show).toHaveBeenCalledWith('Lisätty: Château Laroque Grand Cru · 2 pulloa', { undo: expect.any(Function) });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('still succeeds when the upload fails', async () => {
    const { toast, flow, onSaved } = setup({ uploadLabel: vi.fn().mockRejectedValue(new Error('x')) });
    await flow.capture(photo);
    await flow.save();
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
    expect(api.addBottles).toHaveBeenCalledWith({ quantity: 1, wineId: 'w1' });
    expect(api.uploadLabel).not.toHaveBeenCalled();
    expect(toast.show).toHaveBeenCalledWith('Lisätty 1 pullo: Château Laroque Grand Cru', { undo: expect.any(Function) });
    expect(onSaved).toHaveBeenCalled();
  });

  it('uploads the photo when the wine has none', async () => {
    const { api, flow } = setup({ ...dup, ...added });
    await flow.capture(photo);
    await flow.addToExisting();
    expect(api.uploadLabel).toHaveBeenCalledWith('w1', photo);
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
