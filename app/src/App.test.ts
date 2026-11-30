import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import App from './App.svelte';

describe('App', () => {
  it('shows the app name', () => {
    render(App);
    expect(screen.getByText('Viinikellari')).toBeTruthy();
  });
});
