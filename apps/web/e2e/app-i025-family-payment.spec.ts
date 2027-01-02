import { randomUUID } from 'node:crypto';
import type { Appointment } from '@beauty/api-client';
import { expect, test, type APIResponse, type Page } from '@playwright/test';
import type { DayReport } from '../../mobile-business/src/api';
import { addDays, todayIn, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { signInForBooking } from './booking-account';
import { stepCalendarDay } from './calendar-day-navigation';
import { openClientTab, openVisitsSignIn } from './client-tabs';
import { waitForEmail } from './mailpit';
import { openDay, serveApp } from './mobile-app';
import { visitCheckout } from './visit-checkout';

const family = [
  { name: 'Strzyżenie męskie', person: 'Jana', staff: 'Marek', price: 90, method: 'card' },
  { name: 'Strzyżenie junior', person: 'Adama', staff: 'Ewa', price: 60, method: 'cash' },
  { name: 'Pierwsze strzyżenie', person: 'Leona', staff: 'Ola', price: 50, method: 'blik' },
] as const;

async function json<T>(res: APIResponse): Promise<T> {
  await expect(res).toBeOK();
  return res.json();
}

test.use({ extraHTTPHeaders: freshAddress() });

test('I025: three simultaneous family cuts on one contact, settled separately', async ({
  browser,
  request,
}) => {
  const run = randomUUID();
  const customer = {
    name: 'Jan Nowak',
    phone: '+48600000025',
    email: 'father-' + run + '@example.com',
  };
  async function register(name: string) {
    const account = {
      email: name.toLowerCase() + '-' + run + '@example.com',
      password: randomUUID(),
    };
    await expect(await request.post('/v1/auth/register', { data: { ...account, name } })).toBeOK();
    const mail = await waitForEmail(account.email, /Potwierdź adres/);
    const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
    await expect(
      await request.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token) } }),
    ).toBeOK();
    const login = await json<{ accessToken: string; refreshToken: string }>(
      await request.post('/v1/auth/login', { data: { ...account, clientType: 'mobile' } }),
    );
    return { ...login, email: account.email };
  }
  const owner = await register('Karol');
  const headers = { Authorization: 'Bearer ' + owner.accessToken };
  const create = (path: string, data: object) =>
    request.post(path, { headers, data }).then(json<{ id: string }>);
  const org =
    '/v1/organizations/' + (await create('/v1/organizations', { name: 'Studio I025' })).id;
  const location = await create(org + '/locations', {
    name: 'Studio I025',
    city: 'Warszawa',
    addressLine: 'Testowa 25',
    postalCode: '00-001',
  });
  const base = org + '/locations/' + location.id;
  const category = await create(org + '/staff-categories', {
    name: 'Barber',
    permissions: { viewOwnEarnings: true },
  });
  const zone = 'Europe/Warsaw';
  const date = addDays(todayIn(zone), -1);
  const start = new Date(zonedToInstant(date, 600, zone)).toISOString();
  const team = await Promise.all(
    family.map(async (cut, index) => {
      const account = await register(cut.staff);
      const service = await create(base + '/services', {
        name: cut.name,
        durationMinutes: 30,
        priceGrosze: cut.price * 100,
      });
      const staff = await create(base + '/staff', {
        displayName: cut.staff,
        serviceIds: [service.id],
      });
      const { email } = account;
      await create(org + '/invitations', {
        email,
        role: 'staff',
        staffMemberId: staff.id,
        locationIds: [location.id],
        staffCategoryId: category.id,
      });
      const invite = await waitForEmail(email, /Zaproszenie/);
      const token = /\/invite\/(\S+)/.exec(invite.text)![1]!;
      await expect(
        await request.post('/v1/invitations/' + token + '/accept', {
          headers: { Authorization: 'Bearer ' + account.accessToken },
        }),
      ).toBeOK();
      return { cut, index, staffId: staff.id, serviceId: service.id, account };
    }),
  );
  // Record the family's completed cuts on the last fully elapsed Warsaw day.
  const visits: Appointment[] = [];
  for (const { cut, serviceId, staffId } of team) {
    const visit = await json<Appointment>(
      await request.post(base + '/appointments', {
        headers,
        data: {
          start,
          serviceId,
          staffId,
          customer,
          note: 'Dla ' + cut.person,
          alreadyHappened: true,
          allowOutsideHours: true,
        },
      }),
    );
    expect(visit.customer?.id).toBeTruthy();
    visits.push(visit);
    expect(visit.customer?.id).toBe(visits[0]!.customer?.id);
  }

  const business = await serveApp('mobile-business');
  const client = await serveApp('mobile-client');
  const pages: Page[] = [];
  async function phone() {
    const page = await browser.newPage({
      viewport: { width: 320, height: 844 },
      isMobile: true,
      locale: 'pl-PL',
      timezoneId: zone,
      extraHTTPHeaders: freshAddress(),
    });
    pages.push(page);
    return page;
  }
  async function largeText(page: Page) {
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  }
  async function calendar(refreshToken: string) {
    const page = await phone();
    await page.addInitScript(
      (token) => localStorage.setItem('beauty.business.refreshToken', token),
      refreshToken,
    );
    await openDay(page, () => page.goto(business.url));
    await largeText(page);
    await stepCalendarDay(page, -1);
    return page;
  }
  try {
    const father = await phone();
    await father.goto(client.url);
    await largeText(father);
    await openVisitsSignIn(father);
    await signInForBooking(father, customer.email);
    const [boss, staff] = await Promise.all([
      calendar(owner.refreshToken),
      Promise.all(team.map((t) => calendar(t.account.refreshToken))),
    ]);
    const back = (page: Page) => page.getByRole('button', { name: '‹ Wróć', exact: true }).click();
    async function checkDay(page: Page, paid: number, own?: number) {
      const response = page.waitForResponse('**/reports/day-report?date=' + date);
      await page.getByTestId('calendar-summary-action').click();
      const result = await response;
      expect(result.ok()).toBe(true);
      const report: DayReport = await result.json();
      const people = team.filter((_, i) => own === undefined || i === own);
      const total = people.reduce((sum, t) => sum + (t.index < paid ? t.cut.price : 0), 0);
      expect(report).toMatchObject({
        scope: own === undefined ? 'location' : 'own',
        clients: 1,
        services: people.length,
        revenueGrosze: total * 100,
      });
      expect(report.staff).toHaveLength(people.length);
      for (const person of people) {
        const { index } = person;
        const settled = index < paid;
        const amountGrosze = person.cut.price * 100;
        expect(report.staff.find((row) => row.id === person.staffId)).toMatchObject({
          revenueGrosze: settled ? amountGrosze : 0,
          payments: settled ? [{ method: person.cut.method, amountGrosze }] : [],
          rows: [
            {
              visitId: visits[index]!.id,
              time: '10:00',
              items: [{ name: person.cut.name, quantity: 1 }],
              paid: settled,
              amountGrosze,
            },
          ],
        });
      }
      await expect(page.getByTestId('day-money')).toContainText(
        new RegExp('Przychód[\\s›]*' + total + '\\s*zł'),
      );
      await page.getByTestId('day-summary-back').click();
    }
    async function history(paid: number) {
      if (paid) {
        await father.reload();
        await largeText(father);
        await openClientTab(father, 'visits');
      }
      await father.getByRole('tab', { name: 'Minione', exact: true }).click();
      await expect(father.getByRole('button', { name: /, Studio I025$/ })).toHaveCount(3);
      for (const cut of family) {
        const row = father.getByRole('button', {
          name: '10:00 ' + cut.name + ', Studio I025',
          exact: true,
        });
        await expect(row).toContainText(cut.staff);
        await expect(row).toContainText('Odbyła się');
      }
    }
    for (let paid = 0; paid <= team.length; paid++) {
      await Promise.all([
        history(paid),
        checkDay(boss, paid),
        ...staff.map((page, i) => checkDay(page, paid, i)),
      ]);
      const cut = family[paid];
      if (!cut) break;
      await boss
        .getByRole('button', { name: new RegExp('^10:00 Jan Nowak · ' + cut.name + '( · .+)?$') })
        .click();
      await expect(boss.getByText('Dla ' + cut.person, { exact: true })).toBeVisible();
      const checkout = visitCheckout(boss);
      await checkout.open.click();
      await checkout.method(cut.method).click();
      await expect(checkout.pay).toHaveAccessibleName(new RegExp('^' + cut.price + '\\b'));
      await checkout.pay.click();
      await expect(boss.getByText(/^✓ Opłacono/)).toBeVisible();
      await checkout.skip.click();
      await back(boss);
    }
  } finally {
    await Promise.all(pages.map((page) => page.close()));
    business.server.close();
    client.server.close();
  }
});
