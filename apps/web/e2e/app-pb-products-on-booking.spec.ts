import { expect, test, type Page } from '@playwright/test';
import { enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { mockBookingSteps } from './booking-steps-fixture';
import { openClientTab, putAside } from './client-tabs';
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
const shopUrl = '**/v1/public/locations/studio-nz/products';
const catalog = { currency: 'PLN', fulfillment: ['pickup_at_salon'], products: [wax, oil] };
const title = 'Odłożyć produkty dla Ciebie?';
const previous = 'Czym Cię stylizowaliśmy ostatnio';
const more = 'Kup więcej produktów';
const plus = (name: string) => 'Odbiorę przy wizycie: ' + name;
const minus = (name: string) => 'Zmniejsz ilość: ' + name;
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
    await reply(page, shopUrl, catalog);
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
    await enlargeText(
      page.getByRole('heading', { name: 'Wybierz specjalistę', exact: true }),
      width,
    );
    await button(page, 'Dalej').click();
    await button(page, '11:00').click();
    await page.getByLabel('Imię i nazwisko', { exact: true }).fill('Anna Nowak');
    await page.getByLabel('Telefon', { exact: true }).fill('600100200');
    await expect(page.getByText(/^Dodać /)).toHaveCount(0);
    await expect(page.getByText(title)).toHaveCount(0);
    await button(page, 'Dalej').click();
    await openProducts(page);
    await expectAuditTextFits(page.getByRole('heading', { name: title }));
    await expectAuditTextFits(page.getByRole('heading', { name: previous }));
    const row = page.getByRole('group', { name: wax.name });
    await expectAuditTextFits(row.getByText(wax.name));
    await expect(row.getByText(/^42\s*zł$/)).toBeVisible();
    await expect(page.locator('img[src$="/v1/public/photos/photo"]')).toHaveCount(1);
    await expect(button(page, minus(wax.name))).toHaveCount(0);
    await button(page, plus(wax.name)).click();
    await expect(row.getByText('1', { exact: true })).toBeVisible();
    if (multiple) {
      await expect(button(page, plus(oil.name))).toBeEnabled();
      await expect(button(page, minus(oil.name))).toHaveCount(0);
    } else {
      await expect(page.getByText('Olejek')).toHaveCount(0);
      await button(page, minus(wax.name)).click();
      await expect(button(page, minus(wax.name))).toHaveCount(0);
      await button(page, plus(wax.name)).click();
    }
    expect(orders).toEqual([]);
    await button(page, 'Umów wizytę').click();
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
    await putAside(region, wax.name).click();
    await expect(
      region.getByRole('button', { name: 'Odłóż na następną wizytę: ' + wax.name }),
    ).toBeVisible();
    await expect(region.getByRole('button', { name: /Zamów z dostawą/ })).toHaveCount(0);
    shipping = true;
    await button(page, '‹ Wróć').click();
    await open.click();
    await putAside(region, wax.name).click();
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
  await reply(page, shopUrl, catalog);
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
    appointment: { id: 'visit', status: 'confirmed', ...slot, service, staff },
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
  await putAside(page, wax.name).click();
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
  await expect(button(page, 'Umów wizytę')).toBeVisible();
  await expect(page.getByText(/^Dodać /)).toHaveCount(0);
  await expect(page.getByText(title)).toHaveCount(0);
  await button(page, 'Umów wizytę').click();
  await expect(page.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
  expect({ reads, reservations }).toEqual({ reads: 0, reservations: 0 });
});

const cream = {
  ...wax,
  id: 'cream',
  name: 'Krem po goleniu · 100 ml',
  brand: 'Bitter Almond',
  priceGrosze: 15000,
  stockQuantity: 1,
  photoId: null,
};
/** The products are one row of the booking until the client opens it. */
async function openProducts(page: Page) {
  const row = page.getByTestId('summary-products');
  await expect(row).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText(title)).toHaveCount(0);
  await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
}

const confirmUrl = '**/v1/client/holds/nz/confirm';

async function summary(
  page: Page,
  scenario: 'guest' | 'other' | 'new' | 'returning',
  setup: () => Promise<unknown>,
) {
  await page.setViewportSize({ width: 320, height: 820 });
  const { path, slot, service, staff } = await mockBookingSteps(page, '11:00', {
    mood: false,
    note: false,
    drinks: [],
  });
  await setup();
  const person = { id: 'booking-client', email: 'anna@example.com', locale: 'pl' };
  if (scenario !== 'new') await history(page, true);
  await reply(page, '**/v1/client/me/contact', {
    ...person,
    name: 'Anna Nowak',
    phone: '+48600100200',
  });
  if (scenario === 'guest') {
    await page.route(
      '**/v1/client/me',
      (r) => r.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED' } } }),
      { times: 1 },
    );
  }
  await reply(page, confirmUrl, {
    manageToken: 'vf4',
    appointment: { id: 'visit', status: 'confirmed', ...slot, service, staff },
  });
  await page.goto(client.url + path);
  if (scenario === 'guest') {
    // Nobody is asked to sign in before choosing a time.
    await expect(page.getByLabel('E-mail', { exact: true })).toHaveCount(0);
  }
  await enlargeText(page.getByRole('heading', { name: 'Wybierz specjalistę', exact: true }));
  await button(page, 'Dalej').click();
  await button(page, '11:00').click();
  if (scenario === 'other') {
    await page.getByTestId('summary-contact').click();
    await page.getByLabel('Imię i nazwisko', { exact: true }).fill('Jan Nowak');
    await expect(page.getByText(title)).toHaveCount(0);
    await button(page, 'Dalej').click();
  }
  // A guest has no summary: the same rows are with the details, and the code books the visit.
  await expect(button(page, scenario === 'guest' ? 'Wyślij kod' : 'Umów wizytę')).toBeEnabled();
}

test('VF4: shared counters, search, separate payment and partial reservation at 320px and 130%', async ({
  page,
}) => {
  const orders: unknown[] = [];
  await summary(page, 'returning', async () => {
    await page.route('**/v1/public/appointments/vf4/products', (r) => {
      orders.push(r.request().postDataJSON());
      return orders.length === 2 ? r.abort('connectionreset') : r.fulfill({ json: {} });
    });
    await reply(page, shopUrl, { ...catalog, products: [wax, oil, cream, cream] });
  });
  await openProducts(page);
  await expectAuditTextFits(
    page.getByText('Przygotujemy je na wizytę. Kupisz po usłudze, cena usługi się nie zmieni.'),
  );
  await button(page, plus(wax.name)).click();
  await button(page, more).click();
  const picker = page.getByTestId('booking-product-picker');
  const action = (name: string) => picker.getByRole('button', { name, exact: true });
  await expectAuditTextFits(picker.getByRole('heading', { name: title }));
  await expectAuditTextFits(picker.getByRole('heading', { name: previous }));
  await expect(action(plus(wax.name))).toHaveCount(1);
  await expect(action(plus(cream.name))).toHaveCount(1);
  await expect(
    picker.getByRole('group', { name: wax.name }).getByText('1', { exact: true }),
  ).toBeVisible();
  await action(plus(wax.name)).click();
  await expectAuditTextFits(
    picker.getByRole('group', { name: wax.name }).getByText('2', { exact: true }),
  );
  const search = picker.getByLabel('Nazwa lub marka');
  const all = picker.getByRole('heading', { name: 'Wszystkie produkty salonu' });
  await search.fill('WOSK');
  await expect(action(plus(wax.name))).toBeVisible();
  await expect(action(plus(oil.name))).toHaveCount(0);
  await expect(all).toHaveCount(0);
  await search.fill('almond');
  await expect(picker.getByText(previous)).toHaveCount(0);
  await expectAuditTextFits(all);
  await expectAuditTextFits(picker.getByText('Krem po goleniu', { exact: true }));
  await expectAuditTextFits(picker.getByText(/^150\s*zł$/));
  await action(plus(cream.name)).click();
  await expect(action(plus(cream.name))).toBeDisabled();
  await expectAuditTextFits(action(minus(cream.name)));
  await expectAuditTextFits(picker.getByText('3 produkty'));
  await expectAuditTextFits(picker.getByText(/^234\s*zł po usłudze$/));
  await action('Wyczyść wyszukiwanie').click();
  await expect(action(plus(oil.name))).toBeVisible();
  await action('Gotowe').click();
  await expect(picker).toHaveCount(0);
  await expectAuditTextFits(page.getByRole('heading', { name: 'Więcej produktów' }));
  await expectAuditTextFits(page.getByText(cream.name, { exact: true }));
  await expect(button(page, plus(cream.name))).toBeDisabled();
  await button(page, '‹ Wróć').click();
  await button(page, 'Dalej').click();
  await expectAuditTextFits(page.getByTestId('summary-products').getByText('3 produkty'));
  await expectAuditTextFits(page.getByText(/^234\s*zł po usłudze$/));
  const footer = page.getByTestId('booking-step-footer');
  await expect(footer.getByText(/^80\s*zł$/)).toBeVisible();
  await expect(footer.getByText('płatność w salonie')).toBeVisible();
  expect(orders).toEqual([]);
  await button(page, 'Umów wizytę').click();
  await expect(page.getByText(/Produkty czekają na Ciebie w salonie: 2/)).toBeVisible();
  await expect(page.getByText(/Liczba produktów bez potwierdzonej rezerwacji: 1/)).toBeVisible();
  expect(orders).toEqual(['wax', 'wax', 'cream'].map((productId) => ({ productId, quantity: 1 })));
});

for (const scenario of ['new', 'guest', 'other'] as const) {
  test('VF4: catalog without personal history for ' + scenario, async ({ page }) => {
    await summary(page, scenario, () => reply(page, shopUrl, catalog));
    await openProducts(page);
    await expect(button(page, more)).toBeVisible();
    await expect(page.getByText(previous)).toHaveCount(0);
    await expect(page.getByText(wax.name)).toHaveCount(0);
    await button(page, more).click();
    const picker = page.getByTestId('booking-product-picker');
    await expect(picker.getByText('Wszystkie produkty salonu')).toBeVisible();
    await expect(picker.getByText(previous)).toHaveCount(0);
    await picker.getByRole('button', { name: plus(wax.name) }).click();
    await picker.getByRole('button', { name: 'Gotowe' }).click();
    await expect(
      page.getByRole('heading', { name: 'Więcej produktów', exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/^42\s*zł po usłudze$/)).toBeVisible();
    await button(page, minus(wax.name)).click();
    await expect(page.getByRole('heading', { name: 'Więcej produktów', exact: true })).toHaveCount(
      0,
    );
  });
}

const balm = { ...cream, id: 'balm', name: 'Balsam', stockQuantity: 3 };

async function selectPairs(page: Page) {
  const orders: unknown[] = [];
  await summary(page, 'returning', async () => {
    await reply(page, shopUrl, { ...catalog, products: [wax, oil, balm] });
    await page.route('**/v1/public/appointments/vf4/products', (route) => {
      orders.push(route.request().postDataJSON());
      return route.fulfill({ json: {} });
    });
  });
  await openProducts(page);
  await button(page, plus(wax.name)).click();
  await button(page, plus(wax.name)).click();
  await button(page, more).click();
  const picker = page.getByTestId('booking-product-picker');
  const add = picker.getByRole('button', { name: plus(balm.name) });
  await add.click();
  await add.click();
  await picker.getByRole('button', { name: 'Gotowe' }).click();
  await expect(page.getByTestId('summary-products')).toContainText('4 produkty');
  return orders;
}

async function expectPair(page: Page, name: string) {
  await expect(page.getByRole('group', { name }).getByText('2', { exact: true })).toBeVisible();
}

async function confirmPairs(page: Page, orders: unknown[], ids: string[]) {
  expect(orders).toEqual([]);
  await button(page, 'Umów wizytę').click();
  await expect(page.getByText('Produkty czekają na Ciebie w salonie: ' + ids.length)).toBeVisible();
  expect(orders).toEqual(ids.map((productId) => ({ productId, quantity: 1 })));
}

for (const same of [true, false]) {
  test(
    'VF4: expired confirmation and sign-in with ' + (same ? 'the same' : 'another') + ' account',
    async ({ page }) => {
      const orders = await selectPairs(page);
      const person = {
        id: same ? 'booking-client' : 'second-client',
        email: same ? 'anna@example.com' : 'jan@example.com',
        locale: 'pl',
      };
      await page.route(
        confirmUrl,
        (r) => r.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED' } } }),
        { times: 1 },
      );
      await reply(page, '**/v1/client/auth/code', { codeExpiresAt: '2027-01-12T07:10:00Z' });
      await reply(page, '**/v1/client/auth/verify', { person, token: 'vf4-renewed' });
      if (!same)
        await reply(page, '**/v1/client/me/contact', {
          ...person,
          name: 'Jan Kowalski',
          phone: '+48600200300',
        });
      await button(page, 'Umów wizytę').click();
      await page.getByLabel('E-mail', { exact: true }).fill(person.email);
      await button(page, 'Wyślij kod').click();
      await page.getByLabel('Kod z e-maila', { exact: true }).fill('123456');
      await button(page, 'Zaloguj się').click();
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
      await expectPair(page, balm.name);
      if (same) {
        await expect(page.getByText(previous)).toBeVisible();
        await expectPair(page, wax.name);
        await expect(page.getByText(/^384\s*zł po usłudze$/)).toBeVisible();
      } else {
        await expect(page.getByText(previous)).toHaveCount(0);
        await expect(page.getByText(wax.name)).toHaveCount(0);
        await expect(page.getByText(/^300\s*zł po usłudze$/)).toBeVisible();
      }
      await confirmPairs(page, orders, same ? ['wax', 'wax', 'balm', 'balm'] : ['balm', 'balm']);
    },
  );
}

for (const field of ['Imię i nazwisko', 'Telefon']) {
  test('VF4: keep available quantities after editing ' + field, async ({ page }) => {
    const orders = await selectPairs(page);
    await page.getByTestId('summary-contact').click();
    await page
      .getByLabel(field, { exact: true })
      .fill(field === 'Telefon' ? '600200300' : 'Jan Kowalski');
    await reply(page, shopUrl, { ...catalog, products: [{ ...wax, available: false }, oil, balm] });
    await button(page, 'Dalej').click();
    await expect(page.getByRole('alert')).toContainText(
      'Usunięto niedostępne produkty: ' + wax.name + ' × 2',
    );
    await expect(page.getByText(previous)).toHaveCount(0);
    await expect(page.getByRole('group', { name: wax.name })).toHaveCount(0);
    await expectPair(page, balm.name);
    await expect(page.getByText(/^300\s*zł po usłudze$/)).toBeVisible();
    await confirmPairs(page, orders, ['balm', 'balm']);
  });
}

test('VF4: contact edit keeps both pairs through a catalog failure and retry without sharing history', async ({
  page,
}) => {
  const orders = await selectPairs(page);
  await page.getByTestId('summary-contact').click();
  await page.getByLabel('Imię i nazwisko', { exact: true }).fill('Jan Kowalski');
  await page.route(shopUrl, (r) => r.abort('connectionreset'), { times: 1 });
  await button(page, 'Dalej').click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText(previous)).toHaveCount(0);
  await expectPair(page, wax.name);
  await expectPair(page, balm.name);
  const loaded = page.waitForResponse(shopUrl);
  await button(page, 'Spróbuj ponownie').click();
  await loaded;
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText(previous)).toHaveCount(0);
  await expectPair(page, wax.name);
  await expectPair(page, balm.name);
  await confirmPairs(page, orders, ['wax', 'wax', 'balm', 'balm']);
});

test('VF4: retry the catalog independently of booking', async ({ page }) => {
  await summary(page, 'new', async () => {
    await reply(page, shopUrl, catalog);
    await page.route(shopUrl, (r) => r.abort('connectionreset'), { times: 1 });
  });
  await openProducts(page);
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(button(page, 'Umów wizytę')).toBeEnabled();
  await button(page, 'Spróbuj ponownie').click();
  await expect(button(page, more)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('VF4: a pending catalog request never delays confirmation', async ({ page }) => {
  const pending = page.waitForRequest(shopUrl);
  await summary(page, 'new', () => page.route(shopUrl, () => {}));
  await pending;
  await button(page, 'Umów wizytę').click();
  await expect(page.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
});
