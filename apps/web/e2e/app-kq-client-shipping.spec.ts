import { seedApprovedCosmetic } from './approved-cosmetic';
import { seedVerifiedSeller } from './verified-seller';
import { openClientTab } from './client-tabs';
import { openSalonProductFromMarket, recentMarketSalons } from './market-fixture';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { expectFits } from './app-audit-client-fixture';
import { pl } from '../../mobile-client/src/locales/pl';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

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
    version: location.version,
    headers,
  };
}

for (const width of [320, 1280]) {
  test(`courier checkout at ${width}px`, async ({ page, request }) => {
    const suffix = randomUUID().slice(0, 8);
    const email = `kq-${suffix}@example.com`;
    const product = 'KQ Serum ' + suffix;
    const { base, headers, slug } = await createSalon(
      request,
      'Studio KQ ' + suffix,
      'owner-' + email,
    );
    const catalog = await request.post(base + '/shop/catalog', {
      headers,
      data: { name: product, category: 'hair_care' },
    });
    await expect(catalog).toBeOK();
    const offer = await request.post(base + '/products', {
      headers,
      data: {
        name: product,
        catalogProductId: (await catalog.json()).id,
        inSalonShop: true,
        inMarketplace: true,
        priceGrosze: 4500,
        stockQuantity: 5,
      },
    });
    await expect(offer).toBeOK();
    seedApprovedCosmetic((await offer.json()).id);
    await page.setViewportSize({ width, height: 844 });
    await page.setExtraHTTPHeaders(freshAddress());
    const signedIn = width === 1280;
    if (signedIn) {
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
      await page.addInitScript(
        (token) => localStorage.setItem('beauty.client.session', token),
        (await login.json()).token,
      );
    }
    await recentMarketSalons(page, { slug, name: 'Studio KQ ' + suffix });
    await page.goto(app.url);
    await page.getByRole('tab', { name: 'Market', exact: true }).click();
    await page.getByLabel('Szukaj produktu lub marki').fill(product);
    await page.getByRole('button', { name: new RegExp('^' + product) }).click();
    await openSalonProductFromMarket(
      page,
      'Studio KQ ' + suffix,
      pl.shop.title,
      new RegExp('^' + product),
    );
    const pickup = page.getByRole('button', { name: 'Odbiór w punkcie', exact: true });
    await expect(pickup).toHaveAttribute('aria-pressed', 'true');
    await page.evaluate(() => {
      for (const sheet of document.styleSheets)
        for (const rule of sheet.cssRules) {
          if (!(rule instanceof CSSStyleRule)) continue;
          for (const key of ['font-size', 'line-height']) {
            const size = rule.style.getPropertyValue(key);
            if (size.endsWith('px')) rule.style.setProperty(key, parseFloat(size) * 1.3 + 'px');
          }
        }
    });
    await page.getByRole('button', { name: /Dostawa kurierem/ }).click();
    await page.getByLabel('Imię i nazwisko', { exact: true }).fill('Anna Nowak');
    await page.getByLabel('Telefon', { exact: true }).fill('600100200');
    const recipient = page.getByRole('textbox', { name: 'E-mail', exact: true });
    if (signedIn) await expect(recipient).toHaveValue(email);
    else await recipient.fill(email);
    await page.getByLabel('Ulica i numer domu lub mieszkania').fill('Polna 2');
    await page.getByLabel('Kod pocztowy (NN-NNN)').fill('00-001');
    await page.getByLabel('Miejscowość').fill('Warszawa');
    if (!signedIn) {
      await page.getByRole('button', { name: 'Wyślij kod', exact: true }).click();
      const mail = await waitForEmail(email, /Kod potwierdzenia zamówienia/);
      await page.getByLabel('Kod z e-maila').fill(/\b\d{6}\b/.exec(mail.text)![0]);
    }
    const submit = page.getByRole('button', { name: 'Zamawiam i płacę przy odbiorze' });
    if (width === 320) await expectFits(submit);
    else expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(submit).toBeEnabled();
    if (!signedIn) {
      // The order reaches the salon, but the phone loses the response.
      await page.route(
        '**/v1/public/locations/*/shop/orders',
        async (route) => {
          await expect(await route.fetch()).toBeOK();
          await route.abort('failed');
        },
        { times: 1 },
      );
    }
    await submit.evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
    if (!signedIn) {
      await expect(page.getByRole('alert')).toHaveText(pl.error.network);
      await expect(page.getByLabel(pl.shipping.street)).toHaveValue('Polna 2');
      await submit.click();
    }
    await expect(page.getByRole('heading', { name: 'Zamówienie przyjęte' })).toBeVisible();
    const response = await request.get(base + '/shop/orders', { headers });
    await expect(response).toBeOK();
    const { orders } = await response.json();
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ email, totalGrosze: 6000, shippingGrosze: 1500 });
    if (signedIn) {
      for (const data of [
        { status: 'accepted' },
        { status: 'shipped', carrier: 'dpd', trackingNumber: 'KQ123' },
      ]) {
        await expect(
          await request.post(base + '/shop/orders/' + orders[0].id + '/status', { headers, data }),
        ).toBeOK();
      }
      await page.getByRole('button', { name: pl.salon.back, exact: true }).click();
      await page.getByRole('button', { name: '‹ Wróć', exact: true }).first().click();
      await openClientTab(page, 'visits');
      await page.getByRole('tab', { name: 'Zamówienia' }).click();
      await expect(page.getByText(/Wysłane ·/)).toBeVisible();
      await expect(page.getByText('DPD KQ123')).toBeVisible();
    } else {
      const confirmation = await waitForEmail(email, /Nowe zamówienie/);
      const status = new URL(
        /https?:\/\/[^\s]+\/v1\/public\/shop\/orders\/[^\s]+/.exec(confirmation.text)![0],
      );
      const result = await request.get(status.pathname);
      await expect(result).toBeOK();
      expect(await result.json()).toMatchObject({ status: 'new', totalGrosze: 6000 });
    }
  });
}
