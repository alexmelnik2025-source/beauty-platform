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
    salesTax: undefined as object | undefined,
    ...extra,
  };
  const payments: Record<string, unknown>[] = [];
  const product = { id: 'oil', name: 'Oil', priceGrosze: 2400, active: true, barcode: null };
  const line = { id: 'sale', name: 'Oil', quantity: 1, totalGrosze: 2400 };
  await page.route('**/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/payment')) {
      payments.push(request.postDataJSON());
      return route.fulfill({ json: { ...visit, version: 2, paidAt: '2026-01-05T16:00:00Z' } });
    }
    if (path.endsWith(`/${id}/products`) && request.method() === 'POST') {
      visit.productsGrosze += 2400;
      visit.salesTax = { ...salesTax, productTaxGrosze: 396 };
      return route.fulfill({ json: { sales: [line, { ...line, id: 'b' }], totalGrosze: 4800 } });
    }
    if (path.endsWith(`/${id}/products`))
      return route.fulfill({ json: { sales: [line], totalGrosze: 2400 } });
    const responses: Record<string, unknown> = {
      products: { products: [{ ...product, stockQuantity: null }], sold30Days: [], reserved: [] },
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

test('a product sold on the card is in the sum at once', async ({ page }) => {
  const payments = await openVisit(page, { salesTax });
  await expect(page.getByTestId('visit-total')).toHaveText('$75.98');
  const products = page.getByTestId('visit-products');
  await products.getByRole('combobox').selectOption('oil');
  await products.getByRole('button', { name: '+ Add' }).click();
  await expect(page.getByTestId('visit-total')).toHaveText('$101.96', { timeout: 5000 });
  await page.getByRole('dialog').getByRole('button', { name: 'Paid', exact: true }).click();
  await expect.poll(() => payments).toEqual([{ version: 1, paid: true, dueGrosze: 10196 }]);
});

test('what gift cards paid over the bill is said to go back to them', async ({ page }) => {
  const payments = await openVisit(page, { salesTax, voucherGrosze: 8000 });
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Check out the appointment', exact: true }).click();
  const bill = page.getByTestId('checkout-tax');
  await expect(bill).toContainText('Back on the gift card');
  await expect(bill).toContainText('$4.02');
  await sheet.getByRole('button', { name: 'Paid', exact: true }).click();
  await expect.poll(() => payments).toEqual([{ version: 1, paid: true, dueGrosze: 0 }]);
});

/** "New appointment" for 10:05 of yesterday: the client has been and has paid. */
async function newPaidVisit(page: Page, country: 'US' | 'PL', price: () => object | number) {
  const us = country === 'US';
  const created: Record<string, unknown>[] = [];
  const asked: URLSearchParams[] = [];
  const staff = { id: 's', displayName: 'Ann', active: true, serviceIds: ['cut'] };
  await page.clock.setFixedTime('2026-01-06T20:00:00Z');
  await page.route('**/v1/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/appointments/price')) {
      asked.push(url.searchParams);
      const answer = price();
      return typeof answer === 'number'
        ? route.fulfill({ status: answer, json: { error: { code: 'INTERNAL_ERROR' } } })
        : route.fulfill({ json: answer });
    }
    if (url.pathname.endsWith('/appointments') && request.method() === 'POST') {
      created.push(request.postDataJSON());
      return route.fulfill({ status: 201, json: {} });
    }
    const service = { id: 'cut', name: 'Haircut', durationMinutes: 30, priceGrosze: 5000 };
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
      services: [{ ...service, active: true, staffIds: ['s'] }],
    };
    const json = responses[url.pathname.split('/').pop()!];
    return json ? route.fulfill({ json }) : route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/en/app/calendar?date=2026-01-06');
  await page
    .getByRole('button', { name: /^\+? ?New (appointment|visit)/ })
    .first()
    .click();
  const form = page.getByRole('dialog');
  await form.locator('select').nth(0).selectOption('cut');
  await form.locator('select').nth(1).selectOption('s');
  await form.locator('input[type=date]').fill('2026-01-05');
  await form.locator('input[type=time]').fill('10:05');
  await form.getByLabel(/^(Name|First name|Full name)/).fill('Jan');
  await form.locator('input[type=tel]').fill(us ? '+1 212 555 0123' : '+48 600 100 200');
  await form.getByText('The client has already paid').click();
  return { form, created, asked };
}

test('a visit written down as paid: the tax and the sum are shown and sent', async ({ page }) => {
  let broken = true;
  const quote = {
    priceGrosze: 6000,
    salesTax: { ...salesTax, servicePercent: 10, serviceTaxGrosze: 600, productTaxGrosze: 0 },
    dueGrosze: 6600,
  };
  const { form, created, asked } = await newPaidVisit(page, 'US', () => (broken ? 500 : quote));
  const save = form.locator('button.btn--block');
  // Without the sum nothing can be taken.
  await expect(form.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(save).toBeDisabled();
  broken = false;
  await form.getByRole('button', { name: 'Try again' }).click();
  const bill = page.getByTestId('walk-in-tax');
  await expect(bill).toContainText('$60.00');
  await expect(bill).toContainText('Sales tax on services 10%');
  await expect(bill).toContainText('$66.00');
  expect(Object.fromEntries(asked.at(-1)!)).toEqual({
    serviceId: 'cut',
    staffId: 's',
    start: '2026-01-05T15:05:00.000Z',
  });
  await save.click();
  await expect.poll(() => created.length).toBe(1);
  expect(created[0]).toMatchObject({ alreadyHappened: true, paid: true, dueGrosze: 6600 });
});

test('a visit written down as paid outside the USA is saved as before', async ({ page }) => {
  const { form, created, asked } = await newPaidVisit(page, 'PL', () => 500);
  await expect(page.getByTestId('walk-in-tax')).toHaveCount(0);
  await form.locator('button.btn--block').click();
  await expect.poll(() => created.length).toBe(1);
  expect(created[0]).not.toHaveProperty('dueGrosze');
  expect(asked).toEqual([]);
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
  // The server says what they pay for: the products only, or the service a gift card left.
  const rules = (availableBonusServiceGrosze: number) =>
    taxedBill({ ...visit, availableBonusServiceGrosze } as AppointmentDetail, 2400);
  expect(rules(0)).toMatchObject({ serviceTax: 500, productTax: 0, due: 5500 });
  expect(rules(2000)).toMatchObject({ serviceTax: 300, productTax: 165, due: 5465 });
  expect(taxedBill({ ...visit, voucherGrosze: 9000 })).toMatchObject({ due: 0, returned: 902 });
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
