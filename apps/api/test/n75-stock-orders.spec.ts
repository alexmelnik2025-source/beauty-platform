import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { setUpSalon, type Salon } from './audit-notif-helpers';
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

const orders = () => `${salon.base}/stock-orders`;
const list = (auth = salon.owner.auth) => ctx.http().get(orders()).set(auth);
const save = (body: object, auth = salon.owner.auth) =>
  ctx
    .http()
    .put(`${orders()}/draft`)
    .set(auth)
    .send({ version: null, supplier: 'Lab', leadDays: 7, reserveWeeks: 4, items: [], ...body });
const act = (id: string, what: 'sent' | 'close', body: object = {}, auth = salon.owner.auth) =>
  ctx.http().post(`${orders()}/${id}/${what}`).set(auth).send(body);
const deliver = (body: object, auth = salon.owner.auth) =>
  ctx.http().post(`${salon.base}/products/delivery`).set(auth).send(body);
const product = async (name = 'Matte paste', extra: object = {}): Promise<string> =>
  (
    await ctx
      .http()
      .post(`${salon.base}/products`)
      .set(salon.owner.auth)
      .send({ name, stockQuantity: 3, priceGrosze: 3995, supplier: 'Lab', ...extra })
      .expect(201)
  ).body.id;
const stock = async (id: string) =>
  (await ctx.prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity;

it('keeps one draft for each supplier with its terms and boxes', async () => {
  const paste = await product();
  const oil = await product('Oil');
  expect((await list().expect(200)).body).toEqual({ orders: [], packs: [], terms: [] });
  const items = [
    { productId: paste, quantity: 24 },
    { productId: oil, quantity: 0 },
  ];
  const { body } = await save({ items, packs: [{ productId: paste, packSize: 12 }] }).expect(200);
  expect(body).toMatchObject({
    orders: [
      {
        supplier: 'Lab',
        status: 'draft',
        version: 1,
        sentAt: null,
        items: [
          { productId: paste, name: 'Matte paste', quantity: 24, received: 0 },
          { productId: oil, name: 'Oil', quantity: 0, received: 0 },
        ],
      },
    ],
    packs: [{ productId: paste, packSize: 12 }],
    terms: [{ supplier: 'Lab', leadDays: 7, reserveWeeks: 4 }],
  });
  // The answer got lost: the same again changes nothing.
  expect((await save({ items }).expect(200)).body.orders).toEqual(body.orders);
  // The same supplier in other letters, and products without a supplier.
  const next = await save({ version: 1, supplier: 'LAB', leadDays: 10, items: [items[0]] }).expect(
    200,
  );
  expect(next.body.orders).toMatchObject([{ supplier: 'LAB', version: 2, leadDays: 10 }]);
  const both = await save({ supplier: null, items: [] }).expect(200);
  expect(both.body.orders).toHaveLength(2);
  const gone = await save({
    version: 2,
    items: [items[0]],
    packs: [{ productId: paste, packSize: null }],
  }).expect(200);
  expect(gone.body.packs).toEqual([]);
  expect(await stock(paste)).toBe(3);
});

it('two people do not overwrite each other', async () => {
  const id = await product();
  const first = await Promise.all(
    [5, 6].map((quantity) => save({ items: [{ productId: id, quantity }] })),
  );
  expect(first.map((r) => r.status).sort()).toEqual([200, 409]);
  const lost = first.find((r) => r.status === 409)!;
  expectError(lost.body, 'STOCK_ORDER_CHANGED');
  const second = await Promise.all(
    [7, 8].map((quantity) => save({ version: 1, items: [{ productId: id, quantity }] })),
  );
  expect(second.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await ctx.prisma.stockOrder.count()).toBe(1);
  expect(await ctx.prisma.stockOrderLine.count()).toBe(1);
  const { body } = await list().expect(200);
  expectError((await act(body.orders[0].id, 'sent', { version: 1 })).body, 'STOCK_ORDER_CHANGED');
  await act(body.orders[0].id, 'close').expect(200);
  expectError((await save({ version: 2 }).expect(409)).body, 'STOCK_ORDER_CHANGED');
});

it('only a person marks it sent; deliveries take it off, in parts', async () => {
  const paste = await product();
  const oil = await product('Oil');
  const spare = await product('Spare');
  const draft = await save({
    items: [
      { productId: paste, quantity: 24 },
      { productId: oil, quantity: 12 },
      { productId: spare, quantity: 0 },
    ],
  }).expect(200);
  const { id } = draft.body.orders[0];
  expectError(
    (await deliver({ orderId: id, items: [{ productId: paste, quantity: 1 }] }).expect(409)).body,
    'STOCK_ORDER_CHANGED',
  );
  expect(await stock(paste)).toBe(3);
  const sent = await act(id, 'sent', { version: 1 }).expect(200);
  expect(sent.body.orders).toMatchObject([{ id, status: 'sent', sentAt: expect.any(String) }]);
  expect(sent.body.orders[0].items).toHaveLength(2);
  const again = await act(id, 'sent', { version: 1 }).expect(200);
  expect(again.body).toEqual(sent.body);

  const part = {
    orderId: id,
    items: [
      { productId: paste, quantity: 24 },
      { productId: oil, quantity: 10 },
      // Not ordered, but it came in the same box.
      { productId: spare, quantity: 1 },
    ],
  };
  const key = { ...salon.owner.auth, 'Idempotency-Key': 'n75-delivery-key' };
  await deliver(part, key).expect(200);
  await deliver(part, key).expect(200);
  expect(await stock(paste)).toBe(27);
  expect((await list()).body.orders).toMatchObject([
    {
      status: 'sent',
      items: [
        { name: 'Matte paste', quantity: 24, received: 24 },
        { name: 'Oil', quantity: 12, received: 10 },
      ],
    },
  ]);
  // The next draft for the supplier does not touch what is on the way.
  expect((await save({ items: [{ productId: oil, quantity: 3 }] })).body.orders).toHaveLength(2);

  const rest = { orderId: id, items: [{ productId: oil, quantity: 2 }] };
  const last = await Promise.all([deliver(rest), deliver(rest)]);
  expect(last.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await stock(oil)).toBe(15);
  expect((await list()).body.orders).toMatchObject([{ status: 'draft' }]);
  expect(await ctx.prisma.stockOrder.findUnique({ where: { id } })).toMatchObject({
    status: 'received',
  });
  expect(await ctx.prisma.stockDelivery.count({ where: { orderId: id } })).toBe(2);
});

it('the rest that will not come is closed by a person, and nothing is removed', async () => {
  const id = await product();
  const draft = (await save({ items: [{ productId: id, quantity: 5 }] })).body.orders[0];
  await act(draft.id, 'sent', { version: 1 }).expect(200);
  // The product is removed: its line stays with the name.
  await ctx.http().delete(`${salon.base}/products/${id}`).set(salon.owner.auth).expect(204);
  expect((await list()).body.orders[0].items).toEqual([
    { productId: null, name: 'Matte paste', quantity: 5, received: 0 },
  ]);
  await act(draft.id, 'close').expect(200);
  expect((await act(draft.id, 'close').expect(200)).body.orders).toEqual([]);
  expect(await ctx.prisma.stockOrder.count()).toBe(1);
  const empty = (await save({ items: [] }).expect(200)).body.orders[0];
  expectError((await act(empty.id, 'sent', { version: 1 }).expect(409)).body, 'STOCK_ORDER_EMPTY');
});

it('refuses wrong numbers', async () => {
  const id = await product();
  for (const quantity of [-1, 1.5, 100_001])
    await save({ items: [{ productId: id, quantity }] }).expect(400);
  await save({
    items: [
      { productId: id, quantity: 1 },
      { productId: id.toUpperCase(), quantity: 1 },
    ],
  }).expect(400);
  await save({ leadDays: 366 }).expect(400);
  await save({ reserveWeeks: -1 }).expect(400);
  await save({ packs: [{ productId: id, packSize: 0 }] }).expect(400);
  expect(await ctx.prisma.stockOrder.count()).toBe(0);
});

it('only whoever manages the shop of this salon', async () => {
  const productId = await product();
  const items = [{ productId, quantity: 2 }];
  const { body } = await save({ items }, salon.manager.auth).expect(200);
  const { id } = body.orders[0];
  const calls = (auth: typeof salon.owner.auth) => [
    () => list(auth),
    () => save({ items }, auth),
    () => act(id, 'sent', { version: 1 }, auth),
    () => deliver({ orderId: id, items }, auth),
    () => act(id, 'close', {}, auth),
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
  await ctx.prisma.membership.update({ where: { id: member.id }, data: manageShop });
  for (const call of calls(salon.kasia.auth)) await call().expect(200);
  await ctx.prisma.staffMember.update({ where: { id: salon.staffId }, data: { active: false } });
  for (const call of calls(salon.kasia.auth)) await call().expect(404);

  const other = await signUp(ctx, 'other@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, other, 'Other');
  for (const call of calls(other.auth)) await call().expect(404);
  const foreign = `/v1/organizations/${orgId}/locations/${locationId}`;
  await ctx
    .http()
    .put(`${foreign}/stock-orders/draft`)
    .set(other.auth)
    .send({ version: null, supplier: null, leadDays: 7, reserveWeeks: 4, items })
    .expect(404);
  await ctx.http().post(`${foreign}/stock-orders/${id}/close`).set(other.auth).expect(404);
  expect(await ctx.prisma.stockOrder.count()).toBe(1);
});
