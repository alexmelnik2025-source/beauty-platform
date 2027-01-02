import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { orderReturnWords } from '../../mobile-client/src/screens/orderReturnWords';
import { enlargeText } from './app-audit-client-fixture';
import { mockClientMarket, recentMarketSalons } from './market-fixture';
import { serveApp } from './mobile-app';

const w = orderReturnWords.pl;
const ORDER = '0f0f0f0f-0000-4000-8000-000000000050';
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 800 }, isMobile: true, hasTouch: true });

const items = [
  { orderItemId: 'item-1', name: 'Serum do włosów', quantity: 2, unitPriceGrosze: 7900 },
  { orderItemId: 'item-2', name: 'Szampon', quantity: 1, unitPriceGrosze: 4900 },
];
type Claim = Record<string, unknown> & {
  id: string;
  items: { orderItemId: string; quantity: number }[];
};

/** The server of N49 in small: one courier order of a signed-in buyer. */
async function open(
  page: Page,
  first: { status: string; through?: string; canWithdraw?: boolean },
) {
  const order = {
    id: ORDER,
    salonName: 'Studio L',
    salonSlug: 'studio',
    salonAddress: 'Prosta 1, Warszawa',
    status: first.status,
    currency: 'PLN',
    items: items.map(({ orderItemId, ...item }) => ({ ...item, productId: orderItemId })),
    totalGrosze: 22200,
    shippingGrosze: 1500,
    street: 'Polna 2',
    postalCode: '00-001',
    city: 'Warszawa',
    country: 'PL',
  };
  const claims: Claim[] = [];
  const posts: Record<string, unknown>[] = [];
  const photos: string[] = [];
  const server = { dropNext: false, photoStatus: 204, order, claims, posts, photos };
  const answer = () => {
    const used = (id: string) =>
      claims
        .flatMap((c) => c.items)
        .reduce((n, i) => n + (i.orderItemId === id ? i.quantity : 0), 0);
    const left = items.map((i) => ({ ...i, remaining: i.quantity - used(i.orderItemId) }));
    const open =
      ['shipped', 'delivered'].includes(order.status) && left.some((i) => i.remaining > 0);
    return {
      orderId: ORDER,
      status: order.status,
      currency: 'PLN',
      shippingGrosze: 1500,
      canCancel: ['new', 'accepted'].includes(order.status),
      canComplain: open,
      canWithdraw: open && first.canWithdraw !== false,
      timezone: 'Europe/Warsaw',
      withdrawalThrough: first.through ?? null,
      items: left,
      returns: claims,
    };
  };
  await recentMarketSalons(page, { slug: 'studio', name: 'Studio L' });
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'n50'));
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await mockClientMarket(page, 'n50');
  const person = { email: 'jan@example.test', locale: 'pl', name: 'Jan Nowak', phone: null };
  for (const path of ['me', 'me/contact'])
    await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: person }));
  for (const path of ['favorites', 'appointments?*', 'waitlist'])
    await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: { items: [] } }));
  await page.route('**/v1/client/shop/orders', (r) => r.fulfill({ json: { orders: [order] } }));
  await page.route(`**/v1/client/shop/orders/${ORDER}/cancel`, (r) => {
    order.status = 'cancelled';
    return r.fulfill({ json: answer() });
  });
  await page.route(`**/v1/client/shop/orders/${ORDER}/returns`, (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: answer() });
    const body = r.request().postDataJSON();
    posts.push(body);
    let claim = claims.find((c) => c.requestId === body.requestId);
    if (!claim) {
      claim = {
        description: null,
        ...body,
        id: 'claim-' + (claims.length + 1),
        orderId: ORDER,
        status: 'submitted',
        rejectionReason: null,
        refundGrosze: null,
        refundDate: null,
        photoSlots: [],
      } as Claim;
      claims.push(claim);
    }
    if (server.dropNext) {
      server.dropNext = false;
      return r.abort('connectionreset');
    }
    return r.fulfill({ status: 201, json: claim });
  });
  await page.route(`**/v1/client/shop/orders/${ORDER}/returns/*/photos/*`, (r) => {
    photos.push(r.request().url().split('/').pop()! + ' ' + r.request().headers()['content-type']);
    if (server.photoStatus !== 204) {
      const status = server.photoStatus;
      server.photoStatus = 204;
      return r.fulfill({ status, json: { error: { code: 'PHOTO_TOO_LARGE' } } });
    }
    (claims[0]!.photoSlots as number[]).push(claims.length);
    return r.fulfill({ status: 204 });
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: 'Market', exact: true }).click();
  await page
    .getByRole('button', { name: new RegExp('^' + visitCopy.pl.ordersTab + ' \\(') })
    .click();
  await page.getByRole('button', { name: /^Studio L, / }).click();
  return server;
}
const fits = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);

test('an order that is not sent yet is cancelled without a reason', async ({ page }) => {
  await open(page, { status: 'accepted' });
  await page.getByRole('button', { name: w.open, exact: true }).click();
  await expect(page.getByText(w.notSent)).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(0);
  await page.getByRole('button', { name: w.cancel, exact: true }).click();
  await expect(page.getByText(w.cancelled)).toBeVisible();
  await expect(page.getByRole('button', { name: w.cancel, exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: w.back, exact: true }).click();
  await expect(page.getByText(pl.shipping.cancelled, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: w.open, exact: true })).toHaveCount(0);
});

test('withdraw: the deadline, the steps, a part of the order and one claim after a lost answer', async ({
  page,
}, info) => {
  const server = await open(page, { status: 'delivered', through: '2027-01-12' });
  const orders = page.getByRole('button', { name: '‹ ' + visitCopy.pl.ordersTab, exact: true });
  await expect(orders).toBeVisible();
  await page.getByRole('button', { name: w.open, exact: true }).click();
  // One way back at a time.
  await expect(orders).toHaveCount(0);
  await expect(page.getByRole('radio')).toHaveCount(4);
  const submit = page.getByRole('button', { name: w.withdraw, exact: true });
  await expect(submit).toBeDisabled();
  await page.screenshot({ path: info.outputPath('return.png'), fullPage: true });
  const give = page.getByRole('radio', { name: w.give + ', do 12 stycznia, bez podawania powodu' });
  await give.click();
  await expect(give).toBeChecked();
  for (const text of [w.send, w.bring, w.money, w.hygiene])
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  await expect(page.getByText('Studio L · do 14 dni')).toBeVisible();
  await page.getByRole('button', { name: w.fewer + ': Szampon' }).click();
  await page.getByRole('button', { name: w.fewer + ': Serum do włosów' }).click();
  await page.screenshot({ path: info.outputPath('return-chosen.png'), fullPage: true });
  server.dropNext = true;
  await submit.click();
  await expect(page.getByRole('alert')).toContainText(pl.error.network);
  await submit.click();
  await expect(page.getByText(w.waiting)).toBeVisible();
  await expect(page.getByText('Serum do włosów × 1')).toBeVisible();
  expect(server.claims).toHaveLength(1);
  expect(server.posts).toHaveLength(2);
  expect(server.posts[1]).toEqual(server.posts[0]);
  expect(server.posts[0]).toMatchObject({
    kind: 'withdrawal',
    items: [{ orderItemId: 'item-1', quantity: 1 }],
  });
  expect(server.posts[0]!.requestId).toMatch(/^[0-9a-f-]{36}$/);
  await page.screenshot({ path: info.outputPath('return-sent.png'), fullPage: true });
});

test('a damaged product needs words; a photo that fails is added again from the claim', async ({
  page,
}) => {
  // After the deadline only complaints are left.
  const server = await open(page, {
    status: 'delivered',
    through: '2027-01-01',
    canWithdraw: false,
  });
  await page.getByRole('button', { name: w.open, exact: true }).click();
  await expect(page.getByRole('radio', { name: /termin minął 1 stycznia/ })).toBeDisabled();
  await page.getByRole('radio', { name: new RegExp('^' + w.damaged) }).click();
  await expect(page.getByText(w.hygiene)).toHaveCount(0);
  const submit = page.getByRole('button', { name: w.report, exact: true });
  await submit.click();
  await expect(page.getByRole('alert')).toContainText(w.describeError);
  expect(server.posts).toHaveLength(0);
  await page.getByLabel(w.describe, { exact: true }).fill('Pęknięta butelka');
  const photo = {
    name: 'a.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  };
  const add = page.getByRole('button', { name: pl.wishStep.photosAdd, exact: true });
  let chooser = page.waitForEvent('filechooser');
  await add.click();
  await (await chooser).setFiles([photo]);
  await expect(page.getByRole('button', { name: pl.wishStep.photosRemove + ' 1' })).toBeVisible();
  server.photoStatus = 413;
  await submit.click();
  await expect(page.getByRole('alert')).toContainText(w.photoFailed);
  expect(server.claims).toHaveLength(1);
  await expect(page.getByText(w.photos + ': 0')).toBeVisible();
  chooser = page.waitForEvent('filechooser');
  await add.click();
  await (await chooser).setFiles([photo]);
  await expect(page.getByText(w.photos + ': 1')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(server.photos).toEqual(['1 image/png', '1 image/png']);
});

test('a parcel on its way goes back whole, without the step of the money, at 130% text', async ({
  page,
}) => {
  const server = await open(page, { status: 'shipped' });
  await page.getByRole('button', { name: w.open, exact: true }).click();
  await enlargeText(page.getByRole('heading', { name: w.title, exact: true }));
  await page.getByRole('radio', { name: new RegExp('^' + w.give) }).click();
  await expect(page.getByText(w.items)).toHaveCount(0);
  await expect(page.getByText(w.money, { exact: true })).toHaveCount(0);
  await fits(page);
  await page.getByRole('button', { name: w.withdraw, exact: true }).click();
  await expect(page.getByText(w.waiting)).toBeVisible();
  expect(server.posts[0]!.items).toEqual([
    { orderItemId: 'item-1', quantity: 2 },
    { orderItemId: 'item-2', quantity: 1 },
  ]);
});

test('the answers of the seller are in the order', async ({ page }) => {
  const server = await open(page, { status: 'delivered', through: '2027-01-12' });
  const claim = (id: string, more: object): Claim => ({
    id,
    orderId: ORDER,
    kind: 'damaged',
    description: 'x',
    rejectionReason: null,
    refundGrosze: null,
    refundDate: null,
    photoSlots: [],
    items: [{ orderItemId: 'item-1', quantity: 1 }],
    status: 'accepted',
    ...more,
  });
  server.claims.push(
    claim('1', { status: 'refunded', refundGrosze: 7900 }),
    claim('2', { status: 'rejected', rejectionReason: 'Butelka jest cała', items: [] }),
  );
  await page.getByRole('button', { name: w.open, exact: true }).click();
  await expect(page.getByText(/Zwrócono 79\s?zł/)).toBeVisible();
  await expect(page.getByText(w.rejected, { exact: true })).toBeVisible();
  await expect(page.getByText('Butelka jest cała')).toBeVisible();
  // The rest of the order can still be returned.
  await expect(page.getByRole('radio')).toHaveCount(4);
});
