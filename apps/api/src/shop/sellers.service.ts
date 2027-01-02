import { Injectable } from '@nestjs/common';
import { AppException, notFound } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import type { MembershipContext } from '../common/request-context';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { setMarketVerification } from './seller-verification';
import type {
  CreateSellerInput,
  SellerResponse,
  SellerProfileResponse,
  SubmitProfile,
} from './sellers.schemas';

// The seller confirms the version supplied separately. No document is signed on their behalf.
const agreementVersion = '1';

const select = {
  id: true,
  organizationId: true,
  name: true,
  status: true,
  version: true,
  locations: { select: { locationId: true }, orderBy: { locationId: 'asc' } },
} satisfies Prisma.SellerSelect;

function response({
  locations,
  ...seller
}: Prisma.SellerGetPayload<{ select: typeof select }>): SellerResponse {
  return { ...seller, locationIds: locations.map((link) => link.locationId) };
}

// A shop is a single resource. Non-owners must manage every linked location.
// "every" alone would also match independent shops with no location assignments.
function visibleTo(m: MembershipContext): Prisma.SellerWhereInput {
  return {
    organizationId: m.organizationId,
    ...(m.role === 'owner'
      ? {}
      : {
          locations: { some: {}, every: { locationId: { in: m.locationIds } } },
        }),
  };
}

@Injectable()
export class SellersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(m: MembershipContext): Promise<SellerResponse[]> {
    const rows = await this.prisma.seller.findMany({
      where: visibleTo(m),
      select,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return rows.map(response);
  }

  async get(m: MembershipContext, id: string): Promise<SellerResponse> {
    const row = await this.prisma.seller.findFirst({ where: { ...visibleTo(m), id }, select });
    if (!row) throw notFound('Seller');
    return response(row);
  }

  profile(m: MembershipContext, id: string): Promise<SellerProfileResponse> {
    // Prisma loads the legal details and country grants separately from the seller row.
    return this.prisma.$transaction((tx) => this.readProfile(m, id, tx), {
      isolationLevel: 'RepeatableRead',
    });
  }

  private async readProfile(
    m: MembershipContext,
    id: string,
    db: Prisma.TransactionClient,
  ): Promise<SellerProfileResponse> {
    const row = await db.seller.findFirst({
      where: { ...visibleTo(m), id },
      select: {
        ...select,
        profile: true,
        countries: { select: { countryCode: true }, orderBy: { countryCode: 'asc' } },
      },
    });
    if (!row) throw notFound('Seller');
    const { profile, countries, ...seller } = row;
    let details = null;
    if (profile) {
      const { sellerId: _sellerId, acceptedAt, ...fields } = profile;
      details = { ...fields, acceptedAt: acceptedAt.toISOString() };
    }
    return {
      seller: response(seller),
      profile: details,
      agreementVersion,
      countries: await db.country.findMany({
        select: { iso2: true, name: true },
        orderBy: { iso2: 'asc' },
      }),
      permittedCountries: countries.map((c) => c.countryCode),
    };
  }

  async submitProfile(m: MembershipContext, id: string, actorUserId: string, input: SubmitProfile) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.seller.findFirst({
        where: { ...visibleTo(m), id },
        select: {
          status: true,
          version: true,
          profile: {
            select: {
              legalName: true,
              registrationNumber: true,
              vatId: true,
              registrationCountry: true,
            },
          },
        },
      });
      if (!current) throw notFound('Seller');
      if (current.status === 'blocked')
        throw new AppException(403, 'FORBIDDEN', 'Seller is blocked');
      const {
        version,
        agreementVersion: acceptedVersion,
        acceptAgreement: _accepted,
        ...fields
      } = input;
      if (acceptedVersion !== agreementVersion)
        throw new AppException(409, 'AGREEMENT_CHANGED', 'Reload the seller agreement');
      const countries = await tx.country.findMany({
        where: { iso2: { in: [fields.registrationCountry, fields.returnCountry] } },
        select: { iso2: true },
      });
      const invalid = (['registrationCountry', 'returnCountry'] as const)
        .filter((path) => !countries.some((c) => c.iso2 === fields[path]))
        .map((path) => ({ path, message: 'Unknown country' }));
      if (invalid.length)
        throw new AppException(400, 'VALIDATION_ERROR', 'Unknown country', invalid);
      // Preserve an existing approval only for the same registered business.
      const { profile } = current;
      const status =
        current.status === 'verified' &&
        profile &&
        profile.legalName === fields.legalName &&
        profile.registrationNumber === fields.registrationNumber &&
        profile.vatId === fields.vatId &&
        profile.registrationCountry === fields.registrationCountry
          ? 'verified'
          : 'pending';
      if (current.version !== version)
        throw new AppException(409, 'VERSION_CONFLICT', 'Reload the seller profile');
      if (current.status === 'verified' && status !== 'verified')
        await setMarketVerification(tx, id, false);
      // An edit can only keep the approval or submit for review. Never override a concurrent block.
      const updated = await tx.seller.updateMany({
        where: { ...visibleTo(m), id, version, status: current.status },
        data: { status, version: { increment: 1 } },
      });
      if (!updated.count)
        throw new AppException(409, 'VERSION_CONFLICT', 'Reload the seller profile');
      const acceptedAt = new Date();
      const data = { ...fields, agreementVersion, acceptedBy: actorUserId, acceptedAt };
      await tx.sellerProfile.upsert({
        where: { sellerId: id },
        create: { sellerId: id, ...data },
        update: data,
      });
      await this.audit.record(
        {
          actorUserId,
          organizationId: m.organizationId,
          action: 'seller.profile_submitted',
          entityType: 'seller',
          entityId: id,
          metadata: {
            version: version + 1,
            previousStatus: current.status,
            status,
            agreementVersion,
            acceptedAt: acceptedAt.toISOString(),
          },
        },
        tx,
      );
      return this.readProfile(m, id, tx);
    });
  }

  async createDraft(
    m: MembershipContext,
    actorUserId: string,
    { name, locationIds }: CreateSellerInput,
  ): Promise<SellerResponse> {
    const { organizationId } = m;
    return this.prisma.$transaction(async (tx) => {
      if (locationIds.length) {
        const count = await tx.location.count({
          where: { organizationId, id: { in: locationIds } },
        });
        if (count !== locationIds.length) throw notFound('Location');
      }
      const seller = await tx.seller.create({
        data: {
          organizationId,
          name,
          locations: { create: locationIds.map((locationId) => ({ locationId })) },
        },
        select,
      });
      await this.audit.record(
        {
          actorUserId,
          organizationId,
          action: 'seller.created',
          entityType: 'seller',
          entityId: seller.id,
          metadata: { status: seller.status, version: seller.version },
        },
        tx,
      );
      return response(seller);
    });
  }
}
