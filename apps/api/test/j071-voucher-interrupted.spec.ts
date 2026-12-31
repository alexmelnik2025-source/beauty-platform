import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { addDays, localToday } from '../src/scheduling/time';
import * as owner from '../src/vouchers/voucher-owner';
import { at, bookInSalon, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import { createTestApp, resetState, type TestContext } from './helpers';

/** J071: a gift voucher at its last day, used in two places at once, or interrupted halfway. */

let ctx: TestContext;
let salon: Salon;
let vouchers: string;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  vouchers = `${salon.base}/gift-vouchers`;
});

const post = (path: string, body: object = {}) =>
  ctx.http().post(path).set(salon.owner.auth).send(body);

const sell = async (extra: object = {}) =>
  (await post(vouchers, { amountGrosze: 8000, ...extra }).expect(201)).body as {
    id: string;
    code: string;
  };

const stored = (id: string) =>
  ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id }, include: { uses: true } });

/** A visit that took place yesterday and is not paid yet (80 zł). */
async function came() {
  const { id } = await bookInSalon(ctx, salon, at(dayAhead(3), 10));
  const endAt = new Date(at(dayAhead(-1), 10, 30));
  return ctx.prisma.appointment.update({
    where: { id },
    data: {
      startAt: new Date(at(dayAhead(-1), 10)),
      endAt,
      blockedUntil: endAt,
      status: 'completed',
    },
  });
}

const checkout = (visit: { id: string; version: number }, code: string) =>
  post(`${salon.base}/appointments/${visit.id}/payment`, {
    version: visit.version,
    paid: true,
    checkout: {
      method: 'voucher',
      voucherCode: code,
      voucherGrosze: 8000,
      tipGrosze: 0,
      totalGrosze: 8000,
    },
  });

it('the same voucher at the till and at checkout at once is spent once', async () => {
  const visit = await came();
  const { id, code } = await sell();
  const [till, paid] = await Promise.all([
    post(`${vouchers}/${id}/redeem`, { amountGrosze: 8000 }),
    checkout(visit, code),
  ]);
  expect([till.status, paid.status].sort()).toEqual([200, 409]);
  const after = await stored(id);
  expect(after.balanceGrosze).toBe(0);
  expect(after.uses).toHaveLength(1);
  const { paidAt } = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } });
  expect(paidAt !== null).toBe(paid.status === 200);
});

it('cancelled while a visit is paid with it: paid with a good voucher or not at all', async () => {
  const visit = await came();
  const { id, code } = await sell();
  const [cancelled, paid] = await Promise.all([
    post(`${vouchers}/${id}/cancel`),
    checkout(visit, code),
  ]);
  expect(cancelled.status).toBe(200);
  const after = await stored(id);
  expect(after.cancelledAt).not.toBeNull();
  expect(after).toMatchObject(
    paid.status === 200 ? { balanceGrosze: 0 } : { balanceGrosze: 8000, uses: [] },
  );
  const { paidAt } = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } });
  expect(paidAt !== null).toBe(paid.status === 200);
});

it('a failure after the balance was taken leaves the voucher and the visit untouched', async () => {
  const visit = await came();
  const { id, code } = await sell();
  const link = vi
    .spyOn(owner, 'linkVoucherToVisitClient')
    .mockRejectedValue(new Error('connection lost'));
  try {
    await checkout(visit, code).expect(500);
    await post(`${vouchers}/${id}/redeem`, { amountGrosze: 100, appointmentId: visit.id }).expect(
      500,
    );
    expect(link).toHaveBeenCalledTimes(2);
  } finally {
    link.mockRestore();
  }
  expect(await stored(id)).toMatchObject({ balanceGrosze: 8000, uses: [] });
  expect(await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } })).toEqual(
    visit,
  );
  await checkout(visit, code).expect(200);
});

it.each(['Pacific/Kiritimati', 'Pacific/Pago_Pago'])(
  'the last day is the salon’s own day (%s), not the server’s',
  async (timezone) => {
    // These two are never on the same date, so one of them always differs from UTC.
    await ctx.prisma.location.update({ where: { id: salon.locationId }, data: { timezone } });
    const today = localToday(Date.now(), timezone);
    const { id } = await sell({ validUntil: today });
    await post(`${vouchers}/${id}/redeem`, { amountGrosze: 1000 }).expect(200);
    await ctx.prisma.giftVoucher.update({
      where: { id },
      data: { validUntil: new Date(addDays(today, -1)) },
    });
    const late = await post(`${vouchers}/${id}/redeem`, { amountGrosze: 1000 }).expect(409);
    expect(late.body.error.code).toBe('VOUCHER_EXPIRED');
    expect(await stored(id)).toMatchObject({ balanceGrosze: 7000 });
  },
);
