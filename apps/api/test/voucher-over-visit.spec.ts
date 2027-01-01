import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { at, bookInSalon, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import { createTestApp, expectError, resetState, type TestContext } from './helpers';

/** Owner 27.12: a voucher worth more than the visit pays the bill, and the rest stays on it. */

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

const sell = async (amountGrosze = 10_000) =>
  (await post(vouchers, { amountGrosze }).expect(201)).body.id as string;

/** A visit that took place yesterday and is not paid yet (80 zł), with a wax for 45 zł or without. */
async function came(extra: { discountGrosze?: number; wax?: boolean } = {}) {
  const { id } = await bookInSalon(ctx, salon, at(dayAhead(3), 10));
  const endAt = new Date(at(dayAhead(-1), 10, 30));
  if (extra.wax) {
    const { locationId } = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
    await ctx.prisma.productSale.create({
      data: {
        locationId,
        appointmentId: id,
        name: 'Wosk',
        quantity: 1,
        unitPriceGrosze: 4500,
      },
    });
  }
  return ctx.prisma.appointment.update({
    where: { id },
    data: {
      startAt: new Date(at(dayAhead(-1), 10)),
      endAt,
      blockedUntil: endAt,
      status: 'completed',
      discountGrosze: extra.discountGrosze ?? 0,
    },
  });
}

const redeem = (id: string, appointmentId: string, amountGrosze = 10_000) =>
  post(`${vouchers}/${id}/redeem`, { amountGrosze, appointmentId });

const settle = (visit: { id: string; version: number }, totalGrosze: number, tipGrosze = 0) =>
  post(`${salon.base}/appointments/${visit.id}/payment`, {
    version: visit.version,
    paid: true,
    checkout: { method: 'cash', tipGrosze, totalGrosze },
  });

it('takes the price of the visit, keeps the rest and lets the visit be settled', async () => {
  const visit = await came();
  const id = await sell();
  const paid = (await redeem(id, visit.id).expect(200)).body;
  expect(paid.voucher).toMatchObject({ balanceGrosze: 2000, status: 'active' });
  expect(paid.uses).toMatchObject([{ amountGrosze: 8000, appointmentId: visit.id }]);

  // Nothing is left to pay: neither this voucher nor another one is charged again.
  expectError((await redeem(id, visit.id, 100).expect(409)).body, 'VISIT_COVERED');
  const other = await sell();
  expectError((await redeem(other, visit.id).expect(409)).body, 'VISIT_COVERED');
  const balances = await ctx.prisma.giftVoucher.findMany({ orderBy: { balanceGrosze: 'asc' } });
  expect(balances.map((v) => v.balanceGrosze)).toEqual([2000, 10_000]);

  await settle(visit, 500, 500).expect(200);
  // The rest pays at the till.
  await post(`${vouchers}/${id}/redeem`, { amountGrosze: 2000 }).expect(200);
});

it('counts the discount and an earlier voucher', async () => {
  const visit = await came({ discountGrosze: 1000 });
  const first = await sell(5000);
  const second = await sell();
  await redeem(first, visit.id, 5000).expect(200);
  const paid = (await redeem(second, visit.id).expect(200)).body;
  expect(paid.uses[0].amountGrosze).toBe(2000);
  expect(paid.voucher.balanceGrosze).toBe(8000);
  await settle(visit, 0).expect(200);
});

it('pays for the products of the visit too', async () => {
  const visit = await came({ wax: true });
  const id = await sell();
  const paid = (await redeem(id, visit.id).expect(200)).body;
  expect(paid.voucher.balanceGrosze).toBe(0);
  // 80 + 45 - 100
  await settle(visit, 2500).expect(200);
});

it('two vouchers at the same moment never take more than the visit costs', async () => {
  const visit = await came();
  const ids = [await sell(6000), await sell(6000)];
  const answers = await Promise.all(ids.map((id) => redeem(id, visit.id, 6000)));
  expect(answers.map((a) => a.status)).toEqual([200, 200]);
  const { _sum } = await ctx.prisma.giftVoucherUse.aggregate({
    where: { appointmentId: visit.id },
    _sum: { amountGrosze: true },
  });
  expect(_sum.amountGrosze).toBe(8000);
  await settle(visit, 0).expect(200);
});

it('a larger sum than is left on the voucher is still refused', async () => {
  const visit = await came();
  const id = await sell(5000);
  expectError((await redeem(id, visit.id, 6000).expect(409)).body, 'VOUCHER_BALANCE');
  expect(await ctx.prisma.giftVoucherUse.count()).toBe(0);
});
