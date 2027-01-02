import { channelOpen } from '../common/platform-access';
import { locationWithMenu } from '../organizations/location-drinks';
import { wishQuestions } from '../booking/visit-wishes';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ApiZodBody, ApiZodResponse } from '../common/openapi';
import { Public } from '../auth/decorators';
import { notFound } from '../common/app-exception';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { AppRequest } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { Location } from '../generated/prisma/client';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { effectiveLegalTexts } from '../organizations/legal-texts';
import { PrismaService } from '../prisma/prisma.service';
import { salonLanguages } from './salon-languages';
import { durationRange, priceRange } from './staff-prices';
import { SmsService } from '../sms/sms.service';
import { PUBLIC_PHOTO } from '../invib/visible';
import { AvailabilityService } from './availability.service';
import { workFields, workPhoto } from './profile-photos.schemas';
import { photoUrl, publicGallery } from './photos.service';
import {
  availabilitySchema,
  publicFreeTodaySchema,
  publicLegalTextsSchema,
  publicLocationSchema,
  type AvailabilityResponse,
  type OpeningDay,
  type PublicFreeTodayResponse,
  type PublicLegalTextsResponse,
  type PublicLocationResponse,
} from './public.responses';
import { availabilityQuerySchema, type AvailabilityQuery } from './scheduling.schemas';
import {
  alternativesInputSchema,
  alternativesSchema,
  nearestTimeSchema,
  specialistPageQuerySchema,
  specialistPageSchema,
  type AlternativesInput,
  type AlternativesResponse,
  type NearestTimeResponse,
  type SpecialistPageResponse,
} from './salon-times.schemas';
import { SalonTimesService } from './salon-times.service';
import { formatClock } from './time';
import { todayHoursOf } from './today-hours';
import { voucherOffer } from '../vouchers/voucher-orders.schemas';
import { plusTax } from '../reports/sales-tax';
import { PUBLIC_REVIEW_WHERE } from '../reviews/took-place';

/**
 * Opening hours as the client sees them: for each weekday, the union of the regular weekly
 * hours of the listed staff (overlapping and touching intervals are merged).
 */
export function openingHours(
  rows: { weekday: number; startMinute: number; endMinute: number }[],
): OpeningDay[] {
  return [1, 2, 3, 4, 5, 6, 7].map((weekday) => {
    const day = rows
      .filter((r) => r.weekday === weekday && r.endMinute > r.startMinute)
      .sort((a, b) => a.startMinute - b.startMinute);
    const merged: { start: number; end: number }[] = [];
    for (const r of day) {
      const last = merged.at(-1);
      if (last && r.startMinute <= last.end) {
        last.end = Math.max(last.end, r.endMinute);
      } else {
        merged.push({ start: r.startMinute, end: r.endMinute });
      }
    }
    return {
      weekday,
      intervals: merged.map((i) => ({ start: formatClock(i.start), end: formatClock(i.end) })),
    };
  });
}

/**
 * What the public booking page (/b/<slug>) and the client app see. Only locations
 * with online booking switched on; only active services that someone performs.
 * Internal details (buffers, staff accounts, organization) are never exposed.
 */
@ApiTags('public')
@Public()
@Controller('public/locations/:slug')
export class PublicLocationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly limiter: RateLimiterService,
    private readonly sms: SmsService,
    private readonly times: SalonTimesService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Salon page: address, description, opening hours, services with prices, staff',
  })
  @ApiZodResponse(publicLocationSchema)
  async get(@Req() req: AppRequest, @Param('slug') slug: string): Promise<PublicLocationResponse> {
    this.limiter.hit(`public:ip:${req.ip}`, 300, 60_000);
    const location = await this.findBookable(slug);
    // Task 610: the page's first request — everything that does not depend on the specialists is
    // read at the same time as them, then what depends on them, in two rounds instead of seven.
    const [staff, allCategories, photos, collects, loyalty, vouchers] = await Promise.all([
      this.prisma.staffMember.findMany({
        where: { locationId: location.id, active: true },
        include: {
          services: {
            where: { service: { active: true } },
            select: { serviceId: true, priceGrosze: true, durationMinutes: true },
          },
          portfolio: {
            where: PUBLIC_PHOTO,
            select: workFields,
            orderBy: { createdAt: 'asc' },
          },
          workingHours: { select: { weekday: true, startMinute: true, endMinute: true } },
          photo: { select: { id: true } },
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.serviceCategory.findMany({
        where: { locationId: location.id },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.photo.findMany({
        // Retained works still belong to their author for later removal. A pause is not a departure.
        where: {
          locationId: location.id,
          OR: [
            publicGallery,
            { ...PUBLIC_PHOTO, artist: { locationId: location.id, leftAt: { not: null } } },
          ],
        },
        select: { id: true },
        orderBy: [
          { artistId: { sort: 'asc', nulls: 'first' } },
          { position: 'asc' },
          { createdAt: 'asc' },
          { id: 'asc' },
        ],
      }),
      // Task 384: the stars of each specialist, only while the salon collects reviews (165b).
      this.prisma.reviewSettings.findUnique({
        where: { locationId: location.id },
        select: { enabled: true },
      }),
      // Owner's rule 30.11.2026: the booking page says what the app gives — bonuses only when on.
      this.prisma.loyaltyProgram.findUnique({
        where: { organizationId: location.organizationId },
        select: { enabled: true },
      }),
      this.prisma.giftVoucherSettings.findUnique({ where: { locationId: location.id } }),
    ]);
    const listed = staff.filter((s) => s.services.length > 0);
    const offered = new Set(staff.flatMap((s) => s.services.map((x) => x.serviceId)));
    const [services, todayHoursByLocation, stars] = await Promise.all([
      this.prisma.service.findMany({
        where: { locationId: location.id, active: true, id: { in: [...offered] } },
        include: { image: { select: { id: true } } },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
      todayHoursOf(this.prisma, [{ ...location, staff: listed }]),
      collects?.enabled
        ? this.prisma.visitReview.groupBy({
            by: ['staffId'],
            where: {
              locationId: location.id,
              staffId: { in: listed.map((s) => s.id) },
              ...PUBLIC_REVIEW_WHERE,
            },
            _count: { _all: true },
            _avg: { rating: true },
          })
        : Promise.resolve([]),
    ]);
    const tax = await plusTax(this.prisma, location);
    const todayHours = todayHoursByLocation.get(location.id)!;
    const used = new Set(
      services.map((s) => s.categoryId).filter((id): id is string => id !== null),
    );
    const categories = allCategories.filter((c) => used.has(c.id));
    const starsOf = new Map(stars.map((row) => [row.staffId, row]));
    const basePrice = new Map(services.map((s) => [s.id, s.priceGrosze]));
    const baseDuration = new Map(services.map((s) => [s.id, s.durationMinutes]));
    return {
      slug: location.slug,
      name: location.name,
      addressLine: location.addressLine,
      city: location.city,
      postalCode: location.postalCode,
      state: location.state,
      phone: location.phone,
      timezone: location.timezone,
      currency: location.currency,
      ...(tax.services || tax.products ? { plusTax: tax } : {}),
      defaultLocale: location.defaultLocale,
      bookingHorizonDays: location.bookingHorizonDays,
      languages: salonLanguages(
        location.languages,
        listed.map((s) => s.languages),
      ),
      brandColor: location.brandColor,
      description: location.description,
      voucherOffer: voucherOffer(vouchers, location),
      openingHours: openingHours(listed.flatMap((s) => s.workingHours)),
      todayHours,
      photos: photos.map((p) => ({ id: p.id, url: photoUrl(p.id) })),
      wishQuestions: wishQuestions(location),
      codeChannels: this.sms.available ? ['email', 'sms'] : ['email'],
      loyaltyEnabled: loyalty?.enabled ?? false,
      categories: categories.map((c) => ({ id: c.id, name: c.name })),
      services: services.map((s) => {
        // Tasks 62 and 70: a specialist's own price and duration, else the service's.
        const links = listed.flatMap((m) => m.services.filter((x) => x.serviceId === s.id));
        const range = priceRange(
          s.priceGrosze,
          links.map((x) => x.priceGrosze),
        );
        const minutes = durationRange(
          s.durationMinutes,
          links.map((x) => x.durationMinutes),
        );
        return {
          id: s.id,
          categoryId: s.categoryId,
          name: s.name,
          description: s.description,
          durationMinutes: s.durationMinutes,
          priceGrosze: s.priceGrosze,
          priceFromGrosze: range.fromGrosze,
          priceToGrosze: range.toGrosze,
          durationFromMinutes: minutes.fromMinutes,
          durationToMinutes: minutes.toMinutes,
          photoUrl: s.image ? photoUrl(s.image.id) : null,
          wishPhotos: s.wishPhotos,
        };
      }),
      staff: listed.map((s) => ({
        id: s.id,
        handle: s.handle ?? s.id,
        displayName: s.displayName,
        portfolio: s.portfolio.length ? s.portfolio.map(workPhoto) : undefined,
        bio: s.bio,
        languages: s.languages,
        specialties: s.specialties,
        customSpecialty: s.customSpecialty,
        skills: s.skills,
        serviceIds: s.services.map((x) => x.serviceId).sort(),
        prices: s.services
          .map((x) => ({
            serviceId: x.serviceId,
            priceGrosze: x.priceGrosze ?? basePrice.get(x.serviceId) ?? 0,
            durationMinutes: x.durationMinutes ?? baseDuration.get(x.serviceId) ?? 0,
          }))
          .sort((a, b) => a.serviceId.localeCompare(b.serviceId)),
        photoUrl: s.photo ? photoUrl(s.photo.id) : null,
        rating:
          starsOf.get(s.id)?._avg.rating == null
            ? null
            : Math.round(starsOf.get(s.id)!._avg.rating! * 10) / 10,
        reviewCount: starsOf.get(s.id)?._count._all ?? 0,
      })),
    };
  }

  @Get('legal')
  @ApiOperation({
    summary: 'Booking terms and privacy policy of the salon',
    description: 'Linked from the consent checkbox of the booking form.',
  })
  @ApiZodResponse(publicLegalTextsSchema)
  async legal(
    @Req() req: AppRequest,
    @Param('slug') slug: string,
  ): Promise<PublicLegalTextsResponse> {
    this.limiter.hit(`public:ip:${req.ip}`, 300, 60_000);
    const location = await this.findBookable(slug);
    const org = await this.prisma.organization.findUniqueOrThrow({
      where: { id: location.organizationId },
    });
    const texts = effectiveLegalTexts(org, location, this.config.APP_WEB_URL);
    // A base text also changes with the company's details.
    const base =
      texts.bookingTerms !== location.bookingTerms ||
      texts.privacyPolicy !== location.privacyPolicy;
    const changed = Math.max(+location.updatedAt, base ? +org.updatedAt : 0);
    return {
      name: location.name,
      timezone: location.timezone,
      ...texts,
      updatedAt: new Date(changed).toISOString(),
    };
  }

  @Get('availability')
  @ApiOperation({
    summary: 'Free start times for clients',
    description:
      "The salon's minimum lead time and booking horizon apply. Max 31 days per request.",
  })
  @ApiQuery({ name: 'serviceId', required: true })
  @ApiQuery({ name: 'staffId', required: false, description: 'Omit for "any staff member"' })
  @ApiQuery({
    name: 'staffIds',
    required: false,
    description: 'Task 70: "any of these" specialists, comma-separated (ignored with staffId)',
  })
  @ApiQuery({ name: 'from', required: true, example: '2026-11-02' })
  @ApiQuery({ name: 'to', required: true, example: '2026-11-08' })
  @ApiZodResponse(availabilitySchema)
  async availabilityFor(
    @Req() req: AppRequest,
    @Param('slug') slug: string,
    @Query(new ZodValidationPipe(availabilityQuerySchema)) query: AvailabilityQuery,
  ): Promise<AvailabilityResponse> {
    this.limiter.hit(`public:ip:${req.ip}`, 300, 60_000);
    return this.availability.forPublic(await this.findBookable(slug), query);
  }

  @Get('free-today')
  @ApiOperation({
    summary: '"Wolne dziś": specialists with a free start time left today',
    description:
      "Today in the salon's time zone, with its minimum lead time. A specialist counts when any of their services still fits (task 120).",
  })
  @ApiZodResponse(publicFreeTodaySchema)
  async freeToday(
    @Req() req: AppRequest,
    @Param('slug') slug: string,
  ): Promise<PublicFreeTodayResponse> {
    this.limiter.hit(`public:ip:${req.ip}`, 300, 60_000);
    return this.availability.freeToday(await this.findBookable(slug));
  }

  @Get('nearest-time')
  @ApiOperation({
    summary: 'The nearest free time, for the first screen of the salon',
    description:
      'Asked for apart from the salon page, like free-today, so that the page never waits for it.',
  })
  @ApiZodResponse(nearestTimeSchema)
  async nearestTime(
    @Req() req: AppRequest,
    @Param('slug') slug: string,
  ): Promise<NearestTimeResponse> {
    this.limiter.hit(`public:ip:${req.ip}`, 300, 60_000);
    return this.times.nearest(await this.findBookable(slug));
  }

  @Post('alternatives')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'The chosen time was taken: the nearest times and the same hour with others',
    description:
      'Reads only and changes nothing: the client chooses and holds the new time as usual. ' +
      'Every price and duration is that specialist’s own.',
  })
  @ApiZodBody(alternativesInputSchema)
  @ApiZodResponse(alternativesSchema)
  async alternatives(
    @Req() req: AppRequest,
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(alternativesInputSchema)) body: AlternativesInput,
  ): Promise<AlternativesResponse> {
    this.limiter.hit(`public:alternatives:ip:${req.ip}`, 60, 60_000);
    return this.times.alternatives(await this.findBookable(slug), body);
  }

  @Get('specialists/:handle')
  @ApiOperation({
    summary: 'The page of one specialist of the salon',
    description:
      'By the handle of their link, by one they had before, or by the id (older links and printed ' +
      'QR codes). 404 only for somebody who never was in this salon: who no longer takes bookings ' +
      'gets bookable=false and other specialists, never where they went. ' +
      'Reviews: GET …/reviews?staffId=.',
  })
  @ApiQuery({ name: 'serviceId', required: false, description: 'The service of `times`' })
  @ApiZodResponse(specialistPageSchema)
  async specialist(
    @Req() req: AppRequest,
    @Param('slug') slug: string,
    @Param('handle') handle: string,
    @Query(new ZodValidationPipe(specialistPageQuerySchema)) query: { serviceId?: string },
  ): Promise<SpecialistPageResponse> {
    this.limiter.hit(`public:ip:${req.ip}`, 300, 60_000);
    return this.times.specialist(await this.findBookable(slug), handle, query.serviceId);
  }

  private async findBookable(slug: string): Promise<Location> {
    const location = await this.prisma.location.findUnique({
      where: { slug: slug.toLowerCase(), ...channelOpen('booking') },
      ...locationWithMenu,
    });
    if (!location || !location.onlineBookingEnabled) {
      throw notFound('Salon');
    }
    return location;
  }
}
