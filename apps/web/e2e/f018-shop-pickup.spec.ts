import { randomUUID } from 'node:crypto';
import { expect, test, type APIResponse } from '@playwright/test';
import { seedVerifiedSeller } from './verified-seller';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { openClientTab } from './client-tabs';
import { waitForEmail } from './mailpit';
import { catalogCard, recentMarketSalons } from './market-fixture';
import { openBusinessMenu, serveApp } from './mobile-app';
import { ordersTab } from './shop-screens';

test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  viewport: { width: 320, height: 820 },
  isMobile: true,
  extraHTTPHeaders: freshAddress(),
});

async function read(response: APIResponse) {
  await expect(response).toBeOK();
  return response.json();
}

test('F018: client cancels a salon pickup and releases the last piece', async ({
  page,
  request,
  browser,
}) => {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const [location] = await read(await request.get(salon.base + '/locations', { headers }));
  const base = salon.base + '/locations/' + location.id;
  await expect(
    await request.patch(base, {
      headers,
      data: {
        version: location.version,
        onlineBookingEnabled: true,
        bookingTerms: 'Regulamin rezerwacji studia F018.',
        privacyPolicy: 'Administratorem danych jest studio F018.',
        shopFulfillment: ['pickup_at_salon'],
      },
    }),
  ).toBeOK();
  seedVerifiedSeller(location.id);
  const wax = 'Wosk F018 ' + randomUUID().slice(0, 8);
  const product = await read(
    await request.post(base + '/products', {
      headers,
      data: {
        name: wax,
        catalogProductId: await catalogCard(request, base, headers, wax),
        priceGrosze: 3500,
        stockQuantity: 1,
        inSalonShop: true,
        inMarketplace: true,
      },
    }),
  );
  const shop = '/v1/public/locations/' + location.slug;
  const stock = async () => (await read(await request.get(shop + '/products'))).products;
  const orders = async () =>
    (await read(await request.get(base + '/shop/orders', { headers }))).orders;
  const email = 'f018-' + randomUUID() + '@example.com';
  await expect(
    await request.post('/v1/client/auth/code', { data: { email, locale: 'pl' } }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Kod logowania do Twoich wizyt/);
  const session = await read(
    await request.post('/v1/client/auth/verify', {
      data: {
        email,
        code: /\b\d{6}\b/.exec(mail.text)![0],
        clientType: 'mobile',
        locale: 'pl',
      },
    }),
  );
  const client = await serveApp('mobile-client');
  const business = await serveApp('mobile-business');
  const desk = await browser.newPage({ locale: 'pl-PL' });
  try {
    await recentMarketSalons(page, { slug: location.slug, name: location.name });
    await page.addInitScript(
      (token) => localStorage.setItem('beauty.client.session', token),
      session.token,
    );
    await page.goto(client.url);
    await openClientTab(page, 'market');
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: typeof name === 'string' });
    const title = page.getByRole('heading', { name: 'Market', exact: true });
    // The catalog can replace the heading while loading. Check the current node at both scales.
    await expect(title).toHaveCSS('font-size', '26px');
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await expect(title).toHaveCSS('font-size', '52px');
    await page.getByLabel('Szukaj produktu lub marki', { exact: true }).fill(wax);
    await button(new RegExp('Dodaj do koszyka: ' + wax)).click();
    await button('Koszyk, 1').click();
    await button(/^Kiedy odbierzesz/).click();
    const schedule = await read(await request.get(shop + '/shop/pickups'));
    const day = schedule.days.find((d: { slots: unknown[] }) => d.slots.length);
    const date = new Intl.DateTimeFormat('pl-PL', {
      timeZone: 'UTC',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(new Date(day.date));
    await button(date).click();
    const slot = day.slots[0];
    await button(slot.time).click();
    await button('Zamawiam i płacę przy odbiorze').click();
    await expect(page.getByRole('heading', { name: 'Zamówienie przyjęte' })).toBeVisible();
    await button('Moje zamówienia').click();
    await button(new RegExp('^' + location.name + ',')).click();
    await expect(page.getByRole('img', { name: /Pokaż kod w salonie/ })).toBeVisible();
    const active = await orders();
    expect(active).toMatchObject([
      {
        status: 'new',
        pickupAt: slot.pickupAt,
        paymentMethod: 'at_salon',
        totalGrosze: 3500,
        items: [{ productId: product.id, quantity: 1 }],
      },
    ]);
    expect(await stock()).toMatchObject([{ id: product.id, available: false }]);
    const owner = await salon.login('owner');
    await seedBusinessLocale(desk);
    await desk.addInitScript(
      (token) => localStorage.setItem('beauty.business.refreshToken', token),
      owner.refreshToken,
    );
    await desk.goto(business.url);
    await openBusinessMenu(desk, 'Zamówienia');
    await expect(desk.getByText(wax, { exact: true })).toBeVisible();
    await button('Anuluj').click();
    expect(await orders()).toEqual(active);
    await button('Tak, anuluj').click();
    await expect(page.getByText('Anulowane', { exact: true })).toBeVisible();
    await expect(button('Anuluj')).toHaveCount(0);
    await expect(page.getByRole('img', { name: /Pokaż kod w salonie/ })).toHaveCount(0);
    expect(await orders()).toMatchObject([{ id: active[0].id, status: 'cancelled' }]);
    expect(await stock()).toMatchObject([{ id: product.id, available: true }]);
    await ordersTab(desk, 'given').click();
    const cancelled = desk.getByRole('button', { name: new RegExp('Anulowano.*' + wax) });
    const refresh = desk.getByRole('button', { name: 'Odśwież', exact: true });
    await expect(cancelled.or(refresh)).toBeVisible();
    if (await refresh.isVisible()) await refresh.click();
    await expect(cancelled).toBeVisible();
    await openClientTab(page, 'visits');
    await page.getByRole('tab', { name: /^Zamówienia/ }).click();
    await button(new RegExp('Anulowane, ' + wax + ' × 1, 35')).click();
    await expect(
      page.getByText(wax + ' × 1', { exact: true }).filter({ visible: true }),
    ).toBeVisible();
  } finally {
    await desk.close();
    client.server.close();
    business.server.close();
  }
});
