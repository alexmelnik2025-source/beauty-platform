import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

test.use({
  viewport: { width: 320, height: 740 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
});

test('a double tap selects one payment method at 320 px and 130% text', async ({ page }) => {
  const app = await serveApp('mobile-business');
  try {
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
    await openBusinessMenu(page, pl.vouchers.open);
    await page.getByRole('button', { name: pl.vouchers.newTitle, exact: true }).click();
    const group = page.getByRole('radiogroup', { name: pl.vouchers.paymentLabel });
    const card = group.getByRole('radio', { name: pl.visit.paymentMethods.card, exact: true });
    await scaleAuditText(page, card.getByText(pl.visit.paymentMethods.card));
    await expect(group.getByRole('radio')).toHaveCount(5);
    for (const radio of await group.getByRole('radio').all()) {
      await expectAuditTextFits(radio);
      const box = await radio.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(320);
    }
    await page.clock.install();
    await card.dblclick();
    await expect(card).toBeChecked();
    const cash = group.getByRole('radio', { name: pl.visit.paymentMethods.cash, exact: true });
    await cash.tap();
    await expect(cash).toBeChecked();
    await expect(group.getByRole('radio', { checked: true })).toHaveCount(1);
    await page.clock.fastForward(1000);
    await cash.tap();
    await expect(group.getByRole('radio', { checked: true })).toHaveCount(0);
  } finally {
    app.server.close();
  }
});
