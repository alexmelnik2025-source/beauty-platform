import { saleSheet } from './sale-sheet';
import { stepCalendarDay } from './calendar-day-navigation';
import type {
  BookingConfirmed,
  Hold,
  Location,
  Member,
  Product,
  ProductList,
  Staff,
  TillClose,
  VisitProducts,
} from '@beauty/api-client';
import {
  expect,
  test as baseTest,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { DayReport } from '../../mobile-business/src/api';
import { addDays } from '../../mobile-business/src/day';
import { freshAddress } from './addresses';
import { expectAuditTextFits } from './audit-business';
import { createRoleSalon } from './app-roles-business-fixture';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';
import { visitCheckout } from './visit-checkout';
import { setPaymentsOnVisitDay } from './till-fixture';

const serum = 'Serum do brody';
const balm = 'Balsam do brody';
// Balances are [on hand, reserved, free], first for serum and then for balm.
// The 80 zł control visit belongs to the same specialist.
const openingStock = [
  [2, 1, 1],
  [3, 3, 0],
] as const;
const scenarios = [
  {
    outcome: 'all',
    services: 160,
    goods: 65,
    stock: [
      [1, 0, 1],
      [0, 0, 0],
    ],
    handed: [serum, balm],
  },
  {
    outcome: 'partial',
    services: 160,
    goods: 20,
    stock: [
      [1, 0, 1],
      [3, 3, 0],
    ],
    handed: [serum],
  },
  { outcome: 'not collected', services: 160, goods: 0, stock: openingStock, handed: [] },
  {
    outcome: 'no-show',
    services: 80,
    goods: 0,
    stock: [
      [2, 0, 2],
      [3, 0, 3],
    ],
    handed: [],
  },
  { outcome: 'rescheduled', services: 80, goods: 0, stock: openingStock, handed: [] },
] as const;
type Outcome = (typeof scenarios)[number]['outcome'];
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const money = (zloty: number) =>
  new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'PLN' }).format(zloty);

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

type RoleSalon = Awaited<ReturnType<typeof createRoleSalon>>;
interface OnlineSalon {
  salon: RoleSalon;
  owner: Awaited<ReturnType<RoleSalon['login']>>;
  headers: { Authorization: string };
  location: Location;
  base: string;
}

const test = baseTest.extend<{ onlineSalon: OnlineSalon }>({
  onlineSalon: async ({ request }, use) => {
    const salon = await createRoleSalon(request);
    const owner = await salon.login('owner');
    const headers = { Authorization: 'Bearer ' + owner.accessToken };
    const [location] = await json<Location[]>(
      await request.get(salon.base + '/locations', { headers }),
    );
    const base = salon.base + '/locations/' + location!.id;
    const online = await json<Location>(
      await request.patch(base, {
        headers,
        data: {
          version: location!.version,
          onlineBookingEnabled: true,
          bookingTerms: 'Regulamin salonu FR.',
          privacyPolicy: 'Polityka prywatności salonu FR.',
        },
      }),
    );
    try {
      await use({ salon, owner, headers, location: online, base });
    } finally {
      // The public catalogue is shared with the rest of the browser suite.
      await expect(
        await request.patch(base, {
          headers,
          data: { version: online.version, onlineBookingEnabled: false },
        }),
      ).toBeOK();
    }
  },
});

// An earlier paid cut (80 zł) makes the till visible even when the tested visit brings in nothing.
async function prepare(
  api: APIRequestContext,
  { salon, headers, owner, base, location }: OnlineSalon,
) {
  const members = await json<Member[]>(await api.get(salon.base + '/members', { headers }));
  const member = members.find((m) => m.role === 'staff')!;
  expect(member.access).toBe('specialist');
  await expect(
    await api.put(salon.base + '/members/' + member.membershipId + '/permissions', {
      headers,
      data: {
        version: member.version,
        staffCategoryId: null,
        overrides: { viewOwnEarnings: true },
      },
    }),
  ).toBeOK();
  const staff = (await json<Staff[]>(await api.get(base + '/staff', { headers }))).find(
    (s) => s.userId === member.user.id,
  )!;
  const serviceId = staff.serviceIds[0]!;
  await expect(
    await api.put(base + '/staff/' + staff.id + '/working-hours', {
      headers,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '08:00', end: '20:00' }],
        })),
      },
    }),
  ).toBeOK();

  const date = addDays(salon.today, -1);
  await expect(
    await api.post(base + '/appointments', {
      headers,
      data: {
        serviceId,
        staffId: staff.id,
        start: date + 'T06:00:00Z',
        alreadyHappened: true,
        paid: true,
        paymentMethod: 'cash',
        customer: { name: 'Jan Lis', phone: '+48600123487' },
      },
    }),
  ).toBeOK();

  const hold = await json<Hold>(
    await api.post('/v1/public/locations/' + location.slug + '/holds', {
      data: {
        serviceId,
        staffId: staff.id,
        start: addDays(salon.today, 2) + 'T12:00:00Z',
      },
    }),
  );
  const email = 'fr-' + randomUUID() + '@example.com';
  const holdPath = '/v1/public/holds/' + hold.holdId;
  await expect(
    await api.post(holdPath + '/code', {
      data: {
        holdToken: hold.holdToken,
        email,
        name: 'Ewa Maj',
        phone: '+48600123488',
        locale: 'pl',
        acceptTerms: true,
      },
    }),
  ).toBeOK();
  const products = [
    { name: serum, priceGrosze: 2000, stockQuantity: 2, quantity: 1 },
    { name: balm, priceGrosze: 1500, stockQuantity: 3, quantity: 3 },
  ];
  const [mail, reservedProducts] = await Promise.all([
    waitForEmail(email, /Kod potwierdzenia/),
    Promise.all(
      products.map(async ({ quantity, ...product }) => {
        const { id } = await json<Product>(
          await api.post(base + '/products', {
            headers,
            data: { ...product, inSalonShop: true },
          }),
        );
        return { productId: id, quantity };
      }),
    ),
  ]);
  const booking = await json<BookingConfirmed>(
    await api.post(holdPath + '/confirm', {
      data: {
        holdToken: hold.holdToken,
        code: /\b(\d{6})\b/.exec(mail.text)![1]!,
      },
    }),
  );
  const clientProducts = '/v1/public/appointments/' + booking.manageToken + '/products';
  for (const reservation of reservedProducts) {
    await expect(await api.post(clientProducts, { data: reservation })).toBeOK();
  }

  const selection = await json<VisitProducts>(await api.get(clientProducts));
  expect(selection.available.find((p) => p.name === serum)?.available).toBe(true);
  const heldBalm = selection.available.find((p) => p.name === balm)!;
  expect(heldBalm.available).toBe(false);
  const extra = await api.post(clientProducts, { data: { productId: heldBalm.id, quantity: 1 } });
  expect(extra.status()).toBe(409);
  expect(await extra.json()).toMatchObject({ error: { code: 'OUT_OF_STOCK' } });

  // The client must reserve in the future. Age only this confirmed visit to the till day.
  execFileSync(
    'psql',
    [
      (process.env.DATABASE_URL ?? '').split('?')[0]!,
      '-v',
      'ON_ERROR_STOP=1',
      '-v',
      'id=' + booking.appointment.id,
    ],
    {
      input: `UPDATE appointment SET start_at = start_at - interval '3 days', end_at = end_at - interval '3 days',
      blocked_until = blocked_until - interval '3 days' WHERE id = :'id';`,
    },
  );
  return { salon, headers, owner, base, date, clientProducts };
}

type Fixture = Awaited<ReturnType<typeof prepare>>;

async function expectStock(
  api: APIRequestContext,
  f: Fixture,
  expected: readonly (readonly [number, number, number])[],
) {
  const list = await json<ProductList>(await api.get(f.base + '/products', { headers: f.headers }));
  const balances = [serum, balm].map((name) => {
    const product = list.products.find((p) => p.name === name)!;
    const held = list.reserved.find((r) => r.productId === product.id)?.quantity ?? 0;
    return [product.stockQuantity, held, product.stockQuantity! - held];
  });
  expect(balances, 'on hand, reserved, free').toEqual(expected);
}

async function openDay(page: Page, url: string, token: string, instant: string) {
  await page.addInitScript(
    (refresh) => localStorage.setItem('beauty.business.refreshToken', refresh),
    token,
  );
  await page.clock.setFixedTime(new Date(instant));
  await page.goto(url);
}

async function performVisit(page: Page, outcome: Outcome) {
  const visit = button(page, /Ewa Maj · EJ Cut( · .+)?$/);
  await visit.click();
  const pickup = page.getByTestId('visit-to-hand');
  await expect(pickup.getByText(serum, { exact: true })).toBeVisible();
  await expectAuditTextFits(pickup.getByText(balm + ' × 3', { exact: true }));
  await expect(pickup.getByText(/Razem: 65,00\s*zł/)).toBeVisible();

  if (outcome === 'rescheduled') {
    await button(page, 'Przenieś').click();
    // From the fixture's yesterday to the real server's tomorrow.
    await button(page, 'Następny dzień').click();
    await button(page, 'Następny dzień').click();
    await button(page, '09:00').click();
    await button(page, 'Tak').click();
    await expect(page.getByText(/^Wizyta przeniesiona\./)).toBeVisible();
    await button(page, '‹ Wróć').click();
    await expect(visit).toHaveCount(0);
    await stepCalendarDay(page, 1);
    await stepCalendarDay(page, 1);
    await button(page, '09:00 Ewa Maj · EJ Cut').click();
    await expect(pickup.getByTestId('to-hand-product')).toHaveCount(2);
    await expect(pickup.getByText(/Razem: 65,00\s*zł/)).toBeVisible();
    await button(page, '‹ Wróć').click();
    await stepCalendarDay(page, -1);
    await stepCalendarDay(page, -1);
    return;
  }
  if (outcome === 'no-show') {
    await button(page, 'Nie przyszedł').click();
    await expect(page.getByText('Klient nie przyszedł', { exact: true })).toBeVisible();
    await expect(pickup).toHaveCount(0);
  } else {
    await button(page, 'Przyszedł').click();
    await expect(page.getByText('Odbyła się', { exact: true })).toBeVisible();
    const sales = page.getByTestId('visit-products');
    await expectAuditTextFits(button(page, 'Wydaj — ' + balm));
    if (outcome !== 'not collected') {
      await button(page, 'Wydaj — ' + serum).click();
      await button(page, 'Gotowe, wydano').click();
      await expect(pickup.getByText(/Razem: 45,00\s*zł/)).toBeVisible();
    }
    if (outcome === 'all') {
      await button(page, 'Wydaj — ' + balm).click();
      await button(page, 'Gotowe, wydano').click();
      await expect(pickup.getByText('✓ Wydano', { exact: true })).toHaveCount(2);
    }
    const checkout = visitCheckout(page);
    await checkout.openProducts();
    if (outcome !== 'not collected')
      await expect(sales.getByText(serum, { exact: true })).toBeVisible();
    if (outcome === 'all') {
      await expect(sales.getByText(balm + ' × 3', { exact: true })).toBeVisible();
      const picker = saleSheet(page);
      await picker.open.click();
      await expect(picker.product(balm)).toBeDisabled();
      await expect(picker.product(serum)).toContainText('zostało 1 szt.');
      await picker.close.click();
    }
    // Uncollected rows stay reserved for the salon's pickup period.
    await checkout.method('cash').click();
    await checkout.pay.click();
    await expect(page.getByText('✓ Opłacono · gotówka', { exact: true })).toBeVisible();
    await checkout.skip.click();
  }
  await button(page, '‹ Wróć').click();
}

async function openSummary(page: Page, role: 'staff' | 'owner', services: number, goods: number) {
  const response = page.waitForResponse('**/reports/day-report?*');
  await page.getByTestId('calendar-summary-action').click();
  const report: DayReport = await (await response).json();
  const panel = page.getByTestId('day-money');
  const total = services + goods;
  await expect(panel).toContainText(new RegExp(`Przychód[\\s›]*${total}\\s*zł`));
  await expect(panel).toContainText(new RegExp(`Gotówka\\s*${total}\\s*zł`));
  if (role === 'owner') {
    await expect(page.getByRole('button', { name: 'Zamknij kasę' })).toBeVisible();
    return;
  }
  // Verify cash and services on the wire: a specialist gets their own day and no salon money.
  expect(report).toMatchObject({ scope: 'own', sale: null, net: null });
  expect(report.payments).toEqual([{ method: 'cash', amountGrosze: total * 100 }]);
  expect(report.staff).toHaveLength(1);
  expect(report.staff[0]).toMatchObject({
    revenueGrosze: total * 100,
    vatGrosze: null,
    purchaseCostGrosze: null,
    netGrosze: null,
  });
  expect(report.servicesGrosze).toBe(services * 100);
  await expect(panel).not.toContainText(/salon/i);
  await expect(page.getByTestId('till')).toHaveCount(0);
}

async function closeDay(
  page: Page,
  api: APIRequestContext,
  f: Fixture,
  total: number,
  goods: number,
) {
  const till = page.getByTestId('till');
  await page.getByRole('button', { name: 'Zamknij kasę' }).click();
  const form = till.getByTestId('till-close-form');
  await expect(form.getByText('Gotówka za wizyty tego dnia: ' + money(total))).toBeVisible();
  if (goods)
    await expect(
      form.getByText('W tym produkty sprzedane przy wizytach: ' + money(goods) + '.'),
    ).toBeVisible();
  await expectAuditTextFits(form.getByRole('button', { name: 'Zapisz', exact: true }));
  await form.getByLabel('Gotówka w kasie (zł)').fill(String(total));
  await form.getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(till.getByTestId('till-diff')).toHaveText('Zgadza się');
  const report = await json<TillClose>(
    await api.get(f.base + '/reports/till-close', { headers: f.headers, params: { date: f.date } }),
  );
  expect(report).toMatchObject({
    date: f.date,
    visitsProductsGrosze: goods * 100,
    expectedCashGrosze: total * 100,
    close: { countedCashGrosze: total * 100, expectedCashGrosze: total * 100, differenceGrosze: 0 },
  });
}

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  locale: 'pl-PL',
  timezoneId: 'Europe/Warsaw',
});

for (const width of [320, 1280]) {
  test.describe(width + ' px', () => {
    test.use({ viewport: { width, height: 844 }, isMobile: width === 320 });
    for (const role of ['owner', 'staff'] as const) {
      for (const { outcome, services, goods, stock, handed } of scenarios) {
        test.describe(role + ' — ' + outcome, () => {
          test.use({ extraHTTPHeaders: freshAddress() });
          test('visit, stock and till', async ({ page, request, context, onlineSalon }) => {
            const [f, tokens] = await Promise.all([
              prepare(request, onlineSalon),
              role === 'owner' ? onlineSalon.owner : onlineSalon.salon.login(role),
            ]);
            const instant = f.date + (outcome === 'rescheduled' ? 'T08:00:00Z' : 'T18:00:00Z');
            await openDay(page, app.url, tokens.refreshToken, instant);
            await openSummary(page, role, 80, 0);
            await expectStock(request, f, openingStock);
            await page.getByTestId('day-summary-back').click();
            await performVisit(page, outcome);
            // The phone shows another day than the server: as if they had paid on the day.
            setPaymentsOnVisitDay(f.base.split('/').pop()!);
            await expectStock(request, f, stock);

            const client = await json<VisitProducts>(await request.get(f.clientProducts));
            expect(
              client.reservations.filter((row) => row.status === 'handed').map((row) => row.name),
            ).toEqual(handed);
            if (outcome !== 'no-show') {
              expect(
                client.reservations.map((row) => [row.name, row.quantity, row.status]),
              ).toEqual([
                [serum, 1, goods > 0 ? 'handed' : 'reserved'],
                [balm, 3, outcome === 'all' ? 'handed' : 'reserved'],
              ]);
            }
            await openSummary(page, role, services, goods);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
            if (role === 'staff') {
              await expect(page.getByRole('button', { name: 'Zamknij kasę' })).toHaveCount(0);
              const ownerPage = await context.newPage();
              await openDay(ownerPage, app.url, f.owner.refreshToken, instant);
              await ownerPage.getByTestId('calendar-summary-action').click();
              await closeDay(ownerPage, request, f, services + goods, goods);
            } else {
              await closeDay(page, request, f, services + goods, goods);
            }
          });
        });
      }
    }
  });
}
