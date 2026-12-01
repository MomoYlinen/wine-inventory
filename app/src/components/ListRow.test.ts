import { fireEvent, render, screen } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import ListRow from './ListRow.svelte';

const meta = createRawSnippet(() => ({ render: () => '<span>Alko 26,98 €</span>' }));
const LONG = 'Domaine '.repeat(16).slice(0, 120);

describe('ListRow', () => {
  it('shows title, sub and the meta snippet, and opens on tap', async () => {
    const onopen = vi.fn();
    render(ListRow, { type: 'red', photoUrl: null, photoKind: null, title: 'Ogier 2024', sub: 'Rhône · Punainen', meta, onopen });
    expect(screen.getByText('Ogier 2024')).toBeTruthy();
    expect(screen.getByText('Rhône · Punainen')).toBeTruthy();
    expect(screen.getByText('Alko 26,98 €')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button'));
    expect(onopen).toHaveBeenCalledOnce();
  });

  it('a 120-character name without a photo stays in one line over the type placeholder', () => {
    const { container } = render(ListRow, { type: 'white', photoUrl: null, photoKind: null, title: LONG, sub: '', meta, onopen: () => {} });
    expect(LONG).toHaveLength(120);
    const name = container.querySelector('.name') as HTMLElement;
    expect(name.textContent).toBe(LONG);
    expect(container.querySelector('.thumb img')).toBeNull();
    expect(container.querySelector('.thumb .ph-white')).not.toBeNull();
    expect(name.closest('button')?.querySelectorAll('.name')).toHaveLength(1); // one text line, ellipsised by CSS
  });

  it('shows the photo when there is one, the placeholder when it fails to load', async () => {
    const { container } = render(ListRow, { type: 'red', photoUrl: 'https://x/p.png', photoKind: 'web', title: 'A', sub: '', meta, onopen: () => {} });
    const img = container.querySelector('.thumb img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('https://x/p.png');
    expect(img.classList.contains('web')).toBe(true);
    await fireEvent.error(img);
    expect(container.querySelector('.thumb img')).toBeNull();
    expect(container.querySelector('.thumb .ph-red')).not.toBeNull();
  });
});
