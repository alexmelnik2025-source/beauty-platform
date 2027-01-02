import { expect, test, type Page } from '@playwright/test';
import { orderWords } from '../../mobile-client/src/screens/orderWords';
import { pickupWords } from '../../mobile-client/src/screens/pickupWords';
import { cartText } from '../../mobile-client/src/shop';
import { DICTIONARIES as WEB, LOCALES } from '../lib/i18n/locales';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';

const pickup = {
  id: '4f0c1d2e-0000-4000-8000-000000000001',
  status: 'new',
  name: 'Anna Nowak',
  email: null,
  currency: 'PLN',
  shippingGrosze: 0,
  totalGrosze: 11500,
  paymentMethod: 'at_salon',
  pickupAt: '2027-01-05T10:00:00.000Z',
  pickupTimezone: 'Europe/Warsaw',
  salonName: 'Studio DR',
  salonAddress: 'Rynek 1, 00-001, Warszawa',
  trackingNumber: null,
  items: [
    { productId: 'comb', name: 'Grzebień drewniany', quantity: 2, unitPriceGrosze: 3500 },
    { productId: 'wax', name: 'Wosk matowy', quantity: 1, unitPriceGrosze: 4500 },
  ],
};
const courier = {
  ...pickup,
  status: 'shipped',
  paymentMethod: 'cod',
  pickupAt: undefined,
  pickupTimezone: undefined,
  salonAddress: undefined,
  shippingGrosze: 1500,
  totalGrosze: 13000,
  carrier: 'dpd',
  trackingNumber: 'KR12345',
};

async function openOrder(page: Page, order: object, locale = 'pl') {
  await page.route('**/v1/public/shop/orders/ticket', (route) => route.fulfill({ json: order }));
  await page.goto(`/${locale}/order/ticket`);
}

test('the order page uses the words of the client app', () => {
  // Every language of the client app; the web has them all.
  for (const locale of Object.keys(orderWords) as (keyof typeof orderWords)[]) {
    expect(LOCALES).toContain(locale);
    const { preparing, showCode, due, payment, margin, fee, sum } = WEB[locale].delivery;
    expect({ preparing, showCode, due, payment, margin, fee, sum }).toEqual({
      preparing: orderWords[locale].preparing,
      showCode: orderWords[locale].show,
      due: orderWords[locale].due,
      payment: orderWords[locale].payment,
      margin: pickupWords[locale].margin,
      fee: cartText[locale].delivery,
      sum: cartText[locale].total,
    });
  }
});

test('a pickup says when, where and which code to show', async ({ page }) => {
  await openOrder(page, pickup);
  const body = page.locator('body');
  await expect(body).toContainText('Studio DR');
  await expect(body).toContainText('Rynek 1, 00-001, Warszawa');
  await expect(page.locator('.summary')).toContainText('11:00 · wt., 5 sty');
  await expect(page.locator('.summary')).toContainText('±15 min · płatność w salonie');
  await expect(page.getByRole('heading', { name: 'Przygotowujemy' })).toBeVisible();
  await expect(page.getByText('4F0C 1D2E')).toBeVisible();
  await expect(
    page.getByRole('img', { name: 'Pokaż kod w salonie 4F0C1D2E' }).first(),
  ).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Grzebień' })).toContainText(
    /2 × 35,00\s*zł/,
  );
  await expect(page.getByText(/^Do zapłaty w salonie · 115,00\s*zł$/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Jak dojechać' })).toHaveAttribute(
    'href',
    'https://www.google.com/maps/dir/?api=1&destination=' +
      encodeURIComponent('Studio DR, Rynek 1, 00-001, Warszawa'),
  );
  // The link may be forwarded: the page never names the client.
  await expect(body).not.toContainText('Anna Nowak');

  for (const [status, words] of [
    ['delivered', 'Odebrane'],
    ['cancelled', 'Anulowane'],
  ]) {
    await openOrder(page, { ...pickup, status });
    await expect(page.getByRole('heading', { name: words })).toBeVisible();
    await expect(page.getByText('4F0C 1D2E')).toHaveCount(0);
    await expect(page.getByText(/^Razem · 115,00\s*zł$/)).toBeVisible();
  }
});

test('a courier order shows the parcel, the delivery price and no pickup code', async ({
  page,
}) => {
  await openOrder(page, courier);
  await expect(page.getByRole('heading', { name: 'Wysłane' })).toBeVisible();
  await expect(page.getByText('DPD · KR12345')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Śledź przesyłkę' })).toHaveAttribute(
    'href',
    'https://tracktrace.dpd.com.pl/parcelDetails?p1=KR12345',
  );
  await expect(page.getByText(/^Dostawa · 15,00\s*zł$/)).toBeVisible();
  await expect(page.getByText(/^Razem · 130,00\s*zł$/)).toBeVisible();
  await expect(page.getByText('4F0C 1D2E')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('płatność w salonie');
});

for (const locale of LOCALES) {
  test(`the order page fits 320 px and 200% text (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    for (const order of [pickup, courier]) {
      await openOrder(page, order, locale);
      await expect(page.locator('.summary')).toBeVisible();
      for (const size of ['100%', '200%']) {
        await page.evaluate((value) => {
          document.documentElement.style.fontSize = value;
        }, size);
        await expectAuditTextFits(page.locator('main'));
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      }
    }
  });
}

test('My shop counts shop orders among those to hand over', async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.route(`**${auditBase}/products`, (route) =>
    route.fulfill({ json: { products: [], sold30Days: [], reserved: [] } }),
  );
  await page.route(`**${auditBase}/shop/reservations?*`, (route) =>
    route.fulfill({ json: { currency: 'PLN', openCount: 1, orders: [] } }),
  );
  const orders = ['new', 'accepted', 'delivered', 'cancelled'].map((status) => ({
    ...pickup,
    status,
  }));
  await page.route(`**${auditBase}/shop/orders`, (route) =>
    route.fulfill({ json: { orders: [...orders, courier] } }),
  );
  await page.goto('/pl/app/shop');
  await expect(page.getByTestId('my-shop-orders')).toHaveText('Zamówienia do wydania: 4 ›');
});

test('the front desk without the shop is not sent to it', async ({ page }) => {
  for (const manageShop of [false, true]) {
    await page.unrouteAll({ behavior: 'wait' });
    await installAuditSession(page, 'staff', { frontDesk: true, manageShop });
    await page.route(`**${auditBase}/shop/reservations?*`, (route) =>
      route.fulfill({ json: { currency: 'PLN', openCount: 0, orders: [] } }),
    );
    await page.goto('/pl/app/shop/orders');
    await expect(page.getByText('Nic nie czeka na wydanie.')).toBeVisible();
    await expect(page.getByRole('link', { name: '← Mój sklep' })).toHaveCount(manageShop ? 1 : 0);
  }
});

test('the visit card does not hand over a product no longer sold', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const id = '7a0c1d2e-0000-4000-8000-000000000003';
  await page.route(`**${auditBase}/appointments/${id}`, (route) =>
    route.fulfill({
      json: {
        id,
        version: 1,
        status: 'completed',
        source: 'online',
        date: '2027-01-04',
        time: '09:00',
        start: '2027-01-04T08:00:00.000Z',
        end: '2027-01-04T08:30:00.000Z',
        durationMinutes: 30,
        priceGrosze: 8000,
        discountGrosze: 0,
        tipGrosze: 0,
        paidAt: null,
        customer: null,
        coupons: [],
        tierDiscount: null,
        note: null,
        staff: { id: 'staff', displayName: 'Anna' },
        service: { id: 'cut', name: 'Strzyżenie' },
        wishes: {},
        history: [],
      },
    }),
  );
  const row = { status: 'reserved', quantity: 1, totalGrosze: 4500 };
  await page.route(`**${auditBase}/appointments/${id}/reservations`, (route) =>
    route.fulfill({
      json: {
        toHandGrosze: 9000,
        reservations: [
          { ...row, id: 'sold', name: 'Pomada', productActive: true },
          { ...row, id: 'gone', name: 'Wosk', productActive: false },
        ],
      },
    }),
  );
  await page.goto(`/pl/app/calendar?date=2027-01-04&visit=${id}`);
  const rows = page.getByTestId('visit-to-hand').getByRole('listitem');
  const give = { name: /^Wydaj i dolicz/ };
  await expect(rows.first().getByRole('button', give)).toBeVisible();
  await expect(rows.last()).toContainText('Czeka');
  await expect(rows.last().getByRole('button', give)).toHaveCount(0);
  await expect(rows.last().getByRole('button', { name: /^Anuluj rezerwację/ })).toBeVisible();
});

test('the courier form starts from the last courier order, not from a pickup', async ({ page }) => {
  const product = { id: 'serum', name: 'Serum', priceGrosze: 4500, available: true };
  await page.route('**/v1/public/appointments/visit', (route) =>
    route.fulfill({
      json: {
        id: 'visit',
        salon: {
          slug: 'studio-dr',
          name: 'Studio DR',
          city: 'Warszawa',
          addressLine: 'Rynek 1',
          postalCode: '00-001',
        },
        status: 'completed',
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        date: '2026-12-01',
        time: '10:00',
        changeableUntil: '2026-11-30T10:00:00Z',
        service: { name: 'Wizyta', priceGrosze: 5000 },
        staff: { displayName: 'Ola' },
      },
    }),
  );
  await page.route('**/v1/public/appointments/visit/products/used', (route) =>
    route.fulfill({
      json: {
        currency: 'PLN',
        products: [product],
        nextVisit: null,
        rebook: { serviceId: 'service', staffId: 'staff' },
      },
    }),
  );
  await page.route('**/v1/public/locations/studio-dr/products', (route) =>
    route.fulfill({
      json: {
        currency: 'PLN',
        shippingPriceGrosze: 1200,
        fulfillment: ['pickup_at_salon', 'shipping'],
        products: [product],
      },
    }),
  );
  await page.route('**/v1/client/me/contact', (route) =>
    route.fulfill({ json: { email: 'ewa@example.com', name: 'Ewa', phone: '+48600100200' } }),
  );
  const collected = { ...pickup, name: '#4F0C1D2E', phone: null, street: null, city: null };
  const sent = {
    ...courier,
    name: 'Ewa Nowak',
    phone: '+48600100300',
    street: 'Polna 2',
    postalCode: '00-002',
    city: 'Kraków',
  };
  let orders: object[] = [collected, sent, { ...sent, street: 'Stara 1' }];
  await page.route('**/v1/client/shop/orders', (route) => route.fulfill({ json: { orders } }));
  const form = page.getByTestId('used-products');
  const open = async () => {
    await page.goto('/pl/m/visit');
    await form.getByRole('button', { name: /Kup/ }).click();
    await form.getByRole('radio', { name: /Dostawa kurierem/ }).check();
  };
  await open();
  await expect(form.getByLabel('Imię i nazwisko')).toHaveValue('Ewa Nowak');
  await expect(form.getByLabel('Telefon')).toHaveValue('+48600100300');
  await expect(form.getByLabel('Ulica i numer domu lub mieszkania')).toHaveValue('Polna 2');
  await expect(form.getByLabel('Kod pocztowy (NN-NNN)')).toHaveValue('00-002');
  await expect(form.getByLabel('Miejscowość')).toHaveValue('Kraków');
  const attempts: unknown[] = [];
  await page.route('**/v1/client/locations/studio-dr/shop/orders', (route) => {
    attempts.push(route.request().postDataJSON());
    return route.fulfill({
      status: 409,
      json: {
        error: {
          code: 'PRICE_CHANGED',
          details: [
            { path: 'items.0.expectedPriceGrosze', oldPriceGrosze: 4500, newPriceGrosze: 5000 },
            { path: 'expectedShippingGrosze', oldPriceGrosze: 1200, newPriceGrosze: 0 },
          ],
        },
      },
    });
  });
  await form.getByRole('button', { name: WEB.pl.delivery.submit }).click();
  const alert = form.getByRole('alert');
  await expect(alert).toContainText('Serum · 45,00 zł → 50,00 zł');
  await expect(alert).toContainText('Dostawa · 12,00 zł → 0,00 zł');
  expect(attempts).toMatchObject([
    {
      expectedShippingGrosze: 1200,
      items: [{ productId: product.id, quantity: 1, expectedPriceGrosze: 4500 }],
    },
  ]);
  // Only pickups so far: the contact of the account.
  orders = [collected];
  await open();
  await expect(form.getByLabel('Imię i nazwisko')).toHaveValue('Ewa');
  await expect(form.getByLabel('Telefon')).toHaveValue('+48600100200');
});
