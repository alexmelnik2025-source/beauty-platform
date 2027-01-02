import { openSql } from '../common/platform-access';
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { safeError } from '../common/safe-error';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { BookingEventInput, FunnelQuery, FunnelResponse } from './booking-funnel.schemas';

const STEP = {
  salon_opened: 1,
  started: 2,
  times_shown: 4,
  no_times: 8,
  time_chosen: 16,
  details_opened: 32,
  code_sent: 64,
  code_right: 128,
  booked: 256,
} as const;

/** Later steps cannot be without these, whatever an older app or a lost event did not say. */
const CHOSEN = STEP.started | STEP.times_shown | STEP.time_chosen;
const BOOKED = CHOSEN | STEP.booked;
const KNOWN = {
  code_sent: STEP.details_opened | STEP.code_sent,
  code_right: STEP.details_opened | STEP.code_sent | STEP.code_right,
};

/** More waiting events than this mean that the database is in trouble: new ones are dropped. */
export const MAX_WAITING = 5_000;
/** An attempt without a new step for so long is over (a hold with every extension is shorter). */
const IDLE_HOURS = 3;
const MAX_HOURS = 24;
const BATCH = 5_000;
const MINUTE_MS = 60_000;

interface HoldEvent {
  locationId: string;
  /** From the app or the page; an older one sends none and gets an attempt of its own. */
  attemptId?: string;
  /** The hold this one replaces. */
  previousHoldId?: string;
  channel?: string;
}

const bit = (step: keyof typeof STEP) =>
  Prisma.sql`count(*) FILTER (WHERE steps & ${Prisma.raw(String(STEP[step]))} <> 0)::int`;

/** What an attempt adds to the sums of its salon and day. */
const attemptSums = Prisma.sql`
  location_id, day, source,
  CASE "returning" WHEN true THEN 'returning' WHEN false THEN 'new' ELSE 'unknown' END AS audience,
  ${bit('salon_opened')} AS salon_opened, ${bit('started')} AS started,
  ${bit('times_shown')} AS times_shown, ${bit('no_times')} AS no_times,
  ${bit('time_chosen')} AS time_chosen, ${bit('details_opened')} AS details_opened,
  ${bit('code_sent')} AS code_sent, ${bit('code_right')} AS code_right,
  ${bit('booked')} AS booked, sum(time_lost)::int AS time_lost,
  sum(hold_expired)::int AS hold_expired, coalesce(sum(seconds), 0)::bigint AS booking_seconds`;
const SUMS = [
  'salon_opened',
  'started',
  'times_shown',
  'no_times',
  'time_chosen',
  'details_opened',
  'code_sent',
  'code_right',
  'booked',
  'time_lost',
  'hold_expired',
  'booking_seconds',
];

/** The client has been to this salon (or another one of its company) before. */
const beenBefore = (customer: Prisma.Sql, before: Prisma.Sql) => Prisma.sql`EXISTS (
  SELECT 1 FROM customer c JOIN appointment v ON v.customer_id = c.id
  WHERE ${customer} AND v.end_at <= ${before}
    AND (v.status = 'completed' OR (v.status = 'confirmed' AND v.approval_requested_at IS NULL)))`;

/**
 * Owner 02.01.2027: where clients leave the booking. Each attempt is one short-lived row under a
 * random id, so a repeated step is not counted twice; then only daily sums of the salon stay.
 *
 * A booking never waits for this and never fails because of it: events go to a short list in
 * memory and are written one after another, on one connection, after the booking is done.
 */
@Injectable()
export class BookingFunnelService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(BookingFunnelService.name);
  private readonly waiting: (() => Promise<unknown>)[] = [];
  private writing: Promise<void> | null = null;
  private timer?: NodeJS.Timeout;
  private closing = false;
  private loggedAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (this.config.OUTBOX_POLL_MS > 0) {
      this.timer = setInterval(() => void this.tick(), MINUTE_MS);
      this.timer.unref();
    }
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.settled();
  }

  /** Everything noted so far is written. */
  async settled(): Promise<void> {
    while (this.writing) await this.writing;
  }

  // ── Steps ─────────────────────────────────────────────

  /** A step only the screen knows. An unknown salon is ignored: the answer says nothing anyway. */
  seen(slug: string, { attemptId, step, source, returning }: BookingEventInput): void {
    this.later(
      () => this.prisma.$executeRaw`
        INSERT INTO booking_attempt AS b (id, location_id, day, source, "returning", steps)
        SELECT ${attemptId}::uuid, l.id, (now() AT TIME ZONE l.timezone)::date, ${source},
          ${returning ?? null}::boolean, ${STEP[step]}
        FROM location l WHERE l.slug = ${slug.toLowerCase()} AND l.online_booking_enabled
          AND ${openSql('booking')}
        ON CONFLICT (id) DO UPDATE SET steps = b.steps | EXCLUDED.steps,
          "returning" = coalesce(EXCLUDED."returning", b."returning"), updated_at = now()
        WHERE b.location_id = EXCLUDED.location_id`,
    );
  }

  held(event: HoldEvent & { holdId: string }): void {
    this.later(() => this.chosen(event, event.holdId));
  }

  /** The chosen time was already taken. */
  lost(event: HoldEvent): void {
    this.later(() => this.chosen(event, null));
  }

  codeSent(holdId: string, email: string): void {
    this.later(() => this.know(holdId, KNOWN.code_sent, email));
  }

  codeRight(holdId: string): void {
    this.later(() => this.know(holdId, KNOWN.code_right));
  }

  booked(holdId: string, email: string): void {
    this.later(() => this.know(holdId, BOOKED, email));
  }

  /** The client or the salon's rules gave the time back: it did not run out. */
  released(holdId: string): void {
    this.later(
      () => this.prisma.$executeRaw`
        UPDATE booking_attempt SET hold_id = NULL, updated_at = now()
        WHERE hold_id = ${holdId}::uuid`,
    );
  }

  private async chosen(event: HoldEvent, holdId: string | null): Promise<void> {
    let id = event.attemptId;
    if (event.previousHoldId) {
      // With a new hold the previous one is given back; a lost time leaves it as it was.
      const [previous] = await this.prisma.$queryRaw<{ id: string }[]>`
        UPDATE booking_attempt SET updated_at = now()
          ${holdId ? Prisma.sql`, hold_id = NULL` : Prisma.empty}
        WHERE hold_id = ${event.previousHoldId}::uuid RETURNING id::text AS id`;
      id ??= previous?.id;
    }
    const source = event.channel === 'app' ? 'app' : 'web';
    await this.prisma.$executeRaw`
      INSERT INTO booking_attempt AS b (id, location_id, day, source, steps, time_lost, hold_id)
      SELECT ${id ?? randomUUID()}::uuid, l.id, (now() AT TIME ZONE l.timezone)::date, ${source},
        ${CHOSEN}, ${holdId ? 0 : 1}, ${holdId}::uuid
      FROM location l WHERE l.id = ${event.locationId}::uuid
      ON CONFLICT (id) DO UPDATE SET steps = b.steps | EXCLUDED.steps,
        time_lost = b.time_lost + EXCLUDED.time_lost,
        hold_id = coalesce(EXCLUDED.hold_id, b.hold_id), updated_at = now()
      WHERE b.location_id = EXCLUDED.location_id`;
  }

  /** The e-mail is only looked up among the salon's cards; it is not kept here. */
  private know(holdId: string, steps: number, email?: string): Promise<number> {
    const booked = (steps & STEP.booked) !== 0;
    return this.prisma.$executeRaw`
      UPDATE booking_attempt b SET steps = b.steps | ${steps}, updated_at = now()
        ${
          booked
            ? Prisma.sql`, hold_id = NULL, seconds = coalesce(b.seconds,
                extract(epoch FROM now() - b.created_at)::int)`
            : Prisma.empty
        }
        ${
          email
            ? Prisma.sql`, "returning" = ${beenBefore(
                Prisma.sql`c.organization_id = l.organization_id AND c.email = ${email}`,
                Prisma.sql`now()`,
              )}`
            : Prisma.empty
        }
      FROM location l WHERE l.id = b.location_id AND b.hold_id = ${holdId}::uuid`;
  }

  private later(write: () => Promise<unknown>): void {
    if (this.waiting.length >= MAX_WAITING) return;
    this.waiting.push(write);
    this.writing ??= this.writeAll().finally(() => (this.writing = null));
  }

  private async writeAll(): Promise<void> {
    for (let write = this.waiting.shift(); write; write = this.waiting.shift()) {
      try {
        await write();
      } catch (error) {
        // Once a minute is enough to know: a broken database would fill the log.
        if (Date.now() - this.loggedAt < MINUTE_MS) continue;
        this.loggedAt = Date.now();
        this.log.warn('A booking step was not counted', safeError(error));
      }
    }
  }

  // ── Daily sums ────────────────────────────────────────

  private async tick(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    try {
      await this.close();
    } catch (error) {
      this.log.error('The booking funnel was not summed', safeError(error));
    } finally {
      this.closing = false;
    }
  }

  /**
   * Counts the holds that ran out, then adds finished attempts to the daily sums and deletes them,
   * in one statement: a crash in between loses and doubles nothing, also with several servers.
   */
  async close(): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE booking_attempt b SET hold_id = NULL, hold_expired = b.hold_expired + 1
      FROM appointment a WHERE a.id = b.hold_id AND a.status IN ('held', 'expired')
        AND a.hold_expires_at <= now()`;
    for (;;) {
      const closed = await this.prisma.$queryRaw<{ n: number }[]>`
        WITH closed AS (
          DELETE FROM booking_attempt WHERE id IN (
            SELECT id FROM booking_attempt
            WHERE updated_at < now() - make_interval(hours => ${IDLE_HOURS}::int)
              OR created_at < now() - make_interval(hours => ${MAX_HOURS}::int)
            LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
          RETURNING *
        ), summed AS (
          INSERT INTO booking_funnel_day AS d (location_id, day, source, audience,
            ${Prisma.raw(SUMS.join(', '))})
          SELECT ${attemptSums} FROM closed GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4
          ON CONFLICT (location_id, day, source, audience) DO UPDATE SET
            ${Prisma.raw(SUMS.map((c) => `${c} = d.${c} + EXCLUDED.${c}`).join(', '))}
        )
        SELECT count(*)::int AS n FROM closed`;
      if ((closed[0]?.n ?? 0) < BATCH) return;
    }
  }

  /** Attempts still going on are in the numbers too. */
  async report({ from, to, by, salon }: FunnelQuery): Promise<FunnelResponse> {
    const only = salon ? Prisma.sql`AND l.slug = ${salon.toLowerCase()}` : Prisma.empty;
    const group = {
      total: Prisma.sql`NULL::text AS slug, NULL::text AS name, NULL::text AS day`,
      salon: Prisma.sql`l.slug, l.name, NULL::text AS day`,
      day: Prisma.sql`NULL::text AS slug, NULL::text AS name, n.day::text AS day`,
    }[by];
    const sums = Prisma.raw(SUMS.map((c) => `sum(${c})::float8 AS ${c}`).join(', '));
    // A visit is counted on the day it was booked. Offers of the waiting list are not attempts.
    const rows = await this.prisma.$queryRaw<
      ({ slug: string | null; name: string | null; day: string | null } & {
        source: 'app' | 'web';
        audience: 'new' | 'returning' | 'unknown';
        came: number;
      } & Record<string, number>)[]
    >`
      WITH visits AS (
        SELECT a.location_id, (a.created_at AT TIME ZONE l.timezone)::date AS day,
          CASE WHEN a.channel = 'app' OR a.booked_in_app THEN 'app' ELSE 'web' END AS source,
          CASE WHEN ${beenBefore(
            Prisma.sql`c.id = a.customer_id`,
            Prisma.sql`a.created_at`,
          )} THEN 'returning' ELSE 'new' END AS audience
        FROM appointment a JOIN location l ON l.id = a.location_id
        WHERE a.source = 'online' AND a.status = 'completed' ${only}
          AND a.created_at >= ${from}::date - interval '1 day'
          AND a.created_at < ${to}::date + interval '2 days'
          AND NOT EXISTS (SELECT 1 FROM waitlist_entry w WHERE w.offer_appointment_id = a.id)
      ), numbers AS (
        SELECT location_id, day, source, audience, ${Prisma.raw(SUMS.join(', '))}, 0 AS came
        FROM booking_funnel_day WHERE day BETWEEN ${from}::date AND ${to}::date
        UNION ALL
        SELECT ${attemptSums}, 0 FROM booking_attempt
        WHERE day BETWEEN ${from}::date AND ${to}::date GROUP BY 1, 2, 3, 4
        UNION ALL
        SELECT location_id, day, source, audience, ${Prisma.raw(SUMS.map(() => '0').join(', '))},
          count(*)::int FROM visits
        WHERE day BETWEEN ${from}::date AND ${to}::date GROUP BY 1, 2, 3, 4
      )
      SELECT ${group}, n.source, n.audience, ${sums}, sum(n.came)::float8 AS came
      FROM numbers n JOIN location l ON l.id = n.location_id
      WHERE true ${only}
      GROUP BY 1, 2, 3, 4, 5
      ORDER BY day, sum(n.salon_opened + n.started) DESC, slug, source, audience
      LIMIT 5000`;
    return {
      from,
      to,
      items: rows.map((r) => ({
        salon: r.slug === null ? null : { slug: r.slug, name: r.name! },
        day: r.day,
        source: r.source,
        audience: r.audience,
        salonOpened: r.salon_opened!,
        started: r.started!,
        timesShown: r.times_shown!,
        noTimes: r.no_times!,
        timeChosen: r.time_chosen!,
        detailsOpened: r.details_opened!,
        codeSent: r.code_sent!,
        codeRight: r.code_right!,
        booked: r.booked!,
        came: r.came,
        timeLost: r.time_lost!,
        holdExpired: r.hold_expired!,
        averageBookingSeconds: r.booked ? Math.round(r.booking_seconds! / r.booked) : null,
      })),
    };
  }
}
