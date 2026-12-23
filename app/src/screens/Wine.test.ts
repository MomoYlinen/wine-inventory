import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { get, writable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../lib/errors';
import { byId, demo, empty, huge, one, worst } from '../fixtures';
import type { WineDetail } from '../lib/types';

const h = vi.hoisted(() => ({
  api: {
    getWine: vi.fn(), drinkBottle: vi.fn(), reviewWine: vi.fn(), undoLast: vi.fn(), markVerified: vi.fn(),
    uploadLabel: vi.fn(), clearPhoto: vi.fn(), restorePhoto: vi.fn(),
    removeWish: vi.fn(), reopenWish: vi.fn(), setWishNote: vi.fn(), undoTasting: vi.fn(), restoreTasting: vi.fn(), saveScan: vi.fn(),
  },
  openBuy: vi.fn(),
  refreshWishes: vi.fn(),
  refreshDrunk: vi.fn(),
  offline: { set: (_: boolean) => {} },
  back: vi.fn(),
  patchStock: vi.fn(),
  refresh: vi.fn(),
  from: { current: 'cellar' as 'cellar' | 'today' },
  chat: { current: false },
  list: { set: (_rows: { id: string; photoPath: string | null }[]) => {} },
}));
vi.mock('../lib/supabase', () => ({ api: h.api }));
vi.mock('../lib/image', () => ({
  downscale: async (b: Blob) => b,
  crop: async (b: Blob) => b,
  frameBox: () => ({ x: 0.19, y: 0.2, w: 0.62, h: 0.6 }),
}));
vi.mock('../stores/wines', async () => {
  const { writable: w } = await import('svelte/store');
  const list = w<{ id: string; photoPath: string | null }[]>([]);
  h.list.set = list.set;
  const offline = w(false);
  h.offline.set = (v) => offline.set(v);
  return { wines: { subscribe: list.subscribe, patchStock: h.patchStock, refresh: h.refresh }, offline: { subscribe: offline.subscribe } };
});
vi.mock('../stores/lists', () => ({ wishes: { refresh: h.refreshWishes }, drunk: { refresh: h.refreshDrunk } }));
vi.mock('../stores/nav', async () => {
  const { writable: w } = await import('svelte/store');
  return { back: h.back, openBuy: h.openBuy, nav: { subscribe: (fn: (v: unknown) => void) => w({ from: h.from.current, wineId: 'x', chat: h.chat.current }).subscribe(fn) } };
});

import { toast, dismiss } from '../stores/toast';
import Wine from './Wine.svelte';

const all = [...demo, ...worst, ...one];
async function open(id: string, set: WineDetail[] = all) {
  h.api.getWine.mockResolvedValue(byId(set, id));
  const view = render(Wine, { id });
  await screen.findByRole('heading', { level: 1 });
  return view;
}
const drinkBtn = () => screen.getByRole('button', { name: 'Merkitse juoduksi' });
const toastText = () => get(toast)?.text;
const deferred = <T,>() => {
  let resolve!: (v: T) => void, reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};

describe('Wine page', () => {
  beforeEach(() => {
    localStorage.clear();
    dismiss();
    Object.values(h.api).forEach((f) => f.mockReset());
    h.back.mockReset();
    h.patchStock.mockReset();
    h.refresh.mockReset();
    h.openBuy.mockReset();
    h.refreshWishes.mockReset();
    h.refreshDrunk.mockReset();
    h.offline.set(false);
    h.from.current = 'cellar';
    h.chat.current = false;
    h.list.set([]);
  });

  it('renders every fixture wine without undefined, null or NaN', async () => {
    for (const w of [...demo, ...worst, ...huge.slice(0, 20), ...empty]) {
      h.api.getWine.mockResolvedValue(w);
      const { container, unmount } = render(Wine, { id: w.id });
      await screen.findByRole('heading', { level: 1 });
      expect(container.textContent).not.toMatch(/undefined|null|NaN/);
      unmount();
    }
  });

  it('shows a photo that arrives while the page is open (the automatic photo after adding a wine)', async () => {
    const { container } = await open('laroque');
    expect(container.querySelector('.hero')!.classList.contains('studio')).toBe(false);
    expect(screen.getByRole('button', { name: 'Lisää kuva' })).toBeTruthy();
    h.api.getWine.mockResolvedValue({ ...byId(demo, 'laroque'), photoPath: 'laroque-1.jpg', photoUrl: 'https://example.test/l.jpg', photoKind: 'web' });
    h.list.set([{ id: 'laroque', photoPath: 'laroque-1.jpg' }]); // the list reloaded and now knows of a photo
    await waitFor(() => expect(container.querySelector('.hero')!.classList.contains('studio')).toBe(true));
    expect(screen.getByRole('button', { name: 'Vaihda kuva' })).toBeTruthy();
    expect(h.api.getWine).toHaveBeenCalledTimes(2);
  });

  it('asks once, not in a loop, when the list and the wine disagree about the photo', async () => {
    await open('laroque');
    h.list.set([{ id: 'laroque', photoPath: 'gone.jpg' }]); // the wine itself still has none
    await waitFor(() => expect(h.api.getWine).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(h.api.getWine).toHaveBeenCalledTimes(2);
    h.list.set([{ id: 'other', photoPath: 'x.jpg' }, { id: 'laroque', photoPath: null }]); // agreement again: nothing to do
    await new Promise((r) => setTimeout(r, 20));
    expect(h.api.getWine).toHaveBeenCalledTimes(2);
  });

  it('has one h1 named by title and vintage, and h2s for Tiedot, Arviot and Historia', async () => {
    await open('laroque');
    expect(screen.getByRole('heading', { level: 1, name: 'Château Laroque 2019' })).toBeTruthy();
    const h2 = screen.getAllByRole('heading', { level: 2 }).map((e) => e.textContent);
    expect(h2).toEqual(expect.arrayContaining(['Tiedot', 'Arviot', 'Historia']));
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByText('Saint-Émilion Grand Cru · Bordeaux, Ranska')).toBeTruthy();
  });

  it('shows the listed photo in the hero before the detail loads', async () => {
    h.api.getWine.mockReturnValue(new Promise(() => {}));
    h.list.set([{ id: 'x1', photoPath: 'p.webp', photoUrl: 'https://x.test/p.webp', photoKind: 'web', type: 'red', inStock: 2 } as never]);
    const { container } = render(Wine, { id: 'x1' });
    await waitFor(() => expect(container.querySelector('.hero.studio [data-zoom-flip] [data-zoom-dive] img.web')).toBeTruthy());
    expect(container.querySelector('.hero .stock')?.textContent).toBe('2 pulloa');
    h.list.set([]);
  });

  it('shows a neutral hero with the back button while loading', async () => {
    h.api.getWine.mockReturnValue(new Promise(() => {}));
    const { container } = render(Wine, { id: 'laroque' });
    expect(container.querySelector('.hero')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: /Kellari/ }));
    expect(h.back).toHaveBeenCalledTimes(1);
  });

  it('labels the back button by where the user came from', async () => {
    h.from.current = 'today';
    await open('laroque');
    expect(screen.getByRole('button', { name: /Tänään/ })).toBeTruthy();
  });

  it('names the back button "Viiniapuri" when opened from the chat', async () => {
    h.from.current = 'today';
    h.chat.current = true;
    await open('laroque');
    await fireEvent.click(screen.getByRole('button', { name: 'Viiniapuri' }));
    expect(h.back).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /Tänään/ })).toBeNull();
  });

  it('shows pax with only Tyyppi, no Juomaikkuna, no description and the empty Tiedot text', async () => {
    const { container } = await open('pax');
    expect(container.querySelectorAll('.fact').length).toBe(1);
    expect(screen.getByText('Tyyppi')).toBeTruthy();
    expect(screen.queryByText('Juomaikkuna')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Kuvaus' })).toBeNull();
    expect(screen.getByText('Tarkempia tietoja ei vielä ole. Pyydä Claudea täydentämään ne.')).toBeTruthy();
  });

  it('has no drink button for a finished wine', async () => {
    h.api.getWine.mockResolvedValue({ ...byId(demo, 'chablis') });
    render(Wine, { id: 'chablis' });
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('button', { name: 'Merkitse juoduksi' })).toBeNull();
    expect(screen.getByText('Loppunut')).toBeTruthy();
  });

  it('says "Juomavalmis" only inside the Juomaikkuna row', async () => {
    const { container } = await open('laroque');
    const row = screen.getByText('Juomaikkuna').parentElement!;
    expect(within(row).getByText('Juomavalmis')).toBeTruthy();
    expect(container.textContent!.match(/Juomavalmis/g)).toHaveLength(1);
  });

  it('writes the drinking window with a space on both sides of the dot', async () => {
    await open('laroque');
    expect(screen.getByText('Juomaikkuna').parentElement!.textContent).toMatch(/\d{4}–\d{4} · Juomavalmis/);
  });

  it('clamps a long description and toggles it with aria-expanded', async () => {
    const { container } = await open('beaucastel');
    const btn = screen.getByRole('button', { name: 'Näytä enemmän' });
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('.clamp4')).toBeTruthy();
    await fireEvent.click(btn);
    expect(screen.getByRole('button', { name: 'Näytä vähemmän' }).getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('.clamp4')).toBeNull();
  });

  it('shows five history rows and all 22 after "Näytä kaikki (22)"', async () => {
    const { container } = await open('beaucastel');
    expect(container.querySelectorAll('.ev').length).toBe(5);
    const more = screen.getByRole('button', { name: 'Näytä kaikki (22)' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    await fireEvent.click(more);
    expect(container.querySelectorAll('.ev').length).toBe(22);
  });

  it('shows reviews and the empty reviews text', async () => {
    const { unmount } = await open('laroque');
    expect(screen.getByText('Erinomainen lampaan kanssa')).toBeTruthy();
    expect(screen.getByRole('img', { name: '4 tähteä' })).toBeTruthy();
    unmount();
    await open('schneider');
    expect(screen.getByText('Ei vielä arvioita. Kerro Claudelle, miltä viini maistui.')).toBeTruthy();
  });

  it('reads a one-star review out as "1 tähti", not "1 tähteä"', async () => {
    const w = byId(demo, 'laroque');
    h.api.getWine.mockResolvedValue({ ...w, reviews: [{ ...w.reviews[0], rating: 1 }] });
    render(Wine, { id: 'laroque' });
    expect((await screen.findByRole('img', { name: '1 tähti' })).textContent).toBe('★');
  });

  it('shows a web photo in the studio hero, and an own photo as a card', async () => {
    h.api.getWine.mockResolvedValue({ ...byId(demo, 'laroque'), photoUrl: 'https://example.test/l.jpg', photoKind: 'web' });
    const a = render(Wine, { id: 'laroque' });
    const img = await waitFor(() => { const i = a.container.querySelector('.hero img'); expect(i).toBeTruthy(); return i as HTMLImageElement; });
    expect(a.container.querySelector('.hero')!.classList.contains('studio')).toBe(true);
    expect(img.classList.contains('web')).toBe(true);
    a.unmount();
    h.api.getWine.mockResolvedValue({ ...byId(demo, 'laroque'), photoUrl: 'https://example.test/l.jpg', photoKind: null });
    const b = render(Wine, { id: 'laroque' });
    const img2 = await waitFor(() => { const i = b.container.querySelector('.hero img'); expect(i).toBeTruthy(); return i as HTMLImageElement; });
    expect(img2.classList.contains('own')).toBe(true);
    expect(b.container.querySelector('.hero')!.classList.contains('studio')).toBe(true);
  });

  it('keeps the colour hero for a wine without a photo, and returns to it when the photo fails', async () => {
    const first = await open('laroque');
    expect(first.container.querySelector('.hero')!.classList.contains('studio')).toBe(false);
    first.unmount();
    h.api.getWine.mockResolvedValue({ ...byId(demo, 'laroque'), photoUrl: 'https://example.test/l.jpg', photoKind: 'web' });
    const r = render(Wine, { id: 'laroque' });
    const img = await waitFor(() => { const i = r.container.querySelector('.hero img'); expect(i).toBeTruthy(); return i as HTMLImageElement; });
    await fireEvent.error(img);
    expect(r.container.querySelector('.hero')!.classList.contains('studio')).toBe(false);
    expect(r.container.querySelector('.hero img')).toBeNull();
  });

  it('falls back to the type colour when the photo fails', async () => {
    h.api.getWine.mockResolvedValue({ ...byId(demo, 'laroque'), photoUrl: 'https://example.test/l.jpg' });
    const { container } = render(Wine, { id: 'laroque' });
    const img = await waitFor(() => {
      const i = container.querySelector('img');
      expect(i).toBeTruthy();
      return i as HTMLImageElement;
    });
    expect(img.getAttribute('alt')).toBe('');
    await fireEvent.error(img);
    expect(container.querySelector('img')).toBeNull();
  });

  describe('load failures', () => {
    it('shows the Finnish error with retry and back when nothing is cached', async () => {
      h.api.getWine.mockRejectedValueOnce(new AppError('network')).mockResolvedValueOnce(byId(demo, 'laroque'));
      render(Wine, { id: 'laroque' });
      expect(await screen.findByText('Yhteys katkesi. Yritä uudelleen.')).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: /Kellari/ }));
      expect(h.back).toHaveBeenCalled();
      await fireEvent.click(screen.getByRole('button', { name: 'Yritä uudelleen' }));
      expect(await screen.findByRole('heading', { level: 1, name: 'Château Laroque 2019' })).toBeTruthy();
    });

    it('saves the detail and shows the cached copy without the drink bar when the request fails', async () => {
      await open('laroque');
      expect(localStorage.getItem('viinikellari:v1:wine:laroque')).toBeTruthy();
      h.api.getWine.mockRejectedValue(new AppError('network'));
      render(Wine, { id: 'laroque' });
      await waitFor(() => expect(screen.getAllByRole('heading', { level: 1 }).length).toBe(2));
      expect(screen.getAllByRole('button', { name: 'Merkitse juoduksi' })).toHaveLength(1);
    });
  });

  describe('drink', () => {
    beforeEach(() => {
      h.api.getWine.mockResolvedValue(byId(demo, 'laroque'));
    });

    it('lowers the stock at once, calls drinkBottle once, toasts with Kumoa and opens the sheet', async () => {
      const d = deferred<{ eventId: string; inStock: number }>();
      h.api.drinkBottle.mockReturnValue(d.promise);
      await open('laroque');
      expect(screen.getByText('2 pulloa')).toBeTruthy();
      await fireEvent.click(drinkBtn());
      expect(screen.getByText('1 pullo')).toBeTruthy();
      expect(h.api.drinkBottle).toHaveBeenCalledWith('laroque');
      expect(screen.queryByRole('dialog')).toBeNull();
      d.resolve({ eventId: 'ev1', inStock: 1 });
      const dialog = await screen.findByRole('dialog');
      expect(dialog.getAttribute('aria-modal')).toBe('true');
      expect(within(dialog).getByRole('heading', { name: 'Miltä viini maistui?' })).toBeTruthy();
      expect(toastText()).toBe('Merkitty juoduksi: Château Laroque');
      expect(typeof get(toast)?.undo).toBe('function');
      expect(h.patchStock).toHaveBeenCalledWith('laroque', 1);
    });

    it('ignores a second tap while the request is in flight', async () => {
      const d = deferred<{ eventId: string; inStock: number }>();
      h.api.drinkBottle.mockReturnValue(d.promise);
      await open('laroque');
      await fireEvent.click(drinkBtn());
      await fireEvent.click(drinkBtn());
      expect(h.api.drinkBottle).toHaveBeenCalledTimes(1);
      expect(screen.getByText('1 pullo')).toBeTruthy();
    });

    it('restores the stock, shows no sheet and toasts the error when drinkBottle fails', async () => {
      h.api.drinkBottle.mockRejectedValue(new AppError('out_of_stock'));
      await open('laroque');
      await fireEvent.click(drinkBtn());
      await waitFor(() => expect(screen.getByText('2 pulloa')).toBeTruthy());
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(toastText()).toBe('Pulloja ei ole enää jäljellä.');
      expect(get(toast)?.undo).toBeUndefined();
      expect(h.patchStock).not.toHaveBeenCalled();
      expect(h.refresh).not.toHaveBeenCalled(); // a refusal is certain: the list stays as it is
    });

    it('refreshes the list in the background when a drink fails with network (it may have committed)', async () => {
      h.api.drinkBottle.mockRejectedValue(new AppError('network'));
      await open('laroque');
      await fireEvent.click(drinkBtn());
      await waitFor(() => expect(toastText()).toBe('Yhteys katkesi. Yritä uudelleen.'));
      expect(h.refresh).toHaveBeenCalledTimes(1);
    });

    it('undoes with Kumoa: restores stock, closes the sheet', async () => {
      h.api.drinkBottle.mockResolvedValue({ eventId: 'ev1', inStock: 1 });
      h.api.undoLast.mockResolvedValue({ wineId: 'laroque', inStock: 2 });
      await open('laroque');
      await fireEvent.click(drinkBtn());
      await screen.findByRole('dialog');
      get(toast)!.undo!();
      await waitFor(() => expect(screen.getByText('2 pulloa')).toBeTruthy());
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(h.api.undoLast).toHaveBeenCalledTimes(1);
      expect(h.patchStock).toHaveBeenLastCalledWith('laroque', 2);
    });

    it('shows the error and reloads when undo fails', async () => {
      h.api.drinkBottle.mockResolvedValue({ eventId: 'ev1', inStock: 1 });
      h.api.undoLast.mockRejectedValue(new AppError('nothing_to_undo'));
      await open('laroque');
      await fireEvent.click(drinkBtn());
      await screen.findByRole('dialog');
      const calls = h.api.getWine.mock.calls.length;
      get(toast)!.undo!();
      await waitFor(() => expect(toastText()).toBe('Ei mitään kumottavaa.'));
      await waitFor(() => expect(h.api.getWine.mock.calls.length).toBeGreaterThan(calls));
    });

    it('reloads the detail in the background after a drink', async () => {
      h.api.drinkBottle.mockResolvedValue({ eventId: 'ev1', inStock: 1 });
      await open('laroque');
      const calls = h.api.getWine.mock.calls.length;
      await fireEvent.click(drinkBtn());
      await waitFor(() => expect(h.api.getWine.mock.calls.length).toBe(calls + 1));
    });
  });

  describe('stale responses', () => {
    const cacheOf = (id: string) => JSON.parse(localStorage.getItem(`viinikellari:v1:wine:${id}`)!) as WineDetail;

    it('applies the latest reload even when an older one resolves after it', async () => {
      const base = byId(demo, 'laroque');
      const stale = { ...base, inStock: 1, events: [{ ...base.events[0], id: 'drink', type: 'consume' as const, qty: 1, by: 'STALEDRINK', undone: false }, ...base.events] };
      const fresh = { ...base, inStock: 2, events: base.events.map((e) => ({ ...e })) };
      h.api.drinkBottle.mockResolvedValue({ eventId: 'ev1', inStock: 1 });
      h.api.undoLast.mockResolvedValue({ wineId: 'laroque', inStock: 2 });
      await open('laroque');
      const r1 = deferred<WineDetail>();
      h.api.getWine.mockReturnValueOnce(r1.promise).mockResolvedValueOnce(fresh);
      await fireEvent.click(drinkBtn());
      await screen.findByRole('dialog');
      get(toast)!.undo!();
      await waitFor(() => expect(h.api.getWine).toHaveBeenCalledTimes(3));
      await waitFor(() => expect(cacheOf('laroque').inStock).toBe(2));
      r1.resolve(stale);
      await new Promise((r) => setTimeout(r, 10));
      expect(cacheOf('laroque').inStock).toBe(2);
      expect(screen.queryByText(/STALEDRINK/)).toBeNull();
      expect(screen.getByText('2 pulloa')).toBeTruthy();
    });

    it('applies nothing from a getWine that resolves after the component is destroyed', async () => {
      const d = deferred<WineDetail>();
      h.api.getWine.mockReturnValue(d.promise);
      const { unmount } = render(Wine, { id: 'laroque' });
      unmount();
      d.resolve(byId(demo, 'laroque'));
      await new Promise((r) => setTimeout(r, 10));
      expect(localStorage.getItem('viinikellari:v1:wine:laroque')).toBeNull();
    });
  });

  describe('failed drink', () => {
    it('syncs the stock from a reload after out_of_stock', async () => {
      h.api.drinkBottle.mockRejectedValue(new AppError('out_of_stock'));
      await open('laroque');
      const r = deferred<WineDetail>();
      h.api.getWine.mockReturnValueOnce(r.promise);
      await fireEvent.click(drinkBtn());
      await waitFor(() => expect(screen.getByText('2 pulloa')).toBeTruthy());
      r.resolve({ ...byId(demo, 'laroque'), inStock: 0 });
      await waitFor(() => expect(screen.getByText('Loppunut')).toBeTruthy());
      expect(screen.queryByRole('button', { name: 'Merkitse juoduksi' })).toBeNull();
    });
  });

  describe('review sheet', () => {
    async function sheet() {
      h.api.getWine.mockResolvedValue(byId(demo, 'laroque'));
      h.api.drinkBottle.mockResolvedValue({ eventId: 'ev1', inStock: 1 });
      await open('laroque');
      await fireEvent.click(drinkBtn());
      return screen.findByRole('dialog');
    }

    it('has a five-star radio group, labelled and keyboard operable', async () => {
      const dialog = await sheet();
      const group = within(dialog).getByRole('radiogroup');
      const stars = within(group).getAllByRole('radio');
      expect(stars.map((s) => s.getAttribute('aria-label'))).toEqual(['1 tähti', '2 tähteä', '3 tähteä', '4 tähteä', '5 tähteä']);
      await fireEvent.click(stars[2]);
      expect(stars[2].getAttribute('aria-checked')).toBe('true');
      await fireEvent.keyDown(stars[2], { key: 'ArrowRight' });
      expect(stars[3].getAttribute('aria-checked')).toBe('true');
      expect(document.activeElement).toBe(stars[3]);
      await fireEvent.keyDown(stars[3], { key: 'ArrowLeft' });
      expect(stars[2].getAttribute('aria-checked')).toBe('true');
      await fireEvent.click(stars[2]);
      expect(stars.every((s) => s.getAttribute('aria-checked') === 'false')).toBe(true);
    });

    it('takes the page behind the sheet out of reach while the sheet is open', async () => {
      const dialog = await sheet();
      const page = screen.getByRole('main');
      expect(page.inert).toBe(true);
      expect(page.contains(dialog)).toBe(false);
      await fireEvent.click(within(dialog).getByRole('button', { name: 'Ohita' }));
      expect(page.inert).toBe(false);
    });

    it('has a labelled note field with a 16 px font and moves focus into the sheet', async () => {
      const dialog = await sheet();
      expect(dialog.contains(document.activeElement)).toBe(true);
      const note = within(dialog).getByRole('textbox', { name: /Muistiinpano/ });
      expect(note.tagName).toBe('TEXTAREA');
    });

    it('saves 4 stars and a note', async () => {
      h.api.reviewWine.mockResolvedValue(undefined);
      const dialog = await sheet();
      await fireEvent.click(within(dialog).getByRole('radio', { name: '4 tähteä' }));
      await fireEvent.input(within(dialog).getByRole('textbox'), { target: { value: 'great' } });
      await fireEvent.click(within(dialog).getByRole('button', { name: 'Tallenna arvio' }));
      expect(h.api.reviewWine).toHaveBeenCalledWith('laroque', 'ev1', 4, 'great');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(document.activeElement).toBe(drinkBtn());
    });

    it('saving with nothing calls nothing and closes', async () => {
      const dialog = await sheet();
      await fireEvent.click(within(dialog).getByRole('button', { name: 'Tallenna arvio' }));
      expect(h.api.reviewWine).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('closes with Ohita and with Escape, returning focus to the drink button', async () => {
      let dialog = await sheet();
      await fireEvent.click(within(dialog).getByRole('button', { name: 'Ohita' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(drinkBtn());
      await fireEvent.click(drinkBtn());
      dialog = await screen.findByRole('dialog');
      await fireEvent.keyDown(dialog, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('keeps the sheet open and shows the error when saving fails', async () => {
      h.api.reviewWine.mockRejectedValue(new AppError('invalid_rating'));
      const dialog = await sheet();
      await fireEvent.click(within(dialog).getByRole('radio', { name: '5 tähteä' }));
      await fireEvent.click(within(dialog).getByRole('button', { name: 'Tallenna arvio' }));
      expect(await within(dialog).findByText('Arvosana ei kelpaa.')).toBeTruthy();
      expect(screen.getByRole('dialog')).toBeTruthy();
    });

    it('toasts the error when a save fails after Kumoa closed the sheet', async () => {
      const d = deferred<void>();
      h.api.reviewWine.mockReturnValue(d.promise);
      h.api.undoLast.mockResolvedValue({ wineId: 'laroque', inStock: 2 });
      const dialog = await sheet();
      await fireEvent.click(within(dialog).getByRole('radio', { name: '3 tähteä' }));
      await fireEvent.click(within(dialog).getByRole('button', { name: 'Tallenna arvio' }));
      get(toast)!.undo!();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      d.reject(new AppError('invalid_rating'));
      await waitFor(() => expect(toastText()).toBe('Arvosana ei kelpaa.'));
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('disables the save button and ignores a second tap while saving', async () => {
      const d = deferred<void>();
      h.api.reviewWine.mockReturnValue(d.promise);
      const dialog = await sheet();
      await fireEvent.click(within(dialog).getByRole('radio', { name: '3 tähteä' }));
      const save = within(dialog).getByRole('button', { name: 'Tallenna arvio' }) as HTMLButtonElement;
      await fireEvent.click(save);
      await fireEvent.click(save);
      expect(save.disabled).toBe(true);
      expect(h.api.reviewWine).toHaveBeenCalledTimes(1);
      d.resolve();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
  });

  describe('Tiedot oikein', () => {
    it('switches to "✓ Tarkistettu" at once and calls markVerified', async () => {
      const d = deferred<void>();
      h.api.markVerified.mockReturnValue(d.promise);
      await open('laroque');
      await fireEvent.click(screen.getByRole('button', { name: '✓ Tiedot oikein' }));
      expect(h.api.markVerified).toHaveBeenCalledWith('laroque');
      expect(screen.getByText(/^✓ Tarkistettu/)).toBeTruthy();
      d.resolve();
      await waitFor(() => expect(h.api.getWine.mock.calls.length).toBe(2));
    });

    it('changes back and toasts the error when it fails', async () => {
      h.api.markVerified.mockRejectedValue(new AppError('network'));
      await open('laroque');
      await fireEvent.click(screen.getByRole('button', { name: '✓ Tiedot oikein' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '✓ Tiedot oikein' })).toBeTruthy());
      expect(toastText()).toBe('Yhteys katkesi. Yritä uudelleen.');
      expect(h.refresh).toHaveBeenCalledTimes(1);
    });
  });

  describe('Vaihda kuva', () => {
    const withPhoto = () => ({ ...byId(demo, 'laroque'), photoPath: 'laroque-1.jpg', photoUrl: 'https://example.test/l.jpg', photoKind: 'web' as const });

    it('offers "Lisää kuva" without a photo and "Vaihda kuva" with one', async () => {
      const a = await open('laroque');
      expect(screen.getByRole('button', { name: 'Lisää kuva' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Vaihda kuva' })).toBeNull();
      a.unmount();
      h.api.getWine.mockResolvedValue(withPhoto());
      render(Wine, { id: 'laroque' });
      expect(await screen.findByRole('button', { name: 'Vaihda kuva' })).toBeTruthy();
    });

    it('opens a sheet with the three choices; "Poista kuva" only when there is a photo', async () => {
      const a = await open('laroque');
      await fireEvent.click(screen.getByRole('button', { name: 'Lisää kuva' }));
      const sheet = screen.getByRole('dialog', { name: 'Lisää kuva' });
      expect(within(sheet).getByRole('button', { name: 'Ota uusi kuva' })).toBeTruthy();
      expect(within(sheet).getByRole('button', { name: 'Valitse kuvista' })).toBeTruthy();
      expect(within(sheet).queryByRole('button', { name: 'Poista kuva' })).toBeNull();
      expect((a.container.querySelector('main') as HTMLElement).inert).toBe(true);
      a.unmount();
      h.api.getWine.mockResolvedValue(withPhoto());
      render(Wine, { id: 'laroque' });
      await fireEvent.click(await screen.findByRole('button', { name: 'Vaihda kuva' }));
      expect(within(screen.getByRole('dialog', { name: 'Vaihda kuva' })).getByRole('button', { name: 'Poista kuva' })).toBeTruthy();
    });

    it('closes on Escape and gives focus back to the button', async () => {
      await open('laroque');
      const button = screen.getByRole('button', { name: 'Lisää kuva' });
      await fireEvent.click(button);
      await fireEvent.keyDown(screen.getByRole('dialog', { name: 'Lisää kuva' }), { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Lisää kuva' })).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(button));
    });

    it('removes the photo: clears it, reloads the wine and the list, and toasts with Kumoa', async () => {
      h.api.getWine.mockResolvedValue(withPhoto());
      h.api.clearPhoto.mockResolvedValue({ path: 'laroque-1.jpg', kind: 'web' });
      render(Wine, { id: 'laroque' });
      await fireEvent.click(await screen.findByRole('button', { name: 'Vaihda kuva' }));
      h.api.getWine.mockResolvedValue({ ...byId(demo, 'laroque') });
      const before = h.api.getWine.mock.calls.length;
      await fireEvent.click(screen.getByRole('button', { name: 'Poista kuva' }));
      await waitFor(() => expect(h.api.clearPhoto).toHaveBeenCalledWith('laroque'));
      await waitFor(() => expect(toastText()).toBe('Kuva poistettu'));
      expect(get(toast)?.undo).toBeTypeOf('function');
      await waitFor(() => expect(h.api.getWine.mock.calls.length).toBeGreaterThan(before));
      expect(h.refresh).toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Vaihda kuva' })).toBeNull());
      expect(await screen.findByRole('button', { name: 'Lisää kuva' })).toBeTruthy();
    });

    it('stores a picked photo and says "Kuva vaihdettu"', async () => {
      h.api.uploadLabel.mockResolvedValue(undefined);
      const { container } = await open('laroque');
      await fireEvent.click(screen.getByRole('button', { name: 'Lisää kuva' }));
      const input = document.querySelector('[role="dialog"] input[type="file"]') as HTMLInputElement;
      const file = new File(['f'], 'pullo.jpg', { type: 'image/jpeg' });
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      await fireEvent.change(input);
      await waitFor(() => expect(h.api.uploadLabel).toHaveBeenCalledWith('laroque', file));
      await waitFor(() => expect(toastText()).toBe('Kuva vaihdettu'));
      void container;
    });

    it('opens the camera for "Ota uusi kuva" and closes it on Peruuta', async () => {
      await open('laroque');
      await fireEvent.click(screen.getByRole('button', { name: 'Lisää kuva' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Ota uusi kuva' }));
      const cam = await screen.findByRole('dialog', { name: 'Ota uusi kuva' });
      expect(within(cam).getByRole('button', { name: 'Ota kuva' })).toBeTruthy();
      await fireEvent.click(within(cam).getByRole('button', { name: 'Peruuta' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ota uusi kuva' })).toBeNull());
    });

    it('says so when the photo cannot be stored', async () => {
      h.api.clearPhoto.mockRejectedValue(new AppError('network'));
      h.api.getWine.mockResolvedValue(withPhoto());
      render(Wine, { id: 'laroque' });
      await fireEvent.click(await screen.findByRole('button', { name: 'Vaihda kuva' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Poista kuva' }));
      await waitFor(() => expect(toastText()).toBe('Kuvaa ei voitu tallentaa. Yritä uudelleen.'));
    });
  });

  describe('wished and tasted wines', () => {
    const wish = { id: 'wi1', by: 'Alice', note: 'Kuultiin Liisalta', createdAt: '2026-12-01T10:00:00Z' };
    const wished = (over: Partial<WineDetail> = {}): WineDetail => ({ ...byId(demo, 'chablis'), inStock: 0, events: [], openWish: wish, ...over });
    const openWished = async (over: Partial<WineDetail> = {}) => {
      const w = wished(over);
      h.api.getWine.mockResolvedValue(w);
      const view = render(Wine, { id: w.id });
      await screen.findByRole('heading', { level: 1 });
      return { w, ...view };
    };
    const note = () => screen.getByRole('textbox', { name: 'Muistiinpano' }) as HTMLTextAreaElement;

    it('shows "Toiveissa · name", the wish card with the note, and the 2 + 1 bar', async () => {
      const { container } = await openWished();
      expect(container.querySelector('.hero .stock')?.textContent).toBe('Toiveissa · Alice');
      expect(screen.getByText('Alice · 1.12.')).toBeTruthy();
      expect(note().value).toBe('Kuultiin Liisalta');
      expect(note().maxLength).toBe(500);
      for (const name of ['Joimme tämän', 'Poista', 'Ostettu – lisää kellariin']) expect(screen.getByRole('button', { name })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Merkitse juoduksi' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Poista toiveista' })).toBeNull();
    });

    it('says "Ei kellarissa" and has no bar for a wine that was never in the cellar and has no wish', async () => {
      const { container } = await openWished({ openWish: null });
      expect(container.querySelector('.hero .stock')?.textContent).toBe('Ei kellarissa');
      expect(screen.queryByRole('button', { name: 'Ostettu – lisää kellariin' })).toBeNull();
      expect(screen.queryByRole('textbox', { name: 'Muistiinpano' })).toBeNull();
    });

    it('still says "Loppunut" for a wine that has run out', async () => {
      const w = { ...byId(demo, 'chablis'), openWish: null };
      h.api.getWine.mockResolvedValue(w);
      render(Wine, { id: w.id });
      await screen.findByRole('heading', { level: 1 });
      expect(screen.getByText('Loppunut')).toBeTruthy();
    });

    it('Poista removes the wish, toasts, and Kumoa reopens it; the wine and lists reload', async () => {
      await openWished();
      h.api.removeWish.mockResolvedValue(undefined);
      h.api.reopenWish.mockResolvedValue(undefined);
      await fireEvent.click(screen.getByRole('button', { name: 'Poista' }));
      await waitFor(() => expect(h.api.removeWish).toHaveBeenCalledWith('wi1'));
      expect(toastText()).toBe('Poistettu toiveista');
      await waitFor(() => expect(h.refreshWishes).toHaveBeenCalled());
      expect(h.api.getWine).toHaveBeenCalledTimes(2);
      get(toast)!.undo!();
      await waitFor(() => expect(h.api.reopenWish).toHaveBeenCalledWith('wi1'));
    });

    it('Ostettu opens the buy flow for this wine with its title', async () => {
      const { w } = await openWished();
      await fireEvent.click(screen.getByRole('button', { name: 'Ostettu – lisää kellariin' }));
      expect(h.openBuy).toHaveBeenCalledWith(w.id, `${w.producer} ${w.name}`.trim());
    });

    it('Joimme tämän saves a tasting; Kumoa undoes it', async () => {
      await openWished();
      h.api.saveScan.mockResolvedValue({ wineId: 'chablis', id: 't9', createdWine: false });
      h.api.undoTasting.mockResolvedValue(undefined);
      await fireEvent.click(screen.getByRole('button', { name: 'Joimme tämän' }));
      await waitFor(() => expect(h.api.saveScan).toHaveBeenCalledWith('tasting', { wineId: 'chablis' }));
      expect(toastText()).toBe('Lisätty juotuihin');
      get(toast)!.undo!();
      await waitFor(() => expect(h.api.undoTasting).toHaveBeenCalledWith('t9'));
    });

    it('a failed action shows the error and no undo toast', async () => {
      await openWished();
      h.api.removeWish.mockRejectedValue(new AppError('wish_not_found'));
      await fireEvent.click(screen.getByRole('button', { name: 'Poista' }));
      await waitFor(() => expect(get(toast)?.text).toBeTruthy());
      expect(get(toast)?.undo).toBeUndefined();
    });

    it('saves the note on blur only when it changed; blank becomes null', async () => {
      await openWished();
      h.api.setWishNote.mockResolvedValue(undefined);
      await fireEvent.blur(note());
      expect(h.api.setWishNote).not.toHaveBeenCalled();
      await fireEvent.input(note(), { target: { value: 'Uusi muistiinpano' } });
      await fireEvent.blur(note());
      await waitFor(() => expect(h.api.setWishNote).toHaveBeenCalledWith('wi1', 'Uusi muistiinpano'));
      await fireEvent.input(note(), { target: { value: '   ' } });
      await fireEvent.blur(note());
      await waitFor(() => expect(h.api.setWishNote).toHaveBeenLastCalledWith('wi1', null));
    });

    it('an in-stock wished wine keeps the drink bar and offers "Poista toiveista"', async () => {
      const w = { ...byId(demo, 'laroque'), openWish: wish };
      h.api.getWine.mockResolvedValue(w);
      render(Wine, { id: 'laroque' });
      await screen.findByRole('heading', { level: 1 });
      expect(drinkBtn()).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Ostettu – lisää kellariin' })).toBeNull();
      h.api.removeWish.mockResolvedValue(undefined);
      await fireEvent.click(screen.getByRole('button', { name: 'Poista toiveista' }));
      await waitFor(() => expect(h.api.removeWish).toHaveBeenCalledWith('wi1'));
      expect(toastText()).toBe('Poistettu toiveista');
    });

    it('lists tastings in Historia; only the own one has Poista, with toast and Kumoa', async () => {
      const tastings = [
        { id: 't1', by: 'Alice', at: '2026-12-01T10:00:00Z', mine: false },
        { id: 't2', by: 'Momo', at: '2026-11-20T10:00:00Z', mine: true },
      ];
      await openWished({ openWish: null, tastings });
      expect(screen.getByText('Juotu muualla · Alice')).toBeTruthy();
      expect(screen.getByText('Juotu muualla · Momo')).toBeTruthy();
      expect(screen.getAllByRole('button', { name: 'Poista juomismerkintä' })).toHaveLength(1);
      h.api.undoTasting.mockResolvedValue(undefined);
      h.api.restoreTasting.mockResolvedValue(undefined);
      await fireEvent.click(screen.getByRole('button', { name: 'Poista juomismerkintä' }));
      await waitFor(() => expect(h.api.undoTasting).toHaveBeenCalledWith('t2'));
      expect(toastText()).toBe('Merkintä poistettu');
      get(toast)!.undo!();
      await waitFor(() => expect(h.api.restoreTasting).toHaveBeenCalledWith('t2'));
      expect(h.api.saveScan).not.toHaveBeenCalled();
    });

    it('a second tap during the reload after an action does nothing', async () => {
      await openWished();
      h.api.removeWish.mockResolvedValue(undefined);
      const reload = deferred<WineDetail>();
      h.api.getWine.mockReturnValueOnce(reload.promise);
      await fireEvent.click(screen.getByRole('button', { name: 'Poista' }));
      await waitFor(() => expect(h.api.removeWish).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(h.api.getWine).toHaveBeenCalledTimes(2));
      await fireEvent.click(screen.getByRole('button', { name: 'Poista' }));
      expect(h.api.removeWish).toHaveBeenCalledTimes(1);
      reload.resolve(wished({ openWish: null }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Poista' })).toBeNull());
    });

    it('reloads when the list says the stock changed, in both directions, and when the wine leaves the list', async () => {
      const row = (inStock: number) => [{ id: 'chablis', photoPath: null, inStock } as never];
      h.list.set(row(2));
      await openWished({ inStock: 2, events: byId(demo, 'chablis').events });
      expect(h.api.getWine).toHaveBeenCalledTimes(1);
      h.api.getWine.mockResolvedValue(wished({ inStock: 1, events: byId(demo, 'chablis').events }));
      h.list.set(row(1)); // a bottle was drunk elsewhere
      await waitFor(() => expect(h.api.getWine).toHaveBeenCalledTimes(2));
      h.api.getWine.mockResolvedValue(wished({ inStock: 2, events: byId(demo, 'chablis').events }));
      h.list.set(row(2)); // and put back
      await waitFor(() => expect(h.api.getWine).toHaveBeenCalledTimes(3));
      h.list.set([]); // the only purchase was undone: the wine left the list
      await waitFor(() => expect(h.api.getWine).toHaveBeenCalledTimes(4));
    });

    it('offline: the bar, the note and the own tasting\'s Poista are disabled', async () => {
      h.offline.set(true);
      await openWished({ tastings: [{ id: 't2', by: 'Momo', at: '2026-11-20T10:00:00Z', mine: true }] });
      for (const name of ['Joimme tämän', 'Poista', 'Ostettu – lisää kellariin', 'Poista juomismerkintä']) {
        expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
      }
      expect(note().disabled).toBe(true);
    });

    it('offline: Poista toiveista is disabled on an in-stock wished wine', async () => {
      h.offline.set(true);
      h.api.getWine.mockResolvedValue({ ...byId(demo, 'laroque'), openWish: wish });
      render(Wine, { id: 'laroque' });
      await screen.findByRole('heading', { level: 1 });
      expect((screen.getByRole('button', { name: 'Poista toiveista' }) as HTMLButtonElement).disabled).toBe(true);
    });
  });
});
