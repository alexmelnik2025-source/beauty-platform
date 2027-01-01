import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { addressWords } from '../../mobile-client/src/locales/marketAddress';
import { freshAddress } from './addresses';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { openClientTab } from './client-tabs';
import { waitForEmail } from './mailpit';
import { recentMarketSalons, salonStock } from './market-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

test('Market and profile share one address across language changes and reloads at 130%', async ({
  page,
}) => {
  const app = await serveApp('mobile-client');
  const email = 'market-a12-' + Date.now() + '@example.com';
  const pl = DICTIONARIES.pl,
    en = DICTIONARIES.en;
  const panel = page.getByRole('tabpanel');
  const button = (name: string) => panel.getByRole('button', { name, exact: true });
  const input = (name: string) => panel.getByRole('textbox', { name, exact: true });
  try {
    const headers = freshAddress();
    const url = app.url + '/v1/client/auth/';
    expect(
      (await page.request.post(url + 'code', { headers, data: { email, locale: 'pl' } })).status(),
    ).toBe(202);
    const mail = await waitForEmail(email, /Kod logowania/);
    const code = mail.text.match(/\b\d{6}\b/)![0];
    const verified = await page.request.post(url + 'verify', {
      headers,
      data: { email, code, clientType: 'mobile' },
    });
    expect(verified.ok()).toBeTruthy();
    await page.addInitScript(
      (token) => localStorage.setItem('beauty.client.session', token),
      (await verified.json()).token,
    );
    await page.goto(app.url);
    await openClientTab(page, 'profile');
    await enlargeText(panel.getByText(addressWords.pl.choose, { exact: true }));
    await button(addressWords.pl.choose).click();
    await expect(button('Polska')).toHaveAttribute('aria-pressed', 'false');
    await button('Polska').click();
    await button(addressWords.pl.save).click();
    await expectFits(button('Polska · PLN'));
    await openClientTab(page, 'market');
    await button('Polska · PLN').click();
    await button(addressWords.pl.address).click();
    await input(pl.shipping.street).fill('Długa 5');
    await input(pl.shipping.city).fill('Warszawa');
    await input(addressWords.pl.postalCode).fill('00001');
    await input(pl.book.phone).fill('123');
    await button(addressWords.pl.save).click();
    await expectFits(panel.getByText('! ' + addressWords.pl.invalidPostal));
    await expectFits(panel.getByText('! ' + addressWords.pl.invalidPhone));
    await input(addressWords.pl.postalCode).fill('00-001');
    await input(pl.book.phone).fill('501 234 567');
    await button(addressWords.pl.save).click();
    await expectFits(button('Polska · Warszawa · PLN'));
    await openClientTab(page, 'profile');
    await button(pl.language).click();
    await button('English').click();
    // Without DisplayNames the API country name stays the same after switching languages.
    await button('Polska · Warszawa · PLN').click();
    await expect(input(en.book.phone)).toHaveValue('+48501234567');
    await expect(input(addressWords.en.postalCode)).toHaveValue('00-001');
    await input(en.shipping.city).fill('Kraków');
    await input(en.shipping.street).fill('Rynek 2');
    await input(addressWords.en.postalCode).fill('31-001');
    await button(addressWords.en.save).click();
    await expectFits(button('Polska · Kraków · PLN'));
    await page.reload();
    await openClientTab(page, 'market');
    await enlargeText(panel.getByText('Polska · Kraków · PLN', { exact: true }));
    await button('Polska · Kraków · PLN').click();
    await expect(input(en.shipping.street)).toHaveValue('Rynek 2');
    await page.route(
      '**/v1/client/market',
      (route) =>
        route.fulfill({
          status: 400,
          json: {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Unavailable',
              details: [{ path: 'country' }],
            },
          },
        }),
      { times: 1 },
    );
    await button(addressWords.en.save).click();
    await expectFits(panel.getByText('! ' + addressWords.en.unavailable));
    await expect(input(en.shipping.street)).toHaveValue('Rynek 2');
  } finally {
    app.server.close();
  }
});

test('guest confirms a market change and sees incompatible basket items without a new total', async ({
  page,
}) => {
  const app = await serveApp('mobile-client');
  const words = addressWords.pl;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  try {
    await recentMarketSalons(page, { slug: 'test-a12', name: 'Studio' });
    // The shared shop has only this salon's product.
    await page.route('**/v1/public/shop/products*', (route) =>
      route.fulfill({ status: 404, json: {} }),
    );
    await page.route('**/v1/public/locations/test-a12/products?country=PL', (route) =>
      route.fulfill({
        json: salonStock([
          { id: 'mask', name: 'Maska', category: 'hair_care', priceGrosze: 1650, available: true },
        ]),
      }),
    );
    await page.route('**/v1/client/market/countries', async (route) => {
      const response = await route.fetch();
      const { countries } = await response.json();
      await route.fulfill({
        json: {
          selection: null,
          countries: [
            ...countries,
            {
              ...countries[0],
              country: 'LV',
              name: 'Latvija',
              currency: 'EUR',
              defaultLanguage: 'lv',
              phonePrefix: '+371',
              localPhonePattern: '^[0-9]{8}$',
              postalCodePattern: '^LV-[0-9]{4}$',
              addressFields: ['city', 'street', 'postalCode'],
            },
          ],
        },
      });
    });
    await page.goto(app.url);
    await openClientTab(page, 'market');
    await enlargeText(page.getByText(words.choose, { exact: true }));
    await button(words.choose).click();
    await button('Polska').click();
    await button(words.save).click();
    await button('Dodaj do koszyka: Maska, Studio').click();
    await button('Polska · PLN').click();
    await button('Latvija').click();
    await button(words.address).click();
    const fields = page.getByRole('tabpanel').getByRole('textbox');
    await expect(fields.first()).toHaveAttribute('aria-label', DICTIONARIES.pl.shipping.city);
    await fields.nth(0).fill('Rīga');
    await fields.nth(1).fill('Brīvības 1');
    await fields.nth(2).fill('LV-1001');
    await fields.nth(3).fill('20123456');
    await expectFits(button(words.confirm));
    await button(words.confirm).click();
    await expectFits(button('Latvija · Rīga · EUR'));
    await button('Koszyk, 1').click();
    const dialog = page.getByRole('dialog');
    await expectFits(dialog.getByText(words.unavailableItems));
    await expect(dialog.getByText('Razem', { exact: true })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Usuń z koszyka: Maska, Studio' }).click();
    await expect(dialog.getByText('Koszyk jest pusty')).toBeVisible();
  } finally {
    app.server.close();
  }
});
