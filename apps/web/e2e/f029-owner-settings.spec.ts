import { randomUUID } from 'node:crypto';
import { expect, test, type APIResponse } from '@playwright/test';
import { freshAddress } from './addresses';
import { clearTestMarkets, enableTestMarket, placeSalon } from './location-countries';
import { waitForEmail } from './mailpit';
import { openSettingsCard } from './settings';

test.use({ extraHTTPHeaders: freshAddress() });
test.afterEach(clearTestMarkets);

async function json(response: APIResponse) {
  await expect(response).toBeOK();
  return response.json();
}

test('F029: changing salon country keeps local hours and disabling booking closes the client link', async ({
  page,
  browser,
}) => {
  const api = page.request;
  const email = 'f029-' + randomUUID() + '@example.com';
  const password = randomUUID();
  await expect(
    await api.post('/v1/auth/register', { data: { email, password, name: 'Owner F029' } }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  expect(token).toBeTruthy();
  await expect(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  ).toBeOK();
  const login = await json(await api.post('/v1/auth/login', { data: { email, password } }));
  const headers = { Authorization: 'Bearer ' + login.accessToken };
  const post = async (path: string, data: object) => json(await api.post(path, { headers, data }));
  const org = await post('/v1/organizations', { name: 'F029 Studio' });
  const locations = '/v1/organizations/' + org.id + '/locations';
  const salon = await post(locations, {
    name: 'Studio F029 ' + randomUUID(),
    addressLine: 'Polna 1',
    city: 'Warszawa',
    postalCode: '00-001',
    onlineBookingEnabled: true,
    bookingTerms: 'Regulamin salonu F029',
    privacyPolicy: 'Polityka prywatności salonu F029',
  });
  const base = locations + '/' + salon.id;
  const client = await browser.newPage({ viewport: { width: 320, height: 800 } });
  try {
    const service = await post(base + '/services', {
      name: 'Strzyżenie F029',
      durationMinutes: 30,
      priceGrosze: 8000,
    });
    await post(base + '/staff', { displayName: 'Anna', serviceIds: [service.id] });
    await page.goto('/pl/app/team');
    await page.getByRole('button', { name: /^Anna/ }).click();
    const sheet = page.getByRole('dialog');
    await sheet
      .locator('.day-row')
      .filter({ hasText: 'Poniedziałek' })
      .getByRole('button', { name: '+ przedział' })
      .click();
    await sheet.getByLabel('Poniedziałek Od').fill('09:15');
    await sheet.getByLabel('Poniedziałek Do').fill('17:45');
    await sheet.getByRole('button', { name: 'Zapisz', exact: true }).click();
    await expect(sheet).toBeHidden();

    enableTestMarket('TR');
    await page.goto('/pl/app/settings');
    await openSettingsCard(page, 'Salon');
    const country = page.getByLabel('Kraj salonu');
    const currency = page.getByLabel('Waluta cen');
    const zone = page.getByLabel('Strefa czasowa');
    await expect(country).toHaveValue('PL');
    await expect(currency).toHaveValue('PLN');
    await country.selectOption('TR');
    await expect(currency).toHaveValue('TRY');
    await expect(zone).toHaveValue('Europe/Istanbul');
    async function save() {
      await page.locator('form.page').getByRole('button', { name: 'Zapisz' }).click();
      await expect(page.getByText('Zapisano')).toBeVisible();
    }
    // The salon has prices in złoty: they never become lira by themselves.
    await page.locator('form.page').getByRole('button', { name: 'Zapisz' }).click();
    await expect(page.locator('#salon-country-error')).toContainText('kwoty w PLN');
    placeSalon(salon.id, 'TR', 'TRY', 'Europe/Istanbul');
    await page.reload();
    await openSettingsCard(page, 'Salon');
    await expect(country).toHaveValue('TR');
    await expect(currency).toHaveValue('TRY');
    await expect(zone).toHaveValue('Europe/Istanbul');

    const path = '/v1/public/locations/' + salon.slug;
    expect(await json(await client.request.get(path))).toMatchObject({
      currency: 'TRY',
      timezone: 'Europe/Istanbul',
    });
    await client.goto('/pl/b/' + salon.slug);
    const cut = client.getByRole('button', { name: /Strzyżenie F029/ }).first();
    await expect(cut).toContainText(/80.*(TRY|₺)/);
    await client.getByTestId('salon-more').locator('summary').first().click();
    await client.locator('.opening-hours summary').click();
    await expect(client.getByRole('row', { name: /poniedziałek/i })).toContainText('09:15–17:45');

    await page.goto('/pl/app/online-booking');
    await openSettingsCard(page, 'Rezerwacje online');
    const online = page.getByRole('checkbox', { name: 'Przyjmuj rezerwacje online' });
    await expect(online).toBeChecked();
    await online.uncheck();
    await save();
    await page.reload();
    await openSettingsCard(page, 'Rezerwacje online');
    await expect(online).not.toBeChecked();
    expect((await client.request.get(path)).status()).toBe(404);
    await client.reload();
    await expect(
      client.getByText('Ten salon nie przyjmuje teraz rezerwacji online.'),
    ).toBeVisible();
    await expect(cut).toHaveCount(0);
  } finally {
    await client.close();
    const current = await json(await api.get(base, { headers }));
    if (current.onlineBookingEnabled)
      await expect(
        await api.patch(base, {
          headers,
          data: { version: current.version, onlineBookingEnabled: false },
        }),
      ).toBeOK();
  }
});
