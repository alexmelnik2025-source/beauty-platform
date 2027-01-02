import type { Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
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

const post = (path: string, body: object) =>
  ctx.http().post(`${salon.base}/products/${path}`).set(salon.owner.auth).send(body);

async function product(name: string, stockQuantity: number | null): Promise<string> {
  const res = await ctx
    .http()
    .post(`${salon.base}/products`)
    .set(salon.owner.auth)
    .send({ name, stockQuantity, priceGrosze: 2500 })
    .expect(201);
  return res.body.id;
}

async function stock(id: string) {
  return (await ctx.prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity;
}

it('records one delivery for two concurrent requests and replays a lost response', async () => {
  const productId = await product('Gel', 2);
  const deliver = () =>
    post('delivery', { items: [{ productId, quantity: 3 }] }).set('Idempotency-Key', 'delivery-1');
  const results = await Promise.all([deliver(), deliver()]);
  const success = results.find((r) => r.status === 200);
  expect(success).toBeDefined();
  expect(await stock(productId)).toBe(5);
  for (const result of results) {
    if (result.status === 409) expectError(result.body, 'REQUEST_IN_PROGRESS');
    else {
      expect(result.status).toBe(200);
      expect(result.body).toEqual(success!.body);
    }
  }
  expect((await deliver().expect(200)).body).toEqual(success!.body);
  expect(await stock(productId)).toBe(5);
  expect(await ctx.prisma.stockMovement.count({ where: { productId, kind: 'delivery' } })).toBe(1);
});

it('refuses different quantities under the same delivery key', async () => {
  const productId = await product('Gel', 2);
  const deliver = (quantity: number) =>
    post('delivery', { items: [{ productId, quantity }] }).set('Idempotency-Key', 'delivery-1');
  await deliver(3).expect(200);
  expectError((await deliver(4).expect(422)).body, 'IDEMPOTENCY_KEY_REUSED');
  expect(await stock(productId)).toBe(5);
});

it.each([
  ['restock', 7, 9],
  ['write-off', 3, 1],
] as const)(
  'replays %s once and still accepts a separate unkeyed action',
  async (action, once, twice) => {
    const id = await product('Gel', 5);
    const send = () => post(`${id}/${action}`, { quantity: 2 });
    const retry = () => send().set('Idempotency-Key', 'stock-retry');
    const first = await retry().expect(200);
    expect((await retry().expect(200)).body).toEqual(first.body);
    expect(await stock(id)).toBe(once);
    await send().expect(200);
    expect(await stock(id)).toBe(twice);
  },
);

it('replays the original stocktake without undoing a later write-off', async () => {
  const productId = await product('Gel', 5);
  const count = () =>
    post('stocktake', { counts: [{ productId, quantity: 7 }] }).set(
      'Idempotency-Key',
      'stocktake-1',
    );
  const first = await count().expect(200);
  await post(`${productId}/write-off`, { quantity: 1 }).expect(200);
  expect((await count().expect(200)).body).toEqual(first.body);
  expect(await stock(productId)).toBe(6);
  expect(await ctx.prisma.stockMovement.count({ where: { productId, kind: 'stocktake' } })).toBe(1);
});

async function completedVisit() {
  const visit = await ctx
    .http()
    .post(`${salon.base}/appointments`)
    .set(salon.owner.auth)
    .send({
      staffId: salon.staffId,
      serviceId: salon.serviceId,
      start: at(dayAhead(-1), 12),
      alreadyHappened: true,
      customer: { name: 'Jan Nowak', phone: '+48600000002' },
    })
    .expect(201);
  return visit.body as { id: string; version: number };
}

async function waitingForProductLocks(pattern: string) {
  const rows = await ctx.prisma.$queryRaw<unknown[]>`
    SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
      AND wait_event_type = 'Lock' AND query ILIKE ${pattern}`;
  return rows.length;
}

it('checks the locked stock after a concurrent sale and leaves the entire count untouched', async () => {
  const productId = await product('Gel', 5);
  const other = await product('Wax', 2);
  const visit = await completedVisit();
  const sell = ctx
    .http()
    .post(`${salon.base}/appointments/${visit.id}/products`)
    .set(salon.owner.auth)
    .send({ productId, quantity: 1 });
  const count = post('stocktake', {
    counts: [
      { productId: other, quantity: 8, expectedQuantity: 2 },
      { productId, quantity: 5, expectedQuantity: 5 },
    ],
  });

  // Queue both HTTP requests on the same row, with the sale first.
  const waiting = () => waitingForProductLocks('%from product %for update%');
  let sale!: Promise<Response>;
  let stocktake!: Promise<Response>;
  await ctx.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM product WHERE id = ${productId}::uuid FOR UPDATE`;
    sale = sell.then((res) => res);
    await expect.poll(waiting, { timeout: 3000 }).toBe(1);
    stocktake = count.then((res) => res);
    await expect.poll(waiting, { timeout: 3000 }).toBe(2);
  });
  const [sold, result] = await Promise.all([sale, stocktake]);
  expect(sold.status).toBe(201);
  expect(await stock(productId)).toBe(4);
  expect(result.status).toBe(409);
  expectError(result.body, 'STOCK_CHANGED');
  expect(result.body.changedProducts).toEqual([
    { productId, expectedQuantity: 5, currentQuantity: 4 },
  ]);
  expect(await stock(other)).toBe(2);
  expect(await ctx.prisma.stockMovement.count({ where: { kind: 'stocktake' } })).toBe(0);
});

it('lists all stale rows, distinguishes zero from untracked stock and allows omitted checks', async () => {
  const gel = (await product('Gel', 0)).toUpperCase();
  const wax = await product('Wax', null);
  const oil = await product('Oil', 3);
  const counts = [
    { productId: gel, quantity: 1, expectedQuantity: null },
    { productId: wax, quantity: 2, expectedQuantity: 0 },
    { productId: oil, quantity: 4 },
  ];
  const res = await post('stocktake', { counts }).expect(409);
  expect(registeredResponseSchema('StocktakeConflict').safeParse(res.body).error).toBeUndefined();
  expect(res.body.changedProducts).toEqual([
    { productId: gel, expectedQuantity: null, currentQuantity: 0 },
    { productId: wax, expectedQuantity: 0, currentQuantity: null },
  ]);
  expect(await stock(oil)).toBe(3);
  await post('stocktake', {
    counts: [
      { ...counts[0], expectedQuantity: 0 },
      { ...counts[1], expectedQuantity: null },
      counts[2],
    ],
  }).expect(200);
  expect(await stock(oil)).toBe(4);
});

it('rejects invalid expected stock before applying a count', async () => {
  const productId = await product('Gel', 5);
  for (const expectedQuantity of [-1, 0.5, 100_001, '5']) {
    await post('stocktake', { counts: [{ productId, quantity: 1, expectedQuantity }] }).expect(400);
  }
  expect(await stock(productId)).toBe(5);
});

it('returns 404 before revealing conflicts or changing stock in either salon', async () => {
  const own = await product('Gel', 3);
  const other = await signUp(ctx, 'other@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, other, 'Other');
  const foreign = await ctx
    .http()
    .post(`/v1/organizations/${orgId}/locations/${locationId}/products`)
    .set(other.auth)
    .send({ name: 'Oil', stockQuantity: 5, priceGrosze: 2500 })
    .expect(201);
  const id = foreign.body.id as string;
  const items = [
    { productId: own, quantity: 1 },
    { productId: id, quantity: 1 },
  ];
  const before = await ctx.prisma.stockMovement.count();
  const res = await post('stocktake', {
    counts: items.map((item) => ({ ...item, expectedQuantity: 0 })),
  }).expect(404);
  expect(res.body).not.toHaveProperty('changedProducts');
  await post('delivery', { items }).expect(404);
  await post(`${id}/restock`, { quantity: 1 }).expect(404);
  await post(`${id}/write-off`, { quantity: 1 }).expect(404);
  expect(await stock(own)).toBe(3);
  expect(await stock(id)).toBe(5);
  expect(await ctx.prisma.stockMovement.count()).toBe(before);
});

it('adds a delivery to existing stock even with uppercase product IDs', async () => {
  const id = await product('Gel', 5);
  await post('delivery', { items: [{ productId: id.toUpperCase(), quantity: 2 }] }).expect(200);
  expect(await stock(id)).toBe(7);
  expect(
    await ctx.prisma.stockMovement.findMany({ where: { productId: id, kind: 'delivery' } }),
  ).toMatchObject([{ change: 2, quantityAfter: 7 }]);
});

it('counts both concurrent restocks of a previously untracked product', async () => {
  const id = await product('Gel', null);
  const restock = (quantity: number) => post(`${id}/restock`, { quantity });
  let requests!: Promise<Response[]>;
  await ctx.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM product WHERE id = ${id}::uuid FOR UPDATE`;
    requests = Promise.all([restock(2), restock(3)]);
    await expect.poll(() => waitingForProductLocks('%product%'), { timeout: 3000 }).toBe(2);
  });
  expect((await requests).map((res) => res.status)).toEqual([200, 200]);
  expect(await stock(id)).toBe(5);
  expect(await ctx.prisma.stockMovement.count({ where: { productId: id, kind: 'delivery' } })).toBe(
    2,
  );
});

it('lets only one of two write-offs take the last free piece beside a visit reservation', async () => {
  const id = await product('Gel', 3);
  const url = `${salon.base}/products/${id}`;
  await ctx.http().patch(url).set(salon.owner.auth).send({ inSalonShop: true }).expect(200);
  const { manageToken } = await bookOnline(ctx, salon, at(dayAhead(3), 12));
  await ctx
    .http()
    .post(`/v1/public/appointments/${manageToken}/products`)
    .send({ productId: id, quantity: 2 })
    .expect(200);

  const writeOff = () => post(`${id.toUpperCase()}/write-off`, { quantity: 1 });
  const results = await Promise.all([writeOff(), writeOff()]);
  expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
  expectError(results.find((res) => res.status === 409)!.body, 'PRODUCT_RESERVED');
  expect(await stock(id)).toBe(2);
  expectError((await post(`${id}/write-off`, { quantity: 3 }).expect(409)).body, 'OUT_OF_STOCK');
  expect(
    await ctx.prisma.stockMovement.count({ where: { productId: id, kind: 'write_off' } }),
  ).toBe(1);
  const denied = await ctx.http().delete(url).set(salon.owner.auth).expect(409);
  expectError(denied.body, 'PRODUCT_RESERVED');
  expect(await ctx.prisma.productReservation.findFirst()).toMatchObject({
    productId: id,
    status: 'reserved',
    quantity: 2,
  });
});

it('keeps the sale and stock intact when removing a product included in checkout', async () => {
  const productId = await product('Gel', 3);
  const visit = await completedVisit();
  const url = `${salon.base}/appointments/${visit.id}`;
  const sold = await ctx
    .http()
    .post(url + '/products')
    .set(salon.owner.auth)
    .send({ productId })
    .expect(201);
  await ctx
    .http()
    .post(url + '/payment')
    .set(salon.owner.auth)
    .send({
      version: visit.version,
      paid: true,
      checkout: { method: 'card', tipGrosze: 0, totalGrosze: 10500 },
    })
    .expect(200);
  const denied = await ctx
    .http()
    .delete(url + '/products/' + sold.body.sales[0].id)
    .set(salon.owner.auth)
    .expect(409);
  expectError(denied.body, 'VISIT_ALREADY_PAID');
  expect(await stock(productId)).toBe(2);
  expect(await ctx.prisma.productSale.count({ where: { productId } })).toBe(1);
});

it('refuses another salon’s product, specialist or visit without recording a sale', async () => {
  const productId = await product('Gel', 3);
  const visit = await completedVisit();
  const other = await signUp(ctx, 'other@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, other, 'Other');
  const base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const foreign = await ctx
    .http()
    .post(base + '/products')
    .set(other.auth)
    .send({ name: 'Oil', stockQuantity: 5, priceGrosze: 2500 })
    .expect(201);
  const staff = await ctx.prisma.staffMember.create({ data: { locationId, displayName: 'Anna' } });
  const path = `/appointments/${visit.id}/products`;
  const sell = (body: object) =>
    ctx
      .http()
      .post(salon.base + path)
      .set(salon.owner.auth)
      .send(body);
  await sell({ productId: foreign.body.id }).expect(404);
  await sell({ productId, saleStaffId: staff.id }).expect(404);
  await ctx
    .http()
    .post(base + path)
    .set(other.auth)
    .send({ productId: foreign.body.id })
    .expect(404);
  await ctx
    .http()
    .delete(`${salon.base}/products/${foreign.body.id}`)
    .set(salon.owner.auth)
    .expect(404);
  expect(await stock(productId)).toBe(3);
  expect(await stock(foreign.body.id)).toBe(5);
  expect(await ctx.prisma.productSale.count()).toBe(0);
  expect(await ctx.prisma.stockMovement.count({ where: { kind: 'sale' } })).toBe(0);
});

it.each(['restock', 'write-off'])(
  'applies concurrent retries of a single %s once',
  async (action) => {
    const id = await product('Oil', 5);
    const send = () =>
      post(id + '/' + action, { quantity: 2 }).set('Idempotency-Key', 'single-stock-change');
    const replies = await Promise.all([send(), send()]);
    expect(replies.some((r) => r.status === 200)).toBe(true);
    for (const res of replies)
      if (res.status !== 200) {
        expect(res.status).toBe(409);
        expectError(res.body, 'REQUEST_IN_PROGRESS');
      }
    await send().expect(200);
    expect(await stock(id)).toBe(action === 'restock' ? 7 : 3);
  },
);

it('keeps the journal and stock reports in their original branch after removal and barcode reuse', async () => {
  const { base, owner, manager } = salon;
  const {
    body: { id },
  } = await ctx
    .http()
    .post(base + '/products')
    .set(owner.auth)
    .send({
      name: 'Oil',
      priceGrosze: 2500,
      purchasePriceGrosze: 900,
      supplier: 'Lab',
      barcode: 'OIL69',
    })
    .expect(201);
  await post(id + '/restock', { quantity: 5 }).expect(200);
  await post(id + '/write-off', { quantity: 1, note: 'Damaged' }).expect(200);
  await post('stocktake', { counts: [{ productId: id, quantity: 3 }] }).expect(200);
  const path = '/products/' + id + '/stock-history';
  const query = { from: dayAhead(-1), to: dayAhead(0) };
  const read = (url: string) =>
    ctx
      .http()
      .get(base + url)
      .set(manager.auth);
  const history = (await read(path).expect(200)).body;
  expect(history.movements).toHaveLength(3);
  const report = async () => (await read('/reports').query(query).expect(200)).body;
  const { deliveries, writeOffs, stocktakes } = await report();
  expect(deliveries).toMatchObject({ quantity: 5, costGrosze: 4500 });
  expect(writeOffs.quantity).toBe(1);
  expect(stocktakes.missingQuantity).toBe(1);
  await ctx
    .http()
    .delete(base + '/products/' + id)
    .set(owner.auth)
    .expect(204);
  await ctx
    .http()
    .post(base + '/products')
    .set(owner.auth)
    .send({ name: 'Other', priceGrosze: 100, barcode: 'OIL69' })
    .expect(201);
  expect((await read(path).expect(200)).body).toEqual(history);
  expect(await report()).toMatchObject({ deliveries, writeOffs, stocktakes });
  expect((await read('/reports/stock-history-csv').query(query).expect(200)).text).toContain(
    'Damaged',
  );
  await post(id + '/restock', { quantity: 1 }).expect(404);
  const other = await createOrgWithLocation(ctx, await signUp(ctx, 'another@example.org'), 'Other');
  await ctx
    .http()
    .get(`/v1/organizations/${other.orgId}/locations/${other.locationId}${path}`)
    .set(owner.auth)
    .expect(404);
  const branch = await ctx.prisma.location.create({
    data: {
      organizationId: salon.orgId,
      name: 'Branch',
      country: 'PL',
      slug: 'another-branch',
      city: 'Warszawa',
      addressLine: 'Testowa 2',
      postalCode: '00-001',
    },
  });
  const url = `/v1/organizations/${salon.orgId}/locations/${branch.id}${path}`;
  for (const member of [owner, manager]) await ctx.http().get(url).set(member.auth).expect(404);
});

it('requires both reports and shop for purchase prices, margins and suppliers, including CSV', async () => {
  const { owner, manager, orgId, locationId, base } = salon;
  const {
    body: { id: productId },
  } = await ctx
    .http()
    .post(base + '/products')
    .set(owner.auth)
    .send({ name: 'Gel', priceGrosze: 2500, purchasePriceGrosze: 900, supplier: 'Lab' })
    .expect(201);
  await post(productId + '/restock', { quantity: 2 }).expect(200);
  await ctx
    .http()
    .post(base + '/counter-sales')
    .set(owner.auth)
    .set('Idempotency-Key', 'report-sale')
    .send({
      paymentMethod: 'card',
      items: [{ productId, quantity: 1, available: 2, unitPriceGrosze: 2500 }],
    })
    .expect(201);
  const member = await signUp(ctx, 'reports@example.org');
  const { id } = await ctx.prisma.membership.create({
    data: {
      userId: member.userId,
      organizationId: orgId,
      role: 'staff',
      staffAccess: 'reception',
      locations: { create: { locationId } },
    },
  });
  const query = { from: dayAhead(-1), to: dayAhead(0) };
  const check = async (auth: typeof owner.auth, status: number, prices = false) => {
    const report = await ctx
      .http()
      .get(base + '/reports')
      .set(auth)
      .query(query)
      .expect(status);
    const csv = await ctx
      .http()
      .get(base + '/reports/products-csv')
      .set(auth)
      .query({ ...query, locale: 'en' })
      .expect(status);
    if (status !== 200) return;
    const { products, deliveries } = report.body;
    expect(products.totalGrosze).toBe(2500);
    expect(products.items[0].marginGrosze).toBe(prices ? 1600 : null);
    expect(products.margin?.costGrosze ?? null).toBe(prices ? 900 : null);
    expect(deliveries.costGrosze).toBe(prices ? 1800 : null);
    expect(JSON.stringify(report.body).includes('"Lab"')).toBe(prices);
    expect(csv.text.includes('Purchase price;Margin')).toBe(prices);
    expect(csv.text.includes(';9.00;16.00')).toBe(prices);
  };
  await check(owner.auth, 200, true);
  await check(manager.auth, 200, true);
  await check(member.auth, 403);
  for (const [viewReports, manageShop] of [
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ] as const) {
    await ctx.prisma.membership.update({
      where: { id },
      data: { staffAccess: 'specialist_pro', permissionOverrides: { viewReports, manageShop } },
    });
    await check(member.auth, viewReports ? 200 : 403, manageShop);
  }
  await ctx.prisma.membership.delete({ where: { id } });
  await check(member.auth, 404);
});

it('accepts only one concurrent correction and rejects a stale retry without changing the name', async () => {
  const id = await product('Foam', 10);
  const edit = (stockQuantity: number) =>
    ctx
      .http()
      .patch(salon.base + '/products/' + id)
      .set(salon.owner.auth)
      .send({ name: 'Foam ' + stockQuantity, stockQuantity, expectedStockQuantity: 10 });
  const results = await Promise.all([edit(6), edit(7)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const current = results.find((r) => r.status === 200)!.body.stockQuantity;
  const stale = results.find((r) => r.status === 409)!.body;
  expectError(stale, 'STOCK_CHANGED');
  expect(stale.changedProducts).toEqual([
    { productId: id, expectedQuantity: 10, currentQuantity: current },
  ]);
  await edit(9).expect(409);
  expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id } })).toMatchObject({
    name: 'Foam ' + current,
    stockQuantity: current,
  });
  // The initial count is also a correction. Only the winning edit may add another one.
  expect(
    await ctx.prisma.stockMovement.findMany({
      where: { productId: id },
      orderBy: { id: 'asc' },
      select: { kind: true, change: true, quantityAfter: true },
    }),
  ).toEqual([
    { kind: 'correction', change: 10, quantityAfter: 10 },
    { kind: 'correction', change: current - 10, quantityAfter: current },
  ]);
});

it('checks untracked stock separately from zero and supports legacy corrections', async () => {
  const id = await product('Foam', null);
  const edit = (data: object) =>
    ctx
      .http()
      .patch(salon.base + '/products/' + id)
      .set(salon.owner.auth)
      .send(data);
  await edit({ stockQuantity: 5, expectedStockQuantity: 0 }).expect(409);
  await edit({ stockQuantity: 0, expectedStockQuantity: null }).expect(200);
  await edit({ stockQuantity: 3, expectedStockQuantity: null }).expect(409);
  await edit({ stockQuantity: null, expectedStockQuantity: 0 }).expect(200);
  await edit({ stockQuantity: 4 }).expect(200);
  await edit({ name: 'Mousse' }).expect(200);
  await edit({ stockQuantity: 2, expectedStockQuantity: -1 }).expect(400);
  await edit({ baseStockMode: 'base' }).expect(409);
  expect(await stock(id)).toBe(4);
});

it('checks shop rights and location before exposing or changing Base stock control', async () => {
  const id = await product('Foam', 10);
  await ctx.prisma.product.update({ where: { id }, data: { externalRef: 'base:4:2' } });
  const path = salon.base + '/products/' + id;
  const manual = { stockQuantity: 9, expectedStockQuantity: 10, baseStockMode: 'manual' };
  const resume = { baseStockMode: 'base' };
  const member = await ctx.prisma.membership.findFirstOrThrow({
    where: { userId: salon.kasia.userId },
  });
  const edit = (data: object) => ctx.http().patch(path).set(salon.kasia.auth).send(data);
  await ctx.http().patch(path).set(salon.manager.auth).send(manual).expect(200);
  await ctx.prisma.membership.update({
    where: { id: member.id },
    data: { locations: { create: { locationId: salon.locationId } } },
  });
  for (const staffAccess of ['specialist', 'reception', 'specialist_pro'] as const) {
    await ctx.prisma.membership.update({ where: { id: member.id }, data: { staffAccess } });
    await edit(manual).expect(403);
    await edit(resume).expect(403);
    const list = await ctx
      .http()
      .get(salon.base + '/products')
      .set(salon.kasia.auth)
      .expect(200);
    expect(list.body.products[0]).not.toHaveProperty('baseStockMode');
  }
  await ctx.prisma.membership.update({
    where: { id: member.id },
    data: { permissionOverrides: { manageShop: true } },
  });
  await edit(resume).expect(200);
  await edit({ ...manual, expectedStockQuantity: 9, stockQuantity: 8 }).expect(200);
  const other = await createOrgWithLocation(
    ctx,
    await signUp(ctx, 'another@example.com'),
    'Studio Two',
  );
  const foreign = '/v1/organizations/' + other.orgId + '/locations/' + other.locationId;
  await ctx
    .http()
    .patch(foreign + '/products/' + id)
    .set(salon.owner.auth)
    .send(resume)
    .expect(404);
  const branch = await ctx
    .http()
    .post('/v1/organizations/' + salon.orgId + '/locations')
    .set(salon.owner.auth)
    .send({
      name: 'Studio Three',
      addressLine: 'Testowa 2',
      city: 'Warszawa',
      postalCode: '00-001',
    })
    .expect(201);
  await ctx.prisma.membershipLocation.updateMany({
    where: { membershipId: member.id },
    data: { locationId: branch.body.id },
  });
  await edit(resume).expect(404);
  await ctx.prisma.membership.delete({ where: { id: member.id } });
  await edit(resume).expect(404);
  expect(await stock(id)).toBe(8);
});
