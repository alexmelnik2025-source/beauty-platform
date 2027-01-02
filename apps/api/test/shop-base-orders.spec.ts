import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../src/config/config';
import { SecretBox } from '../src/shop/integrations/secret-box';
import { BaseApi } from '../src/shop/integrations/base-api';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { BaseOrdersService, MAX_ORDER_FAILS } from '../src/shop/integrations/base-orders.service';
import { ReservationsService } from '../src/shop/reservations.service';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * Task Q4 (part 5): "Zamówienia do Base" — a product imported from the seller's Base and put aside
 * for a visit becomes an order in that Base; handing it over or the reservation ending moves the
 * order to the chosen status. Base is a stand-in (fetch is replaced): no real token is used.
 */

const TZ = 'Europe/Warsaw';
const TOKEN = '3001234-3005678-DEVONLYFAKETOKEN0000000000';
const CLIENT = {
  name: 'Anna Kowalska',
  phone: '+48 600 100 200',
  email: 'anna.client@example.com',
  locale: 'pl',
  acceptTerms: true,
};

let ctx: TestContext;
let owner: SignedInUser;
let staffUser: SignedInUser;
let slug: string;
let base: string;
let integrations: string;
let serviceId: string;
let staffId: string;
let day: string;
let pomadeId: string;

/** Calls Base received: [method, parameters]. */
let calls: [string, Record<string, unknown>][];
/** Make the next addOrder fail with a Base error. */
let failOrders: boolean;
/** Task 606: Base makes the order, but its answer never arrives (the connection breaks). */
let loseAnswer: boolean;
/** The orders Base has (what getOrders answers). */
let ordersInBase: Record<string, unknown>[];
let nextOrderId: number;
/** What getInventoryProductsList answers (the seller's catalogue in Base). */
let listed: Record<string, unknown>;

const BASE = {
  getInventories: {
    inventories: [
      {
        inventory_id: 307,
        name: 'Sklep GESTALT',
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
    warehouses: [{ warehouse_type: 'bl', warehouse_id: 201, name: 'Magazyn Wola' }],
  },
  getOrderStatusList: {
    statuses: [
      { id: 501, name: 'Nowe zamówienia', color: '#00f' },
      { id: 502, name: 'Do odbioru w salonie', color: '#0f0' },
      { id: 503, name: 'Odebrane', color: '#999' },
      { id: 504, name: 'Anulowane', color: '#f00' },
    ],
  },
  setOrderStatus: {},
} as Record<string, Record<string, unknown>>;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  calls = [];
  failOrders = false;
  loseAnswer = false;
  ordersInBase = [];
  nextOrderId = 7001;
  listed = {};
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (!String(input).startsWith('https://api.baselinker.com/')) {
      throw new Error(`Unexpected fetch ${String(input)}`);
    }
    const form = new URLSearchParams(String(init?.body));
    const method = form.get('method') ?? '';
    calls.push([method, JSON.parse(form.get('parameters') ?? '{}')]);
    const json = (body: object) =>
      new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
    if (new Headers(init?.headers).get('X-BLToken') !== TOKEN) {
      return json({ status: 'ERROR', error_code: 'ERROR_BAD_TOKEN', error_message: 'Bad token' });
    }
    if (method === 'addOrder') {
      if (failOrders) {
        return json({
          status: 'ERROR',
          error_code: 'ERROR_PRODUCT',
          error_message: 'Brak produktu',
        });
      }
      const params = calls[calls.length - 1]![1];
      const order_id = nextOrderId++;
      ordersInBase.push({
        order_id,
        date_add: params.date_add,
        email: params.email,
        extra_field_1: params.extra_field_1,
      });
      if (loseAnswer) return new Response('', { status: 502 });
      return json({ status: 'SUCCESS', order_id });
    }
    if (method === 'getOrders') {
      const params = calls[calls.length - 1]![1] as { filter_email?: string; date_from: number };
      return json({
        status: 'SUCCESS',
        orders: ordersInBase.filter(
          (o) =>
            (o.date_add as number) >= params.date_from &&
            (!params.filter_email || o.email === params.filter_email),
        ),
      });
    }
    if (method === 'getInventoryProductsList') return json({ status: 'SUCCESS', products: listed });
    const answer = BASE[method];
    return answer
      ? json({ status: 'SUCCESS', ...answer })
      : json({ status: 'ERROR', error_code: 'ERROR_UNKNOWN_METHOD', error_message: method });
  });

  owner = await signUp(ctx, 'owner@example.com');
  const org = await createOrgWithLocation(ctx, owner, 'Barber');
  slug = org.slug;
  base = `/v1/organizations/${org.orgId}/locations/${org.locationId}`;
  integrations = `${base}/shop/integrations/base`;
  staffUser = await signUp(ctx, 'kasia@example.com');
  await ctx.prisma.membership.create({
    data: {
      userId: staffUser.userId,
      organizationId: org.orgId,
      role: 'staff',
      locations: { create: [{ locationId: org.locationId }] },
    },
  });
  serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
      .expect(201)
  ).body.id;
  staffId = (
    await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Kasia', serviceIds: [serviceId] })
      .expect(201)
  ).body.id;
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
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  day = addDays(localToday(Date.now(), TZ), 3);

  // Base connected, catalogue chosen, one product "imported" from it.
  await ctx.http().put(integrations).set(owner.auth).send({ token: TOKEN }).expect(200);
  await ctx
    .http()
    .patch(integrations)
    .set(owner.auth)
    .send({ inventoryId: '307', priceGroupId: '105', warehouseId: 'bl_201' })
    .expect(200);
  pomadeId = (
    await ctx
      .http()
      .post(`${base}/products`)
      .set(owner.auth)
      .send({ name: 'Reuzel Pink Pomade', priceGrosze: 6999, stockQuantity: 5, inSalonShop: true })
      .expect(201)
  ).body.id;
  await ctx.prisma.product.update({
    where: { id: pomadeId },
    data: { externalRef: 'base:307:9001', inSalonShop: true },
  });
  calls = [];
});

afterEach(() => {
  vi.restoreAllMocks();
});

const shape = (name: string, body: unknown) =>
  expect(registeredResponseSchema(name).safeParse(body).error?.issues ?? []).toEqual([]);

const at = (hh: number) => new Date(zonedToInstant(day, hh * 60, TZ)).toISOString();

function lastCode(): string {
  const match = ctx.mail.lastTo(CLIENT.email)?.text.match(/\b(\d{6})\b/);
  if (!match?.[1]) throw new Error('no code sent');
  return match[1];
}

/** Books online; returns the visit id and its "manage" token. */
async function book(hh: number) {
  const h = await ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ serviceId, staffId, start: at(hh) })
    .expect(201);
  await ctx
    .http()
    .post(`/v1/public/holds/${h.body.holdId}/code`)
    .send({ holdToken: h.body.holdToken, ...CLIENT })
    .expect(202);
  const c = await ctx
    .http()
    .post(`/v1/public/holds/${h.body.holdId}/confirm`)
    .send({ holdToken: h.body.holdToken, code: lastCode() })
    .expect(200);
  return { id: c.body.appointment.id as string, token: c.body.manageToken as string };
}

const putAside = async (token: string, productId = pomadeId, quantity = 1) =>
  (
    await ctx
      .http()
      .post(`/v1/public/appointments/${token}/products`)
      .send({ productId, quantity })
      .expect(200)
  ).body.reservations as { id: string }[];

const turnOn = (body: object) =>
  ctx.http().put(`${integrations}/orders`).set(owner.auth).send(body);

/** One round of the scheduler; how many sellers sent something. */
const push = () => ctx.app.get(BaseOrdersService).pushDue();

const methods = () => calls.map((c) => c[0]);

describe('"Zamówienia do Base" (task Q4, part 5)', () => {
  it('lists the order statuses and takes only statuses of this Base, owners and managers only', async () => {
    const statuses = await ctx
      .http()
      .get(`${integrations}/order-statuses`)
      .set(owner.auth)
      .expect(200);
    shape('BaseOrderStatuses', statuses.body);
    expect(statuses.body.statuses[1]).toEqual({ id: '502', name: 'Do odbioru w salonie' });

    const before = await ctx.http().get(integrations).set(owner.auth).expect(200);
    shape('BaseIntegration', before.body);
    expect(before.body.orders).toEqual({
      enabled: false,
      newStatusId: null,
      handedStatusId: null,
      cancelledStatusId: null,
      failing: 0,
    });

    expectError((await turnOn({ enabled: true }).expect(400)).body, 'VALIDATION_ERROR');
    expectError(
      (await turnOn({ enabled: true, newStatusId: '999' }).expect(422)).body,
      'BASE_INVALID_CHOICE',
    );
    expectError(
      (
        await ctx
          .http()
          .put(`${integrations}/orders`)
          .set(staffUser.auth)
          .send({ enabled: false })
          .expect(403)
      ).body,
      'FORBIDDEN',
    );

    const on = await turnOn({
      enabled: true,
      newStatusId: '502',
      handedStatusId: '503',
      cancelledStatusId: '504',
    }).expect(200);
    shape('BaseIntegration', on.body);
    expect(on.body.orders).toMatchObject({
      enabled: true,
      newStatusId: '502',
      handedStatusId: '503',
      cancelledStatusId: '504',
    });

    // Turning it off keeps working without asking Base.
    calls = [];
    const off = await turnOn({ enabled: false }).expect(200);
    expect(off.body.orders.enabled).toBe(false);
    expect(calls).toEqual([]);
  });

  it('sends a product put aside as an order, then its handing over', async () => {
    const visit = await book(10);
    // Off: nothing goes to Base.
    await putAside(visit.token);
    expect(await push()).toBe(0);
    expect(methods()).toEqual([]);

    await turnOn({
      enabled: true,
      newStatusId: '502',
      handedStatusId: '503',
      cancelledStatusId: '504',
    }).expect(200);
    calls = [];
    // A product the salon added by hand (not from Base) never goes there.
    const own = (
      await ctx
        .http()
        .post(`${base}/products`)
        .set(owner.auth)
        .send({ name: 'Grzebień', priceGrosze: 1500, inSalonShop: true })
        .expect(201)
    ).body.id as string;
    await putAside(visit.token, own);

    expect(await push()).toBe(1);
    expect(methods()).toEqual(['addOrder']);
    const order = calls[0]?.[1] as Record<string, unknown>;
    expect(order).toMatchObject({
      order_status_id: 502,
      currency: 'PLN',
      paid: false,
      delivery_method: 'Odbiór w salonie',
      delivery_fullname: CLIENT.name,
      email: CLIENT.email,
      products: [
        expect.objectContaining({
          storage: 'db',
          product_id: '9001',
          name: 'Reuzel Pink Pomade',
          price_brutto: 69.99,
          quantity: 1,
          warehouse_id: 201,
        }),
      ],
    });
    expect(String(order.admin_comments)).toContain('Odbiór przy wizycie');
    const sent = await ctx.prisma.productReservation.findFirstOrThrow({
      where: { productId: pomadeId },
    });
    expect(sent).toMatchObject({ baseOrderId: '7001', baseOrderState: 'reserved' });
    expect(order.extra_field_1).toBe(sent.id);

    // Nothing new: nothing is sent again.
    calls = [];
    expect(await push()).toBe(0);
    expect(calls).toEqual([]);

    // The visit took place, the product is handed over: the order moves to "Odebrane".
    const past = new Date(Date.now() - 2 * 60 * 60_000);
    await ctx.prisma.appointment.update({
      where: { id: visit.id },
      data: {
        startAt: past,
        endAt: new Date(past.getTime() + 30 * 60_000),
        blockedUntil: new Date(past.getTime() + 30 * 60_000),
      },
    });
    const v = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } });
    await ctx
      .http()
      .post(`${base}/appointments/${visit.id}/status`)
      .set(owner.auth)
      .send({ version: v.version, status: 'completed' })
      .expect(200);
    await ctx
      .http()
      .post(`${base}/appointments/${visit.id}/reservations/${sent.id}/hand-over`)
      .set(owner.auth)
      .expect(200);
    expect(await push()).toBe(1);
    expect(calls).toEqual([['setOrderStatus', { order_id: 7001, status_id: 503 }]]);
    expect(
      (await ctx.prisma.productReservation.findUniqueOrThrow({ where: { id: sent.id } }))
        .baseOrderState,
    ).toBe('handed');

    // The log shows the rounds that sent orders.
    const runs = await ctx.http().get(`${integrations}/runs`).set(owner.auth).expect(200);
    expect(runs.body.runs.filter((r: { trigger: string }) => r.trigger === 'orders')).toHaveLength(
      2,
    );
  });

  it('a reservation taken back, expired or on a cancelled visit cancels its order', async () => {
    await turnOn({ enabled: true, newStatusId: '502', cancelledStatusId: '504' }).expect(200);
    const first = await book(10);
    const second = await book(12);
    const third = await book(14);
    const [r1] = await putAside(first.token);
    await putAside(second.token);
    await putAside(third.token);
    calls = [];
    expect(await push()).toBe(1);
    expect(methods()).toEqual(['addOrder', 'addOrder', 'addOrder']);

    calls = [];
    // Taken back by the client.
    await ctx
      .http()
      .delete(`/v1/public/appointments/${first.token}/products/${r1?.id}`)
      .expect(200);
    // The visit cancelled.
    await ctx
      .http()
      .post(`/v1/public/appointments/${second.token}/cancel`)
      .set('Idempotency-Key', 'cancel-second')
      .send({})
      .expect(200);
    // Not picked up in time.
    const long = new Date(Date.now() - 30 * 24 * 60 * 60_000);
    await ctx.prisma.appointment.update({
      where: { id: third.id },
      data: {
        startAt: long,
        endAt: new Date(long.getTime() + 30 * 60_000),
        blockedUntil: new Date(long.getTime() + 30 * 60_000),
      },
    });
    expect(await ctx.app.get(ReservationsService).expireOverdue()).toBe(1);

    expect(await push()).toBe(1);
    expect(calls.map(([m, p]) => [m, p.status_id])).toEqual([
      ['setOrderStatus', 504],
      ['setOrderStatus', 504],
      ['setOrderStatus', 504],
    ]);

    // A reservation that never reached Base and was cancelled is not sent at all.
    const fourth = await book(16);
    await putAside(fourth.token);
    await ctx
      .http()
      .post(`/v1/public/appointments/${fourth.token}/cancel`)
      .set('Idempotency-Key', 'cancel-fourth')
      .send({})
      .expect(200);
    calls = [];
    expect(await push()).toBe(0);
    expect(calls).toEqual([]);
  });

  it('without a status for the end, the order is left as it is in Base', async () => {
    await turnOn({ enabled: true, newStatusId: '502' }).expect(200);
    const visit = await book(10);
    const [r] = await putAside(visit.token);
    await push();
    calls = [];
    await ctx.http().delete(`/v1/public/appointments/${visit.token}/products/${r?.id}`).expect(200);
    expect(await push()).toBe(1);
    expect(calls).toEqual([]);
    expect(
      (await ctx.prisma.productReservation.findUniqueOrThrow({ where: { id: r?.id } }))
        .baseOrderState,
    ).toBe('cancelled');
  });

  it('a failing order is tried a few times, shown in the status, and again on "Synchronizuj teraz"', async () => {
    await turnOn({ enabled: true, newStatusId: '502' }).expect(200);
    const visit = await book(10);
    await putAside(visit.token);
    failOrders = true;
    for (let i = 0; i < MAX_ORDER_FAILS + 2; i += 1) await push();
    expect(methods().filter((m) => m === 'addOrder')).toHaveLength(MAX_ORDER_FAILS);
    const row = await ctx.prisma.productReservation.findFirstOrThrow();
    expect(row).toMatchObject({ baseOrderId: null, baseOrderFails: MAX_ORDER_FAILS });
    expect(row.baseOrderError).toContain('Brak produktu');

    const status = await ctx.http().get(integrations).set(owner.auth).expect(200);
    expect(status.body.orders.failing).toBe(1);
    const runs = await ctx.http().get(`${integrations}/runs`).set(owner.auth).expect(200);
    expect(runs.body.runs[0]).toMatchObject({
      trigger: 'orders',
      changed: 0,
      errorCode: 'BASE_ERROR',
    });

    // Base fixed: "Synchronizuj teraz" sends it before renewing stock.
    failOrders = false;
    calls = [];
    await ctx.http().post(`${integrations}/sync`).set(owner.auth).expect(200);
    // Task 606: after a failure Base is first asked whether the order got there after all.
    expect(methods().slice(0, 2)).toEqual(['getOrders', 'addOrder']);
    expect(await ctx.prisma.productReservation.findFirstOrThrow()).toMatchObject({
      baseOrderId: '7001',
      baseOrderFails: 0,
      baseOrderError: null,
    });
    expect(
      (await ctx.http().get(integrations).set(owner.auth).expect(200)).body.orders.failing,
    ).toBe(0);
  });

  it('finds the original order even after the customer changed email', async () => {
    await turnOn({ enabled: true, newStatusId: '502' }).expect(200);
    const visit = await book(10);
    await putAside(visit.token);
    loseAnswer = true;
    expect(await push()).toBe(0);
    loseAnswer = false;
    await ctx.prisma.customer.updateMany({
      where: { email: CLIENT.email },
      data: { email: 'new@example.com' },
    });
    expect(await push()).toBe(1);
    expect(ordersInBase).toHaveLength(1);
    expect(await ctx.prisma.productReservation.findFirstOrThrow()).toMatchObject({
      baseOrderId: '7001',
    });
  });

  it.each(['truncated', 'malformed'])('never resends an order after a %s search', async (kind) => {
    await turnOn({ enabled: true, newStatusId: '502' }).expect(200);
    await putAside((await book(10)).token);
    loseAnswer = true;
    await push();
    loseAnswer = false;
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const form = new URLSearchParams(String(init?.body));
      if (form.get('method') !== 'getOrders') return answer(input, init);
      const { id_from } = JSON.parse(form.get('parameters')!) as { id_from: number };
      const orders =
        kind === 'truncated'
          ? Array.from({ length: 100 }, (_, i) => ({ order_id: id_from + i + 1 }))
          : undefined;
      return Response.json({ status: 'SUCCESS', orders });
    });
    await push();
    expect(ordersInBase).toHaveLength(1);
    expect(await ctx.prisma.productReservation.findFirstOrThrow()).toMatchObject({
      baseOrderId: null,
      baseOrderState: 'sending',
      baseOrderFails: 2,
    });
    vi.mocked(fetch).mockImplementation(answer);
    expect(await push()).toBe(1);
    expect(ordersInBase).toHaveLength(1);
  });

  it('finds the original order behind 700 newer ones', async () => {
    await turnOn({ enabled: true, newStatusId: '502' }).expect(200);
    await putAside((await book(10)).token);
    loseAnswer = true;
    await push();
    loseAnswer = false;
    const { id } = await ctx.prisma.productReservation.findFirstOrThrow();
    const orders = Array.from({ length: 750 }, (_, i) => ({
      order_id: 7001 + i,
      extra_field_1: i === 700 ? id : '',
    }));
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const form = new URLSearchParams(String(init?.body));
      if (form.get('method') !== 'getOrders') return answer(input, init);
      const { id_from } = JSON.parse(form.get('parameters')!) as { id_from: number };
      const page = orders.filter((o) => o.order_id >= id_from).slice(0, 100);
      return Response.json({ status: 'SUCCESS', orders: page });
    });
    expect(await push()).toBe(1);
    expect(ordersInBase).toHaveLength(1);
    expect(await ctx.prisma.productReservation.findFirstOrThrow()).toMatchObject({
      baseOrderId: '7701',
      baseOrderError: null,
    });
  });

  it('stops sending waiting orders when Base is disconnected during the first one', async () => {
    await turnOn({ enabled: true, newStatusId: '502' }).expect(200);
    await putAside((await book(10)).token);
    await putAside((await book(11)).token);
    const api = ctx.app.get(BaseApi);
    const add = api.addOrder.bind(api);
    vi.spyOn(api, 'addOrder').mockImplementationOnce(async (...args) => {
      const id = await add(...args);
      await ctx.http().delete(integrations).set(owner.auth).expect(200);
      return id;
    });
    const result = await push();
    expect(ordersInBase).toHaveLength(1);
    expect(result).toBe(1);
    expect(await ctx.prisma.shopSyncRun.count()).toBe(0);
  });

  it('does not send a second order while another worker is waiting for Base', async () => {
    await turnOn({ enabled: true, newStatusId: '502' }).expect(200);
    await putAside((await book(10)).token);
    const api = ctx.app.get(BaseApi);
    const other = new BaseOrdersService(
      ctx.prisma,
      api,
      ctx.app.get(SecretBox),
      ctx.app.get(APP_CONFIG),
    );
    const add = api.addOrder.bind(api);
    vi.spyOn(api, 'addOrder').mockImplementationOnce(async (...args) => {
      await other.pushDue();
      return add(...args);
    });
    expect(await push()).toBe(1);
    expect(ordersInBase).toHaveLength(1);
    expect(methods().filter((m) => m === 'addOrder')).toHaveLength(1);
  });

  it('keeps a sale made while the warehouse count was on its way from Base', async () => {
    const visit = await book(10);
    const past = new Date(Date.now() - 2 * 60 * 60_000);
    const end = new Date(past.getTime() + 30 * 60_000);
    await ctx.prisma.appointment.update({
      where: { id: visit.id },
      data: { startAt: past, endAt: end, blockedUntil: end, status: 'completed' },
    });
    listed = { '9001': { id: 9001, prices: { '105': 65 }, stock: { bl_201: 5 } } };
    const api = ctx.app.get(BaseApi);
    const list = api.listProducts.bind(api);
    vi.spyOn(api, 'listProducts').mockImplementationOnce(async (...args) => {
      const products = await list(...args);
      await ctx
        .http()
        .post(`${base}/appointments/${visit.id}/products`)
        .set(owner.auth)
        .set('Idempotency-Key', 'during-sync')
        .send({ productId: pomadeId, quantity: 1 })
        .expect(201);
      return products;
    });
    const response = await ctx
      .http()
      .post(integrations + '/sync')
      .set(owner.auth)
      .expect(200);
    expect(response.body.errorCode).toBeNull();
    expect(await ctx.prisma.productSale.count({ where: { productId: pomadeId } })).toBe(1);
    expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id: pomadeId } })).toMatchObject({
      stockQuantity: 4,
      priceGrosze: 6500,
    });
  });

  it('an order whose answer from Base was lost is found there, not made a second time (task 606)', async () => {
    await turnOn({ enabled: true, newStatusId: '502', cancelledStatusId: '504' }).expect(200);
    const visit = await book(10);
    await putAside(visit.token);
    loseAnswer = true;
    calls = [];
    expect(await push()).toBe(0);
    expect(methods()).toEqual(['addOrder']);
    let row = await ctx.prisma.productReservation.findFirstOrThrow();
    expect(row).toMatchObject({ baseOrderId: null, baseOrderState: 'sending', baseOrderFails: 1 });
    expect(ordersInBase).toHaveLength(1);

    // The connection is back: Base is asked first and the order it already has is written down.
    loseAnswer = false;
    calls = [];
    expect(await push()).toBe(1);
    expect(methods()).toEqual(['getOrders']);
    expect(calls[0]![1]).toMatchObject({
      filter_email: CLIENT.email,
      get_unconfirmed_orders: true,
      id_from: 0,
    });
    row = await ctx.prisma.productReservation.findFirstOrThrow();
    expect(row).toMatchObject({
      baseOrderId: '7001',
      baseOrderState: 'reserved',
      baseOrderFails: 0,
      baseOrderError: null,
    });
    expect(ordersInBase).toHaveLength(1);

    // Nothing more to send; the stock from Base counts this open order once.
    calls = [];
    expect(await push()).toBe(0);
    expect(methods()).toEqual([]);
  });

  it('a lost answer on a reservation taken back meanwhile: the order found in Base is cancelled (task 606)', async () => {
    await turnOn({ enabled: true, newStatusId: '502', cancelledStatusId: '504' }).expect(200);
    const visit = await book(10);
    const [reservation] = await putAside(visit.token);
    loseAnswer = true;
    await push();
    await ctx
      .http()
      .delete(`/v1/public/appointments/${visit.token}/products/${reservation!.id}`)
      .expect(200);

    loseAnswer = false;
    calls = [];
    expect(await push()).toBe(1);
    expect(calls.map((c) => [c[0], c[1].status_id])).toEqual([
      ['getOrders', undefined],
      ['setOrderStatus', 504],
    ]);
    expect(await ctx.prisma.productReservation.findFirstOrThrow()).toMatchObject({
      baseOrderId: '7001',
      baseOrderState: 'cancelled',
      baseOrderFails: 0,
    });
    expect(ordersInBase).toHaveLength(1);
  });

  it('a lost answer when Base in fact made no order: the reservation is sent once, an ended one is let go (task 606)', async () => {
    await turnOn({ enabled: true, newStatusId: '502', cancelledStatusId: '504' }).expect(200);
    const first = await book(10);
    const second = await book(11);
    await putAside(first.token);
    const [onSecond] = await putAside(second.token);
    // Base took neither order (it answered with an error page before writing anything).
    failOrders = true;
    await push();
    await ctx.prisma.productReservation.updateMany({ data: { baseOrderState: 'sending' } });
    await ctx
      .http()
      .delete(`/v1/public/appointments/${second.token}/products/${onSecond!.id}`)
      .expect(200);

    failOrders = false;
    calls = [];
    expect(await push()).toBe(1);
    expect(methods()).toEqual(['getOrders', 'addOrder', 'getOrders']);
    const rows = await ctx.prisma.productReservation.findMany({ orderBy: { createdAt: 'asc' } });
    expect(rows.map((r) => [r.status, r.baseOrderId, r.baseOrderState, r.baseOrderFails])).toEqual([
      ['reserved', '7001', 'reserved', 0],
      ['cancelled', null, null, 0],
    ]);
    expect(ordersInBase).toHaveLength(1);
  });

  it.each(['sent', 'lost', 'local'])(
    'counts a handed reservation once (%s order, N66)',
    async (state) => {
      const visit = await book(10);
      const [reservation] = await putAside(visit.token, pomadeId, 2);
      if (state !== 'local') {
        await turnOn({ enabled: true, newStatusId: '502', handedStatusId: '503' }).expect(200);
        loseAnswer = state === 'lost';
        await push();
        loseAnswer = false;
      }
      const startAt = new Date(Date.now() - 2 * 60 * 60_000);
      const endAt = new Date(+startAt + 30 * 60_000);
      await ctx.prisma.appointment.update({
        where: { id: visit.id },
        data: { startAt, endAt, blockedUntil: endAt, status: 'completed' },
      });
      await ctx
        .http()
        .post(`${base}/appointments/${visit.id}/reservations/${reservation!.id}/hand-over`)
        .set(owner.auth)
        .expect(200);
      listed = {
        '9001': { id: 9001, prices: { '105': 65 }, stock: { bl_201: state === 'local' ? 5 : 3 } },
      };
      const run = await ctx
        .http()
        .post(integrations + '/sync')
        .set(owner.auth)
        .expect(200);
      expect(run.body.errorCode).toBeNull();
      expect(
        (await ctx.prisma.product.findUniqueOrThrow({ where: { id: pomadeId } })).stockQuantity,
      ).toBe(3);
      expect(await ctx.prisma.baseStockOutbox.findMany()).toMatchObject([
        {
          reservationId: reservation!.id,
          target: state === 'local' ? 3 : null,
          confirmedAt: state === 'local' ? null : expect.any(Date),
        },
      ]);
      expect(methods()).not.toContain('updateInventoryProductsStock');
    },
  );

  it('keeps the pieces of a handed order that was taken back at the visit (N66, N69)', async () => {
    await turnOn({ enabled: true, newStatusId: '502', handedStatusId: '503' }).expect(200);
    const visit = await book(10);
    const [reservation] = await putAside(visit.token, pomadeId, 2);
    await push();
    const startAt = new Date(Date.now() - 2 * 60 * 60_000);
    const endAt = new Date(+startAt + 30 * 60_000);
    await ctx.prisma.appointment.update({
      where: { id: visit.id },
      data: { startAt, endAt, blockedUntil: endAt, status: 'completed' },
    });
    const path = `${base}/appointments/${visit.id}`;
    const handOver = () =>
      ctx
        .http()
        .post(`${path}/reservations/${reservation!.id}/hand-over`)
        .set(owner.auth)
        .expect(200);
    await handOver();
    await push();
    const where = { id: reservation!.id };
    const { saleId } = await ctx.prisma.productReservation.findUniqueOrThrow({ where });
    await ctx.http().delete(`${path}/products/${saleId}`).set(owner.auth).expect(200);
    expect(await ctx.prisma.productReservation.findUniqueOrThrow({ where })).toMatchObject({
      status: 'reserved',
      baseOrderState: 'handed',
    });
    // Base took the two pieces when the order was made and still counts them as gone.
    listed = { '9001': { id: 9001, prices: { '105': 65 }, stock: { bl_201: 3 } } };
    const synced = async () => {
      await ctx.prisma.shopIntegration.updateMany({ data: { lastSyncAt: null } });
      const run = await ctx
        .http()
        .post(integrations + '/sync')
        .set(owner.auth)
        .expect(200);
      expect(run.body.errorCode).toBeNull();
      expect(await ctx.prisma.baseStockOutbox.count({ where: { confirmedAt: null } })).toBe(0);
      return (await ctx.prisma.product.findUniqueOrThrow({ where: { id: pomadeId } }))
        .stockQuantity;
    };
    expect(await synced()).toBe(5);
    await handOver();
    expect(await synced()).toBe(3);
    expect(methods()).not.toContain('updateInventoryProductsStock');
  });

  it('adds open orders only to physical stock, never to the Base write (N66)', async () => {
    await turnOn({ enabled: true, newStatusId: '502' }).expect(200);
    await putAside((await book(10)).token, pomadeId, 2);
    await push();
    await ctx
      .http()
      .post(`${base}/products/${pomadeId}/write-off`)
      .set(owner.auth)
      .send({ quantity: 1 })
      .expect(200);
    listed = { '9001': { id: 9001, prices: { '105': 65 }, stock: { bl_201: 3 } } };
    await ctx
      .http()
      .post(integrations + '/sync')
      .set(owner.auth)
      .expect(200);
    expect(
      (await ctx.prisma.product.findUniqueOrThrow({ where: { id: pomadeId } })).stockQuantity,
    ).toBe(4);
    expect(await ctx.prisma.baseStockOutbox.findMany()).toMatchObject([
      { baseBefore: 3, target: 2, confirmedAt: null },
    ]);
  });

  it('the stock read from Base keeps the pieces of our open orders, which Base already took off', async () => {
    await turnOn({ enabled: true, newStatusId: '502', handedStatusId: '503' }).expect(200);
    const visit = await book(10);
    await putAside(visit.token, pomadeId, 2);
    expect(await push()).toBe(1);

    // Base lowered its stock 5 → 3 for our order; the salon still has 5 pieces, 2 of them put
    // aside, so clients see 3 left — not 1.
    listed = {
      '9001': {
        id: 9001,
        name: 'Reuzel Pink Pomade',
        prices: { '105': 69.99 },
        stock: { bl_201: 3 },
      },
    };
    await ctx.http().post(`${integrations}/sync`).set(owner.auth).expect(200);
    expect(
      (await ctx.prisma.product.findUniqueOrThrow({ where: { id: pomadeId } })).stockQuantity,
    ).toBe(5);
    expect((await ctx.app.get(ReservationsService).heldByProduct([pomadeId])).get(pomadeId)).toBe(
      2,
    );

    // Handed over: the sale takes one piece off here, the order is closed in Base; Base keeps 3.
    const reservation = await ctx.prisma.productReservation.findFirstOrThrow();
    await ctx.prisma.productReservation.update({
      where: { id: reservation.id },
      data: { status: 'handed', baseOrderState: 'handed' },
    });
    await ctx.prisma.shopIntegration.updateMany({ data: { lastSyncAt: null } });
    await ctx.http().post(`${integrations}/sync`).set(owner.auth).expect(200);
    expect(
      (await ctx.prisma.product.findUniqueOrThrow({ where: { id: pomadeId } })).stockQuantity,
    ).toBe(3);
  });
});

describe('Base order delivery (E062)', () => {
  async function reserve() {
    await turnOn({ enabled: true, newStatusId: '502', cancelledStatusId: '504' }).expect(200);
    const visit = await book(10);
    await putAside(visit.token);
    calls = [];
    return ctx.prisma.productReservation.findFirstOrThrow();
  }

  it('reaches order 201 behind 200 unchanged open orders, including its later cancellation', async () => {
    const row = await reserve();
    await ctx.prisma.productReservation.createMany({
      data: Array.from({ length: 200 }, (_, i) => ({
        locationId: row.locationId,
        appointmentId: row.appointmentId,
        productId: row.productId,
        name: row.name,
        quantity: 1,
        unitPriceGrosze: row.unitPriceGrosze,
        createdAt: new Date(row.createdAt.getTime() - 1000),
        baseOrderId: String(1000 + i),
        baseOrderState: 'reserved',
      })),
    });
    expect(await push()).toBe(1);
    expect(ordersInBase).toMatchObject([{ extra_field_1: row.id }]);
    await ctx.prisma.productReservation.update({
      where: { id: row.id },
      data: { status: 'cancelled' },
    });
    expect(await push()).toBe(1);
    expect(calls.at(-1)).toEqual(['setOrderStatus', { order_id: 7001, status_id: 504 }]);
    expect(await push()).toBe(0);
  });

  it.each(['💈', 'z\u0307'])('keeps %s whole at both Base field limits', async (letter) => {
    const name = 'Ł'.repeat(99);
    const comment = 'ą'.repeat(499);
    await ctx.app.get(BaseApi).addOrder(TOKEN, {
      statusId: '502',
      currency: 'PLN',
      fullName: name + letter,
      comment: comment + letter,
      email: null,
      phone: null,
      reference: 'test',
      product: {
        productId: '9001',
        name: 'Pomada',
        ean: null,
        price: 69.99,
        quantity: 1,
        warehouseId: 'bl_201',
      },
    });
    expect(calls[0]?.[1]).toMatchObject({ delivery_fullname: name, admin_comments: comment });
  });

  it('does not send erased contacts when the owner erases the card during a retry lookup', async () => {
    const row = await reserve();
    failOrders = true;
    expect(await push()).toBe(0);
    failOrders = false;
    const past = new Date(Date.now() - 3600000);
    const end = new Date(past.getTime() + 1800000);
    await ctx.prisma.appointment.update({
      where: { id: row.appointmentId },
      data: { startAt: past, endAt: end, blockedUntil: end },
    });
    const customer = await ctx.prisma.customer.findFirstOrThrow({ where: { email: CLIENT.email } });
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementationOnce(async (input, init) => {
      const result = await answer(input, init);
      await ctx
        .http()
        .post(`/v1/organizations/${customer.organizationId}/customers/${customer.id}/anonymize`)
        .set(owner.auth)
        .send({ version: customer.version })
        .expect(200);
      return result;
    });
    calls = [];
    await push();
    await push();
    expect(methods().filter((m) => m === 'addOrder')).toHaveLength(1);
    expect(calls.at(-1)?.[1]).toMatchObject({ email: '', phone: '' });
    expect(calls.at(-1)?.[1].delivery_fullname).not.toBe(CLIENT.name);
  });

  it('does not retry while Base is still processing a timed-out addOrder', async () => {
    const row = await reserve();
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(controller.signal);
    const answer = vi.mocked(fetch).getMockImplementation()!;
    let finish!: () => Promise<Response>;
    vi.mocked(fetch).mockImplementationOnce(async (input, init) => {
      finish = () => answer(input, init);
      controller.abort(new DOMException('Timed out', 'TimeoutError'));
      throw init!.signal!.reason;
    });
    expect(await push()).toBe(0);
    expect(timeout).toHaveBeenCalledWith(20_000);
    // Another sync before the original write is visible must not add a second order.
    await push();
    expect(ordersInBase).toHaveLength(0);
    // Base finishes at 60 s. Advance the age of the pending write for the next round.
    await finish();
    await ctx.prisma.productReservation.update({
      where: { id: row.id },
      data: { updatedAt: new Date(Date.now() - 61_000) },
    });
    expect(await push()).toBe(1);
    expect(await ctx.prisma.productReservation.findFirstOrThrow()).toMatchObject({
      baseOrderId: '7001',
      baseOrderFails: 0,
    });
    expect(ordersInBase).toHaveLength(1);
  });

  it.each([429, 500, 'empty', 'html', 'currency'])('recovers once after %s', async (failure) => {
    const row = await reserve();
    const currency = failure === 'currency' ? 'EUR' : 'PLN';
    if (failure === 'currency') {
      await ctx.prisma.location.update({ where: { id: row.locationId }, data: { currency } });
    }
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementationOnce(async (input, init) => {
      if (failure === 'currency')
        return Response.json({ status: 'ERROR', error_code: 'ERROR_CURRENCY' });
      if (failure === 429) return new Response('Slow down', { status: 429 });
      await answer(input, init);
      return new Response(failure === 'html' ? '<html>Error</html>' : '', {
        status: failure === 500 ? 500 : 200,
      });
    });
    expect(await push()).toBe(0);
    expect(await ctx.prisma.productReservation.findFirstOrThrow()).toMatchObject({
      baseOrderId: null,
      baseOrderFails: 1,
      baseOrderError: failure === 'currency' ? 'Base: ERROR_CURRENCY' : expect.any(String),
    });
    expect(await push()).toBe(1);
    expect(await push()).toBe(0);
    expect(ordersInBase).toMatchObject([{ extra_field_1: row.id }]);
    expect(await ctx.prisma.productReservation.findFirstOrThrow()).toMatchObject({
      baseOrderId: '7001',
      baseOrderFails: 0,
    });
    expect(calls.find(([m]) => m === 'addOrder')?.[1].currency).toBe(currency);
  });

  it('ignores a late failed lookup from another worker after the order was recovered', async () => {
    await reserve();
    loseAnswer = true;
    expect(await push()).toBe(0);
    loseAnswer = false;
    const api = ctx.app.get(BaseApi);
    const other = new BaseOrdersService(
      ctx.prisma,
      api,
      ctx.app.get(SecretBox),
      ctx.app.get(APP_CONFIG),
    );
    let recovered: number | undefined;
    vi.spyOn(api, 'findOrder').mockImplementationOnce(async () => {
      recovered = await other.pushDue();
      throw new Error('Late lookup failure');
    });
    expect(await push()).toBe(0);
    expect(recovered).toBe(1);
    expect(await ctx.prisma.productReservation.findFirstOrThrow()).toMatchObject({
      baseOrderId: '7001',
      baseOrderFails: 0,
      baseOrderError: null,
    });
    expect(ordersInBase).toHaveLength(1);
  });

  it('sends one order from two simultaneous workers', async () => {
    await reserve();
    const other = new BaseOrdersService(
      ctx.prisma,
      ctx.app.get(BaseApi),
      ctx.app.get(SecretBox),
      ctx.app.get(APP_CONFIG),
    );
    const sent = await Promise.all([push(), other.pushDue()]);
    expect(sent.sort()).toEqual([0, 1]);
    expect(methods()).toEqual(['addOrder']);
    expect(ordersInBase).toHaveLength(1);
  });

  it('refuses another salon owner without changing the order or calling Base', async () => {
    const row = await reserve();
    const stranger = await signUp(ctx, 'other-owner@example.com');
    await createOrgWithLocation(ctx, stranger, 'Other salon');
    await ctx.http().post(`${integrations}/sync`).set(stranger.auth).expect(404);
    await ctx
      .http()
      .put(`${integrations}/orders`)
      .set(stranger.auth)
      .send({ enabled: false })
      .expect(404);
    expect(await ctx.prisma.productReservation.findFirstOrThrow()).toEqual(row);
    expect(await ctx.prisma.shopIntegration.findFirstOrThrow()).toMatchObject({
      ordersEnabled: true,
    });
    expect(calls).toEqual([]);
  });
});
