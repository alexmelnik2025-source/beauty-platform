import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AppException, forbidden } from '../common/app-exception';
import { responseSchema } from '../common/openapi';
import type { MembershipContext } from '../common/request-context';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { productRateHistory } from '../reports/product-rates';
import { rateHistory } from '../reports/rate-steps';
import type { SalonReport } from '../reports/reports.responses';
import { addDays, localToday, zonedToInstant } from '../scheduling/time';
import { mayViewEarnings } from '../organizations/permissions';
import { MonthlyReports, statementOf } from './monthly';
import { analysisPeriods, cohortStart, RETURN_WINDOWS, returningClients } from './my-analysis';

const grosze = z.number().int();
const earningsSchema = z.strictObject({
  from: z.string().describe('YYYY-MM-DD, in the salon’s time zone'),
  to: z.string().describe('YYYY-MM-DD, inclusive'),
  servicesGrosze: grosze.nullable().describe('null: no commission on services is set'),
  tipsGrosze: grosze.describe('All tips of the visits, cash and already paid out ones included'),
  productsGrosze: grosze.nullable().describe('null: no commission on products'),
  totalGrosze: grosze.describe('The sum of the three'),
});

/** 1 zł … 10 000 000 zł, in hundredths of the salon's currency. */
const goalAmount = z.number().int().min(100).max(1_000_000_000).nullable();
export const monthlyGoalSchema = responseSchema(
  'MonthlyGoal',
  z.strictObject({
    amountGrosze: z.number().int().nullable().describe('null: no goal'),
    version: z.number().int().describe('0 before the first save'),
  }),
);
export type MonthlyGoal = z.infer<typeof monthlyGoalSchema>;
export const setMonthlyGoalSchema = z
  .object({
    amountGrosze: goalAmount.describe('null removes the goal'),
    version: z.number().int().min(0).describe('0 before the first save, then the returned version'),
  })
  .strict();
export type SetMonthlyGoalInput = z.infer<typeof setMonthlyGoalSchema>;

export const myAnalysisSchema = responseSchema(
  'MyAnalysis',
  z.strictObject({
    today: z.string().describe('YYYY-MM-DD, in the salon’s time zone'),
    currency: z.string(),
    staffName: z.string(),
    own: z.boolean().describe('The caller’s own numbers: they may set the goal'),
    goal: monthlyGoalSchema.describe(
      'The goal for a month, the same for every month until changed',
    ),
    current: earningsSchema.describe('This month up to today'),
    previousToDate: earningsSchema.describe(
      'The month before up to the same day (its last day when it is shorter)',
    ),
    previous: earningsSchema.describe('The whole month before'),
    returning: z
      .array(
        z.strictObject({
          months: z.number().int(),
          clients: z.number().int().describe('Clients whose full window has already passed'),
          returned: z.number().int(),
          percent: z.number().int().nullable().describe('null: too few clients to tell'),
        }),
      )
      .describe('Clients who came back to this specialist within 3 and 6 months'),
  }),
);
export type MyAnalysis = z.infer<typeof myAnalysisSchema>;

/**
 * Who may open «Мой анализ» (owner 26.12.2026): off by default, the owner switches it on for each
 * specialist; whoever sees every specialist's numbers needs no switch. The only server gate; the
 * app's menu row follows `businessMenuAccess().analysis`.
 */
export const mayViewAnalysis = (m: MembershipContext) => mayViewEarnings(m.role, m.permissions);

const goalOf = (row: MonthlyGoal | null): MonthlyGoal => ({
  amountGrosze: row?.amountGrosze ?? null,
  version: row?.version ?? 0,
});

/** «Мой анализ»: a specialist's own earnings and how many clients come back to them. */
@Injectable()
export class MyAnalysisService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly monthly: MonthlyReports,
    private readonly access: LocationAccessService,
  ) {}

  async get(
    m: MembershipContext,
    userId: string,
    locationId: string,
    staffId?: string,
    now = Date.now(),
  ): Promise<MyAnalysis> {
    const { timezone, currency } = await this.access.readable(m, locationId);
    if (!mayViewAnalysis(m)) throw forbidden();
    const staff = await this.monthly.staffFor(m, userId, locationId, staffId);

    const today = localToday(now, timezone);
    const periods = analysisPeriods(today);
    const rates = await rateHistory(this.prisma, [staff.id], today);
    const productRate = await productRateHistory(this.prisma, [staff.id], today);
    // The numbers of «Moje rozliczenie», from the same report. Only the tips differ: there they
    // are what the salon still owes, here everything the clients left for the specialist.
    const earned = (report: SalonReport) => {
      const { from, to } = report;
      const month = from.slice(0, 7);
      const row = statementOf(report, month, staff.id, staff.displayName);
      const hasRate = rates(staff.id, month)?.some((step) => step.permille !== null) ?? false;
      const servicesGrosze = hasRate ? row.commissionGrosze : null;
      const productsGrosze = productRate(staff.id, month, staff.productCommissionPermille)
        ? row.productCommissionGrosze
        : null;
      const tipsGrosze = report.tips.staff.find((s) => s.id === staff.id)?.tipsGrosze ?? 0;
      return {
        from,
        to,
        servicesGrosze,
        tipsGrosze,
        productsGrosze,
        totalGrosze: (servicesGrosze ?? 0) + tipsGrosze + (productsGrosze ?? 0),
      };
    };
    const read = async (period: { from: string; to: string }) =>
      earned(await this.monthly.periodReport(m.organizationId, locationId, period));
    // One after another: each is a whole report of the salon.
    const current = await read(periods.current);
    const previous = await read(periods.previous);
    const previousToDate =
      periods.previousToDate.to === periods.previous.to
        ? previous
        : await read(periods.previousToDate);

    const visits = await this.prisma.appointment.findMany({
      where: {
        locationId,
        staffId: staff.id,
        status: 'completed',
        customer: { anonymizedAt: null },
        startAt: {
          gte: new Date(
            zonedToInstant(cohortStart(today, Math.max(...RETURN_WINDOWS)), 0, timezone),
          ),
          lt: new Date(zonedToInstant(addDays(today, 1), 0, timezone)),
        },
      },
      select: { customerId: true, startAt: true },
    });
    const byClients = visits.flatMap(({ customerId, startAt }) =>
      customerId ? [{ customerId, startAt }] : [],
    );
    return {
      today,
      currency,
      staffName: staff.displayName,
      own: staff.userId === userId,
      goal: goalOf(await this.prisma.staffMonthlyGoal.findUnique({ where: { staffId: staff.id } })),
      current,
      previousToDate,
      previous,
      returning: RETURN_WINDOWS.map((months) =>
        returningClients(byClients, today, months, timezone),
      ),
    };
  }

  /** «Цель на месяц»: everyone sets only their own, so there is no staffId. */
  async setGoal(
    m: MembershipContext,
    userId: string,
    locationId: string,
    { version, amountGrosze }: SetMonthlyGoalInput,
  ): Promise<MonthlyGoal> {
    await this.access.readable(m, locationId);
    if (!mayViewAnalysis(m)) throw forbidden();
    const { id: staffId } = await this.monthly.staffFor(m, userId, locationId);
    // A write of its own version only: of two phones saving at once one is told to look again.
    const written = version
      ? await this.prisma.staffMonthlyGoal.updateMany({
          where: { staffId, version },
          data: { amountGrosze, version: { increment: 1 } },
        })
      : await this.prisma.staffMonthlyGoal.createMany({
          data: [{ staffId, amountGrosze }],
          skipDuplicates: true,
        });
    if (written.count !== 1) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'VERSION_CONFLICT',
        'The goal was changed meanwhile. Reload and try again.',
      );
    }
    return { amountGrosze, version: version + 1 };
  }
}
