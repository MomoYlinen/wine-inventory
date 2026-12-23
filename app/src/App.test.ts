import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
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
  return {
    wines: { ...writable([]), ensureLoaded: vi.fn(async () => {}), refresh: vi.fn(async () => {}), patchStock: vi.fn() },
    offline: writable(false),
    listState: writable({ status: 'ready', error: '' }),
  };
});

const api = vi.hoisted(() => ({ getWine: vi.fn() }));
vi.mock('./lib/supabase', () => ({ api }));

import App from './App.svelte';
import { byId, demo } from './fixtures';

const setSession = (status: string) => h.session.set({ status, member: status === 'ready' ? { id: '1', name: 'Momo' } : null });

describe('App', () => {
  beforeEach(() => {
    window.location.hash = '';
  });

  it('shows the loading status, never a blank screen, while loading', () => {
    setSession('loading');
    render(App);
    expect(screen.getByRole('status').textContent).toBe('Ladataan…');
  });

  // On iPhone a pressed row (:active) stays highlighted after a long hold, unless the page listens for touches.
  it('listens for touches, without holding up scrolling', () => {
    const listen = vi.spyOn(document.body, 'addEventListener');
    render(App);
    const touch = listen.mock.calls.find(([type]) => type === 'touchstart');
    listen.mockRestore();
    expect(touch?.[2]).toMatchObject({ passive: true });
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

  describe('scroll position', () => {
    const page = document.documentElement;
    const press = (name: string) => fireEvent.click(screen.getAllByRole('button', { name }).at(-1)!);
    const start = async () => {
      setSession('ready');
      // nav is a module singleton: put Kellari on its first list, then start on Tänään
      for (const hash of ['#/kellari', '#/']) {
        window.location.hash = hash;
        await fireEvent(window, new HashChangeEvent('hashchange'));
      }
      render(App);
      await screen.findByRole('heading', { name: 'Tänään' });
    };

    it('opens the other tab at its top, however far this one was scrolled', async () => {
      await start();
      page.scrollTop = 247;
      await press('Kellari');
      expect(screen.getByRole('heading', { name: 'Kellari' })).toBeTruthy();
      expect(page.scrollTop).toBe(0);
      page.scrollTop = 500;
      await press('Tänään');
      expect(page.scrollTop).toBe(0);
    });

    it('opens Toiveet and Juodut at their top', async () => {
      await start();
      await press('Kellari');
      page.scrollTop = 500;
      await press('Toiveet');
      expect(page.scrollTop).toBe(0);
    });

    it('stays where it was while a wine opens over the list and closes again', async () => {
      await start();
      await press('Kellari');
      page.scrollTop = 500;
      api.getWine.mockResolvedValue(byId(demo, 'laroque'));
      window.location.hash = '#/viini/laroque';
      await fireEvent(window, new HashChangeEvent('hashchange'));
      expect(await screen.findByRole('heading', { level: 1, name: 'Château Laroque 2019' })).toBeTruthy();
      window.location.hash = '#/kellari';
      await fireEvent(window, new HashChangeEvent('hashchange'));
      expect(page.scrollTop).toBe(500);
    });
  });

  it('gives a different wine a fresh page instead of showing the previous one', async () => {
    setSession('ready');
    api.getWine.mockResolvedValueOnce(byId(demo, 'laroque')).mockReturnValueOnce(new Promise(() => {}));
    window.location.hash = '#/viini/laroque';
    render(App);
    expect(await screen.findByRole('heading', { level: 1, name: 'Château Laroque 2019' })).toBeTruthy();
    window.location.hash = '#/viini/schneider';
    await fireEvent(window, new HashChangeEvent('hashchange'));
    await waitFor(() => expect(api.getWine).toHaveBeenCalledWith('schneider'));
    expect(screen.queryByRole('heading', { level: 1, name: 'Château Laroque 2019' })).toBeNull();
  });

  it('the tab bar is still in the DOM while the page opens and gone after', async () => {
    setSession('ready');
    api.getWine.mockResolvedValue(byId(demo, 'laroque'));
    window.location.hash = '#/';
    await fireEvent(window, new HashChangeEvent('hashchange'));
    render(App);
    await screen.findByRole('heading', { name: 'Tänään' });
    window.location.hash = '#/viini/laroque';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await tick();
    expect(screen.queryByRole('navigation', { name: 'Päävalikko' })).toBeTruthy(); // fading out, not popped
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Päävalikko' })).toBeNull());
  });

  it('takes the screen underneath out of reach while the wine page or the add modal is open', async () => {
    setSession('ready');
    api.getWine.mockResolvedValue(byId(demo, 'laroque'));
    window.location.hash = '#/';
    await fireEvent(window, new HashChangeEvent('hashchange')); // nav is a module singleton: start on the tab
    const { container } = render(App);
    await screen.findByRole('heading', { name: 'Tänään' });
    const base = container.querySelector<HTMLElement>('.base')!;
    expect(base.contains(screen.getByRole('heading', { name: 'Tänään' }))).toBe(true);
    expect(base.inert).toBe(false);

    window.location.hash = '#/viini/laroque';
    await fireEvent(window, new HashChangeEvent('hashchange'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Château Laroque 2019' })).toBeTruthy();
    expect(base.inert).toBe(true);

    window.location.hash = '#/';
    await fireEvent(window, new HashChangeEvent('hashchange'));
    expect(base.inert).toBe(false);
    await waitFor(() => expect(screen.queryByRole('heading', { level: 1, name: 'Château Laroque 2019' })).toBeNull());

    window.location.hash = '#/lisaa';
    await fireEvent(window, new HashChangeEvent('hashchange'));
    expect(await screen.findByRole('dialog', { name: 'Lisää viini' })).toBeTruthy();
    expect(base.inert).toBe(true);

    window.location.hash = '#/';
    await fireEvent(window, new HashChangeEvent('hashchange'));
    expect(base.inert).toBe(false);
  });
  it('opens the chat as a pushed layer: Tänään under it is out of reach and the tab bar is hidden', async () => {
    setSession('ready');
    api.getWine.mockResolvedValue(byId(demo, 'laroque'));
    window.location.hash = '#/';
    await fireEvent(window, new HashChangeEvent('hashchange'));
    const { container } = render(App);
    await screen.findByRole('heading', { name: 'Tänään' });
    const base = container.querySelector<HTMLElement>('.base')!;

    window.location.hash = '#/apuri';
    await fireEvent(window, new HashChangeEvent('hashchange'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Mitä avataan tänään?' })).toBeTruthy();
    expect(base.inert).toBe(true);
    expect(screen.queryByRole('navigation', { name: 'Päävalikko' })).toBeNull();
    const chat = container.querySelector<HTMLElement>('.layer.chat')!;
    expect(chat.inert).toBe(false);

    // a wine opened from the chat covers it; the chat stays mounted under it
    window.location.hash = '#/viini/laroque';
    await fireEvent(window, new HashChangeEvent('hashchange'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Château Laroque 2019' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Viiniapuri' })).toBeTruthy();
    expect(chat.isConnected).toBe(true);
    expect(chat.inert).toBe(true);

    window.location.hash = '#/apuri';
    await fireEvent(window, new HashChangeEvent('hashchange'));
    expect(chat.inert).toBe(false);
    await waitFor(() => expect(screen.queryByRole('heading', { level: 1, name: 'Château Laroque 2019' })).toBeNull());

    window.location.hash = '#/';
    await fireEvent(window, new HashChangeEvent('hashchange'));
    expect(base.inert).toBe(false);
    await waitFor(() => expect(container.querySelector('.layer.chat')).toBeNull());
    expect(screen.getByRole('navigation', { name: 'Päävalikko' })).toBeTruthy();
  });
});
