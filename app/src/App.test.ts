import { render, screen } from '@testing-library/svelte';
import { writable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ session: null as unknown as import('svelte/store').Writable<unknown> }));
vi.mock('./stores/session', async () => {
  const { writable } = await import('svelte/store');
  h.session = writable({ status: 'loading', member: null });
  return { session: h.session, signIn: vi.fn(), signOut: vi.fn() };
});
vi.mock('./stores/wines', async () => {
  const { writable } = await import('svelte/store');
  return { wines: { ...writable([]), load: vi.fn(async () => []) }, offline: writable(false) };
});

import App from './App.svelte';

const setSession = (status: string) => h.session.set({ status, member: status === 'ready' ? { id: '1', name: 'Momo' } : null });

describe('App', () => {
  beforeEach(() => {
    window.location.hash = '';
  });

  it('renders nothing while loading', () => {
    setSession('loading');
    const { container } = render(App);
    expect(container.textContent?.trim()).toBe('');
  });

  it('shows the login when signed out', () => {
    setSession('signedOut');
    render(App);
    expect(screen.getByRole('button', { name: 'Kirjaudu' })).toBeTruthy();
  });

  it('shows the no-access screen', () => {
    setSession('noAccess');
    render(App);
    expect(screen.getByText('Tällä tunnuksella ei ole pääsyä viinikellariin.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Kirjaudu ulos' })).toBeTruthy();
  });

  it('shows Tänään with the tab bar when ready', async () => {
    setSession('ready');
    render(App);
    expect(await screen.findByRole('heading', { name: 'Tänään' })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Päävalikko' })).toBeTruthy();
  });
});
