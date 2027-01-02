import { setPaymentOnVisitDay } from './till-fixture';
import type { Location, Member, Service, Staff } from '@beauty/api-client';
import { expect, test, type APIResponse } from '@playwright/test';
import { addDays } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test.use({ extraHTTPHeaders: freshAddress(), viewport: { width: 320, height: 900 } });

test('owner reconciles daily tenders, a withdrawal and a one-grosz shortage with reports', async ({
  page,
  request,
}) => {
  const salon = await createRoleSalon(request);
  const owner = await salon.login('owner');
  const headers = { Authorization: 'Bearer ' + owner.accessToken };
  const [location] = await json<Location[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + location!.id;
  const day = addDays(salon.today, -1);
  const staff = await json<Staff[]>(await request.get(base + '/staff', { headers }));
  const specialist = staff.find((s) => s.displayName === 'EJ Staff')!;
  const service = await json<Service>(
    await request.post(base + '/services', {
      headers,
      data: { name: 'F027', durationMinutes: 30, priceGrosze: 7903 },
    }),
  );
  const colleague = await json<Staff>(
    await request.post(base + '/staff', {
      headers,
      data: { displayName: 'Anna', serviceIds: [service.id] },
    }),
  );
  for (const [hour, person, paymentMethod] of [
    [10, colleague, 'cash'],
    [11, colleague, 'cash'],
    [12, specialist, 'card'],
  ] as const) {
    const visit = await request.post(base + '/appointments', {
      headers,
      data: {
        staffId: person.id,
        serviceId: person.serviceIds[0],
        start: day + 'T' + hour + ':00:00Z',
        alreadyHappened: true,
        allowOutsideHours: true,
        paid: true,
        paymentMethod,
        customer: { name: 'Jan Test', phone: '+48500600927' },
      },
    });
    await expect(visit).toBeOK();
    setPaymentOnVisitDay((await visit.json()).id);
  }
  await expect(
    await page.request.post('/v1/auth/refresh', {
      headers: { cookie: 'bp_refresh=' + owner.refreshToken },
      data: {},
    }),
  ).toBeOK();
  await page.goto('/pl/app/calendar?date=' + day);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  const till = page.getByTestId('till');
  await expect(till).toContainText(/Kasa dnia: 238,06\s*zł/);
  await expect(till).toContainText(/Gotówka 158,06\s*zł/);
  await expect(till).toContainText(/Karta 80,00\s*zł/);
  await till.getByTestId('till-move').click();
  const move = page.getByTestId('till-move-form');
  await move.getByLabel('Wypłata z kasy').check();
  await move.getByLabel(/Kwota/).fill('9,99');
  await move.getByLabel('Powód').fill('Ręczniki');
  await move.getByRole('button', { name: 'Zapisz' }).click();
  await expect(till.getByTestId('till-moves')).toContainText(/9,99\s*zł/);
  await till.getByTestId('till-close').click();
  const form = page.getByTestId('till-close-form');
  await expect(form).toContainText(/Powinno być w kasie: 148,07\s*zł/);
  await form.getByLabel(/Gotówka w kasie/).fill('148,06');
  await form.getByRole('button', { name: 'Zapisz' }).click();
  await expect(till.getByTestId('till-diff')).toHaveText(/brakuje 0,01\s*zł/);
  await expect(till).toContainText(/Kasa dnia: 238,06\s*zł/);

  await page.goto('/pl/app/reports');
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  await page.getByRole('button', { name: 'Ostatnie 30 dni' }).click();
  await expect(page.getByTestId('report-totals')).toContainText(/238,06\s*zł/);
  const payments = page.getByTestId('report-payments').getByRole('listitem');
  await expect(payments.filter({ hasText: 'Gotówka' })).toContainText(/158,06\s*zł/);
  await expect(payments.filter({ hasText: 'Karta' })).toContainText(/80,00\s*zł/);
  const closes = page.getByTestId('report-till-closes');
  // Expected, in, out, counted, difference and non-cash, in column order.
  await expect(closes.getByRole('cell')).toHaveText([
    '148,07 zł',
    '0,00 zł',
    '9,99 zł',
    '148,06 zł',
    '−0,01 zł',
    '80,00 zł',
  ]);
  await expect(closes.getByTestId('report-till-total')).toContainText(/−0,01\s*zł/);

  const members = await json<Member[]>(await request.get(salon.base + '/members', { headers }));
  const employee = members.find((m) => m.role === 'staff')!;
  await expect(
    await request.put(salon.base + '/members/' + employee.membershipId + '/permissions', {
      headers,
      data: {
        version: employee.version,
        staffCategoryId: null,
        overrides: { viewOwnEarnings: true },
      },
    }),
  ).toBeOK();
  const ownHeaders = { Authorization: 'Bearer ' + (await salon.login('staff')).accessToken };
  const own = await request.get(base + '/reports', {
    headers: ownHeaders,
    params: { from: day, to: day },
  });
  await expect(own).toBeOK();
  expect(await own.json()).toMatchObject({
    scope: 'own',
    totals: { revenueGrosze: 8000 },
    tillCloses: { days: [] },
  });
  expect(
    (
      await request.get(base + '/reports/till-close', {
        headers: ownHeaders,
        params: { date: day },
      })
    ).status(),
  ).toBe(403);
});

test('a saved close remains visible when the last sale is reversed', async ({ page }) => {
  const date = '2026-07-14';
  const location = { id: 'loc', name: 'Salon', timezone: 'Europe/Warsaw', currency: 'PLN' };
  const close = { expectedCashGrosze: 7903, countedCashGrosze: 7902, differenceGrosze: -1 };
  await page.clock.setFixedTime(new Date('2026-07-15T10:00:00Z'));
  await page.route('**/v1/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/till-check')) return route.fulfill({ status: 404, json: {} });
    const responses: Record<string, unknown> = {
      refresh: { accessToken: 'test' },
      me: { user: { id: 'a', name: 'Anna' }, organizations: [{ id: 'org', name: 'Salon' }] },
      locations: [location],
      permissions: { me: { role: 'owner', access: 'owner', permissions: {} } },
      calendar: { location, staff: [], appointments: [], blocks: [], timeOff: [] },
      reports: {
        location,
        scope: 'location',
        from: url.searchParams.get('from'),
        to: url.searchParams.get('to'),
        totals: { completed: 0, paid: 0, revenueGrosze: 0 },
        amounts: { turnoverGrosze: 0, commissionsGrosze: 0, tipsDueGrosze: 0, payoutGrosze: 0 },
        tips: { totalGrosze: 0 },
        payments: [],
        tillCloses: {
          days: [{ date, ...close, cashInGrosze: 0, cashOutGrosze: 0, nonCashGrosze: 0 }],
          differenceGrosze: -1,
        },
        staff: [],
        services: [],
        categories: [],
        payouts: [],
        topClients: [],
        series: [],
        weekdays: [],
        busyHours: [],
        unbookedServices: [],
        products: { quantity: 0, totalGrosze: 0 },
        idleProducts: { items: [] },
        writeOffs: {},
        deliveries: {},
        stocktakes: {},
        giftVouchers: {},
        channels: {},
        discounts: {},
        leadTime: {},
        cancelNotice: {},
        marketing: {},
        newcomers: {},
        rebooking: {},
        returnInterval: {},
      },
      'till-close': {
        date,
        close: { ...close, closedAt: date + 'T18:00:00Z', closedByName: 'Anna' },
        expectedCashGrosze: 0,
        visitsCashGrosze: 0,
        vouchersCashGrosze: 0,
        cashInGrosze: 0,
        cashOutGrosze: 0,
        movements: [],
        otherPayments: [],
      },
    };
    return route.fulfill({ json: responses[url.pathname.split('/').pop()!] ?? [] });
  });
  await page.goto('/pl/app/reports');
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  await expect(page.getByTestId('report-till-closes').getByRole('cell')).toHaveText([
    '79,03 zł',
    '79,02 zł',
    '−0,01 zł',
  ]);
  await page.goto('/pl/app/calendar?date=' + date);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  await expect(page.getByRole('button', { name: 'Podsumowanie dnia' })).toBeVisible();
  const closed = page.getByTestId('till-closed');
  await expect(closed).toContainText(/79,02\s*zł.*79,03\s*zł/);
  await expect(closed.getByTestId('till-diff')).toHaveText(/brakuje 0,01\s*zł/);
  await expect(closed).toContainText(/teraz 0,00\s*zł/);
});
