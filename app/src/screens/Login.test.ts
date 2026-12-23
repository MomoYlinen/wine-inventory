import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const signIn = vi.hoisted(() => vi.fn());
vi.mock('../stores/session', () => ({ signIn }));

import Login from './Login.svelte';

/** Every non-blank text node outside the visually hidden labels. */
function visibleText(root: HTMLElement): string[] {
  const out: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.textContent?.trim();
    if (t && !(n.parentElement && n.parentElement.closest('.sr'))) out.push(t);
  }
  return out;
}

describe('Login', () => {
  beforeEach(() => signIn.mockReset());

  it('shows only the name, the button and the two placeholders', () => {
    const { container } = render(Login);
    expect(visibleText(container).sort()).toEqual(['Kirjaudu', 'Viinikellari']);
    expect(screen.getByPlaceholderText('Sähköposti')).toBeTruthy();
    expect(screen.getByPlaceholderText('Salasana')).toBeTruthy();
  });

  it('stands five drawn bottles in warm light above the name', () => {
    const { container } = render(Login);
    const bottles = [...container.querySelectorAll('svg.ph')];
    expect(bottles).toHaveLength(5);
    expect(bottles.map((b) => [...b.classList].find((c) => c.startsWith('ph-')))).toEqual(['ph-white', 'ph-rose', 'ph-red', 'ph-spark', 'ph-sweet']);
    expect(screen.getByRole('heading', { level: 1, name: 'Viinikellari' })).toBeTruthy();
  });

  it('gives both fields an accessible name and the right input hints', () => {
    render(Login);
    const email = screen.getByLabelText('Sähköposti');
    const pass = screen.getByLabelText('Salasana');
    expect(email.getAttribute('type')).toBe('email');
    expect(email.getAttribute('autocomplete')).toBe('username');
    expect(email.getAttribute('autocapitalize')).toBe('none');
    expect(email.getAttribute('spellcheck')).toBe('false');
    expect(email.getAttribute('inputmode')).toBe('email');
    expect(pass.getAttribute('type')).toBe('password');
    expect(pass.getAttribute('autocomplete')).toBe('current-password');
  });

  it('asks for both fields when submitted empty', async () => {
    signIn.mockResolvedValue('empty');
    const { container } = render(Login);
    await fireEvent.click(screen.getByRole('button', { name: 'Kirjaudu' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Syötä sähköposti ja salasana.');
    expect(visibleText(container).sort()).toEqual(['Kirjaudu', 'Syötä sähköposti ja salasana.', 'Viinikellari']);
  });

  it('shows the fixed message for a rejected sign-in, never the server text', async () => {
    signIn.mockResolvedValue('invalid');
    render(Login);
    await fireEvent.input(screen.getByLabelText('Sähköposti'), { target: { value: 'a@b.fi' } });
    await fireEvent.input(screen.getByLabelText('Salasana'), { target: { value: 'x' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Kirjaudu' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Väärä sähköposti tai salasana.');
    expect(signIn).toHaveBeenCalledWith('a@b.fi', 'x');
  });

  it('says the connection failed when signing in could not reach the server', async () => {
    signIn.mockResolvedValue('offline');
    render(Login);
    await fireEvent.click(screen.getByRole('button', { name: 'Kirjaudu' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Yhteys katkesi. Yritä uudelleen.');
  });

  it('submits on Enter and clears the error when typing again', async () => {
    signIn.mockResolvedValue('invalid');
    render(Login);
    const pass = screen.getByLabelText('Salasana');
    await fireEvent.input(pass, { target: { value: 'x' } });
    await fireEvent.submit(pass.closest('form')!);
    await screen.findByRole('alert');
    await fireEvent.input(pass, { target: { value: 'xy' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('disables the button while signing in and ignores a second submit', async () => {
    let resolve!: (v: string) => void;
    signIn.mockReturnValue(new Promise((r) => (resolve = r)));
    render(Login);
    const form = screen.getByLabelText('Salasana').closest('form')!;
    await fireEvent.submit(form);
    await fireEvent.submit(form);
    expect(signIn).toHaveBeenCalledTimes(1);
    expect((screen.getByRole('button', { name: 'Kirjaudu' }) as HTMLButtonElement).disabled).toBe(true);
    resolve('ok');
    await waitFor(() => expect((screen.getByRole('button', { name: 'Kirjaudu' }) as HTMLButtonElement).disabled).toBe(false));
  });

  describe('tapping a field', () => {
    function pointer(coarse: boolean) {
      const real = window.matchMedia;
      window.matchMedia = vi.fn((q: string) => ({ matches: coarse && q.includes('coarse'), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
      return () => { window.matchMedia = real; };
    }

    // The page lifts the form over the keyboard itself: iOS scrolling the field into view as well would throw it about.
    it('takes the focus on a touch screen without letting the browser scroll', async () => {
      const restore = pointer(true);
      try {
        render(Login);
        const email = screen.getByLabelText('Sähköposti');
        const focus = vi.spyOn(email, 'focus');
        expect(await fireEvent.mouseDown(email)).toBe(false); // the browser's own focus, which scrolls, is off
        expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
        expect(document.activeElement).toBe(email);
        expect(await fireEvent.mouseDown(email)).toBe(true); // already typing: a tap places the cursor as usual
      } finally { restore(); }
    });

    it('leaves a mouse click to the browser', async () => {
      const restore = pointer(false);
      try {
        render(Login);
        expect(await fireEvent.mouseDown(screen.getByLabelText('Sähköposti'))).toBe(true);
      } finally { restore(); }
    });
  });
});
