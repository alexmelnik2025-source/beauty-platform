import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test, type APIResponse } from '@playwright/test';
import type { Appointment, ClientAppointmentList, Tokens } from '@beauty/api-client';
import { addDays, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { stepCalendarDay } from './calendar-day-navigation';
import { openClientTab } from './client-tabs';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

test.use({
  isMobile: true,
  viewport: { width: 320, height: 844 },
  extraHTTPHeaders: freshAddress(),
});

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test('I026: correcting a missed visit lifts the phone-only rule for the same client and specialist', async ({
  page: client,
  browser,
  request,
}) => {
  const salon: {
    email: string;
    organizationId: string;
    locationId: string;
    staffId: string;
    serviceId: string;
    today: string;
  } = JSON.parse(
    execFileSync(process.execPath, [resolve('../api/scripts/demo-gestalt/index.mjs'), '--e2e'], {
      encoding: 'utf8',
    }),
  );
  const org = '/v1/organizations/' + salon.organizationId;
  const base = org + '/locations/' + salon.locationId;
  const guard = base + '/cancellation-guard';
  const email = 'i026-' + randomUUID() + '@example.com';
  const customer = { name: 'Mira I026', email, phone: '+48600111026' };
  async function login(email: string): Promise<Tokens>;
  async function login(email: string, isClient: true): Promise<{ token: string }>;
  async function login(email: string, isClient = false): Promise<Tokens | { token: string }> {
    const auth = isClient ? '/v1/client/auth/' : '/v1/auth/';
    await expect(await request.post(auth + 'code', { data: { email, locale: 'pl' } })).toBeOK();
    const mail = await waitForEmail(email, /Kod logowania/);
    const code = /\b\d{6}\b/.exec(mail.text)![0];
    return json<Tokens | { token: string }>(
      await request.post(auth + (isClient ? 'verify' : 'code/verify'), {
        data: { email, code, clientType: 'mobile' },
      }),
    );
  }
  const owner = await login(salon.email);
  const headers = { Authorization: 'Bearer ' + owner.accessToken };
  const business = await serveApp('mobile-business');
  const mobile = await serveApp('mobile-client');
  const desk = await browser.newPage({
    isMobile: true,
    viewport: { width: 320, height: 844 },
    locale: 'pl-PL',
    extraHTTPHeaders: freshAddress(),
  });
  try {
    const staffEmail = 'staff-' + email;
    await expect(
      await request.post(org + '/invitations', {
        headers,
        data: {
          email: staffEmail,
          role: 'staff',
          staffMemberId: salon.staffId,
          locationIds: [salon.locationId],
        },
      }),
    ).toBeOK();
    const staff = { Authorization: 'Bearer ' + (await login(staffEmail)).accessToken };
    await expect(
      await request.put(guard, {
        headers,
        data: {
          version: 0,
          enabled: true,
          maxChanges: null,
          windowHours: 24,
          lateCancelMinutes: null,
          maxNoShows: 1,
          action: 'phone_only',
        },
      }),
    ).toBeOK();
    const original = await json<Appointment>(
      await request.post(base + '/appointments', {
        headers,
        data: {
          customer,
          serviceId: salon.serviceId,
          staffId: salon.staffId,
          start: new Date(
            zonedToInstant(addDays(salon.today, -1), 480, 'Europe/Warsaw'),
          ).toISOString(),
          alreadyHappened: true,
        },
      }),
    );
    const path = base + '/appointments/' + original.id;
    const clientToken = (await login(email, true)).token;
    await client.addInitScript(
      (token) => localStorage.setItem('beauty.client.session', token),
      clientToken,
    );
    await desk.addInitScript((token) => {
      if (!localStorage.getItem('beauty.business.refreshToken'))
        localStorage.setItem('beauty.business.refreshToken', token);
    }, owner.refreshToken);
    for (const page of [client, desk])
      await page.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () => {
          const style = document.createElement('style');
          style.textContent = '* {-webkit-text-size-adjust:200% !important}';
          document.head.append(style);
        });
      });
    async function upcoming() {
      const response = await request.get('/v1/client/appointments?scope=upcoming', {
        headers: { Authorization: 'Bearer ' + clientToken },
      });
      return (await json<ClientAppointmentList>(response)).items;
    }
    async function check(visit: Appointment, status: 'completed' | 'no_show') {
      const missed = status === 'no_show';
      expect(visit).toMatchObject({ id: original.id, status });
      await desk.goto(business.url);
      await expect(desk.getByTestId(/^calendar-visit-/).first()).toBeVisible();
      await stepCalendarDay(desk, -1);
      await desk.getByTestId('calendar-visit-' + original.id).click();
      await expect(
        desk.getByText(missed ? 'Klient nie przyszedł' : 'Odbyła się', { exact: true }),
      ).toBeVisible();
      for (const auth of [headers, staff])
        expect(await json(await request.get(path, { headers: auth }))).toMatchObject({
          id: original.id,
          status,
          version: visit.version,
          staff: { id: salon.staffId },
        });
      expect(
        await json(await request.get(guard + '/clients/' + original.customer!.id, { headers })),
      ).toMatchObject({
        flagged: missed,
        noShows: missed ? 1 : 0,
        reasons: missed ? ['no_shows'] : [],
        noShowAmountGrosze: missed ? original.priceGrosze : 0,
      });
      await client.goto(mobile.url);
      await openClientTab(client, 'visits');
      await client.getByRole('tab', { name: 'Minione' }).click();
      const row = client.getByRole('button', { name: /GESTALT BARBERSHOP$/ });
      await expect(row).toContainText(missed ? 'Nieobecność' : 'Odbyła się');
      return row;
    }
    await check(original, 'completed');
    const missed = await json<Appointment>(
      await request.post(path + '/status', {
        headers: staff,
        data: { version: original.version, status: 'no_show' },
      }),
    );
    const missedRow = await check(missed, 'no_show');
    async function rebook(row: typeof missedRow, again: string) {
      await row.click();
      const button = (name: string) => client.getByRole('button', { name, exact: true });
      await button(again).click();
      await client
        .getByRole('button', { name: /^\d{2}:\d{2}/ })
        .first()
        .click();
      await button('Pomiń').click();
      await button('Zarezerwuj').click();
    }
    await rebook(missedRow, 'Umów ponownie');
    await expect(client.getByText(/Ten salon prosi Cię o rezerwację telefoniczną/)).toBeVisible();
    expect(await upcoming()).toEqual([]);
    // The owner corrects the manual mark via the status endpoint.
    const fixed = await json<Appointment>(
      await request.post(path + '/status', {
        headers,
        data: { version: missed.version, status: 'completed' },
      }),
    );
    const row = await check(fixed, 'completed');
    // After a visit that took place the nearest times are offered at once; here the whole calendar.
    await rebook(row, 'Inny termin');
    await expect(client.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
    const visits = await upcoming();
    expect(visits).toHaveLength(1);
    const repeat = visits[0]!;
    expect(repeat.id).not.toBe(original.id);
    const expected = {
      status: 'confirmed',
      awaitingApproval: false,
      staff: { id: salon.staffId },
      service: { id: salon.serviceId },
    };
    expect(repeat).toMatchObject(expected);
    for (const auth of [headers, staff]) {
      const detail = await json(
        await request.get(base + '/appointments/' + repeat.id, { headers: auth }),
      );
      expect(detail).toMatchObject({
        ...expected,
        start: repeat.start,
        customer: { id: original.customer!.id },
      });
    }
  } finally {
    await desk.close();
    business.server.close();
    mobile.server.close();
    await expect(
      await request.patch(base, { headers, data: { version: 1, onlineBookingEnabled: false } }),
    ).toBeOK();
  }
});
