import { fireEvent, render, screen } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { describe, expect, it } from 'vitest';
import TabBar from './TabBar.svelte';
import { nav } from '../stores/nav';

describe('TabBar', () => {
  it('marks the current tab and switches tab on tap', async () => {
    render(TabBar);
    expect(screen.getByRole('button', { name: 'Tänään' }).getAttribute('aria-current')).toBe('page');
    await fireEvent.click(screen.getByRole('button', { name: 'Kellari' }));
    expect(get(nav).tab).toBe('cellar');
    expect(screen.getByRole('button', { name: 'Kellari' }).getAttribute('aria-current')).toBe('page');
  });
});
