import process from 'node:process';

// Run from apps/web, which owns Playwright and the shared Expo preview server.
export default {
  testDir: '.',
  testMatch: 'app-hc-calendar-touch.spec.ts',
  workers: 1,
  timeout: 45_000,
  use: {
    isMobile: true,
    hasTouch: true,
    timezoneId: 'Europe/Warsaw',
    launchOptions: { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH },
  },
};
