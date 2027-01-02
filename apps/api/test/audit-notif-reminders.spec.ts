import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, instantToLocal, localToday, zonedToInstant } from '../src/scheduling/time';
import { OutboxService, SimulatedCrash } from '../src/booking/outbox.service';
import { createTestApp, resetState, type TestContext } from './helpers';
import {
  at,
  atSalonHour,
  bookInSalon,
  bookOnline,
  CLIENT,
  dayAhead,
  drainDue,
  drainNow,
  outboxRows,
  setUpSalon,
  type Salon,
} from './audit-notif-helpers';

/**
 * Notification audit 08.12.2026 (docs/audit/notification-matrix.md), group "reminders":
 * Europe/Warsaw time and the DST switches of 2027 (28 March, 31 October), reminders after a
 * cancel or a move, and the queue's retries, crash recovery and duplicates.
 */

let ctx: TestContext;
let salon: Salon;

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

async function settings(fields: Record<string, unknown>) {
  const current = await ctx.http().get(salon.base).set(salon.owner.auth).expect(200);
  await ctx
    .http()
    .patch(salon.base)
    .set(salon.owner.auth)
    .send({ version: current.body.version, ...fields })
    .expect(200);
}

async function reminderTimes(id: string): Promise<Record<string, string>> {
  const rows = (await outboxRows(ctx, id)).filter(
    (r) => r.type.startsWith('client_reminder') && r.status === 'pending',
  );
  return Object.fromEntries(rows.map((r) => [r.type, r.nextAttemptAt.toISOString()]));
}

const reminderMails = (to = 'jan@example.com') =>
  ctx.mail.allTo(to).filter((m) => /^(Przypomnienie|Reminder)/.test(m.subject));

describe('N79: quiet hours in the salon', () => {
  it.each([
    [7, 45, -1, 20, 0],
    [8, 0, 0, 8, 0],
    [20, 45, 0, 20, 45],
    [21, 0, 0, 20, 0],
    [0, 0, -1, 20, 0],
  ] as const)(
    'adjusts both stages for a local time of %i:%i',
    async (hh, mm, shift, hour, minute) => {
      await settings({ reminderHoursBefore: 24 });
      const visit = await bookInSalon(ctx, salon, at(dayAhead(6), hh, mm));
      expect(await reminderTimes(visit.id)).toEqual({
        client_reminder_days: at(dayAhead(3 + shift), hour, minute),
        client_reminder: at(dayAhead(5 + shift), hour, minute),
      });
    },
  );

  it('adjusts pending reminders when the salon corrects its time zone', async () => {
    const visit = await bookInSalon(ctx, salon, '2027-06-15T10:00:00.000Z');
    expect(await reminderTimes(visit.id)).toEqual({
      client_reminder_days: '2027-06-12T10:00:00.000Z',
      client_reminder: '2027-06-15T07:00:00.000Z',
    });
    await settings({ timezone: 'America/New_York' });
    expect(await reminderTimes(visit.id)).toEqual({
      client_reminder_days: '2027-06-12T00:00:00.000Z',
      client_reminder: '2027-06-15T00:00:00.000Z',
    });
  });

  it('does not queue a morning reminder when the previous 20:00 has passed', async () => {
    // Use a zone where it is already night, even though PostgreSQL uses its real clock.
    const now = Date.now();
    const timezone = Intl.supportedValuesOf('timeZone').find((zone) => {
      const { minute } = instantToLocal(now, zone);
      return minute >= 22 * 60 && minute < 23 * 60;
    })!;
    await settings({ timezone });
    const tomorrow = addDays(localToday(now, timezone), 1);
    const visit = await bookInSalon(
      ctx,
      salon,
      new Date(zonedToInstant(tomorrow, 9 * 60, timezone)).toISOString(),
    );
    expect(await reminderTimes(visit.id)).toEqual({});
  });

  it.each([21, 7])('skips delayed reminders at %i:00 local time', async (hour) => {
    const visit = await bookInSalon(ctx, salon, at(dayAhead(6), 12));
    await drainNow(ctx, hour);
    const rows = (await outboxRows(ctx, visit.id)).filter((r) =>
      r.type.startsWith('client_reminder'),
    );
    expect(rows.map((r) => r.status)).toEqual(['skipped', 'skipped']);
    expect(reminderMails()).toEqual([]);
  });
});

describe('N-REM reminders in Europe/Warsaw across the DST switches', () => {
  it('N-REM-DST-1: visit the day after the spring switch (Mon 29.03.2027 10:00 CEST): the "days" reminder keeps the local hour (26.03 10:00 CET)', async () => {
    const visit = await bookInSalon(ctx, salon, '2027-03-29T08:00:00.000Z');
    expect(await reminderTimes(visit.id)).toEqual({
      // 3 days before at the same wall-clock time: 10:00 CET = 09:00 UTC.
      client_reminder_days: '2027-03-26T09:00:00.000Z',
      // 07:00 CEST moves to the preceding evening, 20:00 CEST.
      client_reminder: '2027-03-28T18:00:00.000Z',
    });
  });

  it('N-REM-DST-2: visit after the autumn switch (Tue 02.11.2027 10:00 CET): the "days" reminder is 30.10 10:00 CEST', async () => {
    const visit = await bookInSalon(ctx, salon, '2027-11-02T09:00:00.000Z');
    expect(await reminderTimes(visit.id)).toEqual({
      client_reminder_days: '2027-10-30T08:00:00.000Z',
      client_reminder: '2027-11-01T19:00:00.000Z',
    });
  });

  it('N-REM-DST-3: visit on the switch day itself (Sun 28.03.2027 10:00 CEST), 1 day and 24 hours before', async () => {
    await settings({ reminderDaysBefore: 1, reminderHoursBefore: 24 });
    const visit = await bookInSalon(ctx, salon, '2027-03-28T08:00:00.000Z');
    expect(await reminderTimes(visit.id)).toEqual({
      // "1 day before" = Saturday 10:00 CET (wall clock kept).
      client_reminder_days: '2027-03-27T09:00:00.000Z',
      // "24 hours before" = exactly 24 real hours = Saturday 09:00 CET (the clock moved).
      client_reminder: '2027-03-27T08:00:00.000Z',
    });
  });

  it('N-REM-DST-4: a short reminder at local midnight moves to the evening before the autumn switch', async () => {
    await settings({ reminderHoursBefore: 12 });
    // Sun 31.10.2027 09:00 CET (08:00 UTC): 12 h before would be Sat 22:00 CEST → midnight → 20:00 CEST.
    const visit = await bookInSalon(ctx, salon, '2027-10-31T08:00:00.000Z');
    expect((await reminderTimes(visit.id)).client_reminder).toBe('2027-10-30T18:00:00.000Z');
  });

  it('N-REM-DST-5: the reminder text shows Warsaw local time and date on both sides of the switches', async () => {
    await bookInSalon(ctx, salon, '2027-03-29T08:00:00.000Z');
    await bookInSalon(ctx, salon, '2027-11-02T09:00:00.000Z', {
      name: 'Jan Nowak',
      phone: '+48600000002',
      email: 'jan@example.com',
    });
    await drainNow(ctx, 12);
    const texts = reminderMails().map((m) => m.text);
    expect(texts.some((t) => /29 marca 2027 10:00/.test(t))).toBe(true);
    expect(texts.some((t) => /2 listopada 2027 10:00/.test(t))).toBe(true);
    const confirmations = ctx.mail
      .allTo('jan@example.com')
      .filter((m) => m.subject.startsWith('Wizyta potwierdzona'))
      .map((m) => m.text);
    expect(confirmations.join()).toMatch(/poniedziałek, 29 marca 2027 10:00/);
  });
});

describe('N-REM reminders after a cancel or a move', () => {
  it('N-REM-02: cancelled by the client → none of its reminders is sent', async () => {
    const { appointmentId, manageToken } = await bookOnline(ctx, salon, at(dayAhead(4), 10));
    await ctx.http().post(`/v1/public/appointments/${manageToken}/cancel`).send({}).expect(200);
    await drainNow(ctx, 12);
    expect(reminderMails(CLIENT.email)).toEqual([]);
    const rows = (await outboxRows(ctx, appointmentId)).filter((r) =>
      r.type.startsWith('client_reminder'),
    );
    expect(rows.map((r) => r.status)).toEqual(['skipped', 'skipped']);
  });

  it('N-REM-03: moved A → B → A before the reminders → exactly one reminder per stage, for A', async () => {
    const day = dayAhead(5);
    const { appointmentId, manageToken } = await bookOnline(ctx, salon, at(day, 10));
    for (const hh of [15, 10])
      await ctx
        .http()
        .post(`/v1/public/appointments/${manageToken}/reschedule`)
        .send({ start: at(day, hh) })
        .expect(200);
    await drainNow(ctx, 12);
    const sent = reminderMails(CLIENT.email);
    expect(sent).toHaveLength(2);
    for (const m of sent) expect(m.text).toMatch(/10:00/);
    const rows = (await outboxRows(ctx, appointmentId)).filter((r) =>
      r.type.startsWith('client_reminder'),
    );
    expect(rows.filter((r) => r.status === 'sent')).toHaveLength(2);
    expect(rows.filter((r) => r.status === 'skipped')).toHaveLength(2);
  });

  it('N-REM-04: a visit marked no-show or completed before its reminder gets none', async () => {
    const visit = await bookInSalon(ctx, salon, at(dayAhead(4), 11));
    await ctx.prisma.appointment.update({ where: { id: visit.id }, data: { status: 'no_show' } });
    await drainNow(ctx, 12);
    expect(reminderMails()).toEqual([]);
  });

  it('N-REM-05: the salon switches reminders off → pending ones are not sent', async () => {
    await bookInSalon(ctx, salon, at(dayAhead(4), 11));
    await settings({ reminderDaysBefore: 0, reminderHoursBefore: 0 });
    await drainNow(ctx, 12);
    expect(reminderMails()).toEqual([]);
  });

  it('N-REM-06: a reminder due later is not sent early (the worker only takes due rows)', async () => {
    await bookInSalon(ctx, salon, at(dayAhead(6), 11));
    await drainDue(ctx);
    expect(ctx.mail.allTo('jan@example.com').map((m) => m.subject)).toEqual([
      'Wizyta potwierdzona — Barber Centrum',
    ]);
  });
});

describe('N-Q queue reliability: retries, crash, parallel workers', () => {
  it('N-Q-01: provider error → retried with back-off, error stored without addresses; sent once afterwards', async () => {
    const visit = await bookInSalon(ctx, salon, at(dayAhead(6), 11));
    ctx.mail.failNext(1, 'SMTP 451 mailbox jan@example.com busy');
    await drainDue(ctx);
    const row = (await outboxRows(ctx, visit.id)).find((r) => r.type === 'client_confirmation')!;
    expect(row.status).toBe('pending');
    expect(row.attempts).toBe(1);
    expect(row.lastError).toBe('SMTP 451 mailbox ***@*** busy');
    // First back-off: 30 seconds.
    expect(row.nextAttemptAt.getTime() - Date.now()).toBeGreaterThan(20_000);
    expect(row.nextAttemptAt.getTime() - Date.now()).toBeLessThanOrEqual(30_000);
    await ctx.prisma.notificationOutbox.update({
      where: { id: row.id },
      data: { nextAttemptAt: new Date(Date.now() - 1000) },
    });
    await drainDue(ctx);
    expect(ctx.mail.allTo('jan@example.com').map((m) => m.subject)).toEqual([
      'Wizyta potwierdzona — Barber Centrum',
    ]);
  });

  it('N-Q-02: five failures → "failed", the admin page lists it, a manual retry sends it once', async () => {
    const visit = await bookInSalon(ctx, salon, at(dayAhead(6), 11));
    const outbox = ctx.app.get(OutboxService);
    for (let i = 0; i < 5; i += 1) {
      ctx.mail.failNext(1);
      await ctx.prisma
        .$executeRaw`UPDATE notification_outbox SET next_attempt_at = now() - interval '1 second'
        WHERE type = 'client_confirmation' AND status = 'pending'`;
      await outbox.drain();
    }
    const failed = await outbox.listFailed();
    expect(failed.map((f) => [f.type, f.appointmentId, f.attempts])).toEqual([
      ['client_confirmation', visit.id, 5],
    ]);
    expect((await outbox.stats()).problems).toContain('failed');
    await outbox.retryFailed('all');
    await outbox.drain();
    await outbox.retryFailed('all');
    await outbox.drain();
    expect(ctx.mail.allTo('jan@example.com').map((m) => m.subject)).toEqual([
      'Wizyta potwierdzona — Barber Centrum',
    ]);
  });

  it('N-Q-03: the server dies right after sending → after the 5-minute lock the e-mail is sent again with the same idempotency key (a provider that honours it, like the test one, delivers once)', async () => {
    const visit = await bookInSalon(ctx, salon, at(dayAhead(6), 11));
    const outbox = ctx.app.get(OutboxService);
    await expect(
      outbox.drain({
        afterSend: () => {
          throw new SimulatedCrash('crash');
        },
      }),
    ).rejects.toThrow(SimulatedCrash);
    const row = (await outboxRows(ctx, visit.id)).find((r) => r.type === 'client_confirmation')!;
    expect(row.status).toBe('pending');
    expect(row.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 200_000);
    // Another worker does not take it while it is locked.
    expect(await outbox.drain()).toBe(0);
    await ctx.prisma.notificationOutbox.update({
      where: { id: row.id },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });
    await outbox.drain();
    expect(
      (await ctx.prisma.notificationOutbox.findUniqueOrThrow({ where: { id: row.id } })).status,
    ).toBe('sent');
    expect(ctx.mail.allTo('jan@example.com')).toHaveLength(1);
  });

  it('N-Q-04: two workers at once (two API servers) → every e-mail exactly once', async () => {
    for (let i = 0; i < 6; i += 1)
      await bookInSalon(ctx, salon, at(dayAhead(6), 9 + i), {
        name: `Klient ${i}`,
        phone: `+4860000001${i}`,
        email: `c${i}@example.com`,
      });
    await ctx.prisma
      .$executeRaw`UPDATE notification_outbox SET next_attempt_at = now() - interval '1 second'`;
    const outbox = ctx.app.get(OutboxService);
    await atSalonHour(12, () => Promise.all([outbox.drain(), outbox.drain(), outbox.drain()]));
    for (let i = 0; i < 6; i += 1) {
      const subjectsOf = ctx.mail.allTo(`c${i}@example.com`).map((m) => m.subject);
      expect(subjectsOf.filter((s) => s.startsWith('Wizyta potwierdzona'))).toHaveLength(1);
      expect(subjectsOf.filter((s) => s.startsWith('Przypomnienie'))).toHaveLength(2);
    }
  });

  it('N-Q-05: booking twice the same reminder stage for one visit (e.g. a repeated request) adds no second row', async () => {
    const visit = await bookInSalon(ctx, salon, at(dayAhead(6), 11));
    const outbox = ctx.app.get(OutboxService);
    await ctx.prisma.$transaction((tx) => outbox.enqueueReminder(tx, visit));
    await ctx.prisma.$transaction((tx) => outbox.enqueueReminder(tx, visit));
    const rows = (await outboxRows(ctx, visit.id)).filter((r) =>
      r.type.startsWith('client_reminder'),
    );
    expect(rows).toHaveLength(2);
  });
});
