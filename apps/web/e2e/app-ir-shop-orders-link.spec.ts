import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';
import { openCourier, openShopSettings, ordersHeading, ordersTab } from './shop-screens';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.route('**' + auditBase + '/shop/orders', (route) =>
    route.fulfill({ json: { orders: [] } }),
  );
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function openSection(page: Page, title: string) {
  await page.goto(app.url);
  await openBusinessMenu(page, title);
  await scaleAuditText(page, page.getByRole('heading', { name: title, exact: true }));
}

async function openOrders(page: Page) {
  await page.goto(app.url);
  await openBusinessMenu(page, o.title);
  await scaleAuditText(page, ordersHeading(page));
}

async function expectTarget(control: Locator) {
  const box = await control.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
}

async function pressTwice(control: Locator) {
  await control.evaluate((element: HTMLElement) => {
    element.click();
    element.click();
  });
}

const o = pl.businessMenu.orders;
const order = {
  id: 'item',
  appointmentId: 'visit',
  name: 'Szampon do włosów farbowanych',
  quantity: 2,
  totalGrosze: 4898,
  clientName: 'Ewa',
  staffName: 'Anna',
  visitDate: '2026-12-03',
  visitTime: '15:30',
  status: 'reserved',
  canHandOver: true,
  canCancel: true,
};

for (const action of ['hand-over', 'cancel'] as const) {
  test(
    'recovers the confirmed order status after losing the ' + action + ' response',
    async ({ page }) => {
      const finalStatus = action === 'hand-over' ? 'handed' : 'cancelled';
      let writes = 0;
      let verification: Route | undefined;
      const finished = { ...order, status: finalStatus, canHandOver: false, canCancel: false };
      await page.route('**/shop/reservations?status=*', (route) => {
        const open = new URL(route.request().url()).searchParams.get('status') === 'open';
        const orders = open ? (writes ? [] : [order]) : writes ? [finished] : [];
        return route.fulfill({ json: { orders, currency: 'PLN', openCount: writes ? 0 : 1 } });
      });
      const visit = '**' + auditBase + '/appointments/visit/reservations';
      await page.route(visit + '/item/' + action, (route) => {
        writes++;
        return route.abort('connectionreset');
      });
      await page.route(visit, (route) => {
        verification = route;
      });

      await openOrders(page);
      const card = page
        .getByRole('group', { name: /Ewa/ })
        .getByRole('button', { name: o.handOver });
      const handOver = button(page, o.confirmHand);
      const cancel = button(page, o.cancel);
      await expect(card).toBeVisible();
      await expectTarget(card);
      await card.click();
      await expectTarget(handOver);
      await expectTarget(cancel);
      if (action === 'cancel') {
        await cancel.click();
        await expect(page.getByRole('alert')).toHaveText(pl.shipping.confirm);
      }
      const submit = action === 'hand-over' ? handOver : cancel;
      await expectAuditTextFits(submit);
      await pressTwice(submit);
      await expect.poll(() => Boolean(verification)).toBe(true);
      if (action === 'hand-over') await expect(handOver).toBeDisabled();
      else await expect(handOver).toHaveCount(0);
      await expect(cancel).toBeDisabled();
      await verification!.fulfill({ json: { reservations: [finished], toHandGrosze: 0 } });
      await expect(page.getByRole('status')).toHaveText(o.emptyOpen);
      await expect(page.getByRole('alert')).toHaveCount(0);
      await ordersTab(page, 'given').click();
      await expect(ordersTab(page, 'given')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByText(o[finalStatus], { exact: true })).toBeVisible();
      await expect(handOver).toHaveCount(0);
      await expect(cancel).toHaveCount(0);
      expect(writes).toBe(1);
    },
  );
}

test('keeps an unconfirmed order actionable after a network error', async ({ page }) => {
  let writes = 0;
  await page.route('**/shop/reservations?status=open', (route) =>
    route.fulfill({
      json: { orders: writes < 2 ? [order] : [], currency: 'PLN', openCount: writes < 2 ? 1 : 0 },
    }),
  );
  const visit = '**' + auditBase + '/appointments/visit/reservations';
  let release!: () => void;
  const reconciliation = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(visit, async (route) => {
    await reconciliation;
    await route.fulfill({
      json: { reservations: [{ ...order, id: 'other', status: 'cancelled' }, order] },
    });
  });
  await page.route(visit + '/item/cancel', (route) =>
    ++writes === 1
      ? route.abort('connectionreset')
      : route.fulfill({ json: { reservations: [{ ...order, status: 'cancelled' }] } }),
  );
  await openOrders(page);
  await page.getByRole('group', { name: /Ewa/ }).getByRole('button').click();
  await button(page, o.cancel).click();
  await button(page, o.cancel).click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  release();
  await expect(page.getByTestId('offline-banner')).toHaveCount(0);
  await page.getByRole('group', { name: /Ewa/ }).getByRole('button').click();
  await button(page, o.cancel).click();
  await button(page, o.cancel).click();
  await expect(page.getByRole('status')).toHaveText(o.emptyOpen);
  expect(writes).toBe(2);
});

test('reports a stock refusal on the selected customer’s order', async ({ page }) => {
  const other = { ...order, id: 'other', clientName: 'Maria' };
  await page.route('**/shop/reservations?status=open', (route) =>
    route.fulfill({ json: { orders: [other, order], currency: 'PLN', openCount: 2 } }),
  );
  await page.route('**/appointments/visit/reservations/item/hand-over', (route) =>
    route.fulfill({ status: 409, json: { error: { code: 'OUT_OF_STOCK' } } }),
  );
  await openOrders(page);
  const selected = page.getByRole('group', { name: /Ewa/ });
  await selected.getByRole('button', { name: o.handOver }).click();
  await button(page, o.confirmHand).click();
  await expect(selected.getByRole('alert')).toHaveText(pl.products.outOfStock);
  await expectAuditTextFits(selected.getByRole('alert'));
  await expect(page.getByRole('group', { name: /Maria/ }).getByRole('alert')).toHaveCount(0);
});

test('keeps the delivery price through validation and a failed save, then saves once', async ({
  page,
}) => {
  const writes: unknown[] = [];
  let pending: Route | undefined;
  await page.route('**' + auditBase, (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({
        json: {
          version: 1,
          shopFulfillment: ['pickup_at_salon', 'shipping'],
          shippingPriceGrosze: 700,
        },
      });
    writes.push(route.request().postDataJSON());
    if (writes.length === 1) return route.abort('internetdisconnected');
    pending = route;
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: pl.shop.open, exact: true }).click();
  await openShopSettings(page);
  await openCourier(page);
  await scaleAuditText(
    page,
    page.getByRole('heading', { name: pl.businessMenu.shopSettings, exact: true }),
  );
  await expect(button(page, pl.shipping.title)).toHaveAttribute('aria-expanded', 'true');
  const field = page.getByRole('textbox', { name: pl.shipping.price });
  const save = button(page, pl.shipping.save);
  await expect(field).toHaveValue('7');
  await expect(save).toBeEnabled();
  await expectTarget(field);
  await expectTarget(save);
  await field.fill('');
  await save.click();
  await expect(field).toHaveAccessibleDescription('! ' + pl.shipping.invalidAmount);
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expectAuditTextFits(page.getByText('! ' + pl.shipping.invalidAmount, { exact: true }));
  expect(writes).toEqual([]);
  await field.fill('90');
  await save.click();
  await expect(field.page().getByTestId('offline-banner').getByRole('alert')).toHaveText(
    pl.offline.title,
  );
  await expect(field).toHaveValue('90');
  await pressTwice(save);
  await expect.poll(() => Boolean(pending)).toBe(true);
  await expect(save).toBeDisabled();
  await pending!.fulfill({ json: { shippingPriceGrosze: 9000, version: 2 } });
  await expect(page.getByRole('status').filter({ hasText: pl.salon.saved })).toBeVisible();
  await expect(field).toHaveValue('90');
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  expect(writes).toEqual(
    Array(2).fill({
      version: 1,
      shopFulfillment: ['pickup_at_salon', 'shipping'],
      shippingPriceGrosze: 9000,
      freeShippingFromGrosze: null,
      shippingNote: null,
    }),
  );
});

test('offers the full specialist address when sharing and copying fail, then retries', async ({
  page,
}) => {
  await openSection(page, pl.bookingLink.open);
  await page.getByRole('button', { name: pl.navigation.more, exact: true }).click();
  await button(page, 'Anna').click();
  const staff = page.getByRole('group', { name: 'Anna', exact: true });
  const share = staff.getByRole('button', { name: pl.bookingLink.staffQrShare });
  const copied: string[] = [];
  await page.exposeFunction('copySpecialist', (url: string) => {
    copied.push(url);
    if (copied.length === 1) throw new Error('Clipboard denied');
  });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'share', {
      value: async () => {
        throw new DOMException('Denied', 'NotAllowedError');
      },
    });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: Reflect.get(window, 'copySpecialist') },
    });
  });
  await expectTarget(share);
  await expectAuditTextFits(share);
  await share.click();
  await expect(staff.getByRole('status')).toHaveText(pl.bookingLink.failed);
  const address = staff.getByText(/^https?:\/\/.*\/s\/studio-dr\?utm_source=qr&staff=staff$/);
  await expectAuditTextFits(address);
  expect(await address.evaluate((el) => getComputedStyle(el).userSelect)).toBe('text');
  await share.click();
  await expect(staff.getByRole('status')).toHaveText(pl.bookingLink.copied);
  expect(copied).toEqual(Array(2).fill(await address.textContent()));
});
