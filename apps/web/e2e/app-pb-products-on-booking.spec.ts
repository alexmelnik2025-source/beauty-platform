import { expect, test, type Page } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { mockBookingSteps } from './booking-steps-fixture';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

let client: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  client = await serveApp('mobile-client');
});
test.afterAll(() => client?.server.close());
const businessUrl = useAuditPreview();
test.use({ isMobile: true, locale: 'pl-PL' });

const salon = { slug: 'studio-nz', name: 'Studio NZ', city: 'Warszawa', addressLine: 'Rynek 1' };
const past = {
  id: 'past',
  status: 'completed',
  salon,
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  date: '2026-01-03',
  time: '10:00',
  start: '2026-01-03T09:00:00Z',
  end: '2026-01-03T09:30:00Z',
  service: { id: 'cut', name: 'Cięcie', priceGrosze: 8000, durationMinutes: 30 },
  staff: { id: 'staff', displayName: 'Ola' },
  coupons: [],
  discountGrosze: 0,
};
const wax = {
  id: 'wax',
  name: 'Wosk modelujący',
  priceGrosze: 4200,
  available: true,
  reservedForNext: false,
  photoId: 'photo',
};
const oil = { ...wax, id: 'oil', name: 'Olejek', photoId: null };
const used = (products: (typeof wax | typeof oil)[]) => ({
  currency: 'PLN',
  products,
  nextVisit: null,
  rebook: { serviceId: 'cut', staffId: 'staff' },
});
const appointments = '**/v1/client/appointments';
const card = appointments + '/past';
const reply = (page: Page, path: string, json: unknown) =>
  page.route(path, (r) => r.fulfill({ json }));
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function history(page: Page, multiple: boolean) {
  await reply(page, appointments + '?scope=past', { items: [past] });
  await reply(page, card + '/products/used', used([wax, { ...oil, available: multiple }]));
  await page.route('**/v1/public/photos/photo', (r) =>
    r.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="green"/></svg>',
    }),
  );
}

for (const width of [320, 390]) {
  test(`last visit selection reaches the specialist once at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    const { path, slot, service, staff } = await mockBookingSteps(page, '11:00', {
      mood: false,
      note: false,
      drinks: [],
    });
    const multiple = width === 390;
    await history(page, multiple);
    const visit = {
      ...slot,
      id: 'visit',
      service,
      staff: { ...staff, id: 'staff' },
      customer: { id: 'customer', name: 'Anna Nowak' },
      status: 'completed',
      version: 1,
      durationMinutes: 30,
      priceGrosze: 8000,
      tipGrosze: 0,
      paidAt: null,
      end: slot.date + 'T11:30:00+01:00',
    };
    await reply(page, '**/v1/client/holds/nz/confirm', {
      manageToken: 'pb',
      appointment: { ...visit, status: 'confirmed' },
    });
    const orders: unknown[] = [];
    await page.route('**/v1/public/appointments/pb/products', (r) => {
      expect(r.request().method()).toBe('POST');
      orders.push(r.request().postDataJSON());
      return r.fulfill({ json: {} });
    });
    await page.goto(client.url + path);
    await enlargeText(page.getByRole('heading', { name: 'Wybierz mistrza', exact: true }), width);
    await button(page, 'Dalej').click();
    await button(page, '11:00').click();
    await page.getByLabel('Imię i nazwisko', { exact: true }).fill('Anna Nowak');
    await page.getByLabel('Telefon', { exact: true }).fill('600100200');
    await expect(page.getByText(/^Dodać /)).toHaveCount(0);
    await button(page, 'Dalej').click();
    const question = page.getByText(
      multiple
        ? 'Dodać produkty z ostatniej wizyty?'
        : 'Dodać Wosk modelujący, którym Cię stylizowaliśmy ostatnio?',
      { exact: true },
    );
    await expectAuditTextFits(question);
    await expect(page.getByText(/^42\s*zł$/).first()).toBeVisible();
    await expect(page.locator('img[src$="/v1/public/photos/photo"]')).toHaveCount(1);
    if (multiple) {
      const choice = page.getByRole('checkbox', { name: /Wosk modelujący/ });
      await expect(choice).not.toBeChecked();
      await choice.click();
      await expect(choice).toBeChecked();
      await expect(page.getByRole('checkbox', { name: /Olejek/ })).not.toBeChecked();
    } else {
      await expect(page.getByText('Olejek')).toHaveCount(0);
      await button(page, 'Dodaj').click();
      await button(page, 'Usuń').click();
      await button(page, 'Dodaj').click();
    }
    expect(orders).toEqual([]);
    await button(page, 'Zarezerwuj').click();
    await expect(page.getByText(/Produkty czekają na Ciebie w salonie: 1/)).toBeVisible();
    expect(orders).toEqual([{ productId: 'wax', quantity: 1 }]);

    // The same reservation, now on the specialist's completed visit.
    await installAuditSession(page, 'staff');
    const base = '**' + auditBase;
    const detail = base + '/appointments/' + visit.id;
    const location = { ...salon, id: 'loc', timezone: 'Europe/Warsaw', currency: 'PLN' };
    await reply(page, base + '/calendar?*', {
      from: slot.date,
      location,
      staff: [],
      appointments: [visit],
    });
    await reply(page, detail, visit);
    await reply(page, detail + '/products', { sales: [], totalGrosze: 0 });
    await reply(page, detail + '/coupons', { tier: null, applied: [], available: [] });
    await reply(page, detail + '/photos', { items: [] });
    await reply(page, detail + '/gift-voucher-payments', { totalGrosze: 0, payments: [] });
    const rows = orders.map(() => ({
      id: 'r',
      productId: wax.id,
      name: wax.name,
      quantity: 1,
      totalGrosze: wax.priceGrosze,
      status: 'reserved',
    }));
    await reply(page, detail + '/reservations', {
      reservations: rows,
      toHandGrosze: wax.priceGrosze,
    });
    await reply(page, detail + '/reservations/r/hand-over', {
      reservations: rows.map((r) => ({ ...r, status: 'handed' })),
      toHandGrosze: 0,
    });
    await page.goto(businessUrl());
    await page
      .getByRole('button', { name: /Anna Nowak.*Strzyżenie/ })
      .first()
      .click();
    const hand = page.getByTestId('visit-to-hand');
    const line = hand.getByText('Klient chce kupić: ' + wax.name, { exact: true });
    await enlargeText(line, width);
    await expectAuditTextFits(line);
    await expect(hand.getByText(wax.name, { exact: true })).toBeVisible();
    await button(page, 'Wydaj — ' + wax.name).click();
    await button(page, 'Gotowe, wydano').click();
    await expect(hand.getByText('Wydano', { exact: false })).toBeVisible();
    await expect(line).toHaveCount(0);
  });

  test(`used product follows salon delivery settings and Market checkout at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 820 });
    await mockBookingSteps(page);
    await history(page, false);
    await reply(page, card, past);
    await reply(page, card + '/photos', { items: [] });
    await reply(page, card + '/review', { canReview: false, review: null });
    await reply(page, card + '/products', {
      currency: 'PLN',
      reservations: [],
      available: [],
      totalGrosze: 0,
      canChange: false,
    });
    await reply(page, '**/v1/client/shop/orders', { orders: [] });
    await reply(page, '**/v1/client/me/contact', {
      email: 'anna@example.com',
      name: 'Anna Nowak',
      phone: '+48600100200',
    });
    const shop = '**/v1/public/locations/studio-nz/products';
    let shipping = false;
    await page.route(shop, (r) =>
      r.fulfill({
        json: {
          currency: 'PLN',
          products: [wax, oil],
          fulfillment: shipping ? ['pickup_at_salon', 'shipping'] : ['pickup_at_salon'],
          shippingPriceGrosze: 1200,
        },
      }),
    );
    await page.goto(client.url);
    await openClientTab(page, 'visits');
    await page.getByRole('tab', { name: 'Minione' }).click();
    const open = page.getByRole('button', { name: /Cięcie, Studio NZ/ });
    await enlargeText(open.getByText('Cięcie', { exact: true }), width);
    const read = page.waitForResponse(shop);
    await open.click();
    await (await read).finished();
    const region = page.getByRole('region', { name: 'Na wizycie użyto' });
    await expect(region).toContainText(wax.name);
    await expect(region.getByRole('button', { name: /Zamów z dostawą/ })).toHaveCount(0);
    shipping = true;
    await button(page, '‹ Wróć').click();
    await open.click();
    const order = region.getByRole('button', { name: /Zamów z dostawą/ });
    await expectAuditTextFits(order);
    await expect(order).toHaveAccessibleName('Zamów z dostawą: ' + wax.name);
    await order.click();
    await expect(page.getByText(/Dostawa kurierem — 12\s*zł/)).toBeVisible();
    await expectAuditTextFits(page.getByText(/Razem z dostawą 54\s*zł/));
    await page.getByLabel('Ulica i numer domu lub mieszkania').fill('Rynek 1');
    await page.getByLabel('Kod pocztowy (NN-NNN)').fill('00-001');
    await page.getByLabel('Miejscowość').fill('Warszawa');
    const url = '**/v1/client/locations/studio-nz/shop/orders';
    await reply(page, url, { totalGrosze: 5400, currency: 'PLN' });
    const sent = page.waitForRequest(url);
    await button(page, 'Zamawiam i płacę przy odbiorze').click();
    expect((await sent).postDataJSON()).toMatchObject({
      items: [{ productId: 'wax', quantity: 1 }],
      city: 'Warszawa',
    });
    await expect(page.getByText('Zamówienie przyjęte')).toBeVisible();
    await button(page, 'Wróć do wizyty').click();
    await expect(region).toBeVisible();
  });
}

test('a product saved for the next visit is neither suggested nor posted again', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 820 });
  const { slot, service, staff } = await mockBookingSteps(page, '11:00', {
    mood: false,
    note: false,
    drinks: [],
  });
  await history(page, true);
  await reply(page, card, past);
  await reply(page, card + '/review', { canReview: false, review: null });
  await reply(page, card + '/photos', { items: [] });
  await reply(page, card + '/products', {
    currency: 'PLN',
    reservations: [],
    available: [],
    totalGrosze: 0,
    canChange: false,
  });
  await reply(page, card + '/products/next', {
    ...used([{ ...wax, reservedForNext: true }, oil]),
    rebook: { serviceId: service.id, staffId: staff.id },
  });
  await reply(page, '**/v1/client/holds/nz/confirm', {
    manageToken: 'saved',
    appointment: { ...slot, service, staff },
  });
  let reservations = 0;
  await page.route('**/v1/public/appointments/saved/products', (r) => {
    reservations++;
    return r.fulfill({ json: {} });
  });
  await page.goto(client.url);
  await openClientTab(page, 'visits');
  await page.getByRole('tab', { name: 'Minione' }).click();
  await page.getByRole('button', { name: /Cięcie, Studio NZ/ }).click();
  await button(page, 'Odłóż na następną wizytę: ' + wax.name).click();
  await expect(page.getByText('Odłożymy na Twoją następną wizytę')).toBeVisible();
  let reads = 0;
  await page.route(card + '/products/used', (r) => {
    reads++;
    return r.fallback();
  });
  await button(page, 'Umów kolejną wizytę').click();
  await button(page, '11:00').click();
  await page.getByLabel('Imię i nazwisko', { exact: true }).fill('Anna Nowak');
  await page.getByLabel('Telefon', { exact: true }).fill('600100200');
  await button(page, 'Dalej').click();
  await expect(button(page, 'Zarezerwuj')).toBeVisible();
  await expect(page.getByText(/^Dodać /)).toHaveCount(0);
  await button(page, 'Zarezerwuj').click();
  await expect(page.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
  expect({ reads, reservations }).toEqual({ reads: 0, reservations: 0 });
});
