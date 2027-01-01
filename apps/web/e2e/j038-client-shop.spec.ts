import { randomUUID } from 'node:crypto';
import { catalogCard } from './market-fixture';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { basketParts } from '../../mobile-client/src/locales/basketParts';
import { seedVerifiedSeller } from './verified-seller';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';
import { openClientTab } from './client-tabs';
import { expectFits } from './app-audit-client-fixture';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => {
  app?.server.close();
});

async function createSalon(api: APIRequestContext, name: string, email: string) {
  const password = randomUUID();
  await expect(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { name: 'Ola Nowak', email, password },
    }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await expect(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token) } }),
  ).toBeOK();
  const login = await api.post('/v1/auth/login', {
    headers: freshAddress(),
    data: { email, password, clientType: 'mobile' },
  });
  await expect(login).toBeOK();
  const headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
  const org = await api.post('/v1/organizations', { headers, data: { name } });
  await expect(org).toBeOK();
  const locations = `/v1/organizations/${(await org.json()).id}/locations`;
  const created = await api.post(locations, {
    headers,
    data: {
      name,
      addressLine: 'ul. Prosta 5',
      city: 'Warszawa',
      postalCode: '00-001',
      onlineBookingEnabled: true,
      bookingTerms: 'Regulamin rezerwacji wizyty.',
      privacyPolicy: 'Administratorem danych jest salon.',
      shopFulfillment: ['pickup_at_salon', 'shipping'],
      shippingPriceGrosze: 1500,
      freeShippingFromGrosze: 6000,
    },
  });
  await expect(created).toBeOK();
  const location = await created.json();
  seedVerifiedSeller(location.id);
  return {
    base: `${locations}/${location.id}`,
    slug: location.slug,
    headers,
  };
}

async function signIn(page: Page, request: APIRequestContext, email: string) {
  await expect(
    await request.post('/v1/client/auth/code', {
      headers: freshAddress(),
      data: { email, locale: 'pl' },
    }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Kod logowania do Twoich wizyt/);
  const login = await request.post('/v1/client/auth/verify', {
    headers: freshAddress(),
    data: { email, code: /\b\d{6}\b/.exec(mail.text)![0], clientType: 'mobile' },
  });
  await expect(login).toBeOK();
  const { token } = await login.json();
  await page.addInitScript((value) => localStorage.setItem('beauty.client.session', value), token);
  return { Authorization: 'Bearer ' + token };
}

async function doubleText(page: Page) {
  await page.evaluate(() => {
    for (const sheet of document.styleSheets)
      for (const rule of sheet.cssRules) {
        if (!(rule instanceof CSSStyleRule)) continue;
        for (const key of ['font-size', 'line-height']) {
          const size = rule.style.getPropertyValue(key);
          if (size.endsWith('px')) rule.style.setProperty(key, parseFloat(size) * 2 + 'px');
        }
      }
  });
}

test('favorite salon, mixed-price basket, courier checkout and order history at 200%', async ({
  page,
  request,
}) => {
  const suffix = randomUUID().slice(0, 8);
  const salon = 'Studio J038 ' + suffix;
  const email = 'client-' + suffix + '@example.com';
  const { base, headers, slug } = await createSalon(
    request,
    salon,
    'owner-' + suffix + '@example.com',
  );
  const sample = 'Próbka ' + suffix + 'a'.repeat(65);
  async function product(name: string, priceGrosze: number) {
    const res = await request.post(base + '/products', {
      headers,
      data: {
        catalogProductId: await catalogCard(request, base, headers, name),
        name,
        priceGrosze,
        stockQuantity: 3,
        inSalonShop: true,
        inMarketplace: true,
      },
    });
    await expect(res).toBeOK();
    return (await res.json()).id as string;
  }
  const serum = 'Serum ' + suffix;
  await product(serum, 4500);
  const sampleId = await product(sample, 0);
  const client = await signIn(page, request, email);
  await page.setExtraHTTPHeaders(freshAddress());
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto(app.url + '/pl/b/' + slug);
  await expect(button(pl.favorites.add)).toBeEnabled();
  await doubleText(page);
  await button(pl.favorites.add).click();
  await expect(button(pl.favorites.remove)).toBeEnabled();
  const favorites = await request.get('/v1/client/favorites', { headers: client });
  await expect(favorites).toBeOK();
  expect((await favorites.json()).items).toMatchObject([{ slug }]);
  await button(pl.salon.back).click();
  await openClientTab(page, 'market');
  await button(pl.shop.all).click();
  // The shop is shared: other salons of this database may fill the first page.
  await page.getByLabel(pl.shop.search, { exact: true }).fill(suffix);
  const sheet = page.getByRole('dialog');
  // The basket of the shared shop is for collecting; a courier is chosen on each product.
  for (const product of [serum, sample]) {
    await page.getByRole('button', { name: new RegExp('^' + product + ',') }).click();
    await page.getByRole('button', { name: /^Kurier/ }).click();
    if (product === sample) break;
    await button('Zamknij koszyk').click();
    await page.getByRole('button', { name: /^‹/ }).filter({ visible: true }).first().click();
  }
  await expect(button('Kurier')).toHaveAttribute('aria-pressed', 'true');
  const total = sheet.getByText('Do zapłaty przy odbiorze', { exact: true }).locator('..');
  await expect(total).toContainText('60 zł');
  await button('Zwiększ ilość: ' + serum + ', ' + salon).click();
  await expect(total).toContainText('90 zł');
  await button('Zmniejsz ilość: ' + serum + ', ' + salon).click();
  await expect(total).toContainText('60 zł');
  await sheet.getByLabel(pl.book.name, { exact: true }).fill('Anna Nowak');
  await sheet.getByLabel(pl.book.phone, { exact: true }).fill('600100200');
  await sheet.getByLabel(pl.shipping.street, { exact: true }).fill('Polna 2');
  await sheet.getByLabel(pl.shipping.postalCode, { exact: true }).fill('00-001');
  await sheet.getByLabel(pl.shipping.city, { exact: true }).fill('Warszawa');
  await expect(sheet.getByText('60 zł', { exact: true })).toBeVisible();
  const submit = button(basketParts.pl.order);
  await expectFits(submit);
  await submit.click();
  await expect(sheet.getByRole('status')).toContainText(pl.shipping.done);
  const orders = await request.get(base + '/shop/orders', { headers });
  await expect(orders).toBeOK();
  const { orders: placed } = await orders.json();
  expect(placed).toMatchObject([{ email, totalGrosze: 6000, shippingGrosze: 1500 }]);
  const statusPath = base + '/shop/orders/' + placed[0].id + '/status';
  for (const data of [
    { status: 'accepted' },
    { status: 'shipped', carrier: 'dpd', trackingNumber: 'J038123' },
  ]) {
    await expect(await request.post(statusPath, { headers, data })).toBeOK();
  }
  await button('Zamknij koszyk').click();
  await openClientTab(page, 'visits');
  await page.getByRole('tab', { name: 'Zamówienia' }).click();
  const order = (status: string) =>
    page.getByRole('button', { name: new RegExp('(^|, )' + status + ', .*60\\szł$') });
  await expect(order(pl.shipping.shipped)).toBeVisible();
  await expect(page.getByText('DPD J038123')).toBeVisible();
  await order(pl.shipping.shipped).click();
  for (const name of [serum, sample])
    await expect(page.getByText(name + ' × 1').filter({ visible: true })).toBeVisible();

  await expect(await request.post(statusPath, { headers, data: { status: 'delivered' } })).toBeOK();
  await expect(await request.delete(base + '/products/' + sampleId, { headers })).toBeOK();
  // Reopen the salon with a fresh client cache after the product was removed.
  await page.goto(app.url + '/pl/b/' + slug);
  await expect(button(pl.favorites.remove)).toBeEnabled();
  await doubleText(page);
  await button(pl.favorites.remove).click();
  await expect(button(pl.favorites.add)).toBeEnabled();
  const remaining = await request.get('/v1/client/favorites', { headers: client });
  await expect(remaining).toBeOK();
  expect((await remaining.json()).items).toEqual([]);
  await button(pl.salon.back).click();
  await openClientTab(page, 'visits');
  await page.getByRole('tab', { name: 'Zamówienia' }).click();
  await order(pl.shipping.delivered).click();
  for (const name of [serum, sample])
    await expect(page.getByText(name + ' × 1').filter({ visible: true })).toBeVisible();
});
