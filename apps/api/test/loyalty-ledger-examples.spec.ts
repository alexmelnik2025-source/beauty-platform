import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../src/generated/prisma/client';
import { couponCode, LoyaltyLedger, referralKey } from '../src/loyalty/loyalty-ledger';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

/**
 * Worked examples of the bonus ledger, computed by hand from the rules in docs/LOYALTY.md and
 * docs/CODEX.md (0c): bonuses are valid N months from the day they were credited, the ones that
 * expire first are spent first, a refund takes back what is left of the visit's bonuses, and
 * undoing a payment gives the spent ones back with their own date. Amounts are grosze.
 */

let ctx: TestContext;
let ledger: LoyaltyLedger;
let orgId: string;
let actor: string;
let programId: string;
let anna: string;
let marta: string;
let codeId: string;
let visitBase: Pick<Prisma.AppointmentUncheckedCreateInput, 'locationId' | 'staffId' | 'serviceId'>;
let slot = 0;

const DAY_MS = 86_400_000;
const START = Date.UTC(2030, 0, 10, 12);
const AUTHOR = randomUUID();

beforeAll(async () => {
  ctx = await createTestApp();
  ledger = ctx.app.get(LoyaltyLedger);
});

afterAll(async () => {
  vi.useRealTimers();
  await ctx.app.close();
});

beforeEach(async () => {
  vi.useRealTimers();
  await resetState(ctx);
  const owner = await signUp(ctx, 'owner@example.com');
  actor = owner.userId;
  const { orgId: id, locationId } = await createOrgWithLocation(ctx, owner, 'Barber');
  orgId = id;
  const service = await ctx.prisma.service.create({
    data: { locationId, name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 100_000 },
  });
  const staff = await ctx.prisma.staffMember.create({ data: { locationId, displayName: 'Kasia' } });
  visitBase = { locationId, serviceId: service.id, staffId: staff.id };
  const program = await ctx.prisma.loyaltyProgram.create({
    data: {
      organizationId: orgId,
      enabled: true,
      cashbackPercent: 0,
      validityMonths: 1,
      spendPercent: 100,
      minimumBalanceGrosze: 0,
    },
  });
  programId = program.id;
  anna = (
    await ctx.prisma.customer.create({
      data: { organizationId: orgId, name: 'Anna', phone: '+48600000001' },
    })
  ).id;
  marta = (
    await ctx.prisma.customer.create({
      data: { organizationId: orgId, name: 'Marta', phone: '+48600000002' },
    })
  ).id;
  codeId = (
    await ctx.prisma.referralCode.create({
      data: { organizationId: orgId, customerId: anna, code: 'ANNA1' },
    })
  ).id;
  slot = 0;
  onDay(0);
});

const onDay = (day: number) => vi.setSystemTime(START + day * DAY_MS);
const tx = <T>(work: (client: Prisma.TransactionClient) => Promise<T>) =>
  ctx.prisma.$transaction(work);
const validity = (validityMonths: number | null) =>
  ctx.prisma.loyaltyProgram.update({ where: { id: programId }, data: { validityMonths } });
const add = (points: number) =>
  tx(async (db) => {
    const program = await db.loyaltyProgram.findUniqueOrThrow({ where: { id: programId } });
    await ledger.adjust(db, program, anna, 'PLN', points, 'Correction', actor);
  });

/** A completed, paid visit of 1000 zł booked in the app. */
async function visit(customerId = anna, referralRewardGrosze?: number) {
  const startAt = new Date(START - 1000 * DAY_MS + slot++ * 3_600_000);
  const endAt = new Date(startAt.getTime() + 1_800_000);
  return ctx.prisma.appointment.create({
    data: {
      ...visitBase,
      customerId,
      status: 'completed',
      source: 'online',
      startAt,
      endAt,
      blockedUntil: endAt,
      priceGrosze: 100_000,
      durationMinutes: 30,
      bufferMinutes: 0,
      bookedInApp: true,
      paidAt: new Date(),
      ...(referralRewardGrosze && {
        referralCodeId: codeId,
        referralRewardGrosze,
        promoCodeText: 'ANNA1',
        promoDiscountGrosze: 100,
        discountGrosze: 100,
      }),
    },
    include: { location: true },
  });
}
type Visit = Awaited<ReturnType<typeof visit>>;

async function earn(points: number): Promise<Visit> {
  const v = await visit();
  // A cashback percent that gives exactly this amount.
  const paid = { ...v, organizationId: orgId, priceGrosze: points * 2 };
  await ctx.prisma.loyaltyProgram.update({
    where: { id: programId },
    data: { cashbackPercent: 50 },
  });
  expect(await tx((db) => ledger.earnForVisit(db, paid, actor))).toBe(points);
  return v;
}
async function spend(points: number): Promise<Visit> {
  const v = await visit();
  await tx((db) => ledger.payWithBonuses(db, v, points, actor));
  return v;
}
/** What "Cofnij opłatę" does with the ledger, in the same order. */
const undo = (v: Visit) =>
  tx(async (db) => {
    await ledger.reverseForVisit(db, v.id, actor);
    await ledger.reverseReferral(db, v.id, actor);
    await ledger.refundBonuses(db, v.id, actor);
  });
async function friendCame(reward: number): Promise<Visit> {
  const v = await visit(marta, reward);
  expect(await tx((db) => ledger.rewardReferral(db, v.id, actor))).toBe(reward);
  return v;
}
/** The hourly job for Anna's account. */
async function sweep(): Promise<number> {
  const { id } = await account();
  return tx((db) => ledger.expireDue(db, id));
}
const account = () => ctx.prisma.loyaltyAccount.findFirstOrThrow({ where: { customerId: anna } });

/** The balance, checked against the ledger: every grosz has its entry and it is never negative. */
async function balance(): Promise<number> {
  const row = await ctx.prisma.loyaltyAccount.findFirstOrThrow({
    where: { customerId: anna },
    include: { transactions: { orderBy: { id: 'asc' } } },
  });
  let sum = 0;
  for (const entry of row.transactions) {
    sum += entry.points;
    expect(entry.balanceAfter).toBe(sum);
    expect(sum).toBeGreaterThanOrEqual(0);
  }
  expect(row.balance).toBe(sum);
  return sum;
}

/** An account as an earlier version of the server left it: [type, points, valid days, reverses]. */
async function history(rows: [string, number, (number | null)?, number?][]): Promise<void> {
  const row = await ctx.prisma.loyaltyAccount.create({ data: { programId, customerId: anna } });
  const ids: string[] = [];
  let total = 0;
  for (const [type, points, days, reverses] of rows) {
    total += points;
    const entry = await ctx.prisma.loyaltyTransaction.create({
      data: {
        accountId: row.id,
        type: type as 'earn',
        points,
        balanceAfter: total,
        dedupeKey: `${type}:${ids.length}`,
        expiresAt: days ? new Date(START + days * DAY_MS) : null,
        reversesId: reverses === undefined ? null : ids[reverses],
        actorUserId: AUTHOR,
      },
    });
    ids.push(entry.id);
  }
  await ctx.prisma.loyaltyAccount.update({ where: { id: row.id }, data: { balance: total } });
}

type Step = () => Promise<unknown>;
const example = (name: string, run: (see: Step) => Promise<void>, expected: number[]) => {
  it(name, async () => {
    const seen: number[] = [];
    await run(async () => seen.push(await balance()));
    expect(seen.join(' → ')).toBe(expected.join(' → '));
  });
};
describe('worked examples: the balance after each step', () => {
  example(
    '01 earn 50, spend 20, the other 30 expire',
    async (see) => {
      await earn(5000);
      await see();
      await spend(2000);
      await see();
      onDay(40);
      await sweep();
      await see();
    },
    [5000, 3000, 0],
  );

  example(
    '02 earn 50, spend 20, the earning visit is refunded: the 30 left are taken',
    async (see) => {
      const a = await earn(5000);
      await spend(2000);
      await undo(a);
      await see();
    },
    [0],
  );

  example(
    '03 both visits refunded, the earning one first: nothing is left of a cancelled cashback',
    async (see) => {
      const a = await earn(5000);
      const b = await spend(2000);
      await undo(a);
      await undo(b);
      await see();
    },
    [0],
  );

  example(
    '04 both visits refunded, the paying one first: the same result',
    async (see) => {
      const a = await earn(5000);
      const b = await spend(2000);
      await undo(b);
      await see();
      await undo(a);
      await see();
    },
    [5000, 0],
  );

  example(
    '05 a payment refunded after the date of its bonuses: they come back and expire',
    async (see) => {
      await earn(5000);
      const b = await spend(2000);
      onDay(40);
      await sweep();
      await see();
      await undo(b);
      await see();
    },
    [0, 0],
  );

  example(
    '06 an earning visit refunded after its bonuses expired: later bonuses stay',
    async (see) => {
      const a = await earn(5000);
      onDay(40);
      await sweep();
      await add(1000);
      await undo(a);
      await see();
    },
    [1000],
  );

  example(
    '07 two credits with different dates: the earlier is spent first, each expires on its date',
    async (see) => {
      await earn(5000); // valid 1 month
      await validity(3);
      await earn(3000); // valid 3 months
      await spend(2000);
      onDay(40);
      await sweep();
      await see();
      onDay(100);
      await sweep();
      await see();
    },
    [3000, 0],
  );

  example(
    '08 an old payment from bonuses without a date does not save later ones from expiry',
    async (see) => {
      await validity(null);
      await earn(5000);
      await spend(4000);
      await validity(1);
      await add(3000);
      onDay(40);
      await sweep();
      await see();
    },
    [1000],
  );

  example(
    '09 cashback spent, new cashback earned, the first visit refunded: only its own rest is taken',
    async (see) => {
      const a = await earn(400);
      await spend(300);
      await earn(385);
      await see();
      await undo(a);
      await see();
    },
    [485, 385],
  );

  example(
    '10 manual corrections: +20, −5 from what expires first, the rest expires',
    async (see) => {
      await add(2000);
      await validity(3);
      await earn(1000);
      await add(-500);
      await see();
      await expect(add(-2501)).rejects.toMatchObject({ code: 'LOYALTY_NOT_ENOUGH' });
      onDay(40);
      await sweep();
      await see();
    },
    [2500, 1000],
  );

  example(
    '11 "Refer a friend": the reward is credited and taken back',
    async (see) => {
      await earn(1000);
      const friend = await friendCame(2000);
      await see();
      await undo(friend);
      await see();
    },
    [3000, 1000],
  );

  example(
    '12 "Refer a friend": taken back after 15 of 20 were spent, own cashback stays',
    async (see) => {
      const friend = await friendCame(2000);
      await validity(3);
      await earn(1000);
      await spend(1500);
      await undo(friend);
      await see();
      // What is left is the client's own cashback, and all of it lives until its own date.
      onDay(40);
      await sweep();
      await see();
      onDay(100);
      await sweep();
      await see();
    },
    [1000, 1000, 0],
  );

  example(
    '13 "Refer a friend": taken back after the reward expired, later bonuses stay',
    async (see) => {
      const friend = await friendCame(2000);
      onDay(40);
      await sweep();
      await earn(1000);
      await undo(friend);
      await see();
    },
    [1000],
  );

  example(
    '14 birthday gift: a coupon for nothing; taking it back moves no bonuses',
    async (see) => {
      await earn(1000);
      const { id } = await account();
      const gift = await ctx.prisma.loyaltyCoupon.create({
        data: {
          accountId: id,
          code: couponCode(),
          name: 'Prezent',
          kind: 'discount_percent',
          discountPercent: 20,
          cost: 0,
        },
      });
      await see();
      const cancelled = await tx((db) => ledger.cancelCoupon(db, gift, 1, actor));
      expect(cancelled?.status).toBe('cancelled');
      await see();
    },
    [1000, 1000],
  );

  example(
    '15 a hold is not expired; released after the date, it goes',
    async (see) => {
      await earn(5000);
      const v = await visit();
      await tx((db) => ledger.reserve(db, v, 3000));
      onDay(40);
      await sweep();
      await see();
      const held = { ...v, reservedBonusGrosze: 3000 };
      await tx((db) => ledger.settleReservation(db, held, false));
      await sweep();
      await see();
    },
    [3000, 0],
  );
});

describe('ledgers written before the balance was split into credits', () => {
  example(
    '16 a refund that also took other bonuses: the rest keeps its own date',
    async (see) => {
      // 10 (day 30) + 20 (day 60) − 8 spent; the refund of the first visit took all 10;
      // then 5 without a date. Left: 12 until day 60 and 5 for ever.
      await history([
        ['earn', 1000, 30],
        ['earn', 2000, 60],
        ['redeem', -800],
        ['reverse', -1000, null, 0],
        ['adjust', 500],
      ]);
      await see();
      onDay(31);
      await sweep();
      await see();
      onDay(61);
      await sweep();
      await see();
    },
    [1700, 1700, 500],
  );

  example(
    '17 bonuses returned from a cancelled visit stay without a date',
    async (see) => {
      await history([
        ['earn', 400, 30],
        ['redeem', -400],
        ['reverse', 0, null, 0],
        ['reverse', 400, null, 1],
        ['earn', 500, 30],
      ]);
      onDay(31);
      await sweep();
      await see();
    },
    [400],
  );
});

it('150 random operations over a year: never negative, and nothing outlives its last date', async () => {
  let seed = 1024;
  const pick = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * limit);
  };
  const paid: Visit[] = [];
  let day = 0;
  await add(1000);
  for (let step = 0; step < 150; step++) {
    onDay((day += pick(5)));
    await validity(1 + pick(4));
    const left = await balance();
    const action = pick(7);
    if (action < 2) paid.push(await earn(1 + pick(900)));
    else if (action === 2) paid.push(await friendCame(1 + pick(900)));
    else if (action === 3 && paid.length) await undo(paid.splice(pick(paid.length), 1)[0]!);
    else if (action === 4) await sweep();
    else if (action === 5) await add(1 + pick(300));
    else if (left > 0) {
      await sweep();
      const available = await balance();
      if (available > 0) paid.push(await spend(1 + pick(available)));
    }
  }
  expect(await balance()).toBeGreaterThan(0);
  onDay(day + 200);
  await sweep();
  expect(await balance()).toBe(0);
  // Undone payments bring back only bonuses whose date has passed.
  for (const v of paid) await undo(v);
  expect(await balance()).toBe(0);
}, 60_000);

it('the reward key ties the entry to the friend’s visit', async () => {
  const friend = await friendCame(2000);
  const [entry] = await ctx.prisma.loyaltyTransaction.findMany();
  expect(entry?.dedupeKey).toBe(`${referralKey(friend.id)}0`);
});
