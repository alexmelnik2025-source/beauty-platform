import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { addDays, formatDay, todayIn } from '../lib/time';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

async function register(api: APIRequestContext, email: string, password: string, name: string) {
  await expect(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password, name },
    }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await expect(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token) } }),
  ).toBeOK();
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password, clientType: 'mobile' },
    }),
  );
  return { Authorization: `Bearer ${login.accessToken}` };
}

async function createSalon(api: APIRequestContext, run: string) {
  const password = randomUUID();
  const ownerEmail = `f016-owner-${run}@example.com`;
  const olaEmail = `f016-ola-${run}@example.com`;
  const owner = await register(api, ownerEmail, password, 'F016 Owner');
  const ola = await register(api, olaEmail, password, 'Ola');
  const post = (url: string, data: object) => api.post(url, { headers: owner, data });
  const org = await json<{ id: string }>(await post('/v1/organizations', { name: 'F016' }));
  const organization = `/v1/organizations/${org.id}`;
  const location = await json<{ id: string; slug: string }>(
    await post(organization + '/locations', {
      name: `F016 ${run}`,
      city: 'Warszawa',
      addressLine: 'Testowa 1',
      postalCode: '00-001',
      onlineBookingEnabled: true,
      bookingTerms: '# Regulamin\n\nRezerwacja jest bezpłatna.',
      privacyPolicy: '# Prywatność\n\nAdministratorem danych jest salon F016.',
    }),
  );
  const base = `${organization}/locations/${location.id}`;
  const create = async (path: string, data: object) =>
    (await json<{ id: string }>(await post(base + path, data))).id;
  const cut = await create('/services', {
    name: 'Strzyżenie',
    durationMinutes: 30,
    priceGrosze: 8000,
  });
  const beard = await create('/services', {
    name: 'Broda',
    durationMinutes: 15,
    priceGrosze: 4000,
  });
  const staff = await create('/staff', { displayName: 'Ola', serviceIds: [cut, beard] });
  const day = addDays(todayIn('Europe/Warsaw'), 2);
  const weekday = new Date(day + 'T12:00:00Z').getUTCDay() || 7;
  await expect(
    await api.put(base + '/staff/' + staff + '/working-hours', {
      headers: owner,
      data: { days: [{ weekday, intervals: [{ start: '09:00', end: '14:00' }] }] },
    }),
  ).toBeOK();
  const product = await create('/products', {
    name: 'Wosk F016',
    priceGrosze: 2500,
    stockQuantity: 3,
    inSalonShop: true,
  });
  await expect(
    await post(organization + '/invitations', {
      email: olaEmail,
      role: 'staff',
      staffMemberId: staff,
      locationIds: [location.id],
    }),
  ).toBeOK();
  const invite = await waitForEmail(olaEmail, /Zaproszenie/);
  const token = /\/invite\/(\S+)/.exec(invite.text)![1]!;
  await expect(await api.post('/v1/invitations/' + token + '/accept', { headers: ola })).toBeOK();
  return { base, owner, ola, slug: location.slug, day, staff, cut, beard, product };
}

test('F016: one client books consecutive services and reserves wax only for the second', async ({
  page,
  request,
}) => {
  const run = randomUUID();
  const email = 'f016-client-' + run + '@example.com';
  const { base, owner, ola, slug, day, staff, cut, beard, product } = await createSalon(
    request,
    run,
  );
  await page.setExtraHTTPHeaders(freshAddress());
  await page.setViewportSize({ width: 320, height: 820 });
  async function chooseTime(service: string, time: string, productId?: string) {
    const params = new URLSearchParams({ service, staff });
    if (productId) params.set('product', productId);
    await page.goto('/pl/b/' + slug + '?' + params);
    await page.addStyleTag({ content: 'html {font-size:200% !important}' });
    await page
      .locator('.day-strip')
      .getByRole('button', { name: formatDay(day, 'pl-PL'), exact: true })
      .click();
    await page.getByRole('button', { name: time, exact: true }).click();
    await page.getByLabel('Imię i nazwisko').fill('Anna Nowak');
    await page.getByLabel('Telefon').fill('600 111 222');
    await page.getByLabel(/Akceptuję regulamin rezerwacji/).check();
  }

  async function confirmVisit() {
    const confirmed = page.waitForResponse(
      (r) => r.request().method() === 'POST' && /\/holds\/[^/]+\/confirm$/.test(r.url()),
    );
    await page.getByRole('button', { name: 'Potwierdź wizytę' }).click();
    await expect(page.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
    return (await confirmed).json() as Promise<{
      appointment: { id: string };
      manageToken: string;
    }>;
  }

  await chooseTime(cut, '10:00');
  await page.getByLabel('E-mail').fill(email);
  await page.getByRole('button', { name: 'Wyślij kod' }).click();
  const mail = await waitForEmail(email, /Kod potwierdzenia/);
  await page.getByLabel('Kod z e-maila').fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
  const first = await confirmVisit();

  await chooseTime(beard, '10:30', product);
  await expect(page.getByTestId('signed-in-as')).toContainText(email);
  await expect(page.getByTestId('booking-bringing')).toContainText('Wosk F016');
  const second = await confirmVisit();
  await expect(page.getByTestId('booked-products').getByText(/Razem za produkty:/)).toContainText(
    /25,00\s*zł/,
  );
  const wax = expect.objectContaining({ productId: product, quantity: 1 });
  for (const visit of [first, second]) {
    const products = await json(
      await request.get('/v1/public/appointments/' + visit.manageToken + '/products'),
    );
    expect(products).toMatchObject(
      visit === first
        ? { reservations: [], totalGrosze: 0 }
        : { reservations: [wax], totalGrosze: 2500 },
    );
  }
  for (const headers of [owner, ola]) {
    const calendar = await json<{ customer: { id: string }; start: string; end: string }[]>(
      await request.get(base + '/appointments', { headers, params: { from: day, to: day } }),
    );
    expect(calendar).toMatchObject([
      { id: first.appointment.id, service: { id: cut }, reservedProducts: [] },
      { id: second.appointment.id, service: { id: beard }, reservedProducts: [wax] },
    ]);
    expect(calendar[0]!.end).toBe(calendar[1]!.start);
    expect(calendar[0]!.customer.id).toBeTruthy();
    expect(calendar[0]!.customer.id).toBe(calendar[1]!.customer.id);
  }
  expect(await json(await request.get(base + '/products', { headers: owner }))).toMatchObject({
    reserved: [wax],
  });
});
