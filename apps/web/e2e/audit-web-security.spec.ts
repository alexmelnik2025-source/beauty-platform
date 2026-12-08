import { randomUUID } from 'node:crypto';
import type { BookingConfirmed, Location, Staff } from '@beauty/api-client';
import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { addDays, formatDay } from '../lib/time';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { waitForEmail } from './mailpit';

/**
 * Audit 08.12.2026 (scenarios SEC-WEB-01…03, CH-E-WEB): what a guest can and cannot open in the
 * browser, and the guest's own cancel through the visit link — e-mail in Mailpit, the slot free
 * again on the booking page. Test data only (random addresses on example.invalid).
 */

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

async function setup(request: APIRequestContext) {
  const salon = await createRoleSalon(request);
  const owner = await salon.login('owner');
  const headers = { Authorization: 'Bearer ' + owner.accessToken };
  const [location] = await json<Location[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const path = salon.base + '/locations/' + location!.id;
  const employee = (await json<Staff[]>(await request.get(path + '/staff', { headers }))).find(
    (s) => s.userId,
  )!;
  const enabled = await json<Location>(
    await request.patch(path, {
      headers,
      data: {
        version: location!.version,
        onlineBookingEnabled: true,
        bookingTerms: 'Regulamin salonu (audyt).',
        privacyPolicy: 'Polityka prywatności salonu (audyt).',
      },
    }),
  );
  // The fixture's specialist works on tomorrow's weekday only: the same weekday a week later.
  const day = addDays(salon.today, 8);
  return {
    path,
    headers,
    enabled,
    slug: location!.slug,
    day,
    serviceId: employee.serviceIds[0]!,
    staffId: employee.id,
    timezone: enabled.timezone,
  };
}

type Salon = Awaited<ReturnType<typeof setup>>;

/** Books 10:00 by the API as a guest with the e-mail code (the code is read from Mailpit). */
async function bookAsGuest(request: APIRequestContext, salon: Salon, email: string) {
  const free = await json<{ slots: { time: string; start: string }[] }>(
    await request.get(`/v1/public/locations/${salon.slug}/availability`, {
      params: {
        serviceId: salon.serviceId,
        staffId: salon.staffId,
        from: salon.day,
        to: salon.day,
      },
    }),
  );
  const slot = free.slots.find((s) => s.time === '10:00')!;
  const hold = await json<{ holdId: string; holdToken: string }>(
    await request.post(`/v1/public/locations/${salon.slug}/holds`, {
      data: { serviceId: salon.serviceId, staffId: salon.staffId, start: slot.start },
    }),
  );
  await expect(
    await request.post(`/v1/public/holds/${hold.holdId}/code`, {
      data: {
        holdToken: hold.holdToken,
        name: 'Gość Audytowy',
        phone: '+48600123499',
        email,
        locale: 'pl',
        acceptTerms: true,
      },
    }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Kod potwierdzenia/);
  const code = /\b(\d{6})\b/.exec(mail.text)![1]!;
  return json<BookingConfirmed>(
    await request.post(`/v1/public/holds/${hold.holdId}/confirm`, {
      data: { holdToken: hold.holdToken, code },
    }),
  );
}

test.use({ extraHTTPHeaders: freshAddress() });

test('SEC-WEB: a guest sees no business screens and no other client’s visit', async ({
  browser,
  request,
}) => {
  const salon = await setup(request);
  const email = `audit-${randomUUID()}@example.invalid`;
  const visit = await bookAsGuest(request, salon, email);

  const stranger = await browser.newPage({ locale: 'pl-PL', extraHTTPHeaders: freshAddress() });
  try {
    // Business screens need a salon account.
    await stranger.goto('/pl/app/calendar');
    await expect(stranger).toHaveURL(/\/pl\/login/);
    await stranger.goto('/pl/app/clients');
    await expect(stranger).toHaveURL(/\/pl\/login/);

    // Somebody else's visit by its id: nothing of the visit or the client is shown.
    await stranger.goto('/pl/c/' + visit.appointment.id);
    await expect(stranger.locator('body')).not.toContainText('Gość Audytowy');
    await expect(stranger.locator('body')).not.toContainText(email);
    await expect(stranger.getByRole('button', { name: 'Odwołaj wizytę' })).toHaveCount(0);

    // A visit link with a changed token opens nothing.
    const wrong = visit.manageToken.slice(0, -3) + 'abc';
    await stranger.goto('/pl/m/' + wrong);
    await expect(stranger.locator('body')).not.toContainText('Gość Audytowy');
    await expect(stranger.getByRole('button', { name: 'Odwołaj wizytę' })).toHaveCount(0);

    // The API agrees: no session — no salon data.
    const calendar = await stranger.request.get(salon.path + '/appointments', {
      params: { from: salon.day, to: salon.day },
    });
    expect(calendar.status()).toBe(401);
  } finally {
    await stranger.close();
    await request.patch(salon.path, {
      headers: salon.headers,
      data: { version: salon.enabled.version, onlineBookingEnabled: false },
    });
  }
});

test('CH-E-WEB: the guest cancels by the visit link — e-mail arrives, the time is free again', async ({
  page,
  request,
}) => {
  const salon = await setup(request);
  const email = `audit-${randomUUID()}@example.invalid`;
  try {
    const visit = await bookAsGuest(request, salon, email);
    await waitForEmail(email, /potwierdz|Potwierdz|wizyt/i);

    await page.goto('/pl/m/' + visit.manageToken);
    await expect(page.locator('.summary').first()).toContainText('10:00');
    await page.getByRole('button', { name: 'Odwołaj wizytę' }).click();
    const panel = page.getByRole('form', { name: 'Odwołaj wizytę' });
    const cancelled = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/cancel'),
    );
    await panel.getByRole('button', { name: 'Tak, odwołaj' }).click();
    expect((await cancelled).status()).toBe(200);

    const mail = await waitForEmail(email, /odwoł/i, 30_000);
    expect(mail.text).toContain('10:00');

    await page.goto(`/pl/b/${salon.slug}?service=${salon.serviceId}&staff=${salon.staffId}`);
    await page.getByRole('button', { name: formatDay(salon.day, 'pl-PL'), exact: true }).click();
    await expect(page.getByRole('button', { name: '10:00', exact: true })).toBeVisible();
  } finally {
    await request.patch(salon.path, {
      headers: salon.headers,
      data: { version: salon.enabled.version, onlineBookingEnabled: false },
    });
  }
});
