import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../lib/errors';
import type { Candidate, WineDraft } from '../lib/types';

const h = vi.hoisted(() => ({
  api: { readLabel: vi.fn(), addBottles: vi.fn(), uploadLabel: vi.fn(), photoFromUrl: vi.fn(), undoLast: vi.fn(), getWine: vi.fn() },
  closeAdd: vi.fn(),
  refresh: vi.fn(),
  offline: { set: (_: boolean) => {} },
}));
vi.mock('../lib/supabase', () => ({ api: h.api }));
vi.mock('../lib/image', () => ({
  downscale: async (b: Blob) => b,
  crop: async (b: Blob) => b,
  frameBox: () => ({ x: 0.19, y: 0.2, w: 0.62, h: 0.6 }),
}));
vi.mock('../stores/nav', () => ({ closeAdd: h.closeAdd }));
vi.mock('../stores/wines', async () => {
  const { writable: w } = await import('svelte/store');
  const offline = w(false);
  h.offline.set = (v) => offline.set(v);
  return { wines: { refresh: h.refresh }, offline: { subscribe: offline.subscribe } };
});

import { dismiss } from '../stores/toast';
import AddWine from './AddWine.svelte';

const draft: WineDraft = { producer: 'Château Laroque', name: 'Grand Cru', vintage: 2019, color: 'red', region: 'Bordeaux' };
const cand: Candidate = { wine_id: 'w1', producer: 'Château Laroque', name: '', vintage: 2019, color: 'red', in_stock: 2 };
const read = (wine: Partial<WineDraft> = {}, candidates: Candidate[] = []) =>
  ({ status: 'read', wine: { ...draft, ...wine }, price: null, candidates });
const file = () => new File(['x'], 'l.jpg', { type: 'image/jpeg' });
const galleryInput = () => document.querySelector('input[type=file]:not([capture])') as HTMLInputElement;
const cameraInput = () => document.querySelector('input[type=file][capture]') as HTMLInputElement;
const pick = (input: HTMLInputElement) => fireEvent.change(input, { target: { files: [file()] } });

async function toConfirm(wine: Partial<WineDraft> = {}) {
  h.api.readLabel.mockResolvedValue(read(wine));
  const view = render(AddWine);
  await pick(galleryInput());
  await screen.findByRole('heading', { name: 'Uusi viini' });
  return view;
}

describe('AddWine', () => {
  beforeEach(() => {
    dismiss();
    Object.values(h.api).forEach((f) => f.mockReset());
    h.closeAdd.mockReset();
    h.refresh.mockReset().mockResolvedValue(undefined);
    h.offline.set(false);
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
    expect(await screen.findByRole('heading', { name: 'Tämä viini on jo kellarissa' })).toBeTruthy();
    expect(screen.getByText('Château Laroque 2019 · nyt 2 pulloa')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Lisää 1 pullo samaan viiniin' }));
    await waitFor(() => expect(h.closeAdd).toHaveBeenCalled());
    expect(h.api.addBottles).toHaveBeenCalledWith({ quantity: 1, wineId: 'w1' });
  });

  it('goes to the form from "Se on eri viini"', async () => {
    h.api.readLabel.mockResolvedValue(read({}, [cand]));
    render(AddWine);
    await pick(galleryInput());
    await fireEvent.click(await screen.findByRole('button', { name: 'Se on eri viini' }));
    expect(screen.getByRole('heading', { name: 'Uusi viini' })).toBeTruthy();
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
});
