import { expect, test, type Page } from '@playwright/test';
import type { Product, ShippingOrder, ShopOrders } from '../../mobile-business/src/api';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const base = '**' + auditBase;
const day = '2027-01-01';
type Visit = ShopOrders['orders'][number];

const product = (
  id: string,
  name: string,
  priceGrosze: number,
  stockQuantity: number,
): Product => ({
  id,
  name,
  active: true,
  priceGrosze,
  stockQuantity,
  lowStockAt: null,
  effectiveLowStockAt: null,
  lowStock: false,
  purchasePriceGrosze: null,
  supplier: null,
  barcode: null,
  inSalonShop: true,
  inMarketplace: false,
  catalogProductId: null,
});
const visit = (id: string, client: string, date: string, time: string, extra: Partial<Visit>) =>
  ({
    id,
    appointmentId: 'visit-' + client,
    clientName: client,
    clientPhone: '+48 500 000 ' + String(client.length).padStart(3, '0'),
    visitDate: date,
    visitTime: time,
    visitStart: date + 'T10:00:00Z',
    visitStatus: 'completed',
    staffId: 'ilian',
    staffName: 'Ilian',
    saleStaffId: 'ilian',
    saleStaffName: 'Ilian',
    saleId: null,
    photoId: null,
    productId: null,
    name: 'London Grooming Matowa Glinka 100 ml',
    quantity: 1,
    unitPriceGrosze: 12000,
    totalGrosze: 12000,
    status: 'reserved',
    afterVisitPickup: false,
    createdAt: date + 'T08:00:00Z',
    updatedAt: date + 'T08:00:00Z',
    canHandOver: true,
    canCancel: true,
    ...extra,
  }) satisfies Visit;

const pickup = {
  id: 'abcdef12-0000-4000-8000-000000000000',
  locationId: 'loc',
  status: 'accepted',
  createdAt: '2026-12-31T08:00:00Z',
  name: 'Marek Nowak',
  email: 'marek@example.com',
  phone: '+48500000011',
  street: null,
  postalCode: null,
  city: null,
  country: 'PL',
  currency: 'PLN',
  paymentMethod: 'at_salon',
  pickupAt: day + 'T14:00:00Z',
  pickupTimezone: 'Europe/Warsaw',
  shippingGrosze: 0,
  totalGrosze: 8000,
  carrier: null,
  trackingNumber: null,
  items: [{ productId: null, name: 'Szampon 250 ml', unitPriceGrosze: 4000, quantity: 2 }],
} satisfies ShippingOrder;

async function install(page: Page) {
  await page.clock.setFixedTime(new Date(day + 'T09:00:00Z'));
  await installAuditSession(page, 'owner');
  const products = [
    product('clay', 'London Grooming Clay – Matowa Glinka 100 ml', 12000, 12),
    product('balm', 'London Grooming – Balsam do Brody 50 ml', 14000, 6),
    product('comb', 'Grzebień', 3500, 0),
  ];
  const visits = [
    visit('a', 'Marek Nowak', day, '11:40', {}),
    visit('b', 'Marek Nowak', day, '11:40', { name: 'Balsam do Brody 50 ml', totalGrosze: 14000 }),
    visit('c', 'Jan Kowalski-Wiśniewski', day, '16:00', {
      visitStatus: 'confirmed',
      canHandOver: false,
    }),
    visit('d', 'Aleksander Długonazwiskowy', '2026-12-25', '12:00', { staffName: 'Alexandr' }),
    // The same name, another phone: a different person.
    visit('e', 'Aleksander Długonazwiskowy', '2026-12-20', '12:00', {
      appointmentId: 'other',
      clientPhone: '+48 600 111 222',
    }),
  ];
  const shop: ShippingOrder[] = [pickup];
  const patches: unknown[] = [];
  const handed: string[] = [];
  const state = { soldOut: new Set<string>() };
  await page.route(base + '/products', (route) =>
    route.fulfill({
      json: { products, sold30Days: [], reserved: [{ productId: 'clay', quantity: 9 }] },
    }),
  );
  await page.route(base + '/products/clay', async (route) => {
    const body = route.request().postDataJSON() as Partial<Product>;
    patches.push(body);
    Object.assign(products[0]!, body);
    await route.fulfill({ json: products[0] });
  });
  await page.route(base + '/shop/reservations?*', (route) => {
    const open = route.request().url().includes('status=open');
    const orders = open ? visits.filter((row) => !handed.includes(row.id)) : [];
    return route.fulfill({ json: { orders, currency: 'PLN', openCount: orders.length } });
  });
  await page.route(base + '/shop/orders', (route) => route.fulfill({ json: { orders: shop } }));
  await page.route(base + '/shop/orders/*/status', (route) => {
    expect(route.request().postDataJSON().pickupPaymentMethod).toBe('card');
    handed.push('pickup');
    shop[0] = { ...pickup, ...route.request().postDataJSON() };
    return route.fulfill({ json: shop[0] });
  });
  await page.route(base + '/appointments/*/reservations/*/hand-over', (route) => {
    const id = route.request().url().split('/').at(-2)!;
    if (state.soldOut.has(id))
      return route.fulfill({
        status: 409,
        json: { error: { code: 'OUT_OF_STOCK', message: 'none left' } },
      });
    handed.push(id);
    return route.fulfill({ json: { reservations: [], toHandGrosze: 0 } });
  });
  return { patches, handed, state };
}

async function shot(page: Page, name: string) {
  if (process.env.SHOP_SHOTS)
    await page.screenshot({ path: `${process.env.SHOP_SHOTS}/${name}.png`, fullPage: true });
}

for (const [width, locale] of [
  [320, 'pl'],
  [390, 'ru'],
] as const) {
  test.describe(`simple shop · ${locale} ${width}px`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale });
    const t = DICTIONARIES[locale];
    const o = t.businessMenu.orders;
    const w = simpleShopWords[locale];
    const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
    const open = async (page: Page) => {
      await page.goto(url());
      await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
    };
    const fits = async (page: Page) => {
      await expectAuditTextFits(page.locator('body'));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    };

    test('two tiles side by side, orders are counted, the stock is changed with − and +', async ({
      page,
    }) => {
      const { patches } = await install(page);
      await open(page);
      // Nine pieces are reserved, but six orders wait.
      const hand = button(page, w.hand + ' · 6');
      const sell = button(page, w.sell);
      await expect(hand).toBeVisible();
      const [left, right] = [await sell.boundingBox(), await hand.boundingBox()];
      expect(right!.y).toBe(left!.y);
      expect(right!.x).toBeGreaterThan(left!.x + left!.width);
      await expect(page.getByRole('tablist').getByText(t.navigation.products)).toHaveCount(0);
      await expect(button(page, t.navigation.inventory)).toHaveCount(0);
      await expect(button(page, t.products.delivery)).toHaveCount(0);
      const row = button(page, 'London Grooming Clay – Matowa Glinka 100 ml');
      await expect(
        row.getByText('London Grooming Clay – Matowa Glinka', { exact: true }),
      ).toBeVisible();
      await expect(row.getByText('100\u00a0ml', { exact: true })).toBeVisible();
      await fits(page);
      await shot(page, `${width}-1-shop`);

      await row.click();
      await shot(page, `${width}-2a-product`);
      await page
        .getByRole('button', { name: /Matowa Glinka/ })
        .filter({ hasText: t.products.change })
        .click();
      const pieces = page.getByLabel(t.products.stockIn, { exact: true });
      await expect(pieces).toHaveValue('12');
      await expect(page.getByText(w.pieces, { exact: true })).toBeVisible();
      await button(page, w.moreStock).click();
      await button(page, w.moreStock).click();
      await button(page, w.fewer).click();
      await expect(pieces).toHaveValue('13');
      await fits(page);
      await shot(page, `${width}-2-edit`);
      await pieces.fill('0');
      await expect(button(page, w.fewer)).toBeDisabled();
      await pieces.fill('abc');
      await expect(button(page, t.products.save)).toBeDisabled();
      await pieces.fill('15');
      await button(page, t.products.save).click();
      await expect(pieces).toHaveCount(0);
      expect(patches).toEqual([expect.objectContaining({ stockQuantity: 15 })]);

      // An untouched number is not sent: a sale made meanwhile must not be overwritten.
      await page
        .getByRole('button', { name: /Matowa Glinka/ })
        .filter({ hasText: t.products.change })
        .click();
      await button(page, t.products.save).click();
      await expect(pieces).toHaveCount(0);
      expect(patches[1]).not.toHaveProperty('stockQuantity');
      await button(page, t.shop.back).click();
      await expect(row).toContainText('15');
    });

    test('settings are a screen of their own and keep all stock tools', async ({ page }) => {
      await install(page);
      await open(page);
      await button(page, w.settings).click();
      await expect(page.getByRole('heading', { name: w.settings, exact: true })).toBeVisible();
      await expect(button(page, w.sell)).toHaveCount(0);
      await expect(button(page, t.sellerProfile.title)).toBeVisible();
      await expect(page.getByRole('switch', { name: t.shipping.enable })).toHaveCount(0);
      await fits(page);
      await shot(page, `${width}-3-settings`);
      await button(page, t.shipping.title).click();
      await expect(page.getByRole('switch', { name: t.shipping.enable })).toBeVisible();
      await shot(page, `${width}-3b-courier`);

      await button(page, w.stock).click();
      await expect(page.getByRole('heading', { name: w.stock, exact: true })).toBeVisible();
      for (const name of [t.products.delivery, t.products.stocktake, t.products.toOrderFilter])
        await expect(button(page, name)).toBeVisible();
      await button(page, t.products.toOrderFilter).click();
      await expect(page.getByTestId('products-to-order')).toContainText('Grzebień');
      await expect(button(page, t.products.orderSend)).toBeVisible();
      await button(page, t.products.moreStockActions).click();
      await expect(page.getByTestId('products-stock-value')).toBeVisible();
      await expect(button(page, t.products.stockCsv)).toBeVisible();
      await expect(
        button(page, `${t.reports.stockHistoryCsv} · ${t.reports.last30}`),
      ).toBeVisible();
      await fits(page);
      await shot(page, `${width}-3c-stock`);
      await button(page, t.products.stocktake).click();
      await shot(page, `${width}-3d-stocktake`);
      await button(page, t.shop.back).click();
      await expect(page.getByRole('heading', { name: w.settings, exact: true })).toBeVisible();
      await button(page, t.shop.back).click();
      await expect(button(page, w.sell)).toBeVisible();
    });

    test('one card per client, today first, and everything ready is handed over at once', async ({
      page,
    }) => {
      const { handed } = await install(page);
      await open(page);
      await button(page, w.hand + ' · 6').click();
      await expect(page.getByRole('heading', { name: w.hand + ' · 6', exact: true })).toBeVisible();
      const [waiting, given] = [button(page, w.waiting), button(page, w.given)];
      expect((await waiting.boundingBox())!.y).toBe((await given.boundingBox())!.y);
      await expect(page.getByRole('heading', { name: t.day.today, exact: true })).toBeVisible();
      await expect(
        page.getByRole('heading', { name: w.earlier + ' · 2', exact: true }),
      ).toBeVisible();
      const marek = page.getByRole('group', {
        name: 'Marek Nowak · ' + fill(w.several, { n: '3' }),
        exact: true,
      });
      await expect(page.getByText('Marek Nowak', { exact: true })).toHaveCount(1);
      await expect(page.getByText('Aleksander Długonazwiskowy', { exact: true })).toHaveCount(2);
      await expect(marek).toContainText('340');
      await expect(page.getByText(o.afterVisit, { exact: true })).toBeVisible();
      await fits(page);
      await shot(page, `${width}-4-orders`);

      await marek.getByRole('button', { name: fill(w.several, { n: '3' }) }).click();
      await shot(page, `${width}-4b-expanded`);
      await marek.getByRole('button', { name: /^Balsam do Brody/ }).click();
      const sheet = page.getByTestId('order-sheet');
      // One order still opens on its own, with the seller and the cancellation.
      await expect(sheet.getByRole('button', { name: o.cancel, exact: true })).toBeVisible();
      await expect(sheet.getByRole('button', { name: new RegExp(o.sale) })).toBeVisible();
      await sheet.getByRole('button', { name: t.shipping.back, exact: true }).click();
      await expect(sheet).toHaveCount(0);

      await marek.getByRole('button', { name: new RegExp('^' + w.hand) }).click();
      await expect(sheet).toContainText('340');
      await shot(page, `${width}-4c-confirm`);
      await sheet.getByRole('radio', { name: t.visit.paymentMethods.card, exact: true }).click();
      await sheet.getByRole('button', { name: o.confirmHand, exact: true }).click();
      await expect(marek).toHaveCount(0);
      expect(handed).toEqual(['a', 'b', 'pickup']);
      await expect(page.getByRole('heading', { name: w.hand + ' · 3', exact: true })).toBeVisible();
      await button(page, t.shop.back).click();
      await expect(button(page, w.hand + ' · 3')).toBeVisible();
    });

    test('a product that ran out is named and stays on the card', async ({ page }) => {
      const { handed, state } = await install(page);
      state.soldOut.add('b');
      await open(page);
      await button(page, w.hand + ' · 6').click();
      await page.getByRole('button', { name: new RegExp('^' + w.hand + ' · Marek') }).click();
      await page.getByRole('radio', { name: t.visit.paymentMethods.card, exact: true }).click();
      await page.getByTestId('order-sheet').getByRole('button', { name: o.confirmHand }).click();
      await expect(page.getByRole('alert')).toHaveText(
        fill(w.partial, {
          done: '2',
          all: '3',
          names: 'Balsam do Brody 50 ml',
          reason: t.products.outOfStock,
        }),
      );
      expect(handed).toEqual(['a', 'pickup']);
      await expect(page.getByRole('heading', { name: w.hand + ' · 4', exact: true })).toBeVisible();
      await shot(page, `${width}-4d-partial`);
    });
  });
}
