import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** Settling a visit with a gift voucher: the balance first, and the rest paid in another way. */

const TZ = 'Europe/Warsaw';
const DAY = addDays(localToday(Date.now(), TZ), -1);

let ctx: TestContext;
let owner: SignedInUser;
let kasia: SignedInUser;
let salon: { orgId: string; locationId: string };
let base: string;
let serviceId: string;
let kasiaId: string;
let olaId: string;
let hour: number;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  hour = 8;
  owner = await signUp(ctx, 'owner@example.com', 'Olga Owner');
  salon = await createOrgWithLocation(ctx, owner, 'Barber');
  const { orgId, locationId } = salon;
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  await ctx.prisma.location.update({
    where: { id: locationId },
    data: { settlementMode: 'required', countCash: true },
  });
  serviceId = (
    await ctx.prisma.service.create({
      data: { locationId, name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 12_000 },
    })
  ).id;
  kasia = await signUp(ctx, 'kasia@example.com', 'Kasia');
  await ctx.prisma.membership.create({
    data: {
      userId: kasia.userId,
      organizationId: orgId,
      role: 'staff',
      permissionOverrides: { viewOwnEarnings: true },
      locations: { create: [{ locationId }] },
    },
  });
  const person = async (displayName: string, userId?: string) =>
    (
      await ctx.prisma.staffMember.create({
        data: {
          locationId,
          displayName,
          userId,
          commissionPermille: 500,
          productCommissionPermille: 100,
          services: { create: { serviceId } },
        },
      })
    ).id;
  kasiaId = await person('Kasia', kasia.userId);
  olaId = await person('Ola');
});

const CODE = 'ABCD2345';
const voucher = (balanceGrosze: number, extra: object = {}) =>
  ctx.prisma.giftVoucher.create({
    data: {
      locationId: salon.locationId,
      code: CODE,
      amountGrosze: 30_000,
      balanceGrosze,
      recipient: 'SECRET recipient',
      note: 'SECRET note',
      // Sold long ago: its own sale is not a part of these days.
      createdAt: new Date('2026-01-10T12:00:00Z'),
      ...extra,
    },
  });

/** Took place yesterday, 120 zł, not paid. */
async function visit(staffId = kasiaId, extra: object = {}) {
  const startAt = new Date(zonedToInstant(DAY, hour++ * 60, TZ));
  const endAt = new Date(+startAt + 1_800_000);
  return ctx.prisma.appointment.create({
    data: {
      locationId: salon.locationId,
      staffId,
      serviceId,
      status: 'completed',
      startAt,
      endAt,
      blockedUntil: endAt,
      source: 'manual',
      bufferMinutes: 0,
      durationMinutes: 30,
      priceGrosze: 12_000,
      ...extra,
    },
  });
}
type Visit = Awaited<ReturnType<typeof visit>>;

const look = (id: string, code = CODE, auth = kasia.auth) =>
  ctx.http().get(`${base}/appointments/${id}/gift-voucher-balance/${code}`).set(auth);
const post = (id: string, body: object, auth = kasia.auth, key?: string) => {
  const request = ctx.http().post(`${base}/appointments/${id}/payment`).set(auth);
  return (key ? request.set('Idempotency-Key', key) : request).send(body);
};
const body = (v: Visit, checkout: object) => ({
  version: v.version,
  paid: true,
  checkout: {
    method: 'voucher',
    voucherCode: CODE,
    tipGrosze: 0,
    totalGrosze: 12_000,
    ...checkout,
  },
});
const settle = (v: Visit, checkout: object, auth = kasia.auth, key?: string) =>
  post(v.id, body(v, checkout), auth, key);
const split = { voucherGrosze: 8_000, restMethod: 'cash' };

const balance = async () =>
  (
    await ctx.prisma.giftVoucher.findUniqueOrThrow({
      where: { locationId_code: { locationId: salon.locationId, code: CODE } },
    })
  ).balanceGrosze;
const uses = () => ctx.prisma.giftVoucherUse.findMany({ orderBy: { createdAt: 'asc' } });
const report = async (
  path: string,
  query: object = { date: path === '/till-close' ? localToday(Date.now(), TZ) : DAY },
) => (await ctx.http().get(`${base}/reports${path}`).query(query).set(owner.auth).expect(200)).body;

describe('the balance under the code', () => {
  it('says only the balance, the last day and the status', async () => {
    await voucher(30_000, { validUntil: new Date('2099-12-31') });
    const v = await visit();
    const expected = { balanceGrosze: 30_000, validUntil: '2099-12-31', status: 'active' };
    expect((await look(v.id, 'abcd-2345').expect(200)).body).toEqual(expected);
    expect((await look(v.id, CODE, owner.auth).expect(200)).body).toEqual(expected);
  });

  it('tells a used up, an expired and a cancelled voucher', async () => {
    const { id } = await voucher(0);
    const v = await visit();
    expect((await look(v.id).expect(200)).body).toMatchObject({ balanceGrosze: 0, status: 'used' });
    const set = (data: object) => ctx.prisma.giftVoucher.update({ where: { id }, data });
    await set({ balanceGrosze: 100, validUntil: new Date('2026-01-31') });
    expect((await look(v.id).expect(200)).body.status).toBe('expired');
    await set({ cancelledAt: new Date() });
    expect((await look(v.id).expect(200)).body.status).toBe('cancelled');
  });

  it('answers the same for a wrong code and for another salon’s', async () => {
    const other = await createOrgWithLocation(ctx, await signUp(ctx, 'x@example.com'), 'Other');
    await voucher(30_000, { locationId: other.locationId });
    const v = await visit();
    const foreign = (await look(v.id).expect(404)).body.error;
    const unknown = (await look(v.id, 'ZZZZ9999').expect(404)).body.error;
    expect(foreign).toMatchObject({ code: unknown.code, message: unknown.message });
  });

  it('is only for whoever may settle this visit', async () => {
    await voucher(30_000);
    const colleague = await visit(olaId);
    expect([403, 404]).toContain((await look(colleague.id)).status);
    expect([403, 404]).toContain((await settle(colleague, split)).status);
    await look(colleague.id, CODE, owner.auth).expect(200);
    const own = await visit();
    await ctx.prisma.membership.updateMany({
      where: { userId: kasia.userId },
      data: { permissionOverrides: { changeOwnAppointments: false } },
    });
    await look(own.id).expect(403);
    const stranger = await signUp(ctx, 'stranger@example.com');
    expect([403, 404]).toContain((await look(own.id, CODE, stranger.auth)).status);
  });

  it('stops guessing after 20 codes an hour, for this person only', async () => {
    const v = await visit();
    ctx.app.get(RateLimiterService).reset();
    for (let i = 0; i < 20; i++) await look(v.id, 'ZZZZ' + (1000 + i)).expect(404);
    expectError((await look(v.id).expect(429)).body, 'RATE_LIMITED');
    await look(v.id, CODE, owner.auth).expect(404);
  });
});

describe('settling with a voucher', () => {
  it('F009 rejects a voucher charge when the service discount leaves nothing to pay', async () => {
    await voucher(8_000);
    const v = await visit();
    const free = { discountGrosze: 12_000, totalGrosze: 0 };
    const refused = await settle(v, { ...free, voucherGrosze: 1 }).expect(409);
    expectError(refused.body, 'VOUCHER_BALANCE_CHANGED');
    expect(await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: v.id } })).toEqual(v);
    expect(await balance()).toBe(8_000);
    expect(await uses()).toEqual([]);

    // Older apps can still settle a zero bill without asking for a voucher debit.
    await settle(v, free).expect(200);
    expect(await balance()).toBe(8_000);
    expect(await uses()).toEqual([]);
  });

  it('F009 checks the specialist’s extra service price before taking the voucher', async () => {
    await voucher(30_000);
    const v = await visit();
    const extra = await ctx.prisma.service.create({
      data: {
        locationId: salon.locationId,
        name: 'Broda',
        durationMinutes: 15,
        priceGrosze: 2_000,
      },
    });
    await ctx.prisma.staffService.create({
      data: { staffId: kasiaId, serviceId: extra.id, priceGrosze: 2_500 },
    });
    const pay = (totalGrosze: number) =>
      settle(v, { serviceIds: [extra.id], totalGrosze, voucherGrosze: totalGrosze });
    expectError((await pay(14_000).expect(409)).body, 'VERSION_CONFLICT');
    expect(await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: v.id } })).toEqual(v);
    expect(await balance()).toBe(30_000);
    expect(await uses()).toEqual([]);

    await pay(14_500).expect(200);
    expect(await balance()).toBe(15_500);
    expect(await uses()).toMatchObject([{ appointmentId: v.id, amountGrosze: 14_500 }]);
  });

  it('F009 refuses another salon’s visit even when the amount matches', async () => {
    const otherOwner = await signUp(ctx, 'other@example.com');
    const other = await createOrgWithLocation(ctx, otherOwner, 'Other');
    const card = await voucher(12_000, { locationId: other.locationId });
    const v = await visit();
    const path = `/v1/organizations/${other.orgId}/locations/${other.locationId}`;
    await ctx
      .http()
      .post(`${path}/appointments/${v.id}/payment`)
      .set(otherOwner.auth)
      .send(body(v, { voucherGrosze: 12_000 }))
      .expect(404);
    expect(await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: v.id } })).toEqual(v);
    expect(await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id: card.id } })).toEqual(
      card,
    );
    expect(await uses()).toEqual([]);
  });

  it('takes the visit from a voucher with enough on it', async () => {
    await voucher(30_000);
    await settle(await visit(), { voucherGrosze: 12_000 }).expect(200);
    expect(await balance()).toBe(18_000);
    expect(await report('/day-net')).toMatchObject({
      payments: [{ method: 'voucher', amountGrosze: 12_000 }],
    });
  });

  it('uses the voucher up when it has exactly the price', async () => {
    await voucher(12_000);
    const paid = await settle(await visit(), { voucherGrosze: 12_000 }).expect(200);
    expect(paid.body.checkoutMethod).toBe('voucher');
    expect(await balance()).toBe(0);
  });

  it.each(['cash', 'card', 'blik'] as const)(
    'takes 80 from the voucher and 40 by %s, each once in every report',
    async (restMethod) => {
      await voucher(8_000);
      const v = await visit();
      const paid = await settle(v, { voucherGrosze: 8_000, restMethod }).expect(200);
      expect(paid.body).toMatchObject({ paymentMethod: restMethod, checkoutMethod: restMethod });
      expect(await balance()).toBe(0);
      expect(await uses()).toMatchObject([
        { appointmentId: v.id, amountGrosze: 8_000, checkout: true, undoneAt: null },
      ]);
      const cash = restMethod === 'cash' ? 4_000 : 0;

      const day = await report('/settlement');
      expect(day).toMatchObject({ servicesGrosze: 4_000, productsGrosze: 0 });
      expect(day.staff).toMatchObject([
        {
          totalGrosze: 12_000,
          cashGrosze: cash,
          cardGrosze: 4_000 - cash,
          missing: 0,
          visits: [
            { method: restMethod, amountGrosze: 12_000, dueGrosze: 4_000, voucherGrosze: 8_000 },
          ],
        },
      ]);

      const till = await report('/till-close');
      expect(till).toMatchObject({ expectedCashGrosze: cash, visitsCashGrosze: cash });
      expect(till.otherPayments).toMatchObject(
        cash ? [] : [{ method: restMethod, visits: 1, visitsGrosze: 4_000, totalGrosze: 4_000 }],
      );

      const net = await report('/day-net');
      expect(net.revenueGrosze).toBe(12_000);
      expect(net.payments).toHaveLength(2);
      expect(net.payments).toEqual(
        expect.arrayContaining([
          { method: 'voucher', amountGrosze: 8_000 },
          { method: restMethod, amountGrosze: 4_000 },
        ]),
      );
      const people = await report('/day-report');
      for (const part of [people, people.staff[0]]) {
        expect(part.revenueGrosze).toBe(12_000);
        expect(part.payments).toHaveLength(2);
        expect(part.payments).toEqual(expect.arrayContaining(net.payments));
      }
      const summary = await report('/day-summary');
      expect(summary.staff).toMatchObject([{ commissionGrosze: 6_000 }]);

      const period = await report('', { from: DAY, to: addDays(DAY, 1) });
      expect(period.totals.revenueGrosze).toBe(12_000);
      expect(period.payments).toEqual([
        { method: 'other', paid: 1, revenueGrosze: 8_000 },
        { method: restMethod, paid: 1, revenueGrosze: 4_000 },
      ]);
      expect(period.giftVouchers).toMatchObject({ payments: 1, paidGrosze: 8_000 });
    },
  );

  it('covers the products after the service, with the tip on the other method', async () => {
    await voucher(15_000);
    const v = await visit();
    const product = (
      await ctx
        .http()
        .post(`${base}/products`)
        .set(owner.auth)
        .send({ name: 'Pomada', priceGrosze: 5_000 })
        .expect(201)
    ).body;
    await ctx
      .http()
      .post(`${base}/appointments/${v.id}/products`)
      .set(owner.auth)
      .send({ productId: product.id, quantity: 1 })
      .expect(201);
    const now = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: v.id } });
    await settle(now, {
      voucherGrosze: 15_000,
      restMethod: 'card',
      tipGrosze: 1_000,
      payTipNow: true,
      totalGrosze: 18_000,
    }).expect(200);
    const day = await report('/settlement');
    expect(day).toMatchObject({ servicesGrosze: 0, productsGrosze: 2_000, tipsGrosze: 1_000 });
    expect(day.staff).toMatchObject([
      { cardGrosze: 2_000, cashGrosze: 0, visits: [{ dueGrosze: 2_000 }] },
    ]);
    expect((await report('/till-close')).otherPayments).toMatchObject([
      { method: 'card', visitsGrosze: 3_000, productsGrosze: 2_000 },
    ]);
    const net = await report('/day-net');
    expect(net).toMatchObject({ revenueGrosze: 17_000, tipsGrosze: 1_000 });
    expect(net.payments).toEqual(
      expect.arrayContaining([
        { method: 'voucher', amountGrosze: 15_000 },
        { method: 'card', amountGrosze: 2_000 },
      ]),
    );
    const people = await report('/day-report');
    expect(people).toMatchObject({
      revenueGrosze: 17_000,
      servicesGrosze: 12_000,
      productsGrosze: 5_000,
    });
    expect(people.payments).toHaveLength(2);
    expect(people.payments).toEqual(expect.arrayContaining(net.payments));
  });

  it('never splits the tip: a voucher short only of the tip pays the visit alone', async () => {
    await voucher(12_500);
    await settle(await visit(), {
      voucherGrosze: 12_000,
      restMethod: 'cash',
      tipGrosze: 1_000,
      totalGrosze: 13_000,
    }).expect(200);
    expect(await balance()).toBe(500);
    expect(await report('/day-net')).toMatchObject({
      revenueGrosze: 12_000,
      tipsGrosze: 1_000,
      payments: [{ method: 'voucher', amountGrosze: 12_000 }],
    });
    expect((await report('/till-close')).expectedCashGrosze).toBe(0);
  });

  it('refuses another balance than the one shown and changes nothing', async () => {
    const { id } = await voucher(7_999);
    const v = await visit();
    const set = (data: object) => ctx.prisma.giftVoucher.update({ where: { id }, data });
    const refused = async (code: string, checkout: object = split) => {
      expectError((await settle(v, checkout).expect(409)).body, code);
      expect(await uses()).toEqual([]);
      expect(await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: v.id } })).toEqual(v);
    };
    await refused('VOUCHER_BALANCE_CHANGED');
    await set({ balanceGrosze: 8_001 });
    await refused('VOUCHER_BALANCE_CHANGED');
    await set({ balanceGrosze: 0 });
    await refused('VOUCHER_BALANCE_CHANGED');
    // Enough for the whole visit by now: the rest must not be collected.
    await set({ balanceGrosze: 30_000 });
    await refused('VOUCHER_BALANCE_CHANGED');
    await set({ balanceGrosze: 8_000 });
    await refused('VOUCHER_BALANCE', { totalGrosze: 12_000 });
    await set({ validUntil: new Date(addDays(localToday(Date.now(), TZ), -1)) });
    await refused('VOUCHER_EXPIRED');
    await set({ cancelledAt: new Date() });
    await refused('VOUCHER_CANCELLED');
    expect(await balance()).toBe(8_000);
  });

  it('needs the other method exactly when something is left to pay', async () => {
    await voucher(8_000);
    const v = await visit();
    await settle(v, { voucherGrosze: 8_000 }).expect(400);
    await settle(v, { voucherGrosze: 12_000, restMethod: 'cash' }).expect(400);
    await settle(v, { voucherGrosze: 0, restMethod: 'cash' }).expect(400);
    await settle(v, { method: 'card', voucherGrosze: 8_000, restMethod: 'cash' }).expect(400);
    await settle(v, { voucherGrosze: 8_000, restMethod: 'transfer' }).expect(400);
    expect(await balance()).toBe(8_000);
  });

  it('does not take another salon’s voucher', async () => {
    const other = await createOrgWithLocation(ctx, await signUp(ctx, 'x@example.com'), 'Other');
    const { id } = await voucher(8_000, { locationId: other.locationId });
    expectError((await settle(await visit(), split).expect(409)).body, 'VOUCHER_BALANCE');
    expect(await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id } })).toMatchObject({
      balanceGrosze: 8_000,
    });
  });

  it('lets only one of two visits at the same moment use the last money', async () => {
    await voucher(8_000);
    const visits = [await visit(), await visit(olaId)];
    const answers = await Promise.all(visits.map((v) => settle(v, split, owner.auth)));
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    expectError(answers.find((a) => a.status === 409)!.body, 'VOUCHER_BALANCE_CHANGED');
    expect(await balance()).toBe(0);
    expect(await uses()).toHaveLength(1);
    expect(await ctx.prisma.appointment.count({ where: { paidAt: { not: null } } })).toBe(1);
  });

  it('takes the money once for a double tap and a repeated request', async () => {
    await voucher(8_000);
    const v = await visit();
    const pay = () => settle(v, split, kasia.auth, `checkout-${v.id}-${v.version}`);
    const both = await Promise.all([pay(), pay()]);
    const done = both.find((r) => r.status === 200)!;
    expect(done).toBeDefined();
    for (const r of both) if (r.status !== 200) expectError(r.body, 'REQUEST_IN_PROGRESS');
    expect((await pay().expect(200)).body).toEqual(done.body);
    expectError((await settle(v, split).expect(409)).body, 'VERSION_CONFLICT');
    expect(await balance()).toBe(0);
    expect(await uses()).toHaveLength(1);
    expect((await report('/till-close')).expectedCashGrosze).toBe(4_000);
  });

  it.each(['refund', 'no_show'] as const)('gives the voucher its part back on %s', async (how) => {
    await voucher(8_000);
    const v = await visit();
    const { version } = (await settle(v, split).expect(200)).body;
    if (how === 'refund') await post(v.id, { version, paid: false }).expect(200);
    else
      await ctx
        .http()
        .post(`${base}/appointments/${v.id}/status`)
        .set(owner.auth)
        .send({ version, status: 'no_show' })
        .expect(200);
    expect(await balance()).toBe(8_000);
    expect(await uses()).toMatchObject([{ undoneAt: expect.any(Date) }]);
    expect((await report('/till-close')).expectedCashGrosze).toBe(0);
    expect((await report('/day-net')).payments).toEqual([]);
    if (how === 'no_show') return;
    // And it can be settled again, once.
    const again = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: v.id } });
    await settle(again, { ...split, restMethod: 'card' }).expect(200);
    expect(await balance()).toBe(0);
    expect((await report('/till-close')).otherPayments).toMatchObject([
      { method: 'card', totalGrosze: 4_000 },
    ]);
  });
});
