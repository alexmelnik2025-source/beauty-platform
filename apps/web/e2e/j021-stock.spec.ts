import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { importWords } from '../../mobile-business/src/screens/importWords';
import { freshAddress } from './addresses';
import { useAuditPreview } from './audit-business';
import { waitForEmail } from './mailpit';
import { openImport } from './product-import';
import { openShopSettings, openStock } from './shop-screens';

const url = useAuditPreview();
test.use({
  viewport: { width: 320, height: 844 },
  isMobile: true,
  extraHTTPHeaders: freshAddress(),
});

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function salon(api: APIRequestContext) {
  const email = `j021-${randomUUID()}@example.com`;
  const password = randomUUID();
  await json(await api.post('/v1/auth/register', { data: { email, password, name: 'Anna' } }));
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  await json(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  );
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      data: { email, password, clientType: 'mobile' },
    }),
  );
  const headers = { Authorization: `Bearer ${login.accessToken}` };
  const org = await json<{ id: string }>(
    await api.post('/v1/organizations', { headers, data: { name: 'Studio J021' } }),
  );
  const location = await json<{ id: string }>(
    await api.post(`/v1/organizations/${org.id}/locations`, {
      headers,
      data: { name: 'Salon J021', addressLine: 'Rynek 1', city: 'Warszawa', postalCode: '00-001' },
    }),
  );
  const path = `/v1/organizations/${org.id}/locations/${location.id}/products`;
  return {
    email,
    async add(data: {
      name: string;
      priceGrosze: number;
      supplier?: string;
      stockQuantity?: number;
    }) {
      return json<{ id: string }>(await api.post(path, { headers, data }));
    },
    async deactivate(id: string) {
      await json(await api.patch(path + '/' + id, { headers, data: { active: false } }));
    },
    async products() {
      return (await json<{ products: unknown[] }>(await api.get(path, { headers }))).products;
    },
  };
}

async function openShop(page: Page, email: string) {
  await page.goto(url());
  await page.getByLabel('E-mail lub telefon').fill(email);
  await page.getByRole('button', { name: 'Wyślij kod' }).click();
  const mail = await waitForEmail(email, /Kod logowania do aplikacji salonu/);
  await page.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
  const heading = page.getByRole('heading', { name: pl.shop.title, exact: true });
  const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await fontSize();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await fontSize()).toBeCloseTo(normal * 2, 1);
}

test('J021: receive one supplier’s goods and reconcile the shelf with the server', async ({
  page,
  request,
}) => {
  const shop = await salon(request);
  const supplier = 'Laboratorium '.padEnd(80, 'A');
  const oil = 'Olejek '.padEnd(80, 'B');
  await shop.add({ name: 'Wosk', priceGrosze: 2500, supplier, stockQuantity: 3 });
  await shop.add({ name: oil, priceGrosze: 0, supplier });
  await shop.add({ name: 'Krem', priceGrosze: 4200, supplier: 'Studio', stockQuantity: 7 });
  await shop.add({ name: 'Grzebień', priceGrosze: 900 });
  await openShop(page, shop.email);
  const p = pl.products;
  await openStock(page);
  await page.getByRole('button', { name: p.delivery, exact: true }).click();
  const delivery = page.getByTestId('delivery');
  const came = (name: string) => delivery.getByLabel(fill(p.deliveryCame, { name }));
  await expect(came('Krem')).toBeVisible();
  await expect(came('Grzebień')).toBeVisible();
  await delivery.getByRole('button', { name: supplier }).click();
  await expect(came('Krem')).toHaveCount(0);
  await expect(came('Grzebień')).toHaveCount(0);
  await came('Wosk').fill('2');
  await came(oil).fill('4');
  await delivery.getByRole('button', { name: fill(p.deliverySave, { n: '6' }) }).click();
  await expect(page.getByTestId('delivery-done')).toHaveText(
    fill(p.deliveryDone, { pieces: '6', products: '2' }),
  );
  async function checkStock(wax: number, oilStock: number, comb: number | null) {
    expect(await shop.products()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Wosk', stockQuantity: wax }),
        expect.objectContaining({ name: oil, stockQuantity: oilStock, priceGrosze: 0 }),
        expect.objectContaining({ name: 'Krem', stockQuantity: 7 }),
        expect.objectContaining({ name: 'Grzebień', stockQuantity: comb }),
      ]),
    );
  }
  await checkStock(5, 4, null);
  await page.getByRole('button', { name: p.stocktake, exact: true }).click();
  const count = page.getByTestId('stocktake');
  const shelf = (name: string) => count.getByLabel(fill(p.stocktakeCount, { name }));
  await expect(shelf('Wosk')).toHaveValue('5');
  await expect(shelf(oil)).toHaveValue('4');
  await shelf('Wosk').fill('0');
  await shelf(oil).fill('6');
  await shelf('Grzebień').fill('0');
  await count.getByRole('button', { name: p.stocktakeSave }).click();
  await expect(page.getByTestId('stocktake-done')).toHaveText(
    fill(p.stocktakeDone, { changed: '3', missing: '5', extra: '2' }),
  );
  await checkStock(0, 6, 0);
});

test('J021: import CSV into an empty shop including an out-of-stock item', async ({
  page,
  request,
}) => {
  const shop = await salon(request);
  expect(await shop.products()).toEqual([]);
  await openShop(page, shop.email);
  await openShopSettings(page);
  await openImport(page, 'pl');
  const w = importWords.pl;
  const dialog = page.getByRole('dialog');
  const picker = page.waitForEvent('filechooser');
  await dialog.getByRole('radio', { name: w.file }).click();
  await (
    await picker
  ).setFiles({
    name: 'produkty.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Symbol;Nazwa;Cena;Stan\nGR-1;Grzebień;12,50;10\nWA-1;Wosk;39,00;0\n'),
  });
  await dialog.getByRole('button', { name: w.next }).click();
  await expect(dialog.getByText('Grzebień', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Wosk', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: fill(w.submit, { n: '2' }) }).click();
  await expect(dialog.getByText(w.loaded + ' · 2')).toBeVisible();
  expect(await shop.products()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: 'Grzebień', priceGrosze: 1250, stockQuantity: 10 }),
      expect.objectContaining({ name: 'Wosk', priceGrosze: 3900, stockQuantity: 0 }),
    ]),
  );
});

test('J021: search five suppliers and receive the last piece up to the stock limit', async ({
  page,
  request,
}) => {
  const shop = await salon(request);
  const supplier = 'Laboratorium Warszawa';
  for (const name of ['Alfa', 'Beta', 'Gamma', 'Delta']) {
    await shop.add({ name: 'Krem ' + name, supplier: name, priceGrosze: 1500, stockQuantity: 1 });
  }
  const old = await shop.add({
    name: 'Stara maska',
    supplier,
    priceGrosze: 3000,
    stockQuantity: 8,
  });
  await shop.deactivate(old.id);
  const mask = await shop.add({ name: 'Maska', supplier, priceGrosze: 3000, stockQuantity: 99999 });
  await openShop(page, shop.email);
  const p = pl.products;
  await openStock(page);
  await page.getByRole('button', { name: p.delivery, exact: true }).click();
  const delivery = page.getByTestId('delivery');
  await delivery.getByTestId('delivery-suppliers').getByRole('button').click();
  await page.getByPlaceholder(pl.salon.choiceSearchPlaceholder).fill('warsz');
  await expect(page.getByRole('radio', { name: 'Alfa' })).toHaveCount(0);
  await page.getByRole('radio', { name: supplier }).click();
  await expect(delivery.getByRole('textbox')).toHaveCount(1);
  await delivery.getByLabel(fill(p.deliveryCame, { name: 'Maska' })).fill('1');
  await delivery.getByRole('button', { name: fill(p.deliverySave, { n: '1' }) }).click();
  await expect(page.getByTestId('delivery-done')).toHaveText(
    fill(p.deliveryDone, { pieces: '1', products: '1' }),
  );
  expect(await shop.products()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: mask.id, stockQuantity: 100000 }),
      expect.objectContaining({ id: old.id, active: false, stockQuantity: 8 }),
    ]),
  );
});
