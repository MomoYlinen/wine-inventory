import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

// The real client is never built in tests; the module's default instance gets an inert one.
vi.mock('../lib/supabase', () => ({
  supabase: { auth: { onAuthStateChange: () => ({}), getSession: async () => ({ data: { session: null } }) } },
  api: {},
}));

import { createSession, type SessionClient } from './session';

type Sess = { access_token: string; user: { id: string } };
const SESSION: Sess = { access_token: 't', user: { id: 'u' } };

function fakeClient(opts: { signIn?: () => Promise<{ data: { session: Sess | null }; error: unknown }>; initial?: Sess | null } = {}) {
  let listener: ((e: string, s: Sess | null) => void) | undefined;
  const signInWithPassword = vi.fn(opts.signIn ?? (async () => ({ data: { session: SESSION }, error: null })));
  const signOut = vi.fn(async () => ({}));
  const client: SessionClient = {
    auth: {
      signInWithPassword, signOut,
      getSession: async () => ({ data: { session: opts.initial === undefined ? SESSION : opts.initial } }),
      onAuthStateChange: (cb) => { listener = cb; return { data: { subscription: {} } }; },
    },
  };
  return { client, signInWithPassword, signOut, emit: (e: string, s: Sess | null) => listener!(e, s) };
}

const member = { id: 'm1', name: 'Anna' };
const settle = () => vi.waitFor(() => expect(get(s.session).status).not.toBe('loading'));
let s: ReturnType<typeof createSession>;

describe('session', () => {
  beforeEach(() => { vi.useRealTimers(); });

  it('is ready with the member after the initial session lookup', async () => {
    s = createSession(fakeClient().client, { currentMember: async () => member });
    expect(get(s.session)).toEqual({ status: 'loading', member: null });
    await settle();
    expect(get(s.session)).toEqual({ status: 'ready', member });
  });
  it('is signedOut with no stored session', async () => {
    s = createSession(fakeClient({ initial: null }).client, { currentMember: async () => member });
    await settle();
    expect(get(s.session).status).toBe('signedOut');
  });
  it('is noAccess when the member lookup returns no row', async () => {
    s = createSession(fakeClient().client, { currentMember: async () => null });
    await settle();
    expect(get(s.session)).toEqual({ status: 'noAccess', member: null });
  });
  it('SIGNED_OUT while ready sets signedOut; so does any event with a null session (failed refresh)', async () => {
    for (const [event, sess] of [['SIGNED_OUT', null], ['TOKEN_REFRESHED', null]] as const) {
      const f = fakeClient();
      s = createSession(f.client, { currentMember: async () => member });
      await settle();
      expect(get(s.session).status).toBe('ready');
      f.emit(event, sess);
      expect(get(s.session)).toEqual({ status: 'signedOut', member: null });
    }
  });
  it('a stale member lookup cannot undo a sign-out', async () => {
    const f = fakeClient({ initial: null });
    let release!: (m: typeof member) => void;
    s = createSession(f.client, { currentMember: () => new Promise((r) => { release = r; }) });
    await settle();
    f.emit('SIGNED_IN', SESSION);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    f.emit('SIGNED_OUT', null);
    release(member);
    await new Promise((r) => setTimeout(r, 5));
    expect(get(s.session).status).toBe('signedOut');
  });

  describe('signIn', () => {
    it('returns empty without calling the client when a field is blank', async () => {
      const f = fakeClient();
      s = createSession(f.client, { currentMember: async () => member });
      expect(await s.signIn('', 'x')).toBe('empty');
      expect(await s.signIn('a@b.fi', '')).toBe('empty');
      expect(await s.signIn('   ', 'x')).toBe('empty');
      expect(f.signInWithPassword).not.toHaveBeenCalled();
    });
    it('returns invalid for any failure, whatever the server said', async () => {
      for (const message of ['Invalid login credentials', 'User not found']) {
        const f = fakeClient({ signIn: async () => ({ data: { session: null }, error: { message } }) });
        s = createSession(f.client, { currentMember: async () => member });
        expect(await s.signIn('a@b.fi', 'pw')).toBe('invalid');
      }
      const down = fakeClient({ signIn: async () => { throw new TypeError('Failed to fetch'); } });
      s = createSession(down.client, { currentMember: async () => member });
      expect(await s.signIn('a@b.fi', 'pw')).toBe('invalid');
    });
    it('returns ok with the session ready, and passes credentials only to the client', async () => {
      const f = fakeClient({ initial: null });
      s = createSession(f.client, { currentMember: async () => member });
      await settle();
      expect(await s.signIn(' a@b.fi ', 'pw')).toBe('ok');
      expect(f.signInWithPassword).toHaveBeenCalledWith({ email: 'a@b.fi', password: 'pw' });
      expect(get(s.session)).toEqual({ status: 'ready', member });
      expect(JSON.stringify(get(s.session))).not.toContain('pw');
    });
  });

  it('signOut calls the client and ends signedOut even if the call fails', async () => {
    const f = fakeClient();
    f.signOut.mockRejectedValueOnce(new Error('offline'));
    s = createSession(f.client, { currentMember: async () => member });
    await settle();
    await s.signOut().catch(() => {});
    expect(f.signOut).toHaveBeenCalled();
    expect(get(s.session).status).toBe('signedOut');
  });
});
