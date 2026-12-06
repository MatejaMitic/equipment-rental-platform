import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser',
  workers: 1,
  fullyParallel: false,
  timeout: 100000,
  reporter: 'list',
  use: {
    channel: process.env.RENTAL_BROWSER_CHANNEL || 'chrome',
    headless: true,
    locale: 'sr-Latn-RS',
    timezoneId: 'Europe/Belgrade',
    permissions: ['camera'],
    launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
  },
});
