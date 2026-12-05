import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

const printPath = '/pl/app/calendar/print';
const printLabel = 'Drukuj plan dnia';

async function expectNoDayPrint(page: Page) {
  await expect(page.getByText(printLabel, { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: printLabel })).toHaveCount(0);
  await expect(page.getByRole('link', { name: printLabel })).toHaveCount(0);
  await expect(page.getByTitle(printLabel)).toHaveCount(0);
  await expect(page.locator(`a[href*="${printPath}"]`)).toHaveCount(0);
}

test('the salon owner cannot print the day plan from the calendar, menu or old address', async ({
  page,
}) => {
  const { email, today } = JSON.parse(
    execFileSync(process.execPath, [resolve('../api/scripts/demo-gestalt/index.mjs'), '--e2e'], {
      encoding: 'utf8',
    }),
  );
  await page.setExtraHTTPHeaders(freshAddress());
  await expect(await page.request.post('/v1/auth/code', { data: { email } })).toBeOK();
  const mail = await waitForEmail(email, /Kod logowania do aplikacji salonu/);
  const code = /Kod: (\d{6})/.exec(mail.text)![1];
  await expect(await page.request.post('/v1/auth/code/verify', { data: { email, code } })).toBeOK();

  await test.step('Open the Polish calendar and check its toolbar and sidebar', async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/pl/app/calendar?date=' + today);
    await expect(page.getByTestId('calendar-day')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Kalendarz', exact: true }).first()).toBeVisible();
    await expectNoDayPrint(page);
    await page.screenshot({ path: 'e2e/screenshots/c9-calendar.png' });
  });

  await test.step('Open the full menu on a phone', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('link', { name: 'Więcej', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Mój salon' })).toBeVisible();
    await expectNoDayPrint(page);
    await page.screenshot({ path: 'e2e/screenshots/c9-menu.png', fullPage: true });
  });

  await test.step('Visit the former print address directly', async () => {
    const response = await page.goto(printPath + '?date=' + today);
    expect(response).not.toBeNull();
    if (response!.status() !== 404) {
      expect(response!.ok()).toBe(true);
      await expect(page).not.toHaveURL((url) => url.pathname.replace(/\/$/, '') === printPath);
    }
    await page.screenshot({ path: 'e2e/screenshots/c9-old-address.png' });
  });
});
