import { describe, expect, it } from 'vitest';
import { getConfig } from './config';

describe('getConfig', () => {
  it('uses the local Supabase stack on localhost', () => {
    expect(getConfig('localhost').supabaseUrl).toBe('http://127.0.0.1:54321');
    expect(getConfig('127.0.0.1').supabaseUrl).toBe('http://127.0.0.1:54321');
  });

  it('uses production only on momoylinen.github.io', () => {
    expect(getConfig('momoylinen.github.io').functionUrl).toBe(
      'https://mavnjqkekhfvzpwdupmc.supabase.co/functions/v1/wine-mcp',
    );
  });

  it('uses the local stack on every other host, including LAN addresses', () => {
    for (const host of ['192.168.1.20', 'mac.local', '10.0.0.5', 'example.test', '']) {
      expect(getConfig(host).supabaseUrl, host).toBe('http://127.0.0.1:54321');
    }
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
