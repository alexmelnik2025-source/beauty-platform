import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { pickupDesk } from '../../mobile-business/src/pickupWords';
import { counterSaleWords } from '../../mobile-business/src/screens/counterSaleWords';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { stockWords } from '../../shared/shopStockWords';
import { installAuditSession } from './audit-business';
import { counterSalon, NAMES } from './counter-sale-fixture';
import { openStock } from './shop-screens';
import { base, button, twice } from './n122-doubletap';

export function stockScenarios(locale: 'pl' | 'de', url: () => string) {
  const t = DICTIONARIES[locale];
  test('counter sale and reversal change stock once each', async ({ page }) => {
    const salon = await counterSalon(page, 'owner');
    const w = counterSaleWords[locale];
    await page.goto(url());
    await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
    await button(page, simpleShopWords[locale].sell).click();
    await button(page, fill(w.more, { name: NAMES.pl.paste })).click();
    await button(page, fill(w.next, { n: '1', amount: '120 zł' })).click();
    await button(page, 'BLIK').click();
    await twice(button(page, fill(w.sell, { amount: '120 zł' })), base + '/counter-sales');
    await button(page, w.cancel).click();
    expect(salon.sales).toHaveLength(1);
    expect(salon.products[1]!.available).toBe(3);
    await twice(
      page.getByRole('dialog').getByRole('button', { name: w.cancel }),
      base + '/counter-sales/sale/cancel',
    );
    await expect(page.getByText(w.cancelled, { exact: true })).toBeVisible();
    expect(salon.undone).toEqual(['sale']);
    expect(salon.products[1]!.available).toBe(4);
  });

  for (const action of ['delivery', 'stocktake', 'write-off', 'restock'] as const)
    test(action, async ({ page }) => {
      await installAuditSession(page, 'owner');
      const wax = {
        id: 'wax',
        name: 'Wosk',
        stockQuantity: 3,
        active: true,
        supplier: null,
        lowStock: false,
        priceGrosze: 2500,
      };
      const path = base + '/products';
      await page.route(path, (r) =>
        r.fulfill({ json: { products: [wax], sold30Days: [], reserved: [] } }),
      );
      await page.goto(url());
      await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
      if (action === 'write-off' || action === 'restock') {
        const incoming = action === 'restock';
        const expected = incoming ? 5 : 1;
        const endpoint = path + '/wax/' + action;
        await page.route(endpoint, (r) => {
          wax.stockQuantity += (incoming ? 1 : -1) * r.request().postDataJSON().quantity;
          return r.fulfill({ json: wax });
        });
        await button(page, wax.name).click();
        const label = fill(incoming ? t.products.restockFor : t.products.writeOffFor, {
          name: wax.name,
        });
        await button(page, label).click();
        await page.getByRole('textbox', { name: label }).fill('2');
        await twice(
          button(page, incoming ? t.products.restockAdd : t.products.writeOffAdd),
          endpoint,
        );
        await expect(button(page, wax.name)).toContainText(
          fill(t.shop.pieces, { n: String(expected) }),
        );
        expect(wax.stockQuantity).toBe(expected);
        return;
      }
      await page.route(path + '/' + action, (r) => {
        wax.stockQuantity = action === 'delivery' ? wax.stockQuantity + 2 : 2;
        return r.fulfill({
          json:
            action === 'delivery'
              ? { list: [wax], pieces: 2, products: 1 }
              : { products: [wax], changed: 1, missingPieces: 1, extraPieces: 0 },
        });
      });
      await openStock(page);
      await button(page, t.products[action]).click();
      const card = page.getByTestId(action);
      await card.getByRole('textbox').fill('2');
      const write = await twice(
        card.getByRole('button', {
          name:
            action === 'delivery'
              ? fill(t.products.deliverySave, { n: '2' })
              : t.products.stocktakeSave,
        }),
        path + '/' + action,
      );
      await expect(page.getByTestId(action + '-done')).toBeVisible();
      expect(write.postDataJSON()).toMatchObject({
        [action === 'delivery' ? 'items' : 'counts']: [{ productId: 'wax', quantity: 2 }],
      });
      expect(write.headers()['idempotency-key']).toBeTruthy();
      expect(wax.stockQuantity).toBe(action === 'delivery' ? 5 : 2);
    });

  test('assign stock to a lot and change the sale price', async ({ page }) => {
    await installAuditSession(page, 'owner');
    const w = stockWords[locale];
    const product = {
      id: 'mask',
      name: 'Mask Test',
      priceGrosze: 2500,
      stockQuantity: 3,
      active: true,
      inSalonShop: true,
      inMarketplace: true,
      catalogProductId: 'card',
      purchasePriceGrosze: 1345,
      barcode: null,
      lowStockAt: null,
      lowStock: false,
      supplier: null,
    };
    await page.route(base + '/products', (r) =>
      r.fulfill({ json: { products: [product], sold30Days: [], reserved: [] } }),
    );
    await page.route(base + '/shop/catalog/card', (r) =>
      r.fulfill({ json: { id: 'card', name: product.name, photoId: null } }),
    );
    const path = base + '/shop/stock/products/mask';
    const stock = {
      version: 'v1',
      priceGrosze: 2500,
      compareAtPriceGrosze: null as number | null,
      stockQuantity: 3,
      pending: 3,
      free: 2,
      held: 1,
      lots: [] as object[],
      canAssign: true,
    };
    await page.route(path, (r) => {
      if (r.request().method() === 'PATCH') {
        const change = r.request().postDataJSON();
        if (change.action === 'add') {
          stock.pending -= change.quantity;
          stock.lots.push({ ...change, id: 'lot', held: 0, status: 'unchecked' });
          stock.version = 'v2';
        } else {
          stock.compareAtPriceGrosze = stock.priceGrosze;
          stock.priceGrosze = change.priceGrosze;
          product.priceGrosze = change.priceGrosze;
          stock.version = 'v3';
        }
      }
      return r.fulfill({ json: stock });
    });
    await page.goto(url());
    await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
    await button(page, product.name).click();
    await button(page, t.navigation.more).click();
    await button(page, w.title).click();
    await button(page, w.add).click();
    const field = (name: string) => page.getByRole('textbox', { name, exact: true });
    await field(w.manufacturer).fill('Lab');
    await field(w.code).fill('L1');
    await field(w.paoMonths).fill('6');
    await field(w.quantity).fill('2');
    const save = button(page, t.products.save);
    await twice(save, path, 'PATCH');
    expect(stock.pending).toBe(1);
    expect(stock.lots).toHaveLength(1);
    await button(page, w.promotion).click();
    await field(w.promotion).fill('19,99');
    const write = await twice(save, path, 'PATCH');
    expect(write.postDataJSON()).toMatchObject({
      version: 'v2',
      action: 'promotion',
      priceGrosze: 1999,
    });
    await expect(button(page, product.name)).toContainText('19,99');
  });

  test('accept and hand over a shop order', async ({ page }) => {
    await installAuditSession(page, 'owner');
    const path = base + '/shop/orders';
    const order = {
      id: 'ab12cd34',
      name: 'Ewa',
      status: 'new',
      pickupAt: '2027-01-12T10:00:00Z',
      pickupTimezone: 'Europe/Warsaw',
      items: [{ name: 'Maska', quantity: 1 }],
      currency: 'PLN',
      totalGrosze: 2500,
    };
    await page.route(path, (r) => r.fulfill({ json: { orders: [order] } }));
    await page.route(base + '/shop/reservations?*', (r) =>
      r.fulfill({ json: { currency: 'PLN', orders: [] } }),
    );
    const endpoint = path + '/' + order.id + '/status';
    const statuses: string[] = [];
    await page.route(endpoint, (r) => {
      order.status = r.request().postDataJSON().status;
      statuses.push(order.status);
      return r.fulfill({ json: order });
    });
    await page.goto(url());
    await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
    const o = t.businessMenu.orders;
    await button(page, o.title).click();
    const hand = page.getByRole('button', { name: /#AB12CD34/ });
    await hand.click();
    await twice(button(page, pickupDesk[locale].ready + ' · #AB12CD34'), endpoint);
    await expect(page.getByTestId('order-sheet')).toHaveCount(0);
    await hand.click();
    // How it was paid is said before the order is handed over.
    await page.getByRole('radio', { name: t.visit.paymentMethods.cash, exact: true }).click();
    await twice(button(page, o.confirmHand), endpoint);
    await expect(page.getByText(o.emptyOpen, { exact: true })).toBeVisible();
    expect(statuses).toEqual(['accepted', 'delivered']);
  });
  test('ship, deliver and cancel courier orders', async ({ page }) => {
    await installAuditSession(page, 'owner');
    const orders = ['Anna', 'Ewa'].map((name) => ({
      id: name,
      name,
      status: 'new',
      items: [{ name: 'Maska', quantity: 1 }],
      street: 'Rynek 10',
      city: 'Warszawa',
      country: 'PL',
      totalGrosze: 2500,
      currency: 'PLN',
    }));
    const path = base + '/shop/orders';
    await page.route(base + '/shop/reservations?*', (r) =>
      r.fulfill({ json: { currency: 'PLN', orders: [] } }),
    );
    await page.route(path, (r) => r.fulfill({ json: { orders } }));
    const changes: string[] = [];
    for (const order of orders) {
      await page.route(path + '/' + order.id + '/status', (r) => {
        Object.assign(order, r.request().postDataJSON());
        changes.push(order.name + ' ' + order.status);
        return r.fulfill({ json: order });
      });
    }
    await page.goto(url());
    await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
    await button(page, t.businessMenu.orders.title).click();
    const w = t.shipping;
    const sheet = page.getByTestId('order-sheet');
    const action = (name: string) => sheet.getByRole('button', { name, exact: true });
    const open = (name: string) =>
      page
        .getByRole('group', { name: name + ' · ' + w.title, exact: true })
        .getByRole('button', { name: w.accept })
        .click();
    await open('Anna');
    const endpoint = path + '/Anna/status';
    await twice(action(w.accept), endpoint);
    await action(w.ship).click();
    await action('DPD').click();
    await sheet.getByLabel(w.tracking, { exact: true }).fill('ABC123');
    await twice(action(w.ship), endpoint);
    await expect(sheet).toContainText('ABC123');
    await twice(action(w.deliver), endpoint);
    await expect(sheet).toHaveCount(0);
    await open('Ewa');
    await action(t.navigation.more).click();
    await action(w.cancel).click();
    await twice(action(w.cancel + ' · Ewa'), path + '/Ewa/status');
    await expect(sheet).toHaveCount(0);
    expect(changes).toEqual(['Anna accepted', 'Anna shipped', 'Anna delivered', 'Ewa cancelled']);
  });
}
