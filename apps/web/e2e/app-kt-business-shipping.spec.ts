import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

import { randomUUID } from 'node:crypto';
import { openBusinessMenu, serveApp } from './mobile-app';
import { pl } from '../../mobile-business/src/locales/pl';

const PASSWORD = randomUUID();
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.use({ isMobile: true, locale: 'pl-PL' });

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function ownerOf(api: APIRequestContext, email: string, salonName: string) {
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, name: 'Właściciel' },
    }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  await json(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  );
  const login = await json<{ accessToken: string; refreshToken: string }>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  const auth = { Authorization: `Bearer ${login.accessToken}` };
  const org = await json<{ id: string }>(
    await api.post('/v1/organizations', { headers: auth, data: { name: salonName } }),
  );
  const location = await json<{ id: string; slug: string }>(
    await api.post(`/v1/organizations/${org.id}/locations`, {
      headers: auth,
      data: {
        name: salonName,
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
        onlineBookingEnabled: true,
        bookingTerms: '# Regulamin\n\nWizyta jest bezpłatna do odwołania.',
        privacyPolicy: `# Prywatność\n\nAdministratorem danych jest ${salonName}.`,
      },
    }),
  );
  return {
    auth,
    refreshToken: login.refreshToken,
    base: `/v1/organizations/${org.id}/locations/${location.id}`,
    slug: location.slug,
  };
}

for (const width of [320, 1280]) {
  test(`Courier settings and order lifecycle at ${width}px`, async ({ page, request }) => {
    const run = randomUUID();
    const owner = `shipping-${run}@example.com`;
    const salon = await ownerOf(request, owner, `Salon ${run}`);
    const product = await json<{ id: string }>(
      await request.post(`${salon.base}/products`, {
        headers: salon.auth,
        data: { name: 'Pomada', priceGrosze: 5900, stockQuantity: 3, inSalonShop: true },
      }),
    );
    await page.setViewportSize({ width, height: 860 });
    await page.setExtraHTTPHeaders(freshAddress());
    await page.addInitScript((token) => {
      if (!localStorage.getItem('beauty.business.refreshToken'))
        localStorage.setItem('beauty.business.refreshToken', token);
    }, salon.refreshToken);
    await page.goto(app.url);
    await openBusinessMenu(page, pl.businessMenu.shopSettings);
    const heading = page.getByRole('heading', { name: pl.shipping.title, exact: true });
    await expect(heading).toBeVisible();
    const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const original = await fontSize();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
    expect(await fontSize()).toBeCloseTo(original * 1.3, 1);
    await page.getByRole('switch', { name: pl.shipping.enable }).check();
    await page.getByLabel(/Cena dostawy/).fill('12,50');
    await page.getByLabel(/Darmowa dostawa od/).fill('50');
    await page.getByLabel(pl.shipping.note).fill('Pobranie');
    await page.route(
      '**' + salon.base,
      (route) =>
        route.fulfill({
          status: 400,
          json: {
            error: {
              code: 'VALIDATION_ERROR',
              details: [{ path: 'shippingNote', message: 'Invalid note' }],
            },
          },
        }),
      { times: 1 },
    );
    await page.getByRole('button', { name: pl.shipping.save }).click();
    await expect(page.getByLabel(pl.shipping.note)).toHaveAttribute('aria-invalid', 'true');
    await page.getByLabel(pl.shipping.note).fill('Pobranie u kuriera');
    await page.getByRole('button', { name: pl.shipping.save }).click();
    await expect(page.getByRole('status').filter({ hasText: pl.salon.saved })).toBeVisible();
    const endpoint = `/v1/public/locations/${salon.slug}/shop/orders`;
    for (const name of ['Anna', 'Ewa']) {
      const email = `${name}-${run}@example.com`.toLowerCase();
      await json(
        await request.post(endpoint + '/code', {
          headers: freshAddress(),
          data: { email, locale: 'pl' },
        }),
      );
      const mail = await waitForEmail(email, /Kod potwierdzenia zamówienia/);
      const code = /\b\d{6}\b/.exec(mail.text)?.[0];
      const order = await json<{ shippingGrosze: number }>(
        await request.post(endpoint, {
          headers: freshAddress(),
          data: {
            name,
            email,
            code,
            locale: 'pl',
            phone: '+48500100200',
            street: 'Testowa 1',
            postalCode: '00-001',
            city: 'Warszawa',
            country: 'PL',
            items: [{ productId: product.id, quantity: 1 }],
          },
        }),
      );
      expect(order.shippingGrosze).toBe(0);
    }
    await page.getByRole('button', { name: pl.shop.back, exact: true }).click();
    await openBusinessMenu(page, pl.businessMenu.orders.title);
    const row = (name: string) =>
      page.getByRole('group', { name: name + ' · ' + pl.shipping.title, exact: true });
    const anna = row('Anna');
    await expect(anna).toContainText('Testowa 1 00-001 Warszawa');
    let attempts = 0;
    await page.route('**/shop/orders/*/status', async (route) => {
      attempts += 1;
      if (attempts === 1) {
        await route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'Too many requests' } },
        });
      } else {
        await route.continue();
      }
    });
    await anna.getByRole('button', { name: 'Przyjmij' }).click();
    await expect(anna.getByRole('alert')).toContainText(pl.error.tooMany);
    const accept = anna.getByRole('button', { name: 'Przyjmij' });
    await accept.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await anna.getByRole('button', { name: 'Wyślij' }).click();
    expect(attempts).toBe(2);
    await anna.getByRole('button', { name: 'DPD', exact: true }).click();
    await anna.getByLabel('Numer przesyłki').fill('123456789');
    await anna.getByRole('button', { name: 'Wyślij' }).click();
    await expect(anna).toContainText('DPD · 123456789');
    await anna.getByRole('button', { name: 'Dostarczone' }).click();
    await expect(anna).toHaveCount(0);
    const ewa = row('Ewa');
    await ewa.getByRole('button', { name: 'Anuluj' }).click();
    await expect(ewa).toContainText('Anulować to zamówienie?');
    await ewa.getByRole('button', { name: 'Wróć' }).click();
    await expect(ewa.getByRole('button', { name: 'Przyjmij' })).toBeVisible();
    await ewa.getByRole('button', { name: 'Anuluj' }).click();
    await ewa.getByRole('button', { name: 'Anuluj' }).click();
    await expect(ewa).toHaveCount(0);
    await page.getByRole('button', { name: pl.shop.back, exact: true }).click();
    await openBusinessMenu(page, pl.businessMenu.orders.title);
    await page.getByRole('button', { name: /Wydane i anulowane/ }).click();
    await expect(anna).toContainText('Dostarczone');
    await expect(ewa).toContainText('Anulowane');
  });
}
