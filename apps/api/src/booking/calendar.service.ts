import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { MembershipContext } from '../common/request-context';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { linkedIntervals } from '../scheduling/linked-calendar';
import { settleWindow } from '../reports/settle-window';
import { addDays, datesBetween, formatClock, isoWeekday, zonedToInstant } from '../scheduling/time';
import { AppointmentsService } from './appointments.service';
import type { CalendarResponse } from './booking.responses';
import type { ListAppointmentsQuery } from './booking.schemas';
import { TimeBlocksService } from './time-blocks.service';

export type { CalendarResponse, CalendarStaff } from './booking.responses';

/**
 * Everything a calendar screen needs in one request. The response carries an
 * ETag: a calendar that refreshes every 30 s sends it back in If-None-Match and
 * gets 304 Not Modified (no body) while nothing it can see has changed.
 * Permissions apply as everywhere else: a staff member gets their own column,
 * plus everyone's (view only) with viewAllAppointments.
 */
@Injectable()
export class CalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly appointments: AppointmentsService,
    private readonly blocks: TimeBlocksService,
  ) {}

  async get(
    m: MembershipContext,
    userId: string,
    locationId: string,
    query: ListAppointmentsQuery,
  ): Promise<{ body: CalendarResponse; etag: string }> {
    const location = await this.access.readable(m, locationId);
    const onlyOwn = m.role === 'staff' && !m.permissions.viewAllAppointments;
    const staff = await this.prisma.staffMember.findMany({
      where: {
        locationId,
        active: true,
        ...(onlyOwn ? { userId } : {}),
        ...(query.staffId ? { id: query.staffId } : {}),
      },
      include: {
        workingHours: true,
        overrides: {
          where: {
            date: {
              gte: new Date(`${query.from}T00:00:00Z`),
              lte: new Date(`${query.to}T00:00:00Z`),
            },
          },
        },
      },
      orderBy: [{ sortOrder: 'asc' }, { displayName: 'asc' }],
    });
    const staffIds = staff.map((s) => s.id);
    const rangeStart = new Date(zonedToInstant(query.from, 0, location.timezone));
    const rangeEnd = new Date(zonedToInstant(addDays(query.to, 1), 0, location.timezone));

    const [timeOff, { appointments, reminder }, settle, blocks, pickups] = await Promise.all([
      this.prisma.timeOff.findMany({
        where: {
          staffId: { in: staffIds },
          startsAt: { lt: rangeEnd },
          endsAt: { gt: rangeStart },
        },
        orderBy: { startsAt: 'asc' },
      }),
      this.appointments.calendarVisits(m, userId, location, query),
      settleWindow(this.prisma, location, m, userId),
      this.blocks.list(m, userId, locationId, query),
      m.permissions.manageShop
        ? this.prisma.shopOrder.findMany({
            where: {
              locationId,
              status: { in: ['new', 'accepted'] },
              pickupAt: { gte: rangeStart, lt: rangeEnd },
            },
            select: { pickupAt: true },
            orderBy: { pickupAt: 'asc' },
          })
        : [],
    ]);

    // "Control" mode: while yesterday is not settled the calendar stays closed, colleagues' too.
    const own = new Set(staff.filter((s) => s.userId === userId).map((s) => s.id));
    const shown = reminder?.locked ? staff.filter((s) => own.has(s.id)) : staff;
    const visible = new Set(shown.map((s) => s.id));
    const mayReadNotes = m.permissions.manageAllAppointments || m.permissions.manageTeam;
    // A specialist finds their own column first, then the salon's order.
    if (m.role === 'staff') shown.sort((a, b) => Number(own.has(b.id)) - Number(own.has(a.id)));

    // A linked profile only consumes space in the local grid. It must not be
    // exposed as an editable absence, a client visit or another staff column.
    const linked = await linkedIntervals(
      this.prisma,
      shown.filter((s) => s.calendarPersonId).map((s) => s.id),
      rangeStart,
      rangeEnd,
      new Date(),
    );
    const dates = datesBetween(query.from, query.to);
    const body: CalendarResponse = {
      location: {
        id: location.id,
        name: location.name,
        timezone: location.timezone,
        currency: location.currency,
        slotStepMinutes: location.slotStepMinutes,
      },
      from: query.from,
      to: query.to,
      staff: shown.map((s) => ({
        id: s.id,
        displayName: s.displayName,
        days: dates.map((date) => {
          const special = s.overrides.filter((o) => o.date.toISOString().slice(0, 10) === date);
          const rows =
            special.length > 0
              ? special
              : s.workingHours.filter((w) => w.weekday === isoWeekday(date));
          return {
            date,
            intervals: [...rows]
              .sort((a, b) => a.startMinute - b.startMinute)
              .map((r) => ({ start: formatClock(r.startMinute), end: formatClock(r.endMinute) })),
          };
        }),
      })),
      ...(linked.length
        ? {
            linkedBusy: linked.map(({ staffId, start, end }) => ({
              staffId,
              start: start.toISOString(),
              end: end.toISOString(),
            })),
          }
        : {}),
      timeOff: timeOff
        .filter((t) => visible.has(t.staffId))
        .map((t) => ({
          id: t.id,
          staffId: t.staffId,
          start: t.startsAt.toISOString(),
          end: t.endsAt.toISOString(),
          note: mayReadNotes || own.has(t.staffId) ? t.note : null,
        })),
      ...(pickups.length ? { pickupTimes: pickups.map((p) => p.pickupAt!.toISOString()) } : {}),
      appointments,
      ...(reminder ? { reminder } : {}),
      ...(settle ? { settle } : {}),
      blocks: reminder?.locked
        ? blocks.filter((b) => b.staffId === null || visible.has(b.staffId))
        : blocks,
    };
    // A deactivated profile has no working hours, but its confirmed visits still
    // need a column. Use only visits already visible to this caller and range.
    for (const visit of appointments) {
      if (visit.status !== 'confirmed' || visible.has(visit.staff.id)) continue;
      visible.add(visit.staff.id);
      body.staff.push({
        ...visit.staff,
        days: dates.map((date) => ({ date, intervals: [] })),
      });
    }
    const etag = `"${createHash('sha256').update(JSON.stringify(body)).digest('base64url').slice(0, 27)}"`;
    return { body, etag };
  }
}
