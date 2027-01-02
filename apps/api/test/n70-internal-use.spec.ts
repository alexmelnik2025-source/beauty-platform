import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { at, bookOnline, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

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

const post = (path: string, body: object = {}, auth = salon.owner.auth) =>
  ctx.http().post(`${salon.base}/products/${path}`).set(auth).send(body);
const get = (path: string, auth = salon.owner.auth) =>
  ctx
    .http()
    .get(salon.base + path)
    .set(auth);

async function product(extra: object = {}): Promise<string> {
  const res = await ctx
    .http()
    .post(`${salon.base}/products`)
    .set(salon.owner.auth)
    .send({
      name: 'Matte paste',
      stockQuantity: 10,
      priceGrosze: 3995,
      purchasePriceGrosze: 1800,
      ...extra,
    })
    .expect(201);
  return res.body.id;
}
const stock = async (id: string) =>
  (await ctx.prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity;
const month = async (query = '') =>
  (await get('/products/internal-use' + query).expect(200)).body as {
    month: string;
    costGrosze: number;
    piecesWithoutCost: number;
    uses: { id: string; quantity: number; costGrosze: number | null; cancelledAt: string | null }[];
  };

it('takes pieces from every shop, writes who, for whom and the purchase price of that day', async () => {
  const id = await product({ inSalonShop: true });
  const res = await post(`${id}/internal-use`, { quantity: 2, staffId: salon.staffId }).expect(200);
  expect(res.body.product).toMatchObject({ id, stockQuantity: 8 });
  expect(res.body.use).toMatchObject({
    quantity: 2,
    staffId: salon.staffId,
    staffName: 'Kasia',
    byName: 'Olga Owner',
    costGrosze: 3600,
    currency: 'PLN',
    cancelledAt: null,
  });
  // A later price does not change what has been used.
  await ctx
    .http()
    .patch(`${salon.base}/products/${id}`)
    .set(salon.owner.auth)
    .send({ purchasePriceGrosze: 2500 })
    .expect(200);
  await post(`${id}/internal-use`, { quantity: 1 }).expect(200);
  expect(await month()).toMatchObject({ costGrosze: 6100, piecesWithoutCost: 0 });

  const { body: list } = await get('/products').expect(200);
  expect(list.inWork30Days).toEqual([{ productId: id, quantity: 3 }]);
  const { body: history } = await get(`/products/${id}/stock-history`).expect(200);
  expect(history.movements.slice(0, 2)).toMatchObject([
    { kind: 'internal_use', change: -1, quantityAfter: 7, internalUse: { staffName: null } },
    {
      kind: 'internal_use',
      change: -2,
      quantityAfter: 8,
      internalUse: { id: res.body.use.id, staffName: 'Kasia', cancelled: false },
    },
  ]);
  const csv = await get(
    `/reports/stock-history-csv?from=${dayAhead(-1)}&to=${dayAhead(0)}&locale=pl`,
  ).expect(200);
  expect(csv.text).toContain('Do pracy;-2;8');
});

it('a delivery is not an expense: the cost is counted once, when the piece goes to work', async () => {
  const id = await product({ stockQuantity: 0 });
  await post('delivery', { items: [{ productId: id, quantity: 12 }] }).expect(200);
  expect((await month()).costGrosze).toBe(0);
  await post(`${id}/internal-use`, { quantity: 1 }).expect(200);
  expect((await month()).costGrosze).toBe(1800);
  // Neither sold nor written off.
  const { body } = await get(`/reports?from=${dayAhead(-1)}&to=${dayAhead(0)}`).expect(200);
  expect(body.writeOffs.quantity).toBe(0);
  expect(body.products.totalGrosze).toBe(0);
});

it('undoes it once, also when asked twice at the same moment', async () => {
  const id = await product();
  const { body } = await post(`${id}/internal-use`, { quantity: 3 }).expect(200);
  const cancel = () => post(`internal-use/${body.use.id}/cancel`);
  const both = await Promise.all([cancel(), cancel()]);
  expect(both.map((r) => r.status)).toEqual([200, 200]);
  await cancel().expect(200);
  expect(await stock(id)).toBe(10);
  expect(
    await ctx.prisma.stockMovement.count({
      where: { productId: id, kind: 'internal_use_removed' },
    }),
  ).toBe(1);
  expect(await month()).toMatchObject({ costGrosze: 0, piecesWithoutCost: 0 });
  expect((await get('/products').expect(200)).body.inWork30Days).toEqual([]);
});

it('undone in a later month, it lowers that month and leaves the earlier one alone', async () => {
  const id = await product();
  const { body } = await post(`${id}/internal-use`, { quantity: 1 }).expect(200);
  await ctx.prisma.stockInternalUse.update({
    where: { id: body.use.id },
    data: { createdAt: new Date('2026-10-31T22:30:00Z') },
  });
  // 23:30 in Warsaw: still October.
  expect((await month('?month=2026-10')).costGrosze).toBe(1800);
  expect((await month('?month=2026-11')).costGrosze).toBe(0);
  await post(`internal-use/${body.use.id}/cancel`).expect(200);
  expect((await month('?month=2026-10')).costGrosze).toBe(1800);
  expect((await month()).costGrosze).toBe(-1800);
  expect((await month('?month=2026-12')).uses).toEqual([]);
  await get('/products/internal-use?month=2026-13').expect(400);
});

it('says how many pieces had no purchase price', async () => {
  const id = await product({ purchasePriceGrosze: null });
  const { body } = await post(`${id}/internal-use`, { quantity: 2 }).expect(200);
  expect(body.use.costGrosze).toBeNull();
  expect(await month()).toMatchObject({ costGrosze: 0, piecesWithoutCost: 2 });
});

it('a repeated request takes the pieces once, and two people cannot take the last one', async () => {
  const id = await product();
  const take = () =>
    post(`${id}/internal-use`, { quantity: 2 }).set('Idempotency-Key', 'to-work-1');
  await Promise.all([take(), take()]);
  await take().expect(200);
  expect(await stock(id)).toBe(8);
  const last = await product({ name: 'Oil', stockQuantity: 1 });
  const results = await Promise.all([
    post(`${last}/internal-use`, { quantity: 1 }),
    post(`${last}/write-off`, { quantity: 1 }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await stock(last)).toBe(0);
});

it('leaves what clients wait for, products without a count and wrong numbers alone', async () => {
  const id = await product({ stockQuantity: 2, inSalonShop: true });
  const visit = await bookOnline(ctx, salon, at(dayAhead(2), 12));
  const appointment = await ctx.prisma.appointment.findFirstOrThrow({
    where: { locationId: salon.locationId },
  });
  expect(visit).toBeTruthy();
  await ctx.prisma.productReservation.create({
    data: {
      locationId: salon.locationId,
      appointmentId: appointment.id,
      productId: id,
      name: 'Matte paste',
      quantity: 1,
      unitPriceGrosze: 3995,
    },
  });
  expectError(
    (await post(`${id}/internal-use`, { quantity: 2 }).expect(409)).body,
    'PRODUCT_RESERVED',
  );
  expectError((await post(`${id}/internal-use`, { quantity: 3 }).expect(409)).body, 'OUT_OF_STOCK');
  await post(`${id}/internal-use`, { quantity: 1 }).expect(200);
  const uncounted = await product({ name: 'Comb', stockQuantity: null });
  expectError(
    (await post(`${uncounted}/internal-use`, { quantity: 1 }).expect(409)).body,
    'NOT_COUNTED',
  );
  for (const quantity of [0, -1, 1.5]) await post(`${id}/internal-use`, { quantity }).expect(400);
  expect(await stock(id)).toBe(1);
});

it('keeps the history and the cost when the product is removed', async () => {
  const id = await product();
  const { body } = await post(`${id}/internal-use`, { quantity: 1 }).expect(200);
  await ctx.http().delete(`${salon.base}/products/${id}`).set(salon.owner.auth).expect(204);
  expect(await month()).toMatchObject({
    costGrosze: 1800,
    uses: [{ id: body.use.id, productId: null, name: 'Matte paste' }],
  });
  await post(`internal-use/${body.use.id}/cancel`).expect(404);
});

it('Base learns about both movements, with sending switched off', async () => {
  const id = await product();
  await ctx.prisma.product.update({ where: { id }, data: { externalRef: 'base:4:2' } });
  const { body } = await post(`${id}/internal-use`, { quantity: 1 }).expect(200);
  await post(`internal-use/${body.use.id}/cancel`).expect(200);
  const queue = await ctx.prisma.baseStockOutbox.findMany({
    where: { productId: id },
    include: { movement: true },
    orderBy: { movementId: 'asc' },
  });
  expect(queue.map((row) => [row.movement.kind, row.movement.change, row.confirmedAt])).toEqual([
    ['internal_use', -1, null],
    ['internal_use_removed', 1, null],
  ]);
});

it('only whoever manages the shop of this salon', async () => {
  const id = await product();
  const { body } = await post(`${id}/internal-use`, { quantity: 1 }, salon.manager.auth).expect(
    200,
  );
  const calls = (auth: typeof salon.owner.auth) => [
    () => post(`${id}/internal-use`, { quantity: 1 }, auth),
    () => post(`internal-use/${body.use.id}/cancel`, {}, auth),
    () => get('/products/internal-use', auth),
  ];
  const member = await ctx.prisma.membership.findFirstOrThrow({
    where: { userId: salon.kasia.userId },
  });
  // The right, but for another salon of the company.
  const manageShop = {
    staffAccess: 'specialist_pro' as const,
    permissionOverrides: { manageShop: true },
  };
  await ctx.prisma.membership.update({ where: { id: member.id }, data: manageShop });
  for (const call of calls(salon.kasia.auth)) await call().expect(404);
  await ctx.prisma.membership.update({
    where: { id: member.id },
    data: { permissionOverrides: {} },
  });
  await ctx.prisma.membershipLocation.create({
    data: { membershipId: member.id, locationId: salon.locationId },
  });
  for (const staffAccess of ['specialist', 'reception', 'specialist_pro'] as const) {
    await ctx.prisma.membership.update({ where: { id: member.id }, data: { staffAccess } });
    for (const call of calls(salon.kasia.auth)) await call().expect(403);
  }
  // Everybody sees how many pieces are in work, never what they cost.
  const { body: list } = await get('/products', salon.kasia.auth).expect(200);
  expect(list.inWork30Days).toEqual([{ productId: id, quantity: 1 }]);
  expect(JSON.stringify(list)).not.toContain('1800');
  await ctx.prisma.membership.update({ where: { id: member.id }, data: manageShop });
  for (const call of calls(salon.kasia.auth)) await call().expect(200);
  await ctx.prisma.staffMember.update({ where: { id: salon.staffId }, data: { active: false } });
  for (const call of calls(salon.kasia.auth)) await call().expect(404);

  const other = await signUp(ctx, 'other@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, other, 'Other');
  for (const call of calls(other.auth)) await call().expect(404);
  const foreign = `/v1/organizations/${orgId}/locations/${locationId}/products`;
  await ctx
    .http()
    .post(`${foreign}/${id}/internal-use`)
    .set(other.auth)
    .send({ quantity: 1 })
    .expect(404);
  await ctx
    .http()
    .post(`${foreign}/internal-use/${body.use.id}/cancel`)
    .set(other.auth)
    .expect(404);
  const stranger = await ctx.prisma.staffMember.create({
    data: { locationId, displayName: 'Anna' },
  });
  await post(`${id}/internal-use`, { quantity: 1, staffId: stranger.id }).expect(404);
  expect(await stock(id)).toBe(9);
});
