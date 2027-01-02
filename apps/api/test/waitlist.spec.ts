import { clientResponse } from './client-contract';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { inWindow } from '../src/waitlist/waitlist-rules';
import { WaitlistService } from '../src/waitlist/waitlist.service';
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

/** Task 50: "tell me when a time becomes free". */

const TZ = 'Europe/Warsaw';
const ANNA = 'anna.client@example.com';
const BOB = 'bob.client@example.com';

let ctx: TestContext;
let outbox: OutboxService;
let waitlist: WaitlistService;
let owner: SignedInUser;
let slug: string;
let base: string;
let serviceId: string;
let staffId: string;
let orgId: string;
let locationId: string;

beforeAll(async () => {
  ctx = await createTestApp();
  outbox = ctx.app.get(OutboxService);
  waitlist = ctx.app.get(WaitlistService);
});

afterAll(async () => {
  await ctx.app.close();
});

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(async () => {
  // Always start in the salon's delivery window, ahead of the database clock for real holds.
  // It runs on: what happens later is later in the queues too.
  vi.useFakeTimers({
    toFake: ['Date'],
    now: zonedToInstant(dayAhead(1), 12 * 60, TZ),
    shouldAdvanceTime: true,
    advanceTimeDelta: 1,
  });
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  const org = await createOrgWithLocation(ctx, owner, 'Barber');
  slug = org.slug;
  orgId = org.orgId;
  locationId = org.locationId;
  base = `/v1/organizations/${org.orgId}/locations/${org.locationId}`;
  serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 45, priceGrosze: 8000 })
      .expect(201)
  ).body.id;
  staffId = (
    await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Kasia', serviceIds: [serviceId] })
      .expect(201)
  ).body.id;
  // One 45-minute visit fits a day: 09:00–09:45.
  await ctx
    .http()
    .put(`${base}/staff/${staffId}/working-hours`)
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '09:00', end: '09:45' }],
      })),
    })
    .expect(200);
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
});

const dayAhead = (n: number) => addDays(localToday(Date.now(), TZ), n);

/** Books the day's only time for a walk-in client; returns the visit. */
async function fillDay(date: string): Promise<{ id: string; version: number }> {
  const res = await ctx
    .http()
    .post(`${base}/appointments`)
    .set(owner.auth)
    .send({
      serviceId,
      staffId,
      start: new Date(zonedToInstant(date, 9 * 60, TZ)).toISOString(),
      customer: { name: 'Jan Nowak', phone: '+48600000001' },
    })
    .expect(201);
  return res.body;
}

const join = (date: string, email = ANNA, extra: object = {}) =>
  ctx
    .http()
    .post(`/v1/public/locations/${slug}/waitlist`)
    .send({
      serviceId,
      staffId,
      date,
      name: 'Anna Kowalska',
      email,
      locale: 'pl',
      acceptTerms: true,
      ...extra,
    });

/**
 * Task 164: the salon holds a freed time for the first client on the list (0 = off).
 * Owner 08.12.2026: new salons hold 30 minutes.
 */
async function holdMinutes(minutes: number): Promise<void> {
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  expect(loc.body.waitlistHoldMinutes).toBe(30);
  const saved = await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, waitlistHoldMinutes: minutes })
    .expect(200);
  expect(saved.body.waitlistHoldMinutes).toBe(minutes);
}

async function cancelVisit(visit: { id: string; version: number }): Promise<void> {
  await ctx
    .http()
    .post(`${base}/appointments/${visit.id}/cancel`)
    .set(owner.auth)
    .send({ version: visit.version, reason: 'Choroba' })
    .expect(200);
}

/** Task 164: the token of the offer link in the last email to `email`. */
function offerTokenOf(email: string): string {
  const match = ctx.mail.lastTo(email)?.text.match(/\/pl\/wo\/([\w-]+)/);
  if (!match?.[1]) throw new Error(`no offer link sent to ${email}`);
  return match[1];
}

/** The token of the "leave the list" link in the last email to `email`. */
function leaveToken(email: string): string {
  const match = ctx.mail.lastTo(email)?.text.match(/\/pl\/w\/([\w-]+)/);
  if (!match?.[1]) throw new Error(`no waiting-list link sent to ${email}`);
  return match[1];
}

/** The queue runs on the database clock: what is due on the test's clock is due there too. */
async function drain() {
  await ctx.prisma
    .$executeRaw`UPDATE notification_outbox SET next_attempt_at = now() - (${new Date()} - next_attempt_at)
    WHERE status = 'pending' AND next_attempt_at <= ${new Date()}`;
  return outbox.drain();
}

describe('N30: waiting list delivery', () => {
  // Exact moments: here the clock stands still.
  beforeEach(() => {
    const now = Date.now();
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date'], now });
  });

  it.each([0, 30])(
    'rechecks a queued message at closing and at opening (hold %i)',
    async (minutes) => {
      await holdMinutes(minutes);
      const today = dayAhead(0);
      const day = dayAhead(1);
      const visit = await fillDay(day);
      await join(day).expect(201);
      await cancelVisit(visit);
      vi.setSystemTime(zonedToInstant(today, 20 * 60 + 59, TZ));
      expect(await waitlist.sweep()).toBe(1);

      vi.setSystemTime(zonedToInstant(today, 21 * 60, TZ));
      await drain();
      expect(ctx.mail.allTo(ANNA)).toHaveLength(1);
      expect(leaveToken(ANNA)).toBeTruthy();
      expect(await ctx.prisma.waitlistEntry.findFirstOrThrow()).toMatchObject({
        status: 'waiting',
        notifiedAt: null,
        passedStarts: [],
      });
      expect(await waitlist.sweep()).toBe(0);
      vi.setSystemTime(zonedToInstant(day, 7 * 60 + 59, TZ));
      expect(await waitlist.sweep()).toBe(0);
      expect(await ctx.prisma.appointment.count({ where: { status: 'held' } })).toBe(0);

      vi.setSystemTime(zonedToInstant(day, 8 * 60, TZ));
      expect(await waitlist.sweep()).toBe(1);
      vi.setSystemTime(Date.now() + 7 * 60_000);
      await drain();
      expect(ctx.mail.allTo(ANNA)).toHaveLength(2);
      expect(ctx.mail.lastTo(ANNA)!.text).toContain('09:00');
      if (minutes) {
        const expiresAt = new Date(Date.now() + minutes * 60_000);
        const entry = await ctx.prisma.waitlistEntry.findFirstOrThrow();
        expect(entry).toMatchObject({
          status: 'offered',
          notifiedAt: new Date(),
          offerExpiresAt: expiresAt,
        });
        expect(
          await ctx.prisma.appointment.findUniqueOrThrow({
            where: { id: entry.offerAppointmentId! },
          }),
        ).toMatchObject({ status: 'held', holdExpiresAt: expiresAt });
      }
      expect(await waitlist.sweep()).toBe(0);
    },
  );

  it('does not send a time taken during the night or a start that has passed', async () => {
    const day = dayAhead(1);
    const visit = await fillDay(day);
    await join(day).expect(201);
    await cancelVisit(visit);
    expect(await waitlist.sweep(zonedToInstant(day, 60, TZ))).toBe(0);
    const replacement = await fillDay(day);
    expect(await waitlist.sweep(zonedToInstant(day, 480, TZ))).toBe(0);
    await cancelVisit(replacement);
    expect(await waitlist.sweep(zonedToInstant(day, 540, TZ))).toBe(0);
    await drain();
    expect(ctx.mail.allTo(ANNA)).toHaveLength(1);
  });
});

describe('N76: waitlist offers', () => {
  it('serves the oldest matching entry across specific and any-specialist queues', async () => {
    const day = dayAhead(3);
    const { nine } = await twoTimesFull(day);
    await join(day, ANNA, { windowFrom: '13:00', windowTo: '14:00' }).expect(201);
    await join(day, BOB, { staffId: undefined }).expect(201);
    await join(day, 'third@example.com').expect(201);
    await cancelVisit(nine);
    expect(await waitlist.sweep()).toBe(1);
    expect(
      await ctx.prisma.waitlistEntry.findFirstOrThrow({ where: { status: 'offered' } }),
    ).toMatchObject({ email: BOB });
  });

  it('does not hold a time just emailed to an earlier guest in another queue', async () => {
    await holdMinutes(0);
    const day = dayAhead(3);
    const visit = await fillDay(day);
    await join(day, ANNA, { staffId: undefined }).expect(201);
    await join(day, BOB, { windowFrom: '09:00', windowTo: '10:00' }).expect(201);
    await cancelVisit(visit);
    expect(await waitlist.sweep()).toBe(1);
    expect(await ctx.prisma.appointment.count({ where: { status: 'held' } })).toBe(0);
  });

  it('ends both the hold and the offer at the visit start and skips stale mail', async () => {
    const day = dayAhead(2);
    const visit = await fillDay(day);
    await join(day).expect(201);
    await drain();
    await cancelVisit(visit);
    await ctx.prisma.location.update({ where: { id: locationId }, data: { minLeadMinutes: 0 } });
    const start = zonedToInstant(day, 540, TZ);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start - 5 * 60_000);
    try {
      expect(await waitlist.sweep()).toBe(1);
      const entry = await ctx.prisma.waitlistEntry.findFirstOrThrow();
      const hold = await ctx.prisma.appointment.findUniqueOrThrow({
        where: { id: entry.offerAppointmentId! },
      });
      expect(hold.holdExpiresAt).toEqual(new Date(start));
      expect(entry.offerExpiresAt).toEqual(new Date(start));
      clock.mockReturnValue(start);
      await drain();
      expect(ctx.mail.allTo(ANNA)).toHaveLength(1);
      await waitlist.sweep();
      expect(await ctx.prisma.appointment.count({ where: { status: 'held' } })).toBe(0);
    } finally {
      clock.mockRestore();
    }
  });

  it('counts guest mail and holds together across entries, even with concurrent sweeps, until the next morning', async () => {
    await holdMinutes(0);
    for (const n of [3, 4, 5]) {
      const day = dayAhead(n);
      const visit = await fillDay(day);
      await join(day, ANNA, n === 3 ? {} : { windowFrom: '09:00', windowTo: '10:00' }).expect(201);
      await cancelVisit(visit);
    }
    // The last minute of the day's messages, then the next morning.
    const evening = zonedToInstant(dayAhead(0), 21 * 60, TZ) - 60_000;
    const morning = zonedToInstant(dayAhead(1), 8 * 60, TZ);
    vi.setSystemTime(evening);
    await Promise.all([waitlist.sweep(evening), waitlist.sweep(evening)]);
    expect(
      await ctx.prisma.notificationOutbox.count({
        where: { type: { in: ['waitlist_free', 'waitlist_offer'] } },
      }),
    ).toBe(2);
    expect(await ctx.prisma.appointment.count({ where: { status: 'held' } })).toBe(1);
    await drain();
    expect(await waitlist.sweep(evening + 59_999)).toBe(0);
    expect(await waitlist.sweep(morning)).toBe(1);
  });

  it('counts both declined offers on one entry and skips a third for another guest email on the same phone', async () => {
    const day = dayAhead(3);
    const { nine, one } = await twoTimesFull(day);
    const phone = '+48600111222';
    await join(day, ANNA, { phone }).expect(201);
    await cancelVisit(nine);
    await cancelVisit(one);
    const entry = await ctx.prisma.waitlistEntry.findFirstOrThrow();
    for (let i = 0; i < 2; i++) {
      expect(await waitlist.sweep()).toBe(1);
      await waitlist.declineForClient(ANNA, entry.id);
    }
    const next = dayAhead(4);
    const { nine: visit } = await twoTimesFull(next);
    await join(next, 'alternate@example.com', { phone }).expect(201);
    await join(next, BOB).expect(201);
    await cancelVisit(visit);
    expect(await waitlist.sweep()).toBe(1);
    expect(
      await ctx.prisma.waitlistEntry.findFirstOrThrow({ where: { status: 'offered' } }),
    ).toMatchObject({ email: BOB });
    await drain();
    expect(ctx.mail.allTo(ANNA)).toHaveLength(1);
  });

  it('checks a changed rule again before sending a guest email and ignores another organization', async () => {
    await holdMinutes(0);
    const day = dayAhead(3);
    const visit = await fillDay(day);
    const other = await createOrgWithLocation(ctx, owner, 'Second');
    const card = {
      email: ANNA,
      name: 'Anna',
      phone: '+48600111222',
      guardRule: 'phone_only' as const,
    };
    await ctx.prisma.customer.create({ data: { ...card, organizationId: other.orgId } });
    await join(day).expect(201);
    await drain();
    await cancelVisit(visit);
    expect(await waitlist.sweep()).toBe(1);
    await ctx.prisma.customer.create({ data: { ...card, organizationId: orgId } });
    await drain();
    expect(ctx.mail.allTo(ANNA)).toHaveLength(1);
  });

  it('keeps a guest in line when someone else takes the emailed time, without repeating the same mail', async () => {
    await holdMinutes(0);
    const day = dayAhead(3);
    const { nine, one } = await twoTimesFull(day);
    await join(day).expect(201);
    await drain();
    await cancelVisit(nine);
    expect(await waitlist.sweep()).toBe(1);
    await drain();
    expect(await waitlist.sweep()).toBe(0);
    await fillDay(day);
    expect(await waitlist.sweep()).toBe(0);
    expect((await join(day).expect(201)).body.alreadyWaiting).toBe(true);
    await cancelVisit(one);
    expect(await waitlist.sweep()).toBe(1);
    await drain();
    expect(ctx.mail.allTo(ANNA)).toHaveLength(3);
    expect(ctx.mail.lastTo(ANNA)!.text).toContain('13:00');
    expect(await ctx.prisma.waitlistEntry.count()).toBe(1);
  });

  it.each(['phone_only', 'prepay'] as const)(
    'skips %s before holding or emailing and serves the next client',
    async (guardRule) => {
      if (guardRule === 'prepay') await holdMinutes(0);
      await ctx.prisma.customer.create({
        data: {
          organizationId: orgId,
          name: 'Anna',
          email: ANNA,
          phone: '+48600111222',
          guardRule,
        },
      });
      const day = dayAhead(3);
      const visit = await fillDay(day);
      await join(day).expect(201);
      await join(day, BOB).expect(201);
      await drain();
      await cancelVisit(visit);
      expect(await waitlist.sweep()).toBe(1);
      await drain();
      expect(ctx.mail.allTo(ANNA)).toHaveLength(1);
      expect(ctx.mail.allTo(BOB)).toHaveLength(2);
      expect(
        await ctx.prisma.waitlistEntry.findFirstOrThrow({ where: { email: ANNA } }),
      ).toMatchObject({ notifiedAt: null, offerAppointmentId: null });
    },
  );

  it.each(['phone_only', 'prepay'] as const)(
    'checks %s on a phone supplied only at confirmation and releases a refused hold',
    async (guardRule) => {
      const day = dayAhead(3);
      const visit = await fillDay(day);
      const phone = '+48600111222';
      await ctx.prisma.customer.create({
        data: { organizationId: orgId, name: 'Anna', phone, guardRule },
      });
      await join(day).expect(201);
      await cancelVisit(visit);
      expect(await waitlist.sweep()).toBe(1);
      await drain();
      const refused = await ctx
        .http()
        .post(`/v1/public/waitlist-offers/${offerTokenOf(ANNA)}/accept`)
        .send({ phone })
        .expect(403);
      expectError(
        refused.body,
        guardRule === 'phone_only' ? 'BOOKING_PHONE_ONLY' : 'BOOKING_PAY_FIRST',
      );
      expect(JSON.stringify(refused.body)).not.toContain('amountGrosze');
      expect(
        await ctx.prisma.appointment.count({ where: { status: { in: ['held', 'confirmed'] } } }),
      ).toBe(0);
    },
  );

  it('a removed manager can neither read nor release the offer', async () => {
    const manager = await signUp(ctx, 'manager@example.com');
    const member = await ctx.prisma.membership.create({
      data: {
        userId: manager.userId,
        organizationId: orgId,
        role: 'manager',
        locations: { create: [{ locationId }] },
      },
    });
    const day = dayAhead(3);
    const visit = await fillDay(day);
    await join(day).expect(201);
    await cancelVisit(visit);
    expect(await waitlist.sweep()).toBe(1);
    const list = await ctx.http().get(`${base}/waitlist`).set(manager.auth).expect(200);
    const entry = list.body.items[0];
    expect(entry.status).toBe('offered');
    await ctx
      .http()
      .delete(`/v1/organizations/${orgId}/members/${member.id}`)
      .set(owner.auth)
      .expect(204);
    await ctx.http().get(`${base}/waitlist`).set(manager.auth).expect(404);
    await ctx.http().post(`${base}/waitlist/${entry.id}/remove`).set(manager.auth).expect(404);
    expect(await ctx.prisma.appointment.count({ where: { status: 'held' } })).toBe(1);
  });

  it('releases an open hold if the salon blocks the client after the offer', async () => {
    const day = dayAhead(3);
    const visit = await fillDay(day);
    await join(day, ANNA, { phone: '+48600111222' }).expect(201);
    await join(day, BOB).expect(201);
    await drain();
    await cancelVisit(visit);
    expect(await waitlist.sweep()).toBe(1);
    await ctx.prisma.customer.create({
      data: { organizationId: orgId, name: 'Anna', phone: '+48600111222', guardRule: 'phone_only' },
    });
    expect(await waitlist.sweep()).toBe(1);
    await drain();
    expect(ctx.mail.allTo(ANNA)).toHaveLength(1);
    expect(ctx.mail.lastTo(BOB)!.subject).toContain('Termin czeka');
    expect(await ctx.prisma.appointment.count({ where: { status: 'held' } })).toBe(1);
  });
});

describe('waiting list', () => {
  it('leaving the list preserves a visit booked independently on the same day', async () => {
    const day = dayAhead(2);
    const visit = await fillDay(day);
    await join(day).expect(201);
    await drain();
    const token = leaveToken(ANNA);
    await cancelVisit(visit);
    const { body: hold } = await ctx
      .http()
      .post(`/v1/public/locations/${slug}/holds`)
      .send({ serviceId, staffId, start: new Date(zonedToInstant(day, 540, TZ)).toISOString() })
      .expect(201);
    const path = `/v1/public/holds/${hold.holdId}`;
    await ctx
      .http()
      .post(`${path}/code`)
      .send({
        holdToken: hold.holdToken,
        name: 'Anna Kowalska',
        phone: '+48600111222',
        email: ANNA,
        locale: 'pl',
        acceptTerms: true,
      })
      .expect(202);
    const code = ctx.mail.lastTo(ANNA)?.text.match(/\b(\d{6})\b/)?.[1];
    await ctx.http().post(`${path}/confirm`).send({ holdToken: hold.holdToken, code }).expect(200);
    // What the client waited for is booked: nothing more is offered for that day.
    expect(
      await ctx.prisma.waitlistEntry.findFirstOrThrow({ where: { email: ANNA } }),
    ).toMatchObject({ status: 'booked' });
    expect(await waitlist.sweep()).toBe(0);
    await ctx.http().post(`/v1/public/waitlist/${token}/cancel`).expect(200);
    expect(
      await ctx.prisma.appointment.count({ where: { id: hold.holdId, status: 'confirmed' } }),
    ).toBe(1);
  });

  it('a visit cancelled under a block frees no time for the waiting client', async () => {
    const day = dayAhead(2);
    const visit = await fillDay(day);
    await join(day).expect(201);
    const { body: block } = await ctx
      .http()
      .post(`${base}/time-blocks`)
      .set(owner.auth)
      .send({
        staffId,
        start: new Date(zonedToInstant(day, 540, TZ)).toISOString(),
        end: new Date(zonedToInstant(day, 600, TZ)).toISOString(),
        allowAppointments: true,
      })
      .expect(201);
    expect(await waitlist.sweep()).toBe(0);
    await cancelVisit(visit);
    expect(await waitlist.sweep()).toBe(0);
    await ctx.http().delete(`${base}/time-blocks/${block.id}`).set(owner.auth).expect(204);
    expect(await waitlist.sweep()).toBe(1);
  });

  it('parallel joins for the same day create one entry and one email', async () => {
    const day = dayAhead(2);
    await fillDay(day);
    const responses = await Promise.all([
      join(day).expect(201),
      join(day, ANNA.toUpperCase()).expect(201),
    ]);
    expect(responses.map((r) => r.body.alreadyWaiting).sort()).toEqual([false, true]);
    expect(await ctx.prisma.waitlistEntry.count()).toBe(1);
    await drain();
    expect(ctx.mail.allTo(ANNA)).toHaveLength(1);
  });

  it('parallel joins for different days cannot both take the last place', async () => {
    for (const n of [2, 3, 4, 5]) await fillDay(dayAhead(n));
    await join(dayAhead(2)).expect(201);
    await join(dayAhead(3)).expect(201);
    const results = await Promise.all([join(dayAhead(4)), join(dayAhead(5))]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expectError(results.find((r) => r.status === 409)!.body, 'WAITLIST_LIMIT');
    expect(await ctx.prisma.waitlistEntry.count()).toBe(3);
  });

  async function openOffer() {
    const day = dayAhead(2);
    const visit = await fillDay(day);
    await join(day, ANNA, { phone: '+48600111222' }).expect(201);
    await drain();
    await cancelVisit(visit);
    expect(await waitlist.sweep()).toBe(1);
    await drain();
    const entry = await ctx.prisma.waitlistEntry.findFirstOrThrow({ where: { status: 'offered' } });
    return { day, entry, url: `/v1/public/waitlist-offers/${offerTokenOf(ANNA)}` };
  }

  it('an open offer keeps its place when the client joins again', async () => {
    const { day, entry } = await openOffer();
    expect(
      (await join(day, ANNA, { windowFrom: '12:00', windowTo: '14:00' }).expect(201)).body
        .alreadyWaiting,
    ).toBe(true);
    expect(await ctx.prisma.waitlistEntry.findMany()).toEqual([entry]);
  });

  it('an open offer counts towards the limit', async () => {
    await openOffer();
    for (const n of [3, 4, 5]) await fillDay(dayAhead(n));
    await join(dayAhead(3)).expect(201);
    await join(dayAhead(4)).expect(201);
    expectError((await join(dayAhead(5)).expect(409)).body, 'WAITLIST_LIMIT');
  });

  it('the link shows the actual deadline of the held visit', async () => {
    const { entry, url } = await openOffer();
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id: entry.offerAppointmentId! },
    });
    expect((await ctx.http().get(url).expect(200)).body.expiresAt).toBe(
      visit.holdExpiresAt!.toISOString(),
    );
  });

  it('an expired offer cannot be accepted by email even if the hold still exists', async () => {
    const { entry, url } = await openOffer();
    await ctx.prisma.waitlistEntry.update({
      where: { id: entry.id },
      data: { offerExpiresAt: new Date() },
    });
    expectError(
      (
        await ctx
          .http()
          .post(url + '/accept')
          .send({})
          .expect(410)
      ).body,
      'OFFER_GONE',
    );
    expect(await ctx.prisma.appointment.count({ where: { status: 'confirmed' } })).toBe(0);
  });

  it('parallel confirmations book once', async () => {
    const { url } = await openOffer();
    const accept = () =>
      ctx
        .http()
        .post(url + '/accept')
        .send({});
    const results = await Promise.all([accept(), accept()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 200]);
    expect(await ctx.prisma.appointment.count({ where: { status: 'confirmed' } })).toBe(1);
  });

  it('salon removal releases the time and invalidates the offer', async () => {
    const { entry, url } = await openOffer();
    await ctx.http().post(`${base}/waitlist/${entry.id}/remove`).set(owner.auth).expect(200);
    await ctx
      .http()
      .post(url + '/accept')
      .send({})
      .expect(410);
    expect(await ctx.prisma.appointment.count({ where: { status: 'held' } })).toBe(0);
  });

  it('a full day: the client waits and hears once when a time becomes free', async () => {
    // Task 50: a salon that holds nothing (0); the client is not signed in and has no window.
    await holdMinutes(0);
    const day = dayAhead(3);
    const visit = await fillDay(day);

    const joined = await join(day).expect(201);
    expect(joined.body).toEqual({ date: day, status: 'waiting', alreadyWaiting: false });
    await drain();
    const welcome = ctx.mail.lastTo(ANNA)!;
    expect(welcome.subject).toBe('Jesteś na liście oczekujących');
    expect(welcome.text).toContain('Strzyżenie u Kasia (Barber Centrum)');
    expect(welcome.senderName).toBe('Barber Centrum');
    const token = leaveToken(ANNA);
    const entry = await ctx.http().get(`/v1/public/waitlist/${token}`).expect(200);
    expect(entry.body).toMatchObject({
      salon: { name: 'Barber Centrum', slug },
      serviceName: 'Strzyżenie',
      staffName: 'Kasia',
      date: day,
      status: 'waiting',
    });
    // Asking again does not add a second entry or a second email.
    expect((await join(day).expect(201)).body.alreadyWaiting).toBe(true);
    await drain();
    expect(ctx.mail.allTo(ANNA)).toHaveLength(1);

    // Nothing is free yet.
    expect(await waitlist.sweep()).toBe(0);

    // The salon cancels the visit: the time is free, the client gets one email.
    await ctx
      .http()
      .post(`${base}/appointments/${visit.id}/cancel`)
      .set(owner.auth)
      .send({ version: visit.version, reason: 'Choroba' })
      .expect(200);
    expect(await waitlist.sweep()).toBe(1);
    await drain();
    const free = ctx.mail.lastTo(ANNA)!;
    expect(free.subject).toBe('Zwolnił się termin: Barber Centrum');
    expect(free.text).toContain('Wolne godziny: 09:00');
    expect(free.text).toContain(`/pl/b/${slug}?service=${serviceId}&staff=${staffId}`);
    expect((await ctx.http().get(`/v1/public/waitlist/${token}`).expect(200)).body.status).toBe(
      'notified',
    );
    // Only once.
    expect(await waitlist.sweep()).toBe(0);
    // A client already told about free times can still leave the list (task 603).
    const left = await ctx.http().post(`/v1/public/waitlist/${token}/cancel`).expect(200);
    expect(left.body.status).toBe('cancelled');
    const forSalon = await ctx.http().get(`${base}/waitlist`).set(owner.auth).expect(200);
    expect(forSalon.body.items).toEqual([]);
  });

  it('a full day: the first client in the queue gets the freed time held and takes it (164)', async () => {
    await holdMinutes(15);
    const day = dayAhead(3);
    const visit = await fillDay(day);

    const joined = await join(day).expect(201);
    expect(joined.body).toEqual({ date: day, status: 'waiting', alreadyWaiting: false });
    await drain();
    const welcome = ctx.mail.lastTo(ANNA)!;
    expect(welcome.subject).toBe('Jesteś na liście oczekujących');
    expect(welcome.text).toContain('Strzyżenie u Kasia (Barber Centrum)');
    expect(welcome.senderName).toBe('Barber Centrum');
    const token = leaveToken(ANNA);
    const entry = await ctx.http().get(`/v1/public/waitlist/${token}`).expect(200);
    expect(entry.body).toMatchObject({
      salon: { name: 'Barber Centrum', slug },
      serviceName: 'Strzyżenie',
      staffName: 'Kasia',
      date: day,
      status: 'waiting',
    });
    // Asking again does not add a second entry or a second email.
    expect((await join(day).expect(201)).body.alreadyWaiting).toBe(true);
    await drain();
    expect(ctx.mail.allTo(ANNA)).toHaveLength(1);

    // Nothing is free yet.
    expect(await waitlist.sweep()).toBe(0);

    // Bob asks later: he is second in the queue.
    await join(day, BOB, { phone: '+48600222333' }).expect(201);
    await drain();

    // The salon cancels the visit: the time is held for Anna (first) for 15 minutes.
    await cancelVisit(visit);
    expect(await waitlist.sweep()).toBe(1);
    await drain();
    const offer = ctx.mail.lastTo(ANNA)!;
    expect(offer.subject).toBe('Termin czeka na Ciebie: Barber Centrum');
    expect(offer.text).toContain('Strzyżenie u Kasia (Barber Centrum)');
    expect(offer.text).toContain('godz. 09:00');
    expect(offer.text).toContain('przez 15 minut');
    expect(offer.text).toContain('zaproponujemy go następnej osobie');
    expect(ctx.mail.allTo(BOB)).toHaveLength(1);
    const offerToken = offerTokenOf(ANNA);
    // Held: nobody else can book it, so a new client may still wait for that day.
    await join(day, 'carol@example.com').expect(201);
    // One open offer at a time.
    expect(await waitlist.sweep()).toBe(0);

    const shown = await ctx.http().get(`/v1/public/waitlist-offers/${offerToken}`).expect(200);
    expect(shown.body).toMatchObject({
      salon: { name: 'Barber Centrum', slug },
      serviceName: 'Strzyżenie',
      staffName: 'Kasia',
      date: day,
      time: '09:00',
      durationMinutes: 45,
      priceGrosze: 8000,
      status: 'offered',
      needsPhone: true,
    });
    expect(Date.parse(shown.body.expiresAt) - Date.now()).toBeGreaterThan(14 * 60_000);
    expect((await ctx.http().get(`/v1/public/waitlist/${token}`).expect(200)).body.status).toBe(
      'offered',
    );

    // The list had no phone: one is needed to book.
    expectError(
      (
        await ctx
          .http()
          .post(`/v1/public/waitlist-offers/${offerToken}/accept`)
          .send({})
          .expect(400)
      ).body,
      'PHONE_REQUIRED',
    );
    const taken = await ctx
      .http()
      .post(`/v1/public/waitlist-offers/${offerToken}/accept`)
      .send({ phone: '+48 600 111 222' })
      .expect(200);
    expect(taken.body.status).toBe('booked');
    // Twice is fine; "no" after "yes" changes nothing.
    await ctx.http().post(`/v1/public/waitlist-offers/${offerToken}/accept`).send({}).expect(200);
    const after = await ctx
      .http()
      .post(`/v1/public/waitlist-offers/${offerToken}/decline`)
      .expect(200);
    expect(after.body.status).toBe('booked');

    // A real visit for Anna, with the usual confirmation email (and its manage link).
    const booked = await ctx.prisma.appointment.findMany({
      where: { locationId, status: 'confirmed' },
      include: { customer: true },
    });
    expect(booked).toHaveLength(1);
    expect(booked[0]!.customer).toMatchObject({ email: ANNA, phone: '+48600111222' });
    await drain();
    expect(ctx.mail.lastTo(ANNA)!.subject).not.toContain('Termin czeka');
    expect(ctx.mail.lastTo(ANNA)!.text).toContain('/pl/m/');
    // Bob was never offered anything; the day is full again.
    expect(await waitlist.sweep()).toBe(0);
    expect(ctx.mail.allTo(BOB)).toHaveLength(1);
    await ctx.http().get('/v1/public/waitlist-offers/not-a-real-token-123456').expect(404);
  });

  it("a client the salon's cancellation guard marks waits for the salon to accept the offer (164 + 161b)", async () => {
    await holdMinutes(15);
    // Anna missed a visit; the salon accepts her online bookings itself.
    const missed = await ctx
      .http()
      .post(`${base}/appointments`)
      .set(owner.auth)
      .send({
        serviceId,
        staffId,
        start: new Date(zonedToInstant(dayAhead(10), 15 * 60, TZ)).toISOString(),
        allowOutsideHours: true,
        customer: { name: 'Anna Kowalska', phone: '+48600111222', email: ANNA },
      })
      .expect(201);
    const past = new Date(Date.now() - 5 * 24 * 3_600_000);
    await ctx.prisma.appointment.update({
      where: { id: missed.body.id },
      data: {
        startAt: past,
        endAt: new Date(past.getTime() + 45 * 60_000),
        blockedUntil: new Date(past.getTime() + 45 * 60_000),
        status: 'no_show',
      },
    });
    await ctx
      .http()
      .put(`${base}/cancellation-guard`)
      .set(owner.auth)
      .send({
        version: 0,
        enabled: true,
        maxChanges: null,
        windowHours: 720,
        lateCancelMinutes: null,
        maxNoShows: 1,
        action: 'approval',
      })
      .expect(200);

    const day = dayAhead(3);
    const visit = await fillDay(day);
    await join(day, ANNA, { phone: '+48600111222' }).expect(201);
    await cancelVisit(visit);
    expect(await waitlist.sweep()).toBe(1);
    await drain();
    await ctx
      .http()
      .post(`/v1/public/waitlist-offers/${offerTokenOf(ANNA)}/accept`)
      .send({})
      .expect(200);
    const booked = await ctx.prisma.appointment.findFirstOrThrow({
      where: { locationId, status: 'confirmed', customer: { email: ANNA } },
    });
    // The time is Anna's, but the salon accepts the visit first.
    expect(booked.approvalRequestedAt).not.toBeNull();
    await drain();
    expect(ctx.mail.lastTo(ANNA)!.subject).toContain('Rezerwacja czeka na potwierdzenie salonu');
  });

  it('a client the guard sends to the phone loses the offer at once; the next client is served (603)', async () => {
    await holdMinutes(15);
    // Anna missed a visit; the salon takes her bookings by phone only.
    const missed = await ctx
      .http()
      .post(`${base}/appointments`)
      .set(owner.auth)
      .send({
        serviceId,
        staffId,
        start: new Date(zonedToInstant(dayAhead(10), 15 * 60, TZ)).toISOString(),
        allowOutsideHours: true,
        customer: { name: 'Anna Kowalska', phone: '+48600111222', email: ANNA },
      })
      .expect(201);
    const past = new Date(Date.now() - 5 * 24 * 3_600_000);
    await ctx.prisma.appointment.update({
      where: { id: missed.body.id },
      data: {
        startAt: past,
        endAt: new Date(past.getTime() + 45 * 60_000),
        blockedUntil: new Date(past.getTime() + 45 * 60_000),
        status: 'no_show',
      },
    });
    const day = dayAhead(3);
    const visit = await fillDay(day);
    await join(day, ANNA, { phone: '+48600111222' }).expect(201);
    await join(day, BOB, { phone: '+48600222333' }).expect(201);
    await cancelVisit(visit);
    expect(await waitlist.sweep()).toBe(1);
    await drain();
    // The salon switches to phone-only after the offer was sent.
    await ctx
      .http()
      .put(`${base}/cancellation-guard`)
      .set(owner.auth)
      .send({
        version: 0,
        enabled: true,
        maxChanges: null,
        windowHours: 720,
        lateCancelMinutes: null,
        maxNoShows: 1,
        action: 'phone_only',
      })
      .expect(200);

    const refused = await ctx
      .http()
      .post(`/v1/public/waitlist-offers/${offerTokenOf(ANNA)}/accept`)
      .send({})
      .expect(403);
    expectError(refused.body, 'BOOKING_PHONE_ONLY');
    // Anna's offer is over (not pending for 15 minutes), the time is not held any more …
    expect(
      (
        await ctx
          .http()
          .get(`/v1/public/waitlist-offers/${offerTokenOf(ANNA)}`)
          .expect(200)
      ).body.status,
    ).toBe('missed');
    expect(await ctx.prisma.appointment.count({ where: { locationId, status: 'held' } })).toBe(0);
    // … and the next sweep offers it to Bob straight away.
    expect(await waitlist.sweep()).toBe(1);
    await drain();
    expect(ctx.mail.lastTo(BOB)!.subject).toContain('Termin czeka');
  });

  it('no answer in time or "no": the next client in the queue gets the time; both wait on (164, owner 08.12.2026)', async () => {
    await holdMinutes(15);
    const day = dayAhead(4);
    const visit = await fillDay(day);
    await join(day, ANNA, { phone: '+48600111222' }).expect(201);
    await join(day, BOB, { phone: '+48600222333' }).expect(201);
    await cancelVisit(visit);
    expect(await waitlist.sweep()).toBe(1);
    await drain();
    const annaOffer = offerTokenOf(ANNA);
    expect(
      (await ctx.http().get(`/v1/public/waitlist-offers/${annaOffer}`).expect(200)).body,
    ).toMatchObject({ status: 'offered', needsPhone: false });

    // 16 minutes later Anna has not answered: the time goes to Bob.
    expect(await waitlist.sweep(Date.now() + 16 * 60_000)).toBe(1);
    await drain();
    expect(ctx.mail.lastTo(BOB)!.subject).toBe('Termin czeka na Ciebie: Barber Centrum');
    expect(
      (await ctx.http().get(`/v1/public/waitlist-offers/${annaOffer}`).expect(200)).body.status,
    ).toBe('missed');
    expectError(
      (await ctx.http().post(`/v1/public/waitlist-offers/${annaOffer}/accept`).send({}).expect(410))
        .body,
      'OFFER_GONE',
    );
    // Owner 08.12.2026: Anna stays on the list for any later time (not this one again).
    const annaEntry = await ctx.prisma.waitlistEntry.findFirstOrThrow({ where: { email: ANNA } });
    expect(annaEntry.status).toBe('waiting');
    expect(annaEntry.passedStarts).toHaveLength(1);

    // Bob says no: the time is free on the booking page for everyone.
    const bobOffer = offerTokenOf(BOB);
    const no = await ctx.http().post(`/v1/public/waitlist-offers/${bobOffer}/decline`).expect(200);
    expect(no.body.status).toBe('declined');
    await ctx.http().post(`/v1/public/waitlist-offers/${bobOffer}/decline`).expect(200);
    expectError(
      (await ctx.http().post(`/v1/public/waitlist-offers/${bobOffer}/accept`).send({}).expect(410))
        .body,
      'OFFER_GONE',
    );
    // Neither is offered the same time again; both still wait (Bob did not leave the list).
    expect(await waitlist.sweep()).toBe(0);
    expectError((await join(day, 'carol@example.com').expect(409)).body, 'SLOTS_AVAILABLE');
    expect(await ctx.prisma.appointment.count({ where: { locationId, status: 'held' } })).toBe(0);
    const listed = await ctx.http().get(`${base}/waitlist`).set(owner.auth).expect(200);
    expect(
      listed.body.items.map((e: { email: string; status: string }) => [e.email, e.status]),
    ).toEqual([
      [ANNA, 'waiting'],
      [BOB, 'waiting'],
    ]);
  });

  it('leaving with an open offer gives the time back; the salon sees who got an offer (164)', async () => {
    await holdMinutes(30);
    const day = dayAhead(5);
    const visit = await fillDay(day);
    await join(day, ANNA).expect(201);
    await drain();
    await cancelVisit(visit);
    expect(await waitlist.sweep()).toBe(1);
    const list = await ctx.http().get(`${base}/waitlist`).set(owner.auth).expect(200);
    expect(list.body.items[0]).toMatchObject({ email: ANNA, status: 'offered' });
    expect(list.body.items[0].notifiedAt).not.toBeNull();

    const left = await ctx
      .http()
      .post(`/v1/public/waitlist/${leaveToken(ANNA)}/cancel`)
      .expect(200);
    expect(left.body.status).toBe('cancelled');
    expect(await ctx.prisma.appointment.count({ where: { locationId, status: 'held' } })).toBe(0);
    // The offer email (sent after leaving) is not sent any more.
    const before = ctx.mail.allTo(ANNA).length;
    await drain();
    expect(ctx.mail.allTo(ANNA)).toHaveLength(before);
    expectError((await join(day, BOB).expect(409)).body, 'SLOTS_AVAILABLE');
  });

  it('the client can leave the list; then nothing is sent', async () => {
    const day = dayAhead(2);
    const visit = await fillDay(day);
    await join(day, BOB).expect(201);
    await drain();
    const token = leaveToken(BOB);
    const left = await ctx.http().post(`/v1/public/waitlist/${token}/cancel`).expect(200);
    expect(left.body.status).toBe('cancelled');
    await ctx.http().post(`/v1/public/waitlist/${token}/cancel`).expect(200);
    await ctx
      .http()
      .post(`${base}/appointments/${visit.id}/cancel`)
      .set(owner.auth)
      .send({ version: visit.version, reason: 'Choroba' })
      .expect(200);
    expect(await waitlist.sweep()).toBe(0);
    await ctx.http().get('/v1/public/waitlist/not-a-real-token-123456').expect(404);
  });

  it('only for full days within the booking horizon; at most 3 days per email', async () => {
    // A day with a free time: book it instead.
    expectError((await join(dayAhead(5)).expect(409)).body, 'SLOTS_AVAILABLE');
    // In the past or beyond the horizon (30 days).
    expectError((await join(dayAhead(-1)).expect(400)).body, 'WAITLIST_DATE');
    expectError((await join(dayAhead(40)).expect(400)).body, 'WAITLIST_DATE');
    // The terms must be accepted; the service must be the salon's.
    await join(dayAhead(5), ANNA, { acceptTerms: false }).expect(400);
    await join(dayAhead(5), ANNA, { serviceId: '0190f0f0-0000-7000-8000-000000000000' }).expect(
      404,
    );

    for (const n of [2, 3, 4, 6]) await fillDay(dayAhead(n));
    await join(dayAhead(2)).expect(201);
    await join(dayAhead(3)).expect(201);
    await join(dayAhead(4)).expect(201);
    expectError((await join(dayAhead(6)).expect(409)).body, 'WAITLIST_LIMIT');
    // Another client may still wait for that day; "any specialist" works too.
    await join(dayAhead(6), BOB, { staffId: undefined }).expect(201);
  });

  it('the salon sees who waits by day with contacts and can remove a client (50c)', async () => {
    const d2 = dayAhead(2);
    const d4 = dayAhead(4);
    await fillDay(d2);
    await fillDay(d4);
    await join(d4, ANNA, { phone: '+48 600 111 222' }).expect(201);
    await join(d2, BOB, { name: 'Bob Brown', staffId: undefined }).expect(201);
    await join(d2, 'carol@example.com', { name: 'Carol' }).expect(201);
    await drain();
    // Carol leaves from her email: she is not listed any more.
    await ctx
      .http()
      .post(`/v1/public/waitlist/${leaveToken('carol@example.com')}/cancel`)
      .expect(200);

    const list = await ctx.http().get(`${base}/waitlist`).set(owner.auth).expect(200);
    expect(list.body.from).toBe(localToday(Date.now(), TZ));
    expect(list.body.items.map((e: { name: string }) => e.name)).toEqual([
      'Bob Brown',
      'Anna Kowalska',
    ]);
    expect(list.body.items[0]).toMatchObject({
      date: d2,
      serviceName: 'Strzyżenie',
      staffId: null,
      staffName: null,
      email: BOB,
      phone: null,
      status: 'waiting',
      notifiedAt: null,
    });
    expect(list.body.items[1]).toMatchObject({
      date: d4,
      staffName: 'Kasia',
      email: ANNA,
      phone: '+48600111222',
    });
    // From a later day on.
    const later = await ctx.http().get(`${base}/waitlist?from=${d4}`).set(owner.auth).expect(200);
    expect(later.body.items).toHaveLength(1);
    await ctx.http().get(`${base}/waitlist?from=tomorrow`).set(owner.auth).expect(400);

    // Removing: no email, listed no more, twice is fine, the change log has it.
    const bob = list.body.items[0].id as string;
    const sent = ctx.mail.allTo(BOB).length;
    const removed = await ctx
      .http()
      .post(`${base}/waitlist/${bob}/remove`)
      .set(owner.auth)
      .expect(200);
    expect(removed.body.status).toBe('cancelled');
    await ctx.http().post(`${base}/waitlist/${bob}/remove`).set(owner.auth).expect(200);
    await drain();
    expect(ctx.mail.allTo(BOB)).toHaveLength(sent);
    const after = await ctx.http().get(`${base}/waitlist`).set(owner.auth).expect(200);
    expect(after.body.items.map((e: { name: string }) => e.name)).toEqual(['Anna Kowalska']);
    const log = await ctx
      .http()
      .get(`/v1/organizations/${orgId}/audit-log`)
      .set(owner.auth)
      .expect(200);
    expect(log.body.items[0]).toMatchObject({ action: 'waitlist.removed', entityId: bob });
    // A removed client is not told when a time frees up.
    expect(await waitlist.sweep()).toBe(0);
    await ctx
      .http()
      .post(`${base}/waitlist/0190f0f0-0000-7000-8000-000000000000/remove`)
      .set(owner.auth)
      .expect(404);
  });

  it("owner and the location's manager only; other salons see nothing (50c)", async () => {
    const day = dayAhead(3);
    await fillDay(day);
    await join(day).expect(201);
    const entry = (await ctx.http().get(`${base}/waitlist`).set(owner.auth).expect(200)).body
      .items[0].id as string;

    const manager = await signUp(ctx, 'manager@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: manager.userId,
        organizationId: orgId,
        role: 'manager',
        locations: { create: [{ locationId }] },
      },
    });
    const managed = await ctx.http().get(`${base}/waitlist`).set(manager.auth).expect(200);
    expect(managed.body.items).toHaveLength(1);

    const kasia = await signUp(ctx, 'kasia@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: kasia.userId,
        organizationId: orgId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    await ctx.http().get(`${base}/waitlist`).set(kasia.auth).expect(403);
    await ctx.http().post(`${base}/waitlist/${entry}/remove`).set(kasia.auth).expect(403);

    // Another salon's owner: their own salon's path with this entry, or this salon's path.
    const other = await signUp(ctx, 'other@example.com');
    const otherOrg = await createOrgWithLocation(ctx, other, 'Inny');
    const otherBase = `/v1/organizations/${otherOrg.orgId}/locations/${otherOrg.locationId}`;
    await ctx.http().post(`${otherBase}/waitlist/${entry}/remove`).set(other.auth).expect(404);
    expect(
      (await ctx.http().get(`${otherBase}/waitlist`).set(other.auth).expect(200)).body.items,
    ).toEqual([]);
    await ctx.http().get(`${base}/waitlist`).set(other.auth).expect(404);
    expect(
      (await ctx.http().get(`${base}/waitlist`).set(owner.auth).expect(200)).body.items,
    ).toHaveLength(1);
  });
});

/** Signs in through the client app (mobile) and returns the auth header. */
async function clientSignIn(email: string): Promise<{ Authorization: string }> {
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
  const res = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code, clientType: 'mobile' })
    .expect(200);
  return { Authorization: `Bearer ${res.body.token}` };
}

describe('waiting list in the client app (51)', () => {
  it('the client joins with their own email, sees their days and leaves', async () => {
    const d2 = dayAhead(2);
    const d3 = dayAhead(3);
    await fillDay(d2);
    await fillDay(d3);
    const anna = await clientSignIn(ANNA);
    await ctx.http().get('/v1/client/waitlist').expect(401);
    await ctx.http().post(`/v1/client/waitlist/locations/${slug}`).send({}).expect(401);

    const body = { serviceId, staffId, date: d3, name: 'Anna', locale: 'pl', acceptTerms: true };
    const joined = await ctx
      .http()
      .post(`/v1/client/waitlist/locations/${slug}`)
      .set(anna)
      .send(body)
      .expect(201);
    expect(joined.body).toEqual({ date: d3, status: 'waiting', alreadyWaiting: false });
    // An email in the body is not accepted: it is always the signed-in client's.
    await ctx
      .http()
      .post(`/v1/client/waitlist/locations/${slug}`)
      .set(anna)
      .send({ ...body, date: d2, staffId: undefined, email: BOB })
      .expect(400);
    await ctx
      .http()
      .post(`/v1/client/waitlist/locations/${slug}`)
      .set(anna)
      .send({ ...body, date: d2, staffId: undefined })
      .expect(201);
    // Same rules as the booking page.
    expectError(
      (
        await ctx
          .http()
          .post(`/v1/client/waitlist/locations/${slug}`)
          .set(anna)
          .send({ ...body, date: dayAhead(5) })
          .expect(409)
      ).body,
      'SLOTS_AVAILABLE',
    );
    await drain();
    expect(ctx.mail.lastTo(ANNA)?.subject).toBe('Jesteś na liście oczekujących');
    // Bob (booking page) is not shown to Anna.
    await join(d3, BOB).expect(201);

    const list = await ctx.http().get('/v1/client/waitlist').set(anna).expect(200);
    expect(list.body.items).toHaveLength(2);
    expect(list.body.items[0]).toMatchObject({
      salon: { name: 'Barber Centrum', slug, timezone: TZ },
      serviceName: 'Strzyżenie',
      staffId: null,
      staffName: null,
      date: d2,
      status: 'waiting',
      notifiedAt: null,
    });
    expect(list.body.items[1]).toMatchObject({ date: d3, staffName: 'Kasia' });
    expect(JSON.stringify(list.body)).not.toContain(BOB);

    // Leaving: twice is fine; not listed any more; another client gets 404.
    const id = list.body.items[0].id as string;
    const left = await ctx.http().post(`/v1/client/waitlist/${id}/cancel`).set(anna).expect(200);
    expect(left.body.status).toBe('cancelled');
    await ctx.http().post(`/v1/client/waitlist/${id}/cancel`).set(anna).expect(200);
    const bob = await clientSignIn(BOB);
    await ctx.http().post(`/v1/client/waitlist/${id}/cancel`).set(bob).expect(404);
    await ctx.http().post('/v1/client/waitlist/not-an-id/cancel').set(bob).expect(404);
    const after = await ctx.http().get('/v1/client/waitlist').set(anna).expect(200);
    expect(after.body.items.map((e: { date: string }) => e.date)).toEqual([d3]);
    const bobs = await ctx.http().get('/v1/client/waitlist').set(bob).expect(200);
    expect(bobs.body.items).toHaveLength(1);
  });

  it('loyalty (owner 30.11.2026): only an entry joined in the client app is marked as booked in the app', async () => {
    const day = dayAhead(2);
    await fillDay(day);
    const body = { serviceId, staffId, date: day, name: 'Anna', locale: 'pl', acceptTerms: true };
    // The website's "Moje wizyty" (clientType "web", cookie session).
    await ctx.http().post('/v1/client/auth/code').send({ email: BOB, locale: 'pl' }).expect(202);
    const web = await ctx
      .http()
      .post('/v1/client/auth/verify')
      .send({ email: BOB, code: ctx.mail.lastTo(BOB)?.text.match(/\b(\d{6})\b/)?.[1] })
      .expect(200);
    const cookie = ([] as string[])
      .concat(web.headers['set-cookie'] ?? [])
      .map((c) => c.split(';')[0])
      .join('; ');
    await ctx
      .http()
      .post(`/v1/client/waitlist/locations/${slug}`)
      .set('Cookie', cookie)
      .send(body)
      .expect(201);
    const anna = await clientSignIn(ANNA);
    await ctx.http().post(`/v1/client/waitlist/locations/${slug}`).set(anna).send(body).expect(201);
    // A field in the request is ignored: the session decides.
    await join(day, 'carl@example.com', { bookedInApp: true }).expect(201);
    const entries = await ctx.prisma.waitlistEntry.findMany({ orderBy: { email: 'asc' } });
    expect(entries.map((e) => [e.email, e.bookedInApp])).toEqual([
      [ANNA, true],
      [BOB, false],
      ['carl@example.com', false],
    ]);
  });

  it('Q8 → owner 08.12.2026: no silent automatic booking — a held time to confirm instead', async () => {
    await holdMinutes(15);
    const day = dayAhead(3);
    const visit = await fillDay(day);
    const anna = await clientSignIn(ANNA);
    const body = { serviceId, staffId, date: day, name: 'Anna', locale: 'pl', acceptTerms: true };
    // Older apps still send `autoBook`: accepted and ignored (no phone needed any more).
    await ctx
      .http()
      .post(`/v1/client/waitlist/locations/${slug}`)
      .set(anna)
      .send({ ...body, autoBook: true, phone: '+48 600 111 222' })
      .expect(201);
    // The booking page cannot ask for it either: ignored.
    await join(day, BOB, { phone: '+48600222333', autoBook: true }).expect(201);
    const listed = await ctx.http().get(`${base}/waitlist`).set(owner.auth).expect(200);
    expect(
      listed.body.items.map((e: { email: string; autoBook: boolean }) => [e.email, e.autoBook]),
    ).toEqual([
      [ANNA, false],
      [BOB, false],
    ]);
    await drain();
    // The "you are on the list" email says the time will be held for her to confirm.
    const welcome = ctx.mail.lastTo(ANNA)!;
    expect(welcome.subject).toBe('Jesteś na liście oczekujących');
    expect(welcome.text).toContain('przytrzymamy go dla Ciebie przez 15 minut');
    expect(welcome.text).not.toContain('zarezerwujemy');

    // The salon cancels the visit: the time is held for Anna, nothing is booked by itself.
    await cancelVisit(visit);
    expect(await waitlist.sweep()).toBe(1);
    expect(await ctx.prisma.appointment.count({ where: { locationId, status: 'confirmed' } })).toBe(
      0,
    );
    expect(await ctx.prisma.appointment.count({ where: { locationId, status: 'held' } })).toBe(1);
    const entry = await ctx.prisma.waitlistEntry.findFirstOrThrow({ where: { email: ANNA } });
    expect(entry.status).toBe('offered');
    await drain();
    expect(ctx.mail.lastTo(ANNA)!.subject).toBe('Termin czeka na Ciebie: Barber Centrum');

    // An old entry that asked for automatic booking (before 08.12.2026) gets an offer too.
    await ctx.prisma.waitlistEntry.updateMany({
      where: { email: BOB },
      data: { autoBook: true },
    });
    const other = await fillDay(dayAhead(4));
    await ctx.prisma.waitlistEntry.updateMany({
      where: { email: BOB },
      data: { date: new Date(`${dayAhead(4)}T00:00:00.000Z`) },
    });
    await cancelVisit(other);
    expect(await waitlist.sweep()).toBe(1);
    const bob = await ctx.prisma.waitlistEntry.findFirstOrThrow({ where: { email: BOB } });
    expect(bob.status).toBe('offered');
    expect(await ctx.prisma.appointment.count({ where: { locationId, status: 'confirmed' } })).toBe(
      0,
    );
  });
});

/** Owner 08.12.2026: two 45-minute times a day, 09:00 and 13:00, both booked by walk-ins. */
async function twoTimesFull(date: string): Promise<{ nine: Visit; one: Visit }> {
  await ctx
    .http()
    .put(`${base}/staff/${staffId}/working-hours`)
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [
          { start: '09:00', end: '09:45' },
          { start: '13:00', end: '13:45' },
        ],
      })),
    })
    .expect(200);
  const at = async (hh: number, phone: string): Promise<Visit> =>
    (
      await ctx
        .http()
        .post(`${base}/appointments`)
        .set(owner.auth)
        .send({
          serviceId,
          staffId,
          start: new Date(zonedToInstant(date, hh * 60, TZ)).toISOString(),
          customer: { name: 'Jan Nowak', phone },
        })
        .expect(201)
    ).body;
  return { nine: await at(9, '+48600000001'), one: await at(13, '+48600000002') };
}
type Visit = { id: string; version: number };

const PHONE_TOKEN = 'ExponentPushToken[AnnaWaitlist00001]';

describe('waiting list: "od – do" and confirming a held time (owner 08.12.2026)', () => {
  it('a time window: only free times inside it count and are offered', async () => {
    // Pure rule: start at or after "od", end by "do" (45 minutes from 13:00 ends 13:45).
    const slots = [
      { start: 'a', time: '09:00' },
      { start: 'b', time: '13:00' },
      { start: 'c', time: '18:30' },
    ];
    expect(inWindow({ windowFrom: 720, windowTo: 1140 }, slots, 45).map((x) => x.time)).toEqual([
      '13:00',
    ]);
    expect(inWindow({ windowFrom: 720, windowTo: 810 }, slots, 45)).toEqual([]);
    expect(inWindow({ windowFrom: null, windowTo: null }, slots, 45)).toHaveLength(3);

    const day = dayAhead(3);
    const { nine, one } = await twoTimesFull(day);
    await cancelVisit(nine); // 09:00 is free, 13:00 is not.
    // The whole day has a free time: book it …
    expectError((await join(day).expect(409)).body, 'SLOTS_AVAILABLE');
    expectError(
      (await join(day, BOB, { windowFrom: '08:00', windowTo: '10:00' }).expect(409)).body,
      'SLOTS_AVAILABLE',
    );
    // … but nothing is free between 12:00 and 19:00: Anna may wait for that.
    await join(day, ANNA, { windowFrom: '12:00', windowTo: '19:00' }).expect(201);
    // Both ends, "od" before "do" (at least 30 minutes), real hours.
    for (const bad of [
      { windowFrom: '12:00' },
      { windowTo: '19:00' },
      { windowFrom: '19:00', windowTo: '12:00' },
      { windowFrom: '12:00', windowTo: '12:15' },
      { windowFrom: '25:00', windowTo: '26:00' },
      { windowFrom: '12', windowTo: '19' },
    ]) {
      await join(day, 'carol@example.com', bad).expect(400);
    }
    await drain();
    expect(ctx.mail.lastTo(ANNA)!.text).toContain('12:00–19:00');
    const shown = await ctx
      .http()
      .get(`/v1/public/waitlist/${leaveToken(ANNA)}`)
      .expect(200);
    expect(shown.body).toMatchObject({ windowFrom: '12:00', windowTo: '19:00', status: 'waiting' });

    // 09:00 is outside her window: not offered, not held.
    expect(await waitlist.sweep()).toBe(0);
    expect(await ctx.prisma.appointment.count({ where: { locationId, status: 'held' } })).toBe(0);

    // 13:00 frees up: inside the window, held for her 30 minutes (new salons hold 30).
    await cancelVisit(one);
    expect(await waitlist.sweep()).toBe(1);
    await drain();
    const offer = ctx.mail.lastTo(ANNA)!;
    expect(offer.subject).toBe('Termin czeka na Ciebie: Barber Centrum');
    expect(offer.text).toContain('godz. 13:00');
    expect(offer.text).toContain('przez 30 minut');
    const listed = await ctx.http().get(`${base}/waitlist`).set(owner.auth).expect(200);
    expect(listed.body.items).toHaveLength(1);
    expect(listed.body.items[0]).toMatchObject({
      email: ANNA,
      windowFrom: '12:00',
      windowTo: '19:00',
      status: 'offered',
      offerTime: '13:00',
    });
    const until = Date.parse(listed.body.items[0].offerExpiresAt) - Date.now();
    expect(until).toBeGreaterThan(29 * 60_000);
    expect(until).toBeLessThanOrEqual(30 * 60_000);
  });

  it('booking a time outside the client’s hours leaves them on the list; a suitable one ends it and frees the held time', async () => {
    const day = dayAhead(3);
    const { nine, one } = await twoTimesFull(day);
    await join(day, ANNA, { windowFrom: '12:00', windowTo: '19:00' }).expect(201);
    const book = async (minute: number) => {
      const { body: hold } = await ctx
        .http()
        .post(`/v1/public/locations/${slug}/holds`)
        .send({
          serviceId,
          staffId,
          start: new Date(zonedToInstant(day, minute, TZ)).toISOString(),
        })
        .expect(201);
      const path = `/v1/public/holds/${hold.holdId}`;
      const contact = { name: 'Anna Kowalska', phone: '+48600111222', email: ANNA, locale: 'pl' };
      await ctx
        .http()
        .post(`${path}/code`)
        .send({ holdToken: hold.holdToken, ...contact, acceptTerms: true })
        .expect(202);
      const code = ctx.mail.lastTo(ANNA)?.text.match(/\b(\d{6})\b/)?.[1];
      await ctx
        .http()
        .post(`${path}/confirm`)
        .send({ holdToken: hold.holdToken, code })
        .expect(200);
    };
    const entry = () => ctx.prisma.waitlistEntry.findFirstOrThrow({ where: { email: ANNA } });
    await cancelVisit(nine);
    await book(9 * 60);
    expect((await entry()).status).toBe('waiting');

    await cancelVisit(one);
    expect(await waitlist.sweep()).toBe(1);
    const offered = await entry();
    expect(offered.status).toBe('offered');
    // The offer holds 13:00 for the entry; the client books another suitable time by themselves.
    await ctx
      .http()
      .put(`${base}/staff/${staffId}/working-hours`)
      .set(owner.auth)
      .send({
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '09:00', end: '16:00' }],
        })),
      })
      .expect(200);
    await book(15 * 60);
    expect((await entry()).status).toBe('booked');
    expect(
      await ctx.prisma.appointment.findUniqueOrThrow({
        where: { id: offered.offerAppointmentId! },
      }),
    ).toMatchObject({ status: 'expired' });
  });

  it('"any specialist": the client’s hours are checked against each specialist’s own time of the service', async () => {
    const slots = [{ time: '13:00', staffIds: ['quick', 'slow'] }];
    const own = new Map([
      ['quick', 30],
      ['slow', 90],
    ]);
    expect(inWindow({ windowFrom: 780, windowTo: 840 }, slots, 60, own)).toEqual([
      { time: '13:00', staffIds: ['quick'] },
    ]);
    expect(inWindow({ windowFrom: 780, windowTo: 800 }, slots, 60, own)).toEqual([]);

    // Kasia needs 90 minutes for what the price list says takes 45: 09:00–10:30.
    const day = dayAhead(3);
    await ctx.prisma.staffService.updateMany({
      where: { staffId, serviceId },
      data: { durationMinutes: 90 },
    });
    await ctx
      .http()
      .put(`${base}/staff/${staffId}/working-hours`)
      .set(owner.auth)
      .send({
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '09:00', end: '10:30' }],
        })),
      })
      .expect(200);
    const short = { staffId: undefined, windowFrom: '09:00', windowTo: '10:00' };
    await join(day, ANNA, short).expect(201);
    expect(await waitlist.sweep()).toBe(0);
    expectError(
      (await join(day, BOB, { ...short, windowTo: '10:30' }).expect(409)).body,
      'SLOTS_AVAILABLE',
    );
  });

  it('a signed-in client: push + the app show the held time; confirm in the app books it, only for its owner', async () => {
    await holdMinutes(0); // The salon holds nothing; a signed-in client still gets 30 minutes.
    const day = dayAhead(3);
    const visit = await fillDay(day);
    const anna = await clientSignIn(ANNA);
    await ctx
      .http()
      .post('/v1/client/push-devices')
      .set(anna)
      .send({ token: PHONE_TOKEN, platform: 'ios', locale: 'pl' })
      .expect(204);
    const body = { serviceId, staffId, date: day, name: 'Anna', locale: 'pl', acceptTerms: true };
    await ctx
      .http()
      .post(`/v1/client/waitlist/locations/${slug}`)
      .set(anna)
      .send({ ...body, windowFrom: '08:00', windowTo: '12:00' })
      .expect(201);
    const bob = await clientSignIn(BOB);
    await ctx
      .http()
      .post(`/v1/client/waitlist/locations/${slug}`)
      .set(bob)
      .send({ ...body, name: 'Bob' })
      .expect(201);
    await drain();
    ctx.clientPush.clear();
    const mine = await ctx.http().get('/v1/client/waitlist').set(anna).expect(200);
    expect(mine.body.items[0]).toMatchObject({
      status: 'waiting',
      windowFrom: '08:00',
      windowTo: '12:00',
      offer: null,
      autoBook: false,
    });
    const id = mine.body.items[0].id as string;
    // Nothing held yet: nothing to confirm.
    expectError(
      (
        await ctx
          .http()
          .post(`/v1/client/waitlist/${id}/confirm`)
          .set(anna)
          .send({ phone: '+48600111222' })
          .expect(410)
      ).body,
      'OFFER_GONE',
    );

    await cancelVisit(visit);
    expect(await waitlist.sweep()).toBe(1);
    // Held, not booked: no silent booking.
    expect(await ctx.prisma.appointment.count({ where: { locationId, status: 'confirmed' } })).toBe(
      0,
    );
    await drain();
    // The push: «Zwolnił się termin {day}, {time} — potwierdź w ciągu 30 min».
    const pushes = ctx.clientPush.to(PHONE_TOKEN);
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({
      title: 'Termin czeka na Ciebie',
      data: { type: 'waitlist_offer', waitlistEntryId: id },
    });
    expect(pushes[0]!.body).toMatch(/^Zwolnił się termin .+, 09:00 — potwierdź w ciągu 30 min · /);
    expect(pushes[0]!.body).toContain('Barber Centrum');
    // The same offer in the email (the link stays) …
    expect(ctx.mail.lastTo(ANNA)!.text).toContain('przez 30 minut');
    // … and in the app: the waiting list in "Moje wizyty" with the time and until when.
    const offered = await ctx.http().get('/v1/client/waitlist').set(anna).expect(200);
    expect(offered.body.items[0]).toMatchObject({
      id,
      status: 'offered',
      offer: {
        date: day,
        time: '09:00',
        staffName: 'Kasia',
        durationMinutes: 45,
        needsPhone: true,
      },
    });
    const left = Date.parse(offered.body.items[0].offer.expiresAt) - Date.now();
    expect(left).toBeGreaterThan(29 * 60_000);
    // Bob sees nothing of Anna's and cannot answer for her.
    const bobs = await ctx.http().get('/v1/client/waitlist').set(bob).expect(200);
    expect(bobs.body.items.map((e: { status: string }) => e.status)).toEqual(['waiting']);
    await ctx.http().post(`/v1/client/waitlist/${id}/confirm`).set(bob).send({}).expect(404);
    await ctx.http().post(`/v1/client/waitlist/${id}/decline`).set(bob).expect(404);
    await ctx.http().post(`/v1/client/waitlist/${id}/confirm`).send({}).expect(401);
    expect((await ctx.prisma.waitlistEntry.findUniqueOrThrow({ where: { id } })).status).toBe(
      'offered',
    );

    // Anna confirms in the app (a phone is needed for the visit).
    expectError(
      (await ctx.http().post(`/v1/client/waitlist/${id}/confirm`).set(anna).send({}).expect(400))
        .body,
      'PHONE_REQUIRED',
    );
    const confirmed = await ctx
      .http()
      .post(`/v1/client/waitlist/${id}/confirm`)
      .set(anna)
      .send({ phone: '+48 600 111 222' })
      .expect(200);
    expect(confirmed.body).toMatchObject({ id, status: 'booked', offer: null });
    // Twice is fine.
    await ctx.http().post(`/v1/client/waitlist/${id}/confirm`).set(anna).send({}).expect(200);
    const booked = await ctx.prisma.appointment.findMany({
      where: { locationId, status: 'confirmed' },
      include: { customer: true },
    });
    expect(booked).toHaveLength(1);
    expect(booked[0]!.customer).toMatchObject({ email: ANNA, phone: '+48600111222' });
    // Confirmed in the client app: the visit earns loyalty (owner 30.11.2026).
    expect(booked[0]!.bookedInApp).toBe(true);
    const salon = await ctx.http().get(`${base}/waitlist`).set(owner.auth).expect(200);
    expect(
      salon.body.items.map((e: { email: string; status: string }) => [e.email, e.status]),
    ).toEqual([
      [ANNA, 'booked'],
      [BOB, 'waiting'],
    ]);
    // Bob was never offered this time (it was Anna's).
    expect(await waitlist.sweep()).toBe(0);
  });

  it('30 minutes without an answer: the time goes to the next client; the first waits on for a later time', async () => {
    await holdMinutes(0);
    const day = dayAhead(4);
    const { nine, one } = await twoTimesFull(day);
    const anna = await clientSignIn(ANNA);
    const bob = await clientSignIn(BOB);
    const body = { serviceId, staffId, date: day, name: 'Klient', locale: 'pl', acceptTerms: true };
    for (const who of [anna, bob]) {
      await ctx
        .http()
        .post(`/v1/client/waitlist/locations/${slug}`)
        .set(who)
        .send({ ...body, phone: '+48600333444' })
        .expect(201);
    }
    const annaId = (await ctx.http().get('/v1/client/waitlist').set(anna).expect(200)).body.items[0]
      .id as string;
    const bobId = (await ctx.http().get('/v1/client/waitlist').set(bob).expect(200)).body.items[0]
      .id as string;

    await cancelVisit(nine);
    expect(await waitlist.sweep()).toBe(1);
    expect(
      (await ctx.prisma.waitlistEntry.findUniqueOrThrow({ where: { id: annaId } })).status,
    ).toBe('offered');
    await drain();
    expect(ctx.mail.lastTo(ANNA)!.text).toContain('przez 30 minut');
    // 29 minutes: still Anna's.
    expect(await waitlist.sweep(Date.now() + 29 * 60_000)).toBe(0);
    // 31 minutes: let go — Bob gets 09:00 held; Anna stays on the list.
    expect(await waitlist.sweep(Date.now() + 31 * 60_000)).toBe(1);
    const annaNow = await ctx.http().get('/v1/client/waitlist').set(anna).expect(200);
    expect(annaNow.body.items[0]).toMatchObject({ id: annaId, status: 'waiting', offer: null });
    expectError(
      (
        await ctx
          .http()
          .post(`/v1/client/waitlist/${annaId}/confirm`)
          .set(anna)
          .send({})
          .expect(410)
      ).body,
      'OFFER_GONE',
    );
    const bobNow = await ctx.http().get('/v1/client/waitlist').set(bob).expect(200);
    expect(bobNow.body.items[0]).toMatchObject({ id: bobId, status: 'offered' });
    expect(bobNow.body.items[0].offer.time).toBe('09:00');
    await drain();
    expect(ctx.mail.lastTo(BOB)!.subject).toBe('Termin czeka na Ciebie: Barber Centrum');

    // Bob says no in the app: the time is released; he stays on the list (no "Wypisz się").
    const declined = await ctx
      .http()
      .post(`/v1/client/waitlist/${bobId}/decline`)
      .set(bob)
      .expect(200);
    expect(declined.body).toMatchObject({ status: 'waiting', offer: null });
    await ctx.http().post(`/v1/client/waitlist/${bobId}/decline`).set(bob).expect(200);
    expect(await ctx.prisma.appointment.count({ where: { locationId, status: 'held' } })).toBe(0);
    // Neither is offered 09:00 again; it is free on the booking page.
    expect(await waitlist.sweep()).toBe(0);
    const free = await ctx
      .http()
      .get(`/v1/public/locations/${slug}/availability`)
      .query({ serviceId, staffId, from: day, to: day })
      .expect(200);
    expect(free.body.slots.map((x: { time: string }) => x.time)).toEqual(['09:00']);

    // 13:00 frees up later: Anna (first in the queue) gets it and confirms in the app.
    await cancelVisit(one);
    expect(await waitlist.sweep()).toBe(1);
    const taken = await ctx
      .http()
      .post(`/v1/client/waitlist/${annaId}/confirm`)
      .set(anna)
      .send({})
      .expect(200);
    expect(taken.body.status).toBe('booked');
    const visit = await ctx.prisma.appointment.findFirstOrThrow({
      where: { locationId, status: 'confirmed', customer: { email: ANNA } },
    });
    expect(new Date(visit.startAt).toISOString()).toBe(
      new Date(zonedToInstant(day, 13 * 60, TZ)).toISOString(),
    );
    // "Wypisz się" still leaves the list for good.
    const left = await ctx.http().post(`/v1/client/waitlist/${bobId}/cancel`).set(bob).expect(200);
    expect(left.body.status).toBe('cancelled');
  });
});

it.each(['cancel', 'decline', 'confirm'] as const)(
  'J039: client waitlist contract through %s',
  async (action) => {
    const anna = await clientSignIn(ANNA);
    const bob = await clientSignIn(BOB);
    const url = '/v1/client/waitlist';
    const contract = (method: 'get' | 'post', suffix = '') =>
      clientResponse(method, 'waitlist' + suffix, ANNA, 'Anna Private', '600111222');
    const list = () => ctx.http().get(url).set(anna).expect(200).expect(contract('get'));
    expectError((await ctx.http().get(url).expect(401)).body, 'UNAUTHORIZED');
    expect((await list()).body.items).toEqual([]);
    const date = dayAhead(3);
    const visit = await fillDay(date);
    const joinUrl = url + '/locations/' + slug;
    expectError(
      (await ctx.http().post(joinUrl).set(anna).send({}).expect(400)).body,
      'VALIDATION_ERROR',
    );
    const specific = action === 'confirm';
    const joined = await ctx
      .http()
      .post(joinUrl)
      .set(anna)
      .send({
        serviceId,
        date,
        name: 'Anna Private',
        locale: 'pl',
        acceptTerms: true,
        ...(specific ? { staffId, windowFrom: '08:00', windowTo: '12:00' } : {}),
      })
      .expect(201)
      .expect(contract('post', '/locations/{slug}'));
    expect(joined.body).toEqual({ date, status: 'waiting', alreadyWaiting: false });
    const [entry] = (await list()).body.items;
    expect(entry).toMatchObject({
      status: 'waiting',
      staffId: specific ? staffId : null,
      windowFrom: specific ? '08:00' : null,
      offer: null,
    });
    const endpoint = url + '/' + entry.id + '/' + action;
    if (action !== 'cancel') {
      await cancelVisit(visit);
      expect(await waitlist.sweep()).toBe(1);
      expect((await list()).body.items[0].offer).toMatchObject({ time: '09:00', needsPhone: true });
    }
    const payload = action === 'confirm' ? { phone: '+48600111222' } : {};
    expectError(
      (await ctx.http().post(endpoint).set(bob).send(payload).expect(404)).body,
      'NOT_FOUND',
    );
    const result = await ctx
      .http()
      .post(endpoint)
      .set(anna)
      .send(payload)
      .expect(200)
      .expect(contract('post', '/{id}/' + action));
    const status = { cancel: 'cancelled', decline: 'waiting', confirm: 'booked' }[action];
    expect(result.body).toMatchObject({ id: entry.id, status, offer: null });
  },
);
