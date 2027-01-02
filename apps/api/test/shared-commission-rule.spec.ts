import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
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

/** The owner gives several specialists the same percent at once: everybody or nobody. */

const TZ = 'Europe/Warsaw';
const PLAN = {
  ratePlan: {
    wholeMonth: true,
    steps: [
      { fromGrosze: 0, percent: 45 },
      { fromGrosze: 13_000, percent: 47.5 },
      { fromGrosze: 16_000, percent: 50 },
    ],
  },
};
const UNSET = { commissionPercent: null };

let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let locationId: string;
let reports: string;
let ids: string[];

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Salon'));
  reports = `/v1/organizations/${orgId}/locations/${locationId}/reports`;
  const team = await ctx.prisma.staffMember.createManyAndReturn({
    data: ['Ilian', 'Ilya', 'Nazar'].map((displayName, sortOrder) => ({
      locationId,
      displayName,
      sortOrder,
    })),
  });
  ids = team.map((s) => s.id);
});

const share = (rule: object, staff: object[], user = owner) =>
  ctx
    .http()
    .patch(reports + '/commissions')
    .set(user.auth)
    .send({ rule, staff });
const everyone = (before: object, list = ids) => list.map((staffId) => ({ staffId, before }));
const byHand = (staffId: string, rule: object) =>
  ctx.http().patch(`${reports}/commissions/${staffId}`).set(owner.auth).send(rule).expect(200);
const audits = () =>
  ctx.prisma.auditLog.findMany({
    where: { action: 'staff.commission_set' },
    orderBy: { entityId: 'asc' },
    select: { entityId: true, actorUserId: true, organizationId: true, metadata: true },
  });
/** Everything stored about the rates, to prove that a refused request wrote nothing. */
const stored = async () => ({
  products: await ctx.prisma
    .$queryRaw`SELECT * FROM payroll.staff_product_rate ORDER BY staff_id, from_month`,
  steps: await ctx.prisma.$queryRaw`
    SELECT * FROM payroll.staff_rate_step ORDER BY staff_id, from_month, from_grosze`,
  staff: await ctx.prisma.staffMember.findMany({
    orderBy: { id: 'asc' },
    select: {
      id: true,
      commissionPermille: true,
      productCommissionPermille: true,
      updatedAt: true,
    },
  }),
  audits: await audits(),
});

async function paidVisits(staffId: string, date: string, prices: number[]) {
  const service = await ctx.prisma.service.create({
    data: { locationId, name: 'Cut', priceGrosze: 8000, durationMinutes: 30 },
  });
  for (const [i, priceGrosze] of prices.entries()) {
    const startAt = new Date(zonedToInstant(date, 600 + i * 30, TZ));
    const endAt = new Date(startAt.getTime() + 30 * 60_000);
    await ctx.prisma.appointment.create({
      data: {
        locationId,
        staffId,
        serviceId: service.id,
        startAt,
        endAt,
        blockedUntil: endAt,
        priceGrosze,
        status: 'completed',
        source: 'manual',
        durationMinutes: 30,
        bufferMinutes: 0,
        paidAt: startAt,
      },
    });
  }
}

const payouts = async (from: string, to: string) => {
  const { body } = await ctx.http().get(reports).set(owner.auth).query({ from, to }).expect(200);
  return new Map<string, object>(
    body.payouts.map(({ staffId, name, ...rest }: { staffId: string; name: string }) => [
      staffId,
      { ...rest, named: !!name },
    ]),
  );
};

it.each([
  ['steps by revenue', PLAN],
  ['one fixed percent', { commissionPercent: 42.5 }],
  ['a percent of products', { productCommissionPercent: 12.5 }],
])('gives %s with the same start, history, audit and pay as by hand', async (_, rule) => {
  const [hand, first, second] = ids as [string, string, string];
  const products = 'productCommissionPercent' in rule;
  const today = localToday(Date.now(), TZ);
  const month = today.slice(0, 7) + '-01';
  const previous = addDays(month, -1);
  // An earlier rate and paid visits of the previous month: those payouts are closed.
  for (const id of ids) {
    await byHand(id, { commissionPercent: 40, productCommissionPercent: 5 });
    await paidVisits(id, previous, [9000]);
    await paidVisits(id, month, [9000, 8000]);
  }
  await ctx.prisma.auditLog.deleteMany({ where: { action: 'staff.commission_set' } });
  const past = await payouts(previous, previous);
  expect(past.get(first)).toMatchObject({ commissionPercent: 40, payoutGrosze: 3600 });

  await byHand(hand, rule);
  const before = products ? { productCommissionPercent: 5 } : { commissionPercent: 40 };
  const saved = await share(rule, everyone(before, [second, first])).expect(200);

  const [a, ...others] = saved.body.staff;
  for (const other of others)
    expect({ ...other, staffId: '', displayName: '' }).toEqual({
      ...a,
      staffId: '',
      displayName: '',
    });
  expect(a).toMatchObject({
    ...rule,
    ...(products ? { commissionPercent: 40 } : { productCommissionPercent: 5 }),
  });
  const read = await ctx
    .http()
    .get(reports + '/rate-steps')
    .set(owner.auth)
    .expect(200);
  expect(saved.body).toEqual(read.body);

  const history = async (id: string) =>
    ctx.prisma.$queryRaw`SELECT from_month, from_grosze, permille, whole_month
      FROM payroll.staff_rate_step WHERE staff_id = ${id}::uuid ORDER BY from_month, from_grosze`;
  const expected = await history(hand);
  const now = await payouts(month, month);
  for (const id of [first, second]) {
    expect(await history(id)).toEqual(expected);
    expect(now.get(id)).toEqual(now.get(hand));
  }
  if ('ratePlan' in rule) expect(now.get(first)).toMatchObject({ payoutGrosze: 8500 });
  // Neither service nor product rate changes may alter the previous payout.
  expect(await payouts(previous, previous)).toEqual(past);

  const log = await audits();
  expect(log.map((entry) => entry.entityId)).toEqual([...ids].sort());
  for (const entry of log)
    expect(entry).toEqual({
      ...log[0],
      entityId: entry.entityId,
      actorUserId: owner.userId,
      organizationId: orgId,
    });
});

it('a repeated request changes nothing and adds no audit entry', async () => {
  for (const [rule, before] of [
    [PLAN, UNSET],
    [{ productCommissionPercent: 10 }, { productCommissionPercent: 0 }],
  ] as const) {
    await share(rule, everyone(before)).expect(200);
    const once = await stored();
    const again = await share(rule, everyone(before)).expect(200);
    expect(again.body.staff).toHaveLength(3);
    expect(await stored()).toEqual(once);
  }
  expect(await audits()).toHaveLength(6);
});

it('leaves alone whoever already has the rule and changes the others', async () => {
  const [ilian, ilya, nazar] = ids as [string, string, string];
  await byHand(ilian, PLAN);
  await byHand(ilya, { commissionPercent: 45 });
  const saved = await share(PLAN, [
    { staffId: ilian, before: PLAN },
    { staffId: ilya, before: { commissionPercent: 45 } },
    { staffId: nazar, before: UNSET },
  ]).expect(200);
  for (const row of saved.body.staff) expect(row).toMatchObject(PLAN);
  const log = await audits();
  expect(log.filter((entry) => entry.entityId === ilian)).toHaveLength(1);
  expect(log.filter((entry) => entry.entityId === ilya)).toHaveLength(2);
  expect(log.filter((entry) => entry.entityId === nazar)).toHaveLength(1);
});

it('refuses everybody when one rate changed after it was shown', async () => {
  const [ilian, , nazar] = ids as [string, string, string];
  const shown = await stored();
  for (const [rule, before, newer] of [
    [PLAN, UNSET, { commissionPercent: 30 }],
    [
      { commissionPercent: 50 },
      { commissionPercent: 30 },
      { ratePlan: { ...PLAN.ratePlan, wholeMonth: false } },
    ],
    [
      { productCommissionPercent: 10 },
      { productCommissionPercent: 0 },
      { productCommissionPercent: 3 },
    ],
  ] as const) {
    await byHand(nazar, newer);
    const changed = await stored();
    const refused = await share(rule, [
      { staffId: ilian, before: 'commissionPercent' in before ? UNSET : before },
      { staffId: nazar, before },
    ]).expect(409);
    expectError(refused.body, 'COMMISSION_CHANGED');
    expect(await stored()).toEqual(changed);
  }
  expect((await stored()).staff.find((s) => s.id === ilian)).toEqual(
    shown.staff.find((s) => s.id === ilian),
  );
  // The same steps counted another way are another rule.
  await share(PLAN, [{ staffId: nazar, before: PLAN }]).expect(409);
  await share(PLAN, [
    { staffId: nazar, before: { ratePlan: { ...PLAN.ratePlan, wholeMonth: false } } },
  ]).expect(200);
});

it('a change of the other percent is not a conflict and is kept', async () => {
  await byHand(ids[1]!, { productCommissionPercent: 7 });
  const saved = await share(PLAN, everyone(UNSET)).expect(200);
  expect(saved.body.staff[1]).toMatchObject({ ...PLAN, productCommissionPercent: 7 });
});

it('takes only active specialists of this salon, each once', async () => {
  const [ilian, ilya] = ids as [string, string];
  const branch = await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } });
  const sibling = await ctx.prisma.location.create({
    data: {
      organizationId: orgId,
      name: 'Second',
      slug: 'second',
      country: branch.country,
      timezone: branch.timezone,
      currency: branch.currency,
      addressLine: branch.addressLine,
      city: branch.city,
      postalCode: branch.postalCode,
    },
  });
  const other = await signUp(ctx, 'other@example.com');
  const foreign = await createOrgWithLocation(ctx, other, 'Other');
  const start = await stored();
  for (const place of [foreign.locationId, sibling.id]) {
    const stranger = await ctx.prisma.staffMember.create({
      data: { locationId: place, displayName: 'Jan' },
    });
    const refused = await share(PLAN, everyone(UNSET, [ilian, stranger.id])).expect(404);
    expectError(refused.body, 'NOT_FOUND');
    await ctx.prisma.staffMember.delete({ where: { id: stranger.id } });
  }
  const missing = '00000000-0000-4000-8000-000000000000';
  await share(PLAN, everyone(UNSET, [ilian, missing])).expect(404);
  // Twice the same person, in either letter case.
  await share(PLAN, everyone(UNSET, [ilian, ilian])).expect(400);
  await share(PLAN, everyone(UNSET, [ilian, ilian.toUpperCase()])).expect(400);
  await share(PLAN, []).expect(400);
  const crowd = Array.from(
    { length: 201 },
    (_, i) => '00000000-0000-4000-8000-' + String(i).padStart(12, '0'),
  );
  await share(PLAN, everyone(UNSET, crowd)).expect(400);
  await share(PLAN, everyone(UNSET, crowd.slice(1))).expect(404);
  // An owner of another salon sees nothing here.
  await share(PLAN, everyone(UNSET), other).expect(404);
  expect(await stored()).toEqual(start);

  await ctx.prisma.staffMember.update({ where: { id: ilya }, data: { active: false } });
  const archived = await stored();
  const refused = await share(PLAN, everyone(UNSET)).expect(409);
  expectError(refused.body, 'STAFF_INACTIVE');
  expect(await stored()).toEqual(archived);
});

it('takes one valid rule and the same kind of rate shown before', async () => {
  const start = await stored();
  const products = { productCommissionPercent: 10 };
  for (const [rule, before] of [
    [{}, UNSET],
    [UNSET, UNSET],
    [{ commissionPercent: 100.1 }, UNSET],
    [{ commissionPercent: 45.55 }, UNSET],
    [{ commissionPercent: 45, ...products }, UNSET],
    [{ ratePlan: { ...PLAN.ratePlan, steps: PLAN.ratePlan.steps.slice(0, 1) } }, UNSET],
    [PLAN, products],
    [PLAN, { ...UNSET, ...products }],
    [PLAN, undefined],
    [products, UNSET],
  ])
    await share(
      rule!,
      ids.map((staffId) => ({ staffId, before })),
    ).expect(400);
  expect(await stored()).toEqual(start);
});

it('only the owner may do it, whatever a manager or specialist is allowed', async () => {
  const start = await stored();
  for (const role of ['manager', 'staff'] as const) {
    const user = await signUp(ctx, role + '@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: user.userId,
        organizationId: orgId,
        role,
        locations: { create: [{ locationId }] },
        permissionOverrides: { viewReports: true, manageTeam: true, viewOwnEarnings: true },
      },
    });
    await share(PLAN, everyone(UNSET), user).expect(403);
    const products = { productCommissionPercent: 90 };
    await share(products, everyone({ productCommissionPercent: 0 }), user).expect(403);
  }
  await ctx
    .http()
    .patch(reports + '/commissions')
    .send({ rule: PLAN, staff: everyone(UNSET) })
    .expect(401);
  expect(await stored()).toEqual(start);
});

it('serializes individual and shared product edits without changing earlier local sales', async () => {
  const first = localToday(Date.now(), TZ).slice(0, 7) + '-01';
  const previous = addDays(first, -1);
  const midnight = zonedToInstant(first, 0, TZ);
  const id = ids[0]!;
  await ctx.prisma.staffMember.updateMany({
    where: { locationId },
    data: { productCommissionPermille: 100 },
  });
  for (const createdAt of [new Date(midnight - 1), new Date(midnight)]) {
    const sale = await ctx.prisma.counterSale.create({
      data: { locationId, createdAt, createdByUserId: owner.userId, paymentMethod: 'card' },
    });
    await ctx.prisma.productSale.createMany({
      data: ids.map((saleStaffId) => ({
        locationId,
        counterSaleId: sale.id,
        saleStaffId,
        createdAt,
        name: 'Oil',
        quantity: 1,
        unitPriceGrosze: 10005,
      })),
    });
  }
  const before = { productCommissionPercent: 10 };
  const shared = { productCommissionPercent: 20 };
  const single = { productCommissionPercent: 30 };
  const [batch] = await Promise.all([share(shared, everyone(before)), byHand(id, single)]);
  expect([200, 409]).toContain(batch.status);
  const otherRate = batch.status === 200 ? shared : before;
  const old = await payouts(previous, previous);
  const current = await payouts(first, first);
  const both = await payouts(previous, first);
  for (const staffId of ids) {
    const rate = staffId === id ? single : otherRate;
    const amount = rate === single ? 3002 : rate === shared ? 2001 : 1001;
    expect(old.get(staffId)).toMatchObject({ ...before, payoutGrosze: 1001 });
    expect(current.get(staffId)).toMatchObject({ ...rate, payoutGrosze: amount });
    expect(both.get(staffId)).toMatchObject({ payoutGrosze: amount + 1001 });
  }
  await byHand(id, single);
  const saved = await ctx.prisma
    .$queryRaw`SELECT from_month, permille FROM payroll.staff_product_rate
    WHERE staff_id = ${id}::uuid ORDER BY from_month`;
  expect(saved).toEqual([
    { from_month: '0001-01', permille: 100 },
    { from_month: first.slice(0, 7), permille: 300 },
  ]);
});

it('parallel saves neither deadlock nor mix: one rule wins, the same rule is saved once', async () => {
  const reversed = [...ids].reverse();
  for (let round = 0; round < 5; round++) {
    const before = { productCommissionPercent: round };
    const rule = { productCommissionPercent: round + 1 };
    const rival = { productCommissionPercent: round + 51 };
    const count = (await audits()).length;
    const same = await Promise.all([
      share(rule, everyone(before)),
      share(rule, everyone(before, reversed)),
    ]);
    expect(same.map((r) => r.status)).toEqual([200, 200]);
    expect(await audits()).toHaveLength(count + 3);

    const race = await Promise.all([
      share(rival, everyone(rule)),
      share({ productCommissionPercent: round + 21 }, everyone(rule, reversed)),
    ]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await audits()).toHaveLength(count + 6);
    const rates = await ctx.prisma.staffMember.findMany({
      where: { locationId },
      select: { productCommissionPermille: true },
    });
    expect(new Set(rates.map((r) => r.productCommissionPermille)).size).toBe(1);
    const current = { productCommissionPercent: rates[0]!.productCommissionPermille / 10 };
    await share({ productCommissionPercent: round + 1 }, everyone(current)).expect(200);
  }
});

it('one failing write undoes the whole team', async () => {
  const start = await stored();
  const last = [...ids].sort().at(-1)!;
  // The last person in the lock order fails after the others were written.
  await ctx.prisma.$executeRawUnsafe(`
    CREATE FUNCTION refuse_rate() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.staff_id = '${last}' THEN RAISE EXCEPTION 'refused'; END IF;
      RETURN NEW;
    END $$`);
  await ctx.prisma.$executeRawUnsafe(
    `CREATE TRIGGER refuse_rate BEFORE INSERT ON payroll.staff_rate_step
     FOR EACH ROW EXECUTE FUNCTION refuse_rate()`,
  );
  try {
    await share(PLAN, everyone(UNSET)).expect(500);
  } finally {
    await ctx.prisma.$executeRawUnsafe('DROP TRIGGER refuse_rate ON payroll.staff_rate_step');
    await ctx.prisma.$executeRawUnsafe('DROP FUNCTION refuse_rate()');
  }
  expect(await stored()).toEqual(start);
  await share(PLAN, everyone(UNSET)).expect(200);
});
