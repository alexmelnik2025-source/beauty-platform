import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { notFound } from '../common/app-exception';
import { hashToken } from '../common/crypto';
import { PUBLIC_PHOTO } from '../invib/visible';
import { Prisma, type Location } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { OfferTime } from '../search/offers.schemas';
import { OffersService } from '../search/offers.service';
import { AvailabilityService } from './availability.service';
import { visitPrice } from './happy-hours';
import { photoUrl, publicGallery } from './photos.service';
import { workFields, workPhoto } from './profile-photos.schemas';
import type {
  AlternativesInput,
  AlternativesResponse,
  NearestTimeResponse,
  SpecialistPageResponse,
  SpecialistTimes,
} from './salon-times.schemas';
import { offerOf } from './staff-prices';
import { addDays, instantToLocal, localToday } from './time';

/** What is "booked most": visits from so many days ago on, the coming ones too. */
const POPULAR_DAYS = 90;
/** The calendar is read for the first days alone: mostly they have a time. */
const FIRST_DAYS = 2;
const NEAREST_DAYS = 7;
const PAGE_DAYS = 14;
const SHOWN = 3;
const OTHERS = 10;

/** One specialist with one service they do, at their own price and duration. */
interface Pair {
  staffId: string;
  staffName: string;
  serviceId: string;
  serviceName: string;
  priceGrosze: number;
  durationMinutes: number;
  bufferMinutes: number;
}
type Found = Pair & { times: OfferTime[] };

const pairFields = {
  id: true,
  displayName: true,
  services: {
    where: { service: { active: true } },
    select: { priceGrosze: true, durationMinutes: true, service: true },
  },
} satisfies Prisma.StaffMemberSelect;
type PairRow = Prisma.StaffMemberGetPayload<{ select: typeof pairFields }>;

const salonOrder: Prisma.StaffMemberOrderByWithRelationInput[] = [
  { sortOrder: 'asc' },
  { createdAt: 'asc' },
];

/** As the salon page lists the services. */
function listed<T extends { service: { sortOrder: number; createdAt: Date } }>(services: T[]): T[] {
  return [...services].sort(
    (a, b) =>
      a.service.sortOrder - b.service.sortOrder ||
      a.service.createdAt.getTime() - b.service.createdAt.getTime(),
  );
}

/** The pair with `serviceId`, or with `otherwise: true` the first service of a specialist. */
function pairs(staff: PairRow[], serviceId: string | null, otherwise = false): Pair[] {
  return staff.flatMap((s) => {
    const link =
      s.services.find((x) => x.service.id === serviceId) ??
      (otherwise ? listed(s.services)[0] : undefined);
    if (!link) return [];
    return [
      {
        staffId: s.id,
        staffName: s.displayName,
        serviceId: link.service.id,
        serviceName: link.service.name,
        bufferMinutes: link.service.bufferMinutes,
        ...offerOf(link.service, link),
      },
    ];
  });
}

/**
 * Owner 02.01.2027: free times outside the calendar of the booking page: on the first screen of a
 * salon, on a specialist's page and when a chosen time was lost. The same calculation as for the
 * booking page, with a bounded number of days and readings of the calendars.
 */
@Injectable()
export class SalonTimesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly offers: OffersService,
  ) {}

  async nearest(location: Location, now = Date.now()): Promise<NearestTimeResponse> {
    const today = localToday(now, location.timezone);
    const serviceId = await this.popularService(location.id, now);
    const free = await this.firstTimes(
      location,
      serviceId ? pairs(await this.team(location.id, serviceId), serviceId) : [],
      { from: today, days: NEAREST_DAYS, count: 1, anyone: true },
      now,
    );
    // The first in the salon's order among those free at the same time.
    const [best] = free
      .flatMap((pair) => pair.times.map((time) => ({ pair, time })))
      .sort((a, b) => Date.parse(a.time.start) - Date.parse(b.time.start));
    return {
      today,
      currency: location.currency,
      nearest: best
        ? {
            ...best.time,
            serviceId: best.pair.serviceId,
            serviceName: best.pair.serviceName,
            staffId: best.pair.staffId,
            staffName: best.pair.staffName,
            durationMinutes: best.pair.durationMinutes,
          }
        : null,
    };
  }

  async alternatives(
    location: Location,
    input: AlternativesInput,
    now = Date.now(),
  ): Promise<AlternativesResponse> {
    const { serviceId, staffId, start } = input;
    const service = await this.prisma.service.findFirst({
      where: { id: serviceId, locationId: location.id, active: true },
      select: { id: true },
    });
    if (!service) throw notFound('Service');
    const [team, own] = await Promise.all([
      this.team(location.id, serviceId),
      input.holdToken
        ? this.prisma.appointment.findFirst({
            where: {
              locationId: location.id,
              holdTokenHash: hashToken(input.holdToken),
              status: 'held',
            },
            select: { id: true },
          })
        : null,
    ]);
    const all = pairs(team, serviceId);
    const chosen = staffId ? all.filter((p) => p.staffId === staffId) : all;
    const lost = instantToLocal(start, location.timezone);
    const today = localToday(now, location.timezone);
    const from = lost.date < today ? today : lost.date;
    const at = { excludeAppointmentId: own?.id };
    const thatDay = await this.freeTimes(location, all, from, from, now, at);
    const isLost = (time: OfferTime) => Date.parse(time.start) === start;
    const free = thatDay.flatMap((p) => p.times.filter(isLost).map((t) => ({ ...p, times: [t] })));

    const away = (time: OfferTime) => Math.abs(Date.parse(time.start) - start);
    const nearest = merged(thatDay.filter((p) => chosen.some((c) => c.staffId === p.staffId)))
      .filter((time) => !isLost(time))
      .sort((a, b) => away(a) - away(b))
      .slice(0, SHOWN)
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    if (nearest.length < SHOWN) {
      const later = await this.firstTimes(
        location,
        chosen,
        {
          from: addDays(from, 1),
          days: NEAREST_DAYS,
          count: SHOWN - nearest.length,
          anyone: !staffId,
          ...at,
        },
        now,
      );
      nearest.push(...merged(later).slice(0, SHOWN - nearest.length));
    }
    return {
      today,
      timezone: location.timezone,
      currency: location.currency,
      lost: { start: new Date(start).toISOString(), date: lost.date, time: lost.time },
      stillFree: free.some((p) => chosen.some((c) => c.staffId === p.staffId)),
      nearest,
      sameHour: await this.cards(free.filter((p) => p.staffId !== staffId).slice(0, OTHERS)),
    };
  }

  /** `key`: the handle of the link, one they had before, or the id of older links and QR codes. */
  async specialist(
    location: Location,
    key: string,
    serviceId: string | undefined,
    now = Date.now(),
  ): Promise<SpecialistPageResponse> {
    const handle = key.toLowerCase();
    const [staff, cover] = await Promise.all([
      this.prisma.staffMember.findFirst({
        where: {
          locationId: location.id,
          ...(z.uuid().safeParse(handle).success
            ? { id: handle }
            : { OR: [{ handle }, { oldHandles: { has: handle } }] }),
        },
        select: {
          ...pairFields,
          handle: true,
          active: true,
          bio: true,
          languages: true,
          specialties: true,
          customSpecialty: true,
          skills: true,
          photo: { select: { id: true } },
          portfolio: { where: PUBLIC_PHOTO, select: workFields, orderBy: { createdAt: 'asc' } },
          services: {
            where: { service: { active: true } },
            select: {
              priceGrosze: true,
              durationMinutes: true,
              service: { include: { image: { select: { id: true } } } },
            },
          },
        },
      }),
      this.prisma.photo.findFirst({
        where: { locationId: location.id, ...publicGallery },
        select: { id: true },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    if (!staff) throw notFound('Specialist');
    // As on the salon page: who does nothing there is not listed.
    const bookable = staff.active && staff.services.length > 0;
    const today = localToday(now, location.timezone);
    const days = Math.min(PAGE_DAYS, location.bookingHorizonDays + 1);
    const asked = staff.services.some((x) => x.service.id === serviceId) ? serviceId! : null;
    const page = {
      staffId: staff.id,
      handle: staff.handle ?? staff.id,
      name: staff.displayName,
      bookable,
      today,
      salon: {
        slug: location.slug,
        name: location.name,
        addressLine: location.addressLine,
        city: location.city,
        postalCode: location.postalCode,
        state: location.state,
        phone: location.phone,
        timezone: location.timezone,
        currency: location.currency,
        photoUrl: cover ? photoUrl(cover.id) : null,
      },
      timesCheckedUntil: addDays(today, days - 1),
    };
    if (!bookable) {
      return {
        ...page,
        profile: null,
        timesFor: null,
        times: [],
        others: await this.others(location, staff.id, serviceId, today, now),
      };
    }
    const timesFor = asked ?? (await this.popularService(location.id, now, staff.id));
    const [stars, found] = await Promise.all([
      this.offers.stars([staff.id]),
      this.firstTimes(location, pairs([staff], timesFor), { from: today, days, count: SHOWN }, now),
    ]);
    return {
      ...page,
      profile: {
        photoUrl: staff.photo ? photoUrl(staff.photo.id) : null,
        bio: staff.bio,
        languages: staff.languages,
        specialties: staff.specialties,
        customSpecialty: staff.customSpecialty,
        skills: staff.skills,
        rating: stars.get(staff.id)?.average ?? null,
        reviewCount: stars.get(staff.id)?.count ?? 0,
        works: staff.portfolio.map(workPhoto),
        services: listed(staff.services).map((link) => ({
          id: link.service.id,
          name: link.service.name,
          description: link.service.description,
          photoUrl: link.service.image ? photoUrl(link.service.image.id) : null,
          ...offerOf(link.service, link),
        })),
      },
      timesFor,
      times: found[0]?.times ?? [],
      others: [],
    };
  }

  private async others(
    location: Location,
    leftId: string,
    asked: string | undefined,
    today: string,
    now: number,
  ): Promise<SpecialistTimes[]> {
    const team = await this.prisma.staffMember.findMany({
      where: {
        locationId: location.id,
        active: true,
        id: { not: leftId },
        services: { some: { service: { active: true } } },
      },
      select: pairFields,
      orderBy: salonOrder,
    });
    const offered = team.some((s) => s.services.some((x) => x.service.id === asked));
    const serviceId = offered ? asked! : await this.popularService(location.id, now);
    const people = pairs(team, serviceId, true)
      .sort((a, b) => Number(b.serviceId === serviceId) - Number(a.serviceId === serviceId))
      .slice(0, OTHERS);
    return this.cards(
      await this.firstTimes(
        location,
        people,
        { from: today, days: NEAREST_DAYS, count: SHOWN },
        now,
      ),
    );
  }

  /** Active specialists who do the service, in the salon's order. */
  private team(locationId: string, serviceId: string): Promise<PairRow[]> {
    return this.prisma.staffMember.findMany({
      where: { locationId, active: true, services: { some: { serviceId } } },
      select: {
        ...pairFields,
        services: { ...pairFields.services, where: { serviceId, service: { active: true } } },
      },
      orderBy: salonOrder,
    });
  }

  /** The bookable service with most visits lately (with this specialist), else the first listed. */
  private async popularService(
    locationId: string,
    now: number,
    staffId?: string,
  ): Promise<string | null> {
    const since = new Date(now - POPULAR_DAYS * 86_400_000);
    const visitsOf = staffId ? Prisma.sql`AND a.staff_id = ${staffId}::uuid` : Prisma.empty;
    const doneBy = staffId ? Prisma.sql`AND sm.id = ${staffId}::uuid` : Prisma.empty;
    const [top] = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT s.id::text AS id FROM service s
      LEFT JOIN (
        SELECT a.service_id, count(*) AS visits FROM appointment a
        WHERE a.location_id = ${locationId}::uuid AND a.start_at >= ${since}
          AND a.status IN ('confirmed', 'completed') ${visitsOf}
        GROUP BY a.service_id
      ) v ON v.service_id = s.id
      WHERE s.location_id = ${locationId}::uuid AND s.active AND EXISTS (
        SELECT 1 FROM staff_service ss JOIN staff_member sm ON sm.id = ss.staff_id
        WHERE ss.service_id = s.id AND sm.active ${doneBy})
      ORDER BY coalesce(v.visits, 0) DESC, s.sort_order, s.created_at
      LIMIT 1`;
    return top?.id ?? null;
  }

  /**
   * The first `count` free times of each, from `from` on; people without any are left with none.
   * `anyone`: enough once `count` times are found among all of them.
   */
  private async firstTimes(
    location: Location,
    people: Pair[],
    look: {
      from: string;
      days: number;
      count: number;
      anyone?: boolean;
      excludeAppointmentId?: string;
    },
    now: number,
  ): Promise<Found[]> {
    const found: Found[] = people.map((p) => ({ ...p, times: [] }));
    let open = found;
    for (const [first, last] of [
      [0, Math.min(FIRST_DAYS, look.days) - 1],
      [FIRST_DAYS, look.days - 1],
    ] as const) {
      if (open.length === 0 || first > last) break;
      const more = await this.freeTimes(
        location,
        open,
        addDays(look.from, first),
        addDays(look.from, last),
        now,
        look,
      );
      for (const [i, one] of open.entries())
        one.times.push(...more[i]!.times.slice(0, look.count - one.times.length));
      open = open.filter((one) => one.times.length < look.count);
      if (look.anyone && merged(found).length >= look.count) break;
    }
    return found;
  }

  /** Every free time of each between two local dates, in one reading of the calendars. */
  private async freeTimes(
    location: Location,
    people: Pair[],
    from: string,
    to: string,
    now: number,
    options: { excludeAppointmentId?: string } = {},
  ): Promise<Found[]> {
    if (people.length === 0) return [];
    const calendar = await this.availability.publicCalendar(
      people.map(({ staffId }) => ({ staffId, location })),
      from,
      to,
      now,
      options.excludeAppointmentId,
    );
    return people.map((pair) => ({
      ...pair,
      times: calendar.free({ ...pair, location, from, to }).map((time) => ({
        ...time,
        priceGrosze: visitPrice(pair.priceGrosze, time.discountPercent).priceGrosze,
      })),
    }));
  }

  private async cards(found: Found[]): Promise<SpecialistTimes[]> {
    if (found.length === 0) return [];
    const ids = found.map((p) => p.staffId);
    const [staff, stars] = await Promise.all([
      this.prisma.staffMember.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          handle: true,
          specialties: true,
          customSpecialty: true,
          photo: { select: { id: true } },
        },
      }),
      this.offers.stars(ids),
    ]);
    const of = new Map(staff.map((s) => [s.id, s]));
    return found.map((p) => {
      const one = of.get(p.staffId);
      return {
        staffId: p.staffId,
        handle: one?.handle ?? p.staffId,
        name: p.staffName,
        photoUrl: one?.photo ? photoUrl(one.photo.id) : null,
        specialties: one?.specialties ?? [],
        customSpecialty: one?.customSpecialty ?? null,
        rating: stars.get(p.staffId)?.average ?? null,
        reviewCount: stars.get(p.staffId)?.count ?? 0,
        service: {
          id: p.serviceId,
          name: p.serviceName,
          durationMinutes: p.durationMinutes,
          priceGrosze: p.priceGrosze,
        },
        times: p.times,
      };
    });
  }
}

/** One list by time; who comes first in the salon's order takes a time that several have. */
function merged(found: Found[]) {
  const byStart = new Map<
    string,
    OfferTime & Pick<Pair, 'staffId' | 'staffName' | 'durationMinutes'>
  >();
  for (const { times, staffId, staffName, durationMinutes } of found)
    for (const time of times)
      if (!byStart.has(time.start))
        byStart.set(time.start, { ...time, staffId, staffName, durationMinutes });
  return [...byStart.values()].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}
