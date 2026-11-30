import { defineConfig, devices } from '@playwright/test';

const phone = {
  ...devices['Pixel 7'],
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  locale: 'fi-FI',
  timezoneId: 'Europe/Helsinki',
};

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: { baseURL: 'http://localhost:5173/wine-inventory/', trace: 'retain-on-failure' },
  projects: [
    { name: 'light', use: { ...phone, colorScheme: 'light' } },
    { name: 'dark', use: { ...phone, colorScheme: 'dark' } },
  ],
  webServer: [
    {
      // The local Edge Function only allows this origin, so the port is fixed.
      command: 'npm run dev -- --port 5173 --strictPort',
      url: 'http://localhost:5173/wine-inventory/',
      reuseExistingServer: true,
    },
    {
      // The built app: it has the service worker and the oauth and upload pages.
      command: 'npm run build && cp -R ../web/. dist/ && npx vite preview --port 4173 --strictPort',
      url: 'http://localhost:4173/wine-inventory/',
      reuseExistingServer: true,
      timeout: 180_000,
    },
  ],
});
