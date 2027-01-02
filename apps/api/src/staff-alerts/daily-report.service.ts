import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException, forbidden, notFound } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import type { MembershipContext } from '../common/request-context';
import { serializable } from '../common/serializable';
import type { Prisma } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { worksWithAllVisits } from '../organizations/permissions';
import { PrismaService } from '../prisma/prisma.service';
import { ReportsService } from '../reports/reports.service';
import { addDays, instantToLocal, zonedToInstant } from '../scheduling/time';
import { dailyMembers, dailySettings } from './alert-membership';
import type { DailyReport, DailySettings, DailySettingsInput } from './daily-report.schemas';
import { MonthlyReports } from './monthly';
import { openVisitWhere } from './open-visits';

@Injectable()
export class DailyReports {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly audit: AuditService,
    private readonly monthly: MonthlyReports,
    private readonly reports: ReportsService,
  ) {}

  private async target(
    db: Prisma.TransactionClient,
    m: MembershipContext,
    locationId: string,
    id = m.membershipId,
  ) {
    if (id !== m.membershipId && m.role !== 'owner') throw forbidden();
    const [target] = await dailyMembers(db, m.organizationId, locationId, { id });
    if (!target) throw notFound('Membership');
    if (m.role !== 'owner' && (!target.eligible || !target.settings.granted)) throw forbidden();
    return target;
  }

  async settings(m: MembershipContext, locationId: string, id?: string) {
    await this.access.readable(m, locationId);
    return (await this.target(this.prisma, m, locationId, id)).settings;
  }

  async update(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    id: string | undefined,
    input: DailySettingsInput,
  ) {
    await this.access.readable(m, locationId);
    return serializable(this.prisma, async (tx) => {
      const { member, settings, eligible } = await this.target(tx, m, locationId, id);
      const owner = member.role === 'owner';
      if (input.granted !== undefined && (m.role !== 'owner' || owner)) throw forbidden();
      if (settings.version !== input.version)
        throw new AppException(
          HttpStatus.CONFLICT,
          'VERSION_CONFLICT',
          'Reload the report settings',
        );
      const { version, granted, enabled, ...preferences } = { ...settings, ...input };
      if (input.granted !== false && (!eligible || !granted)) throw forbidden();
      const key = { locationId, membershipId: member.id };
      const data = {
        ...preferences,
        granted: !owner && granted,
        enabled: granted && enabled,
        version: version + 1,
      };
      const saved = await tx.dailyReportSettings.upsert({
        where: { locationId_membershipId: key },
        create: { ...key, ...data },
        update: data,
      });
      await this.audit.record(
        {
          organizationId: m.organizationId,
          actorUserId,
          action: 'location.daily_report_settings_set',
          entityType: 'location',
          entityId: locationId,
          metadata: { membershipId: member.id, granted, enabled: data.enabled },
        },
        tx,
      );
      return dailySettings(saved, owner);
    });
  }

  async get(m: MembershipContext, locationId: string, date: string) {
    const location = await this.access.readable(m, locationId);
    const { settings, eligible } = await this.target(this.prisma, m, locationId);
    if (!eligible || !settings.granted) throw forbidden();
    return this.summary(
      location,
      date,
      new Date(),
      settings.sections,
      worksWithAllVisits(m.permissions),
    );
  }

  async summary(
    location: { id: string; organizationId: string; timezone: string },
    date: string,
    now: Date,
    sections: DailySettings['sections'],
    includeVisitDetails = false,
  ): Promise<DailyReport> {
    const { id: locationId, organizationId, timezone } = location;
    const tomorrow = addDays(date, 1);
    const nextStart = new Date(zonedToInstant(tomorrow, 0, timezone));
    const {
      totals,
      products,
      occupancy,
      location: { currency },
    } = await this.monthly.periodReport(organizationId, locationId, { from: date, to: date });
    const result: DailyReport = { date, currency };
    if (sections.includes('money'))
      result.money = {
        revenueGrosze: totals.revenueGrosze,
        planGrosze: null,
        occupancyPercent: occupancy.percent,
      };
    if (sections.includes('visits')) {
      const cancelled = totals.cancelledByClient + totals.cancelledBySalon;
      result.visits = {
        total: totals.visits - cancelled,
        completed: totals.completed,
        noShow: totals.noShow,
        cancelled,
      };
    }
    if (sections.includes('products'))
      result.products = { quantity: products.quantity, totalGrosze: products.totalGrosze };
    if (sections.includes('unclosed')) {
      const open = openVisitWhere(now);
      const where = {
        locationId,
        ...open,
        startAt: {
          ...open.startAt,
          gte: new Date(zonedToInstant(date, 0, timezone)),
          lt: nextStart,
        },
      };
      // The email and a specialist without access to colleagues' visits need only a count.
      if (!includeVisitDetails) {
        result.unclosed = { total: await this.prisma.appointment.count({ where }), visits: [] };
      } else {
        const visits = await this.prisma.appointment.findMany({
          where,
          select: { id: true, startAt: true, staff: { select: { displayName: true } } },
          orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
        });
        result.unclosed = {
          total: visits.length,
          visits: visits.map((v) => ({
            appointmentId: v.id,
            time: instantToLocal(+v.startAt, timezone).time,
            staffName: v.staff.displayName,
          })),
        };
      }
    }
    if (sections.includes('till')) {
      const close = await this.prisma.tillClose.findUnique({
        where: { locationId_date: { locationId, date: new Date(date) } },
        select: { id: true },
      });
      result.till = { closed: !!close };
    }
    if (sections.includes('tomorrow')) {
      const nextEnd = new Date(zonedToInstant(addDays(tomorrow, 1), 0, timezone));
      const [visits, load] = await Promise.all([
        this.prisma.appointment.count({
          where: {
            locationId,
            startAt: { gte: nextStart, lt: nextEnd },
            status: { in: ['confirmed', 'completed'] },
          },
        }),
        this.reports.occupancy(
          locationId,
          null,
          timezone,
          { from: tomorrow, to: tomorrow },
          nextStart,
          nextEnd,
        ),
      ]);
      result.tomorrow = { date: tomorrow, visits, occupancyPercent: load.percent };
    }
    return result;
  }
}
