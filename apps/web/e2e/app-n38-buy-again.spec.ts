import { randomUUID } from 'node:crypto';
import { expect, test, type Browser } from '@playwright/test';
import type { MarketBasket } from '../../mobile-client/src/api';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { buyAgainWords } from '../../mobile-client/src/screens/buyAgainWords';
import { freshAddress } from './addresses';
import { openClientTab } from './client-tabs';
import { waitForEmail } from './mailpit';
import { catalogCard } from './market-fixture';
import { serveApp } from './mobile-app';
import { seedVerifiedSeller } from './verified-seller';
import { addStaff, createSalon, json } from './web-salon';

/** A phone this client has never used: nothing but the session is on it. */
async function newPhone(browser: Browser, url: string, token: string, tab: 'visits' | 'market') {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    locale: 'pl-PL',
    timezoneId: 'Europe/Warsaw',
    extraHTTPHeaders: freshAddress(),
  });
  const page = await context.newPage();
  await page.goto(url);
  await page.evaluate((value) => localStorage.setItem('beauty.client.session', value), token);
  await page.reload();
  await openClientTab(page, tab);
  return page;
}

test('"Kup ponownie" puts the products into the basket of the account, not of the phone', async ({
  browser,
  request,
}) => {
  const salon = await createSalon(request);
  seedVerifiedSeller(salon.base.split('/').at(-1)!);
  const cut = await salon.post(`${salon.base}/services`, {
    name: 'Haircut',
    durationMinutes: 30,
    priceGrosze: 9_000,
  });
  await addStaff(salon, 'Nazar', [cut.id]);
  const name = 'Wax ' + randomUUID().slice(0, 8);
  const wax = await salon.post(`${salon.base}/products`, {
    name,
    catalogProductId: await catalogCard(request, salon.base, salon.auth, name),
    priceGrosze: 4_500,
    inSalonShop: true,
    inMarketplace: true,
    stockQuantity: 10,
  });

  const email = `client-${randomUUID()}@example.com`;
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
  const client = { Authorization: `Bearer ${token}` };
  const { days } = await json<{ days: { slots: { pickupAt: string }[] }[] }>(
    await request.get(`/v1/public/locations/${salon.slug}/shop/pickups`),
  );
  const order = await json<{ id: string }>(
    await request.post(`/v1/client/locations/${salon.slug}/shop/pickups`, {
      headers: { ...client, 'Idempotency-Key': randomUUID() },
      data: {
        pickupAt: days.flatMap((day) => day.slots)[0]!.pickupAt,
        items: [{ productId: wax.id, quantity: 2, expectedPriceGrosze: 4_500 }],
      },
    }),
  );
  for (const status of ['accepted', 'delivered'])
    await salon.post(`${salon.base}/shop/orders/${order.id}/status`, { status });

  const basket = async () => {
    const { parts } = await json<MarketBasket>(
      await request.get('/v1/client/market/basket', { headers: client }),
    );
    return parts.flatMap((part) => part.items.map((item) => [item.name, item.quantity]));
  };
  expect(await basket()).toEqual([]);

  const app = await serveApp('mobile-client');
  try {
    // The Market was never open here: its basket is made only for this order.
    const phone = await newPhone(browser, app.url, token, 'visits');
    await phone.getByRole('tab', { name: visitCopy.pl.ordersTab, exact: true }).click();
    await phone
      .getByRole('button', { name: `${buyAgainWords.pl.again}: ${name}`, exact: true })
      .click();
    await expect(phone.getByRole('dialog').getByText(name)).toBeVisible();
    await expect.poll(basket).toEqual([[name, 2]]);
    expect(
      await phone.evaluate(() => localStorage.getItem('beauty.market.guest.basket') ?? '[]'),
    ).toBe('[]');
    await phone.context().close();

    // Another phone of the same client has them as well.
    const other = await newPhone(browser, app.url, token, 'market');
    await other.getByRole('button', { name: 'Koszyk, 2', exact: true }).click();
    await expect(other.getByRole('dialog').getByText(name)).toBeVisible();
    await other.context().close();
  } finally {
    app.server.close();
  }
});
