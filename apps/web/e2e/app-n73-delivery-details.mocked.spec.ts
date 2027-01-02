import { expect, test, type Page } from '@playwright/test';
import { deliveryWords } from '../../shared/deliveryWords';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openStock } from './shop-screens';

const url = useAuditPreview();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const shots = process.env.STOCK_SHOTS;
const name = 'Pasta matowa 100 ml';

async function shop(page: Page) {
  await installAuditSession(page, 'owner');
  const paste = {
    id: 'paste',
    name,
    active: true,
    priceGrosze: 3995,
    stockQuantity: 9,
    lowStockAt: 5,
    effectiveLowStockAt: 5,
    lowStock: false,
    purchasePriceGrosze: 1800 as number | null,
    supplier: 'Dostawca A',
    barcode: null,
    inSalonShop: true,
    inMarketplace: true,
    catalogProductId: null,
  };
  const oil = { ...paste, id: 'oil', name: 'Olejek do brody', stockQuantity: 12 };
  const list = () => ({
    products: [paste, oil],
    sold30Days: [],
    inWork30Days: [],
    reserved: [],
  });
  const sent: { body: Record<string, unknown>; key: string | undefined }[] = [];
  const base = '**' + auditBase + '/products';
  await page.route(base, (route) => route.fulfill({ json: list() }));
  await page.route(base + '/delivery', async (route) => {
    const body = route.request().postDataJSON();
    sent.push({ body, key: route.request().headers()['idempotency-key'] });
    for (const item of body.items)
      (item.productId === 'paste' ? paste : oil).stockQuantity += item.quantity;
    await route.fulfill({
      json: {
        list: list().products,
        products: body.items.length,
        pieces: body.items.reduce((n: number, x: { quantity: number }) => n + x.quantity, 0),
      },
    });
  });
  await page.route(base + '/*/stock-history', (route) =>
    route.fulfill({ json: { movements: [] } }),
  );
  return { sent, base };
}

for (const [locale, width, colorScheme] of [
  ['pl', 390, 'light'],
  ['de', 320, 'dark'],
  ['el', 320, 'light'],
] as const)
  test.describe(`${locale} ${width}px ${colorScheme}`, () => {
    test.use({ locale, viewport: { width, height: 844 }, isMobile: true, colorScheme });
    const t = DICTIONARIES[locale];
    const w = deliveryWords[locale];
    const shot = (page: Page, tag: string, fullPage = false) =>
      shots && locale !== 'el'
        ? page.screenshot({ path: `${shots}/n73-${tag}-${locale}.png`, fullPage })
        : undefined;
    const came = (page: Page, product: string) =>
      page.getByLabel(fill(t.products.deliveryCame, { name: product }), { exact: true });
    const save = (page: Page, n: number) =>
      button(page, fill(t.products.deliverySave, { n: String(n) }));
    async function openDelivery(page: Page) {
      await page.goto(url());
      await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
      await openStock(page);
      await button(page, t.products.delivery).click();
    }

    test('one number is still enough', async ({ page }) => {
      const { sent } = await shop(page);
      await openDelivery(page);
      await expect(page.getByTestId('delivery-line-paste')).toHaveCount(0);
      await came(page, name).fill('24');
      await expect(button(page, w.more)).toHaveAttribute('aria-expanded', 'false');
      await shot(page, 'simple');
      await save(page, 24).click();
      await expect(page.getByTestId('delivery')).toHaveCount(0);
      expect(sent.map((x) => x.body)).toEqual([{ items: [{ productId: 'paste', quantity: 24 }] }]);
    });

    test('a price in another currency, the batch, the date and the transport', async ({ page }) => {
      const { sent } = await shop(page);
      await openDelivery(page);
      await came(page, name).fill('24');
      await button(page, w.more).click();
      // Only what came asks for a price.
      await expect(page.getByTestId('delivery-line-oil')).toHaveCount(0);
      await page.getByLabel(`${w.price} — ${name}`).fill('4,50');
      await page.getByLabel(`${w.lot} — ${name}`).fill('L2701');
      await page.getByLabel(`${w.expires} — ${name}`).fill('11.2029');
      await page.getByRole('textbox', { name: t.products.supplier, exact: true }).fill('Dostawca A');
      await page.getByLabel(w.shipping, { exact: true }).fill('12');
      await button(page, 'EUR').click();
      // Without the rate the price means nothing: the field says so and the folded part stays open.
      const rate = page.getByLabel(fill(w.rate, { from: 'EUR', to: 'PLN' }));
      await expect(page.getByRole('alert')).toContainText(w.wrongRate);
      await expect(save(page, 24)).toBeDisabled();
      await rate.fill('4,27');
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expectAuditTextFits(page.getByTestId('delivery'));
      await page.getByTestId('delivery-line-paste').scrollIntoViewIfNeeded();
      await shot(page, 'details');
      await save(page, 24).scrollIntoViewIfNeeded();
      await shot(page, 'costs');
      await save(page, 24).click();
      await expect(page.getByTestId('delivery')).toHaveCount(0);
      expect(sent).toEqual([
        {
          key: expect.stringMatching(/^stock-/),
          body: {
            items: [
              {
                productId: 'paste',
                quantity: 24,
                unitPriceGrosze: 450,
                lotCode: 'L2701',
                expiresOn: '2029-11-30',
              },
            ],
            supplier: 'Dostawca A',
            currency: 'EUR',
            exchangeRate: 4.27,
            shippingGrosze: 1200,
          },
        },
      ]);
      // The next delivery starts empty.
      await button(page, t.products.delivery).click();
      await came(page, name).fill('1');
      await button(page, w.more).click();
      await expect(page.getByLabel(`${w.price} — ${name}`)).toHaveValue('');
    });

    test('the product remembers what its deliveries cost', async ({ page }) => {
      const { base } = await shop(page);
      const price = {
        id: 'new',
        at: '2027-01-02T10:00:00.000Z',
        date: '2027-01-02',
        supplier: 'Dostawca A',
        quantity: 24,
        unitPriceGrosze: 450,
        priceCurrency: 'EUR',
        exchangeRate: 4.27,
        unitCostGrosze: 2136,
        changePercent: 18.7,
      };
      let answer = 0;
      await page.route(base + '/paste/purchase-prices', (route) =>
        answer++
          ? route.fulfill({
              json: {
                currency: 'PLN',
                prices: [
                  price,
                  {
                    ...price,
                    id: 'old',
                    at: '2026-12-02T10:00:00.000Z',
                    date: '2026-12-02',
                    unitPriceGrosze: 1800,
                    unitCostGrosze: 1800,
                    priceCurrency: 'PLN',
                    exchangeRate: null,
                    changePercent: null,
                  },
                ],
              },
            })
          : route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'x' } } }),
      );
      await page.goto(url());
      await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
      await button(page, name).click();
      await button(page, w.prices).click();
      const prices = page.getByTestId('delivery-prices');
      await prices.getByRole('button', { name: t.retry, exact: true }).click();
      await expect(prices).toContainText(/21[,.]36/);
      await expect(prices).toContainText(/\+18[,.]7%/);
      await expect(prices).toContainText(/18[,.]00|18 zł/);
      await expectAuditTextFits(prices);
      await prices.scrollIntoViewIfNeeded();
      await shot(page, 'prices');
    });
  });
