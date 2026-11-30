import { describe, expect, it } from 'vitest';
import { getConfig } from './config';

describe('getConfig', () => {
  it('uses the local Supabase stack on localhost', () => {
    expect(getConfig('localhost').supabaseUrl).toBe('http://127.0.0.1:54321');
    expect(getConfig('127.0.0.1').supabaseUrl).toBe('http://127.0.0.1:54321');
  });

  it('uses production on any other host', () => {
    expect(getConfig('momoylinen.github.io').functionUrl).toBe(
      'https://mavnjqkekhfvzpwdupmc.supabase.co/functions/v1/wine-mcp',
    );
  });

  it('holds public values only: no secret keys and no JWT-style keys', () => {
    for (const host of ['localhost', 'momoylinen.github.io']) {
      const config = getConfig(host);
      for (const [key, value] of Object.entries(config)) {
        expect(key.toLowerCase()).not.toContain('secret');
        expect(value.startsWith('eyJ')).toBe(false);
      }
    }
  });
});
