import { fireEvent, render, screen } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock('../stores/session', async () => {
  const { writable } = await import('svelte/store');
  return {
    session: writable({ status: 'ready', member: { id: '1', name: 'Momo' } }),
    signOut: h.signOut,
  };
});

import ProfileMenu from './ProfileMenu.svelte';

describe('ProfileMenu', () => {
  beforeEach(() => h.signOut.mockReset());

  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Profiili ja uloskirjautuminen' }));

  it('shows the member initial and keeps the menu closed at first', () => {
    render(ProfileMenu);
    expect(screen.getByRole('button', { name: 'Profiili ja uloskirjautuminen' }).textContent?.trim()).toBe('M');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('shows who is signed in and the sign-out item', async () => {
    render(ProfileMenu);
    await open();
    expect(screen.getByRole('menu').textContent).toContain('Kirjautuneena: Momo');
    expect(screen.getByRole('menuitem', { name: 'Kirjaudu ulos' })).toBeTruthy();
  });

  it('signs out once when the item is clicked', async () => {
    render(ProfileMenu);
    await open();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Kirjaudu ulos' }));
    expect(h.signOut).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape', async () => {
    render(ProfileMenu);
    await open();
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on a tap outside the menu', async () => {
    render(ProfileMenu);
    await open();
    await fireEvent.click(screen.getByTestId('menu-catcher'));
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
