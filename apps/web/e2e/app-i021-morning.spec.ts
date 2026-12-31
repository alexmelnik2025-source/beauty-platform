import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { addDays, dayTitle } from '../../mobile-business/src/day';
import { localToInstant } from '../../mobile-business/src/newVisit';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { formatDay } from '../../mobile-client/src/format';
import { freshAddress } from './addresses';
import { seedBusinessLocale } from './business-locale';
import { openClientTab } from './client-tabs';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  extraHTTPHeaders: freshAddress(),
});

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

async function account(api: APIRequestContext, name: string) {
  const email = 'i021-' + randomUUID() + '@example.com';
  const password = randomUUID();
  await expect(await api.post('/v1/auth/register', { data: { name, email, password } })).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]!);
  await expect(await api.post('/v1/auth/verify-email', { data: { token } })).toBeOK();
  const login = await json<{ accessToken: string; refreshToken: string }>(
    await api.post('/v1/auth/login', { data: { email, password, clientType: 'mobile' } }),
  );
  return {
    email,
    headers: { Authorization: 'Bearer ' + login.accessToken },
    refresh: login.refreshToken,
  };
}

const team = [
  { name: 'Anna', client: 'Jan Lis', time: '09:00', pause: '12:00', end: '12:30' },
  { name: 'Marek', client: 'Ewa Kot', time: '10:00', pause: '13:00', end: '13:30' },
  { name: 'Kasia', client: 'Adam Wilk', time: '11:00', pause: '14:00', end: '14:30' },
];

test('I021: three clients, the owner and three specialists open the same Warsaw morning', async ({
  request: api,
  browser,
}) => {
  const owner = await account(api, 'Jan Nowak');
  const { headers } = owner;
  const create = async (path: string, data: object) =>
    json<{ id: string }>(await api.post(path, { headers, data }));
  const org =
    '/v1/organizations/' +
    (await create('/v1/organizations', { country: 'PL', name: 'Studio I021' })).id;
  const salon = await json<{ id: string; slug: string; version: number }>(
    await api.post(org + '/locations', {
      headers,
      data: {
        country: 'PL',
        name: 'Studio I021',
        city: 'Warszawa',
        postalCode: '00-001',
        addressLine: 'Testowa 21',
        onlineBookingEnabled: true,
        bookingTerms: 'Regulamin rezerwacji w Studio I021.',
        privacyPolicy: 'Polityka prywatności Studio I021.',
      },
    }),
  );
  const base = org + '/locations/' + salon.id;
  const business = await serveApp('mobile-business');
  const client = await serveApp('mobile-client');
  try {
    const service = await create(base + '/services', {
      name: 'Cięcie',
      durationMinutes: 30,
      priceGrosze: 8000,
    });
    // Book ahead on the real server, then open every phone just before the shift.
    const zone = 'Europe/Warsaw';
    const date = addDays(
      new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date()),
      3,
    );
    const at = (time: string) => localToInstant(date, time, zone);
    const phone = async () => {
      const page = await browser.newPage({
        viewport: { width: 320, height: 844 },
        isMobile: true,
        locale: 'pl-PL',
        timezoneId: zone,
        extraHTTPHeaders: freshAddress(),
      });
      await page.clock.setFixedTime(new Date(at('08:00')));
      await page.addInitScript(() => {
        const style = document.createElement('style');
        style.textContent = '* { -webkit-text-size-adjust: 200% !important }';
        document.addEventListener('DOMContentLoaded', () => document.head.appendChild(style));
      });
      return page;
    };
    // Set up one schedule at a time: these writes share a salon transaction.
    const shifts = [];
    for (const [i, row] of team.entries()) {
      const user = await account(api, row.name + ' Test');
      const { id: staffId } = await create(base + '/staff', {
        displayName: row.name,
        serviceIds: [service.id],
      });
      await expect(
        await api.put(base + '/staff/' + staffId + '/working-hours', {
          headers,
          data: {
            days: [
              {
                weekday: new Date(date + 'T12:00Z').getUTCDay() || 7,
                intervals: [{ start: '09:00', end: '17:00' }],
              },
            ],
          },
        }),
      ).toBeOK();
      await create(base + '/time-blocks', {
        staffId,
        start: at(row.pause),
        end: at(row.end),
        reason: 'Przerwa ' + row.name,
      });
      await create(org + '/invitations', {
        email: user.email,
        role: 'staff',
        staffMemberId: staffId,
        locationIds: [salon.id],
      });
      const invite = await waitForEmail(user.email, /Zaproszenie/);
      const token = /\/invite\/(\S+)/.exec(invite.text)![1]!;
      await expect(
        await api.post('/v1/invitations/' + token + '/accept', {
          headers: user.headers,
          data: {},
        }),
      ).toBeOK();

      const email = 'i021-client-' + randomUUID() + '@example.com';
      const person = { name: row.client, email, phone: '+4860010210' + i };
      const customer = await create(org + '/customers', person);
      await expect(
        await api.put(base + '/cancellation-guard/clients/' + customer.id + '/rule', {
          headers,
          data: { rule: 'approval' },
        }),
      ).toBeOK();
      const { holdId, holdToken } = await json<{ holdId: string; holdToken: string }>(
        await api.post('/v1/public/locations/' + salon.slug + '/holds', {
          data: { staffId, serviceId: service.id, start: at(row.time) },
        }),
      );
      const hold = '/v1/public/holds/' + holdId;
      await expect(
        await api.post(hold + '/code', {
          data: { ...person, holdToken, locale: 'pl', acceptTerms: true },
        }),
      ).toBeOK();
      const mail = await waitForEmail(email, /Kod potwierdzenia/);
      const code = /\b\d{6}\b/.exec(mail.text)![0];
      const result = await json<{ appointment: { awaitingApproval: boolean } }>(
        await api.post(hold + '/confirm', { data: { holdToken, code } }),
      );
      expect(result.appointment.awaitingApproval).toBe(true);
      shifts.push({ ...row, user, staffId, email, holdId });
    }
    for (const { email, time, name } of shifts) {
      await expect(
        await api.post('/v1/client/auth/code', { data: { email, locale: 'pl' } }),
      ).toBeOK();
      const mail = await waitForEmail(email, /Kod logowania/);
      const { token } = await json<{ token: string }>(
        await api.post('/v1/client/auth/verify', {
          data: { email, code: /\b\d{6}\b/.exec(mail.text)![0], clientType: 'mobile' },
        }),
      );
      const page = await phone();
      try {
        await page.addInitScript(
          (value) => localStorage.setItem('beauty.client.session', value),
          token,
        );
        await page.goto(client.url);
        await openClientTab(page, 'visits');
        const visit = page.getByRole('button', {
          name: time + ' Cięcie, Studio I021',
          exact: true,
        });
        await expect(visit).toContainText(name);
        await expect(visit).toContainText(DICTIONARIES.pl.visits.waiting);
        await expect(page.getByRole('button', { name: /Cięcie, Studio I021/ })).toHaveCount(1);
        await visit.click();
        await expect(
          page.getByRole('heading', { name: time + ' · ' + formatDay(date, 'pl'), exact: true }),
        ).toBeVisible();
        await expect(
          page.getByText(DICTIONARIES.pl.visit.waitingLead, {
            exact: true,
          }),
        ).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      } finally {
        await page.close();
      }
    }
    // Specialists share the full salon calendar, including colleagues' visits.
    for (const user of [owner, ...shifts.map((row) => row.user)]) {
      const page = await phone();
      try {
        await seedBusinessLocale(page);
        await page.addInitScript(
          (value) => localStorage.setItem('beauty.business.refreshToken', value),
          user.refresh,
        );
        await page.goto(business.url);
        await expect(page.getByTestId('calendar-date')).toHaveAccessibleName('Dziś');
        await expect(
          page.getByRole('heading', { name: dayTitle(date, 'pl'), exact: true }),
        ).toBeVisible();
        await expect(page.getByTestId(/^calendar-column-/)).toHaveCount(3);
        const own = shifts.find((row) => row.user === user);
        if (own)
          await expect(page.getByTestId(/^calendar-column-/).first()).toHaveAttribute(
            'data-testid',
            'calendar-column-' + own.staffId,
          );
        for (const row of shifts) {
          const column = page.getByTestId('calendar-column-' + row.staffId);
          await expect(
            column.getByRole('button', { name: row.name + ' · 09:00–17:00', exact: true }),
          ).toBeVisible();
          // Only the owner and the specialist taking this break can read its reason.
          const reason = user === owner || user === row.user ? ' · Przerwa ' + row.name : '';
          await expect(
            column.getByLabel('Zablokowany czas' + reason + ' ' + row.pause + '–' + row.end, {
              exact: true,
            }),
          ).toBeVisible();
          await expect(
            column.getByTestId('calendar-visit-' + row.holdId).getByRole('button', {
              name: row.time + ' ⏳ ' + row.client + ' · Cięcie',
              exact: true,
            }),
          ).toBeVisible();
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      } finally {
        await page.close();
      }
    }
  } finally {
    business.server.close();
    client.server.close();
    await expect(
      await api.patch(base, {
        headers,
        data: { version: salon.version, onlineBookingEnabled: false },
      }),
    ).toBeOK();
  }
});
