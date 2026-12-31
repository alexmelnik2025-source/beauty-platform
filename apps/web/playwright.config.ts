import { defineConfig, devices } from '@playwright/test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

// Name new mobile specs with fully stubbed APIs app-<topic>.mocked.spec.ts.
// Existing specs keep their paths via an adjacent app-<topic>.mocked marker.
const mockedApps = [
  '**/app-*.mocked.spec.ts',
  ...readdirSync(join(__dirname, 'e2e'))
    .filter((file) => /^app-[a-z0-9-]+\.mocked$/.test(file))
    .map((file) => `**/e2e/${file.replace(/\.mocked$/, '.spec.ts')}`),
];

/**
 * End-to-end check of the main scenario against a running API + web app + Mailpit
 * (CI starts them; see .github/workflows/ci.yml, job "e2e").
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 4,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.WEB_URL ?? 'http://localhost:3000',
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'app-mocked',
      testMatch: mockedApps,
      fullyParallel: true,
      // Schedule the serial phase even when a mocked test fails.
      teardown: 'chromium',
    },
    {
      name: 'chromium',
      testIgnore: mockedApps,
      workers: 1,
    },
  ],
});
