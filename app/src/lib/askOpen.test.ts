import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flood, floodOpen, startAsk, takeAskOrigin, wantsFocus } from './askOpen';

type Run = { el: Element; keyframes: Keyframe[]; options: KeyframeAnimationOptions; anim: { onfinish: null | (() => void) } };
let runs: Run[] = [];
const realAnimate = Element.prototype.animate;

function field(x = 16, y = 422, w = 358, h = 56) {
  const el = document.createElement('button');
  el.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect;
  document.body.append(el);
  return el;
}

function chatLayer() {
  const layer = document.createElement('div');
  layer.innerHTML = '<h1 data-ask-rise>Mitä avataan tänään?</h1><p data-ask-rise>Apua</p><div data-ask-composer></div>';
  const composer = layer.querySelector<HTMLElement>('[data-ask-composer]')!;
  composer.getBoundingClientRect = () => ({ x: 16, y: 762, left: 16, top: 762, width: 358, height: 56, right: 374, bottom: 818, toJSON: () => ({}) }) as DOMRect;
  document.body.append(layer);
  return layer;
}

describe('askOpen', () => {
  beforeEach(() => {
    runs = [];
    Element.prototype.animate = function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
      const anim = { onfinish: null as null | (() => void), cancel: vi.fn() };
      runs.push({ el: this, keyframes, options, anim });
      return anim as unknown as Animation;
    } as typeof Element.prototype.animate;
  });
  afterEach(() => {
    Element.prototype.animate = realAnimate;
    document.body.innerHTML = '';
    takeAskOrigin();
    wantsFocus();
    floodOpen.set(false);
    vi.restoreAllMocks();
    delete (window as { matchMedia?: unknown }).matchMedia;
  });

  it('hands the field position to the transition once', () => {
    startAsk(field(), { focus: false });
    expect(takeAskOrigin()?.top).toBe(422);
    expect(takeAskOrigin()).toBeNull();
    expect(get(floodOpen)).toBe(true);
  });

  it('focuses the stand-in field inside the tap and asks the chat to take the focus over', () => {
    const proxy = document.createElement('textarea');
    proxy.id = 'ask-proxy';
    document.body.append(proxy);
    startAsk(field(), { focus: true });
    expect(document.activeElement).toBe(proxy);
    expect(wantsFocus()).toBe(true);
    expect(wantsFocus()).toBe(false);
  });

  it('floods the chat out of the field, docks the composer and removes the ring when done', () => {
    startAsk(field(), { focus: false });
    const layer = chatLayer();
    const config = flood(layer);
    expect(config.duration).toBe(1100);
    const clip = runs.find((r) => r.el === layer)!;
    expect(clip.keyframes[0]).toEqual({ clipPath: 'circle(28px at 195px 450px)' });
    const dock = runs.find((r) => (r.el as HTMLElement).dataset.askComposer !== undefined)!;
    expect(dock.keyframes[0]).toMatchObject({ transform: 'translateY(-340px)' });
    expect(document.querySelectorAll('.ask-ring')).toHaveLength(1);
    runs.find((r) => r.el.classList.contains('ask-ring'))!.anim.onfinish?.();
    expect(document.querySelectorAll('.ask-ring')).toHaveLength(0);
  });

  it('keeps the chat parts from taking taps until they have risen in', () => {
    startAsk(field(), { focus: false });
    const layer = chatLayer();
    flood(layer);
    const h1 = layer.querySelector<HTMLElement>('h1')!;
    expect(h1.style.pointerEvents).toBe('none');
    runs.find((r) => r.el === h1)!.anim.onfinish?.();
    expect(h1.style.pointerEvents).toBe('');
  });

  it('never leaves two rings', () => {
    startAsk(field(), { focus: false });
    flood(chatLayer());
    startAsk(field(), { focus: false });
    flood(chatLayer());
    expect(document.querySelectorAll('.ask-ring')).toHaveLength(1);
  });

  it('only fades with reduced motion', () => {
    window.matchMedia = vi.fn(() => ({ matches: true }) as MediaQueryList);
    startAsk(field(), { focus: false });
    const config = flood(chatLayer());
    expect(runs).toHaveLength(0);
    expect(config.css?.(0.5, 0.5)).toBe('opacity: 0.5');
  });

  it('slides in as before when the chat was not opened from the field', () => {
    const config = flood(chatLayer());
    expect(runs).toHaveLength(0);
    expect(config.duration).toBe(380);
  });
});
