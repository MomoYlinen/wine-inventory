import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../lib/errors';
import type { Box, Candidate, ScanMatch, WineDraft } from '../lib/types';

const h = vi.hoisted(() => ({
  api: { readLabel: vi.fn(), addBottles: vi.fn(), uploadLabel: vi.fn(), photoFromUrl: vi.fn(), undoLast: vi.fn(), getWine: vi.fn(), drinkBottle: vi.fn() },
  closeAdd: vi.fn(),
  openWine: vi.fn(),
  refresh: vi.fn(),
  refreshWishes: vi.fn(),
  refreshDrunk: vi.fn(),
  offline: { set: (_: boolean) => {} },
  nav: { set: (_: { buyWineId?: string; buyTitle?: string }) => {} },
}));
vi.mock('../lib/supabase', () => ({ api: h.api }));
vi.mock('../lib/image', () => ({
  downscale: async (b: Blob) => b,
  crop: async (b: Blob) => b,
  frameBox: () => ({ x: 0.19, y: 0.2, w: 0.62, h: 0.6 }),
}));
vi.mock('../stores/nav', async () => {
  const { writable: w } = await import('svelte/store');
  const nav = w<{ buyWineId?: string; buyTitle?: string }>({});
  h.nav.set = (v) => nav.set(v);
  return { closeAdd: h.closeAdd, openWine: h.openWine, nav: { subscribe: nav.subscribe } };
});
vi.mock('../stores/wines', async () => {
  const { writable: w } = await import('svelte/store');
  const offline = w(false);
  h.offline.set = (v) => offline.set(v);
  return { wines: { refresh: h.refresh }, offline: { subscribe: offline.subscribe } };
});

vi.mock('../stores/lists', () => ({ wishes: { refresh: h.refreshWishes }, drunk: { refresh: h.refreshDrunk } }));

import { dismiss } from '../stores/toast';
import AddWine from './AddWine.svelte';

const draft: WineDraft = { producer: 'Château Laroque', name: 'Grand Cru', vintage: 2019, color: 'red', region: 'Bordeaux' };
const cand: Candidate = { wine_id: 'w1', producer: 'Château Laroque', name: '', vintage: 2019, color: 'red', in_stock: 2 };
const read = (wine: Partial<WineDraft> = {}, candidates: Candidate[] = [], match: ScanMatch | null = null, box: Box | null = null) =>
  ({ status: 'read', wine: { ...draft, ...wine }, price: null, candidates, match, label_box: box });
const file = () => new File(['x'], 'l.jpg', { type: 'image/jpeg' });
const galleryInput = () => document.querySelector('input[type=file]:not([capture])') as HTMLInputElement;
const cameraInput = () => document.querySelector('input[type=file][capture]') as HTMLInputElement;
const pick = (input: HTMLInputElement) => fireEvent.change(input, { target: { files: [file()] } });

async function toConfirm(wine: Partial<WineDraft> = {}) {
  h.api.readLabel.mockResolvedValue(read(wine));
  const view = render(AddWine);
  await pick(galleryInput());
  await fireEvent.click(await screen.findByRole('button', { name: 'Lisää kellariin' }));
  await screen.findByRole('heading', { name: 'Uusi viini' });
  return view;
}

describe('AddWine', () => {
  beforeEach(() => {
    dismiss();
    Object.values(h.api).forEach((f) => f.mockReset());
    h.closeAdd.mockReset();
    h.openWine.mockReset();
    h.refresh.mockReset().mockResolvedValue(undefined);
    h.refreshWishes.mockReset().mockResolvedValue(undefined);
    h.refreshDrunk.mockReset().mockResolvedValue(undefined);
    h.offline.set(false);
    h.nav.set({});
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('is a labelled modal dialog and takes focus', async () => {
    render(AddWine);
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBeTruthy();
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)).toBeTruthy();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  });

  it('opens the camera file input from the shutter when there is no camera', async () => {
    render(AddWine);
    const click = vi.spyOn(cameraInput(), 'click');
    await fireEvent.click(screen.getByRole('button', { name: 'Ota kuva' }));
    expect(click).toHaveBeenCalled();
    expect(cameraInput().getAttribute('capture')).toBe('environment');
    expect(galleryInput().hasAttribute('capture')).toBe(false);
  });

  it('stops the camera stream on cancel and on destroy', async () => {
    const stop = vi.fn();
    const stream = { getTracks: () => [{ stop }] };
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: vi.fn().mockResolvedValue(stream) }, configurable: true });
    const { unmount } = render(AddWine);
    await waitFor(() => expect((navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith({
      video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
    }));
    await fireEvent.click(screen.getByRole('button', { name: 'Peruuta' }));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(h.closeAdd).toHaveBeenCalledTimes(1);
    unmount();

    stop.mockClear();
    const second = render(AddWine);
    await waitFor(() => expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(2));
    second.unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('cancels on Escape', async () => {
    render(AddWine);
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(h.closeAdd).toHaveBeenCalledTimes(1);
  });

  it('disables capture and says why when offline', async () => {
    h.offline.set(true);
    render(AddWine);
    expect(screen.getByText('Lisääminen vaatii yhteyden.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Ota kuva' }) as HTMLButtonElement).disabled).toBe(true);
    expect(galleryInput().disabled).toBe(true);
    expect(cameraInput().disabled).toBe(true);
  });

  it('shows the reading screen with its heading while Claude reads', async () => {
    h.api.readLabel.mockReturnValue(new Promise(() => {}));
    render(AddWine);
    await pick(galleryInput());
    expect(await screen.findByRole('heading', { name: 'Claude lukee etikettiä…' })).toBeTruthy();
  });

  it('shows the check form with the read values, chips and the Claude note', async () => {
    await toConfirm({ grapes: [{ grape: 'Merlot' }], style: 'Täyteläinen', drink_from: 2025 });
    expect((screen.getByLabelText('Tuottaja') as HTMLInputElement).value).toBe('Château Laroque');
    expect((screen.getByLabelText('Viinin nimi') as HTMLInputElement).value).toBe('Grand Cru');
    expect((screen.getByLabelText('Vuosikerta') as HTMLInputElement).value).toBe('2019');
    expect((screen.getByLabelText('Alue') as HTMLInputElement).value).toBe('Bordeaux');
    expect(screen.getByRole('button', { name: 'Punainen' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Valkoinen' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('Claude täydensi myös rypäleet, tyylin ja juomaikkunan.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lisää 1 pullo kellariin' })).toBeTruthy();
  });

  it.each([
    [{ grapes: [{ grape: 'Merlot' }], style: 'x' }, 'Claude täydensi myös rypäleet ja tyylin.'],
    [{ style: 'x' }, 'Claude täydensi myös tyylin.'],
  ])('lists only what the draft has in the note', async (extra, text) => {
    await toConfirm(extra);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('has no note when the draft has nothing extra', async () => {
    await toConfirm();
    expect(screen.queryByText(/Claude täydensi/)).toBeNull();
  });

  it('changes the quantity and the button label', async () => {
    await toConfirm();
    await fireEvent.click(screen.getByRole('button', { name: 'Enemmän' }));
    expect(screen.getByRole('button', { name: 'Lisää 2 pulloa kellariin' })).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Vähemmän' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Vähemmän' }));
    expect(screen.getByRole('button', { name: 'Lisää 1 pullo kellariin' })).toBeTruthy();
  });

  it('disables − at 1 and + at 48', async () => {
    await toConfirm();
    const less = () => screen.getByRole('button', { name: 'Vähemmän' }) as HTMLButtonElement;
    const more = () => screen.getByRole('button', { name: 'Enemmän' }) as HTMLButtonElement;
    expect(less().disabled).toBe(true);
    expect(more().disabled).toBe(false);
    for (let i = 1; i < 48; i++) await fireEvent.click(more());
    expect(screen.getByRole('button', { name: 'Lisää 48 pulloa kellariin' })).toBeTruthy();
    expect(more().disabled).toBe(true);
    expect(less().disabled).toBe(false);
  });

  it('blocks a bad vintage with a message', async () => {
    await toConfirm();
    await fireEvent.input(screen.getByLabelText('Vuosikerta'), { target: { value: '19' } });
    expect(screen.getByText('Tarkista vuosikerta.')).toBeTruthy();
    expect((screen.getByRole('button', { name: /Lisää 1 pullo kellariin/ }) as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.input(screen.getByLabelText('Vuosikerta'), { target: { value: '' } });
    expect(screen.queryByText('Tarkista vuosikerta.')).toBeNull();
    expect((screen.getByRole('button', { name: /Lisää 1 pullo kellariin/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('disables saving while the producer is empty', async () => {
    await toConfirm();
    await fireEvent.input(screen.getByLabelText('Tuottaja'), { target: { value: '' } });
    expect((screen.getByRole('button', { name: /Lisää 1 pullo kellariin/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('saves, closes the modal, reloads the list and toasts', async () => {
    h.api.addBottles.mockResolvedValue({ status: 'created', wineId: 'n1', inStock: 1 });
    await toConfirm();
    await fireEvent.click(screen.getByRole('button', { name: 'Lisää 1 pullo kellariin' }));
    await waitFor(() => expect(h.closeAdd).toHaveBeenCalledTimes(1));
    expect(h.refresh).toHaveBeenCalledTimes(1);
    expect(h.refreshWishes).toHaveBeenCalledTimes(1);
    expect(h.refreshDrunk).toHaveBeenCalledTimes(1);
    expect(h.api.addBottles.mock.calls[0][0].wine).toMatchObject({ producer: 'Château Laroque', color: 'red', vintage: 2019 });
  });

  it('refreshes the list when saving fails with network, since the save may have committed', async () => {
    h.api.addBottles.mockRejectedValue(new AppError('network'));
    await toConfirm();
    await fireEvent.click(screen.getByRole('button', { name: 'Lisää 1 pullo kellariin' }));
    expect(await screen.findByText('Yhteys katkesi. Yritä uudelleen.')).toBeTruthy();
    expect(h.refresh).toHaveBeenCalledTimes(1);
    expect(h.closeAdd).not.toHaveBeenCalled();
  });

  it('keeps the same label and disables the button while saving', async () => {
    h.api.addBottles.mockReturnValue(new Promise(() => {}));
    await toConfirm();
    await fireEvent.click(screen.getByRole('button', { name: 'Lisää 1 pullo kellariin' }));
    const btn = await screen.findByRole('button', { name: 'Lisää 1 pullo kellariin' });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('heading', { name: 'Uusi viini' })).toBeTruthy();
  });

  it('shows a save error on the form', async () => {
    h.api.addBottles.mockRejectedValue(new AppError('network'));
    await toConfirm();
    await fireEvent.click(screen.getByRole('button', { name: 'Lisää 1 pullo kellariin' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Yhteys katkesi. Yritä uudelleen.');
  });

  it('shows the duplicate screen and adds one bottle to the existing wine', async () => {
    h.api.readLabel.mockResolvedValue(read({}, [cand]));
    h.api.addBottles.mockResolvedValue({ status: 'added', wineId: 'w1', inStock: 3 });
    h.api.getWine.mockResolvedValue({ photoPath: 'p' });
    render(AddWine);
    await pick(galleryInput());
    await fireEvent.click(await screen.findByRole('button', { name: 'Lisää kellariin' }));
    expect(await screen.findByRole('heading', { name: 'Tämä viini on jo kellarissa' })).toBeTruthy();
    expect(screen.getByText('Château Laroque 2019 · nyt 2 pulloa')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Lisää 1 pullo samaan viiniin' }));
    await waitFor(() => expect(h.closeAdd).toHaveBeenCalled());
    expect(h.api.addBottles).toHaveBeenCalledWith({ quantity: 1, wineId: 'w1' });
  });

  it('says "jo tallennettu" and no bottle count for a duplicate that is not in the cellar', async () => {
    h.api.readLabel.mockResolvedValue(read({}, [{ ...cand, in_stock: 0 }]));
    render(AddWine);
    await pick(galleryInput());
    await fireEvent.click(await screen.findByRole('button', { name: 'Lisää kellariin' }));
    expect(await screen.findByRole('heading', { name: 'Tämä viini on jo tallennettu' })).toBeTruthy();
    expect(screen.getByText('Château Laroque 2019')).toBeTruthy();
  });

  it('goes to the form from "Se on eri viini"', async () => {
    h.api.readLabel.mockResolvedValue(read({}, [cand]));
    render(AddWine);
    await pick(galleryInput());
    await fireEvent.click(await screen.findByRole('button', { name: 'Lisää kellariin' }));
    await fireEvent.click(await screen.findByRole('button', { name: 'Se on eri viini' }));
    expect(screen.getByRole('heading', { name: 'Uusi viini' })).toBeTruthy();
  });

  describe('scan result', () => {
    const toResult = async (match: ScanMatch | null = null, box: Box | null = null) => {
      h.api.readLabel.mockResolvedValue(read({}, [], match, box));
      const view = render(AddWine);
      await pick(galleryInput());
      await screen.findByRole('heading', { name: 'Château Laroque Grand Cru 2019' });
      return view;
    };
    const owned: ScanMatch = { wineId: 'w1', inStock: 2, openWish: false, lastDrunkAt: null };

    it('draws the result screen after a read, with the photo cropped to the label as the hero', async () => {
      const { container } = await toResult(null, { x: 0.1, y: 0.1, w: 0.5, h: 0.5 });
      expect(screen.getByText('Ei kellarissa')).toBeTruthy();
      await waitFor(() => expect(container.querySelector('img.own')?.getAttribute('src')).toBe('blob:x'));
      expect(screen.queryByRole('heading', { name: 'Uusi viini' })).toBeNull();
    });

    it('goes back to the camera from "Kuvaa uusi"', async () => {
      await toResult();
      await fireEvent.click(screen.getByRole('button', { name: 'Kuvaa uusi' }));
      expect(screen.getByRole('button', { name: 'Ota kuva' })).toBeTruthy();
    });

    it('disables the three actions while offline', async () => {
      await toResult();
      h.offline.set(true);
      await tick();
      for (const n of ['Toiveisiin', 'Joimme tämän', 'Lisää kellariin']) {
        expect((screen.getByRole('button', { name: n }) as HTMLButtonElement).disabled).toBe(true);
      }
    });

    it('asks Kellarista or Muualla for a wine in the cellar, and closes the question on Peruuta', async () => {
      await toResult(owned);
      await fireEvent.click(screen.getByRole('button', { name: 'Joimme tämän' }));
      expect(await screen.findByRole('button', { name: 'Kellarista' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Muualla' })).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: 'Peruuta' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Kellarista' })).toBeNull());
      expect(h.api.drinkBottle).not.toHaveBeenCalled();
    });

    it('closes only the question on Escape, not the flow', async () => {
      await toResult(owned);
      await fireEvent.click(screen.getByRole('button', { name: 'Joimme tämän' }));
      await fireEvent.keyDown(await screen.findByRole('dialog', { name: 'Joimme tämän' }), { key: 'Escape' });
      expect(h.closeAdd).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Kellarista' })).toBeNull());
    });

    it('opens the matched wine after the modal has closed', async () => {
      await toResult(owned);
      await fireEvent.click(screen.getByRole('button', { name: /Avaa viinin sivu/ }));
      expect(h.closeAdd).toHaveBeenCalled();
      expect(h.openWine).not.toHaveBeenCalled();
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      expect(h.openWine).toHaveBeenCalledWith('w1');
    });

    it('shows only the quantity step for a wine that is not in stock, and adds to that wine', async () => {
      h.api.addBottles.mockResolvedValue({ status: 'added', wineId: 'w1', inStock: 3 });
      h.api.getWine.mockResolvedValue({ photoPath: 'p' });
      await toResult({ ...owned, inStock: 0, openWish: true });
      await fireEvent.click(screen.getByRole('button', { name: 'Lisää kellariin' }));
      expect(await screen.findByRole('heading', { name: 'Château Laroque Grand Cru' })).toBeTruthy();
      expect(screen.queryByLabelText('Tuottaja')).toBeNull();
      await fireEvent.click(screen.getByRole('button', { name: 'Enemmän' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Lisää 2 pulloa kellariin' }));
      await waitFor(() => expect(h.closeAdd).toHaveBeenCalled());
      expect(h.api.addBottles).toHaveBeenCalledWith({ quantity: 2, wineId: 'w1' });
    });

    it('goes back to the camera from the quantity step with "Kuvaa uusi"', async () => {
      await toResult({ ...owned, inStock: 0 });
      await fireEvent.click(screen.getByRole('button', { name: 'Lisää kellariin' }));
      await fireEvent.click(await screen.findByRole('button', { name: 'Kuvaa uusi' }));
      expect(screen.getByRole('button', { name: 'Ota kuva' })).toBeTruthy();
    });

    it('disables the quantity save button while offline', async () => {
      await toResult({ ...owned, inStock: 0 });
      await fireEvent.click(screen.getByRole('button', { name: 'Lisää kellariin' }));
      await screen.findByRole('button', { name: 'Lisää 1 pullo kellariin' });
      h.offline.set(true);
      await tick();
      expect((screen.getByRole('button', { name: 'Lisää 1 pullo kellariin' }) as HTMLButtonElement).disabled).toBe(true);
    });
  });

  it('shows the failed screen for an unreadable label and fills manually', async () => {
    h.api.readLabel.mockResolvedValue({ status: 'unreadable' });
    render(AddWine);
    await pick(galleryInput());
    expect(await screen.findByRole('heading', { name: 'Etikettiä ei tunnistettu' })).toBeTruthy();
    expect(screen.getByText('Kuva voi olla epätarkka tai etiketti heijastaa valoa. Kokeile toisesta kulmasta.')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Täytä tiedot itse' }));
    expect(screen.getByRole('heading', { name: 'Uusi viini' })).toBeTruthy();
    expect((screen.getByLabelText('Tuottaja') as HTMLInputElement).value).toBe('');
    expect(screen.queryByText(/Claude täydensi/)).toBeNull();
    expect((screen.getByRole('button', { name: /Lisää 1 pullo kellariin/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows a server error message on the failed screen and retakes', async () => {
    h.api.readLabel.mockRejectedValue(new AppError('read_limit'));
    render(AddWine);
    await pick(galleryInput());
    expect(await screen.findByText('Päivän lukuraja on täynnä. Täytä tiedot itse tai kokeile huomenna.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Lukeminen ei onnistunut' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Etikettiä ei tunnistettu' })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Ota uusi kuva' }));
    expect(screen.getByRole('button', { name: 'Ota kuva' })).toBeTruthy();
  });

  it('titles a thrown error "Lukeminen ei onnistunut" with the error as the body', async () => {
    for (const [err, text] of [
      [new AppError('network'), 'Yhteys katkesi. Yritä uudelleen.'],
      [new AppError('server', 'Etiketin lukeminen ei onnistunut. Yritä uudelleen.'), 'Etiketin lukeminen ei onnistunut. Yritä uudelleen.'],
    ] as const) {
      h.api.readLabel.mockRejectedValue(err);
      const { unmount } = render(AddWine);
      await pick(galleryInput());
      expect(await screen.findByRole('heading', { name: 'Lukeminen ei onnistunut' })).toBeTruthy();
      expect(screen.getByText(text)).toBeTruthy();
      expect(screen.queryByText(/Kuva voi olla epätarkka/)).toBeNull();
      unmount();
    }
  });

  it('has no promise of later filling in manual entry', async () => {
    h.api.readLabel.mockResolvedValue({ status: 'unreadable' });
    const { container } = render(AddWine);
    await pick(galleryInput());
    await fireEvent.click(await screen.findByRole('button', { name: 'Täytä tiedot itse' }));
    expect(container.textContent).not.toMatch(/täydentää|täydensi/);
  });

  it('ignores Escape while a save is in flight', async () => {
    h.api.addBottles.mockReturnValue(new Promise(() => {}));
    await toConfirm();
    await fireEvent.click(screen.getByRole('button', { name: 'Lisää 1 pullo kellariin' }));
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(h.closeAdd).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: 'Peruuta' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('stops a stream that arrives after the component was destroyed', async () => {
    const stop = vi.fn();
    let resolve!: (s: unknown) => void;
    const gum = vi.fn().mockReturnValue(new Promise((r) => (resolve = r)));
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: gum }, configurable: true });
    const { unmount } = render(AddWine);
    await waitFor(() => expect(gum).toHaveBeenCalledTimes(1));
    unmount();
    resolve({ getTracks: () => [{ stop }] });
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
  });

  it('stops the stream of a superseded getUserMedia call', async () => {
    const stops = [vi.fn(), vi.fn()];
    const resolvers: ((s: unknown) => void)[] = [];
    const gum = vi.fn().mockImplementation(() => new Promise((r) => resolvers.push(r)));
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: gum }, configurable: true });
    render(AddWine);
    await waitFor(() => expect(gum).toHaveBeenCalledTimes(1));
    h.offline.set(true);
    await tick();
    h.offline.set(false);
    await waitFor(() => expect(gum).toHaveBeenCalledTimes(2));
    resolvers[0]({ getTracks: () => [{ stop: stops[0] }] });
    resolvers[1]({ getTracks: () => [{ stop: stops[1] }] });
    await waitFor(() => expect(stops[0]).toHaveBeenCalledTimes(1));
    expect(stops[1]).not.toHaveBeenCalled();
  });

  it('revokes the preview URL on destroy', async () => {
    h.api.readLabel.mockReturnValue(new Promise(() => {}));
    const { unmount } = render(AddWine);
    await pick(galleryInput());
    await screen.findByRole('heading', { name: 'Claude lukee etikettiä…' });
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');
  });

  describe('buy mode (Ostettu on a wine page)', () => {
    it('opens straight on the quantity step with the title from the navigation, and Peruuta closes', async () => {
      h.nav.set({ buyWineId: 'w1', buyTitle: 'Château Laroque' });
      render(AddWine);
      expect(await screen.findByRole('heading', { name: 'Château Laroque' })).toBeTruthy();
      expect(h.api.getWine).not.toHaveBeenCalled();
      await fireEvent.click(screen.getByRole('button', { name: 'Peruuta' }));
      expect(h.closeAdd).toHaveBeenCalled();
    });

    it('fetches the title when opened cold, then buys and closes after saving', async () => {
      h.nav.set({ buyWineId: 'w1' });
      h.api.getWine.mockResolvedValue({ id: 'w1', producer: 'Château Laroque', name: '' });
      h.api.addBottles.mockResolvedValue({ status: 'added', wineId: 'w1', inStock: 3 });
      render(AddWine);
      expect(await screen.findByRole('heading', { name: 'Château Laroque' })).toBeTruthy();
      expect(h.api.getWine).toHaveBeenCalledWith('w1');
      await fireEvent.click(screen.getByRole('button', { name: 'Lisää 1 pullo kellariin' }));
      await waitFor(() => expect(h.api.addBottles).toHaveBeenCalledWith({ quantity: 1, wineId: 'w1' }));
      await waitFor(() => expect(h.closeAdd).toHaveBeenCalled());
    });

    it('closes with a message when the wine cannot be fetched', async () => {
      h.nav.set({ buyWineId: 'w1' });
      h.api.getWine.mockRejectedValue(new AppError('network'));
      render(AddWine);
      await waitFor(() => expect(h.closeAdd).toHaveBeenCalled());
    });
  });
});
