import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { notFound } from '../common/app-exception';
import type { Prisma } from '../generated/prisma/client';
import type {
  NotificationData,
  NotificationResponse,
  NOTIFICATION_TYPES,
  OpenVisitsResponse,
} from '../common/system.responses';
import { PrismaService } from '../prisma/prisma.service';
import { instantToLocal, zonedToInstant } from '../scheduling/time';
import { alertMembership } from '../staff-alerts/alert-membership';
import { openVisitWhere } from '../staff-alerts/open-visits';

/** Appointment events that people in the salon are told about. */
const KINDS = {
  confirmed: 'appointment.booked',
  created: 'appointment.created',
  rescheduled: 'appointment.rescheduled',
  cancelled: 'appointment.cancelled',
  product_added: 'appointment.product_added',
} as const satisfies Record<string, (typeof NOTIFICATION_TYPES)[number]>;

export const listNotificationsSchema = z.object({
  unreadOnly: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Id of the last notification of the previous page (newest first). */
  before: z.uuid().optional(),
});
export type ListNotificationsQuery = z.infer<typeof listNotificationsSchema>;

export const unreadCountQuerySchema = z.object({ locationId: z.uuid().optional() });
export type UnreadCountQuery = z.infer<typeof unreadCountQuerySchema>;

export const openVisitsQuerySchema = z.object({
  locationId: z.uuid(),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
});
export type OpenVisitsQuery = z.infer<typeof openVisitsQuerySchema>;

export const markReadSchema = z.union([
  z.object({ ids: z.array(z.uuid()).min(1).max(100) }),
  z.object({ all: z.literal(true) }),
]);
export type MarkReadInput = z.infer<typeof markReadSchema>;

export type { NotificationResponse } from '../common/system.responses';

/**
 * The in-app notification feed. Rows are written inside the transaction of the
 * change itself, so a notification exists exactly when the change does.
 * Who is told:
 * - the staff member whose calendar the appointment is in (also the previous one after a move);
 * - for changes made by the client (online booking, cancel or move by link): also the
 *   owners and the managers of the location;
 * - never the person who made the change.
 * NB-2: a client who adds a product to a visit already booked ("Dodaj produkt do wizyty" in
 * "Moje wizyty" or on the visit link) is a change by the client too: the staff member, the owners
 * and the managers see what to put aside (`onClientProductAdded`).
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async onAppointmentEvent(
    tx: Prisma.TransactionClient,
    appointmentId: string,
    event: string,
    actorUserId: string | null,
    previousStaffId?: string,
    added?: string[],
  ): Promise<void> {
    const type = KINDS[event as keyof typeof KINDS];
    if (!type) return;
    const appointment = await tx.appointment.findUniqueOrThrow({
      where: { id: appointmentId },
      include: {
        location: true,
        service: { select: { name: true } },
        staff: { select: { id: true, displayName: true, userId: true } },
        customer: { select: { name: true } },
      },
    });
    const orgId = appointment.location.organizationId;

    const staffUserIds = new Set<string>();
    if (appointment.staff.userId) staffUserIds.add(appointment.staff.userId);
    if (previousStaffId && previousStaffId !== appointment.staffId) {
      const previous = await tx.staffMember.findUnique({ where: { id: previousStaffId } });
      if (previous?.userId) staffUserIds.add(previous.userId);
    }
    const byClient = actorUserId === null;
    const members = await tx.membership.findMany({
      where: {
        organizationId: orgId,
        status: 'active',
        OR: [
          { userId: { in: [...staffUserIds] } },
          ...(byClient
            ? [
                { role: 'owner' as const },
                {
                  role: 'manager' as const,
                  locations: { some: { locationId: appointment.locationId } },
                },
              ]
            : []),
        ],
      },
      select: { userId: true },
    });
    const recipients = [...new Set(members.map((m) => m.userId))].filter(
      (id) => id !== actorUserId,
    );
    if (recipients.length === 0) return;

    const local = instantToLocal(appointment.startAt.getTime(), appointment.location.timezone);
    // "Dodaj produkt do wizyty": products the client chose while booking online, to put aside.
    const products =
      added ??
      (type === 'appointment.booked'
        ? (
            await tx.productReservation.findMany({
              where: { appointmentId, status: 'reserved', afterVisitPickup: false },
              select: { name: true, quantity: true },
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            })
          ).map((p) => `${p.name} ×${p.quantity}`)
        : []);
    const data: NotificationData = {
      locationId: appointment.locationId,
      start: appointment.startAt.toISOString(),
      date: local.date,
      time: local.time,
      serviceName: appointment.service.name,
      staffName: appointment.staff.displayName,
      customerName: appointment.customer?.name ?? null,
      by: byClient ? 'client' : 'salon',
      ...(products.length ? { products } : {}),
    };
    await tx.notification.createMany({
      data: recipients.map((userId) => ({
        userId,
        organizationId: orgId,
        type,
        appointmentId,
        data,
      })),
    });
  }

  /** NB-2: the client put `quantity` of `productName` aside for a visit already booked. */
  async onClientProductAdded(
    tx: Prisma.TransactionClient,
    appointmentId: string,
    productName: string,
    quantity: number,
  ): Promise<void> {
    await this.onAppointmentEvent(tx, appointmentId, 'product_added', null, undefined, [
      `${productName} ×${quantity}`,
    ]);
  }

  async list(userId: string, query: ListNotificationsQuery): Promise<NotificationResponse[]> {
    const rows = await this.prisma.notification.findMany({
      where: {
        userId,
        ...(query.unreadOnly ? { readAt: null } : {}),
        ...(query.before ? { id: { lt: query.before } } : {}),
        // Only organizations the user still works in.
        organization: { memberships: { some: { userId, status: 'active' } } },
      },
      orderBy: { id: 'desc' },
      take: query.limit,
    });
    return rows.map((n) => ({
      id: n.id,
      organizationId: n.organizationId,
      // Written only by onAppointmentEvent above, always in this shape.
      type: n.type as NotificationResponse['type'],
      appointmentId: n.appointmentId,
      data: n.data as NotificationData,
      read: n.readAt !== null,
      createdAt: n.createdAt.toISOString(),
    }));
  }

  /** With a salon: what its app lists as news, so the bell and the list show the same number. */
  async unreadCount(userId: string, locationId?: string): Promise<{ unread: number }> {
    let news: Prisma.NotificationWhereInput = {};
    if (locationId) {
      const location = await this.prisma.location.findUnique({
        where: { id: locationId },
        select: { timezone: true },
      });
      if (!location) return { unread: 0 };
      const today = instantToLocal(Date.now(), location.timezone).date;
      news = {
        data: { path: ['locationId'], equals: locationId },
        OR: [
          { type: { notIn: ['visits.unclosed', 'summary.morning'] } },
          { type: 'summary.morning', AND: { data: { path: ['date'], equals: today } } },
        ],
      };
    }
    const unread = await this.prisma.notification.count({
      where: {
        ...news,
        userId,
        readAt: null,
        organization: { memberships: { some: { userId, status: 'active' } } },
      },
    });
    return { unread };
  }

  /** The days of the person's visits.unclosed rows, with what is open there now. */
  async openVisits(userId: string, query: OpenVisitsQuery): Promise<OpenVisitsResponse> {
    const { locationId, limit } = query;
    const location = await this.prisma.location.findUnique({
      where: { id: locationId },
      select: { organizationId: true, timezone: true },
    });
    const member =
      location &&
      (await this.prisma.membership.findFirst({
        where: { userId, ...alertMembership(location.organizationId, locationId) },
        select: { role: true },
      }));
    if (!location || !member) throw notFound('Location');
    const reminded = await this.prisma.$queryRaw<{ date: string }[]>`
      SELECT DISTINCT data->>'date' AS date FROM notification
      WHERE user_id = ${userId}::uuid AND type = 'visits.unclosed'
        AND data->>'locationId' = ${locationId}
      ORDER BY date`;
    if (reminded.length === 0) return { total: 0, days: [], visits: [] };
    const dates = new Set(reminded.map((row) => row.date));
    const { timezone } = location;
    const now = new Date();
    const open = openVisitWhere(now);
    const rows = await this.prisma.appointment.findMany({
      where: {
        ...open,
        locationId,
        startAt: { ...open.startAt, gte: new Date(zonedToInstant(reminded[0]!.date, 0, timezone)) },
        ...(member.role === 'staff' ? { staff: { userId } } : {}),
      },
      select: { id: true, startAt: true },
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
    });
    const byDay = new Map<string, { id: string; time: string }[]>();
    for (const { id, startAt } of rows) {
      const { date, time } = instantToLocal(startAt.getTime(), timezone);
      if (!dates.has(date)) continue;
      const day = byDay.get(date);
      if (day) day.push({ id, time });
      else byDay.set(date, [{ id, time }]);
    }
    const days = [...byDay].reverse();
    const listed = days
      .flatMap(([date, visits]) => visits.map((visit) => ({ ...visit, date })))
      .slice(0, limit);
    const details = await this.prisma.appointment.findMany({
      where: { id: { in: listed.map((visit) => visit.id) } },
      select: {
        id: true,
        staff: { select: { displayName: true } },
        service: { select: { name: true } },
        customer: { select: { name: true } },
      },
    });
    const detail = new Map(details.map((row) => [row.id, row]));
    return {
      total: days.reduce((sum, [, visits]) => sum + visits.length, 0),
      days: days.map(([date, visits]) => ({ date, count: visits.length })),
      visits: listed.flatMap(({ id, date, time }) => {
        const row = detail.get(id);
        if (!row) return [];
        return {
          appointmentId: id,
          date,
          time,
          staffName: row.staff.displayName,
          serviceName: row.service.name,
          customerName: row.customer?.name ?? null,
        };
      }),
    };
  }

  async markRead(userId: string, input: MarkReadInput): Promise<{ updated: number }> {
    const result = await this.prisma.notification.updateMany({
      where: {
        userId,
        readAt: null,
        organization: { memberships: { some: { userId, status: 'active' } } },
        ...('ids' in input ? { id: { in: input.ids } } : {}),
      },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  }
}
