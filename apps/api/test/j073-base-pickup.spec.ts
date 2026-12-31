import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { BaseOrdersService } from '../src/shop/integrations/base-orders.service';
import { ReservationsService } from '../src/shop/reservations.service';
import {
  createOrgWithLocation,
  createTestApp,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** J073: products ordered for pickup after a finished visit and Base. Base is a stand-in. */

const TZ = 'Europe/Warsaw';
const TOKEN = '3001234-3005678-DEVONLYFAKETOKEN0000000000';
const EMAIL = 'anna.client@example.com';

let ctx: TestContext;
let owner: SignedInUser;
let slug: string;
let base: string;
let visitId: string;
let manage: string;
let productId: string;
let calls: [string, Record<string, unknown>][];
/** What Base has on its shelf (what the renewal reads). */
let stockInBase: number;

const ANSWERS: Record<string, object> = {
  getInventories: {
    inventories: [
      {
        inventory_id: 307,
        name: 'Sklep',
        price_groups: [105],
        default_price_group: 105,
        warehouses: ['bl_201'],
        default_warehouse: 'bl_201',
      },
    ],
  },
  getInventoryPriceGroups: {
    price_groups: [{ price_group_id: 105, name: 'Detal', currency: 'PLN' }],
  },
  getInventoryWarehouses: {
    warehouses: [{ warehouse_type: 'bl', warehouse_id: 201, name: 'Magazyn' }],
  },
  getOrderStatusList: {
    statuses: [502, 503, 504].map((id) => ({ id, name: `Status ${id}`, color: '#000' })),
  },
  addOrder: { order_id: 7001 },
  setOrderStatus: {},
};

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(async () => {
  await resetState(ctx);
  calls = [];
  stockInBase = 5;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (!String(input).startsWith('https://api.baselinker.com/')) {
      throw new Error(`Unexpected fetch ${String(input)}`);
    }
    const form = new URLSearchParams(String(init?.body));
    const method = form.get('method') ?? '';
    calls.push([method, JSON.parse(form.get('parameters') ?? '{}')]);
    if (method === 'addOrder') stockInBase -= 1;
    const body =
      method === 'getInventoryProductsList'
        ? {
            products: {
              '9001': {
                id: 9001,
                name: 'Wosk',
                prices: { '105': 50 },
                stock: { bl_201: stockInBase },
              },
            },
          }
        : ANSWERS[method];
    if (!body) throw new Error(`Unexpected Base method ${method}`);
    return new Response(JSON.stringify({ status: 'SUCCESS', ...body }), {
      headers: { 'Content-Type': 'application/json' },
    });
  });

  owner = await signUp(ctx, 'owner@example.com');
  const org = await createOrgWithLocation(ctx, owner, 'Barber');
  slug = org.slug;
  base = `/v1/organizations/${org.orgId}/locations/${org.locationId}`;
  const post = async (path: string, body: object) =>
    (await ctx.http().post(`${base}${path}`).set(owner.auth).send(body).expect(201)).body
      .id as string;
  const serviceId = await post('/services', {
    name: 'Strzyżenie',
    durationMinutes: 30,
    priceGrosze: 8000,
  });
  const staffId = await post('/staff', { displayName: 'Kasia', serviceIds: [serviceId] });
  await ctx
    .http()
    .put(`${base}/staff/${staffId}/working-hours`)
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '09:00', end: '18:00' }],
      })),
    })
    .expect(200);
  const { version } = (await ctx.http().get(base).set(owner.auth).expect(200)).body;
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  productId = await post('/products', {
    name: 'Wosk',
    priceGrosze: 5000,
    stockQuantity: 5,
    inSalonShop: true,
  });
  await ctx.prisma.product.update({
    where: { id: productId },
    data: { externalRef: 'base:307:9001', inSalonShop: true },
  });
  const integration = `${base}/shop/integrations/base`;
  await ctx.http().put(integration).set(owner.auth).send({ token: TOKEN }).expect(200);
  await ctx
    .http()
    .patch(integration)
    .set(owner.auth)
    .send({ inventoryId: '307', priceGroupId: '105', warehouseId: 'bl_201' })
    .expect(200);
  await ctx
    .http()
    .put(`${integration}/orders`)
    .set(owner.auth)
    .send({ enabled: true, newStatusId: '502', handedStatusId: '503', cancelledStatusId: '504' })
    .expect(200);

  // The client books, comes, and the salon notes that the wax was used.
  const day = addDays(localToday(Date.now(), TZ), 3);
  const hold = await ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ serviceId, staffId, start: new Date(zonedToInstant(day, 600, TZ)).toISOString() })
    .expect(201);
  const url = `/v1/public/holds/${hold.body.holdId}`;
  await ctx
    .http()
    .post(`${url}/code`)
    .send({
      holdToken: hold.body.holdToken,
      name: 'Anna Kowalska',
      phone: '+48 600 100 200',
      email: EMAIL,
      locale: 'pl',
      acceptTerms: true,
    })
    .expect(202);
  const code = ctx.mail.lastTo(EMAIL)?.text.match(/\b(\d{6})\b/)?.[1];
  const booked = await ctx
    .http()
    .post(`${url}/confirm`)
    .send({ holdToken: hold.body.holdToken, code })
    .expect(200);
  visitId = booked.body.appointment.id;
  manage = `/v1/public/appointments/${booked.body.manageToken}/products`;
  const start = Date.now() - 2 * 3_600_000;
  await ctx.prisma.appointment.update({
    where: { id: visitId },
    data: {
      status: 'completed',
      startAt: new Date(start),
      endAt: new Date(start + 1_800_000),
      blockedUntil: new Date(start + 1_800_000),
      usedProducts: { create: { productId } },
    },
  });
  calls = [];
});

const push = () => ctx.app.get(BaseOrdersService).pushDue();
const pickup = () => ctx.http().post(`${manage}/pickup`).send({ productId }).expect(200);
const reservation = () => ctx.prisma.productReservation.findFirstOrThrow();
const stock = async () =>
  (await ctx.prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity;
const renew = () =>
  ctx.http().post(`${base}/shop/integrations/base/sync`).set(owner.auth).expect(200);

it('takes a product ordered after the visit off Base, so a renewal cannot bring the sold piece back', async () => {
  await pickup();
  const row = await reservation();
  expect(row).toMatchObject({ afterVisitPickup: true, status: 'reserved' });

  expect(await push()).toBe(1);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject([
    'addOrder',
    {
      order_status_id: 502,
      extra_field_1: row.id,
      products: [{ product_id: '9001', quantity: 1 }],
    },
  ]);
  expect(JSON.stringify(calls[0])).toContain('Odbiór po wizycie');
  expect(await push()).toBe(0);
  // The waiting piece is still on the shelf here, though Base already took it off.
  await renew();
  expect(await stock()).toBe(5);

  await ctx
    .http()
    .post(`${base}/appointments/${visitId}/reservations/${row.id}/hand-over`)
    .set(owner.auth)
    .send({})
    .expect(200);
  expect(await stock()).toBe(4);
  calls = [];
  expect(await push()).toBe(1);
  expect(calls).toEqual([['setOrderStatus', { order_id: 7001, status_id: 503 }]]);
  await ctx.prisma.shopIntegration.updateMany({ data: { lastSyncAt: null } });
  await renew();
  expect(await stock()).toBe(4);
});

it('cancels the order in Base when nobody collects the product in time', async () => {
  await pickup();
  await push();
  calls = [];
  expect(
    await ctx.app.get(ReservationsService).expireOverdue(new Date(Date.now() + 60 * 86_400_000)),
  ).toBe(1);
  expect(await push()).toBe(1);
  expect(calls).toEqual([['setOrderStatus', { order_id: 7001, status_id: 504 }]]);
});

it('sends nothing for an ordinary reservation still waiting at a finished visit', async () => {
  // Put aside before the visit while the orders were off: the salon hands it over at the till.
  await pickup();
  await ctx.prisma.productReservation.updateMany({ data: { afterVisitPickup: false } });
  expect(await push()).toBe(0);
  expect(calls).toEqual([]);
});
