import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { MembershipContext } from '../src/common/request-context';
import type { SettlementMode } from '../src/generated/prisma/client';
import { effectivePermissions } from '../src/organizations/permissions';
import { settleWindow } from '../src/reports/settle-window';
import { settlementChange } from '../src/reports/settlement-mode';
import type { DaySettlement } from '../src/reports/settlement';
import { reminderStillPending } from '../src/reports/shift-reminders';
import { addDays, isoWeekday, localToday, zonedToInstant } from '../src/scheduling/time';
import { StaffAlertsJobs } from '../src/staff-alerts/staff-alerts.jobs';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const tz = 'Europe/Warsaw';
const today = localToday(Date.now(), tz);
const yesterday = addDays(today, -1);
const at = (minute: number, day = today) => +new Date(zonedToInstant(day, minute, tz));

let ctx: TestContext, owner: SignedInUser, staff: SignedInUser, manager: SignedInUser;
let locationId: string, base: string, serviceId: string, anna: string, orgId: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  staff = await signUp(ctx, 'staff@example.com');
  manager = await signUp(ctx, 'manager@example.com');
  ({ locationId, orgId } = await createOrgWithLocation(ctx, owner, 'Studio'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  for (const [role, user] of [
    ['staff', staff],
    ['manager', manager],
  ] as const)
    await ctx.prisma.membership.create({
      data: {
        organizationId: orgId,
        role,
        userId: user.userId,
        locations: { create: { locationId } },
      },
    });
  const service = await ctx
    .http()
    .post(base + '/services')
    .set(owner.auth)
    .send({ name: 'Combo', durationMinutes: 30, priceGrosze: 12000 })
    .expect(201);
  serviceId = service.body.id;
  const person = await ctx
    .http()
    .post(base + '/staff')
    .set(owner.auth)
    .send({ displayName: 'Anna', serviceIds: [serviceId] })
    .expect(201);
  anna = person.body.id;
  await ctx.prisma.staffMember.update({ where: { id: anna }, data: { userId: staff.userId } });
});

async function visit(
  minute: number,
  day = today,
  status: 'completed' | 'confirmed' = 'completed',
  paid = false,
) {
  const startAt = new Date(at(minute, day));
  const endAt = new Date(+startAt + 30 * 60_000);
  return ctx.prisma.appointment.create({
    data: {
      locationId,
      staffId: anna,
      serviceId,
      status,
      startAt,
      endAt,
      blockedUntil: endAt,
      source: 'manual',
      bufferMinutes: 0,
      durationMinutes: 30,
      priceGrosze: 12000,
      ...(paid ? { paidAt: endAt, paymentMethod: 'cash' as const } : {}),
    },
  });
}
const rules = (settlementMode: SettlementMode, countCash: boolean) =>
  ctx.prisma.location.update({ where: { id: locationId }, data: { settlementMode, countCash } });
async function change(body: object, user = owner, status = 200) {
  const { version } = await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } });
  return (
    await ctx
      .http()
      .patch(base)
      .set(user.auth)
      .send({ version, ...body })
      .expect(status)
  ).body;
}
const calendar = async (user = staff) =>
  (
    await ctx
      .http()
      .get(base + '/calendar')
      .query({ from: today, to: today })
      .set(user.auth)
      .expect(200)
  ).body;
const settlement = (user: SignedInUser, date = yesterday) =>
  ctx
    .http()
    .get(base + '/reports/settlement')
    .query({ date })
    .set(user.auth);
const finish = (row: DaySettlement['staff'][number], user: SignedInUser, date = yesterday) =>
  ctx
    .http()
    .put(base + '/reports/settlement')
    .set(user.auth)
    .send({ date, staffId: row.id, snapshot: row.snapshot });
const close = (user = owner, fiscal?: object, date = yesterday) =>
  ctx
    .http()
    .put(base + '/reports/till-close')
    .set(user.auth)
    .send({ date, countedCashGrosze: 12000, ...(fiscal ? { fiscal } : {}) });
const member = (permissions = effectivePermissions('staff', 'specialist', null, {})) =>
  ({
    membershipId: 'm',
    organizationId: orgId,
    role: 'staff',
    locationIds: [locationId],
    access: 'specialist',
    permissions,
  }) as MembershipContext;
async function windowAt(now: number, m = member()) {
  const location = await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } });
  return settleWindow(ctx.prisma, location, m, staff.userId, now);
}

describe('settings', () => {
  it('lets the owner and the manager change them, but no specialist', async () => {
    expect(await change({ settlementMode: 'reminder' })).toMatchObject({
      settlementMode: 'reminder',
      countCash: false,
      controlledAccounting: true,
    });
    expect(await change({ countCash: true }, manager)).toMatchObject({
      settlementMode: 'reminder',
      countCash: true,
    });
    await ctx.prisma.membership.updateMany({
      where: { userId: staff.userId },
      data: { staffAccess: 'specialist_pro', permissionOverrides: { manageSettings: true } },
    });
    await change({ settlementMode: 'managers' }, staff, 403);
    await change({ countCash: false }, staff, 403);
    await change({ name: 'Studio Pro' }, staff);
    await change({ settlementMode: 'sometimes' }, owner, 400);
  });

  it('keeps the two-way field of older apps', async () => {
    expect(await change({ controlledAccounting: true })).toMatchObject({
      settlementMode: 'required',
      countCash: true,
      controlledAccounting: true,
    });
    await change({ settlementMode: 'reminder', countCash: false });
    // An old app sends back what it has read.
    expect(await change({ controlledAccounting: true, name: 'New' })).toMatchObject({
      name: 'New',
      settlementMode: 'reminder',
      countCash: false,
    });
    expect(await change({ controlledAccounting: false })).toMatchObject({
      settlementMode: 'managers',
      countCash: false,
      controlledAccounting: false,
    });
    expect(
      await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } }),
    ).toMatchObject({ controlledAccounting: false });
  });

  it('prefers the new fields and changes nothing without any of them', () => {
    const before = { settlementMode: 'managers', countCash: true } as const;
    expect(settlementChange(before, {})).toEqual({});
    expect(settlementChange(before, { controlledAccounting: false })).toEqual({});
    expect(
      settlementChange(before, { controlledAccounting: false, settlementMode: 'required' }),
    ).toEqual({ settlementMode: 'required', countCash: true, controlledAccounting: true });
  });

  it('the migration keeps the behaviour of every salon', async () => {
    const sql = readFileSync(
      resolve(__dirname, '../prisma/migrations/20261226190000_who_settles_the_day/migration.sql'),
      'utf8',
    );
    const update = sql.slice(sql.indexOf('UPDATE'));
    for (const [controlledAccounting, settlementMode] of [
      [false, 'managers'],
      [true, 'required'],
    ] as const) {
      await ctx.prisma.location.update({
        where: { id: locationId },
        data: { controlledAccounting, settlementMode: 'managers', countCash: false },
      });
      await ctx.prisma.$executeRawUnsafe(update);
      expect(
        await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } }),
      ).toMatchObject({ settlementMode, countCash: controlledAccounting });
    }
  });
});

describe('the window', () => {
  it('waits for both the working hours and the last visit', async () => {
    await rules('reminder', false);
    await ctx.prisma.workingHours.create({
      data: { staffId: anna, weekday: isoWeekday(today), startMinute: 600, endMinute: 1080 },
    });
    await visit(900);
    expect(await windowAt(at(1079))).toBeUndefined();
    expect(await windowAt(at(1080))).toEqual({
      date: today,
      staffId: anna,
      required: false,
      missing: 1,
      missingGrosze: 12000,
    });
    await visit(1070, today, 'confirmed');
    expect(await windowAt(at(1099))).toBeUndefined();
    expect(await windowAt(at(1100))).toMatchObject({ missing: 2, missingGrosze: 24000 });
    // A special day replaces the weekly hours.
    await ctx.prisma.workingHoursOverride.create({
      data: { staffId: anna, date: new Date(today), startMinute: 600, endMinute: 1200 },
    });
    expect(await windowAt(at(1199))).toBeUndefined();
    expect(await windowAt(at(1200))).toBeDefined();
  });

  it('asks for the last worked day after a day off, before today, until it is finished', async () => {
    await rules('required', false);
    const worked = addDays(today, -3);
    await visit(600, worked, 'completed', true);
    await visit(600);
    const now = at(1200);
    expect(await windowAt(now)).toMatchObject({ date: worked, required: true, missing: 0 });
    const day = (await settlement(staff, worked).expect(200)).body as DaySettlement;
    await finish(day.staff[0]!, staff, worked).expect(200);
    expect(await windowAt(now)).toMatchObject({ date: today, missing: 1 });
  });

  it('is never shown to a specialist who may not change visits, unless the schedule is blocked', async () => {
    const may = effectivePermissions('staff', 'specialist', null, {});
    const m = member({ ...may, changeOwnAppointments: false });
    await rules('required', false);
    await visit(600);
    expect(await windowAt(at(1200), m)).toBeUndefined();
    await visit(600, yesterday);
    expect(await windowAt(at(1200), m)).toMatchObject({ date: yesterday });
  });

  it('can be closed after the owner has released yesterday, but not today', async () => {
    await rules('required', false);
    await visit(600, yesterday);
    const unlock = { action: 'unlock', staffId: anna, date: yesterday };
    await ctx
      .http()
      .put(base + '/reports/settlement/reminder')
      .set(owner.auth)
      .send(unlock)
      .expect(204);
    expect(await windowAt(at(600))).toMatchObject({ date: yesterday, required: false });
    await visit(600);
    expect(await windowAt(at(1200))).toMatchObject({ date: today, required: true });
  });
});

describe('what the server refuses', () => {
  it.each(['managers', 'reminder', 'required'] as const)(
    'blocks an unsettled yesterday only when it is required (%s)',
    async (mode) => {
      await rules(mode, false);
      await visit(600, yesterday);
      const now = await visit(5, today, 'confirmed');
      const body = await calendar();
      const blocked = mode === 'required';
      expect(body.appointments).toHaveLength(blocked ? 0 : 1);
      expect(!!body.reminder?.locked).toBe(blocked);
      expect(body.settle).toEqual(
        mode === 'managers'
          ? undefined
          : expect.objectContaining({ required: blocked, missing: 1 }),
      );
      await ctx
        .http()
        .get(base + '/appointments/' + now.id)
        .set(staff.auth)
        .expect(blocked ? 403 : 200);
      await ctx
        .http()
        .get(base + '/appointments')
        .query({ from: today, to: today })
        .set(staff.auth)
        .expect(blocked ? 403 : 200);
      expect((await calendar(manager)).settle).toBeUndefined();
      const day = (await settlement(owner).expect(200)).body as DaySettlement;
      expect(day.staff[0]?.canUnlock).toBe(blocked ? true : undefined);
    },
  );

  it('a manager settles for a specialist and the app of the specialist opens', async () => {
    await rules('required', false);
    await visit(600, yesterday, 'completed', true);
    expect((await calendar()).settle).toBeDefined();
    const day = (await settlement(manager).expect(200)).body as DaySettlement;
    await finish(day.staff[0]!, manager).expect(200);
    const open = await calendar();
    expect(open.settle).toBeUndefined();
    expect(open.reminder).toBeUndefined();
  });

  it('management alone settles when only the cash is counted, and money stays hidden', async () => {
    await rules('managers', true);
    await visit(600, yesterday, 'completed', true);
    await settlement(staff).expect(403);
    await ctx.prisma.membership.updateMany({
      where: { userId: staff.userId },
      data: { permissionOverrides: { viewOwnEarnings: true, viewReports: true } },
    });
    const own = (await settlement(staff).expect(200)).body as DaySettlement;
    expect(own).toMatchObject({ controlled: false, scope: 'own', staff: [{ visits: [] }] });
    await ctx
      .http()
      .get(base + '/reports/till-close')
      .query({ date: yesterday })
      .set(staff.auth)
      .expect(403);
    const day = (await settlement(manager).expect(200)).body as DaySettlement;
    expect(day).toMatchObject({ controlled: true, countCash: true });
    await finish(day.staff[0]!, staff).expect(403);
    await close(manager, { totalGrosze: 12000 }).expect(409);
    await finish(day.staff[0]!, manager).expect(200);
    await close(manager, { totalGrosze: 12000 }).expect(200);
    await close(staff, { totalGrosze: 12000 }).expect(403);
  });

  it.each(['managers', 'reminder', 'required'] as const)(
    'closing the till stays voluntary and simple without counting (%s)',
    async (mode) => {
      await rules(mode, false);
      await visit(600, yesterday);
      await close(owner, { totalGrosze: 12000 }).expect(409);
      expect((await close().expect(200)).body).toMatchObject({
        controlled: false,
        close: { countedCashGrosze: 12000 },
      });
    },
  );
});

it('settles an ended zero-price visit by attendance alone and releases the specialist calendar', async () => {
  await rules('required', false);
  const visitRow = await visit(600, yesterday, 'confirmed');
  await ctx.prisma.appointment.update({ where: { id: visitRow.id }, data: { priceGrosze: 0 } });
  const ownShift = async () =>
    ((await settlement(staff).expect(200)).body as DaySettlement).staff[0]!;
  expect((await calendar()).settle).toMatchObject({
    date: yesterday,
    required: true,
    missing: 1,
    missingGrosze: 0,
  });
  const pending = await ownShift();
  expect(pending).toMatchObject({
    id: anna,
    missing: 1,
    settled: false,
    visits: [{ id: visitRow.id, ended: true, completed: false, marked: false, dueGrosze: 0 }],
  });
  await finish(pending, staff).expect(409);
  await ctx
    .http()
    .post(base + '/appointments/' + visitRow.id + '/status')
    .set(staff.auth)
    .send({ version: pending.visits[0]!.version, status: 'completed' })
    .expect(200);
  const ready = await ownShift();
  expect(ready).toMatchObject({
    missing: 0,
    settled: false,
    visits: [{ completed: true, marked: true, paid: false }],
  });
  const other = await createOrgWithLocation(ctx, owner, 'Other');
  await ctx
    .http()
    .put(`/v1/organizations/${other.orgId}/locations/${other.locationId}/reports/settlement`)
    .set(staff.auth)
    .send({ date: yesterday, staffId: anna, snapshot: ready.snapshot })
    .expect(404);
  expect(await ctx.prisma.shiftSettlement.count()).toBe(0);
  await finish(ready, staff).expect(200);
  for (const user of [staff, manager, owner]) {
    expect((await settlement(user).expect(200)).body).toMatchObject({
      scope: user === staff ? 'own' : 'location',
      servicesGrosze: 0,
      productsGrosze: 0,
      staff: [{ id: anna, settled: true, clients: 1, cashGrosze: 0, cardGrosze: 0 }],
    });
  }
  expect((await calendar()).settle).toBeUndefined();
});

it('tells which open visits are over without changing the confirmation', async () => {
  await rules('reminder', false);
  await visit(600, yesterday, 'confirmed');
  const day = (await settlement(staff).expect(200)).body as DaySettlement;
  expect(day.staff[0]!.visits[0]).toMatchObject({ completed: false, ended: true });
  await visit(600, addDays(today, 1), 'confirmed');
  const next = (await settlement(staff, addDays(today, 1)).expect(200)).body as DaySettlement;
  expect(next.staff[0]!.visits[0]!.ended).toBeUndefined();
});

it.each([
  ['managers', true, false],
  ['reminder', false, true],
  ['required', true, true],
] as const)(
  'sends phone reminders only when specialists settle (%s)',
  async (mode, count, sent) => {
    await rules(mode, count);
    await visit(18 * 60);
    await ctx.app.get(StaffAlertsJobs).run(new Date(at(18 * 60 + 30)));
    const feed = await ctx.prisma.notification.findMany({ where: { type: 'settlement.reminder' } });
    expect(feed).toHaveLength(sent ? 1 : 0);
    if (!sent) return;
    expect(await reminderStillPending(ctx.prisma, staff.userId, feed[0]!.data)).toBe(true);
    await rules('managers', true);
    expect(await reminderStillPending(ctx.prisma, staff.userId, feed[0]!.data)).toBe(false);
  },
);
