import { locationCountries, locationMarket, registrationCountry } from '../shop/country-settings';
import { menuItem, menuQuery, saveDrinkMenu, type MenuRow } from './location-drinks';
import {
  blockedAt,
  isOverlapViolation,
  lockLocation,
  slotTaken,
} from '../booking/appointment-writer';
import { instantToLocal, zonedToInstant } from '../scheduling/time';
import { wishQuestions } from '../booking/visit-wishes';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { AppException } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import type { MembershipContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { Location, MembershipRole, Organization, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateLocationInput,
  CreateOrganizationInput,
  UpdateLocationInput,
  UpdateOrganizationInput,
} from './organizations.schemas';
import { BOOKING_TERMS_TEMPLATE_PL, PRIVACY_POLICY_TEMPLATE_PL } from './legal-templates';
import { LocationAccessService } from './location-access.service';
import { membershipPermissions } from './permissions';
import { slugify } from './slug';
import type {
  LegalTemplatesResponse,
  LocationResponse,
  OrganizationResponse,
} from './organizations.responses';

export type {
  LegalTemplatesResponse,
  LocationResponse,
  OrganizationResponse,
} from './organizations.responses';

/** Six lowercase letters and digits for a booking link ending (36^6 ≈ 2 billion). */
function randomSuffix(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from({ length: 6 }, () => chars[randomInt(chars.length)]).join('');
}

const slugTaken = (): AppException =>
  new AppException(HttpStatus.CONFLICT, 'SLUG_TAKEN', 'This booking link is already taken');

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002'
  );
}

function assertCoordinatePair(fields: {
  latitude?: number | null;
  longitude?: number | null;
}): void {
  if ((fields.latitude === undefined) !== (fields.longitude === undefined)) {
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      'VALIDATION_ERROR',
      'Latitude and longitude must be provided together',
    );
  }
}

const legalTextsRequired = (): AppException =>
  new AppException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'LEGAL_TEXTS_REQUIRED',
    'Write the booking terms and the privacy policy before switching online booking on',
  );

/**
 * Online booking needs the salon's booking terms and privacy policy: they cannot be missing when
 * booking is being switched on, nor be removed while it is on. Salons that were already taking
 * bookings before the texts existed keep working until they change either of these.
 */
function assertLegalTexts(
  before: Pick<Location, 'onlineBookingEnabled'> | null,
  after: Pick<Location, 'onlineBookingEnabled' | 'bookingTerms' | 'privacyPolicy'>,
  fields: { bookingTerms?: string | null; privacyPolicy?: string | null },
): void {
  if (!after.onlineBookingEnabled || (after.bookingTerms && after.privacyPolicy)) return;
  const switchingOn = !before?.onlineBookingEnabled;
  const removingText = fields.bookingTerms === null || fields.privacyPolicy === null;
  if (switchingOn || removingText) throw legalTextsRequired();
}

/** Placeholders like {KRS} that are still in a text, each once, in order. */
export function placeholdersIn(text: string): string[] {
  return [...new Set([...text.matchAll(/\{([A-Z_]+)\}/g)].map((m) => `{${m[1]}}`))];
}

function fillPlaceholders(text: string, values: Record<string, string | null>): string {
  return text.replace(/\{([A-Z_]+)\}/g, (match, key: string) => values[key] ?? match);
}

function toOrganization(
  org: Organization,
  role: MembershipRole,
  canManageSettings: boolean,
): OrganizationResponse {
  return {
    id: org.id,
    name: org.name,
    nip: canManageSettings ? org.nip : null,
    country: org.country,
    role,
    createdAt: org.createdAt.toISOString(),
  };
}

function toLocation(
  location: Location & { drinkMenu?: MenuRow[] },
  membership: MembershipContext,
): LocationResponse {
  return {
    ...location,
    // Legal drafts can contain company details and are not yet on the booking page.
    ...(!membership.permissions.manageSettings && !location.onlineBookingEnabled
      ? { bookingTerms: null, privacyPolicy: null }
      : {}),
    drinkMenu: location.drinkMenu?.map(menuItem),
    drinks: wishQuestions({ ...location, askDrink: true }).drinks,
    createdAt: location.createdAt.toISOString(),
    updatedAt: location.updatedAt.toISOString(),
  };
}

/** The salon's clock stays the same. Apply the offset for each date, including DST. */
async function keepLocalVisitTimes(
  tx: Prisma.TransactionClient,
  locationId: string,
  from: string,
  to: string,
) {
  const now = new Date();
  const visits = await tx.appointment.findMany({
    where: {
      locationId,
      startAt: { gt: now },
      OR: [{ status: 'confirmed' }, { status: 'held', holdExpiresAt: { gt: now } }],
    },
    select: {
      id: true,
      staffId: true,
      startAt: true,
      endAt: true,
      blockedUntil: true,
      version: true,
      status: true,
    },
    orderBy: { startAt: 'asc' },
  });
  const moves = visits.map((visit) => {
    const { date, minute } = instantToLocal(+visit.startAt, from);
    const start = zonedToInstant(date, minute, to) + (+visit.startAt % 60_000);
    const local = instantToLocal(start, to);
    // A missing wall-clock time or a move into the past cannot preserve the booking.
    if (start <= +now || local.date !== date || local.minute !== minute) throw slotTaken();
    return { visit, delta: start - +visit.startAt };
  });
  // PostgreSQL checks overlap on every row. Free the earliest slots first when
  // moving back, and the latest first when moving forward.
  const earlier = moves.filter((m) => m.delta < 0);
  const later = moves.filter((m) => m.delta > 0).reverse();
  for (const { visit, delta } of [...earlier, ...later]) {
    const times = {
      startAt: new Date(+visit.startAt + delta),
      endAt: new Date(+visit.endAt + delta),
      blockedUntil: new Date(+visit.blockedUntil + delta),
    };
    if (await blockedAt(tx, visit.staffId, times)) throw slotTaken();
    const result = await tx.appointment.updateMany({
      where: { id: visit.id, locationId, version: visit.version, status: visit.status },
      data: { ...times, version: { increment: 1 } },
    });
    if (result.count !== 1) throw slotTaken();
  }
}

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly access: LocationAccessService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  countries() {
    return locationCountries(this.prisma);
  }

  /** The creator becomes the owner. */
  async createOrganization(
    userId: string,
    input: CreateOrganizationInput,
  ): Promise<OrganizationResponse> {
    const organization = await this.prisma.$transaction(async (tx) => {
      const country = await registrationCountry(tx, input.country);
      const org = await tx.organization.create({ data: { ...input, country } });
      await tx.membership.create({
        data: { userId, organizationId: org.id, role: 'owner', status: 'active' },
      });
      await this.audit.record(
        {
          organizationId: org.id,
          actorUserId: userId,
          action: 'organization.created',
          entityType: 'organization',
          entityId: org.id,
        },
        tx,
      );
      return org;
    });
    return toOrganization(organization, 'owner', true);
  }

  async listOrganizations(userId: string): Promise<OrganizationResponse[]> {
    const memberships = await this.prisma.membership.findMany({
      where: { userId, status: 'active' },
      include: { organization: true, staffCategory: { select: { permissions: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map((m) =>
      toOrganization(m.organization, m.role, membershipPermissions(m).manageSettings),
    );
  }

  async getOrganization(membership: MembershipContext): Promise<OrganizationResponse> {
    const org = await this.prisma.organization.findUniqueOrThrow({
      where: { id: membership.organizationId },
    });
    return toOrganization(org, membership.role, membership.permissions.manageSettings);
  }

  async updateOrganization(
    membership: MembershipContext,
    actorUserId: string,
    input: UpdateOrganizationInput,
  ): Promise<OrganizationResponse> {
    const org = await this.prisma.$transaction(async (tx) => {
      if (input.country) await registrationCountry(tx, input.country);
      const updated = await tx.organization.update({
        where: { id: membership.organizationId },
        data: input,
      });
      await this.audit.record(
        {
          organizationId: updated.id,
          actorUserId,
          action: 'organization.updated',
          entityType: 'organization',
          entityId: updated.id,
          metadata: { fields: Object.keys(input) },
        },
        tx,
      );
      return updated;
    });
    return toOrganization(org, membership.role, membership.permissions.manageSettings);
  }

  async createLocation(
    membership: MembershipContext,
    actorUserId: string,
    input: CreateLocationInput,
  ): Promise<LocationResponse> {
    assertCoordinatePair(input);
    const { slug: requestedSlug, ...fields } = input;
    const base = requestedSlug ?? slugify(input.name);
    const candidates = requestedSlug
      ? [requestedSlug]
      : [
          ...Array.from({ length: 20 }, (_, i) => (i === 0 ? base : `${base}-${i + 1}`)),
          // Task 258: a common name ("Barber") taken 20 times still gets a link — a random ending.
          ...Array.from({ length: 5 }, () => `${base}-${randomSuffix()}`),
        ];

    let takenSlugs: Set<string> | undefined;
    for (const slug of candidates) {
      if (takenSlugs?.has(slug)) continue;
      try {
        const location = await this.prisma.$transaction(async (tx) => {
          const market = await locationMarket(tx, fields.country, fields.currency);
          const created = await tx.location.create({
            data: {
              ...fields,
              country: market.country,
              currency: market.currency,
              timezone: fields.timezone ?? market.timezone,
              slug,
              organizationId: membership.organizationId,
            },
          });
          // The unique slug write waits for a concurrent rename to commit. Only then
          // can we see its history entry and roll back a claim on the old link.
          if (await tx.locationSlugHistory.findUnique({ where: { slug } })) throw slugTaken();
          await saveDrinkMenu(tx, created.id, undefined, fields.drinks);
          assertLegalTexts(null, created, fields);
          await this.audit.record(
            {
              organizationId: membership.organizationId,
              actorUserId,
              action: 'location.created',
              entityType: 'location',
              entityId: created.id,
            },
            tx,
          );
          return created;
        });
        return toLocation(location, membership);
      } catch (error) {
        const taken =
          isUniqueViolation(error) ||
          (error instanceof AppException && error.code === 'SLUG_TAKEN');
        if (!taken) throw error;
        // A common name should not cost one failed transaction per existing salon.
        // This only skips known conflicts. Concurrent claims still go through the checks above.
        if (!requestedSlug && !takenSlugs) {
          const query = { where: { slug: { in: candidates } }, select: { slug: true } } as const;
          const [current, history] = await Promise.all([
            this.prisma.location.findMany(query),
            this.prisma.locationSlugHistory.findMany(query),
          ]);
          takenSlugs = new Set([...current, ...history].map((row) => row.slug));
        }
      }
    }
    throw slugTaken();
  }

  /** Owners see every location; managers and staff only the ones they are assigned to. */
  async listLocations(membership: MembershipContext): Promise<LocationResponse[]> {
    const locations = await this.prisma.location.findMany({
      where: {
        organizationId: membership.organizationId,
        ...(membership.role === 'owner' ? {} : { id: { in: membership.locationIds } }),
      },
      orderBy: { createdAt: 'asc' },
    });
    return locations.map((location) => toLocation(location, membership));
  }

  async getLocation(membership: MembershipContext, locationId: string): Promise<LocationResponse> {
    const location = await this.access.readable(membership, locationId);
    const drinkMenu = await this.prisma.locationDrink.findMany({
      where: { locationId },
      ...menuQuery,
    });
    return toLocation({ ...location, drinkMenu }, membership);
  }

  /** Owners, and managers of this location. Rejects stale versions instead of overwriting. */
  async updateLocation(
    membership: MembershipContext,
    actorUserId: string,
    locationId: string,
    input: UpdateLocationInput,
  ): Promise<LocationResponse> {
    await this.access.writable(
      membership,
      locationId,
      input.controlledAccounting === undefined ? 'manageSettings' : undefined,
    );

    const { version, drinkMenu, ...fields } = input;
    assertCoordinatePair(fields);
    try {
      const location = await this.prisma.$transaction(async (tx) => {
        if (fields.timezone !== undefined) await lockLocation(tx, locationId);
        const before = await tx.location.findUnique({
          where: { id: locationId },
          select: {
            timezone: true,
            country: true,
            currency: true,
            onlineBookingEnabled: true,
            slug: true,
            reminderDaysBefore: true,
            reminderHoursBefore: true,
          },
        });
        // Never rewrite a legacy currency when saving unrelated settings. Moving to a
        // different currency requires an explicit matching pair from the owner.
        if (before && (fields.country !== undefined || fields.currency !== undefined)) {
          await locationMarket(
            tx,
            fields.country ?? before.country,
            fields.currency ?? before.currency,
          );
        }
        const result = await tx.location.updateMany({
          where: { id: locationId, organizationId: membership.organizationId, version },
          data: { ...fields, version: { increment: 1 } },
        });
        if (result.count !== 1) {
          throw new AppException(
            HttpStatus.CONFLICT,
            'VERSION_CONFLICT',
            'The location was changed by someone else. Reload and try again',
          );
        }
        // Task 625: the old link stays reserved for this salon; another salon's old link is taken.
        if (before && fields.slug !== undefined && fields.slug !== before.slug) {
          const old = await tx.locationSlugHistory.findUnique({ where: { slug: fields.slug } });
          if (old && old.locationId !== locationId) throw slugTaken();
          if (old) await tx.locationSlugHistory.delete({ where: { slug: fields.slug } });
          await tx.locationSlugHistory.upsert({
            where: { slug: before.slug },
            create: { slug: before.slug, locationId },
            update: {},
          });
        }
        await this.audit.record(
          {
            organizationId: membership.organizationId,
            actorUserId,
            action: 'location.updated',
            entityType: 'location',
            entityId: locationId,
            metadata: { fields: Object.keys(input).filter((key) => key !== 'version') },
          },
          tx,
        );
        await saveDrinkMenu(tx, locationId, drinkMenu, fields.drinks);
        const after = await tx.location.findUniqueOrThrow({
          where: { id: locationId },
          include: { drinkMenu: menuQuery },
        });
        assertLegalTexts(before, after, fields);
        if (before && before.timezone !== after.timezone) {
          await keepLocalVisitTimes(tx, locationId, before.timezone, after.timezone);
        }
        for (const [field, stage] of [
          ['reminderDaysBefore', 'client_reminder_days'],
          ['reminderHoursBefore', 'client_reminder'],
        ] as const) {
          if (before && (before[field] !== after[field] || before.timezone !== after.timezone)) {
            await tx.$executeRaw`UPDATE notification_outbox q SET status = 'skipped'
              FROM appointment a WHERE a.location_id = ${locationId}::uuid AND a.start_at > now()
                AND q.payload->>'appointmentId' = a.id::text AND q.type = ${stage}
                AND q.status = 'pending' AND (q.locked_until IS NULL OR q.locked_until < now())`;
            await tx.$executeRaw`SELECT schedule_visit_reminders(${locationId}::uuid, NULL, ${stage})`;
          }
        }
        return after;
      });
      return toLocation(location, membership);
    } catch (error) {
      if (isOverlapViolation(error)) throw slotTaken();
      if (isUniqueViolation(error)) throw slugTaken();
      throw error;
    }
  }
  /**
   * The Polish templates of docs/legal with what the platform already knows about the salon
   * filled in. Nothing is saved: the salon reads, completes and saves the texts itself.
   */
  async legalTemplates(
    membership: MembershipContext,
    locationId: string,
  ): Promise<LegalTemplatesResponse> {
    const location = await this.access.writable(membership, locationId, 'manageSettings');
    const org = await this.prisma.organization.findUniqueOrThrow({
      where: { id: membership.organizationId },
    });
    const deadline = location.clientCancelDeadlineMinutes;
    const values: Record<string, string | null> = {
      NAZWA_SALONU: location.name,
      ADRES_SALONU: `${location.addressLine}, ${location.postalCode} ${location.city}`,
      NAZWA_FIRMY: org.name,
      NIP: org.nip,
      TELEFON: location.phone,
      EMAIL: location.email,
      GODZINY_PRZED: deadline > 0 && deadline % 60 === 0 ? String(deadline / 60) : null,
      LINK_POLITYKA: `${this.config.APP_WEB_URL}/pl/b/${location.slug}/privacy`,
    };
    const bookingTerms = fillPlaceholders(BOOKING_TERMS_TEMPLATE_PL, values);
    const privacyPolicy = fillPlaceholders(PRIVACY_POLICY_TEMPLATE_PL, values);
    return {
      bookingTerms,
      privacyPolicy,
      missing: placeholdersIn(`${bookingTerms}\n${privacyPolicy}`),
    };
  }
}
