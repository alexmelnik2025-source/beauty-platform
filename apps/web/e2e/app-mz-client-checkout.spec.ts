import { mockMarketSalon, openSalonProductFromMarket, recentMarketSalons } from './market-fixture';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { shippingSummary } from '../../mobile-client/src/locales/shippingSummary';
import { formatPrice } from '../../mobile-client/src/format';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 } });

for (const locale of ['pl', 'en', 'uk', 'ru'] as const)
  test.describe(locale, () => {
    test.use({ locale });
    test('free courier at the threshold and a fresh code after rejection', async ({ page }) => {
      const t = DICTIONARIES[locale];
      const product = formatPrice(4500, 'PLN', locale);
      const fee = formatPrice(0, 'PLN', locale);
      const app = await serveApp('mobile-client');
      try {
        const salon = { name: 'Studio', slug: 'studio', city: 'Warszawa', addressLine: 'Polna 2' };
        const shippingTerms = {
          currency: 'PLN',
          fulfillment: ['shipping'],
          shippingPriceGrosze: 1500,
          freeShippingFromGrosze: 4500,
        };
        await page.route('**/v1/**', (route) => route.fulfill({ json: {} }));
        await recentMarketSalons(page, salon);
        await mockMarketSalon(page, salon);
        await page.route('**/v1/public/locations/studio/products', (r) =>
          r.fulfill({
            json: {
              ...shippingTerms,
              products: [{ id: 'serum', name: 'Serum MZ', available: true, priceGrosze: 4500 }],
            },
          }),
        );
        await page.route('**/shop/orders', (route) =>
          route.fulfill({
            status: 400,
            json: { error: { code: 'INVALID_CODE', message: 'Invalid or expired order code' } },
          }),
        );
        await page.goto(app.url);
        const button = (name: string | RegExp) => page.getByRole('button', { name });
        await button(homeWords(locale).cosmetics + ', ' + t.shipping.pickup).click();
        await button(/^Serum MZ,/).click();
        await openSalonProductFromMarket(page, salon.name, t.shop.title, /^Serum MZ,/);
        await button(fill(t.shipping.courier, { price: '0 zł' })).click();
        await button(shippingSummary[locale].details).click();
        await expect(page.getByText(fill(t.shipping.free, { price: product }))).toBeVisible();
        await expect(
          page.getByText(fill(t.shipping.total, { product, fee, total: product })),
        ).toBeVisible();
        for (const [label, value] of [
          [t.book.name, 'Anna'],
          [t.book.email, 'anna@example.com'],
          [t.book.phone, '600100200'],
          [t.shipping.street, 'Polna 2'],
          [t.shipping.city, 'Warszawa'],
          [t.shipping.postalCode, '00-001'],
        ] as const)
          await page.getByRole('textbox', { name: label, exact: true }).fill(value);
        await button(t.signIn.sendCode).click();
        const code = page.getByLabel(t.signIn.code, { exact: true });
        await code.fill('123456');
        await button(t.shipping.submit).click();
        await expect(code).toHaveAccessibleDescription('! ' + t.signIn.badCode);
        await expect(button(t.shipping.submit)).toBeDisabled();
        await code.fill('654321');
        await expect(button(t.shipping.submit)).toBeEnabled();
        await button(t.signIn.resend).click();
        await expect(code).toHaveValue('');
        await expect(page.getByLabel(t.shipping.street, { exact: true })).toHaveValue('Polna 2');
      } finally {
        app.server.close();
      }
    });
  });
