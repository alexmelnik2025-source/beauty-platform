import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

test.use({
  viewport: { width: 320, height: 800 },
  isMobile: true,
  extraHTTPHeaders: freshAddress(),
});

async function read<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

async function createSalon(api: APIRequestContext) {
  const email = 'j027-owner-' + randomUUID() + '@example.com';
  const password = randomUUID();
  await expect(
    await api.post('/v1/auth/register', { data: { email, password, name: 'Anna Nowak' } }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await expect(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token) } }),
  ).toBeOK();
  const login = await read<{ accessToken: string }>(
    await api.post('/v1/auth/login', { data: { email, password, clientType: 'mobile' } }),
  );
  const headers = { Authorization: 'Bearer ' + login.accessToken };
  const name = 'Studio J027 ' + randomUUID().slice(0, 8);
  const org = await read<{ id: string }>(
    await api.post('/v1/organizations', { headers, data: { name } }),
  );
  const locations = '/v1/organizations/' + org.id + '/locations';
  const salon = await read<{ id: string; slug: string; version: number }>(
    await api.post(locations, {
      headers,
      data: {
        name,
        city: 'Warszawa',
        addressLine: 'Jasna 2',
        postalCode: '00-001',
        onlineBookingEnabled: true,
        bookingTerms: 'Regulamin rezerwacji studia J027.',
        privacyPolicy: 'Administratorem danych jest studio J027.',
      },
    }),
  );
  const base = locations + '/' + salon.id;
  await expect(
    await api.put(base + '/review-settings', {
      headers,
      data: { version: 0, enabled: true, requestHours: 2 },
    }),
  ).toBeOK();
  const create = async (path: string, data: object) =>
    read<{ id: string; version: number }>(await api.post(base + '/' + path, { headers, data }));
  return { base, headers, create, name, slug: salon.slug, version: salon.version };
}

test('J027: empty salon, then services, team, a past review and shop at 200%', async ({
  page,
  request,
}) => {
  const { base, headers, create, name, slug, version } = await createSalon(request);
  const app = await serveApp('mobile-client');
  try {
    const url = app.url + '/pl/b/' + slug;
    const tab = (name: string) => page.getByRole('tab', { name, exact: true });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.goto(url);
    await expect(page.getByRole('heading', { name })).toBeVisible();
    await expect(page.getByText('Salon nie ma jeszcze usług do rezerwacji online.')).toBeVisible();
    await tab('Opinie').click();
    await expect(page.getByText('Brak opinii')).toBeVisible();
    await tab('O salonie').click();
    await button('Sklep').click();
    await expect(page.getByText('Salony nie dodały jeszcze produktów.')).toBeVisible();

    const cut = await create('services', {
      name: 'Strzyżenie',
      durationMinutes: 30,
      priceGrosze: 8000,
    });
    const free = await create('services', {
      name: 'Konsultacja',
      durationMinutes: 15,
      priceGrosze: 0,
    });
    const old = await create('services', {
      name: 'Dawny zabieg',
      durationMinutes: 30,
      priceGrosze: 6000,
    });
    const specialist = 'Aleksandra ' + 'Kowalska'.repeat(8);
    const staff = await create('staff', {
      displayName: specialist,
      serviceIds: [cut.id, free.id, old.id],
    });
    const ola = await create('staff', { displayName: 'Ola', serviceIds: [cut.id, free.id] });
    await expect(
      await request.put(base + '/staff/' + ola.id + '/working-hours', {
        headers,
        data: {
          days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
            weekday,
            intervals: [{ start: '09:00', end: '17:00' }],
          })),
        },
      }),
    ).toBeOK();
    const email = 'j027-client-' + randomUUID() + '@example.com';
    // A completed walk-in can be reviewed without changing the database clock.
    const start = new Date(Math.floor(Date.now() / 300_000) * 300_000 - 3_600_000).toISOString();
    const visit = await create('appointments', {
      serviceId: old.id,
      staffId: staff.id,
      start,
      alreadyHappened: true,
      customer: { name: 'Jan Nowak', phone: '+48600123027', email },
    });
    await expect(
      await request.post('/v1/client/auth/code', { data: { email, locale: 'pl' } }),
    ).toBeOK();
    const mail = await waitForEmail(email, /Kod logowania/);
    const login = await read<{ token: string }>(
      await request.post('/v1/client/auth/verify', {
        data: { email, code: /\b\d{6}\b/.exec(mail.text)![0], clientType: 'mobile' },
      }),
    );
    const review = 'Bardzo dokładne cięcie.';
    await expect(
      await request.put('/v1/client/appointments/' + visit.id + '/review', {
        headers: { Authorization: 'Bearer ' + login.token },
        data: { rating: 5, text: review },
      }),
    ).toBeOK();
    await expect(
      await request.patch(base + '/services/' + old.id, {
        headers,
        data: { version: old.version, active: false },
      }),
    ).toBeOK();
    await create('products', {
      name: 'Wosk',
      priceGrosze: 3500,
      inSalonShop: true,
      stockQuantity: 2,
    });
    await create('products', {
      name: 'Zestaw',
      priceGrosze: 10_000_000,
      inSalonShop: true,
      stockQuantity: 0,
    });

    await page.addInitScript(
      (token) => localStorage.setItem('beauty.client.session', token),
      login.token,
    );
    const openLarge = async () => {
      await page.goto(url);
      const heading = page.getByRole('heading', { name });
      await expect(heading).toBeVisible();
      const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const normal = await size();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      expect(await size()).toBeCloseTo(normal * 2, 1);
    };
    await openLarge();
    await expect(button('Strzyżenie')).toContainText(/\b80\s*zł/);
    await expect(button('Konsultacja')).toContainText(/\b0\s*zł/);
    await expect(button('Dawny zabieg')).toHaveCount(0);
    await tab('Opinie').click();
    await expect(page.getByText(review)).toBeInViewport();
    await tab('O salonie').click();
    await button('Sklep').click();
    await expect(page.getByRole('button', { name: /^Zestaw,.*Chwilowo brak/ })).toContainText(
      /100\s*000/,
    );
    await page.getByRole('button', { name: /^Wosk,/ }).click();
    await expect(page.getByRole('heading', { name: 'Wosk' })).toBeVisible();
    await expect(button('Zapisz się i odbierz: ' + name)).toBeEnabled();
    await button('‹ Wróć').click();
    await tab('Zespół').click();
    await page.getByRole('button', { name: specialist }).click();
    await expect(page.getByText('Wybierz usługę')).toBeVisible();
    await openLarge();
    await button('Konsultacja').click();
    await expect(page.getByText('Wybierz mistrza')).toBeVisible();
    await page.getByRole('button', { name: /^Ola\b/ }).click();
    await expect(page.getByText('Wybierz termin')).toBeVisible();
    await expect(page.getByRole('button', { name: /^\d{2}:\d{2}$/ }).first()).toBeEnabled();
  } finally {
    app.server.close();
    await expect(
      await request.patch(base, { headers, data: { version, onlineBookingEnabled: false } }),
    ).toBeOK();
  }
});
