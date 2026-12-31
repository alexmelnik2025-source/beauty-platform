import { randomUUID } from 'node:crypto';
import { expect, test, type APIResponse, type APIRequestContext } from '@playwright/test';
import type { components } from '@beauty/api-client';
import { pl } from '../../mobile-business/src/locales/pl';
import { formWords } from '../../mobile-business/src/screens/productFormWords';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  viewport: { width: 320, height: 844 },
  isMobile: true,
});

async function json<T extends keyof components['schemas']>(
  response: APIResponse,
): Promise<components['schemas'][T]> {
  await expect(response).toBeOK();
  return response.json();
}

async function createSalon(api: APIRequestContext) {
  const email = 'j020-' + randomUUID() + '@example.com';
  const password = randomUUID();
  await expect(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password, name: 'Anna' },
    }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]!);
  await expect(await api.post('/v1/auth/verify-email', { data: { token } })).toBeOK();
  const login = await json<'Tokens'>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password, clientType: 'mobile' },
    }),
  );
  const headers = { Authorization: 'Bearer ' + login.accessToken };
  const org = await json<'Organization'>(
    await api.post('/v1/organizations', { headers, data: { name: 'Studio J020' } }),
  );
  const locations = '/v1/organizations/' + org.id + '/locations';
  const salon = await json<'Location'>(
    await api.post(locations, {
      headers,
      data: {
        name: 'Studio J020',
        addressLine: 'Testowa 1',
        city: 'Warszawa',
        postalCode: '00-001',
      },
    }),
  );
  return { email, headers, products: locations + '/' + salon.id + '/products' };
}

test('salon owner creates a product with a photo and changes its visibility at 200%', async ({
  page,
  request,
}) => {
  const { email, headers, products } = await createSalon(request);
  const app = await serveApp('mobile-business');
  try {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const field = (name: string) => page.getByLabel(name, { exact: true });
    const shop = page.getByRole('tab', { name: pl.shop.open, exact: true });
    const list = page.getByTestId('products');
    const w = formWords.pl;
    await page.goto(app.url);
    await field('E-mail lub telefon').fill(email);
    await button('Wyślij kod').click();
    const mail = await waitForEmail(email, /Kod logowania do aplikacji salonu/);
    await field('Kod').fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
    await button('Zaloguj się').click();
    const size = () =>
      shop
        .getByText(pl.shop.open, { exact: true })
        .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    async function openShop() {
      const normal = await size();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      expect(await size()).toBeCloseTo(normal * 2, 1);
      await shop.click();
    }
    await openShop();
    await expect(list.getByText(pl.products.empty)).toBeVisible();

    const removed = await json<'Product'>(
      await request.post(products, { headers, data: { name: 'Wycofany', priceGrosze: 2500 } }),
    );
    await expect(await request.delete(products + '/' + removed.id, { headers })).toBeOK();
    const free = 'Próbka ' + 'A'.repeat(73);
    const expensive = 'Zestaw premium';
    for (const data of [
      { name: free, priceGrosze: 0 },
      { name: expensive, priceGrosze: 10_000_000, stockQuantity: 10 },
    ]) {
      await expect(await request.post(products, { headers, data })).toBeOK();
    }
    // The app caches the empty inventory across tab changes. Read the API fixtures on a fresh launch.
    await page.reload();
    await openShop();
    await expect(button(free)).toContainText(/0,00\s*zł/);
    await expect(button(expensive)).toContainText(/100\s*000,00\s*zł/);
    await expect(button('Wycofany')).toHaveCount(0);
    await button(pl.products.add).click();
    const name = 'Pomada ' + randomUUID();
    await field(w.name).fill(name);
    const chooser = page.waitForEvent('filechooser');
    await button(w.photos + ' +').click();
    const picker = await chooser;
    await picker.setFiles({
      name: 'pomada.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
    });
    await expect(button(pl.products.remove + ' 1')).toBeVisible();
    await button(w.next).click();
    await field(w.price).fill('39,99');
    await field(w.stock).fill('4');
    await button(w.save).click();
    const row = button(name);
    await expect(row).toContainText(/39,99\s*zł/);
    const photo = row.locator('img[src*="/v1/public/photos/"]');
    await expect
      .poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    await row.click();
    const visible = page.getByRole('switch', { name: simpleShopWords.pl.salon, exact: true });
    await expect(visible).toBeChecked();
    for (const inSalonShop of [false, true]) {
      await visible.click();
      await expect(visible).toBeChecked({ checked: inSalonShop });
      await expect(row.getByText(pl.products.hidden)).toHaveCount(inSalonShop ? 0 : 1);
      const inventory = await json<'ProductList'>(await request.get(products, { headers }));
      expect(inventory.products).toContainEqual(
        expect.objectContaining({ name, priceGrosze: 3999, stockQuantity: 4, inSalonShop }),
      );
    }
    const cover = await photo.getAttribute('src');
    await page.reload();
    await openShop();
    await expect(photo).toHaveAttribute('src', cover!);
    await row.click();
    await expect(visible).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  } finally {
    app.server.close();
  }
});
