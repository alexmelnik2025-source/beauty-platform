import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const url = useAuditPreview();
for (const width of [320, 390]) {
  test.describe('Salon lists at ' + width, () => {
    test.use({ viewport: { width, height: 760 }, isMobile: true, locale: 'pl-PL' });
    test('reuses fresh rows after search, cancellation and return', async ({ page }) => {
      await installAuditSession(page, 'owner');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const { services: u, vouchers: v, happyHours: h } = pl;
      const base = '**' + auditBase + '/';
      const service = {
        id: 'a',
        name: 'Loki',
        active: true,
        staffIds: ['staff'],
        priceGrosze: 5000,
        durationMinutes: 30,
        sortOrder: 0,
        version: 1,
      };
      const voucher = {
        id: 'bon',
        code: 'ABCD1234',
        status: 'active',
        amountGrosze: 5000,
        balanceGrosze: 5000,
        soldDate: '2026-12-01',
        validUntil: null,
      };
      let services = 0,
        vouchers = 0,
        hours = 0;
      await page.goto(url());
      await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
      await expect(button(u.open)).toBeVisible();
      await page.route(base + 'service-categories', (r) => r.fulfill({ json: [] }));
      await page.route(base + 'staff-prices', (r) =>
        r.fulfill({ json: { prices: [], durations: [] } }),
      );
      await page.route(base + 'services', (r) => {
        services++;
        return r.fulfill({ json: [service, { ...service, id: 'b', name: 'Fale' }] });
      });
      await page.route(base + 'happy-hours', (r) => {
        hours++;
        return r.fulfill({
          json: {
            rules: [
              {
                id: 'promo',
                kind: 'hours',
                weekdays: [1, 2, 3, 4, 5, 6, 7],
                start: '09:00',
                end: '11:00',
                discountPercent: 20,
                lastMinuteHours: null,
                staffIds: [],
                serviceIds: ['a'],
              },
            ],
          },
        });
      });
      await page.route(base + 'gift-vouchers', (r) => {
        vouchers++;
        return r.fulfill({
          json: {
            vouchers: [voucher],
            activeBalanceGrosze: 5000,
            expiringSoon: { count: 0, until: '2027-01-01', balanceGrosze: 0 },
          },
        });
      });
      await page.route(base + 'gift-vouchers/bon/cancel', (r) =>
        r.fulfill({ json: { ...voucher, status: 'cancelled' } }),
      );
      for (let visit = 0; visit < 2; visit++) {
        await openBusinessMenu(page, u.open);
        await expect(button('Fale')).toBeVisible();
        await page
          .getByRole('textbox', { name: pl.navigation.searchServices })
          .pressSequentially('Loki');
        await expect(button('Fale')).toHaveCount(0);
        await expect(button('Loki')).toBeVisible();
        await button(u.back).click();
      }
      expect(services).toBe(1);
      for (let visit = 0; visit < 2; visit++) {
        await openBusinessMenu(page, v.open);
        await expect(button(v.show + ' ' + voucher.code)).toBeVisible();
        const cancel = button(v.cancel + ' ' + voucher.code);
        if (!visit) {
          await cancel.click();
          await button(v.cancelYes).click();
        }
        await expect(cancel).toHaveCount(0);
        await button(v.back).click();
        await openBusinessMenu(page, h.open);
        await expect(page.getByText('−20%')).toBeVisible();
        await expect(page.getByText(h.services + ': Loki')).toBeVisible();
        await button(h.back).click();
      }
      expect([services, vouchers, hours]).toEqual([1, 1, 1]);
    });
  });
}
