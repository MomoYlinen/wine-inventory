import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

// The real client is never built in tests; the module's default instance gets an inert one.
vi.mock('../lib/supabase', () => ({
  supabase: { auth: { onAuthStateChange: () => ({}), getSession: async () => ({ data: { session: null } }) } },
  api: { listWines: async () => [{ id: 'x', producer: 'P', name: '', inStock: 1 }] },
}));

import { createSession, resetApp, type SessionClient } from './session';
import * as offlineCache from '../lib/offline';
import { show, toast } from './toast';
import { listState, wines } from './wines';
import { pairing } from './pairing';

type Sess = { access_token: string; user: { id: string } };
const SESSION: Sess = { access_token: 't', user: { id: 'u' } };
type GetSession = Awaited<ReturnType<SessionClient['auth']['getSession']>>;

/** auth-js's error when a request could not reach the server (offline, timeout). */
const retryable = () => Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status: 0 });

function fakeClient(opts: {
  signIn?: () => Promise<{ data: { session: Sess | null }; error: unknown }>;
  initial?: Sess | null;
  getSession?: () => Promise<GetSession>;
} = {}) {
  let listener: ((e: string, s: Sess | null) => void) | undefined;
  const signInWithPassword = vi.fn(opts.signIn ?? (async () => ({ data: { session: SESSION }, error: null })));
  const signOut = vi.fn(async (_o?: { scope: 'local' }) => ({}));
  const getSession = vi.fn(opts.getSession ?? (async () => ({ data: { session: opts.initial === undefined ? SESSION : opts.initial }, error: null })));
  const client: SessionClient = {
    auth: {
      signInWithPassword, signOut, getSession,
      onAuthStateChange: (cb) => { listener = cb; return { data: { subscription: {} } }; },
    },
  };
  return { client, signInWithPassword, signOut, getSession, emit: (e: string, s: Sess | null) => listener!(e, s) };
}

const member = { id: 'm1', name: 'Anna' };
const settle = () => vi.waitFor(() => expect(get(s.session).status).not.toBe('loading'));
const flush = () => new Promise((r) => setTimeout(r, 5));
let s: ReturnType<typeof createSession>;
let isOnline = true;
const win = new EventTarget();
const afterSignOut = vi.fn();
const afterMember = vi.fn();
const make = (client: SessionClient, currentMember: () => Promise<typeof member | null>) =>
  createSession(client, { currentMember }, { online: () => isOnline, win, afterSignOut, afterMember });

describe('session', () => {
  beforeEach(() => { vi.useRealTimers(); isOnline = true; afterSignOut.mockReset(); afterMember.mockReset(); });
  afterEach(() => localStorage.clear());

  it('is ready with the member after the initial session lookup, and caches the member', async () => {
    s = make(fakeClient().client, async () => member);
    expect(get(s.session)).toEqual({ status: 'loading', member: null });
    await settle();
    expect(get(s.session)).toEqual({ status: 'ready', member });
    expect(offlineCache.read('member')).toEqual(member);
  });
  it('is signedOut with no stored session', async () => {
    s = make(fakeClient({ initial: null }).client, async () => member);
    await settle();
    expect(get(s.session).status).toBe('signedOut');
  });
  it('is noAccess when the member lookup returns no row, and forgets a cached member', async () => {
    offlineCache.save('member', member);
    s = make(fakeClient().client, async () => null);
    await vi.waitFor(() => expect(get(s.session).status).toBe('noAccess'));
    expect(get(s.session)).toEqual({ status: 'noAccess', member: null });
    expect(offlineCache.read('member')).toBeNull();
  });

  describe('with a cached member', () => {
    beforeEach(() => offlineCache.save('member', member));

    it('is ready at once, before any promise resolves', () => {
      const f = fakeClient({ getSession: () => new Promise(() => {}) });
      s = make(f.client, () => new Promise(() => {}));
      expect(get(s.session)).toEqual({ status: 'ready', member });
    });
    it('updates the member when the background lookup succeeds', async () => {
      s = make(fakeClient().client, async () => ({ id: 'm1', name: 'Anna K' }));
      await vi.waitFor(() => expect(get(s.session).member?.name).toBe('Anna K'));
      expect(offlineCache.read('member')).toEqual({ id: 'm1', name: 'Anna K' });
    });
    it('a null session while offline keeps ready, and verifies again when the connection returns', async () => {
      isOnline = false;
      let answer: GetSession = { data: { session: null }, error: retryable() };
      const f = fakeClient({ getSession: async () => answer });
      const lookup = vi.fn(async () => member);
      s = make(f.client, lookup);
      f.emit('INITIAL_SESSION', null); // what auth-js emits after a failed refresh
      await flush();
      expect(get(s.session)).toEqual({ status: 'ready', member });
      expect(offlineCache.read('member')).toEqual(member);

      isOnline = true;
      answer = { data: { session: SESSION }, error: null };
      win.dispatchEvent(new Event('online'));
      await vi.waitFor(() => expect(lookup).toHaveBeenCalled());
      expect(get(s.session)).toEqual({ status: 'ready', member });
    });
    it('a retryable refresh failure keeps ready even while navigator says online', async () => {
      const f = fakeClient({ getSession: async () => ({ data: { session: null }, error: retryable() }) });
      s = make(f.client, async () => member);
      await flush();
      expect(get(s.session).status).toBe('ready');
    });
    it('a null session while online with a non-network failure is a real sign-out', async () => {
      const f = fakeClient({ getSession: async () => ({ data: { session: null }, error: Object.assign(new Error('Invalid Refresh Token'), { name: 'AuthApiError', status: 400 }) }) });
      s = make(f.client, async () => member);
      await vi.waitFor(() => expect(get(s.session).status).toBe('signedOut'));
      expect(offlineCache.read('member')).toBeNull();
    });
    it('SIGNED_OUT still goes to signedOut and clears the cached member', async () => {
      const f = fakeClient();
      s = make(f.client, async () => member);
      await flush();
      f.emit('SIGNED_OUT', null);
      expect(get(s.session)).toEqual({ status: 'signedOut', member: null });
      expect(offlineCache.read('member')).toBeNull();
    });
    it('a failed lookup while ready keeps the member', async () => {
      const f = fakeClient();
      s = make(f.client, async () => { throw new Error('network'); });
      await flush();
      expect(get(s.session)).toEqual({ status: 'ready', member });
      f.emit('TOKEN_REFRESHED', SESSION);
      await flush();
      expect(get(s.session)).toEqual({ status: 'ready', member });
    });
  });

  it('SIGNED_OUT while ready sets signedOut; a null-session event re-checks and signs out when the session is gone', async () => {
    const f = fakeClient();
    s = make(f.client, async () => member);
    await settle();
    f.emit('SIGNED_OUT', null);
    expect(get(s.session)).toEqual({ status: 'signedOut', member: null });

    const g = fakeClient();
    s = make(g.client, async () => member);
    await settle();
    g.getSession.mockResolvedValue({ data: { session: null }, error: null });
    g.emit('TOKEN_REFRESHED', null);
    await vi.waitFor(() => expect(get(s.session)).toEqual({ status: 'signedOut', member: null }));
  });
  it('a failed lookup before anything is known stays usable with no member', async () => {
    s = make(fakeClient().client, async () => { throw new Error('network'); });
    await settle();
    expect(get(s.session)).toEqual({ status: 'ready', member: null });
  });
  it('a stale member lookup cannot undo a sign-out', async () => {
    const f = fakeClient({ initial: null });
    let release!: (m: typeof member) => void;
    s = make(f.client, () => new Promise((r) => { release = r; }));
    await settle();
    f.emit('SIGNED_IN', SESSION);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    f.emit('SIGNED_OUT', null);
    release(member);
    await flush();
    expect(get(s.session).status).toBe('signedOut');
  });

  describe('signIn', () => {
    it('returns empty without calling the client when a field is blank', async () => {
      const f = fakeClient();
      s = make(f.client, async () => member);
      expect(await s.signIn('', 'x')).toBe('empty');
      expect(await s.signIn('a@b.fi', '')).toBe('empty');
      expect(await s.signIn('   ', 'x')).toBe('empty');
      expect(f.signInWithPassword).not.toHaveBeenCalled();
    });
    it('returns invalid for any wrong-credentials answer, whatever the server said', async () => {
      for (const message of ['Invalid login credentials', 'User not found']) {
        const f = fakeClient({ signIn: async () => ({ data: { session: null }, error: Object.assign(new Error(message), { name: 'AuthApiError', status: 400 }) }) });
        s = make(f.client, async () => member);
        expect(await s.signIn('a@b.fi', 'pw')).toBe('invalid');
      }
    });
    it('returns offline when the network fails (thrown or reported)', async () => {
      const thrown = fakeClient({ signIn: async () => { throw new TypeError('Failed to fetch'); } });
      s = make(thrown.client, async () => member);
      expect(await s.signIn('a@b.fi', 'pw')).toBe('offline');
      const reported = fakeClient({ signIn: async () => ({ data: { session: null }, error: retryable() }) });
      s = make(reported.client, async () => member);
      expect(await s.signIn('a@b.fi', 'pw')).toBe('offline');
      isOnline = false;
      const unknown = fakeClient({ signIn: async () => ({ data: { session: null }, error: new Error('x') }) });
      s = make(unknown.client, async () => member);
      expect(await s.signIn('a@b.fi', 'pw')).toBe('offline');
    });
    it('returns ok with the session ready, and passes credentials only to the client', async () => {
      const f = fakeClient({ initial: null });
      s = make(f.client, async () => member);
      await settle();
      expect(await s.signIn(' a@b.fi ', 'pw')).toBe('ok');
      expect(f.signInWithPassword).toHaveBeenCalledWith({ email: 'a@b.fi', password: 'pw' });
      expect(get(s.session)).toEqual({ status: 'ready', member });
      expect(JSON.stringify(get(s.session))).not.toContain('pw');
    });
  });

  describe('signOut', () => {
    it('signs out this device only, clears the app cache and runs the after-sign-out reset', async () => {
      const f = fakeClient();
      s = make(f.client, async () => member);
      await settle();
      offlineCache.save('wines', [1]);
      offlineCache.save('wine:w1', { a: 1 });
      localStorage.setItem('other-app', 'keep');
      await s.signOut();
      expect(f.signOut).toHaveBeenCalledWith({ scope: 'local' });
      expect(Object.keys(localStorage)).toEqual(['other-app']);
      expect(afterSignOut).toHaveBeenCalledTimes(1);
      expect(get(s.session).status).toBe('signedOut');
    });
    it('ends signedOut, cleared, even if the call fails', async () => {
      const f = fakeClient();
      f.signOut.mockRejectedValueOnce(new Error('offline'));
      s = make(f.client, async () => member);
      await settle();
      await s.signOut().catch(() => {});
      expect(f.signOut).toHaveBeenCalled();
      expect(get(s.session).status).toBe('signedOut');
      expect(offlineCache.read('member')).toBeNull();
      expect(afterSignOut).toHaveBeenCalledTimes(1);
    });
  });

  it('a sign-out the server triggers resets the app like "Kirjaudu ulos" does', async () => {
    const f = fakeClient();
    s = make(f.client, async () => member);
    await settle();
    offlineCache.save('wines', [1]);
    offlineCache.save('wine:w1', { a: 1 });
    f.emit('SIGNED_OUT', null);
    expect(get(s.session).status).toBe('signedOut');
    expect(afterSignOut).toHaveBeenCalledTimes(1);
    expect(offlineCache.read('wines')).toBeNull();
    expect(offlineCache.read('wine:w1')).toBeNull();
    expect(offlineCache.read('member')).toBeNull();
  });

  it('tells the app when the member has been confirmed, so the list can refresh', async () => {
    s = make(fakeClient().client, async () => member);
    await settle();
    expect(afterMember).toHaveBeenCalledTimes(1);
    afterMember.mockReset();
    const g = fakeClient();
    s = make(g.client, async () => null); // not a member: nothing to refresh
    await settle();
    expect(afterMember).not.toHaveBeenCalled();
  });

  it('resetApp empties the list, dismisses the toast and goes to #/', async () => {
    await wines.ensureLoaded();
    expect(get(wines).length).toBe(1); // there is a list to empty
    show('Merkitty juoduksi', { undo: () => {} });
    window.location.hash = '#/viini/laroque';
    resetApp();
    expect(get(wines)).toEqual([]);
    expect(get(listState).status).toBe('idle');
    expect(get(toast)).toBeNull();
    expect(window.location.hash).toBe('#/');
  });

  it('resetApp also resets the pairing conversation', () => {
    const reset = vi.spyOn(pairing, 'reset');
    resetApp();
    expect(reset).toHaveBeenCalledTimes(1);
    reset.mockRestore();
  });
});
