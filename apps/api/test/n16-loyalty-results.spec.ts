import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import { registeredResponseSchema } from '../src/common/openapi';
import type { LoyaltyResults } from '../src/loyalty/loyalty-results';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** N16: "Wyniki" of the bonus program, from the ledger, a currency at a time. */

const TZ = 'Europe/Warsaw';
let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let programId: string;
let pl: Branch;
let seq = 0;
interface Branch {
  locationId: string;
  staffId: string;
  serviceId: string;
}

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  const made = await createOrgWithLocation(ctx, owner, 'Barber');
  orgId = made.orgId;
  pl = await filled(made.locationId);
  programId = (
    await ctx.prisma.loyaltyProgram.create({ data: { organizationId: orgId, enabled: true } })
  ).id;
});

async function filled(locationId: string): Promise<Branch> {
  const service = await ctx.prisma.service.create({
    data: { locationId, name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 10_000 },
  });
  const staff = await ctx.prisma.staffMember.create({
    data: { locationId, displayName: 'Nazar' },
  });
  return { locationId, serviceId: service.id, staffId: staff.id };
}
const berlin = async () =>
  filled(
    (
      await ctx.prisma.location.create({
        data: {
          organizationId: orgId,
          name: 'Berlin',
          slug: `berlin-${seq++}`,
          addressLine: 'Testowa 1',
          city: 'Berlin',
          postalCode: '10115',
          country: 'DE',
          currency: 'EUR',
          timezone: 'Europe/Berlin',
        },
      })
    ).id,
  );
const client = async () =>
  (
    await ctx.prisma.customer.create({
      data: { organizationId: orgId, name: `Klient ${seq}`, phone: `+48600100${200 + seq++}` },
    })
  ).id;
const daysAgo = (days: number) =>
  new Date(zonedToInstant(addDays(localToday(Date.now(), TZ), -days), 600 + (seq++ % 300), TZ));
const visit = (branch: Branch, customerId: string, days: number, extra: object = {}) => {
  const startAt = daysAgo(days);
  const endAt = new Date(+startAt + 1_800_000);
  return ctx.prisma.appointment.create({
    data: {
      ...branch,
      customerId,
      status: 'completed',
      paidAt: endAt,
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
};
async function account(customerId: string, currency: string, balance: number) {
  const { id } = await ctx.prisma.loyaltyAccount.create({
    data: { programId, customerId, currency, balance },
  });
  return (
    type: 'earn' | 'redeem' | 'adjust' | 'expire' | 'reverse',
    points: number,
    days: number,
    extra: object = {},
  ) =>
    ctx.prisma.loyaltyTransaction.create({
      data: {
        accountId: id,
        type,
        points,
        balanceAfter: 0,
        dedupeKey: `n16:${seq++}`,
        createdAt: daysAgo(days),
        ...extra,
      },
    });
}
const results = async (who: SignedInUser = owner, months = 3, status = 200) => {
  const res = await request(ctx.app.getHttpServer())
    .get(`/v1/organizations/${orgId}/loyalty/results?months=${months}`)
    .set('Authorization', `Bearer ${who.accessToken}`)
    .expect(status);
  if (status === 200) registeredResponseSchema('LoyaltyResults')!.parse(res.body);
  return res.body as LoyaltyResults;
};
async function member(email: string, role: 'manager' | 'staff', locationIds: string[], extra = {}) {
  const user = await signUp(ctx, email);
  const { id } = await ctx.prisma.user.findUniqueOrThrow({ where: { email } });
  await ctx.prisma.membership.create({
    data: {
      organizationId: orgId,
      userId: id,
      role,
      locations: { create: locationIds.map((locationId) => ({ locationId })) },
      ...extra,
    },
  });
  return user;
}

it('counts what was given, spent, went off and is held, and the share of the revenue', async () => {
  const anna = await client();
  const write = await account(anna, 'PLN', 4_050);
  const a = await visit(pl, anna, 20, { discountGrosze: 2_000 });
  await write('earn', 800, 20, { appointmentId: a.id });
  await write('adjust', 5_000, 15);
  await write('adjust', -500, 14);
  await write('redeem', -1_000, 10, { appointmentId: a.id });
  await write('expire', -250, 5);
  // Taken back in full, and a payment given back: neither was given or spent after all.
  const undone = await write('earn', 700, 9);
  await write('reverse', -700, 8, { reversesId: undone.id });
  const refunded = await write('redeem', -300, 7);
  await write('reverse', 300, 6, { reversesId: refunded.id });
  // Before the period.
  await write('earn', 9_999, 120);
  await visit(pl, anna, 120);
  // Not paid, and not come: no revenue.
  await visit(pl, anna, 3, { paidAt: null });
  await visit(pl, anna, 2, { status: 'no_show', paidAt: null });
  await ctx.prisma.productSale.create({
    data: {
      locationId: pl.locationId,
      appointmentId: a.id,
      name: 'Pasta',
      quantity: 2,
      unitPriceGrosze: 6_000,
    },
  });

  const body = await results();
  expect(body.wholeSalon).toBe(true);
  expect(body.currencies).toEqual([
    {
      currency: 'PLN',
      issuedGrosze: 5_300,
      spentGrosze: 1_000,
      expiredGrosze: 250,
      heldGrosze: 4_050,
      revenueGrosze: 20_000,
      costPercent: 5,
    },
  ]);
  // A year also has the older ones.
  const year = await results(owner, 12);
  expect(year.currencies[0]).toMatchObject({ issuedGrosze: 15_299, revenueGrosze: 30_000 });
  expect((await results(owner, 1)).currencies[0]).toMatchObject({ issuedGrosze: 5_300 });
});

it('never adds currencies up, and a salon without bonuses gets zeros', async () => {
  expect((await results()).currencies).toEqual([
    {
      currency: 'PLN',
      issuedGrosze: 0,
      spentGrosze: 0,
      expiredGrosze: 0,
      heldGrosze: 0,
      revenueGrosze: 0,
      costPercent: null,
    },
  ]);
  const de = await berlin();
  const anna = await client();
  await (
    await account(anna, 'EUR', 300)
  )('earn', 300, 2);
  await (
    await account(anna, 'PLN', 700)
  )('earn', 700, 2);
  await visit(de, anna, 2, { priceGrosze: 4_000 });
  const { currencies } = await results();
  expect(
    currencies.map((c) => [c.currency, c.issuedGrosze, c.heldGrosze, c.revenueGrosze]),
  ).toEqual([
    ['PLN', 700, 700, 0],
    ['EUR', 300, 300, 4_000],
  ]);
});

it('says who came again in 60 days, with and without bonuses', async () => {
  const withBonus = async (again: number | null) => {
    const id = await client();
    const first = await visit(pl, id, 100);
    await (
      await account(id, 'PLN', 500)
    )('earn', 500, 100, { appointmentId: first.id });
    if (again !== null) await visit(pl, id, again);
  };
  await withBonus(40); // the 60th day
  await withBonus(39); // the 61st
  await withBonus(70);
  await withBonus(null);
  const plain = async (again: number | null, extra: object = {}) => {
    const id = await client();
    await visit(pl, id, 100);
    if (again !== null) await visit(pl, id, again, extra);
  };
  await plain(80);
  await plain(80, { status: 'cancelled', paidAt: null });
  await plain(100); // twice on one day is one visit
  // Too recent: nobody knows yet whether this client comes again.
  await visit(pl, await client(), 30);
  const { returns } = await results();
  expect(returns).toMatchObject({
    days: 60,
    withBonuses: { clients: 4, returned: 2, percent: 50 },
    withoutBonuses: { clients: 3, returned: 1, percent: 33 },
  });
  expect(returns.to).toBe(addDays(localToday(Date.now(), TZ), -60));
});

it('is for the owner and managers; a manager of one branch sees that branch', async () => {
  const de = await berlin();
  const anna = await client();
  const euro = await account(anna, 'EUR', 300);
  await euro('earn', 300, 2, { appointmentId: (await visit(de, anna, 2)).id });
  const zloty = await account(anna, 'PLN', 700);
  await zloty('earn', 700, 2, { appointmentId: (await visit(pl, anna, 3)).id });
  await zloty('adjust', 100, 2);

  const everywhere = await member('m1@example.com', 'manager', [pl.locationId, de.locationId]);
  expect(await results(everywhere)).toEqual(await results());
  const warsaw = await member('m2@example.com', 'manager', [pl.locationId]);
  const limited = await results(warsaw);
  expect(limited.wholeSalon).toBe(false);
  expect(limited.currencies).toEqual([
    {
      currency: 'PLN',
      issuedGrosze: 700,
      spentGrosze: 0,
      expiredGrosze: null,
      heldGrosze: null,
      revenueGrosze: 10_000,
      costPercent: 0,
    },
  ]);

  await results(await member('s@example.com', 'staff', [pl.locationId]), 3, 403);
  await results(
    await member('r@example.com', 'staff', [pl.locationId], { staffAccess: 'reception' }),
    3,
    403,
  );
  const pro = await member('p@example.com', 'staff', [pl.locationId], {
    staffAccess: 'specialist_pro',
    permissionOverrides: { manageSettings: true, viewReports: true },
  });
  await results(pro, 3, 403);
  const other = await signUp(ctx, 'other@example.com');
  await createOrgWithLocation(ctx, other, 'Inny');
  await results(other, 3, 404);
  await results(owner, 2, 400);
});
