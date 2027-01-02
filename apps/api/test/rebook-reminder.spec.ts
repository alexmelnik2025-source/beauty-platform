import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { customerFromToken, unsubscribeToken } from '../src/booking/rebook-reminder';
import { RebookReminderService } from '../src/booking/rebook-reminder.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** Task 165c: "time for your next visit" — set up by the salon, one email per visit. */

const TZ = 'Europe/Warsaw';
const DAY_MS = 86_400_000;
const ANNA = {
  name: 'Anna Kowalska',
  phone: '+48 600 100 200',
  email: 'anna.client@example.com',
  locale: 'pl',
  acceptTerms: true,
  marketingConsent: true,
};

let ctx: TestContext;
let reminders: RebookReminderService;
let owner: SignedInUser;
let slug: string;
let base: string;
let serviceId: string;
let staffId: string;
let day: string;

beforeAll(async () => {
  ctx = await createTestApp();
  reminders = ctx.app.get(RebookReminderService);
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  const org = await createOrgWithLocation(ctx, owner, 'Barber');
  slug = org.slug;
  base = `/v1/organizations/${org.orgId}/locations/${org.locationId}`;
  ({ serviceId, staffId } = await createServiceAndStaff(base));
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
  await settings({ onlineBookingEnabled: true, ...LEGAL_TEXTS });
  day = addDays(localToday(Date.now(), TZ), 3);
});

async function createServiceAndStaff(base: string) {
  const serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
      .expect(201)
  ).body.id;
  const staffId = (
    await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Kasia', serviceIds: [serviceId] })
      .expect(201)
  ).body.id;
  return { serviceId, staffId };
}

async function settings(changes: object, status = 200) {
  const loc = await ctx.http().get(base).set(owner.auth);
  return ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, ...changes })
    .expect(status);
}

/** Books online (with or without the marketing consent) and returns the visit id. */
async function book(hh: number, client = ANNA): Promise<string> {
  const start = new Date(zonedToInstant(day, hh * 60, TZ)).toISOString();
  const h = await ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ serviceId, staffId, start })
    .expect(201);
  await ctx
    .http()
    .post(`/v1/public/holds/${h.body.holdId}/code`)
    .send({ holdToken: h.body.holdToken, ...client })
    .expect(202);
  const code = ctx.mail.lastTo(client.email)?.text.match(/\b(\d{6})\b/)?.[1];
  const c = await ctx
    .http()
    .post(`/v1/public/holds/${h.body.holdId}/confirm`)
    .send({ holdToken: h.body.holdToken, code })
    .expect(200);
  return c.body.appointment.id;
}

/** Moves a visit `daysAgo` days into the past and marks it as it went. */
async function tookPlace(id: string, daysAgo: number, status: 'completed' | 'confirmed') {
  const start = new Date(Date.now() - daysAgo * DAY_MS);
  const end = new Date(start.getTime() + 30 * 60_000);
  await ctx.prisma.appointment.update({
    where: { id },
    data: { startAt: start, endAt: end, blockedUntil: end, status },
  });
}

const queued = () => ctx.prisma.notificationOutbox.count({ where: { type: 'rebook_reminder' } });

describe('"time for your next visit"', () => {
  it('the salon switches it on with its days and its own words; checked by the API', async () => {
    const off = await ctx.http().get(base).set(owner.auth).expect(200);
    expect(off.body.rebookReminderDays).toBe(0);
    expect(off.body.rebookReminderText).toBeNull();
    expectError((await settings({ rebookReminderDays: 3 }, 400)).body, 'VALIDATION_ERROR');
    expectError(
      (await settings({ rebookReminderText: 'x'.repeat(501) }, 400)).body,
      'VALIDATION_ERROR',
    );
    const on = await settings({
      rebookReminderDays: 28,
      rebookReminderText: '  Dawno Cię nie było — wpadnij na strzyżenie!  ',
    });
    expect(on.body.rebookReminderDays).toBe(28);
    expect(on.body.rebookReminderText).toBe('Dawno Cię nie było — wpadnij na strzyżenie!');
    const cleared = await settings({ rebookReminderText: '' });
    expect(cleared.body.rebookReminderText).toBeNull();
  });

  it('one email N days after the last visit, from the salon, with a booking link', async () => {
    const id = await book(10);
    await tookPlace(id, 27, 'completed');
    expect(await reminders.run()).toBe(0); // switched off
    await settings({ rebookReminderDays: 28 });
    expect(await reminders.run()).toBe(0); // 27 days: not yet
    await tookPlace(id, 29, 'completed');
    expect(await reminders.run()).toBe(1);
    expect(await reminders.run()).toBe(0); // once per visit
    await ctx.app.get(OutboxService).drain();
    const mail = ctx.mail.lastTo(ANNA.email)!;
    expect(mail.subject).toBe('Barber Centrum: pora na kolejną wizytę?');
    expect(mail.text).toContain('Pora na kolejną?');
    expect(mail.text).toContain('(Strzyżenie, Kasia)');
    expect(mail.text).toContain(`/pl/b/${slug}?service=${serviceId}&staff=${staffId}`);
    expect(mail.text).toMatch(/Wypisz się: \S+\/pl\/u\/\S+/);

    // The salon's own words replace the platform's.
    await settings({ rebookReminderText: 'Pora odświeżyć fade!' });
    const second = await book(12);
    await tookPlace(second, 30, 'confirmed'); // nobody marked it, but it took place
    await ctx.prisma.appointment.update({
      where: { id },
      data: {
        startAt: new Date(Date.now() - 40 * DAY_MS),
        endAt: new Date(Date.now() - 40 * DAY_MS + 1_800_000),
        blockedUntil: new Date(Date.now() - 40 * DAY_MS + 1_800_000),
      },
    });
    expect(await reminders.run()).toBe(1);
    await ctx.app.get(OutboxService).drain();
    const own = ctx.mail.lastTo(ANNA.email)!;
    expect(own.text.startsWith('Pora odświeżyć fade!')).toBe(true);
  });

  it('not without consent, not with a booking ahead, not after a no-show, not long-past visits', async () => {
    await settings({ rebookReminderDays: 28 });
    const noConsent = await book(10, {
      ...ANNA,
      email: 'ola@example.com',
      marketingConsent: false,
    });
    await tookPlace(noConsent, 29, 'completed');
    const noShow = await book(11, { ...ANNA, email: 'piotr@example.com' });
    await tookPlace(noShow, 29, 'no_show' as 'completed');
    const longAgo = await book(12, { ...ANNA, email: 'jan@example.com' });
    await tookPlace(longAgo, 60, 'completed');
    const last = await book(13);
    await tookPlace(last, 29, 'completed');
    await book(14); // Anna has booked again
    expect(await reminders.run()).toBe(0);
  });

  it('checks bookings at another branch both when queuing and before sending', async () => {
    await settings({ rebookReminderDays: 28 });
    const id = await book(10);
    await tookPlace(id, 29, 'completed');
    const { location } = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id },
      include: { location: true },
    });
    const locations = `/v1/organizations/${location.organizationId}/locations`;
    const branch = await ctx.http().post(locations).set(owner.auth).send(LOCATION).expect(201);
    const branchBase = `${locations}/${branch.body.id}`;
    const { name, phone, email } = ANNA;
    const bookElsewhere = async (target: string) => {
      const ids = await createServiceAndStaff(target);
      const visit = await ctx
        .http()
        .post(`${target}/appointments`)
        .set(owner.auth)
        .send({
          ...ids,
          start: new Date(zonedToInstant(day, 12 * 60, TZ)).toISOString(),
          allowOutsideHours: true,
          customer: { name, phone, email },
        })
        .expect(201);
      return visit.body.id as string;
    };
    const next = await bookElsewhere(branchBase);
    expect(await reminders.run()).toBe(0);
    expect(await queued()).toBe(0);
    await ctx.prisma.appointment.update({ where: { id: next }, data: { status: 'cancelled' } });
    const other = await createOrgWithLocation(ctx, owner, 'Other');
    await bookElsewhere(`/v1/organizations/${other.orgId}/locations/${other.locationId}`);
    expect(await reminders.run()).toBe(1);
    await ctx.prisma.appointment.update({ where: { id: next }, data: { status: 'confirmed' } });
    await ctx.app.get(OutboxService).drain();
    expect(
      await ctx.prisma.notificationOutbox.findFirstOrThrow({
        where: { type: 'rebook_reminder' },
      }),
    ).toMatchObject({ status: 'skipped' });
    expect(ctx.mail.allTo(ANNA.email).some((m) => m.subject.includes('pora na kolejną'))).toBe(
      false,
    );
  });

  it('a queued email does not go when the client has booked meanwhile', async () => {
    await settings({ rebookReminderDays: 28 });
    const id = await book(10);
    await tookPlace(id, 29, 'completed');
    expect(await reminders.run()).toBe(1);
    await book(11);
    await ctx.app.get(OutboxService).drain();
    const subjects = ctx.mail.allTo(ANNA.email).map((m) => m.subject);
    expect(subjects.some((s) => s.includes('pora na kolejną'))).toBe(false);
    const row = await ctx.prisma.notificationOutbox.findFirst({
      where: { type: 'rebook_reminder' },
    });
    expect(row?.status).toBe('skipped');
  });

  it('the unsubscribe link withdraws the consent; no more reminders', async () => {
    await settings({ rebookReminderDays: 28 });
    const id = await book(10);
    await tookPlace(id, 29, 'completed');
    expect(await reminders.run()).toBe(1);
    await ctx.app.get(OutboxService).drain();
    const link = /\/pl\/u\/(\S+)/.exec(ctx.mail.lastTo(ANNA.email)!.text)![1]!;
    const token = decodeURIComponent(link);

    expectError(
      (
        await ctx
          .http()
          .post('/v1/public/unsubscribe')
          .send({ token: `${token}x` })
          .expect(404)
      ).body,
      'NOT_FOUND',
    );
    const done = await ctx.http().post('/v1/public/unsubscribe').send({ token }).expect(200);
    expect(done.body).toEqual({ salonName: 'Barber Centrum' });
    await ctx.http().post('/v1/public/unsubscribe').send({ token }).expect(200);
    const consents = await ctx.prisma.consentRecord.findMany({
      where: { type: 'marketing' },
      orderBy: { createdAt: 'asc' },
    });
    expect(consents.map((c) => c.granted)).toEqual([true, false]);

    // A new visit later: no reminder without the consent.
    await ctx.prisma.notificationOutbox.deleteMany({ where: { type: 'rebook_reminder' } });
    expect(await queued()).toBe(0);
    expect(await reminders.run()).toBe(0);
  });

  it('rejects a changed link and serializes parallel public opt-outs for just one salon', async () => {
    await settings({ rebookReminderDays: 28 });
    const id = await book(10);
    await tookPlace(id, 29, 'completed');
    expect(await reminders.run()).toBe(1);
    const { customerId } = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
    const other = await createOrgWithLocation(ctx, owner, 'Other');
    const second = await ctx.prisma.customer.create({
      data: {
        organizationId: other.orgId,
        name: ANNA.name,
        phone: ANNA.phone,
        email: ANNA.email,
        consents: { create: { type: 'marketing', granted: true, version: 'v1' } },
      },
    });
    const token = unsubscribeToken(process.env.JWT_ACCESS_SECRET!, customerId!);
    const post = (value: string) =>
      ctx.http().post('/v1/public/unsubscribe').send({ token: value });
    await post(token.replace(customerId!, second.id)).expect(404);
    await Promise.all(Array.from({ length: 6 }, () => post(token).expect(200)));
    const refusals = await ctx.prisma.consentRecord.findMany({
      where: { type: 'marketing', granted: false },
    });
    expect(refusals.map((r) => r.customerId)).toEqual([customerId]);
    await ctx.app.get(OutboxService).drain();
    expect(
      await ctx.prisma.notificationOutbox.findUnique({
        where: { dedupeKey: `rebook_reminder:${id}` },
      }),
    ).toMatchObject({ status: 'skipped' });
  });

  it('refuses a link with an extra segment without withdrawing consent', async () => {
    const id = await book(10);
    const { customerId } = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
    const token = unsubscribeToken(process.env.JWT_ACCESS_SECRET!, customerId!);
    await ctx
      .http()
      .post('/v1/public/unsubscribe')
      .send({ token: token + '.extra' })
      .expect(404);
    expect(
      await ctx.prisma.consentRecord.count({ where: { customerId: customerId!, granted: false } }),
    ).toBe(0);
  });

  it('respects a longer reminder delay selected before delivery', async () => {
    await settings({ rebookReminderDays: 28 });
    const id = await book(10);
    await tookPlace(id, 29, 'completed');
    expect(await reminders.run()).toBe(1);
    await settings({ rebookReminderDays: 35 });
    await ctx.app.get(OutboxService).drain();
    expect(
      await ctx.prisma.notificationOutbox.findUnique({
        where: { dedupeKey: `rebook_reminder:${id}` },
      }),
    ).toMatchObject({ status: 'skipped' });
    // The skipped row must not block the reminder when the new date arrives.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(Date.now() + 7 * DAY_MS));
      expect(await reminders.run()).toBe(1);
      expect(await reminders.run()).toBe(0);
      // PostgreSQL's clock is independent of the simulated worker clock.
      await ctx.prisma.notificationOutbox.update({
        where: { dedupeKey: `rebook_reminder:${id}` },
        data: { nextAttemptAt: new Date(0) },
      });
      await ctx.app.get(OutboxService).drain();
      expect(
        ctx.mail.allTo(ANNA.email).filter((m) => m.subject.includes('pora na kolejną')),
      ).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('skips an anonymized recipient after queueing', async () => {
    await settings({ rebookReminderDays: 28 });
    const id = await book(10);
    await tookPlace(id, 29, 'completed');
    expect(await reminders.run()).toBe(1);
    const { customerId } = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
    await ctx.prisma.customer.update({
      where: { id: customerId! },
      data: { anonymizedAt: new Date(), email: null },
    });
    await ctx.app.get(OutboxService).drain();
    expect(
      await ctx.prisma.notificationOutbox.findUnique({
        where: { dedupeKey: `rebook_reminder:${id}` },
      }),
    ).toMatchObject({ status: 'skipped' });
  });

  it('ignores a later cancellation and delivers just once after a lost response', async () => {
    await settings({ rebookReminderDays: 28 });
    const id = await book(10, { ...ANNA, locale: 'en' });
    await tookPlace(id, 29, 'completed');
    const cancelled = await book(12, { ...ANNA, locale: 'en' });
    await ctx.prisma.appointment.update({
      where: { id: cancelled },
      data: { status: 'cancelled' },
    });
    const outbox = ctx.app.get(OutboxService);
    await outbox.drain();
    ctx.mail.clear();
    expect(await reminders.run()).toBe(1);
    await outbox.drain({
      afterSend: () => {
        throw new Error('Lost response');
      },
    });
    const where = { dedupeKey: `rebook_reminder:${id}` };
    await ctx.prisma.notificationOutbox.update({ where, data: { nextAttemptAt: new Date(0) } });
    await outbox.drain();
    expect(await ctx.prisma.notificationOutbox.findUnique({ where })).toMatchObject({
      status: 'sent',
      attempts: 2,
    });
    expect(ctx.mail.allTo(ANNA.email)).toHaveLength(1);
    expect(ctx.mail.lastTo(ANNA.email)?.text).toContain(`/en/b/${slug}?`);
  });

  it('a link made for one client never works for another', () => {
    const id = '0192f000-0000-7000-8000-000000000001';
    const token = unsubscribeToken('secret-a', id);
    expect(customerFromToken('secret-a', token)).toBe(id);
    expect(customerFromToken('secret-b', token)).toBeNull();
    const other = '0192f000-0000-7000-8000-000000000002';
    expect(customerFromToken('secret-a', `${other}.${token.split('.')[1]}`)).toBeNull();
    expect(customerFromToken('secret-a', 'nonsense')).toBeNull();
  });
});

describe('birthday and follow-up campaigns', () => {
  it('issues one visit coupon on the consented client’s local leap-day morning', async () => {
    const off = (await ctx.http().get(base).set(owner.auth)).body;
    expect(off).toMatchObject({ birthdayEnabled: false, winbackEnabled: false, winbackDays: 60 });
    let year = new Date().getUTCFullYear() + 1;
    while (new Date(Date.UTC(year, 1, 29)).getUTCMonth() !== 1) year++;
    const date = `${year}-02-29`;
    const local = (day: string, hour: number) =>
      new Date(zonedToInstant(day, hour * 60, 'Pacific/Auckland'));
    const morning = local(date, 9);
    const visitId = await book(10);
    const { customerId } = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id: visitId },
    });
    await ctx.prisma.customer.update({ where: { id: customerId! }, data: { birthday: '02-29' } });
    const other = await createOrgWithLocation(ctx, owner, 'Other');
    await ctx.prisma.customer.create({
      data: {
        organizationId: other.orgId,
        name: 'Anna',
        phone: ANNA.phone,
        email: ANNA.email,
        birthday: '02-29',
        consents: { create: { type: 'marketing', granted: true, version: 'v1' } },
      },
    });
    expect(await reminders.run(morning)).toBe(0);
    await settings({
      birthdayEnabled: true,
      birthdayDiscountPercent: 22,
      birthdayValidityDays: 3,
      timezone: 'Pacific/Auckland',
    });
    const preview = await ctx
      .http()
      .post(`${base}/notification-preview`)
      .set(owner.auth)
      .send({ kind: 'birthday' })
      .expect(200);
    expect(preview.body.text).toContain('22%');
    expect(await ctx.prisma.loyaltyCoupon.count()).toBe(0);
    expect(await reminders.run(local(`${year - 1}-02-28`, 9))).toBe(1);
    expect(await reminders.run(local(`${year - 1}-03-01`, 9))).toBe(0);
    expect(await reminders.run(local(date, 0))).toBe(0);
    expect(await reminders.run(local(date, 8))).toBe(0);
    expect(await reminders.run(morning)).toBe(1);
    expect(await reminders.run(morning)).toBe(0);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(morning);
      await ctx.app.get(OutboxService).drain();
      const coupon = await ctx.prisma.loyaltyCoupon.findFirstOrThrow({
        include: { account: true },
      });
      expect(coupon).toMatchObject({
        kind: 'discount_percent',
        discountPercent: 22,
        cost: 0,
        account: { customerId },
        expiresAt: local(`${year}-03-03`, 0),
      });
      expect(ctx.mail.lastTo(ANNA.email)?.text).toContain(coupon.code);
      expect(ctx.mail.lastTo(ANNA.email)?.text).toContain('22%');
      await ctx.prisma.notificationOutbox.updateMany({
        where: { type: 'customer_birthday' },
        data: { createdAt: new Date(0) },
      });
      await ctx.app.get(OutboxService).cleanup();
      expect(await reminders.run(morning)).toBe(0);
    } finally {
      vi.useRealTimers();
    }
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visitId } });
    const coupon = await ctx.prisma.loyaltyCoupon.findFirstOrThrow();
    const redeemed = await ctx
      .http()
      .post(`${base}/appointments/${visit.id}/coupons`)
      .set(owner.auth)
      .send({ version: visit.version, code: coupon.code })
      .expect(200);
    expect(redeemed.body.discountGrosze).toBe(1760);
  });

  it('requires current marketing consent to queue and deliver the birthday gift', async () => {
    await settings({ birthdayEnabled: true });
    const visitId = await book(10, { ...ANNA, marketingConsent: false });
    const { customerId } = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id: visitId },
    });
    await ctx.prisma.customer.update({ where: { id: customerId! }, data: { birthday: '07-10' } });
    const morning = new Date(zonedToInstant('2028-07-10', 10 * 60, TZ));
    expect(await reminders.run(morning)).toBe(0);
    const record = (granted: boolean) =>
      ctx.prisma.consentRecord.create({
        data: { customerId: customerId!, granted, type: 'marketing', version: 'v1' },
      });
    await record(true);
    expect(await reminders.run(morning)).toBe(1);
    await record(false);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(morning);
      await ctx.app.get(OutboxService).drain();
      expect(await ctx.prisma.loyaltyCoupon.count()).toBe(0);
      expect(
        await ctx.prisma.notificationOutbox.findFirst({ where: { type: 'customer_birthday' } }),
      ).toMatchObject({ status: 'skipped' });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([false, true])(
    'counts from the delivered first email and rechecks bookings (book again: %s)',
    async (bookAgain) => {
      await settings({ rebookReminderDays: 28 });
      const id = await book(10);
      await tookPlace(id, 29, 'completed');
      expect(await reminders.run()).toBe(1);
      await ctx.app.get(OutboxService).drain();
      const first = { dedupeKey: `rebook_reminder:${id}` };
      const ago = (days: number) => new Date(Date.now() - days * DAY_MS);
      await ctx.prisma.notificationOutbox.update({
        where: first,
        data: { sentAt: ago(60), createdAt: ago(61) },
      });
      expect(await reminders.run()).toBe(0);
      await settings({ winbackEnabled: true, winbackText: 'Czekamy na Ciebie!' });
      await ctx.app.get(OutboxService).cleanup();
      await ctx.prisma.notificationOutbox.update({ where: first, data: { sentAt: ago(59) } });
      expect(await reminders.run()).toBe(0);
      await ctx.prisma.notificationOutbox.update({ where: first, data: { sentAt: ago(60) } });
      expect(await reminders.run()).toBe(1);
      expect(await reminders.run()).toBe(0);
      if (bookAgain) await book(12);
      await ctx.app.get(OutboxService).drain();
      const mails = ctx.mail
        .allTo(ANNA.email)
        .filter((m) => m.subject.includes('Dawno Cię nie było'));
      expect(mails).toHaveLength(bookAgain ? 0 : 1);
      if (!bookAgain) expect(mails[0]?.text).toContain('Czekamy na Ciebie!');
    },
  );
});
