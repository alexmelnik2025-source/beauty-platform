import { expect, test } from '@playwright/test';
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

test('H037: the owner sees card and cash sales and the manager cancels cash before closing', async ({
  request,
  page,
}) => {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  async function read(path: string) {
    const response = await request.get(path, { headers });
    await expect(response).toBeOK();
    return response.json();
  }
  const [location] = await read(salon.base + '/locations');
  const base = salon.base + '/locations/' + location.id;
  const product = await request.post(base + '/products', {
    headers,
    data: { name: 'Pasta H037', stockQuantity: 5, priceGrosze: 1250 },
  });
  await expect(product).toBeOK();
  const { id } = await product.json();

  async function checkOwner(cash: number, quantity: number) {
    const date = salon.today;
    const [stock, till, report] = await Promise.all([
      read(base + '/products'),
      read(base + '/reports/till-close?date=' + date),
      read(base + '/reports?from=' + date + '&to=' + date),
    ]);
    expect(stock.products).toContainEqual(
      expect.objectContaining({ id, stockQuantity: 5 - quantity }),
    );
    expect(till).toMatchObject({
      close: null,
      expectedCashGrosze: cash,
      otherPayments: [{ method: 'card', visits: 0, counterSalesGrosze: 1250, totalGrosze: 1250 }],
    });
    expect(till.counterSalesCashGrosze ?? 0).toBe(cash);
    expect(report.products).toMatchObject({ quantity, totalGrosze: 1250 + cash });
    const payments = [{ method: 'card', amountGrosze: 1250 }];
    if (cash) payments.push({ method: 'cash', amountGrosze: cash });
    expect(report.counterSales).toEqual({
      sales: payments.length,
      totalGrosze: 1250 + cash,
      payments: expect.arrayContaining(payments),
    });
    expect(report.counterSales.payments).toHaveLength(payments.length);
  }

  const manager = await salon.login('manager');
  await seedBusinessLocale(page);
  await page.addInitScript(
    (token) => localStorage.setItem('beauty.business.refreshToken', token),
    manager.refreshToken,
  );
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
  async function sell(quantity: number, method: string) {
    for (let i = 0; i < quantity; i++) await button('Dodaj: Pasta H037').click();
    await button(/^Dalej ·/).click();
    await button(method).click();
    await button(/^Sprzedano ·/).click();
    await expect(page.getByRole('heading', { name: /^Sprzedano za/ })).toBeVisible();
  }

  const app = await serveApp('mobile-business');
  try {
    await page.goto(app.url);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await page.getByRole('tab', { name: 'Sklep', exact: true }).click();
    await button('Sprzedaj').click();
    await sell(1, 'Karta');
    await checkOwner(0, 1);
    await button('Sprzedaj jeszcze').click();
    await sell(2, 'Gotówka');
    await checkOwner(2500, 3);
    await button('Anuluj sprzedaż').click();
    await page
      .getByTestId('visit-correction')
      .getByRole('button', { name: 'Anuluj sprzedaż' })
      .click();
    await expect(page.getByRole('heading', { name: 'Sprzedaż anulowana' })).toBeVisible();
    await checkOwner(0, 1);
  } finally {
    app.server.close();
  }
});
