import { writable } from 'svelte/store';

export interface ToastState { text: string; undo?: () => void; ms: number }

const state = writable<ToastState | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;

export const toast = { subscribe: state.subscribe };

export function dismiss(): void {
  clearTimeout(timer);
  timer = undefined;
  state.set(null);
}

export function show(text: string, opts: { undo?: () => void; ms?: number } = {}): void {
  clearTimeout(timer);
  const ms = opts.ms ?? (opts.undo ? 4500 : 2600);
  state.set({ text, undo: opts.undo, ms });
  timer = setTimeout(dismiss, ms);
}
