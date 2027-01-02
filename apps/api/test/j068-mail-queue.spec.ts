import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import {
  at,
  bookInSalon,
  dayAhead,
  drainNow,
  outboxRows,
  setUpSalon,
  subjects,
  type Salon,
} from './audit-notif-helpers';
import { createTestApp, resetState, type TestContext } from './helpers';

/** J068: what the queue says about a message it gave up on, and reminders across a clock change. */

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

it('shows when a failed e-mail was really tried last and sends it once when retried', async () => {
  await bookInSalon(ctx, salon, at(dayAhead(5), 10));
  await ctx.prisma.notificationOutbox.deleteMany({
    where: { type: { not: 'client_confirmation' } },
  });
  ctx.mail.failNext(5, 'Mailbox full');
  let before = 0;
  for (let attempt = 0; attempt < 5; attempt++) {
    before = Date.now();
    await drainNow(ctx);
  }
  const outbox = ctx.app.get(OutboxService);
  const [failed, ...others] = await outbox.listFailed();
  expect(others).toEqual([]);
  expect(failed).toMatchObject({ type: 'client_confirmation', attempts: 5 });
  expect(Date.parse(failed!.lastAttemptAt)).toBeGreaterThanOrEqual(before);
  expect(Date.parse(failed!.lastAttemptAt)).toBeLessThanOrEqual(Date.now());

  // Two administrators press "send again" together.
  const again = await Promise.all([outbox.retryFailed('all'), outbox.retryFailed([failed!.id])]);
  expect(again.reduce((sum, n) => sum + n, 0)).toBe(1);
  await Promise.all([outbox.drain(), outbox.drain()]);
  expect(subjects(ctx, 'jan@example.com')).toHaveLength(1);
});

it('the reminder days before keeps the local hour across both clock changes', async () => {
  for (const [visitDay, reminder, hour, shortDay, shortHour] of [
    ['2027-03-29', '2027-03-26', 10, '2027-03-28', 20],
    ['2027-03-29', '2027-03-26', 11, '2027-03-29', 8],
    ['2027-11-01', '2027-10-29', 10, '2027-10-31', 20],
    ['2027-11-01', '2027-10-29', 11, '2027-11-01', 8],
  ] as const) {
    const { id } = await bookInSalon(ctx, salon, at(visitDay, hour));
    const rows = await outboxRows(ctx, id);
    const due = (type: string) =>
      rows.filter((r) => r.type === type).map((r) => r.nextAttemptAt.toISOString());
    expect(due('client_reminder_days')).toEqual([at(reminder, hour)]);
    expect(due('client_reminder')).toEqual([at(shortDay, shortHour)]);
  }
});
