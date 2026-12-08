import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { birthdayMail } from '../src/booking/rebook-reminder-campaigns';
import { RebookReminderService } from '../src/booking/rebook-reminder.service';
import { APP_CONFIG, type AppConfig } from '../src/config/config';
import { ReviewRequestService } from '../src/reviews/review-request.service';
import { createTestApp, resetState, type TestContext } from './helpers';
import {
  at,
  bookInSalon,
  dayAhead,
  drainNow,
  outboxRows,
  setUpSalon,
  type Salon,
} from './audit-notif-helpers';

/**
 * Notification audit 08.12.2026 (docs/audit/notification-matrix.md), group "after the visit and
 * marketing": "How was it?", "time for your next visit", win-back, birthday, unsubscribe — plus
 * the visit-cancellation e-mail for a visit that already took place (finding NB-1).
 */

let ctx: TestContext;
let salon: Salon;
const JAN = 'jan@example.com';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
});

/** A visit of Jan that ended `endedAgoMs` ago, completed, with Jan's marketing consent. */
async function pastVisit(endedAgoMs: number, consent = true) {
  const visit = await bookInSalon(ctx, salon, at(dayAhead(3), 10));
  const end = Date.now() - endedAgoMs;
  const row = await ctx.prisma.appointment.update({
    where: { id: visit.id },
    data: { status: 'completed', startAt: new Date(end - 30 * 60_000), endAt: new Date(end) },
  });
  if (consent)
    await ctx.prisma.consentRecord.create({
      data: { customerId: row.customerId!, type: 'marketing', version: 'audit', granted: true },
    });
  // The booking e-mails of this set-up are not what these tests look at.
  await ctx.prisma.notificationOutbox.deleteMany({});
  ctx.mail.clear();
  return row;
}

async function settings(fields: Record<string, unknown>) {
  const current = await ctx.http().get(salon.base).set(salon.owner.auth).expect(200);
  await ctx
    .http()
    .patch(salon.base)
    .set(salon.owner.auth)
    .send({ version: current.body.version, ...fields })
    .expect(200);
}

describe('N-MKT after the visit', () => {
  it('N-MKT-01: "How was it?" — queued once by the job (re-runs add nothing), sent once with the review link; not without marketing consent', async () => {
    await ctx
      .http()
      .put(`${salon.base}/review-settings`)
      .set(salon.owner.auth)
      .send({ version: 0, enabled: true, requestHours: 2 })
      .expect(200);
    const visit = await pastVisit(3 * HOUR);
    const job = ctx.app.get(ReviewRequestService);
    expect(await job.run()).toBe(1);
    expect(await job.run()).toBe(0);
    await drainNow(ctx);
    expect(await job.run()).toBe(0);
    const mails = ctx.mail.allTo(JAN);
    expect(mails.map((m) => m.subject)).toEqual(['Barber Centrum: jak było?']);
    expect(mails[0]!.text).toMatch(/\/pl\/m\/[A-Za-z0-9_-]+#review/);
    expect(mails[0]!.senderName).toBe('Barber Centrum');
    expect((await outboxRows(ctx, visit.id)).map((r) => r.status)).toEqual(['sent']);

    // Consent withdrawn → no request.
    await resetState(ctx);
    salon = await setUpSalon(ctx);
    await ctx
      .http()
      .put(`${salon.base}/review-settings`)
      .set(salon.owner.auth)
      .send({ version: 0, enabled: true, requestHours: 2 })
      .expect(200);
    await pastVisit(3 * HOUR, false);
    expect(await ctx.app.get(ReviewRequestService).run()).toBe(0);
  });

  it('N-MKT-02: "time for your next visit" — not sent when the client booked again between queueing and sending', async () => {
    await settings({ rebookReminderDays: 7 });
    const visit = await pastVisit(7 * DAY + HOUR);
    const job = ctx.app.get(RebookReminderService);
    expect(await job.run()).toBe(1);
    // Jan books a new visit before the worker sends the queued e-mail.
    await bookInSalon(ctx, salon, at(dayAhead(5), 12));
    ctx.mail.clear();
    await drainNow(ctx);
    expect(ctx.mail.allTo(JAN).filter((m) => m.subject.includes('pora na kolejną'))).toEqual([]);
    const row = (await outboxRows(ctx, visit.id)).find((r) => r.type === 'rebook_reminder')!;
    expect(row.status).toBe('skipped');
  });

  it('N-MKT-03/04: rebook e-mail → win-back after N days → unsubscribe link stops further marketing', async () => {
    await settings({ rebookReminderDays: 7, winbackEnabled: true, winbackDays: 14 });
    const visit = await pastVisit(7 * DAY + HOUR);
    const job = ctx.app.get(RebookReminderService);
    expect(await job.run()).toBe(1);
    await drainNow(ctx);
    const first = ctx.mail.lastTo(JAN)!;
    expect(first.subject).toBe('Barber Centrum: pora na kolejną wizytę?');
    const token = decodeURIComponent(first.text.match(/\/u\/(\S+)/)![1]!);
    // Win-back: 14 days after the first e-mail was sent.
    await ctx.prisma.notificationOutbox.update({
      where: { dedupeKey: `rebook_reminder:${visit.id}` },
      data: { sentAt: new Date(Date.now() - 15 * DAY) },
    });
    expect(await job.run()).toBe(1);
    expect(await job.run()).toBe(0);
    await drainNow(ctx);
    expect(ctx.mail.allTo(JAN)).toHaveLength(2);
    // Unsubscribe (twice is fine) → consent withdrawn → nothing more is queued.
    for (let i = 0; i < 2; i += 1)
      await ctx.http().post('/v1/public/unsubscribe').send({ token }).expect(200);
    await ctx
      .http()
      .post('/v1/public/unsubscribe')
      .send({ token: token.slice(0, -2) + 'xx' })
      .expect(404);
    const consents = await ctx.prisma.consentRecord.findMany({
      where: { customerId: visit.customerId!, type: 'marketing' },
      orderBy: { createdAt: 'asc' },
    });
    expect(consents.map((c) => c.granted)).toEqual([true, false]);
  });

  it('N-MKT-05: birthday — queued only between 09:00 and 12:00 Warsaw time; an e-mail delayed past 12:00 is dropped for the year (characterisation, finding NB-3)', async () => {
    await settings({ birthdayEnabled: true });
    const visit = await pastVisit(30 * DAY);
    await ctx.prisma.customer.update({
      where: { id: visit.customerId! },
      data: { birthday: '06-15' },
    });
    const job = ctx.app.get(RebookReminderService);
    expect(await job.run(new Date('2027-06-15T05:30:00Z'))).toBe(0); // 07:30 CEST
    expect(await job.run(new Date('2027-06-15T08:00:00Z'))).toBe(1); // 10:00 CEST
    expect(await job.run(new Date('2027-06-15T08:30:00Z'))).toBe(0); // once a year
    const row = await ctx.prisma.notificationOutbox.findFirstOrThrow({
      where: { type: 'customer_birthday' },
    });
    const config = ctx.app.get<AppConfig>(APP_CONFIG);
    const payload = row.payload as Parameters<typeof birthdayMail>[2];
    // Rendered at 10:05 → the e-mail; at 12:05 (a provider outage delayed it) → nothing.
    const late = await birthdayMail(ctx.prisma, config, payload, new Date('2027-06-15T10:05:00Z'));
    expect(late).toBeNull();
    const onTime = await birthdayMail(
      ctx.prisma,
      config,
      payload,
      new Date('2027-06-15T08:05:00Z'),
    );
    expect(onTime?.[0]?.to).toBe(JAN);
    expect(onTime?.[0]?.text).toMatch(/\/u\//);
  });

  it('N-MKT-06: birthday on 29 February — in a non-leap year the e-mail goes once, on 1 March (finding NB-4, owner 08.12)', async () => {
    await settings({ birthdayEnabled: true });
    const visit = await pastVisit(30 * DAY);
    await ctx.prisma.customer.update({
      where: { id: visit.customerId! },
      data: { birthday: '02-29' },
    });
    const job = ctx.app.get(RebookReminderService);
    let queued = 0;
    for (const day of ['2027-02-28', '2027-03-01'])
      queued += await job.run(new Date(`${day}T09:00:00Z`)); // 10:00 CET
    expect(queued).toBe(1);
  });
});

describe('NB-1: cancelling a visit that already took place', () => {
  // Finding NB-1 (docs/audit/notification-matrix.md → Bugs). A move of a past visit is never
  // e-mailed (OutboxService.enqueueSalonChange returns for startAt <= now), but a cancellation
  // of a past visit (the salon tidying its calendar) e-mails the client "Wizyta odwołana" for a
  // visit in the past. `it.fails`: this test passes while the bug exists; when it is fixed
  // (appointments.service.ts cancel(): enqueue client_cancelled only for a future start),
  // vitest reports it — then change `it.fails` to `it`.
  it.fails(
    'BUG NB-1 (expected to fail until fixed): no "visit cancelled" e-mail for a visit in the past',
    async () => {
      const visit = await bookInSalon(ctx, salon, at(dayAhead(3), 10));
      await ctx.prisma.appointment.update({
        where: { id: visit.id },
        data: {
          startAt: new Date(Date.now() - 2 * HOUR),
          endAt: new Date(Date.now() - 90 * 60_000),
        },
      });
      await ctx.prisma.notificationOutbox.deleteMany({});
      ctx.mail.clear();
      await ctx
        .http()
        .post(`${salon.base}/appointments/${visit.id}/cancel`)
        .set(salon.owner.auth)
        .send({ version: visit.version, reason: 'Porządki w kalendarzu' })
        .expect(200);
      await drainNow(ctx);
      expect(ctx.mail.allTo(JAN).map((m) => m.subject)).toEqual([]);
    },
  );
});
