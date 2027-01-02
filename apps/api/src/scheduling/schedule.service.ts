import { linkedBusy } from './linked-calendar';
import { HttpStatus, Injectable } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { lockStaff, slotTaken } from '../booking/appointment-writer';
import { isWriteConflict } from '../common/serializable';
import { AppException, forbidden, notFound } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import type { MembershipContext } from '../common/request-context';
import { LocationAccessService } from '../organizations/location-access.service';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { checkHours } from './hours-check';
import { CatalogService } from './catalog.service';
import type { CreateTimeOffInput, OverrideInput, WeeklyHoursInput } from './scheduling.schemas';
import { BUSY_STATUSES } from './slots';
import { addDays, formatClock, instantToLocal, localToday, parseLocalDateTime } from './time';
import type { TimeOffResponse, WorkingHoursResponse } from './scheduling.responses';

export type { TimeOffResponse, WorkingHoursResponse } from './scheduling.responses';

type IntervalResponse = WorkingHoursResponse['weekly'][number]['intervals'][number];

const MAX_TIME_OFF_DAYS = 366;

const toInterval = (row: { startMinute: number; endMinute: number }): IntervalResponse => ({
  start: formatClock(row.startMinute),
  end: formatClock(row.endMinute),
});

const dateValue = (date: string): Date => new Date(`${date}T00:00:00.000Z`);
const dateString = (date: Date): string => date.toISOString().slice(0, 10);

const hoursConflict = () =>
  new AppException(
    HttpStatus.CONFLICT,
    'VERSION_CONFLICT',
    'Working hours changed. Reload before saving.',
  );

const intervalRow = (i: OverrideInput['intervals'][number]) => ({
  startMinute: i.start,
  endMinute: i.end,
});

const weeklyRows = (days: WeeklyHoursInput['days']) =>
  days.flatMap(({ weekday, intervals }) => intervals.map((i) => ({ weekday, ...intervalRow(i) })));

@Injectable()
export class ScheduleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly catalog: CatalogService,
    private readonly audit: AuditService,
  ) {}

  async getWorkingHours(
    m: MembershipContext,
    locationId: string,
    staffId: string,
  ): Promise<WorkingHoursResponse> {
    const location = await this.access.readable(m, locationId);
    await this.catalog.findStaff(locationId, staffId);
    const [weekly, overrides] = await Promise.all([
      this.prisma.workingHours.findMany({
        where: { staffId },
        orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }],
      }),
      this.prisma.workingHoursOverride.findMany({
        where: { staffId, date: { gte: dateValue(localToday(Date.now(), location.timezone)) } },
        orderBy: [{ date: 'asc' }, { startMinute: 'asc' }],
      }),
    ]);

    const byWeekday = new Map<number, IntervalResponse[]>();
    for (const row of weekly) {
      byWeekday.set(row.weekday, [...(byWeekday.get(row.weekday) ?? []), toInterval(row)]);
    }
    const byDate = new Map<string, IntervalResponse[]>();
    for (const row of overrides) {
      const date = dateString(row.date);
      byDate.set(date, [...(byDate.get(date) ?? []), toInterval(row)]);
    }
    return {
      timezone: location.timezone,
      weekly: [...byWeekday].map(([weekday, intervals]) => ({ weekday, intervals })),
      overrides: [...byDate].map(([date, intervals]) => ({ date, intervals })),
    };
  }

  // Concurrent delete-and-insert replacements can otherwise leave a mix of both templates.
  // Delete only the snapshot we read, then take the booking lock and check for a concurrent
  // replacement (even when the snapshot was empty). ReadCommitted sees bookings that finished
  // while waiting for the lock. A conflict rolls back the deletion and the entire edit.
  private async changeHours(write: (tx: Prisma.TransactionClient) => Promise<void>): Promise<void> {
    try {
      await this.prisma.$transaction(write, { isolationLevel: 'ReadCommitted' });
    } catch (error) {
      if (isWriteConflict(error)) throw hoursConflict();
      throw error;
    }
  }

  /** Replaces the whole weekly template. Existing appointments are never removed by this. */
  async setWeeklyHours(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    staffId: string,
    input: WeeklyHoursInput,
  ): Promise<WorkingHoursResponse> {
    const location = await this.access.writable(m, locationId, 'manageTeam');
    const staff = await this.catalog.findStaff(locationId, staffId);
    await this.changeHours(async (tx) => {
      const current = await tx.workingHours.findMany({
        where: { staffId },
        select: { id: true, weekday: true, startMinute: true, endMinute: true },
        orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }],
      });
      const before = current.map(({ weekday, startMinute, endMinute }) => ({
        weekday,
        startMinute,
        endMinute,
      }));
      if (input.expectedHours) {
        const expected = weeklyRows(input.expectedHours).sort(
          (a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute,
        );
        if (!isDeepStrictEqual(before, expected)) throw hoursConflict();
      }
      const removed = await tx.workingHours.deleteMany({
        where: { staffId, id: { in: current.map((r) => r.id) } },
      });
      if (removed.count !== current.length) throw hoursConflict();
      await lockStaff(tx, staffId);
      if (await tx.workingHours.findFirst({ where: { staffId } })) throw hoursConflict();
      const after = weeklyRows(input.days);
      await checkHours(
        tx,
        location,
        staff,
        m,
        actorUserId,
        { kind: 'week', before, after },
        input.confirmHours,
      );
      await tx.workingHours.createMany({
        data: after.map((row) => ({ staffId, ...row })),
      });
      await this.audit.record(
        {
          organizationId: m.organizationId,
          actorUserId,
          action: 'staff.weekly_hours_set',
          entityType: 'staff_member',
          entityId: staffId,
        },
        tx,
      );
    });
    return this.getWorkingHours(m, locationId, staffId);
  }

  /** Special hours for one date (replace the weekly template on that date). */
  async setOverride(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    staffId: string,
    date: string,
    input: OverrideInput,
  ): Promise<WorkingHoursResponse> {
    await this.changeOverride(m, actorUserId, locationId, staffId, date, input);
    return this.getWorkingHours(m, locationId, staffId);
  }

  async removeOverride(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    staffId: string,
    date: string,
    confirmHours?: string,
  ): Promise<void> {
    await this.changeOverride(m, actorUserId, locationId, staffId, date, { confirmHours });
  }

  private async changeOverride(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    staffId: string,
    date: string,
    input: OverrideInput | { confirmHours?: string },
  ): Promise<void> {
    const location = await this.access.writable(m, locationId, 'manageTeam');
    const staff = await this.catalog.findStaff(locationId, staffId);
    await this.changeHours(async (tx) => {
      const where = { staffId, date: dateValue(date) };
      const current = await tx.workingHoursOverride.findMany({
        where,
        select: { id: true, startMinute: true, endMinute: true },
        orderBy: { startMinute: 'asc' },
      });
      const replacement = 'intervals' in input ? input : null;
      if (!replacement && !current.length) throw notFound('Special day');
      const before = current.map(({ startMinute, endMinute }) => ({ startMinute, endMinute }));
      if (replacement?.expectedHours) {
        const expected = replacement.expectedHours
          .map(intervalRow)
          .sort((a, b) => a.startMinute - b.startMinute);
        if (!isDeepStrictEqual(before, expected)) throw hoursConflict();
      }
      const removed = await tx.workingHoursOverride.deleteMany({
        where: { ...where, id: { in: current.map((r) => r.id) } },
      });
      if (removed.count !== current.length) throw hoursConflict();
      await lockStaff(tx, staffId);
      if (await tx.workingHoursOverride.findFirst({ where })) throw hoursConflict();
      const after = replacement?.intervals.map(intervalRow) ?? null;
      await checkHours(
        tx,
        location,
        staff,
        m,
        actorUserId,
        { kind: 'day', date, before, after },
        input.confirmHours,
      );
      if (after)
        await tx.workingHoursOverride.createMany({
          data: after.map((row) => ({ ...where, ...row })),
        });
      await this.audit.record(
        {
          organizationId: m.organizationId,
          actorUserId,
          action: replacement ? 'staff.override_set' : 'staff.override_removed',
          entityType: 'staff_member',
          entityId: staffId,
          metadata: { date },
        },
        tx,
      );
    });
  }

  /** Time off that has not ended yet. */
  async listTimeOff(
    m: MembershipContext,
    userId: string,
    locationId: string,
    staffId: string,
  ): Promise<TimeOffResponse[]> {
    const location = await this.access.readable(m, locationId);
    const staff = await this.catalog.findStaff(locationId, staffId);
    // The dates are for everyone; why a colleague is away — for them and whoever runs the team.
    const mayReadNotes =
      m.permissions.manageTeam || m.permissions.manageAllAppointments || staff.userId === userId;
    const rows = await this.prisma.timeOff.findMany({
      where: { staffId, endsAt: { gt: new Date() } },
      orderBy: { startsAt: 'asc' },
    });
    return rows.map((row) =>
      this.toTimeOff(mayReadNotes ? row : { ...row, note: null }, location.timezone),
    );
  }

  async addTimeOff(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    staffId: string,
    input: CreateTimeOffInput,
  ): Promise<TimeOffResponse> {
    const location = await this.access.writable(m, locationId, 'manageTeam');
    const staff = await this.catalog.findStaff(locationId, staffId);
    if (
      input.checkAppointments &&
      !m.permissions.viewAllAppointments &&
      staff.userId !== actorUserId
    ) {
      throw forbidden();
    }
    const startsAt = parseLocalDateTime(input.start, location.timezone);
    const endsAt = parseLocalDateTime(input.end, location.timezone);
    if (startsAt === null || endsAt === null || endsAt <= startsAt) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Invalid time off period',
        [{ path: 'end', message: 'end must be a valid local time after start' }],
      );
    }
    // Compare local calendar dates and clock times, even across a 23- or 25-hour day.
    const start = instantToLocal(startsAt, location.timezone);
    const end = instantToLocal(endsAt, location.timezone);
    const lastDate = addDays(start.date, MAX_TIME_OFF_DAYS);
    if (end.date > lastDate || (end.date === lastDate && end.minute > start.minute)) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Time off is too long', [
        { path: 'end', message: `at most ${MAX_TIME_OFF_DAYS} days` },
      ]);
    }
    const row = await this.prisma.$transaction(async (tx) => {
      await lockStaff(tx, staffId);
      if (await linkedBusy(tx, { staffId }, new Date(startsAt), new Date(endsAt)))
        throw slotTaken();
      if (input.checkAppointments) {
        const affectedVisits = await tx.appointment.findMany({
          where: {
            locationId,
            staffId,
            status: { in: BUSY_STATUSES },
            startAt: { lt: new Date(endsAt) },
            blockedUntil: { gt: new Date(startsAt) },
          },
          select: { startAt: true, endAt: true },
          orderBy: { startAt: 'asc' },
        });
        if (affectedVisits.length) {
          throw new AppException(
            HttpStatus.CONFLICT,
            'APPOINTMENTS_IN_THE_WAY',
            'Time off overlaps existing visits.',
            undefined,
            { affectedCount: affectedVisits.length, affectedVisits },
          );
        }
      }
      const created = await tx.timeOff.create({
        data: { staffId, startsAt: new Date(startsAt), endsAt: new Date(endsAt), note: input.note },
      });
      await this.audit.record(
        {
          organizationId: m.organizationId,
          actorUserId,
          action: 'staff.time_off_added',
          entityType: 'time_off',
          entityId: created.id,
        },
        tx,
      );
      return created;
    });
    return this.toTimeOff(row, location.timezone);
  }

  async removeTimeOff(
    m: MembershipContext,
    actorUserId: string,
    locationId: string,
    staffId: string,
    timeOffId: string,
  ): Promise<void> {
    await this.access.writable(m, locationId, 'manageTeam');
    await this.catalog.findStaff(locationId, staffId);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.timeOff.deleteMany({ where: { id: timeOffId, staffId } });
      if (result.count === 0) throw notFound('Time off');
      await this.audit.record(
        {
          organizationId: m.organizationId,
          actorUserId,
          action: 'staff.time_off_removed',
          entityType: 'time_off',
          entityId: timeOffId,
        },
        tx,
      );
    });
  }

  private toTimeOff(
    row: { id: string; startsAt: Date; endsAt: Date; note: string | null },
    timeZone: string,
  ): TimeOffResponse {
    const local = (d: Date) => {
      const l = instantToLocal(d.getTime(), timeZone);
      return `${l.date}T${l.time}`;
    };
    return {
      id: row.id,
      start: local(row.startsAt),
      end: local(row.endsAt),
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      note: row.note,
    };
  }
}
