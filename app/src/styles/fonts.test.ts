import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const app = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(app, p), 'utf8');

describe('display font', () => {
  it('ships Instrument Serif with its licence', () => {
    const font = resolve(app, 'public/fonts/instrument-serif-latin.woff2');
    expect(existsSync(font)).toBe(true);
    expect(statSync(font).size).toBeGreaterThan(10_000);
    expect(read('public/fonts/OFL.txt')).toContain('SIL Open Font License');
  });

  it('declares the face and the display token', () => {
    const base = read('src/styles/base.css');
    expect(base).toContain("font-family: 'Instrument Serif'");
    expect(base).toContain('font-display: swap');
    expect(base).toContain('fonts/instrument-serif-latin.woff2');
    expect(read('src/styles/tokens.css')).toMatch(/--font-display:\s*'Instrument Serif'/);
  });

  it('precaches the font for offline use', () => {
    expect(read('vite.config.ts')).toMatch(/globPatterns:\s*\[[^\]]*woff2/);
  });
});
