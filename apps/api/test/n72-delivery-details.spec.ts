import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { landedCosts } from '../src/booking/delivery-cost';
import { dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

describe('landed cost of the lines', () => {
  const line = (quantity: number, unitPriceGrosze: number | null) => ({
    quantity,
    unitPriceGrosze,
  });

  it('shares the transport by pieces and always adds up to the whole delivery', () => {
    expect(landedCosts([line(2, 1000), line(1, 500)], 100, 1)).toEqual([2067, 533]);
    expect(landedCosts([line(3, 333)], 0, 1)).toEqual([999]);
    for (const [shipping, rate] of [
      [1, 4.2567],
      [999, 0.123456],
      [4567, 1],
    ] as const) {
      const lines = [line(7, 199), line(13, 1), line(1, 0), line(29, 12345)];
      const sum = lines.reduce((n, l) => n + l.quantity * l.unitPriceGrosze!, shipping as number);
      const costs = landedCosts(lines, shipping, rate) as number[];
      expect(costs.reduce((a, b) => a + b, 0)).toBe(Math.round(sum * rate));
    }
  });

  it('leaves a line without a price alone, and its pieces carry no transport', () => {
    expect(landedCosts([line(10, null), line(2, 500)], 100, 4)).toEqual([null, 4400]);
    expect(landedCosts([line(10, null)], 0, 1)).toEqual([null]);
  });

  it('keeps whole hundredths for the largest delivery', () => {
    expect(landedCosts([line(100_000, 10_000_000)], 1, 1)).toEqual([1_000_000_000_001]);
  });
});

let ctx: TestContext;
let salon: Salon;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
});

const post = (path: string, body: object, auth = salon.owner.auth) =>
  ctx.http().post(`${salon.base}/products${path}`).set(auth).send(body);
const get = (path: string, auth = salon.owner.auth) =>
  ctx
    .http()
    .get(salon.base + path)
    .set(auth);
const product = async (extra: object = {}): Promise<string> =>
  (
    await post('', {
      name: 'Matte paste',
      stockQuantity: 1,
      priceGrosze: 3995,
      purchasePriceGrosze: 1800,
      supplier: 'Lab',
      ...extra,
    }).expect(201)
  ).body.id;
const row = (id: string) => ctx.prisma.product.findUniqueOrThrow({ where: { id } });
const deliveries = async () =>
  (await get(`/reports?from=${dayAhead(-1)}&to=${dayAhead(0)}`).expect(200)).body.deliveries;

it('one number is still enough', async () => {
  const id = await product();
  const { body } = await post('/delivery', { items: [{ productId: id, quantity: 3 }] }).expect(200);
  expect(body).toMatchObject({ pieces: 3, products: 1 });
  expect(await row(id)).toMatchObject({ stockQuantity: 4, purchasePriceGrosze: 1800 });
  expect((await get(`/products/${id}/purchase-prices`).expect(200)).body.prices).toEqual([]);
});

it('each delivery keeps its own price, also after the price changes', async () => {
  const id = await product();
  await post('/delivery', { items: [{ productId: id, quantity: 10 }] }).expect(200);
  await post(`/${id}/restock`, { quantity: 1 }).expect(200);
  expect(await deliveries()).toMatchObject({ quantity: 11, costGrosze: 19800 });
  await ctx
    .http()
    .patch(`${salon.base}/products/${id}`)
    .set(salon.owner.auth)
    .send({ purchasePriceGrosze: 9900 })
    .expect(200);
  expect((await deliveries()).costGrosze).toBe(19800);
  await post('/delivery', {
    supplier: 'Other',
    items: [{ productId: id, quantity: 2, unitPriceGrosze: 2000 }],
  }).expect(200);
  expect(await deliveries()).toMatchObject({
    quantity: 13,
    costGrosze: 23800,
    suppliers: [
      { supplier: 'Lab', quantity: 11, costGrosze: 19800 },
      { supplier: 'Other', quantity: 2, costGrosze: 4000 },
    ],
  });
  await ctx.http().delete(`${salon.base}/products/${id}`).set(salon.owner.auth).expect(204);
  expect((await deliveries()).costGrosze).toBe(23800);
});

it('writes price, currency and rate, transport, batch and expiry, and the history of prices', async () => {
  const paste = await product();
  const oil = await product({ name: 'Oil', purchasePriceGrosze: null });
  await post('/delivery', {
    supplier: 'Lab',
    items: [{ productId: paste, quantity: 10, unitPriceGrosze: 1800 }],
  }).expect(200);
  await post('/delivery', {
    supplier: ' Lab GmbH ',
    currency: 'EUR',
    exchangeRate: 4.25,
    shippingGrosze: 1000,
    items: [
      {
        productId: paste,
        quantity: 24,
        unitPriceGrosze: 420,
        lotCode: 'L2611A',
        expiresOn: '2029-11-14',
      },
      { productId: oil, quantity: 1, unitPriceGrosze: 1000 },
    ],
  }).expect(200);
  // (24 × 4.20 + 24/25 of 10.00) × 4.25 = 469.20 zł, 19.55 zł for one.
  expect((await row(paste)).purchasePriceGrosze).toBe(1955);
  expect((await row(oil)).purchasePriceGrosze).toBe(4420);
  const { body } = await get(`/products/${paste}/purchase-prices`, salon.manager.auth).expect(200);
  expect(body).toMatchObject({
    currency: 'PLN',
    prices: [
      {
        supplier: 'Lab GmbH',
        quantity: 24,
        unitPriceGrosze: 420,
        priceCurrency: 'EUR',
        exchangeRate: 4.25,
        unitCostGrosze: 1955,
        changePercent: 8.6,
      },
      { supplier: 'Lab', unitCostGrosze: 1800, exchangeRate: null, changePercent: null },
    ],
  });
  const line = await ctx.prisma.stockDeliveryLine.findFirstOrThrow({
    where: { lotCode: 'L2611A' },
  });
  expect(line.expiresOn?.toISOString().slice(0, 10)).toBe('2029-11-14');
  expect((await deliveries()).costGrosze).toBe(18000 + 46920 + 4420);
  // What goes to work now costs the new price (N70).
  const use = await post(`/${paste}/internal-use`, { quantity: 1 }).expect(200);
  expect(use.body.use.costGrosze).toBe(1955);
});

it('a repeat adds nothing, and a refused line leaves everything as it was', async () => {
  const id = await product();
  const full = await product({ name: 'Full', stockQuantity: 99_999 });
  const body = { items: [{ productId: id, quantity: 2, unitPriceGrosze: 2000 }] };
  const send = () => post('/delivery', body).set('Idempotency-Key', 'delivery-1');
  await Promise.all([send(), send()]);
  await send().expect(200);
  expect((await row(id)).stockQuantity).toBe(3);
  expect(await ctx.prisma.stockDelivery.count()).toBe(1);
  await post('/delivery', {
    items: [
      { productId: id, quantity: 1, unitPriceGrosze: 5000 },
      { productId: full, quantity: 2 },
    ],
  }).expect(409);
  expect(await row(id)).toMatchObject({ stockQuantity: 3, purchasePriceGrosze: 2000 });
  expect(await ctx.prisma.stockDelivery.count()).toBe(1);
  // Two deliveries at once are both counted.
  await Promise.all([post('/delivery', body).expect(200), post('/delivery', body).expect(200)]);
  expect((await row(id)).stockQuantity).toBe(7);
});

it('says which field is wrong', async () => {
  const id = await product();
  const item = { productId: id, quantity: 1, unitPriceGrosze: 100 };
  for (const [body, path] of [
    [{ items: [item], currency: 'EUR' }, 'exchangeRate'],
    [{ items: [item], currency: 'PLN', exchangeRate: 2 }, 'exchangeRate'],
    [{ items: [item], currency: 'EUR', exchangeRate: 0 }, 'exchangeRate'],
    [{ items: [{ productId: id, quantity: 1 }], shippingGrosze: 100 }, 'shippingGrosze'],
    [{ items: [{ ...item, unitPriceGrosze: -1 }] }, 'items.0.unitPriceGrosze'],
    [{ items: [{ ...item, unitPriceGrosze: 1.5 }] }, 'items.0.unitPriceGrosze'],
    [
      { items: [{ ...item, unitPriceGrosze: 9_000_000 }], currency: 'EUR', exchangeRate: 4 },
      'items.0.unitPriceGrosze',
    ],
    [{ items: [{ ...item, expiresOn: '2029-02-30' }] }, 'items.0.expiresOn'],
  ] as const) {
    const res = await post('/delivery', body).expect(400);
    expectError(res.body, 'VALIDATION_ERROR');
    expect(JSON.stringify(res.body)).toContain(path);
  }
  expect((await row(id)).stockQuantity).toBe(1);
});

it('only whoever manages the shop of this salon writes a delivery or sees its prices', async () => {
  const id = await product();
  const calls = (auth: typeof salon.owner.auth) => [
    () => post('/delivery', { items: [{ productId: id, quantity: 1, unitPriceGrosze: 1 }] }, auth),
    () => get(`/products/${id}/purchase-prices`, auth),
  ];
  const member = await ctx.prisma.membership.findFirstOrThrow({
    where: { userId: salon.kasia.userId },
  });
  const pro = { staffAccess: 'specialist_pro' as const, permissionOverrides: { manageShop: true } };
  await ctx.prisma.membership.update({ where: { id: member.id }, data: pro });
  for (const call of calls(salon.kasia.auth)) await call().expect(404);
  await ctx.prisma.membershipLocation.create({
    data: { membershipId: member.id, locationId: salon.locationId },
  });
  for (const call of calls(salon.kasia.auth)) await call().expect(200);
  for (const staffAccess of ['specialist', 'reception', 'specialist_pro'] as const) {
    await ctx.prisma.membership.update({
      where: { id: member.id },
      data: { staffAccess, permissionOverrides: {} },
    });
    for (const call of calls(salon.kasia.auth)) await call().expect(403);
  }
  await ctx.prisma.membership.delete({ where: { id: member.id } });
  for (const call of calls(salon.kasia.auth)) await call().expect(404);
  const other = await signUp(ctx, 'other@example.com');
  await createOrgWithLocation(ctx, other, 'Other');
  for (const call of calls(other.auth)) await call().expect(404);
  expect((await row(id)).stockQuantity).toBe(2);
});
