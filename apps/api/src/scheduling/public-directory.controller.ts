import { Controller, Get, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { languageSchema, specialtySchema } from '../common/enums.schemas';
import { Prisma } from '../generated/prisma/client';
import { photoUrl, salonGallery } from './photos.service';
import { isOpenAt, todayHoursOf } from './today-hours';
import { ApiZodResponse } from '../common/openapi';
import type { AppRequest } from '../common/request-context';
import { RateLimiterService } from '../common/rate-limiter.service';
import { likeText } from '../common/same-text';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { PUBLIC_REVIEW_WHERE } from '../reviews/took-place';
import {
  publicDirectoryQuerySchema,
  publicDirectorySchema,
  type PublicDirectoryQuery,
  type PublicDirectoryResponse,
} from './public-directory.schemas';

/** Languages in the order the catalogue shows them. */
const SPOKEN = languageSchema.options;
/** Kinds of place (task 160), in the order the catalogue shows them. */
const KINDS = specialtySchema.options;

type Language = (typeof SPOKEN)[number];
type Kind = (typeof KINDS)[number];

/**
 * Only salons a client can actually book: online booking on, with a service and a staff member.
 * A language matches when the salon or one of its active staff members speaks it; a kind of
 * place when one of its active staff members does it.
 */
/** Letters with marks the search ignores, and what they become (the same as `plain`). */
const MARKED = 'ąćęłńóśźżçğışöüëé';
const PLAIN = 'acelnoszzcgisouee';

/** Task 180b: lower case without the marks, as the database compares it. */
export function plain(text: string): string {
  return [...text.toLowerCase()]
    .map((ch) => {
      const at = MARKED.indexOf(ch);
      return at >= 0 ? PLAIN[at] : ch;
    })
    .join('');
}

/**
 * Task 624: a specialist a client can book — active and doing at least one active service
 * (as on the salon page and in the free times). A profile without services (e.g. a reception
 * desk) does not make a salon listed, nor add its languages or specialties.
 */
const BOOKABLE_STAFF = {
  active: true,
  services: { some: { service: { active: true } } },
} satisfies Prisma.StaffMemberWhereInput;

function catalogueWhere(
  languages: Language[],
  specialty?: Kind,
  ids?: string[],
  notId?: string,
): Prisma.LocationWhereInput {
  const and: Prisma.LocationWhereInput[] = [
    {
      onlineBookingEnabled: true,
      staffMembers: { some: BOOKABLE_STAFF },
    },
  ];
  // Task 192: several languages - any one of them (OR).
  if (languages.length > 0) {
    and.push({
      OR: [
        { languages: { hasSome: languages } },
        { staffMembers: { some: { ...BOOKABLE_STAFF, languages: { hasSome: languages } } } },
      ],
    });
  }
  if (specialty) {
    and.push({ staffMembers: { some: { ...BOOKABLE_STAFF, specialties: { has: specialty } } } });
  }
  if (ids) and.push({ id: { in: ids } });
  // Task 400: the salon whose neighbours are listed is not one of them.
  if (notId) and.push({ id: { not: notId } });
  return { AND: and };
}

/** Great-circle distance in kilometres, rounded to one decimal (task 180b). */
export function distanceKm(
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(to.latitude - from.latitude);
  const dLon = rad(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(from.latitude)) * Math.cos(rad(to.latitude)) * Math.sin(dLon / 2) ** 2;
  return Math.round(6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

@ApiTags('public')
@Public()
@Controller('public/locations')
export class PublicDirectoryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: RateLimiterService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Salons open for online booking, by city: for the catalogue and its map',
    description:
      'Only public salon data: no organization, staff or contact details. `priceFromGrosze` is the lowest bookable price (task 91).',
  })
  @ApiQuery({
    name: 'language',
    required: false,
    type: String,
    example: 'uk,ru',
    description:
      'Spoken by the salon or by one of its staff members; several codes comma-separated = any of them (task 192). ' +
      `Codes: ${SPOKEN.join(', ')}`,
  })
  @ApiQuery({
    name: 'q',
    required: false,
    type: String,
    example: 'strzyzenie torun',
    description:
      'Task 180b: words in the name, city, street or an online service; Polish letters optional',
  })
  @ApiQuery({
    name: 'specialty',
    required: false,
    enum: KINDS,
    description: 'Kind of place: one of its active staff members does it (task 160)',
  })
  @ApiQuery({
    name: 'near',
    required: false,
    type: String,
    example: '52.2297,21.0122',
    description:
      'Task 180b: latitude,longitude - the nearest salons first, with distanceKm; salons without a place last',
  })
  @ApiQuery({
    name: 'openNow',
    required: false,
    enum: ['true', 'false'],
    description:
      'Task 365: "Otwarte teraz" - only salons open right now by today\'s real hours, in their time zone',
  })
  @ApiQuery({
    name: 'sort',
    required: false,
    enum: ['rating'],
    description:
      'Task 378: "Najlepiej oceniane" - the best average stars first, then more reviews; salons without stars last',
  })
  @ApiQuery({
    name: 'nearSalon',
    required: false,
    type: String,
    example: 'gestalt-warszawa',
    description:
      'Task 400: "Inne salony w pobliżu" - the salons nearest to this salon (slug), without it; nothing when it has no place on the map',
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1, minimum: 1 })
  @ApiQuery({
    name: 'pageSize',
    required: false,
    type: Number,
    example: 12,
    minimum: 1,
    maximum: 50,
  })
  @ApiZodResponse(publicDirectorySchema)
  async list(
    @Req() req: AppRequest,
    @Query(new ZodValidationPipe(publicDirectoryQuerySchema)) query: PublicDirectoryQuery,
  ): Promise<PublicDirectoryResponse> {
    this.limiter.hit(`public:directory:ip:${req.ip}`, 120, 60_000);
    // Task 400: the neighbours of a salon — its place on the map is `near`, and it is left out.
    const from = query.nearSalon
      ? await this.prisma.location.findFirst({
          where: { AND: [catalogueWhere([]), { slug: query.nearSalon.toLowerCase() }] },
          select: { id: true, latitude: true, longitude: true },
        })
      : null;
    const fromPlace =
      from && from.latitude !== null && from.longitude !== null
        ? { latitude: from.latitude, longitude: from.longitude }
        : null;
    if (query.nearSalon && !fromPlace) return this.nothing(query);
    const notId = from?.id;
    const chosen = query.language ?? [];
    const found = query.q ? await this.matching(query.q) : undefined;
    // Task 365: the salons (found by `q`) open right now — for the chip's number and the filter.
    const open = await this.openNow(catalogueWhere([], undefined, found, notId));
    const ids = query.openNow ? open.filter((id) => !found || found.includes(id)) : found;
    const where = catalogueWhere(chosen, query.specialty, ids, notId);
    // Task 180b: "W pobliżu" - the page is cut from all the salons found, nearest first.
    const near = fromPlace ?? query.near;
    // Task 378: "Najlepiej oceniane" - the page is cut from all the salons found, best stars first.
    const pageIds =
      query.sort === 'rating'
        ? await this.bestRatedPage(where, query.page, query.pageSize)
        : near
          ? await this.nearestPage(where, near, query.page, query.pageSize)
          : null;
    const [total, locations, ...rest] = await this.prisma.$transaction([
      this.prisma.location.count({ where }),
      this.prisma.location.findMany({
        where: pageIds ? { id: { in: pageIds } } : where,
        select: {
          id: true,
          slug: true,
          name: true,
          addressLine: true,
          city: true,
          postalCode: true,
          languages: true,
          latitude: true,
          longitude: true,
          currency: true,
          timezone: true,
          photos: {
            where: { ...salonGallery },
            select: { id: true },
            orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
            take: 1,
          },
          staffMembers: {
            where: BOOKABLE_STAFF,
            select: {
              id: true,
              languages: true,
              specialties: true,
              workingHours: { select: { weekday: true, startMinute: true, endMinute: true } },
              services: {
                where: { service: { active: true } },
                select: { priceGrosze: true, service: { select: { priceGrosze: true } } },
              },
            },
          },
          reviewSettings: { select: { enabled: true } },
        },
        orderBy: [{ city: 'asc' }, { name: 'asc' }, { id: 'asc' }],
        ...(pageIds ? {} : { skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      }),
      // Task 160: the numbers on the language and kind-of-place chips.
      ...SPOKEN.map((code) =>
        this.prisma.location.count({ where: catalogueWhere([code], query.specialty, ids, notId) }),
      ),
      ...KINDS.map((kind) =>
        this.prisma.location.count({ where: catalogueWhere(chosen, kind, ids, notId) }),
      ),
      this.prisma.location.count({ where: catalogueWhere(chosen, query.specialty, open, notId) }),
    ]);
    const counts = rest as number[];
    if (pageIds) {
      const order = new Map(pageIds.map((id, index) => [id, index]));
      locations.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    }
    const ratings = await this.ratings(
      locations.filter((salon) => salon.reviewSettings?.enabled).map((salon) => salon.id),
    );
    // Task 363: "Otwarte teraz" on the cards — today's real hours of those who take bookings.
    const today = await todayHoursOf(
      this.prisma,
      locations.map((l) => ({
        id: l.id,
        timezone: l.timezone,
        staff: l.staffMembers.filter((s) => s.services.length > 0),
      })),
    );
    return {
      items: locations.map(
        ({ id, staffMembers, languages, photos, reviewSettings: _r, ...salon }) => {
          const spoken = new Set([...languages, ...staffMembers.flatMap((s) => s.languages)]);
          // Task 91: what a client pays at least - a specialist's own price, else the service's.
          const prices = staffMembers
            .flatMap((s) => s.services.map((x) => x.priceGrosze ?? x.service.priceGrosze))
            .filter((price) => price > 0);
          return {
            ...salon,
            languages: SPOKEN.filter((code) => spoken.has(code)),
            priceFromGrosze: prices.length > 0 ? Math.min(...prices) : null,
            staffSpeaking:
              chosen.length > 0
                ? staffMembers.filter((s) => s.languages.some((code) => chosen.includes(code)))
                    .length
                : null,
            specialties: KINDS.filter((kind) =>
              staffMembers.some((s) => s.specialties.includes(kind)),
            ),
            photoUrl: photos[0] ? photoUrl(photos[0].id) : null,
            distanceKm:
              near && salon.latitude !== null && salon.longitude !== null
                ? distanceKm(near, { latitude: salon.latitude, longitude: salon.longitude })
                : null,
            rating: ratings.get(id)?.average ?? null,
            reviewCount: ratings.get(id)?.count ?? 0,
            todayHours: today.get(id)?.intervals ?? [],
          };
        },
      ),
      languageCounts: Object.fromEntries(SPOKEN.map((code, i) => [code, counts[i] ?? 0])) as Record<
        Language,
        number
      >,
      specialtyCounts: Object.fromEntries(
        KINDS.map((kind, i) => [kind, counts[SPOKEN.length + i] ?? 0]),
      ) as Record<Kind, number>,
      openNowCount: counts[SPOKEN.length + KINDS.length] ?? 0,
      page: query.page,
      pageSize: query.pageSize,
      total,
      pageCount: Math.ceil(total / query.pageSize),
    };
  }

  /** Task 400: an empty page — the salon asked about has no neighbours to show. */
  private nothing(query: PublicDirectoryQuery): PublicDirectoryResponse {
    return {
      items: [],
      languageCounts: Object.fromEntries(SPOKEN.map((code) => [code, 0])) as Record<
        Language,
        number
      >,
      specialtyCounts: Object.fromEntries(KINDS.map((kind) => [kind, 0])) as Record<Kind, number>,
      openNowCount: 0,
      page: query.page,
      pageSize: query.pageSize,
      total: 0,
      pageCount: 0,
    };
  }

  /**
   * Task 180b: salons whose name, city, street or a bookable service has every word of `q`
   * (without letter marks, in any order). Only ids: the other filters are applied as usual.
   */
  private async matching(q: string): Promise<string[]> {
    const words = plain(q)
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 5)
      // LIKE wildcards typed by the client are plain characters.
      .map((word) => `%${likeText(word)}%`);
    if (words.length === 0) return [];
    const text = Prisma.sql`translate(lower(
      l.name || ' ' || l.city || ' ' || l.address_line || ' ' || coalesce((
        SELECT string_agg(s.name, ' ') FROM service s WHERE s.location_id = l.id AND s.active
        AND EXISTS (
          SELECT 1 FROM staff_service ss
          JOIN staff_member sm ON sm.id = ss.staff_id
          WHERE ss.service_id = s.id AND sm.location_id = l.id AND sm.active
        )
      ), '')), ${MARKED}, ${PLAIN})`;
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT l.id::text AS id FROM location l
      WHERE ${Prisma.join(
        words.map((word) => Prisma.sql`${text} LIKE ${word}`),
        ' AND ',
      )}`;
    return rows.map((row) => row.id);
  }

  /**
   * Task 365: the ids of the salons among `where` open right now by today's real hours of those
   * who take online bookings (as on the cards).
   */
  private async openNow(where: Prisma.LocationWhereInput): Promise<string[]> {
    const salons = await this.prisma.location.findMany({
      where,
      select: {
        id: true,
        timezone: true,
        staffMembers: {
          where: BOOKABLE_STAFF,
          select: {
            id: true,
            workingHours: { select: { weekday: true, startMinute: true, endMinute: true } },
          },
        },
      },
    });
    const now = Date.now();
    const today = await todayHoursOf(
      this.prisma,
      salons.map((l) => ({ id: l.id, timezone: l.timezone, staff: l.staffMembers })),
      now,
    );
    return salons.filter((l) => isOpenAt(today.get(l.id), l.timezone, now)).map((l) => l.id);
  }

  /** Task 180b: the ids of one page of the salons found, nearest first; unplaced ones last. */
  private async nearestPage(
    where: Prisma.LocationWhereInput,
    near: { latitude: number; longitude: number },
    page: number,
    pageSize: number,
  ): Promise<string[]> {
    const all = await this.prisma.location.findMany({
      where,
      select: { id: true, latitude: true, longitude: true },
      orderBy: [{ city: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    });
    return all
      .map((salon, index) => ({
        id: salon.id,
        index,
        km:
          salon.latitude !== null && salon.longitude !== null
            ? distanceKm(near, { latitude: salon.latitude, longitude: salon.longitude })
            : Number.POSITIVE_INFINITY,
      }))
      .sort((a, b) => a.km - b.km || a.index - b.index)
      .slice((page - 1) * pageSize, page * pageSize)
      .map((salon) => salon.id);
  }

  /**
   * Task 378: the ids of one page of the salons found, the best stars first (the average as the
   * card shows it, then more reviews); salons without stars after them, in the usual order.
   */
  private async bestRatedPage(
    where: Prisma.LocationWhereInput,
    page: number,
    pageSize: number,
  ): Promise<string[]> {
    const all = await this.prisma.location.findMany({
      where,
      select: { id: true, reviewSettings: { select: { enabled: true } } },
      orderBy: [{ city: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    });
    const ratings = await this.ratings(
      all.filter((salon) => salon.reviewSettings?.enabled).map((salon) => salon.id),
    );
    return all
      .map((salon, index) => ({ id: salon.id, index, stars: ratings.get(salon.id) }))
      .sort(
        (a, b) =>
          (b.stars?.average ?? -1) - (a.stars?.average ?? -1) ||
          (b.stars?.count ?? 0) - (a.stars?.count ?? 0) ||
          a.index - b.index,
      )
      .slice((page - 1) * pageSize, page * pageSize)
      .map((salon) => salon.id);
  }

  /** Task 180b: average stars and number of reviews of the salons that collect them. */
  private async ratings(ids: string[]): Promise<Map<string, { average: number; count: number }>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.visitReview.groupBy({
      by: ['locationId'],
      where: { locationId: { in: ids }, ...PUBLIC_REVIEW_WHERE },
      _count: { _all: true },
      _avg: { rating: true },
    });
    return new Map(
      rows
        .filter((row) => row._avg.rating !== null)
        .map((row) => [
          row.locationId,
          { average: Math.round(row._avg.rating! * 10) / 10, count: row._count._all },
        ]),
    );
  }
}
