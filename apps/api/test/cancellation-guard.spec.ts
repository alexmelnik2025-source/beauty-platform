import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_GUARD,
  sameDayMoveNotice,
  evaluateGuard,
  type GuardIncident,
} from '../src/cancellation-guard/cancellation-guard.service';
import { PublicBookingService } from '../src/booking/public-booking.service';
import { OutboxService } from '../src/booking/outbox.service';
import { registeredResponseSchema } from '../src/common/openapi';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  LOCATION,
  signUp,
  resetState,
  type SignedInUser,
  type TestContext,
} from './helpers';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

let ctx: TestContext;
let owner: SignedInUser;
let staffUser: SignedInUser;
let orgId: string;
let base: string;
let guardUrl: string;
let slug: string;
let serviceId: string;
let staffId: string;
let slot = 0;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  slot = 0;
  owner = await signUp(ctx, 'owner@example.com');
  let locationId: string;
  ({ orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, 'Barber'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  guardUrl = `${base}/cancellation-guard`;
  serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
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
  staffUser = await signUp(ctx, 'kasia@example.com');
  await ctx.prisma.membership.create({
    data: {
      userId: staffUser.userId,
      organizationId: orgId,
      role: 'staff',
      locations: { create: [{ locationId }] },
    },
  });
});

/** A visit booked by the salon for the client with this email; returns its id and client. */
async function book(
  email: string,
  name = 'Jan Nowak',
): Promise<{ id: string; customerId: string }> {
  slot += 1;
  const start = new Date(Math.ceil(Date.now() / HOUR) * HOUR + 3 * DAY + slot * HOUR);
  const res = await ctx
    .http()
    .post(`${base}/appointments`)
    .set(owner.auth)
    .send({
      serviceId,
      staffId,
      start: start.toISOString(),
      allowOutsideHours: true,
      customer: { name, phone: `+4860000${String(1000 + slot)}`, email },
    });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return { id: res.body.id, customerId: res.body.customer.id };
}

/** The client cancelled (or moved) the visit at `at`; the visit was to start at `visitStart`. */
async function clientChange(
  email: string,
  type: 'cancelled' | 'rescheduled',
  at: Date,
  visitStart = new Date(at.getTime() + 2 * DAY),
  actor: 'customer' | 'staff' = 'customer',
): Promise<string> {
  const visit = await book(email);
  await ctx.prisma.appointment.update({
    where: { id: visit.id },
    data: {
      startAt: visitStart,
      endAt: new Date(visitStart.getTime() + 30 * MINUTE),
      blockedUntil: new Date(visitStart.getTime() + 30 * MINUTE),
      ...(type === 'cancelled'
        ? {
            status: 'cancelled',
            cancelledAt: at,
            cancelledBy: actor === 'customer' ? 'customer' : 'salon',
          }
        : {}),
    },
  });
  await ctx.prisma.appointmentEvent.create({
    data: { appointmentId: visit.id, type, actor, createdAt: at },
  });
  return visit.customerId;
}

/** A missed visit `daysAgo` days ago. */
async function noShow(email: string, daysAgo: number, discountGrosze = 0): Promise<string> {
  const visit = await book(email);
  const start = new Date(Date.now() - daysAgo * DAY);
  await ctx.prisma.appointment.update({
    where: { id: visit.id },
    data: {
      startAt: start,
      endAt: new Date(start.getTime() + 30 * MINUTE),
      blockedUntil: new Date(start.getTime() + 30 * MINUTE),
      status: 'no_show',
      discountGrosze,
    },
  });
  return visit.customerId;
}

async function setGuard(settings: object, version = 0) {
  return ctx
    .http()
    .put(guardUrl)
    .set(owner.auth)
    .send({
      version,
      enabled: true,
      maxChanges: null,
      windowHours: 720,
      lateCancelMinutes: null,
      maxNoShows: null,
      action: 'phone_only',
      ...settings,
    })
    .expect(200);
}

const marked = async () =>
  (await ctx.http().get(`${guardUrl}/clients`).set(owner.auth).expect(200)).body;

describe('cancellation guard: settings', () => {
  it('drops a corrected no-show and does not charge it again if marked after release', async () => {
    await setGuard({ maxNoShows: 1 });
    const customerId = await noShow('jan@example.com', 3);
    const { id } = await ctx.prisma.appointment.findFirstOrThrow({ where: { customerId } });
    expect((await marked()).items).toHaveLength(1);
    await ctx.prisma.appointment.update({ where: { id }, data: { status: 'completed' } });
    expect((await marked()).items).toEqual([]);
    await ctx
      .http()
      .post(`${guardUrl}/clients/${customerId}/release`)
      .set(owner.auth)
      .send({})
      .expect(200);
    await ctx.prisma.appointment.update({ where: { id }, data: { status: 'no_show' } });
    const card = await ctx
      .http()
      .get(`${guardUrl}/clients/${customerId}`)
      .set(owner.auth)
      .expect(200);
    expect(card.body).toMatchObject({
      flagged: false,
      noShows: 0,
      noShowAmountGrosze: 0,
      history: [{ type: 'released' }, { type: 'no_show' }],
    });
  });

  it('limits personal rules to customers visible to the manager, even with the guard off', async () => {
    const { customerId } = await book('jan@example.com');
    await ctx
      .http()
      .put(`${guardUrl}/clients/${customerId}/rule`)
      .set(owner.auth)
      .send({ rule: 'phone_only' })
      .expect(200);
    const branch = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations`)
      .set(owner.auth)
      .send(LOCATION)
      .expect(201);
    const manager = await signUp(ctx, 'manager@example.com');
    await ctx.prisma.membership.create({
      data: {
        userId: manager.userId,
        organizationId: orgId,
        role: 'manager',
        locations: { create: [{ locationId: branch.body.id }] },
      },
    });
    const clients = `/v1/organizations/${orgId}/locations/${branch.body.id}/cancellation-guard/clients`;
    const url = `${clients}/${customerId}`;
    await ctx
      .http()
      .get(`/v1/organizations/${orgId}/customers/${customerId}`)
      .set(manager.auth)
      .expect(404);
    expect((await ctx.http().get(clients).set(manager.auth).expect(200)).body.items).toEqual([]);
    await ctx.http().get(url).set(manager.auth).expect(404);
    await ctx.http().put(`${url}/rule`).set(manager.auth).send({ rule: 'trusted' }).expect(404);
    await ctx.http().post(`${url}/release`).set(manager.auth).send({}).expect(404);
    expect((await ctx.http().get(url).set(owner.auth).expect(200)).body).toMatchObject({
      rule: 'phone_only',
      flagged: true,
      releasedAt: null,
    });
  });

  it('hides release notes and refuses edits after the salon anonymizes a customer', async () => {
    const id = await noShow('jan@example.com', 2);
    const url = `${guardUrl}/clients/${id}`;
    await ctx.http().post(`${url}/release`).set(owner.auth).send({ note: 'Jan Nowak' }).expect(200);
    const { version } = await ctx.prisma.customer.findUniqueOrThrow({ where: { id } });
    await ctx
      .http()
      .post(`/v1/organizations/${orgId}/customers/${id}/anonymize`)
      .set(owner.auth)
      .send({ version })
      .expect(200);
    await ctx.http().get(url).set(owner.auth).expect(404);
    await ctx.http().post(`${url}/release`).set(owner.auth).send({}).expect(404);
    await ctx.http().put(`${url}/rule`).set(owner.auth).send({ rule: 'prepay' }).expect(404);
    expect(await ctx.prisma.cancellationGuardRelease.count({ where: { customerId: id } })).toBe(1);
    expect(await ctx.prisma.customer.findUniqueOrThrow({ where: { id } })).toMatchObject({
      guardRule: 'salon',
    });
  });

  it('keeps each reschedule destination when the client moves again and cancels', async () => {
    await setGuard({ maxChanges: 3, lateCancelMinutes: 120 });
    const { id, customerId } = await book('jan@example.com');
    const now = Date.now();
    const first = new Date(now + HOUR);
    const last = new Date(now + HOUR + 7 * DAY);
    const cancelledAt = new Date(now - MINUTE);
    await ctx.prisma.appointment.update({
      where: { id },
      data: {
        startAt: last,
        endAt: new Date(+last + 30 * MINUTE),
        blockedUntil: new Date(+last + 30 * MINUTE),
        status: 'cancelled',
        cancelledBy: 'customer',
        cancelledAt,
        events: {
          create: [
            {
              type: 'rescheduled',
              actor: 'customer',
              createdAt: new Date(now - 3 * MINUTE),
              data: { to: first.toISOString() },
            },
            {
              type: 'rescheduled',
              actor: 'customer',
              createdAt: new Date(now - 2 * MINUTE),
              data: { from: first.toISOString(), to: last.toISOString() },
            },
            { type: 'cancelled', actor: 'customer', createdAt: cancelledAt },
          ],
        },
      },
    });
    const card = await ctx
      .http()
      .get(`${guardUrl}/clients/${customerId}`)
      .set(owner.auth)
      .expect(200);
    expect(card.body).toMatchObject({
      changes: 3,
      lateCancellations: 0,
      reasons: ['changes'],
      history: [
        { type: 'cancelled', visitStart: last.toISOString(), late: false },
        { type: 'rescheduled', visitStart: last.toISOString() },
        { type: 'rescheduled', visitStart: first.toISOString() },
      ],
    });
  });

  it('is off by default, saves with versions, needs a rule and writes the change log', async () => {
    const first = await ctx.http().get(guardUrl).set(owner.auth).expect(200);
    expect(first.body).toEqual({
      enabled: false,
      maxChanges: null,
      windowHours: 720,
      lateCancelMinutes: null,
      maxNoShows: null,
      action: 'approval',
      version: 0,
    });
    expect(registeredResponseSchema('CancellationGuard').safeParse(first.body).success).toBe(true);

    const noRule = await ctx
      .http()
      .put(guardUrl)
      .set(owner.auth)
      .send({ ...first.body, enabled: true })
      .expect(400);
    expectError(noRule.body, 'VALIDATION_ERROR');

    const saved = await setGuard({ maxNoShows: 2, action: 'prepay' });
    expect(saved.body).toMatchObject({
      enabled: true,
      maxNoShows: 2,
      action: 'prepay',
      version: 1,
    });

    // Someone saved in between: the old version is refused.
    const stale = await ctx
      .http()
      .put(guardUrl)
      .set(owner.auth)
      .send({ ...saved.body, version: 0 })
      .expect(409);
    expectError(stale.body, 'VERSION_CONFLICT');

    const off = await ctx
      .http()
      .put(guardUrl)
      .set(owner.auth)
      .send({ ...saved.body, enabled: false })
      .expect(200);
    expect(off.body).toMatchObject({ enabled: false, maxNoShows: 2, version: 2 });

    const log = await ctx.prisma.auditLog.findMany({
      where: { action: 'location.cancellation_guard_set' },
      orderBy: { createdAt: 'asc' },
    });
    expect(log.map((l) => l.metadata)).toEqual([
      { fields: ['enabled', 'maxNoShows', 'action'] },
      { fields: ['enabled'] },
    ]);
  });

  it('is only for owners and managers', async () => {
    await ctx.http().get(guardUrl).set(staffUser.auth).expect(403);
    await ctx.http().get(`${guardUrl}/clients`).set(staffUser.auth).expect(403);
    await ctx
      .http()
      .put(guardUrl)
      .set(staffUser.auth)
      .send({ ...DEFAULT_GUARD, version: 0 })
      .expect(403);
  });
});

describe('cancellation guard: marked clients', () => {
  it('marks N cancellations or reschedules by the client within X hours', async () => {
    await setGuard({ maxChanges: 2, windowHours: 24 });
    const now = Date.now();
    const jan = await clientChange('jan@example.com', 'cancelled', new Date(now - 2 * HOUR));
    await clientChange('jan@example.com', 'rescheduled', new Date(now - 20 * HOUR));
    // Ewa: one change in the window, one older, one cancelled by the salon — not marked.
    await clientChange('ewa@example.com', 'cancelled', new Date(now - HOUR));
    await clientChange('ewa@example.com', 'cancelled', new Date(now - 30 * HOUR));
    await clientChange('ewa@example.com', 'cancelled', new Date(now - HOUR), undefined, 'staff');

    const list = await marked();
    expect(registeredResponseSchema('GuardedClients').safeParse(list).error?.issues ?? []).toEqual(
      [],
    );
    expect(list).toMatchObject({ enabled: true, action: 'phone_only', currency: 'PLN' });
    expect(list.items).toEqual([
      {
        customerId: jan,
        name: 'Jan Nowak',
        phone: expect.any(String),
        email: 'jan@example.com',
        reasons: ['changes'],
        changes: 2,
        lateCancellations: 0,
        noShows: 0,
        noShowAmountGrosze: 0,
        releasedAt: null,
        rule: 'salon',
      },
    ]);
  });

  it('marks a cancellation later than Y minutes before the visit', async () => {
    await setGuard({ lateCancelMinutes: 120 });
    const now = Date.now();
    const late = await clientChange(
      'late@example.com',
      'cancelled',
      new Date(now - 3 * HOUR),
      new Date(now - 2 * HOUR),
    );
    // Exactly 120 minutes before is in time.
    await clientChange(
      'ontime@example.com',
      'cancelled',
      new Date(now - 4 * HOUR),
      new Date(now - 2 * HOUR),
    );
    const list = await marked();
    expect(list.items.map((c: { customerId: string }) => c.customerId)).toEqual([late]);
    expect(list.items[0]).toMatchObject({ reasons: ['late_cancel'], lateCancellations: 1 });
  });

  it('marks M no-shows with what the missed visits cost, and lifting starts counting again', async () => {
    await setGuard({ maxNoShows: 2, action: 'prepay' });
    const jan = await noShow('jan@example.com', 10);
    await noShow('jan@example.com', 3, 1000);
    await noShow('ewa@example.com', 3);
    // Older than a year: not counted.
    await noShow('ewa@example.com', 400);

    const list = await marked();
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({
      customerId: jan,
      reasons: ['no_shows'],
      noShows: 2,
      noShowAmountGrosze: 8000 + 7000,
    });

    const one = await ctx.http().get(`${guardUrl}/clients/${jan}`).set(owner.auth).expect(200);
    expect(
      registeredResponseSchema('GuardedClient').safeParse(one.body).error?.issues ?? [],
    ).toEqual([]);
    expect(one.body).toMatchObject({ flagged: true, action: 'prepay', noShows: 2 });
    expect(one.body.history.map((h: { type: string }) => h.type)).toEqual(['no_show', 'no_show']);

    const lifted = await ctx
      .http()
      .post(`${guardUrl}/clients/${jan}/release`)
      .set(owner.auth)
      .send({ note: 'Zapłacił 150 zł w salonie' })
      .expect(200);
    expect(lifted.body).toMatchObject({
      flagged: false,
      reasons: [],
      noShows: 0,
      noShowAmountGrosze: 0,
      releasedAt: expect.any(String),
    });
    expect(lifted.body.history[0]).toMatchObject({
      type: 'released',
      note: 'Zapłacił 150 zł w salonie',
    });
    expect(lifted.body.history).toHaveLength(3);
    expect((await marked()).items).toEqual([]);
    expect(
      await ctx.prisma.auditLog.count({
        where: { action: 'customer.guard_released', entityId: jan },
      }),
    ).toBe(1);
  });

  it('shows nobody while the guard is off, but keeps the counters on the card', async () => {
    const saved = await setGuard({ maxNoShows: 1 });
    const jan = await noShow('jan@example.com', 2);
    expect((await marked()).items).toHaveLength(1);
    await ctx
      .http()
      .put(guardUrl)
      .set(owner.auth)
      .send({ ...saved.body, enabled: false })
      .expect(200);
    expect(await marked()).toMatchObject({ enabled: false, items: [] });
    const card = await ctx.http().get(`${guardUrl}/clients/${jan}`).set(owner.auth).expect(200);
    expect(card.body).toMatchObject({ enabled: false, flagged: false, noShows: 1 });
  });

  it('never shows clients of another salon', async () => {
    await setGuard({ maxNoShows: 1 });
    const jan = await noShow('jan@example.com', 2);
    const other = await signUp(ctx, 'other@example.com');
    const { orgId: otherOrg, locationId: otherLoc } = await createOrgWithLocation(
      ctx,
      other,
      'Other',
    );
    const otherGuard = `/v1/organizations/${otherOrg}/locations/${otherLoc}/cancellation-guard`;
    await ctx.http().get(`${otherGuard}/clients/${jan}`).set(other.auth).expect(404);
    await ctx
      .http()
      .post(`${otherGuard}/clients/${jan}/release`)
      .set(other.auth)
      .send({})
      .expect(404);
    await ctx.http().get(`${guardUrl}/clients`).set(other.auth).expect(404);
    expect(await ctx.prisma.cancellationGuardRelease.count()).toBe(0);
  });
});

describe('cancellation guard: online booking (161b)', () => {
  const ANNA = {
    name: 'Anna Kowalska',
    phone: '+48 600 100 200',
    email: 'anna@example.com',
    locale: 'pl',
    acceptTerms: true,
  };

  beforeEach(async () => {
    await ctx
      .http()
      .put(`${base}/staff/${staffId}/working-hours`)
      .set(owner.auth)
      .send({
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '00:00', end: '24:00' }],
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

  /** Holds a slot two days ahead, sends the code by email and confirms it. */
  async function bookOnline(client = ANNA) {
    const start = new Date(Math.ceil(Date.now() / HOUR) * HOUR + 2 * DAY + (slot += 1) * HOUR);
    const hold = await ctx
      .http()
      .post(`/v1/public/locations/${slug}/holds`)
      .send({ serviceId, staffId, start: start.toISOString() })
      .expect(201);
    await ctx
      .http()
      .post(`/v1/public/holds/${hold.body.holdId}/code`)
      .send({ holdToken: hold.body.holdToken, ...client })
      .expect(202);
    const code = ctx.mail.lastTo(client.email)?.text.match(/\b(\d{6})\b/)?.[1];
    const res = await ctx
      .http()
      .post(`/v1/public/holds/${hold.body.holdId}/confirm`)
      .send({ holdToken: hold.body.holdToken, code });
    return {
      res,
      holdId: hold.body.holdId as string,
      holdToken: hold.body.holdToken as string,
      code,
    };
  }

  it('N77: collects the actual accepted notice once and keeps the visit unpaid', async () => {
    await setGuard({ maxNoShows: 1, action: 'prepay' });
    const customerId = await noShow(ANNA.email, 5, 501);
    const { holdId, holdToken, code } = await bookOnline();
    await ctx
      .http()
      .post(`/v1/public/holds/${holdId}/confirm`)
      .send({ holdToken, code, payNoticeAccepted: true })
      .expect(200);
    const url = `${base}/appointments/${holdId}`;
    const { body } = await ctx.http().get(url).set(owner.auth).expect(200);
    expect(body.owedGrosze).toBe(7499);
    const result = await ctx
      .http()
      .post(`${url}/no-shows-paid`)
      .set(owner.auth)
      .send({ version: body.version })
      .expect(200);
    expect(result.body).toMatchObject({ status: 'confirmed', paidAt: null, owedGrosze: null });
    expect((await marked()).items[0]).toMatchObject({
      customerId,
      noShows: 1,
      noShowAmountGrosze: 0,
    });
  });

  it('task Q9: tells a marked client to pay the missed visits in the salon, keeps the time and books after the notice', async () => {
    await setGuard({ maxNoShows: 1, action: 'prepay' });
    const anna = await noShow(ANNA.email, 5, 500);
    const { res, holdId, holdToken, code } = await bookOnline();
    expect(res.status).toBe(403);
    expectError(res.body, 'BOOKING_PAY_FIRST');
    expect(res.body.error.details).toEqual([
      { path: 'amountGrosze', message: '7500' },
      { path: 'currency', message: 'PLN' },
    ]);
    // The held time waits for the client's answer to the notice.
    expect((await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: holdId } })).status).toBe(
      'held',
    );
    const accepted = await ctx
      .http()
      .post(`/v1/public/holds/${holdId}/confirm`)
      .send({ holdToken, code, payNoticeAccepted: true })
      .expect(200);
    expect(accepted.body.appointment.status).toBe('confirmed');
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: holdId } });
    expect(visit).toMatchObject({ owedGrosze: 7500, approvalRequestedAt: null });
    // The salon sees it in the visit.
    const staffView = await ctx
      .http()
      .get(`${base}/appointments/${holdId}`)
      .set(owner.auth)
      .expect(200);
    expect(staffView.body.owedGrosze).toBe(7500);

    // Paid in the salon: the owner lifts the mark and the client books without any notice.
    await ctx
      .http()
      .post(`${guardUrl}/clients/${anna}/release`)
      .set(owner.auth)
      .send({})
      .expect(200);
    const again = await bookOnline();
    expect(again.res.status).toBe(200);
    expect(
      (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: again.holdId } })).owedGrosze,
    ).toBeNull();
  });

  it("task Q9: 'Zasady dla klienta' — trusted clients are never stopped, a client's own rule applies with the guard off", async () => {
    await setGuard({ maxNoShows: 1, action: 'phone_only' });
    const anna = await noShow(ANNA.email, 5);
    const ruleUrl = `${guardUrl}/clients/${anna}/rule`;

    // Only owners and managers; the rule must be one of the five.
    await ctx.http().put(ruleUrl).set(staffUser.auth).send({ rule: 'trusted' }).expect(403);
    await ctx.http().put(ruleUrl).set(owner.auth).send({ rule: 'vip' }).expect(400);

    const trusted = await ctx
      .http()
      .put(ruleUrl)
      .set(owner.auth)
      .send({ rule: 'trusted' })
      .expect(200);
    expect(trusted.body).toMatchObject({ rule: 'trusted', flagged: false, noShows: 1 });
    expect((await ctx.http().get(`${guardUrl}/clients`).set(owner.auth)).body.items).toEqual([]);
    expect((await bookOnline()).res.status).toBe(200);
    expect(
      await ctx.prisma.auditLog.count({
        where: { action: 'customer.guard_rule_set', entityId: anna },
      }),
    ).toBe(1);

    // The salon's guard off: Ewa, with no history, books by phone only because of her own rule.
    await setGuard({ enabled: false, maxNoShows: 1, action: 'phone_only' }, 1);
    const ewa = (await book('ewa@example.com', 'Ewa')).customerId;
    const own = await ctx
      .http()
      .put(`${guardUrl}/clients/${ewa}/rule`)
      .set(owner.auth)
      .send({ rule: 'approval' })
      .expect(200);
    expect(own.body).toMatchObject({ rule: 'approval', flagged: true, reasons: [] });
    const list = await ctx.http().get(`${guardUrl}/clients`).set(owner.auth).expect(200);
    expect(list.body.items).toEqual([
      expect.objectContaining({ customerId: ewa, rule: 'approval', reasons: [] }),
    ]);
    const { res, holdId } = await bookOnline({ ...ANNA, email: 'ewa@example.com' });
    expect(res.status).toBe(200);
    expect(
      (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: holdId } }))
        .approvalRequestedAt,
    ).not.toBeNull();

    // Back to the salon's rules: the guard is off, so Ewa books as everyone.
    await ctx
      .http()
      .put(`${guardUrl}/clients/${ewa}/rule`)
      .set(owner.auth)
      .send({ rule: 'salon' })
      .expect(200);
    const back = await bookOnline({ ...ANNA, email: 'ewa@example.com' });
    expect(
      (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: back.holdId } }))
        .approvalRequestedAt,
    ).toBeNull();
  });

  it('asks a marked client to book by phone', async () => {
    await setGuard({ maxNoShows: 1, action: 'phone_only' });
    await noShow(ANNA.email, 5);
    const { res } = await bookOnline();
    expect(res.status).toBe(403);
    expectError(res.body, 'BOOKING_PHONE_ONLY');
    // Another client books as usual.
    expect((await bookOnline({ ...ANNA, email: 'ewa@example.com' })).res.status).toBe(200);
  });

  it('task 612: a code by SMS proves the phone — a marked client with a new email and the same phone is still marked', async () => {
    await setGuard({ maxNoShows: 1, action: 'phone_only' });
    // The salon's card of Anna has her phone; the no-show is on it.
    const annaId = await noShow(ANNA.email, 5);
    await ctx.prisma.customer.update({ where: { id: annaId }, data: { phone: '+48600100200' } });

    /** Holds a slot and confirms the code sent by SMS to the given phone. */
    async function bookBySms(email: string, phone: string) {
      const start = new Date(Math.ceil(Date.now() / HOUR) * HOUR + 2 * DAY + (slot += 1) * HOUR);
      const hold = await ctx
        .http()
        .post(`/v1/public/locations/${slug}/holds`)
        .send({ serviceId, staffId, start: start.toISOString() })
        .expect(201);
      await ctx
        .http()
        .post(`/v1/public/holds/${hold.body.holdId}/code`)
        .send({ holdToken: hold.body.holdToken, ...ANNA, email, phone, codeChannel: 'sms' })
        .expect(202);
      const code = ctx.sms.lastTo(phone.replace(/\s/g, ''))?.text.match(/\b(\d{6})\b/)?.[1];
      return ctx
        .http()
        .post(`/v1/public/holds/${hold.body.holdId}/confirm`)
        .send({ holdToken: hold.body.holdToken, code });
    }

    // Before: only the email was looked at, so a fresh address went through.
    const sameNumber = await bookBySms('anna.new@example.com', '+48 600 100 200');
    expect(sameNumber.status).toBe(403);
    expectError(sameNumber.body, 'BOOKING_PHONE_ONLY');
    // Someone else with another phone books as usual.
    expect((await bookBySms('ewa@example.com', '+48 600 300 400')).status).toBe(200);
    // By email code the phone is not proven, so only the email counts (as before).
    expect((await bookOnline({ ...ANNA, email: 'anna.other@example.com' })).res.status).toBe(200);
  });

  /** Emails to this address apart from the booking codes. */
  const subjects = (email: string) =>
    ctx.mail
      .allTo(email)
      .map((m) => m.subject)
      .filter((subject) => !subject.startsWith('Kod'));

  const reminders = (appointmentId: string) =>
    ctx.prisma.notificationOutbox.count({
      where: {
        type: 'client_reminder',
        payload: { path: ['appointmentId'], equals: appointmentId },
      },
    });

  it('sends the approval notice in the booking language without the release note', async () => {
    const id = await noShow(ANNA.email, 5);
    const url = `${guardUrl}/clients/${id}`;
    const note = 'Private salon note';
    await ctx.http().post(`${url}/release`).set(owner.auth).send({ note }).expect(200);
    await ctx.http().put(`${url}/rule`).set(owner.auth).send({ rule: 'approval' }).expect(200);
    const { res } = await bookOnline({ ...ANNA, locale: 'ru' });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(note);
    await ctx.app.get(OutboxService).drain();
    const mail = ctx.mail.allTo(ANNA.email);
    expect(mail.map((m) => m.subject)).toContain(
      'Запись ждёт подтверждения салона — Barber Centrum',
    );
    expect(JSON.stringify(mail)).not.toContain(note);
  });

  it('drops both pending approval emails when the salon approves before delivery', async () => {
    const outbox = ctx.app.get(OutboxService);
    await setGuard({ maxNoShows: 1, action: 'approval' });
    await noShow(ANNA.email, 5);
    await outbox.drain();
    ctx.mail.clear();
    const { res, holdId } = await bookOnline();
    expect(res.body.appointment.awaitingApproval).toBe(true);
    const visit = await ctx
      .http()
      .get(`${base}/appointments/${holdId}`)
      .set(owner.auth)
      .expect(200);
    await ctx
      .http()
      .post(`${base}/appointments/${holdId}/approve`)
      .set(owner.auth)
      .send({ version: visit.body.version })
      .expect(200);
    await outbox.drain();
    expect.soft(subjects(ANNA.email)).toEqual(['Wizyta potwierdzona — Barber Centrum']);
    expect(subjects(owner.email)).not.toContain('Rezerwacja do potwierdzenia — Barber Centrum');
  });

  it('keeps the time of a client marked for approval until the salon accepts the visit', async () => {
    const outbox = ctx.app.get(OutboxService);
    await setGuard({ maxNoShows: 1, action: 'approval' });
    await noShow(ANNA.email, 5);
    await outbox.drain();
    ctx.mail.clear();

    const { res, holdId } = await bookOnline();
    expect(res.status).toBe(200);
    expect(res.body.appointment).toMatchObject({ status: 'confirmed', awaitingApproval: true });
    await outbox.drain();
    expect(subjects(ANNA.email)).toEqual([
      'Rezerwacja czeka na potwierdzenie salonu — Barber Centrum',
    ]);
    expect(ctx.mail.allTo(owner.email).map((m) => m.subject)).toEqual([
      'Rezerwacja do potwierdzenia — Barber Centrum',
    ]);
    // The time stays taken while the salon decides.
    const visit = await ctx
      .http()
      .get(`${base}/appointments/${holdId}`)
      .set(owner.auth)
      .expect(200);
    expect(visit.body).toMatchObject({ status: 'confirmed', awaitingApproval: true });
    expect(await reminders(holdId)).toBe(0);

    // A specialist without the visit in their calendar cannot accept it; nobody else's salon can.
    const stranger = await signUp(ctx, 'stranger@example.com');
    const strange = await createOrgWithLocation(ctx, stranger, 'Inny');
    await ctx
      .http()
      .post(
        `/v1/organizations/${strange.orgId}/locations/${strange.locationId}/appointments/${holdId}/approve`,
      )
      .set(stranger.auth)
      .send({ version: visit.body.version })
      .expect(404);

    const approved = await ctx
      .http()
      .post(`${base}/appointments/${holdId}/approve`)
      .set(owner.auth)
      .send({ version: visit.body.version })
      .expect(200);
    expect(approved.body).toMatchObject({
      awaitingApproval: false,
      version: visit.body.version + 1,
    });
    expect(approved.body.history.map((h: { type: string }) => h.type)).toContain('approved');
    await outbox.drain();
    expect(subjects(ANNA.email)).toEqual([
      'Rezerwacja czeka na potwierdzenie salonu — Barber Centrum',
      'Wizyta potwierdzona — Barber Centrum',
    ]);
    expect(await reminders(holdId)).toBe(1);
    // Accepting twice is a conflict, not a second email.
    const again = await ctx
      .http()
      .post(`${base}/appointments/${holdId}/approve`)
      .set(owner.auth)
      .send({ version: approved.body.version });
    expect(again.status).toBe(409);
    expectError(again.body, 'NOT_AWAITING_APPROVAL');

    // The client's link shows the visit as accepted.
    const manage = res.body.manageToken as string;
    const byLink = await ctx.http().get(`/v1/public/appointments/${manage}`).expect(200);
    expect(byLink.body.awaitingApproval).toBe(false);
  });

  it('refusing a visit that waits is cancelling it with a reason', async () => {
    const outbox = ctx.app.get(OutboxService);
    await setGuard({ maxNoShows: 1, action: 'approval' });
    await noShow(ANNA.email, 5);
    const { res, holdId } = await bookOnline();
    expect(res.body.appointment.awaitingApproval).toBe(true);
    const byLink = await ctx
      .http()
      .get(`/v1/public/appointments/${res.body.manageToken}`)
      .expect(200);
    expect(byLink.body.awaitingApproval).toBe(true);
    await outbox.drain();
    ctx.mail.clear();
    const visit = await ctx
      .http()
      .get(`${base}/appointments/${holdId}`)
      .set(owner.auth)
      .expect(200);
    const cancelled = await ctx
      .http()
      .post(`${base}/appointments/${holdId}/cancel`)
      .set(owner.auth)
      .send({ version: visit.body.version, reason: 'Prosimy o kontakt telefoniczny' })
      .expect(200);
    expect(cancelled.body).toMatchObject({ status: 'cancelled', awaitingApproval: false });
    await outbox.drain();
    const mail = ctx.mail.lastTo(ANNA.email);
    expect(mail?.subject).toBe('Wizyta odwołana — Barber Centrum');
    expect(mail?.text).toContain('Prosimy o kontakt telefoniczny');
    await ctx
      .http()
      .post(`${base}/appointments/${holdId}/approve`)
      .set(owner.auth)
      .send({ version: cancelled.body.version })
      .expect(409);
  });

  it('lets everyone book while the guard is off', async () => {
    const saved = await setGuard({ maxNoShows: 1, action: 'phone_only' });
    await noShow(ANNA.email, 5);
    await ctx
      .http()
      .put(guardUrl)
      .set(owner.auth)
      .send({ ...saved.body, enabled: false })
      .expect(200);
    expect((await bookOnline()).res.status).toBe(200);
  });
});

describe('evaluateGuard', () => {
  const now = new Date('2026-11-05T12:00:00Z');
  const change = (hoursAgo: number): GuardIncident => ({
    type: 'rescheduled',
    at: new Date(now.getTime() - hoursAgo * HOUR),
    visitStart: new Date(now.getTime() + DAY),
    appointmentId: 'a',
    amountGrosze: 0,
  });

  it('uses elapsed minutes across the Warsaw spring clock change', () => {
    const at = new Date('2026-03-29T01:30:00+01:00');
    const incident = {
      ...change(1),
      type: 'cancelled' as const,
      at,
      visitStart: new Date('2026-03-29T03:30:00+02:00'),
    };
    expect(
      evaluateGuard({ ...DEFAULT_GUARD, lateCancelMinutes: 60 }, [incident], at).lateCancellations,
    ).toBe(0);
    expect(
      evaluateGuard({ ...DEFAULT_GUARD, lateCancelMinutes: 61 }, [incident], at).lateCancellations,
    ).toBe(1);
  });

  it('counts the window inclusively and ignores rules left empty', () => {
    const settings = { ...DEFAULT_GUARD, enabled: true, maxChanges: 2, windowHours: 24 };
    expect(evaluateGuard(settings, [change(24), change(1)], now).reasons).toEqual(['changes']);
    expect(evaluateGuard(settings, [change(25), change(1)], now).reasons).toEqual([]);
    expect(
      evaluateGuard({ ...settings, maxChanges: null }, [change(2), change(1)], now),
    ).toMatchObject({ reasons: [], changes: 2 });
  });
});

describe('N77: cancellations entered by staff', () => {
  it.each(['customer', 'salon'] as const)(
    'records the %s as initiator and keeps the staff author',
    async (cancelledBy) => {
      await setGuard({ lateCancelMinutes: 7 * 24 * 60 });
      const { id, customerId } = await book('call@example.com');
      const result = await ctx
        .http()
        .post(`${base}/appointments/${id}/cancel`)
        .set(owner.auth)
        .send({ version: 1, reason: 'Telefon', cancelledBy })
        .expect(200);
      expect(result.body.cancelledBy).toBe(cancelledBy);
      expect(
        await ctx.prisma.appointmentEvent.findFirst({
          where: { appointmentId: id, type: 'cancelled' },
        }),
      ).toMatchObject({ actor: 'staff', actorUserId: owner.userId, data: { cancelledBy } });
      const count = cancelledBy === 'customer' ? 1 : 0;
      const card = await ctx
        .http()
        .get(`${guardUrl}/clients/${customerId}`)
        .set(owner.auth)
        .expect(200);
      expect(card.body).toMatchObject({ changes: count, lateCancellations: count });
      expect((await marked()).items).toHaveLength(count);
    },
  );

  it('uses the salon day across midnight and the shortest original notice across multiple moves', async () => {
    const { id } = await book('midnight@example.com');
    const move = async (time: string, minutes: number) => {
      const createdAt = new Date(time);
      await ctx.prisma.appointmentEvent.create({
        data: {
          appointmentId: id,
          actor: 'customer',
          type: 'rescheduled',
          createdAt,
          data: {
            from: new Date(+createdAt + minutes * MINUTE).toISOString(),
            to: new Date(+createdAt + DAY).toISOString(),
          },
        },
      });
    };
    await move('2026-03-28T22:55:00Z', 5); // Saturday in Warsaw
    await move('2026-03-28T23:15:00Z', 30); // Sunday, before DST
    await move('2026-03-29T01:15:00Z', 90);
    expect(
      await sameDayMoveNotice(ctx.prisma, id, 'Europe/Warsaw', new Date('2026-03-29T02:00:00Z')),
    ).toEqual({ moveNoticeMs: 30 * MINUTE });
    expect(
      await sameDayMoveNotice(ctx.prisma, id, 'Europe/Warsaw', new Date('2026-03-29T22:00:00Z')),
    ).toEqual({});
  });

  it('applies the same rule to a self-service cancellation, leaving old events intact', async () => {
    await setGuard({ lateCancelMinutes: 120 });
    const { id } = await book('link@example.com');
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id },
      include: { location: true, service: true, staff: true },
    });
    const move = await ctx.prisma.appointmentEvent.create({
      data: {
        appointmentId: id,
        actor: 'customer',
        type: 'rescheduled',
        data: { from: new Date(Date.now() + HOUR).toISOString(), to: visit.startAt.toISOString() },
      },
    });
    await ctx.app.get(PublicBookingService).cancelAsClient(visit, undefined);
    expect((await marked()).items[0]).toMatchObject({ changes: 2, lateCancellations: 1 });
    expect(await ctx.prisma.appointmentEvent.findUnique({ where: { id: move.id } })).toEqual(move);
  });

  it('counts a client move inside the deadline followed by a cancellation on the same local day', async () => {
    await setGuard({ lateCancelMinutes: 120 });
    const { id, customerId } = await book('move@example.com');
    const { startAt } = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
    await ctx.prisma.appointmentEvent.create({
      data: {
        appointmentId: id,
        actor: 'customer',
        type: 'rescheduled',
        data: { from: new Date(Date.now() + HOUR).toISOString(), to: startAt.toISOString() },
      },
    });
    await ctx
      .http()
      .post(`${base}/appointments/${id}/cancel`)
      .set(owner.auth)
      .send({ version: 1, reason: 'Telefon', cancelledBy: 'customer' })
      .expect(200);
    const card = await ctx
      .http()
      .get(`${guardUrl}/clients/${customerId}`)
      .set(owner.auth)
      .expect(200);
    expect(card.body).toMatchObject({
      changes: 2,
      lateCancellations: 1,
      history: [
        { type: 'cancelled', late: true, visitStart: startAt.toISOString() },
        { type: 'rescheduled', late: false },
      ],
    });
    expect((await marked()).items[0]).toMatchObject({ reasons: ['late_cancel'] });
  });
});

describe('N77: paying for missed visits', () => {
  async function withDebt() {
    await setGuard({ maxNoShows: 1, action: 'prepay' });
    const email = 'missed@example.com';
    const customerId = await noShow(email, 3, 501);
    const { id } = await book(email);
    const visit = await ctx.prisma.appointment.update({
      where: { id },
      data: { owedGrosze: 7499, status: 'completed' },
    });
    return { visit, customerId, path: `${base}/appointments/${id}/no-shows-paid` };
  }

  const membership = () => ({
    userId_organizationId: { userId: staffUser.userId, organizationId: orgId },
  });

  it.each(['manager', 'reception', 'specialist'] as const)(
    'checks the payment right for %s',
    async (role) => {
      const { visit, path } = await withDebt();
      if (role === 'specialist') {
        await ctx.prisma.staffMember.update({
          where: { id: staffId },
          data: { userId: staffUser.userId },
        });
        await ctx.prisma.membership.update({
          where: membership(),
          data: { permissionOverrides: { changeOwnAppointments: false, viewOwnEarnings: true } },
        });
        await ctx
          .http()
          .post(path)
          .set(staffUser.auth)
          .send({ version: visit.version })
          .expect(403);
      }
      await ctx.prisma.membership.update({
        where: membership(),
        data: {
          role: role === 'manager' ? 'manager' : 'staff',
          staffAccess: role === 'reception' ? 'reception' : 'specialist',
          permissionOverrides: { changeOwnAppointments: true },
        },
      });
      const result = await ctx
        .http()
        .post(path)
        .set(staffUser.auth)
        .send({ version: visit.version })
        .expect(200);
      expect(result.body).toMatchObject({ owedGrosze: null, paidAt: null });
      expect(result.body.history.at(-1)).toMatchObject({
        type: 'no_shows_paid',
        data: { amountGrosze: 7499 },
      });
    },
  );

  it('refuses another specialist, another location, an outsider and a removed team member', async () => {
    const { visit, path } = await withDebt();
    const pay = (user: SignedInUser) =>
      ctx.http().post(path).set(user.auth).send({ version: visit.version });
    await pay(staffUser).expect(403);
    const branch = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations`)
      .set(owner.auth)
      .send(LOCATION)
      .expect(201);
    await ctx.prisma.membership.update({
      where: membership(),
      data: {
        role: 'manager',
        locations: { deleteMany: {}, create: { locationId: branch.body.id } },
      },
    });
    await pay(staffUser).expect(404);
    const outsider = await signUp(ctx, 'outside@example.com');
    await createOrgWithLocation(ctx, outsider, 'Other');
    await pay(outsider).expect(404);
    await ctx.prisma.membership.delete({ where: membership() });
    await pay(staffUser).expect(404);
    expect(await ctx.prisma.appointment.count({ where: { noShowPaidAt: { not: null } } })).toBe(0);
    expect(await ctx.prisma.appointmentEvent.count({ where: { type: 'no_shows_paid' } })).toBe(0);
  });

  it('cannot collect the same amount on two bookings or alter a newer no-show', async () => {
    const { visit, path, customerId } = await withDebt();
    const duplicate = await book('missed@example.com');
    await ctx.prisma.appointment.update({
      where: { id: duplicate.id },
      data: { owedGrosze: 7499 },
    });
    const pay = (url: string) =>
      ctx.http().post(url).set(owner.auth).send({ version: visit.version });
    const responses = await Promise.all([pay(path), pay(path.replace(visit.id, duplicate.id))]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(
      await ctx.prisma.appointment.count({ where: { customerId, owedGrosze: { gt: 0 } } }),
    ).toBe(0);
    expect(await ctx.prisma.appointmentEvent.count({ where: { type: 'no_shows_paid' } })).toBe(1);
    await noShow('missed@example.com', 1);
    expect((await marked()).items[0]).toMatchObject({ noShows: 2, noShowAmountGrosze: 8000 });
  });

  it('settles only the shared part of a later booking and rejects a stale amount', async () => {
    const { visit, path } = await withDebt();
    await ctx.prisma.appointment.update({
      where: { id: visit.id },
      data: { createdAt: new Date(Date.now() - 2 * DAY) },
    });
    const email = 'missed@example.com';
    await noShow(email, 1);
    const later = await book(email);
    await ctx.prisma.appointment.update({ where: { id: later.id }, data: { owedGrosze: 15499 } });
    await ctx.http().post(path).set(owner.auth).send({ version: visit.version }).expect(200);
    expect(
      await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: later.id } }),
    ).toMatchObject({ owedGrosze: 8000, version: 2 });
    const laterPath = path.replace(visit.id, later.id);
    await ctx.http().post(laterPath).set(owner.auth).send({ version: 1 }).expect(409);
    expect((await marked()).items[0]).toMatchObject({ noShows: 2, noShowAmountGrosze: 8000 });
    await ctx.http().post(laterPath).set(owner.auth).send({ version: 2 }).expect(200);
    expect((await marked()).items[0]).toMatchObject({ noShows: 2, noShowAmountGrosze: 0 });
  });

  it('rolls back a payment if the no-show was corrected or the client supplies an amount', async () => {
    const { visit, path, customerId } = await withDebt();
    await ctx
      .http()
      .post(path)
      .set(owner.auth)
      .send({ version: visit.version, amountGrosze: 1 })
      .expect(400);
    await ctx.prisma.appointment.updateMany({
      where: { customerId, status: 'no_show' },
      data: { discountGrosze: 100 },
    });
    await ctx.http().post(path).set(owner.auth).send({ version: visit.version }).expect(409);
    expect((await marked()).items[0]).toMatchObject({ noShowAmountGrosze: 7900 });
    expect(await ctx.prisma.appointmentEvent.count({ where: { type: 'no_shows_paid' } })).toBe(0);
  });

  it('clears only the missed amount once, without paying this visit or lifting the guard', async () => {
    const { visit, customerId, path } = await withDebt();
    const pay = () => ctx.http().post(path).set(owner.auth).send({ version: visit.version });
    const responses = await Promise.all([pay(), pay()]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    await pay().expect(409);
    expect(
      await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } }),
    ).toMatchObject({ paidAt: null, owedGrosze: null, version: visit.version + 1 });
    expect(
      await ctx.prisma.appointmentEvent.findMany({
        where: { appointmentId: visit.id, type: 'no_shows_paid' },
      }),
    ).toMatchObject([{ actor: 'staff', actorUserId: owner.userId, data: { amountGrosze: 7499 } }]);
    expect((await marked()).items[0]).toMatchObject({
      customerId,
      noShows: 1,
      noShowAmountGrosze: 0,
      reasons: ['no_shows'],
    });
  });
});
