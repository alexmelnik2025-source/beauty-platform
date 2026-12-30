import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test.describe(`Polish voucher counter at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    test('checks and charges a voucher before opening the sale form', async ({ page }) => {
      const v = pl.vouchers;
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const field = (name: string) => page.getByRole('textbox', { name, exact: true });
      const base = '**' + auditBase + '/gift-vouchers';
      const voucher = {
        id: 'existing',
        code: 'ABCD1234',
        status: 'active',
        amountGrosze: 5000,
        balanceGrosze: 5000,
        validUntil: null,
        soldDate: '2026-12-15',
      };
      await installAuditSession(page, 'owner');
      await page.route(base, (route) => {
        if (route.request().method() === 'POST') {
          expect(route.request().postDataJSON().amountGrosze).toBe(7500);
          return route.fulfill({
            status: 201,
            json: {
              ...voucher,
              id: 'sold',
              code: 'EFGH5678',
              amountGrosze: 7500,
              balanceGrosze: 7500,
            },
          });
        }
        return route.fulfill({
          json: {
            vouchers: [],
            activeBalanceGrosze: 0,
            expiringSoon: { until: '2027-01-20', count: 0, balanceGrosze: 0 },
          },
        });
      });
      await page.route(base + '/code/' + voucher.code, (route) =>
        route.fulfill({ json: { voucher, uses: [] } }),
      );
      await page.route(base + '/existing/redeem', (route) => {
        expect(route.request().postDataJSON()).toEqual({ amountGrosze: 1500 });
        return route.fulfill({
          json: {
            voucher: { ...voucher, balanceGrosze: 3500 },
            uses: [{ id: 'use', amountGrosze: 1500, date: '2026-12-15', time: '14:00' }],
          },
        });
      });

      await page.goto(app.url);
      await openBusinessMenu(page, v.open);
      const heading = page.getByRole('heading', { name: v.title, exact: true });
      const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const originalSize = await fontSize();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await fontSize()).toBeCloseTo(originalSize * 1.3, 1);
      const sale = button(v.newTitle);
      await expect(sale).toHaveAttribute('aria-expanded', 'false');
      await expect(field(v.amount)).toBeHidden();
      await expect(field(v.code)).toBeInViewport();
      await field(v.code).fill(voucher.code);
      await button(v.check).click();
      await expectAuditTextFits(page.getByText(/Zostało 50,00\s*zł z 50,00\s*zł/));
      await field(v.payAmount).fill('15');
      await button(v.pay).click();
      await expectAuditTextFits(
        page
          .getByRole('status')
          .filter({ hasText: /Zapłacono kartą podarunkową 15,00\s*zł. Zostało 35,00\s*zł/ }),
      );
      await expect(sale).toHaveAttribute('aria-expanded', 'false');

      const help = button(`${pl.navigation.more}: ${v.title}`);
      await expect(page.getByText(v.hint)).toBeHidden();
      await help.click();
      await expectAuditTextFits(page.getByText(v.hint));
      await help.click();
      await sale.click();
      await expect(sale).toHaveAttribute('aria-expanded', 'true');
      await field(v.amount).fill('75');
      await button(v.sell).click();
      await expectAuditTextFits(page.getByText(/Karta podarunkowa sprzedana.*EFGH5678/));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });
  });
}
