import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import { ReservationsService } from '../src/shop/reservations.service';
import {
  at,
  bookInSalon,
  bookOnline,
  CLIENT,
  dayAhead,
  setUpSalon,
  type Salon,
} from './audit-notif-helpers';
import { createTestApp, expectError, resetState, type TestContext } from './helpers';

/**
 * K03: the same thing done at the same moment through different doors – the salon, the booking
 * page, the till. One door against itself is already in audit-security, j065–j072,
 * voucher-topup and counter-sales.
 */

const ROUNDS = 4;
const PRICE = 8000;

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

const post = (path: string, body: object = {}) =>
  ctx
    .http()
    .post(salon.base + path)
    .set(salon.owner.auth)
    .send(body);
const made = async (path: string, body: object) => {
  const res = await post(path, body);
  expect(res.status, `${path} ${JSON.stringify(res.body.error ?? {})}`).toBe(201);
  return res.body;
};
const visitRow = (id: string) => ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
const statuses = (results: { status: number }[]) => results.map((r) => r.status).sort();

/** Takes the visits to yesterday, one after another, as "came" and not paid. */
async function came(...ids: string[]) {
  const taken = await ctx.prisma.appointment.count({ where: { startAt: { lt: new Date() } } });
  for (const [i, id] of ids.entries()) {
    const startAt = new Date(Date.parse(at(dayAhead(-1), 0)) + (taken + i) * 30 * 60_000);
    const endAt = new Date(+startAt + 30 * 60_000);
    await ctx.prisma.appointment.update({
      where: { id },
      data: { startAt, endAt, blockedUntil: endAt, status: 'completed' },
    });
  }
}
let hour = 8;
beforeEach(() => {
  hour = 8;
});
async function visit() {
  const { id } = await bookInSalon(ctx, salon, at(dayAhead(3), hour++));
  await came(id);
  return id;
}
const pay = async (id: string, body: object) =>
  post(`/appointments/${id}/payment`, {
    version: (await visitRow(id)).version,
    paid: true,
    ...body,
  });
const inCash = (totalGrosze: number) => ({
  checkout: { method: 'cash', tipGrosze: 0, totalGrosze },
});
const day = async () =>
  (
    await ctx
      .http()
      .get(`${salon.base}/reports/day-summary`)
      .query({ date: dayAhead(-1) })
      .set(salon.owner.auth)
      .expect(200)
  ).body;

describe('one time, several clients', () => {
  it('the salon, the booking page and a moved visit want the same hour: one gets it', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      ctx.app.get(RateLimiterService).reset();
      const date = dayAhead(3 + round);
      const other = await bookInSalon(ctx, salon, at(date, 9));
      const start = at(date, 14);
      const results = await Promise.all([
        post('/appointments', {
          serviceId: salon.serviceId,
          staffId: salon.staffId,
          start,
          customer: { name: 'Jan', phone: '+48600000011' },
        }),
        ctx
          .http()
          .post(`/v1/public/locations/${salon.slug}/holds`)
          .send({ serviceId: salon.serviceId, staffId: salon.staffId, start }),
        // Half of the visit is enough to be in the way.
        post(`/appointments/${other.id}/reschedule`, {
          version: other.version,
          start: at(date, 14, 15),
        }),
      ]);
      const won = results.filter((r) => r.status < 300);
      expect(won, JSON.stringify(results.map((r) => r.body))).toHaveLength(1);
      for (const lost of results.filter((r) => r.status >= 300)) {
        expect(lost.status).toBe(409);
        expectError(lost.body, 'SLOT_TAKEN');
      }
      const busy = await ctx.prisma.appointment.count({
        where: {
          staffId: salon.staffId,
          status: { in: ['confirmed', 'held'] },
          startAt: { lt: new Date(at(date, 14, 30)) },
          endAt: { gt: new Date(start) },
        },
      });
      expect(busy).toBe(1);
    }
  });
});

describe('one bill, several hands', () => {
  it('paid by card and in cash at once: one payment, counted once', async () => {
    for (let round = 1; round <= ROUNDS; round++) {
      const id = await visit();
      const results = await Promise.all([
        pay(id, inCash(PRICE)),
        pay(id, { checkout: { method: 'card', tipGrosze: 0, totalGrosze: PRICE } }),
        pay(id, { method: 'blik' }),
      ]);
      expect(statuses(results)).toEqual([200, 409, 409]);
      const report = await day();
      expect(report.totalGrosze).toBe(round * PRICE);
      const events = await ctx.prisma.appointmentEvent.count({
        where: { appointmentId: id, type: 'paid' },
      });
      expect(events).toBe(1);
    }
  });

  it('a product added while the bill is paid is on the bill or not sold at all', async () => {
    const { id: productId } = await made('/products', {
      name: 'Wosk',
      priceGrosze: 3000,
      stockQuantity: 10,
    });
    let sold = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const id = await visit();
      const [paid, sale] = await Promise.all([
        pay(id, inCash(PRICE)),
        post(`/appointments/${id}/products`, { productId, quantity: 1 }),
      ]);
      // Exactly one: the other one sees a bill that has changed.
      expect([paid.status, sale.status]).toEqual(paid.status === 200 ? [200, 409] : [409, 201]);
      if (sale.status === 201) {
        sold++;
        expect((await pay(id, inCash(PRICE + 3000))).status).toBe(200);
      }
    }
    expect((await day()).totalGrosze).toBe(ROUNDS * PRICE + sold * 3000);
    const { stockQuantity } = await ctx.prisma.product.findUniqueOrThrow({
      where: { id: productId },
    });
    expect(stockQuantity).toBe(10 - sold);
  });
});

describe('one voucher, one balance of bonuses', () => {
  const voucher = (amountGrosze: number) => made('/gift-vouchers', { amountGrosze });

  it('noted on a visit while the visit is paid in cash: the client never pays twice', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const id = await visit();
      const { id: voucherId } = await voucher(5000);
      const [noted, paid] = await Promise.all([
        post(`/gift-vouchers/${voucherId}/redeem`, { amountGrosze: 5000, appointmentId: id }),
        pay(id, inCash(PRICE)),
      ]);
      expect(statuses([noted, paid])).toEqual([200, 409]);
      const { balanceGrosze } = await ctx.prisma.giftVoucher.findUniqueOrThrow({
        where: { id: voucherId },
      });
      expect(balanceGrosze).toBe(noted.status === 200 ? 0 : 5000);
      if (noted.status === 200) expect((await pay(id, inCash(PRICE - 5000))).status).toBe(200);
    }
  });

  it('at the till, on one visit and at the payment of another: no more than it was worth', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const [a, b] = [await visit(), await visit()];
      const { id, code } = await voucher(PRICE);
      const redeem = (body: object) =>
        post(`/gift-vouchers/${id}/redeem`, { amountGrosze: PRICE, ...body });
      const results = await Promise.all([
        redeem({}),
        redeem({ appointmentId: a }),
        pay(b, {
          checkout: {
            method: 'voucher',
            voucherCode: code,
            voucherGrosze: PRICE,
            tipGrosze: 0,
            totalGrosze: PRICE,
          },
        }),
      ]);
      expect(statuses(results)).toEqual([200, 409, 409]);
      const row = await ctx.prisma.giftVoucher.findUniqueOrThrow({
        where: { id },
        include: { uses: true },
      });
      expect(row.balanceGrosze).toBe(0);
      expect(row.uses.map((u) => u.amountGrosze)).toEqual([PRICE]);
    }
  });

  it('bonuses kept for one visit are not spent on two others', async () => {
    await ctx
      .http()
      .put(`/v1/organizations/${salon.orgId}/loyalty/program`)
      .set(salon.owner.auth)
      .send({
        version: 0,
        enabled: true,
        cashbackPercent: 0,
        spendPercent: 100,
        minimumBalanceGrosze: 0,
      })
      .expect(200);
    await ctx.http().post('/v1/client/auth/code').send({ email: CLIENT.email }).expect(202);
    const code = ctx.mail.lastTo(CLIENT.email)!.text.match(/\b\d{6}\b/)![0];
    const session = await ctx
      .http()
      .post('/v1/client/auth/verify')
      .send({ email: CLIENT.email, code, clientType: 'mobile' })
      .expect(200);
    const client = { Authorization: `Bearer ${session.body.token}` };
    const booked = async (hh: number) => {
      const hold = await ctx
        .http()
        .post(`/v1/public/locations/${salon.slug}/holds`)
        .send({ serviceId: salon.serviceId, staffId: salon.staffId, start: at(dayAhead(5), hh) })
        .expect(201);
      const { holdId, holdToken } = hold.body;
      await ctx
        .http()
        .post(`/v1/client/holds/${holdId}/confirm`)
        .set(client)
        .send({ ...CLIENT, email: undefined, holdToken })
        .expect(200);
      return holdId as string;
    };
    const [ahead, a, b] = [await booked(9), await booked(11), await booked(13)];
    await came(a, b);
    const { customerId } = await visitRow(ahead);
    await ctx
      .http()
      .post(`/v1/organizations/${salon.orgId}/loyalty/accounts/${customerId}/adjustments`)
      .set(salon.owner.auth)
      .send({ points: 50, reason: 'Na start' })
      .expect(201);
    const results = await Promise.all([
      ctx
        .http()
        .put(`/v1/client/appointments/${ahead}/bonus`)
        .set(client)
        .send({ amountGrosze: 5000 }),
      pay(a, { method: 'cash', bonusGrosze: 5000 }),
      pay(b, { method: 'cash', bonusGrosze: 5000 }),
    ]);
    expect(statuses(results), JSON.stringify(results.map((r) => r.body.error))).toEqual([
      200, 409, 409,
    ]);
    const account = await ctx.prisma.loyaltyAccount.findFirstOrThrow({
      include: { transactions: true },
    });
    expect(account.balance - account.reservedGrosze).toBe(0);
    expect(account.transactions.reduce((sum, t) => sum + t.points, 0)).toBe(account.balance);
    const rows = await Promise.all([ahead, a, b].map(visitRow));
    expect(rows.reduce((s, r) => s + r.reservedBonusGrosze + r.bonusServiceGrosze, 0)).toBe(5000);
  });
});

describe('the last piece', () => {
  const PIECE = 4500;
  const wax = async (stockQuantity: number) =>
    (await made('/products', {
      name: `Wosk ${randomUUID()}`,
      priceGrosze: PIECE,
      stockQuantity,
      inSalonShop: true,
    })) as { id: string };
  const stock = async (id: string) =>
    (await ctx.prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity!;
  const held = async (id: string) =>
    (await ctx.app.get(ReservationsService).heldByProduct([id])).get(id) ?? 0;

  it('wanted at the till, at a visit, by a client at home and written off: one gets it', async () => {
    const online = await bookOnline(ctx, salon, at(dayAhead(6), 10));
    for (let round = 0; round < ROUNDS; round++) {
      const { id: productId } = await wax(1);
      const id = await visit();
      const results = await Promise.all([
        post('/counter-sales', {
          items: [{ productId, quantity: 1, unitPriceGrosze: PIECE, available: 1 }],
          paymentMethod: 'cash',
        }).set('Idempotency-Key', randomUUID()),
        post(`/appointments/${id}/products`, { productId, quantity: 1 }),
        ctx
          .http()
          .post(`/v1/public/appointments/${online.manageToken}/products`)
          .send({ productId }),
        post(`/products/${productId}/write-off`, { quantity: 1, note: 'Uszkodzony' }),
      ]);
      const won = results.filter((r) => r.status < 300).length;
      for (const r of results.filter((r) => r.status >= 300)) expect(r.status).toBe(409);
      const gone = 1 - (await stock(productId));
      const aside = await held(productId);
      // Nothing is promised or sold beyond the one piece there was.
      expect({ won, used: gone + aside }, JSON.stringify(results.map((r) => r.status))).toEqual({
        won: 1,
        used: 1,
      });
    }
  });

  it('put aside while the till already waits for the product: the till sells no piece of it', async () => {
    const online = await bookOnline(ctx, salon, at(dayAhead(6), 12));
    const { id: productId } = await wax(1);
    const waiting = async (count: number) => {
      await expect
        .poll(async () => {
          const [row] = await ctx.prisma.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`;
          return row!.n;
        })
        .toBe(count);
    };
    // Both stand behind the same lock, the client first.
    const [client, till] = await ctx.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM product WHERE id = ${productId}::uuid FOR UPDATE`;
        const aside = ctx
          .http()
          .post(`/v1/public/appointments/${online.manageToken}/products`)
          .send({ productId })
          .then((r) => r);
        await waiting(1);
        const sale = post('/counter-sales', {
          items: [{ productId, quantity: 1, unitPriceGrosze: PIECE, available: 1 }],
          paymentMethod: 'cash',
        })
          .set('Idempotency-Key', randomUUID())
          .then((r) => r);
        await waiting(2);
        return [aside, sale].map((sent) => () => sent);
      },
      { timeout: 20_000 },
    );
    expect([(await client!()).status, (await till!()).status]).toEqual([200, 409]);
    expect([await stock(productId), await held(productId)]).toEqual([1, 1]);
  });

  it('handed over while the client does not come or cancels: sold once or free again', async () => {
    const { id: productId } = await wax(ROUNDS);
    let sold = 0;
    for (let round = 0; round < ROUNDS; round++) {
      ctx.app.get(RateLimiterService).reset();
      const { appointmentId: id, manageToken } = await bookOnline(
        ctx,
        salon,
        at(dayAhead(7), 9 + round),
      );
      await ctx
        .http()
        .post(`/v1/public/appointments/${manageToken}/products`)
        .send({ productId })
        .expect(200);
      await came(id);
      const { id: reservationId } = await ctx.prisma.productReservation.findFirstOrThrow({
        where: { appointmentId: id },
      });
      const { version } = await visitRow(id);
      const hand = () => post(`/appointments/${id}/reservations/${reservationId}/hand-over`);
      const [first, second, missed] = await Promise.all([
        hand(),
        hand(),
        post(`/appointments/${id}/status`, { version, status: 'no_show' }),
      ]);
      const handed = [first, second].filter((r) => r.status === 200).length;
      expect([handed, missed.status]).toEqual(handed ? [1, 409] : [0, 200]);
      sold += handed;
      expect(await stock(productId)).toBe(ROUNDS - sold);
      expect(await held(productId)).toBe(0);
      expect(await ctx.prisma.productSale.count()).toBe(sold);
    }
  });
});
