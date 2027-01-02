import { expect, test, type Page } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { openMessageRow } from './message-row';
import { pl } from '../../mobile-business/src/locales/pl';
import { openBusinessMenu, serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 700 }, locale: 'pl-PL' });

const org = '**/v1/organizations/er';
const base = org + '/locations/salon';
const location = {
  id: 'salon',
  name: 'Salon ER',
  timezone: 'Europe/Warsaw',
  version: 1,
  reminderHoursBefore: 24,
  waitlistHoldMinutes: 10,
  rebookReminderDays: 30,
  rebookReminderText: 'Salon',
};
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

async function enter(page: Page, role: 'owner' | 'manager' | 'staff') {
  await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'er-test'));
  await page.route('**/v1/**', (route) => route.abort());
  await page.route('**/v1/auth/refresh', (route) =>
    route.fulfill({ json: { accessToken: 'access', refreshToken: 'er-test' } }),
  );
  await page.route('**/v1/me', (route) =>
    route.fulfill({
      json: { user: { id: role }, organizations: [{ id: 'er', name: 'Salon ER', role }] },
    }),
  );
  await page.route(org + '/locations', (route) => route.fulfill({ json: [location] }));
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.navigation.more }).click();
}

test('manager sees the template validation error beside the submitted field', async ({ page }) => {
  await enter(page, 'manager');
  await page.route(base, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: location })
      : route.fulfill({
          status: 400,
          json: { error: { details: [{ path: 'rebookReminderText', message: 'Invalid text' }] } },
        }),
  );
  await openBusinessMenu(page, pl.messages.open);
  await openMessageRow(page, pl.messages.rebook);
  const field = page.getByRole('textbox', { name: pl.messages.rebookText });
  await field.fill('Wiadomość'.repeat(40));
  await page.getByRole('button', { name: pl.messages.save, exact: true }).click();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription('! ' + pl.messages.badText);
  await expect(field).toHaveValue('Wiadomość'.repeat(40));
});

test('release validates the note and retries only the failed client list read', async ({
  page,
}) => {
  await enter(page, 'owner');
  const guardPath = base + '/cancellation-guard';
  const name = 'Aleksandra'.repeat(22);
  let reads = 0;
  const writes: unknown[] = [];
  await page.route(guardPath, (route) =>
    route.fulfill({
      json: {
        enabled: true,
        version: 1,
        maxChanges: null,
        windowHours: 720,
        lateCancelMinutes: null,
        maxNoShows: 2,
        action: 'approval',
      },
    }),
  );
  await page.route(guardPath + '/clients', (route) => {
    reads++;
    // 1: the list, 2: the check that nobody lifted the mark meanwhile, 3: the refresh.
    if (reads === 3) return route.abort();
    return route.fulfill({
      json: {
        currency: 'PLN',
        items:
          reads <= 2
            ? [
                {
                  customerId: 'one',
                  name,
                  rule: 'salon',
                  reasons: ['no_shows'],
                  noShows: 2,
                  noShowAmountGrosze: 0,
                },
              ]
            : [],
      },
    });
  });
  await page.route('**/one/release', (route) => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { customerId: 'one', releasedAt: '2027-01-08T10:00:00.000Z' } });
  });
  await openBusinessMenu(page, pl.guard.open);
  await page.getByRole('button', { name: pl.guard.releaseOne.replace('{name}', name) }).click();
  const note = page.getByRole('textbox', { name: fill(pl.guard.note, { currency: 'zł' }) });
  const submit = page.getByRole('button', { name: pl.guard.releaseYes, exact: true });
  await note.fill('X'.repeat(501));
  await expect(note).toHaveAccessibleDescription('! ' + pl.messages.badText);
  await expect(submit).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await note.fill('OK');
  await submit.evaluate((el) => {
    (el as HTMLElement).click();
    (el as HTMLElement).click();
  });
  await page.getByRole('button', { name: pl.day.refresh, exact: true }).click();
  await expect(page.getByText(pl.guard.none, { exact: true })).toBeVisible();
  expect(reads).toBe(4);
  expect(writes).toEqual([{ note: 'OK' }]);
});

test('staff menu keeps management settings and audit history private', async ({ page }) => {
  await enter(page, 'staff');
  for (const name of [pl.guard.open, pl.messages.open, pl.history.open]) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
});

test('history retries an older page from the banner and keeps the last visible entry', async ({
  page,
}) => {
  await enter(page, 'owner');
  const cursors: (string | null)[] = [];
  const name = 'Strzyżenie'.repeat(30);
  await page.route(org + '/audit-log?*', (route) => {
    const before = new URL(route.request().url()).searchParams.get('before');
    cursors.push(before);
    if (cursors.length === 2) return route.abort();
    return route.fulfill({
      json: {
        items: [
          {
            id: before ?? 'first',
            entityName: before ? 'Starsza' : name,
            action: 'service.created',
            at: '2026-11-30T01:05:00Z',
          },
        ],
        next: before ? null : 'older',
      },
    });
  });
  await openBusinessMenu(page, pl.history.open);
  const first = page.getByRole('listitem', { name: new RegExp(name) });
  await expect(first).toBeVisible();
  await page.getByRole('button', { name: pl.history.more }).click();
  const retry = page
    .getByTestId('offline-banner')
    .getByRole('button', { name: pl.offline.retry, exact: true });
  await expect(retry).toBeVisible();
  expect((await retry.boundingBox())!.y).toBeLessThan((await first.boundingBox())!.y);
  await retry.click();
  await expect(first).toBeVisible();
  await expect(page.getByRole('listitem', { name: /Starsza/ })).toBeVisible();
  expect(cursors).toEqual([null, 'older', 'older']);
});
