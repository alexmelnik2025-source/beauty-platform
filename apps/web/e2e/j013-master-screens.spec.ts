import { randomUUID } from 'node:crypto';
import { test, expect, type APIRequestContext, type APIResponse } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { serveApp } from './mobile-app';
import { expectAuditTextFits } from './audit-business';

test.use({ viewport: { width: 320, height: 800 }, isMobile: true, locale: 'pl-PL' });
const password = randomUUID();

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function verifiedUser(api: APIRequestContext, email: string, name: string) {
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password, name },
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
      data: { email, password, clientType: 'mobile' },
    }),
  );
  return { Authorization: `Bearer ${login.accessToken}` };
}

test('J013: a specialist sets a goal, fills a freed slot and finds a walk-in', async ({
  page,
  request,
}) => {
  const run = Date.now().toString(36);
  const ownerEmail = `owner-j013-${run}@example.com`;
  const staffEmail = `staff-j013-${run}@example.com`;

  const owner = await verifiedUser(request, ownerEmail, 'Jan Nowak');
  const create = async (url: string, data: object) =>
    json<{ id: string }>(await request.post(url, { headers: owner, data }));
  const org =
    '/v1/organizations/' + (await create('/v1/organizations', { name: 'Studio J013' })).id;
  const location = await json<{ id: string; slug: string }>(
    await request.post(org + '/locations', {
      headers: owner,
      data: {
        name: 'Studio J013',
        addressLine: 'ul. Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
        onlineBookingEnabled: true,
        waitlistHoldMinutes: 0,
        bookingTerms: '# Regulamin\n\nWizyta jest bezpłatna do odwołania.',
        privacyPolicy: '# Prywatność\n\nAdministratorem danych jest Studio J013.',
      },
    }),
  );
  const base = org + '/locations/' + location.id;
  const cut = await create(base + '/services', {
    name: 'Strzyżenie',
    durationMinutes: 45,
    priceGrosze: 9000,
  });
  const free = await create(base + '/services', {
    name: 'Konsultacja',
    durationMinutes: 30,
    priceGrosze: 0,
  });
  const kasia = await create(base + '/staff', {
    displayName: 'Kasia',
    serviceIds: [cut.id, free.id],
  });

  const profile = base + '/staff/' + kasia.id;
  await json(
    await request.put(profile + '/working-hours', {
      headers: owner,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '09:00', end: '09:45' }],
        })),
      },
    }),
  );
  const category = await create(org + '/staff-categories', {
    name: 'Senior',
    permissions: { viewOwnEarnings: true, createOwnAppointments: true, viewClientContacts: false },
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
  const app = await serveApp('mobile-business');
  try {
    const t = DICTIONARIES.pl;
    const s = t.mySpace;
    const w = t.analysis;
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: typeof name === 'string' });
    const back = button('‹ ' + t.navigation.more);
    await page.setExtraHTTPHeaders(freshAddress());
    await page.goto(app.url);
    await page.getByLabel('E-mail lub telefon').fill(staffEmail);
    await button('Wyślij kod').click();
    const code = await waitForEmail(staffEmail, /Kod logowania do aplikacji salonu/);
    await page.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(code.text)![1]!);
    await button('Zaloguj się').click();
    await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await button(s.myClients).click();
    await expect(page.getByText(s.noClients)).toBeVisible();
    await back.click();
    const waiting = button(/^Czekają na termin u mnie/);
    await waiting.click();
    await expect(page.getByText(s.nobodyWaits)).toBeVisible();
    await back.click();

    await button(w.open).click();
    await expect(page.getByText(w.noRate, { exact: true })).toBeVisible();
    const six = page.getByRole('radio', { name: w.within.six, exact: true });
    await six.click();
    await expect(six).toBeChecked();
    await expect(page.getByText(w.fewData)).toBeVisible();
    await button(w.goal.set).click();
    await page.getByRole('textbox', { name: w.goal.title, exact: true }).fill('1000000');
    await expectAuditTextFits(button(w.goal.save));
    await button(w.goal.save).click();
    await expect(button(w.goal.edit)).toBeVisible();
    await expectAuditTextFits(page.getByText(/^Cel 1\s000\s000\szł/));
    const read = async (path: string) => json(await request.get(base + path, { headers: staff }));
    expect(await read('/my-analysis')).toMatchObject({ goal: { amountGrosze: 100_000_000 } });
    await back.click();

    // Fill the only slot, then release it after both clients join. No automatic holds.
    const date = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const publicBase = '/v1/public/locations/' + location.slug;
    const service = { serviceId: cut.id, staffId: kasia.id };
    const { slots } = await json<{ slots: { start: string; time: string }[] }>(
      await request.get(publicBase + '/availability', {
        params: { ...service, from: date, to: date },
      }),
    );
    expect(slots).toHaveLength(1);
    const slot = slots[0]!;
    const visit = await json<{ id: string; version: number }>(
      await request.post(base + '/appointments', {
        headers: owner,
        data: {
          ...service,
          start: slot.start,
          customer: { name: 'Adam Nowak', phone: '+48600000001' },
        },
      }),
    );
    for (const person of [
      { name: 'Anna', staffId: kasia.id, phone: '+48600000002' },
      { name: 'Ewa' },
    ]) {
      await json(
        await request.post(publicBase + '/waitlist', {
          headers: freshAddress(),
          data: {
            serviceId: cut.id,
            date,
            ...person,
            email: person.name + '-' + run + '@example.com',
            acceptTerms: true,
          },
        }),
      );
    }
    await create(base + '/appointments/' + visit.id + '/cancel', {
      version: visit.version,
      reason: 'Choroba',
    });
    await waiting.click();
    await expect(page.getByText(s.needsPhone)).toBeVisible();
    await expect(page.getByText(s.anyone, { exact: true })).toBeVisible();
    await expect(button(/^Wybierz godzinę:/)).toHaveCount(1);
    await button('Wybierz godzinę: Anna').click();
    await button(slot.time).click();
    const book = button(s.book.replace('{time}', slot.time));
    await expectAuditTextFits(book);
    await book.click();
    await expect(page.getByRole('status').filter({ hasText: /Anna: wizyta/ })).toBeVisible();
    expect(await read('/waitlist/mine')).toMatchObject({
      items: [{ firstName: 'Ewa', needsPhone: true }],
    });
    await back.click();

    const name = 'Aleksandra ' + 'Kowalska'.repeat(10);
    const past = new Date(Date.now() - 3 * 3600000);
    past.setUTCMinutes(0, 0, 0);
    await create(base + '/appointments', {
      serviceId: free.id,
      staffId: kasia.id,
      start: past.toISOString(),
      alreadyHappened: true,
      customer: { name, phone: '' },
    });
    await create(base + '/appointments', {
      ...service,
      start: new Date(past.getTime() - 3600000).toISOString(),
      alreadyHappened: true,
      customer: { name: 'Jan Nowak', phone: '+48600000003' },
    });
    await button(s.myClients).click();
    await expect(button(/^Jan Nowak,/)).toBeVisible();
    const row = button(/^Aleksandra /);
    await expectAuditTextFits(row);
    const search = page.getByRole('textbox', { name: s.clientName });
    await search.fill('Ewa');
    await expect(page.getByText(s.nobody)).toBeVisible();
    await search.fill('kowalska');
    await expect(button(/^Jan Nowak,/)).toHaveCount(0);
    await row.click();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  } finally {
    app.server.close();
  }
});
