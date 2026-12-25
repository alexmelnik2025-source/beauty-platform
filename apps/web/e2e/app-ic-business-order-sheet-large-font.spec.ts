import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { formatPrice } from '../../mobile-business/src/day';
import { pickupDesk } from '../../mobile-business/src/pickupWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test('pickup search and order details remain usable with double text and a short viewport', async ({
  page,
}) => {
  const o = pl.businessMenu.orders;
  const product = 'Odżywka regenerująca do włosów rozjaśnianych';
  const order = {
    id: 'ab12cd34-0000',
    name: 'Aleksandra Kowalska-Nowak',
    status: 'new',
    pickupAt: '2027-01-12T10:00:00Z',
    pickupTimezone: 'Europe/Warsaw',
    items: [{ name: product, quantity: 3 }],
    currency: 'PLN',
    totalGrosze: 12345678,
  };
  const amount = formatPrice(order.totalGrosze, 'PLN', 'pl');
  await installAuditSession(page, 'owner');
  await page.route('**' + auditBase + '/shop/orders', (r) =>
    r.fulfill({ json: { orders: [order] } }),
  );
  await page.route('**' + auditBase + '/shop/reservations?*', (r) =>
    r.fulfill({ json: { currency: 'PLN', orders: [] } }),
  );
  await page.goto(url());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  await page.getByRole('button', { name: o.title, exact: true }).click();
  const input = page.getByRole('textbox', { name: o.search });
  await expect(input).toHaveAttribute('placeholder', o.search);
  const size = () => input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  await expectAuditTextFits(page.getByText(o.search, { exact: true }));
  await input.click();
  await page.setViewportSize({ width: 320, height: 370 });
  await input.fill('AB12CD34');
  await expect(input).toBeFocused();
  await expect(input).toBeInViewport({ ratio: 1 });
  await input.locator('..').getByRole('button').click();
  await expect(input).toHaveValue('');
  await input.fill('AB12CD34');
  const card = page.getByRole('button', { name: /#AB12CD34/ });
  await expect(card).toContainText(amount);
  await expectAuditTextFits(card);
  await card.click();
  const sheet = page.getByTestId('order-sheet');
  await expect(sheet).toContainText(product);
  await expect(sheet).toContainText(amount);
  await expectAuditTextFits(sheet);
  const ready = sheet.getByRole('button', { name: pickupDesk.pl.ready + ' · #AB12CD34' });
  await ready.click({ trial: true });
  await sheet.getByRole('button', { name: pl.shipping.back, exact: true }).click();
  await expect(sheet).toHaveCount(0);
});
