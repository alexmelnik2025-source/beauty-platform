import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { expectAuditTextFits, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, locale: 'pl-PL', isMobile: true });

test('booking products, pickup time and gift cards stay readable at 200% in the inbox', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const data = { locationId: 'loc', date: '2026-12-01', time: '10:00' };
  const base = { organizationId: 'org', read: true, createdAt: '2026-12-01T09:00:00Z' };
  const products = ['Pomada ×2', 'Wosk ×1'];
  await page.route('**/v1/me/notifications?*', (route) =>
    route.fulfill({
      json: [
        {
          ...base,
          id: 'booking',
          type: 'appointment.booked',
          appointmentId: 'visit',
          data: { ...data, by: 'client', customerName: 'Ewa', products },
        },
        {
          ...base,
          id: 'order',
          type: 'shop.order_new',
          appointmentId: null,
          data: {
            ...data,
            order: { id: 'o', number: '#12345678', pickup: { date: 'invalid', time: '14:30' } },
          },
        },
        {
          ...base,
          id: 'voucher',
          type: 'voucher.order_new',
          appointmentId: null,
          data: {
            ...data,
            customerName: 'Adam',
            voucherOrder: { amountGrosze: 20_000, currency: 'PLN' },
          },
        },
      ],
    }),
  );
  await page.goto(preview());
  await openBusinessMenu(page, pl.notifications.open);
  const list = page.getByRole('list', { name: pl.notifications.title });
  for (const detail of [products.join(', '), 'Odbiór: 14:30', 'Nowa karta podarunkowa']) {
    const row = list.getByRole('button', { name: detail });
    const text = row.getByText(detail);
    await expect(text).toBeVisible();
    const size = await text.evaluate((element) => {
      const original = parseFloat(getComputedStyle(element).fontSize);
      element.style.fontSize = original * 2 + 'px';
      return original;
    });
    await expect(text).toHaveCSS('font-size', size * 2 + 'px');
    await expectAuditTextFits(row);
    const inside = await text.evaluate((element) => {
      const column = element.parentElement!.parentElement!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().right - column.right;
    });
    expect(inside).toBeLessThanOrEqual(8);
  }
});
