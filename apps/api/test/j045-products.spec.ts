import { randomUUID } from 'node:crypto';
import type { Response, Test } from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { ShopStock } from '../../shared/shopStock';
import { registeredResponseSchema } from '../src/common/openapi';
import { localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';
import { verifiedSeller } from './seller-fixture';

let ctx: TestContext;
let owner: SignedInUser, outsider: SignedInUser;
let orgId: string, locationId: string, base: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.org');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Studio'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  outsider = await signUp(ctx, 'other@example.org');
  await createOrgWithLocation(ctx, outsider, 'Other studio');
});

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
function request(method: Method, path: string, data?: object, user = owner) {
  const http = ctx.http();
  const req = http[method](base + path).set(user.auth);
  if (method === 'post' && path === '/counter-sales') req.set('Idempotency-Key', randomUUID());
  return data ? req.send(data) : req;
}

async function error(req: Test, status: number, code: string) {
  const { body } = await req.expect(status);
  expectError(body, code);
  return body;
}

// Exercise the same URL with a different salon's owner before the legitimate request.
async function checked(
  method: Method,
  path: string,
  status: number,
  data?: object,
): Promise<Response> {
  const denied = await error(request(method, path, data, outsider), 404, 'NOT_FOUND');
  expect(denied).toEqual({
    error: { code: 'NOT_FOUND', message: 'Organization not found', requestId: expect.any(String) },
  });
  return request(method, path, data).expect(status);
}

// These strict schemas generate the saved OpenAPI components (see openapi.spec.ts).
async function json(name: string, method: Method, path: string, data?: object, status = 200) {
  const res = await checked(method, path, status, data);
  expect(res.type).toBe('application/json');
  expect(registeredResponseSchema(name).parse(res.body)).toEqual(res.body);
  return res.body;
}

const create = (fields: object = {}) =>
  json('Product', 'post', '/products', { name: 'Oil', priceGrosze: 2500, ...fields }, 201);

it('lists, exports, edits and removes products with and without stock and purchase data', async () => {
  const list = () => json('ProductList', 'get', '/products');
  const csv = async () => {
    const res = await checked('get', '/products/export.csv', 200);
    expect(res.type).toBe('text/csv');
    expect(res.text).toMatch(/^\uFEFFProdukt;/);
    return res.text.trimEnd().split('\r\n').slice(1);
  };
  expect((await list()).products).toEqual([]);
  expect(await csv()).toEqual([]);
  const free = await create({ name: 'Sample', priceGrosze: 0 });
  expect(free).toMatchObject({
    stockQuantity: null,
    supplier: null,
    barcode: null,
    purchasePriceGrosze: null,
  });
  const oil = await create({
    stockQuantity: 3,
    supplier: 'Lab',
    barcode: 'ABC',
    purchasePriceGrosze: 1200,
  });
  expect((await list()).products).toEqual([oil, free]);
  expect(await csv()).toEqual([
    'Oil;25,00;tak;3;;nie;12,00;Lab;0;ABC',
    'Sample;0,00;tak;;;nie;;;0;',
  ]);
  const path = '/products/' + oil.id;
  expect(
    await json('Product', 'patch', path, {
      stockQuantity: null,
      supplier: null,
      barcode: null,
      purchasePriceGrosze: null,
    }),
  ).toMatchObject({
    stockQuantity: null,
    supplier: null,
    barcode: null,
    purchasePriceGrosze: null,
  });
  expect(await json('Product', 'patch', path, { supplier: 'New' })).toMatchObject({
    supplier: 'New',
  });
  for (const product of [oil, free])
    expect((await checked('delete', '/products/' + product.id, 204)).text).toBe('');
  expect((await list()).products).toEqual([]);
  await error(request('delete', path), 404, 'NOT_FOUND');
  await error(request('get', '/products/export.csv?locale=bad'), 400, 'VALIDATION_ERROR');
  await error(request('post', '/products', {}), 400, 'VALIDATION_ERROR');
});

it('checks deliveries, stock counts, conflicts, write-offs and the stock journal', async () => {
  const { id: productId } = await create();
  const path = '/products/' + productId;
  const history = () => json('StockHistory', 'get', path + '/stock-history');
  expect((await history()).movements).toEqual([]);
  const counts = [{ productId, quantity: 0, expectedQuantity: null }];
  expect(await json('Stocktake', 'post', '/products/stocktake', { counts })).toMatchObject({
    products: [{ stockQuantity: 0 }],
  });
  expect(
    await json('StockDelivery', 'post', '/products/delivery', {
      items: [{ productId, quantity: 2 }],
    }),
  ).toMatchObject({ pieces: 2, list: [{ stockQuantity: 2 }] });
  const conflict = await error(
    request('post', '/products/stocktake', { counts }),
    409,
    'STOCK_CHANGED',
  );
  registeredResponseSchema('StocktakeConflict').parse(conflict);
  expect(conflict.changedProducts).toEqual([
    { productId, expectedQuantity: null, currentQuantity: 2 },
  ]);
  await json('Product', 'patch', path, { supplier: 'Lab', purchasePriceGrosze: 1000 });
  expect(
    await json('Stocktake', 'post', '/products/stocktake', {
      counts: [{ productId, quantity: 1, expectedQuantity: 2 }],
    }),
  ).toMatchObject({ changed: 1, missingPieces: 1 });
  expect(
    await json('StockDelivery', 'post', '/products/delivery', {
      items: [{ productId, quantity: 1 }],
    }),
  ).toMatchObject({ list: [{ supplier: 'Lab', stockQuantity: 2 }] });
  expect(await json('Product', 'post', path + '/restock', { quantity: 2 })).toMatchObject({
    stockQuantity: 4,
  });
  for (const note of ['Broken', undefined])
    await json('Product', 'post', path + '/write-off', { quantity: 1, note });
  expect((await history()).movements).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'write_off', note: 'Broken' }),
      expect.objectContaining({ kind: 'write_off', note: null }),
    ]),
  );
  await error(request('post', path + '/write-off', { quantity: 3 }), 409, 'OUT_OF_STOCK');
  await error(request('post', path + '/restock', { quantity: 0 }), 400, 'VALIDATION_ERROR');
  await error(request('post', '/products/delivery', { items: [] }), 400, 'VALIDATION_ERROR');
});

async function visit(date: string) {
  const service = await request('post', '/services', {
    name: 'Cut',
    durationMinutes: 30,
    priceGrosze: 8000,
  }).expect(201);
  const staff = await request('post', '/staff', {
    displayName: 'Eva',
    serviceIds: [service.body.id],
  }).expect(201);
  const customer = await ctx.prisma.customer.create({
    data: {
      organizationId: orgId,
      name: 'Adam',
      phone: '+48500100200',
      email: 'private@example.org',
    },
  });
  const startAt = new Date(zonedToInstant(date, 600, 'Europe/Warsaw'));
  const endAt = new Date(+startAt + 1800000);
  return ctx.prisma.appointment.create({
    data: {
      locationId,
      staffId: staff.body.id,
      serviceId: service.body.id,
      customerId: customer.id,
      status: 'completed',
      startAt,
      endAt,
      blockedUntil: endAt,
      source: 'manual',
      bufferMinutes: 0,
      durationMinutes: 30,
      priceGrosze: 8000,
    },
  });
}

it('keeps the visit sale snapshot without a seller or a linked product', async () => {
  const { id, staffId } = await visit(localToday(Date.now(), 'Europe/Warsaw'));
  const { id: productId } = await create();
  const path = '/appointments/' + id + '/products';
  const sales = (method: Method, suffix = '', data?: object) =>
    json('VisitProductSales', method, path + suffix, data, method === 'post' ? 201 : 200);
  expect((await sales('get')).sales).toEqual([]);
  for (const used of [true, false]) {
    const result = await json(
      'VisitProductSales',
      'put',
      '/appointments/' + id + '/used-products/' + productId,
      { used },
    );
    expect(result.usedProductIds).toEqual(used ? [productId] : undefined);
  }
  const added = await sales('post', '', { productId });
  expect(added.sales).toMatchObject([{ productId, saleStaffId: staffId }]);
  const suffix = '/' + added.sales[0].id;
  for (const saleStaffId of [null, staffId, null]) {
    expect((await sales('patch', suffix, { saleStaffId })).sales).toMatchObject([{ saleStaffId }]);
  }
  await checked('delete', '/products/' + productId, 204);
  expect((await sales('get')).sales).toMatchObject([
    { productId: null, name: 'Oil', saleStaffName: null },
  ]);
  expect((await sales('delete', suffix)).sales).toEqual([]);
});

it('limits counter and daily sales to the documented fields, including visits billed later', async () => {
  const date = localToday(Date.now(), 'Europe/Warsaw');
  const products = () => json('CounterProducts', 'get', '/counter-sales/products');
  const clients = () => json('CounterClients', 'get', '/counter-sales/clients');
  const day = () => json('DaySales', 'get', '/day-sales?date=' + date);
  expect((await products()).products).toEqual([]);
  expect((await clients()).visits).toEqual([]);
  expect((await day()).sales).toEqual([]);
  const { id: appointmentId, staffId } = await visit(date);
  expect((await clients()).visits).toMatchObject([{ appointmentId, name: 'Adam', onBill: true }]);
  const oil = await create({ stockQuantity: 3, barcode: 'ABC', purchasePriceGrosze: 1200 });
  const sample = await create({ name: 'Sample', priceGrosze: 0 });
  expect((await products()).products).toMatchObject([
    { id: oil.id, available: 3 },
    { id: sample.id, available: null },
  ]);
  const item = { productId: oil.id, quantity: 1, available: 3, unitPriceGrosze: 2500 };
  const free = { productId: sample.id, quantity: 1, available: null, unitPriceGrosze: 0 };
  const sell = (data: object) => json('CounterSale', 'post', '/counter-sales', data, 201);
  await error(
    request('post', '/counter-sales', {
      items: [{ ...item, unitPriceGrosze: 1 }],
      paymentMethod: 'cash',
    }),
    409,
    'PRICE_CHANGED',
  );
  const sale = await sell({ items: [item, free], paymentMethod: 'cash' });
  expect(sale).toMatchObject({
    appointmentId: null,
    sellerName: null,
    totalGrosze: 2500,
    lines: [{ remaining: 2 }, { remaining: null }],
  });
  const credited = await sell({
    items: [{ ...item, available: 2 }],
    paymentMethod: 'card',
    saleStaffId: staffId,
  });
  expect(credited.sellerName).toBe('Eva');
  expect(
    await sell({ items: [{ ...item, available: 1 }], paymentMethod: null, appointmentId }),
  ).toMatchObject({ id: null, appointmentId, paymentMethod: null });
  const summary = await day();
  expect(summary.totalGrosze).toBe(5000);
  expect(summary.sales).toHaveLength(2);
  for (const id of [sale.id, credited.id]) {
    expect(
      await json('CancelledCounterSale', 'post', '/counter-sales/' + id + '/cancel'),
    ).toMatchObject({ id });
  }
  expect((await day()).sales).toEqual([]);
  await error(request('get', '/day-sales?date=invalid'), 400, 'VALIDATION_ERROR');
});

it('returns only the shared ShopStock fields for empty stock, lots and promotions', async () => {
  // ShopStockController is excluded from OpenAPI. Check the exact wire shape against apps/shared.
  const untracked = await create();
  const untrackedPath = '/shop/stock/products/' + untracked.id;
  const empty: ShopStock = {
    version: expect.any(String),
    stockQuantity: null,
    free: null,
    held: 0,
    pending: null,
    lots: [],
    canAssign: false,
    priceGrosze: 2500,
    compareAtPriceGrosze: null,
  };
  const initial = await checked('get', untrackedPath, 200);
  expect(initial.body).toEqual(empty);
  const discounted = await checked('patch', untrackedPath, 200, {
    action: 'promotion',
    version: initial.body.version,
    priceGrosze: 1500,
  });
  expect(discounted.body).toEqual({ ...empty, priceGrosze: 1500, compareAtPriceGrosze: 2500 });
  await verifiedSeller(ctx, locationId, owner.userId);
  const card = await ctx.prisma.catalogProduct.create({
    data: { name: 'Comb', category: 'tools' },
  });
  const { id } = await create({
    name: 'Comb',
    catalogProductId: card.id,
    purchasePriceGrosze: 1300,
    stockQuantity: 3,
    inSalonShop: true,
    inMarketplace: true,
  });
  const path = '/shop/stock/products/' + id;
  const read = async () => (await checked('get', path, 200)).body as ShopStock;
  const edit = async (data: object) => (await checked('patch', path, 200, data)).body as ShopStock;
  const start = await read();
  const expected: ShopStock = {
    version: expect.any(String),
    stockQuantity: 3,
    free: 3,
    held: 0,
    pending: 3,
    lots: [],
    canAssign: true,
    priceGrosze: 2500,
    compareAtPriceGrosze: null,
  };
  expect(start).toEqual(expected);
  const added = await edit({
    version: start.version,
    action: 'add',
    quantity: 2,
    manufacturer: 'Lab',
    code: 'J045',
    expiresOn: null,
    paoMonths: 6,
  });
  expect(added).toEqual({
    ...expected,
    pending: 1,
    lots: [
      {
        id: expect.any(String),
        quantity: 2,
        manufacturer: 'Lab',
        code: 'J045',
        expiresOn: null,
        paoMonths: 6,
        held: 0,
        status: 'unchecked',
      },
    ],
  });
  expect(await read()).toEqual(added);
  const promo = { action: 'promotion', priceGrosze: 2000 };
  await error(
    request('patch', path, { version: start.version, ...promo }),
    409,
    'VERSION_CONFLICT',
  );
  const reduced = await edit({ version: added.version, ...promo });
  expect(reduced).toEqual({
    ...added,
    version: expect.any(String),
    priceGrosze: 2000,
    compareAtPriceGrosze: 2500,
  });
  expect(await edit({ version: reduced.version, action: 'promotion', priceGrosze: null })).toEqual({
    ...added,
    version: expect.any(String),
  });
});
