import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { ClientLoyaltyResponse } from '../src/client/client-loyalty.responses';
import { createClientSession } from '../src/client/client-session';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** N15: the wallet says what goes off next, and which visit keeps some of the bonuses. */

const TZ = 'Europe/Warsaw';
const ANNA = 'anna@example.com';
const PIOTR = 'piotr@example.com';
let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let locationId: string;
let serviceId: string;
let staffId: string;
let programId: string;
let seq = 0;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Barber'));
  await ctx.prisma.location.update({ where: { id: locationId }, data: { brandColor: '#0B6B66' } });
  serviceId = (
    await ctx.prisma.service.create({
      data: { locationId, name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 10_000 },
    })
  ).id;
  staffId = (await ctx.prisma.staffMember.create({ data: { locationId, displayName: 'Nazar' } }))
    .id;
  programId = (
    await ctx.prisma.loyaltyProgram.create({
      data: { organizationId: orgId, enabled: true, minimumBalanceGrosze: 0 },
    })
  ).id;
});

const client = (email: string) =>
  ctx.prisma.customer.create({
    data: { organizationId: orgId, name: email, email, phone: `+4860010020${seq++ % 10}` },
  });

async function account(
  customerId: string,
  credits: [grosze: number, expiresAt: Date | null][],
  reservedGrosze = 0,
  currency = 'PLN',
) {
  const total = credits.reduce((sum, [grosze]) => sum + grosze, 0);
  const made = await ctx.prisma.loyaltyAccount.create({
    data: {
      programId,
      customerId,
      currency,
      balance: total,
      lifetimeEarned: total,
      reservedGrosze,
    },
  });
  let balanceAfter = 0;
  for (const [points, expiresAt] of credits)
    await ctx.prisma.loyaltyTransaction.create({
      data: {
        accountId: made.id,
        type: 'earn',
        points,
        balanceAfter: (balanceAfter += points),
        dedupeKey: `n15:${seq++}`,
        expiresAt,
      },
    });
  return made;
}

async function visit(customerId: string, startAt: Date, extra: object) {
  const endAt = new Date(+startAt + 1_800_000);
  return ctx.prisma.appointment.create({
    data: {
      locationId,
      staffId,
      serviceId,
      customerId,
      status: 'confirmed',
      startAt,
      endAt,
      blockedUntil: endAt,
      source: 'online',
      bufferMinutes: 0,
      durationMinutes: 30,
      priceGrosze: 10_000,
      ...extra,
    },
  });
}

async function wallet(email: string) {
  const { token } = await ctx.prisma.$transaction((tx) =>
    createClientSession(tx, { email, clientType: 'mobile', userAgent: null }),
  );
  const res = await ctx
    .http()
    .get('/v1/client/loyalty')
    .set({ authorization: `Bearer ${token}` })
    .expect(200);
  expect(registeredResponseSchema('ClientLoyalty').safeParse(res.body).error?.issues ?? []).toEqual(
    [],
  );
  return (res.body as ClientLoyaltyResponse).items;
}

/** Noon at the salon, `days` from today. */
const noon = (days: number) =>
  new Date(zonedToInstant(addDays(localToday(Date.now(), TZ), days), 12 * 60, TZ));
const day = (days: number) => addDays(localToday(Date.now(), TZ), days);

it('says the nearest day something goes off, all of that day together', async () => {
  const anna = await client(ANNA);
  const evening = new Date(+noon(8) + 6 * 3_600_000);
  await account(anna.id, [
    [5000, noon(60)],
    [800, noon(8)],
    [401, evening],
    [1000, null],
  ]);
  const [card] = await wallet(ANNA);
  expect(card).toMatchObject({ brandColor: '#0B6B66', balance: 72.01 });
  expect(card!.accounts![0]).toMatchObject({
    reserved: 0,
    reservedFor: [],
    expiring: { amount: 12.01, date: day(8) },
  });
});

it('leaves out what is past its date, already spent or without an end', async () => {
  const anna = await client(ANNA);
  // 30 zł is past its date: no longer in the balance and not "soon" either.
  const own = await account(anna.id, [
    [3000, noon(-1)],
    [2000, noon(20)],
  ]);
  expect((await wallet(ANNA))[0]!.accounts![0]).toMatchObject({
    balance: 20,
    expiring: { amount: 20, date: day(20) },
  });
  // Everything is spent: nothing can go off.
  await ctx.prisma.loyaltyAccount.update({ where: { id: own.id }, data: { balance: 0 } });
  await ctx.prisma.loyaltyTransaction.create({
    data: {
      accountId: own.id,
      type: 'redeem',
      points: -5000,
      balanceAfter: 0,
      dedupeKey: `n15:${seq++}`,
    },
  });
  expect((await wallet(ANNA))[0]!.accounts![0]!.expiring).toBeNull();

  const piotr = await client(PIOTR);
  await account(piotr.id, [[1000, null]]);
  expect((await wallet(PIOTR))[0]!.accounts![0]!.expiring).toBeNull();
});

it('says which visit keeps the bonuses, never a settled, cancelled or somebody else’s one', async () => {
  const anna = await client(ANNA);
  const piotr = await client(PIOTR);
  await account(
    anna.id,
    [
      [1200, noon(8)],
      [5000, null],
    ],
    5500,
  );
  await account(piotr.id, [[4000, null]], 4000);
  const later = await visit(anna.id, noon(9), { reservedBonusGrosze: 2500 });
  const sooner = await visit(anna.id, noon(3), { reservedBonusGrosze: 3000 });
  await visit(anna.id, noon(4), { reservedBonusGrosze: 0 });
  await visit(anna.id, noon(5), { status: 'cancelled', reservedBonusGrosze: 0 });
  await visit(piotr.id, noon(6), { reservedBonusGrosze: 4000 });

  const [card] = await wallet(ANNA);
  expect(card!.accounts![0]).toMatchObject({
    // 62 zł − 55 zł kept for the visits.
    balance: 7,
    reserved: 55,
    reservedFor: [
      { appointmentId: sooner.id, amount: 30, date: day(3), serviceName: 'Strzyżenie' },
      { appointmentId: later.id, amount: 25, date: day(9), serviceName: 'Strzyżenie' },
    ],
    // Only what may still be spent can go off: as in the warning email.
    expiring: { amount: 7, date: day(8) },
  });
  expect((await wallet(PIOTR))[0]!.accounts![0]!.reservedFor).toHaveLength(1);
});

it('keeps the currencies apart', async () => {
  const anna = await client(ANNA);
  await ctx.prisma.location.create({
    data: {
      organizationId: orgId,
      name: 'Berlin',
      slug: 'berlin-n15',
      addressLine: 'Testowa 1',
      city: 'Berlin',
      postalCode: '10115',
      country: 'DE',
      currency: 'EUR',
      timezone: TZ,
    },
  });
  await account(anna.id, [[1000, noon(5)]], 400);
  await account(anna.id, [[700, noon(9)]], 0, 'EUR');
  await visit(anna.id, noon(2), { reservedBonusGrosze: 400 });
  expect((await wallet(ANNA))[0]!.accounts).toMatchObject([
    { currency: 'PLN', reserved: 4, expiring: { amount: 6, date: day(5) } },
    { currency: 'EUR', reserved: 0, reservedFor: [], expiring: { amount: 7, date: day(9) } },
  ]);
});

it('opens only my own visit from the history', async () => {
  const anna = await client(ANNA);
  const friend = await client(PIOTR);
  const own = await account(anna.id, [[1000, null]]);
  const mine = await visit(anna.id, noon(-3), { status: 'completed' });
  const his = await visit(friend.id, noon(-2), { status: 'completed' });
  for (const appointmentId of [mine.id, his.id])
    await ctx.prisma.loyaltyTransaction.create({
      data: {
        accountId: own.id,
        appointmentId,
        type: 'earn',
        points: 100,
        balanceAfter: 1000,
        dedupeKey: `n15:${seq++}`,
      },
    });
  const { history } = (await wallet(ANNA))[0]!;
  expect(history.map((h) => h.appointmentId)).toEqual([null, mine.id, null]);
  expect(JSON.stringify(history)).not.toContain(his.id);
});

it('shows nothing to a person without a card here', async () => {
  const anna = await client(ANNA);
  await account(anna.id, [[1000, null]]);
  expect(await wallet('stranger@example.com')).toEqual([]);
});
