import { expect, test } from '@playwright/test';
import { en } from '../lib/i18n/en';
import { fill } from '../lib/i18n/locales';
import { auditBase, installAuditSession } from './audit-business';

test.use({ viewport: { width: 320, height: 800 } });

for (const locale of ['pl', 'en']) {
  test(`${locale}: shop staff see the reservation period for a single day`, async ({ page }) => {
    await installAuditSession(page, 'staff', { manageShop: true });
    await page.route('**' + auditBase, (route) =>
      route.fulfill({
        json: { id: 'loc', shopFulfillment: ['pickup_at_salon'], shopReservationDays: 1 },
      }),
    );
    await page.goto('/' + locale + '/app/shop/settings');
    await page.addStyleTag({ content: 'html {font-size:200% !important}' });
    const text = page.getByTestId('shop-reservation-days').locator('p');
    await expect(text).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await text.innerText()).toBe(
      locale === 'pl'
        ? 'Dni po wizycie: 1.'
        : 'Days after the visit to collect a reserved product: 1.',
    );
    expect(
      await text.evaluate((el) => {
        // The full-width paragraph shares a grid track with the heading. Measure each rendered line.
        const range = document.createRange();
        range.selectNodeContents(el);
        const lines = Array.from(range.getClientRects());
        return (
          el.scrollWidth <= el.clientWidth &&
          el.scrollHeight <= el.clientHeight &&
          lines.length > 0 &&
          lines.every((line) => line.left >= 0 && line.right <= innerWidth)
        );
      }),
    ).toBe(true);
  });
}

test('English product counts work with a single product', () => {
  expect
    .soft(fill(en.shop.summary, { shown: '1', all: '1' }))
    .toBe('Products shown to clients: 1 of 1.');
  expect.soft(fill(en.shopIntegrations.importedCount, { n: '1' })).toBe('products from Base: 1');
});

test('English intervals work with a single day', () => {
  expect.soft(en.clients.summary.rhythm).toBe('Typical days between visits');
  expect
    .soft(fill(en.clients.summary.rhythmValue, { days: '1', date: 'May 2' }))
    .toBe('1 · next around May 2');
  expect.soft(fill(en.products.lastsDays, { days: '1' })).toBe('estimated days left: 1');
  expect
    .soft(fill(en.reports.returnIntervalCount, { median: '1', average: '1', n: '1' }))
    .toBe('days between visits: usually 1 · on average 1 · returns: 1');
  expect
    .soft(fill(en.reports.leadTime, { n: '1' }))
    .toBe('How far ahead clients book · typical lead time in days: 1');
});
