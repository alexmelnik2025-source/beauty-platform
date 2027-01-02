/**
 * N34 (owner 02.01.2027): the salon's plan. The owner sets what a full day should bring, from a
 * date on; a shorter shift counts by its hours, a day off is 0. Three numbers: target, booked,
 * earned. A specialist sees it only when the owner allowed it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dayTarget, planOn, shiftMinutes } from '../src/reports/salon-plan';
import { addDays, isoWeekday, localToday } from '../src/scheduling/time';
import { at, setUpSalon, TZ, type Salon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

describe('the length of a day', () => {
  const day = '2027-01-04';
  const hours = (...list: [number, number][]) =>
    list.map(([start, end]) => ({ startMinute: start * 60, endMinute: end * 60 }));
  const range = (from: number, to: number) => ({
    start: +new Date(at(day, from)),
    end: +new Date(at(day, to)),
  });
  const minutes = (
    work: [number, number][],
    off: [number, number][] = [],
    blocks: [number, number][] = [],
  ) =>
    shiftMinutes(
      hours(...work),
      off.map(([a, b]) => range(a, b)),
      blocks.map(([a, b]) => range(a, b)),
      day,
      TZ,
    );

  it('keeps breaks and lunch blocks in the day and takes time off out of it', () => {
    expect(minutes([[10, 18]])).toBe(480);
    expect(
      minutes([
        [10, 13],
        [14, 18],
      ]),
    ).toBe(480);
    expect(minutes([[10, 18]], [], [[13, 14]])).toBe(480);
    expect(minutes([[14, 18]])).toBe(240);
    // Two shifts are not one long day.
    expect(
      minutes([
        [8, 11],
        [16, 20],
      ]),
    ).toBe(420);
    expect(minutes([[10, 18]], [[14, 18]])).toBe(240);
    expect(minutes([[10, 18]], [[12, 13]])).toBe(420);
    expect(minutes([[10, 18]], [[0, 24]])).toBe(0);
    expect(minutes([[10, 18]], [], [[9, 20]])).toBe(0);
    expect(minutes([])).toBe(0);
  });

  it('gives a shorter day its share, rounded to a hundredth, and never more than a full day', () => {
    expect(dayTarget(100_000, 480, 480)).toBe(100_000);
    expect(dayTarget(100_000, 240, 480)).toBe(50_000);
    expect(dayTarget(100_000, 600, 480)).toBe(100_000);
    expect(dayTarget(100_000, 0, 480)).toBe(0);
    expect(dayTarget(100_001, 160, 480)).toBe(33_334);
  });

  it('takes the last saved amount that had begun by the day', () => {
    const row = (version: number, from: string, staffId: string | null, amount: number | null) => ({
      version,
      staffId,
      fromDate: new Date(from + 'T00:00:00Z'),
      amountGrosze: amount,
      fullDayMinutes: staffId ? null : 480,
    });
    const rates = [
      row(1, '2027-01-01', null, 100),
      row(2, '2027-02-01', null, 200),
      row(2, '2027-01-10', 'a', 50),
      row(3, '2027-01-20', null, 300),
      row(4, '2027-01-25', 'a', null),
    ];
    const on = (date: string) => planOn(rates, date);
    expect(on('2026-12-31').amountGrosze).toBeNull();
    expect(on('2027-01-05').of('a')).toBe(100);
    expect(on('2027-01-15').of('a')).toBe(50);
    expect(on('2027-01-20').amountGrosze).toBe(300);
    expect(on('2027-01-26').of('a')).toBe(300);
    expect(on('2027-02-02').amountGrosze).toBe(300);
  });
});

describe('the salon', () => {
  let ctx: TestContext;
  let salon: Salon;
  const today = () => localToday(Date.now(), TZ);
  const tomorrow = () => addDays(today(), 1);

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.app.close();
  });
  beforeEach(async () => {
    await resetState(ctx);
    salon = await setUpSalon(ctx);
    const member = await ctx.prisma.membership.findFirstOrThrow({
      where: { userId: salon.kasia.userId },
    });
    await ctx.prisma.membershipLocation.create({
      data: { membershipId: member.id, locationId: salon.locationId },
    });
  });

  const plan = (over: object = {}) => ({
    version: 0,
    from: today(),
    fullDayMinutes: 480,
    amountGrosze: 100_000,
    staff: [] as { id: string; amountGrosze: number | null }[],
    staffSeesOwn: false,
    staffSeesAll: false,
    ...over,
  });
  const put = (body: object, user: SignedInUser = salon.owner) =>
    ctx
      .http()
      .put(salon.base + '/reports/plan-settings')
      .set(user.auth)
      .send(body);
  const settings = (user: SignedInUser = salon.owner) =>
    ctx
      .http()
      .get(salon.base + '/reports/plan-settings')
      .set(user.auth);
  const day = (date = tomorrow(), user: SignedInUser = salon.owner) =>
    ctx
      .http()
      .get(salon.base + '/reports/plan?date=' + date)
      .set(user.auth);

  let hour = 8;
  async function visit(staffId: string, data: Record<string, unknown> = {}, date = tomorrow()) {
    hour = hour < 18 ? hour + 1 : 8;
    const startAt = new Date(at(date, hour));
    const endAt = new Date(+startAt + 1_800_000);
    return ctx.prisma.appointment.create({
      data: {
        locationId: salon.locationId,
        staffId,
        serviceId: salon.serviceId,
        status: 'confirmed',
        source: 'manual',
        startAt,
        endAt,
        blockedUntil: endAt,
        priceGrosze: 20_000,
        durationMinutes: 30,
        bufferMinutes: 0,
        ...data,
      },
    });
  }
  const setHours = (staffId: string, startMinute: number, endMinute: number) =>
    ctx.prisma.workingHours.updateMany({ where: { staffId }, data: { startMinute, endMinute } });

  it('counts the target, what is booked and what is earned', async () => {
    await setHours(salon.staffId, 600, 1080);
    await setHours(salon.otherStaffId, 840, 1080);
    await put(plan()).expect(200);
    await visit(salon.staffId, { status: 'completed', paidAt: new Date(), discountGrosze: 2_000 });
    await visit(salon.staffId, { status: 'completed' });
    await visit(salon.otherStaffId);
    for (const status of ['cancelled', 'no_show', 'expired'])
      await visit(salon.staffId, { status });
    await visit(salon.staffId, {
      status: 'held',
      holdExpiresAt: new Date(Date.now() + 600_000),
      holdTokenHash: 'n34',
    });
    // The neighbouring days stay out.
    await visit(salon.staffId, {}, addDays(tomorrow(), 1));
    const { body } = await day().expect(200);
    expect(body).toMatchObject({
      scope: 'location',
      visible: true,
      currency: 'PLN',
      targetGrosze: 150_000,
      bookedGrosze: 58_000,
      earnedGrosze: 18_000,
      visits: 3,
      staff: [
        {
          displayName: 'Kasia',
          start: 600,
          end: 1080,
          targetGrosze: 100_000,
          bookedGrosze: 38_000,
          earnedGrosze: 18_000,
        },
        { displayName: 'Ola', targetGrosze: 50_000, bookedGrosze: 20_000, earnedGrosze: 0 },
      ],
    });
    // "Zarobione" is the revenue of the report for the same day.
    const report = await ctx
      .http()
      .get(`${salon.base}/reports?from=${tomorrow()}&to=${tomorrow()}`)
      .set(salon.owner.auth)
      .expect(200);
    expect(report.body.totals.revenueGrosze).toBe(body.earnedGrosze);
  });

  it('a day off, a vacation and special hours change the target', async () => {
    await setHours(salon.staffId, 600, 1080);
    await put(plan()).expect(200);
    await ctx.prisma.workingHours.deleteMany({
      where: { staffId: salon.otherStaffId, weekday: isoWeekday(tomorrow()) },
    });
    const names = async () =>
      (await day().expect(200)).body.staff.map((s: { displayName: string }) => s.displayName);
    expect(await names()).toEqual(['Kasia']);
    await ctx.prisma.workingHoursOverride.create({
      data: {
        staffId: salon.staffId,
        date: new Date(tomorrow() + 'T00:00:00Z'),
        startMinute: 600,
        endMinute: 720,
      },
    });
    expect((await day()).body.targetGrosze).toBe(25_000);
    await ctx.prisma.timeOff.create({
      data: {
        staffId: salon.staffId,
        startsAt: new Date(at(tomorrow(), 0)),
        endsAt: new Date(at(addDays(tomorrow(), 1), 0)),
      },
    });
    expect((await day()).body).toMatchObject({ targetGrosze: 0, staff: [] });
    // A visit left on the vacation is still booked; the target stays 0.
    await visit(salon.staffId);
    expect((await day()).body).toMatchObject({
      targetGrosze: 0,
      bookedGrosze: 20_000,
      staff: [{ start: null, targetGrosze: 0 }],
    });
  });

  it('without a plan shows the money and no target', async () => {
    await visit(salon.staffId);
    expect((await day()).body).toMatchObject({
      targetGrosze: null,
      bookedGrosze: 20_000,
      staff: [{ targetGrosze: null }, { targetGrosze: null }],
    });
    expect((await settings().expect(200)).body).toMatchObject({
      version: 0,
      amountGrosze: null,
      fullDayMinutes: 480,
      staffSeesOwn: false,
      staffSeesAll: false,
    });
  });

  it('own amounts, a later beginning and the days before it', async () => {
    await put(plan({ staff: [{ id: salon.staffId, amountGrosze: 130_000 }] })).expect(200);
    const next = addDays(today(), 7);
    const saved = await put(plan({ version: 1, from: next, amountGrosze: 120_000 })).expect(200);
    expect(saved.body).toMatchObject({ version: 2, from: next, amountGrosze: 120_000 });
    const targets = async (date: string) =>
      (await day(date)).body.staff.map((s: { targetGrosze: number }) => s.targetGrosze);
    expect(await targets(tomorrow())).toEqual([130_000, 100_000]);
    expect(await targets(next)).toEqual([120_000, 120_000]);
    // The form opens with the change that is still to come.
    expect((await settings()).body.from).toBe(next);
    // A new plan from today takes the place of the one planned for later.
    await put(plan({ version: 2, amountGrosze: 90_000 })).expect(200);
    expect(await targets(next)).toEqual([90_000, 90_000]);
    expect(await ctx.prisma.salonPlanRate.count()).toBe(6);
  });

  it('two saves at once: one wins, a repeat adds nothing', async () => {
    const answers = await Promise.all([put(plan()), put(plan({ amountGrosze: 50_000 }))]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
    expectError((await put(plan()).expect(409)).body, 'VERSION_CONFLICT');
    await put(plan({ version: 1, staffSeesOwn: true })).expect(200);
    expectError(
      (await put(plan({ version: 1, staffSeesOwn: true })).expect(409)).body,
      'VERSION_CONFLICT',
    );
    const { body } = await settings();
    expect(body.version).toBe(2);
  });

  it('refuses a past beginning, bad amounts and somebody of another salon', async () => {
    await put(plan({ from: addDays(today(), -1) })).expect(400);
    await put(plan({ amountGrosze: -1 })).expect(400);
    await put(plan({ amountGrosze: 1.5 })).expect(400);
    await put(plan({ fullDayMinutes: 30 })).expect(400);
    const one = { id: salon.staffId, amountGrosze: 1 };
    await put(plan({ staff: [one, one] })).expect(400);
    const stranger = await signUp(ctx, 'other@example.com', 'Other');
    const other = await createOrgWithLocation(ctx, stranger, 'Other');
    const foreign = await ctx.prisma.staffMember.create({
      data: { locationId: other.locationId, displayName: 'Foreign' },
    });
    await put(plan({ staff: [{ id: foreign.id, amountGrosze: 1 }] })).expect(404);
    await day(tomorrow(), stranger).expect(404);
    await settings(stranger).expect(404);
    await put(plan(), stranger).expect(404);
    expect(await ctx.prisma.salonPlan.count()).toBe(0);
    expect(await ctx.prisma.salonPlanRate.count()).toBe(0);
  });

  it('only the owner sets it; managers see the day, not of another branch', async () => {
    for (const user of [salon.manager, salon.kasia]) {
      await settings(user).expect(403);
      await put(plan(), user).expect(403);
    }
    await put(plan()).expect(200);
    expect((await day(tomorrow(), salon.manager).expect(200)).body).toMatchObject({
      scope: 'location',
      targetGrosze: 200_000,
    });
    const branch = await ctx.prisma.location.create({
      data: {
        organizationId: salon.orgId,
        name: 'Second',
        slug: 'second',
        addressLine: 'x',
        city: 'x',
        postalCode: '00-001',
        country: 'PL',
      },
    });
    for (const [user, status] of [
      [salon.manager, 404],
      [salon.kasia, 404],
      [salon.owner, 200],
    ] as const)
      await ctx
        .http()
        .get(`/v1/organizations/${salon.orgId}/locations/${branch.id}/reports/plan?date=${today()}`)
        .set(user.auth)
        .expect(status);
  });

  it('a specialist sees nothing, their own or the whole salon, as the owner allowed', async () => {
    await put(plan()).expect(200);
    await visit(salon.staffId);
    await visit(salon.otherStaffId, { priceGrosze: 70_000 });
    const mine = async () => (await day(tomorrow(), salon.kasia).expect(200)).body;
    expect(await mine()).toMatchObject({
      visible: false,
      targetGrosze: null,
      bookedGrosze: 0,
      visits: 0,
      staff: [],
    });
    await put(plan({ version: 1, staffSeesOwn: true })).expect(200);
    const own = await mine();
    expect(own).toMatchObject({
      visible: true,
      scope: 'own',
      targetGrosze: 100_000,
      bookedGrosze: 20_000,
      visits: 1,
    });
    expect(own.staff).toHaveLength(1);
    expect(JSON.stringify(own)).not.toMatch(/Ola|70000|90000/);
    await put(plan({ version: 2, staffSeesAll: true })).expect(200);
    expect(await mine()).toMatchObject({ scope: 'location', bookedGrosze: 90_000, visits: 2 });
    await put(plan({ version: 3 })).expect(200);
    await ctx.prisma.membership.updateMany({
      where: { userId: salon.kasia.userId },
      data: { staffAccess: 'specialist_pro', permissionOverrides: { viewReports: true } },
    });
    expect(await mine()).toMatchObject({ scope: 'location', visible: true });
  });

  it('a person without a specialist profile gets no own plan', async () => {
    await put(plan({ staffSeesOwn: true })).expect(200);
    await ctx.prisma.staffMember.update({ where: { id: salon.staffId }, data: { userId: null } });
    expect((await day(tomorrow(), salon.kasia).expect(200)).body).toMatchObject({
      visible: false,
      staff: [],
    });
  });

  it('leaves the specialist’s own monthly goal alone', async () => {
    await ctx.prisma.staffMonthlyGoal.create({
      data: { staffId: salon.staffId, amountGrosze: 800_000 },
    });
    await put(plan({ staff: [{ id: salon.staffId, amountGrosze: 1 }] })).expect(200);
    expect(await ctx.prisma.staffMonthlyGoal.findMany()).toMatchObject([
      { amountGrosze: 800_000, version: 1 },
    ]);
  });
});
