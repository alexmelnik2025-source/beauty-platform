import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { birthdaysOn } from '../src/booking/rebook-reminder-campaigns';
import { RebookReminderService } from '../src/booking/rebook-reminder.service';
import { PushService } from '../src/push/push.service';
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

/**
 * Owner decisions of 08.12.2026:
 * - 12 hours after a visit's start only the owner may still cancel it (masters and managers: 403);
 * - NB-4: a client born on 29 February gets the birthday gift on 28 February in other years (N79);
 * - NB-2: a client who adds a product to a booked visit — the salon is told (feed + push).
 */

const TZ = 'Europe/Warsaw';
const HOUR = 60 * 60_000;
const CLIENT = {
  name: 'Anna Kowalska',
  phone: '+48 600 100 200',
  email: 'anna.client@example.com',
  locale: 'pl',
  acceptTerms: true,
};

let ctx: TestContext;
let owner: SignedInUser;
let kasia: SignedInUser;
let marek: SignedInUser;
let orgId: string;
let locationId: string;
let slug: string;
let base: string;
let serviceId: string;
let staffId: string;
let day: string;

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
  await ctx
    .http()
    .put(`${base}/staff/${staffId}/working-hours`)
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '09:00', end: '18:00' }],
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

  // Kasia: a master (staff role) with her own calendar. Marek: a manager (admin) of the location.
  kasia = await signUp(ctx, 'kasia@example.com');
  await ctx.prisma.membership.create({
    data: {
      userId: kasia.userId,
      organizationId: orgId,
      role: 'staff',
      locations: { create: [{ locationId }] },
    },
  });
  await ctx.prisma.staffMember.update({ where: { id: staffId }, data: { userId: kasia.userId } });
  marek = await signUp(ctx, 'marek@example.com');
  await ctx.prisma.membership.create({
    data: {
      userId: marek.userId,
      organizationId: orgId,
      role: 'manager',
      locations: { create: [{ locationId }] },
    },
  });
  day = addDays(localToday(Date.now(), TZ), 3);
});

const at = (hh: number) => new Date(zonedToInstant(day, hh * 60, TZ)).toISOString();

/** A visit booked by the salon, then moved so that it started `msAgo` ago. */
async function visitStarted(msAgo: number): Promise<{ id: string; version: number }> {
  const created = await ctx
    .http()
    .post(`${base}/appointments`)
    .set(owner.auth)
    .send({
      serviceId,
      staffId,
      start: at(10),
      customer: { name: 'Jan Nowak', phone: '+48600000002' },
    })
    .expect(201);
  const start = new Date(Date.now() - msAgo);
  const end = new Date(start.getTime() + 30 * 60_000);
  const row = await ctx.prisma.appointment.update({
    where: { id: created.body.id },
    data: { startAt: start, endAt: end, blockedUntil: end },
  });
  return { id: row.id, version: row.version };
}

const cancel = (visit: { id: string; version: number }, user: SignedInUser) =>
  ctx
    .http()
    .post(`${base}/appointments/${visit.id}/cancel`)
    .set(user.auth)
    .send({ version: visit.version, reason: 'Pomyłka' });

describe('cancelling a visit 12 hours after its start (owner decision 08.12.2026)', () => {
  it.each([
    ['master', () => kasia],
    ['manager', () => marek],
  ])('the %s gets 403 CANCEL_TOO_LATE at start + 12 h 1 min', async (_who, user) => {
    const visit = await visitStarted(12 * HOUR + 60_000);
    const res = await cancel(visit, user()).expect(403);
    expectError(res.body, 'CANCEL_TOO_LATE');
    expect(res.body.error.message).toContain('właściciel');
    const row = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } });
    expect(row.status).toBe('confirmed');
  });

  it.each([
    ['master', () => kasia],
    ['manager', () => marek],
  ])('the %s may still cancel at start + 11 h 59 min', async (_who, user) => {
    const visit = await visitStarted(12 * HOUR - 60_000);
    const res = await cancel(visit, user()).expect(200);
    expect(res.body.status).toBe('cancelled');
  });

  it('the owner may cancel long after the start', async () => {
    const visit = await visitStarted(3 * 24 * HOUR);
    const res = await cancel(visit, owner).expect(200);
    expect(res.body.status).toBe('cancelled');
  });
});

describe('NB-4: birthday on 29 February', () => {
  it('is celebrated on 28 February in a year without 29 February', () => {
    expect(birthdaysOn('2027-03-01')).toEqual(['03-01']);
    expect(birthdaysOn('2100-03-01')).toEqual(['03-01']);
    expect(birthdaysOn('2028-03-01')).toEqual(['03-01']);
    expect(birthdaysOn('2000-03-01')).toEqual(['03-01']);
    expect(birthdaysOn('2028-02-29')).toEqual(['02-29']);
    expect(birthdaysOn('2027-02-28')).toEqual(['02-28', '02-29']);
    expect(birthdaysOn('2100-02-28')).toEqual(['02-28', '02-29']);
    expect(birthdaysOn('2000-02-28')).toEqual(['02-28']);
    expect(birthdaysOn('2028-02-28')).toEqual(['02-28']);
  });

  it('queues and sends the gift on 28 February 2027, not on 1 March; in 2028 on 29 February', async () => {
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { birthdayEnabled: true },
    });
    await ctx.prisma.customer.create({
      data: {
        organizationId: orgId,
        name: 'Anna',
        phone: '+48600100200',
        email: CLIENT.email,
        birthday: '02-29',
        consents: { create: { type: 'marketing', granted: true, version: 'v1' } },
      },
    });
    const reminders = ctx.app.get(RebookReminderService);
    const morning = (date: string) => new Date(zonedToInstant(date, 10 * 60, TZ));
    expect(await reminders.run(morning('2027-02-28'))).toBe(1);
    expect(await reminders.run(morning('2027-03-01'))).toBe(0);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(morning('2027-02-28'));
      await ctx.app.get(OutboxService).drain();
    } finally {
      vi.useRealTimers();
    }
    expect(
      await ctx.prisma.notificationOutbox.findFirstOrThrow({
        where: { type: 'customer_birthday' },
      }),
    ).toMatchObject({ status: 'sent' });
    expect(ctx.mail.lastTo(CLIENT.email)).toBeDefined();
    // A leap year: the day itself, not 1 March.
    expect(await reminders.run(morning('2028-03-01'))).toBe(0);
    expect(await reminders.run(morning('2028-02-29'))).toBe(1);
  });
});

describe('NB-2: the client adds a product to a booked visit', () => {
  function lastCode(email: string): string {
    const match = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/);
    if (!match?.[1]) throw new Error('no code sent');
    return match[1];
  }

  async function bookOnline(): Promise<{ id: string; token: string }> {
    const h = await ctx
      .http()
      .post(`/v1/public/locations/${slug}/holds`)
      .send({ serviceId, staffId, start: at(10) })
      .expect(201);
    await ctx
      .http()
      .post(`/v1/public/holds/${h.body.holdId}/code`)
      .send({ holdToken: h.body.holdToken, ...CLIENT })
      .expect(202);
    const c = await ctx
      .http()
      .post(`/v1/public/holds/${h.body.holdId}/confirm`)
      .send({ holdToken: h.body.holdToken, code: lastCode(CLIENT.email) })
      .expect(200);
    return { id: c.body.appointment.id, token: c.body.manageToken };
  }

  async function signInClient(): Promise<{ Authorization: string }> {
    await ctx
      .http()
      .post('/v1/client/auth/code')
      .send({ email: CLIENT.email, locale: 'pl' })
      .expect(202);
    const res = await ctx
      .http()
      .post('/v1/client/auth/verify')
      .send({ email: CLIENT.email, code: lastCode(CLIENT.email), clientType: 'mobile' })
      .expect(200);
    return { Authorization: `Bearer ${res.body.token}` };
  }

  const pomade = async () =>
    (
      await ctx
        .http()
        .post(`${base}/products`)
        .set(owner.auth)
        .send({ name: 'Pomada', priceGrosze: 5900, stockQuantity: 5, inSalonShop: true })
        .expect(201)
    ).body.id as string;

  const added = async (user: SignedInUser) =>
    (await ctx.http().get('/v1/me/notifications').set(user.auth).expect(200)).body.filter(
      (n: { type: string }) => n.type === 'appointment.product_added',
    );

  it('in "Moje wizyty": the master, the owner and the manager see it; the master’s phone gets a push', async () => {
    const productId = await pomade();
    const visit = await bookOnline();
    await ctx
      .http()
      .post('/v1/me/push-subscriptions')
      .set(kasia.auth)
      .send({
        endpoint: 'https://fcm.googleapis.com/fcm/send/kasia-phone',
        keys: { p256dh: 'BPublicKeyOfTheDevice_123', auth: 'AuthSecret_456' },
      })
      .expect(204);
    await ctx.app.get(PushService).deliver();
    ctx.push.clear();

    const me = await signInClient();
    await ctx
      .http()
      .post(`/v1/client/appointments/${visit.id}/products`)
      .set(me)
      .send({ productId, quantity: 2 })
      .expect(200);

    for (const user of [kasia, owner, marek]) {
      const rows = await added(user);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        appointmentId: visit.id,
        read: false,
        data: {
          by: 'client',
          customerName: 'Anna Kowalska',
          serviceName: 'Strzyżenie',
          staffName: 'Kasia',
          date: day,
          time: '10:00',
          products: ['Pomada ×2'],
        },
      });
    }

    await ctx.app.get(PushService).deliver();
    expect(ctx.push.sent).toHaveLength(1);
    expect(ctx.push.sent[0]).toMatchObject({
      endpoint: 'https://fcm.googleapis.com/fcm/send/kasia-phone',
      title: 'Klient dodał produkt do wizyty',
      url: `/pl/app/calendar?date=${day}`,
    });
    expect(ctx.push.sent[0]!.body).toContain('Pomada ×2');
    expect(JSON.stringify(ctx.push.sent[0])).not.toContain(CLIENT.email);
  });

  it('by the visit link too; a refused add tells nobody', async () => {
    const productId = await pomade();
    const visit = await bookOnline();
    await ctx
      .http()
      .post(`/v1/public/appointments/${visit.token}/products`)
      .send({ productId, quantity: 1 })
      .expect(200);
    expect((await added(kasia)).map((n: { data: object }) => n.data)).toEqual([
      expect.objectContaining({ products: ['Pomada ×1'] }),
    ]);
    expect(await added(owner)).toHaveLength(1);

    const none = await ctx
      .http()
      .post(`/v1/public/appointments/${visit.token}/products`)
      .send({ productId, quantity: 10 })
      .expect(409);
    expectError(none.body, 'OUT_OF_STOCK');
    expect(await added(kasia)).toHaveLength(1);
  });
});
