/**
 * «Мой анализ» (owner 26.12.2026): what a specialist earned this month against the month before
 * and how many clients come back to them. A specialist sees only their own numbers and only when
 * the owner switched it on; owners and managers may open any specialist of the location.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MembershipContext } from '../src/common/request-context';
import {
  addMonths,
  analysisPeriods,
  MIN_RETURN_CLIENTS,
  returningClients,
} from '../src/staff-alerts/my-analysis';
import { MyAnalysisService } from '../src/staff-alerts/my-analysis.service';
import { localToday } from '../src/scheduling/time';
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

describe('periods', () => {
  it.each([
    ['2026-12-27', '2026-12-01', '2026-11-27', '2026-11-30'],
    // Short months: the last day stands in for the missing one.
    ['2026-12-31', '2026-12-01', '2026-11-30', '2026-11-30'],
    ['2027-03-31', '2027-03-01', '2027-02-28', '2027-02-28'],
    ['2028-03-30', '2028-03-01', '2028-02-29', '2028-02-29'],
    // The last day of a short month is not the last of the longer one before it.
    ['2027-02-28', '2027-02-01', '2027-01-28', '2027-01-31'],
    ['2027-01-01', '2027-01-01', '2026-12-01', '2026-12-31'],
  ])('%s', (today, from, sameDay, end) => {
    const previousFrom = `${end.slice(0, 7)}-01`;
    expect(analysisPeriods(today)).toEqual({
      current: { from, to: today },
      previousToDate: { from: previousFrom, to: sameDay },
      previous: { from: previousFrom, to: end },
    });
  });

  it('adds months without running over a shorter one', () => {
    expect(addMonths('2026-11-30', 3)).toBe('2027-02-28');
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonths('2026-01-15', -15)).toBe('2024-10-15');
  });
});

describe('returning clients', () => {
  const today = '2026-12-27';
  const visit = (customerId: string, day: string, hour = 12) => ({
    customerId,
    startAt: new Date(at(day, hour)),
  });
  /** `count` clients who came on 1 September; the first `back` of them came again in October. */
  const crowd = (count: number, back: number) =>
    Array.from({ length: count }, (_, i) => [
      visit(`c${i}`, '2026-09-01'),
      ...(i < back ? [visit(`c${i}`, '2026-10-01')] : []),
    ]).flat();
  const three = (visits: ReturnType<typeof visit>[]) => returningClients(visits, today, 3, TZ);

  it('gives the share of clients who came again', () => {
    expect(three(crowd(20, 15))).toEqual({ months: 3, clients: 20, returned: 15, percent: 75 });
  });

  it('shows no percent below the threshold', () => {
    expect(three(crowd(MIN_RETURN_CLIENTS - 1, 5))).toMatchObject({ clients: 9, percent: null });
    expect(three(crowd(MIN_RETURN_CLIENTS, 5)).percent).toBe(50);
    expect(three([])).toEqual({ months: 3, clients: 0, returned: 0, percent: null });
  });

  it('counts a client once, however often they came', () => {
    const often = ['2026-06-01', '2026-06-20', '2026-07-10', '2026-08-01'];
    expect(three(often.map((day) => visit('regular', day)))).toMatchObject({
      clients: 1,
      returned: 1,
    });
  });

  it('leaves out visits whose window is not over yet', () => {
    // 27 September + 3 months is today: the last day is still running.
    const recent = [visit('a', '2026-09-27'), visit('a', '2026-10-05'), visit('b', '2026-12-01')];
    expect(three(recent).clients).toBe(0);
    expect(three([visit('a', '2026-09-26')]).clients).toBe(1);
    expect(returningClients([visit('a', '2026-09-26')], today, 6, TZ).clients).toBe(0);
  });

  it('counts a return up to the last day of the window and never later', () => {
    expect(three([visit('a', '2026-05-10'), visit('a', '2026-08-10')]).returned).toBe(1);
    const late = [visit('a', '2026-05-10'), visit('a', '2026-08-11')];
    expect(three(late).returned).toBe(0);
    expect(returningClients(late, today, 6, TZ).returned).toBe(1);
  });

  it('a second service on the same salon day is not a return', () => {
    expect(three([visit('a', '2026-05-10', 9), visit('a', '2026-05-10', 19)]).returned).toBe(0);
    // 22:30 and 23:30 UTC on 10 May are 00:30 and 01:30 on the 11th in Warsaw.
    const night = [
      { customerId: 'a', startAt: new Date('2026-05-10T21:30:00Z') },
      { customerId: 'a', startAt: new Date('2026-05-10T22:30:00Z') },
    ];
    expect(three(night).returned).toBe(1);
    expect(returningClients(night, today, 3, 'UTC').returned).toBe(0);
  });

  it('looks at first visits of the last twelve finished months only', () => {
    expect(three([visit('a', '2025-09-26'), visit('a', '2025-10-10')])).toMatchObject({
      clients: 1,
      returned: 0,
    });
    expect(three([visit('a', '2025-09-26')]).clients).toBe(0);
  });
});

describe('the salon', () => {
  let ctx: TestContext;
  let salon: Salon;
  let kasiaMembershipId: string;
  let next = 0;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.app.close();
  });
  beforeEach(async () => {
    await resetState(ctx);
    salon = await setUpSalon(ctx);
    next = 0;
    const membership = await ctx.prisma.membership.findFirstOrThrow({
      where: { userId: salon.kasia.userId },
    });
    kasiaMembershipId = membership.id;
    await ctx.prisma.membershipLocation.create({
      data: { membershipId: membership.id, locationId: salon.locationId },
    });
    await rate(salon.staffId, 400, 100);
  });

  const rate = (id: string, commissionPermille: number | null, productCommissionPermille = 0) =>
    ctx.prisma.staffMember.update({
      where: { id },
      data: { commissionPermille, productCommissionPermille },
    });

  /** The owner's switch in the team permissions, as the app sends it. */
  const allow = async (on: boolean) => {
    const { version } = await ctx.prisma.membership.findUniqueOrThrow({
      where: { id: kasiaMembershipId },
    });
    await ctx
      .http()
      .put(`/v1/organizations/${salon.orgId}/members/${kasiaMembershipId}/permissions`)
      .set(salon.owner.auth)
      .send({
        version,
        access: 'specialist',
        staffCategoryId: null,
        overrides: { viewOwnEarnings: on },
      })
      .expect(200);
  };

  const read = (user: SignedInUser, staffId?: string, base = salon.base) =>
    ctx
      .http()
      .get(`${base}/my-analysis${staffId ? `?staffId=${staffId}` : ''}`)
      .set(user.auth);

  const customer = async (i: string | number, data: object = {}) =>
    (
      await ctx.prisma.customer.create({
        data: {
          organizationId: salon.orgId,
          name: `Klient ${i}`,
          phone: `+486001${String(i).padStart(5, '0')}`,
          ...data,
        },
      })
    ).id;

  /** A visit of 100 zł at the next free half hour of `day`, from `hour`. */
  async function visit(day: string, data: Record<string, unknown> = {}, hour = 8) {
    const startAt = new Date(+new Date(at(day, hour)) + (next++ % 24) * 1_800_000);
    const endAt = new Date(+startAt + 1_800_000);
    return ctx.prisma.appointment.create({
      data: {
        locationId: salon.locationId,
        staffId: salon.staffId,
        serviceId: salon.serviceId,
        status: 'completed',
        source: 'manual',
        startAt,
        endAt,
        blockedUntil: endAt,
        priceGrosze: 10_000,
        durationMinutes: 30,
        bufferMinutes: 0,
        paidAt: startAt,
        paymentMethod: 'card',
        ...data,
      },
    });
  }

  /** The numbers as they are on `day`, read by Kasia herself. */
  const on = (day: string, hour = 12) =>
    ctx.app.get(MyAnalysisService).get(
      {
        membershipId: kasiaMembershipId,
        organizationId: salon.orgId,
        role: 'staff',
        locationIds: [salon.locationId],
        access: 'specialist',
        permissions: { viewOwnEarnings: true } as MembershipContext['permissions'],
      },
      salon.kasia.userId,
      salon.locationId,
      undefined,
      +new Date(at(day, hour)),
    );

  it('adds services, tips and products up to the sum, for the same days of both months', async () => {
    await visit('2026-11-10', { tipGrosze: 500, tipMethod: 'card' });
    await visit('2026-11-28');
    await visit('2026-10-31');
    const sold = await visit('2026-12-05', { tipGrosze: 1500, tipMethod: 'cash' });
    await visit('2026-12-06', { tipGrosze: 700, tipMethod: 'card', tipPaidOut: true });
    await visit('2026-12-07', { tipGrosze: 300, tipMethod: 'card' });
    // A colleague's, a missed, a cancelled and an unpaid visit bring Kasia nothing.
    await visit('2026-12-08', { staffId: salon.otherStaffId, tipGrosze: 9900 });
    await visit('2026-12-08', { status: 'no_show', paidAt: null });
    await visit('2026-12-08', { status: 'cancelled', paidAt: null });
    await visit('2026-12-08', { paidAt: null });
    await ctx.prisma.productSale.create({
      data: {
        locationId: salon.locationId,
        appointmentId: sold.id,
        name: 'Pomada',
        quantity: 2,
        unitPriceGrosze: 4500,
      },
    });

    const result = await on('2026-12-27');
    expect(result).toMatchObject({ today: '2026-12-27', currency: 'PLN', staffName: 'Kasia' });
    expect(result.current).toEqual({
      from: '2026-12-01',
      to: '2026-12-27',
      servicesGrosze: 12_000,
      // Cash tips and tips already paid out are earned as well.
      tipsGrosze: 2500,
      productsGrosze: 900,
      totalGrosze: 15_400,
    });
    expect(result.previousToDate).toMatchObject({ to: '2026-11-27', totalGrosze: 4500 });
    expect(result.previous).toMatchObject({ to: '2026-11-30', totalGrosze: 8500 });

    // The commissions are the very ones of «Moje rozliczenie».
    await allow(true);
    const { body } = await ctx
      .http()
      .get(`${salon.base}/my-statement?month=2026-12`)
      .set(salon.kasia.auth)
      .expect(200);
    expect(body).toMatchObject({
      commissionGrosze: 12_000,
      productCommissionGrosze: 900,
      tipsGrosze: 300,
      payoutGrosze: 13_200,
    });
  });

  it('compares the 31st with the last day of a 30-day month, in salon time', async () => {
    await visit('2026-11-30');
    // 23:30 on 30 November and 00:30 on 1 December in Warsaw are both 30 November in UTC.
    const edge = (iso: string) => ({
      startAt: new Date(iso),
      endAt: new Date(+new Date(iso) + 1_800_000),
      blockedUntil: new Date(+new Date(iso) + 1_800_000),
    });
    await visit('2026-11-30', edge('2026-11-30T22:30:00Z'));
    await visit('2026-12-01', edge('2026-11-30T23:30:00Z'));
    const result = await on('2026-12-31');
    expect(result.previousToDate).toEqual(result.previous);
    expect(result.previous.totalGrosze).toBe(8000);
    expect(result.current.totalGrosze).toBe(4000);
  });

  it('counts commission steps from the first day of each month', async () => {
    await ctx.prisma
      .$executeRaw`INSERT INTO payroll.staff_rate_step (staff_id,from_month,from_grosze,permille,whole_month)
      VALUES (${salon.staffId}::uuid,'2026-11',0,400,true),(${salon.staffId}::uuid,'2026-11',20000,500,true)`;
    await visit('2026-11-05');
    await visit('2026-11-28');
    await visit('2026-12-05');
    const result = await on('2026-12-27');
    expect(result.previousToDate.servicesGrosze).toBe(4000);
    expect(result.previous.servicesGrosze).toBe(10_000);
    expect(result.current.servicesGrosze).toBe(4000);
  });

  it('real zeros stay zeros, a missing percent is said and not shown as 0', async () => {
    const zero = { servicesGrosze: 0, tipsGrosze: 0, productsGrosze: 0, totalGrosze: 0 };
    const empty = await on('2026-12-27');
    expect(empty.current).toMatchObject(zero);
    expect(empty.previous).toMatchObject(zero);

    await rate(salon.staffId, null);
    await visit('2026-12-05', { tipGrosze: 1500 });
    expect((await on('2026-12-27')).current).toMatchObject({
      servicesGrosze: null,
      tipsGrosze: 1500,
      productsGrosze: null,
      totalGrosze: 1500,
    });
  });

  it('counts only clients who came back to the same specialist', async () => {
    const ids = await Promise.all(Array.from({ length: 13 }, (_, i) => customer(i)));
    for (const customerId of ids.slice(0, 10)) await visit('2026-08-03', { customerId });
    // 0 and 1 came again, 1 twice; the rest did not come back to Kasia.
    await visit('2026-09-02', { customerId: ids[0] });
    await visit('2026-09-02', { customerId: ids[1] });
    await visit('2026-09-20', { customerId: ids[1] });
    await visit('2026-09-02', { customerId: ids[2], staffId: salon.otherStaffId });
    await visit('2026-09-02', { customerId: ids[3], status: 'no_show', paidAt: null });
    await visit('2026-09-02', { customerId: ids[4], status: 'cancelled', paidAt: null });
    // Back after four months: only within six.
    await visit('2026-12-04', { customerId: ids[5] });
    // Not in the cohort: a missed first visit, a colleague's client, a fresh one, no card.
    await visit('2026-08-04', { customerId: ids[10], status: 'no_show', paidAt: null });
    await visit('2026-08-04', { customerId: ids[11], staffId: salon.otherStaffId });
    await visit('2026-12-04', { customerId: ids[12] });
    await visit('2026-08-04');
    const erased = await customer(99, { anonymizedAt: new Date() });
    await visit('2026-08-04', { customerId: erased });

    expect((await on('2026-12-27')).returning).toEqual([
      { months: 3, clients: 10, returned: 2, percent: 20 },
      { months: 6, clients: 0, returned: 0, percent: null },
    ]);
    expect((await on('2027-02-10')).returning[1]).toEqual({
      months: 6,
      clients: 10,
      returned: 3,
      percent: 30,
    });
  });

  it('is off by default; the owner’s switch opens and closes it', async () => {
    const refused = await read(salon.kasia).expect(403);
    expectError(refused.body, 'FORBIDDEN');
    await allow(true);
    const { body } = await read(salon.kasia).expect(200);
    expect(body.staffName).toBe('Kasia');
    expect(JSON.stringify(body)).not.toContain('Ola');
    // The section for reports of one's own keeps working beside it.
    await ctx
      .http()
      .get(`${salon.base}/reports?from=2026-12-01&to=2026-12-27`)
      .set(salon.kasia.auth)
      .expect(200);
    await allow(false);
    await read(salon.kasia).expect(403);
  });

  it('a specialist cannot open a colleague, a neighbour or another salon', async () => {
    const stranger = await signUp(ctx, 'other@example.com', 'Other');
    const other = await createOrgWithLocation(ctx, stranger, 'Other');
    const otherBase = `/v1/organizations/${other.orgId}/locations/${other.locationId}`;
    const foreign = await ctx.prisma.staffMember.create({
      data: { locationId: other.locationId, displayName: 'Obca' },
    });

    await read(salon.kasia, salon.otherStaffId).expect(403);
    await allow(true);
    await read(salon.kasia, salon.staffId).expect(200);
    await read(salon.kasia, salon.otherStaffId).expect(403);
    await read(salon.kasia, foreign.id).expect(404);
    await read(salon.kasia, undefined, otherBase).expect(404);
    await read(salon.owner, foreign.id).expect(404);
    await read(salon.owner, 'Ola').expect(404);
    await read(salon.owner, foreign.id, otherBase).expect(404);
    await read(stranger, salon.staffId).expect(404);
    await ctx.http().get(`${salon.base}/my-analysis`).expect(401);
  });

  it('owners and managers open any specialist without the switch, and themselves', async () => {
    await rate(salon.otherStaffId, 500);
    const today = localToday(Date.now(), TZ);
    await visit(today, { staffId: salon.otherStaffId });
    for (const user of [salon.owner, salon.manager]) {
      const { body } = await read(user, salon.otherStaffId).expect(200);
      expect(body).toMatchObject({ staffName: 'Ola', current: { servicesGrosze: 5000 } });
      expect((await read(user, salon.staffId).expect(200)).body.current.totalGrosze).toBe(0);
      // Not a specialist of the salon: nothing of their own to show.
      await read(user).expect(404);
    }
    const own = await ctx.prisma.staffMember.create({
      data: { locationId: salon.locationId, displayName: 'Olga', userId: salon.owner.userId },
    });
    expect((await read(salon.owner).expect(200)).body.staffName).toBe('Olga');
    expect((await read(salon.owner, own.id).expect(200)).body.staffName).toBe('Olga');
  });

  const setGoal = (user: SignedInUser, amountGrosze: unknown, version: number, extra = {}) =>
    ctx
      .http()
      .put(`${salon.base}/my-analysis/goal`)
      .set(user.auth)
      .send({ amountGrosze, version, ...extra });

  it('a specialist sets, changes and removes their own goal; it holds in later months', async () => {
    await setGoal(salon.kasia, 800_000, 0).expect(403);
    await allow(true);
    expect((await read(salon.kasia).expect(200)).body).toMatchObject({
      own: true,
      goal: { amountGrosze: null, version: 0 },
    });
    expect((await setGoal(salon.kasia, 800_000, 0).expect(200)).body).toEqual({
      amountGrosze: 800_000,
      version: 1,
    });
    for (const day of ['2026-12-27', '2027-01-05', '2027-06-30']) {
      expect((await on(day)).goal).toEqual({ amountGrosze: 800_000, version: 1 });
    }
    // The owner reads it, and nobody finds it in the list of the team.
    const { body } = await read(salon.owner, salon.staffId).expect(200);
    expect(body).toMatchObject({ own: false, goal: { amountGrosze: 800_000 } });
    const team = await ctx.http().get(`${salon.base}/staff`).set(salon.owner.auth).expect(200);
    expect(JSON.stringify(team.body)).not.toMatch(/goal/i);

    await setGoal(salon.kasia, 900_000, 1).expect(200);
    await setGoal(salon.kasia, null, 2).expect(200);
    expect((await read(salon.kasia)).body.goal).toEqual({ amountGrosze: null, version: 3 });
    await allow(false);
    await setGoal(salon.kasia, 800_000, 3).expect(403);
  });

  it('nobody sets a goal for someone else', async () => {
    // Not a specialist: no goal of their own, and no way to name another person.
    await setGoal(salon.owner, 800_000, 0).expect(404);
    await setGoal(salon.manager, 800_000, 0).expect(404);
    await setGoal(salon.owner, 800_000, 0, { staffId: salon.staffId }).expect(400);
    await ctx.prisma.staffMember.create({
      data: { locationId: salon.locationId, displayName: 'Olga', userId: salon.owner.userId },
    });
    await setGoal(salon.owner, 500_000, 0).expect(200);
    expect((await read(salon.owner)).body).toMatchObject({
      staffName: 'Olga',
      own: true,
      goal: { amountGrosze: 500_000 },
    });
    expect((await read(salon.owner, salon.staffId)).body.goal.amountGrosze).toBeNull();
  });

  it('refuses goals out of the limits', async () => {
    await allow(true);
    for (const amount of [0, -100, 99, 1_000_000_001, 100.5, '800000', undefined]) {
      expectError((await setGoal(salon.kasia, amount, 0).expect(400)).body, 'VALIDATION_ERROR');
    }
    await setGoal(salon.kasia, 100, 0).expect(200);
    await setGoal(salon.kasia, 1_000_000_000, 1).expect(200);
  });

  it('of two phones saving at once one wins and the other is told', async () => {
    await allow(true);
    const race = async (version: number) => {
      const answers = await Promise.all(
        [700_000, 800_000].map((amount) => setGoal(salon.kasia, amount, version)),
      );
      expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
      const won = answers.find((a) => a.status === 200)!;
      expect((await read(salon.kasia)).body.goal).toEqual(won.body);
    };
    await race(0);
    await race(1);
    const stale = await setGoal(salon.kasia, 600_000, 1).expect(409);
    expectError(stale.body, 'VERSION_CONFLICT');
  });

  it('a manager of another location of the company cannot open it', async () => {
    await ctx.prisma.membershipLocation.deleteMany({
      where: { membership: { userId: salon.manager.userId } },
    });
    await read(salon.manager, salon.staffId).expect(404);
  });
});
