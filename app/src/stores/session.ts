import { get, writable } from 'svelte/store';
import * as offlineCache from '../lib/offline';
import type { Member } from '../lib/types';
import { api as realApi, supabase } from '../lib/supabase';
import { drunk, wishes } from './lists';
import { pairing } from './pairing';
import { dismiss } from './toast';
import { wines } from './wines';

export interface SessionState {
  status: 'loading' | 'signedOut' | 'noAccess' | 'ready';
  member: Member | null;
}

interface AuthSession { access_token: string; user: { id: string } }
export interface SessionClient {
  auth: {
    signInWithPassword(c: { email: string; password: string }): PromiseLike<{ data: { session: AuthSession | null }; error: unknown }>;
    signOut(opts?: { scope: 'local' }): PromiseLike<unknown>;
    getSession(): PromiseLike<{ data: { session: AuthSession | null }; error?: unknown }>;
    onAuthStateChange(cb: (event: string, session: AuthSession | null) => void): unknown;
  };
}
export interface SessionApi { currentMember(): Promise<Member | null> }
export interface SessionEnv {
  online: () => boolean;
  /** Where the `online` event fires. */
  win: EventTarget;
  /** Signed out, by the user or by the server: reset the rest of the app (list, toast, route). */
  afterSignOut: () => void;
  /** The member was confirmed with the server (login, start, reconnect): a good moment to refresh the list. */
  afterMember?: () => void;
}

const MEMBER_KEY = 'member';

/** auth-js reports "could not reach the server" (offline, timeout) as AuthRetryableFetchError. */
function isNetworkFailure(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  const { name, message } = e as { name?: unknown; message?: unknown };
  if (name === 'AuthRetryableFetchError' || name === 'AbortError' || name === 'TimeoutError') return true;
  return e instanceof TypeError && /fetch|network|load failed/i.test(String(message ?? ''));
}

export function createSession(client: SessionClient, api: SessionApi, env: SessionEnv) {
  // With a member from an earlier visit the app opens at once (offline too) and checks in the background.
  const cached = offlineCache.read<Member>(MEMBER_KEY);
  const state = writable<SessionState>(cached ? { status: 'ready', member: cached } : { status: 'loading', member: null });
  let latest = 0; // a later auth event makes an earlier, slower member lookup stale

  const ready = () => get(state).status === 'ready';

  /** However the session ended, the result is the same: nothing cached, and an app that had been in use is reset. */
  const signedOut = () => {
    latest++;
    const inUse = ready() || get(state).status === 'noAccess';
    offlineCache.clearAll();
    state.set({ status: 'signedOut', member: null });
    if (inUse) env.afterSignOut();
  };

  async function lookUp(): Promise<void> {
    const mine = ++latest;
    try {
      const member = await api.currentMember();
      if (mine !== latest) return;
      if (member) {
        offlineCache.save(MEMBER_KEY, member);
        state.set({ status: 'ready', member });
        env.afterMember?.();
      } else {
        offlineCache.remove(MEMBER_KEY);
        state.set({ status: 'noAccess', member: null });
      }
    } catch {
      // Lookup failed (offline): stay usable; the server still enforces access on every call.
      // A member already shown is never replaced with null.
      if (mine === latest && !ready()) state.set({ status: 'ready', member: null });
    }
  }

  /** Asks auth-js for the session and decides: look the member up, keep going offline, or sign out. */
  async function check(): Promise<void> {
    let session: AuthSession | null = null;
    let error: unknown = null;
    try {
      ({ data: { session }, error = null } = await client.auth.getSession());
    } catch (e) {
      error = e ?? new Error('getSession');
    }
    if (session) return lookUp();
    // No session. While offline, or when the refresh could not reach the server, the stored session is
    // still there: keep showing the cached member and try again when the connection returns.
    const network = !env.online() || (error !== null && isNetworkFailure(error));
    if (network && ready()) return;
    signedOut();
  }

  client.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') return signedOut();
    // supabase-js holds a lock while this callback runs; calling it again from inside would deadlock.
    if (session) return void setTimeout(() => void lookUp(), 0);
    // A null session without SIGNED_OUT (e.g. INITIAL_SESSION after a refresh that could not reach the server).
    if (ready()) return void setTimeout(() => void check(), 0);
    signedOut();
  });
  env.win.addEventListener('online', () => {
    if (ready()) void check();
  });
  void check();

  async function signIn(email: string, password: string): Promise<'ok' | 'empty' | 'invalid' | 'offline'> {
    if (email.trim() === '' || password === '') return 'empty';
    try {
      const { data, error } = await client.auth.signInWithPassword({ email: email.trim(), password });
      if (error) return isNetworkFailure(error) || !env.online() ? 'offline' : 'invalid';
      if (!data.session) return 'invalid';
      await lookUp();
      return 'ok';
    } catch (e) {
      return isNetworkFailure(e) || !env.online() ? 'offline' : 'invalid';
    }
  }

  /** Signs out this device only (the chat connector keeps its session) and forgets everything cached. */
  async function signOut(): Promise<void> {
    try {
      await client.auth.signOut({ scope: 'local' });
    } finally {
      signedOut(); // a no-op reset if auth-js already reported SIGNED_OUT
    }
  }

  return { session: { subscribe: state.subscribe }, signIn, signOut };
}

/** After an explicit sign-out: no list, no conversation, no toast, and the next login starts on Tänään. */
export function resetApp(): void {
  wines.reset();
  wishes.reset();
  drunk.reset();
  pairing.reset();
  dismiss();
  if (location.hash !== '#/') location.hash = '#/';
}

export const { session, signIn, signOut } = createSession(supabase as unknown as SessionClient, realApi, {
  online: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  win: window,
  afterSignOut: resetApp,
  afterMember: () => void wines.revisit(),
});
