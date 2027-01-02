import { Injectable } from '@nestjs/common';
import { Prisma, type Language, type Skill, type Specialty } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  AvailabilityService,
  type BookingRules,
  type FreeTime,
} from '../scheduling/availability.service';
import { visitPrice } from '../scheduling/happy-hours';
import { offerWords, skillWords } from '../scheduling/search-words';
import { addDays, localToday, parseClock } from '../scheduling/time';
import { offerMatch } from './offer-match';
import type { SORTS } from './offers.schemas';

type Point = { latitude: number; longitude: number };

/** What one specialist with one service must meet; the same for the search and for an alert. */
export interface Conditions {
  q?: string;
  specialty?: Specialty;
  skills?: Skill[];
  language?: Language[];
  date?: string;
  fromMinute?: number;
  toMinute?: number;
  maxPriceGrosze?: number;
  currency?: string;
  staffId?: string;
  salon?: string;
  near?: Point;
  radiusKm?: number;
  bounds?: { south: number; west: number; north: number; east: number };
  /** Further than this from `near`: what a wider radius would bring. */
  beyondKm?: number;
  /** An alert: only these specialists, chosen when it was made. */
  staffIds?: string[];
}

export type Sort = (typeof SORTS)[number];

interface ServiceRow {
  id: string;
  name: string;
  price: number;
  minutes: number;
  buffer: number;
}

/** A specialist who meets everything but the free time, with their services that fit the words. */
export interface Candidate {
  staffId: string;
  location: BookingRules;
  km: number | null;
  byService: boolean;
  byPerson: boolean;
  average: number | null;
  reviews: number;
  /** Best first. */
  services: ServiceRow[];
  /** Everyone found in this salon and in all. */
  inSalon: number;
  total: number;
  /** With at most `perSalon` of each salon. */
  listed: number;
}

export type PricedTime = FreeTime & { priceGrosze: number };
/** One specialist, one service, its free times that meet every condition (the nearest first). */
export interface Person extends Candidate {
  service: ServiceRow;
  times: PricedTime[];
}

/** Services of one specialist whose times are looked at, besides the shortest. */
const MAX_SERVICES = 4;
/** Times on a card. */
const SHOWN = 3;
/** Days looked at together while searching for the nearest time. */
const STEPS = [2, 5, 14];

const KM_IN_DEGREE = 111.195;

/** The client's place, a radius and a part of the map, before anything else is compared. */
export function placeScope({
  near,
  radiusKm,
  beyondKm,
  bounds,
}: Pick<Conditions, 'near' | 'radiusKm' | 'beyondKm' | 'bounds'>): Prisma.Sql[] {
  const and: Prisma.Sql[] = [];
  if (bounds) {
    and.push(Prisma.sql`l.latitude BETWEEN ${bounds.south} AND ${bounds.north}`);
    and.push(
      bounds.west <= bounds.east
        ? Prisma.sql`l.longitude BETWEEN ${bounds.west} AND ${bounds.east}`
        : Prisma.sql`(l.longitude >= ${bounds.west} OR l.longitude <= ${bounds.east})`,
    );
  }
  if (near && radiusKm !== undefined) {
    const up = radiusKm / KM_IN_DEGREE + 0.001;
    and.push(Prisma.sql`l.latitude BETWEEN ${near.latitude - up} AND ${near.latitude + up}`);
    and.push(Prisma.sql`${kmSql(near)} <= ${radiusKm}`);
  }
  if (near && beyondKm !== undefined) and.push(Prisma.sql`${kmSql(near)} > ${beyondKm}`);
  return and;
}

/** As `distanceKm` of the salon cards, before rounding; null without a place on the map. */
function kmSql(near: Point): Prisma.Sql {
  return Prisma.sql`(2 * 6371 * asin(least(1, sqrt(
    power(sin(radians(l.latitude - ${near.latitude}::float8) / 2), 2) +
    cos(radians(${near.latitude}::float8)) * cos(radians(l.latitude)) *
    power(sin(radians(l.longitude - ${near.longitude}::float8) / 2), 2)))))`;
}

export const hasTimeCondition = (c: Conditions): boolean =>
  c.date !== undefined || c.fromMinute !== undefined || c.toMinute !== undefined;

/**
 * Owner 02.01.2027: who meets every condition alone. Cheap conditions first, in one query; the
 * exact free times only for the people asked for, all of them in one reading of the calendars.
 */
@Injectable()
export class PeopleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
  ) {}

  /** Somebody, somewhere is meant by these words, whatever the other conditions. */
  async known(q: string): Promise<boolean> {
    const words = offerWords(q);
    if (words.length === 0) return false;
    const rows = await this.prisma.$queryRaw<unknown[]>`
      WITH ${offerMatch(words)} SELECT 1 FROM hit LIMIT 1`;
    return rows.length > 0;
  }

  /**
   * People who meet every condition but the time, in the order of `sort`. `perSalon` leaves only
   * the first ones of each salon (the counts are still of everyone).
   */
  async candidates(
    c: Conditions,
    sort: Sort,
    page: { limit: number; offset?: number; perSalon?: number; spread?: boolean },
  ): Promise<Candidate[]> {
    const words = c.q ? offerWords(c.q) : skillWords(c.skills ?? []);
    const place = placeScope(c);
    if (c.currency) place.push(Prisma.sql`l.currency = ${c.currency}`);
    if (c.salon) place.push(Prisma.sql`l.slug = ${c.salon.toLowerCase()}`);
    const staff: Prisma.Sql[] = [];
    if (c.staffId) staff.push(Prisma.sql`sm.id = ${c.staffId}::uuid`);
    if (c.staffIds) staff.push(Prisma.sql`sm.id = ANY(${c.staffIds}::uuid[])`);
    if (c.specialty) staff.push(Prisma.sql`${c.specialty} = ANY(sm.specialties::text[])`);
    if (c.skills?.length) staff.push(Prisma.sql`sm.skills::text[] @> ${c.skills}::text[]`);
    if (c.language?.length) staff.push(Prisma.sql`sm.languages::text[] && ${c.language}::text[]`);
    const and = (parts: Prisma.Sql[]) =>
      parts.length ? Prisma.join(parts, ' AND ') : Prisma.sql`true`;
    // A happy hour may bring a dearer service under the limit, at its own hours only.
    const affordable =
      c.maxPriceGrosze === undefined
        ? Prisma.sql`true`
        : Prisma.sql`(hit.price <= ${c.maxPriceGrosze} OR EXISTS (SELECT 1 FROM happy_hour h
            WHERE h.location_id = hit.location_id
            AND hit.price - floor(hit.price::bigint * h.discount_percent / 100.0) <= ${c.maxPriceGrosze}
            AND (coalesce(cardinality(h.staff_ids), 0) = 0 OR hit.staff_id = ANY(h.staff_ids))
            AND (coalesce(cardinality(h.service_ids), 0) = 0 OR hit.service_id = ANY(h.service_ids))))`;
    const km = c.near ? kmSql(c.near) : Prisma.sql`NULL::float8`;
    const stars =
      sort === 'rating'
        ? Prisma.sql`LEFT JOIN LATERAL (
            SELECT round(avg(r.rating), 1)::float8 AS average, count(*)::int AS reviews
            FROM visit_review r JOIN appointment a ON a.id = r.appointment_id
            WHERE r.staff_id = p.staff_id AND NOT r.is_private
              AND a.status IN ('confirmed', 'completed')
              AND EXISTS (SELECT 1 FROM review_settings rs
                WHERE rs.location_id = p.location_id AND rs.enabled)
          ) stars ON true`
        : Prisma.sql`CROSS JOIN (SELECT NULL::float8 AS average, 0 AS reviews) stars`;
    const nearest = Prisma.sql`km NULLS LAST, staff_id`;
    const order = {
      soonest: nearest,
      distance: nearest,
      price: Prisma.sql`price, ${nearest}`,
      rating: Prisma.sql`average DESC NULLS LAST, reviews DESC, ${nearest}`,
    }[sort];
    // With no place to start from, every salon is looked at before the second one of any.
    const first = page.spread ? Prisma.sql`nth, ` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<Candidate[]>`
      WITH ${offerMatch(words, { location: and(place), staff: and(staff) })},
      fit AS MATERIALIZED (SELECT * FROM hit WHERE ${affordable}),
      person AS (
        SELECT p.*, ${km} AS km, stars.average, stars.reviews FROM (
          SELECT staff_id, location_id, min(price) AS price, bool_or(by_service) AS by_service,
            bool_or(by_person) AS by_person FROM fit GROUP BY staff_id, location_id
        ) p JOIN location l ON l.id = p.location_id ${stars}
      ), counted AS (
        SELECT person.*, count(*) OVER ()::int AS total,
          count(*) OVER (PARTITION BY location_id)::int AS in_salon,
          row_number() OVER (PARTITION BY location_id ORDER BY ${order}) AS nth
        FROM person
      ), chosen AS (
        SELECT counted.*, count(*) OVER ()::int AS listed FROM counted WHERE nth <= ${page.perSalon ?? 1_000_000}
        ORDER BY ${first}${order} LIMIT ${page.limit} OFFSET ${page.offset ?? 0}
      )
      SELECT ch.staff_id::text AS "staffId", ch.km, ch.average, ch.reviews,
        ch.by_service AS "byService", ch.by_person AS "byPerson",
        ch.in_salon AS "inSalon", ch.total, ch.listed,
        json_build_object('id', l.id, 'timezone', l.timezone, 'slotStepMinutes', l.slot_step_minutes,
          'minLeadMinutes', l.min_lead_minutes, 'bookingHorizonDays', l.booking_horizon_days) AS location,
        own.services
      FROM chosen ch JOIN location l ON l.id = ch.location_id JOIN (
        SELECT f.staff_id AS of_staff, json_agg(json_build_object('id', f.service_id, 'name', f.name,
            'price', f.price, 'minutes', f.minutes, 'buffer', s.buffer_minutes)
            ORDER BY array_length(regexp_split_to_array(f.name, '[[:space:]]+'), 1) * f.by_service::int,
              f.service_order, f.price, f.service_id) AS services
        FROM fit f JOIN service s ON s.id = f.service_id
        WHERE f.staff_id IN (SELECT staff_id FROM chosen) GROUP BY f.staff_id
      ) own ON own.of_staff = ch.staff_id
      ORDER BY ${first}${order}`;
    return rows;
  }

  /**
   * The nearest free times of each candidate for the best of their services that has any.
   * People without a fitting time are left out, unless neither a day nor hours are asked for.
   * `days`: look at this many days from `date` on and keep every time (to tell what to change).
   */
  async withTimes(
    people: Candidate[],
    c: Conditions,
    now: number,
    options: { everyTime?: boolean; days?: number } = {},
  ): Promise<Person[]> {
    const anyTime = !hasTimeCondition(c);
    type Row = {
      person: Candidate;
      services: ServiceRow[];
      chosen?: ServiceRow;
      times: PricedTime[];
    };
    let open: Row[] = people.map((person) => {
      return { person, services: this.looked(person.services, c.maxPriceGrosze), times: [] };
    });
    const rows = open;
    const enough = options.everyTime ? Number.POSITIVE_INFINITY : SHOWN;
    const fits = (time: PricedTime) => {
      const minute = parseClock(time.time)!;
      return (
        minute >= (c.fromMinute ?? 0) &&
        minute < (c.toMinute ?? 1441) &&
        time.priceGrosze <= (c.maxPriceGrosze ?? Number.POSITIVE_INFINITY)
      );
    };
    let day = 0;
    for (const step of [...STEPS, 400]) {
      if (open.length === 0) break;
      // Each salon counts days by its own clock.
      const daysOf = ({ person: { location } }: Row) => {
        const today = localToday(now, location.timezone);
        if (c.date !== undefined)
          return { from: c.date, to: addDays(c.date, (options.days ?? 1) - 1) };
        const last = addDays(today, location.bookingHorizonDays);
        const to = addDays(today, day + step - 1);
        return { from: addDays(today, day), to: to < last ? to : last };
      };
      const spans = open.map(daysOf);
      const from = spans.reduce((a, b) => (b.from < a ? b.from : a), spans[0]!.from);
      const to = spans.reduce((a, b) => (b.to > a ? b.to : a), spans[0]!.to);
      if (from <= to) {
        const calendar = await this.availability.publicCalendar(
          open.map(({ person }) => ({ staffId: person.staffId, location: person.location })),
          from,
          to,
          now,
        );
        for (const [at, row] of open.entries()) {
          const { staffId, location } = row.person;
          // The best service that has a time; once one has, the others are not looked at.
          for (const service of row.chosen ? [row.chosen] : row.services) {
            const free = calendar.free({
              staffId,
              location,
              serviceId: service.id,
              durationMinutes: service.minutes,
              bufferMinutes: service.buffer,
              ...spans[at]!,
            });
            for (const time of free) {
              if (row.times.length >= enough) break;
              const { priceGrosze } = visitPrice(service.price, time.discountPercent);
              const priced = { ...time, priceGrosze };
              if (fits(priced)) row.times.push(priced);
            }
            if (row.times.length === 0) continue;
            row.chosen = service;
            break;
          }
        }
      }
      if (c.date !== undefined) break;
      day += step;
      open = open.filter(
        (row, at) =>
          row.times.length < enough &&
          spans[at]!.to <
            addDays(
              localToday(now, row.person.location.timezone),
              row.person.location.bookingHorizonDays,
            ),
      );
    }
    return rows.flatMap(({ person, services, chosen, times }) => {
      if (chosen) return [{ ...person, service: chosen, times }];
      // Nobody is hidden for having no free time at all, when no time was asked for.
      const any = services.find((s) => s.price <= (c.maxPriceGrosze ?? s.price));
      return anyTime && any ? [{ ...person, service: any, times: [] }] : [];
    });
  }

  /**
   * The best fitting services and the shortest one: when that has no free time, no longer one has.
   * Services over the price limit (a happy hour may fit them) are looked at too.
   */
  private looked(services: ServiceRow[], max?: number): ServiceRow[] {
    const within = services.filter((s) => max === undefined || s.price <= max);
    const shortest = [...within].sort((a, b) => a.minutes + a.buffer - (b.minutes + b.buffer))[0];
    const over = services.filter((s) => !within.includes(s)).slice(0, MAX_SERVICES);
    return [
      ...new Set([...within.slice(0, MAX_SERVICES), ...(shortest ? [shortest] : []), ...over]),
    ];
  }
}
