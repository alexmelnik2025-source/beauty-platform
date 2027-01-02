import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * Task 232: "Zamknij kasę" — the cash counted in the till at the end of a day, beside what the
 * visits of that day paid in cash brought. Owners and managers only; only a note.
 */

let ctx: TestContext;
let owner: SignedInUser;
let kasia: SignedInUser;
let orgId: string;
let locationId: string;
let base: string;
let haircutId: string;
let kasiaStaffId: string;

const TZ = 'Europe/Warsaw';
/** Yesterday in the salon (a past visit can be entered for today or yesterday only). */
const DAY = addDays(localToday(Date.now(), TZ), -1);
/** That day at `hour`:00 salon time. */
const at = (hour: number) => new Date(zonedToInstant(DAY, hour * 60, TZ)).toISOString();

async function walkIn(start: string, extra: Record<string, unknown> = {}) {
  const response = await ctx
    .http()
    .post(`${base}/appointments`)
    .set(owner.auth)
    .send({
      serviceId: haircutId,
      staffId: kasiaStaffId,
      start,
      customer: { name: 'Jan Nowak', phone: '+48600000002', email: 'jan@example.com' },
      alreadyHappened: true,
      allowOutsideHours: true,
      ...extra,
    })
    .expect(201);
  // These past fixtures were already paid at the visit. A separate payment uses the real clock.
  if (extra.paid)
    await ctx.prisma.appointment.update({
      where: { id: response.body.id },
      data: { paidAt: new Date(start) },
    });
  return response;
}

const till = (date = DAY, auth = owner.auth) =>
  ctx.http().get(`${base}/reports/till-close`).query({ date }).set(auth);

const close = (body: Record<string, unknown>, auth = owner.auth) =>
  ctx.http().put(`${base}/reports/till-close`).set(auth).send(body);

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com', 'Anna Właścicielka');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Barber'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  haircutId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
      .expect(201)
  ).body.id;
  kasiaStaffId = (
    await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Kasia', serviceIds: [haircutId] })
      .expect(201)
  ).body.id;
  kasia = await signUp(ctx, 'kasia@example.com');
  await ctx.prisma.membership.create({
    data: {
      userId: kasia.userId,
      organizationId: orgId,
      role: 'staff',
      permissionOverrides: { viewOwnEarnings: true },
      locations: { create: [{ locationId }] },
    },
  });
  await ctx.prisma.staffMember.update({
    where: { id: kasiaStaffId },
    data: { userId: kasia.userId },
  });
});

const history = (auth = owner.auth, date = DAY) =>
  ctx.http().get(`${base}/reports/till-history`).query({ date }).set(auth);

describe('N41 till history', () => {
  const movement = { date: DAY, kind: 'in', amountGrosze: 2501, note: 'Change' };
  const submit = () =>
    ctx.http().post(`${base}/reports/till-movements`).set(owner.auth).send(movement);

  it('rejects a 2501 movement without a retry key before writing anything', async () => {
    expectError((await submit().expect(400)).body, 'VALIDATION_ERROR');
    expect((await till().expect(200)).body.expectedCashGrosze).toBe(0);
  });

  it('keeps the original 2400 count and the 2501 recount with both cashiers', async () => {
    const manager = await signUp(ctx, 'manager41@example.com', 'Ewa');
    await ctx.prisma.membership.create({
      data: {
        userId: manager.userId,
        organizationId: orgId,
        role: 'manager',
        locations: { create: { locationId } },
      },
    });
    const first = (
      await close({
        date: DAY,
        countedCashGrosze: 2400,
        note: 'First',
        nonCashChecked: true,
      }).expect(200)
    ).body.close;
    await submit().set('Idempotency-Key', 'change-2501').expect(201);
    const second = (
      await close(
        { date: DAY, countedCashGrosze: 2501, expectedClosedAt: first.closedAt },
        manager.auth,
      ).expect(200)
    ).body.close;
    expect(first).toMatchObject({
      countedCashGrosze: 2400,
      expectedCashGrosze: 0,
      closedByName: 'Anna Właścicielka',
    });
    expect(second).toMatchObject({
      countedCashGrosze: 2501,
      expectedCashGrosze: 2501,
      closedByName: 'Ewa',
    });
    const result = (await history(manager.auth).expect(200)).body;
    expect(result.closes).toEqual([
      { before: null, after: first },
      { before: first, after: second },
    ]);
    expect((await history().expect(200)).body).toEqual(result);
    expect(await ctx.prisma.tillCloseRevision.findMany()).toMatchObject([
      {
        closedByUserId: owner.userId,
        countedCashGrosze: 2400,
        nonCashChecked: true,
        note: 'First',
      },
    ]);
    const other = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations`)
      .set(owner.auth)
      .send({ ...LOCATION, name: 'Other branch' })
      .expect(201);
    const path = `/v1/organizations/${orgId}/locations/${other.body.id}/reports/till-history`;
    await ctx.http().get(path).query({ date: DAY }).set(manager.auth).expect(404);
    expect(
      (await ctx.http().get(path).query({ date: DAY }).set(owner.auth).expect(200)).body.closes,
    ).toEqual([]);
    await ctx.prisma.membership.deleteMany({
      where: { userId: manager.userId, organizationId: orgId },
    });
    await history(manager.auth).expect(404);
    expect((await history().expect(200)).body).toEqual(result);
    expect((await history(owner.auth, addDays(DAY, -1)).expect(200)).body.closes).toEqual([]);
  });

  it('retains the removed 2501 movement but excludes it from cash and reminders', async () => {
    const original = (await submit().set('Idempotency-Key', 'change-2501').expect(201)).body
      .movements[0];
    const removed = await ctx
      .http()
      .delete(`${base}/reports/till-movements/${original.id}`)
      .set(owner.auth)
      .expect(200);
    expect(removed.body).toMatchObject({ expectedCashGrosze: 0, movements: [] });
    expect((await till(addDays(DAY, 1)).expect(200)).body.unclosedDay).toBeNull();
    expect(await ctx.prisma.tillMovement.findUnique({ where: { id: original.id } })).toMatchObject({
      amountGrosze: 2501,
      removedByUserId: owner.userId,
      removedAt: expect.any(Date),
    });
    await close({ date: DAY, countedCashGrosze: 0 }).expect(200);
    const report = await ctx
      .http()
      .get(`${base}/reports`)
      .set(owner.auth)
      .query({ from: DAY, to: DAY })
      .expect(200);
    expect(report.body.tillCloses.days).toMatchObject([{ cashInGrosze: 0, expectedCashGrosze: 0 }]);
    expect((await history().expect(200)).body.removedMovements).toEqual([
      {
        before: original,
        after: null,
        removedByName: 'Anna Właścicielka',
        removedAt: expect.any(String),
      },
    ]);
  });
});

describe('till close (task 232)', () => {
  it('puts the counted cash beside what the cash visits of the day brought', async () => {
    await walkIn(at(10), { paid: true, paymentMethod: 'cash' });
    await walkIn(at(11), { paid: true, paymentMethod: 'cash' });
    await walkIn(at(12), { paid: true, paymentMethod: 'card' });
    await walkIn(at(13)); // came, not paid yet

    const before = await till().expect(200);
    const parsed = registeredResponseSchema('TillClose').safeParse(before.body);
    expect(parsed.error?.issues ?? []).toEqual([]);
    expect(before.body).toMatchObject({ date: DAY, expectedCashGrosze: 16_000, close: null });

    const closed = await close({
      date: DAY,
      countedCashGrosze: 15_000,
      note: ' Wydano resztę ',
    }).expect(200);
    expect(closed.body.close).toMatchObject({
      countedCashGrosze: 15_000,
      expectedCashGrosze: 16_000,
      differenceGrosze: -1000,
      note: 'Wydano resztę',
      closedByName: 'Anna Właścicielka',
    });
    expect((await till().expect(200)).body.close.differenceGrosze).toBe(-1000);

    // Counting again replaces the note; one row per day.
    const again = await close({ date: DAY, countedCashGrosze: 16_500 }).expect(200);
    expect(again.body.close).toMatchObject({ differenceGrosze: 500, note: null });
    expect(await ctx.prisma.tillClose.count({ where: { locationId } })).toBe(1);

    // Another day has nothing yet.
    const otherDay = addDays(DAY, -4);
    expect((await till(otherDay).expect(200)).body).toMatchObject({
      expectedCashGrosze: 0,
      close: null,
    });
  });

  it.each(['first count', 'recount'])(
    'accepts only one concurrent %s from two managers',
    async (scenario) => {
      const managers: SignedInUser[] = [];
      for (const name of ['Marek', 'Ewa']) {
        const manager = await signUp(ctx, `${name.toLowerCase()}@example.com`, name);
        await ctx.prisma.membership.create({
          data: {
            userId: manager.userId,
            organizationId: orgId,
            role: 'manager',
            locations: { create: [{ locationId }] },
          },
        });
        managers.push(manager);
      }
      if (scenario === 'recount') await close({ date: DAY, countedCashGrosze: 100 }).expect(200);
      const seen = (await till().expect(200)).body.close;
      const expectedClosedAt = seen?.closedAt ?? null;
      const counts = [
        { countedCashGrosze: 1200, note: 'Marek' },
        { countedCashGrosze: 1500, note: 'Ewa' },
      ];
      const results = await Promise.all(
        managers.map((manager, i) =>
          close({ date: DAY, expectedClosedAt, ...counts[i] }, manager.auth),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expectError(results.find((r) => r.status === 409)!.body, 'VERSION_CONFLICT');
      const winner = results.findIndex((r) => r.status === 200);
      const saved = results[winner]!.body.close;
      expect(saved).toMatchObject(counts[winner]!);
      expect(saved.closedAt).not.toBe(expectedClosedAt);
      expect((await history().expect(200)).body.closes).toEqual([
        ...(seen ? [{ before: null, after: seen }] : []),
        { before: seen, after: saved },
      ]);
      expect(await ctx.prisma.tillClose.findMany({ where: { locationId } })).toMatchObject([
        {
          ...counts[winner],
          date: new Date(DAY),
          closedByUserId: managers[winner]!.userId,
          closedAt: new Date(saved.closedAt),
        },
      ]);
    },
  );

  it('rejects malformed timestamps and stale versions for an open till', async () => {
    const input = { date: DAY, countedCashGrosze: 100 };
    await close({ ...input, expectedClosedAt: 'bad' }).expect(400);
    const stale = await close({ ...input, expectedClosedAt: at(22) }).expect(409);
    expectError(stale.body, 'VERSION_CONFLICT');
    expect(await ctx.prisma.tillClose.count({ where: { locationId } })).toBe(0);
  });

  it('refuses a day that has not started and wrong amounts', async () => {
    const tomorrow = addDays(DAY, 3);
    expectError(
      (await close({ date: tomorrow, countedCashGrosze: 100 }).expect(409)).body,
      'DAY_NOT_STARTED',
    );
    for (const countedCashGrosze of [-1, 10.5, '100', 100_000_001]) {
      expectError(
        (await close({ date: DAY, countedCashGrosze }).expect(400)).body,
        'VALIDATION_ERROR',
      );
    }
    expectError(
      (await close({ date: '2026-02-30', countedCashGrosze: 100 }).expect(400)).body,
      'VALIDATION_ERROR',
    );
    expect(await ctx.prisma.tillClose.count()).toBe(0);
  });

  it('only owners and managers; other salons do not exist', async () => {
    expectError((await till(DAY, kasia.auth).expect(403)).body, 'FORBIDDEN');
    expectError(
      (await close({ date: DAY, countedCashGrosze: 100 }, kasia.auth).expect(403)).body,
      'FORBIDDEN',
    );

    const manager = await signUp(ctx, 'manager@example.com', 'Marek');
    await ctx.prisma.membership.create({
      data: {
        userId: manager.userId,
        organizationId: orgId,
        role: 'manager',
        locations: { create: [{ locationId }] },
      },
    });
    const res = await close({ date: DAY, countedCashGrosze: 100 }, manager.auth).expect(200);
    expect(res.body.close).toMatchObject({ closedByName: 'Marek', differenceGrosze: 100 });

    const stranger = await signUp(ctx, 'stranger@example.com');
    const other = await createOrgWithLocation(ctx, stranger, 'Other');
    await ctx
      .http()
      .put(`/v1/organizations/${other.orgId}/locations/${locationId}/reports/till-close`)
      .set(stranger.auth)
      .send({ date: DAY, countedCashGrosze: 1, expectedClosedAt: null })
      .expect(404);
    expect((await till().expect(200)).body.close).toEqual(res.body.close);
    await ctx
      .http()
      .put(`/v1/organizations/${other.orgId}/locations/${locationId}/reports/till-close`)
      .set(stranger.auth)
      .send({ date: DAY, countedCashGrosze: 1 })
      .expect(404);
    await ctx
      .http()
      .get(`/v1/organizations/${orgId}/locations/${locationId}/reports/till-close`)
      .query({ date: DAY })
      .set(stranger.auth)
      .expect((r) => expect([403, 404]).toContain(r.status));
    expect((await till().expect(200)).body.close.countedCashGrosze).toBe(100);
  });

  it("the report lists the counted days of the period; not in a specialist's own report (tasks 233, 237, 553)", async () => {
    await walkIn(at(10), { paid: true, paymentMethod: 'cash' });
    // Task 553: a BLIK visit that day — "Bez gotówki", not in the till.
    await walkIn(at(12), { paid: true, paymentMethod: 'blik' });
    // Task 237: cash put in and taken out that day is shown beside the close.
    for (const [kind, amountGrosze] of [
      ['in', 5000],
      ['out', 1500],
      ['out', 3500],
    ] as const) {
      await ctx
        .http()
        .post(`${base}/reports/till-movements`)
        .set('Idempotency-Key', randomUUID())
        .set(owner.auth)
        .send({ date: DAY, kind, amountGrosze, note: 'Ruch' })
        .expect(201);
    }
    await close({ date: DAY, countedCashGrosze: 7000 }).expect(200);
    const earlier = addDays(DAY, -2);
    await close({ date: earlier, countedCashGrosze: 500 }).expect(200);

    const report = (
      await ctx
        .http()
        .get(`${base}/reports`)
        .query({ from: addDays(DAY, -6), to: DAY })
        .set(owner.auth)
        .expect(200)
    ).body;
    const parsed = registeredResponseSchema('SalonReport').safeParse(report);
    expect(parsed.error?.issues ?? []).toEqual([]);
    expect(report.tillCloses).toEqual({
      days: [
        {
          date: earlier,
          expectedCashGrosze: 0,
          countedCashGrosze: 500,
          differenceGrosze: 500,
          cashInGrosze: 0,
          cashOutGrosze: 0,
          nonCashGrosze: 0,
        },
        {
          date: DAY,
          expectedCashGrosze: 8000,
          countedCashGrosze: 7000,
          differenceGrosze: -1000,
          cashInGrosze: 5000,
          cashOutGrosze: 5000,
          nonCashGrosze: 8000,
        },
      ],
      differenceGrosze: -500,
    });
    // Outside the period — not listed.
    const before = (
      await ctx
        .http()
        .get(`${base}/reports`)
        .query({ from: addDays(DAY, -30), to: addDays(DAY, -3) })
        .set(owner.auth)
        .expect(200)
    ).body;
    expect(before.tillCloses).toEqual({ days: [], differenceGrosze: 0 });

    const own = (
      await ctx
        .http()
        .get(`${base}/reports`)
        .query({ from: addDays(DAY, -6), to: DAY })
        .set(kasia.auth)
        .expect(200)
    ).body;
    expect(own.scope).toBe('own');
    expect(own.tillCloses).toEqual({ days: [], differenceGrosze: 0 });
  });
});

describe('cash put into or taken out of the till (task 236)', () => {
  const move = (body: Record<string, unknown>, auth = owner.auth) =>
    ctx
      .http()
      .post(`${base}/reports/till-movements`)
      .set('Idempotency-Key', randomUUID())
      .set(auth)
      .send(body);

  it("includes movements posted after reading yesterday's close in the salon time zone", async () => {
    await close({ date: DAY, countedCashGrosze: 0, expectedClosedAt: null }).expect(200);
    const seen = (await till().expect(200)).body.close;
    await move({ date: DAY, kind: 'in', amountGrosze: 1500, note: 'Reszta' }).expect(201);
    await move({ date: DAY, kind: 'out', amountGrosze: 200, note: 'Poczta' }).expect(201);
    const result = await close({
      date: DAY,
      countedCashGrosze: 1300,
      expectedClosedAt: seen.closedAt,
    }).expect(200);
    expect(result.body).toMatchObject({
      date: DAY,
      close: { expectedCashGrosze: 1300, differenceGrosze: 0 },
    });
    expect((await till(addDays(DAY, 1)).expect(200)).body.close).toBeNull();
  });

  it.each(['in', 'out'])('records a retried %s movement once, even in parallel', async (kind) => {
    const body = { date: DAY, kind, amountGrosze: 2501, note: 'Reszta' };
    const key = 'movement-123';
    const submit = () => move(body).set('Idempotency-Key', key).expect(201);
    const [first, retry] = await Promise.all([submit(), submit()]);
    expect(await ctx.prisma.tillMovement.count({ where: { locationId } })).toBe(1);
    expect(first.body.movements).toEqual(retry.body.movements);
    expect(retry.body.expectedCashGrosze).toBe(kind === 'in' ? 2501 : -2501);

    await move(body, kasia.auth).set('Idempotency-Key', key).expect(403);
    await move(body).set('Idempotency-Key', 'bad').expect(400);
    const conflict = await move({ ...body, amountGrosze: 1 })
      .set('Idempotency-Key', key)
      .expect(422);
    expectError(conflict.body, 'IDEMPOTENCY_KEY_REUSED');
    await ctx
      .http()
      .delete(`${base}/reports/till-movements/${first.body.movements[0].id}`)
      .set(owner.auth)
      .expect(200);
    expect((await submit()).body.movements).toEqual([]);
    await move(body).set('Idempotency-Key', 'another-action').expect(201);
    await move(body).expect(201);
    expect(await ctx.prisma.tillMovement.count({ where: { locationId, removedAt: null } })).toBe(2);
    expect(await ctx.prisma.tillMovement.count({ where: { locationId } })).toBe(3);
  });

  it('keeps retry keys separate across salons and accepts a new action after expiry', async () => {
    const other = await createOrgWithLocation(ctx, owner, 'Second');
    const key = 'day-start-01';
    const body = { date: DAY, kind: 'in', amountGrosze: 2500, note: 'Reszta' };
    await move(body).set('Idempotency-Key', key).expect(201);
    const second = await ctx
      .http()
      .post(`/v1/organizations/${other.orgId}/locations/${other.locationId}/reports/till-movements`)
      .set(owner.auth)
      .set('Idempotency-Key', key)
      .send(body)
      .expect(201);
    expect(second.body.expectedCashGrosze).toBe(2500);
    await ctx.prisma.idempotencyKey.updateMany({
      where: { key },
      data: { expiresAt: new Date(0) },
    });
    const next = await move({ ...body, amountGrosze: 300 })
      .set('Idempotency-Key', key)
      .expect(201);
    expect(next.body.expectedCashGrosze).toBe(2800);
  });

  it('reports an already removed movement when two phones delete it together', async () => {
    const result = await move({ date: DAY, kind: 'in', amountGrosze: 2000, note: 'Reszta' }).expect(
      201,
    );
    const id = result.body.movements[0].id;
    const remove = () => ctx.http().delete(`${base}/reports/till-movements/${id}`).set(owner.auth);
    let requests!: Promise<{ status: number }[]>;
    await ctx.prisma.$transaction(async (tx) => {
      // Hold both deletes until both requests have read the movement.
      await tx.$queryRaw`SELECT id FROM till_movement WHERE id = ${id}::uuid FOR UPDATE`;
      requests = Promise.all([remove(), remove()]);
      await expect
        .poll(
          async () =>
            (
              await ctx.prisma.$queryRaw<unknown[]>`
                SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
                  AND wait_event_type = 'Lock' AND query ILIKE '%till_movement%'`
            ).length,
          { timeout: 3000 },
        )
        .toBe(2);
    });
    expect((await requests).map((r) => r.status).sort()).toEqual([200, 404]);
    expect((await history().expect(200)).body.removedMovements).toMatchObject([
      { before: { id, amountGrosze: 2000 }, after: null },
    ]);
    expect((await till().expect(200)).body.expectedCashGrosze).toBe(0);
  });

  it('the till should hold the cash visits plus what was put in minus what was taken out', async () => {
    await walkIn(at(10), { paid: true, paymentMethod: 'cash' }); // 80,00

    const putIn = await move({
      date: DAY,
      kind: 'in',
      amountGrosze: 10_000,
      note: ' Reszta ',
    }).expect(201);
    const parsed = registeredResponseSchema('TillClose').safeParse(putIn.body);
    expect(parsed.error?.issues ?? []).toEqual([]);
    expect(putIn.body).toMatchObject({
      date: DAY,
      visitsCashGrosze: 8000,
      cashInGrosze: 10_000,
      cashOutGrosze: 0,
      expectedCashGrosze: 18_000,
      movements: [
        { kind: 'in', amountGrosze: 10_000, note: 'Reszta', createdByName: 'Anna Właścicielka' },
      ],
    });

    const takenOut = await move({
      date: DAY,
      kind: 'out',
      amountGrosze: 4000,
      note: 'Ręczniki',
    }).expect(201);
    expect(takenOut.body).toMatchObject({ cashOutGrosze: 4000, expectedCashGrosze: 14_000 });
    expect(takenOut.body.movements.map((m: { note: string }) => m.note)).toEqual([
      'Reszta',
      'Ręczniki',
    ]);

    // Closing the till compares with the visits plus "in" minus "out".
    const closed = await close({ date: DAY, countedCashGrosze: 14_000 }).expect(200);
    expect(closed.body.close).toMatchObject({ expectedCashGrosze: 14_000, differenceGrosze: 0 });

    // Removing a movement noted by mistake; the close keeps what was expected when counted.
    const towels = takenOut.body.movements[1].id;
    const removed = await ctx
      .http()
      .delete(`${base}/reports/till-movements/${towels}`)
      .set(owner.auth)
      .expect(200);
    expect(removed.body).toMatchObject({ date: DAY, cashOutGrosze: 0, expectedCashGrosze: 18_000 });
    expect(removed.body.close.expectedCashGrosze).toBe(14_000);
    await ctx.http().delete(`${base}/reports/till-movements/${towels}`).set(owner.auth).expect(404);

    // Another day has its own movements.
    expect((await till(addDays(DAY, -1)).expect(200)).body).toMatchObject({
      movements: [],
      cashInGrosze: 0,
    });
  });

  it('refuses a day that has not started, wrong amounts and an empty reason', async () => {
    expectError(
      (await move({ date: addDays(DAY, 3), kind: 'in', amountGrosze: 100, note: 'x' }).expect(409))
        .body,
      'DAY_NOT_STARTED',
    );
    for (const body of [
      { amountGrosze: 0 },
      { amountGrosze: -100 },
      { amountGrosze: 10.5 },
      { amountGrosze: 100_000_001 },
      { kind: 'other' },
      { note: '   ' },
      { note: 'x'.repeat(201) },
    ]) {
      expectError(
        (
          await move({ date: DAY, kind: 'out', amountGrosze: 100, note: 'Kawa', ...body }).expect(
            400,
          )
        ).body,
        'VALIDATION_ERROR',
      );
    }
    expect(await ctx.prisma.tillMovement.count()).toBe(0);
  });

  it('only owners and managers; another salon cannot remove a movement', async () => {
    const body = { date: DAY, kind: 'out', amountGrosze: 100, note: 'Kawa' };
    expectError((await move(body, kasia.auth).expect(403)).body, 'FORBIDDEN');
    const id = (await move(body).expect(201)).body.movements[0].id;
    expectError(
      (await ctx.http().delete(`${base}/reports/till-movements/${id}`).set(kasia.auth).expect(403))
        .body,
      'FORBIDDEN',
    );

    const stranger = await signUp(ctx, 'stranger@example.com');
    const other = await createOrgWithLocation(ctx, stranger, 'Other');
    await ctx
      .http()
      .delete(
        `/v1/organizations/${other.orgId}/locations/${other.locationId}/reports/till-movements/${id}`,
      )
      .set(stranger.auth)
      .expect(404);
    await ctx
      .http()
      .delete(`${base}/reports/till-movements/not-a-uuid`)
      .set(owner.auth)
      .expect(404);
    expect(await ctx.prisma.tillMovement.count()).toBe(1);
  });
});

describe('the till as a CSV cash journal (task 238)', () => {
  const csv = (q: Record<string, string> = {}, auth = owner.auth) =>
    ctx
      .http()
      .get(`${base}/reports/till-csv`)
      .query({ from: addDays(DAY, -3), to: DAY, ...q })
      .set(auth)
      .buffer(true)
      .parse((res, done) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (text += chunk));
        res.on('end', () => done(null, text));
      });

  it('every cash put in or taken out and every close of the period, oldest first', async () => {
    await walkIn(at(10), { paid: true, paymentMethod: 'cash' }); // 80,00
    // Task 553: a card visit — "Bez gotówki" of the close, not in the till.
    await walkIn(at(11), { paid: true, paymentMethod: 'card' });
    const move = (body: Record<string, unknown>) =>
      ctx
        .http()
        .post(`${base}/reports/till-movements`)
        .set('Idempotency-Key', randomUUID())
        .set(owner.auth)
        .send({ date: DAY, ...body })
        .expect(201);
    const mistake = await move({ kind: 'out', amountGrosze: 1234, note: 'Removed' });
    await ctx
      .http()
      .delete(`${base}/reports/till-movements/${mistake.body.movements[0].id}`)
      .set(owner.auth)
      .expect(200);
    await move({ kind: 'in', amountGrosze: 10_000, note: 'Reszta na początek' });
    await move({ kind: 'out', amountGrosze: 1550, note: '=Ręczniki; "Biedronka"' });
    await close({ date: DAY, countedCashGrosze: 15_000, note: 'Brak' }).expect(200);
    // An earlier day of the period, and one outside it.
    const earlier = addDays(DAY, -2);
    await move({ date: earlier, kind: 'out', amountGrosze: 500, note: 'Kawa' });
    await move({ date: addDays(DAY, -10), kind: 'out', amountGrosze: 700, note: 'Stare' });

    const res = await csv().expect(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(
      new RegExp(`^attachment; filename="till-.+-${addDays(DAY, -3)}-${DAY}\\.csv"$`),
    );
    const text = res.body as string;
    expect(text.startsWith('\uFEFF')).toBe(true);
    const lines = text.slice(1).trimEnd().split('\r\n');
    expect(lines[0]).toBe(
      'Data;Godzina;Rodzaj;Kwota;Powinno być;Różnica;Powód / notatka;Kto;Bez gotówki',
    );
    const rows = lines.slice(1).map((l) => l.replace(/;\d\d:\d\d;/, ';HH:MM;'));
    expect(rows).toEqual([
      `${earlier};HH:MM;Wypłata z kasy;5,00;;;Kawa;Anna Właścicielka;`,
      `${DAY};HH:MM;Wpłata do kasy;100,00;;;Reszta na początek;Anna Właścicielka;`,
      `${DAY};HH:MM;Wypłata z kasy;15,50;;;"'=Ręczniki; ""Biedronka""";Anna Właścicielka;`,
      `${DAY};HH:MM;Zamknięcie kasy;150,00;164,50;-14,50;Brak;Anna Właścicielka;80,00`,
    ]);

    const english = (await csv({ locale: 'en' }).expect(200)).body as string;
    expect(english).toContain(
      'Date;Time;Entry;Amount;Should be;Difference;Reason / note;By;Not in cash',
    );
    expect(english).toContain(';Till closed;150.00;164.50;-14.50;Brak;Anna Właścicielka;80.00');
    for (const locale of ['uk', 'ru']) {
      expect(((await csv({ locale }).expect(200)).body as string).split('\r\n')).toHaveLength(6);
    }
  });

  it('owners and managers only; a wrong period is refused', async () => {
    expectError(JSON.parse((await csv({}, kasia.auth).expect(403)).body as string), 'FORBIDDEN');
    await csv({ from: DAY, to: addDays(DAY, -1) }).expect(400);
    await csv({ locale: 'xx' }).expect(400);
    const empty = (await csv().expect(200)).body as string;
    expect(empty.slice(1).trimEnd().split('\r\n')).toHaveLength(1);

    const stranger = await signUp(ctx, 'stranger@example.com');
    const other = await createOrgWithLocation(ctx, stranger, 'Other');
    await ctx
      .http()
      .get(`/v1/organizations/${other.orgId}/locations/${locationId}/reports/till-csv`)
      .query({ from: DAY, to: DAY })
      .set(stranger.auth)
      .expect(404);
  });
});

describe('"Kasa nie została zamknięta" (task 239)', () => {
  const TODAY = addDays(DAY, 1);

  it('names the latest earlier day with cash whose till was not counted', async () => {
    // Nothing yet; a visit paid by card is not cash.
    expect((await till(TODAY).expect(200)).body.unclosedDay).toBeNull();
    await walkIn(at(9), { paid: true, paymentMethod: 'card' });
    expect((await till(TODAY).expect(200)).body.unclosedDay).toBeNull();

    await walkIn(at(10), { paid: true, paymentMethod: 'cash' });
    const today = await till(TODAY).expect(200);
    expect(registeredResponseSchema('TillClose').safeParse(today.body).error?.issues ?? []).toEqual(
      [],
    );
    expect(today.body.unclosedDay).toBe(DAY);
    // The day itself looks only at the days before it.
    expect((await till(DAY).expect(200)).body.unclosedDay).toBeNull();

    // Counted — the reminder goes away; an older day without a close is not brought back.
    await ctx
      .http()
      .post(`${base}/reports/till-movements`)
      .set('Idempotency-Key', randomUUID())
      .set(owner.auth)
      .send({ date: addDays(DAY, -3), kind: 'in', amountGrosze: 5000, note: 'Reszta' })
      .expect(201);
    await close({ date: DAY, countedCashGrosze: 8000 }).expect(200);
    expect((await till(TODAY).expect(200)).body.unclosedDay).toBeNull();
    // But the day after that older day still sees it.
    expect((await till(addDays(DAY, -2)).expect(200)).body.unclosedDay).toBe(addDays(DAY, -3));
    // Too long ago — not reminded any more.
    expect((await till(addDays(DAY, 16)).expect(200)).body.unclosedDay).toBeNull();
  });
});

describe('gift vouchers in the till (tasks 546–547)', () => {
  const vouchers = () => `${base}/gift-vouchers`;
  const sell = (body: Record<string, unknown>, auth = owner.auth) =>
    ctx.http().post(vouchers()).set(auth).send(body);

  it('separates mixed tender, a voucher, a card tip and a direct cash tip', async () => {
    const visit = (await walkIn(at(10))).body;
    const voucher = (await sell({ amountGrosze: 5000 }).expect(201)).body;
    await ctx
      .http()
      .post(`${vouchers()}/${voucher.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 5000, appointmentId: visit.id })
      .expect(200);
    await ctx
      .http()
      .post(`${base}/appointments/${visit.id}/payment`)
      .set(owner.auth)
      .send({
        version: visit.version,
        paid: true,
        checkout: {
          method: 'mixed',
          cashGrosze: 2000,
          tipGrosze: 101,
          payTipNow: false,
          totalGrosze: 3101,
        },
      })
      .expect(200);
    const cash = (await walkIn(at(11))).body;
    await ctx
      .http()
      .post(`${base}/appointments/${cash.id}/payment`)
      .set(owner.auth)
      .send({
        version: cash.version,
        paid: true,
        checkout: { method: 'cash', tipGrosze: 207, totalGrosze: 8207 },
      })
      .expect(200);
    expect((await till(DAY).expect(200)).body.expectedCashGrosze).toBe(0);
    expect((await till(addDays(DAY, 1)).expect(200)).body).toMatchObject({
      expectedCashGrosze: 10000,
      visitsProductsGrosze: 0,
      visitsVoucherGrosze: 5000,
      otherPayments: [{ method: 'card', totalGrosze: 1101, productsGrosze: 0 }],
    });
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { settlementMode: 'required', countCash: true },
    });
    const day = await ctx
      .http()
      .get(`${base}/reports/settlement`)
      .query({ date: DAY })
      .set(owner.auth)
      .expect(200);
    expect(day.body).toMatchObject({
      servicesGrosze: 11000,
      staff: [{ cashGrosze: 10000, cardGrosze: 1000, tipsOutGrosze: 0 }],
    });
  });

  it('a cash visit paid partly with a voucher expects only the rest in the till', async () => {
    const visit = (await walkIn(at(10), { paid: true, paymentMethod: 'cash' })).body;
    await walkIn(at(11), { paid: true, paymentMethod: 'cash' });
    const card = (await walkIn(at(12), { paid: true, paymentMethod: 'card' })).body;
    const voucher = (await sell({ amountGrosze: 20_000 }).expect(201)).body;
    const pay = (appointmentId: string, amountGrosze: number) =>
      ctx
        .http()
        .post(`${vouchers()}/${voucher.id}/redeem`)
        .set(owner.auth)
        .send({ amountGrosze, appointmentId })
        .expect(200);
    await pay(visit.id, 5000);
    await pay(card.id, 8000); // a card visit is not cash anyway

    const res = await till().expect(200);
    expect(registeredResponseSchema('TillClose').safeParse(res.body).error?.issues ?? []).toEqual(
      [],
    );
    expect(res.body).toMatchObject({
      visitsCashGrosze: 11_000, // 80,00 − 50,00 + 80,00
      visitsVoucherGrosze: 5000,
      vouchersCashGrosze: 0,
      expectedCashGrosze: 11_000,
    });

    // A voucher never pays more than is left for the visit (30,00): the rest stays on it.
    const second = await pay(visit.id, 4000);
    expect(second.body.voucher.balanceGrosze).toBe(4000);
    expect((await till().expect(200)).body).toMatchObject({
      visitsCashGrosze: 8000,
      visitsVoucherGrosze: 8000,
    });
    // Older payments could be more than the price: nothing in cash, never below zero.
    await ctx.prisma.giftVoucherUse.update({
      where: { id: second.body.uses[0].id },
      data: { amountGrosze: 4000 },
    });
    const over = await till().expect(200);
    expect(over.body).toMatchObject({ visitsCashGrosze: 8000, visitsVoucherGrosze: 8000 });

    // An undone payment is cash again (the newest payment is listed first).
    const uses = second.body.uses as { id: string; amountGrosze: number }[];
    await ctx
      .http()
      .post(`${vouchers()}/${voucher.id}/uses/${uses[0]!.id}/undo`)
      .set(owner.auth)
      .expect(200);
    const undone = await till().expect(200);
    expect(uses[0]!.amountGrosze).toBe(3000);
    expect(undone.body).toMatchObject({ visitsCashGrosze: 11_000, visitsVoucherGrosze: 5000 });
  });

  it('vouchers sold for cash go into the till of the day they were sold', async () => {
    const today = localToday(Date.now(), TZ);
    const cash = await sell({ amountGrosze: 10_000, paymentMethod: 'cash' }).expect(201);
    expect(cash.body.paymentMethod).toBe('cash');
    const card = await sell({ amountGrosze: 7000, paymentMethod: 'card' }).expect(201);
    expect(card.body.paymentMethod).toBe('card');
    const unknown = await sell({ amountGrosze: 3000 }).expect(201);
    expect(unknown.body.paymentMethod).toBeNull();
    await sell({ amountGrosze: 3000, paymentMethod: 'cheque' }).expect(400);
    const cancelled = (await sell({ amountGrosze: 4000, paymentMethod: 'cash' }).expect(201)).body;
    await ctx.http().post(`${vouchers()}/${cancelled.id}/cancel`).set(owner.auth).expect(200);

    const list = await ctx.http().get(vouchers()).set(owner.auth).expect(200);
    expect(
      Object.fromEntries(
        list.body.vouchers.map((v: { id: string; paymentMethod: string | null }) => [
          v.id,
          v.paymentMethod,
        ]),
      ),
    ).toMatchObject({ [cash.body.id]: 'cash', [card.body.id]: 'card', [unknown.body.id]: null });

    const res = await till(today).expect(200);
    expect(res.body).toMatchObject({
      vouchersCashGrosze: 14_000,
      cashOutGrosze: 4000,
      expectedCashGrosze: 10_000,
    });
    const closed = await close({ date: today, countedCashGrosze: 10_000 }).expect(200);
    expect(closed.body.close).toMatchObject({ expectedCashGrosze: 10_000, differenceGrosze: 0 });
    // Not on another day.
    expect((await till(DAY).expect(200)).body.vouchersCashGrosze).toBe(0);

    // A day with only a voucher sold for cash is a day with cash (task 239).
    await ctx.prisma.giftVoucher.update({
      where: { id: cash.body.id },
      data: { createdAt: new Date(zonedToInstant(DAY, 12 * 60, TZ)) },
    });
    expect((await till(today).expect(200)).body.unclosedDay).toBe(DAY);
    expect((await till(DAY).expect(200)).body.vouchersCashGrosze).toBe(10_000);
  });
});

describe('"Inne płatności" — what the day brought not in cash (task 552)', () => {
  const vouchers = () => `${base}/gift-vouchers`;
  const sell = (body: Record<string, unknown>) =>
    ctx.http().post(vouchers()).set(owner.auth).send(body);

  it('card, BLIK, transfer and other visits and vouchers of the day, by way of paying', async () => {
    // Nothing yet.
    expect((await till().expect(200)).body.otherPayments).toEqual([]);

    const card = (await walkIn(at(9), { paid: true, paymentMethod: 'card' })).body;
    await walkIn(at(10), { paid: true, paymentMethod: 'card' });
    await walkIn(at(11), { paid: true, paymentMethod: 'transfer' });
    await walkIn(at(12), { paid: true, paymentMethod: 'cash' }); // cash — not here
    await walkIn(at(13)); // not paid — not here

    // A card visit paid partly with a voucher: only the rest went through the terminal.
    const voucher = (await sell({ amountGrosze: 10_000 }).expect(201)).body;
    await ctx
      .http()
      .post(`${vouchers()}/${voucher.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 3000, appointmentId: card.id })
      .expect(200);

    const res = await till().expect(200);
    expect(registeredResponseSchema('TillClose').safeParse(res.body).error?.issues ?? []).toEqual(
      [],
    );
    expect(res.body.otherPayments).toEqual([
      {
        method: 'card',
        visits: 2,
        visitsGrosze: 13_000, // 80,00 − 30,00 + 80,00
        productsGrosze: 0,
        vouchers: 0,
        vouchersGrosze: 0,
        totalGrosze: 13_000,
      },
      {
        method: 'transfer',
        visits: 1,
        visitsGrosze: 8000,
        productsGrosze: 0,
        vouchers: 0,
        vouchersGrosze: 0,
        totalGrosze: 8000,
      },
    ]);
    // Cash stays where it was.
    expect(res.body.visitsCashGrosze).toBe(8000);
  });

  it('vouchers sold that day by card or BLIK; a same-day refund offsets the sale', async () => {
    const today = localToday(Date.now(), TZ);
    await sell({ amountGrosze: 15_000, paymentMethod: 'blik' }).expect(201);
    await sell({ amountGrosze: 5000, paymentMethod: 'blik' }).expect(201);
    await sell({ amountGrosze: 7000, paymentMethod: 'card' }).expect(201);
    await sell({ amountGrosze: 2000 }).expect(201); // not noted — not here
    const cancelled = (await sell({ amountGrosze: 4000, paymentMethod: 'card' }).expect(201)).body;
    await ctx.http().post(`${vouchers()}/${cancelled.id}/cancel`).set(owner.auth).expect(200);

    const res = await till(today).expect(200);
    expect(res.body.otherPayments).toEqual([
      {
        method: 'card',
        visits: 0,
        visitsGrosze: 0,
        productsGrosze: 0,
        vouchers: 1, // the one cancelled the same day was never sold
        vouchersGrosze: 7000,
        totalGrosze: 7000,
      },
      {
        method: 'blik',
        visits: 0,
        visitsGrosze: 0,
        productsGrosze: 0,
        vouchers: 2,
        vouchersGrosze: 20_000,
        totalGrosze: 20_000,
      },
    ]);
    // Not on another day.
    expect((await till(DAY).expect(200)).body.otherPayments).toEqual([]);
  });

  it('"Sprawdzono z terminalem i kontem" is kept with the close; counting again replaces it (task 554)', async () => {
    await walkIn(at(10), { paid: true, paymentMethod: 'card' });
    const before = (await till().expect(200)).body;
    expect(before.close).toBeNull();

    const checked = (
      await close({ date: DAY, countedCashGrosze: 0, nonCashChecked: true }).expect(200)
    ).body;
    expect(registeredResponseSchema('TillClose').safeParse(checked).error?.issues ?? []).toEqual(
      [],
    );
    expect(checked.close).toMatchObject({ countedCashGrosze: 0, nonCashChecked: true });
    expect((await till().expect(200)).body.close.nonCashChecked).toBe(true);

    // Counted again without the mark — not checked any more.
    const again = (await close({ date: DAY, countedCashGrosze: 0 }).expect(200)).body;
    expect(again.close.nonCashChecked).toBe(false);
    await close({ date: DAY, countedCashGrosze: 0, nonCashChecked: 'yes' }).expect(400);
  });
});

describe('products sold at the visits are in the till of their way of paying (task 615)', () => {
  const product = async (name: string, priceGrosze: number) =>
    (
      await ctx
        .http()
        .post(`${base}/products`)
        .set(owner.auth)
        .send({ name, priceGrosze })
        .expect(201)
    ).body.id as string;
  const sell = (visitId: string, productId: string, quantity = 1) =>
    ctx
      .http()
      .post(`${base}/appointments/${visitId}/products`)
      .set(owner.auth)
      .send({ productId, quantity })
      .expect(201);

  it('a cash visit with products: the till expects the products too; a card one — "Bez gotówki"', async () => {
    const pomade = await product('Pomada', 4500);
    const shampoo = await product('Szampon', 3000);
    const cash = (await walkIn(at(9), { paid: true, paymentMethod: 'cash' })).body;
    const card = (await walkIn(at(10), { paid: true, paymentMethod: 'card' })).body;
    const unpaid = (await walkIn(at(11))).body;
    await sell(cash.id, pomade, 2);
    await sell(card.id, shampoo);
    await sell(unpaid.id, shampoo); // not paid — in no till

    const res = await till().expect(200);
    expect(registeredResponseSchema('TillClose').safeParse(res.body).error?.issues ?? []).toEqual(
      [],
    );
    expect(res.body).toMatchObject({
      visitsCashGrosze: 17_000, // 80,00 + 2 × 45,00
      visitsProductsGrosze: 9000,
      expectedCashGrosze: 17_000,
    });
    expect(res.body.otherPayments).toEqual([
      {
        method: 'card',
        visits: 1,
        visitsGrosze: 11_000, // 80,00 + 30,00
        productsGrosze: 3000,
        vouchers: 0,
        vouchersGrosze: 0,
        totalGrosze: 11_000,
      },
    ]);

    // The counted cash with the products matches — no "surplus" of what the products brought.
    const closed = (await close({ date: DAY, countedCashGrosze: 17_000 }).expect(200)).body;
    expect(closed.close.differenceGrosze).toBe(0);
  });

  it('a gift voucher pays the service, the products are still paid in cash', async () => {
    const pomade = await product('Pomada', 4500);
    const visit = (await walkIn(at(9), { paid: true, paymentMethod: 'cash' })).body;
    await sell(visit.id, pomade);
    const voucher = (
      await ctx.http().post(`${base}/gift-vouchers`).set(owner.auth).send({ amountGrosze: 20_000 })
    ).body;
    await ctx
      .http()
      .post(`${base}/gift-vouchers/${voucher.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 8000, appointmentId: visit.id })
      .expect(200);
    expect((await till().expect(200)).body).toMatchObject({
      visitsCashGrosze: 4500,
      visitsVoucherGrosze: 8000,
      visitsProductsGrosze: 4500,
    });
  });

  it('a "came" visit with products is not marked "Nie przyszedł" until they are removed (task 615b)', async () => {
    const pomade = await product('Pomada', 4500);
    const visit = (await walkIn(at(9), { paid: true, paymentMethod: 'cash' })).body;
    const sale = (await sell(visit.id, pomade)).body.sales[0].id as string;
    const status = (version: number) =>
      ctx
        .http()
        .post(`${base}/appointments/${visit.id}/status`)
        .set(owner.auth)
        .send({ version, status: 'no_show' });
    const current = async () =>
      (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } })).version;
    expectError((await status(await current()).expect(409)).body, 'HAS_PRODUCT_SALES');
    // Nothing changed: still "came", paid, the pomade in the till.
    expect(
      await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } }),
    ).toMatchObject({ status: 'completed', paymentMethod: 'cash' });
    expect((await till().expect(200)).body.visitsProductsGrosze).toBe(4500);

    await ctx
      .http()
      .delete(`${base}/appointments/${visit.id}/products/${sale}`)
      .set(owner.auth)
      .expect(200);
    await status(await current()).expect(200);
    expect((await till().expect(200)).body).toMatchObject({
      visitsCashGrosze: 0,
      visitsProductsGrosze: 0,
    });
  });
});

describe('day summary', () => {
  const summary = (auth = owner.auth) =>
    ctx
      .http()
      .get(base + '/reports/day-summary')
      .query({ date: DAY })
      .set(auth);

  it('reconciles paid visit receipts, cashless tender and tips to the grosz within the salon day', async () => {
    const second = (
      await ctx
        .http()
        .post(base + '/staff')
        .set(owner.auth)
        .send({ displayName: 'Ola', serviceIds: [haircutId] })
        .expect(201)
    ).body;
    const visit = (await walkIn(at(10), { paid: true, paymentMethod: 'cash' })).body;
    await walkIn(at(11), { staffId: second.id, paid: true, paymentMethod: 'blik' });
    await ctx.prisma.appointment.update({
      where: { id: visit.id },
      data: {
        priceGrosze: 8057,
        discountGrosze: 56,
        tipGrosze: 109,
        bonusServiceGrosze: 123,
        bonusProductGrosze: 23,
        productSales: { create: { locationId, name: 'Wax', quantity: 2, unitPriceGrosze: 501 } },
        startAt: new Date(at(0)),
        endAt: new Date(at(1)),
        blockedUntil: new Date(at(1)),
      },
    });
    const voucher = await ctx.prisma.giftVoucher.create({
      data: { locationId, code: 'JX123456', amountGrosze: 1000, balanceGrosze: 667 },
    });
    await ctx.prisma.giftVoucherUse.createMany({
      data: [
        { voucherId: voucher.id, appointmentId: visit.id, amountGrosze: 333 },
        { voucherId: voucher.id, appointmentId: visit.id, amountGrosze: 222, undoneAt: new Date() },
      ],
    });
    for (const [index, status] of (['cancelled', 'no_show', 'completed'] as const).entries()) {
      const row = (await walkIn(at(13 + index), { paid: true, paymentMethod: 'cash' })).body;
      await ctx.prisma.appointment.update({
        where: { id: row.id },
        data: status === 'completed' ? { paidAt: null } : { status },
      });
    }
    const before = (await walkIn(at(17), { paid: true, paymentMethod: 'cash' })).body;
    const midnight = new Date(at(0)).getTime();
    await ctx.prisma.appointment.update({
      where: { id: before.id },
      data: {
        startAt: new Date(midnight - 3600000),
        paidAt: new Date(midnight - 1800000),
        endAt: new Date(midnight - 1800000),
        blockedUntil: new Date(midnight - 1800000),
      },
    });
    const report = (await summary().expect(200)).body;
    expect(registeredResponseSchema('DaySummary').safeParse(report).success).toBe(true);
    expect(report.staff).toMatchObject([
      {
        name: 'Kasia',
        services: [{ name: 'Strzyżenie', quantity: 1, amountGrosze: 8001 }],
        productsQuantity: 2,
        productsGrosze: 1002,
        tipsGrosze: 109,
        totalGrosze: 8524,
      },
      { name: 'Ola', totalGrosze: 8000 },
    ]);
    expect(report.payments).toEqual(
      expect.arrayContaining([
        { method: 'cash', amountGrosze: 8524 },
        { method: 'blik', amountGrosze: 8000 },
        { method: 'voucher', amountGrosze: 333 },
        { method: 'bonus', amountGrosze: 146 },
      ]),
    );
    const drawer = (await till().expect(200)).body;
    expect(report.totalGrosze).toBe(
      drawer.expectedCashGrosze + drawer.otherPayments[0].visitsGrosze,
    );
    const mine = (await summary(kasia.auth).expect(200)).body;
    expect(mine.staff).toEqual([report.staff[0]]);
    expect(mine.totalGrosze).toBe(8524);
    expect(mine.payments).not.toContainEqual({ method: 'blik', amountGrosze: 8000 });
    await ctx.prisma.membership.updateMany({
      where: { userId: kasia.userId },
      data: { permissionOverrides: { viewOwnEarnings: false } },
    });
    await summary(kasia.auth).expect(403);
  });

  it('commission, payout and "Zostaje w salonie" per specialist (RP 08.12)', async () => {
    const ola = (
      await ctx
        .http()
        .post(base + '/staff')
        .set(owner.auth)
        .send({ displayName: 'Ola', serviceIds: [haircutId] })
        .expect(201)
    ).body;
    await ctx.prisma.staffMember.update({
      where: { id: kasiaStaffId },
      data: { commissionPermille: 455 },
    });
    // Kasia: 80 zł with a 0,55 zł discount and a 5 zł tip, a 45 zł pomade; and 80 zł more.
    const first = (await walkIn(at(10), { paid: true, paymentMethod: 'cash' })).body;
    await walkIn(at(11), { paid: true, paymentMethod: 'card' });
    await ctx.prisma.appointment.update({
      where: { id: first.id },
      data: {
        discountGrosze: 55,
        tipGrosze: 500,
        productSales: {
          create: { locationId, name: 'Pomada', quantity: 1, unitPriceGrosze: 4500 },
        },
      },
    });
    // Ola: no commission set, a 2 zł tip.
    const second = (await walkIn(at(12), { staffId: ola.id, paid: true, paymentMethod: 'blik' }))
      .body;
    await ctx.prisma.appointment.update({ where: { id: second.id }, data: { tipGrosze: 200 } });

    const report = (await summary().expect(200)).body;
    expect(registeredResponseSchema('DaySummary').safeParse(report).error?.issues ?? []).toEqual(
      [],
    );
    // Kasia: services 79,45 + 80 = 159,45 zł × 45,5% = 72,54975 zł → 72,55 zł; + 5 zł tip.
    expect(report.staff).toMatchObject([
      {
        name: 'Kasia',
        commissionPercent: 45.5,
        commissionGrosze: 7255,
        productCommissionPercent: 0,
        productCommissionGrosze: 0,
        tipsGrosze: 500,
        payoutGrosze: 7755,
      },
      {
        name: 'Ola',
        commissionPercent: null,
        commissionGrosze: 0,
        productCommissionPercent: 0,
        productCommissionGrosze: 0,
        tipsGrosze: 200,
        payoutGrosze: 200,
      },
    ]);
    // Services 159,45 + 80 + pomade 45 − commission 72,55 = 211,90 zł; tips not in it.
    expect(report.ownerShareGrosze).toBe(15945 + 8000 + 4500 - 7255);

    // Owner 08.12.2026: 10% on products — the 45 zł pomade gives Kasia 4,50 zł more.
    await ctx.prisma.staffMember.update({
      where: { id: kasiaStaffId },
      data: { productCommissionPermille: 100 },
    });
    const withProducts = (await summary().expect(200)).body;
    expect(withProducts.staff[0]).toMatchObject({
      productCommissionPercent: 10,
      productCommissionGrosze: 450,
      payoutGrosze: 7255 + 450 + 500,
    });
    expect(withProducts.ownerShareGrosze).toBe(15945 + 8000 + 4500 - 7255 - 450);

    // A specialist sees her own payout, not what stays in the salon.
    const mine = (await summary(kasia.auth).expect(200)).body;
    expect(mine.staff).toEqual([withProducts.staff[0]]);
    expect(mine.ownerShareGrosze).toBeNull();
  });
});

describe('N40 till days', () => {
  const today = addDays(DAY, 1);
  it('keeps revenue on the visit day and takes cash on the payment day', async () => {
    const visit = (await walkIn(at(10))).body;
    const saved = (await close({ date: DAY, countedCashGrosze: 0 }).expect(200)).body.close;
    await ctx
      .http()
      .post(`${base}/appointments/${visit.id}/payment`)
      .set(owner.auth)
      .send({ version: visit.version, paid: true, method: 'cash' })
      .expect(200);
    expect((await till().expect(200)).body).toMatchObject({ expectedCashGrosze: 0, close: saved });
    expect((await till(today).expect(200)).body).toMatchObject({
      expectedCashGrosze: 8000,
      unclosedDay: null,
    });
    expect((await till(addDays(today, 1)).expect(200)).body.unclosedDay).toBe(today);
    for (const date of [DAY, today]) {
      const summary = await ctx
        .http()
        .get(`${base}/reports/day-summary`)
        .query({ date })
        .set(owner.auth)
        .expect(200);
      expect(summary.body.totalGrosze).toBe(date === DAY ? 8000 : 0);
    }
  });

  it('offsets a card refund on the cancellation day without touching cash or the sale day', async () => {
    const vouchers = `${base}/gift-vouchers`;
    const { id } = (
      await ctx
        .http()
        .post(vouchers)
        .set(owner.auth)
        .send({ amountGrosze: 5001, paymentMethod: 'card' })
        .expect(201)
    ).body;
    await ctx.prisma.giftVoucher.update({ where: { id }, data: { createdAt: new Date(at(23)) } });
    await ctx.http().post(`${vouchers}/${id}/cancel`).set(owner.auth).expect(200);
    for (const date of [DAY, today]) {
      expect((await till(date).expect(200)).body).toMatchObject({
        expectedCashGrosze: 0,
        cashOutGrosze: 0,
        movements: [],
        otherPayments: [{ method: 'card', totalGrosze: date === DAY ? 5001 : -5001 }],
      });
    }
  });

  it('keeps the cash sale and records one protected payout of the unused balance on cancellation', async () => {
    const vouchers = `${base}/gift-vouchers`;
    const { id } = (
      await ctx
        .http()
        .post(vouchers)
        .set(owner.auth)
        .send({ amountGrosze: 12345, paymentMethod: 'cash' })
        .expect(201)
    ).body;
    await ctx.prisma.giftVoucher.update({ where: { id }, data: { createdAt: new Date(at(23)) } });
    const saved = (await close({ date: DAY, countedCashGrosze: 12345 }).expect(200)).body.close;
    await ctx
      .http()
      .post(`${vouchers}/${id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 2345 })
      .expect(200);
    const cancel = () => ctx.http().post(`${vouchers}/${id}/cancel`).set(owner.auth).expect(200);
    await Promise.all([cancel(), cancel()]);
    await cancel();
    expect((await till().expect(200)).body).toMatchObject({
      expectedCashGrosze: 12345,
      close: saved,
    });
    const drawer = (await till(today).expect(200)).body;
    expect(drawer).toMatchObject({
      cashOutGrosze: 10000,
      expectedCashGrosze: -10000,
      movements: [{ kind: 'out', amountGrosze: 10000, voucherRefund: true }],
    });
    await ctx
      .http()
      .delete(`${base}/reports/till-movements/${drawer.movements[0].id}`)
      .set(owner.auth)
      .expect(404);
    expect((await till(addDays(today, 1)).expect(200)).body.unclosedDay).toBe(today);
  });
});
