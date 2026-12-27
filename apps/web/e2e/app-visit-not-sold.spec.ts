import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

const url = useAuditPreview();
const t = DICTIONARIES.pl;
const o = t.businessMenu.orders;
const path = '**' + auditBase + '/appointments/visit';
const reserved = { quantity: 1, totalGrosze: 4500, status: 'reserved' };

async function openVisit(page: Page, items: object[]) {
  await installAuditSession(page, 'owner');
  const date = '2026-12-03';
  const visit = {
    id: 'visit',
    version: 1,
    date,
    time: '12:00',
    start: date + 'T11:00:00Z',
    end: date + 'T11:30:00Z',
    status: 'completed',
    durationMinutes: 30,
    service: { id: 'svc', name: 'Strzyżenie' },
    staff: { id: 'staff', displayName: 'Anna' },
    customer: { id: 'client', name: 'Ewa' },
    priceGrosze: 5000,
    tipGrosze: 0,
    paidAt: null,
  };
  await page.clock.setFixedTime(new Date(date + 'T14:00:00Z'));
  await page.route('**' + auditBase + '/calendar?*', (route) =>
    route.fulfill({
      json: {
        from: date,
        location: { id: 'loc', timezone: 'Europe/Warsaw', currency: 'PLN' },
        staff: [],
        appointments: [visit],
      },
    }),
  );
  await page.route(path, (route) => route.fulfill({ json: visit }));
  await page.route(path + '/reservations', (route) =>
    route.fulfill({ json: { reservations: items, toHandGrosze: 4500 * items.length } }),
  );
  await page.goto(url());
  await page.getByRole('button', { name: /Ewa.*Strzyżenie/ }).click();
  const section = page.getByTestId('visit-to-hand');
  const row = (name: string) => section.getByTestId('to-hand-product').filter({ hasText: name });
  const button = (label: string, name: string) =>
    row(name).getByRole('button', { name: fill(label, { name }), exact: true });
  return { section, row, button };
}

test('a product no longer sold waits or is cancelled, never handed over', async ({ page }) => {
  const gone = { ...reserved, id: 'gone', name: 'Wosk', productActive: false };
  const items: object[] = [
    { ...reserved, id: 'sold', name: 'Pomada', productActive: true },
    // An older server does not say it.
    { ...reserved, id: 'old', name: 'Maska' },
    gone,
  ];
  const { section, row, button } = await openVisit(page, items);
  for (const name of ['Pomada', 'Maska']) {
    await expect(button(t.products.toHandGiveFor, name)).toBeVisible();
    await expect(button(t.products.toHandCancelFor, name)).toHaveCount(0);
  }
  await expect(row('Wosk').getByText(o.reserved, { exact: true })).toBeVisible();
  await expect(button(t.products.toHandGiveFor, 'Wosk')).toHaveCount(0);
  await expectAuditTextFits(section);

  await page.route(path + '/reservations/gone/cancel', (route) => {
    items.pop();
    return route.fulfill({ json: { reservations: items, toHandGrosze: 9000 } });
  });
  await button(t.products.toHandCancelFor, 'Wosk').click();
  const sheet = page.getByTestId('order-sheet');
  await expect(sheet.getByText(o.reserved, { exact: true })).toBeVisible();
  await expect(sheet.getByRole('button', { name: o.confirmHand })).toHaveCount(0);
  await sheet.getByRole('button', { name: o.cancel }).click();
  await sheet.getByRole('button', { name: o.cancel }).click();
  await expect(row('Wosk')).toHaveCount(0);
});

test('a refusal stays readable when the product was taken off sale meanwhile', async ({ page }) => {
  const item = { ...reserved, id: 'item', name: 'Wosk', productActive: true };
  const { row, button } = await openVisit(page, [item]);
  await page.route(path + '/reservations/item/hand-over', (route) => {
    item.productActive = false;
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } });
  });
  await button(t.products.toHandGiveFor, 'Wosk').click();
  await page.getByRole('button', { name: o.confirmHand, exact: true }).click();
  await expect(row('Wosk').getByRole('alert')).toBeVisible();
  await expect(button(t.products.toHandGiveFor, 'Wosk')).toHaveCount(0);
  await expect(button(t.products.toHandCancelFor, 'Wosk')).toBeVisible();
});
