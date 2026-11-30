import { derived, get, writable } from 'svelte/store';
import { detailsText, doneText, PHOTO_TEXT, scanText, SENDING_PHOTO_TEXT, WEB_TEXT } from '../lib/pairingWords';
import type { PairingCard, PairingEvent } from '../lib/types';
import { api as realApi } from '../lib/supabase';

/** The longest question the chat takes (the server's limit too). */
export const MAX_QUESTION = 500;

/** How many photos one conversation takes. */
export const MAX_PHOTOS = 4;

export type TurnError = 'chat_cut' | 'chat_limit' | 'chat_too_long' | 'chat_failed';

export interface Turn {
  id: number;
  question: string;
  /** The photo sent with the question; its url lives until `reset`. */
  photo: { blob: Blob; url: string } | null;
  /** What the assistant is doing, as display-ready text; null until the first status arrives. */
  status: { text: string; more: string; done: boolean } | null;
  text: string;
  /** null until `proposals` arrives. */
  cards: PairingCard[] | null;
  followUps: string[];
  error: TurnError | null;
  busy: boolean;
}

const ERRORS: Record<'limit' | 'too_long' | 'failed', TurnError> = {
  limit: 'chat_limit', too_long: 'chat_too_long', failed: 'chat_failed',
};

/**
 * The one pairing conversation: a list of turns, one request at a time. `reset` (and a new request) makes
 * everything a running request still delivers stale, so a late answer from an abandoned request is dropped.
 */
export function createPairing(
  api: { pairing: typeof realApi.pairing },
  urls = { create: (b: Blob) => URL.createObjectURL(b), revoke: (u: string) => URL.revokeObjectURL(u) },
) {
  const turns = writable<Turn[]>([]);
  let conversationId: string | null = null;
  let generation = 0;
  let controller: AbortController | null = null;
  let nextId = 1;

  const busy = () => get(turns).some((t) => t.busy);
  const photosUsed = (all: Turn[]) => all.filter((t) => t.photo !== null && t.error === null).length;
  const patch = (id: number, change: (t: Turn) => Partial<Turn>) =>
    turns.update((all) => all.map((t) => (t.id === id ? { ...t, ...change(t) } : t)));
  /** Ends turn `id` with `error`. "Lähetän kuvaa" is present tense, so it does not stay above an error. */
  const fail = (id: number, error: TurnError) =>
    patch(id, (t) => ({ error, busy: false, ...(t.status?.text === SENDING_PHOTO_TEXT ? { status: null } : {}) }));

  function apply(id: number, e: PairingEvent): void {
    switch (e.type) {
      case 'status':
        patch(id, (t) => ({
          status: e.phase === 'scan' ? { text: t.photo ? PHOTO_TEXT : scanText(e.total), more: '', done: false }
            : e.phase === 'details' ? { ...detailsText(e.names, e.more), done: false }
            : e.phase === 'web' ? { text: WEB_TEXT, more: '', done: false }
            : { text: doneText(e.total, e.looked), more: '', done: true },
        }));
        break;
      case 'text':
        patch(id, (t) => ({ text: t.text + e.delta }));
        break;
      case 'proposals':
        patch(id, () => ({ cards: e.cards, followUps: e.followUps }));
        break;
      case 'done':
        conversationId = e.conversationId;
        patch(id, () => ({ busy: false }));
        break;
      case 'error':
        fail(id, ERRORS[e.code]);
        break;
    }
  }

  /** Runs the request for turn `id`; the turn is already in its starting state. */
  async function run(id: number, question: string, photo: Blob | null): Promise<void> {
    const mine = ++generation;
    controller?.abort();
    const mineController = (controller = new AbortController());
    try {
      await api.pairing(question, conversationId, (e) => { if (mine === generation) apply(id, e); }, mineController.signal, photo);
    } catch (e) {
      if (mine !== generation) return;
      const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
      fail(id, code === 'network' ? 'chat_cut' : 'chat_failed');
      return;
    }
    if (mine === generation) patch(id, () => ({ busy: false }));
  }

  async function send(text: string, photo: Blob | null = null): Promise<void> {
    const question = text.trim();
    if ((question === '' && !photo) || question.length > MAX_QUESTION || busy()) return;
    if (photo && photosUsed(get(turns)) >= MAX_PHOTOS) return;
    const id = nextId++;
    const attached = photo ? { blob: photo, url: urls.create(photo) } : null;
    turns.update((all) => [...all, { id, question, photo: attached, status: attached ? { text: SENDING_PHOTO_TEXT, more: '', done: false } : null, text: '', cards: null, followUps: [], error: null, busy: true }]);
    await run(id, question, photo);
  }

  async function retry(): Promise<void> {
    const all = get(turns);
    const last = all[all.length - 1];
    if (!last || last.error === null || busy()) return;
    patch(last.id, () => ({ status: last.photo ? { text: SENDING_PHOTO_TEXT, more: '', done: false } : null, text: '', cards: null, followUps: [], error: null, busy: true }));
    await run(last.id, last.question, last.photo?.blob ?? null);
  }

  function reset(): void {
    generation++;
    controller?.abort();
    controller = null;
    conversationId = null;
    for (const t of get(turns)) if (t.photo) urls.revoke(t.photo.url);
    turns.set([]);
  }

  const chat = derived(turns, (all) => ({ turns: all, busy: all.some((t) => t.busy), photosLeft: MAX_PHOTOS - photosUsed(all) }));
  return { chat: { subscribe: chat.subscribe }, send, retry, reset };
}

export const pairing = createPairing(realApi);
