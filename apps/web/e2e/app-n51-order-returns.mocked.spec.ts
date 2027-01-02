import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { orderReturnWords } from '../../mobile-business/src/orderReturnWords';
import {
  auditBase,
  installAuditSession,
  openAuditSalon,
  scaleAuditText,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';
import { ordersHeading, ordersTab } from './shop-screens';

const w = orderReturnWords.pl;
const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 1100 }, isMobile: true, hasTouch: true });

const ORDER = 'abcd1234-0000-4000-8000-000000000051';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date());
const daysFrom = (date: string, days: number) =>
  new Date(Date.parse(date + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);

async function open(
  page: Page,
  change: { claim?: object; order?: object; phone?: string | null } = {},
  role: 'owner' | 'staff' = 'owner',
  permissions = {},
) {
  await installAuditSession(page, role, permissions);
  const order = {
    orderId: ORDER,
    status: 'delivered',
    currency: 'PLN',
    shippingGrosze: 1500,
    canCancel: false,
    canWithdraw: false,
    canComplain: false,
    timezone: 'Europe/Warsaw',
    withdrawalThrough: daysFrom(today(), 13),
    items: [
      {
        orderItemId: 'a',
        name: 'Serum do włosów',
        quantity: 2,
        unitPriceGrosze: 7900,
        remaining: 0,
      },
      { orderItemId: 'b', name: 'Szampon', quantity: 1, unitPriceGrosze: 4900, remaining: 1 },
    ],
    ...change.order,
    returns: [
      {
        id: 'claim',
        orderId: ORDER,
        kind: 'damaged',
        status: 'submitted',
        description: 'Pęknięta butelka',
        rejectionReason: null,
        submittedAt: '2027-01-01T10:00:00Z',
        acceptedAt: null,
        receivedAt: null,
        rejectedAt: null,
        refundDate: null as string | null,
        refundGrosze: null as number | null,
        photoSlots: [1],
        items: [{ orderItemId: 'a', quantity: 2, resellable: null }],
        ...change.claim,
      },
    ],
  };
  const sent: Record<string, unknown>[] = [];
  const server = { refuse: false, reads: 0, sent };
  await page.route('**' + auditBase + '/shop/returns', (r) => {
    server.reads++;
    return r.fulfill({ json: { orders: [order] } });
  });
  await page.route('**' + auditBase + '/shop/orders', (r) =>
    r.fulfill({
      json: {
        orders: [
          {
            id: ORDER,
            status: order.status,
            name: 'Jan Nowak',
            phone: change.phone === undefined ? '+48600100200' : change.phone,
            email: null,
            items: [{ name: 'Serum do włosów', quantity: 2 }],
            totalGrosze: 22200,
            currency: 'PLN',
            createdAt: '2026-12-29T10:00:00Z',
            deliveredAt: '2026-12-30T10:00:00Z',
          },
        ],
      },
    }),
  );
  await page.route('**' + auditBase + `/shop/orders/${ORDER}/returns/claim/status`, (r) => {
    const body = r.request().postDataJSON();
    sent.push(body);
    const claim = order.returns[0]!;
    if (server.refuse) {
      // Someone else has decided meanwhile.
      claim.status = 'rejected';
      return r.fulfill({ status: 409, json: { error: { code: 'INVALID_RETURN' } } });
    }
    Object.assign(claim, body);
    return r.fulfill({ json: claim });
  });
  await page.route('**' + auditBase + `/shop/orders/${ORDER}/returns/claim/photos/1`, (r) =>
    r.request().headers().authorization
      ? r.fulfill({ contentType: 'image/png', body: PNG })
      : r.fulfill({ status: 401, json: {} }),
  );
  await page.route('**' + auditBase + '/shop/reservations?*', (r) =>
    r.fulfill({ json: { currency: 'PLN', orders: [], openCount: 0 } }),
  );
  await openAuditSalon(page, url());
  // Who only hands over has the orders in the tabs, without the shop.
  if (role === 'staff' && !('manageShop' in permissions))
    await page.getByRole('tab', { name: pl.businessMenu.orders.title, exact: true }).click();
  else await openBusinessMenu(page, pl.businessMenu.orders.title);
  return server;
}
const card = (page: Page) => page.getByRole('group', { name: w.damaged + ' · #ABCD1234' });

test('from the request to the money: one tap, pieces for sale, the sum and the day', async ({
  page,
}, info) => {
  const server = await open(page);
  const row = card(page);
  await expect(row).toContainText('Jan Nowak · +48600100200');
  await expect(row).toContainText('Serum do włosów × 2');
  await expect(row).toContainText('Pęknięta butelka');
  const photo = row.getByLabel('Zdjęcie 1');
  await expect(photo.locator('img')).toHaveAttribute('src', /^data:image\/png/);
  await page.screenshot({ path: info.outputPath('request.png') });
  await photo.click();
  await expect.poll(async () => (await photo.boundingBox())!.width).toBeGreaterThan(200);
  await photo.click();

  const button = (name: string) => row.getByRole('button', { name, exact: true });
  await button(w.accept).dblclick();
  await expect(row.getByText(w.accepted)).toBeVisible();
  await button(w.arrived).click();
  await button(w.more + ': Serum do włosów').click();
  await expect(row.getByText('1 / 2')).toBeVisible();
  await button(w.arrived).click();
  await expect(row.getByText(w.received)).toBeVisible();

  await button(w.refund).click();
  const amount = row.getByLabel(w.amount, { exact: true });
  // Only a part of the order: the products without the delivery.
  await expect(amount).toHaveValue('158');
  await amount.fill('200');
  await button(w.refund).click();
  await expect(row.getByRole('alert')).toContainText(/Podaj kwotę do 173/);
  await amount.fill('158');
  await expect(button(w.later)).toBeDisabled();
  await button(w.earlier).click();
  // Not before the day the parcel came.
  await expect(button(w.earlier)).toBeDisabled();
  await page.screenshot({ path: info.outputPath('refund.png') });
  await button(w.refund).click();
  await expect(row).toHaveCount(0);
  expect(server.sent).toEqual([
    { status: 'accepted' },
    { status: 'received', resellable: [{ orderItemId: 'a', quantity: 1 }] },
    { status: 'refunded', refundDate: daysFrom(today(), -1), refundGrosze: 15800 },
  ]);
  await ordersTab(page, 'given').click();
  await expect(card(page)).toContainText(/Oddano 158\s?zł/);
});

test('a refusal needs a reason; a decision made elsewhere is shown', async ({ page }) => {
  const server = await open(page);
  const row = card(page);
  const button = (name: string) => row.getByRole('button', { name, exact: true });
  await button(w.reject).click();
  await button(w.reject).click();
  await expect(row.getByRole('alert')).toContainText(pl.day.tillMoveReasonRequired);
  expect(server.sent).toHaveLength(0);
  await row.getByLabel(w.reason, { exact: true }).fill('  Butelka jest cała ');
  server.refuse = true;
  await button(w.reject).click();
  await expect(row).toHaveCount(0);
  expect(server.sent).toEqual([{ status: 'rejected', rejectionReason: 'Butelka jest cała' }]);
  expect(server.reads).toBeGreaterThan(1);
});

test('a refused parcel was not paid for: no money, no contacts without the right, large text', async ({
  page,
}) => {
  await open(
    page,
    {
      order: { status: 'shipped', withdrawalThrough: null },
      claim: { status: 'accepted' },
      phone: null,
    },
    'staff',
    { manageShop: true },
  );
  await scaleAuditText(page, ordersHeading(page));
  const row = card(page);
  await expect(row).toContainText('#ABCD1234 · Jan Nowak');
  await expect(row).not.toContainText('+48');
  const arrived = row.getByRole('button', { name: w.arrived, exact: true });
  await arrived.click();
  await arrived.click();
  // It ends here: the finished ones are in the other tab.
  await expect(row).toHaveCount(0);
  await ordersTab(page, 'given').click();
  await expect(card(page)).toContainText(w.unpaid);
  await expect(card(page).getByRole('button', { name: w.refund, exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('without the right to the shop the returns are not even asked for', async ({ page }) => {
  const server = await open(page, {}, 'staff', { frontDesk: true });
  await expect(ordersHeading(page)).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  expect(server.reads).toBe(0);
});
