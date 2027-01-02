import { checkRegisterNumber, checkTaxNumber, type NumberProblem } from '../common/company-numbers';
import {
  clientShopOpened,
  locationCountries,
  locationMarket,
  salonState,
  registrationCountry,
} from '../shop/country-settings';
import { menuItem, menuQuery, saveDrinkMenu, type MenuRow } from './location-drinks';
import { wishQuestions } from '../booking/visit-wishes';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { AppException, forbidden } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import type { MembershipContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { Location, MembershipRole, Organization } from '../generated/prisma/client';
import { settlementChange, staffSettles } from '../reports/settlement-mode';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateLocationInput,
  CreateOrganizationInput,
  UpdateLocationInput,
  UpdateOrganizationInput,
} from './organizations.schemas';
import { baseLegalTexts, effectiveLegalTexts } from './legal-texts';
import { startsMarketingRules } from '../booking/marketing-rules';
import { LocationAccessService } from './location-access.service';
import { activeMembership } from './membership-access';
import { membershipPermissions } from './permissions';
import { moveSalon } from './salon-currency';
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
    'Write the booking terms and the privacy policy, or complete the company details',
  );

/**
 * Online booking needs the salon's booking terms and privacy policy: they cannot be missing when
 * booking is being switched on, nor be removed while it is on. An empty text counts as written when
 * the base text is complete (owner 01.01.2027), so a detail the base text needs (the last contact,
 * the country) cannot be taken away either. Salons that were already taking bookings before the
 * texts existed keep working until they change either of these. Both rows come with the texts
 * clients read (withLegalTexts).
 */
function assertLegalTexts(
  before: Pick<Location, 'onlineBookingEnabled' | 'bookingTerms' | 'privacyPolicy'> | null,
  after: Pick<Location, 'onlineBookingEnabled' | 'bookingTerms' | 'privacyPolicy'>,
  fields: { bookingTerms?: string | null; privacyPolicy?: string | null },
): void {
  if (!after.onlineBookingEnabled || (after.bookingTerms && after.privacyPolicy)) return;
  const switchingOn = !before?.onlineBookingEnabled;
  const removingText = fields.bookingTerms === null || fields.privacyPolicy === null;
  const losingText = !!before?.bookingTerms && !!before.privacyPolicy;
  if (switchingOn || removingText || losingText) throw legalTextsRequired();
}

const NUMBER_PROBLEMS: Record<NumberProblem, string> = {
  nip: 'must be 10 digits',
  krs: 'must be 10 digits',
  vat: "must be the VAT number of the company's country: its prefix and 2–12 letters or digits",
  register: 'at most 30 characters',
  ein: 'must be 9 digits',
  ssn: 'must be an EIN, never a Social Security number',
};

/**
 * The numbers sent, as the country writes them. A number saved earlier is not checked again: the
 * country may have changed since, and that must not stop the owner from saving anything else.
 */
function companyNumbers(
  country: string,
  input: { nip?: string; registryNumber?: string },
  saved?: Pick<Organization, 'nip' | 'registryNumber'>,
): { nip?: string | null; registryNumber?: string | null } {
  const numbers: { nip?: string | null; registryNumber?: string | null } = {};
  const problems: { path: string; message: string }[] = [];
  const checks = { nip: checkTaxNumber, registryNumber: checkRegisterNumber };
  for (const path of ['nip', 'registryNumber'] as const) {
    const text = input[path];
    if (text === undefined || (saved && text === saved[path])) continue;
    const checked = checks[path](country, text);
    if ('problem' in checked) {
      problems.push({ path, message: NUMBER_PROBLEMS[checked.problem] });
    } else numbers[path] = checked.value;
  }
  if (problems.length > 0) {
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      'VALIDATION_ERROR',
      'Request validation failed',
      problems,
    );
  }
  return numbers;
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
    address: canManageSettings ? org.address : null,
    registryNumber: canManageSettings ? org.registryNumber : null,
    country: org.country,
    role,
    createdAt: org.createdAt.toISOString(),
  };
}

function toLocation(
  // InVib has settings of its own.
  { invibReview: _, ...location }: Location & { drinkMenu?: MenuRow[] },
  membership: MembershipContext,
  extra: { legalReady?: boolean; clientShop?: boolean },
): LocationResponse {
  return {
    ...location,
    ...extra,
    controlledAccounting: staffSettles(location),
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

function assertMarketingHours(hours: { marketingFromHour?: number; marketingToHour?: number }) {
  if ((hours.marketingFromHour ?? 10) >= (hours.marketingToHour ?? 19))
    throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Invalid hours', [
      { path: 'marketingToHour', message: 'must be later than marketingFromHour' },
    ]);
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
      const org = await tx.organization.create({
        data: { ...input, ...companyNumbers(country, input), country },
      });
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
      where: activeMembership({ userId }),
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
      const where = { id: membership.organizationId };
      const saved = await tx.organization.findUniqueOrThrow({ where });
      const updated = await tx.organization.update({
        where,
        data: { ...input, ...companyNumbers(input.country ?? saved.country, input, saved) },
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
    assertMarketingHours(input);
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
              marketingRules: startsMarketingRules({}, fields),
              country: market.country,
              state: salonState(market.country, fields.state),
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
          assertLegalTexts(null, await this.withLegalTexts(tx, created), fields);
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
        return toLocation(location, membership, await this.single(location));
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
    const countries = [...new Set(locations.map(({ country }) => country))];
    const open = await Promise.all(countries.map((c) => clientShopOpened(this.prisma, c)));
    return locations.map((location) =>
      toLocation(
        location,
        membership,
        open[countries.indexOf(location.country)] ? {} : { clientShop: false },
      ),
    );
  }

  async getLocation(membership: MembershipContext, locationId: string): Promise<LocationResponse> {
    const location = await this.access.readable(membership, locationId);
    const drinkMenu = await this.prisma.locationDrink.findMany({
      where: { locationId },
      ...menuQuery,
    });
    return toLocation({ ...location, drinkMenu }, membership, await this.single(location));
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
      [input.controlledAccounting, input.settlementMode, input.countCash].every(
        (value) => value === undefined,
      )
        ? 'manageSettings'
        : undefined,
    );
    if (input.brandColor !== undefined && membership.role !== 'owner') throw forbidden();

    const { version, drinkMenu, controlledAccounting, settlementMode, countCash, ...fields } =
      input;
    assertCoordinatePair(fields);
    try {
      const location = await this.prisma.$transaction(async (tx) => {
        const before = await tx.location.findUnique({ where: { id: locationId } });
        const readBefore = before && (await this.withLegalTexts(tx, before));
        // Never rewrite a legacy currency when saving unrelated settings. Moving to a
        // different currency requires an explicit matching pair from the owner.
        if (before && (fields.country !== undefined || fields.currency !== undefined)) {
          const to = await locationMarket(
            tx,
            fields.country ?? before.country,
            fields.currency ?? before.currency,
          );
          await moveSalon(tx, before, to);
        }
        if (before && (fields.country !== undefined || fields.state !== undefined))
          fields.state = salonState(
            fields.country ?? before.country,
            fields.state === undefined ? before.state : fields.state,
          );
        if (before) assertMarketingHours({ ...before, ...fields });
        const result = await tx.location.updateMany({
          where: { id: locationId, organizationId: membership.organizationId, version },
          data: {
            ...fields,
            ...(before && startsMarketingRules(before, fields) ? { marketingRules: true } : {}),
            ...(before &&
              settlementChange(before, { controlledAccounting, settlementMode, countCash })),
            version: { increment: 1 },
          },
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
        assertLegalTexts(readBefore, await this.withLegalTexts(tx, after), fields);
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
      return toLocation(location, membership, await this.single(location));
    } catch (error) {
      if (isUniqueViolation(error)) throw slugTaken();
      throw error;
    }
  }
  /**
   * The Polish templates of docs/legal with what the platform already knows about the salon
   * filled in. Nothing is saved: these are the texts clients read while the salon has not written
   * its own; `missing` names the company details still to be given.
   */
  async legalTemplates(
    membership: MembershipContext,
    locationId: string,
  ): Promise<LegalTemplatesResponse> {
    const location = await this.access.writable(membership, locationId, 'manageSettings');
    const org = await this.prisma.organization.findUniqueOrThrow({
      where: { id: membership.organizationId },
    });
    return baseLegalTexts(org, location, this.config.APP_WEB_URL);
  }

  private async withLegalTexts(db: Pick<PrismaService, 'organization'>, location: Location) {
    if (location.bookingTerms && location.privacyPolicy) return location;
    const org = await db.organization.findUniqueOrThrow({
      where: { id: location.organizationId },
    });
    return { ...location, ...effectiveLegalTexts(org, location, this.config.APP_WEB_URL) };
  }

  /** What only the answer about one location tells. */
  private async single(location: Location) {
    const [legalReady, clientShop] = await Promise.all([
      this.legalReady(location),
      clientShopOpened(this.prisma, location.country),
    ]);
    return { legalReady, ...(clientShop ? {} : { clientShop }) };
  }

  /** Are both texts there for clients — the salon's own or the complete base ones? */
  private async legalReady(location: Location): Promise<boolean> {
    const texts = await this.withLegalTexts(this.prisma, location);
    return !!texts.bookingTerms && !!texts.privacyPolicy;
  }
}
