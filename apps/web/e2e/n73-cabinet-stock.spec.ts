import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

/** N71 and N73 in the cabinet: a delivery with its own price, and a piece taken for work. */
const PASSWORD = 'e2e-password-123';
const shots = process.env.STOCK_SHOTS;
const shot = (page: Page, name: string) =>
  shots ? page.screenshot({ path: `${shots}/${name}.png` }) : undefined;

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function createShop(request: APIRequestContext, email: string) {
  await json(
    await request.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, name: 'Anna Owner' },
    }),
  );
  const token = /token=([^\s&]+)/.exec((await waitForEmail(email, /Potwierdź adres/)).text)![1]!;
  await json(
    await request.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token) } }),
  );
  const { accessToken } = await json<{ accessToken: string }>(
    await request.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  const headers = { Authorization: `Bearer ${accessToken}` };
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', { headers, data: { name: 'Studio' } }),
  );
  const location = await json<{ id: string }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers,
      data: {
        name: 'Studio Prosta',
        addressLine: 'ul. Prosta 1',
        city: 'Warszawa',
        postalCode: '00-001',
      },
    }),
  );
  return { headers, base: `/v1/organizations/${org.id}/locations/${location.id}` };
}

for (const width of [1280, 390])
  test(`a delivery keeps its price and a piece goes to work at ${width}px`, async ({
    browser,
    request,
  }) => {
    const email = `stock-${width}-${Date.now().toString(36)}@example.com`;
    const { headers, base } = await createShop(request, email);
    for (const [name, stockQuantity] of [
      ['Pasta matowa', 9],
      ['Olejek do brody', 12],
    ])
      await json(
        await request.post(`${base}/products`, {
          headers,
          data: { name, stockQuantity, priceGrosze: 3995, purchasePriceGrosze: 1800 },
        }),
      );
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      locale: 'pl-PL',
      extraHTTPHeaders: freshAddress(),
    });
    const page = await context.newPage();
    await page.goto('/pl/login');
    await page.getByLabel('E-mail').fill(email);
    await page.getByLabel('Hasło').fill(PASSWORD);
    await page.getByRole('button', { name: 'Zaloguj się' }).click();
    await page.waitForURL(/\/pl\/app\/calendar/);
    await page.goto('/pl/app/shop');
    const products = page.getByTestId('products');
    await products.getByRole('button', { name: 'Przyjmij dostawę', exact: true }).click();
    const delivery = products.getByTestId('delivery');
    await delivery.getByLabel('Przyszło — Pasta matowa').fill('24');
    const details = delivery.getByTestId('delivery-details');
    await expect(details.getByTestId('delivery-line')).toBeHidden();
    await details.locator('summary').click();
    await expect(details.getByTestId('delivery-line')).toHaveCount(1);
    await details.getByLabel('Cena za sztukę, bez VAT (PLN)').fill('4,50');
    await details.getByLabel('Waluta dostawy').selectOption('EUR');
    await details.getByLabel('Partia').fill('L2701');
    await details.getByLabel('Termin, np. 11.2029').fill('11.2029');
    await details.getByLabel('Dostawca').fill('Dostawca A');
    await details.getByLabel('Koszt przesyłki (EUR)').fill('12');
    const save = delivery.getByRole('button', { name: 'Przyjmij dostawę (24 szt.)' });
    await save.click();
    // The missing rate stops it and says so at its field.
    const rate = details.getByLabel('Kurs: 1 EUR = ile PLN');
    await expect(rate).toBeFocused();
    await expect(rate).toHaveAccessibleDescription(/Wpisz kurs/);
    await rate.fill('4,27');
    await details.scrollIntoViewIfNeeded();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true);
    await shot(page, `n73-cabinet-${width}`);
    await save.click();
    await expect(delivery).toHaveCount(0);

    const row = products.locator('li', { hasText: 'Pasta matowa' }).first();
    await row.locator('.shop-row').click();
    await row.getByRole('button', { name: /Historia.*Pasta matowa/ }).click();
    const prices = row.getByTestId('delivery-prices');
    // (24 × 4.50 + 12) ÷ 24 × 4.27
    await expect(prices).toContainText(/21,3[56]/);
    await expect(prices).toContainText('Dostawca A');
    await expect(row.getByTestId('stock-history')).toContainText('Dostawa');

    await row.getByRole('button', { name: /^Do pracy/ }).click();
    const form = row.getByTestId('internal-use');
    await form.getByRole('spinbutton').fill('2');
    await expect(form.getByTestId('internal-use-cost')).toContainText(/42,7/);
    await form.scrollIntoViewIfNeeded();
    await shot(page, `n71-cabinet-${width}`);
    await form.getByRole('button', { name: /Pasta matowa/ }).click();
    await expect(form).toHaveCount(0);
    const { products: list } = await json<{
      products: { name: string; stockQuantity: number }[];
    }>(await request.get(`${base}/products`, { headers }));
    expect(list.find((x) => x.name === 'Pasta matowa')?.stockQuantity).toBe(31);
    await context.close();
  });
