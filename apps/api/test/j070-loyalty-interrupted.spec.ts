import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { AuditService } from '../src/common/audit.service';
import { LoyaltyExpiryService } from '../src/loyalty/loyalty-expiry.service';
import { at, bookInSalon, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import { createTestApp, resetState, type TestContext } from './helpers';

/** J070: bonuses spent, corrected, given back and expired at the same moment or halfway. */

let ctx: TestContext;
let salon: Salon;
let loyalty: string;
let customerId: string;
let rewardId: string;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  loyalty = `/v1/organizations/${salon.orgId}/loyalty`;
  const program = await ctx.prisma.loyaltyProgram.create({
    data: { organizationId: salon.orgId, enabled: true, validityMonths: 1 },
  });
  const visit = await bookInSalon(ctx, salon, at(dayAhead(3), 10));
  customerId = (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } }))
    .customerId!;
  rewardId = (
    await ctx.prisma.loyaltyReward.create({
      data: {
        programId: program.id,
        name: 'Rabat',
        kind: 'discount_percent',
        discountPercent: 10,
        cost: 3000,
      },
    })
  ).id;
});

const adjust = (points: number) =>
  ctx
    .http()
    .post(`${loyalty}/accounts/${customerId}/adjustments`)
    .set(salon.owner.auth)
    .send({ points, reason: 'Korekta' });

const redeem = () =>
  ctx
    .http()
    .post(`${loyalty}/accounts/${customerId}/redemptions`)
    .set(salon.owner.auth)
    .send({ rewardId });

/** The account, its coupons, and the sum of the ledger, which always has to be the balance. */
async function books() {
  const account = await ctx.prisma.loyaltyAccount.findFirstOrThrow({
    where: { customerId },
    include: { transactions: true, coupons: true },
  });
  expect(account.transactions.reduce((sum, t) => sum + t.points, 0)).toBe(account.balance);
  return {
    balance: account.balance,
    entries: account.transactions.map((t) => t.type).sort(),
    coupons: account.coupons.map((c) => c.status).sort(),
  };
}

it('a reward and a manual debit at once spend the same bonuses only once', async () => {
  await adjust(50).expect(201);
  const results = await Promise.all([redeem(), adjust(-30), redeem()]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  const after = await books();
  expect(after.balance).toBe(2000);
  expect(after.entries).toHaveLength(2);
  expect(after.coupons).toHaveLength(results[1]!.status === 201 ? 0 : 1);
});

it('a failure after the bonuses were taken gives neither a coupon nor a debit', async () => {
  await adjust(50).expect(201);
  const before = await books();
  const audit = vi
    .spyOn(ctx.app.get(AuditService), 'record')
    .mockRejectedValue(new Error('connection lost'));
  try {
    await redeem().expect(500);
    await adjust(-10).expect(500);
    await adjust(10).expect(500);
  } finally {
    audit.mockRestore();
  }
  expect(await books()).toEqual(before);
});

it('two simultaneous withdrawals of a coupon give its cost back once', async () => {
  await adjust(50).expect(201);
  const coupon = await redeem().expect(201);
  const cancel = () =>
    ctx
      .http()
      .post(`${loyalty}/coupons/${coupon.body.id}/cancel`)
      .set(salon.owner.auth)
      .send({ version: coupon.body.version });
  const results = await Promise.all([cancel(), cancel()]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await books()).toMatchObject({ balance: 5000, coupons: ['cancelled'] });
});

it('two servers expiring while the client spends: the last date is exact, nothing twice', async () => {
  await adjust(50).expect(201);
  const { expiresAt } = await ctx.prisma.loyaltyTransaction.findFirstOrThrow();
  const deadline = expiresAt!;
  const worker = ctx.app.get(LoyaltyExpiryService);
  const early = await worker.run(new Date(deadline.getTime() - 1));
  expect(early).toMatchObject({ accounts: 0, points: 0 });

  const [spent, first, second] = await Promise.all([
    redeem(),
    worker.run(deadline),
    worker.run(deadline),
  ]);
  const after = await books();
  expect(after.balance).toBe(0);
  expect(first.points + second.points).toBe(spent.status === 201 ? 2000 : 5000);
  expect(after.entries.filter((type) => type === 'expire')).toHaveLength(1);
});
