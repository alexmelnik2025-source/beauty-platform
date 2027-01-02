import { saveProductRate } from './product-rates';
import { addDays, localToday } from '../scheduling/time';
import { rateHistory, serviceRevenue, saveSteps, needsRateHistory } from './rate-steps';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { AppException, forbidden, notFound } from '../common/app-exception';
import type { MembershipContext } from '../common/request-context';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import type { StaffCommissionsResponse, TeamRatesResponse } from './reports.responses';
import type { RateChange, SharedRuleInput } from './reports.schemas';
import type { Prisma } from '../generated/prisma/client';

/** Tenths of a percent as stored (455) → percent (45.5); null stays null. */
export const permilleToPercent = (permille: number | null): number | null =>
  permille === null ? null : permille / 10;

const stepsSet = () =>
  new AppException(
    HttpStatus.CONFLICT,
    'COMMISSION_STEPS_SET',
    'The specialist has commission steps by monthly revenue; one fixed percent would remove them',
  );

const rateChanged = () =>
  new AppException(
    HttpStatus.CONFLICT,
    'COMMISSION_CHANGED',
    'The rate of a chosen specialist has changed since it was shown; nothing was saved',
  );

const inactive = () =>
  new AppException(
    HttpStatus.CONFLICT,
    'STAFF_INACTIVE',
    'A chosen specialist no longer takes clients; nothing was saved',
  );

type Rule = SharedRuleInput['rule'] | SharedRuleInput['staff'][number]['before'];
type StoredSteps = { fromGrosze: number; permille: number | null; wholeMonth: boolean }[];

/** Equal keys = the same pay. How steps are counted does not matter for one fixed percent. */
const stepsKey = (steps: StoredSteps | undefined): string =>
  steps && steps.length > 1
    ? JSON.stringify([steps[0]!.wholeMonth, steps.map((s) => [s.fromGrosze, s.permille])])
    : JSON.stringify(steps?.[0]?.permille ?? null);

function ruleKey(rule: Rule): string {
  if ('ratePlan' in rule) {
    const { steps, wholeMonth } = rule.ratePlan;
    return stepsKey(
      steps.map((s) => ({
        fromGrosze: s.fromGrosze,
        permille: Math.round(s.percent * 10),
        wholeMonth,
      })),
    );
  }
  const percent =
    'commissionPercent' in rule ? rule.commissionPercent : rule.productCommissionPercent;
  return JSON.stringify(percent === null ? null : Math.round(percent * 10));
}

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
    await this.prisma.$transaction((tx) =>
      this.apply(tx, m, userId, locationId, location.timezone, staffId, input, withSteps),
    );
    return this.view(locationId, location.timezone, withSteps);
  }

  /**
   * One rule for several specialists in one transaction. Each goes through `apply`, exactly as
   * when set alone; whoever already has the rule is skipped, so a repeated request adds nothing.
   */
  async setMany(
    m: MembershipContext,
    userId: string,
    locationId: string,
    { rule, staff }: SharedRuleInput,
  ): Promise<TeamRatesResponse> {
    const { timezone } = await this.access.readable(m, locationId);
    if (m.role !== 'owner') throw forbidden();
    const ids = staff.map((s) => s.staffId).sort();
    await this.prisma.$transaction(
      async (tx) => {
        // Always in id order: two saves for the same people wait for each other, never deadlock.
        const rows = await tx.$queryRaw<{ id: string; active: boolean; products: number }[]>`
          SELECT id, active, product_commission_permille AS products FROM staff_member
          WHERE id = ANY(${ids}::uuid[]) AND location_id = ${locationId}::uuid
          ORDER BY id FOR NO KEY UPDATE`;
        if (rows.length !== ids.length) throw notFound('Staff member');
        if (rows.some((row) => !row.active)) throw inactive();
        const month = localToday(Date.now(), timezone).slice(0, 7);
        const history = await rateHistory(tx, ids, month);
        const before = new Map(staff.map((s) => [s.staffId, ruleKey(s.before)]));
        const wanted = ruleKey(rule);
        const waiting = rows.filter(({ id, products }) => {
          const now =
            'productCommissionPercent' in rule
              ? ruleKey({ productCommissionPercent: products / 10 })
              : stepsKey(history(id, month));
          if (now === wanted) return false;
          if (now !== before.get(id)) throw rateChanged();
          return true;
        });
        for (const { id } of waiting)
          await this.apply(tx, m, userId, locationId, timezone, id, rule, true, month);
      },
      { timeout: 20_000 },
    );
    return this.view(locationId, timezone, true);
  }

  /** Sets one specialist's rates from the current month on, with the audit entry. */
  private async apply(
    tx: Prisma.TransactionClient,
    m: MembershipContext,
    userId: string,
    locationId: string,
    timezone: string,
    staffId: string,
    input: RateChange,
    withSteps: boolean,
    sharedMonth?: string,
  ): Promise<void> {
    // Serialize edits for this specialist before replacing the current month's rows.
    const [staff] = await tx.staffMember.updateManyAndReturn({
      where: { id: staffId, locationId },
      data: { updatedAt: new Date() },
      select: { productCommissionPermille: true },
    });
    if (!staff) throw notFound('Staff member');
    const fromMonth = sharedMonth ?? localToday(Date.now(), timezone).slice(0, 7);
    if (input.productCommissionPercent !== undefined) {
      await saveProductRate(
        tx,
        staffId,
        fromMonth,
        staff.productCommissionPermille,
        Math.round(input.productCommissionPercent * 10),
      );
    }
    const plan = input.ratePlan;
    const fixed = input.commissionPercent == null ? null : Math.round(input.commissionPercent * 10);
    let keepsPlan = false;
    if (!withSteps && input.commissionPercent !== undefined) {
      // The fixed-rate route knows only the first step's percent, and its older clients send it
      // back with every save. Only the steps' own route may replace a plan.
      const steps = (await rateHistory(tx, [staffId], fromMonth))(staffId, fromMonth);
      keepsPlan = !!steps && steps.length > 1;
      if (keepsPlan && steps![0]!.permille !== fixed) throw stepsSet();
    }
    if (!keepsPlan && (plan || input.commissionPercent !== undefined)) {
      if (!plan && !(await needsRateHistory(tx, staffId, fromMonth, timezone))) {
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
