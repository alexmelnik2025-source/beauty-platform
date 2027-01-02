import { expect, test } from '@playwright/test';
import { pl } from '../lib/i18n/pl';
import { addStaff, createSalon, signInCabinet, warsawDay } from './web-salon';

test('a manual visit can skip its confirmation without changing the next booking', async ({
  request,
  browser,
}) => {
  const salon = await createSalon(request);
  const service = await salon.post(`${salon.base}/services`, {
    name: 'Haircut',
    durationMinutes: 30,
    priceGrosze: 9000,
  });
  const staff = await addStaff(salon, 'Anna', [service.id]);
  const page = await signInCabinet(browser, salon);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(`/pl/app/calendar?date=${warsawDay(5)}`);
  await page.addStyleTag({ content: 'html {font-size: 130% !important}' });
  const open = page.getByRole('button', { name: pl.calendar.newAppointment, exact: true });
  await open.click();
  const sheet = page.getByRole('dialog').last();
  const skip = sheet.getByRole('checkbox', { name: 'Nie wysyłaj potwierdzenia' });
  const reminders = sheet.getByText(pl.appointment.reminders);
  await expect(skip).not.toBeChecked();
  await expect(reminders).toBeVisible();
  await sheet.locator('input[type=date]').fill(warsawDay(-1));
  await expect(skip).toHaveCount(0);
  await expect(reminders).toHaveCount(0);
  await sheet.locator('input[type=date]').fill(warsawDay(5));
  await sheet.getByRole('combobox', { name: pl.appointment.service }).selectOption(service.id);
  await sheet.getByRole('combobox', { name: pl.appointment.staff }).selectOption(staff.id);
  await sheet.getByLabel(pl.appointment.name, { exact: true }).fill('Jan Testowy');
  await sheet.locator('input[type=tel]').fill('600100200');
  await sheet.locator('input[type=email]').fill('jan@example.com');
  await skip.check();
  await expect(reminders).toBeVisible();
  expect(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/appointments') && r.request().method() === 'POST',
  );
  await sheet.getByRole('button', { name: pl.appointment.create, exact: true }).click();
  const response = await saved;
  expect(response.status()).toBe(201);
  expect(response.request().postDataJSON().skipConfirmation).toBe(true);
  await expect(sheet).toHaveCount(0);
  await open.click();
  await expect(skip).not.toBeChecked();
});
