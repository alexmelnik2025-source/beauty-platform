import { test, expect, type APIRequestContext, type APIResponse } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

const PASSWORD = 'e2e-password-123';

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function verifiedUser(api: APIRequestContext, email: string, name: string) {
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, name },
    }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  expect(token, 'verification link').toBeTruthy();
  await json(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  );
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  return { Authorization: `Bearer ${login.accessToken}` };
}

test('H051: a client books an invited specialist and the owner keeps the visit after dismissal', async ({
  page,
  request,
  browser,
}) => {
  const run = Date.now().toString(36);
  const ownerEmail = `owner-h051-${run}@example.com`;
  const staffEmail = `staff-h051-${run}@example.com`;
  const clientEmail = `client-h051-${run}@example.com`;
  const owner = await verifiedUser(request, ownerEmail, 'Jan Nowak');
  const create = async (url: string, data: object) =>
    json<{ id: string }>(await request.post(url, { headers: owner, data }));
  const org =
    '/v1/organizations/' + (await create('/v1/organizations', { name: 'Studio H051' })).id;
  const location = await json<{ id: string; slug: string }>(
    await request.post(org + '/locations', {
      headers: owner,
      data: {
        name: 'Studio H051',
        addressLine: 'ul. Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
        onlineBookingEnabled: true,
        bookingTerms: '# Regulamin\n\nWizyta jest bezpłatna do odwołania.',
        privacyPolicy: '# Prywatność\n\nAdministratorem danych jest Studio H051.',
      },
    }),
  );
  const base = org + '/locations/' + location.id;
  const cut = await create(base + '/services', {
    name: 'Strzyżenie',
    durationMinutes: 45,
    priceGrosze: 9000,
  });
  const kasia = await create(base + '/staff', { displayName: 'Kasia', serviceIds: [cut.id] });
  await create(base + '/staff', { displayName: 'Marek', serviceIds: [cut.id] });
  const profile = base + '/staff/' + kasia.id;
  await json(
    await request.put(profile + '/working-hours', {
      headers: owner,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '09:00', end: '18:00' }],
        })),
      },
    }),
  );
  await json(
    await request.put(base + '/services/' + cut.id + '/staff-prices', {
      headers: owner,
      data: { prices: [{ staffId: kasia.id, priceGrosze: 7500 }] },
    }),
  );
  const category = await create(org + '/staff-categories', {
    name: 'Senior',
    permissions: { viewOwnEarnings: true, viewClientContacts: true },
  });
  await create(org + '/invitations', {
    email: staffEmail,
    role: 'staff',
    staffMemberId: kasia.id,
    locationIds: [location.id],
    staffCategoryId: category.id,
  });
  const invitation = await waitForEmail(staffEmail, /Zaproszenie/);
  const token = /\/invite\/(\S+)/.exec(invitation.text)![1]!;
  const staff = await verifiedUser(request, staffEmail, 'Kasia Nowak');
  await json(await request.post('/v1/invitations/' + token + '/accept', { headers: staff }));
  const members = await json<{ membershipId: string; role: string; staffCategoryId: string }[]>(
    await request.get(org + '/members', { headers: owner }),
  );
  const member = members.find((m) => m.role === 'staff')!;
  expect(member).toMatchObject({
    staffCategoryId: category.id,
    permissions: { viewOwnEarnings: true, viewClientContacts: true, manageTeam: false },
  });

  await page.setExtraHTTPHeaders(freshAddress());
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/pl/b/' + location.slug);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  const haircut = page.getByRole('button', { name: /Strzyżenie/ });
  await haircut.click();
  const specialist = page.getByRole('button', { name: /Kasia/ });
  await expect(specialist).toContainText(/75\s*zł/);
  await expect(page.getByRole('button', { name: /Marek/ })).toContainText(/90\s*zł/);
  await specialist.click();
  await page.locator('.day-strip button').nth(1).click();
  const held = page.waitForResponse(
    (r) => r.url().endsWith('/holds') && r.request().method() === 'POST',
  );
  await page.locator('.times button').first().click();
  const hold = (await (await held).json()) as { holdId: string; date: string; start: string };
  await expect(page.locator('.summary')).toContainText(/75\s*zł/);
  await page.getByLabel('Imię i nazwisko').fill('Anna Kowalska');
  await page.getByLabel('Telefon').fill('600 100 200');
  await page.getByLabel('E-mail').fill(clientEmail);
  await page.getByLabel(/Akceptuję regulamin rezerwacji/).check();
  await page.getByRole('button', { name: 'Wyślij kod' }).click();
  const mail = await waitForEmail(clientEmail, /Kod potwierdzenia/);
  await page.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
  await page.getByRole('button', { name: 'Potwierdź wizytę' }).click();
  await expect(page.getByText('Wizyta jest już w aplikacji')).toBeVisible();
  const visit = base + '/appointments/' + hold.holdId;
  const expected = {
    id: hold.holdId,
    start: hold.start,
    status: 'confirmed',
    staff: { id: kasia.id },
    service: { id: cut.id },
    priceGrosze: 7500,
    customer: { phone: '+48600100200' },
  };
  expect(await json(await request.get(visit, { headers: staff }))).toMatchObject(expected);

  const calendar = await browser.newPage({ locale: 'pl-PL', extraHTTPHeaders: freshAddress() });
  await calendar.goto('/pl/login');
  await calendar.getByLabel('E-mail').fill(ownerEmail);
  await calendar.getByLabel('Hasło').fill(PASSWORD);
  await calendar.getByRole('button', { name: 'Zaloguj się' }).click();
  await calendar.waitForURL(/\/pl\/app\/calendar/);
  await calendar.goto('/pl/app/calendar?date=' + hold.date);
  const booked = calendar.getByRole('button', { name: /Anna Kowalska/ });
  await expect(booked).toBeVisible();

  await json(await request.delete(org + '/members/' + member.membershipId, { headers: owner }));
  expect((await request.get(visit, { headers: staff })).status()).toBe(404);
  const { version } = await json<{ version: number }>(
    await request.get(profile, { headers: owner }),
  );
  await json(await request.patch(profile, { headers: owner, data: { version, active: false } }));
  expect(await json(await request.get(visit, { headers: owner }))).toMatchObject(expected);
  const publicSalon = await json<{ staff: { id: string }[] }>(
    await request.get('/v1/public/locations/' + location.slug),
  );
  expect(publicSalon.staff.map((s) => s.id)).not.toContain(kasia.id);

  const other = await verifiedUser(request, `other-h051-${run}@example.com`, 'Adam Nowak');
  await json(
    await request.post('/v1/organizations', { headers: other, data: { name: 'Other studio' } }),
  );
  const day = base + '/calendar?from=' + hold.date + '&to=' + hold.date;
  expect((await request.get(day, { headers: other })).status()).toBe(404);
  const result = await json<{ staff: { id: string }[] }>(
    await request.get(day, { headers: owner }),
  );
  expect(result.staff.filter((s) => s.id === kasia.id)).toEqual([
    expect.objectContaining({ days: [{ date: hold.date, intervals: [] }] }),
  ]);
  await calendar.setViewportSize({ width: 320, height: 800 });
  await calendar.reload();
  await calendar.addStyleTag({ content: 'html {font-size:200% !important}' });
  await expect(booked).toBeVisible();
  await calendar.close();
});
