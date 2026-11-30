import { writable } from 'svelte/store';
import type { Member } from '../lib/types';
import { api as realApi, supabase } from '../lib/supabase';

export interface SessionState {
  status: 'loading' | 'signedOut' | 'noAccess' | 'ready';
  member: Member | null;
}

interface AuthSession { access_token: string; user: { id: string } }
export interface SessionClient {
  auth: {
    signInWithPassword(c: { email: string; password: string }): PromiseLike<{ data: { session: AuthSession | null }; error: unknown }>;
    signOut(): PromiseLike<unknown>;
    getSession(): PromiseLike<{ data: { session: AuthSession | null } }>;
    onAuthStateChange(cb: (event: string, session: AuthSession | null) => void): unknown;
  };
}
export interface SessionApi { currentMember(): Promise<Member | null> }

export function createSession(client: SessionClient, api: SessionApi) {
  const state = writable<SessionState>({ status: 'loading', member: null });
  let latest = 0; // a later auth event makes an earlier, slower member lookup stale

  const signedOut = () => { latest++; state.set({ status: 'signedOut', member: null }); };

  async function resolve(session: AuthSession | null): Promise<void> {
    if (!session) return signedOut();
    const mine = ++latest;
    let next: SessionState;
    try {
      const member = await api.currentMember();
      next = member ? { status: 'ready', member } : { status: 'noAccess', member: null };
    } catch {
      // Lookup failed (offline): stay usable; the server still enforces access on every call.
      next = { status: 'ready', member: null };
    }
    if (mine === latest) state.set(next);
  }

  client.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || !session) return signedOut();
    // supabase-js holds a lock while this callback runs; calling it again from inside would deadlock.
    setTimeout(() => void resolve(session), 0);
  });
  void client.auth.getSession().then(({ data }) => resolve(data.session), signedOut);

  async function signIn(email: string, password: string): Promise<'ok' | 'empty' | 'invalid'> {
    if (email.trim() === '' || password === '') return 'empty';
    try {
      const { data, error } = await client.auth.signInWithPassword({ email: email.trim(), password });
      if (error || !data.session) return 'invalid';
      await resolve(data.session);
      return 'ok';
    } catch {
      return 'invalid';
    }
  }

  async function signOut(): Promise<void> {
    try {
      await client.auth.signOut();
    } finally {
      signedOut();
    }
  }

  return { session: { subscribe: state.subscribe }, signIn, signOut };
}

export const { session, signIn, signOut } = createSession(supabase as unknown as SessionClient, realApi);
