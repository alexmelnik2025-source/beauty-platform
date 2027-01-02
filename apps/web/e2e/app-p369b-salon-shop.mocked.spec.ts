import { expect, test, type Locator } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { pickupDesk } from '../../mobile-business/src/pickupWords';
import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { backInShop, ordersTab } from './shop-screens';

const preview = useAuditPreview();
const base = '**' + auditBase;
const orders = pl.businessMenu.orders;

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });

async function doublePress(button: Locator) {
  await expect(button).toBeEnabled();
  await button.evaluate((element: HTMLElement) => {
    element.click();
    element.click();
  });
}

test('owner reconciles the last pickup after a stock conflict and a lost verification read', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2027-01-02T10:00:00Z'));
  await installAuditSession(page, 'owner');
  const product = {
    id: 'wax',
    name: 'Wosk matowy',
    active: true,
    inSalonShop: true,
    inMarketplace: false,
    priceGrosze: 3500,
    stockQuantity: 1,
    lowStockAt: null,
    lowStock: false,
  };
  const pickup = {
    id: 'ab12cd34-0000',
    name: 'Ewa Nowak',
    status: 'accepted',
    pickupAt: '2027-01-02T10:00:00Z',
    pickupTimezone: 'Europe/Warsaw',
    items: [{ productId: product.id, name: product.name, quantity: 1 }],
    currency: 'PLN',
    totalGrosze: product.priceGrosze,
  };
  let session: 'initial' | 'expired' | 'renewed' = 'initial';
  await page.route('**/v1/auth/refresh', (route) => {
    if (session === 'expired') session = 'renewed';
    return route.fallback();
  });
  await page.route(base + '/products', (route) => {
    if (session !== 'renewed') {
      session = 'expired';
      return route.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED' } } });
    }
    const reserved = pickup.status === 'delivered' ? [] : [{ productId: product.id, quantity: 1 }];
    return route.fulfill({ json: { products: [product], sold30Days: [], reserved } });
  });
  await page.route(base + '/shop/reservations?*', (route) =>
    route.fulfill({ json: { currency: 'PLN', orders: [], openCount: 0 } }),
  );
  let offline = false;
  await page.route(base + '/shop/orders', (route) =>
    offline ? route.abort('failed') : route.fulfill({ json: { orders: [pickup] } }),
  );
  const writes: unknown[] = [];
  await page.route(base + '/shop/orders/' + pickup.id + '/status', (route) => {
    writes.push({ method: route.request().method(), body: route.request().postDataJSON() });
    if (writes.length === 1)
      return route.fulfill({ status: 409, json: { error: { code: 'OUT_OF_STOCK' } } });
    // The retry committed before the server failed. Only a read can confirm the result.
    pickup.status = 'delivered';
    product.stockQuantity = 0;
    offline = true;
    return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL_ERROR' } } });
  });

  await page.goto(preview());
  await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
  await enlargeText(page.getByRole('heading', { name: pl.shop.title }));
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const row = button(product.name);
  await expect(row).toContainText(fill(pl.shop.pieces, { n: '1' }));
  await expectAuditTextFits(row);
  await button(simpleShopWords.pl.hand + ' · 1').click();
  const card = page.getByRole('group', { name: /#AB12CD34/ });
  const sheet = page.getByTestId('order-sheet');
  const hand = button(orders.confirmHand);
  const delivery = { method: 'POST', body: { status: 'delivered', pickupPaymentMethod: 'cash' } };
  await card.getByRole('button').click();
  await expect(sheet).toContainText(product.name);
  await expect(sheet.getByRole('status')).toHaveText(pickupDesk.pl.ready);
  await page.getByRole('radio', { name: pl.visit.paymentMethods.cash, exact: true }).click();
  await doublePress(hand);
  await expect(page.getByText(pl.products.outOfStock, { exact: false })).toBeVisible();
  await expect(card.getByRole('button')).toBeEnabled();
  expect(writes).toEqual([delivery]);

  await card.getByRole('button').click();
  await page.getByRole('radio', { name: pl.visit.paymentMethods.cash, exact: true }).click();
  await doublePress(hand);
  const retry = button(pl.offline.retry);
  await expect(retry).toBeVisible();
  await expect(card.getByRole('button')).toBeDisabled();
  offline = false;
  await retry.click();
  await expect(page.getByText(orders.emptyOpen, { exact: true })).toBeVisible();
  await ordersTab(page, 'given').click();
  await expect(card).toContainText(orders.handed);
  await backInShop(page);
  await expect(row).toContainText(pl.products.stockNone);
  await expect(button(simpleShopWords.pl.hand)).toBeVisible();
  await expectAuditTextFits(row);
  expect(writes).toEqual([delivery, delivery]);
});
