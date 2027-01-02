import { channelOpen, openSql } from '../common/platform-access';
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
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { PUBLIC_REVIEW_WHERE } from '../reviews/took-place';
import { salonLanguages } from './salon-languages';
import { anySalon, offerWords } from './search-words';
import { anySalonFit, offerMatch } from '../search/offer-match';
import { VocabularyService } from '../search/vocabulary.service';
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

type Staff = { id: string; languages: Language[]; specialties: Kind[] };
type Salon = {
  id: string;
  languages: Language[];
  latitude: number | null;
  longitude: number | null;
  /** Bookable specialists; with words, those the words fit. */
  staff: Staff[];
  /** One of the bookable specialists has chosen a language. */
  speaking: boolean;
  speaks: (staff: Staff, wanted: Language[]) => boolean;
};
/** One specialist found by the words, with the cheapest of their services that fit best. */
type Hit = { staff: string; name: string; price: number; byService: boolean; level: number };
type Found = Map<string, Hit[]>;

/**
 * Task 624: a specialist a client can book — active and doing at least one active service
 * (as on the salon page and in the free times). A profile without services (e.g. a reception
 * desk) does not make a salon listed, nor add its languages or specialties.
 */
const BOOKABLE_STAFF = {
  active: true,
  services: { some: { service: { active: true } } },
} satisfies Prisma.StaffMemberWhereInput;

/** Only salons a client can actually book: online booking on, with a service and a specialist. */
export const CATALOGUE = {
  onlineBookingEnabled: true,
  ...channelOpen('booking'),
  staffMembers: { some: BOOKABLE_STAFF },
} satisfies Prisma.LocationWhereInput;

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

/** Task 180b: the nearest first; salons without a place on the map last, in the usual order. */
function nearest(salons: Salon[], near: { latitude: number; longitude: number }): Salon[] {
  return salons
    .map((salon, index) => ({
      salon,
      index,
      km:
        salon.latitude !== null && salon.longitude !== null
          ? distanceKm(near, { latitude: salon.latitude, longitude: salon.longitude })
          : Number.POSITIVE_INFINITY,
    }))
    .sort((a, b) => a.km - b.km || a.index - b.index)
    .map(({ salon }) => salon);
}

@ApiTags('public')
@Public()
@Controller('public/locations')
export class PublicDirectoryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: RateLimiterService,
    private readonly vocabulary: VocabularyService,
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
          where: { ...CATALOGUE, slug: query.nearSalon.toLowerCase() },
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
    let found = query.q ? await this.matching(query.q) : null;
    let correctedQuery: string | null = null;
    // Owner 02.01.2027: typing mistakes, only when nothing is written as typed.
    if (query.q && found?.size === 0) {
      const fixed = await this.vocabulary.correct(query.q);
      const again = fixed ? await this.matching(fixed) : null;
      if (again?.size) [found, correctedQuery] = [again, fixed];
    }
    const salons = await this.salons(found, notId);
    // Task 365: the salons (found by `q`) open right now — for the chip's number and the filter.
    const open = new Set(
      await this.openNow({
        ...CATALOGUE,
        // Task 400: the salon whose neighbours are listed is not one of them.
        id: { in: found ? salons.map((s) => s.id) : undefined, not: notId },
      }),
    );
    /** Language, kind and words are of ONE specialist (owner 02.01.2027). */
    const fits = (salon: Salon, languages: Language[], specialty?: Kind) =>
      salon.staff.filter(
        (s) =>
          (languages.length === 0 || salon.speaks(s, languages)) &&
          (!specialty || s.specialties.includes(specialty)),
      );
    const listed = salons.filter(
      (salon) =>
        (!query.openNow || open.has(salon.id)) && fits(salon, chosen, query.specialty).length > 0,
    );
    // Task 180b: "W pobliżu" - the page is cut from all the salons found, nearest first.
    const near = fromPlace ?? query.near;
    // Task 378: "Najlepiej oceniane" - the page is cut from all the salons found, best stars first.
    const sorted =
      query.sort === 'rating'
        ? await this.bestRated(listed)
        : near
          ? nearest(listed, near)
          : listed;
    const page = sorted.slice((query.page - 1) * query.pageSize, query.page * query.pageSize);
    const locations = await this.prisma.location.findMany({
      where: { id: { in: page.map((s) => s.id) } },
      select: {
        id: true,
        slug: true,
        name: true,
        addressLine: true,
        city: true,
        postalCode: true,
        state: true,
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
    });
    const order = new Map(page.map((salon, index) => [salon.id, index]));
    locations.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    // Task 160: the numbers on the language and kind-of-place chips.
    const counted = query.openNow ? salons.filter((s) => open.has(s.id)) : salons;
    const languageCounts = Object.fromEntries(SPOKEN.map((code) => [code, 0])) as Record<
      Language,
      number
    >;
    for (const salon of counted) {
      const staff = fits(salon, [], query.specialty);
      if (staff.length === 0) continue;
      const own = salon.speaking ? [] : salon.languages;
      for (const code of salonLanguages(
        own,
        staff.map((s) => s.languages),
      ))
        languageCounts[code]++;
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
          // Task 91: what a client pays at least - a specialist's own price, else the service's.
          const prices = staffMembers
            .flatMap((s) => s.services.map((x) => x.priceGrosze ?? x.service.priceGrosze))
            .filter((price) => price > 0);
          // Owner 02.01.2027: looking for a haircut, the price is of a haircut — also when free.
          const service = this.cheapest(
            found?.get(id),
            new Set(fits(page[order.get(id)!]!, chosen, query.specialty).map((s) => s.id)),
          );
          return {
            ...salon,
            languages: salonLanguages(
              languages,
              staffMembers.map((s) => s.languages),
            ),
            priceFromGrosze: service
              ? service.price || null
              : prices.length > 0
                ? Math.min(...prices)
                : null,
            priceServiceName: service?.name ?? null,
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
      languageCounts,
      specialtyCounts: Object.fromEntries(
        KINDS.map((kind) => [
          kind,
          counted.filter((salon) => fits(salon, chosen, kind).length > 0).length,
        ]),
      ) as Record<Kind, number>,
      openNowCount: salons.filter(
        (salon) => open.has(salon.id) && fits(salon, chosen, query.specialty).length > 0,
      ).length,
      correctedQuery,
      page: query.page,
      pageSize: query.pageSize,
      total: listed.length,
      pageCount: Math.ceil(listed.length / query.pageSize),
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
      correctedQuery: null,
      page: query.page,
      pageSize: query.pageSize,
      total: 0,
      pageCount: 0,
    };
  }

  /**
   * Task 180b: salons where every word of `q` (without letter marks, in any order) fits: their
   * name, city or street, or — owner 02.01.2027 — one and the same specialist: their name, a
   * service they do, their trade or a skill. A word that names a trade in any of our languages
   * ("nail", "ногти") also finds the salons that do it, whatever language they write in.
   */
  private async matching(q: string): Promise<Found> {
    const words = offerWords(q);
    const found: Found = new Map();
    if (words.length === 0) return found;
    const match = offerMatch(words);
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        staff: string;
        name: string;
        price: number;
        byService: boolean;
        level: number;
      }[]
    >`WITH ${match}
      SELECT DISTINCT ON (staff_id) location_id::text AS id, staff_id::text AS staff, name, price,
        by_service AS "byService", level
      FROM hit ORDER BY staff_id, (price = 0), price, name`;
    for (const { id, ...row } of rows) found.set(id, [...(found.get(id) ?? []), row]);
    if (found.size > 0) return found;
    // "Manicure i strzyżenie": nobody does both, but these salons have both.
    const both = await this.prisma.$queryRaw<{ id: string; staff: string[] }[]>`WITH ${match}
      SELECT location_id::text AS id, array_agg(DISTINCT staff_id::text) AS staff
      FROM pair GROUP BY location_id HAVING ${anySalonFit(words)}`;
    for (const { id, staff } of both)
      found.set(
        id,
        staff.map((one) => ({ staff: one, name: '', price: 0, byService: false, level: 0 })),
      );
    if (found.size > 0 || !anySalon(q)) return found;
    // "салон красоты": no salon is called so, and every one of them is meant.
    for (const salon of await this.salons(null))
      found.set(
        salon.id,
        salon.staff.map((s) => ({ staff: s.id, name: '', price: 0, byService: false, level: 0 })),
      );
    return found;
  }

  /** The cheapest of the services looked for that one of these specialists does. */
  private cheapest(hits: Hit[] | undefined, staff: Set<string>): Hit | null {
    const mine = (hits ?? []).filter((h) => h.byService && staff.has(h.staff));
    const best = Math.min(...mine.map((h) => h.level));
    return (
      mine
        .filter((h) => h.level === best)
        .sort((a, b) => +(a.price === 0) - +(b.price === 0) || a.price - b.price)[0] ?? null
    );
  }

  /** The salons of the catalogue (only `found` ones with the specialists found), in its order. */
  private async salons(found: Found | null, notId?: string): Promise<Salon[]> {
    const ids = found ? [...found.keys()] : null;
    if (ids?.length === 0) return [];
    const rows = await this.prisma.$queryRaw<
      (Omit<Salon, 'staff' | 'speaks' | 'speaking'> & { staff: Staff[] })[]
    >`
      SELECT l.id::text AS id, coalesce(l.languages::text[], '{}') AS languages, l.latitude, l.longitude,
        json_agg(json_build_object('id', sm.id, 'languages', coalesce(sm.languages, '{}'),
          'specialties', coalesce(sm.specialties, '{}'))) AS staff
      FROM location l JOIN staff_member sm ON sm.location_id = l.id AND sm.active
      WHERE l.online_booking_enabled AND ${openSql('booking')}
        AND ${ids ? Prisma.sql`l.id = ANY(${ids}::uuid[])` : Prisma.sql`true`}
        AND ${notId ? Prisma.sql`l.id <> ${notId}::uuid` : Prisma.sql`true`}
        AND EXISTS (SELECT 1 FROM staff_service ss JOIN service s ON s.id = ss.service_id
          WHERE ss.staff_id = sm.id AND s.active)
      GROUP BY l.id ORDER BY l.city, l.name, l.id`;
    return rows.map((row) => {
      const speaking = row.staff.some((s) => s.languages.length > 0);
      const hits = found && new Set(found.get(row.id)?.map((h) => h.staff));
      return {
        ...row,
        speaking,
        staff: hits ? row.staff.filter((s) => hits.has(s.id)) : row.staff,
        // The salon's own old list, only while none of its specialists chose a language.
        speaks: (s: Staff, wanted: Language[]) =>
          (speaking ? s.languages : row.languages).some((code) => wanted.includes(code)),
      };
    });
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

  /**
   * Task 378: the salons found, the best stars first (the average as the card shows it, then more
   * reviews); salons without stars after them, in the usual order.
   */
  private async bestRated(salons: Salon[]): Promise<Salon[]> {
    const collecting = await this.prisma.reviewSettings.findMany({
      where: { enabled: true, locationId: { in: salons.map((s) => s.id) } },
      select: { locationId: true },
    });
    const stars = await this.ratings(collecting.map((s) => s.locationId));
    const of = (salon: Salon) => stars.get(salon.id);
    return salons
      .map((salon, index) => ({ salon, index }))
      .sort(
        (a, b) =>
          (of(b.salon)?.average ?? -1) - (of(a.salon)?.average ?? -1) ||
          (of(b.salon)?.count ?? 0) - (of(a.salon)?.count ?? 0) ||
          a.index - b.index,
      )
      .map(({ salon }) => salon);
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
