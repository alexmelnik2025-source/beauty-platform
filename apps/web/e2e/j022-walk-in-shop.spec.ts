import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { serveApp } from './mobile-app';

test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  extraHTTPHeaders: freshAddress(),
  viewport: { width: 320, height: 800 },
  isMobile: true,
});

async function setup(request: APIRequestContext, page: Page, role: 'owner' | 'staff') {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const locations = await request.get(salon.base + '/locations', { headers });
  await expect(locations).toBeOK();
  const [{ id }] = await locations.json();
  const base = salon.base + '/locations/' + id;
  const { refreshToken } = await salon.login(role);
  await seedBusinessLocale(page);
  await page.addInitScript(
    (token) => localStorage.setItem('beauty.business.refreshToken', token),
    refreshToken,
  );
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
  async function product(name: string, priceGrosze: number, stockQuantity: number | null) {
    const response = await request.post(base + '/products', {
      headers,
      data: { name, priceGrosze, stockQuantity },
    });
    await expect(response).toBeOK();
    return (await response.json()).id as string;
  }
  async function open(url: string) {
    await page.goto(url);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await page
      .getByRole('tab', { name: role === 'staff' ? 'Więcej' : 'Sklep', exact: true })
      .click();
    if (role === 'staff') await button('Sklep').click();
  }
  async function pay(method: 'Karta' | 'Gotówka', amount: string) {
    await button(method).click();
    const saved = page.waitForResponse(
      (r) => r.url().endsWith(base + '/counter-sales') && r.request().method() === 'POST',
    );
    await button('Sprzedano · ' + amount).click();
    const response = await saved;
    expect(response.status()).toBe(201);
    await expect(
      page.getByRole('heading', { name: 'Sprzedano za ' + amount, exact: true }),
    ).toBeVisible();
    return response.json();
  }
  return { button, product, open, pay, base, headers };
}

test('J022: specialist sells the last piece and an untracked free sample to a walk-in', async ({
  request,
  page,
}) => {
  const { button, product, open, pay } = await setup(request, page, 'staff');
  const app = await serveApp('mobile-business');
  try {
    await open(app.url);
    await expect(page.getByText('Nie ma produktów do sprzedania.')).toBeVisible();
    const wax = await product('Wosk J022', 1997, 1);
    const sample = await product('Próbka J022', 0, null);
    await button('Sprzedaż').click();
    await button('Dodaj: Wosk J022').click();
    await expect(button('Dodaj: Wosk J022')).toBeDisabled();
    await button('Dodaj: Próbka J022').click();
    await button('Dalej · 2 szt. · 19,97 zł').click();
    await button(/^Z ulicy/).click();
    await expect(page.getByText('Sprzedaż salonu', { exact: true })).toBeVisible();
    expect(await pay('Gotówka', '19,97 zł')).toMatchObject({
      appointmentId: null,
      sellerName: null,
      paymentMethod: 'cash',
      totalGrosze: 1997,
      lines: expect.arrayContaining([
        expect.objectContaining({ productId: wax, quantity: 1, remaining: 0 }),
        expect.objectContaining({
          productId: sample,
          quantity: 1,
          remaining: null,
          totalGrosze: 0,
        }),
      ]),
    });
    await button('Gotowe').click();
    const rows = page.getByTestId('counter-product');
    await expect(rows.filter({ hasText: 'Wosk J022' })).toContainText('19,97 zł · brak');
    await expect(rows.filter({ hasText: 'Próbka J022' })).toContainText('0 zł');
    await button('Sprzedaż').click();
    await expect(button('Dodaj: Wosk J022')).toBeDisabled();
    await expect(button('Dodaj: Próbka J022')).toBeEnabled();
  } finally {
    app.server.close();
  }
});

test('J022: owner records a million PLN card sale without a visit or specialist', async ({
  request,
  page,
}) => {
  const { button, product, open, pay, base, headers } = await setup(request, page, 'owner');
  const name = 'Zestaw J022 '.padEnd(80, 'X');
  const id = await product(name, 10_000_000, 11);
  const app = await serveApp('mobile-business');
  try {
    await open(app.url);
    await button('Sprzedaż').click();
    const add = button('Dodaj: ' + name);
    for (let i = 0; i < 10; i++) await add.click();
    await button('Dalej · 10 szt. · 1 000 000 zł').click();
    await expect(button('Kupujący: Z ulicy')).toBeVisible();
    expect(await pay('Karta', '1 000 000 zł')).toMatchObject({
      appointmentId: null,
      sellerName: null,
      paymentMethod: 'card',
      totalGrosze: 100_000_000,
      lines: [{ productId: id, quantity: 10, remaining: 1 }],
    });
    await expect(page.getByText('zostało 1', { exact: true })).toBeVisible();
    const stock = await request.get(base + '/products', { headers });
    await expect(stock).toBeOK();
    expect(await stock.json()).toMatchObject({ products: [{ id, stockQuantity: 1 }] });
  } finally {
    app.server.close();
  }
});

test('J022: removing a product during checkout leaves the free item ready to sell', async ({
  request,
  page,
}) => {
  const { button, product, open, pay, base, headers } = await setup(request, page, 'owner');
  const removed = await product('Pasta J022', 2500, 3);
  const gift = await product('Prezent J022', 0, 2);
  const app = await serveApp('mobile-business');
  try {
    await open(app.url);
    await button('Sprzedaż').click();
    await button('Dodaj: Pasta J022').click();
    await button('Dodaj: Prezent J022').click();
    await button('Dalej · 2 szt. · 25 zł').click();
    await button('Karta').click();
    await expect(await request.delete(base + '/products/' + removed, { headers })).toBeOK();
    await button('Sprzedano · 25 zł').click();
    await expect(
      page.getByText('Cena lub stan się zmieniły. Sprawdź wybór i idź dalej.'),
    ).toBeVisible();
    await expect(button('Dalej · 1 szt. · 0 zł')).toBeEnabled();
    await expect(button('Dodaj: Pasta J022')).toHaveCount(0);
    await button('Dalej · 1 szt. · 0 zł').click();
    expect(await pay('Gotówka', '0 zł')).toMatchObject({
      appointmentId: null,
      totalGrosze: 0,
      paymentMethod: 'cash',
      lines: [{ productId: gift, quantity: 1, remaining: 1 }],
    });
  } finally {
    app.server.close();
  }
});
