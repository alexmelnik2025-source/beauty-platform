import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { AppException } from '../common/app-exception';
import { safeError } from '../common/safe-error';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { Prisma, SearchAlert } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, localToday, zonedToInstant } from '../scheduling/time';
import type { CreateSearchAlertInput } from '../search/offers.schemas';
import { OffersService } from '../search/offers.service';
import { PeopleService, type Candidate, type Conditions } from '../search/people.service';
import type { ClientAuth } from './client.service';
import type { SearchAlertResponse, SearchAlertsResponse } from './search-alerts.responses';
import { archiveSearchAlerts } from './search-alert-retention';
import { SEARCH_ALERT, type SearchAlertNotification } from './search-alert-outbox';

export const MAX_SEARCH_ALERTS = 5;
/** Specialists watched by one alert, the nearest first, and services of each. */
const MAX_WATCHED = 200;
const MAX_SERVICES = 5;
/** How far ahead a day may be: no salon opens its calendar earlier. */
const MAX_DAYS = 366;

const EVERY_MS = 60_000;
/** Alerts looked at in one pass. */
const PER_SWEEP = 50;
/** Changes that leave no trace (a new price, other working hours) are noticed by this time. */
const RECHECK_MS = 10 * 60_000;
/** A booking saved while the last pass was reading. */
const MARGIN_MS = 60_000;
/** An alert that is over goes away a day later, when its message has long been sent. */
const KEPT_MS = 24 * 3_600_000;

/** What is stored: everything but the client's place. */
type Kept = Omit<Conditions, 'near' | 'radiusKm' | 'bounds' | 'beyondKm' | 'staffIds'> & {
  date: string;
};

const withoutPlace = (input: CreateSearchAlertInput): Kept => ({
  q: input.q,
  specialty: input.specialty,
  skills: input.skills?.length ? input.skills : undefined,
  language: input.language?.length ? input.language : undefined,
  date: input.date,
  fromMinute: input.fromMinute,
  toMinute: input.toMinute,
  maxPriceGrosze: input.maxPriceGrosze,
  currency: input.currency,
  staffId: input.staffId,
  salon: input.salon?.toLowerCase(),
});

/** One order of the keys and nothing undefined: jsonb forgets both. */
const keyOf = (kept: object) =>
  JSON.stringify(
    Object.entries(kept)
      .filter(([, v]) => v !== undefined)
      .sort(),
  );

const without = (kept: Kept): Conditions => ({
  ...kept,
  date: undefined,
  fromMinute: undefined,
  toMinute: undefined,
});

/**
 * "Powiadom mnie" under an empty search (owner 02.01.2027). The client's place chooses, once, the
 * specialists who meet everything but the time; only they are stored and watched. Every minute
 * only the alerts whose specialists had a visit or a block changed are looked at again, and a
 * bounded number of the others; the same search then says whether somebody is free.
 */
@Injectable()
export class SearchAlertsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SearchAlertsService.name);
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly people: PeopleService,
    private readonly offers: OffersService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (this.config.OUTBOX_POLL_MS > 0) {
      this.timer = setInterval(() => void this.tick(), EVERY_MS);
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const told = await this.sweep();
      if (told > 0) this.logger.log(`Found a free time for ${told} search alerts`);
    } catch (error) {
      this.logger.error('Search alert sweep failed', safeError(error));
    } finally {
      this.running = false;
    }
  }

  async list(client: ClientAuth): Promise<SearchAlertsResponse> {
    const rows = await this.prisma.searchAlert.findMany({
      where: {
        personId: client.personId,
        status: { not: 'cancelled' },
        expiresAt: { gt: new Date() },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return { items: await this.responses(rows) };
  }

  async create(
    client: ClientAuth,
    input: CreateSearchAlertInput,
    now = Date.now(),
  ): Promise<SearchAlertResponse> {
    const over = (message: string) =>
      new AppException(HttpStatus.BAD_REQUEST, 'ALERT_DATE', message);
    // The day may still go on in the zone that is the last to end it.
    if (input.date < localToday(now, 'Etc/GMT+12')) throw over('This day is over');
    if (input.date > addDays(localToday(now, 'UTC'), MAX_DAYS)) throw over('This day is too far');

    const conditions: CreateSearchAlertInput = await this.offers.readable(input);
    if (await this.offers.anybody(conditions, now)) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'OFFERS_AVAILABLE',
        'Somebody is free now: search again and book',
      );
    }
    const kept = withoutPlace({ ...input, q: conditions.q });
    const watched = await this.people.candidates(
      { ...conditions, ...without(kept) },
      conditions.near ? 'distance' : 'soonest',
      { limit: MAX_WATCHED, spread: !conditions.near },
    );
    if (watched.length === 0) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'NOBODY_TO_WATCH',
        'Nobody meets the other conditions, whatever the time',
      );
    }
    const end = Math.max(
      ...watched.map(({ location }) =>
        zonedToInstant(input.date, input.toMinute ?? 1440, location.timezone),
      ),
    );
    if (end <= now) throw over('These hours are over');

    const pairs = watched.flatMap(({ staffId, services }) =>
      services.slice(0, MAX_SERVICES).map(({ id: serviceId }) => ({ staffId, serviceId })),
    );
    const stored = JSON.parse(JSON.stringify(kept)) as Prisma.InputJsonObject;
    const row = await this.prisma.$transaction(async (tx) => {
      const [person] = await tx.$queryRaw<{ locale: SearchAlert['locale'] }[]>`
        SELECT locale FROM person WHERE id = ${client.personId}::uuid FOR UPDATE`;
      const waiting = await tx.searchAlert.findMany({
        where: {
          personId: client.personId,
          status: 'waiting',
          expiresAt: { gt: new Date(now) },
        },
      });
      const same = waiting.find((a) => keyOf(a.conditions as object) === keyOf(stored));
      const data = { expiresAt: new Date(end), checkedAt: new Date(now), locale: person!.locale };
      if (same) {
        // Asked again, perhaps from another place: the specialists around it.
        await tx.searchAlertOffer.deleteMany({ where: { alertId: same.id } });
        return tx.searchAlert.update({
          where: { id: same.id },
          data: { ...data, offers: { createMany: { data: pairs } } },
        });
      }
      if (waiting.length >= MAX_SEARCH_ALERTS) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'TOO_MANY_ALERTS',
          `At most ${MAX_SEARCH_ALERTS} search alerts at a time`,
        );
      }
      return tx.searchAlert.create({
        data: {
          ...data,
          personId: client.personId,
          conditions: stored,
          date: new Date(`${input.date}T00:00:00Z`),
          createdAt: new Date(now),
          offers: { createMany: { data: pairs } },
        },
      });
    });
    return (await this.responses([row]))[0]!;
  }

  /** With the names of the specialist and the salon asked for: the app opens the same search. */
  private async responses(rows: SearchAlert[]): Promise<SearchAlertResponse[]> {
    const kept = rows.map((row) => row.conditions as unknown as Kept);
    const ids = kept.flatMap((c) => c.staffId ?? []);
    const slugs = kept.flatMap((c) => c.salon ?? []);
    const [staff, salons] = await Promise.all([
      ids.length
        ? this.prisma.staffMember.findMany({
            where: { id: { in: ids }, active: true },
            select: { id: true, displayName: true },
          })
        : [],
      slugs.length
        ? this.prisma.location.findMany({
            where: { slug: { in: slugs } },
            select: { slug: true, name: true },
          })
        : [],
    ]);
    return rows.map((row, at) => {
      const person = staff.find(({ id }) => id === kept[at]!.staffId);
      return {
        ...toResponse(row),
        specialist: person ? { id: person.id, name: person.displayName } : null,
        salon: salons.find(({ slug }) => slug === kept[at]!.salon) ?? null,
      };
    });
  }

  async cancel(client: ClientAuth, id: string): Promise<void> {
    await this.prisma.searchAlert.updateMany({
      where: { id, personId: client.personId },
      data: { status: 'cancelled' },
    });
  }

  /** One pass: how many clients were told. */
  async sweep(now = Date.now()): Promise<number> {
    const archived = await archiveSearchAlerts(this.prisma, {
      expiredBefore: new Date(now - KEPT_MS),
    });
    if (archived) this.logger.log(`Anonymized ${archived} expired search alerts`);
    // From what changed to the alerts that watch it, not the other way round (N37): a minute
    // brings a few visits, while every alert watches up to a thousand pairs.
    const due = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH waiting AS MATERIALIZED (
        SELECT id, date, checked_at, checked_at - ${MARGIN_MS} * interval '1 millisecond' AS since
        FROM search_alert WHERE status = 'waiting' AND expires_at > ${new Date(now)}
      ), oldest AS MATERIALIZED (SELECT min(since) AS since FROM waiting),
      visits AS MATERIALIZED (
        SELECT staff_id, start_at, updated_at AS at FROM appointment
        WHERE updated_at > (SELECT since FROM oldest)
        UNION ALL
        SELECT staff_id, start_at, hold_expires_at FROM appointment
        WHERE status = 'held' AND hold_expires_at > (SELECT since FROM oldest)
          AND hold_expires_at <= ${new Date(now)}
      ), changed AS (
        SELECT w.id FROM visits v JOIN search_alert_offer o ON o.staff_id = v.staff_id
        JOIN waiting w ON w.id = o.alert_id
        WHERE v.at > w.since
          AND v.start_at BETWEEN w.date - interval '2 days' AND w.date + interval '2 days'
        UNION
        SELECT w.id FROM (
          SELECT location_id, max(updated_at) AS at FROM time_block
          WHERE updated_at > (SELECT since FROM oldest) GROUP BY location_id
        ) b JOIN staff_member sm ON sm.location_id = b.location_id
        JOIN search_alert_offer o ON o.staff_id = sm.id JOIN waiting w ON w.id = o.alert_id
        WHERE b.at > w.since
      )
      SELECT w.id::text FROM waiting w LEFT JOIN changed c ON c.id = w.id
      WHERE c.id IS NOT NULL OR w.checked_at <= ${new Date(now - RECHECK_MS)}
      ORDER BY (c.id IS NOT NULL) DESC, w.checked_at, w.id LIMIT ${PER_SWEEP}`;
    let told = 0;
    for (const { id } of due) {
      // One broken alert must not keep the others waiting.
      try {
        if (await this.look(id, now)) told += 1;
      } catch (error) {
        this.logger.error('Search alert failed', safeError(error));
      }
    }
    return told;
  }

  private async look(id: string, now: number): Promise<boolean> {
    const alert = await this.prisma.searchAlert.findUnique({
      where: { id },
      include: { offers: true },
    });
    if (alert?.status !== 'waiting') return false;
    const kept = alert.conditions as unknown as Kept;
    const watched = new Set(alert.offers.map((o) => `${o.staffId} ${o.serviceId}`));
    const staffIds = [...new Set(alert.offers.map((o) => o.staffId))];
    // Everything is asked again: a price, a skill or a language may have changed meanwhile.
    const people = (
      await this.people.candidates({ ...without(kept), staffIds }, 'soonest', {
        limit: MAX_WATCHED,
      })
    ).flatMap((person): Candidate[] => {
      const services = person.services.filter((s) => watched.has(`${person.staffId} ${s.id}`));
      return services.length > 0 ? [{ ...person, services }] : [];
    });
    const [first] = (await this.people.withTimes(people, kept, now)).sort((a, b) =>
      a.times[0]!.start < b.times[0]!.start ? -1 : 1,
    );
    if (!first) {
      await this.prisma.searchAlert.updateMany({
        where: { id, status: 'waiting' },
        data: { checkedAt: new Date(now) },
      });
      return false;
    }
    const payload: SearchAlertNotification = {
      alertId: id,
      staffId: first.staffId,
      serviceId: first.service.id,
      times: first.times.map((t) => t.time),
    };
    return this.prisma.$transaction(async (tx) => {
      // Cancelled meanwhile, or told by another server: nothing to say.
      const { count } = await tx.searchAlert.updateMany({
        where: { id, status: 'waiting' },
        data: { status: 'notified', notifiedAt: new Date(now), checkedAt: new Date(now) },
      });
      if (count === 0) return false;
      await tx.notificationOutbox.create({
        data: {
          type: SEARCH_ALERT,
          payload: payload as unknown as Prisma.InputJsonObject,
          dedupeKey: `${SEARCH_ALERT}:${id}`,
        },
      });
      return true;
    });
  }
}

function toResponse(row: SearchAlert): Omit<SearchAlertResponse, 'specialist' | 'salon'> {
  const c = row.conditions as unknown as Kept;
  return {
    id: row.id,
    q: c.q ?? null,
    specialty: c.specialty ?? null,
    skills: c.skills ?? [],
    language: c.language ?? [],
    date: c.date,
    fromMinute: c.fromMinute ?? null,
    toMinute: c.toMinute ?? null,
    maxPriceGrosze: c.maxPriceGrosze ?? null,
    currency: c.currency ?? null,
    status: row.status === 'notified' ? 'notified' : 'waiting',
    createdAt: row.createdAt.toISOString(),
    notifiedAt: row.notifiedAt?.toISOString() ?? null,
  };
}
