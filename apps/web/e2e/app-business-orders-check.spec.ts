import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { settleName } from './visit-checkout';

const appUrl = useAuditPreview();
const date = '2026-12-15';
const visit = {
  id: 'visit',
  date,
  time: '12:00',
  start: date + 'T11:00:00Z',
  end: date + 'T11:30:00Z',
  status: 'completed',
  version: 1,
  durationMinutes: 30,
  paidAt: null,
  priceGrosze: 8000,
  tipGrosze: 0,
  staff: { id: 'staff', displayName: 'Anna' },
  customer: { id: 'ewa', name: 'Ewa' },
  service: { id: 'cut', name: 'Strzyżenie' },
};
const visitPath = auditBase + '/appointments/visit';
const order = {
  id: 'item',
  appointmentId: visit.id,
  name: 'Szampon do włosów farbowanych',
  quantity: 2,
  totalGrosze: 4898,
  clientName: visit.customer.name,
  staffName: visit.staff.displayName,
  visitDate: date,
  visitTime: visit.time,
};

async function mockVisit(page: Page) {
  await page.clock.setFixedTime(new Date(date + 'T14:00:00Z'));
  const location = { id: 'loc', name: 'Studio DR', timezone: 'Europe/Warsaw', currency: 'PLN' };
  const reads: Record<string, unknown> = {
    [auditBase + '/calendar']: { from: date, location, staff: [], appointments: [visit] },
    [auditBase + '/waitlist']: { items: [] },
    [auditBase + '/products']: { products: [], sold30Days: [] },
    [visitPath]: visit,
    [visitPath + '/photos']: { items: [] },
    [visitPath + '/coupons']: { tier: null, applied: [], available: [] },
    [visitPath + '/products']: { sales: [], totalGrosze: 0 },
    [visitPath + '/gift-voucher-payments']: { totalGrosze: 0, payments: [] },
  };
  await page.route('**' + auditBase + '/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return path in reads ? route.fulfill({ json: reads[path] }) : route.fallback();
  });
}

async function checkLayout(scope: Locator) {
  await expect(scope).not.toContainText('undefined');
  await expectAuditTextFits(scope);
  for (const button of await scope.getByRole('button').all()) {
    await expect(button).toHaveAccessibleName(/\S/);
    const box = await button.boundingBox();
    // Sub-pixel layout gives 43.99997 for a 44 px control.
    expect(Math.round((box?.width ?? 0) * 100) / 100).toBeGreaterThanOrEqual(44);
    expect(Math.round((box?.height ?? 0) * 100) / 100).toBeGreaterThanOrEqual(44);
  }
}

for (const locale of ['pl', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(locale + ' at ' + width + 'px with 130% text', () => {
      test.use({ viewport: { width, height: 844 }, isMobile: true, locale });
      const t = DICTIONARIES[locale];
      const o = t.businessMenu.orders;
      for (const role of ['owner', 'staff'] as const) {
        test(role + ' hands over a reservation on a visit', async ({ page }) => {
          await installAuditSession(page, role);
          await mockVisit(page);
          const path = '**' + visitPath + '/reservations';
          let reserved = false;
          await page.route(path, (route) =>
            route.fulfill({
              json: {
                reservations: reserved ? [{ ...order, status: 'reserved' }] : [],
                toHandGrosze: reserved ? order.totalGrosze : 0,
              },
            }),
          );
          await page.route(path + '/item/hand-over', (route) => {
            expect(route.request().method()).toBe('POST');
            return route.fulfill({
              json: { reservations: [{ ...order, status: 'handed' }], toHandGrosze: 0 },
            });
          });
          await page.goto(appUrl());
          const open = page.getByRole('button', { name: /Ewa.*Strzyżenie/ });
          const response = page.waitForResponse(path);
          await open.click();
          await (await response).finished();
          await enlargeText(page.getByRole('heading', { name: '12:00–12:30' }), width);
          const section = page.getByTestId('visit-to-hand');
          await expect(section).toHaveCount(0);
          await page.getByRole('button', { name: t.visit.back, exact: true }).click();
          reserved = true;
          await open.click();
          const give = section.getByRole('button', {
            name: fill(t.products.toHandGiveFor, { name: order.name }),
            exact: true,
          });
          await expect(give).toBeVisible();
          await checkLayout(section);
          await give.click();
          const sheet = page.getByTestId('order-sheet');
          await checkLayout(sheet);
          await sheet
            .getByRole('button', { name: t.businessMenu.orders.confirmHand, exact: true })
            .click();
          await expect(section.getByText(t.products.toHandHanded, { exact: true })).toBeVisible();
          await expect(give).toHaveCount(0);
          await checkLayout(section);
        });

        test(role + ' retries shop orders and hands over an order', async ({ page }) => {
          await installAuditSession(page, role, { manageShop: true });
          let status: 'reserved' | 'handed' = 'reserved';
          let failRead = true;
          await page.route('**' + auditBase + '/shop/reservations?*', (route) => {
            if (failRead) return route.fulfill({ status: 500, json: { code: 'INTERNAL_ERROR' } });
            const open = new URL(route.request().url()).searchParams.get('status') === 'open';
            const waiting = status === 'reserved';
            return route.fulfill({
              json: {
                currency: 'PLN',
                openCount: Number(waiting),
                orders:
                  open === waiting
                    ? [
                        {
                          ...order,
                          status,
                          canHandOver: waiting,
                          canCancel: waiting,
                          saleStaffId: 'ilya',
                          saleStaffName: 'Ilya',
                          ...(role === 'owner' ? { earnsProductCommission: true } : {}),
                        },
                      ]
                    : [],
              },
            });
          });
          await page.route('**' + visitPath + '/reservations/item/hand-over', (route) => {
            expect(route.request().method()).toBe('POST');
            status = 'handed';
            return route.fulfill({
              json: { reservations: [{ ...order, status }], toHandGrosze: 0 },
            });
          });
          await page.goto(appUrl());
          await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          await button(o.title).click();
          const heading = page.getByRole('heading', { name: o.title, exact: true });
          await enlargeText(heading, width);
          const screen = heading.locator('..');
          const alert = screen.getByRole('alert');
          await expect(alert).toHaveCount(1);
          await expect(alert).toHaveText(t.error.generic);
          await expect(screen.getByText(t.error.generic, { exact: true })).toHaveCount(1);
          await checkLayout(screen);
          failRead = false;
          await button(t.day.refresh).click();
          const row = screen.getByRole('group', { name: /Ewa/ });
          await expect(row.getByText(order.clientName, { exact: true })).toBeVisible();
          await expect(alert).toHaveCount(0);
          await checkLayout(screen);
          await row.getByRole('button', { name: o.handOver }).click();
          const sheet = page.getByTestId('order-sheet');
          await expect(sheet).toContainText(o.visitPayment);
          await expect(sheet).toContainText('Ilya');
          await expect(sheet.getByRole('button', { name: o.sale + ' · Ilya' })).toHaveCount(
            role === 'owner' ? 1 : 0,
          );
          const commission = fill(o.commission, { name: 'Ilya' });
          if (role === 'owner') await expect(sheet).toContainText(commission);
          else await expect(sheet).not.toContainText(commission);
          await button(o.confirmHand).click();
          await expect(screen.getByRole('status')).toHaveText(o.emptyOpen);
          await checkLayout(screen);
          await button(o.tabDone).click();
          await expect(row.getByText(o.handed, { exact: true })).toBeVisible();
          await expect(row.getByRole('button', { name: o.handOver })).toHaveCount(0);
          await checkLayout(screen);
        });
      }
    });
  }
}

test.describe('V15 sale attribution', () => {
  test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'ru' });
  const t = DICTIONARIES.ru;
  const o = t.businessMenu.orders;
  const recommendation = {
    saleStaffId: 'ilya',
    saleStaffName: 'Ilya',
    earnsProductCommission: true,
  };
  const team = [
    { staffId: 'anna', displayName: 'Anna', active: true, productCommissionPercent: 0 },
    { staffId: 'ilya', displayName: 'Ilya', active: true, productCommissionPercent: 10 },
    { staffId: 'old', displayName: 'Inactive', active: false, productCommissionPercent: 10 },
    { staffId: 'nazar', displayName: 'Nazar', active: true, productCommissionPercent: 5 },
  ];
  const sold = {
    ...order,
    id: 'sale',
    productId: null,
    unitPriceGrosze: 2449,
    saleStaffName: 'Nazar',
    saleStaffId: 'nazar',
    earnsProductCommission: true,
  };
  const unassigned = {
    ...sold,
    saleStaffId: null,
    saleStaffName: null,
    earnsProductCommission: false,
  };
  const saleUrl = '**' + visitPath + '/products/sale';
  test('owner searches both groups, keeps the bill and changes the credited specialist before and after handover', async ({
    page,
  }) => {
    await installAuditSession(page, 'owner');
    await mockVisit(page);
    const writes: unknown[] = [];
    const row = {
      ...order,
      ...recommendation,
      status: 'reserved',
      canHandOver: true,
      canCancel: true,
    };
    await page.route('**' + auditBase + '/reports/commissions', (r) =>
      r.fulfill({ json: { staff: team } }),
    );
    await page.route('**' + auditBase + '/shop/orders', (r) =>
      r.fulfill({
        json: {
          orders: [
            {
              id: 'abc12345',
              name: 'Marek Demo',
              status: 'new',
              pickupAt: date + 'T13:00:00Z',
              pickupTimezone: 'Europe/Warsaw',
              items: [{ name: 'Puder', quantity: 1 }],
              currency: 'PLN',
              totalGrosze: 3290,
            },
          ],
        },
      }),
    );
    await page.route('**' + auditBase + '/shop/reservations?*', (r) =>
      r.fulfill({
        json: {
          currency: 'PLN',
          openCount: writes.length ? 0 : 1,
          orders: r.request().url().endsWith('=open')
            ? [row]
            : [
                {
                  ...row,
                  status: 'handed',
                  saleId: 'sale',
                  saleStaffId: 'nazar',
                  saleStaffName: 'Nazar',
                  updatedAt: date + 'T14:00:00Z',
                },
                {
                  ...row,
                  id: 'cancelled',
                  status: 'cancelled',
                  updatedAt: '2026-12-10T12:00:00Z',
                  clientName: 'Ola',
                },
              ],
        },
      }),
    );
    await page.route('**' + visitPath + '/reservations/item/hand-over', (r) => {
      writes.push(r.request().postDataJSON());
      return r.fulfill({ json: { reservations: [{ ...row, status: 'handed' }], toHandGrosze: 0 } });
    });
    await page.route(saleUrl, (r) => {
      expect(r.request().method()).toBe('PATCH');
      writes.push(r.request().postDataJSON());
      return r.fulfill({ json: { sales: [unassigned], totalGrosze: sold.totalGrosze } });
    });
    await page.goto(appUrl());
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
    await button(o.title).click();
    const sheet = page.getByTestId('order-sheet');
    const card = page.getByRole('group', { name: /Ewa/ });
    const shop = page.getByRole('group', { name: /Marek/ });
    await expect(button(o.handOver + ' · 2')).toBeVisible();
    await expect(page.getByRole('heading', { name: o.forVisit })).toBeVisible();
    await expect(page.getByRole('heading', { name: o.fromShop })).toBeVisible();
    await expect(card).toContainText('Ilya');
    await expect(shop).toContainText('14:00');
    const search = page.getByRole('textbox', { name: o.search });
    await search.fill('marek');
    await expect(card).toHaveCount(0);
    await shop.getByRole('button').click();
    await expect(sheet).toContainText(o.shopPayment);
    await expect(sheet).not.toContainText(o.sale);
    await sheet.getByRole('button', { name: t.shipping.back }).click();
    await search.fill('EWA');
    await expect(shop).toHaveCount(0);
    await card.getByRole('button').click();
    await expect(sheet).toContainText(fill(o.commission, { name: 'Ilya' }));
    await expect(sheet).toContainText('12:00');
    await button(o.sale + ' · Ilya').click();
    await expect(sheet.getByRole('heading')).toHaveText(o.whose);
    await expect(sheet.getByRole('radio').first()).toHaveAccessibleName(/Ilya/);
    await expect(sheet.getByRole('radio', { name: /Inactive/ })).toHaveCount(0);
    await sheet.getByRole('radio', { name: /Anna/ }).click();
    await sheet.getByRole('button', { name: o.tabDone }).click();
    await expect(sheet).not.toContainText(fill(o.commission, { name: 'Anna' }));
    await button(o.sale + ' · Anna').click();
    await sheet.getByRole('radio', { name: 'Nazar' }).click();
    await sheet.getByRole('button', { name: o.tabDone }).click();
    await expect(sheet).toContainText(fill(o.commission, { name: 'Nazar' }));
    await expect(sheet).toContainText(/48[,.]98/);
    expect(writes).toEqual([]);
    await button(o.confirmHand).click();
    await expect(card).toHaveCount(0);
    await expect(button(o.handOver + ' · 1')).toBeVisible();
    expect(writes).toEqual([{ saleStaffId: 'nazar' }]);
    await button(o.tabDone).click();
    await expect(page.getByRole('heading', { name: t.day.today })).toBeVisible();
    await expect(page.getByRole('heading', { name: '10 декабря' })).toBeVisible();
    await expect(card).toContainText(o.handed);
    await card.getByRole('button').click();
    await button(o.sale + ' · Nazar').click();
    await sheet.getByRole('radio', { name: /Без мастера/ }).click();
    await sheet.getByRole('button', { name: o.tabDone }).click();
    await expect(button(o.sale + ' · ' + o.withoutStaff)).toBeVisible();
    await expect(sheet).toContainText(/48[,.]98/);
    expect(writes).toEqual([{ saleStaffId: 'nazar' }, { saleStaffId: null }]);
  });
  test('owner can reassign a sold product on the visit without adding a second sale', async ({
    page,
  }) => {
    await installAuditSession(page, 'owner');
    await mockVisit(page);
    await page.route('**' + auditBase + '/reports/commissions', (r) =>
      r.fulfill({ json: { staff: team } }),
    );
    await page.route('**' + visitPath + '/reservations', (r) =>
      r.fulfill({ json: { reservations: [], toHandGrosze: 0 } }),
    );
    await page.route('**' + visitPath + '/products', (r) =>
      r.fulfill({ json: { sales: [unassigned], totalGrosze: sold.totalGrosze } }),
    );
    const writes: unknown[] = [];
    await page.route(saleUrl, (r) => {
      expect(r.request().method()).toBe('PATCH');
      writes.push(r.request().postDataJSON());
      return r.fulfill({ json: { sales: [sold], totalGrosze: sold.totalGrosze } });
    });
    await page.goto(appUrl());
    await page.getByRole('button', { name: /Ewa.*Strzyżenie/ }).click();
    await page.getByRole('button', { name: settleName('ru') }).click();
    await page.getByRole('button', { name: t.checkout.add, exact: true }).click();
    const sales = page.getByTestId('visit-products');
    await sales.getByRole('button', { name: o.sale + ' · ' + o.withoutStaff }).click();
    await page.getByRole('radio', { name: 'Nazar' }).click();
    await page.getByTestId('order-sheet').getByRole('button', { name: o.tabDone }).click();
    await expect(sales.getByRole('button', { name: o.sale + ' · Nazar' })).toBeVisible();
    await expect(sales.getByText(order.name + ' × 2', { exact: true })).toHaveCount(1);
    expect(writes).toEqual([{ saleStaffId: 'nazar' }]);
  });

  // Only the content may change: iOS does not present a second native window while
  // the first one is being dismissed.
  const mark = (sheet: Locator) =>
    sheet.evaluate((node) => node.setAttribute('data-window', 'first'));
  const sameWindow = async (page: Page) => {
    await expect(page.getByTestId('order-sheet')).toHaveCount(1);
    await expect(page.getByTestId('order-sheet')).toHaveAttribute('data-window', 'first');
  };
  async function openOrders(
    page: Page,
    rows: { open?: unknown[]; done?: unknown[]; shop?: unknown[] },
  ) {
    await installAuditSession(page, 'owner');
    await mockVisit(page);
    await page.route('**' + auditBase + '/reports/commissions', (r) =>
      r.fulfill({ json: { staff: team } }),
    );
    await page.route('**' + auditBase + '/shop/orders', (r) =>
      r.fulfill({ json: { orders: rows.shop ?? [] } }),
    );
    await page.route('**' + auditBase + '/shop/reservations?*', (r) => {
      const orders = (r.request().url().endsWith('=open') ? rows.open : rows.done) ?? [];
      return r.fulfill({
        json: { currency: 'PLN', openCount: rows.open?.length ?? 0, orders },
      });
    });
    await page.goto(appUrl());
    await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
    await page.getByRole('button', { name: o.title, exact: true }).click();
  }
  const waiting = {
    ...order,
    ...recommendation,
    staffId: 'anna',
    status: 'reserved',
    canHandOver: true,
    canCancel: true,
  };
  const handed = {
    ...sold,
    id: 'handed',
    saleId: 'sale',
    staffId: 'anna',
    status: 'handed',
    updatedAt: date + 'T13:00:00Z',
  };
  const saleButton = (page: Page, name: string) =>
    page.getByRole('button', { name: o.sale + ' · ' + name, exact: true });

  test('keeps one window from the handover to the specialist picker and back, and reopens the card', async ({
    page,
  }) => {
    await openOrders(page, { open: [waiting] });
    const sheet = page.getByTestId('order-sheet');
    const back = sheet.getByRole('button', { name: t.shipping.back, exact: true });
    const card = page.getByRole('group', { name: /Ewa/ }).getByRole('button');
    await card.click();
    await mark(sheet);
    await saleButton(page, 'Ilya').click();
    await expect(sheet.getByRole('heading')).toHaveText(o.whose);
    await sameWindow(page);
    await sheet.getByRole('radio', { name: 'Nazar' }).click();
    await sheet.getByRole('button', { name: o.tabDone }).click();
    await expect(sheet.getByRole('heading')).toHaveText(o.handTitle);
    await sameWindow(page);
    await saleButton(page, 'Nazar').click();
    await expect(sheet.getByRole('radio', { name: 'Nazar' })).toBeVisible();
    // Closing the picker goes back to the order, not out of it.
    await back.click();
    await expect(sheet.getByRole('heading')).toHaveText(o.handTitle);
    await sameWindow(page);
    await back.click();
    await expect(sheet).toHaveCount(0);
    await card.click();
    await expect(sheet.getByRole('heading')).toHaveText(o.handTitle);
    await expect(saleButton(page, 'Ilya')).toBeVisible();
  });

  test('keeps one window for a finished sale and shows what the server saved after a lost response', async ({
    page,
  }) => {
    let saved: object = sold;
    let store = true;
    let writes = 0;
    await openOrders(page, { done: [handed] });
    await page.route(saleUrl, (r) => {
      writes++;
      if (store) saved = unassigned;
      return r.abort();
    });
    await page.route('**' + visitPath + '/products', (r) =>
      r.fulfill({ json: { sales: [saved], totalGrosze: sold.totalGrosze } }),
    );
    await page.getByRole('button', { name: o.tabDone, exact: true }).click();
    const card = page.getByRole('group', { name: /Ewa/ }).getByRole('button');
    await card.click();
    const sheet = page.getByTestId('order-sheet');
    await mark(sheet);
    await saleButton(page, 'Nazar').click();
    await expect(sheet.getByRole('heading')).toHaveText(o.whose);
    await sameWindow(page);
    await sheet.getByRole('radio', { name: /Без мастера/ }).click();
    await sheet.getByRole('button', { name: o.tabDone }).click();
    // The change was saved although its response was lost.
    await expect(saleButton(page, o.withoutStaff)).toBeVisible();
    await expect(sheet.getByRole('alert')).toHaveCount(0);
    await sameWindow(page);

    // The next one never reached the server.
    store = false;
    await saleButton(page, o.withoutStaff).click();
    await sheet.getByRole('radio', { name: 'Ilya' }).click();
    await sheet.getByRole('button', { name: o.tabDone }).click();
    await expect(sheet.getByRole('alert')).toBeVisible();
    await expect(saleButton(page, o.withoutStaff)).toBeVisible();
    await sameWindow(page);
    expect(writes).toBe(2);
    await sheet.getByRole('button', { name: t.shipping.back, exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await card.click();
    await expect(sheet.getByRole('heading')).toHaveText(o.handed);
  });

  test('recognizes the specialist of the visit by id when two share a name', async ({ page }) => {
    await openOrders(page, { open: [waiting] });
    await page.route('**' + auditBase + '/reports/commissions', (r) =>
      r.fulfill({ json: { staff: [{ ...team[3], displayName: 'Anna' }, ...team.slice(0, 2)] } }),
    );
    await page.getByRole('group', { name: /Ewa/ }).getByRole('button').click();
    await saleButton(page, 'Ilya').click();
    const picker = page.getByTestId('order-sheet');
    await expect(picker.getByRole('radio', { name: 'Anna' })).toHaveCount(2);
    await expect(picker.getByRole('radio', { name: 'Anna', exact: true })).toHaveCount(1);
    await expect(
      picker.getByRole('radio', { name: 'Anna · ' + o.visitStaff, exact: true }),
    ).toHaveCount(1);
  });

  test('files finished shop orders under the day they ended and takes pictures from the order', async ({
    page,
  }) => {
    const shopOrder = (id: string, name: string, more: object) => ({
      id,
      name,
      createdAt: '2026-12-10T10:00:00Z',
      pickupAt: '2026-12-12T13:00:00Z',
      pickupTimezone: 'Europe/Warsaw',
      deliveredAt: null,
      cancelledAt: null,
      items: [{ productId: 'puder', name: 'Puder', quantity: 1, photoId: 'puder-photo' }],
      currency: 'PLN',
      totalGrosze: 3290,
      ...more,
    });
    const reads: string[] = [];
    page.on('request', (r) => reads.push(new URL(r.url()).pathname));
    await page.route('**/v1/public/photos/*', (r) => r.fulfill({ status: 404 }));
    await openOrders(page, {
      shop: [
        shopOrder('aaaaaaaa', 'Waiting', { status: 'accepted' }),
        // Just past midnight in the salon, still the day before in UTC.
        shopOrder('bbbbbbbb', 'Handed', {
          status: 'delivered',
          deliveredAt: '2026-12-14T23:30:00Z',
        }),
        shopOrder('cccccccc', 'Returned', {
          status: 'cancelled',
          cancelledAt: '2026-12-13T09:00:00Z',
        }),
        shopOrder('dddddddd', 'Old', { status: 'cancelled' }),
      ],
    });
    await expect(page.getByRole('group', { name: /Waiting/ })).toBeVisible();
    await expect.poll(() => reads).toContain('/v1/public/photos/puder-photo');
    expect(reads.filter((path) => path.startsWith(auditBase + '/products'))).toEqual([]);
    await page.getByRole('button', { name: o.tabDone, exact: true }).click();
    for (const [day, name] of [
      [t.day.today, 'Handed'],
      ['13 декабря', 'Returned'],
      ['10 декабря', 'Old'],
    ] as const) {
      const heading = page.getByRole('heading', { name: day, exact: true });
      const group = heading.locator('..').getByRole('group');
      await expect(group).toHaveCount(1);
      await expect(group).toHaveAccessibleName(new RegExp(name));
    }
  });
});
