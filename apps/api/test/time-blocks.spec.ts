import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AutoCompleteService } from '../src/booking/auto-complete.service';
import { TimeBlocksService } from '../src/booking/time-blocks.service';
import type { AppException } from '../src/common/app-exception';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const TZ = 'Europe/Warsaw';

let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let locationId: string;
let slug: string;
let base: string;
let serviceId: string;
let kasiaId: string;
let olaId: string;
let day: string;

const at = (hh: number, mm = 0): string =>
  new Date(zonedToInstant(day, hh * 60 + mm, TZ)).toISOString();

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, 'Barber'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 45, bufferMinutes: 15, priceGrosze: 8000 })
      .expect(201)
  ).body.id;
  const ids: string[] = [];
  for (const name of ['Kasia', 'Ola']) {
    const staff = await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: name, serviceIds: [serviceId] })
      .expect(201);
    await ctx
      .http()
      .put(`${base}/staff/${staff.body.id}/working-hours`)
      .set(owner.auth)
      .send({
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '09:00', end: '18:00' }],
        })),
      })
      .expect(200);
    ids.push(staff.body.id);
  }
  [kasiaId, olaId] = ids as [string, string];
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  day = addDays(localToday(Date.now(), TZ), 3);
});

// ── Helpers ───────────────────────────────────────────

const block = (staffId: string | null, from: number, to: number, auth = owner.auth) =>
  ctx
    .http()
    .post(`${base}/time-blocks`)
    .set(auth)
    .send({ staffId, start: at(from), end: at(to), reason: 'Szkolenie' });

const hold = (staffId: string, hh: number, mm = 0) =>
  ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ serviceId, staffId, start: at(hh, mm) });

const manual = (staffId: string, hh: number, extra: object = {}) =>
  ctx
    .http()
    .post(`${base}/appointments`)
    .set(owner.auth)
    .send({
      serviceId,
      staffId,
      start: at(hh),
      customer: { name: 'Jan', phone: '+48600000001' },
      ...extra,
    });

const freeTimes = async (staffId: string) =>
  (
    await ctx
      .http()
      .get(`/v1/public/locations/${slug}/availability`)
      .query({ serviceId, staffId, from: day, to: day })
      .expect(200)
  ).body.slots.map((s: { time: string }) => s.time) as string[];

// ── Tests ─────────────────────────────────────────────

describe('a blocked time is not bookable', () => {
  it('one staff member: no slots, online hold refused, salon booking refused', async () => {
    const res = await block(kasiaId, 12, 13).expect(201);
    expect(res.body).toMatchObject({ staffId: kasiaId, time: '12:00', reason: 'Szkolenie' });

    const kasia = await freeTimes(kasiaId);
    // 11:00 + 45 min + 15 min buffer ends at 12:00 → still fine; 11:15 would run into the block.
    expect(kasia).toContain('11:00');
    expect(kasia).not.toContain('11:15');
    expect(kasia).not.toContain('12:00');
    expect(kasia).toContain('13:00');
    expect(await freeTimes(olaId)).toContain('12:00');

    expectError((await hold(kasiaId, 12).expect(409)).body, 'SLOT_TAKEN');
    expectError((await manual(kasiaId, 12).expect(409)).body, 'OUTSIDE_WORKING_HOURS');
    expectError(
      (await manual(kasiaId, 12, { allowOutsideHours: true }).expect(409)).body,
      'SLOT_TAKEN',
    );
    await hold(olaId, 12).expect(201);
  });

  it('the whole location (no staff member): nobody is bookable', async () => {
    await block(null, 12, 14).expect(201);
    expect(await freeTimes(kasiaId)).not.toContain('12:00');
    expect(await freeTimes(olaId)).not.toContain('13:00');
    expectError((await hold(olaId, 13).expect(409)).body, 'SLOT_TAKEN');
  });

  it('moving an appointment onto a block is refused', async () => {
    await block(kasiaId, 12, 13).expect(201);
    const a = await manual(kasiaId, 10).expect(201);
    expectError(
      (
        await ctx
          .http()
          .post(`${base}/appointments/${a.body.id}/reschedule`)
          .set(owner.auth)
          .send({ version: 1, start: at(12), allowOutsideHours: true })
          .expect(409)
      ).body,
      'SLOT_TAKEN',
    );
  });
});

describe('a block never covers a live appointment', () => {
  it('refuses with the appointments in the way', async () => {
    const a = await manual(kasiaId, 12).expect(201);
    const res = await block(kasiaId, 11, 13).expect(409);
    expectError(res.body, 'APPOINTMENTS_IN_THE_WAY');
    expect(res.body.error.details).toEqual([{ path: 'appointmentId', message: a.body.id }]);
    // The appointment occupies 12:00–13:00 (45 min + 15 min buffer): from 13:00 is free.
    await block(kasiaId, 13, 14).expect(201);
    await block(null, 11, 13).expect(409);
    await block(olaId, 11, 13).expect(201);
  });

  it('an expired hold is not in the way', async () => {
    const h = await hold(kasiaId, 12).expect(201);
    await ctx.prisma
      .$executeRaw`UPDATE appointment SET hold_expires_at = now() - interval '1 second' WHERE id = ${h.body.holdId}::uuid`;
    await block(kasiaId, 12, 13).expect(201);
  });

  it('cancelled appointments are not in the way', async () => {
    const a = await manual(kasiaId, 12).expect(201);
    await ctx
      .http()
      .post(`${base}/appointments/${a.body.id}/cancel`)
      .set(owner.auth)
      .send({ version: 1, reason: 'Klient prosił' })
      .expect(200);
    await block(kasiaId, 12, 13).expect(201);
  });

  it('moving a block onto an appointment is refused; stale version → 409', async () => {
    await manual(kasiaId, 15).expect(201);
    const b = await block(kasiaId, 12, 13).expect(201);
    expectError(
      (
        await ctx
          .http()
          .patch(`${base}/time-blocks/${b.body.id}`)
          .set(owner.auth)
          .send({ version: 1, start: at(15), end: at(16) })
          .expect(409)
      ).body,
      'APPOINTMENTS_IN_THE_WAY',
    );
    await ctx
      .http()
      .patch(`${base}/time-blocks/${b.body.id}`)
      .set(owner.auth)
      .send({ version: 1, start: at(10), end: at(11), reason: 'Lunch' })
      .expect(200);
    expectError(
      (
        await ctx
          .http()
          .patch(`${base}/time-blocks/${b.body.id}`)
          .set(owner.auth)
          .send({ version: 1, reason: 'Stale' })
          .expect(409)
      ).body,
      'VERSION_CONFLICT',
    );
  });

  it('removing a block frees the time and hides it from the list', async () => {
    const b = await block(kasiaId, 12, 13).expect(201);
    await ctx.http().delete(`${base}/time-blocks/${b.body.id}`).set(owner.auth).expect(204);
    expect(await freeTimes(kasiaId)).toContain('12:00');
    const list = await ctx
      .http()
      .get(`${base}/time-blocks`)
      .query({ from: day, to: day })
      .set(owner.auth)
      .expect(200);
    expect(list.body).toEqual([]);
    await ctx.http().delete(`${base}/time-blocks/${b.body.id}`).set(owner.auth).expect(404);
  });

  it('rejects an end before the start and times off the 5-minute grid', async () => {
    await block(kasiaId, 13, 12).expect(400);
    await ctx
      .http()
      .post(`${base}/time-blocks`)
      .set(owner.auth)
      .send({ staffId: kasiaId, start: at(12, 3), end: at(13) })
      .expect(400);
  });
});

describe('simultaneous block and bookings', { timeout: 20_000 }, () => {
  beforeEach(() => {
    ctx.app.get(RateLimiterService).enabled = false;
  });

  it('accepts only one of a simultaneous break and salon booking', async () => {
    const results = await Promise.all([block(kasiaId, 12, 13), manual(kasiaId, 12)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('a block and 10 holds on the same time: never both', async () => {
    for (let round = 0; round < 3; round += 1) {
      const hh = 10 + round * 2;
      const results = await Promise.all([
        block(kasiaId, hh, hh + 1),
        ...Array.from({ length: 10 }, () => hold(kasiaId, hh)),
      ]);
      const [blockRes, ...holds] = results;
      const heldCount = holds.filter((r) => r.status === 201).length;
      if (blockRes!.status === 201) {
        expect(heldCount).toBe(0);
      } else {
        expectError(blockRes!.body, 'APPOINTMENTS_IN_THE_WAY');
        expect(heldCount).toBe(1);
      }
    }
  });

  it('a whole-location block and holds for two staff members: never both', async () => {
    const results = await Promise.all([
      block(null, 10, 11),
      ...Array.from({ length: 5 }, () => hold(kasiaId, 10)),
      ...Array.from({ length: 5 }, () => hold(olaId, 10)),
    ]);
    const [blockRes, ...holds] = results;
    const heldCount = holds.filter((r) => r.status === 201).length;
    if (blockRes!.status === 201) expect(heldCount).toBe(0);
    else expect(heldCount).toBeGreaterThan(0);
  });
});

describe('staff members and blocks', () => {
  let kasia: SignedInUser;
  let membershipId: string;

  beforeEach(async () => {
    kasia = await signUp(ctx, 'kasia@example.com');
    const membership = await ctx.prisma.membership.create({
      data: {
        userId: kasia.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    membershipId = membership.id;
    await ctx.prisma.staffMember.update({ where: { id: kasiaId }, data: { userId: kasia.userId } });
  });

  async function ownSeries() {
    await ctx
      .http()
      .put(`/v1/organizations/${orgId}/members/${membershipId}/permissions`)
      .set(owner.auth)
      .send({ version: 1, staffCategoryId: null, overrides: { blockOwnTime: true } })
      .expect(200);
    const { body } = await ctx
      .http()
      .post(`${base}/time-blocks/series`)
      .set(kasia.auth)
      .send({ staffId: kasiaId, start: at(12), end: at(13), weeks: 2 })
      .expect(201);
    return body;
  }

  it('cannot delete a series after one day was assigned to a colleague', async () => {
    const body = await ownSeries();
    await ctx
      .http()
      .patch(`${base}/time-blocks/${body.items[1].id}`)
      .set(owner.auth)
      .send({ version: 1, staffId: olaId })
      .expect(200);
    await ctx
      .http()
      .delete(`${base}/time-blocks/series/${body.seriesId}`)
      .set(kasia.auth)
      .expect(403);
    expect(
      await ctx.prisma.timeBlock.count({ where: { seriesId: body.seriesId, deletedAt: null } }),
    ).toBe(2);
  });

  it('never removes a day concurrently reassigned to a colleague', async () => {
    const body = await ownSeries();
    const [move, remove] = await Promise.all([
      ctx
        .http()
        .patch(`${base}/time-blocks/${body.items[1].id}`)
        .set(owner.auth)
        .send({ version: 1, staffId: olaId }),
      ctx.http().delete(`${base}/time-blocks/series/${body.seriesId}`).set(kasia.auth),
    ]);
    const active = await ctx.prisma.timeBlock.findMany({
      where: { seriesId: body.seriesId, deletedAt: null },
    });
    if (move.status === 200) {
      expect([403, 409]).toContain(remove.status);
      expect(active).toHaveLength(2);
      expect(active.map((row) => row.staffId)).toContain(olaId);
    } else {
      expect([404, 409]).toContain(move.status);
      expect(remove.status).toBe(204);
      expect(active).toEqual([]);
    }
  });

  it('by default may not block time', async () => {
    await block(kasiaId, 12, 13, kasia.auth).expect(403);
  });

  it('with blockOwnTime: only own time, never the whole location or a colleague', async () => {
    await ctx
      .http()
      .put(`/v1/organizations/${orgId}/members/${membershipId}/permissions`)
      .set(owner.auth)
      .send({ version: 1, staffCategoryId: null, overrides: { blockOwnTime: true } })
      .expect(200);
    await block(kasiaId, 12, 13, kasia.auth).expect(201);
    await block(olaId, 12, 13, kasia.auth).expect(403);
    await block(null, 14, 15, kasia.auth).expect(403);
  });

  it('sees everyone’s blocks; without viewAllAppointments only own and whole-location ones', async () => {
    await block(kasiaId, 10, 11).expect(201);
    await block(olaId, 10, 11).expect(201);
    await block(null, 16, 17).expect(201);
    const seen = async () => {
      const list = await ctx
        .http()
        .get(`${base}/time-blocks`)
        .query({ from: day, to: day })
        .set(kasia.auth)
        .expect(200);
      return list.body.map((b: { staffId: string | null }) => b.staffId);
    };
    const all = await seen();
    expect(all).toHaveLength(3);
    expect(all).toContain(olaId);
    await ctx.prisma.membership.update({
      where: { id: membershipId },
      data: { permissionOverrides: { viewAllAppointments: false } },
    });
    expect(await seen()).toEqual([kasiaId, null]);
  });
});

// ── Every week (launch task L4) ───────────────────────

describe('weekly blocks (the same time every week)', () => {
  const series = (body: object, auth = owner.auth) =>
    ctx.http().post(`${base}/time-blocks/series`).set(auth).send(body);
  const local = (date: string, hh: number) =>
    new Date(zonedToInstant(date, hh * 60, TZ)).toISOString();

  it('blocks the same local time for the given weeks and leaves weeks with visits free', async () => {
    // A visit in the second week, at the time the series would block.
    const week2 = addDays(day, 7);
    await ctx
      .http()
      .post(`${base}/appointments`)
      .set(owner.auth)
      .send({
        serviceId,
        staffId: kasiaId,
        start: local(week2, 12),
        customer: { name: 'Jan', phone: '+48600000001' },
      })
      .expect(201);

    const res = await series({
      staffId: kasiaId,
      start: local(day, 11),
      end: local(day, 14),
      reason: 'Booksy',
      weeks: 4,
    }).expect(201);
    expect(res.body.skippedDates).toEqual([week2]);
    expect(res.body.items.map((b: { date: string; time: string }) => [b.date, b.time])).toEqual([
      [day, '11:00'],
      [addDays(day, 14), '11:00'],
      [addDays(day, 21), '11:00'],
    ]);
    expect(new Set(res.body.items.map((b: { seriesId: string }) => b.seriesId))).toEqual(
      new Set([res.body.seriesId]),
    );

    // Clients cannot book Kasia in the blocked time of the third week.
    const third = addDays(day, 14);
    const free = await ctx
      .http()
      .get(`/v1/public/locations/${slug}/availability`)
      .query({ serviceId, staffId: kasiaId, from: third, to: third })
      .expect(200);
    const times = free.body.slots.map((s: { time: string }) => s.time);
    expect(times).toContain('10:00');
    expect(times).not.toContain('11:00');
    expect(times).not.toContain('13:00');
    expect(times).toContain('14:00');

    // Removing the series frees every week again.
    await ctx
      .http()
      .delete(`${base}/time-blocks/series/${res.body.seriesId}`)
      .set(owner.auth)
      .expect(204);
    const left = await ctx
      .http()
      .get(`${base}/time-blocks`)
      .query({ from: day, to: addDays(day, 28) })
      .set(owner.auth)
      .expect(200);
    expect(left.body).toEqual([]);
  });

  it.each(['2027-03-20', '2027-10-23'])(
    'preserves overnight duration across DST from %s',
    async (date) => {
      const { body } = await series({
        staffId: kasiaId,
        start: local(date, 23),
        end: local(addDays(date, 1), 4),
        weeks: 2,
      }).expect(201);
      expect(body.items).toHaveLength(2);
      for (const item of body.items) {
        expect(item.time).toBe('23:00');
        expect(Date.parse(item.end) - Date.parse(item.start)).toBe(5 * 3600000);
      }
    },
  );

  // The clocks change on Sundays 28 March 2027 (23 hours) and 31 October 2027 (25 hours).
  it.each(['2027-03-21', '2027-03-28', '2027-10-24', '2027-10-31'])(
    'a whole day every week stays the whole local day across DST from %s',
    async (date) => {
      const { body } = await series({
        staffId: kasiaId,
        start: local(date, 0),
        end: local(addDays(date, 1), 0),
        weeks: 2,
      }).expect(201);
      expect(body.items.map((b: { start: string; end: string }) => [b.start, b.end])).toEqual(
        [date, addDays(date, 7)].map((d) => [local(d, 0), local(addDays(d, 1), 0)]),
      );
    },
  );

  it.each(['2027-03-21', '2027-10-24'])(
    'a block within the day ends by the clock across DST from %s',
    async (date) => {
      const { body } = await series({
        staffId: kasiaId,
        start: local(date, 0),
        end: local(date, 12),
        weeks: 2,
      }).expect(201);
      expect(body.items[1].end).toBe(local(addDays(date, 7), 12));
    },
  );

  it('keeps the length of a block the spring change skips whole', async () => {
    const { body } = await series({
      staffId: kasiaId,
      start: local('2027-03-21', 2),
      end: local('2027-03-21', 3),
      weeks: 2,
    }).expect(201);
    const [, skipped] = body.items as { start: string; end: string }[];
    expect(Date.parse(skipped!.end) - Date.parse(skipped!.start)).toBe(3600000);
  });

  it('still refuses 25 hours on an ordinary day', async () => {
    const res = await series({
      staffId: kasiaId,
      start: local('2027-10-20', 0),
      end: local('2027-10-21', 1),
      weeks: 2,
    }).expect(400);
    expectError(res.body, 'VALIDATION_ERROR');
  });

  it('keeps the local time across the change to summer time', async () => {
    // Poland moves to summer time on Sunday 28 March 2027.
    const res = await series({
      staffId: null,
      start: local('2027-03-22', 10),
      end: local('2027-03-22', 12),
      weeks: 2,
    }).expect(201);
    const [winter, summer] = res.body.items as { start: string; time: string }[];
    expect([winter!.time, summer!.time]).toEqual(['10:00', '10:00']);
    expect(winter!.start).toBe('2027-03-22T09:00:00.000Z');
    expect(summer!.start).toBe('2027-03-29T08:00:00.000Z');
  });

  it('makes nothing when every week has a visit in the way', async () => {
    for (const date of [day, addDays(day, 7)]) {
      await ctx
        .http()
        .post(`${base}/appointments`)
        .set(owner.auth)
        .send({
          serviceId,
          staffId: kasiaId,
          start: local(date, 12),
          customer: { name: 'Jan', phone: '+48600000001' },
        })
        .expect(201);
    }
    const none = await series({ staffId: kasiaId, start: at(12), end: at(13), weeks: 2 });
    expect(none.status).toBe(409);
    expectError(none.body, 'APPOINTMENTS_IN_THE_WAY');
    const blocks = await ctx
      .http()
      .get(`${base}/time-blocks`)
      .query({ from: day, to: addDays(day, 14) })
      .set(owner.auth)
      .expect(200);
    expect(blocks.body).toEqual([]);

    const third = await series({ staffId: kasiaId, start: at(11), end: at(14), weeks: 3 });
    expect(third.status).toBe(201);
    expect(third.body.skippedDates).toEqual([day, addDays(day, 7)]);
    expect(third.body.items.map((b: { date: string }) => b.date)).toEqual([addDays(day, 14)]);
  });

  it('checks the input and the salon', async () => {
    for (const weeks of [1, 27]) {
      const res = await series({ staffId: olaId, start: at(9), end: at(10), weeks }).expect(400);
      expectError(res.body, 'VALIDATION_ERROR');
    }
    const other = await signUp(ctx, 'other@example.com');
    await createOrgWithLocation(ctx, other, 'Other');
    // Another salon's owner does not see this salon at all.
    await series({ staffId: olaId, start: at(9), end: at(10), weeks: 2 }, other.auth).expect(404);
    const made = await series({ staffId: olaId, start: at(9), end: at(10), weeks: 2 }).expect(201);
    await ctx
      .http()
      .delete(`${base}/time-blocks/series/${made.body.seriesId}`)
      .set(other.auth)
      .expect(404);
    expect(
      await ctx.prisma.timeBlock.count({
        where: { seriesId: made.body.seriesId, deletedAt: null },
      }),
    ).toBe(2);
  });
});

it('rejects reassignment over a live hold and allows it immediately after expiry', async () => {
  const { body: b } = await block(kasiaId, 12, 13).expect(201);
  const { body: h } = await hold(olaId, 12).expect(201);
  const move = () =>
    ctx
      .http()
      .patch(`${base}/time-blocks/${b.id}`)
      .set(owner.auth)
      .send({ version: b.version, staffId: olaId });
  await move().expect(409);
  await ctx.prisma.appointment.update({
    where: { id: h.holdId },
    data: { holdExpiresAt: new Date(Date.now() - 1000) },
  });
  await move().expect(200);
});

// ── Over existing visits, after a warning (owner 26.12.2026) ──

describe('a block over existing visits', { timeout: 20_000 }, () => {
  const put = (body: object, auth = owner.auth, path = '') =>
    ctx.http().post(`${base}/time-blocks${path}`).set(auth).send(body);
  const over = (from: number, to: number, staffId: string | null = kasiaId) =>
    put({ staffId, start: at(from), end: at(to), allowAppointments: true });
  const change = (id: string, body: object) =>
    ctx.http().patch(`${base}/time-blocks/${id}`).set(owner.auth).send(body);
  const act = (id: string, path: string, body: object, method: 'post' | 'put' = 'post') =>
    ctx.http()[method](`${base}/appointments/${id}/${path}`).set(owner.auth).send(body);
  const visitRow = (id: string) => ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
  const permit = (membershipId: string, overrides: object) =>
    ctx.prisma.membership.update({
      where: { id: membershipId },
      data: { permissionOverrides: overrides },
    });
  const joinTeam = async () => {
    const user = await signUp(ctx, 'kasia@example.com');
    const { id } = await ctx.prisma.membership.create({
      data: {
        userId: user.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    await ctx.prisma.staffMember.update({ where: { id: kasiaId }, data: { userId: user.userId } });
    return { user, membershipId: id };
  };

  it('says how many visits are in the way, then saves over them and leaves them alone', async () => {
    const first = (await manual(kasiaId, 12).expect(201)).body;
    await manual(kasiaId, 14).expect(201);
    await manual(olaId, 12).expect(201);
    const before = await visitRow(first.id);
    const events = await ctx.prisma.appointmentEvent.count();
    const outbox = await ctx.prisma.notificationOutbox.count();

    for (const extra of [{}, { allowAppointments: false }]) {
      const res = await put({ staffId: kasiaId, start: at(11), end: at(15), ...extra }).expect(409);
      expectError(res.body, 'APPOINTMENTS_IN_THE_WAY');
      expect(res.body.affectedCount).toBe(2);
      expect(res.body.error.details).toHaveLength(2);
    }
    expect((await block(null, 11, 15).expect(409)).body.affectedCount).toBe(3);
    expect(await ctx.prisma.timeBlock.count()).toBe(0);

    const saved = await over(11, 15).expect(201);
    expect(saved.body).toMatchObject({ staffId: kasiaId, time: '11:00', version: 1 });
    expect(await visitRow(first.id)).toEqual(before);
    expect(await ctx.prisma.appointmentEvent.count()).toBe(events);
    expect(await ctx.prisma.notificationOutbox.count()).toBe(outbox);
    await over(9, 18, null).expect(201);
  });

  it('counts every visit, more than the twenty listed', async () => {
    const { body: visit } = await manual(kasiaId, 12).expect(201);
    const { id: _, ...row } = await visitRow(visit.id);
    await ctx.prisma.appointment.createMany({
      data: Array.from({ length: 24 }, (_, i) => {
        const startAt = new Date(+row.startAt + (i + 1) * 24 * 3_600_000);
        const endAt = new Date(+startAt + 45 * 60_000);
        return { ...row, startAt, endAt, blockedUntil: endAt, holdContact: undefined } as never;
      }),
    });
    const res = await put({
      staffId: kasiaId,
      start: at(9),
      end: new Date(Date.parse(at(9)) + 30 * 24 * 3_600_000).toISOString(),
    }).expect(409);
    expect(res.body.affectedCount).toBe(25);
    expect(res.body.error.details).toHaveLength(20);
  });

  it('refuses a flag that is not true or false', async () => {
    for (const allowAppointments of ['true', 1, null]) {
      const res = await put({ staffId: kasiaId, start: at(12), end: at(13), allowAppointments });
      expect(res.status).toBe(400);
    }
  });

  it('takes no new bookings under the block, online or by staff, and no visits moved into it', async () => {
    await manual(kasiaId, 12).expect(201);
    const other = (await manual(kasiaId, 9).expect(201)).body;
    await over(11, 15).expect(201);
    expectError((await hold(kasiaId, 14).expect(409)).body, 'SLOT_TAKEN');
    expectError(
      (await manual(kasiaId, 14, { allowOutsideHours: true }).expect(409)).body,
      'SLOT_TAKEN',
    );
    const move = await act(other.id, 'reschedule', {
      version: 1,
      start: at(14),
      allowOutsideHours: true,
    }).expect(409);
    expectError(move.body, 'SLOT_TAKEN');
    // Free times count the visit and the block once: only what is really left.
    const free = await freeTimes(kasiaId);
    expect(free.filter((time) => time >= '10:15' && time < '15:00')).toEqual([]);
    expect(free).toContain('10:00');
    expect(free).toContain('15:00');
  });

  it('weekly: the flag covers the weeks with visits; without it they are counted or skipped', async () => {
    const book = async (date: string) =>
      ctx
        .http()
        .post(`${base}/appointments`)
        .set(owner.auth)
        .send({
          serviceId,
          staffId: kasiaId,
          start: new Date(zonedToInstant(date, 12 * 60, TZ)).toISOString(),
          customer: { name: 'Jan', phone: '+48600000001' },
        })
        .expect(201);
    await book(day);
    await book(addDays(day, 7));
    const body = { staffId: kasiaId, start: at(12), end: at(13), weeks: 2 };
    const refused = await put(body, owner.auth, '/series').expect(409);
    expect(refused.body.affectedCount).toBe(2);
    const skipped = await put({ ...body, weeks: 3 }, owner.auth, '/series').expect(201);
    expect(skipped.body.skippedDates).toHaveLength(2);
    const all = await put(
      { ...body, weeks: 3, allowAppointments: true },
      owner.auth,
      '/series',
    ).expect(201);
    expect(all.body.skippedDates).toEqual([]);
    expect(all.body.items).toHaveLength(3);
  });

  it('changing a block: only visits it does not cover yet need the flag', async () => {
    await manual(kasiaId, 12).expect(201);
    await manual(kasiaId, 14).expect(201);
    const { id } = (await over(11, 13).expect(201)).body;
    // The visit at 12:00 was agreed to: a reason or a shorter block asks nothing.
    await change(id, { version: 1, reason: 'Dentysta' }).expect(200);
    await change(id, { version: 2, start: at(12) }).expect(200);
    const longer = await change(id, { version: 3, end: at(15) }).expect(409);
    expectError(longer.body, 'APPOINTMENTS_IN_THE_WAY');
    expect(longer.body.affectedCount).toBe(1);
    const saved = await change(id, { version: 3, end: at(15), allowAppointments: true });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ version: 4, end: at(15) });
    // Another specialist's visits at the same time were not agreed to.
    await manual(olaId, 12).expect(201);
    const salon = await change(id, { version: 4, staffId: null }).expect(409);
    expect(salon.body.affectedCount).toBe(1);
    await change(id, { version: 4, staffId: olaId }).expect(409);
    // The flag never hides that someone else changed the block.
    expectError(
      (await change(id, { version: 1, end: at(16), allowAppointments: true }).expect(409)).body,
      'VERSION_CONFLICT',
    );
  });

  it('rights stay as they are, and the number is only for those who may see the visits', async () => {
    const { user, membershipId } = await joinTeam();
    await manual(kasiaId, 12).expect(201);
    await manual(olaId, 12).expect(201);
    const body = { start: at(12), end: at(13), allowAppointments: true };
    await put({ ...body, staffId: kasiaId }, user.auth).expect(403);
    await permit(membershipId, { blockOwnTime: true });
    await put({ ...body, staffId: olaId }, user.auth).expect(403);
    await put({ ...body, staffId: null }, user.auth).expect(403);
    const own = await block(kasiaId, 12, 13, user.auth).expect(409);
    expect(own.body.affectedCount).toBe(1);
    await put({ ...body, staffId: kasiaId }, user.auth).expect(201);

    // Without the right to see everyone's visits the refusal stays, but not the number.
    const service = ctx.app.get(TimeBlocksService);
    const desk = {
      organizationId: orgId,
      role: 'staff',
      locationIds: [locationId],
      permissions: { frontDesk: true, viewAllAppointments: false },
    } as unknown as Parameters<TimeBlocksService['create']>[0];
    const refusal = await service
      .create(desk, user.userId, locationId, {
        staffId: olaId,
        start: Date.parse(at(12)),
        end: Date.parse(at(13)),
      })
      .catch((e: unknown) => e as AppException);
    expect(refusal).toMatchObject({ code: 'APPOINTMENTS_IN_THE_WAY', data: undefined });

    const stranger = await signUp(ctx, 'other@example.com');
    await put({ ...body, staffId: kasiaId }, stranger.auth).expect(404);
  });

  it('a repeated request with the same key makes one block, two at once too', async () => {
    await manual(kasiaId, 12).expect(201);
    const send = (key: string) =>
      put({ staffId: kasiaId, start: at(12), end: at(13), allowAppointments: true }).set(
        'Idempotency-Key',
        key,
      );
    const [a, b] = await Promise.all([send('block-over-1'), send('block-over-1')]);
    expect([a.status, b.status]).toContain(201);
    for (const r of [a, b]) if (r.status !== 201) expectError(r.body, 'REQUEST_IN_PROGRESS');
    await send('block-over-1').expect(201);
    expect(await ctx.prisma.timeBlock.count({ where: { deletedAt: null } })).toBe(1);
  });

  it('at the same moment as a booking: the block is saved, the visit is whole or refused', async () => {
    ctx.app.get(RateLimiterService).enabled = false;
    for (const hh of [10, 12, 14]) {
      const [saved, booked] = await Promise.all([over(hh, hh + 1), manual(kasiaId, hh)]);
      expect(saved.status).toBe(201);
      expect([201, 409]).toContain(booked.status);
      expect(await ctx.prisma.appointment.count({ where: { startAt: new Date(at(hh)) } })).toBe(
        booked.status === 201 ? 1 : 0,
      );
    }
  });

  it('two changes of one block at once: one is saved, the other is told about it', async () => {
    await manual(kasiaId, 12).expect(201);
    const { id } = (await block(kasiaId, 9, 10).expect(201)).body;
    const results = await Promise.all([
      change(id, { version: 1, start: at(12), end: at(13), allowAppointments: true }),
      change(id, { version: 1, start: at(12), end: at(14), allowAppointments: true }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expectError(results.find((r) => r.status === 409)!.body, 'VERSION_CONFLICT');
  });

  describe('the visit under it stays usable', () => {
    let id: string;
    beforeEach(async () => {
      id = (await manual(kasiaId, 12).expect(201)).body.id;
      await over(11, 15).expect(201);
    });

    it('shorter yes, longer into the block no, moved away yes', async () => {
      for (const allowOutsideHours of [false, true]) {
        const version = (await visitRow(id)).version;
        const same = { start: at(12), allowOutsideHours };
        const longer = await act(id, 'reschedule', {
          version,
          ...same,
          durationMinutes: 60,
        }).expect(409);
        // As without a visit there: "outside hours" first, and never even with that right.
        expectError(longer.body, allowOutsideHours ? 'SLOT_TAKEN' : 'OUTSIDE_WORKING_HOURS');
        await act(id, 'reschedule', {
          version,
          ...same,
          durationMinutes: allowOutsideHours ? 15 : 30,
        }).expect(200);
        // A shift inside the block is a new place, and so is the same time with someone blocked.
        const shifted = await act(id, 'reschedule', {
          version: version + 1,
          start: at(12, 15),
          allowOutsideHours,
        }).expect(409);
        expectError(shifted.body, allowOutsideHours ? 'SLOT_TAKEN' : 'OUTSIDE_WORKING_HOURS');
      }
      const { version } = await visitRow(id);
      await act(id, 'reschedule', { version, start: at(12), staffId: olaId }).expect(200);
      expect(await visitRow(id)).toMatchObject({ staffId: olaId, durationMinutes: 15 });
    });

    it('longer is fine where the added time is free', async () => {
      const late = (await manual(kasiaId, 16).expect(201)).body.id as string;
      await over(15, 16).expect(201);
      const half = await put({
        staffId: kasiaId,
        start: at(16),
        end: at(16, 30),
        allowAppointments: true,
      });
      expect(half.status).toBe(201);
      await act(late, 'reschedule', { version: 1, start: at(16), durationMinutes: 75 }).expect(200);
      expect((await visitRow(late)).endAt.toISOString()).toBe(at(17, 15));
    });

    it('approve, cancel with a reason, and no offer of the blocked time', async () => {
      await ctx.prisma.appointment.update({
        where: { id },
        data: { approvalRequestedAt: new Date() },
      });
      await act(id, 'approve', { version: 1 }).expect(200);
      await act(id, 'cancel', { version: 2, reason: 'Klient prosił' }).expect(200);
      const free = await freeTimes(kasiaId);
      expect(free.filter((time) => time >= '10:15' && time < '15:00')).toEqual([]);
    });

    it('came, did not come, came after all, product, payment, tip, refund', async () => {
      // The time comes: the visit and a block over the whole of it, an hour ago.
      const start = Math.floor(Date.now() / 300_000) * 300_000 - 3_600_000;
      const range = { startAt: new Date(start), endAt: new Date(start + 45 * 60_000) };
      await ctx.prisma.appointment.update({
        where: { id },
        data: { ...range, blockedUntil: new Date(start + 3_600_000) },
      });
      await ctx.prisma.timeBlock.updateMany({ data: range });
      let version = 1;
      for (const status of ['completed', 'no_show', 'completed']) {
        await act(id, 'status', { version: version++, status }).expect(200);
      }
      const { body: product } = await ctx
        .http()
        .post(`${base}/products`)
        .set(owner.auth)
        .send({ name: 'Pomada', priceGrosze: 5000, stock: 3 })
        .expect(201);
      await act(id, 'products', { productId: product.id, quantity: 1 }).expect(201);
      version = (await visitRow(id)).version;
      const tip = await act(id, 'tip', { version, tipGrosze: 700 }, 'put').expect(200);
      const paid = await act(id, 'payment', {
        version: tip.body.version,
        paid: true,
        checkout: { method: 'cash', tipGrosze: 500, totalGrosze: 13_500 },
      }).expect(200);
      expect(paid.body).toMatchObject({ tipGrosze: 500, paymentMethod: 'cash' });
      await act(id, 'payment', { version: paid.body.version, paid: false }).expect(200);
    });

    it('a past visit under a block is still marked as come by itself', async () => {
      await ctx.app
        .get(AutoCompleteService)
        .run(new Date(zonedToInstant(addDays(day, 1), 12 * 60, TZ)));
      expect((await visitRow(id)).status).toBe('completed');
    });
  });

  it('the client confirms a time held before the block, moves the visit away and cancels it', async () => {
    const { body: held } = await hold(kasiaId, 12).expect(201);
    const warned = await block(kasiaId, 11, 15).expect(409);
    expect(warned.body.affectedCount).toBe(1);
    await over(11, 15).expect(201);
    const client = {
      name: 'Anna',
      phone: '+48600000002',
      email: 'anna@example.com',
      locale: 'pl',
      acceptTerms: true,
    };
    await ctx
      .http()
      .post(`/v1/public/holds/${held.holdId}/code`)
      .send({ holdToken: held.holdToken, ...client })
      .expect(202);
    const { body: confirmed } = await ctx
      .http()
      .post(`/v1/public/holds/${held.holdId}/confirm`)
      .send({
        holdToken: held.holdToken,
        code: ctx.mail.lastTo(client.email)?.text.match(/\b(\d{6})\b/)?.[1],
      })
      .expect(200);
    const url = `/v1/public/appointments/${confirmed.manageToken}`;
    await ctx.http().get(url).expect(200);
    expectError(
      (
        await ctx
          .http()
          .post(`${url}/reschedule`)
          .send({ start: at(14), staffId: kasiaId })
      ).body,
      'SLOT_TAKEN',
    );
    await ctx
      .http()
      .post(`${url}/reschedule`)
      .send({ start: at(16) })
      .expect(200);
    expect((await visitRow(held.holdId)).startAt.toISOString()).toBe(at(16));
    await over(16, 17).expect(201);
    await ctx.http().post(`${url}/cancel`).send({}).expect(200);
    expect((await visitRow(held.holdId)).status).toBe('cancelled');
  });
});
