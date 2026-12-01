import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNav } from './nav';

const fire = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

describe('nav', () => {
  beforeEach(() => {
    window.location.hash = '';
  });

  it('starts from the hash on load', () => {
    window.location.hash = '#/kellari';
    expect(get(createNav(window).nav)).toEqual({ tab: 'cellar', wineId: null, from: 'cellar', view: 'cellar', add: false, chat: false });
  });

  it('opens a wine over the cellar by default when loaded from a wine link', () => {
    window.location.hash = '#/viini/abc';
    expect(get(createNav(window).nav)).toEqual({ tab: 'cellar', wineId: 'abc', from: 'cellar', view: 'cellar', add: false, chat: false });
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
  describe('the chat (Viiniapuri)', () => {
    const settle = () => new Promise((r) => setTimeout(r, 20));

    it('openChat opens the chat over Tänään at #/apuri', () => {
      const n = createNav(window);
      n.goTab('today');
      n.openChat();
      expect(get(n.nav)).toEqual({ tab: 'today', wineId: null, from: 'today', view: 'cellar', add: false, chat: true });
      expect(window.location.hash).toBe('#/apuri');
    });

    it('a wine opened from the chat keeps the chat open, and closing it returns to #/apuri', async () => {
      const n = createNav(window);
      n.goTab('today');
      n.openChat();
      n.openWine('a');
      expect(get(n.nav)).toMatchObject({ wineId: 'a', chat: true });
      expect(window.location.hash).toBe('#/viini/a');
      n.back();
      await settle();
      expect(get(n.nav)).toEqual({ tab: 'today', wineId: null, from: 'today', view: 'cellar', add: false, chat: true });
      expect(window.location.hash).toBe('#/apuri');
    });

    it('back from the chat leaves it on Tänään', async () => {
      const n = createNav(window);
      n.goTab('today');
      n.openChat();
      n.back();
      await settle();
      expect(get(n.nav)).toEqual({ tab: 'today', wineId: null, from: 'today', view: 'cellar', add: false, chat: false });
      expect(window.location.hash).toBe('#/');
    });

    it('back from the chat, then from a wine opened from it, pops both entries', async () => {
      const n = createNav(window);
      n.goTab('today');
      n.openChat();
      n.openWine('a');
      n.back();
      await settle();
      n.back();
      await settle();
      expect(get(n.nav)).toMatchObject({ tab: 'today', wineId: null, chat: false });
      expect(window.location.hash).toBe('#/');
    });

    it('a cold start on #/apuri opens the chat over Tänään, and back goes to Tänään', () => {
      window.location.hash = '#/apuri';
      const n = createNav(window);
      expect(get(n.nav)).toEqual({ tab: 'today', wineId: null, from: 'today', view: 'cellar', add: false, chat: true });
      n.back();
      expect(get(n.nav)).toMatchObject({ tab: 'today', chat: false });
      expect(window.location.hash).toBe('#/');
    });

    describe('the browser back button from a wine to the chat', () => {
      afterEach(() => vi.restoreAllMocks());

      it('after a cold start on #/apuri: back() then goes to #/ without leaving the app', async () => {
        window.location.hash = '#/apuri';
        const n = createNav(window);
        n.openWine('a');
        window.history.back(); // the browser's own back button
        await settle();
        expect(window.location.hash).toBe('#/apuri');
        expect(get(n.nav)).toMatchObject({ wineId: null, chat: true });
        const historyBack = vi.spyOn(window.history, 'back');
        n.back();
        expect(historyBack).not.toHaveBeenCalled();
        expect(window.location.hash).toBe('#/');
        expect(get(n.nav)).toEqual({ tab: 'today', wineId: null, from: 'today', view: 'cellar', add: false, chat: false });
      });

      it('from Tänään: back() then pops the chat entry and ends on Tänään', async () => {
        const n = createNav(window);
        n.goTab('today');
        n.openChat();
        n.openWine('a');
        window.history.back(); // the browser's own back button
        await settle();
        expect(window.location.hash).toBe('#/apuri');
        const historyBack = vi.spyOn(window.history, 'back');
        n.back();
        expect(historyBack).toHaveBeenCalledTimes(1);
        await settle();
        expect(window.location.hash).toBe('#/');
        expect(get(n.nav)).toEqual({ tab: 'today', wineId: null, from: 'today', view: 'cellar', add: false, chat: false });
      });
    });

    it('a hashchange to #/ closes the chat', () => {
      const n = createNav(window);
      n.openChat();
      window.location.hash = '#/';
      fire();
      expect(get(n.nav)).toMatchObject({ tab: 'today', chat: false });
    });
  });
  describe('Kellari views', () => {
    it('parses the three hashes', () => {
      for (const [h, view] of [['#/kellari', 'cellar'], ['#/kellari/toiveet', 'wish'], ['#/kellari/juodut', 'drunk']] as const) {
        window.location.hash = h;
        expect(get(createNav(window).nav)).toEqual({ tab: 'cellar', wineId: null, from: 'cellar', view, add: false, chat: false });
      }
    });

    it('goView writes the hash and sets the view', () => {
      const n = createNav(window);
      n.goView('wish');
      expect(window.location.hash).toBe('#/kellari/toiveet');
      expect(get(n.nav)).toMatchObject({ tab: 'cellar', view: 'wish' });
      n.goView('drunk');
      expect(window.location.hash).toBe('#/kellari/juodut');
      n.goView('cellar');
      expect(window.location.hash).toBe('#/kellari');
    });

    it('a hashchange to a view hash changes the view', () => {
      const n = createNav(window);
      window.location.hash = '#/kellari/juodut';
      fire();
      expect(get(n.nav)).toMatchObject({ tab: 'cellar', view: 'drunk' });
    });

    it('back from a wine opened in Juodut returns to #/kellari/juodut', async () => {
      const n = createNav(window);
      n.goView('drunk');
      n.openWine('a');
      expect(get(n.nav)).toMatchObject({ wineId: 'a', from: 'cellar', view: 'drunk' });
      n.back();
      await new Promise((r) => setTimeout(r, 20));
      expect(get(n.nav)).toMatchObject({ wineId: null, tab: 'cellar', view: 'drunk' });
      expect(window.location.hash).toBe('#/kellari/juodut');
    });

    it('the tab bar returns to the last view used; Tänään does not forget it', () => {
      const n = createNav(window);
      n.goView('wish');
      n.goTab('today');
      expect(window.location.hash).toBe('#/');
      n.goTab('cellar');
      expect(window.location.hash).toBe('#/kellari/toiveet');
      expect(get(n.nav)).toMatchObject({ tab: 'cellar', view: 'wish' });
    });

    it('asking for the search opens the Kellarissa view', () => {
      const n = createNav(window);
      n.goView('drunk');
      n.goTab('today');
      n.goTab('cellar', { focusSearch: true });
      expect(get(n.nav)).toMatchObject({ view: 'cellar' });
      expect(window.location.hash).toBe('#/kellari');
    });
  });

  describe('buy mode', () => {
    it('openBuy pushes #/osta/<id> over the wine, with the title', () => {
      const n = createNav(window);
      n.openWine('w1');
      n.openBuy('w1', 'Château Laroque');
      expect(window.location.hash).toBe('#/osta/w1');
      expect(get(n.nav)).toMatchObject({ wineId: 'w1', add: true, buyWineId: 'w1', buyTitle: 'Château Laroque' });
    });

    it('opened cold, the link is the add modal over the wine, in buy mode', () => {
      window.location.hash = '#/osta/abc';
      expect(get(createNav(window).nav)).toMatchObject({ tab: 'cellar', wineId: 'abc', add: true, buyWineId: 'abc' });
    });

    it('closeAdd returns to the wine page, in app and cold', () => {
      const n = createNav(window);
      n.openWine('w1');
      n.openBuy('w1');
      n.closeAdd();
      expect(get(n.nav)).toMatchObject({ wineId: 'w1', add: false });
      expect(get(n.nav).buyWineId).toBeUndefined();
      window.location.hash = '#/osta/w2';
      const cold = createNav(window);
      cold.closeAdd();
      expect(window.location.hash).toBe('#/viini/w2');
      expect(get(cold.nav)).toMatchObject({ wineId: 'w2', add: false });
    });

    it('the browser back button from the buy flow lands on the wine', () => {
      const n = createNav(window);
      n.openWine('w1');
      n.openBuy('w1');
      window.location.hash = '#/viini/w1';
      fire();
      expect(get(n.nav)).toMatchObject({ wineId: 'w1', add: false });
    });
  });
});
