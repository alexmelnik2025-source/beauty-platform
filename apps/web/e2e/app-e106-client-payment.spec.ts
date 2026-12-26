import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const locale of ['uk', 'ru'] as const)
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 750 }, isMobile: true });
    test('payment notice, consent and confirmation fit at 200%', async ({ page }) => {
      const { path, slot } = await mockBookingSteps(page, '11:00', {
        mood: false,
        note: false,
        drinks: [],
      });
      const person = { id: 'e106', locale, email: 'maria@example.com' };
      await page.route('**/client/me', (r) => r.fulfill({ json: person }));
      await page.route('**/client/me/contact', (r) =>
        r.fulfill({ json: { ...person, name: 'Anna', phone: '+48600100200' } }),
      );
      await page.route('**/client/holds/*/confirm', (r) =>
        r.fulfill({ status: 409, json: { error: { code: 'BOOKING_PAY_FIRST' } } }),
      );
      await page.goto(app.url + path.replace('/pl/', '/' + locale + '/'));
      const b = DICTIONARIES[locale].book;
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      await button(/^Ola,/).click();
      await button(slot.time).click();
      await button(b.reserve).click();
      const alert = page.getByRole('alert');
      await expect(alert).toHaveText(b.payNotice);
      const size = () => alert.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const normal = await size();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      await expect.poll(size).toBeCloseTo(normal * 2, 1);
      const terms = page.getByRole('checkbox', { name: b.acceptTerms, exact: true });
      for (const el of [alert, button(b.acceptPayNotice), terms]) {
        await el.scrollIntoViewIfNeeded();
        await expect(el).toBeVisible();
        expect(await el.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
      }
      await terms.click();
      await expect(terms).toBeChecked();
    });
  });
