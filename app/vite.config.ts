import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { svelteTesting } from '@testing-library/svelte/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => ({
  base: '/wine-inventory/',
  plugins: [
    svelte(),
    // Testing Library's browser resolve conditions and auto-cleanup: Vitest only, never the app build.
    ...(mode === 'test' ? [svelteTesting()] : []),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Viinikellari',
        short_name: 'Viinikellari',
        lang: 'fi',
        display: 'standalone',
        start_url: '/wine-inventory/',
        scope: '/wine-inventory/',
        theme_color: '#1C1C1E',
        background_color: '#F2F2F7',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,webp,woff2}'],
        navigateFallbackDenylist: [/^\/wine-inventory\/oauth\//, /^\/wine-inventory\/upload\//],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
    setupFiles: ['src/test-setup.ts'],
  },
}));
