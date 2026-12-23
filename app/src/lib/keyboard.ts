// Is the on-screen keyboard up? Browsers do not say, so it is read from the visible area: when clearly more
// of the screen is covered than a toolbar would take, something big (the keyboard) is over the page.

/** A browser bar coming and going changes the visible height by less than this; a keyboard by much more. */
const MIN_COVERED = 120;

export const keyboardUp = (full: number, visible: number): boolean => full - visible > MIN_COVERED;

/** The part of the window that nothing covers, in px from the window's top. */
export type Visible = { top: number; height: number };

type Win = Pick<Window, 'innerHeight' | 'visualViewport' | 'addEventListener' | 'removeEventListener'>;

/**
 * Calls `set` with whether the keyboard is up and what is left visible, now and whenever that may have changed.
 * The full height is the tallest the window has been since the phone was last turned: on iOS the window keeps its
 * height under the keyboard and only the visible area shrinks (and may move down the window), elsewhere the window
 * shrinks with it. Returns a stop function.
 */
export function watchKeyboard(set: (up: boolean, visible: Visible) => void, win: Win = window): () => void {
  const vv = win.visualViewport;
  if (!vv) return () => {};
  let full = 0;
  const check = () => {
    if (vv.scale > 1.01) return; // zoomed in by hand: the visible area is smaller, but nothing covers the page
    full = Math.max(full, win.innerHeight, vv.height);
    set(keyboardUp(full, vv.height), { top: vv.offsetTop, height: vv.height });
  };
  const turned = () => {
    full = 0;
    check();
  };
  vv.addEventListener('resize', check);
  vv.addEventListener('scroll', check);
  win.addEventListener('orientationchange', turned);
  check();
  return () => {
    vv.removeEventListener('resize', check);
    vv.removeEventListener('scroll', check);
    win.removeEventListener('orientationchange', turned);
  };
}
