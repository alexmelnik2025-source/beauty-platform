import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { seedVerifiedSeller } from './verified-seller';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { randomUUID } from 'node:crypto';
import { serveApp } from './mobile-app';
import { openClientTab } from './client-tabs';
import { catalogCard, cartTime, recentMarketSalons } from './market-fixture';
import { pl } from '../../mobile-client/src/locales/pl';
import { basketParts } from '../../mobile-client/src/locales/basketParts';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { orderWords } from '../../mobile-client/src/screens/orderWords';

const PASSWORD = randomUUID();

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
  const login = await json<{ accessToken: string }>(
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
  seedVerifiedSeller(location.id);
  return {
    auth,
    base: `/v1/organizations/${org.id}/locations/${location.id}`,
    slug: location.slug,
  };
}

test.use({ viewport: { width: 320, height: 844 }, isMobile: true });
const largeText = { content: '* { -webkit-text-size-adjust: 200% !important }' };
for (const { scenario, courier, priceGrosze, quantity, subtotal, due } of [
  {
    scenario: 'free salon pickup',
    courier: false,
    priceGrosze: 0,
    quantity: 2,
    subtotal: '0 zł',
    due: '0 zł',
  },
  {
    scenario: 'courier with no saved contact',
    courier: true,
    priceGrosze: 3500,
    quantity: 2,
    subtotal: '70 zł',
    due: '82,50 zł',
  },
  {
    scenario: 'million-zloty pickup',
    courier: false,
    priceGrosze: 10_000_000,
    quantity: 10,
    subtotal: '1 000 000 zł',
    due: '1 000 000 zł',
  },
]) {
  test('J030: ' + scenario + ' from Market to order details at 200%', async ({ page, request }) => {
    // The server limits orders per address; the other scenarios must not use up the limit.
    await page.setExtraHTTPHeaders(freshAddress());
    const run = randomUUID();
    const name = 'Studio ' + run.slice(0, 8);
    const salon = await ownerOf(request, 'owner-' + run + '@example.com', name);
    const headers = salon.auth;
    if (courier)
      await json(
        await request.patch(salon.base, {
          headers,
          data: {
            version: 1,
            shopFulfillment: ['pickup_at_salon', 'shipping'],
            shippingPriceGrosze: 1250,
          },
        }),
      );
    const product =
      (courier ? 'Serum ' : 'Balsam ') + run.slice(0, 8) + (courier ? '' : 'a'.repeat(65));

    const sku = await json<{ id: string }>(
      await request.post(salon.base + '/products', {
        headers,
        data: {
          name: product,
          catalogProductId: await catalogCard(request, salon.base, headers, product),
          priceGrosze,
          inSalonShop: true,
          inMarketplace: true,
          stockQuantity: quantity,
        },
      }),
    );
    if (!courier) {
      const cut = await json<{ id: string }>(
        await request.post(`${salon.base}/services`, {
          headers: salon.auth,
          data: { name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 },
        }),
      );
      const kasia = await json<{ id: string }>(
        await request.post(`${salon.base}/staff`, {
          headers: salon.auth,
          data: { displayName: 'Kasia', serviceIds: [cut.id] },
        }),
      );
      await json(
        await request.put(`${salon.base}/staff/${kasia.id}/working-hours`, {
          headers: salon.auth,
          data: {
            days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
              weekday,
              intervals: [{ start: '10:00', end: '11:00' }],
            })),
          },
        }),
      );
    }
    const email = 'client-' + run + '@example.com';
    await json(
      await request.post('/v1/client/auth/code', {
        headers: freshAddress(),
        data: { email, locale: 'pl' },
      }),
    );
    const mail = await waitForEmail(email, /Kod logowania do Twoich wizyt/);
    const { token } = await json<{ token: string }>(
      await request.post('/v1/client/auth/verify', {
        headers: freshAddress(),
        data: { email, code: /\b\d{6}\b/.exec(mail.text)![0], clientType: 'mobile' },
      }),
    );
    await page.addInitScript(
      (value) => localStorage.setItem('beauty.client.session', value),
      token,
    );
    await recentMarketSalons(page, { name, slug: salon.slug });
    const app = await serveApp('mobile-client');
    try {
      await page.goto(app.url);
      await page.addStyleTag(largeText);
      await openClientTab(page, 'market');
      const button = (name: string | RegExp) =>
        page.getByRole('button', { name, exact: typeof name === 'string' });
      await expect(button('Koszyk')).toBeVisible();
      await button(pl.shop.all).click();
      // The shop is shared: other salons of this database may fill the first page.
      await page.getByLabel(pl.shop.search, { exact: true }).fill(run.slice(0, 8));
      if (courier) {
        // The basket of the shared shop is for collecting; a courier is chosen on the product.
        await button(new RegExp('^' + product + ',')).click();
        await button(/^Kurier/).click();
      } else {
        await button('Dodaj do koszyka: ' + product + ', ' + name).click();
        await button('Koszyk, 1').click();
      }
      const sheet = page.getByRole('dialog');
      for (let i = 1; i < quantity; i++) await button(/^Zwiększ ilość:/).click();
      const total = sheet.getByText(/^Do zapłaty (w salonie|przy odbiorze)$/).locator('..');
      // With a courier already chosen the sum includes the delivery from the start.
      await expect(total).toContainText(courier ? due : subtotal);
      if (courier) {
        await expect(button('Kurier')).toHaveAttribute('aria-pressed', 'true');
        const field = (name: string) => sheet.getByRole('textbox', { name, exact: true });
        await field(pl.book.name).fill('Jan Nowak');
        await field(pl.book.phone).fill('600100200');
        await field(pl.shipping.street).fill('Polna 2');
        await field(pl.shipping.postalCode).fill('00-001');
        await field(pl.shipping.city).fill('Warszawa');
      } else {
        await cartTime(page).click();
        await sheet
          .getByRole('button', { name: /^\S+, \d+ \p{L}+$/u })
          .nth(1)
          .click();
        await button('10:15').click();
      }
      await expect(total).toContainText(due);
      const response = page.waitForResponse(
        (r) =>
          r.request().method() === 'POST' &&
          r.url().endsWith(courier ? '/shop/orders' : '/v1/client/market/orders'),
      );
      await button(basketParts.pl.order).click();
      const order = await response;
      expect(order.status()).toBe(201);
      const placed = await order.json();
      expect(courier ? placed : placed.order.parts[0]).toMatchObject({
        totalGrosze: priceGrosze * quantity + (courier ? 1250 : 0),
        shippingGrosze: courier ? 1250 : 0,
        paymentMethod: courier ? 'cod' : 'at_salon',
        items: [{ productId: sku.id, name: product, quantity, unitPriceGrosze: priceGrosze }],
      });
      if (courier) await expect(sheet.getByRole('status')).toContainText(pl.shipping.done);
      else {
        await expect(
          sheet.getByRole('heading', { name: basketParts.pl.accepted, exact: true }),
        ).toBeVisible();
        await expect(sheet.getByText(/10:15/)).toBeVisible();
      }
      await button('Zamknij koszyk').click();
      await expect(sheet).toHaveCount(0);
      await page.reload();
      await page.addStyleTag(largeText);
      await openClientTab(page, 'market');
      await button(visitCopy.pl.ordersTab + ' (1)').click();
      await button(new RegExp('^' + name + ',')).click();
      await expect(page.getByText(product + ' × ' + quantity, { exact: true })).toBeVisible();
      await expect(page.getByText(courier ? /Polna 2/ : /10:15/).first()).toBeVisible();
      if (!courier) {
        await button(orderWords.pl.cancel).click();
        await button(orderWords.pl.confirm).click();
        await expect(page.getByText('Anulowane', { exact: true })).toBeVisible();
        await expect(
          await request.delete(salon.base + '/products/' + sku.id, { headers }),
        ).toBeOK();
        await page.reload();
        await page.addStyleTag(largeText);
        await openClientTab(page, 'market');
        await button(visitCopy.pl.ordersTab + ' (0)').click();
        await button(new RegExp('^' + name + ',')).click();
        await expect(page.getByText(product + ' × ' + quantity, { exact: true })).toBeVisible();
      }
    } finally {
      app.server.close();
    }
  });
}
