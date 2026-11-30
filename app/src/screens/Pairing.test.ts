import { fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import type { Writable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { demo, none, worst } from '../fixtures/pairing';
import { cardName } from '../lib/pairingWords';
import type { Turn, TurnError } from '../stores/pairing';

const h = vi.hoisted(() => ({
  chat: null as unknown as Writable<{ turns: Turn[]; busy: boolean }>,
  offline: null as unknown as Writable<boolean>,
  send: vi.fn(),
  retry: vi.fn(),
  reset: vi.fn(),
  back: vi.fn(),
  openWine: vi.fn(),
}));
vi.mock('../stores/pairing', async () => {
  const { writable } = await import('svelte/store');
  h.chat = writable({ turns: [], busy: false });
  return { MAX_QUESTION: 500, pairing: { chat: { subscribe: h.chat.subscribe }, send: h.send, retry: h.retry, reset: h.reset } };
});
vi.mock('../stores/wines', async () => {
  const { writable } = await import('svelte/store');
  h.offline = writable(false);
  return { offline: { subscribe: h.offline.subscribe } };
});
vi.mock('../stores/nav', () => ({ back: h.back, openWine: h.openWine }));

import Pairing from './Pairing.svelte';

const QUESTIONS = ['Mitä grilliruoalle?', 'Mikä pitäisi juoda pian?', 'Kevyt viini alkuillaksi', 'Jotain juhlavaa lauantaille'];

let nextId = 1;
function turn(over: Partial<Turn> = {}): Turn {
  return {
    id: nextId++, question: demo.question, status: null, text: '', cards: null, followUps: [], error: null, busy: false,
    ...over,
  };
}
const finished = (set = demo, over: Partial<Turn> = {}) => turn({
  question: set.question, status: { text: 'Kävin läpi 62 viiniä, joista 4 tarkemmin', more: '', done: true },
  text: set.answer, cards: set.cards, followUps: set.followUps, ...over,
});
const failed = (error: TurnError, over: Partial<Turn> = {}) => turn({ error, ...over });
function setTurns(turns: Turn[]) {
  h.chat.set({ turns, busy: turns.some((t) => t.busy) });
}
const field = () => screen.getByRole('textbox', { name: 'Viesti' }) as HTMLTextAreaElement;
const sendButton = () => screen.getByRole('button', { name: 'Lähetä' }) as HTMLButtonElement;

describe('Pairing screen', () => {
  beforeEach(() => {
    for (const f of [h.send, h.retry, h.reset, h.back, h.openWine]) f.mockReset();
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
      setTurns([finished(worst)]);
      const { container } = render(Pairing);
      expect(container.textContent).not.toMatch(/undefined|null|NaN/);
      expect(screen.getByText(worst.question)).toBeTruthy();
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

    it('only the last turn can be retried (retry repeats the last question)', () => {
      setTurns([failed('chat_cut'), finished()]);
      render(Pairing);
      expect(screen.getByText('Yhteys katkesi kesken vastauksen.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Yritä uudelleen' })).toBeNull();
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
