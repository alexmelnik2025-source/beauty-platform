import { Injectable } from '@nestjs/common';
import { notFound } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import type { MembershipContext } from '../common/request-context';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateSellerInput, SellerResponse } from './sellers.schemas';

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
