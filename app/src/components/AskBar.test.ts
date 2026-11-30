import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ openChat: vi.fn(), reset: vi.fn(), send: vi.fn(() => Promise.resolve()) }));
vi.mock('../stores/nav', () => ({ openChat: h.openChat }));
vi.mock('../stores/pairing', () => ({ pairing: { reset: h.reset, send: h.send } }));

import AskBar from './AskBar.svelte';
import { takeAskOrigin, wantsFocus } from '../lib/askOpen';

describe('AskBar', () => {
  afterEach(() => {
    vi.clearAllMocks();
    takeAskOrigin();
    wantsFocus();
  });

  it('opens Viiniapuri from the field with the stand-in field focused inside the tap', async () => {
    render(AskBar);
    await fireEvent.click(screen.getByRole('button', { name: 'Kysy Viiniapurilta' }));
    expect(h.openChat).toHaveBeenCalledOnce();
    expect(document.activeElement?.id).toBe('ask-proxy');
    expect(h.reset).not.toHaveBeenCalled();
  });

  it('starts a new conversation with a ready-made question', async () => {
    render(AskBar);
    await fireEvent.click(screen.getByRole('button', { name: 'Mitä grilliruoalle?' }));
    expect(h.reset).toHaveBeenCalledOnce();
    expect(h.send).toHaveBeenCalledWith('Mitä grilliruoalle?');
    expect(h.reset.mock.invocationCallOrder[0]).toBeLessThan(h.openChat.mock.invocationCallOrder[0]);
    expect(h.openChat.mock.invocationCallOrder[0]).toBeLessThan(h.send.mock.invocationCallOrder[0]);
  });

  it('offers the first three ready-made questions', () => {
    render(AskBar);
    expect(screen.getByRole('button', { name: 'Mikä pitäisi juoda pian?' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Kevyt viini alkuillaksi' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Jotain juhlavaa lauantaille' })).toBeNull();
  });
});
