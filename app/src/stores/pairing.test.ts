import { describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

vi.mock('../lib/supabase', () => ({ api: {} })); // the real client is never built in tests

import { createPairing } from './pairing';
import { AppError } from '../lib/errors';
import type { PairingCard, PairingEvent } from '../lib/types';

const card = (id: string): PairingCard => ({
  wineId: id, label: 'Paras', reason: 'Sopii.', title: id, vintage: 2019, type: 'red',
  region: null, inStock: 2, photoUrl: null, photoKind: null,
});

type On = (e: PairingEvent) => void;
interface Call { message: string; conversationId: string | null; on: On; signal?: AbortSignal; photo?: Blob | null; resolve(): void; reject(e: unknown): void }

/** A fake pairing the test drives: each call is recorded and stays open until the test settles it. */
function setup() {
  const calls: Call[] = [];
  const pairing = vi.fn((message: string, conversationId: string | null, on: On, signal?: AbortSignal, photo?: Blob | null) =>
    new Promise<void>((resolve, reject) => { calls.push({ message, conversationId, on, signal, photo, resolve, reject }); }));
  const created: string[] = [];
  const revoked: string[] = [];
  const urls = { create: vi.fn(() => { const u = `blob:${created.length + 1}`; created.push(u); return u; }), revoke: (u: string) => { revoked.push(u); } };
  const store = createPairing({ pairing }, urls);
  const turns = () => get(store.chat).turns;
  const last = () => turns()[turns().length - 1];
  return { ...store, calls, pairing, urls, created, revoked, turns, last, busy: () => get(store.chat).busy };
}

const jpeg = () => new Blob(['x'], { type: 'image/jpeg' });

describe('pairing store', () => {
  it('starts empty and idle', () => {
    const s = setup();
    expect(get(s.chat)).toEqual({ turns: [], busy: false, photosLeft: 4 });
  });

  describe('send', () => {
    it('trims, adds a busy turn and calls the api with no conversation yet', () => {
      const s = setup();
      void s.send('  Mikä sopii lohelle?  ');
      expect(s.calls).toHaveLength(1);
      expect(s.calls[0].message).toBe('Mikä sopii lohelle?');
      expect(s.calls[0].conversationId).toBeNull();
      expect(s.last()).toMatchObject({ question: 'Mikä sopii lohelle?', status: null, text: '', cards: null, followUps: [], error: null, busy: true });
      expect(s.busy()).toBe(true);
    });
    it('ignores empty, whitespace-only and over-500-character text', async () => {
      const s = setup();
      await s.send('');
      await s.send('   ');
      await s.send('x'.repeat(501));
      expect(s.pairing).not.toHaveBeenCalled();
      expect(s.turns()).toEqual([]);
      void s.send('x'.repeat(500));
      expect(s.pairing).toHaveBeenCalledTimes(1);
    });
    it('ignores a call while busy', () => {
      const s = setup();
      void s.send('yksi');
      void s.send('kaksi');
      expect(s.pairing).toHaveBeenCalledTimes(1);
      expect(s.turns()).toHaveLength(1);
    });
    it('gives each turn its own id', async () => {
      const s = setup();
      const p = s.send('a');
      s.calls[0].on({ type: 'done', conversationId: 'c1' });
      s.calls[0].resolve();
      await p;
      void s.send('b');
      const ids = s.turns().map((t) => t.id);
      expect(new Set(ids).size).toBe(2);
    });
  });

  describe('events', () => {
    it('turns status events into display text', () => {
      const s = setup();
      void s.send('q');
      const on = s.calls[0].on;
      on({ type: 'status', phase: 'scan', total: 42 });
      expect(s.last().status).toEqual({ text: 'Käyn läpi kellarin 42 viiniä', more: '', done: false });
      on({ type: 'status', phase: 'details', names: ['A', 'B'], more: 3 });
      expect(s.last().status).toEqual({ text: 'Katson tarkemmin: A, B', more: '+3', done: false });
      on({ type: 'status', phase: 'web' });
      expect(s.last().status).toEqual({ text: 'Etsin tietoa ruokalajista', more: '', done: false });
      on({ type: 'status', phase: 'done', total: 42, looked: 2 });
      expect(s.last().status).toEqual({ text: 'Kävin läpi 42 viiniä, joista 2 tarkemmin', more: '', done: true });
    });
    it('appends text deltas', () => {
      const s = setup();
      void s.send('q');
      s.calls[0].on({ type: 'text', delta: 'Hei ' });
      s.calls[0].on({ type: 'text', delta: 'maailma' });
      expect(s.last().text).toBe('Hei maailma');
    });
    it('proposals set cards and follow-ups', () => {
      const s = setup();
      void s.send('q');
      s.calls[0].on({ type: 'proposals', cards: [card('a'), card('b')], followUps: ['Entä jälkiruoka?'] });
      expect(s.last().cards).toEqual([card('a'), card('b')]);
      expect(s.last().followUps).toEqual(['Entä jälkiruoka?']);
    });
    it('done clears busy and the second send carries the conversation id', async () => {
      const s = setup();
      const p = s.send('yksi');
      s.calls[0].on({ type: 'done', conversationId: 'conv-1' });
      s.calls[0].resolve();
      await p;
      expect(s.busy()).toBe(false);
      expect(s.last().busy).toBe(false);
      void s.send('kaksi');
      expect(s.calls[1].conversationId).toBe('conv-1');
      expect(s.turns()).toHaveLength(2);
    });
    it.each([
      ['limit', 'chat_limit'], ['too_long', 'chat_too_long'], ['failed', 'chat_failed'],
    ] as const)('error event %s sets %s, clears busy and keeps what arrived', async (code, error) => {
      const s = setup();
      const p = s.send('q');
      s.calls[0].on({ type: 'text', delta: 'Alku' });
      s.calls[0].on({ type: 'proposals', cards: [card('a')], followUps: [] });
      s.calls[0].on({ type: 'error', code });
      s.calls[0].resolve();
      await p;
      expect(s.last()).toMatchObject({ error, busy: false, text: 'Alku', cards: [card('a')] });
      expect(s.busy()).toBe(false);
    });
  });

  describe('rejections', () => {
    it('network rejection sets chat_cut, clears busy, keeps text and cards', async () => {
      const s = setup();
      const p = s.send('q');
      s.calls[0].on({ type: 'text', delta: 'Puoli' });
      s.calls[0].on({ type: 'proposals', cards: [card('a')], followUps: ['x'] });
      s.calls[0].reject(new AppError('network'));
      await p;
      expect(s.last()).toMatchObject({ error: 'chat_cut', busy: false, text: 'Puoli', cards: [card('a')] });
      expect(s.busy()).toBe(false);
    });
    it('any other rejection sets chat_failed', async () => {
      const s = setup();
      const p = s.send('q');
      s.calls[0].reject(new Error('boom'));
      await p;
      expect(s.last()).toMatchObject({ error: 'chat_failed', busy: false });
    });
  });

  describe('retry', () => {
    it('re-sends the question in the same turn, cleared, with the same conversation id', async () => {
      const s = setup();
      let p = s.send('yksi');
      s.calls[0].on({ type: 'done', conversationId: 'conv-1' });
      s.calls[0].resolve();
      await p;
      p = s.send('kaksi');
      s.calls[1].on({ type: 'status', phase: 'web' });
      s.calls[1].on({ type: 'text', delta: 'Puoli' });
      s.calls[1].on({ type: 'proposals', cards: [card('a')], followUps: ['x'] });
      s.calls[1].reject(new AppError('network'));
      await p;
      const id = s.last().id;

      void s.retry();
      expect(s.calls).toHaveLength(3);
      expect(s.calls[2].message).toBe('kaksi');
      expect(s.calls[2].conversationId).toBe('conv-1');
      expect(s.turns()).toHaveLength(2);
      expect(s.last()).toMatchObject({ id, question: 'kaksi', status: null, text: '', cards: null, followUps: [], error: null, busy: true });
      expect(s.busy()).toBe(true);
    });
    it('does nothing when the last turn has no error, or there are no turns, or while busy', async () => {
      const s = setup();
      await s.retry();
      expect(s.pairing).not.toHaveBeenCalled();
      const p = s.send('q');
      await s.retry(); // busy
      expect(s.pairing).toHaveBeenCalledTimes(1);
      s.calls[0].on({ type: 'done', conversationId: 'c' });
      s.calls[0].resolve();
      await p;
      await s.retry(); // finished without error
      expect(s.pairing).toHaveBeenCalledTimes(1);
    });
    it('can succeed after a failure', async () => {
      const s = setup();
      const p = s.send('q');
      s.calls[0].reject(new AppError('network'));
      await p;
      const r = s.retry();
      s.calls[1].on({ type: 'text', delta: 'Hyvä' });
      s.calls[1].on({ type: 'done', conversationId: 'c9' });
      s.calls[1].resolve();
      await r;
      expect(s.last()).toMatchObject({ error: null, busy: false, text: 'Hyvä' });
    });
  });

  describe('reset', () => {
    it('empties the turns, forgets the conversation and aborts the running request', async () => {
      const s = setup();
      let p = s.send('yksi');
      s.calls[0].on({ type: 'done', conversationId: 'conv-1' });
      s.calls[0].resolve();
      await p;
      p = s.send('kaksi');
      const signal = s.calls[1].signal!;
      expect(signal.aborted).toBe(false);
      s.reset();
      expect(signal.aborted).toBe(true);
      expect(get(s.chat)).toEqual({ turns: [], busy: false, photosLeft: 4 });
      s.calls[1].reject(signal.reason ?? new Error('aborted'));
      await p;
      expect(get(s.chat)).toEqual({ turns: [], busy: false, photosLeft: 4 });

      void s.send('uusi');
      expect(s.calls[2].conversationId).toBeNull();
    });
    it('ignores events and a done from the aborted request', async () => {
      const s = setup();
      const p = s.send('vanha');
      const old = s.calls[0];
      s.reset();
      void s.send('uusi');
      old.on({ type: 'text', delta: 'myöhässä' });
      old.on({ type: 'done', conversationId: 'stale' });
      old.resolve();
      await p;
      expect(s.turns()).toHaveLength(1);
      expect(s.last()).toMatchObject({ question: 'uusi', text: '', busy: true });
      s.calls[1].on({ type: 'done', conversationId: 'fresh' });
      s.calls[1].resolve();
      await vi.waitFor(() => expect(s.busy()).toBe(false));
      void s.send('kolmas');
      expect(s.calls[2].conversationId).toBe('fresh');
    });
  });
  describe('photos', () => {
    it('send with only a photo adds a busy turn with a url and sends the blob', () => {
      const s = setup();
      const photo = jpeg();
      void s.send('', photo);
      expect(s.calls).toHaveLength(1);
      expect(s.calls[0].message).toBe('');
      expect(s.calls[0].photo).toBe(photo);
      expect(s.last()).toMatchObject({ question: '', busy: true, photo: { blob: photo, url: 'blob:1' }, status: { text: 'Lähetän kuvaa', more: '', done: false } });
    });
    it('a turn without a photo has photo null and no api photo', () => {
      const s = setup();
      void s.send('q');
      expect(s.last().photo).toBeNull();
      expect(s.calls[0].photo).toBeNull();
    });
    it('still ignores blank text without a photo, and over-long text with one (no url created)', async () => {
      const s = setup();
      await s.send('  ');
      await s.send('x'.repeat(501), jpeg());
      expect(s.pairing).not.toHaveBeenCalled();
      expect(s.urls.create).not.toHaveBeenCalled();
      expect(s.turns()).toEqual([]);
    });
    it('scan says Katson kuvaa on a photo turn only; the other phases are unchanged', () => {
      const s = setup();
      void s.send('q', jpeg());
      const on = s.calls[0].on;
      on({ type: 'status', phase: 'scan', total: 42 });
      expect(s.last().status).toEqual({ text: 'Katson kuvaa', more: '', done: false });
      on({ type: 'status', phase: 'details', names: ['A', 'B'], more: 3 });
      expect(s.last().status).toEqual({ text: 'Katson tarkemmin: A, B', more: '+3', done: false });
      on({ type: 'status', phase: 'web' });
      expect(s.last().status).toEqual({ text: 'Etsin tietoa ruokalajista', more: '', done: false });
      on({ type: 'status', phase: 'done', total: 42, looked: 2 });
      expect(s.last().status).toEqual({ text: 'Kävin läpi 42 viiniä, joista 2 tarkemmin', more: '', done: true });
    });
    it('retry sends the same blob, keeps the url and shows Lähetän kuvaa again', async () => {
      const s = setup();
      const photo = jpeg();
      const p = s.send('q', photo);
      s.calls[0].on({ type: 'status', phase: 'scan', total: 3 });
      s.calls[0].reject(new AppError('network'));
      await p;
      expect(s.last().status).toEqual({ text: 'Katson kuvaa', more: '', done: false });
      void s.retry();
      expect(s.calls[1].photo).toBe(photo);
      expect(s.last().photo).toEqual({ blob: photo, url: 'blob:1' });
      expect(s.last().status).toEqual({ text: 'Lähetän kuvaa', more: '', done: false });
      expect(s.created).toEqual(['blob:1']);
      expect(s.revoked).toEqual([]);
    });
    it('photosLeft: a busy or finished photo turn takes one, a failed one does not, a successful retry does', async () => {
      const s = setup();
      const left = () => get(s.chat).photosLeft;
      expect(left()).toBe(4);
      const p = s.send('q', jpeg());
      expect(left()).toBe(3);
      s.calls[0].reject(new AppError('network'));
      await p;
      expect(left()).toBe(4);
      const r = s.retry();
      expect(left()).toBe(3);
      s.calls[1].on({ type: 'done', conversationId: 'c' });
      s.calls[1].resolve();
      await r;
      expect(left()).toBe(3);
      const t = s.send('ilman kuvaa');
      s.calls[2].on({ type: 'done', conversationId: 'c' });
      s.calls[2].resolve();
      await t;
      expect(left()).toBe(3);
    });
    it('with no photos left, a photo send does nothing but a text send goes through', async () => {
      const s = setup();
      for (let i = 0; i < 4; i++) {
        const p = s.send(`q${i}`, jpeg());
        s.calls[i].on({ type: 'done', conversationId: 'c' });
        s.calls[i].resolve();
        await p;
      }
      expect(get(s.chat).photosLeft).toBe(0);
      await s.send('teksti', jpeg());
      expect(s.pairing).toHaveBeenCalledTimes(4);
      expect(s.created).toHaveLength(4);
      void s.send('teksti');
      expect(s.pairing).toHaveBeenCalledTimes(5);
      expect(s.calls[4].photo).toBeNull();
    });
    it('a photo turn that fails before the first status drops "Lähetän kuvaa" (rejection and error event)', async () => {
      const s = setup();
      let p = s.send('q', jpeg());
      s.calls[0].reject(new AppError('network'));
      await p;
      expect(s.last()).toMatchObject({ error: 'chat_cut', busy: false, status: null });
      p = s.retry();
      s.calls[1].on({ type: 'error', code: 'limit' });
      s.calls[1].resolve();
      await p;
      expect(s.last()).toMatchObject({ error: 'chat_limit', busy: false, status: null });
    });
    it('a photo turn that fails after a status keeps that status', async () => {
      const s = setup();
      const p = s.send('q', jpeg());
      s.calls[0].on({ type: 'status', phase: 'scan', total: 3 });
      s.calls[0].on({ type: 'error', code: 'failed' });
      s.calls[0].resolve();
      await p;
      expect(s.last()).toMatchObject({ error: 'chat_failed', status: { text: 'Katson kuvaa', more: '', done: false } });
    });
    it('reset revokes every url once and gives the photos back', async () => {
      const s = setup();
      let p = s.send('a', jpeg());
      s.calls[0].on({ type: 'done', conversationId: 'c' });
      s.calls[0].resolve();
      await p;
      p = s.send('b', jpeg());
      s.calls[1].reject(new AppError('network'));
      await p;
      void s.send('c');
      s.reset();
      expect(s.revoked.sort()).toEqual(['blob:1', 'blob:2']);
      expect(get(s.chat).photosLeft).toBe(4);
      s.reset();
      expect(s.revoked).toHaveLength(2);
    });
  });
});
