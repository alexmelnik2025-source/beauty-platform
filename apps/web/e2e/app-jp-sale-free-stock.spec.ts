import { saleSheet } from './sale-sheet';
import { stepCalendarDay } from './calendar-day-navigation';
import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';
import { visitCheckout } from './visit-checkout';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

type Id = { id: string };
async function fixture(api: APIRequestContext) {
  const suffix = randomUUID();
  const email = 'jp-owner-' + suffix + '@example.com';
  const clientEmail = 'jp-client-' + suffix + '@example.com';
  const password = randomUUID();
  const headers = freshAddress();
  await expect(
    await api.post('/v1/auth/register', { headers, data: { email, password, name: 'JP Owner' } }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]!);
  await expect(await api.post('/v1/auth/verify-email', { data: { token } })).toBeOK();
  const tokens = await json<{ accessToken: string; refreshToken: string }>(
    await api.post('/v1/auth/login', { headers, data: { email, password, clientType: 'mobile' } }),
  );
  const owner = { Authorization: 'Bearer ' + tokens.accessToken };
  const make = async (path: string, data: object) =>
    json<Id>(await api.post(path, { headers: owner, data }));
  const org = await make('/v1/organizations', { name: 'Studio JP' });
  const locations = '/v1/organizations/' + org.id + '/locations';
  const location = await make(locations, {
    name: 'Studio JP ' + suffix,
    addressLine: 'Testowa 1',
    city: 'Warszawa',
    postalCode: '00-001',
  });
  const base = locations + '/' + location.id;
  const service = await make(base + '/services', {
    name: 'JP Cut',
    durationMinutes: 30,
    priceGrosze: 5000,
  });
  const staff = await make(base + '/staff', { displayName: 'Anna', serviceIds: [service.id] });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const yesterday = new Date(today + 'T12:00:00Z');
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const visit = await make(base + '/appointments', {
    serviceId: service.id,
    staffId: staff.id,
    start: yesterday.toISOString(),
    customer: { name: 'Ewa JP', email: clientEmail, phone: '+48600110032' },
    alreadyHappened: true,
    allowOutsideHours: true,
  });
  const product = await make(base + '/products', {
    name: 'Pomada JP',
    barcode: 'JP001',
    stockQuantity: 9,
    priceGrosze: 1739,
    inSalonShop: true,
  });
  await expect(
    await api.post('/v1/client/auth/code', { headers, data: { email: clientEmail, locale: 'pl' } }),
  ).toBeOK();
  const codeMail = await waitForEmail(clientEmail, /Kod logowania/);
  const client = await json<{ token: string }>(
    await api.post('/v1/client/auth/verify', {
      headers,
      data: {
        email: clientEmail,
        code: /\b(\d{6})\b/.exec(codeMail.text)![1],
        clientType: 'mobile',
      },
    }),
  );
  return {
    product,
    refreshToken: tokens.refreshToken,
    client: { Authorization: 'Bearer ' + client.token },
    visit,
    today,
  };
}

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

test.use({ locale: 'pl-PL', viewport: { width: 320, height: 844 }, isMobile: true });
test('reopening a visit accounts for client pickup before selling by button or barcode', async ({
  page,
  request,
}) => {
  const salon = await fixture(request);
  await page.addInitScript((token) => {
    if (!localStorage.getItem('beauty.business.refreshToken')) {
      localStorage.setItem('beauty.business.refreshToken', token);
    }
  }, salon.refreshToken);
  await page.clock.setFixedTime(new Date(salon.today + 'T12:00:00Z'));
  await page.goto(app.url);
  await stepCalendarDay(page, -1);
  const visit = page.getByRole('button', { name: /Ewa JP · JP Cut/ });
  await visit.click();
  const sales = page.getByTestId('visit-products');
  const picker = saleSheet(page);
  const checkout = visitCheckout(page);
  const sell = picker.product('Pomada JP');
  await checkout.openProducts();
  await picker.open.click();
  await sell.click();
  await expect(sell).toContainText('dodano: 1');
  await picker.close.click();
  await checkout.close.click();
  const used = page.getByTestId('visit-used-products');
  await used.getByRole('button', { name: '+ Zaznacz produkty' }).click();
  await page.getByRole('checkbox', { name: /Pomada JP/ }).click();
  await page.getByRole('button', { name: 'Gotowe · 1' }).click();
  await expect(used.getByText('Pomada JP', { exact: true })).toBeVisible();
  await expect(
    await request.post(`/v1/client/appointments/${salon.visit.id}/products/pickup`, {
      headers: salon.client,
      data: { productId: salon.product.id, quantity: 2 },
    }),
  ).toBeOK();
  await page.getByRole('button', { name: '‹ Wróć', exact: true }).click();
  await visit.click();
  await expect(page.getByTestId('visit-to-hand')).toContainText(/34,78\s*zł/);
  await checkout.openProducts();
  await picker.open.click();
  for (let sold = 1; sold <= 6; sold++) {
    await expect(sell).toBeEnabled();
    await sell.click();
    await expect(sell).toContainText(`dodano: ${sold}`);
    // Two of the pieces left wait for the client and are never offered.
    if (sold === 4 || sold === 5) await expect(sell).toContainText(`zostało ${6 - sold} szt.`);
  }
  await expect(sell).toContainText('wszystko odłożone dla klientów');
  await expect(sell).toBeDisabled();
  await picker.search.fill('JP001');
  await picker.search.press('Enter');
  await expect(picker.sheet.getByRole('alert')).toContainText('Za mało sztuk w magazynie');
  await picker.close.click();
  await expect(sales.getByRole('heading')).toContainText(/121,73\s*zł/);
});
