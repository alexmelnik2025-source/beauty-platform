import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { formatPrice } from '../../mobile-business/src/day';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';
import { ordersTab } from './shop-screens';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test('shop orders and shipping remain readable and actionable at 200%', async ({ page }) => {
  const o = pl.businessMenu.orders;
  const s = pl.shipping;
  const order = {
    id: 'abcdef12',
    status: 'accepted',
    name: 'Aleksandra Kowalska',
    street: 'Aleja Niepodległości 123',
    city: 'Warszawa',
    items: [{ name: 'Szampon regenerujący', quantity: 12 }],
    currency: 'PLN',
    totalGrosze: 12345678,
    createdAt: '2026-12-10T10:00:00Z',
  };
  const amount = formatPrice(order.totalGrosze, 'PLN', 'pl');
  const trackingNumber = '123456789012345678901234';
  await installAuditSession(page, 'owner');
  await page.route('**' + auditBase + '/products', (r) =>
    r.fulfill({ json: { products: [], sold30Days: [] } }),
  );
  await page.route('**' + auditBase + '/shop/reservations?*', (r) =>
    r.fulfill({
      json: {
        orders: r.request().url().endsWith('=open')
          ? [
              {
                id: 'visit',
                clientName: 'Ewa',
                name: 'Balsam',
                quantity: 1,
                totalGrosze: 4999,
                visitDate: '2026-12-10',
                visitTime: '12:00',
                visitStatus: 'confirmed',
                status: 'reserved',
              },
            ]
          : [],
        currency: 'PLN',
        openCount: 1,
      },
    }),
  );
  await page.route('**' + auditBase + '/shop/orders', (r) =>
    r.fulfill({
      json: {
        orders: [
          order,
          {
            ...order,
            id: 'deadbeef',
            status: 'delivered',
            name: 'Anna',
            deliveredAt: order.createdAt,
          },
        ],
      },
    }),
  );
  await page.route('**' + auditBase + '/shop/orders/abcdef12/status', (r) =>
    r.fulfill({ json: { ...order, ...r.request().postDataJSON() } }),
  );
  await openAuditSalon(page, url());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button(o.title).click();
  const card = page.getByRole('group', { name: /Aleksandra/ });
  await expect(card).toContainText(amount);
  const sample = card.getByText(order.name, { exact: true });
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  await expectAuditTextFits(card);
  const waiting = page.getByText(o.afterVisit, { exact: true });
  await expectAuditTextFits(waiting);
  await expect
    .poll(() =>
      waiting.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length;
      }),
    )
    .toBeLessThanOrEqual(2);
  await expectAuditTextFits(ordersTab(page, 'given'));
  await card.getByRole('button').click();
  const sheet = page.getByTestId('order-sheet');
  await expect(sheet).toContainText(amount);
  await expectAuditTextFits(sheet);
  await button(s.ship).click();
  await button('Poczta Polska').click();
  const tracking = page.getByRole('textbox', { name: s.tracking });
  await tracking.fill(trackingNumber);
  expect(
    await tracking.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
    ),
  ).toBe(true);
  await expectAuditTextFits(sheet);
  await button(s.ship).click();
  await expect(sheet).toContainText(trackingNumber);
  await expectAuditTextFits(sheet);
  await button(s.back).click();
  await ordersTab(page, 'given').click();
  const done = page.getByRole('group', { name: /Anna/ });
  await expect(done).toContainText(s.delivered);
  await expect(done).toContainText(amount);
  await expectAuditTextFits(done);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
