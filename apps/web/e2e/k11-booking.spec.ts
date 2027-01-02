import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { formatDay } from '../lib/time';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { addStaff, createSalon, emailCode, warsawDay } from './web-salon';

test('K11: a guest can move and cancel the same visit from the confirmation email', async ({
  request,
  page,
  browser,
  baseURL,
}) => {
  const salon = await createSalon(request);
  const service = await salon.post(salon.base + '/services', {
    name: 'Haircut',
    durationMinutes: 30,
    priceGrosze: 9000,
  });
  await addStaff(salon, 'Anna', [service.id]);
  const email = 'k11-' + randomUUID() + '@example.com';
  await page.setExtraHTTPHeaders(freshAddress());
  await page.goto('/pl/b/' + salon.slug);
  await page.getByRole('button', { name: /^Haircut/ }).click();
  await page.getByRole('button', { name: /^Anna/ }).click();
  await page.getByRole('button', { name: formatDay(warsawDay(2), 'pl-PL') }).click();
  await page.getByRole('button', { name: '10:00', exact: true }).click();
  await page.getByLabel('Imię i nazwisko').fill('Anna Maria');
  await page.getByLabel('Telefon').fill('+48600100300');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel(/Akceptuję regulamin/).check();
  await page.getByRole('button', { name: 'Wyślij kod' }).click();
  const code = page.getByLabel('Kod z e-maila');
  await code.fill(await emailCode(email, /Kod potwierdzenia/));
  await code.press('Enter');
  await expect(page.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();

  const mail = await waitForEmail(email, /Wizyta potwierdzona/);
  const link = /\/pl\/m\/\S+/.exec(mail.text)![0];
  // Open the email in a separate browser context without the booking cookies.
  const visit = await browser.newPage({ baseURL, extraHTTPHeaders: freshAddress() });
  const summary = visit.locator('.summary').first();
  const button = (name: string) => visit.getByRole('button', { name, exact: true });
  await visit.goto(link);
  await expect(summary).toContainText('Haircut · Anna');
  await expect(summary).toContainText('10:00');
  await button('Zmień termin').click();
  await button(formatDay(warsawDay(3), 'pl-PL')).click();
  await button('12:00').click();
  await button('Tak, przenieś').click();
  await expect(visit.getByText('Termin zmieniony.')).toBeVisible();
  await visit.reload();
  await expect(summary).toContainText(
    '12:00 · ' + formatDay(warsawDay(3), 'pl-PL', { short: true }),
  );
  await button('Odwołaj wizytę').click();
  await button('Tak, odwołaj').click();
  await expect(visit.getByText('Wizyta odwołana.').first()).toBeVisible();
  await visit.reload();
  await expect(summary).toContainText('Odwołana');
  await expect(button('Zmień termin')).toHaveCount(0);
  await expect(button('Odwołaj wizytę')).toHaveCount(0);
  await visit.close();
});
