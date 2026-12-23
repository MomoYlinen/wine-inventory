import { describe, expect, it, vi } from 'vitest';
import { keyboardUp, watchKeyboard } from './keyboard';

/** A window stand-in whose visible area (visualViewport) can shrink the way it does when the keyboard opens. */
function fakeWindow(innerHeight = 844, withViewport = true) {
  const vv = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, scale: 1 });
  const win = Object.assign(new EventTarget(), { innerHeight, visualViewport: withViewport ? vv : null });
  const resize = (h: number) => { vv.height = h; vv.dispatchEvent(new Event('resize')); };
  return { win: win as unknown as Window, vv, resize };
}

describe('keyboardUp', () => {
  it('is true only when clearly more than a toolbar\'s worth of the screen is covered', () => {
    expect(keyboardUp(844, 844)).toBe(false);
    expect(keyboardUp(844, 780)).toBe(false); // a browser bar appearing is not a keyboard
    expect(keyboardUp(844, 724)).toBe(false); // exactly 120 px is still not
    expect(keyboardUp(844, 508)).toBe(true);
  });
});

describe('watchKeyboard', () => {
  it('reports false at once, true when the visible area shrinks, and false again when it comes back', () => {
    const { win, resize } = fakeWindow();
    const set = vi.fn();
    watchKeyboard(set, win);
    expect(set).toHaveBeenLastCalledWith(false, expect.anything());
    resize(508);
    expect(set).toHaveBeenLastCalledWith(true, expect.anything());
    resize(844);
    expect(set).toHaveBeenLastCalledWith(false, expect.anything());
  });

  it('also works where the whole window shrinks with the keyboard (it remembers the full height)', () => {
    const { win, resize } = fakeWindow();
    const set = vi.fn();
    watchKeyboard(set, win);
    (win as unknown as { innerHeight: number }).innerHeight = 508;
    resize(508);
    expect(set).toHaveBeenLastCalledWith(true, expect.anything());
  });

  it('says which part of the screen is still visible, also when the browser moves the page under the keyboard', () => {
    const { win, vv, resize } = fakeWindow();
    const set = vi.fn();
    watchKeyboard(set, win);
    resize(508);
    expect(set).toHaveBeenLastCalledWith(true, { top: 0, height: 508 });
    vv.offsetTop = 336;
    vv.dispatchEvent(new Event('scroll'));
    expect(set).toHaveBeenLastCalledWith(true, { top: 336, height: 508 });
  });

  it('a page zoomed in by hand is not a keyboard', () => {
    const { win, vv, resize } = fakeWindow();
    const set = vi.fn();
    watchKeyboard(set, win);
    vv.scale = 2;
    resize(422);
    expect(set).not.toHaveBeenCalledWith(true, expect.anything());
  });

  it('starts over after the phone is turned', () => {
    const { win, vv } = fakeWindow();
    const set = vi.fn();
    watchKeyboard(set, win);
    (win as unknown as { innerHeight: number }).innerHeight = 390;
    vv.height = 390;
    win.dispatchEvent(new Event('orientationchange'));
    expect(set).toHaveBeenLastCalledWith(false, expect.anything()); // landscape is shorter, but nothing covers it
  });

  it('stops listening when asked', () => {
    const { win, vv, resize } = fakeWindow();
    const set = vi.fn();
    const stop = watchKeyboard(set, win);
    stop();
    set.mockClear();
    resize(508);
    vv.dispatchEvent(new Event('scroll'));
    expect(set).not.toHaveBeenCalled();
  });

  it('does nothing in a browser without a visual viewport', () => {
    const { win } = fakeWindow(844, false);
    const set = vi.fn();
    expect(() => watchKeyboard(set, win)()).not.toThrow();
    expect(set).not.toHaveBeenCalled();
  });
});
