import { fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import type { Writable } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

import Pairing, { shouldFollow } from './Pairing.svelte';

import { QUESTIONS } from '../lib/pairingWords';
import { startAsk, takeAskOrigin } from '../lib/askOpen';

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
      const vv = Object.assign(new EventTarget(), { height: window.innerHeight });
      Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
      return { resize: (h: number) => { vv.height = h; vv.dispatchEvent(new Event('resize')); } };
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
