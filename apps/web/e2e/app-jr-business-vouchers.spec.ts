import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 1280]) {
  test.describe(`Polish voucher counter at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 }, locale: 'pl', isMobile: true });
    test('validates sale amounts and retries a printed code without retyping', async ({ page }) => {
      const t = DICTIONARIES.pl;
      const v = t.vouchers;
      const path = '**' + auditBase + '/gift-vouchers';
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const field = (name: string) => page.getByRole('textbox', { name, exact: true });
      const voucher = {
        id: 'jr',
        code: 'ABCD1234',
        status: 'used',
        balanceGrosze: 0,
        amountGrosze: 1001,
        soldDate: '2026-12-03',
        validUntil: null,
      };
      await installAuditSession(page, 'owner');
      await page.route(path, (route) =>
        route.fulfill({
          json: {
            vouchers: [],
            activeBalanceGrosze: 0,
            expiringSoon: { until: '2027-01-20', count: 0, balanceGrosze: 0 },
          },
        }),
      );
      await page.route(path + '/code/ABCD1234', (route) =>
        route.fulfill({ json: { voucher, uses: [] } }),
      );
      await page.route(path + '/code/ABCD1234', (route) => route.abort('connectionreset'), {
        times: 1,
      });
      await page.goto(app.url);
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await button(v.open).click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await expect(page.getByText(v.empty, { exact: true })).toBeVisible();
      await button(v.newTitle).click();
      for (const invalid of ['0', '-1', '0,99', '100000,01']) {
        await field(v.amount).fill(invalid);
        await button(v.sell).click();
        await expect(field(v.amount)).toHaveAttribute('aria-invalid', 'true');
        await expect(page.getByRole('alert')).toContainText(v.wrongAmount);
      }
      const code = field(v.code);
      await code.fill(' abcd ‑ 1234 ');
      const check = button(v.check);
      const box = await check.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
      await check.click();
      await expect(page.getByRole('alert').filter({ hasText: t.offline.title })).toBeVisible();
      await expect(code).toHaveValue(' abcd ‑ 1234 ');
      await check.click();
      await expect(page.getByText('ABCD1234 · ' + v.statusUsed, { exact: true })).toBeVisible();
      await expect(button(v.pay)).toHaveCount(0);
      const vouchers = Array.from({ length: 150 }, (_, i) => ({
        ...voucher,
        id: String(i),
        code: 'JR' + String(i).padStart(6, '0'),
      }));
      await page.route(path, (route) => {
        if (route.request().method() === 'POST') {
          expect(route.request().postDataJSON().amountGrosze).toBe(1001);
          return route.fulfill({ json: voucher });
        }
        return route.fulfill({
          json: {
            vouchers,
            activeBalanceGrosze: 0,
            expiringSoon: { until: '2027-01-20', count: 0, balanceGrosze: 0 },
          },
        });
      });
      await field(v.amount).fill('10,01');
      await button(v.sell).click();
      await expect(button(v.show + ' JR000149')).toBeVisible();
      await code.fill('JR000149');
      await expect(code).toHaveValue('JR000149');
    });
  });
}

for (const locale of ['en', 'uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test('shows translated voucher controls and empty state', async ({ page }) => {
      const t = DICTIONARIES[locale];
      await installAuditSession(page, 'owner');
      await page.route('**' + auditBase + '/gift-vouchers', (route) =>
        route.fulfill({
          json: {
            vouchers: [],
            activeBalanceGrosze: 0,
            expiringSoon: { until: '2027-01-20', count: 0, balanceGrosze: 0 },
          },
        }),
      );
      await page.goto(app.url);
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await page.getByRole('button', { name: t.vouchers.open, exact: true }).click();
      await expect(page.getByText(t.vouchers.empty, { exact: true })).toBeVisible();
      await expect(page.getByRole('textbox', { name: t.vouchers.code, exact: true })).toBeVisible();
    });
  });
}
