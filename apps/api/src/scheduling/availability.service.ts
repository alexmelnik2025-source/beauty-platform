import { linkedIntervals } from './linked-calendar';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException, notFound } from '../common/app-exception';
import type { MembershipContext } from '../common/request-context';
import type { HappyHour, Location } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import type { AvailabilityResponse } from './public.responses';
import type { AvailabilityQuery } from './scheduling.schemas';
import {
  BUSY_STATUSES,
  mergeSlots,
  type InstantRange,
  type LocalInterval,
  type Slot,
  type StaffSchedule,
} from './slots';
import { happyHourPercent } from './happy-hours';
import {
  addDays,
  instantToLocal,
  isoWeekday,
  localToday,
  parseClock,
  zonedToInstant,
} from './time';

export type { AvailabilityResponse } from './public.responses';

export interface BookingWindow {
  earliestStart: number;
  latestStart: number;
}

export interface ComputeOptions {
  /** Ignore this appointment's own time (used when moving it). */
  excludeAppointmentId?: string;
  /** Time blocks do not count (a visit already under a block changes its length). */
  ignoreBlocks?: boolean;
  /** Step between start times; defaults to the location's slot step. */
  stepMinutes?: number;
  now?: number;
  /** A moved visit keeps its own length (task 70); otherwise each specialist's own duration. */
  durationMinutes?: number;
  /** Task 70: "any of these" specialists (when no single staffId is given). */
  staffIds?: string[];
  /** Task Q7: a client books online — "Last Minute" discounts count (by `now`). */
  online?: boolean;
  /** Internal checks need every specialist, even at the second occurrence of a local time. */
  keepRepeatedTimes?: boolean;
}

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

@Injectable()
export class AvailabilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
  ) {}

  /**
   * For staff booking on behalf of a client: no minimum lead time and no horizon,
   * only "not in the past".
   */
  async forStaff(
    m: MembershipContext,
    locationId: string,
    query: AvailabilityQuery,
    now = Date.now(),
  ): Promise<AvailabilityResponse> {
    const location = await this.access.readable(m, locationId);
    return this.compute(location, query, this.staffWindow(now), { now });
  }

  /** For the public booking page: the location's minimum lead time and booking horizon apply. */
  async forPublic(
    location: Location,
    query: AvailabilityQuery,
    options: ComputeOptions = {},
  ): Promise<AvailabilityResponse> {
    const now = options.now ?? Date.now();
    return this.compute(location, query, this.publicWindow(location, now), {
      ...options,
      online: true,
    });
  }

  /**
   * Task 120: "Wolne dziś" — the active specialists who can still be booked today (salon's time
   * zone, minimum lead time). A specialist counts when the shortest of their services fits.
   *
   * Task 609: the booking page asks this on every visit, so the specialists are grouped by
   * their shortest service (including individual duration and cleanup) and each group is one
   * calculation ("any of these"), all groups at once — instead of one calculation per
   * specialist, one after another.
   */
  async freeToday(
    location: Location,
    now = Date.now(),
  ): Promise<{ date: string; staffIds: string[] }> {
    const date = localToday(now, location.timezone);
    const staff = await this.prisma.staffMember.findMany({
      where: { locationId: location.id, active: true },
      select: {
        id: true,
        services: {
          where: { service: { active: true } },
          select: {
            serviceId: true,
            durationMinutes: true,
            service: { select: { durationMinutes: true, bufferMinutes: true } },
          },
        },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    const byShortestService = new Map<string, string[]>();
    for (const member of staff) {
      const shortest = member.services
        .map((x) => ({
          id: x.serviceId,
          minutes: (x.durationMinutes ?? x.service.durationMinutes) + x.service.bufferMinutes,
        }))
        .sort((a, b) => a.minutes - b.minutes)[0];
      if (!shortest) continue;
      byShortestService.set(shortest.id, [
        ...(byShortestService.get(shortest.id) ?? []),
        member.id,
      ]);
    }
    const results = await Promise.all(
      [...byShortestService.entries()].map(([serviceId, staffIds]) =>
        this.forPublic(
          location,
          { serviceId, staffIds, from: date, to: date },
          { now, keepRepeatedTimes: true },
        ),
      ),
    );
    const free = new Set(results.flatMap((r) => r.slots.flatMap((slot) => slot.staffIds)));
    // The salon's order, as the page lists the specialists.
    return { date, staffIds: staff.map((s) => s.id).filter((id) => free.has(id)) };
  }

  staffWindow(now: number): BookingWindow {
    return { earliestStart: now, latestStart: Number.POSITIVE_INFINITY };
  }

  publicWindow(location: BookingRules, now: number): BookingWindow {
    // With a 30-day horizon the last bookable day is today + 30.
    const horizonEnd = zonedToInstant(
      addDays(localToday(now, location.timezone), location.bookingHorizonDays + 1),
      0,
      location.timezone,
    );
    return { earliestStart: now + location.minLeadMinutes * MINUTE_MS, latestStart: horizonEnd };
  }

  /**
   * Who can take the service at exactly `start` (instant, ms)? Empty if nobody.
   * Uses the same calculation as the slot list, so what is offered is what can be booked.
   */
  async staffFreeAt(
    location: Location,
    serviceId: string,
    staffId: string | undefined,
    start: number,
    window: BookingWindow,
    options: ComputeOptions = {},
  ): Promise<string[]> {
    const date = instantToLocal(start, location.timezone).date;
    const result = await this.compute(
      location,
      {
        serviceId,
        staffId,
        staffIds: staffId ? undefined : options.staffIds,
        from: date,
        to: date,
      },
      window,
      { ...options, keepRepeatedTimes: true },
    );
    return result.slots.find((slot) => Date.parse(slot.start) === start)?.staffIds ?? [];
  }

  /** Each specialist's own minutes of a service, where they differ from the service's. */
  async ownDurations(serviceId: string): Promise<Map<string, number>> {
    const rows = await this.prisma.staffService.findMany({
      where: { serviceId, durationMinutes: { not: null } },
      select: { staffId: true, durationMinutes: true },
    });
    return new Map(rows.map((r) => [r.staffId, r.durationMinutes!]));
  }

  /**
   * How busy each specialist is on a local day: minutes of visits (with cleaning and live holds)
   * divided by the minutes they work that day without days off and blocked time.
   */
  async dayLoad(
    location: BookingRules,
    staffIds: string[],
    date: string,
    excludeAppointmentId?: string,
  ): Promise<Map<string, number>> {
    const calendar = await this.calendar(
      staffIds,
      [location.id],
      date,
      date,
      Date.now(),
      excludeAppointmentId,
    );
    const day = {
      start: zonedToInstant(date, 0, location.timezone),
      end: zonedToInstant(addDays(date, 1), 0, location.timezone),
    };
    return new Map(
      staffIds.map((staffId) => {
        const { weekly, overrides } = scheduleOf(calendar, location.id, staffId);
        const hours = overrides.get(date) ?? weekly.get(isoWeekday(date)) ?? [];
        const work = hours.map((h) => ({
          start: zonedToInstant(date, h.startMinute, location.timezone),
          end: zonedToInstant(date, h.endMinute, location.timezone),
        }));
        const away = [
          ...(calendar.away.get(staffId) ?? []),
          ...(calendar.blocks.get(staffId) ?? []),
          ...(calendar.blocks.get(location.id) ?? []),
        ];
        const visits = calendar.visits.get(staffId) ?? [];
        return [staffId, covered(visits, day) / Math.max(covered(work, day, away), MINUTE_MS)];
      }),
    );
  }

  /**
   * Owner 02.01.2027: free times of many specialists of many salons, for the search. One reading of
   * the calendars for all of them, then the same calculation as for the booking page, so a time
   * found is a time that can be booked. `free` gives one specialist's times for one service.
   */
  async publicCalendar(
    staff: { staffId: string; location: BookingRules }[],
    from: string,
    to: string,
    now: number,
    excludeAppointmentId?: string,
  ): Promise<{ free: (request: FreeRequest) => FreeTime[] }> {
    const calendar = await this.calendar(
      [...new Set(staff.map((s) => s.staffId))],
      [...new Set(staff.map((s) => s.location.id))],
      from,
      to,
      now,
      excludeAppointmentId,
    );
    const schedules = new Map<string, StaffSchedule>();
    const windows = new Map<string, BookingWindow>();
    return {
      free: ({ staffId, location, serviceId, durationMinutes, bufferMinutes, ...days }) => {
        let schedule = schedules.get(staffId);
        if (!schedule) {
          schedule = scheduleOf(calendar, location.id, staffId);
          schedules.set(staffId, schedule);
        }
        let window = windows.get(location.id);
        if (!window) windows.set(location.id, (window = this.publicWindow(location, now)));
        const rules = calendar.rules.get(location.id) ?? [];
        return mergeSlots([schedule], {
          timeZone: location.timezone,
          from: days.from < from ? from : days.from,
          to: days.to > to ? to : days.to,
          durationMinutes,
          bufferMinutes,
          stepMinutes: location.slotStepMinutes,
          ...window,
        }).map(({ start, date, time, staffIds }) => ({
          start,
          date,
          time,
          discountPercent: slotDiscount(rules, serviceId, { start, date, time, staffIds }, now),
        }));
      },
    };
  }

  /** What the free times of these specialists are made of, from one local date to another. */
  private async calendar(
    staffIds: string[],
    locationIds: string[],
    from: string,
    to: string,
    now: number,
    excludeAppointmentId?: string,
  ): Promise<Calendar> {
    // Two days of margin on both sides cover every time zone and visits spanning midnight.
    const rangeStart = Date.parse(`${from}T00:00:00Z`) - 2 * DAY_MS;
    const rangeEnd = Date.parse(`${to}T00:00:00Z`) + 3 * DAY_MS;
    const [weekly, overrides, timeOff, appointments, blocks, rules, linked] = await Promise.all([
      this.prisma.workingHours.findMany({ where: { staffId: { in: staffIds } } }),
      this.prisma.workingHoursOverride.findMany({
        where: {
          staffId: { in: staffIds },
          date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) },
        },
      }),
      this.prisma.timeOff.findMany({
        where: {
          staffId: { in: staffIds },
          startsAt: { lt: new Date(rangeEnd) },
          endsAt: { gt: new Date(rangeStart) },
        },
      }),
      // The rows the no-double-booking constraint protects — confirmed bookings and holds that
      // have not expired yet — plus visits already marked "came": the mark may be set the moment
      // the visit starts, and the chair stays taken until its planned end. An expired hold is
      // free time, even if the cleanup job has not marked it yet.
      this.prisma.appointment.findMany({
        where: {
          staffId: { in: staffIds },
          startAt: { lt: new Date(rangeEnd) },
          blockedUntil: { gt: new Date(rangeStart) },
          OR: [
            { status: { in: BUSY_STATUSES } },
            { status: 'held', holdExpiresAt: { gt: new Date(now) } },
          ],
          ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
        },
        select: { staffId: true, startAt: true, blockedUntil: true },
      }),
      // Time blocks of a staff member or of the whole location (staffId null).
      this.prisma.timeBlock.findMany({
        where: {
          locationId: { in: locationIds },
          deletedAt: null,
          OR: [{ staffId: { in: staffIds } }, { staffId: null }],
          startAt: { lt: new Date(rangeEnd) },
          endAt: { gt: new Date(rangeStart) },
        },
        select: { locationId: true, staffId: true, startAt: true, endAt: true },
      }),
      // The salon's happy hours (task 16): what a visit at each time would get off the price.
      this.prisma.happyHour.findMany({ where: { locationId: { in: locationIds } } }),
      // The same person's time in another branch of the salon.
      linkedIntervals(
        this.prisma,
        staffIds,
        new Date(rangeStart),
        new Date(rangeEnd),
        new Date(now),
      ),
    ]);
    const range = (start: Date, end: Date) => ({ start: start.getTime(), end: end.getTime() });
    return {
      weekly: grouped(weekly, (w) => w.staffId),
      overrides: grouped(overrides, (o) => o.staffId),
      away: grouped(
        [
          ...timeOff.map((t) => ({ of: t.staffId, ...range(t.startsAt, t.endsAt) })),
          ...linked.map((t) => ({ of: t.staffId, ...range(t.start, t.end) })),
        ],
        (b) => b.of,
      ),
      visits: grouped(
        appointments.map((a) => ({ of: a.staffId, ...range(a.startAt, a.blockedUntil) })),
        (b) => b.of,
      ),
      blocks: grouped(
        blocks.map((b) => ({ of: b.staffId ?? b.locationId, ...range(b.startAt, b.endAt) })),
        (b) => b.of,
      ),
      rules: grouped(rules, (r) => r.locationId),
    };
  }

  /** Minutes of the shortest service each specialist takes, their own time and the cleaning. */
  private async shortestVisits(staffIds: string[]): Promise<Map<string, number>> {
    const rows = await this.prisma.staffService.findMany({
      where: { staffId: { in: staffIds }, service: { active: true } },
      select: {
        staffId: true,
        durationMinutes: true,
        service: { select: { durationMinutes: true, bufferMinutes: true } },
      },
    });
    const shortest = new Map<string, number>();
    for (const row of rows) {
      const minutes =
        (row.durationMinutes ?? row.service.durationMinutes) + row.service.bufferMinutes;
      shortest.set(row.staffId, Math.min(shortest.get(row.staffId) ?? minutes, minutes));
    }
    return shortest;
  }

  async compute(
    location: Location,
    query: AvailabilityQuery,
    window: BookingWindow,
    options: ComputeOptions = {},
  ): Promise<AvailabilityResponse> {
    const now = options.now ?? Date.now();
    const service = await this.prisma.service.findFirst({
      where: { id: query.serviceId, locationId: location.id, active: true },
    });
    if (!service) throw notFound('Service');

    const staff = await this.prisma.staffMember.findMany({
      where: {
        locationId: location.id,
        active: true,
        services: { some: { serviceId: service.id } },
        ...(query.staffId
          ? { id: query.staffId }
          : query.staffIds
            ? { id: { in: query.staffIds } }
            : {}),
      },
      select: {
        id: true,
        calendarPersonId: true,
        services: {
          where: { serviceId: service.id },
          select: { durationMinutes: true },
        },
      },
      // The salon's order (task 13): it decides who comes first in a slot's `staffIds` and who
      // "any staff member" falls to when several are equally busy (task 602).
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    if (query.staffId && staff.length === 0) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'STAFF_SERVICE_MISMATCH',
        'This staff member does not offer this service',
      );
    }
    const staffIds = staff.map((s) => s.id);
    const calendar = await this.calendar(
      staffIds,
      [location.id],
      query.from,
      query.to,
      now,
      options.excludeAppointmentId,
    );
    const rules = calendar.rules.get(location.id) ?? [];
    const schedules = staffIds.map((staffId) =>
      scheduleOf(calendar, location.id, staffId, options.ignoreBlocks),
    );

    // Task 70: a specialist may take longer or shorter than the service says — free times are
    // counted per duration and merged by start time.
    const durationOf = new Map(
      staff.map((s) => [
        s.id,
        options.durationMinutes ?? s.services[0]?.durationMinutes ?? service.durationMinutes,
      ]),
    );
    const byDuration = new Map<number, StaffSchedule[]>();
    for (const schedule of schedules) {
      const minutes = durationOf.get(schedule.staffId) ?? service.durationMinutes;
      byDuration.set(minutes, [...(byDuration.get(minutes) ?? []), schedule]);
    }
    const shortest = location.handyTimesFirst ? await this.shortestVisits(staffIds) : undefined;
    const slots = mergeByStart(
      [...byDuration.entries()].map(([durationMinutes, group]) =>
        mergeSlots(
          group,
          {
            timeZone: location.timezone,
            from: query.from,
            to: query.to,
            durationMinutes,
            bufferMinutes: service.bufferMinutes,
            stepMinutes: options.stepMinutes ?? location.slotStepMinutes,
            ...window,
          },
          shortest,
        ),
      ),
      staffIds,
    );

    // Different specialists can be free in different occurrences of the autumn hour.
    // Keep the first available instant per label, never combine staff across instants.
    const labels = new Set<string>();
    const visible = options.keepRepeatedTimes
      ? slots
      : slots.filter((slot) => {
          const label = slot.date + 'T' + slot.time;
          if (labels.has(label)) return false;
          labels.add(label);
          return true;
        });
    return {
      timezone: location.timezone,
      serviceId: service.id,
      durationMinutes:
        (query.staffId ? durationOf.get(query.staffId) : undefined) ?? service.durationMinutes,
      slots: visible.map((slot) => ({
        ...slot,
        discountPercent: slotDiscount(rules, service.id, slot, options.online ? now : undefined),
      })),
    };
  }
}

/** A salon's settings that decide which times a client can book. */
export type BookingRules = Pick<
  Location,
  'id' | 'timezone' | 'slotStepMinutes' | 'minLeadMinutes' | 'bookingHorizonDays'
>;

export interface FreeRequest {
  staffId: string;
  location: BookingRules;
  serviceId: string;
  /** This specialist's own duration. */
  durationMinutes: number;
  bufferMinutes: number;
  /** Salon's local dates, inside those the calendar was read for. */
  from: string;
  to: string;
}
export type FreeTime = Pick<Slot, 'start' | 'date' | 'time'> & { discountPercent: number | null };

interface Calendar {
  weekly: Map<string, (LocalInterval & { weekday: number })[]>;
  overrides: Map<string, (LocalInterval & { date: Date })[]>;
  /** Days off by specialist. */
  away: Map<string, InstantRange[]>;
  /** Visits with cleaning and live holds by specialist. */
  visits: Map<string, InstantRange[]>;
  /** Time blocks by specialist, and the whole salon's by location. */
  blocks: Map<string, InstantRange[]>;
  rules: Map<string, HappyHour[]>;
}

function grouped<T, K>(rows: T[], key: (row: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

/** Milliseconds of `day` inside any of `ranges` and outside all of `without`; overlaps count once. */
function covered(ranges: InstantRange[], day: InstantRange, without: InstantRange[] = []): number {
  const edges = [day, ...ranges, ...without]
    .flatMap((r) => [r.start, r.end])
    .filter((t) => t >= day.start && t <= day.end)
    .sort((a, b) => a - b);
  const inside = (list: InstantRange[], from: number, to: number) =>
    list.some((r) => r.start <= from && r.end >= to);
  let sum = 0;
  for (let i = 1; i < edges.length; i += 1) {
    const [from, to] = [edges[i - 1]!, edges[i]!];
    if (to > from && inside(ranges, from, to) && !inside(without, from, to)) sum += to - from;
  }
  return sum;
}

function scheduleOf(
  calendar: Calendar,
  locationId: string,
  staffId: string,
  ignoreBlocks = false,
): StaffSchedule {
  return {
    staffId,
    weekly: grouped(calendar.weekly.get(staffId) ?? [], (row) => row.weekday),
    overrides: grouped(calendar.overrides.get(staffId) ?? [], (row) =>
      row.date.toISOString().slice(0, 10),
    ),
    busy: [
      ...(calendar.away.get(staffId) ?? []),
      ...(calendar.visits.get(staffId) ?? []),
      ...(ignoreBlocks
        ? []
        : [...(calendar.blocks.get(staffId) ?? []), ...(calendar.blocks.get(locationId) ?? [])]),
    ],
  };
}

/** Free times of several duration groups as one list by start time; staff in the salon's order. */
function mergeByStart(lists: Slot[][], order: string[]): Slot[] {
  if (lists.length === 0) return [];
  if (lists.length === 1) return lists[0]!;
  const rank = new Map(order.map((id, i) => [id, i]));
  const byStart = new Map<string, Slot>();
  for (const slot of lists.flat()) {
    const seen = byStart.get(slot.start);
    byStart.set(
      slot.start,
      seen
        ? {
            ...seen,
            staffIds: [...seen.staffIds, ...slot.staffIds],
            ...(seen.handy ? { handy: slot.handy === true } : {}),
          }
        : { ...slot },
    );
  }
  return [...byStart.values()]
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .map((slot) => ({
      ...slot,
      staffIds: [...slot.staffIds].sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0)),
    }));
}

/**
 * The happy-hour discount shown at a time: the smallest among the staff members free then, so
 * whoever "any staff member" turns out to be, the visit gets at least it. null = none.
 * Task Q7: `bookedOnlineAt` (the public page) lets "Last Minute" rules count.
 */
function slotDiscount(
  rules: Parameters<typeof happyHourPercent>[0],
  serviceId: string,
  slot: { start: string; date: string; time: string; staffIds: string[] },
  bookedOnlineAt?: number,
): number | null {
  if (rules.length === 0 || slot.staffIds.length === 0) return null;
  const weekday = isoWeekday(slot.date);
  const minute = parseClock(slot.time) ?? 0;
  const minutesAhead =
    bookedOnlineAt === undefined
      ? undefined
      : Math.floor((Date.parse(slot.start) - bookedOnlineAt) / MINUTE_MS);
  let least: number | null = null;
  for (const staffId of slot.staffIds) {
    const percent = happyHourPercent(rules, { staffId, serviceId, weekday, minute, minutesAhead });
    if (percent === null) return null;
    least = least === null ? percent : Math.min(least, percent);
  }
  return least;
}
