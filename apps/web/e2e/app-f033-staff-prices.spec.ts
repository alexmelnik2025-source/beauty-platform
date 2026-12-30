import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { signInForBooking } from './booking-account';
import { seedBusinessLocale } from './business-locale';
import { expandBusinessRow, openBusinessMenu, serveApp } from './mobile-app';

// This needs the real API and Mailpit, so it runs in chromium.
test.use({
  viewport: { width: 320, height: 800 },
  isMobile: true,
  extraHTTPHeaders: freshAddress(),
});

test('F033: a salon changes and clears one specialist’s price across both apps', async ({
  page,
  context,
  request,
}) => {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const locations = await request.get(salon.base + '/locations', { headers });
  await expect(locations).toBeOK();
  const [site] = await locations.json();
  const location = salon.base + '/locations/' + site.id;
  await expect(
    await request.patch(location, {
      headers,
      data: {
        version: site.version,
        onlineBookingEnabled: true,
        bookingTerms: 'F033 booking terms',
        privacyPolicy: 'F033 privacy policy',
      },
    }),
  ).toBeOK();
  const staff = { Authorization: 'Bearer ' + (await salon.login('staff')).accessToken };
  const business = await serveApp('mobile-business');
  const client = await serveApp('mobile-client');
  try {
    await seedBusinessLocale(page);
    await page.addInitScript(
      (token) => localStorage.setItem('beauty.business.refreshToken', token),
      (await salon.login('owner')).refreshToken,
    );
    await page.goto(business.url);
    await openBusinessMenu(page, 'Usługi');
    const heading = page.getByRole('heading', { name: 'Usługi', exact: true });
    const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const originalSize = await fontSize();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    expect(await fontSize()).toBeCloseTo(originalSize * 2, 1);

    async function edit(previous: string, next: string) {
      await expandBusinessRow(page, 'EJ Cut');
      await page.getByRole('button', { name: 'Zmień: EJ Cut' }).click();
      const price = page.getByLabel('Własna cena — EJ Staff (zł)');
      await expect(price).toHaveValue(previous);
      await expect(page.getByLabel('Własna cena — EJ Colleague (zł)')).toHaveValue('');
      await price.fill(next);
      await page.getByRole('button', { name: 'Zapisz', exact: true }).click();
      await expect(price).toBeHidden();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    }

    async function staffPrices() {
      const response = await request.get(location + '/staff-prices', { headers: staff });
      await expect(response).toBeOK();
      return (await response.json()).prices;
    }

    await edit('', '65,50');
    expect(await staffPrices()).toEqual([expect.objectContaining({ priceGrosze: 6550 })]);

    const customer = await context.newPage();
    await customer.goto(client.url + '/pl/b/' + site.slug);
    const service = customer.getByRole('button', { name: 'EJ Cut', exact: true });
    await expect(service).toHaveAccessibleDescription(/\b65,50\s*zł/);
    await service.click();
    await signInForBooking(customer, 'f033-' + randomUUID() + '@example.com');
    await expect(customer.getByRole('button', { name: /^EJ Colleague/ })).toHaveAccessibleName(
      /\b80\s*zł/,
    );
    const specialist = customer.getByRole('button', { name: /^EJ Staff/ });
    await expect(specialist).toHaveAccessibleName(/\b65,50\s*zł/);
    await specialist.click();
    await customer
      .getByRole('button', { name: /^\d{2}:\d{2}/ })
      .first()
      .click();
    await expect(customer.getByText(/EJ Cut · EJ Staff · .*65,50\s*zł/)).toBeVisible();

    await edit('65,50', '');
    expect(await staffPrices()).toEqual([]);
    await customer.reload();
    await expect(service).toHaveAccessibleDescription(/\b80\s*zł/);
  } finally {
    business.server.close();
    client.server.close();
  }
});
