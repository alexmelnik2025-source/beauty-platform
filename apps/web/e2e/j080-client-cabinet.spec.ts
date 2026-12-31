import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { freshAddress } from './addresses';
import {
  bookOnline,
  createSalon,
  failFirst,
  fillSalon,
  foreignWords,
  problemsAtWidths,
  signInClient,
  tabTo,
  warsawDay,
  WEB_LOCALES,
} from './web-salon';

/** J080: "Moje wizyty" of a client with visits in two salons, on the real server. */
test.beforeEach(({ page }) => page.setExtraHTTPHeaders(freshAddress()));
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('J080: visits of two salons fit and speak one language', async ({ page, request }) => {
  test.setTimeout(300_000);
  const email = `j080-${randomUUID()}@example.com`;
  let first = '';
  for (const salonNumber of [1, 2]) {
    const salon = await createSalon(request);
    const data = await fillSalon(salon);
    await bookOnline(request, salon, {
      serviceId: salonNumber === 1 ? data.dear.id : data.free.id,
      staffId: data.long.id,
      start: warsawDay(3) + (salonNumber === 1 ? 'T10:00:00Z' : 'T15:00:00Z'),
      email,
    });
    const [client] = await salon.get<{ id: string }[]>(
      `${salon.org}/customers?search=${encodeURIComponent(email)}`,
    );
    const past = await salon.post(`${salon.base}/appointments`, {
      staffId: data.long.id,
      serviceId: data.dear.id,
      start: warsawDay(-1) + 'T11:00:00Z',
      alreadyHappened: true,
      paid: true,
      customerId: client!.id,
    });
    // The specialist does not work here any more; the visit keeps the name.
    const staff = await salon.get<{ id: string; version: number }>(
      `${salon.base}/staff/${data.long.id}`,
    );
    await salon.patch(`${salon.base}/staff/${data.long.id}`, {
      version: staff.version,
      active: false,
    });
    first ||= past.id;
  }
  await signInClient(page, email);
  const broken: string[] = [];
  const look = async (label: string, locale: string) => {
    broken.push(...(await problemsAtWidths(page, label)));
    broken.push(...(await foreignWords(page, locale)).map((word) => `${label}: "${word}"`));
  };
  for (const locale of WEB_LOCALES) {
    await page.goto(`/${locale}/c`);
    const tabs = page.locator('.tabs--four button');
    await expect(page.locator('main .list-row').first()).toBeVisible();
    await look(`j080-${locale}-upcoming`, locale);
    await tabs.nth(1).click();
    await expect(page.getByTestId('visit-summary')).toBeVisible();
    await expect(page.locator('main a.list-row')).toHaveCount(2);
    await look(`j080-${locale}-past`, locale);
    await tabs.nth(2).click();
    await expect(page.getByTestId('bonuses-app-only')).toBeVisible();
    await look(`j080-${locale}-bonuses`, locale);
    await tabs.nth(3).click();
    await expect(page.locator('main .note')).toBeVisible();
    await look(`j080-${locale}-favorites`, locale);
    await page.goto(`/${locale}/c/${first}`);
    await expect(page.locator('.summary')).toBeVisible();
    await look(`j080-${locale}-visit`, locale);
  }
  expect(broken).toEqual([]);
});

test('J080: a busy server neither signs the client out nor hides the way on', async ({ page }) => {
  await signInClient(page, `j080-${randomUUID()}@example.com`);
  const retry = button(page, 'Spróbuj ponownie');

  await failFirst(page, /\/v1\/client\/me$/, 2); // The menu asks too.
  await page.reload();
  await expect(retry).toBeVisible();
  await expect(button(page, 'Wyślij kod')).toHaveCount(0);

  await failFirst(page, /\/v1\/client\/appointments\?/, 2);
  await retry.click();
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toBeVisible();
  await expect(page.locator('main .spinner')).toHaveCount(0);
  await tabTo(page, retry);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Nie masz zaplanowanych wizyt.')).toBeVisible();
  await expect(retry).toHaveCount(0);
});

test('J080: signing out that did not reach the server does not look signed out', async ({
  page,
}) => {
  await signInClient(page, `j080-${randomUUID()}@example.com`);
  await failFirst(page, /\/v1\/client\/auth\/logout$/);
  const signOut = page.locator('main').getByRole('button', { name: 'Wyloguj' });
  await signOut.click();
  await expect(page.locator('#visits-sign-out-error')).toBeVisible();
  await expect(button(page, 'Nadchodzące')).toBeVisible();
  await signOut.click();
  await expect(button(page, 'Wyślij kod')).toBeVisible();
  await page.reload();
  await expect(button(page, 'Wyślij kod')).toBeVisible();
});
