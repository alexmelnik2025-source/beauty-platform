import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RebookReminderService } from '../src/booking/rebook-reminder.service';
import { ReviewRequestService } from '../src/reviews/review-request.service';
import { instantToLocal, offsetMinutes } from '../src/scheduling/time';
import { setUpSalon, type Salon } from './audit-notif-helpers';
import { createTestApp, resetState, type TestContext } from './helpers';

/** J099: what the server does over and over once a salon has a year of visits behind it. */

// `pg` belongs to the Prisma adapter, not to the API: taken from where the adapter has it.
const adapter = createRequire(realpathSync('node_modules/@prisma/adapter-pg/package.json'));
const pg = adapter('pg') as { Client: { prototype: { query(...args: unknown[]): unknown } } };

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

describe('J099: local time asked again', () => {
  it.each(['Europe/Warsaw', 'America/New_York', 'Asia/Kathmandu', 'Australia/Lord_Howe'])(
    'the second answer is the same as the first and as Intl gives, clock changes included: %s',
    (timeZone) => {
      const intl = new Intl.DateTimeFormat('sv-SE', {
        timeZone,
        dateStyle: 'short',
        timeStyle: 'short',
      });
      // Every 7 h 13 min 20.5 s of a year, and each half a minute around the October change.
      const instants: number[] = [];
      for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 2); t += 26_000_500)
        instants.push(t);
      for (let s = -120; s <= 120; s++) instants.push(Date.UTC(2026, 9, 25, 1) + s * 30_000);
      for (const instant of instants) {
        const first = instantToLocal(instant, timeZone);
        expect(`${first.date} ${first.time}`).toBe(intl.format(instant));
        expect(instantToLocal(instant, timeZone)).toEqual(first);
      }
      expect(offsetMinutes(Date.UTC(2026, 0, 1), timeZone)).toBe(
        offsetMinutes(Date.UTC(2026, 0, 1), timeZone),
      );
    },
  );
});

describe('J099: background rounds over visits already dealt with', () => {
  let ctx: TestContext;
  let salon: Salon;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await ctx.app.close();
  });
  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetState(ctx);
    salon = await setUpSalon(ctx);
  });

  /** Visits one after another that ended just over `hoursAgo` hours ago; the client's consents. */
  async function visits(count: number, hoursAgo: number, consents: boolean[]) {
    const ids: string[] = [];
    for (let n = 0; n < count; n++) {
      const customer = await ctx.prisma.customer.create({
        data: {
          organizationId: salon.orgId,
          name: `Klient ${hoursAgo} ${n}`,
          phone: `+48600${String(hoursAgo * 100 + n).padStart(6, '0')}`,
          email: `klient-${hoursAgo}-${n}@example.com`,
          consents: {
            create: consents.map((granted, i) => ({
              type: 'marketing' as const,
              version: 'test',
              granted,
              createdAt: new Date(Date.now() - (10 - i) * DAY_MS),
            })),
          },
        },
      });
      const endAt = new Date(Date.now() - hoursAgo * HOUR_MS - (n * 30 + 5) * 60_000);
      const visit = await ctx.prisma.appointment.create({
        data: {
          locationId: salon.locationId,
          staffId: salon.staffId,
          serviceId: salon.serviceId,
          customerId: customer.id,
          status: 'completed',
          source: 'manual',
          startAt: new Date(endAt.getTime() - 30 * 60_000),
          endAt,
          blockedUntil: endAt,
          durationMinutes: 30,
          bufferMinutes: 0,
          priceGrosze: 8000,
        },
      });
      ids.push(visit.id);
    }
    return ids;
  }

  /** How many statements the round sends to the database, and what it queued. */
  async function round(job: { run(): Promise<number> }) {
    const query = vi.spyOn(pg.Client.prototype, 'query');
    const queued = await job.run();
    const statements = query.mock.calls.length;
    query.mockRestore();
    return { queued, statements };
  }

  const keys = async (type: string) =>
    (await ctx.prisma.notificationOutbox.findMany({ where: { type } }))
      .map((row) => row.dedupeKey!.slice(type.length + 1))
      .sort();

  it('"How was it?": the client’s last word decides, and a repeated round costs the same for any number of visits', async () => {
    await ctx.prisma.reviewSettings.upsert({
      where: { locationId: salon.locationId },
      create: { locationId: salon.locationId, enabled: true, requestHours: 2 },
      update: { enabled: true, requestHours: 2 },
    });
    const job = ctx.app.get(ReviewRequestService);
    const agreed = await visits(3, 3, [true]);
    const again = await visits(1, 5, [true, false, true]);
    await visits(1, 6, [true, false]);
    await visits(1, 7, [false]);
    await visits(1, 8, []);

    expect((await round(job)).queued).toBe(4);
    expect(await keys('review_request')).toEqual([...agreed, ...again].sort());
    const few = await round(job);

    const more = await visits(6, 9, [true, true]);
    expect((await round(job)).queued).toBe(6);
    expect(await keys('review_request')).toEqual([...agreed, ...again, ...more].sort());
    const many = await round(job);
    expect([few.queued, many.queued]).toEqual([0, 0]);
    expect(many.statements).toBe(few.statements);
  });

  it('"Time for your next visit": the same, and a skipped email still resumes after a longer delay', async () => {
    await ctx.prisma.location.update({
      where: { id: salon.locationId },
      data: { rebookReminderDays: 14 },
    });
    const job = ctx.app.get(RebookReminderService);
    const [first] = await visits(2, 14 * 24 + 1, [true]);
    expect((await round(job)).queued).toBe(2);
    const few = await round(job);
    await visits(5, 14 * 24 + 5, [true, true]);
    expect((await round(job)).queued).toBe(5);
    const many = await round(job);
    expect([few.queued, many.queued]).toEqual([0, 0]);
    expect(many.statements).toBe(few.statements);

    await ctx.prisma.notificationOutbox.update({
      where: { dedupeKey: `rebook_reminder:${first}` },
      data: { status: 'skipped', attempts: 1, nextAttemptAt: new Date(Date.now() - 2 * DAY_MS) },
    });
    expect((await round(job)).queued).toBe(1);
    expect(
      await ctx.prisma.notificationOutbox.findUnique({
        where: { dedupeKey: `rebook_reminder:${first}` },
      }),
    ).toMatchObject({ status: 'pending', attempts: 0 });
  });
});
