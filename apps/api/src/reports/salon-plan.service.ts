import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../common/audit.service';
import { AppException, forbidden, notFound } from '../common/app-exception';
import { responseSchema } from '../common/openapi';
import type { MembershipContext } from '../common/request-context';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, isoWeekday, localToday, zonedToInstant } from '../scheduling/time';
import { tillCloseQuerySchema } from './reports.schemas';
import { dayTarget, planOn, shiftMinutes } from './salon-plan';

const date = tillCloseQuerySchema.shape.date;
/** Up to 1 000 000 a day, in hundredths of the salon's currency. */
const amount = z.number().int().min(0).max(100_000_000).nullable();
const grosze = z.number().int();

export const planSettingsSchema = responseSchema(
  'SalonPlanSettings',
  z.strictObject({
    version: z.number().int().describe('0 before the first save'),
    today: z.string().describe('YYYY-MM-DD, in the salon’s time zone'),
    from: z.string().describe('The day the shown amounts are from or will be from'),
    currency: z.string(),
    fullDayMinutes: z.number().int(),
    amountGrosze: grosze.nullable().describe('For everybody without an own amount; null: not set'),
    staff: z.array(
      z.strictObject({
        id: z.string(),
        displayName: z.string(),
        amountGrosze: grosze.nullable().describe('null: the same as everybody'),
      }),
    ),
    staffSeesOwn: z.boolean(),
    staffSeesAll: z.boolean(),
  }),
);
export type PlanSettings = z.infer<typeof planSettingsSchema>;

export const savePlanSchema = z
  .object({
    version: z
      .number()
      .int()
      .min(0)
      .max(2_000_000_000)
      .describe('0 before the first save, then the returned version'),
    from: date.describe(
      'The first day of the new amounts: today or later. Days before keep theirs',
    ),
    fullDayMinutes: z.number().int().min(60).max(1440),
    amountGrosze: amount,
    staff: z
      .array(z.object({ id: z.uuid(), amountGrosze: amount }).strict())
      .max(500)
      .describe('Specialists with an own amount; the others get the salon’s'),
    staffSeesOwn: z.boolean(),
    staffSeesAll: z.boolean(),
  })
  .strict()
  .refine((plan) => new Set(plan.staff.map((s) => s.id)).size === plan.staff.length, {
    path: ['staff'],
    message: 'The same specialist twice',
  });
export type SavePlan = z.infer<typeof savePlanSchema>;

export const dayPlanSchema = responseSchema(
  'SalonDayPlan',
  z.strictObject({
    date: z.string(),
    today: z.string(),
    currency: z.string(),
    scope: z.enum(['location', 'own']),
    visible: z.boolean().describe('false: the owner did not allow it; no numbers follow'),
    targetGrosze: grosze.nullable().describe('null: the owner has set no plan'),
    bookedGrosze: grosze.describe('Price minus discounts of the day’s booked and finished visits'),
    earnedGrosze: grosze.describe(
      'The part of them that took place and is paid, as in the reports',
    ),
    visits: z.number().int(),
    staff: z.array(
      z.strictObject({
        id: z.string(),
        displayName: z.string(),
        start: z.number().int().nullable().describe('Minutes from local midnight; null: day off'),
        end: z.number().int().nullable(),
        targetGrosze: grosze.nullable(),
        bookedGrosze: grosze,
        earnedGrosze: grosze,
        visits: z.number().int(),
      }),
    ),
  }),
);
export type DayPlan = z.infer<typeof dayPlanSchema>;

const asDate = (day: string) => new Date(`${day}T00:00:00Z`);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** "Plan na dziś" and "Cele" (N34): the owner's plan of the salon, not a specialist's own goal. */
@Injectable()
export class SalonPlanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly audit: AuditService,
  ) {}

  async settings(m: MembershipContext, locationId: string, from?: string): Promise<PlanSettings> {
    const { timezone, currency } = await this.access.readable(m, locationId);
    if (m.role !== 'owner') throw forbidden();
    const today = localToday(Date.now(), timezone);
    const [plan, rates, staff] = await Promise.all([
      this.prisma.salonPlan.findUnique({ where: { locationId } }),
      this.prisma.salonPlanRate.findMany({ where: { locationId } }),
      this.prisma.staffMember.findMany({
        where: { locationId, active: true },
        select: { id: true, displayName: true },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
    ]);
    // The last change may begin later: then the form shows it with its day.
    const last = Math.max(0, ...rates.map((r) => r.version));
    const begins = rates
      .find((r) => r.version === last)
      ?.fromDate.toISOString()
      .slice(0, 10);
    const day = from ?? (begins && begins > today ? begins : today);
    const on = planOn(rates, day);
    return {
      version: plan?.version ?? 0,
      today,
      from: day,
      currency,
      fullDayMinutes: on.fullDayMinutes,
      amountGrosze: on.amountGrosze,
      staff: staff.map((s) => ({ ...s, amountGrosze: on.own(s.id) })),
      staffSeesOwn: plan?.staffSeesOwn ?? false,
      staffSeesAll: plan?.staffSeesAll ?? false,
    };
  }

  async save(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: SavePlan,
  ): Promise<PlanSettings> {
    const { timezone } = await this.access.readable(m, locationId);
    if (m.role !== 'owner') throw forbidden();
    if (input.from < localToday(Date.now(), timezone)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'A plan begins today or later.',
      );
    }
    const { version, staffSeesOwn, staffSeesAll } = input;
    await this.prisma.$transaction(async (tx) => {
      const known = await tx.staffMember.findMany({
        where: { locationId },
        select: { id: true, active: true },
      });
      const ids = new Set(known.map((s) => s.id));
      if (input.staff.some((s) => !ids.has(s.id))) throw notFound('Staff member');
      // A write of its own version only: of two owners saving at once one is told to look again,
      // and a repeated request adds nothing.
      const written = version
        ? await tx.salonPlan.updateMany({
            where: { locationId, version },
            data: { staffSeesOwn, staffSeesAll, version: { increment: 1 } },
          })
        : await tx.salonPlan.createMany({
            data: [{ locationId, staffSeesOwn, staffSeesAll }],
            skipDuplicates: true,
          });
      if (written.count !== 1) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'VERSION_CONFLICT',
          'The plan was changed meanwhile. Reload and try again.',
        );
      }
      const rates = await tx.salonPlanRate.findMany({ where: { locationId } });
      const before = planOn(rates, input.from);
      // What was planned for later gives way to what is saved now.
      const later = (staffId: string | null) =>
        rates.some((r) => r.staffId === staffId && r.fromDate > asDate(input.from));
      const row = { locationId, fromDate: asDate(input.from), version: version + 1 };
      const own = new Map(input.staff.map((s) => [s.id, s.amountGrosze]));
      const salonChanged =
        before.amountGrosze !== input.amountGrosze ||
        before.fullDayMinutes !== input.fullDayMinutes ||
        later(null);
      await tx.salonPlanRate.createMany({
        data: [
          ...(salonChanged
            ? [
                {
                  ...row,
                  staffId: null,
                  amountGrosze: input.amountGrosze,
                  fullDayMinutes: input.fullDayMinutes,
                },
              ]
            : []),
          ...known
            // Somebody who no longer works keeps what they had.
            .filter((s) => s.active || own.has(s.id))
            .filter((s) => before.own(s.id) !== (own.get(s.id) ?? null) || later(s.id))
            .map((s) => ({ ...row, staffId: s.id, amountGrosze: own.get(s.id) ?? null })),
        ],
      });
      await this.audit.record(
        {
          organizationId: m.organizationId,
          actorUserId: userId,
          action: 'location.plan_set',
          entityType: 'location',
          entityId: locationId,
          metadata: { from: input.from },
        },
        tx,
      );
    });
    return this.settings(m, locationId, input.from);
  }

  /**
   * Owners, managers and staff with "Raporty" see the whole salon, as in the reports. Anyone else
   * only what the owner switched on, and otherwise no numbers at all.
   */
  async day(m: MembershipContext, userId: string, locationId: string, day: string) {
    const { timezone, currency } = await this.access.readable(m, locationId);
    const plan = await this.prisma.salonPlan.findUnique({ where: { locationId } });
    const all = m.role !== 'staff' || m.permissions.viewReports === true || !!plan?.staffSeesAll;
    const today = localToday(Date.now(), timezone);
    const empty: DayPlan = {
      date: day,
      today,
      currency,
      scope: all ? 'location' : 'own',
      visible: false,
      targetGrosze: null,
      bookedGrosze: 0,
      earnedGrosze: 0,
      visits: 0,
      staff: [],
    };
    if (!all && !plan?.staffSeesOwn) return empty;

    const start = new Date(zonedToInstant(day, 0, timezone));
    const end = new Date(zonedToInstant(addDays(day, 1), 0, timezone));
    const [people, rates, visits] = await Promise.all([
      this.prisma.staffMember.findMany({
        where: { locationId, ...(all ? {} : { userId }) },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          displayName: true,
          active: true,
          workingHours: { where: { weekday: isoWeekday(day) } },
          overrides: { where: { date: asDate(day) } },
          timeOff: { where: { startsAt: { lt: end }, endsAt: { gt: start } } },
        },
      }),
      this.prisma.salonPlanRate.findMany({ where: { locationId } }),
      this.prisma.appointment.findMany({
        where: {
          locationId,
          status: { in: ['confirmed', 'completed'] },
          startAt: { gte: start, lt: end },
          ...(all ? {} : { staff: { userId } }),
        },
        select: {
          staffId: true,
          status: true,
          paidAt: true,
          priceGrosze: true,
          discountGrosze: true,
        },
      }),
    ]);
    if (!all && people.length === 0) return empty;
    const blocks = await this.prisma.timeBlock.findMany({
      where: { locationId, deletedAt: null, startAt: { lt: end }, endAt: { gt: start } },
      select: { staffId: true, startAt: true, endAt: true },
    });
    const on = planOn(rates, day);
    const staff = people.flatMap((person): DayPlan['staff'] => {
      const own = visits.filter((v) => v.staffId === person.id);
      if (!person.active && own.length === 0) return [];
      const intervals = person.active
        ? person.overrides.length
          ? person.overrides
          : person.workingHours
        : [];
      const minutes = shiftMinutes(
        intervals,
        person.timeOff.map((t) => ({ start: t.startsAt.getTime(), end: t.endsAt.getTime() })),
        blocks
          .filter((b) => b.staffId === null || b.staffId === person.id)
          .map((b) => ({ start: b.startAt.getTime(), end: b.endAt.getTime() })),
        day,
        timezone,
      );
      if (minutes === 0 && own.length === 0) return [];
      const amountGrosze = on.of(person.id);
      const money = own.map((v) => v.priceGrosze - v.discountGrosze);
      return [
        {
          id: person.id,
          displayName: person.displayName,
          start: minutes ? Math.min(...intervals.map((i) => i.startMinute)) : null,
          end: minutes ? Math.max(...intervals.map((i) => i.endMinute)) : null,
          targetGrosze:
            amountGrosze === null ? null : dayTarget(amountGrosze, minutes, on.fullDayMinutes),
          bookedGrosze: sum(money),
          earnedGrosze: sum(
            money.filter((_, i) => own[i]!.status === 'completed' && own[i]!.paidAt !== null),
          ),
          visits: own.length,
        },
      ];
    });
    const targets = staff.flatMap((s) => (s.targetGrosze === null ? [] : [s.targetGrosze]));
    const set = on.amountGrosze !== null || people.some((p) => p.active && on.own(p.id) !== null);
    return {
      ...empty,
      visible: true,
      targetGrosze: set ? sum(targets) : null,
      bookedGrosze: sum(staff.map((s) => s.bookedGrosze)),
      earnedGrosze: sum(staff.map((s) => s.earnedGrosze)),
      visits: visits.length,
      staff,
    };
  }
}
