import { addDays, localToday } from '../scheduling/time';
import { rateHistory, serviceRevenue, saveSteps, needsRateHistory } from './rate-steps';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { AppException, forbidden, notFound } from '../common/app-exception';
import type { MembershipContext } from '../common/request-context';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import type { StaffCommissionsResponse, TeamRatesResponse } from './reports.responses';
import type { RateChange } from './reports.schemas';

/** Tenths of a percent as stored (455) → percent (45.5); null stays null. */
export const permilleToPercent = (permille: number | null): number | null =>
  permille === null ? null : permille / 10;

const stepsSet = () =>
  new AppException(
    HttpStatus.CONFLICT,
    'COMMISSION_STEPS_SET',
    'The specialist has commission steps by monthly revenue; one fixed percent would remove them',
  );

/** Task 373: what the specialist gets of `revenueGrosze`; null when no commission is set. */
export const commissionGrosze = (revenueGrosze: number, permille: number | null): number | null =>
  permille === null ? null : Math.round((revenueGrosze * permille) / 1000);

/**
 * Task 373: "Prowizje" — each specialist's share of what their paid visits brought (price
 * minus discounts; tips are theirs anyway and are not part of it). Only owners and managers
 * of the location see them, and only owners set them: a commission is a team member's pay, so it is not part
 * of the staff list everyone in the salon reads. In the report a specialist with
 * "viewOwnEarnings" sees their own.
 */
@Injectable()
export class CommissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly audit: AuditService,
  ) {}

  async list(m: MembershipContext, locationId: string): Promise<StaffCommissionsResponse> {
    const location = await this.access.writable(m, locationId, 'viewReports');
    return this.view(locationId, location.timezone);
  }

  async rates(
    m: MembershipContext,
    userId: string,
    locationId: string,
  ): Promise<TeamRatesResponse> {
    const location = await this.access.readable(m, locationId);
    if (m.role === 'staff' && !m.permissions.viewOwnEarnings) throw forbidden();
    return this.view(locationId, location.timezone, true, m.role === 'staff' ? userId : undefined);
  }

  async set(
    m: MembershipContext,
    userId: string,
    locationId: string,
    staffId: string,
    input: RateChange,
    withSteps = false,
  ): Promise<TeamRatesResponse> {
    const location = await this.access.readable(m, locationId);
    if (m.role !== 'owner') throw forbidden();
    await this.prisma.$transaction(async (tx) => {
      // Serialize edits for this specialist before replacing the current month's rows.
      const result = await tx.staffMember.updateMany({
        where: { id: staffId, locationId },
        data: {
          updatedAt: new Date(),
          ...(input.productCommissionPercent !== undefined
            ? { productCommissionPermille: Math.round(input.productCommissionPercent * 10) }
            : {}),
        },
      });
      if (result.count !== 1) throw notFound('Staff member');
      const fromMonth = localToday(Date.now(), location.timezone).slice(0, 7);
      const plan = input.ratePlan;
      const fixed =
        input.commissionPercent == null ? null : Math.round(input.commissionPercent * 10);
      let keepsPlan = false;
      if (!withSteps && input.commissionPercent !== undefined) {
        // The fixed-rate route knows only the first step's percent, and its older clients send it
        // back with every save. Only the steps' own route may replace a plan.
        const steps = (await rateHistory(tx, [staffId], fromMonth))(staffId, fromMonth);
        keepsPlan = !!steps && steps.length > 1;
        if (keepsPlan && steps![0]!.permille !== fixed) throw stepsSet();
      }
      if (!keepsPlan && (plan || input.commissionPercent !== undefined)) {
        if (!plan && !(await needsRateHistory(tx, staffId, fromMonth, location.timezone))) {
          await tx.staffMember.update({
            where: { id: staffId },
            data: { commissionPermille: fixed },
          });
        } else {
          await saveSteps(
            tx,
            staffId,
            fromMonth,
            plan
              ? plan.steps.map((step) => ({
                  fromGrosze: step.fromGrosze,
                  permille: Math.round(step.percent * 10),
                  wholeMonth: plan.wholeMonth,
                }))
              : [{ fromGrosze: 0, permille: fixed, wholeMonth: false }],
          );
        }
      }
      await this.audit.record(
        {
          organizationId: m.organizationId,
          actorUserId: userId,
          action: 'staff.commission_set',
          entityType: 'staff_member',
          entityId: staffId,
          metadata: {
            fields: (['commissionPercent', 'productCommissionPercent', 'ratePlan'] as const).filter(
              (key) => input[key] !== undefined && !(keepsPlan && key === 'commissionPercent'),
            ),
          },
        },
        tx,
      );
    });
    return this.view(locationId, location.timezone, withSteps);
  }

  private async view(
    locationId: string,
    timezone: string,
    withSteps = false,
    userId?: string,
  ): Promise<TeamRatesResponse> {
    const staff = await this.prisma.staffMember.findMany({
      where: { locationId, userId },
      select: {
        id: true,
        displayName: true,
        active: true,
        commissionPermille: true,
        productCommissionPermille: true,
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    const today = localToday(Date.now(), timezone);
    const month = today.slice(0, 7);
    const history = await rateHistory(
      this.prisma,
      staff.map((s) => s.id),
      today,
    );
    const stepped = !withSteps ? [] : staff.filter((s) => (history(s.id, month)?.length ?? 0) > 1);
    const revenue = await serviceRevenue(
      this.prisma,
      locationId,
      stepped.map((s) => s.id),
      timezone,
      addDays(today, 1),
      month,
    );
    return {
      staff: staff.map((s) => {
        const steps = history(s.id, month);
        return {
          staffId: s.id,
          displayName: s.displayName,
          active: s.active,
          commissionPercent: permilleToPercent(steps ? steps[0]!.permille : s.commissionPermille),
          productCommissionPercent: s.productCommissionPermille / 10,
          ...(withSteps && steps && steps.length > 1
            ? {
                ratePlan: {
                  wholeMonth: steps[0]!.wholeMonth,
                  steps: steps.map((step) => ({
                    fromGrosze: step.fromGrosze,
                    percent: step.permille! / 10,
                  })),
                },
                monthServicesGrosze: revenue.get(s.id) ?? 0,
              }
            : {}),
        };
      }),
    };
  }
}
