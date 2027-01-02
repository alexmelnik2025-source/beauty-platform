import { createSalon, signInCabinet } from './web-salon';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

/**
 * Task Q4: "Integracje" in the cabinet. The owner connects Base (a stand-in on
 * BASE_API_URL — no real account or token), chooses the catalogue, ticks a product and imports it
 * (screenshots Q4-base-connect, Q4-base-pick, Q4-base-done), turns on orders to Base
 * (Q4-base-orders); then imports a CSV file
 * (Q4-feed). The page opens from «Mój sklep» → «Produkty».
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `integrations-owner-${run}@example.com`;
const TOKEN = '3001234-3005678-DEVONLYE2ETOKEN00000000';
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/screenshots/${name}.png` });

/** What the stand-in Base answers (see apps/api/test/shop-integrations.spec.ts for more). */
const FAKE_BASE: Record<string, object> = {
  getInventories: {
    inventories: [
      {
        inventory_id: 307,
        name: 'Sklep GESTALT',
        price_groups: [105],
        default_price_group: 105,
        warehouses: ['bl_201'],
        default_warehouse: 'bl_201',
      },
      // Task 707: a second catalogue with prices only in euro and its own warehouse.
      {
        inventory_id: 308,
        name: 'Hurtownia EU',
        price_groups: [106],
        default_price_group: 106,
        warehouses: ['bl_202'],
        default_warehouse: 'bl_202',
      },
    ],
  },
  getInventoryPriceGroups: {
    price_groups: [
      { price_group_id: 105, name: 'Detal', currency: 'PLN' },
      { price_group_id: 106, name: 'Hurt', currency: 'EUR' },
    ],
  },
  getInventoryWarehouses: {
    warehouses: [
      { warehouse_type: 'bl', warehouse_id: 201, name: 'Magazyn Bema' },
      { warehouse_type: 'bl', warehouse_id: 202, name: 'Magazyn Hurt' },
    ],
  },
  getInventoryProductsList: {
    products: {
      '9001': {
        id: 9001,
        ean: '0859104005028',
        sku: 'RZ-PINK',
        name: 'Reuzel Pink Pomade 113 g',
        prices: { '105': 69.99 },
        stock: { bl_201: 12 },
      },
      '9002': {
        id: 9002,
        ean: '5901234123457',
        sku: 'OIL-1',
        name: 'Olejek do brody Cedr',
        prices: { '105': 45.5 },
        stock: { bl_201: 3 },
      },
    },
  },
  getInventoryProductsData: {
    products: {
      '9001': {
        ean: '0859104005028',
        manufacturer_id: 12,
        text_fields: { name: 'Reuzel Pink Pomade 113 g', description: '<p>Mocne utrwalenie</p>' },
        prices: { '105': 69.99 },
        stock: { bl_201: 12 },
      },
    },
  },
  getInventoryManufacturers: { manufacturers: [{ manufacturer_id: 12, name: 'Reuzel' }] },
  getOrderStatusList: {
    statuses: [
      { id: 501, name: 'Nowe zamówienia' },
      { id: 502, name: 'Do odbioru w salonie' },
      { id: 503, name: 'Odebrane' },
      { id: 504, name: 'Anulowane' },
    ],
  },
};

let fakeBase: Server;

test.beforeAll(async () => {
  const port = Number(new URL(process.env.BASE_API_URL ?? 'http://127.0.0.1:4790/').port);
  fakeBase = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      const method = new URLSearchParams(body).get('method') ?? '';
      const ok = req.headers['x-bltoken'] === TOKEN;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify(
          ok && FAKE_BASE[method]
            ? { status: 'SUCCESS', ...FAKE_BASE[method] }
            : { status: 'ERROR', error_code: ok ? 'ERROR_UNKNOWN_METHOD' : 'ERROR_BAD_TOKEN' },
        ),
      );
    });
  });
  await new Promise<void>((resolve) => fakeBase.listen(port, '127.0.0.1', resolve));
});

test.afterAll(async () => {
  await new Promise((resolve) => fakeBase.close(resolve));
});

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (await res.json()) as T;
}

async function ownerWithSalon(api: APIRequestContext, email = OWNER) {
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, name: 'Aleksander Owner' },
    }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  expect(token, 'verification link').toBeTruthy();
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
    await api.post('/v1/organizations', { headers: auth, data: { name: 'GESTALT' } }),
  );
  await json(
    await api.post(`/v1/organizations/${org.id}/locations`, {
      headers: auth,
      data: {
        name: 'Gestalt Barbershop',
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
      },
    }),
  );
}

test('the owner imports products from Base and from a CSV file', async ({ browser, request }) => {
  await ownerWithSalon(request);
  const context = await browser.newContext({
    viewport: DESKTOP,
    locale: 'pl-PL',
    extraHTTPHeaders: freshAddress(),
  });
  const page = await context.newPage();
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(OWNER);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(/\/pl\/app\/calendar/);

  // From «Mój sklep» → «Produkty» (products left "Usługi" on 28.11.2026).
  await page.goto('/pl/app/shop');
  await page.getByTestId('products-more').locator('summary').click();
  await page.getByTestId('my-shop-integrations').click();
  await page.waitForURL(/\/pl\/app\/shop\/settings/);
  await expect(page.getByRole('heading', { name: 'Integracje' })).toBeVisible();

  // Step 1: a wrong token is refused in plain words; the right one connects.
  const baseCard = page.getByTestId('integration-base');
  const tokenField = baseCard.getByLabel('Token API z Base');
  const tokenError = baseCard.locator('.field-error');
  // Task 685: errors are said under the token field (not a silently switched-off button or a
  // line at the top of the page), with the focus in the field.
  await baseCard.getByRole('button', { name: 'Połącz' }).click();
  await expect(tokenError).toHaveText('Uzupełnij to pole.');
  await tokenField.fill('short-token');
  await baseCard.getByRole('button', { name: 'Połącz' }).click();
  await expect(tokenError).toHaveText(/co najmniej 20 znaków/);
  await expect(tokenField).toHaveAttribute('aria-invalid', 'true');
  await expect(tokenField).toBeFocused();
  await tokenField.fill('wrong-token-0000000000000000');
  await expect(tokenError).toHaveCount(0);
  await baseCard.getByRole('button', { name: 'Połącz' }).click();
  await expect(tokenError).toContainText('Base nie przyjął tego tokenu.');
  await expect(tokenField).toBeFocused();
  await shot(page, '685-base-token-error');
  await tokenField.fill(TOKEN);
  await shot(page, 'Q4-base-connect');
  await baseCard.getByRole('button', { name: 'Połącz' }).click();

  // Step 2: the catalogue, price group and warehouse are already suggested.
  await expect(baseCard.getByLabel('Katalog')).toHaveValue('307');
  await expect(baseCard.getByLabel('Magazyn')).toHaveValue('bl_201');
  // Task 707: another catalogue brings its own warehouse; no price group in złoty is said under
  // "Grupa cen" (not a switched-off "Zapisz" or a line at the top), and going back restores both.
  const priceGroup = baseCard.getByLabel('Grupa cen');
  // The error under "Grupa cen" also says "katalog" — so the list is found by how its name starts.
  const catalogue = baseCard.getByRole('combobox', { name: /^Katalog/ });
  await catalogue.selectOption('308');
  await expect(baseCard.getByLabel('Magazyn')).toHaveValue('bl_202');
  await expect(baseCard.locator('.field-error')).toHaveText(
    'Ten katalog nie ma grupy cen w walucie salonu — dodaj ją w Base albo wybierz inny katalog.',
  );
  await expect(priceGroup).toHaveAttribute('aria-invalid', 'true');
  await baseCard.getByRole('button', { name: 'Zapisz' }).click();
  await expect(priceGroup).toBeFocused();
  await expect(page.locator('[aria-labelledby="integrations-title"] .alert')).toHaveCount(0);
  await shot(page, '707-base-choice-empty');
  await catalogue.selectOption('307');
  await expect(priceGroup).toHaveValue('105');
  await expect(baseCard.getByLabel('Magazyn')).toHaveValue('bl_201');
  await expect(baseCard.locator('.field-error')).toHaveCount(0);
  await baseCard.getByRole('button', { name: 'Zapisz' }).click();
  await expect(baseCard.getByText('Połączono (token …0000)', { exact: false })).toBeVisible();

  // Step 3: tick the pomade, also online, and import it.
  await baseCard.getByRole('button', { name: 'Wybierz produkty' }).click();
  const picker = baseCard.getByTestId('integration-picker');
  await expect(picker.getByText('Olejek do brody Cedr')).toBeVisible();
  // Task 724: "Importuj zaznaczone (0)" is not silently off — it says so under the list and puts
  // the cursor on the first box; ticking a product takes the text away.
  await picker.getByRole('button', { name: 'Importuj zaznaczone (0)' }).click();
  await expect(picker.locator('.field-error')).toHaveText(
    'Nic nie zaznaczono — zaznacz produkty z ceną.',
  );
  await expect(picker.locator('ul input[type="checkbox"]:not([disabled])').first()).toBeFocused();
  await shot(page, '724-import-none-ticked');
  await picker.getByRole('checkbox', { name: /Reuzel Pink Pomade/ }).check();
  await expect(picker.locator('.field-error')).toHaveCount(0);
  await picker.getByRole('checkbox', { name: 'też online w Sklepie' }).check();
  await shot(page, 'Q4-base-pick');
  await picker.getByRole('button', { name: 'Importuj zaznaczone (1)' }).click();
  await expect(
    baseCard.getByText('Gotowe: nowych 1, zaktualizowanych 0, pominiętych 0.'),
  ).toBeVisible();
  await expect(baseCard.getByText('z Base: 1 prod.', { exact: false })).toBeVisible();
  await baseCard.getByText('Dziennik synchronizacji').click();
  await shot(page, 'Q4-base-done');
  // Task 837 (owner's rule: errors where the action is): a refused "Synchronizuj teraz" is said
  // under the row of buttons and tied to it, not as a box at the top of the page.
  const tooMany = { status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow down' } } };
  await page.route('**/shop/integrations/base/sync', (route) =>
    route.request().method() === 'POST' ? route.fulfill(tooMany) : route.fallback(),
  );
  const syncNow = baseCard.getByRole('button', { name: 'Synchronizuj teraz' });
  await syncNow.click();
  await expect(syncNow).toHaveAccessibleDescription(/Zbyt wiele prób\. Odczekaj chwilę\.$/);
  await expect(baseCard.getByRole('button', { name: 'Ustawienia' })).not.toHaveAttribute(
    'aria-describedby',
  );
  await expect(page.locator('[aria-labelledby="integrations-title"] .alert')).toHaveCount(0);
  await shot(page, '837-base-sync-error');
  await page.unroute('**/shop/integrations/base/sync');

  // Task Q4 (part 5): products put aside for a visit go to Base as orders, in chosen statuses.
  const orders = baseCard.getByTestId('integration-base-orders');
  await orders.getByText('Zamówienia do Base: Wyłączone.').click();
  await orders.getByLabel('Wysyłaj rezerwacje do Base jako zamówienia').check();
  await orders
    .getByLabel('Status nowego zamówienia')
    .selectOption({ label: 'Do odbioru w salonie' });
  await orders.getByLabel('Po wydaniu produktu').selectOption({ label: 'Odebrane' });
  await orders.getByLabel('Gdy rezerwacja przepadnie').selectOption({ label: 'Anulowane' });
  await shot(page, 'Q4-base-orders');
  await orders.getByRole('button', { name: 'Zapisz' }).click();
  await expect(orders.getByText('Zamówienia do Base: Włączone', { exact: false })).toBeVisible();

  // A file instead of Base: a CSV from Excel, on the phone.
  await page.setViewportSize(PHONE);
  const feedCard = page.getByTestId('integration-feed');
  await feedCard.scrollIntoViewIfNeeded();
  // Task 837: a file the server refused is said under "Plik CSV lub XML".
  await page.route('**/shop/integrations/feed', (route) =>
    route.request().method() === 'POST' ? route.fulfill(tooMany) : route.fallback(),
  );
  await feedCard.getByLabel('Plik CSV lub XML').setInputFiles({
    name: 'produkty.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Symbol;Nazwa;EAN;Cena;Stan\nGR-1;Grzebień do brody;;12,00;10\n'),
  });
  await expect(feedCard.getByLabel('Plik CSV lub XML')).toHaveAccessibleDescription(
    /Zbyt wiele prób\. Odczekaj chwilę\.$/,
  );
  await expect(page.locator('[aria-labelledby="integrations-title"] .alert')).toHaveCount(0);
  await shot(page, '837-feed-file-error');
  await page.unroute('**/shop/integrations/feed');
  await feedCard.getByLabel('Plik CSV lub XML').setInputFiles({
    name: 'produkty.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'Symbol;Nazwa;EAN;Cena;Stan\nGR-1;Grzebień do brody;;12,00;10\nWAX-1;Wosk matowy;;39,00;4\n',
    ),
  });
  const filePicker = feedCard.getByTestId('integration-picker');
  await expect(filePicker.getByText('Grzebień do brody')).toBeVisible();
  await filePicker.getByRole('button', { name: 'Zaznacz wszystkie z ceną' }).click();
  await shot(page, 'Q4-feed');
  await filePicker.getByRole('button', { name: 'Importuj zaznaczone (2)' }).click();
  await expect(
    feedCard.getByText('Gotowe: nowych 2, zaktualizowanych 0, pominiętych 0.'),
  ).toBeVisible();

  // The imported products are the salon's own now.
  await page.setViewportSize(DESKTOP);
  await page.goto('/pl/app/shop');
  const products = page.getByTestId('products');
  await products.getByRole('button', { name: 'Szczegóły: Reuzel Pink Pomade 113 g' }).click();
  await products.getByRole('button', { name: 'Szczegóły: Wosk matowy' }).click();
  await expect(products.getByLabel('Nazwa — Reuzel Pink Pomade 113 g')).toBeVisible();
  await expect(products.getByLabel('Nazwa — Wosk matowy')).toBeVisible();
  await expect(products.getByLabel('W magazynie — Reuzel Pink Pomade 113 g')).toHaveValue('12');
  await context.close();
});

test.describe('N93 interrupted file import', () => {
  // Keep the request visible to Playwright across reloads, even on an installed cabinet.
  test.use({ serviceWorkers: 'block' });

  test('resumes the selected file batches after a lost response and reload', async ({
    page,
    request,
  }) => {
    const email = `batches-${run}@example.com`;
    await ownerWithSalon(request, email);
    await page.setExtraHTTPHeaders(freshAddress());
    await page.goto('/pl/login');
    await page.getByLabel('E-mail').fill(email);
    await page.getByLabel('Hasło').fill(PASSWORD);
    await page.getByRole('button', { name: 'Zaloguj się' }).click();
    await page.waitForURL(/\/pl\/app\/calendar/);
    await page.goto('/pl/app/shop/settings');
    await page.setViewportSize({ width: 320, height: 800 });
    const card = page.getByTestId('integration-feed');
    const batches: { key: string; items: { key: string; online: boolean }[] }[] = [];
    await page.route('**/shop/integrations/feed/*/import', async (route) => {
      const req = route.request();
      const items = req.postDataJSON().items;
      batches.push({ key: req.headers()['idempotency-key']!, items });
      if (batches.length !== 2) return route.continue();
      // Drop the reply only after PostgreSQL has committed the second batch.
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      expect((await response.json()).created).toBe(200);
      return route.abort('connectionreset');
    });
    const keys = Array.from({ length: 401 }, (_, i) => `row-${i}`);
    await card.getByLabel('Plik CSV lub XML').setInputFiles({
      name: 'partie.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        ['Symbol;Nazwa;Cena', ...keys.map((k) => `${k};Produkt ${k};12`), 'skip;Bez ceny;'].join(
          '\n',
        ),
      ),
    });
    await card.getByRole('button', { name: 'Zaznacz wszystkie z ceną' }).click();
    await card.getByLabel('też online w Sklepie').last().check();
    await card.getByRole('button', { name: 'Importuj zaznaczone (401)' }).click();
    await expect(card.getByRole('status')).toContainText('200 / 401');
    await expect(card.getByRole('button', { name: 'Wznów import' })).toBeEnabled({
      timeout: 45000,
    });
    await page.reload();
    await card.getByRole('button', { name: 'Wznów import' }).click();
    await expect(card.getByRole('status')).toContainText(
      'Gotowe: nowych 401, zaktualizowanych 0, pominiętych 0.',
    );
    expect(batches.map((b) => b.items.length)).toEqual([200, 200, 200, 1]);
    expect(batches[1]).toEqual(batches[2]);
    expect(new Set(batches.map((b) => b.key)).size).toBe(3);
    expect(batches.filter((_, i) => i !== 1).flatMap((b) => b.items)).toEqual(
      keys.map((key, i) => ({ key, online: i === 400 })),
    );
    await page.reload();
    await expect(card).toBeVisible();
    await expect(card.getByRole('button', { name: 'Wznów import' })).toHaveCount(0);
  });
});

test('N68: stale edits, explicit manual stock and returning to Base', async ({
  browser,
  request,
}) => {
  const salon = await createSalon(request);
  const integration = salon.base + '/shop/integrations/base';
  await salon.put(integration, { token: TOKEN });
  await salon.patch(integration, {
    inventoryId: '307',
    priceGroupId: '105',
    warehouseId: 'bl_201',
  });
  await salon.post(integration + '/import', { items: [{ externalId: '9001' }] });
  const products = salon.base + '/products';
  const list = await salon.get<{ products: { id: string }[] }>(products);
  const product = products + '/' + list.products[0]!.id;
  const page = await signInCabinet(browser, salon);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/pl/app/shop');
  await page.getByRole('button', { name: /Szczegóły: Reuzel/ }).click();
  const row = page.getByTestId('product-row');
  const save = row.getByRole('button', { name: 'Zapisz' });
  const stock = row.getByLabel(/^W magazynie —/);
  const name = row.getByLabel(/^Nazwa —/);
  const patches: Record<string, unknown>[] = [];
  page.on('request', (req) => {
    if (req.method() === 'PATCH' && req.url().endsWith(product)) patches.push(req.postDataJSON());
  });
  await expect(stock).toHaveValue('12');
  await salon.post(product + '/write-off', { quantity: 2 });
  await name.fill('Pianka');
  await save.click();
  await expect(stock).toHaveValue('10');
  expect(patches).toHaveLength(1);
  expect(patches[0]).not.toHaveProperty('stockQuantity');
  expect(patches[0]).not.toHaveProperty('expectedStockQuantity');
  await stock.fill('6');
  page.once('dialog', (dialog) => dialog.dismiss());
  await save.click();
  expect(patches).toHaveLength(1);
  await salon.post(product + '/write-off', { quantity: 1 });
  await name.fill('Pianka XL');
  page.once('dialog', (dialog) => dialog.accept());
  await save.click();
  await expect(stock).toHaveAccessibleDescription(/Stan magazynowy się zmienił/);
  await expect(stock).toHaveValue('9');
  await expect(name).toHaveValue('Pianka XL');
  expect(patches[1]).toMatchObject({
    stockQuantity: 6,
    expectedStockQuantity: 10,
    baseStockMode: 'manual',
  });
  await stock.fill('8');
  page.once('dialog', (dialog) => dialog.accept());
  await save.click();
  const resume = row.getByRole('button', { name: /Wznów aktualizacje stanu z Base/ });
  await expect(resume).toBeEnabled();
  expect(patches[2]).toMatchObject({
    stockQuantity: 8,
    expectedStockQuantity: 9,
    baseStockMode: 'manual',
  });
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  expect(await resume.evaluate((el) => el.getBoundingClientRect().right <= innerWidth)).toBe(true);
  page.once('dialog', (dialog) => dialog.accept());
  await resume.click();
  await expect(resume).toHaveCount(0);
  expect(patches[3]).toEqual({ baseStockMode: 'base' });
  await expect(stock).toHaveValue('8');
  await page.context().close();
});
