import { fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { get, type Writable } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { demo, none, photoAsked, photoOnly, SENT_PHOTO, worst } from '../fixtures/pairing';
import { cardName } from '../lib/pairingWords';
import type { Turn, TurnError } from '../stores/pairing';
import { dismiss, toast } from '../stores/toast';

const h = vi.hoisted(() => ({
  chat: null as unknown as Writable<{ turns: Turn[]; busy: boolean; photosLeft: number }>,
  offline: null as unknown as Writable<boolean>,
  send: vi.fn(),
  retry: vi.fn(),
  reset: vi.fn(),
  back: vi.fn(),
  openWine: vi.fn(),
  chatPhoto: vi.fn(),
  createUrl: vi.fn(),
  revokeUrl: vi.fn(),
}));
vi.mock('../stores/pairing', async () => {
  const { writable } = await import('svelte/store');
  h.chat = writable({ turns: [], busy: false, photosLeft: 4 });
  return { MAX_QUESTION: 500, pairing: { chat: { subscribe: h.chat.subscribe }, send: h.send, retry: h.retry, reset: h.reset } };
});
vi.mock('../stores/wines', async () => {
  const { writable } = await import('svelte/store');
  h.offline = writable(false);
  return { offline: { subscribe: h.offline.subscribe } };
});
vi.mock('../stores/nav', () => ({ back: h.back, openWine: h.openWine }));
vi.mock('../lib/image', () => ({ chatPhoto: h.chatPhoto }));
// jsdom has no object URLs.
Object.assign(URL, { createObjectURL: h.createUrl, revokeObjectURL: h.revokeUrl });

import Pairing, { shouldFollow } from './Pairing.svelte';

import { QUESTIONS } from '../lib/pairingWords';
import { startAsk, takeAskOrigin } from '../lib/askOpen';

let nextId = 1;
function turn(over: Partial<Turn> = {}): Turn {
  return {
    id: nextId++, question: demo.question, photo: null, status: null, text: '', cards: null, followUps: [], error: null, busy: false,
    ...over,
  };
}
const finished = (set = demo, over: Partial<Turn> = {}) => turn({
  question: set.question, status: { text: 'Kävin läpi 62 viiniä, joista 4 tarkemmin', more: '', done: true },
  text: set.answer, cards: set.cards, followUps: set.followUps, ...over,
});
const failed = (error: TurnError, over: Partial<Turn> = {}) => turn({ error, ...over });
function setTurns(turns: Turn[], photosLeft = 4) {
  h.chat.set({ turns, busy: turns.some((t) => t.busy), photosLeft });
}
const field = () => screen.getByRole('textbox', { name: 'Viesti' }) as HTMLTextAreaElement;
const sendButton = () => screen.getByRole('button', { name: 'Lähetä' }) as HTMLButtonElement;
const photoButton = () => screen.getByRole('button', { name: 'Lisää kuva' }) as HTMLButtonElement;
const picker = (c: HTMLElement) => c.querySelector('input.pick') as HTMLInputElement;
const preview = (c: HTMLElement) => c.querySelector('.attached img') as HTMLImageElement | null;
/** A sent photo as the store keeps it. */
const sent = (url = SENT_PHOTO) => ({ blob: new Blob(['jpeg'], { type: 'image/jpeg' }), url });
/** Lets every queued microtask (and so every stand-in animation) finish. */
const settle = () => new Promise((r) => setTimeout(r));
/** Calls to Element.prototype.animate made while `run` goes on: the element and its keyframes and options. */
async function animations(run: () => Promise<void>) {
  const animate = vi.spyOn(Element.prototype, 'animate');
  try {
    await run();
    return animate.mock.calls.map((call, n) => ({
      el: animate.mock.contexts[n] as Element,
      frames: call[0] as Keyframe[],
      options: call[1] as KeyframeAnimationOptions,
    }));
  } finally {
    animate.mockRestore();
  }
}

describe('Pairing screen', () => {
  beforeEach(() => {
    for (const f of [h.send, h.retry, h.reset, h.back, h.openWine, h.chatPhoto, h.createUrl, h.revokeUrl]) f.mockReset();
    let made = 0;
    h.createUrl.mockImplementation(() => `blob:preview-${++made}`);
    h.send.mockResolvedValue(undefined);
    h.retry.mockResolvedValue(undefined);
    h.offline.set(false);
    setTurns([]);
  });

  describe('the start state', () => {
    it('shows the heading, the help line and the four ready-made questions', () => {
      render(Pairing);
      expect(screen.getByRole('heading', { level: 1, name: 'Mitä avataan tänään?' })).toBeTruthy();
      expect(screen.getByText('Kerro, mitä on ruokana tai millainen ilta on tulossa. Ehdotan pulloja omasta kellaristanne.')).toBeTruthy();
      for (const q of QUESTIONS) expect(screen.getByRole('button', { name: q })).toBeTruthy();
      expect(field().placeholder).toBe('Mitä on ruokana?');
      expect(screen.queryByRole('button', { name: 'Uusi keskustelu' })).toBeNull();
    });

    it('sends a ready-made question when tapped', async () => {
      render(Pairing);
      await fireEvent.click(screen.getByRole('button', { name: 'Kevyt viini alkuillaksi' }));
      expect(h.send).toHaveBeenCalledWith('Kevyt viini alkuillaksi');
    });

    it('goes back to Tänään', async () => {
      render(Pairing);
      await fireEvent.click(screen.getByRole('button', { name: 'Tänään' }));
      expect(h.back).toHaveBeenCalledTimes(1);
    });
  });

  describe('the message field', () => {
    it('takes the focus over when it was opened from the Tänään field', async () => {
      startAsk(document.createElement('button'), { focus: true });
      takeAskOrigin();
      render(Pairing);
      await tick();
      expect(document.activeElement).toBe(field());
    });

    it('leaves the focus alone when opened another way', async () => {
      render(Pairing);
      await tick();
      expect(document.activeElement).not.toBe(field());
    });

    it('takes at most 500 characters and sends nothing while empty', async () => {
      render(Pairing);
      expect(field().maxLength).toBe(500);
      expect(sendButton().disabled).toBe(true);
      await fireEvent.input(field(), { target: { value: '   ' } });
      expect(sendButton().disabled).toBe(true);
      await fireEvent.keyDown(field(), { key: 'Enter' });
      expect(h.send).not.toHaveBeenCalled();
    });

    it('sends with the button and empties the field', async () => {
      render(Pairing);
      await fireEvent.input(field(), { target: { value: 'Lohta uunissa' } });
      expect(sendButton().disabled).toBe(false);
      await fireEvent.click(sendButton());
      expect(h.send).toHaveBeenCalledWith('Lohta uunissa');
      expect(field().value).toBe('');
    });

    it('sends with Enter, and Shift+Enter does not send', async () => {
      render(Pairing);
      await fireEvent.input(field(), { target: { value: 'Lohta uunissa' } });
      await fireEvent.keyDown(field(), { key: 'Enter', shiftKey: true });
      expect(h.send).not.toHaveBeenCalled();
      await fireEvent.keyDown(field(), { key: 'Enter' });
      expect(h.send).toHaveBeenCalledWith('Lohta uunissa');
    });

    it('keeps send disabled while an answer is being written', async () => {
      setTurns([turn({ busy: true })]);
      render(Pairing);
      await fireEvent.input(field(), { target: { value: 'Entä valkoinen?' } });
      expect(field().disabled).toBe(false);
      expect(sendButton().disabled).toBe(true);
      await fireEvent.keyDown(field(), { key: 'Enter' });
      expect(h.send).not.toHaveBeenCalled();
    });

    it('says "Kysy lisää" once there is a turn', () => {
      setTurns([finished()]);
      render(Pairing);
      expect(field().placeholder).toBe('Kysy lisää');
    });
  });

  describe('turns', () => {
    it('a busy turn shows the question and the status text, and no cards', () => {
      setTurns([turn({ busy: true, status: { text: 'Katson tarkemmin: Beaucastel, Riscal', more: '+2', done: false } })]);
      const { container } = render(Pairing);
      expect(screen.getByText(demo.question)).toBeTruthy();
      expect(container.querySelector('.status')!.textContent).toContain('Katson tarkemmin: Beaucastel, Riscal');
      expect(container.querySelector('.status')!.textContent).toContain('+2');
      expect(container.querySelectorAll('.card')).toHaveLength(0);
      expect(screen.queryByRole('button', { name: 'Uusi keskustelu' })).toBeTruthy();
    });

    it('a finished turn shows its text, cards and follow-ups; a follow-up sends itself', async () => {
      setTurns([finished()]);
      const { container } = render(Pairing);
      expect(screen.getByText(demo.answer)).toBeTruthy();
      expect(container.querySelector('.status')!.textContent).toContain('Kävin läpi 62 viiniä, joista 4 tarkemmin');
      for (const c of demo.cards) expect(screen.getByRole('button', { name: cardName(c) })).toBeTruthy();
      for (const f of demo.followUps) expect(screen.getByRole('button', { name: f })).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: 'Entä valkoinen?' }));
      expect(h.send).toHaveBeenCalledWith('Entä valkoinen?');
    });

    it('a card opens its wine', async () => {
      setTurns([finished()]);
      render(Pairing);
      await fireEvent.click(screen.getByRole('button', { name: cardName(demo.cards[1]) }));
      expect(h.openWine).toHaveBeenCalledWith('riscal');
    });

    it('a turn with no cards shows the text only', () => {
      setTurns([finished(none)]);
      const { container } = render(Pairing);
      expect(screen.getByText(none.answer)).toBeTruthy();
      expect(container.querySelectorAll('.card')).toHaveLength(0);
      expect(screen.getByRole('button', { name: 'Näytä kuohuvat' })).toBeTruthy();
    });

    it('shows follow-ups only for the last turn, and none while it is busy', () => {
      setTurns([finished(demo), finished(worst)]);
      const first = render(Pairing);
      expect(screen.queryByRole('button', { name: 'Jotain kevyempää' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Entä jälkiruoka?' })).toBeTruthy();
      first.unmount();
      setTurns([finished(demo), turn({ busy: true })]);
      render(Pairing);
      expect(screen.queryByRole('button', { name: 'Jotain kevyempää' })).toBeNull();
    });

    it('renders the worst data set without undefined, null or NaN', () => {
      setTurns([finished(worst), finished(photoAsked, { photo: sent() }), finished(photoOnly, { photo: sent() })]);
      const { container } = render(Pairing);
      expect(container.textContent).not.toMatch(/undefined|null|NaN/);
      expect(screen.getByText(worst.question)).toBeTruthy();
      expect(screen.getByText(photoAsked.question)).toBeTruthy();
      expect(screen.getAllByRole('img', { name: 'Lähettämäsi kuva' })).toHaveLength(2);
    });

    it('a turn with a photo and text shows the photo, then the text', () => {
      setTurns([finished(photoAsked, { photo: sent() })]);
      const { container } = render(Pairing);
      const me = container.querySelector('.me')!;
      expect(me.classList.contains('shot')).toBe(true);
      const img = me.firstElementChild as HTMLImageElement;
      expect(img.matches('img.pic')).toBe(true);
      expect(img.alt).toBe('Lähettämäsi kuva');
      expect(img.getAttribute('src')).toBe(SENT_PHOTO);
      expect(img.nextElementSibling!.textContent).toBe(photoAsked.question);
    });

    it('a turn with a photo alone shows only the photo, with no empty text', () => {
      setTurns([finished(photoOnly, { photo: sent() })]);
      const { container } = render(Pairing);
      const me = container.querySelector('.me')!;
      expect(me.children).toHaveLength(1);
      expect(me.firstElementChild!.matches('img.pic')).toBe(true);
      expect(me.textContent).toBe('');
    });

    it('a turn without a photo shows its question as before', () => {
      setTurns([finished()]);
      const { container } = render(Pairing);
      const me = container.querySelector('.me')!;
      expect(me.classList.contains('shot')).toBe(false);
      expect(me.children).toHaveLength(0);
      expect(me.textContent).toBe(demo.question);
    });

    it('renders server text as plain text, never as markup', () => {
      setTurns([finished(demo, { text: '<img src=x onerror=alert(1)>', followUps: ['<b>x</b>'] })]);
      const { container } = render(Pairing);
      expect(container.querySelector('img[src="x"], .chips b')).toBeNull();
      expect(screen.getByRole('button', { name: '<b>x</b>' })).toBeTruthy();
      expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    });

    it('"Uusi keskustelu" starts over', async () => {
      setTurns([finished()]);
      render(Pairing);
      await fireEvent.click(screen.getByRole('button', { name: 'Uusi keskustelu' }));
      expect(h.reset).toHaveBeenCalledTimes(1);
    });

    it('"Uusi keskustelu" also clears unsent text in the field', async () => {
      setTurns([finished()]);
      render(Pairing);
      await fireEvent.input(field(), { target: { value: 'Entä huomenna?' } });
      expect(field().value).toBe('Entä huomenna?');
      await fireEvent.click(screen.getByRole('button', { name: 'Uusi keskustelu' }));
      expect(field().value).toBe('');
      expect(sendButton().disabled).toBe(true);
    });
  });

  describe('a photo', () => {
    const live = (c: HTMLElement) => c.querySelector('.sr[aria-live="polite"]') as HTMLElement;
    const FULL = 'Yhteen keskusteluun mahtuu neljä kuvaa. Aloita uusi keskustelu, niin voit lähettää lisää.';
    /** The four-photo line above the row, or null. */
    const full = (c: HTMLElement) => c.querySelector('.composer .photo-full');
    const prepared = new Blob(['prepared'], { type: 'image/jpeg' });
    const file = (name = 'IMG_0001.HEIC') => new File(['raw'], name, { type: 'image/heic' });
    /** Chooses `f` in the photo chooser and lets the photo be prepared. */
    async function choose(c: HTMLElement, f = file()) {
      await fireEvent.change(picker(c), { target: { files: [f] } });
      await settle();
    }
    beforeEach(() => h.chatPhoto.mockResolvedValue(prepared));
    afterEach(() => dismiss());

    it('the field has a photo button that opens the photo chooser (no camera-only capture)', async () => {
      const { container } = render(Pairing);
      expect(container.querySelector('.composer')!.contains(photoButton())).toBe(true);
      const input = picker(container);
      expect(input.type).toBe('file');
      expect(input.accept).toBe('image/*');
      expect(input.hasAttribute('capture')).toBe(false);
      const open = vi.spyOn(input, 'click');
      await fireEvent.click(photoButton());
      expect(open).toHaveBeenCalledTimes(1);
    });

    it('a chosen photo is prepared and shown above the field, ready to send without text', async () => {
      const { container } = render(Pairing);
      const f = file();
      await choose(container, f);
      expect(h.chatPhoto).toHaveBeenCalledWith(f);
      expect(h.createUrl).toHaveBeenCalledWith(prepared);
      expect(preview(container)!.getAttribute('src')).toBe('blob:preview-1');
      expect(preview(container)!.alt).toBe('Lisätty kuva'); // named for screen readers
      expect(screen.getByRole('button', { name: 'Poista kuva' })).toBeTruthy();
      expect(field().placeholder).toBe('Kysymys kuvasta (ei pakollinen)');
      expect(sendButton().disabled).toBe(false);
      expect(live(container).textContent).toBe('Kuva lisätty');
    });

    it('sends the prepared photo with the text, then empties the field and the preview', async () => {
      const { container } = render(Pairing);
      await choose(container);
      await fireEvent.input(field(), { target: { value: 'Mitä juustoa tälle?' } });
      await fireEvent.click(sendButton());
      expect(h.send).toHaveBeenCalledWith('Mitä juustoa tälle?', prepared);
      expect(field().value).toBe('');
      expect(preview(container)).toBeNull();
      expect(h.revokeUrl).toHaveBeenCalledWith('blob:preview-1');
      expect(field().placeholder).toBe('Mitä on ruokana?');
    });

    it('Enter sends the photo with the text too', async () => {
      const { container } = render(Pairing);
      await choose(container);
      await fireEvent.input(field(), { target: { value: 'Mitä juustoa tälle?' } });
      await fireEvent.keyDown(field(), { key: 'Enter' });
      expect(h.send).toHaveBeenCalledWith('Mitä juustoa tälle?', prepared);
      expect(preview(container)).toBeNull();
    });

    it('sends a photo alone with an empty question', async () => {
      const { container } = render(Pairing);
      await choose(container);
      await fireEvent.click(sendButton());
      expect(h.send).toHaveBeenCalledWith('', prepared);
    });

    it('"Poista kuva" removes the photo and returns to the text field', async () => {
      const { container } = render(Pairing);
      await choose(container);
      await fireEvent.click(screen.getByRole('button', { name: 'Poista kuva' }));
      await settle();
      expect(preview(container)).toBeNull();
      expect(h.revokeUrl).toHaveBeenCalledWith('blob:preview-1');
      expect(document.activeElement).toBe(field());
      expect(live(container).textContent).toBe('Kuva poistettu');
      expect(sendButton().disabled).toBe(true);
      expect(field().placeholder).toBe('Mitä on ruokana?');
    });

    it('"Poista kuva" also drops a photo that is still being prepared', async () => {
      const { container } = render(Pairing);
      await choose(container);
      let finish!: (b: Blob) => void;
      h.chatPhoto.mockReturnValueOnce(new Promise<Blob>((r) => (finish = r)));
      await fireEvent.change(picker(container), { target: { files: [file('IMG_0002.HEIC')] } });
      await fireEvent.click(screen.getByRole('button', { name: 'Poista kuva' }));
      finish(new Blob(['second'], { type: 'image/jpeg' }));
      await settle();
      expect(preview(container)).toBeNull();
      expect(h.createUrl).toHaveBeenCalledTimes(1);
      expect(sendButton().disabled).toBe(true);
    });

    it('while a photo is being prepared its place shows a shimmer and nothing sends; once ready the text goes with it', async () => {
      const { container } = render(Pairing);
      await fireEvent.input(field(), { target: { value: 'Mitä juustoa tälle?' } });
      let finish!: (b: Blob) => void;
      h.chatPhoto.mockReturnValueOnce(new Promise<Blob>((r) => (finish = r)));
      await fireEvent.change(picker(container), { target: { files: [file()] } });
      await settle();
      const tile = container.querySelector('.attached');
      expect(tile).toBeTruthy();
      expect(tile!.querySelector('.sh')).toBeTruthy();
      expect(preview(container)).toBeNull();
      expect(screen.getByRole('button', { name: 'Poista kuva' })).toBeTruthy();
      expect(sendButton().disabled).toBe(true);
      await fireEvent.click(sendButton());
      await fireEvent.keyDown(field(), { key: 'Enter' });
      expect(h.send).not.toHaveBeenCalled();
      expect(field().value).toBe('Mitä juustoa tälle?');
      finish(prepared);
      await settle();
      expect(container.querySelector('.attached .sh')).toBeNull();
      expect(preview(container)!.getAttribute('src')).toBe('blob:preview-1');
      expect(sendButton().disabled).toBe(false);
      await fireEvent.click(sendButton());
      expect(h.send).toHaveBeenCalledWith('Mitä juustoa tälle?', prepared);
    });

    it('"Poista kuva" while the first photo is being prepared cancels it: nothing is attached', async () => {
      const { container } = render(Pairing);
      let finish!: (b: Blob) => void;
      h.chatPhoto.mockReturnValueOnce(new Promise<Blob>((r) => (finish = r)));
      await fireEvent.change(picker(container), { target: { files: [file()] } });
      await settle();
      await fireEvent.click(screen.getByRole('button', { name: 'Poista kuva' }));
      await settle();
      expect(container.querySelector('.attached')).toBeNull();
      finish(prepared);
      await settle();
      expect(container.querySelector('.attached')).toBeNull();
      expect(h.createUrl).not.toHaveBeenCalled();
      expect(live(container).textContent).toBe('Kuva poistettu');
      await fireEvent.input(field(), { target: { value: 'Entä valkoinen?' } });
      expect(sendButton().disabled).toBe(false);
      await fireEvent.click(sendButton());
      expect(h.send).toHaveBeenCalledWith('Entä valkoinen?');
    });

    it('a photo that cannot be read ends the wait: the text can be sent again', async () => {
      const { container } = render(Pairing);
      await fireEvent.input(field(), { target: { value: 'Entä valkoinen?' } });
      let fail!: (e: Error) => void;
      h.chatPhoto.mockReturnValueOnce(new Promise<Blob>((_, r) => (fail = r)));
      await fireEvent.change(picker(container), { target: { files: [file()] } });
      await settle();
      expect(sendButton().disabled).toBe(true);
      fail(new Error('not an image'));
      await settle();
      expect(container.querySelector('.attached')).toBeNull();
      expect(screen.getByRole('alert').textContent).toBe('Kuvaa ei voitu lukea. Kokeile toista kuvaa.');
      expect(sendButton().disabled).toBe(false);
    });

    it('a second photo replaces the first', async () => {
      const second = new Blob(['second'], { type: 'image/jpeg' });
      const { container } = render(Pairing);
      await choose(container);
      h.chatPhoto.mockResolvedValue(second);
      await choose(container, file('IMG_0002.HEIC'));
      expect(container.querySelectorAll('.attached')).toHaveLength(1);
      expect(preview(container)!.getAttribute('src')).toBe('blob:preview-2');
      expect(h.revokeUrl).toHaveBeenCalledWith('blob:preview-1');
      await fireEvent.click(sendButton());
      expect(h.send).toHaveBeenCalledWith('', second);
    });

    it('a file that is not a readable photo says so and attaches nothing; the next good one clears it', async () => {
      h.chatPhoto.mockRejectedValueOnce(new Error('not an image'));
      const { container } = render(Pairing);
      await choose(container, new File(['%PDF'], 'lasku.pdf', { type: 'application/pdf' }));
      expect(screen.getByRole('alert').textContent).toBe('Kuvaa ei voitu lukea. Kokeile toista kuvaa.');
      expect(preview(container)).toBeNull();
      expect(h.createUrl).not.toHaveBeenCalled();
      expect(sendButton().disabled).toBe(true);
      await choose(container);
      expect(screen.queryByRole('alert')).toBeNull();
      expect(preview(container)).toBeTruthy();
    });

    it('empties the chooser after each choice, so the same photo can be chosen again', async () => {
      const { container } = render(Pairing);
      const input = picker(container);
      let value = 'C:\\fakepath\\IMG_0001.HEIC';
      Object.defineProperty(input, 'value', { configurable: true, get: () => value, set: (v: string) => (value = v) });
      await choose(container);
      expect(input.value).toBe('');
      value = 'C:\\fakepath\\IMG_0001.HEIC';
      h.chatPhoto.mockRejectedValueOnce(new Error('not an image'));
      await choose(container);
      expect(input.value).toBe('');
    });

    it('with four photos in the conversation the button is dimmed and says why; text still sends', async () => {
      setTurns([finished()], 0);
      const { container } = render(Pairing);
      const open = vi.spyOn(picker(container), 'click');
      expect(photoButton().getAttribute('aria-disabled')).toBe('true');
      expect(photoButton().disabled).toBe(false); // still focusable
      await fireEvent.click(photoButton());
      expect(open).not.toHaveBeenCalled();
      expect(full(container)!.textContent).toBe(FULL);
      expect(full(container)!.classList.contains('photo-error')).toBe(true);
      // read aloud through the screen's one polite region; the line itself is not a second live region
      expect(full(container)!.hasAttribute('role')).toBe(false);
      expect(live(container).textContent).toBe(FULL);
      expect(get(toast)).toBeNull();
      await fireEvent.input(field(), { target: { value: 'Entä valkoinen?' } });
      expect(full(container)).toBeNull(); // typing is the next step, so the line goes
      await fireEvent.click(sendButton());
      expect(h.send).toHaveBeenCalledWith('Entä valkoinen?');
    });

    it('the four-photo line sits above the row and goes with a send or "Uusi keskustelu"', async () => {
      setTurns([finished()], 0);
      const { container } = render(Pairing);
      await fireEvent.input(field(), { target: { value: 'Kiitos!' } });
      await fireEvent.click(photoButton());
      const line = full(container)!;
      expect(line.nextElementSibling!.classList.contains('row')).toBe(true);
      await fireEvent.keyDown(field(), { key: 'Enter' });
      expect(h.send).toHaveBeenCalledWith('Kiitos!');
      expect(full(container)).toBeNull();
      await fireEvent.click(photoButton());
      expect(full(container)).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: 'Uusi keskustelu' }));
      expect(full(container)).toBeNull();
    });

    it('a photo attached before the conversation filled up is kept, not lost, when it can no longer be sent', async () => {
      setTurns([finished()], 1);
      const { container } = render(Pairing);
      await choose(container);
      setTurns([finished()], 0);
      await tick();
      await fireEvent.click(sendButton());
      expect(h.send).not.toHaveBeenCalled();
      expect(full(container)!.textContent).toBe(FULL);
      expect(live(container).textContent).toBe(FULL);
      expect(get(toast)).toBeNull();
      expect(preview(container)).toBeTruthy();
    });

    it('offline the photo button is disabled', () => {
      h.offline.set(true);
      render(Pairing);
      expect(photoButton().disabled).toBe(true);
    });

    it('while an answer is being written a photo can already be attached; only sending waits', async () => {
      setTurns([turn({ busy: true })]);
      const { container } = render(Pairing);
      expect(photoButton().disabled).toBe(false);
      expect(photoButton().hasAttribute('aria-disabled')).toBe(false);
      await choose(container);
      expect(preview(container)).toBeTruthy();
      expect(sendButton().disabled).toBe(true);
      await fireEvent.keyDown(field(), { key: 'Enter' });
      expect(h.send).not.toHaveBeenCalled();
      expect(preview(container)).toBeTruthy();
    });

    it('"Uusi keskustelu" also drops an attached photo', async () => {
      setTurns([finished()]);
      const { container } = render(Pairing);
      await choose(container);
      await fireEvent.click(screen.getByRole('button', { name: 'Uusi keskustelu' }));
      expect(h.reset).toHaveBeenCalledTimes(1);
      expect(preview(container)).toBeNull();
      expect(h.revokeUrl).toHaveBeenCalledWith('blob:preview-1');
    });

    it('closing the chat lets go of the preview', async () => {
      const { container, unmount } = render(Pairing);
      await choose(container);
      unmount();
      expect(h.revokeUrl).toHaveBeenCalledWith('blob:preview-1');
    });

    it('the preview enters with the drift; with nothing attached nothing else enters', async () => {
      const { container } = render(Pairing);
      await settle();
      const calls = await animations(async () => {
        await choose(container);
      });
      // (Svelte may set the first frame with a separate, zero-length animation.)
      expect(new Set(calls.map((c) => c.el.className.split(' ')[0]))).toEqual(new Set(['attached']));
      expect(calls.flatMap((c) => c.frames).some((f) => String(f.transform).includes('translateY'))).toBe(true);
    });
  });

  describe('errors', () => {
    it('a lost connection keeps the text that arrived and offers "Yritä uudelleen"', async () => {
      setTurns([failed('chat_cut', { text: 'Picanhan rasvainen pinta' })]);
      render(Pairing);
      expect(screen.getByText('Picanhan rasvainen pinta')).toBeTruthy();
      expect(screen.getByText('Yhteys katkesi kesken vastauksen.')).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: 'Yritä uudelleen' }));
      expect(h.retry).toHaveBeenCalledTimes(1);
    });

    it('a turn that stopped shows no working dot on its status line', () => {
      setTurns([failed('chat_cut', { status: { text: 'Käyn läpi kellarin 62 viiniä', more: '', done: false } })]);
      const { container } = render(Pairing);
      expect(container.querySelector('.status')!.textContent).toContain('Käyn läpi kellarin 62 viiniä');
      expect(container.querySelector('.status .dot')).toBeNull();
    });

    it('a busy turn shows the working dot, a finished one the tick', () => {
      setTurns([finished(), turn({ busy: true, status: { text: 'Käyn läpi kellarin 62 viiniä', more: '', done: false } })]);
      const { container } = render(Pairing);
      const [done, working] = [...container.querySelectorAll('.status')];
      expect(done.querySelector('.chk')).toBeTruthy();
      expect(done.querySelector('.dot')).toBeNull();
      expect(working.querySelector('.dot')).toBeTruthy();
    });

    it('any other failure offers "Yritä uudelleen" too', async () => {
      setTurns([failed('chat_failed')]);
      render(Pairing);
      expect(screen.getByText('Vastausta ei saatu. Yritä uudelleen.')).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: 'Yritä uudelleen' }));
      expect(h.retry).toHaveBeenCalledTimes(1);
    });

    it('the daily limit shows its text and no retry', () => {
      setTurns([failed('chat_limit')]);
      render(Pairing);
      expect(screen.getByText('Tämän päivän kysymykset on käytetty. Uusia voi kysyä taas huomenna.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Yritä uudelleen' })).toBeNull();
    });

    it('a too long conversation shows its text and no retry', () => {
      setTurns([failed('chat_too_long')]);
      render(Pairing);
      expect(screen.getByText('Keskustelu on jo pitkä. Aloita uusi, niin jatketaan.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Yritä uudelleen' })).toBeNull();
    });

    it('a too long conversation offers "Aloita uusi keskustelu", which starts over like "Uusi keskustelu"', async () => {
      setTurns([finished(), failed('chat_too_long')]);
      render(Pairing);
      await fireEvent.input(field(), { target: { value: 'Entä huomenna?' } });
      await fireEvent.click(screen.getByRole('button', { name: 'Aloita uusi keskustelu' }));
      expect(h.reset).toHaveBeenCalledTimes(1);
      expect(field().value).toBe('');
    });

    it('the daily limit has no "Aloita uusi keskustelu"', () => {
      setTurns([failed('chat_limit')]);
      render(Pairing);
      expect(screen.queryByRole('button', { name: 'Aloita uusi keskustelu' })).toBeNull();
    });

    it('only the last turn can be retried (retry repeats the last question)', () => {
      setTurns([failed('chat_cut'), finished()]);
      render(Pairing);
      expect(screen.getByText('Yhteys katkesi kesken vastauksen.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Yritä uudelleen' })).toBeNull();
    });
  });

  describe('the wait', () => {
    const busy = (over: Partial<Turn> = {}) =>
      turn({ busy: true, status: { text: 'Käyn läpi kellarin 62 viiniä', more: '', done: false }, ...over });
    const hidden = (el: Element) => el.closest('[aria-hidden="true"]') !== null;

    it('a busy turn without text has three text placeholders and three card placeholders, all hidden from screen readers', () => {
      setTurns([busy()]);
      const { container } = render(Pairing);
      const lines = [...container.querySelectorAll('.ph-line')];
      const cards = [...container.querySelectorAll('.ph-card')];
      expect(lines).toHaveLength(3);
      expect(cards).toHaveLength(3);
      for (const el of [...lines, ...cards]) expect(hidden(el)).toBe(true);
    });

    it('the text placeholder goes when the first words arrive; the card placeholders stay', async () => {
      const t = busy();
      setTurns([t]);
      const { container } = render(Pairing);
      setTurns([{ ...t, text: 'Picanhan' }]);
      await vi.waitFor(() => expect(container.querySelectorAll('.ph-line')).toHaveLength(0));
      expect(screen.getByText('Picanhan')).toBeTruthy();
      expect(container.querySelectorAll('.ph-card')).toHaveLength(3);
    });

    it('when two cards arrive there are two cards and, once the third has faded, no placeholders', async () => {
      const t = busy({ text: demo.answer });
      setTurns([t]);
      const { container } = render(Pairing);
      setTurns([{ ...t, cards: demo.cards.slice(0, 2), followUps: demo.followUps }]);
      await tick();
      expect(container.querySelectorAll('.card')).toHaveLength(2);
      await vi.waitFor(() => expect(container.querySelectorAll('.ph-card')).toHaveLength(0));
      expect(container.querySelectorAll('.card')).toHaveLength(2);
    });

    it('a turn that ends without cards drops its placeholders', async () => {
      const t = busy({ text: none.answer });
      setTurns([t]);
      const { container } = render(Pairing);
      setTurns([{ ...t, cards: [], busy: false }]);
      await vi.waitFor(() => expect(container.querySelectorAll('.ph-card, .ph-line')).toHaveLength(0));
    });

    it('a finished turn shows no placeholders', () => {
      setTurns([finished()]);
      const { container } = render(Pairing);
      expect(container.querySelectorAll('.ph-card, .ph-line')).toHaveLength(0);
    });

    it('"Uusi keskustelu" while waiting removes the placeholders at once, without their fade', async () => {
      setTurns([busy()]);
      const { container } = render(Pairing);
      await settle(); // let the placeholders' fade-in finish first
      const animate = vi.spyOn(Element.prototype, 'animate');
      setTurns([]);
      await tick();
      const fades = animate.mock.calls.filter((_, n) => (animate.mock.contexts[n] as Element).classList.contains('ph-card'))
        .map((call) => call[1] as KeyframeAnimationOptions);
      animate.mockRestore();
      expect(fades.length).toBeGreaterThan(0);
      for (const o of fades) expect([o.duration, o.delay ?? 0]).toEqual([0, 0]);
      await vi.waitFor(() => expect(container.querySelectorAll('.ph-card')).toHaveLength(0));
    });

    it('the status line is a polite status region; the leaving text is hidden while it fades', async () => {
      const t = busy();
      setTurns([t]);
      render(Pairing);
      expect(screen.getByRole('status').textContent).toContain('Käyn läpi kellarin 62 viiniä');
      setTurns([{ ...t, status: { text: 'Katson tarkemmin: Beaucastel, Riscal', more: '+2', done: false } }]);
      await tick();
      const old = screen.getByRole('status').querySelector('[aria-hidden="true"] .lt');
      expect(old?.textContent).toBe('Käyn läpi kellarin 62 viiniä');
      await vi.waitFor(() => expect(screen.getByRole('status').textContent).not.toContain('Käyn läpi'));
      expect(screen.getByRole('status').textContent).toContain('Katson tarkemmin: Beaucastel, Riscal');
    });
  });

  describe('a wait that ends in an error', () => {
    it('puts the error box under the status line while the placeholders fade out of the flow, then nothing else', async () => {
      const t = turn({ busy: true, status: { text: 'Käyn läpi kellarin 62 viiniä', more: '', done: false } });
      setTurns([t]);
      const { container } = render(Pairing);
      setTurns([{ ...t, busy: false, error: 'chat_failed' }]);
      await tick();
      expect(container.querySelector('.err')).toBeTruthy();
      const leaving = [...container.querySelectorAll('.slot, .cards')] as HTMLElement[];
      expect(leaving).toHaveLength(2);
      for (const el of leaving) expect(el.style.position).toBe('absolute');
      await vi.waitFor(() => expect(container.querySelectorAll('.slot, .cards, .ph-card, .ph-line')).toHaveLength(0));
      expect(container.querySelector('.status')!.nextElementSibling!.classList.contains('err')).toBe(true);
    });

    it('a retry while they still fade brings them back into the flow', async () => {
      const t = turn({ busy: true, status: { text: 'Käyn läpi kellarin 62 viiniä', more: '', done: false } });
      setTurns([t]);
      const { container } = render(Pairing);
      await settle();
      // Animations that never end, so the fading blocks are still there to be taken back.
      const held = { cancel() {}, finish() {}, playState: 'running', currentTime: 0, onfinish: null, effect: null };
      const animate = vi.spyOn(Element.prototype, 'animate').mockImplementation(() => held as unknown as Animation);
      try {
        setTurns([{ ...t, busy: false, error: 'chat_failed' }]);
        await settle();
        const slot = container.querySelector('.slot') as HTMLElement;
        expect(slot.style.position).toBe('absolute');
        setTurns([{ ...t, status: null }]);
        await settle();
        expect(container.querySelector('.slot')).toBe(slot);
        expect(slot.style.position).toBe('');
        expect((container.querySelector('.cards') as HTMLElement).style.position).toBe('');
      } finally {
        animate.mockRestore();
      }
    });

    it('a turn that ends without cards and without an error lets them fade in the flow', async () => {
      const t = turn({ busy: true, text: none.answer });
      setTurns([t]);
      const { container } = render(Pairing);
      setTurns([{ ...t, cards: [], busy: false }]);
      await tick();
      expect((container.querySelector('.cards') as HTMLElement).style.position).toBe('');
    });
  });

  describe('entrances', () => {
    it('reopening the chat does not replay what is already there', async () => {
      setTurns([failed('chat_cut', { text: 'Picanhan rasvainen' }), finished(demo), finished(worst)]);
      const calls = await animations(async () => {
        render(Pairing);
        await settle();
      });
      const replayed = calls.filter((c) => c.el.closest('.me, .status, .slot, .cards, .err, .chips'));
      expect(replayed).toEqual([]);
    });

    it('a new turn and its answer still enter', async () => {
      setTurns([finished()]);
      const { container } = render(Pairing);
      await settle();
      const t = turn({ busy: true, status: { text: 'Käyn läpi kellarin 62 viiniä', more: '', done: false } });
      const calls = await animations(async () => {
        setTurns([finished(), t]);
        await settle();
        setTurns([finished(), { ...t, text: 'Picanhan', cards: demo.cards, followUps: demo.followUps, busy: false }]);
        await settle();
      });
      const moved = (sel: string) => calls.some((c) => c.el.matches(sel));
      expect(container.querySelectorAll('.me')).toHaveLength(2);
      for (const sel of ['.me', '.status', '.ph-card', '.land', '.chip', '.text']) expect(moved(sel), sel).toBe(true);
    });

    it('the first words show only after the text placeholder has faded (opacity only)', async () => {
      const t = turn({ busy: true });
      setTurns([t]);
      render(Pairing);
      await settle();
      const calls = await animations(async () => {
        setTurns([{ ...t, text: 'Picanhan' }]);
        await settle();
      });
      const text = calls.filter((c) => c.el.matches('.text'));
      // Svelte waits out a delay with an animation of that length before the fade itself.
      expect(text[0].options.duration).toBe(150);
      expect(text.flatMap((c) => c.frames).some((f) => 'transform' in f)).toBe(false);
      expect(text.flatMap((c) => c.frames).some((f) => Number(f.opacity) < 1)).toBe(true);
    });

    describe('with reduced motion', () => {
      const realMatchMedia = window.matchMedia;
      beforeEach(() => {
        window.matchMedia = vi.fn((q: string) => ({
          matches: q.includes('prefers-reduced-motion: reduce'),
          media: q,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        })) as unknown as typeof window.matchMedia;
      });
      afterEach(() => {
        window.matchMedia = realMatchMedia;
      });

      it('everything only fades: no keyframe moves or scales anything', async () => {
        setTurns([finished()]);
        render(Pairing);
        await settle();
        const t = turn({ busy: true, status: { text: 'Käyn läpi kellarin 62 viiniä', more: '', done: false } });
        const calls = await animations(async () => {
          setTurns([finished(), t]);
          await settle();
          setTurns([finished(), { ...t, status: { text: 'Katson tarkemmin: Beaucastel', more: '', done: false } }]);
          await settle();
          setTurns([finished(), { ...t, status: { text: 'Kävin läpi 62 viiniä', more: '', done: true }, text: 'Picanhan' }]);
          await settle();
          setTurns([finished(), { ...t, status: { text: 'Kävin läpi 62 viiniä', more: '', done: true }, text: 'Picanhan', cards: demo.cards, followUps: demo.followUps, busy: false }]);
          await settle();
        });
        expect(calls.some((c) => c.el.matches('.me'))).toBe(true);
        expect(calls.some((c) => c.el.matches('.land'))).toBe(true);
        const moving = calls.filter((c) => c.frames.some((f) => 'transform' in f));
        expect(moving.map((c) => c.el.className)).toEqual([]);
        // and no delay before the first words: they are there with the text
        expect(calls.some((c) => c.el.matches('.text'))).toBe(false);
      });

      it('the attached photo only fades in', async () => {
        h.chatPhoto.mockResolvedValue(new Blob(['prepared'], { type: 'image/jpeg' }));
        const { container } = render(Pairing);
        await settle();
        const calls = await animations(async () => {
          await fireEvent.change(picker(container), { target: { files: [new File(['raw'], 'a.jpg', { type: 'image/jpeg' })] } });
          await settle();
        });
        expect(calls.some((c) => c.el.matches('.attached'))).toBe(true);
        expect(calls.filter((c) => c.frames.some((f) => 'transform' in f))).toEqual([]);
      });
    });
  });

  describe('reading the answer aloud', () => {
    const live = (c: HTMLElement) => c.querySelector('.sr[aria-live="polite"]') as HTMLElement;

    it('the growing text is not a live region; the full answer is announced once the turn is done', async () => {
      const t = turn({ busy: true, text: 'Picanhan rasvainen' });
      setTurns([t]);
      const { container } = render(Pairing);
      expect(live(container).textContent).toBe('');
      expect(screen.getByText('Picanhan rasvainen').closest('[aria-live], [role="status"]')).toBeNull();
      setTurns([{ ...t, text: demo.answer }]);
      await tick();
      expect(live(container).textContent).toBe('');
      setTurns([{ ...t, text: demo.answer, cards: demo.cards, followUps: demo.followUps, busy: false }]);
      await tick();
      expect(live(container).textContent).toBe(demo.answer);
    });

    it('says it once: a later change does not repeat it, and a turn that was already done is not read', async () => {
      const t = turn({ busy: true, text: demo.answer });
      setTurns([t]);
      const first = render(Pairing);
      setTurns([{ ...t, busy: false }]);
      await tick();
      expect(live(first.container).textContent).toBe(demo.answer);
      setTurns([{ ...t, busy: false, followUps: ['Miksi?'] }]);
      await tick();
      expect(live(first.container).textContent).toBe(demo.answer);
      first.unmount();
      setTurns([finished()]);
      const second = render(Pairing);
      await tick();
      expect(live(second.container).textContent).toBe('');
    });

    it('a turn that fails says what arrived and the error', async () => {
      const t = turn({ busy: true, text: 'Picanhan rasvainen' });
      setTurns([t]);
      const { container } = render(Pairing);
      setTurns([{ ...t, busy: false, error: 'chat_cut' }]);
      await tick();
      expect(live(container).textContent).toBe('Picanhan rasvainen Yhteys katkesi kesken vastauksen.');
    });
  });

  describe('following the newest content', () => {
    // jsdom has no layout: the list's sizes are stubbed, and scrollTop keeps whatever is written to it.
    // The content is 1000 px high, and 100 px more once the second line is on screen.
    function sizes(c: HTMLElement, s: { top: number; client: number }) {
      const body = c.querySelector('.body') as HTMLElement;
      const height = () => (body.textContent!.includes('toinen rivi') ? 1100 : 1000);
      Object.defineProperty(body, 'scrollHeight', { configurable: true, get: height });
      Object.defineProperty(body, 'clientHeight', { configurable: true, get: () => s.client });
      Object.defineProperty(body, 'scrollTop', { configurable: true, get: () => s.top, set: (v: number) => (s.top = v) });
      return s;
    }

    it('follows new text while the view is at the end', async () => {
      const t = turn({ busy: true, text: 'Picanhan' });
      setTurns([t]);
      const { container } = render(Pairing);
      const s = sizes(container, { top: 500, client: 500 });
      setTurns([{ ...t, text: 'Picanhan, toinen rivi' }]);
      await tick();
      expect(s.top).toBe(1100);
    });

    it('follows when the view is less than 2rem from the end', async () => {
      const t = turn({ busy: true, text: 'Picanhan' });
      setTurns([t]);
      const { container } = render(Pairing);
      const s = sizes(container, { top: 480, client: 500 });
      setTurns([{ ...t, text: 'Picanhan, toinen rivi' }]);
      await tick();
      expect(s.top).toBe(1100);
    });

    it('stays put when the member has scrolled up', async () => {
      const t = turn({ busy: true, text: 'Picanhan' });
      setTurns([t]);
      const { container } = render(Pairing);
      const s = sizes(container, { top: 100, client: 500 });
      setTurns([{ ...t, text: 'Picanhan, toinen rivi' }]);
      await tick();
      expect(s.top).toBe(100);
    });

    it('sending always goes to the end', async () => {
      setTurns([finished()]);
      const { container } = render(Pairing);
      const s = sizes(container, { top: 100, client: 500 });
      await fireEvent.input(field(), { target: { value: 'Entä huomenna?' } });
      await fireEvent.click(sendButton());
      await tick();
      expect(s.top).toBe(1000);
    });

    it('"Yritä uudelleen" goes to the end too', async () => {
      setTurns([finished(), failed('chat_cut')]);
      const { container } = render(Pairing);
      const s = sizes(container, { top: 100, client: 500 });
      await fireEvent.click(screen.getByRole('button', { name: 'Yritä uudelleen' }));
      await tick();
      expect(h.retry).toHaveBeenCalledTimes(1);
      expect(s.top).toBe(1000);
    });

    describe('shouldFollow', () => {
      it('follows at the end and within the threshold', () => {
        expect(shouldFollow(500, 1000, 500, 32)).toBe(true);
        expect(shouldFollow(468, 1000, 500, 32)).toBe(true);
      });
      it('does not follow beyond the threshold', () => {
        expect(shouldFollow(467, 1000, 500, 32)).toBe(false);
        expect(shouldFollow(0, 1000, 500, 32)).toBe(false);
      });
      it('follows when everything fits in the view', () => {
        expect(shouldFollow(0, 400, 500, 32)).toBe(true);
      });
    });
  });

  describe('with the on-screen keyboard up', () => {
    const tight = (c: HTMLElement) => c.querySelector('.chat')!.classList.contains('keyboard');
    /** A visible area that can shrink, as it does on a phone when the keyboard opens. */
    function withViewport() {
      const vv = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 });
      Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
      return {
        resize: (h: number) => { vv.height = h; vv.dispatchEvent(new Event('resize')); },
        pan: (top: number) => { vv.offsetTop = top; vv.dispatchEvent(new Event('scroll')); },
      };
    }
    function touchDevice(coarse: boolean) {
      const real = window.matchMedia;
      window.matchMedia = vi.fn((q: string) => ({ matches: coarse && q.includes('coarse'), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
      return () => { window.matchMedia = real; };
    }
    afterEach(() => { Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true }); });

    it('the message field sits close above the keyboard, and goes back when the keyboard leaves', async () => {
      const vv = withViewport();
      const { container } = render(Pairing);
      expect(tight(container)).toBe(false);
      vv.resize(window.innerHeight - 336);
      await tick();
      expect(tight(container)).toBe(true);
      vv.resize(window.innerHeight);
      await tick();
      expect(tight(container)).toBe(false);
    });

    // Opened from Tänään the keyboard is already on its way up when the field takes the focus, so iOS does not
    // move the page to show the field: the chat itself has to end where the keyboard begins.
    it('opened from Tänään, the chat fills only the part of the screen the keyboard leaves visible', async () => {
      const vv = withViewport();
      startAsk(document.createElement('button'), { focus: true });
      const { container } = render(Pairing);
      const chat = container.querySelector<HTMLElement>('.chat')!;
      expect(document.activeElement).toBe(field());
      expect(chat.style.height).toBe('');
      vv.resize(404);
      await tick();
      expect([chat.style.top, chat.style.height]).toEqual(['0px', '404px']);
      vv.pan(60);
      await tick();
      expect([chat.style.top, chat.style.height]).toEqual(['60px', '404px']);
      await fireEvent.blur(field()); // the keyboard is leaving; its size is reported only once it has gone
      expect([chat.style.top, chat.style.height]).toEqual(['', '']);
    });

    // Left to itself, iOS scrolls the screen under the chat to show a tapped field: a strip of it shows above the
    // keyboard, and it jumps back when the chat closes.
    it('a tap on the field takes the focus without letting the browser scroll, and the chat makes room itself', async () => {
      const restore = touchDevice(true);
      try {
        const vv = withViewport();
        const { container } = render(Pairing);
        const chat = container.querySelector<HTMLElement>('.chat')!;
        const focus = vi.spyOn(field(), 'focus');
        expect(await fireEvent.mouseDown(field())).toBe(false); // the browser's own focus, which scrolls, is off
        expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
        expect(document.activeElement).toBe(field());
        vv.resize(404);
        await tick();
        expect([chat.style.top, chat.style.height]).toEqual(['0px', '404px']);
        expect(await fireEvent.mouseDown(field())).toBe(true); // already typing: a tap places the cursor as usual
      } finally { restore(); }
    });

    it('with a mouse, a click on the field is left to the browser', async () => {
      const restore = touchDevice(false);
      try {
        render(Pairing);
        expect(await fireEvent.mouseDown(field())).toBe(true);
      } finally { restore(); }
    });

    it('a field focused any other way is left to the browser, which moves the page to show it', async () => {
      const vv = withViewport();
      const { container } = render(Pairing);
      const chat = container.querySelector<HTMLElement>('.chat')!;
      await fireEvent.focus(field());
      vv.resize(404);
      await tick();
      expect([chat.style.top, chat.style.height]).toEqual(['', '']);
    });

    it('on a touch screen it tightens as soon as the field is tapped, before the keyboard has finished rising', async () => {
      const restore = touchDevice(true);
      try {
        const { container } = render(Pairing);
        await fireEvent.focus(field());
        expect(tight(container)).toBe(true);
        await fireEvent.blur(field());
        expect(tight(container)).toBe(false);
      } finally { restore(); }
    });

    it('with a mouse, focusing the field changes nothing', async () => {
      const restore = touchDevice(false);
      try {
        const { container } = render(Pairing);
        await fireEvent.focus(field());
        expect(tight(container)).toBe(false);
      } finally { restore(); }
    });
  });

  describe('offline', () => {
    it('disables the field and the questions and says the chat needs a connection', async () => {
      h.offline.set(true);
      render(Pairing);
      expect(field().disabled).toBe(true);
      expect(field().placeholder).toBe('Viiniapuri vaatii yhteyden.');
      expect(sendButton().disabled).toBe(true);
      for (const q of QUESTIONS) expect((screen.getByRole('button', { name: q }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('disables the retry', () => {
      h.offline.set(true);
      setTurns([finished(), failed('chat_cut')]);
      render(Pairing);
      expect((screen.getByRole('button', { name: 'Yritä uudelleen' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('hides the follow-ups of a finished turn that shows them online', async () => {
      setTurns([finished()]);
      render(Pairing);
      expect(screen.getByRole('button', { name: 'Entä valkoinen?' })).toBeTruthy();
      h.offline.set(true);
      await tick();
      expect(screen.queryByRole('button', { name: 'Entä valkoinen?' })).toBeNull();
    });

    it('comes back when the connection returns', async () => {
      h.offline.set(true);
      render(Pairing);
      h.offline.set(false);
      await Promise.resolve();
      expect(field().disabled).toBe(false);
      expect(field().placeholder).toBe('Mitä on ruokana?');
    });
  });
});
