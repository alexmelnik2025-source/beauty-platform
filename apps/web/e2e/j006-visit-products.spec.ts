import { expect, test, type APIRequestContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { freshAddress } from './addresses';
import { expectAuditTextFits } from './audit-business';
import { stepCalendarDay } from './calendar-day-navigation';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';
import { saleSheet } from './sale-sheet';
import { visitCheckout } from './visit-checkout';

const shampoo = 'Szampon do codziennej pielęgnacji włosów i wrażliwej skóry głowy z olejem jojoba';

async function prepareVisit(api: APIRequestContext, email: string) {
  const address = freshAddress();
  const account = { email, password: randomUUID() };
  const registration = await api.post('/v1/auth/register', {
    headers: address,
    data: { ...account, name: 'Salon Owner' },
  });
  await expect(registration).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await expect(
    await api.post('/v1/auth/verify-email', {
      headers: address,
      data: { token: decodeURIComponent(token) },
    }),
  ).toBeOK();
  const login = await api.post('/v1/auth/login', {
    headers: address,
    data: { ...account, clientType: 'mobile' },
  });
  await expect(login).toBeOK();
  const headers = { ...address, Authorization: `Bearer ${(await login.json()).accessToken}` };
  async function create(path: string, data: Record<string, unknown>): Promise<string> {
    const response = await api.post(path, { headers, data });
    await expect(response).toBeOK();
    return (await response.json()).id;
  }
  const org = await create('/v1/organizations', { name: 'Studio' });
  const locations = `/v1/organizations/${org}/locations`;
  const street = { addressLine: 'ul. Testowa 1', city: 'Warszawa', postalCode: '00-001' };
  const location = await create(locations, { ...street, name: 'Studio J006' });
  const base = `${locations}/${location}`;
  const serviceId = await create(`${base}/services`, {
    name: 'Strzyżenie',
    durationMinutes: 30,
    priceGrosze: 9000,
  });
  const staffId = await create(`${base}/staff`, { displayName: 'Anna', serviceIds: [serviceId] });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
  const client = `client-${email}`;
  const id = await create(`${base}/appointments`, {
    staffId,
    serviceId,
    start: `${yesterday}T10:00:00Z`,
    customer: { name: 'Jan Nowak', phone: '+48600241024', email: client },
    alreadyHappened: true,
  });
  const visit = `${base}/appointments/${id}`;
  const product = (name: string, priceGrosze: number, stockQuantity: number) =>
    create(`${base}/products`, { name, priceGrosze, stockQuantity, inSalonShop: true });
  const wax = await product('Wosk', 4500, 2);
  const sample = await product('Próbka', 0, 1);
  const reserved = await product(shampoo, 10_000_000, 10);

  // The client orders a product used during yesterday's visit for later pickup.
  await expect(
    await api.put(`${visit}/used-products/${reserved}`, { headers, data: { used: true } }),
  ).toBeOK();
  const clientAddress = freshAddress();
  await expect(
    await api.post('/v1/client/auth/code', {
      headers: clientAddress,
      data: { email: client, locale: 'pl' },
    }),
  ).toBeOK();
  const codeMail = await waitForEmail(client, /Kod logowania/);
  const verified = await api.post('/v1/client/auth/verify', {
    headers: clientAddress,
    data: { email: client, code: /\b(\d{6})\b/.exec(codeMail.text)![1], clientType: 'mobile' },
  });
  await expect(verified).toBeOK();
  await expect(
    await api.post(`/v1/client/appointments/${id}/products/pickup`, {
      headers: { ...clientAddress, Authorization: `Bearer ${(await verified.json()).token}` },
      data: { productId: reserved, quantity: 10 },
    }),
  ).toBeOK();

  async function read(path: string) {
    const response = await api.get(path, { headers });
    await expect(response).toBeOK();
    return response.json();
  }
  return { base, visit, wax, sample, reserved, read };
}

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });

test('J006: hand over a reservation and add paid and free products to the same visit', async ({
  page,
  request,
}) => {
  const email = `j006-${randomUUID()}@example.com`;
  const { base, visit, wax, sample, reserved, read } = await prepareVisit(request, email);
  const app = await serveApp('mobile-business');
  try {
    await page.setExtraHTTPHeaders(freshAddress());
    await page.goto(app.url);
    await page.getByLabel('E-mail lub telefon').fill(email);
    await page.getByRole('button', { name: 'Wyślij kod' }).click();
    const mail = await waitForEmail(email, /Kod logowania do aplikacji salonu/);
    await page.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
    await page.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(page.getByRole('button', { name: 'Dziś' })).toBeVisible();
    await stepCalendarDay(page, -1);
    await page
      .getByRole('button', { name: /Jan Nowak/ })
      .first()
      .click();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    const waiting = page.getByTestId('visit-to-hand');
    await expect(waiting.getByText(`${shampoo} × 10`, { exact: true })).toBeVisible();
    await expect(waiting.getByText(/Razem: 1[\s\u200b]*000[\s\u200b]*000,00\s*zł/)).toBeVisible();
    const give = waiting.getByRole('button', { name: `Wydaj — ${shampoo}` });
    await expectAuditTextFits(give);
    await give.click();
    const confirm = page.getByTestId('order-sheet').getByRole('button', { name: 'Gotowe, wydano' });
    await expectAuditTextFits(confirm);
    await confirm.click();
    await expect(waiting.getByText('✓ Wydano')).toBeVisible();
    await expect(waiting.getByText(/Razem:/)).toHaveCount(0);

    await visitCheckout(page).openProducts();
    const sold = page.getByTestId('visit-products');
    await expect(sold.getByText(`${shampoo} × 10`, { exact: true })).toBeVisible();
    const picker = saleSheet(page);
    await picker.open.click();
    await expect(picker.product(shampoo)).toBeDisabled();
    await picker.search.fill('Wosk');
    await expectAuditTextFits(picker.product('Wosk'));
    await picker.product('Wosk').click();
    await expect(picker.product('Wosk')).toContainText('dodano: 1');
    await picker.search.fill('Próbka');
    await expect(picker.product('Wosk')).toHaveCount(0);
    await picker.product('Próbka').click();
    await expect(picker.product('Próbka')).toBeDisabled();
    await picker.close.click();
    for (const name of [`${shampoo} × 10`, 'Wosk', 'Próbka'])
      await expect(sold.getByText(name, { exact: true })).toBeVisible();

    await expect(sold.getByRole('heading')).toHaveText(/PRODUKTY: 1\s*000\s*045,00\s*zł/);
    const sales = await read(`${visit}/products`);
    expect(sales.totalGrosze).toBe(100_004_500);
    expect(sales.sales).toHaveLength(3);
    const stock = await read(`${base}/products`);
    for (const [productId, quantity, totalGrosze, stockQuantity] of [
      [reserved, 10, 100_000_000, 0],
      [wax, 1, 4500, 1],
      [sample, 1, 0, 0],
    ] as const) {
      expect(sales.sales).toContainEqual(
        expect.objectContaining({ productId, quantity, totalGrosze }),
      );
      expect(stock.products).toContainEqual(
        expect.objectContaining({ id: productId, stockQuantity }),
      );
    }
    expect(await read(`${visit}/reservations`)).toMatchObject({
      toHandGrosze: 0,
      reservations: [{ productId: reserved, status: 'handed' }],
    });
  } finally {
    app.server.close();
  }
});
