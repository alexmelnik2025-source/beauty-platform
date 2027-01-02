import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, LOCALE_TAGS } from '../lib/i18n/locales';
import { formatDay, formatServicePrice } from '../lib/time';
import { mockBookingSteps } from './booking-steps-fixture';

async function checkWidth(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
}

for (const width of [320, 390, 1440]) {
  for (const locale of ['pl', 'de'] as const) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test.describe(`N128 web booking · ${width} · ${locale} · ${colorScheme}`, () => {
        const mobile = width < 600;
        test.use({
          viewport: { width, height: mobile ? 800 : 900 },
          isMobile: mobile,
          hasTouch: mobile,
          locale: LOCALE_TAGS[locale],
          colorScheme,
        });

        test('guest books from the salon page without the app', async ({ page }) => {
          const { slot, service, staff } = await mockBookingSteps(page);
          const t = DICTIONARIES[locale];
          const tag = LOCALE_TAGS[locale];
          const email = 'n128@example.com';
          const requests: unknown[] = [];
          page.on('request', (request) => {
            if (request.method() === 'POST' && request.url().includes('/v1/public/')) {
              requests.push(request.postDataJSON());
            }
          });
          await page.route(/\/v1\/client\/me(\/contact)?$/, (r) =>
            r.fulfill({ status: 401, json: {} }),
          );
          await page.route('**/v1/public/holds/nz/code', (r) =>
            r.fulfill({ json: { channel: 'email' } }),
          );
          await page.route('**/v1/public/holds/nz/confirm', (r) =>
            r.fulfill({
              json: {
                appointment: { ...slot, service, staff },
                manageToken: 'n128',
                signedIn: false,
                accountCreated: false,
              },
            }),
          );
          await page.route('**/appointments/n128/products', (r) =>
            r.fulfill({
              json: {
                currency: 'PLN',
                canChange: true,
                reservations: [],
                available: [],
              },
            }),
          );

          await page.goto(`/${locale}/b/studio-nz`);
          await expect(page.getByRole('heading', { name: 'Studio NZ' })).toBeVisible();
          await expect(page.getByText(/Marszałkowska 1,.*Warszawa/)).toBeVisible();
          const more = page.getByTestId('salon-more').locator('summary');
          await expect(more).toContainText(t.profile.description);
          await more.click();
          await checkWidth(page);
          await more.click();
          const price = formatServicePrice(service.priceGrosze, 'PLN', tag);
          const haircut = page.getByRole('button', { name: /^Strzyżenie/ });
          await expect(haircut).toContainText(price);
          await haircut.click();
          const specialist = page.getByRole('button', { name: /^Ola/ });
          await expect(specialist).toBeVisible();
          await checkWidth(page);
          await specialist.click();
          await page.getByRole('button', { name: formatDay(slot.date, tag), exact: true }).click();
          const time = page.getByRole('button', { name: slot.time, exact: true });
          await expect(time).toBeVisible();
          await checkWidth(page);
          await time.click();

          const summary = page.locator('.summary');
          const when = slot.time + ' · ' + formatDay(slot.date, tag, { short: true });
          await expect(summary).toContainText(when);
          await expect(summary).toContainText(`${service.name} · ${staff.displayName} · ${price}`);
          await checkWidth(page);
          await page.getByLabel(t.booking.name).fill('Anna Test');
          await page.locator('input[type=tel]').fill('600123456');
          await page.locator('input[type=email]').fill(email);
          await page.locator('#booking-terms').check();
          await page.getByRole('button', { name: t.booking.sendCode }).click();
          await page.getByLabel(t.booking.codeTitle).fill('123456');
          await checkWidth(page);
          await page.getByRole('button', { name: t.booking.confirm, exact: true }).click();

          await expect(page.getByRole('heading', { name: t.booking.doneTitle })).toBeVisible();
          await expect(summary).toContainText(when);
          await expect(summary).toContainText(`${service.name} · ${staff.displayName}`);
          await expect(summary).toContainText('Studio NZ, Marszałkowska 1, Warszawa');
          await checkWidth(page);
          expect(requests).toMatchObject([
            { serviceId: service.id, staffId: staff.id, start: slot.start },
            {
              holdToken: 'token',
              email,
              locale,
              acceptTerms: true,
              name: 'Anna Test',
              phone: '+48600123456',
            },
            { holdToken: 'token', code: '123456' },
          ]);
        });
      });
    }
  }
}
