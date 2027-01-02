import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { forbidden } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import { responseSchema } from '../common/openapi';
import type { MembershipContext } from '../common/request-context';
import type { SalesTaxSetting } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { localToday } from '../scheduling/time';
import { addsSalesTax, percentRate, ratePercent, taxNotInCountry } from './sales-tax';

const percent = z
  .number()
  .min(0)
  .max(20)
  .refine((v) => Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6, 'at most three decimal places');

export const salesTaxSettingsInput = z.strictObject({
  servicePercent: percent.describe('0–20, at most three decimal places; 0 = services not taxed'),
  productPercent: percent.describe('The same for products'),
});
export type SalesTaxSettingsInput = z.infer<typeof salesTaxSettingsInput>;

export const salesTaxSettingsSchema = responseSchema(
  'SalesTaxSettings',
  z.strictObject({
    configured: z.boolean().describe('false until the owner has saved the rates once'),
    servicePercent: z.number().describe('Added on top of services; 0 until set'),
    productPercent: z.number().describe('Added on top of products; 0 until set'),
  }),
);
export type SalesTaxSettingsResponse = z.infer<typeof salesTaxSettingsSchema>;

const view = (row: SalesTaxSetting | null | undefined): SalesTaxSettingsResponse => ({
  configured: !!row,
  servicePercent: ratePercent(row?.serviceRate ?? 0),
  productPercent: ratePercent(row?.productRate ?? 0),
});

/**
 * "Налог с продаж" of a salon in the USA: owners only. A change applies from the salon's local day
 * it is made on, the last one of a day wins; earlier days keep the rates they had.
 */
@Injectable()
export class SalesTaxSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly audit: AuditService,
  ) {}

  private async authorize(m: MembershipContext, locationId: string) {
    const location = await this.access.readable(m, locationId);
    if (m.role !== 'owner') throw forbidden();
    if (!addsSalesTax(location)) throw taxNotInCountry();
  }

  async get(m: MembershipContext, locationId: string): Promise<SalesTaxSettingsResponse> {
    await this.authorize(m, locationId);
    return view(
      await this.prisma.salesTaxSetting.findFirst({
        where: { locationId },
        orderBy: { fromDate: 'desc' },
      }),
    );
  }

  async set(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: SalesTaxSettingsInput,
  ): Promise<SalesTaxSettingsResponse> {
    await this.authorize(m, locationId);
    return this.prisma.$transaction(async (tx) => {
      // One change of a salon at a time; it may have moved to another country meanwhile.
      await tx.$queryRaw`SELECT id FROM location WHERE id = ${locationId}::uuid FOR NO KEY UPDATE`;
      const location = await tx.location.findUniqueOrThrow({ where: { id: locationId } });
      if (!addsSalesTax(location)) throw taxNotInCountry();
      const last = await tx.salesTaxSetting.findFirst({
        where: { locationId },
        orderBy: { fromDate: 'desc' },
      });
      const rates = {
        serviceRate: percentRate(input.servicePercent),
        productRate: percentRate(input.productPercent),
      };
      const fields = [
        ...(rates.serviceRate !== last?.serviceRate ? ['servicePercent'] : []),
        ...(rates.productRate !== last?.productRate ? ['productPercent'] : []),
      ];
      if (last && !fields.length) return view(last);
      const today = localToday(Date.now(), location.timezone);
      // A salon that moved to an earlier time zone may have a row of "tomorrow".
      await tx.salesTaxSetting.deleteMany({
        where: { locationId, fromDate: { gte: new Date(today) } },
      });
      const row = await tx.salesTaxSetting.create({
        data: { locationId, fromDate: new Date(today), ...rates },
      });
      await this.audit.record(
        {
          organizationId: m.organizationId,
          actorUserId: userId,
          action: 'location.sales_tax_set',
          entityType: 'location',
          entityId: locationId,
          metadata: { fields, date: today },
        },
        tx,
      );
      return view(row);
    });
  }
}
