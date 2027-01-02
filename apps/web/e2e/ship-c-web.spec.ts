import { expect, test, type APIRequestContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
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
  return {
    password,
    base: `${locations}/${location.id}`,
    slug: location.slug,
    headers,
  };
}

for (const width of [390, 1280]) {
  test('Salon courier order at ' + width + 'px', async ({ page, request }) => {
    const suffix = randomUUID();
    const email = 'kr-' + suffix + '@example.com';
    const { base, headers, slug, password } = await createSalon(
      request,
      'Studio KR ' + suffix,
      'owner-' + email,
    );
    const signed = width === 1280;
    const price = signed ? 6000 : 4500;
    const product = await request.post(base + '/products', {
      headers,
      data: { name: 'Serum KR', priceGrosze: price, inSalonShop: true, stockQuantity: 1 },
    });
    await expect(product).toBeOK();
    const { id } = await product.json();
    await page.setViewportSize({ width, height: 844 });
    await page.setExtraHTTPHeaders(freshAddress());
    if (signed) {
      await expect(
        await page.request.post('/v1/client/auth/code', {
          headers: freshAddress(),
          data: { email, locale: 'pl' },
        }),
      ).toBeOK();
      const mail = await waitForEmail(email, /Kod logowania do Twoich wizyt/);
      await expect(
        await page.request.post('/v1/client/auth/verify', {
          headers: freshAddress(),
          data: { email, code: /\b\d{6}\b/.exec(mail.text)![0], clientType: 'web' },
        }),
      ).toBeOK();
    }
    await page.goto('/pl/b/' + slug);
    const products = page.getByTestId('salon-products');
    await products.getByRole('button', { name: /Produkty salonu/ }).click();
    await products.getByRole('button', { name: /Serum KR/ }).click();
    const card = products.getByRole('article', { name: 'Serum KR' });
    await expect(card.getByRole('button', { name: 'Odbiorę przy wizycie' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Wybierz w aplikacji' })).toHaveCount(0);
    await card.getByRole('button', { name: 'Kup z dostawą' }).click();
    await products.getByLabel('Imię i nazwisko').fill('Anna Nowak');
    await products.getByLabel('Telefon').fill('600100200');
    if (signed) await expect(products.getByLabel('E-mail', { exact: true })).toHaveValue(email);
    else await products.getByLabel('E-mail', { exact: true }).fill(email);
    await products.getByLabel('Ulica i numer domu lub mieszkania').fill('Polna 2');
    await products.getByLabel('Miejscowość').fill('Warszawa');
    const postal = products.getByLabel('Kod pocztowy (NN-NNN)');
    await postal.fill('00001');
    await products
      .getByRole('button', { name: signed ? 'Zamawiam i płacę przy odbiorze' : 'Wyślij kod' })
      .click();
    await expect(postal).toHaveAttribute('aria-invalid', 'true');
    await postal.fill('00-001');
    if (!signed) {
      await products.getByRole('button', { name: 'Wyślij kod' }).click();
      const mail = await waitForEmail(email, /Kod potwierdzenia zamówienia/);
      await products.getByLabel('Kod z e-maila').fill(/\b\d{6}\b/.exec(mail.text)![0]);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await products
      .getByRole('button', { name: 'Zamawiam i płacę przy odbiorze' })
      .evaluate((el: HTMLButtonElement) => {
        el.click();
        el.click();
      });
    await expect(products.getByRole('heading', { name: 'Zamówienie przyjęte' })).toBeVisible();
    const orders = await request.get(base + '/shop/orders', { headers });
    await expect(orders).toBeOK();
    const list = (await orders.json()).orders;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ email, shippingGrosze: signed ? 0 : 1500, totalGrosze: 6000 });
    await page.goto('/pl/login');
    await page.getByLabel('E-mail').fill('owner-' + email);
    await page.getByLabel('Hasło').fill(password);
    await page.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(page).toHaveURL(/\/pl\/app/);
    await page.goto('/pl/app/shop/orders');
    const orderRow = page.getByTestId('shipping-order').filter({ hasText: 'Serum KR' });
    await expect(orderRow.getByText('Nowe', { exact: true })).toBeVisible();
    const change = async (data: object) => {
      await expect(
        await request.post(base + '/shop/orders/' + list[0].id + '/status', { headers, data }),
      ).toBeOK();
    };
    const available = async () => {
      const response = await request.get('/v1/public/locations/' + slug + '/products', {
        headers: freshAddress(),
      });
      await expect(response).toBeOK();
      return (await response.json()).products.find((p: { id: string }) => p.id === id).available;
    };
    expect(await available()).toBe(false);
    const mail = await waitForEmail(email, /Nowe zamówienie/);
    const status = new URL(
      /https?:\/\/[^\s]+\/v1\/public\/shop\/orders\/[^\s]+/.exec(mail.text)![0],
    );
    await page.goto(status.pathname);
    await expect(page.getByRole('heading', { name: 'Nowe', exact: true })).toBeVisible();
    await change({ status: 'accepted' });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Przyjęte', exact: true })).toBeVisible();
    if (signed) {
      await change({ status: 'cancelled' });
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Anulowane' })).toBeVisible();
      expect(await available()).toBe(true);
    } else {
      await change({ status: 'shipped', carrier: 'dpd', trackingNumber: 'KR12345' });
      const shipment = await waitForEmail(email, /Zamówienie wysłane/);
      expect(shipment.text).toContain('KR12345');
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Wysłane' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Śledź przesyłkę' })).toHaveAttribute(
        'href',
        'https://tracktrace.dpd.com.pl/parcelDetails?p1=KR12345',
      );
      await change({ status: 'delivered' });
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Dostarczone' })).toBeVisible();
      expect(await available()).toBe(false);
    }
    const ledger = execFileSync(
      'psql',
      [
        (process.env.DATABASE_URL ?? '').replace(/\?.*$/, ''),
        '-At',
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        `select p.stock_quantity, count(s.id), coalesce(sum(s.quantity*s.unit_price_grosze),0) from product p left join product_sale s on s.product_id=p.id where p.id='${id}' group by p.id`,
      ],
      { encoding: 'utf8' },
    ).trim();
    expect(ledger).toBe(signed ? '1|0|0' : '0|1|4500');
  });
}

test('After-visit purchase keeps pickup and opens the prefilled courier form', async ({ page }) => {
  await page.setExtraHTTPHeaders(freshAddress());
  const endpoint = '**/v1/public/appointments/kr-visit';
  const salon = {
    slug: 'kr-visit-salon',
    name: 'Salon KR',
    city: 'Warszawa',
    addressLine: 'Polna 2',
    postalCode: '00-001',
  };
  const product = {
    id: randomUUID(),
    name: 'Serum',
    priceGrosze: 4500,
    checkoutSeller: {
      legalName: 'Pracownia Próbna sp. z o.o.',
      registrationCountry: 'PL',
      registrationNumber: 'TEST-451',
      legalAddress: 'Przykładowa 54, 00-001 Warszawa',
    },
    available: true,
  };
  await page.route(endpoint, (route) =>
    route.fulfill({
      json: {
        id: randomUUID(),
        salon,
        status: 'completed',
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        date: '2026-12-01',
        time: '10:00',
        changeableUntil: '2026-11-30T10:00:00Z',
        service: { name: 'Wizyta', priceGrosze: 5000 },
        staff: { displayName: 'Ola' },
      },
    }),
  );
  await page.route(endpoint + '/products/used', (route) =>
    route.fulfill({
      json: {
        currency: 'PLN',
        products: [product],
        nextVisit: null,
        rebook: { serviceId: 'service', staffId: 'staff' },
      },
    }),
  );
  await page.route('**/v1/public/locations/kr-visit-salon/products', (route) =>
    route.fulfill({
      json: {
        currency: 'PLN',
        shippingPriceGrosze: 1200,
        fulfillment: ['pickup_at_salon', 'shipping'],
        products: [product],
      },
    }),
  );
  const email = 'kr-visit@example.com';
  await page.route('**/v1/client/me/contact', (route) =>
    route.fulfill({ json: { email, name: 'Anna', phone: '+48600100200' } }),
  );
  await page.route('**/v1/client/shop/orders', (route) =>
    route.fulfill({
      json: { orders: [{ street: 'Polna 2', city: 'Warszawa', postalCode: '00-001' }] },
    }),
  );
  await page.route('**/v1/client/locations/kr-visit-salon/shop/orders', (route) =>
    route.fulfill({
      status: 400,
      json: { error: { code: 'VALIDATION_ERROR', details: [{ path: 'city' }] } },
    }),
  );
  await page.goto('/pl/m/kr-visit');
  const used = page.getByTestId('used-products');
  await used.getByRole('button', { name: /Kup/ }).click();
  await expect(used.getByRole('radio', { name: 'Odbiór w salonie' })).toBeChecked();
  await expect(used.getByRole('button', { name: 'Zamawiam i płacę przy odbiorze' })).toBeVisible();
  await expect(used.getByText(/Pracownia Próbna/)).toBeVisible();
  await expect(used.getByText(/TEST-451/)).toBeVisible();
  await used.getByText('Zwrot w 14 dni', { exact: true }).click();
  await expect(used.getByText(/po zdjęciu plomby/)).toBeVisible();
  await used.getByRole('radio', { name: /Dostawa kurierem/ }).check();
  await expect(used.getByText(/Przykładowa 54/)).toBeVisible();
  await used.getByText('Regulamin Market', { exact: true }).click();
  await expect(used.getByText(/VIBNI pośredniczy/)).toBeVisible();
  await expect(used.getByLabel('Imię i nazwisko')).toHaveValue('Anna');
  await expect(used.getByLabel('Telefon')).toHaveValue('+48600100200');
  await expect(used.getByLabel('Ulica i numer domu lub mieszkania')).toHaveValue('Polna 2');
  await expect(used.getByLabel('Kod pocztowy (NN-NNN)')).toHaveValue('00-001');
  const city = used.getByLabel('Miejscowość');
  await expect(city).toHaveValue('Warszawa');
  await used.getByRole('button', { name: 'Zamawiam i płacę przy odbiorze' }).click();
  await expect(city).toHaveAttribute('aria-invalid', 'true');
  await expect(used.getByRole('alert')).toHaveText('Sprawdź to pole.');
});

test('Configured store is offered in the product card and on the visit', async ({
  page,
  request,
}) => {
  const suffix = randomUUID();
  const { slug, headers, base } = await createSalon(
    request,
    'Studio LC ' + suffix,
    suffix + '@example.com',
  );
  await expect(
    await request.post(base + '/products', {
      headers,
      data: { name: 'Serum LC', priceGrosze: 2500, inSalonShop: true },
    }),
  ).toBeOK();

  // A second instance of the same production build reads only this test's store configuration.
  const store = 'https://store.example.test/client';
  const server = spawn(
    process.execPath,
    [require.resolve('next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', '0'],
    {
      env: { ...process.env, APP_STORE_URL: store, PLAY_STORE_URL: '' },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  let output = '';
  server.stdout.on('data', (chunk) => {
    output += chunk.toString();
  });
  try {
    await expect.poll(() => output).toMatch(/http:\/\/127\.0\.0\.1:\d+/);
    const origin = output.match(/http:\/\/127\.0\.0\.1:\d+/)![0];
    const verifyChoice = async () => {
      await page.getByRole('button', { name: 'Wybierz w aplikacji' }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('link', { name: 'App Store' })).toHaveAttribute('href', store);
      await expect(dialog.getByRole('link', { name: 'Google Play' })).toHaveCount(0);
      await expect(dialog.getByRole('link', { name: 'Otwórz aplikację' })).toHaveAttribute(
        'href',
        'beauty-client://b/' + slug,
      );
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    };
    await page.goto(origin + '/pl/b/' + slug);
    await page.getByRole('button', { name: /Produkty salonu/ }).click();
    await page.getByRole('button', { name: /Serum LC/ }).click();
    await verifyChoice();
    const visit = '**/v1/public/appointments/lc-test';
    await page.route(visit, (route) =>
      route.fulfill({
        json: {
          id: suffix,
          salon: {
            slug,
            name: 'Studio LC',
            city: 'Warszawa',
            addressLine: 'Polna 2',
            postalCode: '00-001',
          },
          status: 'confirmed',
          currency: 'PLN',
          timezone: 'Europe/Warsaw',
          date: '2026-12-01',
          time: '10:00',
          changeableUntil: '2026-11-30T10:00:00Z',
          staff: { displayName: 'Ola' },
          service: { name: 'Wizyta', priceGrosze: 5000 },
        },
      }),
    );
    // All visit panels share this fictional token. Keep their reads inside the fixture.
    await page.route(visit + '/photos', (route) =>
      route.fulfill({ json: { items: [], deleteAfter: null } }),
    );
    await page.route(visit + '/review', (route) =>
      route.fulfill({ json: { canReview: false, reviewUntil: null, review: null } }),
    );
    let productReads = 0;
    await page.route(visit + '/products', (route) => {
      productReads++;
      return route.fulfill({
        json: {
          currency: 'PLN',
          canChange: true,
          reservations: [],
          available: [{ id: suffix, name: 'Serum LC', priceGrosze: 2500, available: true }],
        },
      });
    });
    await page.goto(origin + '/pl/m/lc-test');
    await page.getByRole('button', { name: '+ Dodaj produkt do tej wizyty' }).click();
    await verifyChoice();
    expect(productReads).toBe(1);
  } finally {
    server.kill();
  }
});
