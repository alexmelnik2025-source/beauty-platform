import { expect, test, type Page } from '@playwright/test';
import { clientTaxWords, receiptLines, withTax } from '../lib/client-tax';
import { LOCALES } from '../lib/i18n/languages';
import { salesTaxWords, taxedBill } from '../lib/sales-tax';
import type { AppointmentDetail } from '../lib/types';

/** Sales tax of a salon in the USA in the web cabinet and on the client's pages; the API is stubbed. */
const id = '11111111-1111-4111-8111-111111111111';
const salesTax = {
  servicePercent: 0,
  productPercent: 8.25,
  serviceTaxGrosze: 0,
  productTaxGrosze: 198,
};

async function openVisit(page: Page, extra: object, country = 'US') {
  const staff = { id: 's', displayName: 'Ann', active: true, serviceIds: ['cut'] };
  const us = country === 'US';
  const visit = {
    id,
    status: 'completed',
    version: 1,
    staff,
    service: { id: 'cut', name: 'Haircut' },
    date: '2026-01-05',
    time: '10:00',
    start: '2026-01-05T15:00:00Z',
    durationMinutes: 30,
    coupons: [],
    history: [],
    priceGrosze: 5000,
    discountGrosze: 0,
    productsGrosze: 2400,
    tipGrosze: 0,
    ...extra,
  };
  const payments: Record<string, unknown>[] = [];
  await page.route('**/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/payment')) {
      payments.push(request.postDataJSON());
      return route.fulfill({ json: { ...visit, version: 2, paidAt: '2026-01-05T16:00:00Z' } });
    }
    const responses: Record<string, unknown> = {
      calendar: {
        staff: [],
        appointments: [],
        blocks: [],
        timeOff: [],
        location: { slotStepMinutes: 15 },
      },
      refresh: { accessToken: 'test' },
      me: { user: { id: 'owner', name: 'Owner' }, organizations: [{ id: 'org' }] },
      locations: [
        {
          id: 'loc',
          name: 'Salon',
          country,
          timezone: us ? 'America/New_York' : 'Europe/Warsaw',
          currency: us ? 'USD' : 'PLN',
        },
      ],
      permissions: { me: { role: 'owner', access: 'owner', permissions: {} } },
      staff: [staff],
      services: [],
      [id]: visit,
      photos: { items: [] },
    };
    const json = responses[path.split('/').pop()!];
    return json ? route.fulfill({ json }) : route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/en/app/calendar?visit=' + id);
  return payments;
}

test('the checkout shows the tax and sends the sum on the screen', async ({ page }) => {
  const payments = await openVisit(page, { salesTax });
  await expect(page.getByTestId('visit-total')).toHaveText('$75.98');
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Check out the appointment', exact: true }).click();
  const bill = page.getByTestId('checkout-tax');
  await expect(bill).toContainText('Sales tax on products 8.25%');
  await expect(bill).toContainText('$1.98');
  await expect(bill).toContainText('$75.98');
  await sheet.getByRole('button', { name: 'Paid', exact: true }).click();
  await expect.poll(() => payments).toEqual([{ version: 1, paid: true, dueGrosze: 7598 }]);
});

test('outside the USA nothing is added and the request is as before', async ({ page }) => {
  const payments = await openVisit(page, {}, 'PL');
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Settle visit', exact: true }).click();
  await expect(page.getByTestId('checkout-tax')).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Paid', exact: true }).click();
  await expect.poll(() => payments).toEqual([{ version: 1, paid: true }]);
});

test('bonuses pay for the service first and are not taxed', () => {
  const visit = {
    priceGrosze: 5000,
    discountGrosze: 0,
    productsGrosze: 2400,
    salesTax: { ...salesTax, servicePercent: 10, serviceTaxGrosze: 500 },
  } as AppointmentDetail;
  expect(taxedBill(visit)).toMatchObject({ serviceTax: 500, productTax: 198, due: 8098 });
  expect(taxedBill(visit, 6000)).toMatchObject({ serviceTax: 0, productTax: 116, due: 1516 });
  expect(taxedBill({ ...visit, voucherGrosze: 1000 })).toMatchObject({ bill: 8098, due: 7098 });
  // A paid visit keeps what was taken.
  expect(
    taxedBill({ ...visit, paidAt: 'x', salesTax: { ...salesTax, productPercent: 1 } }),
  ).toEqual(expect.objectContaining({ productTax: 198 }));
  expect(taxedBill({ ...visit, salesTax: undefined })).toBeNull();
});

test('a client reads "plus tax" and the whole receipt in every language', () => {
  expect(withTax('$50', true, 'en')).toBe('$50 plus tax');
  expect(withTax('50 zł', undefined, 'pl')).toBe('50 zł');
  for (const locale of LOCALES) {
    const shown = receiptLines(
      {
        items: [{ name: 'Haircut', quantity: 1, amountGrosze: 5000 }],
        discountGrosze: 0,
        bonusGrosze: 0,
        subtotalGrosze: 5000,
        servicePercent: 8.875,
        productPercent: 0,
        serviceTaxGrosze: 444,
        productTaxGrosze: 0,
        tipGrosze: 0,
        totalGrosze: 5444,
        method: 'card',
      },
      locale,
    );
    expect(shown.lines).toHaveLength(2);
    expect(shown.lines[1]![0]).toMatch(/8[.,]875%/);
    expect(Object.values(clientTaxWords[locale]).every(Boolean), locale).toBe(true);
    expect(Object.values(salesTaxWords(locale)).every(Boolean), locale).toBe(true);
  }
});
