import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { forbidden } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import { responseSchema } from '../common/openapi';
import type { MembershipContext } from '../common/request-context';
import type { Location, VatSetting } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { localToday } from '../scheduling/time';
import { permilleToPercent } from './commissions.service';
import { percentSchema } from './reports.schemas';
import { addsSalesTax, taxNotInCountry } from './sales-tax';
import { BEGINNING } from './vat';

const base = z.enum(['gross', 'net']);

export const vatSettingsInput = z
  .strictObject({
    vatPayer: z.boolean(),
    serviceVatPercent: percentSchema.nullish(),
    productVatPercent: percentSchema.nullish(),
    serviceCommissionBase: base.optional(),
    productCommissionBase: base.optional(),
  })
  .superRefine((v, ctx) => {
    for (const field of ['serviceVatPercent', 'productVatPercent'] as const)
      if (v.vatPayer && v[field] == null)
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: 'required when the salon pays VAT',
        });
  });
export type VatSettingsInput = z.infer<typeof vatSettingsInput>;

export const vatSettingsSchema = responseSchema(
  'VatSettings',
  z.strictObject({
    configured: z.boolean().describe('false until the owner has saved the settings once'),
    vatPayer: z.boolean().nullable().describe('null until the owner has answered'),
    serviceVatPercent: z
      .number()
      .nullable()
      .describe('The saved rate, else what to prefill: 8 in Poland, null (empty) elsewhere'),
    productVatPercent: z.number().nullable().describe('The same for products: 23 in Poland'),
    serviceCommissionBase: base.describe(
      "The specialist's percent is counted from the price with VAT (gross) or without (net)",
    ),
    productCommissionBase: base,
    firstDay: z
      .boolean()
      .describe(
        'Nothing saved before today: what is saved now about VAT still applies to all the earlier days too',
      ),
  }),
);
export type VatSettingsResponse = z.infer<typeof vatSettingsSchema>;

const dateOf = (row: VatSetting) => row.fromDate.toISOString().slice(0, 10);

/** The first day has a row from the beginning and one of its own. `rows` go by date. */
const isFirstDay = (rows: VatSetting[], today: string) => !rows[1] || dateOf(rows[1]) >= today;

function view(
  location: Location,
  row: VatSetting | undefined,
  firstDay: boolean,
): VatSettingsResponse {
  const poland = location.country === 'PL';
  return {
    configured: !!row,
    vatPayer: row?.vatPayer ?? null,
    serviceVatPercent: permilleToPercent(row?.serviceVatPermille ?? (poland ? 80 : null)),
    productVatPercent: permilleToPercent(row?.productVatPermille ?? (poland ? 230 : null)),
    serviceCommissionBase: row?.serviceCommissionNet ? 'net' : 'gross',
    productCommissionBase: row?.productCommissionNet ? 'net' : 'gross',
    firstDay,
  };
}

/**
 * "VAT и проценты": owners only. A change applies from the salon's local day it is made on, the
 * last one of a day wins. Only the first day's answer about VAT also covers all the days before
 * it (they had none); a commission base never does, so past pay does not change.
 */
@Injectable()
export class VatSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly audit: AuditService,
  ) {}

  private async location(m: MembershipContext, locationId: string) {
    const location = await this.access.readable(m, locationId);
    if (m.role !== 'owner') throw forbidden();
    return location;
  }

  async get(m: MembershipContext, locationId: string): Promise<VatSettingsResponse> {
    const location = await this.location(m, locationId);
    const rows = await this.prisma.vatSetting.findMany({
      where: { locationId },
      orderBy: { fromDate: 'asc' },
    });
    const today = localToday(Date.now(), location.timezone);
    return view(location, rows.at(-1), isFirstDay(rows, today));
  }

  async set(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: VatSettingsInput,
  ): Promise<VatSettingsResponse> {
    const location = await this.location(m, locationId);
    if (addsSalesTax(location)) throw taxNotInCountry();
    return this.prisma.$transaction(async (tx) => {
      // One change of a salon at a time.
      await tx.$queryRaw`SELECT id FROM location WHERE id = ${locationId}::uuid FOR NO KEY UPDATE`;
      const today = localToday(Date.now(), location.timezone);
      const rows = await tx.vatSetting.findMany({
        where: { locationId },
        orderBy: { fromDate: 'asc' },
      });
      const last = rows.at(-1);
      const permille = (percent: number | null | undefined, before: number | null | undefined) =>
        percent == null ? (before ?? null) : Math.round(percent * 10);
      const net = (value: 'gross' | 'net' | undefined, before: boolean | undefined) =>
        value === undefined ? (before ?? false) : value === 'net';
      const vat = {
        vatPayer: input.vatPayer,
        serviceVatPermille: permille(input.serviceVatPercent, last?.serviceVatPermille),
        productVatPermille: permille(input.productVatPercent, last?.productVatPermille),
      };
      const next = {
        ...vat,
        serviceCommissionNet: net(input.serviceCommissionBase, last?.serviceCommissionNet),
        productCommissionNet: net(input.productCommissionBase, last?.productCommissionNet),
      };
      const fields = (
        [
          ['vatPayer', 'vatPayer'],
          ['serviceVatPermille', 'serviceVatPercent'],
          ['productVatPermille', 'productVatPercent'],
          ['serviceCommissionNet', 'serviceCommissionBase'],
          ['productCommissionNet', 'productCommissionBase'],
        ] as const
      )
        .filter(([key]) => next[key] !== last?.[key])
        .map(([, field]) => field);
      const firstDay = isFirstDay(rows, today);
      if (last && !fields.length) return view(location, last, firstDay);
      await tx.vatSetting.deleteMany({
        where: { locationId, fromDate: { gte: new Date(firstDay ? BEGINNING : today) } },
      });
      if (firstDay)
        await tx.vatSetting.create({ data: { locationId, fromDate: new Date(BEGINNING), ...vat } });
      const row = await tx.vatSetting.create({
        data: { locationId, fromDate: new Date(today), ...next },
      });
      await this.audit.record(
        {
          organizationId: m.organizationId,
          actorUserId: userId,
          action: 'location.vat_set',
          entityType: 'location',
          entityId: locationId,
          metadata: { fields, date: today },
        },
        tx,
      );
      return view(location, row, firstDay);
    });
  }
}
