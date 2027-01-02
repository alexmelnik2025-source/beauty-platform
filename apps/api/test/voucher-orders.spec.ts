import { clientResponse } from './client-contract';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClientSession } from '../src/client/client-session';
import { registeredResponseSchema } from '../src/common/openapi';
import type { Prisma } from '../src/generated/prisma/client';
import { PushService } from '../src/push/push.service';
import { localToday } from '../src/scheduling/time';
import { validThrough, VoucherOrdersService } from '../src/vouchers/voucher-orders.service';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * Owner 27.12.2026: a client orders a gift voucher in the app and pays for it at the salon. The
 * money is taken once, and no code exists before that.
 */

const ANNA = 'anna@example.com';
const PIOTR = 'piotr@example.com';
const OLA = 'ola@example.com';
const HOUR = 3_600_000;
const ON = {
  enabled: true,
  presetsGrosze: [10_000, 20_000, 30_000, 40_000],
  minGrosze: 5_000,
  maxGrosze: 100_000,
};
const GIFT = { to: 'Kasia SECRETTO', message: 'SECRET wish', from: 'Ala SECRET' };

type Auth = Record<string, string>;
type Salon = { orgId: string; locationId: string; slug: string; base: string };

let ctx: TestContext;
let owner: SignedInUser;
let salon: Salon;
let anna: Auth;
let piotr: Auth;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

async function openSalon(user: SignedInUser, name: string): Promise<Salon> {
  const { orgId, locationId } = await createOrgWithLocation(ctx, user, name);
  const { slug } = await ctx.prisma.location.update({
    where: { id: locationId },
    data: { onlineBookingEnabled: true, name },
  });
  await ctx.prisma.giftVoucherSettings.create({ data: { locationId, ...ON } });
  return { orgId, locationId, slug, base: `/v1/organizations/${orgId}/locations/${locationId}` };
}

async function signIn(email: string): Promise<Auth> {
  const { token } = await ctx.prisma.$transaction((tx) =>
    createClientSession(tx, { email, clientType: 'mobile', userAgent: null }),
  );
  return { authorization: `Bearer ${token}` };
}

const card = (email: string, name: string, at = salon) =>
  ctx.prisma.customer.create({
    data: { organizationId: at.orgId, name, phone: '+48600100200', email },
  });

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com', 'Olga Owner');
  salon = await openSalon(owner, 'Barber');
  anna = await signIn(ANNA);
  piotr = await signIn(PIOTR);
  await card(ANNA, 'Anna Nowak');
  await card(PIOTR, 'Piotr Demo');
});

const order = (auth: Auth, body: object = {}, key?: string) =>
  ctx
    .http()
    .post('/v1/client/gift-voucher-orders')
    .set(auth)
    .set(key ? { 'idempotency-key': key } : {})
    .send({ slug: salon.slug, amountGrosze: 20_000, ...body });
const cancel = (auth: Auth, id: string) =>
  ctx.http().post(`/v1/client/gift-voucher-orders/${id}/cancel`).set(auth);
const pay = (
  id: string,
  {
    auth = owner.auth as Auth,
    paymentMethod = 'cash',
    key = undefined as string | undefined,
    at = salon,
  } = {},
) =>
  ctx
    .http()
    .post(`${at.base}/gift-voucher-orders/${id}/pay`)
    .set(auth)
    .set(key ? { 'idempotency-key': key } : {})
    .send({ paymentMethod });
const waiting = (auth: Auth = owner.auth, at = salon) =>
  ctx.http().get(`${at.base}/gift-voucher-orders`).set(auth);
const add = (auth: Auth, code: string) =>
  ctx.http().post('/v1/client/gift-vouchers').set(auth).send({ code });
async function wallet(auth: Auth) {
  const { body } = await ctx.http().get('/v1/client/gift-vouchers').set(auth).expect(200);
  expect(registeredResponseSchema('ClientVoucherList').safeParse(body).error).toBeUndefined();
  return body;
}
const placed = async (auth: Auth, body: object = {}): Promise<string> =>
  (await order(auth, body).expect(201)).body.id;
const vouchers = () => ctx.prisma.giftVoucher.findMany({ where: { locationId: salon.locationId } });
const today = () => localToday(Date.now(), 'Europe/Warsaw');
async function till() {
  const { body } = await ctx
    .http()
    .get(`${salon.base}/reports/till-close`)
    .query({ date: today() })
    .set(owner.auth)
    .expect(200);
  return body;
}

async function member(
  email: string,
  data: Partial<Prisma.MembershipUncheckedCreateInput> = {},
  at = salon,
) {
  const user = await signUp(ctx, email, email);
  const row = await ctx.prisma.membership.create({
    data: {
      organizationId: at.orgId,
      userId: user.userId,
      role: 'staff',
      ...data,
      locations: { create: { locationId: at.locationId } },
    },
  });
  return { ...user, membershipId: row.id };
}
const SELLS = { permissionOverrides: { sellVouchers: true } };

describe('ordering', () => {
  it('waits without a code, and nothing in the salon counts it as a voucher', async () => {
    const { body } = await order(anna, { gift: GIFT }).expect(201);
    expect(registeredResponseSchema('ClientVoucherOrder').safeParse(body).error).toBeUndefined();
    expect(body).toEqual({
      id: expect.stringMatching(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/),
      number: expect.any(Number),
      createdDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      expiresDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      salonName: 'Barber',
      amountGrosze: 20_000,
      currency: 'PLN',
      status: 'waiting',
      gift: GIFT,
    });
    expect(String(body.number)).toMatch(/^\d{4}$/);
    expect((await wallet(anna)).orders).toEqual([body]);
    expect((await wallet(anna)).items).toEqual([]);
    expect((await wallet(piotr)).orders).toEqual([]);

    const list = (await waiting().expect(200)).body;
    expect(registeredResponseSchema('GiftVoucherOrderList').safeParse(list).error).toBeUndefined();
    expect(list).toEqual({
      currency: 'PLN',
      orders: [
        {
          id: body.id,
          number: body.number,
          clientName: 'Anna Nowak',
          amountGrosze: 20_000,
          gift: true,
          date: body.createdDate,
          time: expect.stringMatching(/^\d{2}:\d{2}$/),
          status: 'waiting',
        },
      ],
    });

    // Nothing that reads vouchers knows about it.
    expect(await vouchers()).toEqual([]);
    const salonList = (await ctx.http().get(`${salon.base}/gift-vouchers`).set(owner.auth)).body;
    expect(salonList).toMatchObject({ vouchers: [], activeBalanceGrosze: 0 });
    const csv = await ctx.http().get(`${salon.base}/gift-vouchers/export.csv`).set(owner.auth);
    expect(csv.text.trim().split('\n')).toHaveLength(1);
    const check = `/v1/public/locations/${salon.slug}/gift-vouchers/${body.number}`;
    await ctx.http().get(check).expect(404);
    await add(piotr, String(body.number)).expect(404);
    const report = await ctx
      .http()
      .get(`${salon.base}/reports`)
      .query({ from: today(), to: today() })
      .set(owner.auth)
      .expect(200);
    expect(report.body.giftVouchers).toMatchObject({ sold: 0, activeBalanceGrosze: 0 });
    expect((await till()).vouchersCashGrosze).toBe(0);
  });

  it('a repeated request makes one order; two at once stay within the limit', async () => {
    const first = await order(anna, {}, 'order-key-1').expect(201);
    const again = await order(anna, {}, 'order-key-1').expect(201);
    expect(again.body).toEqual(first.body);
    const more = await Promise.all([1, 2, 3, 4].map(() => order(anna)));
    expect(more.map((r) => r.status).sort()).toEqual([201, 201, 409, 409]);
    expectError((await order(anna).expect(409)).body, 'VOUCHER_ORDERS_LIMIT');
    await order(piotr).expect(201);
    // A cancelled one makes room.
    await cancel(anna, first.body.id).expect(200);
    await order(anna).expect(201);
    const numbers = (await waiting()).body.orders.map((o: { number: number }) => o.number);
    expect(new Set(numbers).size).toBe(4);
  });

  it('takes only offered amounts, whole units, in salons that sell in the app', async () => {
    await order(anna, { amountGrosze: 5_000 }).expect(201);
    for (const amountGrosze of [4_900, 100_100])
      expectError((await order(anna, { amountGrosze }).expect(400)).body, 'VOUCHER_AMOUNT');
    for (const amountGrosze of [0, -20_000, 20_050, 1e12])
      expectError((await order(anna, { amountGrosze }).expect(400)).body, 'VALIDATION_ERROR');
    // A button outside the limits of a typed amount still works.
    await ctx.prisma.giftVoucherSettings.update({
      where: { locationId: salon.locationId },
      data: { minGrosze: 15_000 },
    });
    await order(anna, { amountGrosze: 10_000 }).expect(201);
    await ctx.prisma.giftVoucherSettings.deleteMany({});
    await order(anna).expect(404);
    await order(anna, { slug: 'no-such-salon' }).expect(404);
    await ctx.http().post('/v1/client/gift-voucher-orders').send({}).expect(401);
  });

  it('asks for a name only when no salon knows the client', async () => {
    const ola = await signIn(OLA);
    expectError((await order(ola).expect(400)).body, 'VOUCHER_NAME_REQUIRED');
    await order(ola, { buyerName: 'Ola Nowa' }).expect(201);
    await order(anna, { buyerName: 'Somebody Else' }).expect(201);
    const names = (await waiting()).body.orders.map((o: { clientName: string }) => o.clientName);
    expect(names).toEqual(['Anna Nowak', 'Ola Nowa']);
  });

  it('allows ten tries an hour for an account', async () => {
    for (let i = 0; i < 10; i++) await order(anna, { amountGrosze: 100 }).expect(400);
    expectError((await order(anna).expect(429)).body, 'RATE_LIMITED');
    await order(piotr).expect(201);
  });
});

describe('where a client may buy', () => {
  it('lists only selling salons that were visited or are favourites', async () => {
    const other = await signUp(ctx, 'other@example.com');
    const favourite = await openSalon(other, 'Nail Studio');
    const off = await openSalon(await signUp(ctx, 'off@example.com'), 'Off');
    await openSalon(await signUp(ctx, 'stranger@example.com'), 'Stranger');
    await ctx.prisma.giftVoucherSettings.update({
      where: { locationId: off.locationId },
      data: { enabled: false },
    });
    const { id: personId } = await ctx.prisma.person.findUniqueOrThrow({ where: { email: ANNA } });
    for (const s of [favourite, off])
      await ctx.prisma.clientFavorite.create({ data: { personId, locationId: s.locationId } });
    const list = async () => {
      const { body } = await ctx.http().get('/v1/client/gift-voucher-salons').set(anna).expect(200);
      expect(
        registeredResponseSchema('ClientVoucherSalonList').safeParse(body).error,
      ).toBeUndefined();
      return body.items.map((s: { name: string; visited: boolean }) => [s.name, s.visited]);
    };
    expect(await list()).toEqual([['Nail Studio', false]]);
    // A visit that is only booked does not count; one that took place does.
    const service = await ctx.prisma.service.create({
      data: { locationId: salon.locationId, name: 'Cut', durationMinutes: 30, priceGrosze: 100 },
    });
    const staff = await ctx.prisma.staffMember.create({
      data: { locationId: salon.locationId, displayName: 'Kasia' },
    });
    const { id: customerId } = await ctx.prisma.customer.findFirstOrThrow({
      where: { email: ANNA },
    });
    const at = (hours: number, status: 'completed' | 'confirmed' | 'cancelled') => {
      const startAt = new Date(Date.now() + hours * HOUR);
      const endAt = new Date(+startAt + HOUR / 2);
      return ctx.prisma.appointment.create({
        data: {
          locationId: salon.locationId,
          staffId: staff.id,
          serviceId: service.id,
          customerId,
          status,
          startAt,
          endAt,
          blockedUntil: endAt,
          source: 'manual',
          bufferMinutes: 0,
          durationMinutes: 30,
          priceGrosze: 100,
        },
      });
    };
    await at(48, 'confirmed');
    await at(-48, 'cancelled');
    expect(await list()).toEqual([['Nail Studio', false]]);
    await at(-24, 'completed');
    expect(await list()).toEqual([
      ['Barber', true],
      ['Nail Studio', false],
    ]);
  });

  it('the salon page says what is offered, or null', async () => {
    const page = async () =>
      (await ctx.http().get(`/v1/public/locations/${salon.slug}`).expect(200)).body.voucherOffer;
    const { enabled: _on, ...amounts } = ON;
    expect(await page()).toEqual({ ...amounts, validMonths: 12 });
    await ctx.prisma.giftVoucherSettings.update({
      where: { locationId: salon.locationId },
      data: { enabled: false },
    });
    expect(await page()).toBeNull();
  });
});

describe('paying at the salon', () => {
  it('makes the voucher, takes the money once and puts it into the wallet at once', async () => {
    const id = await placed(anna);
    const { person } = await ctx.prisma.clientSession.findFirstOrThrow({
      where: { person: { email: ANNA } },
      include: { person: true },
    });
    const session = await ctx.prisma.clientSession.findFirstOrThrow({
      where: { personId: person.id },
    });
    await ctx.prisma.clientPushDevice.create({
      data: {
        token: 'ExponentPushToken[annaannaanna]',
        personId: person.id,
        sessionId: session.id,
        platform: 'ios',
        locale: 'ru',
      },
    });
    const first = await pay(id, { key: 'pay-key-0001' }).expect(200);
    expect(
      registeredResponseSchema('GiftVoucherOrder').safeParse(first.body).error,
    ).toBeUndefined();
    expect(first.body.status).toBe('paid');
    // The answer was lost: the same request again, then a new one.
    expect((await pay(id, { key: 'pay-key-0001' }).expect(200)).body).toEqual(first.body);
    expectError((await pay(id).expect(409)).body, 'VOUCHER_ORDER_PAID');

    const [voucher, ...rest] = await vouchers();
    expect(rest).toEqual([]);
    expect(voucher).toMatchObject({
      amountGrosze: 20_000,
      balanceGrosze: 20_000,
      paymentMethod: 'cash',
      recipient: 'Anna Nowak',
      createdByUserId: owner.userId,
    });
    expect((await till()).vouchersCashGrosze).toBe(20_000);
    const mine = await wallet(anna);
    expect(mine.orders).toEqual([]);
    expect(mine.items).toMatchObject([
      {
        code: voucher!.code,
        status: 'active',
        orderId: id,
        gift: null,
        canGive: false,
        validUntil: validThrough(today()),
      },
    ]);
    expect((await waiting()).body.orders).toEqual([]);
    await vi.waitFor(() => expect(ctx.clientPush.sent).toHaveLength(1));
    expect(ctx.clientPush.sent[0]).toMatchObject({
      title: 'Barber',
      data: { type: 'voucher_paid' },
    });
    expect(ctx.clientPush.sent[0]!.body.replace(/\s/g, ' ')).toBe(
      'Сертификат на 200 zł оплачен. Можно тратить!',
    );
  });

  it('five payments at the same moment take the money once', async () => {
    const id = await placed(anna);
    const answers = await Promise.all([1, 2, 3, 4, 5].map(() => pay(id)));
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect(await vouchers()).toHaveLength(1);
    expect((await till()).vouchersCashGrosze).toBe(20_000);
  });

  it('paying and cancelling at the same moment: exactly one happens', async () => {
    for (let round = 0; round < 8; round++) {
      const before = (await vouchers()).length;
      const id = await placed(round % 2 ? anna : piotr);
      const both = [
        () => pay(id, { paymentMethod: 'card' }),
        () => cancel(round % 2 ? anna : piotr, id),
      ];
      const answers = await Promise.all((round % 4 < 2 ? both : both.reverse()).map((f) => f()));
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
      const { status } = await ctx.prisma.giftVoucherOrder.findUniqueOrThrow({ where: { id } });
      expect((await vouchers()).length - before).toBe(status === 'paid' ? 1 : 0);
    }
  });

  it('paying and expiring at the same moment: exactly one happens', async () => {
    const service = ctx.app.get(VoucherOrdersService);
    for (let round = 0; round < 6; round++) {
      const before = (await vouchers()).length;
      const id = await placed(round % 2 ? anna : piotr);
      const [paid, expired] = await Promise.all([
        pay(id),
        service.expireOverdue(new Date(Date.now() + 15 * 24 * HOUR)),
      ]);
      expect([paid.status, expired]).toEqual(paid.status === 200 ? [200, 0] : [409, 1]);
      expect((await vouchers()).length - before).toBe(paid.status === 200 ? 1 : 0);
    }
  });

  it('refuses a cancelled and an overdue order, also before the hourly job', async () => {
    const cancelled = await placed(anna, { gift: GIFT });
    expect((await cancel(anna, cancelled).expect(200)).body.status).toBe('cancelled');
    await cancel(anna, cancelled).expect(200);
    expectError((await pay(cancelled).expect(409)).body, 'VOUCHER_ORDER_CANCELLED');
    const late = await placed(anna, { gift: GIFT });
    await ctx.prisma.giftVoucherOrder.update({
      where: { id: late },
      data: { expiresAt: new Date(Date.now() - 1) },
    });
    expectError((await pay(late).expect(409)).body, 'VOUCHER_ORDER_EXPIRED');
    expect((await waiting()).body.orders).toEqual([]);
    expect((await wallet(anna)).orders).toEqual([]);
    expect(await ctx.app.get(VoucherOrdersService).expireOverdue()).toBe(1);
    expect(await ctx.app.get(VoucherOrdersService).expireOverdue()).toBe(0);
    expectError((await pay(late).expect(409)).body, 'VOUCHER_ORDER_EXPIRED');
    // The card of a gift that will never be is not kept.
    expect(JSON.stringify(await ctx.prisma.giftVoucherOrder.findMany())).not.toContain('SECRET');
    expect(await vouchers()).toEqual([]);
  });

  it('is kept 14 days and takes only cash, card or BLIK', async () => {
    const id = await placed(anna);
    const { expiresAt, createdAt } = await ctx.prisma.giftVoucherOrder.findUniqueOrThrow({
      where: { id },
    });
    expect(+expiresAt - +createdAt).toBe(14 * 24 * HOUR);
    for (const paymentMethod of ['transfer', 'other', 'voucher', ''])
      await pay(id, { paymentMethod }).expect(400);
    await pay(id, { paymentMethod: 'blik' }).expect(200);
  });

  it('counts in the day it was paid, also after that day’s till was counted', async () => {
    const id = await placed(anna);
    await ctx.prisma.giftVoucherOrder.update({
      where: { id },
      data: { createdAt: new Date(Date.now() - 5 * 24 * HOUR) },
    });
    await ctx
      .http()
      .put(`${salon.base}/reports/till-close`)
      .set(owner.auth)
      .send({ date: today(), countedCashGrosze: 0 })
      .expect(200);
    // The same rule as "Nowa karta podarunkowa" at the till: the sale is taken and shows as a difference.
    await ctx
      .http()
      .post(`${salon.base}/gift-vouchers`)
      .set(owner.auth)
      .send({ amountGrosze: 1_000, paymentMethod: 'cash' })
      .expect(201);
    await pay(id).expect(200);
    expect((await till()).vouchersCashGrosze).toBe(21_000);
  });

  it('a refund is the usual cancelling of the voucher', async () => {
    await pay(await placed(anna)).expect(200);
    const [voucher] = await vouchers();
    await ctx
      .http()
      .post(`${salon.base}/gift-vouchers/${voucher!.id}/cancel`)
      .set(owner.auth)
      .expect(200);
    expect(await till()).toMatchObject({
      vouchersCashGrosze: 20_000,
      cashOutGrosze: 20_000,
      expectedCashGrosze: 0,
    });
    expect((await wallet(anna)).items).toMatchObject([{ status: 'cancelled', canGive: false }]);
  });

  it('the last day is a year later, 28 February after a leap day', () => {
    expect(validThrough('2026-12-27')).toBe('2027-12-27');
    expect(validThrough('2028-02-29')).toBe('2029-02-28');
  });
});

describe('who may take the money', () => {
  it('owner, the location’s manager and staff with the right; nobody else', async () => {
    const other = await signUp(ctx, 'other@example.com');
    const away = await openSalon(other, 'Away');
    const manager = await member('manager@example.com', { role: 'manager' });
    const plain = await member('plain@example.com');
    const seller = await member('seller@example.com', SELLS);
    const reception = await member('reception@example.com', { staffAccess: 'reception' });
    const id = await placed(anna);
    const notHere = { code: 'NOT_FOUND', message: expect.any(String) };

    for (const { auth } of [plain, reception]) {
      await waiting(auth).expect(403);
      await pay(id, { auth }).expect(403);
      const sale = ctx.http().post(`${salon.base}/gift-vouchers`).set(auth);
      await sale.send({ amountGrosze: 1_000 }).expect(403);
    }
    // Another company: its own address does not lead to this order, and ours is not there.
    await pay(id, { auth: other.auth, at: away }).expect(404);
    expect((await pay(id, { auth: other.auth }).expect(404)).body.error).toMatchObject(notHere);
    await waiting(other.auth).expect(404);
    await cancel(piotr, id).expect(404);
    expect((await waiting(manager.auth).expect(200)).body.orders).toHaveLength(1);

    // The right: the waiting orders, their payment and a sale at the till. Not the salon's list.
    expect((await waiting(seller.auth).expect(200)).body.orders).toHaveLength(1);
    await pay(id, { auth: seller.auth }).expect(200);
    const sold = await ctx
      .http()
      .post(`${salon.base}/gift-vouchers`)
      .set(seller.auth)
      .send({ amountGrosze: 1_000, paymentMethod: 'cash' })
      .expect(201);
    for (const path of ['', '/export.csv', '/uses.csv'])
      await ctx.http().get(`${salon.base}/gift-vouchers${path}`).set(seller.auth).expect(403);
    await ctx.http().get(`${salon.base}/gift-voucher-settings`).set(seller.auth).expect(403);
    const undo = `${salon.base}/gift-vouchers/${sold.body.id}/cancel`;
    await ctx.http().post(undo).set(seller.auth).expect(403);
  });

  it('only at the location the staff member works at', async () => {
    const branch = await ctx.prisma.location.create({
      data: {
        ...(await ctx.prisma.location.findUniqueOrThrow({
          where: { id: salon.locationId },
          select: {
            organizationId: true,
            name: true,
            addressLine: true,
            city: true,
            country: true,
          },
        })),
        postalCode: '00-001',
        slug: 'branch',
      },
    });
    const at = { ...salon, base: salon.base.replace(salon.locationId, branch.id) };
    const seller = await member('seller@example.com', SELLS, { ...salon, locationId: branch.id });
    const id = await placed(anna);
    await waiting(seller.auth).expect(404);
    await pay(id, { auth: seller.auth }).expect(404);
    await pay(id, { auth: seller.auth, at }).expect(404);
    expect((await waiting(seller.auth, at).expect(200)).body.orders).toEqual([]);
  });

  it('only the owner gives the right; a manager’s save leaves it as it was', async () => {
    const manager = await member('manager@example.com', { role: 'manager' });
    const staff = await member('staff@example.com');
    const url = `/v1/organizations/${salon.orgId}/members/${staff.membershipId}/permissions`;
    let version = 1;
    const save = (auth: Auth, overrides: object, access = 'specialist') =>
      ctx.http().put(url).set(auth).send({ version, access, staffCategoryId: null, overrides });
    await save(manager.auth, { sellVouchers: true }).expect(403);
    const given = await save(owner.auth, { sellVouchers: true }).expect(200);
    expect(given.body.permissions.sellVouchers).toBe(true);
    version = 2;
    await save(manager.auth, { sellVouchers: false }).expect(403);
    const kept = await save(manager.auth, { blockOwnTime: true }).expect(200);
    expect(kept.body.overrides).toEqual({ blockOwnTime: true, sellVouchers: true });
    version = 3;
    // Another level keeps it too; the owner takes it back.
    const pro = await save(owner.auth, {}, 'reception').expect(200);
    expect(pro.body.permissions.sellVouchers).toBe(true);
    version = 4;
    const taken = await save(owner.auth, { sellVouchers: false }).expect(200);
    expect(taken.body.permissions.sellVouchers).toBe(false);
    // Nor can it hide in a category.
    await ctx
      .http()
      .post(`/v1/organizations/${salon.orgId}/staff-categories`)
      .set(owner.auth)
      .send({ name: 'Senior', permissions: { sellVouchers: true } })
      .expect(400);
  });

  it('the switch and the amounts: the owner changes them, a manager only sees them', async () => {
    const manager = await member('manager@example.com', { role: 'manager' });
    const url = `${salon.base}/gift-voucher-settings`;
    await ctx.prisma.giftVoucherSettings.deleteMany({});
    const { body } = await ctx.http().get(url).set(manager.auth).expect(200);
    expect(body).toEqual({
      enabled: false,
      presetsGrosze: [10_000, 20_000, 30_000, 40_000],
      minGrosze: 5_000,
      maxGrosze: 200_000,
    });
    await ctx.http().put(url).set(manager.auth).send(ON).expect(403);
    expect((await ctx.http().put(url).set(owner.auth).send(ON).expect(200)).body).toEqual(ON);
    for (const bad of [
      { presetsGrosze: [] },
      { presetsGrosze: [10_000, 10_000] },
      { presetsGrosze: [10_050] },
      { minGrosze: 200_000 },
      { maxGrosze: 1e12 },
    ])
      await ctx
        .http()
        .put(url)
        .set(owner.auth)
        .send({ ...ON, ...bad })
        .expect(400);
    // Switched off: no new orders, and the waiting one can still be paid.
    const id = await placed(anna);
    await ctx
      .http()
      .put(url)
      .set(owner.auth)
      .send({ ...ON, enabled: false })
      .expect(200);
    await order(anna).expect(404);
    await pay(id).expect(200);
  });
});

describe('telling the salon', () => {
  it('those who may take the payment get it with the first name only, once', async () => {
    await member('seller@example.com', SELLS);
    await member('plain@example.com');
    await member('manager@example.com', { role: 'manager' });
    await ctx.prisma.user.update({ where: { id: owner.userId }, data: { locale: 'ru' } });
    await ctx.prisma.pushSubscription.create({
      data: {
        userId: owner.userId,
        endpoint: 'https://fcm.googleapis.com/fcm/send/owner',
        p256dh: 'p256dh-key',
        auth: 'auth-secret',
      },
    });
    await order(anna, { gift: GIFT }, 'order-key-1').expect(201);
    await order(anna, { gift: GIFT }, 'order-key-1').expect(201);
    const rows = await ctx.prisma.notification.findMany({
      where: { type: 'voucher.order_new' },
      include: { user: { select: { email: true } } },
    });
    expect(rows.map((n) => n.user.email).sort()).toEqual([
      'manager@example.com',
      'owner@example.com',
      'seller@example.com',
    ]);
    expect(JSON.stringify(rows)).not.toContain('SECRET');
    await ctx.app.get(PushService).deliver();
    expect(ctx.push.sent).toHaveLength(1);
    expect(ctx.push.sent[0]).toMatchObject({ title: 'Новый сертификат', url: '/ru/app/vouchers' });
    expect(ctx.push.sent[0]!.body.replace(/\s/g, ' ')).toBe('Anna, 200 zł, ждёт оплаты');
    // Cancelled before the push went out: no push.
    ctx.push.clear();
    await cancel(piotr, await placed(piotr)).expect(200);
    await ctx.app.get(PushService).deliver();
    expect(ctx.push.sent).toEqual([]);
  });
});

describe('a gift moves to the person it was given to', () => {
  const bought = async (gift: object | null) => {
    const id = await placed(anna, gift ? { gift } : {});
    await pay(id).expect(200);
    const { voucher } = await ctx.prisma.giftVoucherOrder.findUniqueOrThrow({
      where: { id },
      include: { voucher: true },
    });
    return voucher!;
  };

  it('once, with its card; the next person gets the same 404 as for an unknown code', async () => {
    const { code } = await bought(GIFT);
    expect((await wallet(anna)).items).toMatchObject([{ code, gift: GIFT, canGive: true }]);
    // The buyer typing the code changes nothing.
    expect((await add(anna, code).expect(200)).body.voucher.canGive).toBe(true);
    const got = (await add(piotr, code).expect(200)).body.voucher;
    expect(got).toMatchObject({ code, gift: GIFT, canGive: false, orderId: null });
    await add(piotr, code).expect(200);
    expect((await wallet(anna)).items).toEqual([]);
    const ola = await signIn(OLA);
    const unknown = (await add(ola, 'ZZZZ9999').expect(404)).body.error;
    for (const auth of [ola, anna]) {
      const { error } = (await add(auth, code).expect(404)).body;
      expect([error.code, error.message]).toEqual([unknown.code, unknown.message]);
    }
    expect((await wallet(piotr)).items).toHaveLength(1);
  });

  it('to one of two people who add it at the same moment', async () => {
    const ola = await signIn(OLA);
    for (let round = 0; round < 4; round++) {
      const { code } = await bought(GIFT);
      const answers = await Promise.all([add(piotr, code), add(ola, code)]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 404]);
    }
    expect((await wallet(anna)).items).toEqual([]);
  });

  it('a voucher bought for oneself, or sold at the till, never moves', async () => {
    const { code } = await bought(null);
    await add(piotr, code).expect(404);
    expect((await wallet(anna)).items).toMatchObject([{ code, canGive: false }]);
    const sold = await ctx
      .http()
      .post(`${salon.base}/gift-vouchers`)
      .set(owner.auth)
      .send({ amountGrosze: 1_000 })
      .expect(201);
    await add(anna, sold.body.code).expect(200);
    await add(piotr, sold.body.code).expect(404);
  });

  it('works only in its own salon, and the public check says nothing of the card', async () => {
    const { code } = await bought(GIFT);
    const other = await signUp(ctx, 'other@example.com');
    const away = await openSalon(other, 'Away');
    await ctx.http().get(`${away.base}/gift-vouchers/code/${code}`).set(other.auth).expect(404);
    await ctx.http().get(`/v1/public/locations/${away.slug}/gift-vouchers/${code}`).expect(404);
    const { body } = await ctx
      .http()
      .get(`/v1/public/locations/${salon.slug}/gift-vouchers/${code}`)
      .expect(200);
    expect(JSON.stringify(body)).not.toMatch(/SECRET|Anna|Nowak/);
    // The salon sees who bought it, never the wish or who it is for.
    const list = await ctx.http().get(`${salon.base}/gift-vouchers`).set(owner.auth).expect(200);
    expect(list.body.vouchers).toMatchObject([{ code, recipient: 'Anna Nowak' }]);
    expect(list.text).not.toContain('SECRET');
  });

  it('exports and erases the orders of the client', async () => {
    const { id: voucherId, code } = await bought(GIFT);
    const unpaid = await placed(anna, { gift: GIFT });
    await order(anna, { gift: GIFT }, 'order-key-1').expect(201);
    const customer = await ctx.prisma.customer.findFirstOrThrow({ where: { email: ANNA } });
    const own = (await ctx.http().get('/v1/client/export').set(anna).expect(200)).body;
    expect(own.voucherOrders).toMatchObject([
      { status: 'paid', name: 'Anna Nowak', gift: GIFT },
      { status: 'waiting' },
      { status: 'waiting' },
    ]);
    expect(own.vouchers).toMatchObject([{ code, gift: GIFT }]);
    const url = `/v1/organizations/${salon.orgId}/customers/${customer.id}`;
    const copy = await ctx.http().get(`${url}/export`).set(owner.auth).expect(200);
    expect(copy.body.voucherOrders).toHaveLength(3);
    expect(copy.text).not.toContain('SECRET');

    await ctx
      .http()
      .post(`${url}/anonymize`)
      .set(owner.auth)
      .send({ version: customer.version })
      .expect(200);
    expect(await wallet(anna)).toEqual({ items: [], orders: [] });
    expectError((await pay(unpaid).expect(409)).body, 'VOUCHER_ORDER_CANCELLED');
    const left = JSON.stringify([
      await ctx.prisma.giftVoucherOrder.findMany(),
      await ctx.prisma.giftVoucher.findMany(),
      await ctx.prisma.notification.findMany(),
      await ctx.prisma.idempotencyKey.findMany(),
    ]);
    expect(left).not.toMatch(/SECRET|Anna|Nowak/);
    // The salon still owes it: the code works, and whoever has it may keep it in the app, once.
    await add(piotr, code).expect(200);
    await add(anna, code).expect(404);
    expect(await ctx.prisma.giftVoucher.findUnique({ where: { id: voucherId } })).toMatchObject({
      balanceGrosze: 20_000,
    });
  });
});

it('the migration switches selling on only where vouchers were already sold', async () => {
  // The same statement as in 20261227090000_gift_voucher_orders, on salons with and without sales.
  const never = await openSalon(await signUp(ctx, 'never@example.com'), 'Never');
  await ctx.prisma.giftVoucherSettings.deleteMany({});
  await ctx.prisma.giftVoucher.create({
    data: {
      locationId: salon.locationId,
      code: 'AAAA2222',
      amountGrosze: 100,
      balanceGrosze: 0,
    },
  });
  await ctx.prisma.giftVoucher.create({
    data: {
      locationId: never.locationId,
      code: 'BBBB2222',
      amountGrosze: 100,
      balanceGrosze: 100,
      cancelledAt: new Date(),
    },
  });
  const { readFileSync } = await import('node:fs');
  const sql = readFileSync(
    'prisma/migrations/20261227090000_gift_voucher_orders/migration.sql',
    'utf8',
  );
  const insert = /INSERT INTO "gift_voucher_settings"[^;]+;/.exec(sql)![0];
  await ctx.prisma.$executeRawUnsafe(insert);
  expect(await ctx.prisma.giftVoucherSettings.findMany()).toMatchObject([
    { locationId: salon.locationId, enabled: true, minGrosze: 5_000, maxGrosze: 200_000 },
  ]);
});

it('J039: voucher wallet, selling salons and orders expose only client fields', async () => {
  const contract = (method: 'get' | 'post', path: string) =>
    clientResponse(method, path, ANNA, 'Anna Nowak', '600100200', 'SALON_ONLY');
  const get = (path: string, auth = anna) =>
    ctx
      .http()
      .get('/v1/client/' + path)
      .set(auth)
      .expect(200)
      .expect(contract('get', path));
  for (const path of ['gift-vouchers', 'gift-voucher-salons']) {
    expect((await get(path)).body.items).toEqual([]);
    expectError(
      (
        await ctx
          .http()
          .get('/v1/client/' + path)
          .expect(401)
      ).body,
      'UNAUTHORIZED',
    );
  }
  const { id: personId } = await ctx.prisma.person.findUniqueOrThrow({ where: { email: ANNA } });
  await ctx.prisma.clientFavorite.create({ data: { personId, locationId: salon.locationId } });
  expect((await get('gift-voucher-salons')).body.items).toMatchObject([
    { slug: salon.slug, rating: null, visited: false },
  ]);
  for (const [code, validUntil] of [
    ['AAAA2222', null],
    ['BBBB2222', new Date('2099-12-27')],
  ] as const) {
    await ctx.prisma.giftVoucher.create({
      data: {
        locationId: salon.locationId,
        code,
        validUntil,
        amountGrosze: 10000,
        balanceGrosze: 10000,
        note: 'SALON_ONLY',
        recipient: 'SALON_ONLY',
      },
    });
    const { body } = await add(anna, code).expect(200).expect(contract('post', 'gift-vouchers'));
    expect(body.voucher).toMatchObject({
      code,
      validUntil: validUntil ? '2099-12-27' : null,
      uses: [],
    });
    expectError((await add(piotr, code).expect(404)).body, 'NOT_FOUND');
  }
  expect((await get('gift-vouchers')).body.items).toHaveLength(2);
  expectError((await order(anna, { amountGrosze: 0 }).expect(400)).body, 'VALIDATION_ERROR');
  for (const gift of [null, GIFT]) {
    const { body } = await order(anna, gift ? { gift } : {})
      .expect(201)
      .expect(contract('post', 'gift-voucher-orders'));
    expect(body.gift).toEqual(gift);
    expect((await get('gift-vouchers')).body.orders).toEqual([body]);
    expect((await get('gift-vouchers', piotr)).body).toEqual({ items: [], orders: [] });
    expectError((await cancel(piotr, body.id).expect(404)).body, 'NOT_FOUND');
    const cancelled = await cancel(anna, body.id)
      .expect(200)
      .expect(contract('post', 'gift-voucher-orders/{orderId}/cancel'));
    expect(cancelled.body).toEqual({ ...body, status: 'cancelled', gift: null });
    expect((await get('gift-vouchers')).body.orders).toEqual([]);
  }
});
