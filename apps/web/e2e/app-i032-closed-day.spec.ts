import { randomUUID } from 'node:crypto';
import type { AppointmentDetail, Location, Member, Staff, TillClose } from '@beauty/api-client';
import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { addDays } from '../../mobile-business/src/day';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { stepCalendarDay } from './calendar-day-navigation';
import { openClientTab, openVisitsSignIn } from './client-tabs';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';
import { setPaymentOnVisitDay } from './till-fixture';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test.use({
  extraHTTPHeaders: freshAddress(),
  viewport: { width: 320, height: 844 },
  isMobile: true,
});

test('I032: correcting a manually paid visit after closing preserves the till count and client history', async ({
  request,
  browser,
  page,
}) => {
  const salon = await createRoleSalon(request);
  const owner = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const staff = { Authorization: 'Bearer ' + (await salon.login('staff')).accessToken };
  const manager = { Authorization: 'Bearer ' + (await salon.login('manager')).accessToken };
  const [location] = await json<Location[]>(
    await request.get(salon.base + '/locations', { headers: owner }),
  );
  const base = salon.base + '/locations/' + location!.id;
  await expect(
    await request.patch(base, {
      headers: owner,
      data: { version: location!.version, settlementMode: 'reminder', countCash: true },
    }),
  ).toBeOK();
  const team = await json<Staff[]>(await request.get(base + '/staff', { headers: owner }));
  const specialist = team.find((s) => s.displayName === 'EJ Staff')!;
  const date = addDays(salon.today, -1);
  const email = 'i032-' + randomUUID() + '@example.com';
  const visit = await json<AppointmentDetail>(
    await request.post(base + '/appointments', {
      headers: owner,
      data: {
        staffId: specialist.id,
        serviceId: specialist.serviceIds[0],
        start: date + 'T10:00:00Z',
        alreadyHappened: true,
        allowOutsideHours: true,
        paid: true,
        paymentMethod: 'cash',
        customer: { name: 'Jan I032', phone: '+48600000032', email },
      },
    }),
  );
  setPaymentOnVisitDay(visit.id);
  const fiscal = { totalGrosze: 8000, servicesGrosze: 8000, productsGrosze: 0 };
  const till = base + '/reports/till-close';
  const close = await json<TillClose>(
    await request.put(till, { headers: owner, data: { date, countedCashGrosze: 8000, fiscal } }),
  );
  expect(close.close).toMatchObject({
    expectedCashGrosze: 8000,
    countedCashGrosze: 8000,
    differenceGrosze: 0,
    fiscal,
    closedByName: 'EJ owner',
  });
  const payment = base + '/appointments/' + visit.id + '/payment';
  const report = async (method: string, settled: boolean) => {
    const payments = [{ method, amountGrosze: 8000 }];
    const day = await json(
      await request.get(base + '/reports/day-report', { headers: owner, params: { date } }),
    );
    expect(day).toMatchObject({
      date,
      revenueGrosze: 8000,
      payments,
      staff: [{ id: specialist.id, settled, payments }],
    });
    const shift = await json(
      await request.get(base + '/reports/settlement', { headers: staff, params: { date } }),
    );
    expect(shift).toMatchObject({
      date,
      scope: 'own',
      staff: [
        {
          id: specialist.id,
          settled,
          totalGrosze: 8000,
          cashGrosze: method === 'cash' ? 8000 : 0,
          cardGrosze: method === 'cash' ? 0 : 8000,
          visits: [{ id: visit.id, paid: true, method }],
        },
      ],
    });
    const current = await json<TillClose>(
      await request.get(till, { headers: owner, params: { date } }),
    );
    expect(current.close).toEqual(close.close);
    expect(current.expectedCashGrosze).toBe(method === 'cash' ? 8000 : 0);
  };
  await report('cash', true);
  expect((await request.get(till, { headers: staff, params: { date } })).status()).toBe(403);
  const client = await serveApp('mobile-client');
  const business = await serveApp('mobile-business');
  const phone = () =>
    browser.newPage({
      viewport: { width: 320, height: 844 },
      isMobile: true,
      locale: 'pl-PL',
      extraHTTPHeaders: freshAddress(),
    });
  const master = await phone();
  const boss = await phone();
  const large = (view: Page) =>
    view.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  async function yesterday(view: Page, role: 'staff' | 'owner') {
    await seedBusinessLocale(view);
    await view.addInitScript(
      (token) => localStorage.setItem('beauty.business.refreshToken', token),
      (await salon.login(role)).refreshToken,
    );
    await view.goto(business.url);
    await large(view);
    await stepCalendarDay(view, -1);
  }
  async function history(refresh = false) {
    if (refresh) {
      await page.reload();
      await large(page);
      await openClientTab(page, 'visits');
    }
    await page.getByRole('tab', { name: 'Minione', exact: true }).click();
    await expect(page.getByText('EJ Cut', { exact: true })).toHaveCount(1);
    await expect(page.getByText(/EJ Staff/)).toBeVisible();
  }
  try {
    await page.goto(client.url);
    await large(page);
    await openVisitsSignIn(page);
    await page.getByLabel('E-mail', { exact: true }).fill(email);
    await page.getByRole('button', { name: 'Wyślij kod' }).click();
    const mail = await waitForEmail(email, /Kod logowania/);
    await page.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
    await page.getByRole('button', { name: 'Zaloguj się' }).click();
    await history();
    await yesterday(master, 'staff');
    await master.getByRole('button', { name: /Jan I032/ }).click();
    await master.getByRole('button', { name: 'Zmień', exact: true }).click();
    const edit = master.getByTestId('visit-edit');
    await expect(edit.getByRole('radio', { name: 'Gotówka' })).toBeChecked();
    const saved = master.waitForResponse(
      (r) => r.url().endsWith(payment) && r.request().method() === 'POST',
    );
    await edit.getByRole('radio', { name: 'Karta', exact: true }).click();
    const response = await saved;
    expect(response.ok()).toBeTruthy();
    const corrected: AppointmentDetail = await response.json();
    await report('card', false);
    await history(true);
    const change = (headers: typeof owner, version: number, method: string) =>
      request.post(payment, { headers, data: { version, paid: true, method } });
    expect((await change(manager, visit.version, 'cash')).status()).toBe(409);
    await report('card', false);
    const reviewed = await json<AppointmentDetail>(
      await change(manager, corrected.version, 'blik'),
    );
    await report('blik', true);
    await history(true);
    const finalVisit = await json<AppointmentDetail>(await change(owner, reviewed.version, 'card'));
    await report('card', true);

    // Revoke editing while the specialist is still signed in.
    const members = await json<Member[]>(
      await request.get(salon.base + '/members', { headers: owner }),
    );
    const member = members.find((m) => m.role === 'staff')!;
    await expect(
      await request.put(salon.base + '/members/' + member.membershipId + '/permissions', {
        headers: owner,
        data: {
          version: member.version,
          staffCategoryId: null,
          overrides: { changeOwnAppointments: false },
        },
      }),
    ).toBeOK();
    expect((await change(staff, finalVisit.version, 'cash')).status()).toBe(403);
    await report('card', true);
    await history(true);
    await yesterday(boss, 'owner');
    await boss.getByTestId('calendar-summary-action').click();
    await expect(boss.getByTestId('day-money')).toContainText(/Karta\s*80\s*zł/);
    expect(
      await json(
        await request.get(base + '/reports/day-report', {
          headers: owner,
          params: { date: salon.today },
        }),
      ),
    ).toMatchObject({ revenueGrosze: 0, payments: [] });
  } finally {
    await master.close();
    await boss.close();
    business.server.close();
    client.server.close();
  }
});
