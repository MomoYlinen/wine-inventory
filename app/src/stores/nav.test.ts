import { get } from 'svelte/store';
import { beforeEach, describe, expect, it } from 'vitest';
import { createNav } from './nav';

const fire = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

describe('nav', () => {
  beforeEach(() => {
    window.location.hash = '';
  });

  it('starts from the hash on load', () => {
    window.location.hash = '#/kellari';
    expect(get(createNav(window).nav)).toEqual({ tab: 'cellar', wineId: null, from: 'cellar', add: false });
  });

  it('opens a wine over the cellar by default when loaded from a wine link', () => {
    window.location.hash = '#/viini/abc';
    expect(get(createNav(window).nav)).toEqual({ tab: 'cellar', wineId: 'abc', from: 'cellar', add: false });
  });

  it('opens the add modal over Tänään when loaded from #/lisaa', () => {
    window.location.hash = '#/lisaa';
    expect(get(createNav(window).nav)).toMatchObject({ tab: 'today', add: true, wineId: null });
  });

  it('goTab sets the tab and the hash', () => {
    const n = createNav(window);
    n.goTab('cellar');
    expect(get(n.nav).tab).toBe('cellar');
    expect(window.location.hash).toBe('#/kellari');
    n.goTab('today');
    expect(window.location.hash).toBe('#/');
  });

  it('goTab can ask the cellar search to take focus, once', () => {
    const n = createNav(window);
    expect(n.consumeFocusSearch()).toBe(false);
    n.goTab('cellar', { focusSearch: true });
    expect(get(n.nav).tab).toBe('cellar');
    expect(n.consumeFocusSearch()).toBe(true);
    expect(n.consumeFocusSearch()).toBe(false);
  });

  it('a plain goTab, or a later tab change, leaves no focus request behind', () => {
    const n = createNav(window);
    n.goTab('cellar', { focusSearch: true });
    n.goTab('today');
    expect(n.consumeFocusSearch()).toBe(false);
    n.goTab('cellar');
    expect(n.consumeFocusSearch()).toBe(false);
  });

  it('openWine from the cellar remembers where it came from', () => {
    const n = createNav(window);
    n.goTab('cellar');
    n.openWine('a');
    expect(get(n.nav)).toMatchObject({ wineId: 'a', from: 'cellar' });
    expect(window.location.hash).toBe('#/viini/a');
  });

  it('back returns to the tab the wine was opened from', async () => {
    const n = createNav(window);
    n.goTab('cellar');
    n.openWine('a');
    n.back();
    await new Promise((r) => setTimeout(r, 20));
    expect(get(n.nav)).toMatchObject({ wineId: null, tab: 'cellar' });
    expect(window.location.hash).toBe('#/kellari');
  });

  it('back with no history goes to the tab the wine came from', () => {
    window.location.hash = '#/viini/a';
    const n = createNav(window);
    n.back();
    expect(get(n.nav)).toMatchObject({ wineId: null, tab: 'cellar' });
    expect(window.location.hash).toBe('#/kellari');
  });

  it('a hashchange to #/ closes the wine', () => {
    const n = createNav(window);
    n.goTab('cellar');
    n.openWine('a');
    window.location.hash = '#/';
    fire();
    expect(get(n.nav)).toMatchObject({ wineId: null, tab: 'today' });
  });

  it('openAdd and closeAdd toggle the modal', async () => {
    const n = createNav(window);
    n.goTab('today');
    n.openAdd();
    expect(get(n.nav).add).toBe(true);
    expect(window.location.hash).toBe('#/lisaa');
    n.closeAdd();
    await new Promise((r) => setTimeout(r, 20));
    expect(get(n.nav).add).toBe(false);
    expect(window.location.hash).toBe('#/');
  });
});
